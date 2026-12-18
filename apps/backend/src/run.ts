// One traced run: snapshot, run the SQL, snapshot again, explain the difference.
import { setTimeout as sleep } from "node:timers/promises";
import type { Snapshot, Trace } from "@pgroute/shared";
import { agent } from "./agent.ts";
import { diffMemory, matchPages } from "./analyze.ts";
import { runUserSql, traced } from "./db.ts";
import { isCatalog, takeSnapshot, walBetween, type FullSnapshot } from "./snapshot.ts";

export async function traceSql(sql: string): Promise<Omit<Trace, "id">> {
  const time = new Date().toISOString();
  const notes: string[] = [];
  const session = await traced.client();
  const pid = (session as unknown as { processID: number }).processID;

  // The tracer takes about a second to start and only records this session, so
  // start it first: the two snapshots then sit right around the query.
  await agent.startTrace(pid);
  let before, outcome, after, since;
  let captured;
  try {
    before = await takeSnapshot();
    since = Date.now();
    outcome = await runUserSql(session, sql);
    if (session.getTransactionStatus() !== "I" && !outcome.error?.code?.startsWith("57P")) {
      await session.query("COMMIT"); // rolls back if the transaction had failed
      notes.push("The SQL left a transaction open. It was ended right after the run, outside the timeline.");
    }
    after = await takeSnapshot();
  } finally {
    captured = await agent.stopTrace();
  }
  const { events, lost, truncated } = captured;
  if (lost) notes.push(`The tracer dropped ${lost} events, so the timeline has gaps.`);
  if (truncated) notes.push("The timeline was cut off at the agent's event limit. Later changes may be labelled background.");

  // The server log is written by a separate process, so give it a moment.
  let plans = await agent.plans(pid, since);
  if (plans.length === 0 && !outcome.error) {
    await sleep(200);
    plans = await agent.plans(pid, since);
  }

  const walEvents = events.filter((e) => e.ev === "wal_insert");
  const wal = await walBetween(before.lsn, after.lsn, new Set(walEvents.map((e) => e.end_lsn)));
  if (wal.total > wal.records.length) notes.push(`Only the first ${wal.records.length} of ${wal.total} WAL records are kept.`);
  else if (wal.records.filter((r) => r.cause === "request").length < walEvents.length)
    notes.push("Some WAL records seen by the tracer were not found by pg_walinspect.");

  const relations = new Map([...before.relations, ...after.relations]);
  const isUser = (p: { rel: number }) => !isCatalog(relations, p.rel);
  const allPages = matchPages(events);
  const pages = allPages.filter(isUser);
  const catalogPages = allPages.filter((p) => !isUser(p));
  const diff = diffMemory(before, after, events, allPages).filter(isUser);
  const seen = new Set(events.flatMap((e) => ("rel" in e ? [e.rel] : [])));

  const trim = (s: FullSnapshot): Snapshot => {
    const pool = s.pool.filter(isUser);
    return { lsn: s.lsn, pool, catalogPages: s.pool.length - pool.length, osCache: s.osCache };
  };
  const done = events.find((e) => e.ev === "query_done");
  const hits = pages.filter((p) => p.hit).length;
  const catalogHits = catalogPages.filter((p) => p.hit).length;

  return {
    sql,
    time,
    error: outcome.error,
    result: outcome.result,
    xid: wal.xid,
    summary: {
      ok: outcome.error === null,
      command: outcome.command,
      rowCount: outcome.result?.rowCount ?? null,
      duration_ms: done ? done.t_ns / 1e6 : null,
      hits,
      misses: pages.length - hits,
      fileReads: events.filter((e) => e.ev === "file_read").length,
      walRecords: walEvents.length,
      becameDirty: diff.reduce((n, d) => n + d.becameDirty.length, 0),
    },
    events,
    pages,
    catalog: { requests: catalogPages.length, hits: catalogHits, misses: catalogPages.length - catalogHits },
    plans,
    relations: [...relations.values()].filter((r) => !r.catalog || seen.has(r.relfilenode)),
    before: trim(before),
    after: trim(after),
    diff,
    wal: { total: wal.total, records: wal.records },
    notes,
  };
}

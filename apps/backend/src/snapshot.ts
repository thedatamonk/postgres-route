// What Postgres and Linux hold in memory at one moment, and the WAL between two moments.
import type { BufferedPage, CacheMap, PageRef, Relation, WalRecord } from "@pgroute/shared";
import { agent } from "./agent.ts";
import { query } from "./db.ts";

// ponytail: enough to read; a bulk UPDATE writes millions. Page through them if a view needs more.
const MAX_WAL_RECORDS = 5000;

export interface FullSnapshot {
  lsn: string;
  relations: Map<number, Relation>;
  pool: BufferedPage[]; // includes catalog pages
  osCache: CacheMap[];
}

async function relations(): Promise<Map<number, Relation>> {
  const rows = await query<Relation>(`
    SELECT pg_relation_filenode(c.oid) AS relfilenode,
           CASE WHEN n.nspname = 'public' THEN c.relname ELSE n.nspname || '.' || c.relname END AS name,
           c.relkind AS kind,
           c.oid < 16384 AS catalog,  -- objects created after initdb start at 16384
           pg_relation_filepath(c.oid) AS file
    FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE pg_relation_filenode(c.oid) IS NOT NULL`);
  return new Map(rows.map((r) => [r.relfilenode, r]));
}

export const isCatalog = (rels: Map<number, Relation>, relfilenode: number): boolean =>
  rels.get(relfilenode)?.catalog ?? relfilenode < 16384;

export async function takeSnapshot(): Promise<FullSnapshot> {
  // The insert position counts WAL that is written to memory but not to disk yet.
  const [pos] = await query<{ lsn: string }>("SELECT pg_current_wal_insert_lsn()::text AS lsn");
  const pool = await query<BufferedPage>(`
    SELECT bufferid AS buffer, relfilenode AS rel, relforknumber AS fork,
           relblocknumber::int4 AS block, isdirty AS dirty, usagecount AS usage
    FROM pg_buffercache
    WHERE reldatabase = (SELECT oid FROM pg_database WHERE datname = current_database())
    ORDER BY bufferid`);
  const rels = await relations();
  const files = [...rels.values()].filter((r) => !r.catalog && r.file.startsWith("base/")).map((r) => r.file);
  return { lsn: pos!.lsn, relations: rels, pool, osCache: await agent.cacheMaps(files) };
}

/** WAL records written between two positions. `ownLsns` are the end LSNs the tracer saw the session write. */
export async function walBetween(
  from: string,
  to: string,
  ownLsns: Set<number>,
): Promise<{ total: number; records: WalRecord[]; xid: number | null }> {
  const [state] = await query<{ empty: boolean; flushed: boolean }>(
    "SELECT $1::pg_lsn >= $2::pg_lsn AS empty, pg_current_wal_flush_lsn() >= $2::pg_lsn AS flushed",
    [from, to],
  );
  if (state!.empty) return { total: 0, records: [], xid: null };
  // pg_walinspect only reads flushed WAL. Writing a no-op message with flush = true
  // forces it out; the message itself lands after `to`.
  if (!state!.flushed) await query("SELECT pg_logical_emit_message(false, 'pgroute', 'flush', true)");

  const rows = await query<Omit<WalRecord, "blocks" | "cause"> & { end_num: number; total: number }>(
    `SELECT start_lsn::text, end_lsn::text, (end_lsn - '0/0'::pg_lsn)::float8 AS end_num,
            xid::text::float8 AS xid, resource_manager, record_type, record_length AS length,
            fpi_length, description, (count(*) OVER ())::int4 AS total
     FROM pg_get_wal_records_info($1, $2) ORDER BY pg_get_wal_records_info.start_lsn LIMIT ${MAX_WAL_RECORDS}`,
    [from, to],
  );
  if (rows.length === 0) return { total: 0, records: [], xid: null };
  const blocks = await query<PageRef & { start_lsn: string }>(
    `SELECT start_lsn::text, relfilenode AS rel, relforknumber AS fork, relblocknumber::int4 AS block
     FROM pg_get_wal_block_info($1, $2, false) ORDER BY pg_get_wal_block_info.start_lsn, block_id`,
    [from, rows.at(-1)!.end_lsn],
  );
  const blocksByLsn = Map.groupBy(blocks, (b) => b.start_lsn);

  // The session's transaction id, if it got one: taken from the records it wrote.
  const xid = rows.find((r) => ownLsns.has(r.end_num) && r.xid !== 0)?.xid ?? null;
  const records = rows.map(({ end_num, total: _, ...r }): WalRecord => ({
    ...r,
    blocks: (blocksByLsn.get(r.start_lsn) ?? []).map(({ rel, fork, block }) => ({ rel, fork, block })),
    cause: ownLsns.has(end_num) || (xid !== null && r.xid === xid) ? "request" : "background",
  }));
  return { total: rows[0]!.total, records, xid };
}

// Turns a trace into what the timeline and the event list draw. Pure functions, no React.
import type { HeapItem, PageRef, Trace, WalRecord } from "@pgroute/shared";
import { bytes, count, num } from "./format.ts";

/** One thing on the timeline, from t0 to t1 (ns). Most are drawn as a tick at t1. */
export interface Mark {
  kind: "hit" | "miss" | "new" | "read" | "wal" | "flush";
  t0: number;
  t1: number;
  catalog: boolean;
  /** The (first) page this mark is about. Null for a WAL record without blocks, or an unmatched read. */
  page: PageRef | null;
  /** Pages added (new), or pages fed (read). */
  pages: number;
  record?: WalRecord | undefined;
}

export type LaneId = "pool" | "reads" | "wal" | "flush" | "catalog";
export interface Model {
  lanes: Record<LaneId, Mark[]>; // each sorted by t1
  all: Mark[]; // every mark, sorted by t1
  end: number;
}

export function lsnToNumber(lsn: string): number {
  const [hi, lo] = lsn.split("/");
  return parseInt(hi!, 16) * 2 ** 32 + parseInt(lo!, 16);
}

export function buildModel(trace: Trace): Model {
  const catalogRels = new Map(trace.relations.map((r) => [r.relfilenode, r.catalog]));
  const isCatalog = (rel: number) => catalogRels.get(rel) ?? rel < 16384;
  const records = new Map(trace.wal.records.map((r) => [lsnToNumber(r.end_lsn), r]));

  const all: Mark[] = [];
  // trace.pages holds the requests for user relations, each with the read that fed it.
  const fedBy = new Map<number, { page: PageRef; pages: number }>();
  for (const p of trace.pages) {
    const page = { rel: p.rel, fork: p.fork, block: p.block };
    all.push({ kind: p.hit ? "hit" : "miss", t0: p.start_ns, t1: p.done_ns, catalog: false, page, pages: 1 });
    if (p.read === null) continue;
    const fed = fedBy.get(p.read);
    if (fed) fed.pages++;
    else fedBy.set(p.read, { page, pages: 1 });
  }
  trace.events.forEach((e, i) => {
    const at = { t0: e.t_ns, t1: e.t_ns };
    switch (e.ev) {
      case "buffer_read_done":
        if (isCatalog(e.rel)) all.push({ ...at, kind: e.found ? "hit" : "miss", catalog: true, page: e, pages: 1 });
        break;
      case "file_read": {
        // A read that fed no user page was for a catalog page.
        const fed = fedBy.get(i);
        all.push({
          kind: "read", t0: e.t_ns - e.latency_ns, t1: e.t_ns,
          catalog: !fed, page: fed?.page ?? null, pages: fed?.pages ?? e.blocks,
        });
        break;
      }
      case "buffer_extend":
        all.push({ ...at, kind: "new", catalog: isCatalog(e.rel), page: e, pages: e.blocks });
        break;
      case "buffer_flush_start":
        all.push({ ...at, kind: "flush", catalog: isCatalog(e.rel), page: e, pages: 1 });
        break;
      case "wal_insert": {
        const record = records.get(e.end_lsn);
        all.push({ ...at, kind: "wal", catalog: false, page: record?.blocks[0] ?? null, pages: 0, record });
      }
    }
  });
  all.sort((a, b) => a.t1 - b.t1);

  const lanes: Model["lanes"] = { pool: [], reads: [], wal: [], flush: [], catalog: [] };
  for (const m of all) {
    if (m.catalog) lanes.catalog.push(m);
    else if (m.kind === "read") lanes.reads.push(m);
    else if (m.kind === "wal") lanes.wal.push(m);
    else if (m.kind === "flush") lanes.flush.push(m);
    else lanes.pool.push(m);
  }
  const end = Math.max(all.at(-1)?.t1 ?? 0, (trace.summary.duration_ms ?? 0) * 1e6, 1000);
  return { lanes, all, end };
}

/** True for WAL records that are only about Postgres's own tables. */
export function isCatalogRecord(trace: Trace): (r: WalRecord) => boolean {
  const catalog = new Map(trace.relations.map((r) => [r.relfilenode, r.catalog]));
  return (r) => r.blocks.length > 0 && r.blocks.every((b) => catalog.get(b.rel) ?? b.rel < 16384);
}
export const recordName = (r: WalRecord): string => `${r.resource_manager} ${r.record_type}`;

const SINGLE_ITEM = /^(INSERT|DELETE|LOCK|INSERT_LEAF|INSERT_UPPER)(\+INIT)?$/;
/** Items on this page that the request's WAL records say it wrote or changed. */
export function changedItems(trace: Trace, page: PageRef): number[] {
  const items = new Set<number>();
  for (const r of trace.wal.records) {
    const main = r.blocks.filter((b) => b.fork === 0);
    if (r.cause !== "request" || !main.some((b) => isPage(b, page))) continue;
    const offset = (name: string) => Number(new RegExp(`(?:^|\\s)${name}: (\\d+)`).exec(r.description ?? "")?.[1] ?? 0);
    if (SINGLE_ITEM.test(r.record_type)) items.add(offset("off"));
    else if (/^(HOT_)?UPDATE/.test(r.record_type)) {
      // Block 0 got the new version. The old one is on the last block: the same one, if there is only one.
      if (isPage(main.at(-1)!, page)) items.add(offset("old_off"));
      if (isPage(main[0]!, page)) items.add(offset("new_off"));
    }
  }
  items.delete(0);
  return [...items];
}
const isPage = (a: PageRef, b: PageRef) => a.rel === b.rel && a.fork === b.fork && a.block === b.block;

/** HOT chains on a table page: from each old version to the next one, and from redirects to their target. */
export function hotLinks(items: HeapItem[], block: number): { from: number; to: number }[] {
  return items.flatMap((i) => {
    if (i.redirectTo) return [{ from: i.lp, to: i.redirectTo }];
    return i.flags.includes("HEAP_HOT_UPDATED") && i.ctid?.block === block ? [{ from: i.lp, to: i.ctid.lp }] : [];
  });
}

/** Index of the first mark with t1 >= t. */
export function firstAtOrAfter(marks: Mark[], t: number): number {
  let lo = 0;
  let hi = marks.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (marks[mid]!.t1 < t) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

export type Range = [from: number, to: number];
export const inRange = (marks: Mark[], [from, to]: Range): Mark[] =>
  marks.slice(firstAtOrAfter(marks, from), firstAtOrAfter(marks, to + 1));

// ---- The folded event list ----

export interface Group {
  key: string;
  marks: Mark[];
}

// Page requests and the file reads that feed them belong to one line.
function groupKey(m: Mark): string {
  if (m.catalog) return "catalog";
  if (m.kind === "wal") return "wal";
  const where = m.page ? `${m.page.rel}/${m.page.fork}` : "";
  return (m.kind === "flush" ? "flush/" : "pages/") + where;
}

/** Fold consecutive marks of the same kind on the same relation. */
export function fold(marks: Mark[]): Group[] {
  const groups: Group[] = [];
  for (const m of marks) {
    const key = groupKey(m);
    const last = groups.at(-1);
    if (last?.key === key) last.marks.push(m);
    else groups.push({ key, marks: [m] });
  }
  return groups;
}

export type Names = (rel: number) => string;
export const relationNames = (trace: Trace): Names => {
  const names = new Map(trace.relations.map((r) => [r.relfilenode, r.name]));
  return (rel) => names.get(rel) ?? `relation ${rel}`;
};

const FORKS = ["", " free space map", " visibility map", " init fork"];
export const forkName = (p: PageRef, names: Names): string => names(p.rel) + (FORKS[p.fork] ?? "");
export const pageName = (p: PageRef, names: Names): string => `${forkName(p, names)} block ${num(p.block)}`;

export function describeGroup({ key, marks }: Group, names: Names): { title: string; detail: string; ns: number } {
  const n = { hit: 0, miss: 0, new: 0, read: 0, wal: 0, flush: 0 };
  let start = Infinity;
  let end = 0;
  let low = Infinity;
  let high = 0;
  let walBytes = 0;
  for (const m of marks) {
    n[m.kind] += m.kind === "new" ? m.pages : 1;
    start = Math.min(start, m.t0);
    end = Math.max(end, m.t1);
    walBytes += m.record?.length ?? 0;
    if (m.page) {
      low = Math.min(low, m.page.block);
      high = Math.max(high, m.page.block + (m.kind === "hit" || m.kind === "miss" ? 0 : Math.max(m.pages - 1, 0)));
    }
  }
  const ns = end - start;
  if (key === "wal") {
    const types = [...new Set(marks.map((m) => m.record?.record_type.replace("+INIT", "") ?? "not kept"))];
    const shown = types.slice(0, 4).join(", ") + (types.length > 4 ? ", ..." : "");
    return { title: `WAL: ${shown}`, detail: `${count(n.wal, "record")}, ${bytes(walBytes)}`, ns };
  }
  const detail = [
    n.miss && count(n.miss, "miss", "misses"),
    n.hit && count(n.hit, "hit"),
    n.new && count(n.new, "new page"),
    n.flush && `${count(n.flush, "page")} written`,
    n.read && count(n.read, "file read"),
  ].filter(Boolean).join(", ");
  if (key === "catalog") return { title: "system catalog", detail, ns };
  const page = marks.find((m) => m.page)!.page!;
  // A few separate pages are listed as they were visited; "2 to 412" would suggest a range.
  const visited = [...new Set(marks.flatMap((m) => (m.kind === "read" || !m.page ? [] : [m.page.block])))];
  const blocks =
    low === high ? `block ${num(low)}`
    : visited.length <= 4 && !n.new ? `blocks ${visited.map(num).join(", ")}`
    : `blocks ${num(low)} to ${num(high)}`;
  return { title: `${forkName(page, names)} ${blocks}`, detail, ns };
}

export function describeMark(m: Mark, names: Names): string {
  const where = m.page ? pageName(m.page, names) : "";
  switch (m.kind) {
    case "hit": return `${where}: hit`;
    case "miss": return `${where}: miss`;
    case "new": return `${where}: ${count(m.pages, "new page")}`;
    case "flush": return `${where}: written out`;
    case "read": return `File read: ${count(m.pages, "page")}${where && `, from ${where}`}`;
    case "wal":
      return m.record
        ? `WAL ${m.record.resource_manager} ${m.record.record_type}, ${bytes(m.record.length)}${where && `, ${where}`}`
        : "WAL record (details not kept)";
  }
}

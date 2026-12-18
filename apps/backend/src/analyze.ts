// Turns raw events and snapshots into answers. Pure functions: no I/O here.
import type {
  BufferedPage, CacheMap, Cause, PageChange, PageRef, PageRequest, RelationDiff, TraceEvent,
} from "@pgroute/shared";

const SEGMENT_BLOCKS = 131072; // Postgres splits relation files every 1 GB
const key = (p: PageRef) => `${p.rel}/${p.fork}/${p.block}`;

/**
 * One entry per finished page request. A miss is matched to the last file_read
 * that covers its block and falls between the request's start and done events.
 */
export function matchPages(events: TraceEvent[]): PageRequest[] {
  const started = new Map<string, number>(); // page -> index of its start event
  const reads: number[] = []; // indexes of file_read events
  const pages: PageRequest[] = [];
  events.forEach((e, i) => {
    if (e.ev === "buffer_read_start") started.set(key(e), i);
    else if (e.ev === "file_read") reads.push(i);
    else if (e.ev === "buffer_read_done") {
      const start = started.get(key(e));
      if (start === undefined) return; // the start event was lost
      started.delete(key(e));
      let read: number | null = null;
      if (!e.found) {
        const block = e.block % SEGMENT_BLOCKS;
        for (let r = reads.length - 1; r >= 0 && reads[r]! > start; r--) {
          const f = events[reads[r]!]!;
          if (f.ev === "file_read" && f.block_in_segment <= block && block < f.block_in_segment + f.blocks) {
            read = reads[r]!;
            break;
          }
        }
      }
      pages.push({
        rel: e.rel, fork: e.fork, block: e.block,
        start_ns: events[start]!.t_ns, done_ns: e.t_ns, hit: e.found === 1, read,
      });
    }
  });
  return pages;
}

interface MemoryState {
  pool: BufferedPage[];
  osCache: CacheMap[];
}

const FORKS: Record<string, number> = { _fsm: 1, _vm: 2 };

function cachedBlocks(maps: CacheMap[]): Map<string, PageRef> {
  const out = new Map<string, PageRef>();
  for (const m of maps) {
    const [, rel, fork, segment] = /(\d+)(_fsm|_vm)?(?:\.(\d+))?$/.exec(m.file)!;
    for (let b = 0; b < m.map.length; b++) {
      if (m.map[b] === "0") continue;
      const page = { rel: Number(rel), fork: FORKS[fork ?? ""] ?? 0, block: b + Number(segment ?? 0) * SEGMENT_BLOCKS };
      out.set(key(page), page);
    }
  }
  return out;
}

/** What changed in memory, per relation, and whether the timeline explains it. */
export function diffMemory(
  before: MemoryState,
  after: MemoryState,
  events: TraceEvent[],
  pages: PageRequest[],
): RelationDiff[] {
  // What the request did to each page, according to the timeline.
  const loaded = new Set<string>(); // misses and newly added pages
  const touched = new Set<string>(pages.map(key));
  const flushed = new Set<string>();
  const readFrom = new Set<string>(); // files the request read from
  for (const p of pages) {
    if (p.hit) continue;
    loaded.add(key(p));
    readFrom.add(`${p.rel}/${p.fork}`);
  }
  for (const e of events) {
    if (e.ev === "buffer_flush_start") flushed.add(key(e));
    if (e.ev === "buffer_extend") {
      for (let block = e.block; block < e.block + e.blocks; block++) {
        loaded.add(key({ ...e, block }));
        touched.add(key({ ...e, block }));
      }
    }
  }

  const diffs = new Map<number, RelationDiff>();
  const record = (kind: Exclude<keyof RelationDiff, "rel">, p: PageRef, cause: Cause) => {
    let d = diffs.get(p.rel);
    if (!d) {
      d = { rel: p.rel, enteredPool: [], leftPool: [], becameDirty: [], becameClean: [], enteredOsCache: [] };
      diffs.set(p.rel, d);
    }
    d[kind].push({ fork: p.fork, block: p.block, cause } satisfies PageChange);
  };
  const explained = (yes: boolean): Cause => (yes ? "request" : "background");

  const poolBefore = new Map(before.pool.map((p) => [key(p), p]));
  const poolAfter = new Map(after.pool.map((p) => [key(p), p]));
  const pageInBuffer = new Map(after.pool.map((p) => [p.buffer, key(p)]));

  for (const [k, p] of poolAfter) {
    const old = poolBefore.get(k);
    if (!old) record("enteredPool", p, explained(loaded.has(k)));
    if (p.dirty && !old?.dirty) record("becameDirty", p, explained(touched.has(k)));
    if (!p.dirty && old?.dirty) record("becameClean", p, explained(flushed.has(k)));
  }
  for (const [k, p] of poolBefore) {
    // Postgres has no eviction probe. But if the page's buffer now holds a page
    // that the request loaded, the request took the buffer.
    if (!poolAfter.has(k)) record("leftPool", p, explained(loaded.has(pageInBuffer.get(p.buffer) ?? "")));
  }

  const cachedBefore = cachedBlocks(before.osCache);
  for (const [k, p] of cachedBlocks(after.osCache)) {
    if (cachedBefore.has(k)) continue;
    const byRequest = loaded.has(k) || flushed.has(k);
    record("enteredOsCache", p, byRequest ? "request" : readFrom.has(`${p.rel}/${p.fork}`) ? "readahead" : "background");
  }
  return [...diffs.values()].sort((a, b) => a.rel - b.rel);
}

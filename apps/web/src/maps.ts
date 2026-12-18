// What the cache maps draw: one relation file, page by page, before and after a run.
import type { CacheMap, Cause, PageRef, RelationDiff, Snapshot, Trace } from "@pgroute/shared";
import type { Mark, Model } from "./model.ts";

export const GROUP = 64; // pages per overview cell, and pages in one zoomed grid
const SEGMENT_BLOCKS = 131072; // relation files are split every 1 GB

/** A relation's main file, or one of its side files (free space map, visibility map). */
export interface FileRef {
  rel: number;
  fork: number;
}
export const sameFile = (a: FileRef, b: FileRef): boolean => a.rel === b.rel && a.fork === b.fork;
export const samePage = (a: PageRef, b: PageRef): boolean => sameFile(a, b) && a.block === b.block;

/** User files this request touched, most requested first. */
export function touchedFiles(trace: Trace, model: Model): FileRef[] {
  const user = new Set(trace.relations.filter((r) => !r.catalog).map((r) => r.relfilenode));
  const requests = new Map<string, { file: FileRef; n: number }>();
  const add = ({ rel, fork }: FileRef, n: number) => {
    if (!user.has(rel)) return;
    const entry = requests.get(`${rel}/${fork}`);
    if (entry) entry.n += n;
    else requests.set(`${rel}/${fork}`, { file: { rel, fork }, n });
  };
  for (const m of model.all) {
    if (m.kind === "wal") for (const b of m.record?.blocks ?? []) add(b, 0);
    else if (m.page && m.kind !== "read") add(m.page, 1);
  }
  // A CHECKPOINT touches no pages itself, but the snapshots still show changes.
  if (requests.size === 0)
    for (const d of trace.diff) for (const changes of changeLists(d)) for (const c of changes[1]) add({ rel: d.rel, fork: c.fork }, 1);
  return [...requests.values()].sort((a, b) => b.n - a.n).map((r) => r.file);
}

const changeLists = (d: RelationDiff) =>
  [
    ["entered the buffer pool", d.enteredPool],
    ["left the buffer pool", d.leftPool],
    ["became dirty", d.becameDirty],
    ["became clean", d.becameClean],
    ["entered the OS cache", d.enteredOsCache],
  ] as const;

export interface Change {
  what: string;
  cause: Cause;
}

export interface CacheState {
  /** Per block. Pool: 0 = not cached, 1 = clean, 2 = dirty. OS: 0 = not cached, 1 = cached, 2 = partly. */
  pool: Uint8Array;
  os: Uint8Array;
}

export interface FileMap {
  file: FileRef;
  blocks: number;
  before: CacheState;
  after: CacheState;
  touched: Uint8Array; // 1 = the request asked for or added this page
  poolChanges: Map<number, Change[]>;
  osChanges: Map<number, Change[]>;
}

const SUFFIX = ["", "_fsm", "_vm"];

export function buildFileMap(trace: Trace, model: Model, file: FileRef): FileMap {
  const path = (trace.relations.find((r) => r.relfilenode === file.rel)?.file ?? "") + (SUFFIX[file.fork] ?? "");
  const segments = (s: Snapshot): { start: number; map: CacheMap }[] =>
    s.osCache.flatMap((map) => {
      if (map.file !== path && !map.file.startsWith(`${path}.`)) return [];
      return [{ start: Number(map.file.slice(path.length + 1) || 0) * SEGMENT_BLOCKS, map }];
    });
  const pooled = (s: Snapshot) => s.pool.filter((p) => sameFile(p, file));

  let blocks = 0;
  for (const s of [trace.before, trace.after]) {
    for (const { start, map } of segments(s)) blocks = Math.max(blocks, start + map.blocks);
    for (const p of pooled(s)) blocks = Math.max(blocks, p.block + 1);
  }
  const state = (s: Snapshot): CacheState => {
    const pool = new Uint8Array(blocks);
    const os = new Uint8Array(blocks);
    for (const p of pooled(s)) pool[p.block] = p.dirty ? 2 : 1;
    for (const { start, map } of segments(s)) for (let i = 0; i < map.map.length; i++) os[start + i] = Number(map.map[i]);
    return { pool, os };
  };

  const touched = new Uint8Array(blocks);
  for (const m of model.lanes.pool)
    if (m.page && sameFile(m.page, file)) touched.fill(1, m.page.block, m.page.block + m.pages);

  const poolChanges = new Map<number, Change[]>();
  const osChanges = new Map<number, Change[]>();
  const diff = trace.diff.find((d) => d.rel === file.rel);
  for (const [what, changes] of diff ? changeLists(diff) : []) {
    const into = what === "entered the OS cache" ? osChanges : poolChanges;
    for (const c of changes) if (c.fork === file.fork) into.set(c.block, [...(into.get(c.block) ?? []), { what, cause: c.cause }]);
  }
  return { file, blocks, before: state(trace.before), after: state(trace.after), touched, poolChanges, osChanges };
}

export const groupOf = (block: number): number => Math.floor(block / GROUP);

const MAX_OPEN = 4;
/** Groups to open at first: the ones with touched pages, if the request touched only a few. */
export function initialGroups(map: FileMap): number[] {
  const groups = new Set<number>();
  let pages = 0;
  map.touched.forEach((t, block) => {
    if (t && ++pages <= GROUP) groups.add(groupOf(block));
  });
  return pages > GROUP ? [] : [...groups].slice(0, MAX_OPEN);
}

export interface Cell {
  from: number;
  to: number; // exclusive
  cached: number; // share, 0 to 1
  marked: number; // share dirty (pool) or partly cached (OS)
}

/** Split the file into at most `max` equal cells of 64 pages, or a multiple of 64 for big files. */
export function overview(states: Uint8Array, max: number): Cell[] {
  const size = GROUP * Math.max(1, Math.ceil(states.length / GROUP / Math.max(max, 1)));
  const cells: Cell[] = [];
  for (let from = 0; from < states.length; from += size) {
    const to = Math.min(from + size, states.length);
    let cached = 0;
    let marked = 0;
    for (let b = from; b < to; b++) {
      if (states[b]) cached++;
      if (states[b] === 2) marked++;
    }
    cells.push({ from, to, cached: cached / (to - from), marked: marked / (to - from) });
  }
  return cells;
}

/** Is this event about this page? One file read or one WAL record can be about several. */
export function concerns(m: Mark, page: PageRef): boolean {
  if (m.kind === "wal") return m.record?.blocks.some((b) => samePage(b, page)) ?? false;
  return !!m.page && sameFile(m.page, page) && page.block >= m.page.block && page.block < m.page.block + Math.max(m.pages, 1);
}

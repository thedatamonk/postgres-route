// The single definition of the trace shape. Types only: import with
// `import type`, so nothing from this package is needed at run time.

// ---- Events from the tracer, in the order they happened ----

interface EventBase {
  /** Nanoseconds since the query started. */
  t_ns: number;
}

/** A page, as Postgres addresses it. fork: 0 = main, 1 = free space map, 2 = visibility map. */
export interface PageRef {
  rel: number; // relfilenode
  fork: number;
  block: number;
}

export type TraceEvent = EventBase &
  (
    | { ev: "query_start" }
    | { ev: "query_done" }
    | ({ ev: "buffer_read_start"; db: number } & PageRef)
    /** found: 1 = already in the buffer pool (hit), 0 = had to be read (miss). */
    | ({ ev: "buffer_read_done"; db: number; found: 0 | 1 } & PageRef)
    /** New pages added to the end of a file, starting at `block`. */
    | ({ ev: "buffer_extend"; db: number; blocks: number } & PageRef)
    /** This session wrote a dirty page out. */
    | ({ ev: "buffer_flush_start"; db: number } & PageRef)
    /** A read system call. One read can cover many blocks. Linux may serve it from its own cache. */
    | {
        ev: "file_read";
        fd: number;
        offset: number;
        block_in_segment: number;
        blocks: number;
        bytes: number;
        latency_ns: number;
      }
    /** end_lsn identifies the record: it equals pg_walinspect's end_lsn. */
    | { ev: "wal_insert"; rmgr: number; info: number; end_lsn: number }
  );

// ---- Agent API ----

export interface AgentTrace {
  events: TraceEvent[];
  /** Events the kernel dropped because the tracer fell behind. */
  lost: number;
  /** True if the agent stopped storing events at its limit. */
  truncated: boolean;
}

/** Which 8 KB blocks of one file are in the Linux page cache. */
export interface CacheMap {
  file: string; // relative to the data directory, e.g. base/5/16492_vm
  blocks: number;
  resident: number;
  /** One character per block: 0 = not cached, 1 = cached, 2 = partly cached. */
  map: string;
}

// ---- The trace of one run ----

export interface Relation {
  relfilenode: number;
  name: string;
  kind: string; // pg_class.relkind: r = table, i = index, t = TOAST, ...
  catalog: boolean;
  file: string; // relative to the data directory
}

export interface BufferedPage extends PageRef {
  buffer: number;
  dirty: boolean;
  usage: number;
}

export interface Snapshot {
  lsn: string;
  /** User relations only. Catalog pages are summarised in catalogPages. */
  pool: BufferedPage[];
  catalogPages: number;
  osCache: CacheMap[];
}

export interface PageRequest extends PageRef {
  start_ns: number;
  done_ns: number;
  hit: boolean;
  /** For a miss: index in `events` of the file_read that fetched the page. */
  read: number | null;
}

export interface WalRecord {
  start_lsn: string;
  end_lsn: string;
  xid: number; // 0 = no transaction
  resource_manager: string;
  record_type: string;
  length: number;
  fpi_length: number; // bytes of full-page images
  description: string | null;
  blocks: PageRef[];
  /** request = written by the traced session or its transaction, background = anything else. */
  cause: "request" | "background";
}

/**
 * Why a page changed between the snapshots:
 *  request    = the timeline has an event that explains it
 *  readahead  = Linux cached it while the request read nearby pages of the file
 *  background = nothing in the timeline explains it (autovacuum, checkpointer, ...)
 */
export type Cause = "request" | "readahead" | "background";
export interface PageChange {
  fork: number;
  block: number;
  cause: Cause;
}

export interface RelationDiff {
  rel: number;
  enteredPool: PageChange[];
  leftPool: PageChange[];
  becameDirty: PageChange[];
  becameClean: PageChange[];
  enteredOsCache: PageChange[];
}

export interface RunSummary {
  ok: boolean;
  command: string | null;
  rowCount: number | null;
  /** query_start to query_done, with tracing on. Null if the query failed. */
  duration_ms: number | null;
  hits: number;
  misses: number;
  fileReads: number;
  walRecords: number; // written by the request
  becameDirty: number;
}

export interface Trace {
  id: number;
  sql: string;
  time: string;
  error: { message: string; code: string | null } | null;
  /** The last statement's result. Values are Postgres's text form. */
  result: { columns: string[]; rows: (string | null)[][]; rowCount: number | null } | null;
  xid: number | null;
  summary: RunSummary;
  events: TraceEvent[];
  /** Requests for user relations' pages, in completion order. */
  pages: PageRequest[];
  catalog: { requests: number; hits: number; misses: number };
  /** auto_explain output: one per plannable statement. */
  plans: unknown[];
  relations: Relation[];
  before: Snapshot;
  after: Snapshot;
  diff: RelationDiff[];
  wal: { total: number; records: WalRecord[] };
  /** Anything that limits how far this trace can be trusted. */
  notes: string[];
}

// ---- The page inspector: one page as it is now, not as it was during a run ----

/** Where a row version is: item `lp` of block `block`. Postgres calls this a ctid. */
export interface ItemPointer {
  block: number;
  lp: number;
}

export type LpState = "unused" | "normal" | "redirect" | "dead";

interface PageItem {
  lp: number;
  state: LpState;
  /** Bytes from the start of the page. 0 if the item has no storage. */
  offset: number;
  length: number;
}

export interface HeapItem extends PageItem {
  /** For a redirect: the item it points to. */
  redirectTo: number | null;
  /** The fields below are null for items without a row version. */
  xmin: number | null;
  xmax: number | null;
  ctid: ItemPointer | null;
  flags: string[]; // HEAP_HOT_UPDATED, HEAP_ONLY_TUPLE, ...
  /** Column values as text, in table order. */
  values: string[] | null;
}

export interface BtreeItem extends PageItem {
  /** row: points to table rows. child: points to a lower index page. high key: upper limit of this page. */
  role: "row" | "child" | "high key";
  key: string;
  rows: ItemPointer[]; // several if the index stores equal keys together
  child: number | null;
}

export interface PageContents extends PageRef {
  name: string;
  readAt: string;
  /** Was it in the buffer pool before we read it? Reading it loads it. */
  wasInPool: boolean;
  header: { lsn: string; lower: number; upper: number; special: number; size: number; flags: string[] };
  body:
    | { kind: "heap"; columns: string[]; items: HeapItem[] }
    | {
        kind: "btree";
        table: number; // relfilenode of the indexed table
        level: number; // 0 = leaf
        prev: number | null;
        next: number | null;
        flags: string[];
        items: BtreeItem[];
      }
    | { kind: "btree meta"; root: number; level: number; fastRoot: number; fastLevel: number }
    /** Free space maps, visibility maps and other index types: header only. */
    | { kind: "other" };
}

export type RunListItem = Pick<Trace, "id" | "sql" | "time" | "summary">;

// ---- The Data tab: what is in the database. None of this is traced. ----

export interface CatalogColumn {
  name: string;
  type: string;
  nullable: boolean;
  default: string | null;
  primaryKey: boolean;
}

export interface CatalogIndex {
  name: string;
  columns: string[];
  method: string; // btree, hash, gin, ...
  unique: boolean;
  primary: boolean;
  bytes: number;
  pages: number;
}

export interface ForeignKey {
  name: string;
  from: { schema: string; table: string; columns: string[] };
  to: { schema: string; table: string; columns: string[] };
}

export interface CatalogTable {
  schema: string;
  name: string;
  relfilenode: number | null; // null for a partitioned table, which has no file of its own
  description: string | null;
  /** Postgres's estimate, from the last vacuum or analyze. Null if there was none yet. */
  rowEstimate: number | null;
  pages: number;
  bytes: number;
  /** With its indexes and everything else that belongs to it. */
  totalBytes: number;
  fillfactor: number;
  deadRows: number;
  lastVacuum: string | null;
  lastAutovacuum: string | null;
  lastAnalyze: string | null;
  lastAutoanalyze: string | null;
  columns: CatalogColumn[];
  indexes: CatalogIndex[];
}

export interface Catalog {
  database: string;
  schemas: string[];
  tables: CatalogTable[];
  foreignKeys: ForeignKey[];
}

export interface RowsRequest {
  schema: string;
  table: string;
  where?: string;
  sort?: { column: string; desc: boolean };
  page: number; // from 0
}

/** Values are Postgres's own text. For a table, the first three columns are ctid, xmin and xmax. */
export interface Rows {
  columns: string[];
  rows: (string | null)[][];
  /** There are more rows than these. */
  more: boolean;
}

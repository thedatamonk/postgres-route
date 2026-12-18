import assert from "node:assert/strict";
import { test } from "node:test";
import type { HeapItem, Trace } from "@pgroute/shared";
import { buildModel, changedItems, describeGroup, fold, hotLinks, inRange, isCatalogRecord, relationNames } from "./model.ts";

const USERS = 16500;
const CLASS = 1259;
const at = { db: 5, fork: 0 };
const trace = {
  relations: [
    { relfilenode: USERS, name: "users", catalog: false },
    { relfilenode: CLASS, name: "pg_catalog.pg_class", catalog: true },
  ],
  events: [
    { t_ns: 0, ev: "query_start" },
    { t_ns: 10, ev: "file_read", fd: 3, offset: 0, block_in_segment: 0, blocks: 1, bytes: 8192, latency_ns: 5 },
    { t_ns: 12, ev: "buffer_read_done", ...at, rel: CLASS, block: 0, found: 0 },
    { t_ns: 40, ev: "file_read", fd: 4, offset: 0, block_in_segment: 7, blocks: 2, bytes: 16384, latency_ns: 15 },
    { t_ns: 41, ev: "buffer_read_done", ...at, rel: USERS, block: 7, found: 0 },
    { t_ns: 42, ev: "buffer_read_done", ...at, rel: USERS, block: 8, found: 0 },
    { t_ns: 60, ev: "wal_insert", rmgr: 10, info: 0, end_lsn: 2 ** 32 + 0x20 },
  ],
  pages: [
    { rel: USERS, fork: 0, block: 7, start_ns: 20, done_ns: 41, hit: false, read: 3 },
    { rel: USERS, fork: 0, block: 8, start_ns: 21, done_ns: 42, hit: false, read: 3 },
  ],
  wal: {
    total: 1,
    records: [{ end_lsn: "1/00000020", record_type: "HOT_UPDATE", resource_manager: "Heap", length: 68, blocks: [{ rel: USERS, fork: 0, block: 7 }] }],
  },
  summary: { duration_ms: 0.0001 },
} as unknown as Trace;

test("marks go to their lanes, and catalog work is kept apart", () => {
  const { lanes } = buildModel(trace);
  assert.deepEqual(lanes.catalog.map((m) => m.kind), ["read", "miss"]);
  assert.deepEqual(lanes.pool.map((m) => m.page!.block), [7, 8]);
  assert.deepEqual(lanes.reads.map((m) => [m.t0, m.t1, m.pages]), [[25, 40, 2]]);
  assert.equal(lanes.wal[0]!.record!.record_type, "HOT_UPDATE");
});

test("consecutive events fold into one line per relation", () => {
  const model = buildModel(trace);
  const lines = fold(model.all).map((g) => describeGroup(g, relationNames(trace)));
  assert.deepEqual(lines.map((l) => [l.title, l.detail]), [
    ["system catalog", "1 miss, 1 file read"],
    ["users blocks 7, 8", "2 misses, 1 file read"],
    ["WAL: HOT_UPDATE", "1 record, 68 B"],
  ]);
  assert.equal(lines[1]!.ns, 22);
  assert.equal(inRange(model.all, [41, 42]).length, 2);
});

test("WAL records say which items on a page the request changed", () => {
  const page = (block: number, fork = 0) => ({ rel: USERS, fork, block });
  const wal = (record_type: string, description: string | null, blocks: object[], cause = "request") => ({ record_type, description, blocks, cause });
  const withWal = (...records: object[]) => ({ ...trace, wal: { total: records.length, records } }) as unknown as Trace;
  const hot = withWal(wal("HOT_UPDATE", "old_xmax: 677, old_off: 40, old_infobits: [], new_xmax: 0, new_off: 97", [page(5), page(0, 2)]));
  assert.deepEqual(changedItems(hot, page(5)), [40, 97]);
  assert.deepEqual(changedItems(hot, page(0, 2)), []);
  const moved = withWal(
    wal("LOCK", "xmax: 676, off: 92, infobits: []", [page(4)]),
    wal("UPDATE", "old_xmax: 676, old_off: 92, old_infobits: [], new_xmax: 0, new_off: 102", [page(93), page(4)]),
    wal("INSERT", "off: 7, flags: 0x00", [page(4)], "background"),
    wal("COMMIT", null, []),
  );
  assert.deepEqual(changedItems(moved, page(4)), [92]);
  assert.deepEqual(changedItems(moved, page(93)), [102]);
  const isCatalog = isCatalogRecord(trace);
  const record = (...blocks: object[]) => ({ blocks }) as unknown as Parameters<typeof isCatalog>[0];
  assert.deepEqual([record({ rel: CLASS }), record({ rel: USERS }), record()].map(isCatalog), [true, false, false]);
});

test("HOT chains: old to new version, and redirects after pruning", () => {
  const item = (lp: number, more: Partial<HeapItem>) => ({ lp, flags: [], redirectTo: null, ctid: null, ...more }) as unknown as HeapItem;
  assert.deepEqual(hotLinks([
    item(1, { redirectTo: 3 }),
    item(2, { ctid: { block: 9, lp: 4 } }), // moved to another page: not HOT
    item(3, { flags: ["HEAP_ONLY_TUPLE", "HEAP_HOT_UPDATED"], ctid: { block: 5, lp: 4 } }),
    item(4, { flags: ["HEAP_ONLY_TUPLE"], ctid: { block: 5, lp: 4 } }),
  ], 5), [{ from: 1, to: 3 }, { from: 3, to: 4 }]);
});

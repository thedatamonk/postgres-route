import assert from "node:assert/strict";
import { test } from "node:test";
import type { Trace } from "@pgroute/shared";
import { buildFileMap, concerns, initialGroups, overview, touchedFiles } from "./maps.ts";
import { buildModel } from "./model.ts";

const USERS = 16500;
const page = (block: number, fork = 0) => ({ rel: USERS, fork, block });
const os = (map: string) => [
  { file: "base/5/16500", blocks: map.length, resident: 0, map },
  { file: "base/5/16500_vm", blocks: 1, resident: 1, map: "1" },
  { file: "base/5/165001", blocks: 9, resident: 9, map: "111111111" }, // another relation with a longer number
];
const trace = {
  relations: [{ relfilenode: USERS, name: "users", catalog: false, file: "base/5/16500" }],
  events: [],
  pages: [
    { ...page(2), start_ns: 1, done_ns: 5, hit: false, read: null },
    { ...page(70), start_ns: 6, done_ns: 7, hit: true, read: null },
    { ...page(0, 2), start_ns: 8, done_ns: 9, hit: true, read: null },
  ],
  wal: { total: 0, records: [] },
  before: { pool: [{ ...page(70), dirty: false }], osCache: os("0".repeat(100)) },
  after: { pool: [{ ...page(70), dirty: true }, { ...page(2), dirty: false }], osCache: os("0011" + "0".repeat(96)) },
  diff: [{
    rel: USERS, leftPool: [], becameClean: [],
    enteredPool: [{ fork: 0, block: 2, cause: "request" }],
    becameDirty: [{ fork: 0, block: 70, cause: "request" }],
    enteredOsCache: [{ fork: 0, block: 2, cause: "request" }, { fork: 0, block: 3, cause: "readahead" }],
  }],
  summary: { duration_ms: 0.001 },
} as unknown as Trace;
const model = buildModel(trace);

test("the map holds one file's state before and after, with its changes", () => {
  assert.deepEqual(touchedFiles(trace, model), [{ rel: USERS, fork: 0 }, { rel: USERS, fork: 2 }]);
  const map = buildFileMap(trace, model, { rel: USERS, fork: 0 });
  assert.equal(map.blocks, 100);
  assert.deepEqual([map.before.pool[70], map.after.pool[70], map.after.pool[2]], [1, 2, 1]);
  assert.deepEqual([...map.after.os.slice(0, 5)], [0, 0, 1, 1, 0]);
  assert.deepEqual(map.osChanges.get(3), [{ what: "entered the OS cache", cause: "readahead" }]);
  assert.deepEqual(initialGroups(map), [0, 1]);
});

test("the overview covers the whole file in cells of 64 pages or more", () => {
  const states = new Uint8Array(200).fill(1, 0, 32);
  states[0] = 2;
  const cells = overview(states, 1000);
  assert.deepEqual(cells.map((c) => [c.from, c.to]), [[0, 64], [64, 128], [128, 192], [192, 200]]);
  assert.deepEqual([cells[0]!.cached, cells[0]!.marked], [0.5, 1 / 64]);
  assert.deepEqual(overview(states, 2).map((c) => c.to), [128, 200]);
});

test("a file read concerns every page it fed", () => {
  const read = { kind: "read" as const, t0: 0, t1: 1, catalog: false, page: page(10), pages: 4 };
  assert.deepEqual([9, 10, 13, 14].map((b) => concerns(read, page(b))), [false, true, true, false]);
});

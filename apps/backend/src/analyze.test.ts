import assert from "node:assert/strict";
import { test } from "node:test";
import type { BufferedPage, PageRef, TraceEvent } from "@pgroute/shared";
import { diffMemory, matchPages } from "./analyze.ts";

const page = (block: number, rel = 16500): PageRef => ({ rel, fork: 0, block });
const start = (t_ns: number, p: PageRef): TraceEvent => ({ t_ns, ev: "buffer_read_start", db: 5, ...p });
const done = (t_ns: number, p: PageRef, found: 0 | 1): TraceEvent => ({ t_ns, ev: "buffer_read_done", db: 5, found, ...p });
const read = (t_ns: number, block_in_segment: number, blocks: number): TraceEvent => ({
  t_ns, ev: "file_read", fd: 9, offset: block_in_segment * 8192, block_in_segment, blocks, bytes: blocks * 8192, latency_ns: 5,
});
const buffered = (buffer: number, p: PageRef, dirty = false): BufferedPage => ({ ...p, buffer, dirty, usage: 1 });

test("a miss matches the read between its start and done, and one read can serve many pages", () => {
  const events = [
    read(0, 7, 2), // before the request: must be ignored
    start(1, page(7)), start(2, page(8)), read(3, 7, 2), done(4, page(7), 0), done(5, page(8), 0),
    start(6, page(7)), done(7, page(7), 1),
    start(8, page(8)), done(9, page(8), 0), // a miss with no read
  ];
  assert.deepEqual(matchPages(events).map((p) => [p.block, p.hit, p.read]), [
    [7, false, 3], [8, false, 3], [7, true, null], [8, false, null],
  ]);
});

test("blocks past 1 GB are matched by their position in the segment file", () => {
  const p = page(131072 + 3);
  assert.equal(matchPages([start(1, p), read(2, 3, 1), done(3, p, 0)])[0]!.read, 1);
});

test("changes are labelled by whether the timeline explains them", () => {
  const events = [start(1, page(1)), read(2, 1, 1), done(3, page(1), 0)];
  const map = (m: string) => [{ file: "base/5/16500", blocks: m.length, resident: 0, map: m }];
  const [diff] = diffMemory(
    { pool: [buffered(1, page(5)), buffered(2, page(6)), buffered(3, page(7), true)], osCache: map("0000") },
    { pool: [buffered(1, page(1), true), buffered(2, page(9)), buffered(3, page(7))], osCache: map("0110") },
    events,
    matchPages(events),
  );
  const brief = (cs: { block: number; cause: string }[]) => cs.map((c) => `${c.block}:${c.cause}`);
  assert.deepEqual(brief(diff!.enteredPool), ["1:request", "9:background"]);
  assert.deepEqual(brief(diff!.leftPool), ["5:request", "6:background"]);
  assert.deepEqual(brief(diff!.becameDirty), ["1:request"]);
  assert.deepEqual(brief(diff!.becameClean), ["7:background"]);
  assert.deepEqual(brief(diff!.enteredOsCache), ["1:request", "2:readahead"]);
});

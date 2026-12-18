import assert from "node:assert/strict";
import { test } from "node:test";
import type { Trace } from "@pgroute/shared";
import { fill, type TourRuns } from "./fill.ts";
import { steps } from "./steps.ts";

const run = (walRecords: number) =>
  ({
    relations: [{ name: "users", relfilenode: 1 }], pages: [], after: { pool: [] },
    summary: { hits: 4, misses: 0, walRecords, duration_ms: 0.31 },
  }) as unknown as Trace;

test("every {placeholder} can be filled from runs made by then", () => {
  const runs: TourRuns = {};
  for (const step of steps) {
    if (step.run) {
      assert.ok(step.shows, `${step.title}: a step that runs something must say which run it shows`);
      assert.doesNotMatch(fill(step.text, runs, step.shows), /[{}]/, step.title);
      runs[step.shows] = run(2);
    }
    if (step.shows) assert.ok(runs[step.shows], `${step.title}: shows a run that was not made yet`);
    assert.doesNotMatch(fill(step.run?.after ?? step.text, runs, step.shows), /[{}]/, step.title);
  }
});

test("numbers come from the right run", () => {
  const text = fill("{walRecords} instead of {packed.walRecords}, {duration}", { packed: run(4), spaced: run(2) }, "spaced");
  assert.equal(text, "2 instead of 4, 0.3 ms");
});

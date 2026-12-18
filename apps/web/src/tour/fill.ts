import type { Trace } from "@pgroute/shared";
import { num } from "../format.ts";
import type { RunName } from "./steps.ts";

export type TourRuns = Partial<Record<RunName, Trace>>;

/** The numbers the tour text can mention. */
function facts(trace: Trace): Record<string, string> {
  const users = trace.relations.find((r) => r.name === "users")?.relfilenode;
  const ms = trace.summary.duration_ms;
  return {
    hits: num(trace.summary.hits),
    misses: num(trace.summary.misses),
    fileReads: num(new Set(trace.pages.flatMap((p) => p.read ?? [])).size), // without catalog reads
    walRecords: num(trace.summary.walRecords),
    duration: ms === null ? "an unknown time" : `${ms.toFixed(1)} ms`,
    poolPages: num(trace.after.pool.filter((p) => p.rel === users && p.fork === 0).length),
  };
}

/** Replace {name} with a number from the shown run, and {run.name} with one from another run. */
export function fill(text: string, runs: TourRuns, shows: RunName | undefined): string {
  return text.replace(/\{(?:(\w+)\.)?(\w+)\}/g, (all, run: RunName | undefined, name: string) => {
    const trace = runs[run ?? shows!];
    return (trace && facts(trace)[name]) ?? all;
  });
}

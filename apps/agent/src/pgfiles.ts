// Things only a process inside the Postgres container can see:
// data files, the Linux page cache, and the server log.
import { execFile } from "node:child_process";
import { readdir, readFile, stat, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { promisify } from "node:util";
import type { CacheMap } from "@pgroute/shared";

const run = promisify(execFile);
const PGDATA = process.env.PGDATA ?? "/var/lib/postgresql/data";

// ponytail: default tablespace only. Add pg_tblspc/ paths if someone creates one.
const RELATION_FILE = /^base\/\d+\/\d+$/;

/** Cache maps for each relation file, including its _fsm/_vm forks and 1 GB segments. */
export async function cacheMaps(files: string[]): Promise<CacheMap[]> {
  const wanted = new Set(files);
  const paths: string[] = [];
  for (const dir of new Set(files.map((f) => dirname(f)))) {
    for (const name of await readdir(join(PGDATA, dir))) {
      const main = /^(\d+)(_fsm|_vm)?(\.\d+)?$/.exec(name)?.[1];
      if (main && wanted.has(`${dir}/${main}`)) paths.push(join(PGDATA, dir, name));
    }
  }
  if (paths.length === 0) return [];
  // A file can vanish between listing and reading (DROP TABLE); pg-mincore then
  // exits 1 but still prints the others.
  const { stdout } = await run("pg-mincore", paths, { maxBuffer: 64 << 20 }).catch(
    (err: { stdout?: string }) => {
      if (err.stdout === undefined) throw err;
      return { stdout: err.stdout };
    },
  );
  return stdout.split("\n").filter(Boolean).map((line) => {
    const m = JSON.parse(line) as CacheMap;
    return { file: m.file.slice(PGDATA.length + 1), blocks: m.blocks, resident: m.resident, map: m.map };
  });
}

export async function dropCaches(): Promise<void> {
  await run("sync"); // only clean pages can be dropped
  await writeFile("/proc/sys/vm/drop_caches", "3");
}

/** auto_explain plans logged by `pid` at or after `since` (ms since the epoch). */
export async function plansFromLog(pid: number, since: number): Promise<unknown[]> {
  const dir = join(PGDATA, "log");
  const plans: unknown[] = [];
  for (const name of (await readdir(dir)).sort()) {
    // File times lag the real clock by a few ms, so leave a margin. The exact check is below.
    if (!name.endsWith(".json") || (await stat(join(dir, name))).mtimeMs < since - 1000) continue;
    for (const line of (await readFile(join(dir, name), "utf8")).split("\n")) {
      if (!line.includes(`"pid":${pid},`) || !line.includes("plan:")) continue;
      let entry: { pid: number; timestamp: string; message: string };
      try {
        entry = JSON.parse(line);
      } catch {
        continue; // the last line may be half written
      }
      const plan = /^duration: [\d.]+ ms {2}plan:\n(.*)$/s.exec(entry.message)?.[1];
      if (plan && entry.pid === pid && Date.parse(entry.timestamp) >= since) plans.push(JSON.parse(plan));
    }
  }
  return plans;
}

export const isRelationFile = (f: unknown): f is string =>
  typeof f === "string" && RELATION_FILE.test(f);

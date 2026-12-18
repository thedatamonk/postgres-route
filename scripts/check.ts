// End-to-end check against the running stack: npm run check
// Prints the numbers it saw, so a failure shows what was different.
// It starts by resetting the sample tables (users, users_spaced, orders), so edits to them are lost.
import assert from "node:assert/strict";
import type { Catalog, PageChange, PageContents, RelationDiff, Rows, RunListItem, Trace } from "@pgroute/shared";

const API = process.env.API_URL ?? "http://127.0.0.1:4000";

async function post<T>(path: string, body?: unknown): Promise<T> {
  const res = await fetch(API + path, {
    method: "POST",
    ...(body !== undefined && { headers: { "content-type": "application/json" }, body: JSON.stringify(body) }),
  });
  const text = await res.text();
  assert.equal(res.status, 200, `${path}: ${text}`);
  return JSON.parse(text) as T;
}

async function inspect(rel: number, block: number): Promise<PageContents> {
  const res = await fetch(`${API}/pages/${rel}/0/${block}`);
  assert.equal(res.status, 200, `page ${rel}/0/${block}`);
  return (await res.json()) as PageContents;
}

async function run(sql: string) {
  const t0 = performance.now();
  const trace = await post<Trace>("/runs", { sql });
  const wall = performance.now() - t0;
  assert.equal(trace.error, null);
  const rel = (name: string) => {
    const found = trace.relations.filter((r) => r.name === name).at(-1);
    assert.ok(found, `relation ${name} is missing from the trace`);
    return found.relfilenode;
  };
  const pages = (name: string) => trace.pages.filter((p) => p.rel === rel(name));
  const diff = (name: string): RelationDiff | undefined => trace.diff.find((d) => d.rel === rel(name));
  const { hits, misses, fileReads, duration_ms } = trace.summary;
  console.log(`\n${sql}\n  run ${trace.id}: query ${duration_ms?.toFixed(1)} ms, whole request ${wall.toFixed(0)} ms`);
  console.log(`  user pages: ${hits} hits, ${misses} misses; file reads (all relations): ${fileReads}`);
  console.log(`  catalog: ${trace.catalog.requests} requests, ${trace.catalog.misses} misses; plans: ${trace.plans.length}`);
  for (const note of trace.notes) console.log(`  note: ${note}`);
  assert.equal(trace.plans.length, 1, "auto_explain plans");
  return { trace, rel, pages, diff };
}
const causes = (changes: PageChange[] = []) =>
  JSON.stringify(Object.fromEntries([...Map.groupBy(changes, (c) => c.cause)].map(([k, v]) => [k, v.length])));

const t0 = performance.now();
await post("/actions/reset-data");
console.log(`reset-data took ${((performance.now() - t0) / 1000).toFixed(1)} s`);

// 1. Cold point lookup
await post("/actions/drop-caches");
{
  const { trace, pages, diff } = await run("SELECT * FROM users WHERE id = 520");
  const index = pages("users_pkey");
  const heap = pages("users");
  for (const p of [...index, ...heap]) {
    const read = p.read === null ? null : trace.events[p.read]!;
    const us = read?.ev === "file_read" ? `${(read.latency_ns / 1000).toFixed(1)} us` : "-";
    console.log(`  ${p.rel} block ${p.block}: ${p.hit ? "hit" : "miss"}, file read ${us}`);
  }
  console.log(`  OS cache: users +${causes(diff("users")?.enteredOsCache)} users_pkey +${causes(diff("users_pkey")?.enteredOsCache)}`);
  assert.equal(index.length, 4, "users_pkey page requests");
  assert.equal(heap.length, 1, "users page requests");
  assert.ok([...index, ...heap].every((p) => !p.hit && p.read !== null), "every page is a miss with a file read");
  assert.equal(trace.result?.rowCount, 1);
}

// 2. The same single-row update on two tables with the same rows. `users` pages are
// packed full, so the new row version goes to another page and the index needs a new
// entry. `users_spaced` pages have 10% free, so it stays on the page: a HOT update.
async function update(table: "users" | "users_spaced") {
  const { trace, rel, diff } = await run(`UPDATE ${table} SET name = 'x' WHERE id = 520`);
  const own = trace.wal.records.filter((r) => r.cause === "request");
  for (const r of own)
    console.log(`  WAL ${r.end_lsn} xid ${r.xid} ${r.resource_manager} ${r.record_type}, ${r.length} bytes (page images ${r.fpi_length}), blocks ${r.blocks.map((b) => `${b.rel}/${b.fork}/${b.block}`)}`);
  const dirty = (name: string) => (diff(name)?.becameDirty ?? []).map((c) => `${c.fork}/${c.block}`);
  const dirtyIndex = trace.diff.some((d) => d.rel === rel(`${table}_pkey`)) ? dirty(`${table}_pkey`) : [];
  const file = trace.relations.find((r) => r.relfilenode === rel(table))!.file;
  console.log(`  WAL from the request: ${own.length} records, ${own.reduce((n, r) => n + r.length, 0)} bytes`);
  console.log(`  became dirty (fork/block): ${table} [${dirty(table)}], ${table}_pkey [${dirtyIndex}]`);
  console.log(`  ${table} has ${trace.after.osCache.find((m) => m.file === file)!.blocks} pages`);

  const record = own.find((r) => r.resource_manager === "Heap" && /^(HOT_)?UPDATE/.test(r.record_type));
  assert.ok(record, "a Heap update record");
  const block = record.blocks[0]!.block;
  assert.ok(trace.xid !== null && record.xid === trace.xid, "the record carries the run's transaction id");
  assert.ok(diff(table)?.becameDirty.some((c) => c.fork === 0 && c.block === block && c.cause === "request"), "the request dirtied the page");
  assert.ok(trace.after.pool.some((p) => p.rel === rel(table) && p.fork === 0 && p.block === block && p.dirty), "the page is dirty in the after snapshot");
  return { rel, block, dirtyBlocks: diff(`${table}_pkey`)?.becameDirty.map((c) => c.block) ?? [], hot: record.record_type.startsWith("HOT_UPDATE"), dirtyIndex, indexRecords: own.filter((r) => r.resource_manager === "Btree").length };
}
const packed = await update("users");
assert.equal(packed.hot, false, "users pages are full, so this cannot be HOT");
assert.ok(packed.indexRecords > 0 && packed.dirtyIndex.length > 0, "the index got a new entry");
const spaced = await update("users_spaced");
assert.equal(spaced.hot, true, "a HOT update on the first try");
assert.ok(spaced.indexRecords === 0 && spaced.dirtyIndex.length === 0, "the index is untouched");

// The same two updates, seen inside the pages.
{
  const { body } = await inspect(spaced.rel("users_spaced"), spaced.block);
  assert.ok(body.kind === "heap");
  const old = body.items.find((i) => i.flags.includes("HEAP_HOT_UPDATED"));
  assert.ok(old?.xmax && old.ctid?.block === spaced.block, "the old version has xmax and points to the same page");
  const next = body.items.find((i) => i.lp === old.ctid!.lp)!;
  console.log(`\nusers_spaced block ${spaced.block}: item ${old.lp} (xmax ${old.xmax}) -> item ${next.lp} ${next.flags.join(", ")}, name ${next.values![1]}`);
  assert.ok(next.flags.includes("HEAP_ONLY_TUPLE") && next.xmin === old.xmax && next.values![1] === "x");

  const leaf = (await inspect(packed.rel("users_pkey"), packed.dirtyBlocks[0]!)).body;
  assert.ok(leaf.kind === "btree" && leaf.level === 0);
  const entries = leaf.items.filter((i) => i.key === "520" && i.role === "row").flatMap((i) => i.rows);
  console.log(`users_pkey block ${packed.dirtyBlocks[0]}: key 520 points to ${entries.map((e) => `(${e.block},${e.lp})`).join(" and ")}`);
  assert.equal(entries.length, 2, "one index entry per row version");
  assert.ok(entries.some((e) => e.block === packed.block) && entries.some((e) => e.block !== packed.block));
}

// 3. Full scan
{
  const { trace, rel, pages } = await run("SELECT count(*) FROM users");
  const requested = new Set(pages("users").filter((p) => p.fork === 0).map((p) => p.block)).size;
  const file = trace.relations.find((r) => r.relfilenode === rel("users"))!.file;
  const fileBlocks = trace.after.osCache.find((m) => m.file === file)!.blocks;
  const inPool = (s: Trace["before"]) => s.pool.filter((p) => p.rel === rel("users")).length;
  const unmatched = trace.pages.filter((p) => !p.hit && p.read === null).length;
  console.log(`  users pages requested: ${requested} of ${fileBlocks}; misses without a file read: ${unmatched}`);
  console.log(`  users pages in the pool: ${inPool(trace.before)} before, ${inPool(trace.after)} after (pool = 4096 buffers)`);
  assert.equal(requested, fileBlocks, "every users page is requested");
  assert.ok(Math.abs(requested - 10_300) < 200, "about 10,300 pages");
  assert.equal(unmatched, 0);
  assert.ok(inPool(trace.after) < 410, "the scan must not fill the pool (under 10% of it)");
}

// 4. The Data tab: reads tables, cannot write, leaves no trace
{
  const get = async <T>(path: string) => (await (await fetch(API + path)).json()) as T;
  const runsBefore = (await get<RunListItem[]>("/runs"))[0]!.id;
  const { tables, foreignKeys } = await get<Catalog>("/catalog");
  const spacedTable = tables.find((t) => t.name === "users_spaced")!;
  assert.equal(spacedTable.fillfactor, 90);
  assert.deepEqual(tables.find((t) => t.name === "users")!.columns.filter((c) => c.primaryKey).map((c) => c.name), ["id"]);
  assert.deepEqual(foreignKeys.map((f) => [f.from.table, f.from.columns, f.to.table, f.to.columns]), [["orders", ["user_id"], "users", ["id"]]]);

  const users = { schema: "public", table: "users" };
  const second = await post<Rows>("/browse/rows", { ...users, page: 1, sort: { column: "id", desc: false } });
  assert.deepEqual(second.columns.slice(0, 4), ["ctid", "xmin", "xmax", "id"]);
  assert.deepEqual([second.rows.length, second.rows[0]![3], second.more], [50, "51", true]);
  const one = await post<Rows>("/browse/rows", { ...users, page: 0, where: "id = 520 -- comment" });
  assert.deepEqual([one.rows.length, one.more], [1, false]);
  const [, block, lp] = /^\((\d+),(\d+)\)$/.exec(one.rows[0]![0]!)!;
  const { body } = await inspect(tables.find((t) => t.name === "users")!.relfilenode!, Number(block));
  assert.ok(body.kind === "heap" && body.items.find((i) => i.lp === Number(lp))!.values![0] === "520", "the ctid leads to the row on its page");

  const refused = [
    "DELETE FROM users", "SELECT 1; DROP TABLE users", "SELECT 1; COMMIT; DROP TABLE users",
    "WITH d AS (DELETE FROM users RETURNING *) SELECT * FROM d", "SELECT * FROM users FOR UPDATE",
    "SELECT pg_read_file('/etc/passwd')", "SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE usesysid = 10", "SELECT nope",
  ];
  for (const sql of refused) {
    const res = await fetch(`${API}/browse/sql`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ sql }) });
    console.log(`  refused: ${sql}\n    ${((await res.json()) as { message: string }).message}`);
    assert.equal(res.status, 400, sql);
  }
  const sneaky = await fetch(`${API}/browse/rows`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ ...users, page: 0, where: "true); DROP TABLE users; --" }) });
  assert.equal(sneaky.status, 400);
  assert.equal((await post<Rows>("/browse/sql", { sql: "SELECT count(*) FROM users;" })).rows[0]![0], "1000000");
  assert.equal((await get<RunListItem[]>("/runs"))[0]!.id, runsBefore, "browsing is not in the history");
}
console.log("\nAll checks passed.");

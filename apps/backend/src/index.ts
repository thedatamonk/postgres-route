import { readFile } from "node:fs/promises";
import Fastify from "fastify";
import type { RowsRequest } from "@pgroute/shared";
import { agent } from "./agent.ts";
import { readCatalog, runReadOnly, tableRows } from "./browse.ts";
import { admin, browser, query, traced } from "./db.ts";
import { readPage } from "./page.ts";
import { traceSql } from "./run.ts";
import { getTrace, listRuns, saveTrace } from "./store.ts";

const app = Fastify({ logger: { level: "info" } });

// This API runs any SQL as superuser and has no login. The port is bound to
// 127.0.0.1, and this check stops web pages open in the browser from using it.
const LOCAL = /^(localhost|127\.0\.0\.1)(:\d+)?$/;
app.addHook("onRequest", async (req, reply) => {
  const origin = req.headers.origin;
  const originHost = origin === undefined ? "localhost" : URL.canParse(origin) ? new URL(origin).host : "";
  if (!LOCAL.test(req.headers.host ?? "") || !LOCAL.test(originHost))
    return reply.code(403).send({ error: "only local requests are allowed" });
});

// One thing at a time: a trace only makes sense if nothing else is running.
let queue: Promise<unknown> = Promise.resolve();
function exclusive<T>(task: () => Promise<T>): Promise<T> {
  const result = queue.then(task);
  queue = result.catch(() => {});
  return result;
}
const run = (sql: string) => exclusive(async () => saveTrace(await traceSql(sql)));

app.post<{ Body: { sql: string } }>(
  "/runs",
  { schema: { body: { type: "object", required: ["sql"], properties: { sql: { type: "string", minLength: 1 } } } } },
  (req) => run(req.body.sql),
);
app.get("/runs", async () => listRuns());
app.get<{ Params: { id: string } }>("/runs/:id", async (req, reply) => {
  return getTrace(Number(req.params.id)) ?? reply.code(404).send({ error: "no such run" });
});

/** What one page holds right now. Reading it loads it into the buffer pool, so it waits for any trace to finish. */
app.get<{ Params: { rel: number; fork: number; block: number } }>(
  "/pages/:rel/:fork/:block",
  {
    schema: {
      params: {
        type: "object",
        properties: {
          rel: { type: "integer", minimum: 1, maximum: 4294967295 },
          fork: { type: "integer", minimum: 0, maximum: 3 },
          block: { type: "integer", minimum: 0, maximum: 4294967294 },
        },
      },
    },
  },
  async (req, reply) =>
    (await exclusive(() => readPage(req.params))) ??
    reply.code(404).send({ error: "This page no longer exists. Its table was probably reloaded or rewritten since this run." }),
);

// The Data tab. Not traced and not kept, but these wait for a running trace, because they use the same caches.
app.get("/catalog", () => exclusive(readCatalog));
app.post<{ Body: RowsRequest }>(
  "/browse/rows",
  {
    schema: {
      body: {
        type: "object",
        required: ["schema", "table", "page"],
        properties: {
          schema: { type: "string" },
          table: { type: "string" },
          where: { type: "string" },
          sort: { type: "object", required: ["column", "desc"], properties: { column: { type: "string" }, desc: { type: "boolean" } } },
          page: { type: "integer", minimum: 0, maximum: 1e9 },
        },
      },
    },
  },
  (req) => exclusive(() => tableRows(req.body)),
);
app.post<{ Body: { sql: string } }>(
  "/browse/sql",
  { schema: { body: { type: "object", required: ["sql"], properties: { sql: { type: "string", minLength: 1 } } } } },
  (req) => exclusive(() => runReadOnly(req.body.sql)),
);

app.post("/actions/checkpoint", () => run("CHECKPOINT"));
app.post("/actions/vacuum", () => run("VACUUM"));

/** Empty the buffer pool and the Linux page cache, so the next run starts cold. */
app.post("/actions/drop-caches", () =>
  exclusive(async () => {
    const [pool] = await query("SELECT * FROM pg_buffercache_evict_all()");
    await agent.dropCaches();
    // A session also remembers catalog data and index root pages. A new one starts cold.
    await traced.close();
    return { ok: true, pool };
  }),
);

/** Drop and reload the sample tables (phase0/seed.sql). Other tables are left alone. */
async function seed() {
  const sql = await readFile("seed.sql", "utf8");
  // VACUUM cannot share a message with other statements, so send them one by one.
  // ponytail: splits on ";" at a line end, fine for our own seed file.
  for (const statement of sql.split(/;\s*$/m)) if (statement.trim()) await query(statement);
}
app.post("/actions/reset-data", () => exclusive(async () => { await seed(); return { ok: true }; }));

const [found] = await query<{ ok: boolean }>("SELECT to_regclass('public.users') IS NOT NULL AS ok");
if (!found!.ok) {
  app.log.info("first start: loading the sample data");
  await seed();
}
await app.listen({ host: "0.0.0.0", port: 4000 });

for (const signal of ["SIGTERM", "SIGINT"] as const)
  process.once(signal, async () => {
    await app.close();
    await Promise.all([traced.close(), admin.close(), browser.close()]);
    process.exit(0);
  });

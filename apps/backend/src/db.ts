// Three long-lived Postgres sessions: one runs the user's SQL and is traced, one
// takes snapshots, and one serves the Data tab. Only the first shows up in a trace.
import pg from "pg";
import type { Trace } from "@pgroute/shared";

const MAX_ROWS = 200;

/** A session that reconnects on next use if it was closed or Postgres restarted. */
class Session {
  #client: pg.Client | null = null;
  #setup: string;
  constructor(setup: string) {
    this.#setup = setup;
  }

  async client(): Promise<pg.Client> {
    if (this.#client) return this.#client;
    const client = new pg.Client({ connectionString: process.env.DATABASE_URL });
    const forget = () => {
      if (this.#client === client) this.#client = null;
    };
    client.on("error", forget);
    client.on("end", forget);
    await client.connect();
    await client.query(this.#setup);
    return (this.#client = client);
  }

  async close(): Promise<void> {
    const client = this.#client;
    this.#client = null;
    await client?.end();
  }
}

// Parallel workers are separate processes that the tracer does not follow.
export const traced = new Session("SET max_parallel_workers_per_gather = 0; SET statement_timeout = '60s'");
// auto_explain logs every plan; keep our own snapshot queries out of the log.
export const admin = new Session("SET auto_explain.log_min_duration = -1");

// For the Data tab. Read-only mode alone would still let a superuser write files with COPY,
// so this session also takes a role that can do nothing but read tables.
// Synchronized scans may start in the middle of a table, which would mix up the pages of the grid.
export const browser = new Session(`
  SET auto_explain.log_min_duration = -1;
  SET statement_timeout = '10s';
  SET synchronize_seqscans = off;
  SET default_transaction_read_only = on;
  SET ROLE pg_read_all_data`);

export async function query<T extends pg.QueryResultRow>(sql: string, values?: unknown[]): Promise<T[]> {
  return (await (await admin.client()).query<T>(sql, values)).rows;
}

export interface SqlOutcome {
  result: Trace["result"];
  command: string | null;
  error: Trace["error"];
}

/** Run the user's SQL once. Keeps the first rows of the last statement; never throws on SQL errors. */
export function runUserSql(client: pg.Client, sql: string): Promise<SqlOutcome> {
  return new Promise((resolve) => {
    // No values, so pg sends one simple-protocol message: several statements
    // are allowed and the query__start probe fires once.
    const config: pg.QueryArrayConfig = {
      text: sql,
      rowMode: "array",
      types: { getTypeParser: () => (v: unknown) => v } as unknown as pg.CustomTypesConfig, // keep Postgres's text
    };
    const q = new pg.Query(config);
    // With a "row" listener pg does not collect rows itself, so a million-row
    // result does not fill this process's memory.
    let current: unknown;
    let rows: (string | null)[][] = [];
    q.on("row", (row: unknown, result: unknown) => {
      if (result !== current) {
        current = result;
        rows = [];
      }
      if (rows.length < MAX_ROWS) rows.push(row as (string | null)[]);
    });
    q.on("end", (res: pg.QueryArrayResult | pg.QueryArrayResult[]) => {
      const last = Array.isArray(res) ? res.at(-1) : res;
      const columns = last?.fields.map((f) => f.name) ?? [];
      resolve({
        result: last?.command
          ? { columns, rows: last === current ? rows : [], rowCount: last.rowCount }
          : null,
        command: last?.command ?? null,
        error: null,
      });
    });
    q.on("error", (err: Error & { code?: string }) =>
      resolve({ result: null, command: null, error: { message: err.message, code: err.code ?? null } }),
    );
    client.query(q);
  });
}

// The Data tab: the list of tables and their rows. Nothing here is traced, and nothing can write.
import pg from "pg";
import type { Catalog, CatalogTable, ForeignKey, Rows, RowsRequest } from "@pgroute/shared";
import { browser } from "./db.ts";

const PAGE_ROWS = 50;
const SQL_ROWS = 200;

async function readOnly<T>(task: (client: pg.Client) => Promise<T>): Promise<T> {
  const client = await browser.client();
  await client.query("BEGIN READ ONLY");
  try {
    return await task(client);
  } catch (err) {
    // A mistake in the SQL is the caller's, not ours.
    throw err instanceof pg.DatabaseError ? Object.assign(new Error(err.message), { statusCode: 400 }) : err;
  } finally {
    await client.query("ROLLBACK").catch(() => {}); // the connection is gone: it reconnects on next use
  }
}

/** The first rows of one query. A cursor accepts nothing but SELECT, WITH, VALUES and TABLE. */
async function fetchRows(client: pg.Client, sql: string, limit: number): Promise<Rows> {
  // "extended" makes Postgres refuse several statements in one message.
  const declare = { text: `DECLARE browse NO SCROLL CURSOR FOR ${sql}`, queryMode: "extended" };
  await client.query(declare);
  const fetch: pg.QueryArrayConfig = {
    text: `FETCH ${limit + 1} FROM browse`,
    rowMode: "array",
    types: { getTypeParser: () => (v: unknown) => v } as unknown as pg.CustomTypesConfig, // keep Postgres's text
  };
  const { fields, rows } = await client.query<(string | null)[]>(fetch);
  return { columns: fields.map((f) => f.name), rows: rows.slice(0, limit), more: rows.length > limit };
}

export const runReadOnly = (sql: string): Promise<Rows> => readOnly((client) => fetchRows(client, sql, SQL_ROWS));

export function tableRows({ schema, table, where, sort, page }: RowsRequest): Promise<Rows> {
  const id = pg.escapeIdentifier;
  // The line break keeps a "--" comment in the filter from swallowing the bracket.
  const filter = where?.trim() ? `WHERE (${where}\n)` : "";
  const order = sort ? `ORDER BY ${id(sort.column)} ${sort.desc ? "DESC" : "ASC"}, ctid` : "";
  return readOnly((client) =>
    // ponytail: OFFSET reads and skips all earlier rows, fine at a million. Use keyset paging if tables get much bigger.
    fetchRows(client, `SELECT ctid, xmin, xmax, * FROM ${id(schema)}.${id(table)} ${filter} ${order} OFFSET ${page * PAGE_ROWS}`, PAGE_ROWS));
}

const USER_SCHEMA = "n.nspname !~ '^pg_' AND n.nspname <> 'information_schema'";

export function readCatalog(): Promise<Catalog> {
  return readOnly(async (client) => {
    const query = async <T extends pg.QueryResultRow>(sql: string) => (await client.query<T>(sql)).rows;
    const [db] = await query<{ name: string }>("SELECT current_database() AS name");
    const schemas = await query<{ name: string }>(`SELECT nspname AS name FROM pg_namespace n WHERE ${USER_SCHEMA} ORDER BY 1`);
    const tables = await query<CatalogTable>(
      `SELECT n.nspname AS schema, c.relname AS name, pg_relation_filenode(c.oid) AS relfilenode,
              obj_description(c.oid, 'pg_class') AS description,
              CASE WHEN c.reltuples >= 0 THEN c.reltuples::float8 END AS "rowEstimate",
              (pg_relation_size(c.oid) / 8192)::float8 AS pages, pg_relation_size(c.oid)::float8 AS bytes,
              pg_total_relation_size(c.oid)::float8 AS "totalBytes",
              coalesce((SELECT option_value::int FROM pg_options_to_table(c.reloptions) WHERE option_name = 'fillfactor'), 100) AS fillfactor,
              coalesce(s.n_dead_tup, 0)::float8 AS "deadRows",
              s.last_vacuum AS "lastVacuum", s.last_autovacuum AS "lastAutovacuum",
              s.last_analyze AS "lastAnalyze", s.last_autoanalyze AS "lastAutoanalyze",
              (SELECT coalesce(json_agg(json_build_object(
                  'name', a.attname, 'type', format_type(a.atttypid, a.atttypmod), 'nullable', NOT a.attnotnull,
                  'default', pg_get_expr(d.adbin, d.adrelid),
                  'primaryKey', EXISTS (SELECT FROM pg_index i WHERE i.indrelid = c.oid AND i.indisprimary AND a.attnum = ANY (i.indkey))
                ) ORDER BY a.attnum), '[]')
               FROM pg_attribute a LEFT JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
               WHERE a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped) AS columns,
              (SELECT coalesce(json_agg(json_build_object(
                  'name', ic.relname, 'method', am.amname, 'unique', i.indisunique, 'primary', i.indisprimary,
                  'columns', ARRAY(SELECT pg_get_indexdef(ic.oid, k, true) FROM generate_series(1, i.indnkeyatts) k),
                  'bytes', pg_relation_size(ic.oid), 'pages', pg_relation_size(ic.oid) / 8192
                ) ORDER BY NOT i.indisprimary, ic.relname), '[]')
               FROM pg_index i JOIN pg_class ic ON ic.oid = i.indexrelid JOIN pg_am am ON am.oid = ic.relam
               WHERE i.indrelid = c.oid) AS indexes
       FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace LEFT JOIN pg_stat_all_tables s ON s.relid = c.oid
       WHERE c.relkind IN ('r', 'm', 'p') AND ${USER_SCHEMA}
       ORDER BY 1, 2`,
    );
    const end = (table: string, key: string) =>
      `(SELECT json_build_object('schema', n.nspname, 'table', c.relname, 'columns',
          ARRAY(SELECT a.attname FROM unnest(f.${key}) WITH ORDINALITY k(num, pos)
                JOIN pg_attribute a ON a.attrelid = c.oid AND a.attnum = k.num ORDER BY k.pos))
        FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE c.oid = f.${table})`;
    const foreignKeys = await query<ForeignKey & pg.QueryResultRow>(
      `SELECT f.conname AS name, ${end("conrelid", "conkey")} AS "from", ${end("confrelid", "confkey")} AS "to"
       FROM pg_constraint f WHERE f.contype = 'f' ORDER BY 1`,
    );
    return { database: db!.name, schemas: schemas.map((s) => s.name), tables, foreignKeys };
  });
}

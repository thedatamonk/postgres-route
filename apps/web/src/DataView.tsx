// The Data tab: what tables there are, and what is in them. Nothing here is traced.
import { useEffect, useState, type ReactNode } from "react";
import type { Catalog, CatalogTable, ForeignKey, PageRef, Rows } from "@pgroute/shared";
import { api } from "./api.ts";
import { bytes, count, num } from "./format.ts";
import { Learn } from "./Learn.tsx";
import { SchemaTree, tableSql } from "./SchemaTree.tsx";

/** One row version to show in the page inspector. */
export interface RowPlace {
  page: PageRef;
  name: string; // of the table
  lp: number | null;
  clicked: number; // when, so that a second click on the same row works too
}

const TABS = ["Overview", "Columns", "Indexes", "Relationships", "Sample data"] as const;
type Tab = (typeof TABS)[number];

interface Props {
  hidden: boolean;
  catalog: Catalog | null;
  error: string | null;
  tableName: string | null; // schema.table
  onTable: (name: string) => void;
  onRefresh: () => void;
  onQuery: (sql: string) => void;
  onRow: (place: RowPlace) => void;
}

export const fullName = (t: { schema: string; name: string }) => `${t.schema}.${t.name}`;

export function DataView({ hidden, catalog, error, tableName, onTable, onRefresh, onQuery, onRow }: Props) {
  const [tab, setTab] = useState<Tab>("Overview");
  const table = catalog?.tables.find((t) => fullName(t) === tableName) ?? catalog?.tables[0];
  return (
    <>
      <aside hidden={hidden}>
        <div className="bar"><h2>Tables</h2><button onClick={onRefresh}>Refresh</button></div>
        {catalog && (
          <SchemaTree catalog={catalog} current={table} onTable={(t) => onTable(fullName(t))} onColumn={(t) => { onTable(fullName(t)); setTab("Columns"); }} />
        )}
      </aside>
      <main hidden={hidden} className="data">
        <p className="hint">Nothing on this tab is traced. Browsing reads pages into Postgres's and Linux's caches, so your next trace may start warmer. <Learn page="data" /></p>
        {error && <p className="error" role="alert">{error}</p>}
        {catalog && !table && <p className="hint">This database has no tables yet.</p>}
        {catalog && table && (
          <section>
            <div className="bar">
              <h2>{table.name} <span>table in {table.schema}</span></h2>
              <button className="right" onClick={() => onQuery(`SELECT * FROM ${tableSql(table)} LIMIT 50`)}>Query this table</button>
            </div>
            <nav className="tabs" aria-label="About this table">
              {TABS.map((t) => <button key={t} aria-current={t === tab ? "page" : undefined} onClick={() => setTab(t)}>{t}</button>)}
            </nav>
            {tab === "Overview" && <Overview table={table} />}
            {tab === "Columns" && <Columns table={table} keys={catalog.foreignKeys} onTable={onTable} />}
            {tab === "Indexes" && <Indexes table={table} />}
            {tab === "Relationships" && <Relationships table={table} keys={catalog.foreignKeys} onTable={onTable} />}
            {tab === "Sample data" && <SampleData key={fullName(table)} table={table} catalog={catalog} onRow={onRow} />}
          </section>
        )}
      </main>
    </>
  );
}

function Table({ heads, rows }: { heads: ReactNode[]; rows: ReactNode[][] }) {
  return (
    <div className="scroll" tabIndex={0} role="region" aria-label="Table">
      <table>
        <thead><tr>{heads.map((h, i) => <th key={i}>{h}</th>)}</tr></thead>
        <tbody>{rows.map((r, i) => <tr key={i}>{r.map((c, j) => <td key={j}>{c}</td>)}</tr>)}</tbody>
      </table>
    </div>
  );
}

function Overview({ table: t }: { table: CatalogTable }) {
  const when = (by: string | null, auto: string | null) => {
    const last = [by, auto].filter((x) => x !== null).sort().at(-1);
    return last ? `${new Date(last).toLocaleString()}${last === auto ? " (autovacuum)" : ""}` : "never";
  };
  const facts: [string, ReactNode, string][] = [
    ["Rows", t.rowEstimate === null ? "unknown" : `about ${num(t.rowEstimate)}`, "Postgres's estimate from the last vacuum or analyze"],
    ["Pages", num(t.pages), "8 KB each"],
    ["Size", bytes(t.bytes), `${bytes(t.totalBytes)} with indexes`],
    ["Fillfactor", `${t.fillfactor}%`, "how full Postgres fills a page when adding rows"],
    ["Dead rows", num(t.deadRows), "old row versions waiting for a vacuum, an estimate"],
    ["Last vacuum", when(t.lastVacuum, t.lastAutovacuum), "removes dead rows"],
    ["Last analyze", when(t.lastAnalyze, t.lastAutoanalyze), "refreshes the estimates the planner uses"],
  ];
  return (
    <>
      <p className="description">{t.description ?? <span className="hint">No description. You can add one with COMMENT ON TABLE.</span>}</p>
      <Table heads={["", "Value", "What it means"]} rows={facts} />
    </>
  );
}

function TableLink({ end, onTable }: { end: ForeignKey["to"]; onTable: (name: string) => void }) {
  return <><button className="link" onClick={() => onTable(`${end.schema}.${end.table}`)}>{end.table}</button>({end.columns.join(", ")})</>;
}
const isEnd = (end: ForeignKey["to"], t: CatalogTable) => end.schema === t.schema && end.table === t.name;

function Columns({ table, keys, onTable }: { table: CatalogTable; keys: ForeignKey[]; onTable: (name: string) => void }) {
  return (
    <Table
      heads={["Name", "Type", "Can be null", "Default", "Key"]}
      rows={table.columns.map((c) => [
        c.name, c.type, c.nullable ? "yes" : "no", c.default ?? "",
        <>
          {c.primaryKey && <em>PK</em>}
          {keys.filter((k) => isEnd(k.from, table) && k.from.columns.includes(c.name)).map((k) => (
            <span key={k.name}><em>FK</em>to <TableLink end={k.to} onTable={onTable} /></span>
          ))}
        </>,
      ])}
    />
  );
}

function Indexes({ table }: { table: CatalogTable }) {
  if (table.indexes.length === 0) return <p className="hint empty">No indexes. Every lookup has to read the whole table.</p>;
  return (
    <Table
      heads={["Name", "Columns", "Type", "Size", "Pages", "Unique"]}
      rows={table.indexes.map((i) => [<>{i.name} {i.primary && <em>primary key</em>}</>, i.columns.join(", "), i.method, bytes(i.bytes), num(i.pages), i.unique ? "yes" : "no"])}
    />
  );
}

function Relationships({ table, keys, onTable }: { table: CatalogTable; keys: ForeignKey[]; onTable: (name: string) => void }) {
  const list = (title: string, none: string, found: ForeignKey[], row: (k: ForeignKey) => ReactNode) => (
    <>
      <h3>{title}</h3>
      {found.length === 0 ? <p className="hint">{none}</p> : <ul className="keys">{found.map((k) => <li key={k.name}>{row(k)} <span className="hint">{k.name}</span></li>)}</ul>}
    </>
  );
  return (
    <>
      {list("This table points to", "It has no foreign keys.", keys.filter((k) => isEnd(k.from, table)),
        (k) => <code>{k.from.columns.join(", ")} to <TableLink end={k.to} onTable={onTable} /></code>)}
      {list("Tables that point here", "No other table refers to it.", keys.filter((k) => isEnd(k.to, table)),
        (k) => <code><TableLink end={k.from} onTable={onTable} /> to {k.to.columns.join(", ")}</code>)}
    </>
  );
}

const cell = (v: string | null) => (v === null ? <span className="null">NULL</span> : <span className="value" title={v}>{v}</span>);
const HIDDEN = 3; // ctid, xmin, xmax come first. An xmax of 0 means there is none.

function SampleData({ table, catalog, onRow }: { table: CatalogTable; catalog: Catalog; onRow: (place: RowPlace) => void }) {
  const [filter, setFilter] = useState(""); // what is typed
  const [request, setRequest] = useState({ where: "", sort: null as { column: string; desc: boolean } | null, page: 0 });
  const [rows, setRows] = useState<Rows | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [withTx, setWithTx] = useState(false);

  // Also after the catalog was read again, because the rows may have changed as well.
  useEffect(() => {
    let current = true;
    setBusy(true);
    const { where, sort, page } = request;
    api.rows({ schema: table.schema, table: table.name, where, page, ...(sort && { sort }) })
      .then((r) => { if (current) { setRows(r); setError(null); } }, (err: Error) => { if (current) { setRows(null); setError(err.message); } })
      .finally(() => { if (current) setBusy(false); });
    return () => { current = false; };
  }, [request, catalog]);

  const { sort, page } = request;
  const sortBy = (column: string) => setRequest({ ...request, page: 0, sort: { column, desc: sort?.column === column && !sort.desc } });
  const place = (ctid: string) => {
    const [block, lp] = ctid.slice(1, -1).split(",").map(Number) as [number, number];
    const text = `${num(block)}, ${lp}`;
    return table.relfilenode === null ? text : (
      <button className="link" title="Show this row inside its page" onClick={() => onRow({ page: { rel: table.relfilenode!, fork: 0, block }, name: table.name, lp, clicked: Date.now() })}>{text}</button>
    );
  };
  const head = (column: string, label = column) => (
    <button className="link" onClick={() => sortBy(column)}>{label}{sort?.column === column && (sort.desc ? " ↓" : " ↑")}</button>
  );
  const from = withTx ? 1 : HIDDEN;
  return (
    <>
      <form className="filter" onSubmit={(e) => { e.preventDefault(); setRequest({ ...request, where: filter, page: 0 }); }}>
        <label htmlFor="where">WHERE</label>
        <input id="where" value={filter} onChange={(e) => setFilter(e.target.value)} placeholder={`${table.columns[0]?.name ?? "id"} = 520`} spellCheck={false} />
        <button>Filter</button>
        <label><input type="checkbox" checked={withTx} onChange={(e) => setWithTx(e.target.checked)} /> Show xmin and xmax</label>
      </form>
      {error && <p className="error" role="alert">{error}</p>}
      {rows && (
        <div aria-busy={busy}>
          <p className="hint">ctid is where the row is: page, slot. Click one to see the row inside its page. Click a column name to sort.</p>
          <Table
            heads={[head("ctid", "ctid (page, slot)"), ...rows.columns.slice(from).map((c) => head(c))]}
            rows={rows.rows.map((r) => [place(r[0]!), ...r.slice(from).map((v, i) => (from + i === 2 && v === "0" ? "" : cell(v)))])}
          />
          <div className="pager">
            <button disabled={page === 0 || busy} onClick={() => setRequest({ ...request, page: page - 1 })}>Previous 50</button>
            <button disabled={!rows.more || busy} onClick={() => setRequest({ ...request, page: page + 1 })}>Next 50</button>
            <span className="hint">{rows.rows.length ? `Rows ${num(page * 50 + 1)} to ${num(page * 50 + rows.rows.length)}` : "No rows"}</span>
          </div>
        </div>
      )}
      {!rows && busy && <p className="hint">Loading...</p>}
      <ReadOnlySql table={table} />
    </>
  );
}

function ReadOnlySql({ table }: { table: CatalogTable }) {
  const [sql, setSql] = useState(`SELECT count(*) FROM ${tableSql(table)}`);
  const [rows, setRows] = useState<Rows | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  async function run() {
    if (busy || !sql.trim()) return;
    setBusy(true);
    setError(null);
    try {
      setRows(await api.browse(sql));
    } catch (err) {
      setRows(null);
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <h3><label htmlFor="browse-sql">Read-only SQL</label></h3>
      <p className="hint">One SELECT, not traced, at most 10 seconds. To change data or to see what a query does, use the workbench.</p>
      <textarea id="browse-sql" rows={3} spellCheck={false} value={sql} onChange={(e) => setSql(e.target.value)}
        onKeyDown={(e) => { if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) { e.preventDefault(); void run(); } }} />
      <button onClick={() => void run()} disabled={busy || !sql.trim()}>{busy ? "Running..." : "Run without tracing"}</button>
      {error && <p className="error" role="alert">{error}</p>}
      {rows && (
        <>
          <p className="hint">{rows.more ? `The first ${num(rows.rows.length)} rows` : count(rows.rows.length, "row")}</p>
          <Table heads={rows.columns} rows={rows.rows.map((r) => r.map(cell))} />
        </>
      )}
    </>
  );
}

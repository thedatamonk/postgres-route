import { useState } from "react";
import type { Catalog, CatalogColumn, CatalogTable } from "@pgroute/shared";

/** Quoted only where SQL needs it. Reserved words are not covered: Postgres will say so. */
const ident = (name: string) => (/^[a-z_][a-z0-9_$]*$/.test(name) ? name : `"${name.replaceAll('"', '""')}"`);
export const columnSql = (column: CatalogColumn) => ident(column.name);
export const tableSql = (t: { schema: string; name: string }) => (t.schema === "public" ? "" : `${ident(t.schema)}.`) + ident(t.name);

/** Database > schemas > tables > columns and indexes, with a search box. */
export function SchemaTree({ catalog, current, onTable, onColumn }: {
  catalog: Catalog; current?: CatalogTable | undefined; onTable: (t: CatalogTable) => void; onColumn: (t: CatalogTable, c: CatalogColumn) => void;
}) {
  const [search, setSearch] = useState("");
  const wanted = search.trim().toLowerCase();
  const fits = (name: string) => name.toLowerCase().includes(wanted);
  const inside = (t: CatalogTable) => [...t.columns, ...t.indexes].some((x) => fits(x.name));
  const shown = catalog.tables.filter((t) => fits(t.name) || inside(t));
  return (
    <div className="tree">
      <input type="search" placeholder="Search tables and columns" aria-label="Search tables and columns" value={search} onChange={(e) => setSearch(e.target.value)} />
      {wanted && shown.length === 0 && <p className="hint">Nothing matches.</p>}
      <details open>
        <summary>{catalog.database} <span>database</span></summary>
        {catalog.schemas.filter((s) => !wanted || shown.some((t) => t.schema === s)).map((schema) => (
          <details key={schema} open>
            <summary>{schema} <span>schema</span></summary>
            {shown.filter((t) => t.schema === schema).map((t) => (
              // The key changes with the search, so a match inside a table opens it.
              <details key={`${t.name} ${wanted}`} open={wanted !== "" && inside(t)}>
                <summary>
                  <button className="link" aria-current={t === current} onClick={() => onTable(t)}>{t.name}</button>
                </summary>
                <ul>
                  {t.columns.map((c) => (
                    <li key={c.name}><button className="link" onClick={() => onColumn(t, c)}>{c.name}</button> <span>{c.type}{c.primaryKey && ", PK"}</span></li>
                  ))}
                  {t.indexes.map((i) => <li key={i.name}>{i.name} <span>index</span></li>)}
                </ul>
              </details>
            ))}
          </details>
        ))}
      </details>
    </div>
  );
}

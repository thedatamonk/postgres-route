import type { PageRef, Trace } from "@pgroute/shared";
import { bytes, count, duration, num } from "./format.ts";
import { sameFile, samePage, type CacheState, type FileMap } from "./maps.ts";
import { describeMark, forkName, type Mark, type Names } from "./model.ts";

export function Summary({ trace, fileReads }: { trace: Trace; fileReads: number }) {
  const s = trace.summary;
  const walBytes = trace.wal.records.reduce((n, r) => n + (r.cause === "request" ? r.length : 0), 0);
  const partial = trace.wal.total > trace.wal.records.length;
  const facts: [string, string, string?][] = [
    ["Query time", s.duration_ms === null ? "none" : `${s.duration_ms.toFixed(s.duration_ms < 10 ? 2 : 1)} ms`],
    ["Pages hit", num(s.hits), "hit"],
    ["Pages missed", num(s.misses), "miss"],
    ["File reads", num(fileReads)],
    ["WAL records", num(s.walRecords)],
    ["WAL size", `${partial ? "over " : ""}${bytes(walBytes)}`],
    ["Pages dirtied", num(s.becameDirty)],
    ["Rows", s.rowCount === null ? "none" : num(s.rowCount)],
  ];
  return (
    <section className="summary">
      <code className="sql">{trace.sql}</code>
      {trace.error && (
        <div className="error" role="alert">
          <strong>The SQL failed.</strong> {trace.error.message}
          {trace.error.code && <code> {trace.error.code}</code>}
        </div>
      )}
      <dl>
        {facts.map(([label, value, tone]) => (
          <div key={label} className={tone}>
            <dt>{label}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
      {trace.catalog.requests > 0 && (
        <p className="note">
          Not counted above: system catalog lookups, {count(trace.catalog.requests, "page request")},{" "}
          {count(trace.catalog.misses, "miss", "misses")}, {count(s.fileReads - fileReads, "file read")}.
        </p>
      )}
      {trace.notes.map((n) => <p key={n} className="note">{n}</p>)}
    </section>
  );
}

export function ResultTable({ trace }: { trace: Trace }) {
  const r = trace.result;
  if (!r || r.columns.length === 0) return null;
  const more = r.rowCount !== null && r.rowCount > r.rows.length;
  return (
    <details className="panel" open>
      <summary>
        <h2>Result</h2> <span>{count(r.rowCount ?? r.rows.length, "row")}{more && `, first ${r.rows.length} shown`}</span>
      </summary>
      <div className="scroll">
        <table>
          <thead><tr>{r.columns.map((c, i) => <th key={i}>{c}</th>)}</tr></thead>
          <tbody>
            {r.rows.map((row, i) => (
              <tr key={i}>{row.map((v, j) => <td key={j}>{v ?? <span className="null">NULL</span>}</td>)}</tr>
            ))}
          </tbody>
        </table>
      </div>
    </details>
  );
}

export function SelectedPage({ trace, names, page, mark, map }: {
  trace: Trace; names: Names; page: PageRef | null; mark: Mark | null; map: FileMap | undefined;
}) {
  const mapped = page && map && sameFile(map.file, page) ? map : null;
  const requests = page ? trace.pages.filter((p) => samePage(p, page)) : [];
  const hits = requests.filter((p) => p.hit).length;
  const pool = (s: CacheState) => ["no", "yes, clean", "yes, dirty"][s.pool[page!.block] ?? 0];
  const os = (s: CacheState) => ["no", "yes", "partly"][s.os[page!.block] ?? 0];
  const changes = mapped ? [...(mapped.poolChanges.get(page!.block) ?? []), ...(mapped.osChanges.get(page!.block) ?? [])] : [];
  return (
    <section className="selected" aria-live="polite">
      <h2>Selected page</h2>
      {!mark && !page && <p>Click an event or a page in the maps.</p>}
      {mark && <p className="event">{describeMark(mark, names)}<br />at {duration(mark.t1)}</p>}
      {mark && !page && <p>This event is not about one page.</p>}
      {page && (
        <dl>
          <dt>Relation</dt><dd>{forkName(page, names)}</dd>
          <dt>Block</dt><dd>{num(page.block)}</dd>
          {mapped && (
            <>
              <dt>Requests in this run</dt><dd>{num(requests.length)} ({count(hits, "hit")})</dd>
              <dt>Buffer pool before</dt><dd>{pool(mapped.before)}</dd>
              <dt>Buffer pool after</dt><dd>{pool(mapped.after)}</dd>
              <dt>OS cache before</dt><dd>{os(mapped.before)}</dd>
              <dt>OS cache after</dt><dd>{os(mapped.after)}</dd>
            </>
          )}
        </dl>
      )}
      {changes.length > 0 && <ul>{changes.map((c) => <li key={c.what}>It {c.what}: {CAUSE[c.cause]}.</li>)}</ul>}
    </section>
  );
}

const CAUSE = {
  request: "done by this request",
  readahead: "Linux read it ahead of time",
  background: "done in the background",
};

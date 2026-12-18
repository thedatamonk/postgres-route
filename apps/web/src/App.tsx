import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { Catalog, PageRef, RunListItem, RunSummary, Trace, WalRecord } from "@pgroute/shared";
import { api, type Action } from "./api.ts";
import { CacheMaps } from "./CacheMaps.tsx";
import { DataView, type RowPlace } from "./DataView.tsx";
import { EventList } from "./EventList.tsx";
import { count, num } from "./format.ts";
import { buildFileMap, groupOf, initialGroups, sameFile, touchedFiles, type FileRef } from "./maps.ts";
import { buildModel, relationNames, type Mark, type Range } from "./model.ts";
import { Learn } from "./Learn.tsx";
import { PageInspector } from "./PageInspector.tsx";
import { PlanTree } from "./PlanTree.tsx";
import { columnSql, SchemaTree, tableSql } from "./SchemaTree.tsx";
import { ResultTable, SelectedPage, Summary } from "./Panels.tsx";
import { Timeline } from "./Timeline.tsx";
import type { TourRuns } from "./tour/fill.ts";
import { steps } from "./tour/steps.ts";
import { Tour } from "./tour/Tour.tsx";
import { WalPanel } from "./WalPanel.tsx";

const oneLine = (s: RunSummary): string =>
  s.ok
    ? [
        s.duration_ms !== null && `${s.duration_ms.toFixed(1)} ms`,
        s.misses > 0 && count(s.misses, "miss", "misses"),
        s.hits > 0 && count(s.hits, "hit"),
        s.walRecords > 0 && `${num(s.walRecords)} WAL`,
      ].filter(Boolean).join(", ")
    : "failed";

const TOUR_SEEN = "postgres-route.tour-seen";

// SQL after which the list of tables may be out of date.
const CHANGES_CATALOG = /\b(create|alter|drop|truncate|comment|reindex|cluster|refresh|vacuum)\b/i;

const tableFromHash = () => /^#table=(.+)$/.exec(decodeURIComponent(location.hash))?.[1] ?? null;
const runFromHash = () => Number(/^#run=(\d+)$/.exec(location.hash)?.[1] ?? 0);

export function App() {
  const [sql, setSql] = useState("SELECT * FROM users WHERE id = 520");
  const [runs, setRuns] = useState<RunListItem[]>([]);
  const [trace, setTrace] = useState<Trace | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [message, setMessage] = useState<{ text: string; bad: boolean } | null>(null);
  const [confirmReset, setConfirmReset] = useState(false);
  const [tour, setTour] = useState<{ index: number; runs: TourRuns } | null>(null);
  const [view, setView] = useState<"workbench" | "data">(tableFromHash() ? "data" : "workbench");
  const [dataOpened, setDataOpened] = useState(false); // once opened, the tab keeps its state
  const [catalog, setCatalog] = useState<Catalog | null>(null);
  const [catalogError, setCatalogError] = useState<string | null>(null);
  const [tableName, setTableName] = useState(tableFromHash);
  const [jump, setJump] = useState<RowPlace | null>(null); // a row picked on the Data tab
  const editor = useRef<HTMLTextAreaElement>(null);
  const latest = useRef(0); // only the newest request may change the page

  async function perform<T>(label: string, work: () => Promise<T>, done: (value: T) => void) {
    const ticket = ++latest.current;
    setBusy(label);
    setMessage(null);
    setConfirmReset(false);
    try {
      const value = await work();
      if (ticket === latest.current) done(value);
    } catch (err) {
      if (ticket === latest.current) setMessage({ text: (err as Error).message, bad: true });
    } finally {
      if (ticket === latest.current) setBusy(null);
    }
  }

  const show = (t: Trace) => {
    setTrace(t);
    setJump(null);
  };
  useEffect(() => {
    if (view === "data") {
      if (tableName) history.replaceState(null, "", `#table=${encodeURIComponent(tableName)}`);
    } else if (trace) history.replaceState(null, "", `#run=${trace.id}`);
  }, [view, tableName, trace]);

  // Reading the catalog warms the caches a little, so this only happens when the tables are on screen
  // or may have changed, and not after every run.
  const loadCatalog = () => api.catalog().then((c) => { setCatalog(c); setCatalogError(null); }, (err: Error) => setCatalogError(err.message));
  function openData() {
    setView("data");
    setDataOpened(true);
    void loadCatalog();
  }
  /** Put a name into the SQL box where the cursor is. */
  function insert(text: string) {
    const box = editor.current!;
    const before = box.value.slice(0, box.selectionStart);
    box.setRangeText((/[^\s(.]$/.test(before) ? " " : "") + text, box.selectionStart, box.selectionEnd, "end");
    setSql(box.value);
    box.focus();
  }
  function showRow(place: RowPlace) {
    setJump(place);
    setView("workbench");
  }
  const showNew = (t: Trace) => {
    show(t);
    setRuns((old) => [{ id: t.id, sql: t.sql, time: t.time, summary: t.summary }, ...old]);
    if (catalog && CHANGES_CATALOG.test(t.sql)) void loadCatalog();
  };
  const open = (id: number) => perform("Loading", () => api.trace(id), show);
  const run = () => {
    if (sql.trim() && !busy) void perform("Running", () => api.run(sql), showNew);
  };
  const act = (name: Action, label: string, doneText: string) =>
    perform(label, () => api.action(name), (value) => {
      if ("events" in value) showNew(value);
      if (catalog && name === "reset-data") void loadCatalog();
      setMessage({ text: doneText, bad: false });
    });

  function startTour() {
    localStorage.setItem(TOUR_SEEN, "yes");
    setView("workbench");
    setMessage(null);
    setTour({ index: 0, runs: {} });
  }
  /** Move to a step and show the run it talks about. This never runs any SQL. */
  function goToStep(index: number) {
    if (!tour) return;
    setTour({ ...tour, index });
    setMessage(null);
    const shown = tour.runs[steps[index]!.shows!];
    if (shown && shown.id !== trace?.id) show(shown);
  }
  function runStep() {
    const step = steps[tour!.index]!;
    if (!step.run || !step.shows || busy) return;
    const { first, sql: stepSql } = step.run;
    const name = step.shows;
    setSql(stepSql);
    void perform("Running", async () => {
      if (first) await api.action(first);
      return api.run(stepSql);
    }, (t) => {
      showNew(t);
      if (t.error) setMessage({ text: `The SQL failed: ${t.error.message}`, bad: true });
      else setTour((old) => old && { ...old, runs: { ...old.runs, [name]: t } });
    });
  }

  useEffect(() => {
    if (view === "data") openData();
    else if (!localStorage.getItem(TOUR_SEEN)) startTour();
    void perform("Loading", api.runs, (list) => {
      setRuns(list);
      const id = runFromHash() || list[0]?.id;
      if (id) void open(id);
    });
  }, []);

  return (
    <div className="app">
      <header>
        <h1>postgres-route</h1>
        <nav aria-label="Views">
          <button aria-current={view === "workbench" ? "page" : undefined} onClick={() => setView("workbench")}>Workbench</button>
          <button aria-current={view === "data" ? "page" : undefined} disabled={!!tour} onClick={openData}>Data</button>
        </nav>
        <p role="status" className={message?.bad ? "bad" : ""}>{busy ? `${busy}...` : message?.text}</p>
        {view === "data" ? <Learn page="data">Docs</Learn> : <Learn page="index">Docs</Learn>}
        <button onClick={startTour} disabled={!!busy || !!tour}>Take the tour</button>
      </header>

      <aside hidden={view !== "workbench"}>
        <label htmlFor="sql">SQL</label>
        <textarea
          ref={editor} id="sql" rows={6} spellCheck={false} value={sql}
          onChange={(e) => setSql(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
              e.preventDefault();
              run();
            }
          }}
        />
        <button className="primary" onClick={run} disabled={!!busy || !sql.trim()}>
          Run and trace <kbd>Cmd/Ctrl Enter</kbd>
        </button>
        <details className="schema" onToggle={(e) => { if (e.target === e.currentTarget && e.currentTarget.open && !catalog) void loadCatalog(); }}>
          <summary>Tables</summary>
          <p className="hint">Click a name to add it to your SQL.</p>
          {catalogError && <p className="error" role="alert">{catalogError}</p>}
          {catalog && <SchemaTree catalog={catalog} onTable={(t) => insert(tableSql(t))} onColumn={(_, c) => insert(columnSql(c))} />}
        </details>
        <div className="actions">
          <button disabled={!!busy} onClick={() => act("drop-caches", "Dropping caches", "Caches are empty. The next run starts cold.")}>Drop caches</button>
          <button disabled={!!busy} onClick={() => act("checkpoint", "Checkpoint", "Checkpoint done.")}>Checkpoint</button>
          <button disabled={!!busy} onClick={() => act("vacuum", "Vacuum", "Vacuum done.")}>Vacuum</button>
          <button
            disabled={!!busy} className={confirmReset ? "danger" : ""}
            onClick={() => confirmReset ? act("reset-data", "Reloading the sample tables", "Sample data reloaded.") : setConfirmReset(true)}
            onBlur={() => setConfirmReset(false)}
          >
            {confirmReset ? "Lose edits?" : "Reset data"}
          </button>
        </div>
        {confirmReset && <p className="hint">This reloads users, users_spaced and orders, and your changes to them are lost. Click again to confirm.</p>}

        <h2>History</h2>
        {runs.length === 0 && <p className="hint">Every run you make is kept here.</p>}
        <ol className="history">
          {runs.map((r) => (
            <li key={r.id}>
              <button aria-current={r.id === trace?.id} onClick={() => { setSql(r.sql); void open(r.id); }}>
                <code>{r.sql}</code>
                <span className={r.summary.ok ? "" : "bad"}>{oneLine(r.summary)}</span>
              </button>
            </li>
          ))}
        </ol>
      </aside>

      <main hidden={view !== "workbench"}>
        {trace ? <TraceView key={trace.id} trace={trace} jump={jump} mapName={tour ? steps[tour.index]!.map : undefined} pageOf={tour ? steps[tour.index]!.page : undefined} /> : jump ? <PageInspector trace={null} names={() => jump.name} page={jump.page} jump={jump} onPage={(page) => setJump({ ...jump, page, lp: null })} />
          : !busy && <p className="hint">Run some SQL to see what it does.</p>}
      </main>

      {dataOpened && (
        <DataView
          hidden={view !== "data"} catalog={catalog} error={catalogError} tableName={tableName}
          onTable={setTableName} onRefresh={() => void loadCatalog()} onRow={showRow}
          onQuery={(text) => { setSql(text); setView("workbench"); }}
        />
      )}

      {tour && (
        <Tour
          index={tour.index} runs={tour.runs} busy={!!busy} error={message?.bad ? message.text : null}
          onGo={goToStep} onRun={runStep} onExit={() => setTour(null)}
        />
      )}
    </div>
  );
}

/** What the user picked: an event, a WAL record, or just a page. */
interface Selection {
  page: PageRef | null;
  mark: Mark | null;
  record: WalRecord | null;
}

/**
 * mapName: the tour asks for this table or index in the cache maps.
 * jump: a row picked on the Data tab, to show in the page inspector.
 * pageOf: the tour asks to select the page of this table that the request changed.
 */
function TraceView({ trace, jump, mapName, pageOf }: { trace: Trace; jump: RowPlace | null; mapName: string | undefined; pageOf: string | undefined }) {
  const model = useMemo(() => buildModel(trace), [trace]);
  const names = useMemo(() => {
    const known = relationNames(trace);
    return (rel: number) => (rel === jump?.page.rel ? jump.name : known(rel));
  }, [trace, jump]);
  const files = useMemo(() => touchedFiles(trace, model), [trace, model]);
  const [range, setRange] = useState<Range>([0, model.end]);
  const [selected, setSelected] = useState<Selection>({ page: null, mark: null, record: null });
  const [onlyPage, setOnlyPage] = useState<PageRef | null>(null); // event list filter

  const [file, setFile] = useState(files[0]);
  const map = useMemo(() => file && buildFileMap(trace, model, file), [trace, model, file]);
  const [groups, setGroups] = useState<number[]>(() => (map ? initialGroups(map) : []));

  function showFile(next: FileRef) {
    setFile(next);
    setGroups(initialGroups(buildFileMap(trace, model, next)));
  }
  useLayoutEffect(() => {
    const wanted = mapName && files.find((f) => f.fork === 0 && names(f.rel) === mapName);
    if (wanted) showFile(wanted);
  }, [mapName]);
  useLayoutEffect(() => {
    const changed = pageOf && trace.wal.records.filter((r) => r.cause === "request").flatMap((r) => r.blocks).find((b) => b.fork === 0 && names(b.rel) === pageOf);
    if (changed) selectPage(changed);
  }, [pageOf]);

  useLayoutEffect(() => {
    if (!jump) return;
    setSelected({ page: jump.page, mark: null, record: null });
    showInMaps(jump.page);
  }, [jump]);

  /** Show a page in the maps, opening its table and its 64 pages if needed. */
  function showInMaps(page: PageRef | null) {
    const target = page && files.find((f) => sameFile(f, page));
    if (!page || !target) return; // a page the maps do not cover, such as a catalog page
    const group = groupOf(page.block);
    if (!file || !sameFile(file, target)) {
      setFile(target);
      setGroups([group]);
    } else if (!groups.includes(group)) setGroups([group]);
  }
  const only = ({ rel, fork, block }: PageRef): PageRef => ({ rel, fork, block });
  function selectEvent(mark: Mark) {
    const page = mark.page && only(mark.page);
    setSelected({ page, mark, record: mark.record ?? null });
    showInMaps(page);
  }
  function selectPage(target: PageRef) {
    const page = only(target);
    setSelected({ page, mark: null, record: null });
    setOnlyPage(page);
    showInMaps(page);
  }
  function selectRecord(record: WalRecord, page: PageRef | null) {
    setSelected({ page, record, mark: model.lanes.wal.find((m) => m.record === record) ?? null });
    setOnlyPage(page);
    showInMaps(page);
  }

  return (
    <>
      <Summary trace={trace} fileReads={model.lanes.reads.length} />
      <Timeline
        model={model} names={names} range={range} onRange={setRange} selected={selected}
        onSelect={(m) => { setOnlyPage(null); selectEvent(m); }}
      />
      {map ? (
        <CacheMaps
          map={map} files={files} names={names} groups={groups} selected={selected.page}
          onFile={showFile} onGroups={setGroups} onPage={selectPage}
        />
      ) : (
        <section><h2>Cache maps</h2><p className="hint">This request touched no user tables or indexes.</p></section>
      )}
      <div className="columns">
        <EventList
          model={model} names={names} range={range} selected={selected.mark} onSelect={selectEvent}
          onlyPage={onlyPage} onShowAll={() => setOnlyPage(null)}
        />
        <div className="side">
          <SelectedPage trace={trace} names={names} page={selected.page} mark={selected.mark} map={map} />
        </div>
      </div>
      <PageInspector trace={trace} names={names} page={selected.page} jump={jump} onPage={selectPage} />
      <WalPanel trace={trace} names={names} selected={selected.record} onSelect={selectRecord} />
      <PlanTree plans={trace.plans} />
      <ResultTable trace={trace} />
    </>
  );
}

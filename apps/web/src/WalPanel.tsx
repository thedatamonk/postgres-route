import { useLayoutEffect, useMemo, useRef, useState } from "react";
import type { PageRef, Trace, WalRecord } from "@pgroute/shared";
import { bytes, count, num } from "./format.ts";
import { Learn } from "./Learn.tsx";
import { samePage } from "./maps.ts";
import { isCatalogRecord, pageName, recordName, type Names } from "./model.ts";

const PAGE = 200; // rows added per click

interface Props {
  trace: Trace;
  names: Names;
  selected: WalRecord | null;
  /** page: the block that was clicked, or the record's first one. */
  onSelect: (r: WalRecord, page: PageRef | null) => void;
}

export function WalPanel({ trace, names, selected, onSelect }: Props) {
  const { records, total } = trace.wal;
  const [own, catalog] = useMemo(() => {
    const isCatalog = isCatalogRecord(trace);
    return [records.filter((r) => !isCatalog(r)), records.filter(isCatalog)];
  }, [trace]);
  const [openCatalog, setOpenCatalog] = useState(false);
  const [limit, setLimit] = useState(PAGE);
  const box = useRef<HTMLDivElement>(null);

  // A record picked in the timeline may be in the folded line or past the limit.
  useLayoutEffect(() => {
    if (!selected) return;
    if (catalog.includes(selected)) setOpenCatalog(true);
    else setLimit((old) => Math.max(old, own.indexOf(selected) + 1));
  }, [selected]);
  useLayoutEffect(() => scrollToSelected(box.current), [selected, openCatalog, limit]);

  const size = (list: WalRecord[]) => bytes(list.reduce((n, r) => n + r.length, 0));
  const row = (r: WalRecord) => (
    <tr key={r.start_lsn} className={r === selected ? "selected-row" : ""} onClick={() => onSelect(r, r.blocks[0] ?? null)}>
      <td>{r.start_lsn}</td>
      <td>
        <button className="link" aria-pressed={r === selected}>{recordName(r)}</button>
        {r.cause === "background" && <em>background</em>}
      </td>
      <td className="n">{num(r.length)}</td>
      <td className="n">{r.fpi_length ? num(r.fpi_length) : ""}</td>
      <td>
        {r.blocks.map((b, i) => (
          <button key={i} className="link" onClick={(e) => { e.stopPropagation(); onSelect(r, b); }}>{pageName(b, names)}</button>
        ))}
      </td>
    </tr>
  );
  return (
    <section className="walpanel">
      <h2>WAL <span>{total > 0 && `${count(total, "record")}, ${size(records)}`}{total > records.length && ` in the first ${num(records.length)}`}</span> <Learn page="concepts/wal" /></h2>
      <p className="hint">
        The log Postgres writes before it changes a page's file. After a checkpoint, the first change to a page also logs a copy of that page, called a page image.
      </p>
      {total === 0 ? <p className="hint">This request wrote no WAL.</p> : (
        <div ref={box} className="scroll">
          <table>
            <thead><tr><th>LSN</th><th>Record</th><th className="n">Bytes</th><th className="n">Page images</th><th>Pages</th></tr></thead>
            <tbody>
              {own.slice(0, limit).map(row)}
              {own.length > limit && (
                <tr><td colSpan={5}><button className="link" onClick={() => setLimit(limit + PAGE)}>Show more ({count(own.length - limit, "record")} left)</button></td></tr>
              )}
              {catalog.length > 0 && (
                <tr className="fold">
                  <td colSpan={5}>
                    <button className="link" aria-expanded={openCatalog} onClick={() => setOpenCatalog(!openCatalog)}>
                      {openCatalog ? "Hide" : "Show"} {count(catalog.length, "system catalog record")}, {size(catalog)}
                    </button>
                  </td>
                </tr>
              )}
              {openCatalog && catalog.slice(0, Math.max(PAGE, selected ? catalog.indexOf(selected) + 1 : 0)).map(row)}
              {openCatalog && catalog.length > PAGE && <tr><td colSpan={5}>Only the first {PAGE} are listed.</td></tr>}
            </tbody>
          </table>
        </div>
      )}
      {selected?.description && <p className="hint detail"><b>{recordName(selected)}</b> {selected.description}</p>}
      {selected && selected.blocks.length > 1 && !samePage(selected.blocks[0]!, selected.blocks[1]!) && (
        <p className="hint">This record is about {count(selected.blocks.length, "page")}. Click a page to select it.</p>
      )}
    </section>
  );
}

/** Scroll a table's own box, not the whole page. */
export function scrollToSelected(box: HTMLElement | null): void {
  const row = box?.querySelector<HTMLElement>(".selected-row");
  if (!box || !row) return;
  if (row.offsetTop < box.scrollTop + 40 || row.offsetTop + row.offsetHeight > box.scrollTop + box.clientHeight)
    box.scrollTop = row.offsetTop - box.clientHeight / 2;
}

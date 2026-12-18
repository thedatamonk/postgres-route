import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { BtreeItem, HeapItem, ItemPointer, PageContents, PageRef, Trace } from "@pgroute/shared";
import { api } from "./api.ts";
import type { RowPlace } from "./DataView.tsx";
import { bytes, count, num } from "./format.ts";
import { Learn } from "./Learn.tsx";
import { changedItems, hotLinks, lsnToNumber, pageName, type Names } from "./model.ts";
import { samePage } from "./maps.ts";
import { scrollToSelected } from "./WalPanel.tsx";

interface Props {
  trace: Trace | null; // null: no run to compare the page with
  names: Names;
  page: PageRef | null;
  /** A row picked on the Data tab: its page is read at once, with this row selected. */
  jump: RowPlace | null;
  onPage: (p: PageRef) => void;
}

export function PageInspector(props: Props) {
  const { page, names } = props;
  const jump = page && props.jump && samePage(page, props.jump.page) ? props.jump : null;
  return (
    <section className="inspector">
      <h2>Page inspector {page && <span>{pageName(page, names)}</span>} <Learn page="concepts/pages" /></h2>
      {page
        ? <Inspect key={`${page.rel}/${page.fork}/${page.block}/${jump?.clicked}`} {...props} jump={jump} page={page} />
        : <p className="hint">Select a page first: click an event, a square in the maps or a WAL record.</p>}
    </section>
  );
}

function Inspect({ trace, names, page, jump, onPage }: Props & { page: PageRef }) {
  const [contents, setContents] = useState<PageContents | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  async function read() {
    setBusy(true);
    setError(null);
    try {
      setContents(await api.page(page));
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (jump) void read();
  }, []);
  useEffect(() => {
    if (jump && contents) box.current?.closest("section")?.scrollIntoView(); // once the page is drawn, so there is room to scroll
  }, [contents]);
  return (
    <>
      <div className="read" ref={box}>
        <button onClick={() => void read()} disabled={busy}>{busy ? "Reading..." : contents ? "Read it again" : "Read this page"}</button>
        <p className="hint">
          {contents
            ? `Read at ${new Date(contents.readAt).toLocaleTimeString()}. ${contents.wasInPool ? "It was already in the buffer pool." : "It was not in the buffer pool. Reading it loaded it there, so the next run will find it."}`
            : "This shows the page as it is now, not as it was during the run. Reading a page loads it into the buffer pool, which can turn a miss into a hit in your next run."}
        </p>
      </div>
      {error && <p className="error" role="alert">{error}</p>}
      {contents && <Contents trace={trace} names={names} contents={contents} lp={jump?.lp ?? null} onPage={onPage} />}
    </>
  );
}

function Contents({ trace, names, contents, lp, onPage }: Omit<Props, "page" | "jump"> & { contents: PageContents; lp: number | null }) {
  const { header, body } = contents;
  const changedSince = trace !== null && lsnToNumber(header.lsn) > lsnToNumber(trace.after.lsn);
  // Item numbers in WAL only fit the page if nothing has changed it since.
  const changed = new Set(!trace || changedSince ? [] : changedItems(trace, contents));
  const links = body.kind === "heap" ? hotLinks(body.items, contents.block) : [];
  const [item, setItem] = useState<number | null>(lp ?? [...changed][0] ?? links[0]?.from ?? null);
  const free = Math.max(header.upper - header.lower, 0);
  const facts: [string, string][] = [
    ["Last change (LSN)", header.lsn],
    ["Lower", num(header.lower)],
    ["Upper", num(header.upper)],
    ["Special", num(header.special)],
    ["Flags", header.flags.join(", ") || "none"],
  ];
  if (body.kind === "btree") facts.push(["Level", body.level === 0 ? "0 (leaf)" : String(body.level)]);
  if (body.kind === "btree meta") facts.push(["Root page", `block ${num(body.root)}`], ["Root level", String(body.level)]);
  const side = (label: string, block: number | null) =>
    block === null ? <span>No page to the {label}</span> : <button onClick={() => onPage({ ...contents, block })}>Page to the {label}: block {num(block)}</button>;
  return (
    <>
      {changedSince && <p className="note">This page has changed since the run you are looking at.</p>}
      {body.kind !== "other" && body.kind !== "btree meta" && (
        <PageBar contents={contents} items={body.items} links={links} changed={changed} item={item} onItem={setItem} />
      )}
      <dl>{facts.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>
      {body.kind === "other" && <p className="hint">Only the header is decoded for this kind of page.</p>}
      {body.kind === "btree meta" && (
        <p className="hint">Block 0 of a B-tree index only says where the search starts. <button className="link" onClick={() => onPage({ ...contents, block: body.root })}>Go to the root page</button></p>
      )}
      {body.kind === "btree" && <div className="siblings">{side("left", body.prev)}{side("right", body.next)}</div>}
      {(body.kind === "heap" || body.kind === "btree") && (
        <>
          <h3>{count(body.items.length, "item")} <span>{bytes(free)} free{changed.size > 0 && `, ${changed.size} changed by this request`}</span></h3>
          {body.kind === "heap"
            ? <p className="hint">xmin is the transaction that wrote a row version. xmax is the one that replaced, deleted or locked it. ctid says where the newer version is, or points to itself.</p>
            : <p className="hint">{body.level === 0 ? "Each entry holds a key and the place of its row in the table." : "Each entry holds the lowest key of a page one level down."}</p>}
          <ItemTable item={item} changed={changed} onItem={setItem} heads={body.kind === "heap" ? HEAP_HEADS : BTREE_HEADS}
            rows={body.kind === "heap"
              ? body.items.map((i) => [i, heapCells(i, body.columns, contents, setItem, onPage)] as const)
              : body.items.map((i) => [i, btreeCells(i, body.table, contents, names, onPage)] as const)}
          />
        </>
      )}
    </>
  );
}

const HEAP_HEADS = ["xmin", "xmax", "ctid", "HOT", "Row"];
const BTREE_HEADS = ["Key", "Points to"];
type Cell = React.ReactNode;

function heapCells(i: HeapItem, columns: string[], page: PageRef, onItem: (lp: number) => void, onPage: (p: PageRef) => void): Cell[] {
  if (!i.ctid || !i.values)
    return ["", "", i.redirectTo && <button className="link" onClick={() => onItem(i.redirectTo!)}>to item {i.redirectTo}</button>, "", ""];
  const { block, lp } = i.ctid;
  const text = `(${num(block)}, ${lp})`;
  const goTo = block !== page.block ? () => onPage({ ...page, block }) : lp !== i.lp ? () => onItem(lp) : null;
  return [
    i.xmin,
    i.xmax || "",
    goTo ? <button className="link" onClick={goTo}>{text}</button> : text,
    i.flags.filter((f) => f === "HEAP_HOT_UPDATED" || f === "HEAP_ONLY_TUPLE").map((f) => <em key={f}>{f}</em>),
    <span title={columns.map((c, n) => `${c}: ${i.values![n]}`).join("\n") + `\n\n${i.flags.join(", ")}`}>{i.values.join(" | ")}</span>,
  ];
}

function btreeCells(i: BtreeItem, table: number, page: PageRef, names: Names, onPage: (p: PageRef) => void): Cell[] {
  const key = i.role === "high key" ? <>{i.key} <em>upper limit of this page</em></> : i.key || (i.role === "child" ? "(anything lower)" : "");
  const row = (r: ItemPointer, n: number) => (
    <button key={n} className="link" onClick={() => onPage({ rel: table, fork: 0, block: r.block })}>{names(table)} block {num(r.block)}, item {r.lp}</button>
  );
  return [
    key,
    i.child !== null
      ? <button className="link" onClick={() => onPage({ ...page, block: i.child! })}>index block {num(i.child)}</button>
      : <>{i.rows.slice(0, 3).map(row)}{i.rows.length > 3 && `and ${num(i.rows.length - 3)} more rows`}</>,
  ];
}

function ItemTable({ heads, rows, item, changed, onItem }: {
  heads: string[]; rows: (readonly [HeapItem | BtreeItem, Cell[]])[]; item: number | null; changed: Set<number>; onItem: (lp: number) => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => scrollToSelected(box.current), [item]);
  return (
    <div ref={box} className="scroll" tabIndex={0} role="region" aria-label="Items on this page">
      <table>
        <thead><tr>{["Item", "State", "Offset", "Length"].map((h) => <th key={h} className={h === "State" ? "" : "n"}>{h}</th>)}{heads.map((h) => <th key={h}>{h}</th>)}</tr></thead>
        <tbody>
          {rows.map(([i, cells]) => (
            <tr key={i.lp} className={`${i.lp === item ? "selected-row" : ""} ${changed.has(i.lp) ? "changed" : ""}`} onClick={(e) => { if (!(e.target as Element).closest("button")) onItem(i.lp); }}>
              <td className="n">{i.lp}</td><td>{i.state}</td>
              <td className="n">{i.length ? num(i.offset) : ""}</td><td className="n">{i.length || ""}</td>
              {cells.map((c, n) => <td key={n}>{c}</td>)}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

const WIDTH = 1000; // drawing units for the whole page
const BAR = 44;

/** The page drawn to scale, left = byte 0. Arrows go from an old row version to the newer one. */
function PageBar({ contents, items, links, changed, item, onItem }: {
  contents: PageContents; items: (HeapItem | BtreeItem)[]; links: { from: number; to: number }[];
  changed: Set<number>; item: number | null; onItem: (lp: number) => void;
}) {
  const { header: h } = contents;
  const ARCS = links.length ? 46 : 2; // room above the bar for the arrows
  const x = (byte: number) => (byte / h.size) * WIDTH;
  const byLp = new Map(items.map((i) => [i.lp, i]));
  // An item without storage (a redirect) is drawn from its line pointer.
  const middle = (lp: number) => {
    const i = byLp.get(lp);
    return i?.length ? x(i.offset + i.length / 2) : x(24 + 4 * lp - 2);
  };
  return (
    <>
      <div className="pagebar">
        <svg viewBox={`0 0 ${WIDTH} ${ARCS + BAR + 12}`} role="img" aria-label={`This page to scale: ${num(h.lower - 24)} bytes of line pointers, ${num(Math.max(h.upper - h.lower, 0))} bytes free, then ${count(items.length, "item")}. The table below lists them.`}>
          <defs><marker id="tip" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="7" markerHeight="7" orient="auto"><path d="M0 0L8 4L0 8Z" /></marker></defs>
          <rect className="free" x={0} y={ARCS} width={WIDTH} height={BAR} />
          <rect className="head" x={0} y={ARCS} width={x(24)} height={BAR} />
          <rect className="pointers" x={x(24)} y={ARCS} width={x(h.lower - 24)} height={BAR} />
          <rect className="special" x={x(h.special)} y={ARCS} width={x(h.size - h.special)} height={BAR} />
          {items.map((i) => i.length > 0 && (
            <rect key={i.lp} x={x(i.offset)} y={ARCS} width={x(i.length)} height={BAR} onClick={() => onItem(i.lp)}
              className={`tuple ${changed.has(i.lp) ? "changed" : ""}`}>
              <title>{`item ${i.lp}, ${i.length} bytes at ${num(i.offset)}`}</title>
            </rect>
          ))}
          {links.map(({ from, to }) => {
            const [a, b] = [middle(from), middle(to)];
            return <path key={from} className="arrow" markerEnd="url(#tip)" d={`M${a} ${ARCS - 1}Q${(a + b) / 2} ${ARCS - 80} ${b} ${ARCS - 3}`} />;
          })}
          {item !== null && byLp.has(item) && <path className="pin" d={`M${middle(item)} ${ARCS + BAR + 1}l6 10h-12Z`} />}
          <rect className="frame" x={0.5} y={ARCS} width={WIDTH - 1} height={BAR} />
        </svg>
      </div>
      <p className="hint axis"><span>byte 0</span><span>byte {num(h.size)}</span></p>
      <ul className="legend">
        <li><i className="head" />header, 24 B</li>
        <li><i className="pointers" />line pointers, {bytes(Math.max(h.lower - 24, 0))}</li>
        <li><i className="free" />free space, {bytes(Math.max(h.upper - h.lower, 0))}</li>
        <li><i className="tuple" />{contents.body.kind === "heap" ? "row versions" : "index entries"}</li>
        {changed.size > 0 && <li><i className="changed" />changed by this request</li>}
        {h.special < h.size && <li><i className="special" />special space, {h.size - h.special} B</li>}
        {item !== null && <li>triangle: selected item</li>}
        {links.length > 0 && <li>arrow: old version to new version (HOT)</li>}
      </ul>
    </>
  );
}

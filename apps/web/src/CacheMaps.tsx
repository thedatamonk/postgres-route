import { useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import type { PageRef } from "@pgroute/shared";
import { num } from "./format.ts";
import { Learn } from "./Learn.tsx";
import { GROUP, groupOf, overview, sameFile, samePage, type Change, type FileMap, type FileRef } from "./maps.ts";
import { forkName, type Names } from "./model.ts";

const ROW = 18;
// Top of each strip. The labels next to the canvas use the same numbers.
const STRIPS = [
  { top: 6, when: "before", cache: "pool" },
  { top: 28, when: "after", cache: "pool" },
  { top: 64, when: "before", cache: "os" },
  { top: 86, when: "after", cache: "os" },
] as const;
const HEIGHT = 112;
const EMPTY = "#e3e8ed";
const COLOR = { pool: "#336791", os: "#5a8a5e" };
const DIRTY = "#b5472b";
const TOUCHED = "#e8a317";
const BADGE = { request: "R", readahead: "A", background: "B" };

interface Props {
  map: FileMap;
  files: FileRef[];
  names: Names;
  groups: number[];
  selected: PageRef | null;
  onFile: (f: FileRef) => void;
  onGroups: (g: number[]) => void;
  onPage: (p: PageRef) => void;
}

const total = (states: Uint8Array, value?: number) => states.reduce((n, s) => n + Number(value ? s === value : s > 0), 0);

export function CacheMaps({ map, files, names, groups, selected, onFile, onGroups, onPage }: Props) {
  const [when, setWhen] = useState<"before" | "after">("after");
  const lastGroup = Math.max(groupOf(map.blocks - 1), 0);
  const step = (by: number) => onGroups([Math.min(Math.max((groups[0] ?? (by > 0 ? -1 : 1)) + by, 0), lastGroup)]);
  const id = (f: FileRef) => `${f.rel}/${f.fork}`;
  const changes = (cache: "pool" | "os") => (cache === "pool" ? map.poolChanges : map.osChanges);

  return (
    <section className="maps">
      <div className="bar">
        <h2>Cache maps</h2>
        <Learn page="concepts/os-cache" />
        <select aria-label="Table or index" value={id(map.file)} onChange={(e) => onFile(files.find((f) => id(f) === e.target.value)!)}>
          {files.map((f) => <option key={id(f)} value={id(f)}>{forkName({ ...f, block: 0 }, names)}</option>)}
        </select>
        <ul className="legend">
          <li><i className="clean" />clean</li>
          <li><i className="dirty" />dirty</li>
          <li><i className="os" />in OS cache</li>
          <li><i className="empty" />not cached</li>
          <li><i className="touched" />touched by this request</li>
        </ul>
      </div>

      <div className="lanes">
        <div className="labels" style={{ height: HEIGHT }}>
          {(["pool", "os"] as const).map((cache) => (
            <div key={cache} className={cache}>
              <b>{cache === "pool" ? "Buffer pool" : "OS page cache"}</b>
              {(["before", "after"] as const).map((w) => (
                <span key={w}>
                  {w}: {num(total(map[w][cache]))}
                  {cache === "pool" && total(map[w].pool, 2) > 0 && `, ${num(total(map[w].pool, 2))} dirty`}
                </span>
              ))}
            </div>
          ))}
        </div>
        <Strips map={map} groups={groups} selected={selected} onGroup={(g) => onGroups([g])} onStep={step} />
      </div>
      <p className="hint axis"><span>block 0</span><span>{num(map.blocks)} pages in this file</span><span>block {num(Math.max(map.blocks - 1, 0))}</span></p>

      <div className="bar zoom">
        <h3>Single pages</h3>
        <button onClick={() => step(-1)} disabled={groups[0] === 0}>Previous 64</button>
        <button onClick={() => step(1)} disabled={groups[0] === lastGroup}>Next 64</button>
        <div className="toggle" role="group" aria-label="Moment shown">
          {(["before", "after"] as const).map((w) => (
            <button key={w} aria-pressed={when === w} onClick={() => setWhen(w)}>{w === "before" ? "Before" : "After"}</button>
          ))}
        </div>
        <ul className="legend">
          <li><em>R</em>changed by the request</li>
          <li><em>A</em>read ahead by Linux</li>
          <li><em>B</em>changed in the background</li>
        </ul>
      </div>
      {groups.length === 0 && <p className="hint">Click a strip above to see 64 pages one by one.</p>}
      {groups.length > 0 && (
        <div className="grids">
          {(["pool", "os"] as const).map((cache) => (
            <div key={cache}>
              <h4>{cache === "pool" ? "Buffer pool" : "OS page cache"}, {when}</h4>
              {groups.map((g) => (
                <PageGrid
                  key={g} map={map} group={g} cache={cache} states={map[when][cache]}
                  changes={when === "after" ? changes(cache) : null} selected={selected} onPage={onPage}
                />
              ))}
            </div>
          ))}
        </div>
      )}
    </section>
  );
}

function Strips({ map, groups, selected, onGroup, onStep }: {
  map: FileMap; groups: number[]; selected: PageRef | null; onGroup: (g: number) => void; onStep: (by: number) => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    const observer = new ResizeObserver(([entry]) => setWidth(Math.floor(entry!.contentRect.width)));
    observer.observe(box.current!);
    return () => observer.disconnect();
  }, []);
  const rows = useMemo(() => STRIPS.map((s) => overview(map[s.when][s.cache], Math.floor(width / 3))), [map, width]);

  useLayoutEffect(() => {
    if (!width || !map.blocks) return;
    const el = canvas.current!;
    const ratio = window.devicePixelRatio || 1;
    el.width = width * ratio;
    el.height = HEIGHT * ratio;
    const ctx = el.getContext("2d")!;
    ctx.scale(ratio, ratio);
    const x = (block: number) => (block / map.blocks) * width;

    // The zoomed pages, as a band behind all four strips.
    ctx.fillStyle = "#14202b";
    for (const g of groups) {
      const left = x(g * GROUP);
      const w = Math.max(x(Math.min((g + 1) * GROUP, map.blocks)) - left, 3);
      ctx.fillRect(left, 0, w, 3);
      ctx.fillRect(left, HEIGHT - 3, w, 3);
    }
    STRIPS.forEach(({ top, cache }, i) => {
      for (const c of rows[i]!) {
        const left = x(c.from);
        const w = x(c.to) - left;
        const gap = w >= 4 ? 1 : 0;
        ctx.fillStyle = EMPTY;
        ctx.fillRect(left, top, w - gap, ROW);
        if (c.cached) {
          // Square root, so that one cached page in 64 is still visible.
          ctx.globalAlpha = 0.15 + 0.85 * Math.sqrt(c.cached);
          ctx.fillStyle = COLOR[cache];
          ctx.fillRect(left, top, w - gap, ROW);
          ctx.globalAlpha = 1;
        }
        if (cache === "pool" && c.marked) {
          const h = Math.max(5, ROW * c.marked);
          ctx.fillStyle = DIRTY;
          ctx.fillRect(left, top + ROW - h, w - gap, h);
        }
      }
      // Neighbouring touched cells share one outline.
      ctx.strokeStyle = TOUCHED;
      ctx.lineWidth = 2;
      let start: number | null = null;
      const cells = rows[i]!;
      for (let n = 0; n <= cells.length; n++) {
        const c = cells[n];
        const isTouched = !!c && map.touched.subarray(c.from, c.to).includes(1);
        if (isTouched && start === null) start = c.from;
        if (!isTouched && start !== null) {
          const right = x(cells[n - 1]!.to);
          ctx.strokeRect(x(start), top - 1, Math.max(right - x(start) - 1, 2), ROW + 2);
          start = null;
        }
      }
    });
    if (selected && sameFile(selected, map.file)) {
      ctx.fillStyle = "#14202b";
      ctx.fillRect(x(selected.block + 0.5) - 1, 0, 2, HEIGHT);
    }
  }, [map, rows, width, groups, selected]);

  const blockAt = (e: PointerEvent | { clientX: number }) => {
    const rect = canvas.current!.getBoundingClientRect();
    return Math.min(Math.max(Math.floor(((e.clientX - rect.left) / width) * map.blocks), 0), map.blocks - 1);
  };
  const range = (g: number) => `blocks ${num(g * GROUP)} to ${num(Math.min((g + 1) * GROUP, map.blocks) - 1)}`;
  return (
    <div ref={box} className="plot" style={{ height: HEIGHT }}>
      <canvas
        ref={canvas} style={{ width, height: HEIGHT, cursor: "pointer" }}
        tabIndex={0} role="slider" aria-label="Pages to zoom into"
        aria-valuemin={0} aria-valuemax={Math.max(groupOf(map.blocks - 1), 0)} aria-valuenow={groups[0] ?? 0}
        aria-valuetext={groups.length ? range(groups[0]!) : "none"}
        onClick={(e) => onGroup(groupOf(blockAt(e)))}
        onPointerMove={(e) => { e.currentTarget.title = range(groupOf(blockAt(e))); }}
        onKeyDown={(e: KeyboardEvent) => {
          const by = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
          if (!by) return;
          e.preventDefault();
          onStep(by);
        }}
      />
    </div>
  );
}

const POOL_STATE = ["not cached", "clean", "dirty"];
const OS_STATE = ["not cached", "cached", "partly cached"];

function PageGrid({ map, group, cache, states, changes, selected, onPage }: {
  map: FileMap; group: number; cache: "pool" | "os"; states: Uint8Array;
  changes: Map<number, Change[]> | null; selected: PageRef | null; onPage: (p: PageRef) => void;
}) {
  const from = group * GROUP;
  const blocks = Array.from({ length: Math.min(GROUP, map.blocks - from) }, (_, i) => from + i);
  return (
    <div className="grid">
      {blocks.map((block) => {
        const page = { ...map.file, block };
        const state = states[block]!;
        const changed = changes?.get(block) ?? [];
        const label = [
          `block ${num(block)}: ${(cache === "pool" ? POOL_STATE : OS_STATE)[state]}`,
          map.touched[block] && "touched by this request",
          ...changed.map((c) => `${c.what} (${c.cause})`),
        ].filter(Boolean).join(", ");
        const tone = state === 0 ? "empty" : cache === "os" ? (state === 2 ? "os partly" : "os") : state === 2 ? "dirty" : "clean";
        return [
          block % 16 === 0 && <span key={`n${block}`} className="rowname">{num(block)}</span>,
          <button
            key={block} title={label} aria-label={label} onClick={() => onPage(page)}
            aria-pressed={!!selected && samePage(selected, page)}
            className={`${tone}${map.touched[block] ? " touched" : ""}`}
          >
            {changed[0] && BADGE[changed[0].cause]}
          </button>,
        ];
      })}
    </div>
  );
}

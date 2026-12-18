import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import type { PageRef } from "@pgroute/shared";
import { count, duration, num } from "./format.ts";
import { Learn } from "./Learn.tsx";
import { concerns } from "./maps.ts";
import { describeMark, firstAtOrAfter, inRange, type LaneId, type Mark, type Model, type Names, type Range } from "./model.ts";

// Heights in CSS pixels. The HTML labels use the same numbers.
const AXIS = 26;
const LANES: { id: LaneId; label: string; height: number }[] = [
  { id: "pool", label: "Buffer pool", height: 76 },
  { id: "reads", label: "File reads", height: 60 },
  { id: "wal", label: "WAL", height: 38 },
  { id: "flush", label: "Flushes", height: 38 },
  { id: "catalog", label: "System catalog", height: 26 },
];
const PAD = 6;
const HEIGHT = AXIS + LANES.reduce((n, l) => n + l.height, 0);
const MIN_SPAN = 1000; // ns
const COLORS: Record<Mark["kind"], string> = {
  hit: "#336791", miss: "#b5472b", new: "#6fa8d6", read: "#b98a2f", wal: "#3c7a5a", flush: "#14202b",
};
const QUIET = "#a9b4be";
const SELECTED = "#14202b";
const BAR = 4; // px per density bar

function axisStep(span: number, width: number): number {
  const raw = (span / width) * 110; // about one label per 110 px
  const power = 10 ** Math.floor(Math.log10(raw));
  return [1, 2, 5, 10].map((m) => m * power).find((s) => s >= raw)!;
}

interface Props {
  model: Model;
  names: Names;
  range: Range;
  onRange: (r: Range) => void;
  selected: { page: PageRef | null; mark: Mark | null };
  onSelect: (m: Mark) => void;
}

function draw(ctx: CanvasRenderingContext2D, width: number, { model, range: [from, to], selected }: Props) {
  const x = (t: number) => ((t - from) / (to - from)) * width;
  ctx.clearRect(0, 0, width, HEIGHT);
  ctx.font = "11px 'IBM Plex Mono', monospace";
  ctx.textBaseline = "middle";

  const step = axisStep(to - from, width);
  for (let t = Math.ceil(from / step) * step; t <= to; t += step) {
    const px = Math.round(x(t));
    ctx.fillStyle = "#e4e9ee";
    ctx.fillRect(px, AXIS - 6, 1, HEIGHT);
    ctx.fillStyle = "#5a6b7a";
    const label = t === 0 ? "0" : duration(t);
    if (px + 4 + ctx.measureText(label).width <= width) ctx.fillText(label, px + 4, AXIS / 2);
  }

  let top = AXIS;
  for (const { id, height } of LANES) {
    ctx.fillStyle = "#d3dae1";
    ctx.fillRect(0, top, width, 1);
    const y = top + PAD;
    const h = height - 2 * PAD;
    const marks = model.lanes[id];
    const first = firstAtOrAfter(marks, from);

    if (id === "reads") {
      for (let i = first; i < marks.length && marks[i]!.t0 <= to; i++) {
        const m = marks[i]!;
        const left = x(m.t0);
        const w = Math.max(x(m.t1) - left, 1);
        const barH = h * (0.35 + 0.65 * Math.min(m.pages / 16, 1)); // 16 pages = the biggest read
        ctx.fillStyle = COLORS.read;
        ctx.fillRect(left, y + h - barH, w, barH);
        const label = w > 74 ? count(m.pages, "page") : String(m.pages);
        if (w > label.length * 7 + 6) {
          ctx.fillStyle = "#14202b";
          ctx.fillText(label, Math.max(left, 0) + 4, y + h - barH / 2);
        }
      }
    } else if (id === "pool" && isDense(model, [from, to], width)) {
      // Too many ticks to tell apart: show how many pages were requested per bar instead.
      const bars = Array.from({ length: Math.ceil(width / BAR) }, () => ({ hit: 0, miss: 0, new: 0 }));
      for (let i = first; i < marks.length && marks[i]!.t1 <= to; i++) {
        const m = marks[i]!;
        const bar = bars[Math.min(Math.floor(x(m.t1) / BAR), bars.length - 1)]!;
        if (m.kind === "hit" || m.kind === "miss" || m.kind === "new") bar[m.kind] += m.pages;
      }
      const most = Math.max(...bars.map((b) => b.hit + b.miss + b.new));
      bars.forEach((b, i) => {
        let bottom = y + h;
        for (const kind of ["hit", "new", "miss"] as const) {
          if (!b[kind]) continue;
          const barH = Math.max((b[kind] / most) * h, 2);
          ctx.fillStyle = COLORS[kind];
          ctx.fillRect(i * BAR, bottom - barH, BAR - 1, barH);
          bottom -= barH;
        }
      });
    } else {
      // Many marks can share one pixel, so count per pixel column and draw each
      // column once. That keeps the cost tied to the width, not the trace size.
      const columns = new Map<number, Partial<Record<Mark["kind"], number>>>();
      for (let i = first; i < marks.length && marks[i]!.t1 <= to; i++) {
        const px = Math.min(Math.floor(x(marks[i]!.t1)), width - 1);
        let c = columns.get(px);
        if (!c) columns.set(px, (c = {}));
        c[marks[i]!.kind] = (c[marks[i]!.kind] ?? 0) + 1;
      }
      const tick = columns.size < width / 6 ? 2 : 1;
      for (const [px, c] of columns) {
        if (id === "catalog") {
          ctx.fillStyle = QUIET;
          ctx.fillRect(px, y, tick, h);
        } else if (id === "pool") {
          // Misses are full height and hits are shorter, so colour is not the only cue.
          const total = (c.hit ?? 0) + (c.miss ?? 0) + (c.new ?? 0);
          if (c.miss) { ctx.fillStyle = COLORS.miss; ctx.fillRect(px, y, tick, h); }
          if (c.new) { ctx.fillStyle = COLORS.new; ctx.fillRect(px, y, tick, h * 0.75); }
          if (c.hit) {
            const hitH = c.hit === total ? h * 0.55 : Math.max(8, h * 0.55 * (c.hit / total));
            ctx.fillStyle = COLORS.hit;
            ctx.fillRect(px, y + h - hitH, tick, hitH);
          }
        } else {
          ctx.fillStyle = COLORS[id];
          ctx.fillRect(px, y, tick, h);
        }
      }
    }

    // Every event about the selected page, in every lane.
    const { page, mark } = selected;
    for (let i = first; (page || mark) && i < marks.length && marks[i]!.t1 <= to; i++) {
      const m = marks[i]!;
      if (m !== mark && !(page && concerns(m, page))) continue;
      const left = x(m.kind === "read" ? m.t0 : m.t1);
      ctx.strokeStyle = SELECTED;
      ctx.lineWidth = 2;
      ctx.strokeRect(left - 2, top + 3, Math.max(x(m.t1) - left, 1) + 4, height - 6);
    }
    top += height;
  }
}

/** True when the buffer pool lane has several requests per pixel, so ticks would merge into a solid band. */
const isDense = (model: Model, range: Range, width: number): boolean =>
  inRange(model.lanes.pool, range).length > width * 1.5;

function laneAt(y: number): LaneId | null {
  let top = AXIS;
  for (const lane of LANES) {
    if (y >= top && y < top + lane.height) return lane.id;
    top += lane.height;
  }
  return null;
}

export function Timeline(props: Props) {
  const { model, names, range, onRange, onSelect } = props;
  const [from, to] = range;
  const box = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [width, setWidth] = useState(0);
  const [drag, setDrag] = useState<Range | null>(null); // pixels
  const [hover, setHover] = useState<{ x: number; y: number; mark: Mark; others: number } | null>(null);
  const zoomed = from > 0 || to < model.end;

  useLayoutEffect(() => {
    const observer = new ResizeObserver(([entry]) => setWidth(Math.floor(entry!.contentRect.width)));
    observer.observe(box.current!);
    return () => observer.disconnect();
  }, []);

  const [fontsReady, setFontsReady] = useState(false);
  useEffect(() => void document.fonts.ready.then(() => setFontsReady(true)), []);

  useLayoutEffect(() => {
    if (!width) return;
    const start = performance.now();
    const el = canvas.current!;
    const ratio = window.devicePixelRatio || 1;
    el.width = width * ratio;
    el.height = HEIGHT * ratio;
    const ctx = el.getContext("2d")!;
    ctx.scale(ratio, ratio);
    draw(ctx, width, props);
    performance.measure("timeline-draw", { start }); // visible in the browser's performance tools
  }, [model, range, width, props.selected, fontsReady]);

  const timeAt = (px: number) => from + (Math.min(Math.max(px, 0), width) / width) * (to - from);
  const position = (e: { clientX: number; clientY: number }) => {
    const rect = canvas.current!.getBoundingClientRect();
    return { x: e.clientX - rect.left, y: e.clientY - rect.top };
  };

  /** The mark nearest to the pointer, and how many others are just as close. */
  function pick(px: number, py: number): { mark: Mark; others: number } | null {
    const lane = laneAt(py);
    if (!lane) return null;
    const marks = model.lanes[lane];
    const t = timeAt(px);
    const reach = (5 / width) * (to - from);
    let best: Mark | null = null;
    let bestDistance = Infinity;
    let near = 0;
    for (let i = firstAtOrAfter(marks, t - reach); i < marks.length; i++) {
      const m = marks[i]!;
      const left = lane === "reads" ? m.t0 : m.t1;
      if (left > t + reach) break;
      near++;
      const distance = t < left ? left - t : t > m.t1 ? t - m.t1 : 0;
      if (distance < bestDistance) { best = m; bestDistance = distance; }
    }
    return best && { mark: best, others: near - 1 };
  }

  const zoom = (a: number, b: number) => {
    const span = Math.min(Math.max(b - a, MIN_SPAN), model.end);
    const start = Math.min(Math.max((a + b - span) / 2, 0), model.end - span);
    onRange([start, start + span]);
    setHover(null);
  };
  const reset = () => { onRange([0, model.end]); setHover(null); };

  function onPointerMove(e: PointerEvent) {
    const p = position(e);
    if (drag) return setDrag([drag[0], Math.min(Math.max(p.x, 0), width)]);
    const found = pick(p.x, p.y);
    setHover(found && { ...p, ...found });
  }
  function onPointerUp(e: PointerEvent) {
    if (!drag) return;
    setDrag(null);
    const [a, b] = [Math.min(...drag), Math.max(...drag)];
    if (b - a > 4) return zoom(timeAt(a), timeAt(b));
    const p = position(e);
    const found = pick(p.x, p.y);
    if (found) onSelect(found.mark);
  }
  function onKeyDown(e: KeyboardEvent) {
    const span = to - from;
    const moves: Record<string, () => void> = {
      ArrowLeft: () => zoom(from - span / 4, to - span / 4),
      ArrowRight: () => zoom(from + span / 4, to + span / 4),
      "+": () => zoom(from + span / 4, to - span / 4),
      "=": () => zoom(from + span / 4, to - span / 4),
      "-": () => zoom(from - span / 2, to + span / 2),
      "0": reset,
    };
    const move = moves[e.key];
    if (!move || e.metaKey || e.ctrlKey) return;
    e.preventDefault();
    move();
  }

  const dense = useMemo(() => isDense(model, range, width), [model, range, width]);
  const laneCounts = useMemo(() => {
    const visible = (id: LaneId) => inRange(model.lanes[id], range);
    const pool = visible("pool");
    const fresh = pool.reduce((n, m) => n + (m.kind === "new" ? m.pages : 0), 0);
    return {
      pool: [
        `${num(pool.filter((m) => m.kind === "miss").length)} missed`,
        `${num(pool.filter((m) => m.kind === "hit").length)} hit`,
        fresh && `${num(fresh)} new`,
      ].filter(Boolean).join(", "),
      reads: count(visible("reads").length, "read"),
      wal: count(visible("wal").length, "record"),
      flush: count(visible("flush").length, "page"),
      catalog: count(visible("catalog").length, "event"),
    } satisfies Record<LaneId, string>;
  }, [model, range]);

  return (
    <section className="timeline">
      <div className="bar">
        <h2>Timeline</h2>
        <Learn page="concepts/read-path" />
        <ul className="legend">
          {dense && <li>Buffer pool bars: taller = more pages requested</li>}
          <li><i className="miss" />miss</li>
          <li><i className="hit" />hit</li>
          <li><i className="new" />new page</li>
          <li><i className="read" />file read, width = time taken</li>
        </ul>
        <span className="hint">{zoomed ? `${duration(from)} to ${duration(to)}` : "Drag to zoom, double-click to reset"}</span>
        {zoomed && <button onClick={reset}>Show all</button>}
      </div>
      <div className="lanes">
        <div className="labels" style={{ paddingTop: AXIS }}>
          {LANES.map((l) => (
            <div key={l.id} className={l.id} style={{ height: l.height }}>
              <b>{l.label}</b><span>{laneCounts[l.id]}</span>
            </div>
          ))}
        </div>
        <div ref={box} className="plot" style={{ height: HEIGHT }}>
          <canvas
            ref={canvas} tabIndex={0} role="img" style={{ width, height: HEIGHT }}
            aria-label="Timeline of the request. Arrow keys move, plus and minus zoom, 0 shows all. The event list below has the same events as text."
            onPointerDown={(e) => {
              if (e.button !== 0) return;
              e.currentTarget.setPointerCapture(e.pointerId);
              const { x } = position(e);
              setDrag([x, x]);
              setHover(null);
            }}
            onPointerMove={onPointerMove} onPointerUp={onPointerUp}
            onPointerCancel={() => setDrag(null)} onPointerLeave={() => setHover(null)}
            onDoubleClick={reset} onKeyDown={onKeyDown}
          />
          {drag && <div className="drag" style={{ left: Math.min(...drag), width: Math.abs(drag[1] - drag[0]) }} />}
          {hover && (
            <div
              className="tip"
              style={{ top: hover.y + 16, ...(hover.x > width / 2 ? { right: width - hover.x + 8 } : { left: hover.x + 12 }) }}
            >
              {describeMark(hover.mark, names)}
              <span>
                at {duration(hover.mark.t1)}
                {hover.mark.t1 > hover.mark.t0 && `, took ${duration(hover.mark.t1 - hover.mark.t0)}`}
              </span>
              {hover.others > 0 && <span>{num(hover.others)} more right here. Zoom in to separate them.</span>}
            </div>
          )}
        </div>
      </div>
    </section>
  );
}

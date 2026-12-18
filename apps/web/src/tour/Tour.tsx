import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Learn } from "../Learn.tsx";
import { fill, type TourRuns } from "./fill.ts";
import { steps } from "./steps.ts";

const GAP = 12;

interface Props {
  index: number;
  runs: TourRuns;
  busy: boolean;
  error: string | null;
  onGo: (index: number) => void;
  onRun: () => void;
  onExit: () => void;
}

export function Tour({ index, runs, busy, error, onGo, onRun, onExit }: Props) {
  const step = steps[index]!;
  const ran = !!step.run && !!step.shows && !!runs[step.shows];
  const ready = !step.run || ran;
  const last = index === steps.length - 1;
  const card = useRef<HTMLDivElement>(null);
  const [hole, setHole] = useState<DOMRect | null>(null);
  const [place, setPlace] = useState({ left: GAP, top: GAP });

  // Scroll the panel into view once per step, and again when a run changes its content.
  useLayoutEffect(() => {
    const target = document.querySelector(step.target);
    if (target) window.scrollTo({ top: target.getBoundingClientRect().top + window.scrollY - GAP });
    card.current?.focus({ preventScroll: true });
  }, [index, ran]);

  // Keep the spotlight on the panel while the page scrolls or the panel resizes.
  useLayoutEffect(() => {
    let frame = 0;
    const measure = () => {
      const rect = document.querySelector(step.target)?.getBoundingClientRect() ?? null;
      setHole((old) =>
        rect && old && rect.x === old.x && rect.y === old.y && rect.width === old.width && rect.height === old.height ? old : rect);
      frame = requestAnimationFrame(measure);
    };
    measure();
    return () => cancelAnimationFrame(frame);
  }, [step.target]);

  // Put the card below the panel, or above, or beside it: wherever it fits.
  useLayoutEffect(() => {
    const { offsetWidth: w, offsetHeight: h } = card.current!;
    const { innerWidth: vw, innerHeight: vh } = window;
    const corner = { left: Math.max(vw - w - GAP, 0), top: Math.max(vh - h - GAP, 0) };
    if (!hole) return setPlace({ left: Math.max((vw - w) / 2, 0), top: Math.max((vh - h) / 2, 0) });
    const left = Math.min(Math.max(hole.left, GAP), Math.max(vw - w - GAP, 0));
    const top = Math.min(Math.max(hole.top, GAP), Math.max(vh - h - GAP, 0));
    setPlace(
      hole.bottom + GAP + h <= vh ? { left, top: Math.max(hole.bottom + GAP, GAP) }
      : hole.top - GAP - h >= 0 ? { left, top: hole.top - GAP - h }
      : hole.right + GAP + w <= vw ? { left: hole.right + GAP, top }
      : hole.left - GAP - w >= 0 ? { left: hole.left - GAP - w, top }
      : corner,
    );
  }, [hole, index, ran, busy, error]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onExit();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onExit]);

  // The clipped-out hole also lets clicks through, so the highlighted panel stays usable.
  const cut = hole
    ? `path(evenodd, "M0 0H${window.innerWidth}V${window.innerHeight}H0Z M${hole.left - 4} ${hole.top - 4}H${hole.right + 4}V${hole.bottom + 4}H${hole.left - 4}Z")`
    : undefined;
  return (
    <>
      <div className="dim" style={{ clipPath: cut }} />
      <div ref={card} className="tour" role="dialog" aria-labelledby="tour-title" tabIndex={-1} style={place}>
        <p className="count">Step {index + 1} of {steps.length}</p>
        <h2 id="tour-title">{step.title}</h2>
        <p aria-live="polite">{fill(ran ? step.run!.after : step.text, runs, step.shows)}</p>
        <p><Learn page={step.learn} /></p>
        {step.run && !ran && (
          <>
            {step.run.warning && <p className="warning">{step.run.warning}</p>}
            <code>{step.run.sql}</code>
            <button className="primary" disabled={busy} onClick={onRun}>{busy ? "Running..." : step.run.button}</button>
          </>
        )}
        {error && <p className="bad" role="alert">{error}</p>}
        <div className="nav">
          <button onClick={onExit}>{last ? "Finish" : "Exit tour"}</button>
          <span />
          {index > 0 && <button disabled={busy} onClick={() => onGo(index - 1)}>Back</button>}
          {!last && <button className={ready ? "primary" : ""} disabled={busy || !ready} onClick={() => onGo(index + 1)}>Next</button>}
        </div>
      </div>
    </>
  );
}

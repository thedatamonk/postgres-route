import { useMemo, useState } from "react";
import type { PageRef } from "@pgroute/shared";
import { count, duration } from "./format.ts";
import { Learn } from "./Learn.tsx";
import { concerns } from "./maps.ts";
import { describeGroup, describeMark, fold, inRange, pageName, type Group, type Mark, type Model, type Names, type Range } from "./model.ts";

const PAGE = 200; // lines added per click, so huge traces stay quick

interface Props {
  model: Model;
  names: Names;
  range: Range;
  selected: Mark | null;
  onSelect: (m: Mark) => void;
  /** Show only events about this page, from the whole run. */
  onlyPage: PageRef | null;
  onShowAll: () => void;
}

export function EventList({ model, names, range, selected, onSelect, onlyPage, onShowAll }: Props) {
  const marks = useMemo(() => inRange(model.all, range), [model, range]);
  const groups = useMemo(() => fold(marks), [marks]);
  const ofPage = useMemo(() => (onlyPage ? model.all.filter((m) => concerns(m, onlyPage)) : []), [model, onlyPage]);
  const [limit, setLimit] = useState(PAGE);
  const zoomed = range[0] > 0 || range[1] < model.end;
  if (onlyPage)
    return (
      <section className="events">
        <div className="bar">
          <h2>Events <span>{count(ofPage.length, "event")} about {pageName(onlyPage, names)}</span></h2>
          <button onClick={onShowAll}>Show all events</button>
        </div>
        {ofPage.length === 0 && <p className="hint">This request did nothing with this page.</p>}
        <ol className="flat">
          {ofPage.slice(0, PAGE).map((m, i) => <Event key={i} mark={m} names={names} selected={selected} onSelect={onSelect} />)}
        </ol>
      </section>
    );
  return (
    <section className="events">
      <h2>Events <span>{count(marks.length, "event")} in {count(groups.length, "line")}{zoomed && ", zoomed range only"}</span> <Learn page="views#event-list" /></h2>
      {groups.length === 0 && <p className="hint">No events here.</p>}
      <ol>
        {groups.slice(0, limit).map((g) => (
          // A group's first mark identifies it, also when zooming changes the list.
          <Line key={`${g.key}@${g.marks[0]!.t1}`} group={g} names={names} selected={selected} onSelect={onSelect} />
        ))}
      </ol>
      {groups.length > limit && <button onClick={() => setLimit(limit + PAGE)}>Show more lines ({count(groups.length - limit, "line")} left)</button>}
    </section>
  );
}

function Event({ mark: m, names, selected, onSelect }: { mark: Mark } & Pick<Props, "names" | "selected" | "onSelect">) {
  return (
    <li>
      <button className="event" aria-pressed={m === selected} onClick={() => onSelect(m)}>
        <time>{duration(m.t1)}</time>
        <i className={m.kind} aria-hidden="true" />
        <span className="title">{describeMark(m, names)}</span>
        <span className="took">{m.t1 > m.t0 && duration(m.t1 - m.t0)}</span>
      </button>
    </li>
  );
}

function Line({ group, names, selected, onSelect }: { group: Group } & Pick<Props, "names" | "selected" | "onSelect">) {
  const [open, setOpen] = useState(false);
  const [limit, setLimit] = useState(PAGE);
  const { title, detail, ns } = useMemo(() => describeGroup(group, names), [group, names]);
  const kind = group.key.split("/")[0]!;
  const tone = kind === "pages" ? (group.marks.some((m) => m.kind === "miss") ? "miss" : "hit") : kind;
  return (
    <li>
      <button className="line" aria-expanded={open} onClick={() => setOpen(!open)}>
        <time>{duration(group.marks[0]!.t0)}</time>
        <i className={tone} aria-hidden="true" />
        <span className="title">{title}</span>
        <span className="detail">{detail}</span>
        <span className="took">{ns > 0 && duration(ns)}</span>
      </button>
      {open && (
        <ol>
          {group.marks.slice(0, limit).map((m, i) => <Event key={i} mark={m} names={names} selected={selected} onSelect={onSelect} />)}
          {group.marks.length > limit && (
            <li><button className="more" onClick={() => setLimit(limit + PAGE)}>Show more ({count(group.marks.length - limit, "event")} left)</button></li>
          )}
        </ol>
      )}
    </li>
  );
}

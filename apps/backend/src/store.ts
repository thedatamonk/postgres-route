import { mkdirSync } from "node:fs";
import Database from "better-sqlite3";
import type { RunListItem, Trace } from "@pgroute/shared";

mkdirSync("data", { recursive: true });
const db = new Database("data/traces.sqlite");
db.exec(`CREATE TABLE IF NOT EXISTS runs (
  id INTEGER PRIMARY KEY, sql TEXT NOT NULL, time TEXT NOT NULL, summary TEXT NOT NULL, trace TEXT NOT NULL
)`);

export function saveTrace(trace: Omit<Trace, "id">): Trace {
  const { lastInsertRowid } = db
    .prepare("INSERT INTO runs (sql, time, summary, trace) VALUES (?, ?, ?, ?)")
    .run(trace.sql, trace.time, JSON.stringify(trace.summary), JSON.stringify(trace));
  return { id: Number(lastInsertRowid), ...trace };
}

export function listRuns(): RunListItem[] {
  const rows = db.prepare("SELECT id, sql, time, summary FROM runs ORDER BY id DESC").all() as {
    id: number; sql: string; time: string; summary: string;
  }[];
  return rows.map((r) => ({ ...r, summary: JSON.parse(r.summary) }));
}

export function getTrace(id: number): Trace | null {
  const row = db.prepare("SELECT trace FROM runs WHERE id = ?").get(id) as { trace: string } | undefined;
  return row ? { id, ...JSON.parse(row.trace) } : null;
}

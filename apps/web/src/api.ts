import type { Catalog, PageContents, PageRef, Rows, RowsRequest, RunListItem, Trace } from "@pgroute/shared";

async function call<T>(path: string, body?: unknown): Promise<T> {
  const res = await fetch(`/api${path}`, body === undefined ? {} : {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    const text = await res.text();
    let message = text;
    try {
      const json = JSON.parse(text) as { message?: string; error?: string };
      message = json.message ?? json.error ?? text;
    } catch { /* not JSON: show it as it is */ }
    throw new Error(message || `The backend answered ${res.status}.`);
  }
  return (await res.json()) as T;
}

export type Action = "checkpoint" | "vacuum" | "drop-caches" | "reset-data";
export const api = {
  runs: () => call<RunListItem[]>("/runs"),
  trace: (id: number) => call<Trace>(`/runs/${id}`),
  run: (sql: string) => call<Trace>("/runs", { sql }),
  page: (p: PageRef) => call<PageContents>(`/pages/${p.rel}/${p.fork}/${p.block}`),
  catalog: () => call<Catalog>("/catalog"),
  rows: (request: RowsRequest) => call<Rows>("/browse/rows", request),
  browse: (sql: string) => call<Rows>("/browse/sql", { sql }),
  /** checkpoint and vacuum are traced and return their trace. */
  action: (name: Action) => call<Trace | { ok: true }>(`/actions/${name}`, {}),
};

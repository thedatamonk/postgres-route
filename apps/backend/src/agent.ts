// Client for the agent inside the Postgres container (apps/agent).
import type { AgentTrace, CacheMap } from "@pgroute/shared";

const AGENT_URL = process.env.AGENT_URL ?? "http://postgres:7070";

async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
  const res = await fetch(AGENT_URL + path, {
    method,
    ...(body !== undefined && { body: JSON.stringify(body) }),
  });
  if (!res.ok) throw new Error(`agent ${method} ${path}: ${res.status} ${await res.text()}`);
  return (await res.json()) as T;
}

export const agent = {
  startTrace: (pid: number) => call<unknown>("POST", "/trace/start", { pid }),
  stopTrace: () => call<AgentTrace>("POST", "/trace/stop"),
  cacheMaps: (files: string[]) => call<CacheMap[]>("POST", "/cache", { files }),
  dropCaches: () => call<unknown>("POST", "/drop-caches"),
  plans: (pid: number, since: number) => call<unknown[]>("GET", `/log?pid=${pid}&since=${since}`),
};

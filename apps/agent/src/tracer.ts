// Runs bpftrace for one session at a time and collects its events in memory.
import { spawn, type ChildProcess } from "node:child_process";
import { once } from "node:events";
import { createInterface } from "node:readline";
import type { AgentTrace, TraceEvent } from "@pgroute/shared";

const SCRIPT = new URL("./trace.bt", import.meta.url).pathname;
// ponytail: fixed cap, about 10 full scans of `users`. Stream to disk if bigger traces matter.
const MAX_EVENTS = 250_000;
const READY_TIMEOUT_MS = 20_000;

interface Running {
  child: ChildProcess;
  closed: Promise<unknown>;
  trace: AgentTrace;
}
let running: Running | null = null;

export async function startTrace(pid: number): Promise<void> {
  if (running) await stopTrace(); // a caller died without stopping

  const child = spawn("bpftrace", [SCRIPT, String(pid)], {
    stdio: ["ignore", "pipe", "pipe"],
    // Bigger kernel buffer (pages per CPU), so bursts of events are not dropped.
    env: { ...process.env, BPFTRACE_PERF_RB_PAGES: "1024" },
  });
  const trace: AgentTrace = { events: [], lost: 0, truncated: false };
  const closed = once(child, "close");
  running = { child, closed, trace };

  let stderr = "";
  const ready = new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("bpftrace was not ready in time")), READY_TIMEOUT_MS);
    const onLine = (line: string) => {
      if (line.startsWith("{")) {
        if (trace.events.length < MAX_EVENTS) trace.events.push(JSON.parse(line) as TraceEvent);
        else trace.truncated = true;
      } else if (line === "TRACER_READY") {
        clearTimeout(timer);
        resolve();
      } else {
        trace.lost += Number(/lost (\d+) events/i.exec(line)?.[1] ?? 0);
      }
    };
    createInterface({ input: child.stdout! }).on("line", onLine);
    createInterface({ input: child.stderr! }).on("line", (line) => {
      stderr = (stderr + line + "\n").slice(-4000);
      onLine(line);
    });
    closed.then(
      () => { clearTimeout(timer); reject(new Error(`bpftrace exited: ${stderr}`)); },
      (err) => { clearTimeout(timer); reject(err); },
    );
  });

  try {
    await ready;
  } catch (err) {
    child.kill("SIGKILL");
    running = null;
    throw err;
  }
}

export async function stopTrace(): Promise<AgentTrace> {
  if (!running) throw new Error("no trace is running");
  const { child, closed, trace } = running;
  running = null;
  // On SIGINT bpftrace prints what is still buffered, then exits.
  child.kill("SIGINT");
  await closed;
  // Each CPU has its own buffer, so lines can arrive slightly out of order.
  trace.events.sort((a, b) => a.t_ns - b.t_ns);
  return trace;
}

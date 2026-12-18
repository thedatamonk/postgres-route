// The agent runs as root inside the Postgres container, because tracing and the
// page cache are only visible from there. compose does not publish its port.
import { createServer, type IncomingMessage } from "node:http";
import { cacheMaps, dropCaches, isRelationFile, plansFromLog } from "./pgfiles.ts";
import { startTrace, stopTrace } from "./tracer.ts";

const PORT = 7070;

class BadRequest extends Error {}

function positiveInt(value: unknown, name: string): number {
  const n = Number(value);
  if (!Number.isSafeInteger(n) || n <= 0) throw new BadRequest(`${name} must be a positive integer`);
  return n;
}

async function readJson(req: IncomingMessage): Promise<Record<string, unknown>> {
  let text = "";
  for await (const chunk of req.setEncoding("utf8")) text += chunk;
  try {
    return (JSON.parse(text || "{}") ?? {}) as Record<string, unknown>;
  } catch {
    throw new BadRequest("body is not valid JSON");
  }
}

async function handle(req: IncomingMessage): Promise<unknown> {
  const url = new URL(req.url ?? "/", "http://agent");
  switch (`${req.method} ${url.pathname}`) {
    case "GET /health":
      return { ok: true };
    case "POST /trace/start":
      await startTrace(positiveInt((await readJson(req)).pid, "pid"));
      return { ok: true };
    case "POST /trace/stop":
      return stopTrace();
    case "POST /cache": {
      const { files } = await readJson(req);
      if (!Array.isArray(files) || !files.every(isRelationFile))
        throw new BadRequest("files must be relation files such as base/5/16492");
      return cacheMaps(files);
    }
    case "POST /drop-caches":
      await dropCaches();
      return { ok: true };
    case "GET /log":
      return plansFromLog(
        positiveInt(url.searchParams.get("pid"), "pid"),
        positiveInt(url.searchParams.get("since"), "since"),
      );
    default:
      return undefined;
  }
}

createServer(async (req, res) => {
  const send = (status: number, body: unknown) =>
    res.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(body));
  try {
    const body = await handle(req);
    if (body === undefined) send(404, { error: "not found" });
    else send(200, body);
  } catch (err) {
    if (!(err instanceof BadRequest)) console.error(err);
    send(err instanceof BadRequest ? 400 : 500, { error: (err as Error).message });
  }
}).listen(PORT, () => console.log(`agent listening on ${PORT}`));

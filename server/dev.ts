import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { Readable } from "node:stream";
import { CORS, handle } from "./generate";
import { EXAMPLES } from "../src/openui/prompt";

const port = Number(process.env.PORT ?? 8787);
const MAX_BODY = 64 * 1024;

/** DOOM_FIXTURE=1 replays a sample program slowly, for working on the UI without a key. */
function fixture(raw: string): Response {
  let intent = "";
  try {
    intent = String(JSON.parse(raw || "{}").intent ?? "");
  } catch {
    return new Response("Bad request", { status: 400, headers: CORS });
  }
  const pick = /pizza|party|drinks/i.test(intent) ? 1 : /laptop/i.test(intent) ? 2 : 0;
  const program = EXAMPLES[pick].split("\n").slice(1).join("\n");
  const encoder = new TextEncoder();
  let i = 0;
  const body = new ReadableStream<Uint8Array>({
    async pull(controller) {
      if (i >= program.length) return controller.close();
      await new Promise((r) => setTimeout(r, 25));
      controller.enqueue(encoder.encode(program.slice(i, (i += 12))));
    },
  });
  return new Response(body, { headers: { ...CORS, "Content-Type": "text/plain; charset=utf-8" } });
}

createServer((req, res) => {
  serve(req, res).catch(() => res.destroy());
}).listen(port, "127.0.0.1", () => console.log(`API on http://localhost:${port}/api/generate`));

async function serve(req: IncomingMessage, res: ServerResponse) {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const c of req) {
    size += (c as Buffer).length;
    if (size > MAX_BODY) {
      res.writeHead(413, CORS).end("Request too large");
      req.destroy();
      return;
    }
    chunks.push(c as Buffer);
  }
  const raw = Buffer.concat(chunks);
  const request = new Request(`http://localhost:${port}${req.url}`, {
    method: req.method,
    // The socket address is the only caller identity this server can trust.
    headers: { ...(req.headers as Record<string, string>), "x-real-ip": req.socket.remoteAddress ?? "unknown" },
    body: req.method === "POST" ? raw : undefined,
  });
  const response =
    process.env.DOOM_FIXTURE && req.method === "POST"
      ? fixture(raw.toString())
      : await handle(request);
  res.writeHead(response.status, Object.fromEntries(response.headers));
  if (!response.body) return void res.end();
  // A Gateway failure after the first chunk ends this answer, not the server.
  Readable.fromWeb(response.body as never)
    .on("error", () => res.destroy())
    .pipe(res);
}

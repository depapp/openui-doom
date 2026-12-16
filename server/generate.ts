import OpenAI from "openai";
import { generateSystemPrompt } from "@openuidev/lang-core";
import spec from "../src/openui/spec.json" with { type: "json" };
import { EXAMPLES, INSTRUCTIONS, buildUserMessage, type GenerateRequest } from "../src/openui/prompt.js";
import { askWith, liveContext, monidReady, research, type MonidEvent } from "./monid.js";

const MAX_INTENT = 400;

export function parseRequest(body: unknown): GenerateRequest {
  const b = (body ?? {}) as Partial<GenerateRequest>;
  if (typeof b.intent !== "string" || !b.intent.trim()) throw new Error("intent is required");
  const state: Record<string, unknown> = {};
  if (b.state && typeof b.state === "object") {
    for (const [k, v] of Object.entries(b.state).slice(0, 30)) {
      if (typeof v === "number" || typeof v === "boolean" || (typeof v === "string" && v.length <= 80)) state[k.slice(0, 80)] = v;
    }
  }
  return {
    intent: b.intent.slice(0, MAX_INTENT),
    program: typeof b.program === "string" ? b.program.slice(0, 8000) : undefined,
    state,
  };
}

export const systemPrompt = () =>
  generateSystemPrompt({
    library: spec as never,
    promptOptions: { examples: EXAMPLES, bindings: true, editMode: true },
    instructions: INSTRUCTIONS,
  });

/** Marks a line of the stream as a Monid event instead of program text. */
export const EVENT = "\u001e";

/** Streams OpenUI Lang for one request as plain text, preceded by one EVENT line per live-data step. */
export function generate(req: GenerateRequest, signal?: AbortSignal, permit?: () => boolean): ReadableStream<Uint8Array> {
  const apiKey = process.env.THESYS_API_KEY;
  const encoder = new TextEncoder();
  let started = false, wrote = false;
  return new ReadableStream({
    async start(controller) {
      try {
        if (!apiKey) throw new Error("THESYS_API_KEY is not set on the server");
        const gateway = new OpenAI({ apiKey, baseURL: process.env.DOOM_BASE_URL ?? "https://api.thesys.dev/v1" });
        const model = process.env.DOOM_MODEL ?? "google/gemini-3.6-flash-free";
        const emit = (e: MonidEvent) => {
          started = true;
          controller.enqueue(encoder.encode(`${EVENT}${JSON.stringify(e)}\n`));
        };
        const data = permit ? await research(req.intent, askWith(gateway, model), emit, signal, permit) : null;
        const completion = await gateway.chat.completions.create(
          {
            model,
            messages: [
              { role: "system", content: systemPrompt() },
              { role: "user", content: data ? `${liveContext(data)}\n\n${buildUserMessage(req)}` : buildUserMessage(req) },
            ],
            stream: true,
          },
          { signal },
        );
        for await (const chunk of completion) {
          const text = chunk.choices[0]?.delta?.content;
          if (!text) continue;
          wrote = true;
          controller.enqueue(encoder.encode(text));
        }
        controller.close();
      } catch (e) {
        // Once events are out the status is already 200, so a failure before any program text travels as an event.
        if (!started || wrote || signal?.aborted) return controller.error(e);
        controller.enqueue(encoder.encode(`${EVENT}${JSON.stringify({ step: "fail", text: e instanceof Error ? e.message : "Generation failed" })}\n`));
        controller.close();
      }
    },
  });
}

export const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
};

const WINDOW_MS = 60_000;
const hits = new Map<string, number[]>();

/** Per-instance sliding window; enough to stop one caller draining the model quota. */
export function allow(ip: string, now = Date.now(), limit = Number(process.env.DOOM_RATE_LIMIT ?? 12)): boolean {
  const recent = (hits.get(ip) ?? []).filter((t) => now - t < WINDOW_MS);
  if (recent.length >= limit) {
    hits.set(ip, recent);
    return false;
  }
  recent.push(now);
  hits.set(ip, recent);
  if (hits.size > 5000) for (const [key, times] of hits) if (now - times[times.length - 1] >= WINDOW_MS) hits.delete(key);
  return true;
}

/** Set by the host from the connection (Vercel, server/dev.ts), never taken from the caller. */
const clientIp = (request: Request) => request.headers.get("x-real-ip") ?? "unknown";

/** Fetch-style handler shared by the Vercel function and the local dev server. */
export async function handle(request: Request): Promise<Response> {
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });
  if (request.method !== "POST") return new Response("Method not allowed", { status: 405, headers: CORS });
  if (!allow(clientIp(request))) {
    return new Response("Too many requests. Try again in a minute.", { status: 429, headers: { ...CORS, "Retry-After": "60" } });
  }
  let req: GenerateRequest;
  try {
    req = parseRequest(await request.json());
  } catch (e) {
    return new Response(e instanceof Error ? e.message : "Bad request", { status: 400, headers: CORS });
  }
  if (!process.env.THESYS_API_KEY) return new Response("The server has no Gateway key", { status: 503, headers: CORS });
  // Pull the first chunk before answering so upstream failures become a real status code.
  // Live data costs money, so it has its own, tighter limit; over it the answer comes from the model alone.
  const permit = () => allow(`monid:${clientIp(request)}`, Date.now(), Number(process.env.MONID_RATE_LIMIT ?? 4));
  const reader = generate(req, request.signal, monidReady() ? permit : undefined).getReader();
  let first: ReadableStreamReadResult<Uint8Array>;
  try {
    first = await reader.read();
  } catch (e) {
    const message = e instanceof Error ? e.message : "Generation failed";
    return new Response(message, { status: /credits|balance/i.test(message) ? 402 : 502, headers: CORS });
  }
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      if (first.value) controller.enqueue(first.value);
      if (first.done) controller.close();
    },
    async pull(controller) {
      try {
        const { value, done } = await reader.read();
        if (value) controller.enqueue(value);
        if (done) controller.close();
      } catch (e) {
        controller.error(e);
      }
    },
    cancel: () => reader.cancel(),
  });
  return new Response(body, {
    headers: { ...CORS, "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store", "X-Accel-Buffering": "no" },
  });
}

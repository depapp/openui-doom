import { withModel } from "./models.js";

/** One step of the live-data run, streamed to the page ahead of the program. */
export interface MonidEvent {
  step: "discover" | "found" | "run" | "done" | "skip" | "error" | "fail";
  text: string;
  provider?: string;
  endpoint?: string;
  cost?: number;
}
export interface Live { provider: string; endpoint: string; cost: number; data: string }
type Emit = (e: MonidEvent) => void;
type Json = Record<string, unknown>;

const API = "https://api.monid.ai/v1";
const MAX_COST = Number(process.env.MONID_MAX_COST ?? 0.005);
const MAX_DATA = 5000;

export const monidReady = () => !!process.env.MONID_API_KEY;

async function call(path: string, body: unknown, signal?: AbortSignal): Promise<{ status: number; json: Json }> {
  const res = await fetch(API + path, {
    method: body === undefined ? "GET" : "POST",
    headers: { Authorization: `Bearer ${process.env.MONID_API_KEY}`, "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal,
  });
  return { status: res.status, json: ((await res.json().catch(() => null)) ?? {}) as Json };
}

const usd = (price: unknown): number => {
  const p = (price ?? {}) as { amount?: number | { value?: number }; default?: unknown };
  if (p.default) return usd(p.default);
  return typeof p.amount === "number" ? p.amount : (p.amount?.value ?? 0);
};

const NOISE = /^(id|.*_id|.*Id|avatar.*|profile_image.*|thumbnail.*|media|entities|cursor|meta|.*_url|permalink|icon.*|banner.*|preview|.*html|flair.*|awards?.*|kids|search_parameters|link|url)$/;

/** Shrinks a provider payload to what fits a prompt: drops ids, images and markup, trims long text and lists. */
export function compact(value: unknown, depth = 0): unknown {
  if (typeof value === "string") return value.length > 220 ? value.slice(0, 220) + "..." : value;
  if (value === null || typeof value !== "object") return value;
  if (depth > 6) return undefined;
  if (Array.isArray(value)) return value.slice(0, 8).map((v) => compact(v, depth + 1)).filter((v) => v !== undefined);
  const out: Json = {};
  for (const [k, v] of Object.entries(value)) {
    if (NOISE.test(k) || v === null || v === "" || v === false) continue;
    const c = compact(v, depth + 1);
    if (c === undefined || (typeof c === "object" && !Object.keys(c as object).length)) continue;
    out[k] = c;
  }
  return out;
}

/** The first JSON object in a model reply. */
export function firstObject(text: string): Json | null {
  const start = text.indexOf("{");
  for (let end = text.lastIndexOf("}"); start >= 0 && end > start; end = text.lastIndexOf("}", end - 1)) {
    try {
      return JSON.parse(text.slice(start, end + 1)) as Json;
    } catch {
      // Try a shorter slice.
    }
  }
  return null;
}

const PLAN = `You route questions for an app that can fetch live data from the internet through Monid, a catalog of data tools (web search, Reddit, X, YouTube, Hacker News, GitHub, news, products, prices, weather, stocks, crypto, places, jobs).
Reply with one JSON object and nothing else.
{"live": false} when the question is a calculation, plan or advice that needs no current facts.
{"live": true, "tool": "<2 to 4 words naming the kind of tool to search the catalog for, e.g. 'reddit search posts'>"} when the answer depends on what is true right now: posts, discussions, trends, news, prices, rankings, weather, a named account, repo, product or place.`;

const PICK = `You operate Monid data tools. Given a question and candidate tools with their input schemas, choose the one tool most likely to answer it and write its input.
Reply with one JSON object and nothing else: {"tool": <number>, "input": {"queryParams": {...}, "body": {...}, "pathParams": {...}}}
Include only the input sections the tool's schema has. Fill every required field, use the schema's exact field names and types, ask for about 8 results when the tool has a limit, and keep search text short.`;

export type Ask = (system: string, user: string, signal?: AbortSignal) => Promise<string>;

export const askWith = (): Ask => async (system, user, signal) => {
  const res = await withModel((client, model) => client.chat.completions.create({ model, messages: [{ role: "system", content: system }, { role: "user", content: user }] }, { signal }));
  return res.choices[0]?.message?.content ?? "";
};

async function finish(run: Json, signal?: AbortSignal): Promise<Json> {
  for (let i = 0; i < 12 && run.status === "RUNNING" && typeof run.runId === "string"; i++) {
    await new Promise((r) => setTimeout(r, 2000));
    run = (await call(`/runs/${run.runId}`, undefined, signal)).json;
  }
  return run;
}

/**
 * Decides whether the question needs live facts and, if so, finds a Monid tool for it, runs it and returns the data.
 * Only tools Monid marks read-only are considered. permit() is asked once a paid lookup is certain.
 * Returns null when no live data is needed or none could be fetched; the answer then comes from the model alone.
 */
export async function research(intent: string, ask: Ask, emit: Emit, signal?: AbortSignal, permit: () => boolean = () => true): Promise<Live | null> {
  try {
    const plan = firstObject(await ask(PLAN, intent, signal));
    if (!plan?.live || typeof plan.tool !== "string") return null;
    if (!permit()) {
      emit({ step: "skip", text: "Live data limit reached; answering without it" });
      return null;
    }
    emit({ step: "discover", text: `Searching Monid for "${plan.tool}"` });
    const found = await call("/discover", { query: plan.tool.slice(0, 80), limit: 8, readonly: true }, signal);
    const results = ((found.json.results as Json[] | undefined) ?? []).filter((r) => usd(r.price) <= MAX_COST).slice(0, 4);
    if (!results.length) {
      emit({ step: "skip", text: found.status === 401 ? "Monid key rejected" : "No Monid tool found" });
      return null;
    }
    const tools = await Promise.all(
      results.map(async (r) => {
        const detail = (await call("/inspect", { provider: r.provider, endpoint: r.endpoint }, signal)).json;
        return { provider: String(r.provider), endpoint: String(r.endpoint), price: usd(detail.price ?? r.price), description: `${r.description} ${String(detail.summary ?? "").slice(0, 700)}`, input: detail.input ?? detail.inputSchema, notes: detail.notes };
      }),
    );
    emit({ step: "found", text: `${tools.length} tools: ${tools.map((t) => t.provider + t.endpoint).join(", ")}`.slice(0, 200) });
    const menu = tools.map((t, i) => `Tool ${i}: ${t.provider} ${t.endpoint}, $${t.price} per call\n${t.description}\nInput schema: ${JSON.stringify(t.input).slice(0, 2500)}\nNotes: ${JSON.stringify(t.notes ?? []).slice(0, 600)}`).join("\n\n");
    let failure = "";
    for (let attempt = 0; attempt < 2; attempt++) {
      const pick = firstObject(await ask(PICK, `Question: ${intent}\n\n${menu}${failure}`, signal));
      const tool = tools[Number(pick?.tool)];
      if (!tool || !pick) break;
      emit({ step: "run", text: `Running ${tool.provider} ${tool.endpoint}`, provider: tool.provider, endpoint: tool.endpoint });
      const started = await call("/run", { provider: tool.provider, endpoint: tool.endpoint, input: pick.input ?? {}, maxCost: MAX_COST }, signal);
      const run = await finish(started.json, signal);
      const provider = (run.providerResponse ?? {}) as { httpStatus?: number; error?: unknown };
      if (run.status === "COMPLETED" && (provider.httpStatus ?? 200) < 400 && run.output != null) {
        const data = JSON.stringify(compact(run.output)).slice(0, MAX_DATA);
        if (data.length > 2) {
          const micro = ((run.billing as Json | undefined)?.reportedCost as { value?: number } | undefined)?.value;
          const cost = typeof micro === "number" ? micro / 1e6 : tool.price;
          emit({ step: "done", text: `Live data from ${tool.provider}`, provider: tool.provider, endpoint: tool.endpoint, cost });
          return { provider: tool.provider, endpoint: tool.endpoint, cost, data };
        }
      }
      const why = JSON.stringify(provider.error ?? run.message ?? run.reason ?? run.status ?? started.status).slice(0, 300);
      failure = `\n\nYour last choice, tool ${pick.tool} with input ${JSON.stringify(pick.input).slice(0, 400)}, failed: ${why}. Fix the input or choose another tool.`;
      // A run that is still going may yet be billed; starting another would pay twice.
      if (started.status === 402 || run.status === "BLOCKED" || run.status === "RUNNING") break;
    }
    emit({ step: "skip", text: "Monid returned no data; answering without it" });
    return null;
  } catch (e) {
    if (signal?.aborted) throw e;
    emit({ step: "error", text: "Monid step failed; answering without it" });
    return null;
  }
}

/** What the model is told about the fetched data. */
export const liveContext = (live: Live) => `Live data, fetched just now through Monid (${live.provider} ${live.endpoint}):
${live.data}

Build the hall from this data.
- Use only facts and numbers that appear in it. Never invent posts, names or figures.
- Show the real items: a Table or List of the top results, and Pillars comparing a real number across them (score, likes, views, price).
- Add a Barrels with 2 to 4 of the real items and screens whose text switches on the chosen one with a ternary, so shooting a barrel opens that item.
- Add a Sign reading "LIVE VIA MONID" followed by the source name.
- Each Demon must ask for more live data about one real item, for example "what are people saying about <item>".`;

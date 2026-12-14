import type { GenerateRequest } from "./openui/prompt";

const API_URL: string = import.meta.env.VITE_API_URL ?? "/api/generate";

/** Rewrites complete @Ceil(x) and @Floor(x) calls, which the runtime lacks, in terms of @Round. */
function rounding(text: string): string {
  const call = /@(Ceil|Floor)\(/g;
  let out = "";
  let at = 0;
  for (let m = call.exec(text); m; m = call.exec(text)) {
    const start = m.index + m[0].length;
    let depth = 1;
    let quoted = "";
    let end = start;
    for (; end < text.length && depth > 0; end++) {
      const c = text[end];
      if (quoted) {
        if (c === "\\") end++;
        else if (c === quoted) quoted = "";
      } else if (c === '"' || c === "'") quoted = c;
      else if (c === "(") depth++;
      else if (c === ")") depth--;
      else if (c === "\n") break;
    }
    // Still streaming, or malformed: leave it alone.
    if (depth > 0) continue;
    const inner = rounding(text.slice(start, end - 1));
    out += text.slice(at, m.index) + (m[1] === "Floor" ? `@Round((${inner}) - 0.5)` : `(0 - @Round(0 - (${inner}) - 0.5))`);
    at = call.lastIndex = end;
  }
  return out + text.slice(at);
}

/** Strips any code fence the model wrapped around the program, and rewrites rounding functions the runtime lacks. */
export function clean(text: string): string {
  return rounding(text)
    .split("\n")
    .filter((line) => !/^\s*```/.test(line))
    .join("\n")
    .trim();
}

export async function streamProgram(req: GenerateRequest, onText: (soFar: string) => void, signal: AbortSignal): Promise<string> {
  const res = await fetch(API_URL, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(req), signal });
  if (!res.ok || !res.body) {
    const detail = await res.text().catch(() => "");
    throw new Error(
      res.status === 402 ? "The server is out of model credits." : res.status === 429 ? "Too many requests. Try again in a minute." : detail.slice(0, 200) || `The server answered ${res.status}.`,
    );
  }
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let text = "";
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    text += decoder.decode(value, { stream: true });
    onText(clean(text));
  }
  return clean(text);
}

import { createStreamingParser, createStore, evaluateRoot, mergeStatements, type ElementNode } from "@openuidev/lang-core";
import { library } from "./library";
import type { GenerateRequest } from "./prompt";

export type Scalar = number | string | boolean;
/** A reactive prop: the value now, and the $variable a control writes back to. */
export interface Bound { var: string; value: Scalar | null }
export interface Node { id: string; type: string; partial?: boolean; props: Record<string, unknown> }
export interface Snapshot { root: Node | null; source: string; streaming: boolean; error?: string }
export type Stream = (req: GenerateRequest, onText: (soFar: string) => void, signal: AbortSignal) => Promise<string>;

const schema = library.toJSONSchema();
const isNode = (x: unknown): boolean => (Array.isArray(x) ? x.some(isNode) : !!x && typeof x === "object" && (x as { type?: unknown }).type === "element");
const flat = (x: unknown[]): unknown[] => x.flatMap((y) => (Array.isArray(y) ? flat(y) : [y]));

/** One answer: the program text, its parser and the values the player has set. */
export class Session {
  private parser = createStreamingParser(schema);
  private store = createStore();
  private abort = new AbortController();
  private source = "";
  private streaming = false;
  private error?: string;
  private run = 0;

  constructor(private stream: Stream, private onChange: (s: Snapshot) => void) {}

  private plain(v: unknown, path: string): unknown {
    if (Array.isArray(v)) {
      // The model sometimes groups components into nested lists; table rows must stay nested.
      const items = v.flatMap((x) => (Array.isArray(x) && x.some(isNode) ? flat(x) : [x]));
      return items.filter((x) => x != null).map((x, i) => this.plain(x, `${path}.${i}`));
    }
    if (v && typeof v === "object") {
      const o = v as Record<string, unknown>;
      if (o.__reactive === "assign") return { var: o.target, value: this.store.get(o.target as string) ?? null };
      if (o.type === "element") {
        const e = o as unknown as ElementNode;
        const id = e.statementId ?? path;
        return { id, type: e.typeName, partial: e.partial, props: this.plain(e.props, id) };
      }
      return Object.fromEntries(Object.entries(o).map(([k, x]) => [k, this.plain(x, `${path}.${k}`)]));
    }
    return v;
  }

  snapshot(): Snapshot {
    const result = this.parser.getResult(!this.streaming);
    this.store.initialize(result.stateDeclarations, {});
    let root: Node | null = null;
    try {
      root = this.plain(evaluateRoot(result, { ctx: { getState: (n) => this.store.get(n), resolveRef: () => null }, library, store: this.store, errors: [] }), "root") as Node | null;
    } catch {
      // A half-streamed expression; the next chunk will fix it.
    }
    return { root, source: this.source, streaming: this.streaming, error: this.error };
  }

  set(name: string, value: Scalar) {
    this.store.set(name, value);
    this.onChange(this.snapshot());
  }

  /** Streams a new answer, or with change=true edits the one on screen and keeps the player's values. */
  async ask(intent: string, change = false) {
    this.abort.abort();
    const abort = (this.abort = new AbortController());
    const run = ++this.run;
    const base = change && this.source.trim() ? this.source : "";
    const state = base ? this.store.getSnapshot() : {};
    if (!base) this.store = createStore();
    this.parser = createStreamingParser(schema);
    if (base) this.parser.set(base);
    this.source = base;
    this.streaming = true;
    this.error = undefined;
    this.onChange(this.snapshot());
    try {
      await this.stream({ intent, program: base || undefined, state }, (fresh) => {
        if (run !== this.run) return;
        this.source = base ? mergeStatements(base, fresh) : fresh;
        this.parser.set(this.source);
        this.onChange(this.snapshot());
      }, abort.signal);
    } catch (e) {
      if (run === this.run && !abort.signal.aborted) this.error = e instanceof Error ? e.message : "Generation failed";
    } finally {
      if (run === this.run) {
        this.streaming = false;
        this.onChange(this.snapshot());
      }
    }
  }
}

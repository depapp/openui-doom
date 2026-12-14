import type { Bound, Node, Scalar } from "./openui/runtime";

// Turns the evaluated OpenUI tree into what each slot of the hall should show.

export const CAPACITY = { screens: 6, bars: 6, sliders: 4, toggles: 2, counters: 2, options: 4, demons: 2 };
export const PLATES = 16;

export type Screen =
  | { kind: "sign"; text: string }
  | { kind: "alert"; tone: "info" | "good" | "warn" | "bad"; text: string }
  | { kind: "stat"; label: string; value: string }
  | { kind: "meter"; label: string; value: string; fill: number }
  | { kind: "list"; title: string; items: string[] }
  | { kind: "table"; title: string; columns: string[]; rows: string[][] };
export interface Bar { label: string; value: string; level: number }
export interface Slider { label: string; var: string; value: number; text: string; min: number; max: number; step: number; steps: number }
export interface Toggle { label: string; var: string; value: boolean }
export interface Counter { label: string; var: string; value: number; text: string; min: number; max: number; step: number }
export interface Option { label: string; var: string; value: Scalar; chosen: boolean }
export interface Demon { label: string; prompt: string; kind: "imp" | "pinky" | "zombie" }

export interface Frame {
  title: string;
  screens: (Screen | null)[];
  bars: (Bar | null)[];
  sliders: (Slider | null)[];
  toggles: (Toggle | null)[];
  counters: (Counter | null)[];
  options: (Option | null)[];
  demons: (Demon | null)[];
  /** Components the hall had no room for. */
  dropped: string[];
}

export type Kind = Exclude<keyof Frame, "title" | "dropped">;
/** Which slot each component got, so it stays put while the answer streams and changes. */
export type Seats = Record<Kind, Map<string, number>>;

export const emptySeats = (): Seats => ({ screens: new Map(), bars: new Map(), sliders: new Map(), toggles: new Map(), counters: new Map(), options: new Map(), demons: new Map() });
export const emptyFrame = (): Frame => ({
  title: "",
  screens: Array(CAPACITY.screens).fill(null), bars: Array(CAPACITY.bars).fill(null), sliders: Array(CAPACITY.sliders).fill(null),
  toggles: Array(CAPACITY.toggles).fill(null), counters: Array(CAPACITY.counters).fill(null), options: Array(CAPACITY.options).fill(null),
  demons: Array(CAPACITY.demons).fill(null), dropped: [],
});

const str = (v: unknown): string => (typeof v === "string" ? v : typeof v === "number" || typeof v === "boolean" ? String(v) : "");
const num = (v: unknown, fallback = 0): number => (typeof v === "number" && Number.isFinite(v) ? v : typeof v === "string" && v.trim() !== "" && Number.isFinite(Number(v)) ? Number(v) : fallback);
const bound = (v: unknown): Bound | null => (v && typeof v === "object" && typeof (v as Bound).var === "string" ? (v as Bound) : null);
const nodes = (v: unknown): Node[] => (Array.isArray(v) ? v.filter((x): x is Node => !!x && typeof x === "object" && typeof (x as Node).type === "string" && !!(x as Node).props) : []);

/** 1234.5 -> "1,235"; "$" goes in front, any other unit behind. */
export function format(v: unknown, unit?: unknown): string {
  const u = str(unit).trim();
  if (typeof v !== "number") return u && str(v) ? `${str(v)} ${u}` : str(v);
  if (!Number.isFinite(v)) return "-";
  const abs = Math.abs(v), body = (abs >= 100 || Number.isInteger(v) ? Math.round(abs) : Math.round(abs * 10) / 10).toLocaleString("en-US");
  const sign = v < 0 ? "-" : "";
  return /^[$€£]$/.test(u) ? `${sign}${u}${body}` : u === "%" ? `${sign}${body}%` : u ? `${sign}${body} ${u}` : `${sign}${body}`;
}

export function plan(root: Node | null, seats: Seats): Frame {
  const frame = emptyFrame();
  if (!root) return frame;
  frame.title = str(root.props.title);
  const live: Record<Kind, Set<string>> = { screens: new Set(), bars: new Set(), sliders: new Set(), toggles: new Set(), counters: new Set(), options: new Set(), demons: new Set() };
  const todo: { kind: Kind; id: string; value: unknown; name: string }[] = [];
  const put = (kind: Kind, id: string, value: unknown, name: string) => { live[kind].add(id); todo.push({ kind, id, value, name }); };

  let barMax = 0;
  const bars: { node: Node; unit: unknown }[] = [];
  for (const n of nodes(root.props.items)) {
    const p = n.props;
    switch (n.type) {
      case "Sign": put("screens", n.id, { kind: "sign", text: str(p.text) }, "Sign"); break;
      case "Alert": put("screens", n.id, { kind: "alert", tone: ["info", "good", "warn", "bad"].includes(str(p.kind)) ? p.kind : "info", text: str(p.text) }, "Alert"); break;
      case "Stat": put("screens", n.id, { kind: "stat", label: str(p.label), value: format(p.value, p.unit) }, "Stat"); break;
      case "Meter": {
        const max = num(p.max, 1) || 1;
        put("screens", n.id, { kind: "meter", label: str(p.label), value: `${format(num(p.value), p.unit)} / ${format(max, p.unit)}`, fill: Math.max(0, Math.min(1, num(p.value) / max)) }, "Meter");
        break;
      }
      case "List": put("screens", n.id, { kind: "list", title: str(p.title), items: (Array.isArray(p.items) ? p.items : []).map(str).filter(Boolean).slice(0, 4) }, "List"); break;
      case "Table":
        put("screens", n.id, {
          kind: "table", title: str(p.title), columns: (Array.isArray(p.columns) ? p.columns : []).map(str).slice(0, 3),
          rows: (Array.isArray(p.rows) ? p.rows : []).filter(Array.isArray).slice(0, 4).map((r) => (r as unknown[]).slice(0, 3).map((c) => format(c))),
        }, "Table");
        break;
      case "Pillars":
        for (const b of nodes(p.pillars)) { bars.push({ node: b, unit: p.unit }); barMax = Math.max(barMax, Math.abs(num(b.props.value))); }
        break;
      case "Plates": {
        const b = bound(p.value);
        if (!b) break;
        const min = num(p.min), max = Math.max(num(p.max, min + 10), min);
        const span = max - min || 1;
        // The lane has 16 plates, so a finer step would have no plate of its own.
        const step = Math.max(Math.abs(num(p.step)) || span / 10, span / (PLATES - 1));
        const value = num(b.value, min);
        put("sliders", n.id, { label: str(p.label), var: b.var, value, text: format(value, p.unit), min, max, step, steps: Math.ceil(span / step - 1e-9) + 1 }, "Plates");
        break;
      }
      case "Dial": {
        const b = bound(p.value);
        if (!b) break;
        const value = num(b.value);
        put("counters", n.id, { label: str(p.label), var: b.var, value, text: format(value, p.unit), min: num(p.min, -Infinity), max: num(p.max, Infinity), step: Math.abs(num(p.step)) || 1 }, "Dial");
        break;
      }
      case "Switch": {
        const b = bound(p.value);
        if (b) put("toggles", n.id, { label: str(p.label), var: b.var, value: b.value === true }, "Switch");
        break;
      }
      case "Barrels": {
        const b = bound(p.value);
        if (!b) break;
        for (const o of nodes(p.options)) {
          const value = o.props.value as Scalar;
          put("options", o.id, { label: str(o.props.label) || str(value), var: b.var, value, chosen: str(value) === str(b.value) }, "Barrel");
        }
        break;
      }
      case "Demon":
        put("demons", n.id, { label: str(p.label), prompt: str(p.prompt), kind: ["imp", "pinky", "zombie"].includes(str(p.kind)) ? p.kind : "imp" }, "Demon");
        break;
    }
  }
  for (const { node, unit } of bars) {
    const v = num(node.props.value);
    put("bars", node.id, { label: str(node.props.label), value: format(v, unit), level: barMax ? Math.max(0, v) / barMax : 0 }, "Pillar");
  }

  // Free the seats of components that are gone, then seat newcomers in the lowest free slot.
  for (const kind of Object.keys(seats) as Kind[]) for (const id of [...seats[kind].keys()]) if (!live[kind].has(id)) seats[kind].delete(id);
  for (const { kind, id, value, name } of todo) {
    let slot = seats[kind].get(id);
    if (slot === undefined) {
      const taken = new Set(seats[kind].values());
      slot = frame[kind].findIndex((_, i) => !taken.has(i));
      if (slot < 0) { frame.dropped.push(name); continue; }
      seats[kind].set(id, slot);
    }
    (frame[kind] as unknown[])[slot] = value;
  }
  return frame;
}

/** The value a slider takes when the player stands on plate k of its lane. */
export function plateValue(s: Slider, k: number): number {
  const i = Math.min(s.steps - 1, Math.floor((k * s.steps) / PLATES));
  return Math.min(s.max, Math.round((s.min + i * s.step) * 1e6) / 1e6);
}
/** How many plates of the lane are lit for the current value. */
export function platesLit(s: Slider): number {
  const i = Math.max(0, Math.min(s.steps - 1, Math.round((s.value - s.min) / s.step)));
  return Math.ceil(((i + 1) * PLATES) / s.steps);
}
export const stepCounter = (c: Counter, dir: 1 | -1): number => Math.max(c.min, Math.min(c.max, Math.round((c.value + dir * c.step) * 1e6) / 1e6));

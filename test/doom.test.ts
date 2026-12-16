import { createParser } from "@openuidev/lang-core";
import { describe, expect, it } from "vitest";
import { clean, split } from "../src/api";
import { compact, firstObject, research } from "../server/monid";
import { CAPACITY, PLATES, emptySeats, format, plan, plateValue, platesLit, stepCounter, type Slider } from "../src/hall";
import { EXAMPLES, buildUserMessage } from "../src/openui/prompt";
import { Session, type Snapshot, type Stream } from "../src/openui/runtime";
import spec from "../src/openui/spec.json";
import { layout } from "../wad/layout.mjs";

const program = (i: number) => EXAMPLES[i].split("\n").slice(1).join("\n");
const fixed = (text: string): Stream => async (_req, onText) => { onText(text); return text; };

async function run(text: string) {
  let last: Snapshot = { root: null, source: "", streaming: false };
  const session = new Session(fixed(text), (s) => { last = s; });
  await session.ask("test");
  return { session, get: () => last };
}

describe("prompt", () => {
  it("examples parse against the component spec without errors", () => {
    for (const example of EXAMPLES) {
      const result = createParser(spec.schema as never).parse(example.split("\n").slice(1).join("\n"));
      expect(result.root?.typeName).toBe("Level");
      expect(result.meta.errors).toEqual([]);
      expect(result.meta.unresolved).toEqual([]);
    }
  });
  it("sends the current program and the player's values with a change", () => {
    const msg = buildUserMessage({ intent: "add flights", program: "root = Level(\"x\", [])", state: { $days: 4 } });
    expect(msg).toContain("Current program:");
    expect(msg).toContain("$days = 4");
    expect(msg.endsWith("User: add flights")).toBe(true);
  });
  it("strips code fences from model output", () => {
    expect(clean("```openui\nroot = Level(\"a\", [])\n```")).toBe("root = Level(\"a\", [])");
  });
});

describe("hall", () => {
  it("seats every component of the Tokyo example", async () => {
    const { get } = await run(program(0));
    const f = plan(get().root, emptySeats());
    expect(f.title).toBe("Tokyo trip budget");
    expect(f.sliders.filter(Boolean).map((s) => s!.text)).toEqual(["7", "$130"]);
    expect(f.toggles[0]).toMatchObject({ label: "Rail pass", value: true });
    expect(f.bars.filter(Boolean).map((b) => b!.value)).toEqual(["$910", "$315", "$330"]);
    expect(f.bars[0]!.level).toBe(1);
    expect(f.screens[0]).toEqual({ kind: "stat", label: "Whole trip", value: "$1,555" });
    expect(f.demons[0]).toMatchObject({ label: "Add flights", kind: "imp" });
    expect(f.dropped).toEqual([]);
  });

  it("recalculates when the player changes a value, with no new request", async () => {
    const { session, get } = await run(program(0));
    session.set("$days", 4);
    session.set("$rail", false);
    const f = plan(get().root, emptySeats());
    expect(f.screens[0]).toMatchObject({ value: "$940" });
    expect(f.bars.filter(Boolean).map((b) => b!.value)).toEqual(["$520", "$180", "$240"]);
  });

  it("marks the chosen barrel and follows a new choice", async () => {
    const { session, get } = await run(program(1));
    const seats = emptySeats();
    expect(plan(get().root, seats).options.map((o) => o?.chosen)).toEqual([false, true, false, undefined]);
    session.set("$hunger", "big");
    const f = plan(get().root, seats);
    expect(f.options.map((o) => o?.chosen)).toEqual([false, false, true, undefined]);
    expect(f.screens[1]).toMatchObject({ label: "Slices", value: "48" });
  });

  it("keeps a component in its slot when others are removed", async () => {
    const { get } = await run(program(0));
    const seats = emptySeats();
    plan(get().root, seats);
    const root = get().root!;
    const items = (root.props.items as { id: string }[]).filter((n) => n.id !== "total");
    const f = plan({ ...root, props: { ...root.props, items } }, seats);
    expect(f.screens[0]).toBeNull();
    expect(f.screens[1]).toMatchObject({ kind: "sign" });
  });

  it("reports what does not fit instead of overflowing", async () => {
    const signs = Array.from({ length: CAPACITY.screens + 2 }, (_, i) => `s${i}`);
    const { get } = await run(`root = Level("Many", [${signs.join(", ")}])\n${signs.map((s) => `${s} = Sign("${s}")`).join("\n")}`);
    const f = plan(get().root, emptySeats());
    expect(f.screens.every(Boolean)).toBe(true);
    expect(f.dropped).toEqual(["Sign", "Sign"]);
  });

  it("builds a partial hall from a half-streamed program", async () => {
    let last: Snapshot = { root: null, source: "", streaming: false };
    const half = program(0).split("\n").slice(0, 6).join("\n") + "\nhotel = Plates(\"Hot";
    const session = new Session(async (_r, onText) => { onText(half); await new Promise(() => {}); return ""; }, (s) => { last = s; });
    void session.ask("test");
    await Promise.resolve();
    const f = plan(last.root, emptySeats());
    expect(last.streaming).toBe(true);
    expect(f.title).toBe("Tokyo trip budget");
    expect(f.sliders[0]).toMatchObject({ label: "Days", value: 7 });
  });
});

describe("controls", () => {
  const s: Slider = { label: "Days", var: "$days", value: 7, text: "7", min: 2, max: 14, step: 1, steps: 13 };
  it("maps every plate of a lane to a value in range, ends included", () => {
    const values = Array.from({ length: PLATES }, (_, k) => plateValue(s, k));
    expect(values[0]).toBe(2);
    expect(values[PLATES - 1]).toBe(14);
    expect(new Set(values).size).toBe(13);
  });
  it("lights the plates up to the one that gives the current value", () => {
    for (let v = 2; v <= 14; v++) expect(plateValue(s, platesLit({ ...s, value: v }) - 1)).toBe(v);
  });
  it("ends a lane on the maximum when the step does not divide the range", async () => {
    const { get } = await run('root = Level("x", [p])\n$v = 400000\np = Plates("Price", $v, 150000, 1000000, 25000, "$")');
    const lane = plan(get().root, emptySeats()).sliders[0]!;
    expect(plateValue(lane, 0)).toBe(150000);
    expect(plateValue(lane, PLATES - 1)).toBe(1000000);
  });
  it("steps a counter and stops at its limits", () => {
    const c = { label: "Guests", var: "$g", value: 38, text: "38", min: 2, max: 40, step: 2 };
    expect(stepCounter(c, 1)).toBe(40);
    expect(stepCounter({ ...c, value: 40 }, 1)).toBe(40);
    expect(stepCounter({ ...c, value: 2 }, -1)).toBe(2);
  });
  it("formats money, percentages and units", () => {
    expect(format(1555, "$")).toBe("$1,555");
    expect(format(-20, "$")).toBe("-$20");
    expect(format(12.34, "%")).toBe("12.3%");
    expect(format(3, "pies")).toBe("3 pies");
  });
});

describe("level", () => {
  const map = layout();
  it("has a slot for everything the planner can seat", () => {
    expect(map.slots.screens).toHaveLength(CAPACITY.screens);
    expect(map.slots.bars).toHaveLength(CAPACITY.bars);
    expect(map.slots.sliders).toHaveLength(CAPACITY.sliders);
    expect(map.slots.toggles).toHaveLength(CAPACITY.toggles);
    expect(map.slots.counters).toHaveLength(CAPACITY.counters);
    expect(map.slots.picks).toHaveLength(CAPACITY.options);
    expect(map.slots.demons).toHaveLength(CAPACITY.demons);
    for (const s of map.slots.sliders) expect(s.plates).toHaveLength(PLATES);
  });
  it("never lets two blocks overlap", () => {
    const blocks = map.rects.slice(1);
    for (const a of blocks) for (const b of blocks)
      if (a !== b) expect(a.x0 >= b.x1 || b.x0 >= a.x1 || a.y0 >= b.y1 || b.y0 >= a.y1).toBe(true);
  });
  it("gives every moving sector and shootable line its own tag", () => {
    const tags = [...map.rects.map((r: { tag?: number }) => r.tag), ...map.walls.map((w: { tag?: number }) => w.tag)].filter(Boolean);
    expect(new Set(tags).size).toBe(tags.length);
  });
});

describe("live data through Monid", () => {
  it("splits event lines off the front of the stream", () => {
    const e = { step: "run", text: "Running x /y" };
    expect(split(`\u001e${JSON.stringify(e)}\nroot = Level("a", [])`)).toEqual({ events: [e], text: 'root = Level("a", [])', pending: false });
    expect(split(`\u001e{"step":"ru`)).toEqual({ events: [], text: "", pending: true });
    expect(split("root = 1").text).toBe("root = 1");
  });
  it("shrinks provider payloads to text the model can use", () => {
    const out = compact({ posts: Array.from({ length: 20 }, (_, i) => ({ id: i, title: "t".repeat(400), thumbnail_url: "x", score: i, kids: [1], author: null })) }) as { posts: Record<string, unknown>[] };
    expect(out.posts).toHaveLength(8);
    expect(Object.keys(out.posts[1])).toEqual(["title", "score"]);
    expect((out.posts[0].title as string).length).toBe(223);
  });
  it("reads the JSON object out of a model reply", () => {
    expect(firstObject('```json\n{"live": true, "tool": "reddit search"}\n```')).toEqual({ live: true, tool: "reddit search" });
    expect(firstObject("no")).toBeNull();
  });
  it("answers without Monid when the question needs no live facts", async () => {
    const events: string[] = [];
    expect(await research("pizza for 12", async () => '{"live": false}', (e) => events.push(e.step))).toBeNull();
    expect(events).toEqual([]);
  });
  it("skips the lookup when the visitor is over the live-data limit", async () => {
    const events: string[] = [];
    expect(await research("bitcoin price", async () => '{"live": true, "tool": "crypto price"}', (e) => events.push(e.step), undefined, () => false)).toBeNull();
    expect(events).toEqual(["skip"]);
  });
});

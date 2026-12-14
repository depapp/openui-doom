import { EVENT, SFX, THING, type Engine } from "./engine";
import { emptyFrame, plateValue, platesLit, stepCounter, type Frame, type Screen } from "./hall";
import type { Scalar } from "./openui/runtime";
import { COLOR, TINT, face, pillar, quantizer, render, screen, title, type Draw } from "./paint";

const BARREL = 1000, DEMON = 2000;
const RESPAWN_MS = 1400;
const SPEED = { block: 8, bar: 6, shutter: 6 };

export interface Actions {
  set(name: string, value: Scalar): void;
  ask(prompt: string): void;
}

/** Makes the hall match a Frame, touching only the slots that changed, and turns game events into actions. */
export class Hall {
  private shown = new Map<string, string>();
  private frame: Frame = emptyFrame();
  private streaming = false;
  private nearest: ReturnType<typeof quantizer>;
  private barrels: ("none" | "alive" | "dead")[];
  private demons: ("none" | "alive" | "dead")[];
  private plates = new Map<number, [number, number]>();
  private lines = new Map<number, { kind: "toggle" | "counter"; slot: number; dir: number }>();
  private lastHit = new Map<number, number>();

  constructor(private engine: Engine, private actions: Actions) {
    const s = engine.slots;
    this.nearest = quantizer(s.palette);
    this.barrels = s.picks.map(() => "none");
    this.demons = s.demons.map(() => "none");
    s.sliders.forEach((lane, i) => lane.plates.forEach((tag, k) => this.plates.set(tag, [i, k])));
    s.toggles.forEach((b, i) => this.lines.set(b.faces[0].line, { kind: "toggle", slot: i, dir: 0 }));
    s.counters.forEach((b, i) => b.faces.forEach((f, k) => this.lines.set(f.line, { kind: "counter", slot: i, dir: k - 1 })));
    engine.onEvent = (kind, id) => this.event(kind, id);
    this.paint(s.title, title("ASK ANYTHING"), 768, 128);
  }

  private changed(key: string, value: unknown): boolean {
    const json = JSON.stringify(value ?? null);
    if (this.shown.get(key) === json) return false;
    this.shown.set(key, json);
    return true;
  }

  private paint(tex: string | string[], draw: Draw, w: number, h: number) {
    const names = Array.isArray(tex) ? tex : [tex];
    render(this.nearest, draw, w, h, names.length).forEach((columns, i) => this.engine.texture(names[i], columns));
  }

  apply(frame: Frame, streaming: boolean) {
    const e = this.engine, s = e.slots;
    this.frame = frame;

    if (this.changed("title", frame.title)) this.paint(s.title, title(frame.title || "ASK ANYTHING"), 768, 128);

    frame.screens.forEach((v, i) => {
      if (!this.changed(`screen${i}`, v)) return;
      const slot = s.screens[i];
      if (v) this.paint(slot.tex, screen(v), 256, 128);
      e.move(slot.tag, true, v ? slot.open : slot.closed, SPEED.shutter);
      e.light(slot.tag, v?.kind === "alert" ? 255 : 208);
    });

    frame.bars.forEach((v, i) => {
      if (!this.changed(`bar${i}`, v)) return;
      const slot = s.bars[i];
      if (v) this.paint(slot.faces[0].tex, pillar(v.label, v.value), slot.faces[0].width, 128);
      e.move(slot.tag, false, v ? Math.round(slot.min + (slot.max - slot.min) * v.level) : slot.rest, SPEED.bar);
    });

    frame.sliders.forEach((v, i) => {
      if (!this.changed(`slider${i}`, v)) return;
      const slot = s.sliders[i], lit = v ? platesLit(v) : 0;
      if (v) this.paint(slot.tex, face("", `${v.label}: ${v.text}`, COLOR.green), 256, slot.height);
      e.move(slot.riser, false, v ? slot.height : 0, SPEED.block);
      slot.plates.forEach((tag, k) => e.light(tag, k < lit ? 255 : v ? 128 : 96));
    });

    frame.toggles.forEach((v, i) => {
      if (!this.changed(`toggle${i}`, v)) return;
      const slot = s.toggles[i];
      if (v) this.paint(slot.faces[0].tex, face(v.label, v.value ? "ON" : "OFF", v.value ? COLOR.green : COLOR.red, v.value ? TINT.on : TINT.off), 128, slot.height);
      e.move(slot.tag, false, v ? slot.height : 0, SPEED.block);
    });

    frame.counters.forEach((v, i) => {
      if (!this.changed(`counter${i}`, v)) return;
      const slot = s.counters[i];
      if (v) {
        this.paint(slot.faces[0].tex, face("", "-", COLOR.red, TINT.off), slot.faces[0].width, slot.height);
        this.paint(slot.faces[1].tex, face(v.label, v.text, COLOR.amber), slot.faces[1].width, slot.height);
        this.paint(slot.faces[2].tex, face("", "+", COLOR.green, TINT.on), slot.faces[2].width, slot.height);
      }
      e.move(slot.tag, false, v ? slot.height : 0, SPEED.block);
    });

    frame.options.forEach((v, i) => {
      const slot = s.picks[i];
      if (this.changed(`option${i}`, v)) {
        if (v) this.paint(slot.faces[0].tex, face("", v.label, v.chosen ? COLOR.amber : COLOR.dim, v.chosen ? TINT.chosen : undefined), 128, slot.height);
        e.move(slot.tag, false, v ? slot.height : 0, SPEED.block);
        e.light(slot.tag, v?.chosen ? 255 : 144);
      }
      if (v && this.barrels[i] === "none") { e.spawn(THING.barrel, slot.x, slot.y, BARREL + i); this.barrels[i] = "alive"; }
      if (!v && this.barrels[i] !== "none") { e.remove(BARREL + i); this.barrels[i] = "none"; }
    });

    frame.demons.forEach((v, i) => {
      const slot = s.demons[i];
      if (this.changed(`demon${i}`, v && { label: v.label, kind: v.kind })) {
        if (v) this.paint(slot.faces[0].tex, face("KILL TO", v.label, COLOR.red, TINT.off), 128, slot.height);
        e.move(slot.tag, false, v ? slot.height : 0, SPEED.block);
        if (this.demons[i] === "alive") { e.remove(DEMON + i); this.demons[i] = "none"; }
      }
      // A slain demon comes back once its follow-up has been answered.
      const absent = this.demons[i] === "none" || (this.demons[i] === "dead" && this.streaming && !streaming);
      if (v && absent) { e.remove(DEMON + i); e.spawn(THING[v.kind], slot.x, slot.y, DEMON + i); this.demons[i] = "alive"; }
      if (!v && this.demons[i] !== "none") { e.remove(DEMON + i); this.demons[i] = "none"; }
    });
    this.streaming = streaming;
  }

  /** What the player is facing, spelled out in full: the game's 320 pixels cannot always show it. */
  look(): { how: string; text: string } | null {
    const p = this.engine.player();
    if (!p) return null;
    const s = this.engine.slots, f = this.frame;
    let best: { how: string; text: string } | null = null, near = 1100;
    const rad = (p.angle * Math.PI) / 180, vx = Math.cos(rad), vy = Math.sin(rad);
    // Each slot is a flat panel: on a side wall it runs north-south, anywhere else east-west.
    const see = (at: { x: number; y: number }, half: number, how: string, text: string) => {
      const wall = Math.abs(at.x) >= s.hall.x1;
      const t = wall ? (at.x - p.x) / vx : (at.y - p.y) / vy;
      // Blocks are painted on their south side only, so from behind there is nothing to read or shoot.
      if (!(t > 0) || t >= near || (!wall && vy <= 0)) return;
      const miss = wall ? p.y + t * vy - at.y : p.x + t * vx - at.x;
      if (Math.abs(miss) < half + t * 0.04) { near = t; best = { how, text }; }
    };
    f.screens.forEach((v, i) => v && see(s.screens[i], 128, "", describe(v)));
    f.bars.forEach((v, i) => v && see(s.bars[i], 48, "", `${v.label}: ${v.value}`));
    f.sliders.forEach((v, i) => v && see(s.sliders[i], 128, "Walk the plates", `${v.label}: ${v.text}`));
    f.toggles.forEach((v, i) => v && see(s.toggles[i], 64, "Shoot to switch", `${v.label}: ${v.value ? "on" : "off"}`));
    f.counters.forEach((v, i) => v && see(s.counters[i], 128, "Shoot - or +", `${v.label}: ${v.text}`));
    f.options.forEach((v, i) => v && see(s.picks[i], 64, v.chosen ? "Chosen" : "Shoot the barrel to pick", v.label));
    f.demons.forEach((v, i) => v && see(s.demons[i], 64, "Kill to ask", v.prompt));
    return best;
  }

  private event(kind: number, id: number) {
    const e = this.engine, f = this.frame;
    if (kind === EVENT.level) {
      // The map was reloaded (New Game): every sector and thing is back to its start, so build the hall again.
      this.shown.clear();
      this.barrels.fill("none");
      this.demons.fill("none");
      this.apply(f, this.streaming);
      return;
    }
    if (kind === EVENT.enter) {
      const hit = this.plates.get(id), s = hit && f.sliders[hit[0]];
      if (!hit || !s) return;
      const value = plateValue(s, hit[1]);
      if (value !== s.value) { e.sound(SFX.pick); this.actions.set(s.var, value); }
    } else if (kind === EVENT.use || kind === EVENT.shoot) {
      const hit = this.lines.get(id), now = performance.now();
      if (!hit || now - (this.lastHit.get(id) ?? 0) < 150) return;
      this.lastHit.set(id, now);
      if (hit.kind === "toggle") {
        const t = f.toggles[hit.slot];
        if (!t) return;
        e.sound(t.value ? SFX.off : SFX.on);
        e.message(`${t.label}: ${t.value ? "OFF" : "ON"}`);
        this.actions.set(t.var, !t.value);
      } else {
        const c = f.counters[hit.slot];
        if (!c || !hit.dir) return;
        const value = stepCounter(c, hit.dir as 1 | -1);
        e.sound(value === c.value ? SFX.deny : SFX.on);
        if (value !== c.value) this.actions.set(c.var, value);
      }
    } else if (kind === EVENT.kill) {
      if (id >= DEMON) {
        const i = id - DEMON, d = f.demons[i];
        if (!d || this.demons[i] !== "alive") return;
        this.demons[i] = "dead";
        e.sound(SFX.ask);
        e.message(`ASKING: ${d.prompt}`);
        this.actions.ask(d.prompt);
      } else if (id >= BARREL) {
        const i = id - BARREL, o = f.options[i];
        if (this.barrels[i] !== "alive") return;
        this.barrels[i] = "dead";
        setTimeout(() => {
          if (this.barrels[i] !== "dead") return;
          this.barrels[i] = "none";
          if (this.frame.options[i]) { this.engine.spawn(THING.barrel, this.engine.slots.picks[i].x, this.engine.slots.picks[i].y, BARREL + i); this.barrels[i] = "alive"; }
        }, RESPAWN_MS);
        if (!o) return;
        e.message(`CHOSEN: ${o.label}`);
        this.actions.set(o.var, o.value);
      }
    }
  }
}


function describe(v: Screen): string {
  switch (v.kind) {
    case "sign": case "alert": return v.text;
    case "stat": case "meter": return `${v.label}: ${v.value}`;
    case "list": return `${v.title}: ${v.items.join(" / ")}`;
    case "table": return `${v.title}: ${v.rows.map((r) => r.map((c, i) => (i && v.columns[i] ? `${v.columns[i]} ${c}` : c)).join(", ")).join(" / ")}`;
  }
}

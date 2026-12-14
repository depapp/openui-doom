// The DOOM engine, compiled to WebAssembly with the hooks in engine/oui.c.

export interface Face { tex: string; line: number; width: number }
export interface Block { tag: number; x: number; y: number; faces: Face[]; height: number }
export interface Slots {
  title: string[];
  screens: { tag: number; tex: string; open: number; closed: number; x: number; y: number }[];
  bars: (Omit<Block, "height"> & { rest: number; min: number; max: number })[];
  sliders: { plates: number[]; riser: number; tex: string; height: number; x: number; y: number }[];
  picks: Block[];
  toggles: Block[];
  counters: Block[];
  demons: Block[];
  hall: { x0: number; x1: number; y0: number; y1: number };
  start: { x: number; y: number; angle: number };
  palette: number[];
}

export const EVENT = { use: 1, shoot: 2, enter: 3, kill: 4, level: 5 } as const;
export const SFX = { on: 23, off: 24, pick: 32, ask: 93, deny: 81 } as const;
export const THING = { barrel: 2035, imp: 3001, pinky: 3002, zombie: 3004 } as const;
export const TEX_W = 256, TEX_H = 128;

interface EmModule {
  ccall(name: string, ret: string | null, types: string[], args: unknown[]): number;
  HEAPU8: Uint8Array;
  [k: string]: unknown;
}

export interface Engine {
  slots: Slots;
  /** Copies palette indices, column by column, into a wall texture. */
  texture(name: string, columns: Uint8Array): void;
  move(tag: number, ceiling: boolean, height: number, speed: number): void;
  light(tag: number, level: number): void;
  spawn(type: number, x: number, y: number, id: number): void;
  remove(id: number): void;
  message(text: string): void;
  sound(sfx: number): void;
  /** Where the player stands and the compass angle they face, or null outside a level. */
  player(): { x: number; y: number; angle: number } | null;
  onEvent: (kind: number, id: number) => void;
}

const FILES = ["freedoom1.wad", "openui.wad", "default.cfg"];
const ARGS = ["-iwad", "freedoom1.wad", "-file", "openui.wad", "-warp", "1", "1", "-skill", "3", "-window", "-nogui", "-nomusic", "-config", "default.cfg"];

/** Boots DOOM on the canvas and resolves once the player is standing in the hall. */
export async function boot(canvas: HTMLCanvasElement, log: (line: string) => void = () => {}): Promise<Engine> {
  const slots: Slots = await (await fetch("openui.json")).json();
  return new Promise((resolve, reject) => {
    let M!: EmModule;
    const call = (name: string, types: string[], args: unknown[]) => M.ccall(name, "number", types, args);
    let ready = false;
    const engine: Engine = {
      slots,
      texture(name, columns) {
        const p = call("oui_tex", ["string"], [name]);
        if (p) M.HEAPU8.set(columns, p);
      },
      move: (tag, ceiling, height, speed) => void call("oui_move", ["number", "number", "number", "number"], [tag, ceiling ? 1 : 0, height, speed]),
      light: (tag, level) => void call("oui_light", ["number", "number"], [tag, level]),
      spawn: (type, x, y, id) => void call("oui_spawn", ["number", "number", "number", "number", "number"], [type, x, y, 270, id]),
      remove: (id) => void call("oui_remove", ["number"], [id]),
      message: (text) => void call("oui_message", ["string"], [text.slice(0, 150)]),
      sound: (sfx) => void call("oui_sound", ["number"], [sfx]),
      player() {
        const p = (what: number) => call("oui_player", ["number"], [what]);
        return ready && p(3) !== -1 ? { x: p(0), y: p(1), angle: p(2) } : null;
      },
      onEvent: () => {},
    };
    const module: Record<string, unknown> = {
      canvas,
      noInitialRun: true,
      print: log,
      printErr: log,
      setStatus: () => {},
      preRun: [() => { for (const f of FILES) (module.FS as { createPreloadedFile: (...a: unknown[]) => void }).createPreloadedFile("", f, f, true, true); }],
      onRuntimeInitialized: () => {
        M = module as EmModule;
        try {
          // The build exposes callMain as a global, not on Module.
          (window as unknown as { callMain: (a: string[]) => void }).callMain(ARGS);
        } catch (e) {
          // Emscripten unwinds the stack with an exception to hand control to the browser's frame loop.
          if (e !== "unwind" && (e as { name?: string })?.name !== "ExitStatus") reject(e);
        }
      },
      ouiEvent: (kind: number, id: number) => engine.onEvent(kind, id),
      ouiTick: () => {
        if (ready || call("oui_player", ["number"], [0]) === -1) return;
        ready = true;
        resolve(engine);
      },
    };
    (window as unknown as { Module: unknown }).Module = module;
    const script = document.createElement("script");
    script.src = "websockets-doom.js";
    script.onerror = () => reject(new Error("The DOOM engine failed to load"));
    document.body.append(script);
  });
}

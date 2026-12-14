import { TEX_H, TEX_W } from "./engine";
import type { Screen } from "./hall";

// Draws with a 2D canvas, then converts to DOOM's 256-colour palette, column by column.

export type Draw = (g: OffscreenCanvasRenderingContext2D, w: number, h: number) => void;

const FONT = '"DejaVu Sans Mono", Menlo, Consolas, "Liberation Mono", monospace';
const INK = { green: "#58f070", amber: "#ffc040", red: "#ff5040", blue: "#60b0ff", white: "#f0f0e8", dim: "#7a8a7a" };
const BG = "#0c100c";
const TONE = { info: ["#0a1a30", INK.blue], good: ["#0a2a10", INK.green], warn: ["#3a2800", INK.amber], bad: ["#3a0800", INK.red] } as const;

export function quantizer(palette: number[]) {
  const cache = new Map<number, number>();
  return (r: number, g: number, b: number): number => {
    const key = (r << 16) | (g << 8) | b;
    let best = cache.get(key);
    if (best === undefined) {
      let dist = Infinity;
      best = 0;
      for (let i = 0; i < 256; i++) {
        const d = (palette[i * 3] - r) ** 2 + (palette[i * 3 + 1] - g) ** 2 + (palette[i * 3 + 2] - b) ** 2;
        if (d < dist) { dist = d; best = i; }
      }
      cache.set(key, best);
    }
    return best;
  };
}

/** Renders `count` textures side by side; only the top-left w by h of the strip is drawn on. */
export function render(nearest: ReturnType<typeof quantizer>, draw: Draw, w = TEX_W, h = TEX_H, count = 1): Uint8Array[] {
  const canvas = new OffscreenCanvas(TEX_W * count, TEX_H), g = canvas.getContext("2d")!;
  g.fillStyle = BG;
  g.fillRect(0, 0, canvas.width, canvas.height);
  g.textBaseline = "top";
  g.save();
  g.beginPath();
  g.rect(0, 0, w, h);
  g.clip();
  draw(g, w, h);
  g.restore();
  const px = g.getImageData(0, 0, canvas.width, TEX_H).data;
  return Array.from({ length: count }, (_, t) => {
    const out = new Uint8Array(TEX_W * TEX_H);
    for (let x = 0; x < TEX_W; x++)
      for (let y = 0; y < TEX_H; y++) {
        const o = (y * canvas.width + t * TEX_W + x) * 4;
        out[x * TEX_H + y] = nearest(px[o], px[o + 1], px[o + 2]);
      }
    return out;
  });
}

const font = (g: OffscreenCanvasRenderingContext2D, size: number) => { g.font = `bold ${size}px ${FONT}`; };

/** One line, shrunk until it fits, then cut. Returns the size used. */
function line(g: OffscreenCanvasRenderingContext2D, text: string, x: number, y: number, width: number, size: number, color: string, align: "left" | "center" = "left", min = 14): number {
  let s = size;
  font(g, s);
  while (s > min && g.measureText(text).width > width) font(g, --s);
  let t = text;
  while (t.length > 1 && g.measureText(t).width > width) t = t.slice(0, -1);
  g.fillStyle = color;
  g.fillText(t, align === "center" ? x + (width - g.measureText(t).width) / 2 : x, y);
  return s;
}

function wrap(g: OffscreenCanvasRenderingContext2D, text: string, width: number): string[] {
  const lines: string[] = [];
  let cur = "";
  for (const word of text.split(/\s+/).filter(Boolean)) {
    const next = cur ? `${cur} ${word}` : word;
    if (cur && g.measureText(next).width > width) { lines.push(cur); cur = word; } else cur = next;
  }
  if (cur) lines.push(cur);
  return lines;
}

/** A paragraph in the largest size at which it fits the box. */
function paragraph(g: OffscreenCanvasRenderingContext2D, text: string, x: number, y: number, w: number, h: number, color: string, max = 30, min = 15) {
  let size = max, lines: string[] = [];
  for (; size >= min; size--) {
    font(g, size);
    lines = wrap(g, text, w);
    if (lines.length * size * 1.15 <= h && lines.every((l) => g.measureText(l).width <= w)) break;
  }
  size = Math.max(size, min);
  font(g, size);
  g.fillStyle = color;
  const top = y + Math.max(0, (h - lines.length * size * 1.15) / 2);
  lines.slice(0, Math.floor(h / (size * 1.15))).forEach((l, i) => g.fillText(l, x, top + i * size * 1.15));
}

const frame = (g: OffscreenCanvasRenderingContext2D, w: number, h: number, bg: string, edge: string) => {
  g.fillStyle = bg;
  g.fillRect(0, 0, w, h);
  g.strokeStyle = edge;
  g.lineWidth = 2;
  g.strokeRect(1, 1, w - 2, h - 2);
};

export const title = (text: string): Draw => (g, w, h) => {
  g.fillStyle = "#200400";
  g.fillRect(0, 0, w, h);
  line(g, text.toUpperCase(), 16, 26, w - 32, 84, INK.amber, "center", 30);
};

export const screen = (s: Screen): Draw => (g, w, h) => {
  switch (s.kind) {
    case "sign":
      frame(g, w, h, BG, INK.dim);
      paragraph(g, s.text, 10, 8, w - 20, h - 16, INK.white);
      break;
    case "alert":
      frame(g, w, h, TONE[s.tone][0], TONE[s.tone][1]);
      paragraph(g, s.text, 10, 8, w - 20, h - 16, TONE[s.tone][1]);
      break;
    case "stat":
      frame(g, w, h, BG, INK.green);
      line(g, s.label.toUpperCase(), 10, 10, w - 20, 24, INK.dim, "center");
      line(g, s.value, 10, 46, w - 20, 64, INK.green, "center", 24);
      break;
    case "meter":
      frame(g, w, h, BG, INK.amber);
      line(g, s.label.toUpperCase(), 10, 8, w - 20, 24, INK.dim, "center");
      g.fillStyle = "#302408";
      g.fillRect(12, 44, w - 24, 34);
      g.fillStyle = s.fill >= 1 ? INK.red : INK.amber;
      g.fillRect(12, 44, Math.round((w - 24) * s.fill), 34);
      line(g, s.value, 10, 90, w - 20, 26, INK.amber, "center");
      break;
    case "list":
      frame(g, w, h, BG, INK.blue);
      line(g, s.title.toUpperCase(), 10, 6, w - 20, 22, INK.blue);
      s.items.forEach((item, i) => line(g, item, 10, 32 + i * 23, w - 20, 20, INK.white));
      break;
    case "table": {
      frame(g, w, h, BG, INK.blue);
      const cols = Math.max(1, s.columns.length), cw = (w - 16) / cols;
      line(g, s.title.toUpperCase(), 10, 4, w - 20, 18, INK.dim);
      s.columns.forEach((c, i) => line(g, c, 8 + i * cw, 24, cw - 4, 18, INK.blue));
      s.rows.forEach((row, r) => row.forEach((c, i) => line(g, c, 8 + i * cw, 46 + r * 20, cw - 4, 18, INK.white)));
      break;
    }
  }
};

/** A block face: a small label over a big value, or just one of them. */
export const face = (label: string, value: string, color: string = INK.green, bg: string = BG): Draw => (g, w, h) => {
  frame(g, w, h, bg, color);
  if (label && value) {
    const top = Math.min(22, Math.floor(h * 0.42));
    line(g, label.toUpperCase(), 5, 4, w - 10, top, INK.white, "center", 12);
    line(g, value, 5, top + 6, w - 10, Math.min(30, h - top - 10), color, "center", 12);
  } else {
    const size = Math.min(34, h - 6);
    line(g, (label || value).toUpperCase(), 5, Math.max(3, (h - size) / 2 - 2), w - 10, size, color, "center", 12);
  }
};

/** A pillar face: the label rides at the top, so it stays visible however short the pillar is. */
export const pillar = (label: string, value: string): Draw => (g, w, h) => {
  frame(g, w, h, "#3a2400", INK.amber);
  for (let y = 46; y < h; y += 6) { g.fillStyle = "#8a5a10"; g.fillRect(4, y, w - 8, 3); }
  g.fillStyle = BG;
  g.fillRect(2, 2, w - 4, 42);
  line(g, label.toUpperCase(), 4, 4, w - 8, 16, INK.white, "center", 11);
  line(g, value, 4, 21, w - 8, 22, INK.amber, "center", 12);
};

export const COLOR = INK;
export const TINT = { on: "#0a2a10", off: "#2a0a08", chosen: "#3a2800" };

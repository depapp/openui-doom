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

const cut = (g: OffscreenCanvasRenderingContext2D, text: string, width: number): string => {
  if (g.measureText(text).width <= width) return text;
  let t = text;
  while (t.length > 1 && g.measureText(`${t}..`).width > width) t = t.slice(0, -1);
  return `${t.trimEnd()}..`;
};

/** One line, shrunk until it fits, then cut. Returns the size used. */
function line(g: OffscreenCanvasRenderingContext2D, text: string, x: number, y: number, width: number, size: number, color: string, align: "left" | "center" = "left", min = 16): number {
  let s = size;
  font(g, s);
  while (s > min && g.measureText(text).width > width) font(g, --s);
  const t = cut(g, text, width);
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

/** Wrapped text in the largest size at which it fits the box; what still does not fit is cut. */
function paragraph(g: OffscreenCanvasRenderingContext2D, text: string, x: number, y: number, w: number, h: number, color: string, max = 30, min = 18, align: "left" | "center" = "left") {
  let size = max, lines: string[] = [];
  for (; size >= min; size--) {
    font(g, size);
    lines = wrap(g, text, w);
    if (lines.length * size * 1.1 <= h && lines.every((l) => g.measureText(l).width <= w)) break;
  }
  size = Math.max(size, min);
  font(g, size);
  const fit = Math.max(1, Math.floor(h / (size * 1.1)));
  if (lines.length > fit) lines = [...lines.slice(0, fit - 1), `${lines[fit - 1]} ${lines[fit]}`];
  g.fillStyle = color;
  const top = y + Math.max(0, (h - lines.length * size * 1.1) / 2);
  lines.forEach((l, i) => {
    const t = cut(g, l, w);
    g.fillText(t, align === "center" ? x + (w - g.measureText(t).width) / 2 : x, top + i * size * 1.1);
  });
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
      paragraph(g, s.label.toUpperCase(), 8, 6, w - 16, 50, INK.white, 26, 20, "center");
      line(g, s.value, 8, 60, w - 16, 60, INK.green, "center", 26);
      break;
    case "meter":
      frame(g, w, h, BG, INK.amber);
      line(g, s.label.toUpperCase(), 8, 6, w - 16, 26, INK.white, "center", 18);
      g.fillStyle = "#302408";
      g.fillRect(12, 40, w - 24, 34);
      g.fillStyle = s.fill >= 1 ? INK.red : INK.amber;
      g.fillRect(12, 40, Math.round((w - 24) * s.fill), 34);
      line(g, s.value, 8, 82, w - 16, 34, INK.amber, "center", 20);
      break;
    case "list": {
      frame(g, w, h, BG, INK.blue);
      line(g, s.title.toUpperCase(), 8, 5, w - 16, 22, INK.blue, "left", 18);
      const rows = Math.min(4, Math.max(3, s.items.length)), pitch = 94 / rows;
      s.items.slice(0, rows).forEach((item, i) => line(g, item, 8, 30 + i * pitch, w - 16, Math.min(26, pitch - 2), INK.white, "left", 18));
      break;
    }
    case "table": {
      frame(g, w, h, BG, INK.blue);
      const cols = Math.max(1, s.columns.length), cw = (w - 16) / cols;
      line(g, s.title.toUpperCase(), 8, 4, w - 16, 18, INK.white, "left", 16);
      s.columns.forEach((c, i) => line(g, c, 8 + i * cw, 24, cw - 4, 18, INK.blue, "left", 15));
      s.rows.forEach((row, r) => row.forEach((c, i) => line(g, c, 8 + i * cw, 46 + r * 20, cw - 4, 18, INK.white, "left", 15)));
      break;
    }
  }
};

/** A block face: a label over a big value, or just one of them. */
export const face = (label: string, value: string, color: string = INK.green, bg: string = BG): Draw => (g, w, h) => {
  frame(g, w, h, bg, color);
  if (label && value) {
    const top = Math.round(h * 0.52);
    paragraph(g, label.toUpperCase(), 4, 3, w - 8, top - 3, INK.white, 20, 15, "center");
    line(g, value, 4, top + 1, w - 8, h - top - 6, color, "center", 16);
  } else {
    paragraph(g, (label || value).toUpperCase(), 4, 3, w - 8, h - 6, color, Math.min(40, h - 8), 16, "center");
  }
};

/** A pillar face: the label rides at the top, so it stays visible however short the pillar is. */
export const pillar = (label: string, value: string): Draw => (g, w, h) => {
  frame(g, w, h, "#3a2400", INK.amber);
  for (let y = 64; y < h; y += 6) { g.fillStyle = "#8a5a10"; g.fillRect(4, y, w - 8, 3); }
  g.fillStyle = BG;
  g.fillRect(2, 2, w - 4, 60);
  paragraph(g, label.toUpperCase(), 3, 3, w - 6, 34, INK.white, 17, 15, "center");
  line(g, value, 3, 38, w - 6, 22, INK.amber, "center", 15);
};

export const COLOR = INK;
export const TINT = { on: "#0a2a10", off: "#2a0a08", chosen: "#3a2800" };

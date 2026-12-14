// Builds openui.wad: one hall whose pillars, wall panels and floor plates the
// page animates at runtime. Geometry is fixed; OpenUI only moves and paints it.
import { execFileSync } from "node:child_process";
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { layout } from "./layout.mjs";

const [iwadPath, outPath] = process.argv.slice(2);
const iwad = readWad(readFileSync(iwadPath));

function readWad(buf) {
  const n = buf.readInt32LE(4), dir = buf.readInt32LE(8), lumps = [];
  for (let i = 0; i < n; i++) {
    const o = dir + i * 16, pos = buf.readInt32LE(o), size = buf.readInt32LE(o + 4);
    lumps.push({ name: buf.toString("latin1", o + 8, o + 16).replace(/\0.*$/, ""), data: buf.subarray(pos, pos + size) });
  }
  return lumps;
}

function writeWad(lumps) {
  const head = Buffer.alloc(12), dir = Buffer.alloc(lumps.length * 16);
  let pos = 12;
  lumps.forEach((l, i) => {
    dir.writeInt32LE(pos, i * 16);
    dir.writeInt32LE(l.data.length, i * 16 + 4);
    dir.write(l.name, i * 16 + 8, 8, "latin1");
    pos += l.data.length;
  });
  head.write("PWAD");
  head.writeInt32LE(lumps.length, 4);
  head.writeInt32LE(pos, 8);
  return Buffer.concat([head, ...lumps.map((l) => l.data), dir]);
}

const name8 = (s) => { const b = Buffer.alloc(8); b.write(s, "latin1"); return b; };
const i16 = (...v) => { const b = Buffer.alloc(v.length * 2); v.forEach((x, i) => b.writeInt16LE(x, i * 2)); return b; };

// TEXTURE1 plus the blank 256x128 textures the page paints into.
function textures(count) {
  const src = iwad.find((l) => l.name === "TEXTURE1").data;
  const n = src.readInt32LE(0), defs = [];
  for (let i = 0; i < n; i++) {
    const o = src.readInt32LE(4 + i * 4);
    defs.push(src.subarray(o, o + 22 + src.readInt16LE(o + 20) * 10));
  }
  // Borrow the patches of a real 256x128 texture so the engine's lookup tables are valid.
  const base = defs.find((d) => d.readInt16LE(12) === 256 && d.readInt16LE(14) === 128);
  for (let i = 0; i < count; i++) {
    const d = Buffer.from(base);
    d.fill(0, 0, 8);
    d.write(`OUI${String(i).padStart(2, "0")}`, "latin1");
    defs.push(d);
  }
  const head = Buffer.alloc(4 + defs.length * 4);
  head.writeInt32LE(defs.length, 0);
  let pos = head.length;
  defs.forEach((d, i) => { head.writeInt32LE(pos, 4 + i * 4); pos += d.length; });
  return Buffer.concat([head, ...defs]);
}

// Rectangles on a grid become sectors; every edge between two different cells becomes a linedef.
function compile({ rects, walls, things }) {
  const xs = [...new Set(rects.flatMap((r) => [r.x0, r.x1]))].sort((a, b) => a - b);
  const ys = [...new Set(rects.flatMap((r) => [r.y0, r.y1]))].sort((a, b) => a - b);
  const cell = xs.map(() => new Array(ys.length).fill(-1));
  rects.forEach((r, s) => {
    for (let i = xs.indexOf(r.x0); xs[i] < r.x1; i++)
      for (let j = ys.indexOf(r.y0); ys[j] < r.y1; j++) cell[i][j] = s;
  });
  const at = (i, j) => (i < 0 || j < 0 || i >= xs.length - 1 || j >= ys.length - 1 ? -1 : cell[i][j]);
  const wallAt = (x0, y0, x1, y1) =>
    walls.findIndex((w) => Math.min(w.x0, w.x1) <= Math.min(x0, x1) && Math.max(w.x0, w.x1) >= Math.max(x0, x1)
      && Math.min(w.y0, w.y1) <= Math.min(y0, y1) && Math.max(w.y0, w.y1) >= Math.max(y0, y1));

  const verts = [], vkey = new Map(), lines = [], sides = [];
  const vert = (x, y) => {
    const k = `${x},${y}`;
    if (!vkey.has(k)) { vkey.set(k, verts.length); verts.push([x, y]); }
    return vkey.get(k);
  };
  const side = (sector, other, w, xoff = 0) => {
    const mine = rects[sector], theirs = rects[other];
    const tex = (k) => w?.[k] ?? (theirs ? theirs.side ?? mine.wall : k === "mid" ? mine.wall : "-");
    sides.push(Buffer.concat([i16(xoff, 0), name8(tex("upper")), name8(tex("lower")), name8(theirs ? w?.mid ?? "-" : tex("mid")), i16(sector)]));
    return sides.length - 1;
  };
  // a is on the right of p -> q.
  const line = (p, q, a, b, wi) => {
    const w = walls[wi];
    const flags = (b < 0 ? 1 : 4) | (w?.flags ?? 0);
    // A painted wall cut into several linedefs continues its texture across them.
    const xoff = w ? Math.abs(p[0] - w.x0) + Math.abs(p[1] - w.y0) : 0;
    lines.push(i16(vert(...p), vert(...q), flags, w?.special ?? 0, w?.tag ?? 0, side(a, b, w, xoff), b < 0 ? -1 : side(b, a, w)));
  };
  const run = (edges) => {
    let cur = null;
    const flush = () => {
      if (!cur) return;
      if (cur.a >= 0) line(cur.p, cur.q, cur.a, cur.b, cur.w);
      else line(cur.q, cur.p, cur.b, cur.a, cur.w);
      cur = null;
    };
    for (const e of edges) {
      if (e.a === e.b) { flush(); continue; }
      if (cur && cur.a === e.a && cur.b === e.b && cur.w === e.w) { cur.q = e.q; continue; }
      flush();
      cur = { ...e };
    }
    flush();
  };
  // Horizontal edges: a is the cell below (on the right going east).
  for (let j = 0; j < ys.length; j++)
    run(xs.slice(0, -1).map((x, i) => ({ p: [x, ys[j]], q: [xs[i + 1], ys[j]], a: at(i, j - 1), b: at(i, j), w: wallAt(x, ys[j], xs[i + 1], ys[j]) })));
  // Vertical edges: a is the cell to the right (on the right going north).
  for (let i = 0; i < xs.length; i++)
    run(ys.slice(0, -1).map((y, j) => ({ p: [xs[i], y], q: [xs[i], ys[j + 1]], a: at(i, j), b: at(i - 1, j), w: wallAt(xs[i], y, xs[i], ys[j + 1]) })));

  return [
    { name: "THINGS", data: Buffer.concat(things.map((t) => i16(t.x, t.y, t.angle ?? 0, t.type, 7))) },
    { name: "LINEDEFS", data: Buffer.concat(lines) },
    { name: "SIDEDEFS", data: Buffer.concat(sides) },
    { name: "VERTEXES", data: Buffer.concat(verts.map((v) => i16(...v))) },
    { name: "SECTORS", data: Buffer.concat(rects.map((r) => Buffer.concat([i16(r.floor, r.ceil), name8(r.flat), name8(r.ceilFlat), i16(r.light ?? 160, 0, r.tag ?? 0)]))) },
  ];
}

const map = layout();
const known = new Set(iwad.map((l) => l.name));
for (const r of map.rects) for (const f of [r.flat, r.ceilFlat]) if (!known.has(f)) throw new Error(`no flat ${f}`);

const empty = Buffer.alloc(0);
const raw = `${outPath}.raw`;
writeFileSync(raw, writeWad([{ name: map.name, data: empty }, ...compile(map)]));
execFileSync("zdbsp", ["-o", `${outPath}.nodes`, raw], { stdio: "ignore" });
writeFileSync(outPath, writeWad([...readWad(readFileSync(`${outPath}.nodes`)), { name: "TEXTURE1", data: textures(map.textures) }]));
writeFileSync(outPath.replace(/\.wad$/, ".json"), JSON.stringify({ ...map.slots, hall: map.hall, start: map.start, palette: [...iwad.find((l) => l.name === "PLAYPAL").data.subarray(0, 768)] }));
rmSync(raw);
rmSync(`${outPath}.nodes`);

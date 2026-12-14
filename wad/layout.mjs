// The hall. It is built once; the page then moves, lights and paints the slots listed here.
const WALL = "METAL2", FLOOR = "FLOOR4_8", CEIL = "CEIL5_1", TRIM = "SUPPORT2", SHUTTER = "SHAWN2", PAD = "FLAT23";
const STEP = 32;
export const HALL = { x0: -448, x1: 448, y0: -192, y1: 1024, ceil: 288 };

export function layout() {
  const rects = [], walls = [], slots = { title: [], screens: [], bars: [], sliders: [], picks: [], toggles: [], counters: [], demons: [] };
  let tex = 0, tag = 10;
  const next = () => `OUI${String(tex++).padStart(2, "0")}`;
  const room = (x0, y0, x1, y1, o = {}) =>
    rects.push({ x0, y0, x1, y1, floor: 0, ceil: HALL.ceil, flat: FLOOR, ceilFlat: CEIL, wall: WALL, light: 176, ...o });

  room(HALL.x0, HALL.y0, HALL.x1, HALL.y1);

  // Title: three panels high on the far wall.
  room(-384, HALL.y1, 384, HALL.y1 + 16, { floor: 144, ceil: 272, side: TRIM });
  for (let i = 0; i < 3; i++) {
    const t = next(), x = -384 + i * 256;
    walls.push({ x0: x, y0: HALL.y1 + 16, x1: x + 256, y1: HALL.y1 + 16, mid: t });
    slots.title.push(t);
  }

  // Screens: recesses in the side walls behind shutters; the shutter is the recess ceiling, closed at floor height.
  for (let i = 0; i < 6; i++) {
    // The first screens to fill are the ones the player sees from the start.
    const left = i % 2 === 0, y = 112 + [1, 2, 0][i >> 1] * 272, t = next(), id = tag++;
    const x0 = left ? HALL.x0 - 16 : HALL.x1, bx = left ? x0 : x0 + 16;
    room(x0, y, x0 + 16, y + 256, { floor: 32, ceil: 32, tag: id, side: SHUTTER, light: 208 });
    walls.push({ x0: bx, y0: y, x1: bx, y1: y + 256, mid: t });
    slots.screens.push({ tag: id, tex: t, open: 160, closed: 32, x: bx, y: y + 128 });
  }

  // Sliders: a lane of 16 floor plates with a low riser behind it for the label.
  for (let i = 0; i < 4; i++) {
    const x = i % 2 ? 32 : -288, y = 208 + (i >> 1) * 128, t = next(), plates = [];
    for (let k = 0; k < 16; k++) {
      const id = tag++;
      room(x + k * 16, y, x + k * 16 + 16, y + 56, { tag: id, flat: PAD, light: 96 });
      plates.push(id);
    }
    // The label is lit by the sector in front of it, so a bright strip keeps it readable whichever plates are lit.
    room(x, y + 56, x + 256, y + 64, { flat: PAD, light: 255 });
    const riser = tag++;
    room(x, y + 64, x + 256, y + 80, { tag: riser, side: TRIM, flat: PAD });
    walls.push({ x0: x, y0: y + 64, x1: x + 256, y1: y + 64, lower: t });
    slots.sliders.push({ plates, riser, tex: t, height: 40, x: x + 128, y: y + 72 });
  }

  // A block that rises out of the floor with painted faces on its south side.
  const block = (x, y, w, d, faces, shootable = true, floor = 0) => {
    const id = tag++;
    room(x, y, x + w, y + d, { tag: id, side: TRIM, flat: PAD, floor });
    let fx = x;
    return { tag: id, x: x + w / 2, y: y + d / 2, faces: faces.map((fw) => {
      const t = next(), line = tag++;
      walls.push({ x0: fx, y0: y, x1: fx + fw, y1: y, lower: t, ...(shootable ? { special: 200, tag: line } : {}) });
      fx += fw;
      return { tex: t, line, width: fw };
    }) };
  };

  // Picks: pedestals a barrel stands on, one per option.
  for (let i = 0; i < 4; i++) slots.picks.push({ ...block(-304 + i * 160, 496, 128, 64, [128], false), height: 32 });
  // Toggles and counters: wall switches you shoot or use.
  for (let i = 0; i < 2; i++) slots.toggles.push({ ...block(-376 + i * 144, 672, 128, 32, [128]), height: 56 });
  for (let i = 0; i < 2; i++) slots.counters.push({ ...block(-88 + i * 272, 672, 256, 32, [48, 160, 48]), height: 56 });
  // Bars: pillars whose height is the value. They stand behind a step, so the painted face is never taller than its texture.
  room(-308, 848, 316, 864, { floor: STEP, side: TRIM, flat: PAD });
  for (let i = 0; i < 6; i++) slots.bars.push({ ...block(-308 + i * 104, 864, 96, 96, [96], false, STEP), rest: STEP, min: STEP + 62, max: STEP + 128 });
  // Demons: a monster on a plinth guards each follow-up; the drop keeps it there.
  for (let i = 0; i < 2; i++) slots.demons.push({ ...block(i ? 320 : -448, 912, 128, 112, [128], false), height: 48 });

  return { name: "E1M1", rects, walls, slots, textures: tex, hall: HALL, start: { x: 0, y: -128, angle: 90 }, things: [{ x: 0, y: -128, angle: 90, type: 1 }] };
}

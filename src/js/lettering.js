// Generates the 3D letters for painted regions and for single text lines.
import * as THREE from 'three';
import { Patch, surfaceU } from './unfold.js';
import { sliceLines, slopeTable } from './contour.js';
import { flowText, flowFree, buildTextSolid, glyph, plainChars } from './text.js';
import { PRESETS } from './presets.js';
import { obstaclesFor } from './obstacles.js';

export function defaultTextSettings(diag, font) {
  const r = (x) => Math.max(0.01, Math.round(x * 100) / 100);
  const size = r(diag * 0.05);
  return {
    font,
    size,
    charSpace: r(size * 0.06),
    lineSpace: r(size * 0.3),
    out: r(size * 0.18),
    embed: r(size * 0.12),
    mSide: r(size * 0.2),
    mTop: r(size * 0.2),
    mBottom: r(size * 0.2),
    avoid: true, // go round symbols
    mSymbol: r(size * 0.25), // and stay this far away from them
    angle: 0,
    align: 'justify',
    breakWords: false,
    level: false, // keep the lines horizontal and wrap them around the model
    detail: 0, // 0 = automatic
  };
}

const resolved = (s) => ({ ...s, detail: s.detail > 0 ? s.detail : s.size * 0.3 });

// Whether the surface keeps a letter at (u, v) in shape: short steps along
// the line (at the foot and the top of the letters) and up the letter must
// come out about as long on the model as they are on paper. Lines of text
// only go where this holds, so letters are never stretched or squashed.
const stepA = new THREE.Vector3(), stepB = new THREE.Vector3();
function keepsShape(patch, u, v, s) {
  const h = s.size * 0.25;
  const scale = (u0, v0, u1, v1) => (patch.map(u0, v0, 0, stepA) && patch.map(u1, v1, 0, stepB)
    ? stepA.distanceTo(stepB) / Math.hypot(u1 - u0, v1 - v0) : 0);
  const fine = (r) => r > 0.75 && r < 1.33;
  return fine(scale(u - h, v, u + h, v)) && fine(scale(u - h, v + s.size, u + h, v + s.size)) && fine(scale(u, v, u, v + s.size));
}

// Builds the flattened charts and text slots for every island of a region.
function regionSlots(model, rid, s, up, symbols) {
  const islands = model.islands(rid);
  // top-most island first
  const height = (isl) => isl.reduce((a, t) => a + model.cent[t * 3] * up.x + model.cent[t * 3 + 1] * up.y + model.cent[t * 3 + 2] * up.z, 0) / isl.length;
  islands.sort((a, b) => height(b) - height(a));
  const slots = [];
  const c = new THREE.Vector3(), mean = new THREE.Vector3();
  for (const isl of islands) {
    mean.set(0, 0, 0);
    for (const t of isl) mean.add(model.centroid(t, c));
    mean.multiplyScalar(1 / isl.length);
    let seed = isl[0], best = Infinity;
    for (const t of isl) {
      const d = model.centroid(t, c).distanceToSquared(mean);
      if (d < best) { best = d; seed = t; }
    }
    const n = model.normal(seed);
    if (s.level) { levelSlots(model, rid, isl, s, tilted(up, n, s.angle), slots); continue; }
    const patch = new Patch(model, seed, model.centroid(seed), surfaceU(n, up, s.angle), (t) => model.triRegion[t] === rid);
    const g = patch.buildGrid(s.size / 10);
    const pitch = s.size + s.lineSpace;
    const top = patch.vmax - s.mTop;
    for (let k = 0; ; k++) {
      const vt = top - k * pitch, vb = vt - s.size;
      if (vb - s.mBottom < patch.vmin - 1e-9) break;
      const cy0 = Math.max(0, Math.ceil((vb - s.mBottom - g.v0) / g.cell - 0.5));
      const cy1 = Math.min(g.H - 1, Math.floor((vt + s.mTop - g.v0) / g.cell - 0.5));
      if (cy1 < cy0) continue;
      let start = -1;
      for (let cx = 0; cx <= g.W; cx++) {
        let ok = cx < g.W;
        for (let cy = cy0; ok && cy <= cy1; cy++) if (g.cellTri[cy * g.W + cx] < 0) ok = false;
        if (ok && !keepsShape(patch, g.u0 + (cx + 0.5) * g.cell, vb, s)) ok = false;
        if (ok && start < 0) start = cx;
        if (!ok && start >= 0) {
          const x0 = g.u0 + start * g.cell + s.mSide, x1 = g.u0 + cx * g.cell - s.mSide;
          if (x1 - x0 >= s.size * 0.5) slots.push({ x0, x1, y: vb, patch });
          start = -1;
        }
      }
    }
  }
  const taken = obstaclesFor(model, symbols, s);
  if (!taken) return slots;
  // a symbol cuts a line into the pieces on either side of it
  return slots.flatMap((sl) => taken.clear(sl.patch, sl.x0, sl.x1, sl.y, s.size)
    .filter(([a, b]) => b - a >= s.size * 0.5).map(([x0, x1]) => ({ ...sl, x0, x1 })));
}

// "Up" turned by the rotation setting, so level lines can still be tilted.
const tilted = (up, n, angleDeg) => (angleDeg ? up.clone().applyAxisAngle(n, angleDeg * Math.PI / 180) : up);

// Horizontal + surround: one slot per stretch of level line that has room
// for a line of letters above it.
function levelSlots(model, rid, isl, s, up, slots) {
  const table = slopeTable(model, isl, up);
  const step = s.size / 4, near = (s.size * 0.4) ** 2;
  let top = table.down(table.zmax, s.mTop);
  for (let guard = 0; guard < 5000; guard++) {
    const base = table.down(top, s.size);
    if (table.down(base, s.mBottom) < table.zmin - 1e-9) break;
    for (const line of sliceLines(model, isl, up, base)) {
      const fits = (d) => [-s.mBottom, s.size / 2, s.size + s.mTop].every((v) => {
        const q = line.flat(d, v);
        const hit = model.closest(q);
        return hit && model.triRegion[hit.tri] === rid && hit.point.distanceToSquared(q) < near;
      }) && keepsShape(line, d, 0, s);
      const count = Math.max(1, Math.round(line.length / step));
      let start = -1;
      for (let j = 0; j <= count + 1; j++) {
        const ok = j <= count && fits(line.length * j / count);
        if (ok && start < 0) start = j;
        if (!ok && start >= 0) {
          const x0 = line.length * start / count + s.mSide, x1 = line.length * (j - 1) / count - s.mSide;
          if (x1 - x0 >= s.size * 0.5) slots.push({ x0, x1, y: 0, patch: line });
          start = -1;
        }
      }
    }
    top = table.down(base, s.lineSpace);
  }
}

// -> { geo: { pos, idx }, info }
export function generateRegion(model, region, up, symbols = []) {
  const s = resolved(region.settings);
  const slots = regionSlots(model, region.rid, s, up, symbols);
  const flow = flowText(region.chars, slots, s);
  const geo = buildTextSolid(flow.placed, s, (p) => p.slot.patch);
  const room = slots.reduce((a, sl) => a + sl.x1 - sl.x0, 0);
  const unit = glyph(s.font, 'E', false, false, s.size, s.detail).advance + s.charSpace;
  const visible = region.chars.filter((c) => c.ch !== '\n' && c.ch !== ' ').length;
  return {
    geo,
    info: {
      slots: slots.length,
      capacity: Math.floor(room / unit),
      placed: flow.placed.filter((p) => p.ch !== ' ').length - geo.skipped,
      total: visible - flow.dropped,
      lines: flow.lines,
      skipped: geo.skipped,
    },
  };
}

// Fills the region with preset words, line by line, picking words that fit
// the space that is left. Returns the text (rich chars). The same seed gives
// the same choices, so moving a symbol does not shuffle everything.
export function autoFillRegion(model, region, presetId, style, up, symbols = [], seed = 1) {
  const random = randomFrom(seed);
  const s = resolved(region.settings);
  const slots = regionSlots(model, region.rid, s, up, symbols);
  const preset = PRESETS.find((p) => p.id === presetId) || PRESETS[0];
  const words = preset.words;
  const width = (str) => Array.from(str).reduce((a, ch, k) => a + glyph(s.font, ch, style.b, style.i, s.size, s.detail).advance + (k ? s.charSpace : 0), 0);
  const widths = new Map(words.map((w) => [w, width(w)]));
  const sep = width('•') + s.charSpace;
  if (s.breakWords) {
    // words may be cut at the edges, so simply pour text in until it is full
    const room = slots.reduce((a, sl) => a + sl.x1 - sl.x0, 0);
    const count = Math.min(5000, Math.ceil(room / (width('E') + s.charSpace) / 3) + slots.length + 8);
    const stream = [];
    for (let k = 0; k < count; k++) {
      const pool = preset.shuffle ? words.filter((w) => !stream.slice(-6).includes(w)) : [words[k % words.length]];
      stream.push(pool.length ? pool[Math.floor(random() * pool.length)] : words[k % words.length]);
    }
    const chars = plainChars(stream.join('•'), style);
    return chars.slice(0, flowText(chars, slots, s).consumed);
  }
  const out = [];
  let next = 0;
  const recent = []; // no repeats close together
  for (const slot of slots) {
    const W = slot.x1 - slot.x0 + 1e-6;
    let x = 0;
    for (let guard = 0; guard < 500; guard++) {
      const lead = x > 0 ? sep + s.charSpace : 0;
      let pick = null;
      if (preset.shuffle) {
        let fits = words.filter((w) => !recent.includes(w) && x + lead + widths.get(w) <= W);
        // a narrow spot beside a symbol: sooner a word again than an empty line
        if (!fits.length && !x) fits = words.filter((w) => !recent.slice(-2).includes(w) && widths.get(w) <= W);
        if (fits.length) pick = fits[Math.floor(random() * fits.length)];
      } else {
        // keep the order; a word too long for an empty line is passed over
        for (let k = 0; k < (x > 0 ? 1 : words.length) && !pick; k++) {
          const w = words[(next + k) % words.length];
          if (x + lead + widths.get(w) <= W) { pick = w; next = next + k + 1; }
        }
      }
      if (!pick) break;
      out.push(pick);
      recent.push(pick);
      if (recent.length > Math.min(8, words.length - 1)) recent.shift();
      x += lead + widths.get(pick);
    }
  }
  return plainChars(out.join('•'), style);
}

function randomFrom(seed) {
  let a = seed >>> 0;
  return () => { // mulberry32
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Moves the words of a text line that would land on a symbol along the line, to the
// first place with room. Returns the letters that still have a place.
function stepAside(placed, taken, s, mapFor, reach) {
  const rows = new Map();
  for (const p of placed) { const k = p.row ?? p.y; if (!rows.has(k)) rows.set(k, []); rows.get(k).push(p); }
  const out = [];
  for (const row of rows.values()) {
    const free = taken.clear(mapFor(row[0]), -reach, reach, row[0].y, s.size);
    if (free.length === 1 && free[0][0] <= -reach && free[0][1] >= reach) { out.push(...row); continue; }
    const words = [];
    row.forEach((p, k) => { if (p.ch !== ' ') { if (k && row[k - 1].ch !== ' ') words[words.length - 1].push(p); else words.push([p]); } });
    const spans = words.map((w) => ({ w, x0: w[0].x, x1: w[w.length - 1].x + w[w.length - 1].adv }));
    // away from the anchor: rightwards, leftwards, or both ways from a centred one
    const right = spans.filter((v) => s.align === 'left' || (s.align !== 'right' && (v.x0 + v.x1) / 2 >= -1e-9));
    const left = spans.filter((v) => !right.includes(v)).reverse();
    for (const [list, dir] of [[right, 1], [left, -1]]) {
      let shift = 0; // words after a moved one move along, so the spaces stay
      for (const v of list) {
        const w = v.x1 - v.x0;
        let best = null;
        for (const [a, b] of free) {
          const x = dir > 0 ? Math.max(a, v.x0 + shift) : Math.min(b, v.x1 + shift) - w;
          if (x < a - 1e-6 || x + w > b + 1e-6) continue;
          if (best === null || (x - best) * dir < 0) best = x;
        }
        if (best === null) break; // no room further along either
        shift = best - v.x0;
        for (const p of v.w) out.push({ ...p, x: p.x + shift });
      }
    }
  }
  return out;
}

export function generateLine(model, line, up, symbols = []) {
  if (!line.point) return { geo: null, info: { placed: 0, total: 0, lines: [] } };
  const s = resolved(line.settings);
  if (s.align === 'justify') s.align = 'left';
  const hit = model.closest(new THREE.Vector3().fromArray(line.point));
  const n = model.normal(hit.tri);
  const flow = flowFree(line.chars, s);
  const reach = flow.width + (flow.rows + 1) * (s.size + s.lineSpace) + s.size * 2;
  const patch = new Patch(model, hit.tri, hit.point, surfaceU(n, up, s.angle),
    (t) => model.faceN[t * 3] * n.x + model.faceN[t * 3 + 1] * n.y + model.faceN[t * 3 + 2] * n.z > -0.25, reach);
  let mapFor = () => patch;
  const slope = up.clone().addScaledVector(n, -up.dot(n));
  if (s.level && slope.lengthSq() > 0.02) {
    // every row gets the level line through its own spot below the point
    slope.normalize();
    const lvlUp = tilted(up, n, s.angle), lvlSlope = tilted(slope, n, s.angle);
    const tris = [];
    for (let t = 0; t < model.T; t++) if (model.faceN[t * 3] * n.x + model.faceN[t * 3 + 1] * n.y + model.faceN[t * 3 + 2] * n.z > -0.25) tris.push(t);
    const pitch = s.size + s.lineSpace;
    const rows = new Map();
    mapFor = (p) => rows.get(p.row);
    for (const p of flow.placed) {
      p.row = Math.round(-p.y / pitch);
      p.y = 0;
      if (rows.has(p.row)) continue;
      const spot = model.closest(hit.point.clone().addScaledVector(lvlSlope, -p.row * pitch)).point;
      let best = null;
      for (const l of sliceLines(model, tris, lvlUp, spot.dot(lvlUp))) {
        const near = l.nearest(spot);
        if (!best || near.dist < best.dist) best = { line: l, ...near };
      }
      if (best) best.line.origin = best.at;
      rows.set(p.row, best ? best.line : { map: () => false });
    }
  } else patch.buildGrid(s.size / 10);
  // anchor sits at mid cap height of the first line
  for (const p of flow.placed) p.y -= s.size / 2;
  const taken = obstaclesFor(model, symbols, s);
  const placed = taken ? stepAside(flow.placed, taken, s, mapFor, reach) : flow.placed;
  const geo = buildTextSolid(placed, s, mapFor);
  const visible = flow.placed.filter((p) => p.ch !== ' ').length;
  return { geo, info: { placed: placed.filter((p) => p.ch !== ' ').length - geo.skipped, total: visible, lines: [], skipped: geo.skipped } };
}

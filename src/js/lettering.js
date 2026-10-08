// Generates the 3D letters for painted regions and for single text lines.
import * as THREE from 'three';
import { Patch, surfaceU } from './unfold.js';
import { flowText, flowFree, buildTextSolid, glyph, plainChars } from './text.js';
import { PRESETS } from './presets.js';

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
    angle: 0,
    align: 'justify',
    breakWords: false,
    level: false, // keep the lines horizontal and wrap them around the model
    detail: 0, // 0 = automatic
  };
}

const resolved = (s) => ({ ...s, detail: s.detail > 0 ? s.detail : s.size * 0.3 });
const levelOf = (s, up) => (s.level ? { up, angle: s.angle } : null);

// Builds the flattened charts and text slots for every island of a region.
function regionSlots(model, rid, s, up) {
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
    const patch = new Patch(model, seed, model.centroid(seed), surfaceU(n, up, s.angle), (t) => model.triRegion[t] === rid, Infinity, levelOf(s, up));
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
        if (ok && start < 0) start = cx;
        if (!ok && start >= 0) {
          const x0 = g.u0 + start * g.cell + s.mSide, x1 = g.u0 + cx * g.cell - s.mSide;
          if (x1 - x0 >= s.size * 0.5) slots.push({ x0, x1, y: vb, patch });
          start = -1;
        }
      }
    }
  }
  return slots;
}

// -> { geo: { pos, idx }, info }
export function generateRegion(model, region, up) {
  const s = resolved(region.settings);
  const slots = regionSlots(model, region.rid, s, up);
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
      placed: flow.placed.filter((p) => p.ch !== ' ').length,
      total: visible,
      lines: flow.lines,
      skipped: geo.skipped,
    },
  };
}

// Fills the region with preset words, line by line, picking words that fit
// the space that is left. Returns the text (rich chars).
export function autoFillRegion(model, region, presetId, style, up) {
  const s = resolved(region.settings);
  const slots = regionSlots(model, region.rid, s, up);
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
      stream.push(pool.length ? pool[Math.floor(Math.random() * pool.length)] : words[k % words.length]);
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
      const lead = (out.length ? sep : 0) + (x > 0 ? s.charSpace : 0);
      let pick = null;
      if (preset.shuffle) {
        const fits = words.filter((w) => !recent.includes(w) && x + lead + widths.get(w) <= W);
        if (fits.length) pick = fits[Math.floor(Math.random() * fits.length)];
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

export function generateLine(model, line, up) {
  if (!line.point) return { geo: null, info: { placed: 0, total: 0, lines: [] } };
  const s = resolved(line.settings);
  if (s.align === 'justify') s.align = 'left';
  const hit = model.closest(new THREE.Vector3().fromArray(line.point));
  const n = model.normal(hit.tri);
  const flow = flowFree(line.chars, s);
  const reach = flow.width + (flow.rows + 1) * (s.size + s.lineSpace) + s.size * 2;
  const patch = new Patch(model, hit.tri, hit.point, surfaceU(n, up, s.angle),
    (t) => model.faceN[t * 3] * n.x + model.faceN[t * 3 + 1] * n.y + model.faceN[t * 3 + 2] * n.z > -0.25, reach, levelOf(s, up));
  patch.buildGrid(s.size / 10);
  // anchor sits at mid cap height of the first line
  for (const p of flow.placed) p.y -= s.size / 2;
  const geo = buildTextSolid(flow.placed, s, () => patch);
  const visible = flow.placed.filter((p) => p.ch !== ' ').length;
  return { geo, info: { placed: visible - geo.skipped, total: visible, lines: [], skipped: geo.skipped } };
}

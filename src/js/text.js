// Fonts, glyph meshes, rich text and line layout.
import * as THREE from 'three';
import opentype from 'opentype.js';
import { subdivide, boundaryEdges } from './meshprep.js';

// ---------------------------------------------------------------- fonts

const BUILTIN = [
  { name: 'Rokkitt (Rockwell style)', files: { r: 'rokkitt-latin-400-normal.woff', b: 'rokkitt-latin-700-normal.woff', i: 'rokkitt-latin-400-italic.woff', bi: 'rokkitt-latin-700-italic.woff' } },
  { name: 'Cinzel', files: { r: 'cinzel-latin-400-normal.woff', b: 'cinzel-latin-700-normal.woff' } },
  { name: 'Roboto Condensed', files: { r: 'roboto-condensed-latin-400-normal.woff', b: 'roboto-condensed-latin-700-normal.woff', i: 'roboto-condensed-latin-400-italic.woff', bi: 'roboto-condensed-latin-700-italic.woff' } },
];
export const DEFAULT_FONT = BUILTIN[0].name;

// name -> { name, custom, variants: { r, b, i, bi }, data: { r: ArrayBuffer, ... } }
export const families = new Map();
let fontSerial = 0;

function wrapFont(font) {
  font._id = ++fontSerial;
  const os2 = font.tables.os2;
  let cap = os2 && os2.sCapHeight;
  if (!cap) {
    const bb = font.charToGlyph('H').getBoundingBox();
    cap = bb.y2 || font.ascender * 0.7;
  }
  font._cap = cap;
  return font;
}

export async function loadBuiltinFonts() {
  await Promise.all(BUILTIN.map(async (def) => {
    const fam = { name: def.name, custom: false, variants: {}, data: {} };
    await Promise.all(Object.entries(def.files).map(async ([key, file]) => {
      const buf = await (await fetch('fonts/' + file)).arrayBuffer();
      fam.variants[key] = wrapFont(opentype.parse(buf));
    }));
    families.set(def.name, fam);
  }));
  // keep the declared order
  const ordered = BUILTIN.map((d) => [d.name, families.get(d.name)]);
  families.clear();
  for (const [k, v] of ordered) families.set(k, v);
}

// Adds a user font file. Bold / italic files of the same family are grouped.
export function addCustomFont(buffer, forceName = null, forceVariant = null) {
  const font = wrapFont(opentype.parse(buffer));
  const names = font.names || {};
  const pick = (o) => (o ? o.en || Object.values(o)[0] : '');
  const famName = forceName || pick(names.preferredFamily) || pick(names.fontFamily) || 'Custom font';
  const sub = (pick(names.preferredSubfamily) || pick(names.fontSubfamily) || '').toLowerCase();
  const bold = /bold|black|heavy/.test(sub), italic = /italic|oblique/.test(sub);
  const key = forceVariant || (bold && italic ? 'bi' : bold ? 'b' : italic ? 'i' : 'r');
  let fam = families.get(famName);
  if (!fam || !fam.custom) {
    fam = { name: famName, custom: true, variants: {}, data: {} };
    families.set(famName, fam);
  }
  fam.variants[key] = font;
  fam.data[key] = buffer;
  if (!fam.variants.r) fam.variants.r = font;
  glyphCache.clear();
  return fam;
}

function pickVariant(fam, b, i) {
  const v = fam.variants;
  if (b && i) return v.bi ? [v.bi, 0] : v.b ? [v.b, 1] : v.i ? [v.i, 0] : [v.r, 1];
  if (b) return [v.b || v.r, 0];
  if (i) return v.i ? [v.i, 0] : [v.r, 1];
  return [v.r, 0];
}

// ---------------------------------------------------------------- 2D meshing

function signedArea(c) {
  let a = 0;
  for (let i = 0, n = c.length; i < n; i++) {
    const p = c[i], q = c[(i + 1) % n];
    a += p.x * q.y - q.x * p.y;
  }
  return a / 2;
}

function pointIn(pt, c) {
  let inside = false;
  for (let i = 0, j = c.length - 1; i < c.length; j = i++) {
    const a = c[i], b = c[j];
    if ((a.y > pt.y) !== (b.y > pt.y) && pt.x < (b.x - a.x) * (pt.y - a.y) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}

// contours: arrays of Vector2 (closed, any winding, holes detected by nesting)
// -> { pos2, tris, boundary } refined so no edge is longer than detail.
export function meshContours(contours, detail) {
  const cs = contours.filter((c) => c.length >= 3 && Math.abs(signedArea(c)) > 1e-12);
  const depth = cs.map((c, i) => cs.reduce((d, o, j) => d + (i !== j && pointIn(c[0], o) ? 1 : 0), 0));
  const areas = cs.map((c) => Math.abs(signedArea(c)));
  const pos = [], idx = [];
  cs.forEach((outer, i) => {
    if (depth[i] % 2) return;
    const holes = [];
    cs.forEach((h, j) => {
      if (depth[j] !== depth[i] + 1 || !pointIn(h[0], outer)) return;
      // belongs to the smallest outline of that depth that contains it
      let owner = i;
      cs.forEach((o, k) => {
        if (depth[k] === depth[i] && pointIn(h[0], o) && areas[k] < areas[owner]) owner = k;
      });
      if (owner === i) holes.push(h);
    });
    const o = signedArea(outer) < 0 ? outer.slice().reverse() : outer;
    const hs = holes.map((h) => (signedArea(h) > 0 ? h.slice().reverse() : h));
    const faces = THREE.ShapeUtils.triangulateShape(o, hs);
    const all = o.concat(...hs);
    const base = pos.length / 3;
    for (const p of all) pos.push(p.x, p.y, 0);
    for (const f of faces) {
      const a = all[f[0]], b = all[f[1]], c = all[f[2]];
      const ccw = (b.x - a.x) * (c.y - a.y) - (c.x - a.x) * (b.y - a.y) > 0;
      idx.push(base + f[0], base + (ccw ? f[1] : f[2]), base + (ccw ? f[2] : f[1]));
    }
  });
  const fine = subdivide(pos, Uint32Array.from(idx), detail, 60000);
  const V = fine.pos.length / 3;
  const pos2 = new Float32Array(V * 2);
  for (let i = 0; i < V; i++) { pos2[i * 2] = fine.pos[i * 3]; pos2[i * 2 + 1] = fine.pos[i * 3 + 1]; }
  return { pos2, tris: fine.idx, boundary: boundaryEdges(fine.idx, V) };
}

export function rectContour(x0, y0, x1, y1) {
  return [new THREE.Vector2(x0, y0), new THREE.Vector2(x1, y0), new THREE.Vector2(x1, y1), new THREE.Vector2(x0, y1)];
}

// ---------------------------------------------------------------- glyphs

const glyphCache = new Map();
const SHEAR = 0.21;

function flatten(path, shear) {
  const contours = [];
  let cur = null, px = 0, py = 0;
  const put = (x, y) => {
    y = -y;
    const X = x + shear * y;
    const last = cur[cur.length - 1];
    if (!last || Math.abs(last.x - X) > 1e-7 || Math.abs(last.y - y) > 1e-7) cur.push(new THREE.Vector2(X, y));
  };
  const close = () => {
    if (!cur) return;
    if (cur.length > 1 && cur[0].distanceTo(cur[cur.length - 1]) < 1e-7) cur.pop();
    if (cur.length >= 3) contours.push(cur);
    cur = null;
  };
  for (const c of path.commands) {
    if (c.type === 'M') { close(); cur = []; put(c.x, c.y); px = c.x; py = c.y; }
    else if (c.type === 'L') { put(c.x, c.y); px = c.x; py = c.y; }
    else if (c.type === 'Q') {
      for (let k = 1; k <= 6; k++) {
        const t = k / 6, m = 1 - t;
        put(m * m * px + 2 * m * t * c.x1 + t * t * c.x, m * m * py + 2 * m * t * c.y1 + t * t * c.y);
      }
      px = c.x; py = c.y;
    } else if (c.type === 'C') {
      for (let k = 1; k <= 8; k++) {
        const t = k / 8, m = 1 - t;
        put(m * m * m * px + 3 * m * m * t * c.x1 + 3 * m * t * t * c.x2 + t * t * t * c.x,
          m * m * m * py + 3 * m * m * t * c.y1 + 3 * m * t * t * c.y2 + t * t * t * c.y);
      }
      px = c.x; py = c.y;
    } else if (c.type === 'Z') close();
  }
  close();
  return contours;
}

// size = cap height in mm. Returns { advance, mesh | null }.
export function glyph(famName, ch, b, i, size, detail) {
  const fam = families.get(famName) || families.get(DEFAULT_FONT);
  const [font, shear] = pickVariant(fam, b, i);
  const key = `${font._id}|${ch}|${shear}|${size}|${detail}`;
  let g = glyphCache.get(key);
  if (g) return g;
  if (glyphCache.size > 4000) glyphCache.clear();
  const scale = size / font._cap;
  const og = font.charToGlyph(ch);
  const advance = (og.advanceWidth || font.unitsPerEm * 0.5) * scale;
  let mesh = null;
  if (ch !== ' ') {
    const contours = flatten(og.getPath(0, 0, font.unitsPerEm * scale), shear ? SHEAR : 0);
    if (contours.length) {
      const m = meshContours(contours, detail);
      if (m.tris.length) mesh = m;
    }
  }
  g = { advance, mesh };
  glyphCache.set(key, g);
  return g;
}

const strikeCache = new Map();
export function strikeBar(width, size, detail) {
  const key = `${width.toFixed(4)}|${size}|${detail}`;
  let m = strikeCache.get(key);
  if (!m) {
    if (strikeCache.size > 2000) strikeCache.clear();
    m = meshContours([rectContour(0, size * 0.42, width, size * 0.54)], detail);
    strikeCache.set(key, m);
  }
  return m;
}

// ---------------------------------------------------------------- rich text
// A text is an array of { ch, b, i, s }.

export function plainChars(str, style = {}) {
  return Array.from(str).map((ch) => ({ ch, b: !!style.b, i: !!style.i, s: !!style.s }));
}

export function charsToString(chars) {
  return chars.map((c) => c.ch).join('');
}

export function charsToHtml(chars) {
  const esc = (c) => (c === '&' ? '&amp;' : c === '<' ? '&lt;' : c === '>' ? '&gt;' : c);
  let html = '', i = 0;
  while (i < chars.length) {
    const c = chars[i];
    if (c.ch === '\n') { html += '<br>'; i++; continue; }
    let j = i, run = '';
    while (j < chars.length && chars[j].ch !== '\n' && chars[j].b === c.b && chars[j].i === c.i && chars[j].s === c.s) run += esc(chars[j++].ch);
    if (c.s) run = `<s>${run}</s>`;
    if (c.i) run = `<i>${run}</i>`;
    if (c.b) run = `<b>${run}</b>`;
    html += run;
    i = j;
  }
  return html;
}

export function htmlToChars(root) {
  const out = [];
  const walk = (node, st) => {
    for (const child of node.childNodes) {
      if (child.nodeType === 3) {
        for (const ch of child.data.replace(/ /g, ' ').replace(/[\r\n]/g, '')) out.push({ ch, ...st });
      } else if (child.nodeType === 1) {
        const tag = child.tagName;
        if (tag === 'BR') {
          if (!(child.parentNode !== root && child.parentNode.childNodes.length === 1)) out.push({ ch: '\n', b: false, i: false, s: false });
          continue;
        }
        const s2 = { ...st };
        const css = child.style;
        if (tag === 'B' || tag === 'STRONG' || css.fontWeight === 'bold' || +css.fontWeight >= 600) s2.b = true;
        if (tag === 'I' || tag === 'EM' || css.fontStyle === 'italic') s2.i = true;
        if (tag === 'S' || tag === 'STRIKE' || tag === 'DEL' || (css.textDecoration || css.textDecorationLine || '').includes('line-through')) s2.s = true;
        if ((tag === 'DIV' || tag === 'P') && out.length) out.push({ ch: '\n', b: false, i: false, s: false });
        walk(child, s2);
      }
    }
  };
  walk(root, { b: false, i: false, s: false });
  return out;
}

export function packChars(chars) {
  return { t: charsToString(chars), st: chars.map((c) => (c.b ? 1 : 0) + (c.i ? 2 : 0) + (c.s ? 4 : 0)).join('') };
}

export function unpackChars(p) {
  return Array.from(p.t).map((ch, k) => {
    const m = +(p.st[k] || 0);
    return { ch, b: !!(m & 1), i: !!(m & 2), s: !!(m & 4) };
  });
}

// ---------------------------------------------------------------- layout

const SEPS = new Set(['•', '·']);

function tokenize(chars) {
  const units = [];
  let word = null;
  chars.forEach((c, index) => {
    const item = { ...c, index };
    if (c.ch === '\n') { word = null; units.push({ type: 'nl', chars: [item] }); }
    else if (c.ch === ' ') { word = null; units.push({ type: 'space', chars: [item] }); }
    else if (SEPS.has(c.ch)) { word = null; units.push({ type: 'sep', chars: [item] }); }
    else {
      if (!word) { word = { type: 'word', chars: [] }; units.push(word); }
      word.chars.push(item);
    }
  });
  return units;
}

// Flows text through slots ({ x0, x1, y }) in order.
// s: { font, size, charSpace, breakWords, align, detail }
// -> { placed: [{ ch, b, i, s, x, y, adv, slot }], consumed, lines, dropped }
// A separator that would start a line is left out (dropped).
export function flowText(chars, slots, s) {
  const units = tokenize(chars);
  const adv = (c) => glyph(s.font, c.ch, c.b, c.i, s.size, s.detail).advance;
  const placed = [], lines = [];
  let ui = 0, ci = 0, consumed = 0, wrapped = false, dropped = 0;
  for (let si = 0; si < slots.length && ui < units.length; si++) {
    const slot = slots[si];
    const W = slot.x1 - slot.x0;
    const line = [];
    let x = 0;
    if (wrapped && units[ui].type === 'nl') { ui++; }
    wrapped = false;
    for (;;) {
      const unit = units[ui];
      if (!unit) break;
      if (unit.type === 'nl') { ui++; break; }
      if (unit.type === 'space' && !line.length) { ui++; continue; }
      if (unit.type === 'sep' && !line.length && si > 0) { ui++; dropped++; continue; }
      const rest = unit.chars.slice(ci);
      let w = 0;
      rest.forEach((c, k) => { w += adv(c) + (k ? s.charSpace : 0); });
      const lead = line.length ? s.charSpace : 0;
      if (x + lead + w <= W + 1e-6) {
        for (const c of rest) {
          if (line.length) x += s.charSpace;
          const a = adv(c);
          line.push({ ...c, x, adv: a });
          x += a;
        }
        ui++; ci = 0;
        continue;
      }
      if (s.breakWords && unit.type === 'word') {
        for (const c of rest) {
          const a = adv(c);
          const l = line.length ? s.charSpace : 0;
          if (x + l + a > W + 1e-6) break;
          line.push({ ...c, x: x + l, adv: a });
          x += l + a;
          ci++;
        }
      }
      wrapped = true;
      break;
    }
    while (line.length && line[line.length - 1].ch === ' ') line.pop();
    if (!line.length) continue;
    const used = line[line.length - 1].x + line[line.length - 1].adv;
    let off = 0, gap = 0;
    const isLast = ui >= units.length;
    if (s.align === 'justify' && line.length > 1 && !isLast && wrapped && (W - used) / (line.length - 1) <= s.size * 0.4) gap = (W - used) / (line.length - 1);
    else if (s.align === 'center' || s.align === 'justify') off = (W - used) / 2;
    else if (s.align === 'right') off = W - used;
    line.forEach((c, k) => {
      placed.push({ ch: c.ch, b: c.b, i: c.i, s: c.s, x: slot.x0 + off + c.x + gap * k, y: slot.y, adv: c.adv + gap, slot });
    });
    consumed = line[line.length - 1].index + 1;
    lines.push(line.map((c) => c.ch).join(''));
  }
  return { placed, consumed, lines, dropped };
}

// Unwrapped lines around an anchor point (for text line objects).
export function flowFree(chars, s) {
  const rows = [[]];
  for (const c of chars) {
    if (c.ch === '\n') rows.push([]);
    else rows[rows.length - 1].push(c);
  }
  const placed = [];
  let maxW = 0;
  rows.forEach((row, r) => {
    let x = 0;
    const line = [];
    row.forEach((c, k) => {
      if (k) x += s.charSpace;
      const a = glyph(s.font, c.ch, c.b, c.i, s.size, s.detail).advance;
      line.push({ ...c, x, adv: a });
      x += a;
    });
    maxW = Math.max(maxW, x);
    const off = s.align === 'center' ? -x / 2 : s.align === 'right' ? -x : 0;
    for (const c of line) placed.push({ ...c, x: c.x + off, y: -r * (s.size + s.lineSpace) });
  });
  return { placed, width: maxW, rows: rows.length };
}

// ---------------------------------------------------------------- solids

// Left, right, bottom and top most vertex of a flat glyph mesh.
function extremes(pos2) {
  const at = [0, 0, 0, 0];
  for (let k = 0; k < pos2.length / 2; k++) {
    if (pos2[k * 2] < pos2[at[0] * 2]) at[0] = k;
    if (pos2[k * 2] > pos2[at[1] * 2]) at[1] = k;
    if (pos2[k * 2 + 1] < pos2[at[2] * 2 + 1]) at[2] = k;
    if (pos2[k * 2 + 1] > pos2[at[3] * 2 + 1]) at[3] = k;
  }
  return { at, diag: Math.hypot(pos2[at[1] * 2] - pos2[at[0] * 2], pos2[at[3] * 2 + 1] - pos2[at[2] * 2 + 1]) };
}

// Turns placed glyphs into one closed mesh per glyph (all in one buffer).
// mapFor(placedGlyph) returns the Patch to map through.
export function buildTextSolid(placed, s, mapFor) {
  const pos = [], idx = [];
  const tmp = { x: 0, y: 0, z: 0 };
  let skipped = 0;
  const emit = (mesh, gx, gy, patch) => {
    const n = mesh.pos2.length / 2;
    const base = pos.length / 3;
    for (const h of [s.out, -s.embed]) {
      for (let k = 0; k < n; k++) {
        if (!patch.map(gx + mesh.pos2[k * 2], gy + mesh.pos2[k * 2 + 1], h, tmp)) {
          pos.length = base * 3;
          return false;
        }
        pos.push(tmp.x, tmp.y, tmp.z);
      }
    }
    // never draw a letter that the surface would stretch or squash: its
    // outermost points must stay as far apart as they are on paper
    const ext = mesh.ext || (mesh.ext = extremes(mesh.pos2));
    for (let i = 0; i < 4; i++) {
      for (let j = i + 1; j < 4; j++) {
        const a = ext.at[i], b = ext.at[j];
        const flat = Math.hypot(mesh.pos2[a * 2] - mesh.pos2[b * 2], mesh.pos2[a * 2 + 1] - mesh.pos2[b * 2 + 1]);
        if (flat < ext.diag * 0.3) continue;
        const pa = (base + a) * 3, pb = (base + b) * 3;
        const r = Math.hypot(pos[pa] - pos[pb], pos[pa + 1] - pos[pb + 1], pos[pa + 2] - pos[pb + 2]) / flat;
        if (r > 1.4 || r < 0.7) {
          pos.length = base * 3;
          return false;
        }
      }
    }
    const t = mesh.tris;
    for (let k = 0; k < t.length; k += 3) {
      idx.push(base + t[k], base + t[k + 1], base + t[k + 2]);
      idx.push(base + n + t[k], base + n + t[k + 2], base + n + t[k + 1]);
    }
    const e = mesh.boundary;
    for (let k = 0; k < e.length; k += 2) {
      const a = e[k], b = e[k + 1];
      idx.push(base + a, base + n + a, base + n + b, base + a, base + n + b, base + b);
    }
    return true;
  };
  for (const p of placed) {
    if (p.ch === ' ') continue;
    const patch = mapFor(p);
    const g = glyph(s.font, p.ch, p.b, p.i, s.size, s.detail);
    if (g.mesh && !emit(g.mesh, p.x, p.y, patch)) skipped++;
    if (p.s) emit(strikeBar(p.adv + s.charSpace * 0.5, s.size, s.detail), p.x, p.y, patch);
  }
  return { pos: new Float32Array(pos), idx: Uint32Array.from(idx), skipped };
}

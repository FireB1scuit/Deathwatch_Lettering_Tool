// Deathwatch Lettering Tool - application wiring.
import * as THREE from 'three';
import { ConvexHull } from 'three/addons/math/ConvexHull.js';
import { Viewport } from './viewport.js';
import { MainModel } from './model.js';
import { weldSoup, subdivide } from './meshprep.js';
import { families, loadBuiltinFonts, addCustomFont, DEFAULT_FONT, plainChars, charsToString, charsToHtml, htmlToChars, packChars, unpackChars } from './text.js';
import { defaultTextSettings, generateRegion, generateLine, autoFillRegion, autoFillLine } from './lettering.js';
import { BUILTIN_SYMBOLS, loadSymbolLibrary, symbolLibrary, symbolName, symbolSvg, symbolBase, mirrorBase, baseFromSoup, baseFromSvg, symbolTurn, setSymbolTurn, rebuildSymbol } from './symbols.js';
import { SymbolDrag } from './symboldrag.js';
import { parseSTL, read3MF, write3MF, writeSTL, download, bytes, u8 } from './io.js';
import { PRESETS, LITANY } from './presets.js';
import { flatPlate } from './testmodels.js';
import { DAMAGE_DEFAULTS, damageDefaults, DAMAGE_KINDS, hasDamage, countOn, surfaceArea, buildWorn, keepClearOf } from './damage.js';
import { el, section, fold, row, note, button, num, xyz, check, select as selectBox, toolbar, round, pickFile } from './ui.js';

const $ = (id) => document.getElementById(id);
const canvas = $('gl');
const app = $('app');
const vp = new Viewport(canvas);

const SEL_COLOUR = [150, 44, 42], OTHER_COLOUR = [120, 134, 152];
const MAX_TRIS = 700000;

const S = {
  model: null,
  source: null, // welded mesh before paint subdivision
  name: 'model',
  detail: 0,
  mode: 'lettering',
  sel: null,
  objects: [],
  nextId: 1,
  tool: null, // lettering: brush | bucket | lasso | point
  brush: { shape: 'round', size: 2, erase: false },
  bucket: { edge: 20, total: 90 },
  symTool: 'drag', // drag | translate | rotate | scale
  placing: null, // { shape, name, base, flat } waiting for a click on the model
  swapping: false, // the symbol library is open to replace the selected symbol
  uniform: true,
  objTool: 'rotate', // rotate | lay
  facet: false,
  editor: false,
  preset: PRESETS[0].id,
  limit: 20, // characters in a text line
  autoBold: true,
  autoUpdate: true,
  damage: { ...DAMAGE_DEFAULTS }, // battle damage settings
  worn: null, // what the last damage build made: { counts, area, simplified, tris }
};
const symDrag = new SymbolDrag(vp, {
  model: () => S.model,
  symbols: () => S.objects.filter((o) => o.type === 'symbol'),
  selected: () => { const o = selected(); return S.mode === 'symbol' && o && o.type === 'symbol' ? o : null; },
  tool: () => S.symTool,
  select: (o) => select(o),
  ghostScale: (o) => newSymbolScale(o.def), // the size a symbol waiting to be placed starts at
  moved: (o) => { followSymbols(); $('hint').textContent = `${round(symbolSize(o))} mm · turned ${Math.round(symbolTurn(o, vp.upLocal()))}° · hold Alt to stop snapping`; },
  done: () => { refreshProps(); refreshHint(); },
});
window.__dw = { S, vp, symDrag }; // handy for debugging from the console

const selected = () => S.objects.find((o) => o.id === S.sel) || null;
const isLettering = (o) => o && (o.type === 'region' || o.type === 'line');

// ------------------------------------------------------------ feedback

let toastTimer = 0;
function toast(msg, ms = 4500) {
  const t = $('toast');
  t.textContent = msg;
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.hidden = true; }, ms);
}

async function busy(msg, fn) {
  $('busy-text').textContent = msg;
  $('busy').hidden = false;
  await new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)));
  try {
    return await fn();
  } catch (err) {
    console.error(err);
    toast(err.message || String(err), 7000);
    return undefined;
  } finally {
    $('busy').hidden = true;
  }
}

function modal(title, text, buttons) {
  return new Promise((resolve) => {
    $('modal-title').textContent = title;
    $('modal-text').textContent = text;
    $('modal-buttons').replaceChildren(...buttons.map((b) => button(b.label, () => { $('modal').hidden = true; resolve(b.value); }, b.primary ? 'primary' : '')));
    $('modal').hidden = false;
  });
}

// ------------------------------------------------------------ model

function buildModel(pos, idx) {
  if (S.model) { vp.root.remove(S.model.mesh); S.model.dispose(); }
  S.model = new MainModel(pos, idx, vp.materials.main);
  vp.root.add(S.model.mesh);
}

function clearObjects() {
  for (const o of S.objects) disposeObject(o);
  S.objects = [];
  S.sel = null;
  S.nextId = 1;
  S.tool = null;
  S.placing = null;
  S.swapping = false;
  S.editor = false;
  syncSymbolHandles();
}

function disposeObject(o) {
  if (o.mesh) { vp.root.remove(o.mesh); o.mesh.geometry.dispose(); o.mesh = null; }
  if (o.marker) { vp.root.remove(o.marker); o.marker = null; }
}

function applyDefaults() {
  const d = S.model.diag;
  S.brush.size = round(d * 0.07, 2);
}

async function loadSoup(soup, name, turned = false) {
  await busy('Preparing model…', () => {
    if (turned) for (let i = 0; i < soup.length; i += 3) { soup[i] = -soup[i]; soup[i + 1] = -soup[i + 1]; } // half a turn, to face the viewer
    const w = weldSoup(soup);
    if (!w.idx.length) throw new Error('The file contains no usable triangles.');
    // local origin = centre of the bounding box
    const box = new THREE.Box3().setFromArray(w.pos);
    const c = box.getCenter(new THREE.Vector3());
    for (let i = 0; i < w.pos.length; i += 3) { w.pos[i] -= c.x; w.pos[i + 1] -= c.y; w.pos[i + 2] -= c.z; }
    const diag = box.getSize(new THREE.Vector3()).length();
    S.source = w;
    S.detail = round(diag / 120, 3);
    const fine = subdivide(w.pos, w.idx, S.detail, MAX_TRIS);
    clearObjects();
    hideHull();
    buildModel(fine.pos, fine.idx);
    S.damage = damageDefaults(S.model.diag);
    S.worn = null;
    S.name = name.replace(/\.[^.]+$/, '') || 'model';
    vp.root.quaternion.identity();
    vp.recenter(S.model);
    vp.frame(S.model.diag);
    applyDefaults();
    S.mode = 'lettering';
    leaveStart();
    refreshAll();
  });
}

function leaveStart() {
  const start = $('start');
  if (start.hidden || start.classList.contains('leaving')) return;
  start.classList.add('leaving');
  setTimeout(() => { start.hidden = true; }, 600);
}

// ------------------------------------------------------------ objects

function nextRid() {
  const used = new Set(S.objects.filter((o) => o.type === 'region').map((o) => o.rid));
  let r = 1;
  while (used.has(r)) r++;
  return r;
}

function addRegion() {
  const n = S.objects.filter((o) => o.type === 'region').length + 1;
  const o = {
    id: S.nextId++, type: 'region', name: 'Region ' + n, rid: nextRid(), chars: [],
    settings: defaultTextSettings(S.model.diag, DEFAULT_FONT), mesh: null, geo: null, info: null, stale: false, generated: false,
  };
  S.objects.push(o);
  S.tool = 'brush';
  select(o);
  return o;
}

function addLine() {
  const n = S.objects.filter((o) => o.type === 'line').length + 1;
  const o = {
    id: S.nextId++, type: 'line', name: 'Text line ' + n, point: null, chars: [], filled: newFill(),
    settings: { ...defaultTextSettings(S.model.diag, DEFAULT_FONT), align: 'center' }, mesh: null, geo: null, marker: null, info: null, stale: false, generated: false,
  };
  o.chars = fillNow(o);
  S.objects.push(o);
  S.tool = 'point';
  select(o);
  return o;
}

function symbolExtents(base) {
  const b = new THREE.Box3().setFromArray(base.pos);
  const s = b.getSize(new THREE.Vector3());
  return [s.x || 1, s.y || 1, s.z || 1];
}

const symbolSize = (o) => Math.max(o.ext[0] * o.mesh.scale.x, o.ext[1] * o.mesh.scale.y);
const LIBRARY_MIN = 4; // mm: below this the finest lines of a library symbol get too thin to print

function symbolTitle(def) {
  if (def.name) return def.name;
  const base = symbolName(def.shape) || 'Symbol';
  const used = new Set(S.objects.map((o) => o.name));
  let n = 2, name = base;
  while (used.has(name)) name = `${base} ${n++}`;
  return name;
}

// How tall the model stands as it is turned now: the spread of its points
// along the way up. Kept until the model or its orientation changes.
const heightCache = { model: null, up: new THREE.Vector3(), h: 0 };
function modelHeight() {
  const up = vp.upLocal(), c = heightCache;
  if (c.model !== S.model || c.up.distanceToSquared(up) > 1e-12) {
    const p = S.model.geometry.attributes.position.array;
    let lo = Infinity, hi = -Infinity;
    for (let i = 0; i < p.length; i += 3) {
      const h = p[i] * up.x + p[i + 1] * up.y + p[i + 2] * up.z;
      if (h < lo) lo = h;
      if (h > hi) hi = h;
    }
    c.model = S.model; c.up.copy(up); c.h = hi > lo ? hi - lo : 0;
  }
  return c.h;
}

// A new symbol starts half as tall as the model, but never so small that
// library artwork won't print, nor much wider than the model itself.
function newSymbolScale(def) {
  const d = S.model.diag;
  const k = THREE.MathUtils.clamp(modelHeight() * 0.5 || d * 0.14, Math.min(Math.max(LIBRARY_MIN, d * 0.05), d * 0.5), d * 0.5);
  if (!def.flat) return new THREE.Vector3(k, k, k);
  const height = Math.min(d * 0.02, Math.max(0.35, d * 0.006)); // flat artwork stands out a fixed, small amount
  return new THREE.Vector3(k, k, height / symbolExtents(def.base)[2]);
}

function makeSymbol(def, position, quaternion, scale = null) {
  const mesh = new THREE.Mesh(new THREE.BufferGeometry(), vp.materials.addonSmooth);
  mesh.castShadow = true;
  mesh.position.copy(position);
  mesh.quaternion.copy(quaternion);
  mesh.scale.copy(scale || newSymbolScale(def));
  const o = {
    id: 0, type: 'symbol', name: symbolTitle(def), shape: def.shape, base: def.base, flat: !!def.flat,
    ext: symbolExtents(def.base), embed: round(S.model.diag * 0.006, 2), bendX: 0, bendY: 0, warped: true, mesh,
  };
  Object.assign(o, def.params || {});
  return o;
}

function addSymbol(def, position, quaternion, scale = null) {
  const o = makeSymbol(def, position, quaternion, scale);
  o.id = S.nextId++;
  vp.root.add(o.mesh);
  rebuildSymbol(o, S.model);
  S.objects.push(o);
  return o;
}

// Other artwork in the same place, at the same size, height and turn.
function swapSymbol(o, def) {
  const size = symbolSize(o), height = o.ext[2] * o.mesh.scale.z, auto = symbolName(o.shape);
  o.base = def.base;
  o.shape = def.shape;
  o.ext = symbolExtents(def.base);
  o.mesh.scale.set(size, size, def.flat && o.flat ? height / o.ext[2] : def.flat ? newSymbolScale(def).z : size);
  o.flat = !!def.flat;
  if (auto && o.name.startsWith(auto)) { o.name = ''; o.name = symbolTitle(def); }
  rebuildSymbol(o, S.model);
}

// The preview that follows the pointer while a symbol waits to be placed.
function syncSymbolHandles() {
  const def = S.mode === 'symbol' && S.model ? S.placing : null;
  if (!def) symDrag.setGhost(null);
  else if (!symDrag.ghost || symDrag.ghost.def !== def) {
    const g = makeSymbol(def, new THREE.Vector3(), new THREE.Quaternion());
    g.def = def;
    g.mesh.material = vp.materials.ghostSmooth;
    symDrag.setGhost(g);
  }
  const o = selected();
  symDrag.show(S.model && S.mode === 'symbol' && !def && o && o.type === 'symbol' ? o : null);
  followSymbols();
}

function duplicateSymbol(o) {
  const side = new THREE.Vector3(o.mesh.scale.x * o.ext[0] * 1.15, 0, 0).applyQuaternion(o.mesh.quaternion);
  const copy = addSymbol({ shape: o.shape, base: o.base, name: o.name + ' copy', params: { flat: o.flat, embed: o.embed, bendX: o.bendX, bendY: o.bendY, warped: o.warped } },
    o.mesh.position.clone().add(side), o.mesh.quaternion, o.mesh.scale);
  if (copy.warped) symDrag.settle(copy);
  select(copy);
}

// a symbol's points in model space, as it is placed now
function symbolPositions(o) {
  o.mesh.updateMatrix();
  const src = o.local, pos = new Float32Array(src.length), v = new THREE.Vector3();
  for (let i = 0; i < src.length; i += 3) {
    v.set(src[i], src[i + 1], src[i + 2]).applyMatrix4(o.mesh.matrix);
    pos[i] = v.x; pos[i + 1] = v.y; pos[i + 2] = v.z;
  }
  return pos;
}

function removeObject(o) {
  if (o.type === 'region') {
    const tris = [];
    for (let t = 0; t < S.model.T; t++) if (S.model.triRegion[t] === o.rid) tris.push(t);
    S.model.assign(tris, 0);
  }
  disposeObject(o);
  S.objects = S.objects.filter((x) => x !== o);
  if (S.sel === o.id) { S.sel = null; S.tool = null; S.editor = false; S.swapping = false; }
  if (o.type === 'symbol' || isLettering(o)) damageFollows();
  refreshAll();
}

function setObjectGeo(o, geo) {
  if (o.mesh) { vp.root.remove(o.mesh); o.mesh.geometry.dispose(); o.mesh = null; }
  o.geo = null;
  if (!geo || !geo.idx.length) return;
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(geo.pos, 3));
  g.setIndex(new THREE.BufferAttribute(geo.idx, 1));
  g.computeBoundingSphere();
  o.mesh = new THREE.Mesh(g, vp.materials.addon);
  o.mesh.castShadow = true;
  o.geo = geo;
  vp.root.add(o.mesh);
}

function updateMarker(o) {
  if (!o.point) return;
  if (!o.marker) {
    o.marker = new THREE.Mesh(new THREE.SphereGeometry(1, 16, 12), new THREE.MeshBasicMaterial({ color: 0xc9a13b, depthTest: false, transparent: true, opacity: 0.9 }));
    o.marker.renderOrder = 5;
    vp.root.add(o.marker);
  }
  o.marker.position.fromArray(o.point);
  o.marker.scale.setScalar(S.model.diag * 0.007);
}

// ------------------------------------------------------------ generation

const allSymbols = () => S.objects.filter((o) => o.type === 'symbol');
const fillNow = (o) => o.type === 'line' ? autoFillLine(o.filled.preset, { b: o.filled.b }, o.filled.limit, o.filled.seed) : autoFillRegion(S.model, o, o.filled.preset, { b: o.filled.b }, vp.upLocal(), allSymbols(), o.filled.seed);
const newFill = () => ({ preset: S.preset, b: S.autoBold, limit: S.limit, seed: Math.floor(Math.random() * 2 ** 31) });

// Letters go round symbols, so they are laid out again whenever a symbol changes.
let symbolState = '';
const baseIds = new WeakMap();
let baseSerial = 0;
function symbolsNow() {
  return allSymbols().map((o) => {
    if (!baseIds.has(o.base)) baseIds.set(o.base, ++baseSerial);
    return [baseIds.get(o.base), ...o.mesh.position.toArray(), ...o.mesh.quaternion.toArray(), ...o.mesh.scale.toArray(), o.bendX, o.bendY, o.warped].join();
  }).join('|');
}
function followSymbols() {
  const now = S.model ? symbolsNow() : '';
  if (now === symbolState) return;
  symbolState = now;
  for (const o of S.objects) if (isLettering(o) && o.settings.avoid) changed(o);
  damageFollows();
}

function generate(o) {
  if (o.type === 'region' && !o.chars.length) o.filled = newFill();
  let res;
  if (o.type === 'line') {
    const f = o.filled;
    const fill = f && o.point ? (limit, k) => autoFillLine(f.preset, { b: f.b }, Math.min(limit, f.limit), f.seed + k * 7919) : null;
    res = generateLine(S.model, o, vp.upLocal(), allSymbols(), fill);
    if (fill) { o.chars = res.chars; res.info.short = !!res.short; }
  } else {
    if (o.filled) o.chars = fillNow(o); // preset text always fills the whole region
    res = generateRegion(S.model, o, vp.upLocal(), allSymbols());
  }
  setObjectGeo(o, res.geo);
  o.info = res.info;
  o.stale = false;
  o.generated = true;
  refreshMaterials();
  damageFollows();
  vp.dirty();
}

function safeGenerate(o) {
  try { generate(o); } catch (err) { console.error(err); toast('Could not generate: ' + (err.message || err)); }
}

const regenTimers = new Map();
function changed(o) {
  // a setting or the text changed
  if (!isLettering(o)) return;
  if (o.generated && S.autoUpdate) {
    clearTimeout(regenTimers.get(o.id));
    regenTimers.set(o.id, setTimeout(() => {
      if (!S.objects.includes(o)) return;
      safeGenerate(o);
      updateInfo(o);
      refreshList();
    }, 180));
  } else if (o.generated) {
    o.stale = true;
    updateInfo(o);
    refreshList();
  }
}

function generateAll() {
  return busy('Generating letters…', () => {
    for (const o of S.objects) {
      if (o.type === 'region' && !S.model.countRegion(o.rid)) continue;
      if (isLettering(o)) generate(o);
    }
    refreshAll();
  });
}

function infoText(o) {
  if (o.type === 'region' && !S.model.countRegion(o.rid)) return 'Paint the area on the model first.';
  if (!o.generated || !o.info) return o.type === 'line' && !o.point ? 'Click on the model to place the point.' : 'Ready to fill.';
  const i = o.info;
  const lost = i.total - i.placed;
  if (o.type === 'line' && o.filled && !lost) {
    return !o.chars.length ? (i.short ? 'There is no room for a word here. Move the point or make the letters smaller.' : 'No word is that short. Raise the character limit.')
      : `${o.chars.length} characters${i.short ? ', there is no room for more here' : ''}${o.stale ? '. The settings have changed since.' : ''}`;
  }
  let t = lost > 0 ? `${i.placed} of ${i.total} letters placed, ${lost} did not fit` : `${i.placed} letters placed`;
  if (o.type === 'region' && i.lines.length) t += ` on ${i.lines.length} line${i.lines.length > 1 ? 's' : ''}`;
  if (o.stale) t += '. The settings have changed since.';
  return t;
}

function updateInfo(o) {
  const node = $('gen-info');
  if (node && o.id === S.sel) {
    node.textContent = infoText(o);
    node.classList.toggle('warn', !!(o.stale || (o.info && o.info.total > o.info.placed)));
  }
  const words = $('text-preview');
  if (words && o.id === S.sel) showPreview(words, o);
  if (o.id === S.sel) refreshFoot();
  const fit = $('editor-fit');
  if (fit && o.id === S.sel) renderEditorFit(fit, o);
}

// ------------------------------------------------------------ battle damage

// Letters and symbols the damage keeps clear of, or null.
function damageBlocker() {
  if (!S.damage.keepClear) return null;
  const sets = [];
  for (const o of S.objects) {
    if (isLettering(o) && o.geo) sets.push(o.geo.pos);
    if (o.type === 'symbol' && o.local) sets.push(symbolPositions(o));
  }
  return keepClearOf(sets, S.damage.gap);
}

let damageTimer = 0, damageBusy = false, damageAgain = false;
// Makes the damaged copy of the model again (or drops it when there is no damage).
async function rebuildDamage() {
  clearTimeout(damageTimer);
  if (!S.model) return;
  if (damageBusy) { damageAgain = true; return; }
  if (!hasDamage(S.damage)) {
    S.model.clearWorn();
    S.worn = null;
  } else {
    damageBusy = true;
    const model = S.model;
    await busy('Adding battle damage…', () => {
      const worn = buildWorn(model, S.damage, damageBlocker());
      if (model !== S.model) return;
      if (worn) {
        model.setWorn(worn);
        S.worn = { counts: worn.counts, area: worn.area, simplified: worn.simplified, tris: worn.idx.length / 3 };
      } else {
        model.clearWorn();
        S.worn = { counts: { scratches: 0, dents: 0, bullets: 0 }, area: surfaceArea(model), simplified: false, tris: model.T };
      }
    });
    damageBusy = false;
  }
  if (damageAgain) { damageAgain = false; return rebuildDamage(); }
  if (S.mode === 'damage') { refreshList(); refreshFoot(); }
  else refreshList();
  vp.dirty();
}

// A damage setting changed: build again once the typing stops.
function damageChanged() {
  clearTimeout(damageTimer);
  damageTimer = setTimeout(rebuildDamage, 250);
  refreshList();
}

// Letters or symbols moved: the damage keeps clear of them, so it follows.
function damageFollows() {
  if (!S.model || !hasDamage(S.damage) || !S.damage.keepClear) return;
  clearTimeout(damageTimer);
  damageTimer = setTimeout(rebuildDamage, 400);
}

const DAMAGE_NAMES = { scratches: ['Scratches', 'scratch', 'scratches'], dents: ['Dents', 'dent', 'dents'], bullets: ['Bullet hits', 'bullet hit', 'bullet hits'] };

function damageSummary() {
  const d = S.damage;
  if (!hasDamage(d)) return null;
  return DAMAGE_KINDS.filter((k) => d[k] > 0).map((k) => `${DAMAGE_NAMES[k][0]} ${round(d[k], 2)}`).join(' · ') + ' per cm²';
}

function damagePanel() {
  const d = S.damage, area = surfaceArea(S.model);
  const set = (k, again = false) => (v) => { d[k] = v; damageChanged(); if (again) refreshProps(); };
  const kind = (key, sizeKey, sizeLabel, more) => {
    const [title, one] = DAMAGE_NAMES[key], n = countOn(d[key], area);
    return section(title,
      num(`${title} per cm²`, d[key], set(key, true), { min: 0, max: 50, step: 0.5, title: `How many ${DAMAGE_NAMES[key][2]} on each cm² of the model` }),
      d[key] > 0 && note(`${n} on this model.`),
      d[key] > 0 && num(`${one[0].toUpperCase() + one.slice(1)} ${sizeLabel}`, d[sizeKey], set(sizeKey), { min: 0.2, max: 60, step: 0.1, unit: 'mm', title: more || 'The average. Some are larger, some smaller.' }));
  };
  return [
    section(null, note('Scratches, dents and bullet hits are carved into the model, spread evenly over its whole surface: so many per cm², so a large model gets more marks than a small one.')),
    kind('scratches', 'scratchSize', 'length', 'The average. Some are longer, some shorter.'),
    kind('dents', 'dentSize', 'width'),
    kind('bullets', 'bulletSize', 'width'),
    section('All damage',
      num('Depth', d.depth, set('depth'), { min: 0.05, max: 1, step: 0.01, unit: 'mm', title: 'How deep the marks go. Never more than 40% of the wall under a mark.' }),
      check('Keep clear of lettering and symbols', d.keepClear, (v) => { d.keepClear = v; damageChanged(); refreshProps(); }),
      d.keepClear && num('Gap', d.gap, set('gap'), { min: 0, step: 0.1, unit: 'mm', title: 'Space left between a mark and the letters or symbols' }),
      note('Letters and symbols are not damaged themselves.')),
  ];
}

// ------------------------------------------------------------ selection / modes

function select(o) {
  S.sel = o ? o.id : null;
  S.editor = false;
  if (o) S.mode = o.type === 'symbol' ? 'symbol' : 'lettering';
  if (!o || o.type === 'symbol') S.tool = null;
  else if (o.type === 'line') S.tool = o.point ? null : 'point';
  else if (S.tool === 'point') S.tool = null;
  S.placing = null;
  S.swapping = false;
  refreshAll();
}

function setMode(mode) {
  if (!S.model) return;
  S.mode = mode;
  const o = selected();
  if (o && ((mode === 'symbol') !== (o.type === 'symbol') || mode === 'object' || mode === 'damage')) S.sel = null;
  S.tool = null;
  S.placing = null;
  S.swapping = false;
  S.editor = false;
  if (mode !== 'object') { S.objTool = 'rotate'; }
  refreshAll();
}

function refreshAll() {
  if (!S.model) return;
  if (!(S.mode === 'object' && S.objTool === 'lay' && !S.facet)) hideHull();
  else showHull();
  refreshColours();
  refreshMaterials();
  refreshGizmo();
  refreshList();
  refreshProps();
  refreshHint();
  brushCursor.visible = false;
  vp.dirty();
}

function colourOf(rid) {
  if (S.mode !== 'lettering') return null;
  const o = selected();
  return o && o.rid === rid ? SEL_COLOUR : OTHER_COLOUR;
}

function refreshColours(tris = null) {
  S.model.recolor(colourOf, tris);
  vp.dirty();
}

function refreshMaterials() {
  for (const o of S.objects) {
    if (o.marker) o.marker.visible = S.mode === 'lettering';
    if (!o.mesh) continue;
    const sel = o.id === S.sel;
    const look = sel ? 'selected' : o.type === 'symbol' && S.mode === 'symbol' ? 'hint' : 'addon';
    o.mesh.material = vp.materials[o.type === 'symbol' ? look + 'Smooth' : look];
  }
}

function refreshGizmo() {
  const g = vp.gizmo;
  const o = selected();
  if (S.mode === 'symbol' && o && o.type === 'symbol' && !S.placing && S.symTool !== 'drag') {
    g.attach(o.mesh);
    g.setMode(S.symTool);
    g.setSpace('local');
  } else if (S.mode === 'object' && S.objTool === 'rotate') {
    g.attach(vp.root);
    g.setMode('rotate');
    g.setSpace('world');
  } else g.detach();
  syncSymbolHandles();
  vp.dirty();
}

vp.gizmo.addEventListener('dragging-changed', (e) => {
  if (e.value) { symDrag.show(null); return; }
  const o = selected();
  if (vp.gizmo.object === vp.root) {
    vp.recenter(S.model);
  } else if (o && o.type === 'symbol') {
    if (S.symTool === 'scale' && S.uniform) {
      // keep proportions: follow whichever axis moved the most
      const s = o.mesh.scale, p = o._scale0 || s;
      const r = [s.x / p.x, s.y / p.y, s.z / p.z].sort((a, b) => Math.abs(Math.log(b)) - Math.abs(Math.log(a)))[0];
      s.set(p.x * r, p.y * r, p.z * r);
    }
    rebuildSymbol(o, S.model);
  }
  syncSymbolHandles();
  refreshProps();
  vp.dirty();
});
vp.gizmo.addEventListener('mouseDown', () => {
  const o = selected();
  if (o && o.type === 'symbol') o._scale0 = o.mesh.scale.clone();
});

function refreshHint() {
  const o = selected();
  let t = '';
  if (S.mode === 'lettering') {
    if (o && o.type === 'region') {
      t = S.tool === 'brush' ? 'Drag on the model to paint the region. Shift = erase. Alt-drag or drag empty space to orbit.'
        : S.tool === 'bucket' ? 'Click a face to flood-fill connected flat faces. Shift = erase.'
          : S.tool === 'lasso' ? 'Drag a loop around the area to fill. Shift = erase. Alt-drag to orbit.'
            : o.generated ? 'Pick a paint tool to change the area. The letters follow.' : 'Pick a paint tool, or press Fill region to add the letters.';
    } else if (o && o.type === 'line') t = S.tool === 'point' ? 'Click on the model to set where the text line goes.' : 'Edit the text and its settings on the right.';
    else t = 'Add a region or a text line, or click an existing one. Esc steps back.';
  } else if (S.mode === 'symbol') {
    t = S.placing ? 'Click on the model to place the symbol. Hold Alt to stop snapping to the middle lines.' : o ? (S.symTool === 'drag' ? 'Drag the symbol over the model. Pull the gold corner to size and turn it. Esc deselects.' : 'Drag the arrows, wheels or handles, or type exact values. Esc deselects.') : 'Choose a symbol to add, or click a highlighted symbol to select it.';
  } else if (S.mode === 'damage') {
    t = hasDamage(S.damage) ? 'Change the amounts and sizes on the right. Shuffle the damage for another scatter.' : 'Set how many scratches, dents and bullet hits go on each cm² of the model.';
  } else t = S.objTool === 'lay' ? 'Click a face to lay it on the ground.' : 'Drag a wheel to rotate the model, or type exact angles.';
  $('hint').textContent = t;
}

// ------------------------------------------------------------ left list

const ICONS = {
  region: '<svg viewBox="0 0 18 18" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-width="1.6" d="M2.5 2.500h13v13h-13zM5 6.500h8M5 9h8M5 11.500h5"/></svg>',
  line: '<svg viewBox="0 0 18 18" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-width="1.8" d="M4 7V4.500h10V7M9 4.500v9M7 13.500h4"/></svg>',
  symbol: '<svg viewBox="0 0 18 18" aria-hidden="true"><path fill="currentColor" d="M9 2l7 7-7 7-7-7z"/></svg>',
  damage: '<svg viewBox="0 0 18 18" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-width="1.6" d="M3 4.500l5 3.500M4.500 11l7-6.500M10 13.500l4.500-2"/><circle cx="12.500" cy="12.500" r="1.700" fill="currentColor"/></svg>',
};

// The scene, in the same parts as the modes: each heading switches to its mode.
function refreshList() {
  const item = (o) => el('div', {
    class: 'item' + (o.id === S.sel ? ' on' : ''), role: 'button', tabIndex: 0,
    onclick: () => select(o),
    onkeydown: (e) => { if (e.key === 'Enter' && e.target === e.currentTarget) select(o); },
    ondblclick: () => { const n = prompt('Name', o.name); if (n) { o.name = n; refreshAll(); } },
    title: 'Click to select, double-click to rename',
  },
  el('span', { class: 'ico', html: (o.type === 'symbol' && symbolSvg(o.shape)) || ICONS[o.type] }),
  el('span', { class: 'name' }, o.name),
  o.stale && el('span', { class: 'stale', title: 'The letters do not match the settings yet' }, 'outdated'),
  el('button', { type: 'button', class: 'x', title: 'Delete', 'aria-label': 'Delete ' + o.name, onclick: (e) => { e.stopPropagation(); removeObject(o); } }, '×'));
  const group = (mode, title, adds, list, empty) => el('section', { class: 'group' + (S.mode === mode ? ' on' : '') },
    el('button', { type: 'button', class: 'mode', 'data-mode': mode, 'aria-pressed': String(S.mode === mode), onclick: () => setMode(mode) }, title),
    adds && el('div', { class: 'adds' }, ...adds),
    ...list, !list.length && empty && el('div', { class: 'empty' }, empty));
  const add = (text, title, fn) => el('button', { type: 'button', class: 'mini', title, onclick: fn }, text);
  $('scene-list').replaceChildren(
    group('object', 'Model', null, [el('div', { class: 'item', onclick: () => setMode('object'), title: 'Turn the model or lay it on a face' },
      el('span', { class: 'ico', html: '<svg viewBox="0 0 18 18" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-width="1.6" d="M2.500 14.500C2.500 7 5 2.500 9 2.500s6.500 4.500 6.500 12zM2.500 12h13"/></svg>' }), el('span', { class: 'name' }, S.name.replace(/_/g, ' ')))]),
    group('lettering', 'Lettering', [add('+ Region', 'Paint an area to fill with lines of letters', () => addRegion()), add('+ Text line', 'A line of words on a point, up to a number of characters', () => addLine())], S.objects.filter(isLettering).map(item), 'Nothing yet. Add a region to paint one.'),
    group('symbol', 'Symbols', [add('+ Symbol', 'Choose a symbol to add', () => { S.sel = null; setMode('symbol'); })], allSymbols().map(item), 'Nothing yet.'),
    group('damage', 'Battle damage', null, damageSummary() ? [el('div', { class: 'item', onclick: () => setMode('damage'), title: 'Scratches, dents and bullet hits' },
      el('span', { class: 'ico', html: ICONS.damage }), el('span', { class: 'name' }, damageSummary()))] : [], 'No damage yet.'));
}

// ------------------------------------------------------------ silver arm

// Litany words for the engraving on the silver, without the longest ones.
for (const [i, node] of document.querySelectorAll('.litany').entries()) {
  const words = LITANY.filter((w) => w.length < 11);
  node.textContent = Array.from({ length: 160 }, (_, k) => words[(k * 11 + i * 5 + Math.floor(k / words.length) * 3) % words.length]).join(' ');
}

// ------------------------------------------------------------ right panel

function refreshProps() {
  const o = selected();
  let title = 'Options', body;
  if (S.editor && isLettering(o)) { title = o.name; body = editorPanel(o); }
  else if (S.mode === 'lettering') {
    if (o && o.type === 'region') { title = o.name; body = regionPanel(o); }
    else if (o && o.type === 'line') { title = o.name; body = linePanel(o); }
    else { title = 'Lettering'; body = letteringHome(); }
  } else if (S.mode === 'symbol') {
    if (o && o.type === 'symbol') { title = o.name; body = symbolPanel(o); }
    else { title = 'Symbols'; body = symbolHome(); }
  } else if (S.mode === 'damage') { title = 'Battle damage'; body = damagePanel(); }
  else { title = 'Main object'; body = objectPanel(); }
  $('props-title').textContent = title;
  $('props').replaceChildren(...body.flat().filter(Boolean));
  refreshFoot();
}

// The one thing to do next stays in reach under the options.
function refreshFoot() {
  const o = selected();
  let kids = [];
  if (S.mode === 'lettering' && isLettering(o)) {
    const run = () => { safeGenerate(o); refreshList(); updateInfo(o); };
    const over = !!(o.stale || (o.info && o.info.total > o.info.placed));
    kids = [
      el('p', { class: 'info' + (over ? ' warn' : ''), id: 'gen-info' }, infoText(o)),
      o.type === 'region' && !o.generated && S.model.countRegion(o.rid) > 0 && button(o.chars.length ? 'Generate letters' : 'Fill region', run, 'wide primary'),
      o.type === 'line' && !o.generated && o.point && button('Generate letters', run, 'wide primary'),
      o.generated && o.stale && button('Update letters', run, 'wide primary'),
      o.generated && !o.stale && o.filled && !S.editor && button('Shuffle the words', () => { o.filled = newFill(); run(); }, 'wide', 'Picks other words from the preset'),
    ];
  } else if (S.mode === 'lettering' && S.objects.some(isLettering)) kids = [button('Generate all', () => generateAll(), 'wide', 'Lays out every region and text line again')];
  else if (S.mode === 'damage' && hasDamage(S.damage)) {
    const w = S.worn, c = w && w.counts;
    const text = c ? DAMAGE_KINDS.filter((k) => S.damage[k] > 0).map((k) => `${c[k]} ${DAMAGE_NAMES[k][c[k] === 1 ? 1 : 2]}`).join(', ') + ` on ${round(w.area / 100, 1)} cm²` : 'Adding the damage…';
    kids = [
      el('p', { class: 'info' + (w && w.simplified ? ' warn' : '') }, text, w && w.simplified ? '. So many marks that they were made coarser.' : ''),
      el('div', { class: 'btnrow' },
        button('Shuffle the damage', () => { S.damage.seed++; rebuildDamage(); }, '', 'Scatter the same marks differently'),
        button('Repair it', () => { for (const k of DAMAGE_KINDS) S.damage[k] = 0; rebuildDamage(); refreshAll(); }, '', 'Remove all damage')),
    ];
  }
  $('props-foot').replaceChildren(...kids.filter(Boolean));
}

function letteringHome() {
  return [
    section(null,
      button('Add a region', () => addRegion(), 'wide primary'),
      note('Paint an area on the model. It fills up with lines of letters.'),
      button('Add a text line', () => addLine(), 'wide'),
      note('Click a point and it fills with words, up to a character limit you set.')),
    section(null, autoUpdateRow()),
  ];
}

const autoUpdateRow = () => check('Update letters while editing', S.autoUpdate, (v) => { S.autoUpdate = v; });

function fontRows(o) {
  const s = o.settings;
  return [
    selectBox('Font', Array.from(families.keys()), s.font, (v) => { s.font = v; changed(o); }),
    el('div', { class: 'btnrow' },
      button('Upload font…', async () => {
        const files = await pickFile('.ttf,.otf,.woff', true);
        let fam = null;
        for (const f of files) {
          try { fam = addCustomFont(await f.arrayBuffer()); } catch (err) { toast(`${f.name}: not a readable font`); }
        }
        if (fam) { s.font = fam.name; changed(o); refreshProps(); }
      }, '', 'Load a .ttf, .otf or .woff. Bold and italic files of the same family are grouped.'),
      button('Rockwell from this PC', () => loadLocalRockwell(o), '', 'Uses the Rockwell font installed on this computer (Chrome / Edge)')),
  ];
}

async function loadLocalRockwell(o) {
  if (!('queryLocalFonts' in window)) {
    toast('This browser cannot read installed fonts. Use "Upload font" and pick ROCK.TTF from C:\\Windows\\Fonts.', 8000);
    return;
  }
  try {
    const found = (await window.queryLocalFonts()).filter((f) => f.family === 'Rockwell');
    if (!found.length) { toast('Rockwell is not installed on this computer.'); return; }
    for (const f of found) {
      const st = f.style.toLowerCase();
      const key = st.includes('bold') && st.includes('italic') ? 'bi' : st.includes('bold') ? 'b' : st.includes('italic') ? 'i' : 'r';
      addCustomFont(await (await f.blob()).arrayBuffer(), 'Rockwell', key);
    }
    o.settings.font = 'Rockwell';
    changed(o);
    refreshProps();
  } catch (err) {
    toast('Could not read installed fonts: ' + err.message);
  }
}

function letterRows(o) {
  const s = o.settings;
  const set = (k) => (v) => { s[k] = v; changed(o); };
  return [
    num('Letter size', s.size, set('size'), { min: 0.05, unit: 'mm', title: 'Height of a capital letter' }),
    num('Letter spacing', s.charSpace, set('charSpace'), { unit: 'mm', step: 0.01 }),
    num('Line spacing', s.lineSpace, set('lineSpace'), { unit: 'mm', step: 0.01 }),
    num('Extends out', s.out, set('out'), { min: 0, unit: 'mm', step: 0.01, title: 'How far the letters stand out from the surface' }),
    num('Extends in', s.embed, set('embed'), { min: 0, unit: 'mm', step: 0.01, title: 'How far the letters reach into the model' }),
  ];
}

function showPreview(node, o) {
  const text = charsToString(o.chars).replace(/\n/g, ' ⏎ ');
  node.textContent = text || 'No text yet';
  node.classList.toggle('none', !text);
}

function textRows(o) {
  const open = () => { S.editor = true; refreshProps(); };
  const preview = el('button', { type: 'button', class: 'preview', id: 'text-preview', title: 'Edit the text', onclick: open });
  showPreview(preview, o);
  return [preview, button('Edit text', open, 'wide', 'Type the text and set bold, italic or strike-through')];
}

function avoidRows(o) {
  const s = o.settings;
  return [
    check('Go round symbols', s.avoid, (v) => { s.avoid = v; changed(o); refreshProps(); }, 'Letters leave the space under a symbol free'),
    s.avoid && num('Gap to symbols', s.mSymbol, (v) => { s.mSymbol = v; changed(o); }, { min: 0, unit: 'mm', step: 0.01 }),
  ];
}

// Which words an item is filled with, and for a text line how many characters.
function wordRows(o) {
  const typed = o.chars.length > 0 && !o.filled;
  const fill = (key, v) => {
    S[key] = v;
    if (!o.filled) return;
    Object.assign(o.filled, { preset: S.preset, b: S.autoBold, limit: S.limit });
    if (o.generated) { changed(o); return; }
    if (o.type === 'line') o.chars = fillNow(o); // show the words before the point is placed
    updateInfo(o);
  };
  if (o.filled) { S.preset = o.filled.preset; S.autoBold = o.filled.b; S.limit = o.filled.limit || S.limit; }
  return [
    o.type === 'line' && !typed && num('Character limit', S.limit, (v) => fill('limit', Math.round(v)), { min: 2, max: 500, step: 1, digits: 0, title: 'The line is filled with words up to this many characters, counting dots and spaces' }),
    selectBox('Words', PRESETS.map((p) => ({ value: p.id, label: p.name })), S.preset, (v) => fill('preset', v)),
    check('Bold', S.autoBold, (v) => fill('autoBold', v)),
    ...textRows(o),
    typed && button('Replace with preset words', () => {
      if (o.type === 'region' && !S.model.countRegion(o.rid)) { toast('Paint the region first.'); return; }
      o.filled = newFill();
      if (o.type === 'line' && !o.point) o.chars = fillNow(o); else safeGenerate(o);
      refreshList();
      refreshProps();
    }, 'wide', o.type === 'line' ? 'Fills the line with preset words, up to the character limit' : 'Fills the region with as many preset words as fit'),
  ];
}

function regionPanel(o) {
  const s = o.settings;
  const set = (k) => (v) => { s[k] = v; changed(o); };
  const setTool = (t) => { S.tool = t; refreshProps(); refreshHint(); brushCursor.visible = false; vp.dirty(); };
  return [
    section('Area',
      toolbar([{ id: 'brush', label: 'Brush' }, { id: 'bucket', label: 'Bucket' }, { id: 'lasso', label: 'Lasso' }], S.tool, setTool),
      S.tool === 'brush' && toolbar([
        { id: 'round', label: '●', title: 'Round brush', sticky: true }, { id: 'square', label: '■', title: 'Square brush', sticky: true },
        { id: 'triangle', label: '▲', title: 'Triangular brush', sticky: true }, { id: 'single', label: '·', title: 'Single face', sticky: true },
      ], S.brush.shape, (v) => { S.brush.shape = v; refreshProps(); }),
      S.tool === 'brush' && S.brush.shape !== 'single' && num('Brush size', S.brush.size, (v) => { S.brush.size = v; }, { min: 0.01, unit: 'mm' }),
      S.tool === 'bucket' && num('Max edge angle', S.bucket.edge, (v) => { S.bucket.edge = v; }, { min: 0, max: 180, step: 1, unit: '°', title: 'Largest bend allowed between two neighbouring faces' }),
      S.tool === 'bucket' && num('Max curve', S.bucket.total, (v) => { S.bucket.total = v; }, { min: 0, max: 180, step: 1, unit: '°', title: 'Largest turn away from the face you click' }),
      S.tool && check('Erase instead of paint', S.brush.erase, (v) => { S.brush.erase = v; }),
      button('Clear area', () => {
        const tris = [];
        for (let t = 0; t < S.model.T; t++) if (S.model.triRegion[t] === o.rid) tris.push(t);
        S.model.assign(tris, 0);
        refreshColours();
        if (o.generated) safeGenerate(o);
        updateInfo(o);
      }, 'wide')),
    section('Text',
      ...wordRows(o)),
    fold('Letters', true, ...fontRows(o), ...letterRows(o)),
    fold('Layout', false,
      selectBox('Align', [{ value: 'justify', label: 'Fill the line' }, { value: 'left', label: 'Left' }, { value: 'center', label: 'Centre' }, { value: 'right', label: 'Right' }], s.align, set('align')),
      num('Rotation', s.angle, set('angle'), { step: 1, unit: '°', title: 'Turns the lines of text on the surface' }),
      check('Keep lines level', s.level, set('level'), 'Keeps the lines of text level and wraps them around the model instead of letting them bend with the surface'),
      check('Break words at the edge', s.breakWords, set('breakWords'))),
    fold('Spacing', false,
      ...avoidRows(o),
      num('Gap at the sides', s.mSide, set('mSide'), { min: 0, unit: 'mm', step: 0.01 }),
      num('Gap at the top', s.mTop, set('mTop'), { min: 0, unit: 'mm', step: 0.01 }),
      num('Gap at the bottom', s.mBottom, set('mBottom'), { min: 0, unit: 'mm', step: 0.01 }),
      num('Mesh detail', s.detail, set('detail'), { min: 0, unit: 'mm', step: 0.01, title: 'Largest triangle edge in the letters. 0 = automatic.' }),
      autoUpdateRow()),
    section(null, button('Delete region', () => removeObject(o), 'wide danger')),
  ];
}

function linePanel(o) {
  const s = o.settings;
  const set = (k) => (v) => { s[k] = v; changed(o); };
  return [
    section('Point on the model',
      toolbar([{ id: 'point', label: o.point ? 'Move the point' : 'Place the point' }], S.tool, (t) => { S.tool = t; refreshProps(); refreshHint(); }),
      note(o.point ? 'The text is anchored at the gold dot.' : 'Click on the model to place the text.')),
    section('Text', ...wordRows(o)),
    fold('Letters', true, ...fontRows(o), ...letterRows(o)),
    fold('Layout', false,
      selectBox('Align', [{ value: 'left', label: 'Starts at the point' }, { value: 'center', label: 'Centred on the point' }, { value: 'right', label: 'Ends at the point' }], s.align, set('align')),
      num('Rotation', s.angle, set('angle'), { step: 1, unit: '°' }),
      check('Keep lines level', s.level, set('level'), 'Keeps the lines of text level and wraps them around the model instead of letting them bend with the surface')),
    fold('Spacing', false,
      ...avoidRows(o),
      num('Mesh detail', s.detail, set('detail'), { min: 0, unit: 'mm', step: 0.01, title: 'Largest triangle edge in the letters. 0 = automatic.' }),
      autoUpdateRow()),
    section(null, button('Delete text line', () => removeObject(o), 'wide danger')),
  ];
}

function renderEditorFit(node, o) {
  const i = o.info;
  if (!o.generated || !i) { node.replaceChildren(note('Generate the letters to see how the text fits.')); return; }
  const over = i.total - i.placed;
  node.replaceChildren(...[
    el('p', { class: 'info' + (over > 0 ? ' warn' : '') }, o.type === 'region'
      ? `${i.placed} of ${i.total} characters fit (room for about ${i.capacity}).${over > 0 ? ` The last ${over} are left out.` : ''}`
      : `${i.placed} of ${i.total} characters placed.`),
    o.type === 'region' && i.lines.length ? el('div', { class: 'lines' }, ...i.lines.map((l) => el('div', {}, l))) : null,
  ].filter(Boolean));
}

function editorPanel(o) {
  const box = el('div', { class: 'editor', contentEditable: 'true', spellcheck: false, html: charsToHtml(o.chars) });
  const sync = () => {
    o.chars = htmlToChars(box);
    o.filled = null; // typed text is left as it is
    if (!o.generated && (o.type === 'line' ? o.point : S.model.countRegion(o.rid))) { safeGenerate(o); updateInfo(o); refreshList(); }
    else changed(o);
  };
  box.addEventListener('input', sync);
  box.addEventListener('keydown', (e) => { if (e.key !== 'Escape') e.stopPropagation(); });
  box.addEventListener('paste', (e) => {
    e.preventDefault();
    document.execCommand('insertText', false, (e.clipboardData || window.clipboardData).getData('text/plain'));
  });
  const fmt = (label, cmd, title, cls) => el('button', {
    type: 'button', class: 'tool ' + cls, title, onmousedown: (e) => e.preventDefault(),
    onclick: () => { box.focus(); document.execCommand(cmd); sync(); },
  }, label);
  const fit = el('div', { id: 'editor-fit' });
  renderEditorFit(fit, o);
  setTimeout(() => box.focus(), 0);
  return [
    section(null, button('Back', () => { S.editor = false; refreshProps(); }, 'wide')),
    section('Text',
      el('div', { class: 'tools' },
        fmt('B', 'bold', 'Bold (Ctrl+B)', 'f-b'), fmt('I', 'italic', 'Italic (Ctrl+I)', 'f-i'), fmt('S', 'strikeThrough', 'Strike-through', 'f-s'),
        el('button', { type: 'button', class: 'tool', title: 'Insert a bullet separator', onmousedown: (e) => e.preventDefault(), onclick: () => { box.focus(); document.execCommand('insertText', false, '•'); } }, '•')),
      box,
      note('Select text and press B, I or S to style only that part. Use • between words. Enter starts a new line.')),
    section(o.type === 'region' ? 'How it fits the region' : 'Result', fit),
  ];
}

const symbolIcon = (shape) => { const svg = symbolSvg(shape); return svg && el('span', { class: 'symico', html: svg }); };

// Every symbol there is, by group. onpick gets { shape, name, base, flat }.
function symbolPicker(current, onpick) {
  const tile = (shape) => el('button', {
    type: 'button', class: 'symtile' + (shape === current ? ' on' : ''), title: symbolName(shape), 'aria-pressed': String(shape === current),
    onclick: () => onpick({ shape, base: symbolBase(shape), flat: true }),
  }, symbolIcon(shape), el('span', { class: 'cap' }, symbolName(shape)));
  const lib = symbolLibrary();
  const link = (href, text) => el('a', { href, target: '_blank', rel: 'noreferrer' }, text);
  return [
    ...(lib ? lib.groups.map((g) => section(g.name, el('div', { class: 'symgrid' }, ...g.symbols.map((s) => tile(s.id))))) : [section(null, note('Loading symbols…'))]),
    section('Plain shapes', el('div', { class: 'symgrid' }, ...BUILTIN_SYMBOLS.map(tile))),
    section('Your own',
      button('Upload your own…', async () => {
        const file = await pickFile('.stl,.3mf,.svg');
        if (!file) return;
        await busy('Reading symbol…', async () => {
          const ext = file.name.split('.').pop().toLowerCase();
          let base;
          if (ext === 'svg') base = baseFromSvg(await file.text());
          else if (ext === 'stl') base = baseFromSoup(parseSTL(await file.arrayBuffer()));
          else base = baseFromSoup(read3MF(await file.arrayBuffer()).soup);
          onpick({ shape: 'custom', base, flat: ext === 'svg', name: file.name.replace(/\.[^.]+$/, '') });
        });
      }, 'wide', 'STL or 3MF (flat side down, Z up) or an SVG outline')),
    el('p', { class: 'note credits' }, 'Symbols adapted from ', link('https://github.com/Certseeds/wh40k-icon', 'wh40k-icon'), ' (', link('https://creativecommons.org/licenses/by-nc-sa/4.0/', 'CC BY-NC-SA 4.0'),
      ', so not for selling prints) and ', link('https://game-icons.net', 'game-icons.net'), ' (', link('https://creativecommons.org/licenses/by/3.0/', 'CC BY 3.0'), '). The badges belong to Games Workshop.'),
  ];
}

function symbolHome() {
  const armed = S.placing && S.placing.shape;
  return [
    section(null, note(S.placing ? 'Now click on the model where the symbol should go. Esc cancels.' : S.objects.some((o) => o.type === 'symbol')
      ? 'Pick a symbol to add, or click one on the model to change it.' : 'Pick a symbol, then click on the model. It follows the surface, pointing up.')),
    ...symbolPicker(armed, (def) => { S.placing = def.shape === armed && armed !== 'custom' ? null : def; refreshAll(); }),
  ];
}

function symbolPanel(o) {
  if (S.swapping) {
    return [
      section(null, button('Back', () => { S.swapping = false; refreshProps(); }, 'wide'), note('The new symbol keeps the place, size and turn of the old one.')),
      ...symbolPicker(o.shape, (def) => { swapSymbol(o, def); S.swapping = false; refreshAll(); }),
    ];
  }
  const m = o.mesh, up = vp.upLocal();
  const rebuild = () => { rebuildSymbol(o, S.model); syncSymbolHandles(); vp.dirty(); };
  const update = () => { rebuild(); refreshProps(); };
  const deg = (r) => round(r * 180 / Math.PI, 2);
  const small = symbolLibrary() && symbolLibrary().groups.some((g) => g.symbols.some((s) => s.id === o.shape)) && symbolSize(o) < LIBRARY_MIN;
  return [
    section('Symbol',
      el('div', { class: 'btnrow' },
        button('Swap', () => { S.swapping = true; refreshProps(); }, '', 'Choose other artwork and keep the place, size and turn'),
        button('Duplicate', () => duplicateSymbol(o)),
        button('Mirror', () => { o.base = mirrorBase(o.base); rebuild(); }, '', 'Swap left and right')),
      el('div', { class: 'btnrow' },
        button('Centre', () => { symDrag.centre(o); update(); }, '', 'Put it in the middle of the side it is on'),
        button('Straighten', () => { setSymbolTurn(o, up, 0); update(); }, '', 'Point it straight up again'))),
    section('Placement',
      num('Size', symbolSize(o), (v) => {
        const k = v / symbolSize(o);
        m.scale.set(m.scale.x * k, m.scale.y * k, o.flat ? m.scale.z : m.scale.z * k);
        update();
      }, { min: 0.1, unit: 'mm', title: 'Longest side' }),
      small && el('p', { class: 'info warn' }, `Below ${LIBRARY_MIN} mm the finest lines of this symbol may not print.`),
      num('Turn', symbolTurn(o, up), (v) => { setSymbolTurn(o, up, v); update(); }, { step: 1, unit: '°', title: 'Clockwise, away from pointing up' }),
      num('Extends out', o.ext[2] * m.scale.z, (v) => { m.scale.z = v / o.ext[2]; update(); }, { min: 0.01, unit: 'mm', step: 0.01, title: 'How far the symbol stands out from the surface' }),
      num('Extends in', o.embed, (v) => { o.embed = v; rebuild(); }, { min: 0, unit: 'mm', step: 0.01, title: 'How far the base reaches into the model' })),
    section('Tool',
      toolbar([{ id: 'drag', label: 'Drag', title: 'Drag it over the surface; pull the corner to size and turn it', sticky: true }, { id: 'translate', label: 'Move', sticky: true }, { id: 'rotate', label: 'Rotate', sticky: true }, { id: 'scale', label: 'Scale', sticky: true }], S.symTool, (t) => { S.symTool = t; refreshGizmo(); refreshProps(); refreshHint(); }),
      S.symTool === 'drag' && note('Drag the symbol to slide it over the model. Pull its gold corner to size and turn it. It settles on the blue middle lines and on every 45°; hold Alt to stop that.'),
      S.symTool !== 'drag' && xyz('Position', m.position.toArray(), (v) => { m.position.fromArray(v); rebuild(); }, { unit: 'mm' }),
      S.symTool !== 'drag' && xyz('Rotation', [deg(m.rotation.x), deg(m.rotation.y), deg(m.rotation.z)], (v) => { m.rotation.set(v[0] * Math.PI / 180, v[1] * Math.PI / 180, v[2] * Math.PI / 180); rebuild(); }, { unit: '°', step: 1 }),
      S.symTool !== 'drag' && xyz('Size', [m.scale.x * o.ext[0], m.scale.y * o.ext[1], m.scale.z * o.ext[2]], (v, i) => {
        const want = ['x', 'y', 'z'].map((a, k) => Math.max(1e-4, v[k]) / o.ext[k]);
        if (S.uniform) {
          const r = want[i] / m.scale.getComponent(i);
          m.scale.multiplyScalar(r);
        } else m.scale.fromArray(want);
        update();
      }, { unit: 'mm', min: 0.001 }),
      S.symTool !== 'drag' && check('Keep proportions', S.uniform, (v) => { S.uniform = v; })),
    fold('Fit to the surface', true,
      check('Warp to the surface', o.warped, (v) => { o.warped = v; rebuild(); }, 'Bends the symbol so it follows the model underneath it'),
      button('Snap onto the surface', () => { symDrag.settle(o); update(); }, 'wide', 'Moves the symbol to the nearest point on the model and lays it flat')),
    fold('Bend by hand', false,
      num('Bend across', o.bendX, (v) => { o.bendX = v; rebuild(); }, { step: 1, min: -350, max: 350, unit: '°', title: 'Curls the symbol left-to-right. Negative bends the other way.' }),
      num('Bend up-down', o.bendY, (v) => { o.bendY = v; rebuild(); }, { step: 1, min: -350, max: 350, unit: '°' }),
      note('Use these when you want a curve the surface does not give you.')),
    section(null, button('Delete symbol', () => removeObject(o), 'wide danger')),
  ];
}

function objectPanel() {
  const root = vp.root;
  const deg = (r) => round(r * 180 / Math.PI, 2);
  const turn = (axis) => button('+90° ' + axis.toUpperCase(), () => {
    const v = new THREE.Vector3(axis === 'x' ? 1 : 0, axis === 'y' ? 1 : 0, axis === 'z' ? 1 : 0);
    root.quaternion.premultiply(new THREE.Quaternion().setFromAxisAngle(v, Math.PI / 2));
    vp.recenter(S.model);
    refreshProps();
  });
  const size = S.model.geometry.boundingBox.getSize(new THREE.Vector3());
  return [
    section('Orientation',
      toolbar([{ id: 'rotate', label: 'Rotate', sticky: true }, { id: 'lay', label: 'Lay on face', sticky: true }], S.objTool, (t) => { S.objTool = t; refreshAll(); }),
      S.objTool === 'lay' && check('Triangular facet', S.facet, (v) => { S.facet = v; refreshAll(); }),
      S.objTool === 'lay' && note(S.facet ? 'Click any triangle of the model to put it on the ground.' : 'Click one of the pale patches to put that side on the ground.'),
      xyz('Rotation', [deg(root.rotation.x), deg(root.rotation.y), deg(root.rotation.z)], (v) => {
        root.rotation.set(v[0] * Math.PI / 180, v[1] * Math.PI / 180, v[2] * Math.PI / 180);
        vp.recenter(S.model);
      }, { unit: '°', step: 1 }),
      el('div', { class: 'btnrow' }, turn('x'), turn('y'), turn('z')),
      button('Reset orientation', () => { root.quaternion.identity(); vp.recenter(S.model); refreshProps(); }, 'wide'),
      note('The model always stays centred on the plate, resting on the ground.')),
    section('Model',
      el('p', { class: 'info' }, `${round(size.x, 1)} × ${round(size.y, 1)} × ${round(size.z, 1)} mm · ${S.model.T.toLocaleString()} triangles` + (S.model.worn ? ` (${(S.model.worn.idx.length / 3).toLocaleString()} with the battle damage)` : ''))),
  ];
}

// ------------------------------------------------------------ lay on face

let hullGroup = null, hullHover = null;

function showHull() {
  if (hullGroup) return;
  const m = S.model;
  const stride = Math.max(1, Math.floor(m.V / 4000));
  const pts = [];
  for (let v = 0; v < m.V; v += stride) pts.push(new THREE.Vector3(m.pos[v * 3], m.pos[v * 3 + 1], m.pos[v * 3 + 2]));
  let hull;
  try { hull = new ConvexHull().setFromPoints(pts); } catch (err) { return; }
  const groups = [];
  let total = 0;
  for (const face of hull.faces) {
    total += face.area;
    let g = groups.find((x) => x.normal.dot(face.normal) > 0.9995 && Math.abs(x.constant - face.constant) < m.diag * 2e-3);
    if (!g) { g = { normal: face.normal.clone(), constant: face.constant, area: 0, verts: [] }; groups.push(g); }
    g.area += face.area;
    let e = face.edge;
    do { const p = e.head().point; g.verts.push(p.x, p.y, p.z); e = e.next; } while (e !== face.edge);
  }
  hullGroup = new THREE.Group();
  groups.sort((a, b) => b.area - a.area);
  for (const g of groups.slice(0, 80)) {
    if (g.area < total * 0.004) break;
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(g.verts), 3));
    const mesh = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.32, side: THREE.DoubleSide, depthWrite: false }));
    mesh.position.copy(g.normal).multiplyScalar(m.diag * 0.004);
    mesh.userData.normal = g.normal;
    hullGroup.add(mesh);
  }
  vp.root.add(hullGroup);
}

function hideHull() {
  if (!hullGroup) return;
  vp.root.remove(hullGroup);
  hullGroup.traverse((c) => { if (c.geometry) { c.geometry.dispose(); c.material.dispose(); } });
  hullGroup = null;
  hullHover = null;
}

function layOn(normalLocal) {
  const world = normalLocal.clone().applyQuaternion(vp.root.quaternion).normalize();
  vp.root.quaternion.premultiply(new THREE.Quaternion().setFromUnitVectors(world, new THREE.Vector3(0, 0, -1)));
  vp.recenter(S.model);
  refreshProps();
}

// ------------------------------------------------------------ pointer tools

const brushCursor = new THREE.LineLoop(new THREE.BufferGeometry(), new THREE.LineBasicMaterial({ color: 0xffd9a0, depthTest: false, transparent: true }));
brushCursor.renderOrder = 10;
brushCursor.visible = false;
brushCursor.frustumCulled = false;
vp.scene.add(brushCursor);

function pickModel(ev) {
  const hit = vp.pick(ev, [S.model.mesh]);
  if (!hit) return null;
  return { tri: hit.faceIndex, world: hit.point, local: vp.root.worldToLocal(hit.point.clone()) };
}

// brush frame on the surface, in model space
function brushFrame(tri) {
  const n = S.model.normal(tri);
  const inv = vp.root.quaternion.clone().invert();
  const u = new THREE.Vector3().setFromMatrixColumn(vp.camera.matrixWorld, 0).applyQuaternion(inv);
  u.addScaledVector(n, -u.dot(n));
  if (u.lengthSq() < 1e-8) u.set(1, 0, 0).addScaledVector(n, -n.x);
  u.normalize();
  return { n, u, v: new THREE.Vector3().crossVectors(n, u) };
}

function updateBrushCursor(ev) {
  const o = selected();
  const show = S.mode === 'lettering' && o && o.type === 'region' && S.tool === 'brush';
  const hit = show ? pickModel(ev) : null;
  if (!hit) {
    if (brushCursor.visible) { brushCursor.visible = false; vp.dirty(); }
    return;
  }
  const { n, u, v } = brushFrame(hit.tri);
  const r = S.brush.shape === 'single' ? S.model.diag * 0.004 : S.brush.size / 2;
  const ring = [];
  if (S.brush.shape === 'square') ring.push([-r, -r], [r, -r], [r, r], [-r, r]);
  else if (S.brush.shape === 'triangle') ring.push([0, r], [-r * 0.866, -r / 2], [r * 0.866, -r / 2]);
  else for (let k = 0; k < 40; k++) ring.push([Math.cos(k / 40 * Math.PI * 2) * r, Math.sin(k / 40 * Math.PI * 2) * r]);
  const pts = ring.map(([a, b]) => vp.root.localToWorld(hit.local.clone().addScaledVector(u, a).addScaledVector(v, b).addScaledVector(n, S.model.diag * 0.002)));
  brushCursor.geometry.dispose();
  brushCursor.geometry = new THREE.BufferGeometry().setFromPoints(pts);
  brushCursor.visible = true;
  vp.dirty();
}

function applyPaint(tris, erase) {
  const o = selected();
  if (!o || o.type !== 'region' || !tris.length) return;
  const touched = erase ? S.model.assign(tris, 0, o.rid) : S.model.assign(tris, o.rid);
  if (!touched.size) return;
  for (const r of S.objects) if (r.type === 'region' && touched.has(r.rid) && r.generated) r.stale = true;
  S.model.recolor(colourOf, tris);
  vp.dirty();
}

function paintAt(ev, erase) {
  const hit = pickModel(ev);
  if (!hit) return;
  const { n, u, v } = brushFrame(hit.tri);
  applyPaint(S.model.brushTris(hit.tri, hit.local, S.brush.size / 2, S.brush.shape, u, v, n), erase);
}

function lassoTris(points) {
  const m = S.model;
  const rect = canvas.getBoundingClientRect();
  vp.root.updateMatrixWorld(true);
  vp.camera.updateMatrixWorld(true);
  const mvp = new THREE.Matrix4().multiplyMatrices(vp.camera.projectionMatrix, vp.camera.matrixWorldInverse).multiply(vp.root.matrixWorld);
  const cam = vp.root.worldToLocal(vp.camera.position.clone());
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const p of points) { x0 = Math.min(x0, p[0]); x1 = Math.max(x1, p[0]); y0 = Math.min(y0, p[1]); y1 = Math.max(y1, p[1]); }
  const inPoly = (x, y) => {
    let inside = false;
    for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
      const a = points[i], b = points[j];
      if ((a[1] > y) !== (b[1] > y) && x < (b[0] - a[0]) * (y - a[1]) / (b[1] - a[1]) + a[0]) inside = !inside;
    }
    return inside;
  };
  const out = [];
  const c = new THREE.Vector3(), p = new THREE.Vector3(), ray = new THREE.Ray();
  const eps = m.diag * 2e-3;
  for (let t = 0; t < m.T; t++) {
    m.centroid(t, c);
    if (m.faceN[t * 3] * (cam.x - c.x) + m.faceN[t * 3 + 1] * (cam.y - c.y) + m.faceN[t * 3 + 2] * (cam.z - c.z) <= 0) continue;
    p.copy(c).applyMatrix4(mvp);
    if (p.z < -1 || p.z > 1) continue;
    const sx = (p.x + 1) / 2 * rect.width, sy = (1 - p.y) / 2 * rect.height;
    if (sx < x0 || sx > x1 || sy < y0 || sy > y1 || !inPoly(sx, sy)) continue;
    const dist = cam.distanceTo(c);
    ray.origin.copy(cam);
    ray.direction.subVectors(c, cam).normalize();
    const hit = m.bvh.raycastFirst(ray, THREE.DoubleSide);
    if (hit && hit.faceIndex !== t && hit.distance < dist - eps) continue;
    out.push(t);
  }
  return out;
}

let down = null, stroke = null, lasso = null;
const lassoLine = $('lasso').firstElementChild;

app.addEventListener('pointerdown', (ev) => {
  if (ev.target !== canvas || !S.model) return;
  down = { x: ev.clientX, y: ev.clientY, button: ev.button, used: false };
  if (ev.button !== 0 || ev.altKey) return;
  if (vp.gizmo.object && vp.gizmo.axis) { down.used = true; return; }
  if (S.mode === 'symbol' && !S.placing && symDrag.down(ev)) {
    down.used = true;
    vp.orbit.enabled = false;
    return;
  }
  const o = selected();
  if (S.mode !== 'lettering' || !o || o.type !== 'region' || !S.tool) return;
  const erase = S.brush.erase !== ev.shiftKey;
  if (S.tool === 'lasso') {
    const r = canvas.getBoundingClientRect();
    lasso = { pts: [[ev.clientX - r.left, ev.clientY - r.top]], erase };
    vp.orbit.enabled = false;
    down.used = true;
    return;
  }
  const hit = pickModel(ev);
  if (!hit) return;
  down.used = true;
  vp.orbit.enabled = false;
  if (S.tool === 'bucket') {
    applyPaint(S.model.bucketTris(hit.tri, S.bucket.edge, S.bucket.total), erase);
  } else if (S.tool === 'brush') {
    stroke = { x: ev.clientX, y: ev.clientY, erase };
    paintAt(ev, erase);
  }
}, true);

window.addEventListener('pointermove', (ev) => {
  if (!S.model) return;
  if (symDrag.grab) { symDrag.move(ev); return; }
  if (stroke) {
    const dx = ev.clientX - stroke.x, dy = ev.clientY - stroke.y;
    const steps = Math.min(24, Math.max(1, Math.ceil(Math.hypot(dx, dy) / 6)));
    for (let k = 1; k <= steps; k++) paintAt({ clientX: stroke.x + dx * k / steps, clientY: stroke.y + dy * k / steps }, stroke.erase);
    stroke.x = ev.clientX; stroke.y = ev.clientY;
  } else if (lasso) {
    const r = canvas.getBoundingClientRect();
    lasso.pts.push([ev.clientX - r.left, ev.clientY - r.top]);
    lassoLine.setAttribute('points', lasso.pts.map((p) => p.join(',')).join(' '));
  }
  if (ev.target === canvas && !lasso && !ev.buttons) {
    updateBrushCursor(ev);
    if (S.mode === 'symbol') symDrag.hover(ev);
    if (hullGroup) {
      const hit = vp.pick(ev, hullGroup.children);
      const mesh = hit ? hit.object : null;
      if (mesh !== hullHover) {
        if (hullHover) hullHover.material.opacity = 0.32;
        if (mesh) mesh.material.opacity = 0.75;
        hullHover = mesh;
        vp.dirty();
      }
    }
  } else if (stroke) updateBrushCursor(ev);
});

window.addEventListener('pointercancel', () => { if (symDrag.grab) { symDrag.end(); down = null; vp.orbit.enabled = true; } });
window.addEventListener('pointerup', (ev) => {
  vp.orbit.enabled = !vp.gizmo.dragging;
  if (symDrag.grab) { symDrag.end(); down = null; return; }
  const d = down;
  down = null;
  if (stroke || lasso) {
    if (lasso) {
      if (lasso.pts.length > 3) applyPaint(lassoTris(lasso.pts), lasso.erase);
      lassoLine.setAttribute('points', '');
    }
    stroke = lasso = null;
    const o = selected();
    if (o) { updateInfo(o); if (o.stale && S.autoUpdate) changed(o); }
    refreshList();
    return;
  }
  if (!d || !S.model || d.button !== 0 || ev.target !== canvas) return;
  if (d.used) {
    const o = selected();
    if (o) { updateInfo(o); refreshList(); if (o.stale && S.autoUpdate) changed(o); }
    return;
  }
  if (Math.hypot(ev.clientX - d.x, ev.clientY - d.y) > 4) return;
  handleClick(ev);
});

function handleClick(ev) {
  const o = selected();
  if (S.mode === 'lettering') {
    if (o && o.type === 'line' && S.tool === 'point') {
      const hit = pickModel(ev);
      if (!hit) return;
      o.point = hit.local.toArray();
      updateMarker(o);
      S.tool = null;
      safeGenerate(o);
      refreshAll();
      return;
    }
    const meshes = S.objects.filter((x) => isLettering(x) && x.mesh).map((x) => x.mesh);
    const model = pickModel(ev);
    const onLetters = vp.pick(ev, meshes);
    if (onLetters && (!model || onLetters.distance <= model.world.distanceTo(vp.raycaster.ray.origin) + S.model.diag * 0.01)) {
      select(S.objects.find((x) => x.mesh === onLetters.object));
      return;
    }
    if (model) {
      const rid = S.model.triRegion[model.tri];
      const r = rid && S.objects.find((x) => x.type === 'region' && x.rid === rid);
      if (r && r !== o) select(r);
    }
  } else if (S.mode === 'symbol') {
    if (S.placing) {
      const g = symDrag.ghost;
      if (!g || !symDrag.moveGhost(ev)) return;
      select(addSymbol(S.placing, g.mesh.position, g.mesh.quaternion, g.mesh.scale));
      return;
    }
    if (o && !symDrag.symbolAt(ev)) select(null); // pressing a symbol already selected it
  } else if (S.mode === 'object' && S.objTool === 'lay') {
    if (S.facet) {
      const hit = pickModel(ev);
      if (hit) layOn(S.model.normal(hit.tri));
    } else if (hullGroup) {
      const hit = vp.pick(ev, hullGroup.children);
      if (hit) layOn(hit.object.userData.normal);
    }
  }
}

window.addEventListener('keydown', (ev) => {
  if (!S.model || !$('modal').hidden) return;
  const typing = /INPUT|SELECT|TEXTAREA/.test(ev.target.tagName) || ev.target.isContentEditable;
  if (ev.key === 'Escape' && !$('export-menu').hidden) { $('export-menu').hidden = true; return; }
  if (ev.key === 'Escape') {
    if (typing && !S.editor) { ev.target.blur(); return; }
    if (S.editor) { S.editor = false; refreshProps(); }
    else if (S.placing) { S.placing = null; refreshAll(); }
    else if (S.swapping) { S.swapping = false; refreshAll(); }
    else if (S.tool) { S.tool = null; refreshAll(); }
    else if (S.mode === 'object' && S.objTool === 'lay') { S.objTool = 'rotate'; refreshAll(); }
    else if (S.sel !== null) select(null);
  } else if (ev.key === 'Delete' && !typing) {
    const o = selected();
    if (o) removeObject(o);
  }
});

// ------------------------------------------------------------ export / project

function collectParts() {
  const parts = [{ name: S.name, ...S.model.displayPart() }];
  for (const o of S.objects) {
    if (isLettering(o) && o.geo) parts.push({ name: o.name, pos: o.geo.pos, idx: o.geo.idx });
    if (o.type === 'symbol') {
      const pos = symbolPositions(o);
      let idx = o.base.idx;
      if (o.mesh.matrix.determinant() < 0) { // mirrored: flip winding
        idx = new Uint32Array(idx);
        for (let t = 0; t < idx.length; t += 3) { const s = idx[t + 1]; idx[t + 1] = idx[t + 2]; idx[t + 2] = s; }
      }
      parts.push({ name: o.name, pos, idx });
    }
  }
  return parts;
}

function warnStale() {
  const n = S.objects.filter((o) => isLettering(o) && (o.stale || !o.generated)).length;
  if (n) toast(`${n} lettering item${n > 1 ? 's are' : ' is'} not generated or out of date. Press "Generate all" to include the latest letters.`, 7000);
}

function exportModel(fmt) {
  return busy('Exporting…', () => {
    vp.root.updateMatrix();
    const parts = collectParts();
    if (fmt === 'stl') download(writeSTL(parts, vp.root.matrix), `${S.name}_deathwatch.stl`, 'model/stl');
    else download(write3MF(parts, vp.root.matrix, S.name), `${S.name}_deathwatch.3mf`, 'model/3mf');
    warnStale();
  });
}

function saveProject() {
  return busy('Saving project…', () => {
    vp.root.updateMatrix();
    const files = {
      'mesh_pos.bin': bytes(S.model.pos), 'mesh_idx.bin': bytes(S.model.idx), 'tri_region.bin': bytes(S.model.triRegion),
    };
    const fonts = [];
    for (const fam of families.values()) {
      if (!fam.custom) continue;
      const entry = { name: fam.name, variants: {} };
      for (const [key, data] of Object.entries(fam.data)) {
        const file = `font_${fonts.length}_${key}.bin`;
        files[file] = new Uint8Array(data);
        entry.variants[key] = file;
      }
      fonts.push(entry);
    }
    const objects = S.objects.map((o) => {
      if (o.type === 'symbol') {
        files[`sym_${o.id}_pos.bin`] = bytes(o.base.pos);
        files[`sym_${o.id}_idx.bin`] = bytes(o.base.idx);
        return {
          type: o.type, id: o.id, name: o.name, shape: o.shape, position: o.mesh.position.toArray(), quaternion: o.mesh.quaternion.toArray(),
          scale: o.mesh.scale.toArray(), embed: o.embed, bendX: o.bendX, bendY: o.bendY, warped: o.warped, flat: o.flat,
        };
      }
      const base = { type: o.type, id: o.id, name: o.name, chars: packChars(o.chars), settings: o.settings, generated: o.generated, filled: o.filled || null };
      return o.type === 'region' ? { ...base, rid: o.rid } : { ...base, point: o.point };
    });
    const json = {
      app: 'deathwatch-lettering-tool', version: 1, name: S.name, detail: S.detail, nextId: S.nextId,
      quaternion: vp.root.quaternion.toArray(), objects, fonts, damage: S.damage,
    };
    files['project.json'] = u8.strToU8(JSON.stringify(json));
    download(write3MF(collectParts(), vp.root.matrix, S.name, files), `${S.name}_project.3mf`, 'model/3mf');
    warnStale();
  });
}

const typed = (Type, data) => new Type(data.slice().buffer);

async function loadProject(project) {
  await busy('Opening project…', () => {
    const { json, files } = project;
    const pos = typed(Float32Array, files['mesh_pos.bin']);
    const idx = typed(Uint32Array, files['mesh_idx.bin']);
    clearObjects();
    hideHull();
    for (const f of json.fonts || []) {
      for (const [key, file] of Object.entries(f.variants)) {
        if (files[file]) addCustomFont(files[file].slice().buffer, f.name, key);
      }
    }
    buildModel(pos, idx);
    S.source = { pos, idx };
    S.name = json.name || 'model';
    S.detail = json.detail || round(S.model.diag / 120, 3);
    S.damage = { ...damageDefaults(S.model.diag), ...(json.damage || {}) };
    S.worn = null;
    const regions = typed(Uint16Array, files['tri_region.bin']);
    if (regions.length === S.model.T) S.model.triRegion.set(regions);
    vp.root.quaternion.fromArray(json.quaternion || [0, 0, 0, 1]);
    vp.recenter(S.model);
    vp.frame(S.model.diag);
    applyDefaults();
    const later = [];
    for (const d of json.objects || []) {
      if (d.type === 'symbol') {
        const base = { pos: typed(Float32Array, files[`sym_${d.id}_pos.bin`]), idx: typed(Uint32Array, files[`sym_${d.id}_idx.bin`]) };
        const o = addSymbol({ shape: d.shape, base, name: d.name, params: { flat: !!d.flat, embed: d.embed, bendX: d.bendX, bendY: d.bendY, warped: d.warped } },
          new THREE.Vector3().fromArray(d.position), new THREE.Quaternion().fromArray(d.quaternion), new THREE.Vector3().fromArray(d.scale));
        o.id = d.id;
        continue;
      }
      const o = {
        id: d.id, type: d.type, name: d.name, chars: unpackChars(d.chars), filled: d.filled || null,
        settings: { ...defaultTextSettings(S.model.diag, DEFAULT_FONT), ...d.settings },
        mesh: null, geo: null, info: null, stale: false, generated: false,
      };
      if (!families.has(o.settings.font)) o.settings.font = DEFAULT_FONT;
      if (d.type === 'region') o.rid = d.rid;
      else { o.point = d.point; o.marker = null; updateMarker(o); }
      S.objects.push(o);
      if (d.generated) later.push(o);
    }
    for (const o of later) generate(o); // now that every symbol is in place
    symbolState = symbolsNow();
    S.nextId = Math.max(json.nextId || 1, ...S.objects.map((o) => o.id + 1));
    S.mode = 'lettering';
    leaveStart();
    refreshAll();
  });
  await rebuildDamage(); // once the letters and symbols it keeps clear of are in place
}

// ------------------------------------------------------------ opening files

async function confirmReplace(what) {
  if (!S.model) return true;
  return modal('Start on ' + what + '?', 'Everything in the current scene is discarded. Save the project first if you want to keep it.',
    [{ label: 'Keep current scene', value: false }, { label: 'Load ' + what, value: true, primary: true }]);
}

async function openFile(file) {
  const ext = file.name.split('.').pop().toLowerCase();
  try {
    if (ext === 'stl') {
      const soup = parseSTL(await file.arrayBuffer());
      if (await confirmReplace('the new model')) await loadSoup(soup, file.name);
    } else if (ext === '3mf') {
      const buffer = await file.arrayBuffer();
      const res = await busy('Reading 3MF…', () => read3MF(buffer));
      if (!res) return;
      if (res.project) { if (await confirmReplace('the saved project')) await loadProject(res.project); }
      else if (await confirmReplace('the new model')) await loadSoup(res.soup, file.name);
    } else if (['ttf', 'otf', 'woff'].includes(ext)) {
      const fam = addCustomFont(await file.arrayBuffer());
      toast(`Font "${fam.name}" added.`);
      if (S.model) refreshProps();
    } else toast('Drop an .stl or .3mf file (or a .ttf / .otf font).');
  } catch (err) {
    console.error(err);
    toast('Could not open ' + file.name + ': ' + (err.message || err), 7000);
  }
}

let dragDepth = 0;
window.addEventListener('dragenter', (e) => { e.preventDefault(); dragDepth++; $('dropveil').hidden = false; });
window.addEventListener('dragleave', (e) => { e.preventDefault(); if (--dragDepth <= 0) { dragDepth = 0; $('dropveil').hidden = true; } });
window.addEventListener('dragover', (e) => e.preventDefault());
window.addEventListener('drop', async (e) => {
  e.preventDefault();
  dragDepth = 0;
  $('dropveil').hidden = true;
  for (const f of Array.from(e.dataTransfer.files)) await openFile(f);
});

// ------------------------------------------------------------ static UI

$('btn-browse').addEventListener('click', async () => { const f = await pickFile('.stl,.3mf'); if (f) openFile(f); });
for (const b of document.querySelectorAll('[data-test]')) {
  b.addEventListener('click', async () => {
    if (b.dataset.test !== 'pad') { loadSoup(flatPlate(), 'flat_plate'); return; }
    const soup = await busy('Fetching the shoulder pad…', async () => {
      const res = await fetch('assets/tacticus-shoulder-pad.stl.gz');
      if (!res.ok) throw new Error('The shoulder pad model could not be loaded.');
      const file = await res.blob(), [b0, b1] = new Uint8Array(await file.slice(0, 2).arrayBuffer());
      const packed = b0 === 0x1f && b1 === 0x8b; // some servers unpack it on the way
      return parseSTL(await (packed ? new Response(file.stream().pipeThrough(new DecompressionStream('gzip'))) : file).arrayBuffer());
    });
    if (soup) loadSoup(soup, 'tacticus_shoulder_pad', true);
  });
}

const toggle = (id, fn) => $(id).addEventListener('click', () => { fn($(id).classList.toggle('on')); });
toggle('vis-wire', (on) => vp.setWireframe(on));
toggle('vis-shadow', (on) => vp.setShadows(on));
toggle('vis-silver', (on) => vp.setSilver(on));

$('btn-export').addEventListener('click', (e) => { e.stopPropagation(); if (S.model) $('export-menu').hidden = !$('export-menu').hidden; });
window.addEventListener('click', () => { $('export-menu').hidden = true; });
for (const b of $('export-menu').children) b.addEventListener('click', () => exportModel(b.dataset.fmt));
$('btn-save').addEventListener('click', () => { if (S.model) saveProject(); });

// both sides can be made wider or narrower
for (const grip of document.querySelectorAll('.grip')) {
  grip.addEventListener('pointerdown', (ev) => {
    ev.preventDefault();
    const panel = grip.parentElement, left = panel.id === 'left';
    const start = ev.clientX, was = panel.offsetWidth;
    const move = (e) => {
      const w = Math.max(190, Math.min(window.innerWidth * 0.4, was + (left ? 1 : -1) * (e.clientX - start)));
      document.documentElement.style.setProperty(left ? '--arm' : '--side', w + 'px');
    };
    const up = () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  });
}

loadSymbolLibrary().then(() => { if (S.model) { refreshProps(); refreshList(); } }).catch((err) => { console.error(err); toast(err.message, 8000); });
loadBuiltinFonts().catch((err) => {
  console.error(err);
  toast('The fonts could not be loaded. Open the tool through a web server (see the README), not as a local file.', 12000);
});

// Symbols: small solids that sit on the model, can be bent by hand and
// warped onto the surface underneath them.
import * as THREE from 'three';
import { SVGLoader } from 'three/addons/loaders/SVGLoader.js';
import { Patch } from './unfold.js';
import { meshContours, rectContour } from './text.js';
import { weldSoup, subdivide } from './meshprep.js';

// Base geometry convention: footprint centred on the origin with its
// largest XY extent equal to 1, bottom at z = 0, indexed { pos, idx }.

function prism(mesh2, height) {
  const n = mesh2.pos2.length / 2;
  const pos = new Float32Array(n * 6);
  for (let k = 0; k < n; k++) {
    pos[k * 3] = pos[(n + k) * 3] = mesh2.pos2[k * 2];
    pos[k * 3 + 1] = pos[(n + k) * 3 + 1] = mesh2.pos2[k * 2 + 1];
    pos[k * 3 + 2] = height;
  }
  const idx = [];
  const t = mesh2.tris;
  for (let k = 0; k < t.length; k += 3) idx.push(t[k], t[k + 1], t[k + 2], n + t[k], n + t[k + 2], n + t[k + 1]);
  const e = mesh2.boundary;
  for (let k = 0; k < e.length; k += 2) idx.push(e[k], n + e[k], n + e[k + 1], e[k], n + e[k + 1], e[k + 1]);
  return { pos, idx: Uint32Array.from(idx) };
}

function normalise(pos, idx) {
  let minX = Infinity, minY = Infinity, minZ = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (let i = 0; i < pos.length; i += 3) {
    minX = Math.min(minX, pos[i]); maxX = Math.max(maxX, pos[i]);
    minY = Math.min(minY, pos[i + 1]); maxY = Math.max(maxY, pos[i + 1]);
    minZ = Math.min(minZ, pos[i + 2]);
  }
  const k = 1 / (Math.max(maxX - minX, maxY - minY) || 1);
  const out = new Float32Array(pos.length);
  for (let i = 0; i < pos.length; i += 3) {
    out[i] = (pos[i] - (minX + maxX) / 2) * k;
    out[i + 1] = (pos[i + 1] - (minY + maxY) / 2) * k;
    out[i + 2] = (pos[i + 2] - minZ) * k;
  }
  // fine enough to follow a curved surface
  return subdivide(out, idx, 1 / 18, 150000);
}

// ---------------------------------------------------------------- library

export const BUILTIN_SYMBOLS = ['square', 'circle', 'triangle'];

// { size, groups: [{ name, symbols: [{ id, name, path }] }] }, made by tools/symbols
let library = null, byId = new Map();
export async function loadSymbolLibrary() {
  const res = await fetch('assets/symbols.json');
  if (!res.ok) throw new Error('The symbol library could not be loaded.');
  library = await res.json();
  byId = new Map(library.groups.flatMap((g) => g.symbols.map((s) => [s.id, s])));
  return library;
}
export const symbolLibrary = () => library;

const PLAIN = { square: 'M0 0H1024V1024H0Z', circle: 'M512 0A512 512 0 1 1 512 1024A512 512 0 1 1 512 0Z', triangle: 'M512 68L1024 955H0Z' };
export const symbolName = (shape) => (byId.has(shape) ? byId.get(shape).name : PLAIN[shape] ? shape[0].toUpperCase() + shape.slice(1) : null);

// small picture for buttons and lists; null for uploads
export function symbolSvg(shape) {
  const d = byId.has(shape) ? byId.get(shape).path : PLAIN[shape];
  return d ? `<svg viewBox="0 0 1024 1024" aria-hidden="true"><path fill="currentColor" fill-rule="evenodd" d="${d}"/></svg>` : null;
}

const bases = new Map();
export function symbolBase(shape) {
  if (!bases.has(shape)) bases.set(shape, byId.has(shape) ? baseFromPath(byId.get(shape).path) : builtinBase(shape));
  return bases.get(shape);
}

function baseFromPath(d) {
  const data = new SVGLoader().parse(`<svg xmlns="http://www.w3.org/2000/svg"><path d="${d}"/></svg>`);
  const contours = data.paths[0].subPaths.map((sp) => sp.getPoints(8).map((p) => new THREE.Vector2(p.x, -p.y)));
  for (const c of contours) if (c.length > 1 && c[0].distanceTo(c[c.length - 1]) < 1e-9) c.pop();
  const p = prism(meshContours(contours, 1e5), 150);
  return normalise(p.pos, p.idx);
}

// left and right swapped, as a new base
export function mirrorBase(base) {
  const pos = base.pos.slice(), idx = base.idx.slice();
  for (let i = 0; i < pos.length; i += 3) pos[i] = -pos[i];
  for (let t = 0; t < idx.length; t += 3) { const k = idx[t + 1]; idx[t + 1] = idx[t + 2]; idx[t + 2] = k; }
  return { pos, idx };
}

export function builtinBase(shape) {
  let contour;
  if (shape === 'circle') {
    contour = [];
    for (let k = 0; k < 48; k++) contour.push(new THREE.Vector2(Math.cos(k / 48 * Math.PI * 2) / 2, Math.sin(k / 48 * Math.PI * 2) / 2));
  } else if (shape === 'triangle') {
    contour = [new THREE.Vector2(-0.5, -0.433), new THREE.Vector2(0.5, -0.433), new THREE.Vector2(0, 0.433)];
  } else contour = rectContour(-0.5, -0.5, 0.5, 0.5);
  const p = prism(meshContours([contour], 10), 0.15);
  return normalise(p.pos, p.idx);
}

// soup: triangle soup of an uploaded STL / 3MF symbol
export function baseFromSoup(soup) {
  const w = weldSoup(soup);
  return normalise(w.pos, w.idx);
}

export function baseFromSvg(text) {
  const data = new SVGLoader().parse(text);
  const contours = [];
  for (const path of data.paths) {
    for (const shape of SVGLoader.createShapes(path)) {
      const pts = shape.extractPoints(8);
      contours.push(pts.shape.map((p) => new THREE.Vector2(p.x, -p.y)));
      for (const h of pts.holes) contours.push(h.map((p) => new THREE.Vector2(p.x, -p.y)));
    }
  }
  for (const c of contours) if (c.length > 1 && c[0].distanceTo(c[c.length - 1]) < 1e-9) c.pop();
  if (!contours.length) throw new Error('No filled shapes found in the SVG.');
  let ext = 0;
  for (const c of contours) for (const p of c) ext = Math.max(ext, Math.abs(p.x), Math.abs(p.y));
  const p = prism(meshContours(contours, ext * 10), ext * 0.3);
  return normalise(p.pos, p.idx);
}

// Facing this straight up or down there is no "up" to point at along the surface.
const POLE = 0.92;
export const isPole = (n, up) => Math.abs(up.dot(n)) > POLE;

// Orientation that lays a symbol flat on a surface, its top pointing "up".
export function surfaceQuaternion(n, up) {
  const y = up.clone().addScaledVector(n, -up.dot(n));
  if (isPole(n, up)) {
    y.set(0, 1, 0).addScaledVector(n, -n.y);
    if (y.lengthSq() < 0.1) y.set(0, 0, 1).addScaledVector(n, -n.z);
  }
  y.normalize();
  const x = new THREE.Vector3().crossVectors(y, n);
  return new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(x, y, n));
}

const Z = new THREE.Vector3(0, 0, 1);
export const symbolNormal = (sym) => Z.clone().applyQuaternion(sym.mesh.quaternion);

// How far a symbol is turned away from upright, clockwise in degrees (-180..180).
export function symbolTurn(sym, up) {
  const q = surfaceQuaternion(symbolNormal(sym), up).invert().multiply(sym.mesh.quaternion);
  const a = -2 * Math.atan2(q.z, q.w) * 180 / Math.PI;
  return ((a + 180) % 360 + 360) % 360 - 180;
}

export function setSymbolTurn(sym, up, deg) {
  sym.mesh.quaternion.copy(surfaceQuaternion(symbolNormal(sym), up))
    .multiply(new THREE.Quaternion().setFromAxisAngle(Z, -deg * Math.PI / 180));
}

// Rebuilds the display geometry of a symbol from its base geometry and
// parameters (sym.embed, bendX, bendY, warped). The mesh transform holds
// position / rotation / size; vertices are stored relative to it.
// Leaves sym.place(x, y, h, out) behind: millimetres in the symbol's own
// frame -> model space, following the surface when the symbol is warped.
export function rebuildSymbol(sym, model) {
  const mesh = sym.mesh;
  const base = sym.base;
  const n = base.pos.length / 3;
  const sx = mesh.scale.x, sy = mesh.scale.y, sz = mesh.scale.z;
  const out = new Float32Array(n * 3);
  mesh.updateMatrix();
  const inv = mesh.matrix.clone().invert();

  let patch = null;
  if (sym.warped && model) {
    const hit = model.closest(mesh.position);
    if (hit) {
      const xAxis = new THREE.Vector3(1, 0, 0).applyQuaternion(mesh.quaternion);
      const normal = model.normal(hit.tri);
      const reach = Math.hypot(sym.ext[0] * sx, sym.ext[1] * sy) / 2 * 1.25 + model.diag / 60; // the footprint and its outline
      patch = new Patch(model, hit.tri, hit.point, xAxis,
        (t) => model.faceN[t * 3] * normal.x + model.faceN[t * 3 + 1] * normal.y + model.faceN[t * 3 + 2] * normal.z > -0.25, reach);
      patch.buildGrid(Math.max(sx, sy) / 60);
    }
  }
  const pos = mesh.position.clone(), quat = mesh.quaternion.clone();
  const bx = sym.bendX * Math.PI / 180, by = sym.bendY * Math.PI / 180;
  sym.place = (x, y, z, q) => {
    if (Math.abs(bx) > 1e-4) { // wrap the X width over a cylinder
      const R = sx / bx, a = x / R;
      x = (R + z) * Math.sin(a);
      z = (R + z) * Math.cos(a) - R;
    }
    if (Math.abs(by) > 1e-4) {
      const R = sy / by, a = y / R;
      y = (R + z) * Math.sin(a);
      z = (R + z) * Math.cos(a) - R;
    }
    if (!patch || !patch.map(x, y, z, q)) q.set(x, y, z).applyQuaternion(quat).add(pos);
    return q;
  };
  const q = new THREE.Vector3();
  for (let k = 0; k < n; k++) {
    const z = base.pos[k * 3 + 2];
    sym.place(base.pos[k * 3] * sx, base.pos[k * 3 + 1] * sy, z < 1e-5 ? -sym.embed : z * sz, q).applyMatrix4(inv);
    out[k * 3] = q.x; out[k * 3 + 1] = q.y; out[k * 3 + 2] = q.z;
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(out, 3));
  geo.setIndex(new THREE.BufferAttribute(base.idx, 1));
  geo.computeBoundingSphere();
  mesh.geometry.dispose();
  mesh.geometry = geo;
}

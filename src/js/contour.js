// Horizontal + surround lettering: every line of text runs along a level
// slice of the surface (a contour line), instead of all lines sharing one
// flattened chart. Letters keep their shape and the lines stay level.
import * as THREE from 'three';

const FLAT = 0.15; // below this |up x n| a face counts as facing straight up or down

// One level line on the surface. Has the same map() as a Patch, with u the
// distance along the line and v the distance up the slope from it.
export class LevelLine {
  constructor(model, up, pts, tris, closed) {
    this.model = model;
    this.up = up;
    this.pts = pts; // [[x, y, z], ...]
    this.tris = tris; // triangle under each segment
    this.closed = closed;
    this.origin = 0; // distance along the line where u = 0
    this.s = new Float64Array(pts.length);
    for (let i = 1; i < pts.length; i++) {
      this.s[i] = this.s[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1], pts[i][2] - pts[i - 1][2]);
    }
    this.length = this.s[pts.length - 1];
    this.q = new THREE.Vector3();
  }

  // point at (u, v) before it is pressed onto the surface -> this.q
  flat(u, v) {
    const { pts, s, up } = this;
    let d = u + this.origin;
    if (this.closed) d = ((d % this.length) + this.length) % this.length;
    let lo = 0, hi = pts.length - 2;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (s[mid] <= d) lo = mid; else hi = mid - 1;
    }
    const a = pts[lo], b = pts[lo + 1];
    const k = (d - s[lo]) / (s[lo + 1] - s[lo] || 1); // runs past the ends on an open line
    const f = this.model.faceN, t = this.tris[lo] * 3;
    const o = up.x * f[t] + up.y * f[t + 1] + up.z * f[t + 2];
    const mx = up.x - o * f[t], my = up.y - o * f[t + 1], mz = up.z - o * f[t + 2];
    v /= Math.hypot(mx, my, mz) || 1;
    return this.q.set(a[0] + (b[0] - a[0]) * k + mx * v, a[1] + (b[1] - a[1]) * k + my * v, a[2] + (b[2] - a[2]) * k + mz * v);
  }

  map(u, v, h, out) {
    const { pos, idx, vertN } = this.model;
    const hit = this.model.closest(this.flat(u, v));
    if (!hit) return false;
    const p = hit.point;
    const i0 = idx[hit.tri * 3] * 3, i1 = idx[hit.tri * 3 + 1] * 3, i2 = idx[hit.tri * 3 + 2] * 3;
    // barycentric weights of the hit, for a smooth normal
    const e1x = pos[i1] - pos[i0], e1y = pos[i1 + 1] - pos[i0 + 1], e1z = pos[i1 + 2] - pos[i0 + 2];
    const e2x = pos[i2] - pos[i0], e2y = pos[i2 + 1] - pos[i0 + 1], e2z = pos[i2 + 2] - pos[i0 + 2];
    const px = p.x - pos[i0], py = p.y - pos[i0 + 1], pz = p.z - pos[i0 + 2];
    const d11 = e1x * e1x + e1y * e1y + e1z * e1z, d12 = e1x * e2x + e1y * e2y + e1z * e2z, d22 = e2x * e2x + e2y * e2y + e2z * e2z;
    const dp1 = px * e1x + py * e1y + pz * e1z, dp2 = px * e2x + py * e2y + pz * e2z;
    const den = d11 * d22 - d12 * d12 || 1e-20;
    const w1 = Math.min(1, Math.max(0, (d22 * dp1 - d12 * dp2) / den)), w2 = Math.min(1, Math.max(0, (d11 * dp2 - d12 * dp1) / den));
    const w0 = Math.max(0, 1 - w1 - w2);
    const nx = w0 * vertN[i0] + w1 * vertN[i1] + w2 * vertN[i2];
    const ny = w0 * vertN[i0 + 1] + w1 * vertN[i1 + 1] + w2 * vertN[i2 + 1];
    const nz = w0 * vertN[i0 + 2] + w1 * vertN[i1 + 2] + w2 * vertN[i2 + 2];
    h /= Math.hypot(nx, ny, nz) || 1;
    out.x = p.x + nx * h; out.y = p.y + ny * h; out.z = p.z + nz * h;
    return true;
  }

  // distance along the line of the point on it nearest to p
  nearest(p) {
    const { pts, s } = this;
    let best = Infinity, at = 0;
    for (let i = 0; i < pts.length - 1; i++) {
      const a = pts[i], b = pts[i + 1];
      const ex = b[0] - a[0], ey = b[1] - a[1], ez = b[2] - a[2];
      const l2 = ex * ex + ey * ey + ez * ez || 1e-20;
      const k = Math.min(1, Math.max(0, ((p.x - a[0]) * ex + (p.y - a[1]) * ey + (p.z - a[2]) * ez) / l2));
      const d = (a[0] + ex * k - p.x) ** 2 + (a[1] + ey * k - p.y) ** 2 + (a[2] + ez * k - p.z) ** 2;
      if (d < best) { best = d; at = s[i] + (s[i + 1] - s[i]) * k; }
    }
    return { at, dist: Math.sqrt(best) };
  }
}

// Cuts triangles with the plane up . p = z and joins the cuts into lines
// that run in reading direction (left to right seen from outside).
export function sliceLines(model, tris, up, z) {
  const { pos, idx, faceN, V } = model;
  const pts = new Map(); // edge -> point where the plane crosses it
  const ends = new Map(); // edge -> segments that end there
  const segs = [];
  const side = (v) => pos[v * 3] * up.x + pos[v * 3 + 1] * up.y + pos[v * 3 + 2] * up.z - z || 1e-12;
  for (const t of tris) {
    const o = up.x * faceN[t * 3] + up.y * faceN[t * 3 + 1] + up.z * faceN[t * 3 + 2];
    if (1 - o * o < FLAT * FLAT) continue;
    const keys = [];
    for (let k = 0; k < 3; k++) {
      const a = idx[t * 3 + k], b = idx[t * 3 + (k + 1) % 3];
      const da = side(a), db = side(b);
      if ((da > 0) === (db > 0)) continue;
      const key = a < b ? a * V + b : b * V + a;
      if (!pts.has(key)) {
        const w = da / (da - db);
        pts.set(key, [pos[a * 3] + (pos[b * 3] - pos[a * 3]) * w, pos[a * 3 + 1] + (pos[b * 3 + 1] - pos[a * 3 + 1]) * w, pos[a * 3 + 2] + (pos[b * 3 + 2] - pos[a * 3 + 2]) * w]);
      }
      keys.push(key);
    }
    if (keys.length !== 2) continue;
    for (const key of keys) {
      if (!ends.has(key)) ends.set(key, []);
      ends.get(key).push(segs.length);
    }
    segs.push([keys[0], keys[1], t]);
  }
  const used = new Uint8Array(segs.length);
  const lines = [];
  const walk = (first, closed) => {
    const keys = [], st = [];
    let seg = first, key = closed || ends.get(segs[first][0]).length === 1 ? segs[first][0] : segs[first][1];
    keys.push(key);
    while (seg >= 0 && !used[seg]) {
      used[seg] = 1;
      key = segs[seg][0] === key ? segs[seg][1] : segs[seg][0];
      keys.push(key);
      st.push(segs[seg][2]);
      seg = ends.get(key).find((x) => !used[x]) ?? -1;
    }
    // reading direction is up x n
    let dir = 0;
    for (let i = 0; i < st.length; i++) {
      const a = pts.get(keys[i]), b = pts.get(keys[i + 1]), t = st[i] * 3;
      const rx = up.y * faceN[t + 2] - up.z * faceN[t + 1], ry = up.z * faceN[t] - up.x * faceN[t + 2], rz = up.x * faceN[t + 1] - up.y * faceN[t];
      dir += (b[0] - a[0]) * rx + (b[1] - a[1]) * ry + (b[2] - a[2]) * rz;
    }
    if (dir < 0) { keys.reverse(); st.reverse(); }
    const line = new LevelLine(model, up, keys.map((k) => pts.get(k)), st, closed && keys[0] === keys[keys.length - 1]);
    if (line.length > 0) lines.push(line);
  };
  for (let i = 0; i < segs.length; i++) {
    if (!used[i] && (ends.get(segs[i][0]).length === 1 || ends.get(segs[i][1]).length === 1)) walk(i, false);
  }
  for (let i = 0; i < segs.length; i++) if (!used[i]) walk(i, true);
  return lines;
}

// How steep the surface is at each height, so that a distance measured down
// the slope can be turned into a drop in height.
export function slopeTable(model, tris, up) {
  const { pos, idx, faceN } = model;
  const N = 256;
  let zmin = Infinity, zmax = -Infinity;
  const hz = (v) => pos[v * 3] * up.x + pos[v * 3 + 1] * up.y + pos[v * 3 + 2] * up.z;
  for (const t of tris) {
    for (let k = 0; k < 3; k++) {
      const z = hz(idx[t * 3 + k]);
      if (z < zmin) zmin = z;
      if (z > zmax) zmax = z;
    }
  }
  const span = zmax - zmin || 1;
  const bins = Array.from({ length: N }, () => []);
  for (const t of tris) {
    const o = up.x * faceN[t * 3] + up.y * faceN[t * 3 + 1] + up.z * faceN[t * 3 + 2];
    const sin = Math.sqrt(Math.max(0, 1 - o * o));
    if (sin < FLAT) continue;
    const a = hz(idx[t * 3]), b = hz(idx[t * 3 + 1]), c = hz(idx[t * 3 + 2]);
    const b0 = Math.max(0, Math.floor((Math.min(a, b, c) - zmin) / span * N)), b1 = Math.min(N - 1, Math.floor((Math.max(a, b, c) - zmin) / span * N));
    for (let i = b0; i <= b1; i++) bins[i].push(sin);
  }
  // the steeper faces decide, so lines never run into each other
  let last = 1;
  const steep = new Float64Array(N);
  for (let i = N - 1; i >= 0; i--) {
    if (bins[i].length) { bins[i].sort((x, y) => x - y); last = bins[i][Math.floor((bins[i].length - 1) * 0.8)]; }
    steep[i] = last;
  }
  // height reached after going dist down the slope from z
  const down = (z, dist) => {
    for (let k = 0; k < 4; k++) {
      const i = Math.min(N - 1, Math.max(0, Math.floor((z - zmin) / span * N)));
      z -= dist / 4 * steep[i];
    }
    return z;
  };
  return { zmin, zmax, down };
}

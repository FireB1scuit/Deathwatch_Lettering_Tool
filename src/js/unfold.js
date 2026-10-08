// Flattens a patch of the model surface into a 2D (u, v) chart by unfolding
// triangles outward from a seed, then maps chart coordinates (plus a height
// along the surface normal) back onto the model. Lettering and symbol
// warping both go through this.
import * as THREE from 'three';

class Heap {
  constructor() { this.k = []; this.d = []; }
  get size() { return this.k.length; }
  push(key, data) {
    const k = this.k, d = this.d;
    let i = k.length;
    k.push(key); d.push(data);
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (k[p] <= key) break;
      k[i] = k[p]; d[i] = d[p];
      i = p;
    }
    k[i] = key; d[i] = data;
  }
  pop() {
    const k = this.k, d = this.d;
    const top = d[0];
    const key = k.pop(), data = d.pop();
    const n = k.length;
    if (n) {
      let i = 0;
      for (;;) {
        let c = 2 * i + 1;
        if (c >= n) break;
        if (c + 1 < n && k[c + 1] < k[c]) c++;
        if (k[c] >= key) break;
        k[i] = k[c]; d[i] = d[c];
        i = c;
      }
      k[i] = key; d[i] = data;
    }
    return top;
  }
}

export class Patch {
  // origin: point on the seed triangle that becomes (0, 0)
  // uDir: direction of +u (projected onto the seed triangle)
  // accept(tri): whether the patch may grow onto a triangle
  //
  // Discrete exponential map: walks outward over the vertices (nearest
  // first), carrying a tangent frame along so every step is laid out in
  // the plane with its true length.
  //
  // level ({ up, angle }): instead of carrying the frame along, +u is kept
  // horizontal at every vertex, so lines of text stay level and wrap around
  // the model rather than bending with the surface.
  constructor(model, seedTri, origin, uDir, accept = null, maxDist = Infinity, level = null) {
    this.model = model;
    this.tris = [];
    this.triSet = new Set();
    this.uv = new Map(); // vertex -> [u, v]
    const { pos, idx, faceN, vertN, vtStart, vtTris } = model;

    const n = new THREE.Vector3(faceN[seedTri * 3], faceN[seedTri * 3 + 1], faceN[seedTri * 3 + 2]);
    const u = uDir.clone().addScaledVector(n, -uDir.dot(n));
    if (u.lengthSq() < 1e-10) u.set(1, 0, 0).addScaledVector(n, -n.x);
    if (u.lengthSq() < 1e-10) u.set(0, 1, 0).addScaledVector(n, -n.y);
    u.normalize();
    const v = new THREE.Vector3().crossVectors(n, u);
    this.n = n; this.u = u; this.v = v; this.origin = origin.clone();

    // carries direction (dx, dy, dz) from a plane with normal a to one with normal b
    const transport = (d, ax, ay, az, bx, by, bz) => {
      const c = ax * bx + ay * by + az * bz;
      if (c < -0.999) return d;
      const wx = ay * bz - az * by, wy = az * bx - ax * bz, wz = ax * by - ay * bx;
      const k = (wx * d[0] + wy * d[1] + wz * d[2]) / (1 + c);
      const rx = d[0] * c + (wy * d[2] - wz * d[1]) + wx * k;
      const ry = d[1] * c + (wz * d[0] - wx * d[2]) + wy * k;
      const rz = d[2] * c + (wx * d[1] - wy * d[0]) + wz * k;
      // keep it exactly in the new plane
      const o = rx * bx + ry * by + rz * bz;
      const fx = rx - o * bx, fy = ry - o * by, fz = rz - o * bz;
      const l = Math.hypot(fx, fy, fz) || 1;
      return [fx / l, fy / l, fz / l];
    };

    const lc = level ? Math.cos(level.angle * Math.PI / 180) : 1, ls = level ? Math.sin(level.angle * Math.PI / 180) : 0;
    const levelled = (f, nx, ny, nz) => {
      if (!level) return f;
      const up = level.up;
      let hx = up.y * nz - up.z * ny, hy = up.z * nx - up.x * nz, hz = up.x * ny - up.y * nx;
      const l = Math.hypot(hx, hy, hz);
      // surface faces straight up or down: nothing is horizontal there
      if (l < 0.15) return f;
      hx /= l; hy /= l; hz /= l;
      return [hx * lc + (ny * hz - nz * hy) * ls, hy * lc + (nz * hx - nx * hz) * ls, hz * lc + (nx * hy - ny * hx) * ls];
    };

    const uvMap = this.uv;
    const frame = new Map(); // vertex -> u axis in its tangent plane
    const heap = new Heap();
    for (let k = 0; k < 3; k++) {
      const vi = idx[seedTri * 3 + k];
      const dx = pos[vi * 3] - origin.x, dy = pos[vi * 3 + 1] - origin.y, dz = pos[vi * 3 + 2] - origin.z;
      const uvk = [dx * u.x + dy * u.y + dz * u.z, dx * v.x + dy * v.y + dz * v.z];
      const f = levelled(transport([u.x, u.y, u.z], n.x, n.y, n.z, vertN[vi * 3], vertN[vi * 3 + 1], vertN[vi * 3 + 2]), vertN[vi * 3], vertN[vi * 3 + 1], vertN[vi * 3 + 2]);
      heap.push(Math.hypot(uvk[0], uvk[1]), [vi, uvk, f]);
    }
    while (heap.size) {
      const [p, uvp, fp] = heap.pop();
      if (uvMap.has(p)) continue;
      uvMap.set(p, uvp);
      frame.set(p, fp);
      const px = pos[p * 3], py = pos[p * 3 + 1], pz = pos[p * 3 + 2];
      const nx = vertN[p * 3], ny = vertN[p * 3 + 1], nz = vertN[p * 3 + 2];
      // v axis = n x u
      const vx = ny * fp[2] - nz * fp[1], vy = nz * fp[0] - nx * fp[2], vz = nx * fp[1] - ny * fp[0];
      const dist = Math.hypot(uvp[0], uvp[1]);
      for (let i = vtStart[p]; i < vtStart[p + 1]; i++) {
        const t = vtTris[i];
        if (accept && !accept(t)) continue;
        for (let k = 0; k < 3; k++) {
          const q = idx[t * 3 + k];
          if (q === p || uvMap.has(q)) continue;
          let ex = pos[q * 3] - px, ey = pos[q * 3 + 1] - py, ez = pos[q * 3 + 2] - pz;
          const len = Math.hypot(ex, ey, ez);
          const off = ex * nx + ey * ny + ez * nz;
          ex -= off * nx; ey -= off * ny; ez -= off * nz;
          const flat = Math.hypot(ex, ey, ez) || 1;
          const s = len / flat;
          const uvq = [uvp[0] + (ex * fp[0] + ey * fp[1] + ez * fp[2]) * s, uvp[1] + (ex * vx + ey * vy + ez * vz) * s];
          if (Math.hypot(uvq[0], uvq[1]) > maxDist) continue;
          const qx = vertN[q * 3], qy = vertN[q * 3 + 1], qz = vertN[q * 3 + 2];
          heap.push(dist + len, [q, uvq, levelled(transport(fp, nx, ny, nz, qx, qy, qz), qx, qy, qz)]);
        }
      }
    }
    // triangles that are fully charted and not folded over
    const seen = new Set();
    for (const p of uvMap.keys()) {
      for (let i = vtStart[p]; i < vtStart[p + 1]; i++) {
        const t = vtTris[i];
        if (seen.has(t)) continue;
        seen.add(t);
        if (accept && !accept(t)) continue;
        const a = uvMap.get(idx[t * 3]), b = uvMap.get(idx[t * 3 + 1]), c = uvMap.get(idx[t * 3 + 2]);
        if (!a || !b || !c) continue;
        if ((b[0] - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (b[1] - a[1]) <= 1e-12) continue;
        this.tris.push(t);
        this.triSet.add(t);
      }
    }

    let umin = Infinity, umax = -Infinity, vmin = Infinity, vmax = -Infinity;
    for (const p of uvMap.values()) {
      if (p[0] < umin) umin = p[0]; if (p[0] > umax) umax = p[0];
      if (p[1] < vmin) vmin = p[1]; if (p[1] > vmax) vmax = p[1];
    }
    Object.assign(this, { umin, umax, vmin, vmax });
  }

  // Raster grid: every cell whose centre is covered remembers a triangle.
  buildGrid(cell) {
    const { idx } = this.model;
    let W, H;
    for (;;) {
      W = Math.ceil((this.umax - this.umin) / cell) + 2;
      H = Math.ceil((this.vmax - this.vmin) / cell) + 2;
      if (W * H <= 3e6) break;
      cell *= 1.3;
    }
    const u0 = this.umin - cell, v0 = this.vmin - cell;
    const cellTri = new Int32Array(W * H).fill(-1);
    for (const t of this.tris) {
      const a = this.uv.get(idx[t * 3]), b = this.uv.get(idx[t * 3 + 1]), c = this.uv.get(idx[t * 3 + 2]);
      const den = (b[1] - c[1]) * (a[0] - c[0]) + (c[0] - b[0]) * (a[1] - c[1]);
      if (Math.abs(den) < 1e-14) continue;
      const x0 = Math.max(0, Math.floor((Math.min(a[0], b[0], c[0]) - u0) / cell - 0.5));
      const x1 = Math.min(W - 1, Math.ceil((Math.max(a[0], b[0], c[0]) - u0) / cell - 0.5));
      const y0 = Math.max(0, Math.floor((Math.min(a[1], b[1], c[1]) - v0) / cell - 0.5));
      const y1 = Math.min(H - 1, Math.ceil((Math.max(a[1], b[1], c[1]) - v0) / cell - 0.5));
      for (let cy = y0; cy <= y1; cy++) {
        const py = v0 + (cy + 0.5) * cell;
        for (let cx = x0; cx <= x1; cx++) {
          const px = u0 + (cx + 0.5) * cell;
          const w0 = ((b[1] - c[1]) * (px - c[0]) + (c[0] - b[0]) * (py - c[1])) / den;
          const w1 = ((c[1] - a[1]) * (px - c[0]) + (a[0] - c[0]) * (py - c[1])) / den;
          if (w0 < -1e-7 || w1 < -1e-7 || 1 - w0 - w1 < -1e-7) continue;
          if (cellTri[cy * W + cx] < 0) cellTri[cy * W + cx] = t;
        }
      }
    }
    this.grid = { u0, v0, cell, W, H, cellTri };
    return this.grid;
  }

  // chart (u, v) + height h along the normal -> model space point.
  map(u, v, h, out) {
    const g = this.grid;
    const { pos, idx, adj, vertN } = this.model;
    let cx = Math.floor((u - g.u0) / g.cell), cy = Math.floor((v - g.v0) / g.cell);
    cx = cx < 0 ? 0 : cx >= g.W ? g.W - 1 : cx;
    cy = cy < 0 ? 0 : cy >= g.H ? g.H - 1 : cy;
    let t = g.cellTri[cy * g.W + cx];
    for (let r = 1; t < 0 && r <= 6; r++) {
      let best = Infinity;
      for (let yy = Math.max(0, cy - r); yy <= Math.min(g.H - 1, cy + r); yy++) {
        for (let xx = Math.max(0, cx - r); xx <= Math.min(g.W - 1, cx + r); xx++) {
          const c = g.cellTri[yy * g.W + xx];
          if (c < 0) continue;
          const d = (xx - cx) * (xx - cx) + (yy - cy) * (yy - cy);
          if (d < best) { best = d; t = c; }
        }
      }
    }
    if (t < 0) return false;
    let w0 = 0, w1 = 0, w2 = 0, a, b, c;
    for (let step = 0; step < 24; step++) {
      a = this.uv.get(idx[t * 3]); b = this.uv.get(idx[t * 3 + 1]); c = this.uv.get(idx[t * 3 + 2]);
      const den = (b[1] - c[1]) * (a[0] - c[0]) + (c[0] - b[0]) * (a[1] - c[1]) || 1e-14;
      w0 = ((b[1] - c[1]) * (u - c[0]) + (c[0] - b[0]) * (v - c[1])) / den;
      w1 = ((c[1] - a[1]) * (u - c[0]) + (a[0] - c[0]) * (v - c[1])) / den;
      w2 = 1 - w0 - w1;
      if (w0 >= -1e-6 && w1 >= -1e-6 && w2 >= -1e-6) break;
      // walk across the edge opposite the most negative weight
      const m = w0 < w1 ? (w0 < w2 ? 0 : 2) : (w1 < w2 ? 1 : 2);
      const nb = adj[t * 3 + (m + 1) % 3];
      if (nb < 0 || !this.triSet.has(nb)) break;
      t = nb;
    }
    // off the chart: stay on the nearest edge instead of shooting away
    if (w0 < 0 || w1 < 0 || w2 < 0) {
      w0 = Math.max(0, w0); w1 = Math.max(0, w1); w2 = Math.max(0, w2);
      const ws = w0 + w1 + w2 || 1;
      w0 /= ws; w1 /= ws; w2 /= ws;
    }
    const i0 = idx[t * 3] * 3, i1 = idx[t * 3 + 1] * 3, i2 = idx[t * 3 + 2] * 3;
    let nx = w0 * vertN[i0] + w1 * vertN[i1] + w2 * vertN[i2];
    let ny = w0 * vertN[i0 + 1] + w1 * vertN[i1 + 1] + w2 * vertN[i2 + 1];
    let nz = w0 * vertN[i0 + 2] + w1 * vertN[i1 + 2] + w2 * vertN[i2 + 2];
    const nl = Math.hypot(nx, ny, nz) || 1;
    h /= nl;
    out.x = w0 * pos[i0] + w1 * pos[i1] + w2 * pos[i2] + nx * h;
    out.y = w0 * pos[i0 + 1] + w1 * pos[i1 + 1] + w2 * pos[i2 + 1] + ny * h;
    out.z = w0 * pos[i0 + 2] + w1 * pos[i1 + 2] + w2 * pos[i2 + 2] + nz * h;
    return true;
  }
}

// "Horizontal" text direction on a surface with normal n, turned by angleDeg.
export function surfaceU(n, up, angleDeg = 0) {
  const u = new THREE.Vector3().crossVectors(up, n);
  if (u.lengthSq() < 1e-4) {
    // surface faces straight up or down: fall back to a fixed sideways axis
    const side = Math.abs(up.x) < 0.9 ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 1, 0);
    u.copy(side).addScaledVector(n, -side.dot(n));
  }
  u.normalize();
  if (angleDeg) u.applyAxisAngle(n, angleDeg * Math.PI / 180);
  return u;
}

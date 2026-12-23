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
  constructor(model, seedTri, origin, uDir, accept = null, maxDist = Infinity) {
    this.model = model;
    this.tris = [];
    const V = model.V, U = this.U = new Float64Array(V), W = this.W = new Float64Array(V); // chart position per vertex
    this.inside = new Uint8Array(model.T); // triangles on the chart
    const { pos, idx, faceN, vertN, vtStart, vtTris } = model;

    const n = new THREE.Vector3(faceN[seedTri * 3], faceN[seedTri * 3 + 1], faceN[seedTri * 3 + 2]);
    const u = uDir.clone().addScaledVector(n, -uDir.dot(n));
    if (u.lengthSq() < 1e-10) u.set(1, 0, 0).addScaledVector(n, -n.x);
    if (u.lengthSq() < 1e-10) u.set(0, 1, 0).addScaledVector(n, -n.y);
    u.normalize();
    const v = new THREE.Vector3().crossVectors(n, u);
    this.n = n; this.u = u; this.v = v; this.origin = origin.clone();

    // carries direction (dx, dy, dz) from a plane with normal a to one with normal b
    const F = new Float64Array(3);
    const transport = (d0, d1, d2, ax, ay, az, bx, by, bz) => {
      const c = ax * bx + ay * by + az * bz;
      if (c < -0.999) { F[0] = d0; F[1] = d1; F[2] = d2; return; }
      const wx = ay * bz - az * by, wy = az * bx - ax * bz, wz = ax * by - ay * bx;
      const k = (wx * d0 + wy * d1 + wz * d2) / (1 + c);
      const rx = d0 * c + (wy * d2 - wz * d1) + wx * k;
      const ry = d1 * c + (wz * d0 - wx * d2) + wy * k;
      const rz = d2 * c + (wx * d1 - wy * d0) + wz * k;
      // keep it exactly in the new plane
      const o = rx * bx + ry * by + rz * bz;
      const fx = rx - o * bx, fy = ry - o * by, fz = rz - o * bz;
      const l = Math.hypot(fx, fy, fz) || 1;
      F[0] = fx / l; F[1] = fy / l; F[2] = fz / l;
    };

    const done = new Uint8Array(V), order = []; // charted vertices, nearest first
    const fx = new Float64Array(V), fy = new Float64Array(V), fz = new Float64Array(V); // u axis in the tangent plane of a vertex
    // waiting steps: the vertex, its chart position and the vertex it is reached from (-1 = the seed)
    const heap = new Heap(), sv = [], su = [], sw = [], from = [];
    const nearest = new Float64Array(V).fill(Infinity); // shortest way to a vertex so far
    const wait = (key, vtx, pu, pw, par) => { nearest[vtx] = key; heap.push(key, sv.length); sv.push(vtx); su.push(pu); sw.push(pw); from.push(par); };
    for (let k = 0; k < 3; k++) {
      const vi = idx[seedTri * 3 + k];
      const dx = pos[vi * 3] - origin.x, dy = pos[vi * 3 + 1] - origin.y, dz = pos[vi * 3 + 2] - origin.z;
      const pu = dx * u.x + dy * u.y + dz * u.z, pw = dx * v.x + dy * v.y + dz * v.z;
      wait(Math.hypot(pu, pw), vi, pu, pw, -1);
    }
    const allowed = accept && new Uint8Array(model.T); // 0 = not asked yet, 1 = yes, 2 = no
    const ok = (t) => !accept || (allowed[t] || (allowed[t] = accept(t) ? 1 : 2)) === 1;
    while (heap.size) {
      const step = heap.pop(), p = sv[step];
      if (done[p]) continue;
      done[p] = 1;
      order.push(p);
      const pu = U[p] = su[step], pw = W[p] = sw[step], par = from[step];
      const px = pos[p * 3], py = pos[p * 3 + 1], pz = pos[p * 3 + 2];
      const nx = vertN[p * 3], ny = vertN[p * 3 + 1], nz = vertN[p * 3 + 2];
      if (par < 0) transport(u.x, u.y, u.z, n.x, n.y, n.z, nx, ny, nz);
      else transport(fx[par], fy[par], fz[par], vertN[par * 3], vertN[par * 3 + 1], vertN[par * 3 + 2], nx, ny, nz);
      const ux = fx[p] = F[0], uy = fy[p] = F[1], uz = fz[p] = F[2];
      // v axis = n x u
      const vx = ny * uz - nz * uy, vy = nz * ux - nx * uz, vz = nx * uy - ny * ux;
      const dist = Math.sqrt(pu * pu + pw * pw);
      for (let i = vtStart[p]; i < vtStart[p + 1]; i++) {
        const t = vtTris[i];
        if (!ok(t)) continue;
        for (let k = 0; k < 3; k++) {
          const q = idx[t * 3 + k];
          if (done[q]) continue;
          let ex = pos[q * 3] - px, ey = pos[q * 3 + 1] - py, ez = pos[q * 3 + 2] - pz;
          const len = Math.sqrt(ex * ex + ey * ey + ez * ez);
          const off = ex * nx + ey * ny + ez * nz;
          ex -= off * nx; ey -= off * ny; ez -= off * nz;
          const s = len / (Math.sqrt(ex * ex + ey * ey + ez * ez) || 1);
          const qu = pu + (ex * ux + ey * uy + ez * uz) * s, qw = pw + (ex * vx + ey * vy + ez * vz) * s;
          if (dist + len >= nearest[q] || Math.sqrt(qu * qu + qw * qw) > maxDist) continue;
          wait(dist + len, q, qu, qw, p);
        }
      }
    }
    // triangles that are fully charted and not folded over
    const seen = new Uint8Array(model.T);
    for (const p of order) {
      for (let i = vtStart[p]; i < vtStart[p + 1]; i++) {
        const t = vtTris[i];
        if (seen[t]) continue;
        seen[t] = 1;
        if (!ok(t)) continue;
        const a = idx[t * 3], b = idx[t * 3 + 1], c = idx[t * 3 + 2];
        if (!done[a] || !done[b] || !done[c]) continue;
        if ((U[b] - U[a]) * (W[c] - W[a]) - (U[c] - U[a]) * (W[b] - W[a]) <= 1e-12) continue;
        this.tris.push(t);
        this.inside[t] = 1;
      }
    }

    let umin = Infinity, umax = -Infinity, vmin = Infinity, vmax = -Infinity;
    for (const p of order) {
      if (U[p] < umin) umin = U[p]; if (U[p] > umax) umax = U[p];
      if (W[p] < vmin) vmin = W[p]; if (W[p] > vmax) vmax = W[p];
    }
    Object.assign(this, { umin, umax, vmin, vmax });
  }

  // Raster grid: every cell whose centre is covered remembers a triangle.
  buildGrid(cell) {
    const { idx } = this.model, PU = this.U, PW = this.W;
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
      const i0 = idx[t * 3], i1 = idx[t * 3 + 1], i2 = idx[t * 3 + 2];
      const au = PU[i0], av = PW[i0], bu = PU[i1], bv = PW[i1], cu = PU[i2], cv = PW[i2];
      const den = (bv - cv) * (au - cu) + (cu - bu) * (av - cv);
      if (Math.abs(den) < 1e-14) continue;
      const x0 = Math.max(0, Math.floor((Math.min(au, bu, cu) - u0) / cell - 0.5));
      const x1 = Math.min(W - 1, Math.ceil((Math.max(au, bu, cu) - u0) / cell - 0.5));
      const y0 = Math.max(0, Math.floor((Math.min(av, bv, cv) - v0) / cell - 0.5));
      const y1 = Math.min(H - 1, Math.ceil((Math.max(av, bv, cv) - v0) / cell - 0.5));
      for (let cy = y0; cy <= y1; cy++) {
        const py = v0 + (cy + 0.5) * cell;
        for (let cx = x0; cx <= x1; cx++) {
          const px = u0 + (cx + 0.5) * cell;
          const w0 = ((bv - cv) * (px - cu) + (cu - bu) * (py - cv)) / den;
          const w1 = ((cv - av) * (px - cu) + (au - cu) * (py - cv)) / den;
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
    const { pos, idx, adj, vertN } = this.model, { U, W } = this;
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
    let w0 = 0, w1 = 0, w2 = 0;
    for (let step = 0; step < 24; step++) {
      const a = idx[t * 3], b = idx[t * 3 + 1], c = idx[t * 3 + 2];
      const den = (W[b] - W[c]) * (U[a] - U[c]) + (U[c] - U[b]) * (W[a] - W[c]) || 1e-14;
      w0 = ((W[b] - W[c]) * (u - U[c]) + (U[c] - U[b]) * (v - W[c])) / den;
      w1 = ((W[c] - W[a]) * (u - U[c]) + (U[a] - U[c]) * (v - W[c])) / den;
      w2 = 1 - w0 - w1;
      if (w0 >= -1e-6 && w1 >= -1e-6 && w2 >= -1e-6) break;
      // walk across the edge opposite the most negative weight
      const m = w0 < w1 ? (w0 < w2 ? 0 : 2) : (w1 < w2 ? 1 : 2);
      const nb = adj[t * 3 + (m + 1) % 3];
      if (nb < 0 || !this.inside[nb]) break;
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

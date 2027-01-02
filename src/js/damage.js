// Battle damage: scratches, dents and bullet hits carved into the model.
// After build-a-tiny-war-doggo, reworked for any triangle mesh: the marks are
// scattered evenly over the surface (so many per cm²), the mesh is refined
// only where they fall, and the vertices there are pushed in along their
// normals. The clean mesh is left alone; this makes a damaged copy.
import * as THREE from 'three';
import { DoubleSide } from 'three';
import { subdivide, buildTopology } from './meshprep.js';

/** How many of each per cm², and how large on average (mm: length of a scratch, width of the others). */
export const DAMAGE_DEFAULTS = {
  scratches: 0, scratchSize: 8, dents: 0, dentSize: 4, bullets: 0, bulletSize: 2.5,
  depth: 0.35, keepClear: true, gap: 0.5, seed: 1,
};
/**
 * The starting settings for a model of this diagonal (mm). The sizes above
 * suit a large print; a miniature gets marks to its own scale.
 */
export function damageDefaults(diag) {
  const r = (v) => Math.round(v * 100) / 100, D = DAMAGE_DEFAULTS;
  return {
    ...D,
    scratchSize: r(Math.min(D.scratchSize, Math.max(0.5, diag * 0.15))),
    dentSize: r(Math.min(D.dentSize, Math.max(0.3, diag * 0.07))),
    bulletSize: r(Math.min(D.bulletSize, Math.max(0.3, diag * 0.045))),
    depth: r(Math.min(D.depth, Math.max(0.05, diag * 0.01))),
    gap: r(Math.min(D.gap, Math.max(0.1, diag * 0.02))),
  };
}
export const DAMAGE_KINDS = ['scratches', 'dents', 'bullets'];
export const hasDamage = (s) => s.scratches > 0 || s.dents > 0 || s.bullets > 0;

const MAX_WORN_TRIS = 2000000;
const MIN_RES = 0.1; // finest edge length, mm
const THIN = 0.4; // a mark goes no deeper than this share of the wall under it

/** Random number in [0, 1) that depends only on its three inputs. */
export function hash(x, y, k = 0) {
  let h = (x | 0) * 374761393 + (y | 0) * 668265263 + (k | 0) * 1274126177;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

/** How many marks a surface of mm2 gets at perCm2. */
export const countOn = (perCm2, mm2) => (perCm2 > 0 ? Math.max(1, Math.round((perCm2 * mm2) / 100)) : 0);

/** Total surface area of the model (mm²), kept with the model. */
export function surfaceArea(model) {
  if (model._areaTable) return model._areaTable.total;
  const { pos, idx, T } = model, cum = new Float64Array(T);
  let total = 0;
  for (let t = 0; t < T; t++) {
    const a = idx[t * 3] * 3, b = idx[t * 3 + 1] * 3, c = idx[t * 3 + 2] * 3;
    const e1x = pos[b] - pos[a], e1y = pos[b + 1] - pos[a + 1], e1z = pos[b + 2] - pos[a + 2];
    const e2x = pos[c] - pos[a], e2y = pos[c + 1] - pos[a + 1], e2z = pos[c + 2] - pos[a + 2];
    total += Math.hypot(e1y * e2z - e1z * e2y, e1z * e2x - e1x * e2z, e1x * e2y - e1y * e2x) / 2;
    cum[t] = total;
  }
  model._areaTable = { cum, total };
  return total;
}

function pickTri(cum, x) {
  let lo = 0, hi = cum.length - 1;
  while (lo < hi) { const m = (lo + hi) >> 1; if (cum[m] < x) lo = m + 1; else hi = m; }
  return lo;
}

// ------------------------------------------------------------ marks

// Each kind: its salt (so the kinds scatter apart), how large it is, how far
// it reaches, how fine the mesh has to be and how it is carved.
const KINDS = {
  dents: {
    salt: 100,
    make(S, r, deep) {
      const R = (S.dentSize / 2) * (0.6 + r(3) * 0.8), an = r(5) * 3;
      return { R, squash: 0.6 + r(4) * 0.4, c: Math.cos(an), s: Math.sin(an), deep: deep * 0.9, reach: R * 1.1, res: R / 6 };
    },
    near: (m, a, b, pad) => Math.hypot(a, b) < m.reach + pad,
    height(m, x, y) {
      const a = x * m.c - y * m.s, b = x * m.s + y * m.c, q = Math.hypot(a, b / m.squash) / m.R;
      return q < 1 ? -m.deep * (1 - q * q) ** 2 : 0;
    },
    dots: (m) => [[0, 0, m.reach]],
  },
  bullets: {
    salt: 200,
    make(S, r, deep) {
      const R = (S.bulletSize / 2) * (0.75 + r(3) * 0.5);
      return { R, ph: r(4) * 6, deep: deep * 1.6, rim: deep * 0.3, reach: R * 1.6, res: R / 5 };
    },
    near: (m, a, b, pad) => Math.hypot(a, b) < m.reach + pad,
    height(m, a, b) {
      const q = Math.hypot(a, b) / (m.R * (1 + 0.07 * Math.sin(Math.atan2(b, a) * 3 + m.ph)));
      if (q < 1) return -m.deep * Math.sqrt(1 - q * q);
      if (q < 1.6) return m.rim * Math.sin(((q - 1) / 0.6) * Math.PI);
      return 0;
    },
    dots: (m) => [[0, 0, m.reach]],
  },
  scratches: {
    salt: 300,
    make(S, r, deep) {
      const len = S.scratchSize * (0.4 + r(3) ** 2 * 1.8), an = (r(4) - 0.5) * 2.4 + 0.7;
      const wd = Math.max(0.2, S.scratchSize * (0.02 + r(5) * 0.035));
      return {
        len, wd, c: Math.cos(an), s: Math.sin(an), bow: ((r(7) - 0.5) * 0.25) / S.scratchSize,
        deep: deep * (0.5 + 0.7 * r(6)), reach: len / 2 + wd, res: wd / 2,
      };
    },
    near(m, a, b, pad) {
      const u = a * m.c + b * m.s, v = -a * m.s + b * m.c - m.bow * u * u;
      return Math.abs(u) < m.len / 2 + pad && Math.abs(v) < m.wd + pad;
    },
    height(m, a, b) {
      const u = a * m.c + b * m.s, v = -a * m.s + b * m.c - m.bow * u * u, q = 1 - (u / (m.len / 2)) ** 2;
      if (q <= 0) return 0;
      const k = Math.abs(v) / (m.wd * (0.35 + 0.65 * q));
      return k < 1 ? -m.deep * (1 - k) * Math.min(1, q * 1.6) : 0;
    },
    // points along the groove, for keeping clear of letters and symbols
    dots(m) {
      const out = [], n = Math.max(2, Math.ceil(m.len / Math.max(0.5, m.wd * 2)));
      for (let i = 0; i <= n; i++) {
        const u = (i / n - 0.5) * m.len, v = m.bow * u * u;
        out.push([u * m.c - v * m.s, u * m.s + v * m.c, m.wd]);
      }
      return out;
    },
  },
};

/**
 * Scatters the marks over the model. Mark number t of a kind always draws
 * the same random numbers, so more or fewer marks leave the others in place.
 * blocked(x, y, z, r): true where a mark of radius r must not go.
 */
export function scatter(model, S, blocked = null) {
  const area = surfaceArea(model), { cum } = model._areaTable, { pos, idx, faceN } = model;
  const seed = (S.seed | 0) * 101, marks = [], counts = {};
  const ray = new THREE.Ray(), far = model.diag;
  for (const kind of DAMAGE_KINDS) {
    const K = KINDS[kind], count = countOn(S[kind], area);
    counts[kind] = 0;
    for (let t = 0; counts[kind] < count && t < count * 60 + 300; t++) {
      const r = (k) => hash(t, K.salt + k, seed);
      const tri = pickTri(cum, r(0) * area);
      let w1 = r(1), w2 = r(2);
      if (w1 + w2 > 1) { w1 = 1 - w1; w2 = 1 - w2; }
      const a = idx[tri * 3] * 3, b = idx[tri * 3 + 1] * 3, c = idx[tri * 3 + 2] * 3, w0 = 1 - w1 - w2;
      const p = [0, 1, 2].map((k) => pos[a + k] * w0 + pos[b + k] * w1 + pos[c + k] * w2);
      const n = [faceN[tri * 3], faceN[tri * 3 + 1], faceN[tri * 3 + 2]];
      // a frame on the surface, from the model's own up (or x where that is the normal)
      const ref = Math.abs(n[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0], d = ref[0] * n[0] + ref[1] * n[1] + ref[2] * n[2];
      let u = [ref[0] - n[0] * d, ref[1] - n[1] * d, ref[2] - n[2] * d];
      const ul = Math.hypot(...u); u = u.map((x) => x / ul);
      const v = [n[1] * u[2] - n[2] * u[1], n[2] * u[0] - n[0] * u[2], n[0] * u[1] - n[1] * u[0]];
      const m = { kind, tri, p, n, u, v, ...K.make(S, r, S.depth) };
      if (blocked && K.dots(m).some(([x, y, rad]) => blocked(p[0] + u[0] * x + v[0] * y, p[1] + u[1] * x + v[1] * y, p[2] + u[2] * x + v[2] * y, rad))) continue;
      // no deeper than a share of the wall under it
      ray.origin.set(p[0] - n[0] * 1e-3, p[1] - n[1] * 1e-3, p[2] - n[2] * 1e-3);
      ray.direction.set(-n[0], -n[1], -n[2]);
      const hit = model.bvh.raycastFirst(ray, DoubleSide, 0, far);
      m.cap = hit ? hit.distance * THIN : Infinity;
      if (m.deep > m.cap) { const k = m.cap / m.deep; m.deep *= k; if (m.rim) m.rim *= k; }
      m.cap = Math.min(m.cap, m.deep * 1.5);
      marks.push(m);
      counts[kind]++;
    }
  }
  return { marks, counts, area };
}

// ------------------------------------------------------------ building

// marks by grid cell, each entered in every cell its reach (plus pad) touches
function markGrid(marks, pad) {
  let big = 0;
  for (const m of marks) big = Math.max(big, m.reach);
  const cell = Math.max(1, Math.min(big + pad, 4)), cells = new Map();
  const key = (i, j, k) => (i * 73856093) ^ (j * 19349663) ^ (k * 83492791);
  for (const m of marks) {
    const r = m.reach + pad, [x, y, z] = m.p;
    for (let i = Math.floor((x - r) / cell); i <= Math.floor((x + r) / cell); i++)
      for (let j = Math.floor((y - r) / cell); j <= Math.floor((y + r) / cell); j++)
        for (let k = Math.floor((z - r) / cell); k <= Math.floor((z + r) / cell); k++) {
          const h = key(i, j, k);
          let list = cells.get(h);
          if (!list) cells.set(h, list = []);
          list.push(m);
        }
  }
  return (x, y, z) => cells.get(key(Math.floor(x / cell), Math.floor(y / cell), Math.floor(z / cell)));
}

function longestEdge(pos, idx) {
  let best = 0;
  for (let t = 0; t < idx.length; t += 3) {
    for (let e = 0; e < 3; e++) {
      const a = idx[t + e] * 3, b = idx[t + (e + 1) % 3] * 3;
      best = Math.max(best, (pos[a] - pos[b]) ** 2 + (pos[a + 1] - pos[b + 1]) ** 2 + (pos[a + 2] - pos[b + 2]) ** 2);
    }
  }
  return Math.sqrt(best);
}

/**
 * The damaged copy of the model: { pos, idx, parent, start, kids, counts, area, simplified }.
 * parent: the clean triangle each damaged triangle came from; the pieces of
 * clean triangle t are kids[start[t]] to kids[start[t + 1] - 1].
 */
export function buildWorn(model, S, blocked = null) {
  const { marks, counts, area } = scatter(model, S, blocked);
  if (!marks.length) return null;

  // how fine the mesh has to be, and coarser if that would be too many triangles
  let need = model.T;
  for (const m of marks) {
    m.res = Math.max(MIN_RES, m.res);
    need += (Math.PI * m.reach * m.reach * (m.kind === 'scratches' ? (4 * m.wd) / (Math.PI * m.reach) : 1) / (m.res * m.res)) * 2.3;
  }
  const simplified = need > MAX_WORN_TRIS;
  if (simplified) { const k = Math.sqrt(need / MAX_WORN_TRIS); for (const m of marks) m.res *= k; }

  const half = longestEdge(model.pos, model.idx) / 2;
  const near = markGrid(marks, half);
  const lenAt = (x, y, z, h) => {
    const list = near(x, y, z);
    if (!list) return Infinity;
    let best = Infinity;
    for (const m of list) {
      if (m.res >= best) continue;
      const dx = x - m.p[0], dy = y - m.p[1], dz = z - m.p[2];
      const dn = dx * m.n[0] + dy * m.n[1] + dz * m.n[2];
      if (Math.abs(dn) > h + m.reach * 0.3 + 0.3) continue; // other side of a wall
      const a = dx * m.u[0] + dy * m.u[1] + dz * m.u[2], b = dx * m.v[0] + dy * m.v[1] + dz * m.v[2];
      if (KINDS[m.kind].near(m, a, b, h)) best = m.res;
    }
    return best;
  };
  const fine = subdivide(model.pos, model.idx, Infinity, MAX_WORN_TRIS, 16, lenAt);
  const { pos, idx, parent } = fine;
  const T = idx.length / 3, V = pos.length / 3;
  const { adj, faceN, cent, vertN } = buildTopology(pos, idx);

  // clean triangle -> its pieces
  const start = new Uint32Array(model.T + 1);
  for (let t = 0; t < T; t++) start[parent[t] + 1]++;
  for (let t = 0; t < model.T; t++) start[t + 1] += start[t];
  const fill = start.slice(0, model.T), kids = new Uint32Array(T);
  for (let t = 0; t < T; t++) kids[fill[parent[t]]++] = t;

  const h = new Float32Array(V), cap = new Float32Array(V).fill(Infinity);
  const triSeen = new Int32Array(T).fill(-1), vertSeen = new Int32Array(V).fill(-1);
  marks.forEach((m, mi) => {
    const K = KINDS[m.kind], [px, py, pz] = m.p, [nx, ny, nz] = m.n;
    // the piece of the clicked triangle nearest the mark
    let seed = -1, bestD = Infinity;
    for (let i = start[m.tri]; i < start[m.tri + 1]; i++) {
      const t = kids[i], d = (cent[t * 3] - px) ** 2 + (cent[t * 3 + 1] - py) ** 2 + (cent[t * 3 + 2] - pz) ** 2;
      if (d < bestD) { bestD = d; seed = t; }
    }
    if (seed < 0) return;
    // grow over neighbours that lie within reach and face the same way
    const reach = m.reach + 2 * m.res, out = [seed];
    triSeen[seed] = mi;
    for (let i = 0; i < out.length; i++) {
      const t = out[i];
      for (let e = 0; e < 3; e++) {
        const nb = adj[t * 3 + e];
        if (nb < 0 || triSeen[nb] === mi) continue;
        triSeen[nb] = mi;
        if (faceN[nb * 3] * nx + faceN[nb * 3 + 1] * ny + faceN[nb * 3 + 2] * nz < 0.5) continue;
        const dx = cent[nb * 3] - px, dy = cent[nb * 3 + 1] - py, dz = cent[nb * 3 + 2] - pz;
        if (Math.abs(dx * nx + dy * ny + dz * nz) > reach) continue;
        const a = dx * m.u[0] + dy * m.u[1] + dz * m.u[2], b = dx * m.v[0] + dy * m.v[1] + dz * m.v[2];
        if (!K.near(m, a, b, 2 * m.res)) continue;
        out.push(nb);
      }
    }
    for (const t of out) {
      for (let k = 0; k < 3; k++) {
        const vi = idx[t * 3 + k];
        if (vertSeen[vi] === mi) continue;
        vertSeen[vi] = mi;
        if (vertN[vi * 3] * nx + vertN[vi * 3 + 1] * ny + vertN[vi * 3 + 2] * nz < 0.5) continue;
        const dx = pos[vi * 3] - px, dy = pos[vi * 3 + 1] - py, dz = pos[vi * 3 + 2] - pz;
        const a = dx * m.u[0] + dy * m.u[1] + dz * m.u[2], b = dx * m.v[0] + dy * m.v[1] + dz * m.v[2];
        const dh = K.height(m, a, b);
        if (!dh) continue;
        h[vi] += dh;
        if (m.cap < cap[vi]) cap[vi] = m.cap;
      }
    }
  });
  for (let v = 0; v < V; v++) {
    if (!h[v]) continue;
    const d = Math.max(h[v], -cap[v]);
    pos[v * 3] += vertN[v * 3] * d; pos[v * 3 + 1] += vertN[v * 3 + 1] * d; pos[v * 3 + 2] += vertN[v * 3 + 2] * d;
  }
  return { pos, idx, parent, start, kids, counts, area, simplified };
}

/**
 * blocked(x, y, z, r) for scatter: true within r + gap of any of the given
 * points (model space, flat xyz arrays).
 */
export function keepClearOf(pointSets, gap) {
  const cell = 2, cells = new Map();
  const key = (i, j, k) => (i * 73856093) ^ (j * 19349663) ^ (k * 83492791);
  let any = false;
  for (const pts of pointSets) {
    for (let i = 0; i < pts.length; i += 3) {
      const h = key(Math.floor(pts[i] / cell), Math.floor(pts[i + 1] / cell), Math.floor(pts[i + 2] / cell));
      let list = cells.get(h);
      if (!list) cells.set(h, list = []);
      list.push(pts[i], pts[i + 1], pts[i + 2]);
      any = true;
    }
  }
  if (!any) return null;
  return (x, y, z, r) => {
    const R = r + gap, R2 = R * R;
    for (let i = Math.floor((x - R) / cell); i <= Math.floor((x + R) / cell); i++)
      for (let j = Math.floor((y - R) / cell); j <= Math.floor((y + R) / cell); j++)
        for (let k = Math.floor((z - R) / cell); k <= Math.floor((z + R) / cell); k++) {
          const list = cells.get(key(i, j, k));
          if (!list) continue;
          for (let q = 0; q < list.length; q += 3) if ((list[q] - x) ** 2 + (list[q + 1] - y) ** 2 + (list[q + 2] - z) ** 2 < R2) return true;
        }
    return false;
  };
}

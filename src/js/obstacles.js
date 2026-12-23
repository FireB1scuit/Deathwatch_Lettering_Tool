// Keeps lettering clear of symbols: knows which spots on the model are covered
// by a symbol, or closer to one than the wanted gap.
import * as THREE from 'three';

const R = 80; // a footprint is a grid of R x R cells
const footprints = new WeakMap(); // base geometry -> filled cells

// The outline of a symbol seen from above, with everything inside it filled in.
function footprint(base) {
  if (footprints.has(base)) return footprints.get(base);
  const { pos, idx } = base, N = R + 2, on = new Uint8Array(N * N); // one empty cell all round
  const at = (v) => (v + 0.5) * R + 1;
  for (let t = 0; t < idx.length; t += 3) {
    const [ax, ay, bx, by, cx, cy] = [0, 1, 2].flatMap((k) => [at(pos[idx[t + k] * 3]), at(pos[idx[t + k] * 3 + 1])]);
    for (const [x, y] of [[ax, ay], [bx, by], [cx, cy]]) on[Math.min(R, Math.max(1, Math.floor(y))) * N + Math.min(R, Math.max(1, Math.floor(x)))] = 1;
    const den = (by - cy) * (ax - cx) + (cx - bx) * (ay - cy);
    if (Math.abs(den) < 1e-9) continue;
    for (let y = Math.max(1, Math.floor(Math.min(ay, by, cy))); y <= Math.min(R, Math.max(ay, by, cy)); y++) {
      for (let x = Math.max(1, Math.floor(Math.min(ax, bx, cx))); x <= Math.min(R, Math.max(ax, bx, cx)); x++) {
        const px = x + 0.5, py = y + 0.5;
        const w0 = ((by - cy) * (px - cx) + (cx - bx) * (py - cy)) / den, w1 = ((cy - ay) * (px - cx) + (ax - cx) * (py - cy)) / den;
        if (w0 >= 0 && w1 >= 0 && w0 + w1 <= 1) on[y * N + x] = 1;
      }
    }
  }
  // whatever cannot be reached from outside is inside
  const out = new Uint8Array(N * N), todo = [0];
  out[0] = 1;
  while (todo.length) {
    const c = todo.pop(), x = c % N, y = (c / N) | 0;
    for (const [i, j] of [[x - 1, y], [x + 1, y], [x, y - 1], [x, y + 1]]) {
      const k = j * N + i;
      if (i < 0 || j < 0 || i >= N || j >= N || out[k] || on[k]) continue;
      out[k] = 1;
      todo.push(k);
    }
  }
  const cells = [];
  for (let y = 1; y <= R; y++) for (let x = 1; x <= R; x++) if (!out[y * N + x]) cells.push((x - 0.5) / R - 0.5, (y - 0.5) / R - 0.5);
  footprints.set(base, cells);
  return cells;
}

export class Obstacles {
  constructor(model, symbols, gap) {
    this.list = symbols.filter((o) => o.place).map((o) => {
      const { x: sx, y: sy } = o.mesh.scale, cells = footprint(o.base);
      const near = gap + Math.max(sx, sy) / R * 0.75; // half a cell of slack, so the samples leave no holes
      const pts = new Float32Array(cells.length / 2 * 3), hash = new Map(), q = new THREE.Vector3(), box = new THREE.Box3();
      for (let i = 0, k = 0; i < cells.length; i += 2, k += 3) {
        o.place(cells[i] * sx, cells[i + 1] * sy, 0, q);
        if (!o.warped) { const c = model.closest(q); if (c) q.copy(c.point); } // a rigid symbol hovers: look below it
        pts[k] = q.x; pts[k + 1] = q.y; pts[k + 2] = q.z;
        box.expandByPoint(q);
        const key = this.key(q.x, q.y, q.z, near);
        if (hash.has(key)) hash.get(key).push(k); else hash.set(key, [k]);
      }
      return { near, pts, hash, box: box.expandByScalar(near) };
    });
  }

  key(x, y, z, size) {
    return ((Math.floor(x / size) + 4096) * 8192 + Math.floor(y / size) + 4096) * 8192 + Math.floor(z / size) + 4096;
  }

  // is this point on the surface taken?
  hits(p) {
    for (const { near, pts, hash, box } of this.list) {
      if (p.x < box.min.x || p.x > box.max.x || p.y < box.min.y || p.y > box.max.y || p.z < box.min.z || p.z > box.max.z) continue;
      const n2 = near * near;
      for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) for (let k = -1; k <= 1; k++) {
        const cell = hash.get(this.key(p.x + i * near, p.y + j * near, p.z + k * near, near));
        if (!cell) continue;
        for (const o of cell) if ((pts[o] - p.x) ** 2 + (pts[o + 1] - p.y) ** 2 + (pts[o + 2] - p.z) ** 2 < n2) return true;
      }
    }
    return false;
  }

  // The stretches between x0 and x1 where a line of letters standing on y has nothing in its way.
  // chart: anything with map(u, v, h, out).
  clear(chart, x0, x1, y, size) {
    const n = Math.max(1, Math.ceil((x1 - x0) / (size / 10))), ROWS = 7, q = new THREE.Vector3(), out = [];
    let start = null, last = x0;
    for (let i = 0; i <= n; i++) {
      const x = x0 + (x1 - x0) * i / n;
      let free = true;
      for (let r = 0; free && r <= ROWS; r++) if (chart.map(x, y + size * r / ROWS, 0, q) && this.hits(q)) free = false;
      if (free && start === null) start = x;
      if (!free && start !== null) { out.push([start, last]); start = null; }
      last = x;
    }
    if (start !== null) out.push([start, x1]);
    return out;
  }
}

export const obstaclesFor = (model, symbols, s) => (s.avoid && symbols.length ? new Obstacles(model, symbols, s.mSymbol) : null);

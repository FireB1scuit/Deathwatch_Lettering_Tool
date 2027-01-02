// Mesh preparation helpers: welding a triangle soup, adaptive subdivision,
// adjacency and normals. Everything works on plain typed arrays.

// soup: Float32Array, 9 floats per triangle -> { pos, idx } indexed mesh.
export function weldSoup(soup) {
  const n = soup.length / 3;
  let minX = Infinity, minY = Infinity, minZ = Infinity, maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
  for (let i = 0; i < n; i++) {
    const x = soup[i * 3], y = soup[i * 3 + 1], z = soup[i * 3 + 2];
    if (x < minX) minX = x; if (x > maxX) maxX = x;
    if (y < minY) minY = y; if (y > maxY) maxY = y;
    if (z < minZ) minZ = z; if (z > maxZ) maxZ = z;
  }
  const ext = Math.max(maxX - minX, maxY - minY, maxZ - minZ) || 1;
  const q = 131071 / ext;
  const map = new Map();
  const pos = [];
  const raw = new Uint32Array(n);
  for (let i = 0; i < n; i++) {
    const x = soup[i * 3], y = soup[i * 3 + 1], z = soup[i * 3 + 2];
    const key = (Math.round((x - minX) * q) * 131072 + Math.round((y - minY) * q)) * 131072 + Math.round((z - minZ) * q);
    let v = map.get(key);
    if (v === undefined) {
      v = pos.length / 3;
      pos.push(x, y, z);
      map.set(key, v);
    }
    raw[i] = v;
  }
  // drop degenerate triangles
  const idx = [];
  for (let t = 0; t < n / 3; t++) {
    const a = raw[t * 3], b = raw[t * 3 + 1], c = raw[t * 3 + 2];
    if (a !== b && b !== c && c !== a) idx.push(a, b, c);
  }
  return { pos: new Float32Array(pos), idx: new Uint32Array(idx) };
}

// Split every edge longer than maxLen until none are left (crack free, the
// midpoint of a shared edge is shared). lenAt(x, y, z, half), if given, is
// the wanted edge length near the middle of an edge, half its length away at
// most (Infinity: leave it); the
// shorter of it and maxLen counts. parent: the input triangle each output
// triangle came from.
export function subdivide(posIn, idxIn, maxLen, maxTris = Infinity, maxPasses = 12, lenAt = null) {
  const pos = Array.from(posIn);
  let idx = idxIn;
  let parent = null; // null = identity
  const L2 = maxLen * maxLen;
  for (let pass = 0; pass < maxPasses; pass++) {
    if (idx.length / 3 > maxTris) break;
    const V = pos.length / 3;
    const mids = new Map();
    const mid = (a, b) => {
      const dx = pos[a * 3] - pos[b * 3], dy = pos[a * 3 + 1] - pos[b * 3 + 1], dz = pos[a * 3 + 2] - pos[b * 3 + 2];
      const d2 = dx * dx + dy * dy + dz * dz;
      if (d2 <= L2) {
        if (!lenAt) return -1;
        const l = lenAt((pos[a * 3] + pos[b * 3]) / 2, (pos[a * 3 + 1] + pos[b * 3 + 1]) / 2, (pos[a * 3 + 2] + pos[b * 3 + 2]) / 2, Math.sqrt(d2) / 2);
        if (d2 <= l * l) return -1;
      }
      const key = a < b ? a * V + b : b * V + a;
      let m = mids.get(key);
      if (m === undefined) {
        m = pos.length / 3;
        pos.push((pos[a * 3] + pos[b * 3]) / 2, (pos[a * 3 + 1] + pos[b * 3 + 1]) / 2, (pos[a * 3 + 2] + pos[b * 3 + 2]) / 2);
        mids.set(key, m);
      }
      return m;
    };
    const out = [];
    const par = [];
    // p-q and q-r are split
    const two = (p, q, r, mpq, mqr) => out.push(mpq, q, mqr, p, mpq, mqr, p, mqr, r);
    for (let t = 0; t < idx.length; t += 3) {
      const a = idx[t], b = idx[t + 1], c = idx[t + 2];
      const before = out.length;
      const ab = mid(a, b), bc = mid(b, c), ca = mid(c, a);
      const k = (ab >= 0 ? 1 : 0) + (bc >= 0 ? 2 : 0) + (ca >= 0 ? 4 : 0);
      switch (k) {
        case 0: out.push(a, b, c); break;
        case 1: out.push(a, ab, c, ab, b, c); break;
        case 2: out.push(a, b, bc, a, bc, c); break;
        case 4: out.push(a, b, ca, ca, b, c); break;
        case 3: two(a, b, c, ab, bc); break;
        case 6: two(b, c, a, bc, ca); break;
        case 5: two(c, a, b, ca, ab); break;
        default: out.push(a, ab, ca, ab, b, bc, ca, bc, c, ab, bc, ca);
      }
      const from = parent ? parent[t / 3] : t / 3;
      for (let k = before; k < out.length; k += 3) par.push(from);
    }
    if (!mids.size) break;
    idx = Uint32Array.from(out);
    parent = Uint32Array.from(par);
  }
  if (!parent) { parent = new Uint32Array(idx.length / 3); for (let t = 0; t < parent.length; t++) parent[t] = t; }
  return { pos: new Float32Array(pos), idx: idx instanceof Uint32Array ? idx : Uint32Array.from(idx), parent };
}

// adjacency (neighbour across edge k -> k+1), face normals, centroids,
// area weighted vertex normals.
export function buildTopology(pos, idx) {
  const T = idx.length / 3, V = pos.length / 3;
  const adj = new Int32Array(T * 3).fill(-1);
  const faceN = new Float32Array(T * 3);
  const cent = new Float32Array(T * 3);
  const vertN = new Float32Array(V * 3);
  const edges = new Map();
  for (let t = 0; t < T; t++) {
    const a = idx[t * 3], b = idx[t * 3 + 1], c = idx[t * 3 + 2];
    const ax = pos[a * 3], ay = pos[a * 3 + 1], az = pos[a * 3 + 2];
    const e1x = pos[b * 3] - ax, e1y = pos[b * 3 + 1] - ay, e1z = pos[b * 3 + 2] - az;
    const e2x = pos[c * 3] - ax, e2y = pos[c * 3 + 1] - ay, e2z = pos[c * 3 + 2] - az;
    let nx = e1y * e2z - e1z * e2y, ny = e1z * e2x - e1x * e2z, nz = e1x * e2y - e1y * e2x;
    for (const v of [a, b, c]) { vertN[v * 3] += nx; vertN[v * 3 + 1] += ny; vertN[v * 3 + 2] += nz; }
    const l = Math.hypot(nx, ny, nz) || 1;
    faceN[t * 3] = nx / l; faceN[t * 3 + 1] = ny / l; faceN[t * 3 + 2] = nz / l;
    cent[t * 3] = ax + (e1x + e2x) / 3; cent[t * 3 + 1] = ay + (e1y + e2y) / 3; cent[t * 3 + 2] = az + (e1z + e2z) / 3;
    for (let e = 0; e < 3; e++) {
      const p = idx[t * 3 + e], q = idx[t * 3 + (e + 1) % 3];
      const key = p < q ? p * V + q : q * V + p;
      const other = edges.get(key);
      if (other === undefined) edges.set(key, t * 3 + e);
      else if (other >= 0) {
        adj[t * 3 + e] = (other / 3) | 0;
        adj[other] = t;
        edges.set(key, -1); // non-manifold extras are ignored
      }
    }
  }
  for (let v = 0; v < V; v++) {
    const l = Math.hypot(vertN[v * 3], vertN[v * 3 + 1], vertN[v * 3 + 2]) || 1;
    vertN[v * 3] /= l; vertN[v * 3 + 1] /= l; vertN[v * 3 + 2] /= l;
  }
  // vertex -> incident triangles (compressed rows)
  const vtStart = new Uint32Array(V + 1);
  for (let i = 0; i < idx.length; i++) vtStart[idx[i] + 1]++;
  for (let v = 0; v < V; v++) vtStart[v + 1] += vtStart[v];
  const fill = vtStart.slice(0, V);
  const vtTris = new Uint32Array(idx.length);
  for (let i = 0; i < idx.length; i++) vtTris[fill[idx[i]]++] = (i / 3) | 0;
  return { adj, faceN, cent, vertN, vtStart, vtTris };
}

// directed edges without an opposite twin -> flat array of (a, b) pairs
export function boundaryEdges(idx, V) {
  const set = new Set();
  for (let t = 0; t < idx.length; t += 3) {
    for (let e = 0; e < 3; e++) set.add(idx[t + e] * V + idx[t + (e + 1) % 3]);
  }
  const out = [];
  for (let t = 0; t < idx.length; t += 3) {
    for (let e = 0; e < 3; e++) {
      const a = idx[t + e], b = idx[t + (e + 1) % 3];
      if (!set.has(b * V + a)) out.push(a, b);
    }
  }
  return Uint32Array.from(out);
}

export function soupFromIndexed(pos, idx) {
  const out = new Float32Array(idx.length * 3);
  for (let i = 0; i < idx.length; i++) {
    const v = idx[i] * 3;
    out[i * 3] = pos[v]; out[i * 3 + 1] = pos[v + 1]; out[i * 3 + 2] = pos[v + 2];
  }
  return out;
}

// The main model: an indexed working mesh with adjacency, a per-triangle
// region id (the painted lettering regions) and a BVH for picking. It can
// carry a battle-damaged copy ("worn"), which is shown and exported instead
// while every tool keeps working on the clean mesh.
import * as THREE from 'three';
import { MeshBVH } from 'three-mesh-bvh';
import { buildTopology, soupFromIndexed } from './meshprep.js';

// Triangle soup with white per-triangle colours and smooth shading, except
// across sharp edges.
export function surfaceGeometry(pos, idx, faceN, vertN) {
  const T = idx.length / 3;
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(soupFromIndexed(pos, idx), 3));
  geo.setAttribute('color', new THREE.BufferAttribute(new Uint8Array(T * 9).fill(255), 3, true));
  const normals = new Float32Array(T * 9);
  for (let t = 0; t < T; t++) {
    const fx = faceN[t * 3], fy = faceN[t * 3 + 1], fz = faceN[t * 3 + 2];
    for (let k = 0; k < 3; k++) {
      const v = idx[t * 3 + k] * 3;
      const smooth = vertN[v] * fx + vertN[v + 1] * fy + vertN[v + 2] * fz > 0.82;
      normals[t * 9 + k * 3] = smooth ? vertN[v] : fx;
      normals[t * 9 + k * 3 + 1] = smooth ? vertN[v + 1] : fy;
      normals[t * 9 + k * 3 + 2] = smooth ? vertN[v + 2] : fz;
    }
  }
  geo.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  return geo;
}

export class MainModel {
  constructor(pos, idx, material) {
    this.pos = pos;
    this.idx = idx;
    this.T = idx.length / 3;
    this.V = pos.length / 3;
    Object.assign(this, buildTopology(pos, idx));
    this.triRegion = new Uint16Array(this.T);

    const geo = surfaceGeometry(pos, idx, this.faceN, this.vertN);
    this.colors = geo.attributes.color.array;
    geo.computeBoundingBox();
    geo.computeBoundingSphere();
    this.bvh = new MeshBVH(geo, { indirect: true });
    geo.boundsTree = this.bvh;
    this.geometry = geo;
    this.mesh = new THREE.Mesh(geo, material);
    this.mesh.castShadow = true;
    this.mesh.receiveShadow = true;
    this.diag = geo.boundingBox.getSize(new THREE.Vector3()).length();
  }

  dispose() {
    this.clearWorn();
    this.geometry.dispose();
  }

  // Shows (and exports) a damaged copy: { pos, idx, parent } with parent the
  // clean triangle each worn triangle came from.
  setWorn(worn) {
    this.clearWorn();
    const topo = buildTopology(worn.pos, worn.idx);
    const geo = surfaceGeometry(worn.pos, worn.idx, topo.faceN, topo.vertN);
    geo.computeBoundingBox();
    geo.computeBoundingSphere();
    const mesh = new THREE.Mesh(geo, this.mesh.material);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.raycast = () => {}; // picking stays on the clean mesh
    this.worn = { pos: worn.pos, idx: worn.idx, parent: worn.parent, start: worn.start, kids: worn.kids, mesh };
    this.mesh.parent?.add(mesh);
    this.mesh.visible = false; // still picked: the raycaster ignores visibility
    this.copyWornColours();
  }

  clearWorn() {
    if (!this.worn) return;
    this.worn.mesh.parent?.remove(this.worn.mesh);
    this.worn.mesh.geometry.dispose();
    this.worn = null;
    this.mesh.visible = true;
  }

  // the mesh that is shown and exported
  displayPart() {
    return this.worn ? { pos: this.worn.pos, idx: this.worn.idx } : { pos: this.pos, idx: this.idx };
  }

  // tris: only the pieces of these clean triangles
  copyWornColours(tris = null) {
    if (!this.worn) return;
    const { parent, start, kids, mesh } = this.worn, attr = mesh.geometry.attributes.color, c = attr.array, src = this.colors;
    const copy = (t, p) => { for (let k = 0; k < 9; k++) c[t * 9 + k] = src[p * 9 + k]; };
    if (tris && start) {
      for (const p of tris) for (let i = start[p]; i < start[p + 1]; i++) copy(kids[i], p);
    } else {
      for (let t = 0; t < parent.length; t++) copy(t, parent[t]);
    }
    attr.needsUpdate = true;
  }

  normal(t, out = new THREE.Vector3()) {
    return out.set(this.faceN[t * 3], this.faceN[t * 3 + 1], this.faceN[t * 3 + 2]);
  }

  centroid(t, out = new THREE.Vector3()) {
    return out.set(this.cent[t * 3], this.cent[t * 3 + 1], this.cent[t * 3 + 2]);
  }

  closest(point) {
    const hit = this.bvh.closestPointToPoint(point, {});
    return hit ? { tri: hit.faceIndex, point: hit.point.clone() } : null;
  }

  // Triangles under a brush. p, u, v, n are in model space; (u, v) is the
  // brush frame on the surface. Grows from the hit triangle so it never
  // bleeds through to the other side of a thin wall.
  brushTris(seed, p, r, shape, u, v, n) {
    if (shape === 'single') return [seed];
    const { cent, adj } = this;
    const inside = (t) => {
      const dx = cent[t * 3] - p.x, dy = cent[t * 3 + 1] - p.y, dz = cent[t * 3 + 2] - p.z;
      const du = dx * u.x + dy * u.y + dz * u.z;
      const dv = dx * v.x + dy * v.y + dz * v.z;
      const dn = dx * n.x + dy * n.y + dz * n.z;
      if (Math.abs(dn) > r) return false;
      if (shape === 'square') return Math.abs(du) <= r && Math.abs(dv) <= r;
      if (shape === 'triangle') return dv >= -r / 2 && Math.sqrt(3) * Math.abs(du) + dv <= r;
      return du * du + dv * dv <= r * r;
    };
    const seen = new Set([seed]);
    const out = [seed];
    for (let i = 0; i < out.length; i++) {
      const t = out[i];
      for (let e = 0; e < 3; e++) {
        const nb = adj[t * 3 + e];
        if (nb < 0 || seen.has(nb)) continue;
        seen.add(nb);
        if (inside(nb)) out.push(nb);
      }
    }
    return out;
  }

  // Flood fill over neighbouring faces. edgeDeg limits the bend between two
  // neighbours, totalDeg the deviation from the face that was clicked.
  // A rounded edge is made of many small bends, so where the surface turns the
  // bend is measured over a short distance instead of over one step.
  bucketTris(seed, edgeDeg, totalDeg) {
    const { faceN, adj } = this;
    const cosE = Math.cos(edgeDeg * Math.PI / 180), cosT = Math.cos(Math.min(180, totalDeg) * Math.PI / 180);
    const sx = faceN[seed * 3], sy = faceN[seed * 3 + 1], sz = faceN[seed * 3 + 2];
    const cosTurn = Math.cos(1.5 * Math.PI / 180), r2 = (this.diag / 120) ** 2;
    const { cent } = this;
    const mark = new Int32Array(this.T);
    let stamp = 0;
    const roundedEdge = (t) => {
      const near = [t];
      mark[t] = ++stamp;
      for (let i = 0; i < near.length; i++) {
        const a = near[i];
        for (let e = 0; e < 3; e++) {
          const nb = adj[a * 3 + e];
          if (nb < 0 || mark[nb] === stamp) continue;
          const nx = faceN[nb * 3], ny = faceN[nb * 3 + 1], nz = faceN[nb * 3 + 2];
          if (nx * faceN[a * 3] + ny * faceN[a * 3 + 1] + nz * faceN[a * 3 + 2] < cosE - 1e-6) continue; // the far side of a sharp edge
          mark[nb] = stamp;
          if ((cent[nb * 3] - cent[t * 3]) ** 2 + (cent[nb * 3 + 1] - cent[t * 3 + 1]) ** 2 + (cent[nb * 3 + 2] - cent[t * 3 + 2]) ** 2 > r2) continue;
          if (nx * faceN[t * 3] + ny * faceN[t * 3 + 1] + nz * faceN[t * 3 + 2] < cosE - 1e-6) return true;
          near.push(nb);
        }
      }
      return false;
    };
    const seen = new Uint8Array(this.T);
    seen[seed] = 1;
    const out = [seed];
    for (let i = 0; i < out.length; i++) {
      const t = out[i];
      const tx = faceN[t * 3], ty = faceN[t * 3 + 1], tz = faceN[t * 3 + 2];
      for (let e = 0; e < 3; e++) {
        const nb = adj[t * 3 + e];
        if (nb < 0 || seen[nb]) continue;
        const nx = faceN[nb * 3], ny = faceN[nb * 3 + 1], nz = faceN[nb * 3 + 2];
        const step = nx * tx + ny * ty + nz * tz;
        if (step < cosE - 1e-6) continue;
        if (nx * sx + ny * sy + nz * sz < cosT - 1e-6) continue;
        if (step < cosTurn && roundedEdge(nb)) continue;
        seen[nb] = 1;
        out.push(nb);
      }
    }
    return out;
  }

  // connected groups of triangles belonging to region rid
  islands(rid) {
    const { triRegion, adj, T } = this;
    const seen = new Uint8Array(T);
    const out = [];
    for (let s = 0; s < T; s++) {
      if (triRegion[s] !== rid || seen[s]) continue;
      const isl = [s];
      seen[s] = 1;
      for (let i = 0; i < isl.length; i++) {
        const t = isl[i];
        for (let e = 0; e < 3; e++) {
          const nb = adj[t * 3 + e];
          if (nb >= 0 && !seen[nb] && triRegion[nb] === rid) { seen[nb] = 1; isl.push(nb); }
        }
      }
      out.push(isl);
    }
    return out;
  }

  countRegion(rid) {
    let n = 0;
    for (let t = 0; t < this.T; t++) if (this.triRegion[t] === rid) n++;
    return n;
  }

  // assign triangles to a region (0 = none); returns the set of region ids
  // that lost or gained triangles. onlyFrom restricts erasing to one region.
  assign(tris, rid, onlyFrom = -1) {
    const touched = new Set();
    for (const t of tris) {
      const prev = this.triRegion[t];
      if (prev === rid) continue;
      if (onlyFrom >= 0 && prev !== onlyFrom) continue;
      this.triRegion[t] = rid;
      touched.add(prev);
      touched.add(rid);
    }
    touched.delete(0);
    return touched;
  }

  // colourOf(rid) -> [r, g, b] (0..255) or null for plain
  recolor(colourOf, tris = null) {
    const c = this.colors;
    const paint = (t) => {
      const rid = this.triRegion[t];
      const col = rid ? colourOf(rid) : null;
      const r = col ? col[0] : 255, g = col ? col[1] : 255, b = col ? col[2] : 255;
      for (let k = 0; k < 9; k += 3) { c[t * 9 + k] = r; c[t * 9 + k + 1] = g; c[t * 9 + k + 2] = b; }
    };
    const attr = this.geometry.attributes.color;
    if (tris) {
      let lo = Infinity, hi = -1;
      for (const t of tris) { paint(t); if (t < lo) lo = t; if (t > hi) hi = t; }
      if (hi >= 0) attr.addUpdateRange(lo * 9, (hi - lo + 1) * 9);
    } else {
      for (let t = 0; t < this.T; t++) paint(t);
    }
    attr.needsUpdate = true;
    this.copyWornColours(tris);
  }
}

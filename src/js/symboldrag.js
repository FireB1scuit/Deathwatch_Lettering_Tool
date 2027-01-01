// Handling symbols straight on the model, the way pauldron-forge does it: drag a
// symbol over the surface, pull its corner handle to size and turn it, with the
// model's middle lines to snap to. Also carries the preview of a symbol that is
// waiting to be placed.
import * as THREE from 'three';
import { LineMaterial } from 'three/addons/lines/LineMaterial.js';
import { LineSegments2 } from 'three/addons/lines/LineSegments2.js';
import { LineSegmentsGeometry } from 'three/addons/lines/LineSegmentsGeometry.js';
import { isPole, rebuildSymbol, setSymbolTurn, surfaceQuaternion, symbolNormal, symbolTurn } from './symbols.js';

const GOLD = 0xf0b429, BLUE = 0x22c7f5;
const SNAP_PX = 12; // a symbol this close to a middle line settles onto it
const START_PX = 3; // a press that moves less than this is only a click

export class SymbolDrag {
  // on: { model(), symbols(), selected(), tool(), select(sym), moved(sym), done(sym) }
  constructor(vp, on) {
    this.vp = vp;
    this.on = on;
    this.grab = null;
    this.ghost = null;
    this.next = null; // latest pointer position, handled once per frame
    const line = (color, width, order) => {
      const l = new LineSegments2(new LineSegmentsGeometry(), new LineMaterial({ color, linewidth: width, depthTest: false, transparent: true }));
      l.renderOrder = order;
      l.frustumCulled = false;
      l.visible = false;
      vp.root.add(l);
      return l;
    };
    this.outline = line(GOLD, 2, 7);
    this.guides = [line(BLUE, 1.5, 6), line(BLUE, 1.5, 6)];
    this.handle = new THREE.Mesh(new THREE.SphereGeometry(1, 20, 14), new THREE.MeshBasicMaterial({ color: GOLD, depthTest: false, transparent: true, toneMapped: false }));
    this.handle.renderOrder = 8;
    this.handle.visible = false;
    vp.root.add(this.handle);
    vp.beforeRender = () => {
      if (this.handle.visible) this.handle.scale.setScalar(this.unitsPerPixel(this.handle.position) * 6.5);
    };
  }

  up() { return this.vp.upLocal(); }

  // model units covered by one screen pixel at a point in model space
  unitsPerPixel(p) {
    const cam = this.vp.camera;
    const dist = this.vp.root.localToWorld(p.clone()).distanceTo(cam.position);
    return 2 * dist * Math.tan(cam.fov * Math.PI / 360) / this.vp.canvas.clientHeight;
  }

  toScreen(p) {
    const r = this.vp.canvas.getBoundingClientRect();
    const v = this.vp.root.localToWorld(p.clone()).project(this.vp.camera);
    return { x: r.left + (v.x + 1) / 2 * r.width, y: r.top + (1 - v.y) / 2 * r.height };
  }

  hitModel(at) {
    const hit = this.vp.pick(at, [this.on.model().mesh]);
    return hit && { tri: hit.faceIndex, distance: hit.distance, point: this.vp.root.worldToLocal(hit.point.clone()) };
  }

  // ---------------------------------------------------------------- picking

  // The symbol under the pointer. Its whole footprint counts, holes included.
  symbolAt(ev) {
    const model = this.hitModel(ev);
    const list = this.on.symbols();
    const solid = this.vp.pick(ev, list.map((o) => o.mesh));
    if (solid && (!model || solid.distance <= model.distance + 1e-3 * this.vp.diag)) return list.find((o) => o.mesh === solid.object);
    if (!model) return null;
    const p = new THREE.Vector3(), inv = new THREE.Matrix4();
    const sel = this.on.selected();
    for (const o of [sel, ...list.slice().reverse()]) {
      if (!o) continue;
      o.mesh.updateMatrix();
      p.copy(model.point).applyMatrix4(inv.copy(o.mesh.matrix).invert());
      const reach = Math.max(o.ext[0] * o.mesh.scale.x, o.ext[1] * o.mesh.scale.y) / 2;
      if (Math.abs(p.x) <= o.ext[0] / 2 && Math.abs(p.y) <= o.ext[1] / 2 && Math.abs(p.z * o.mesh.scale.z) < reach
        && this.on.model().normal(model.tri).dot(symbolNormal(o)) > 0) return o;
    }
    return null;
  }

  onHandle(ev) {
    if (!this.handle.visible) return false;
    const s = this.toScreen(this.handle.position);
    return Math.hypot(s.x - ev.clientX, s.y - ev.clientY) < (ev.pointerType === 'touch' ? 30 : 14);
  }

  // where the pointer meets the plane the symbol lies in, seen from its centre
  onPlane(at, g) {
    const ray = this.vp.setRay(at).ray.clone().applyMatrix4(this.vp.root.matrixWorld.clone().invert());
    const p = ray.intersectPlane(g.plane, new THREE.Vector3());
    if (!p) return null;
    p.sub(g.centre).applyQuaternion(g.quat0.clone().invert());
    return { r: Math.hypot(p.x, p.y), a: Math.atan2(p.y, p.x) };
  }

  // ---------------------------------------------------------------- pointer

  // Returns true when the press belongs to a symbol, so the view must not orbit.
  down(ev) {
    const sel = this.on.selected();
    const at = { clientX: ev.clientX, clientY: ev.clientY };
    if (sel && this.onHandle(ev)) {
      const centre = sel.mesh.position.clone(), quat0 = sel.mesh.quaternion.clone();
      const plane = new THREE.Plane().setFromNormalAndCoplanarPoint(symbolNormal(sel), centre);
      const g = { mode: 'turn', sym: sel, at, centre, quat0, plane, scale0: sel.mesh.scale.clone(), turn0: symbolTurn(sel, this.up()) };
      const start = this.onPlane(at, g);
      if (!start || start.r < 1e-6) return true;
      this.grab = Object.assign(g, { start });
    } else {
      const sym = this.symbolAt(ev);
      if (!sym) return false;
      if (sym !== sel) this.on.select(sym);
      // hold the symbol where it was picked up, if its middle is in sight
      const c = this.toScreen(sym.mesh.position), seen = this.hitModel({ clientX: c.x, clientY: c.y });
      const near = seen && seen.point.distanceTo(sym.mesh.position) < Math.max(sym.mesh.scale.x, sym.mesh.scale.y) * 0.3;
      this.grab = { mode: 'move', sym, at, dx: near ? c.x - at.clientX : 0, dy: near ? c.y - at.clientY : 0 };
    }
    this.vp.canvas.setPointerCapture(ev.pointerId);
    return true;
  }

  move(ev) {
    if (!this.grab) return;
    const g = this.grab;
    if (!g.live) {
      if (Math.hypot(ev.clientX - g.at.clientX, ev.clientY - g.at.clientY) < START_PX) return;
      g.live = true;
    }
    this.queue(ev);
  }

  // Dropping a symbol. Returns true if it was really dragged.
  end() {
    const g = this.grab;
    if (!g) return false;
    this.flush();
    this.grab = null;
    this.hideGuides();
    if (g.live) this.on.done(g.sym);
    return !!g.live;
  }

  queue(ev) {
    const first = !this.next;
    this.next = { clientX: ev.clientX, clientY: ev.clientY, altKey: ev.altKey };
    if (first) requestAnimationFrame(() => this.flush());
  }

  flush() {
    const at = this.next;
    this.next = null;
    if (!at) return;
    const g = this.grab;
    if (!g) { if (this.ghost) this.moveGhost(at); return; }
    if (g.mode === 'move') {
      if (!this.seat(g.sym, { clientX: at.clientX + g.dx, clientY: at.clientY + g.dy }, !at.altKey)) return;
    } else if (!this.stretch(g, at)) return;
    this.show(g.sym);
    this.on.moved(g.sym);
  }

  hover(ev) {
    if (this.ghost) { this.queue(ev); return; }
    this.vp.canvas.style.cursor = this.onHandle(ev) ? 'nwse-resize' : this.symbolAt(ev) ? 'move' : '';
  }

  // ---------------------------------------------------------------- moving

  // Average direction of the surface under a symbol, so rivets and edges do not tip it over.
  normalUnder(hit, radius) {
    const model = this.on.model(), n = model.normal(hit.tri), sum = n.clone();
    const u = new THREE.Vector3(Math.abs(n.x) < 0.8 ? 1 : 0, Math.abs(n.x) < 0.8 ? 0 : 1, 0).cross(n).normalize(), v = new THREE.Vector3().crossVectors(n, u);
    for (let k = 0; k < 12; k++) {
      const a = k * Math.PI / 6, r = radius * (k % 2 ? 1 : 0.5);
      const c = model.closest(hit.point.clone().addScaledVector(u, Math.cos(a) * r).addScaledVector(v, Math.sin(a) * r));
      const m = c && model.normal(c.tri);
      if (m && m.dot(n) > 0.3) sum.add(m);
    }
    return sum.normalize();
  }

  // Lays a symbol on the model at a screen position.
  seat(o, at, snap) {
    let hit = this.hitModel(at);
    if (!hit) return false;
    const radius = Math.max(o.mesh.scale.x, o.mesh.scale.y) * 0.35;
    let n = this.normalUnder(hit, radius);
    const planes = this.middle(n), on = [false, false];
    if (snap) {
      const reach = this.unitsPerPixel(hit.point) * SNAP_PX;
      planes.forEach((plane, i) => {
        if (Math.abs(plane.distanceToPoint(hit.point)) > reach) return;
        const want = on.map((v, k) => (v || k === i ? planes[k] : null)).filter(Boolean);
        const s = this.ontoPlanes(hit.point, n, want, reach * 4);
        if (s && s.point.distanceTo(hit.point) < reach * 3) { hit = s; on[i] = true; }
      });
      if (on[0] || on[1]) n = this.normalUnder(hit, radius);
    }
    this.lay(o, hit.point, n);
    this.showGuides(planes, n, on);
    return true;
  }

  lay(o, point, n) {
    const m = o.mesh, up = this.up(), old = symbolNormal(o);
    if (isPole(old, up) || isPole(n, up)) {
      // no upright here: roll along with the surface instead
      m.quaternion.premultiply(new THREE.Quaternion().setFromUnitVectors(old, n)).normalize();
    } else {
      const turn = symbolTurn(o, up);
      m.quaternion.copy(surfaceQuaternion(n, up));
      setSymbolTurn(o, up, turn);
    }
    m.position.copy(point);
    rebuildSymbol(o, this.on.model());
    this.vp.dirty();
  }

  stretch(g, at) {
    const p = this.onPlane(at, g);
    if (!p) return false;
    const o = g.sym, up = this.up(), diag = this.on.model().diag;
    const big = Math.max(g.scale0.x * o.ext[0], g.scale0.y * o.ext[1]);
    const k = Math.min(diag * 1.5, Math.max(diag * 0.01, big * p.r / g.start.r)) / big;
    o.mesh.scale.set(g.scale0.x * k, g.scale0.y * k, o.flat ? g.scale0.z : g.scale0.z * k);
    let turn = g.turn0 - (p.a - g.start.a) * 180 / Math.PI;
    turn = ((turn + 180) % 360 + 360) % 360 - 180;
    const near = Math.round(turn / 45) * 45;
    if (Math.abs(turn - near) < 4 && !at.altKey) turn = near;
    setSymbolTurn(o, up, turn);
    rebuildSymbol(o, this.on.model());
    const n = symbolNormal(o), planes = this.middle(n);
    this.showGuides(planes, n, planes.map((q) => Math.abs(q.distanceToPoint(o.mesh.position)) < diag * 1e-4));
    this.vp.dirty();
    return true;
  }

  // Puts a symbol in the middle of the side it is on.
  centre(o) {
    const n = symbolNormal(o);
    this.settle(o, this.ontoPlanes(o.mesh.position, n, this.middle(n), this.on.model().diag * 2));
  }

  // Lays a symbol on the surface next to it. hit: where, if that is already known.
  settle(o, hit = null) {
    const model = this.on.model(), n = symbolNormal(o);
    if (!hit) {
      hit = model.closest(o.mesh.position);
      // on a thin wall the nearest point can be on the far side
      if (hit && model.normal(hit.tri).dot(n) < 0) hit = this.ontoPlanes(o.mesh.position, n, [], model.diag) || hit;
    }
    if (hit) this.lay(o, hit.point, this.normalUnder(hit, Math.max(o.mesh.scale.x, o.mesh.scale.y) * 0.35));
  }

  // ---------------------------------------------------------------- middle lines

  // The two planes through the model's middle that cross the side facing n:
  // up-down and across. In model space.
  middle(n) {
    const root = this.vp.root, inv = root.quaternion.clone().invert();
    const w = n.clone().applyQuaternion(root.quaternion);
    const plane = (x, y, z, c) => {
      const a = new THREE.Vector3(x, y, z);
      return new THREE.Plane(a.clone().applyQuaternion(inv), a.dot(root.position) - c);
    };
    const flat = Math.abs(w.z) > 0.8;
    return [
      flat || Math.abs(w.y) >= Math.abs(w.x) ? plane(1, 0, 0, 0) : plane(0, 1, 0, 0),
      flat ? plane(0, 1, 0, 0) : plane(0, 0, 1, this.vp.height / 2),
    ];
  }

  // The surface point facing n that lies in all of the planes, next to p. Looks from
  // `back` above p straight down, within the planes, so it never ends up on the
  // inside of a hollow model. Null if the surface does not reach there.
  ontoPlanes(p, n, planes, back) {
    const model = this.on.model(), dir = n.clone(), from = p.clone();
    for (const q of planes) {
      from.addScaledVector(q.normal, -q.distanceToPoint(from));
      dir.addScaledVector(q.normal, -dir.dot(q.normal));
    }
    if (dir.lengthSq() < 0.04) return null;
    dir.normalize();
    const ray = new THREE.Ray(from.addScaledVector(dir, back), dir.clone().negate());
    const hits = model.bvh.raycast(ray, THREE.DoubleSide).filter((h) => model.normal(h.faceIndex).dot(dir) > 0.05).sort((a, b) => a.distance - b.distance);
    return hits.length ? { tri: hits[0].faceIndex, point: hits[0].point.clone() } : null;
  }

  // the line where a plane cuts the side of the model facing the camera and n
  slice(plane, n) {
    const { pos, idx, faceN, cent, T, diag } = this.on.model();
    const eye = this.vp.root.worldToLocal(this.vp.camera.position.clone());
    const { x: a, y: b, z: c } = plane.normal, d = plane.constant, lift = diag * 0.002, out = [];
    for (let t = 0; t < T; t++) {
      const i = t * 3, i0 = idx[i] * 3, i1 = idx[i + 1] * 3, i2 = idx[i + 2] * 3;
      const d0 = a * pos[i0] + b * pos[i0 + 1] + c * pos[i0 + 2] + d, d1 = a * pos[i1] + b * pos[i1 + 1] + c * pos[i1 + 2] + d, d2 = a * pos[i2] + b * pos[i2 + 1] + c * pos[i2 + 2] + d;
      if ((d0 > 0) === (d1 > 0) && (d1 > 0) === (d2 > 0)) continue;
      const nx = faceN[i], ny = faceN[i + 1], nz = faceN[i + 2];
      if (nx * n.x + ny * n.y + nz * n.z < 0.1) continue;
      if (nx * (eye.x - cent[i]) + ny * (eye.y - cent[i + 1]) + nz * (eye.z - cent[i + 2]) <= 0) continue;
      for (const [p, q, dp, dq] of [[i0, i1, d0, d1], [i1, i2, d1, d2], [i2, i0, d2, d0]]) {
        if ((dp > 0) === (dq > 0)) continue;
        const k = dp / (dp - dq);
        out.push(pos[p] + (pos[q] - pos[p]) * k + nx * lift, pos[p + 1] + (pos[q + 1] - pos[p + 1]) * k + ny * lift, pos[p + 2] + (pos[q + 2] - pos[p + 2]) * k + nz * lift);
      }
    }
    return out;
  }

  // Draws the middle lines. A line gets heavier while the symbol sits on it.
  showGuides(planes, n, on) {
    planes.forEach((plane, i) => {
      const g = this.guides[i], key = plane.normal.toArray().map((v) => v.toFixed(4)).join();
      if (!g.visible || g.userData.key !== key) {
        g.userData.key = key;
        setLine(g, this.slice(plane, n));
      }
      g.material.linewidth = on[i] ? 3.5 : 1.5;
      g.material.opacity = on[i] ? 1 : 0.7;
    });
    this.vp.dirty();
  }

  hideGuides() {
    for (const g of this.guides) g.visible = false;
    this.vp.dirty();
  }

  // ---------------------------------------------------------------- selection

  // Rings a symbol on the surface; the corner handle only shows with the drag tool.
  show(o) {
    this.handle.visible = !!o && this.on.tool() === 'drag';
    if (!o) { this.outline.visible = false; this.vp.dirty(); return; }
    const s = o.mesh.scale, w = o.ext[0] * s.x, h = o.ext[1] * s.y, gap = Math.max(w, h) * 0.05, lift = o.ext[2] * s.z * 1.05;
    const hw = Math.max(w, h * 0.35) / 2 + gap, hh = Math.max(h, w * 0.35) / 2 + gap;
    const at = (x, y) => o.place(x, y, lift, new THREE.Vector3());
    const N = 14, ring = [], corners = [[-hw, hh], [hw, hh], [hw, -hh], [-hw, -hh]];
    corners.forEach(([ax, ay], k) => {
      const [bx, by] = corners[(k + 1) % 4];
      for (let i = 0; i < N; i++) ring.push(at(ax + (bx - ax) * i / N, ay + (by - ay) * i / N));
    });
    setLine(this.outline, ring.flatMap((p, i) => [...p.toArray(), ...ring[(i + 1) % ring.length].toArray()]));
    this.handle.position.copy(ring[N]);
    this.vp.dirty();
  }

  // ---------------------------------------------------------------- placing

  setGhost(o) {
    if (this.ghost && this.ghost !== o) { this.vp.root.remove(this.ghost.mesh); this.ghost.mesh.geometry.dispose(); this.hideGuides(); }
    this.ghost = o;
    if (o) { o.mesh.visible = false; o.mesh.castShadow = false; this.vp.root.add(o.mesh); this.vp.canvas.style.cursor = 'copy'; } else this.vp.canvas.style.cursor = '';
    this.vp.dirty();
  }

  moveGhost(at) {
    const o = this.ghost;
    const scale = this.on.ghostScale && this.on.ghostScale(o); // follows the model being turned
    if (scale) o.mesh.scale.copy(scale);
    o.mesh.quaternion.copy(surfaceQuaternion(symbolNormal(o), this.up())); // a new symbol always starts upright
    const ok = this.seat(o, at, !at.altKey);
    if (ok && isPole(symbolNormal(o), this.up())) { setSymbolTurn(o, this.up(), 0); rebuildSymbol(o, this.on.model()); }
    o.mesh.visible = ok;
    if (!ok) this.hideGuides();
    this.vp.dirty();
    return ok;
  }
}

function setLine(line, points) {
  line.geometry.dispose();
  line.geometry = new LineSegmentsGeometry();
  if (points.length) line.geometry.setPositions(points);
  line.visible = points.length > 0;
}

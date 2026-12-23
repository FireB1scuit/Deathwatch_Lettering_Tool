// The 3D view: renderer, camera, lights, gizmo and display toggles.
// The scene is Z-up (like a slicer); the model always sits at the centre.
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { TransformControls } from 'three/addons/controls/TransformControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { acceleratedRaycast } from 'three-mesh-bvh';

THREE.Mesh.prototype.raycast = acceleratedRaycast;

const GRAY = 0xb4bbc4, ADDON = 0xe2e6ea;
const ROUGH = 0.58, ENV = 0.45; // matt resin look, with enough reflection to show the form

export class Viewport {
  constructor(canvas) {
    this.canvas = canvas;
    const renderer = this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.shadowMap.type = THREE.PCFShadowMap;
    renderer.shadowMap.enabled = true;
    renderer.toneMapping = THREE.NeutralToneMapping;

    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(32, 1, 0.1, 5000);
    this.camera.up.set(0, 0, 1);
    this.camera.position.set(30, -60, 30);

    this.envMap = new THREE.PMREMGenerator(renderer).fromScene(new RoomEnvironment(), 0.04).texture;
    this.scene.environment = this.envMap;
    this.scene.environmentIntensity = ENV;

    // key, fill and rim: the key models the form, the rim lifts the edge off the dark backdrop
    this.scene.add(new THREE.HemisphereLight(0xffffff, 0x2c2f35, 0.35));
    this.sun = new THREE.DirectionalLight(0xfff6ea, 1.9);
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(2048, 2048);
    this.sun.shadow.bias = -0.0005;
    this.sun.shadow.radius = 3;
    this.scene.add(this.sun, this.sun.target);
    // a soft fill that follows the camera so the model never goes black
    this.fill = new THREE.DirectionalLight(0xffffff, 0.35);
    this.scene.add(this.fill, this.fill.target);
    this.rim = new THREE.DirectionalLight(0xcfdcff, 0.8);
    this.scene.add(this.rim, this.rim.target);

    this.root = new THREE.Group(); // model + everything parented to it
    this.scene.add(this.root);

    this.ground = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.ShadowMaterial({ opacity: 0.45 }));
    this.ground.receiveShadow = true;
    this.scene.add(this.ground);
    // a faint pool of light under the model, so it sits on something and its shadow shows
    this.floor = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial({ map: poolTexture(), transparent: true, depthWrite: false, toneMapped: false }));
    this.floor.renderOrder = -1;
    this.scene.add(this.floor);
    this.grid = null;

    const std = (extra) => new THREE.MeshStandardMaterial({ color: GRAY, roughness: ROUGH, metalness: 0, flatShading: true, side: THREE.DoubleSide, ...extra });
    this.materials = {
      main: std({ vertexColors: true, flatShading: false }),
      addon: std({ color: ADDON }), // a touch lighter so letters read against the model
      hint: std({ color: ADDON, emissive: 0x4a3a10, emissiveIntensity: 0.4 }), // selectable
      selected: std({ color: ADDON, emissive: 0x4a3a10, emissiveIntensity: 0.55 }),
      ghostSmooth: std({ color: ADDON, emissive: 0x6b5318, emissiveIntensity: 0.5, transparent: true, opacity: 0.7, flatShading: false }), // waiting to be placed
    };
    // symbols bring their own normals: smooth on top, sharp at the sides
    for (const k of ['addon', 'hint', 'selected']) { const m = this.materials[k + 'Smooth'] = this.materials[k].clone(); m.flatShading = false; }

    this.orbit = new OrbitControls(this.camera, canvas);
    this.orbit.addEventListener('change', () => this.dirty());

    this.gizmo = new TransformControls(this.camera, canvas);
    this.gizmo.addEventListener('change', () => this.dirty());
    this.gizmo.addEventListener('dragging-changed', (e) => { this.orbit.enabled = !e.value; });
    this.scene.add(this.gizmo.getHelper());

    this.raycaster = new THREE.Raycaster();
    this.raycaster.firstHitOnly = true;
    this.pointer = new THREE.Vector2();
    this.diag = 50;
    this.height = 0; // of the model as it stands on the ground
    this.beforeRender = null;
    this._dirty = true;

    new ResizeObserver(() => this.resize()).observe(canvas.parentElement);
    this.resize();
    const loop = () => {
      requestAnimationFrame(loop);
      if (!this._dirty) return;
      this._dirty = false;
      this.fill.position.copy(this.camera.position);
      if (this.beforeRender) this.beforeRender();
      this.renderer.render(this.scene, this.camera);
    };
    loop();
  }

  dirty() { this._dirty = true; }

  resize() {
    const el = this.canvas.parentElement;
    const w = el.clientWidth || 1, h = el.clientHeight || 1;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.dirty();
  }

  // Sizes ground, grid, lights and camera for a model of this diagonal.
  frame(diag, resetCamera = true) {
    this.diag = diag;
    const g = Math.max(10, Math.pow(10, Math.ceil(Math.log10(diag * 2.5))));
    if (this.grid) { this.scene.remove(this.grid); this.grid.geometry.dispose(); }
    this.grid = new THREE.GridHelper(g, 20, 0x55637a, 0x323d4e);
    this.grid.rotation.x = Math.PI / 2;
    this.grid.material.transparent = true;
    this.grid.material.opacity = 0.55;
    this.scene.add(this.grid);
    this.ground.scale.set(g, g, 1);
    this.floor.scale.set(diag * 3.2, diag * 3.2, 1);
    this.floor.position.z = -diag * 0.002;

    this.sun.position.set(-diag * 0.9, -diag * 0.55, diag * 1.5);
    this.rim.position.set(diag * 0.9, diag * 1.3, diag * 0.9);
    const cam = this.sun.shadow.camera;
    cam.left = cam.bottom = -diag; cam.right = cam.top = diag;
    cam.near = diag * 0.05; cam.far = diag * 4;
    cam.updateProjectionMatrix();
    this.sun.shadow.normalBias = diag * 0.002;

    this.camera.near = diag / 200;
    this.camera.far = diag * 60;
    if (resetCamera) {
      this.orbit.target.set(0, 0, diag * 0.3);
      this.camera.position.set(diag * 0.75, -diag * 1.75, diag * 0.95);
    }
    this.camera.updateProjectionMatrix();
    this.orbit.update();
    this.dirty();
  }

  // Keeps the model centred on the origin and resting on the ground.
  recenter(model) {
    const root = this.root;
    const pos = model.pos;
    const m = new THREE.Matrix4().makeRotationFromQuaternion(root.quaternion).elements;
    let minX = Infinity, minY = Infinity, minZ = Infinity, maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
    for (let i = 0; i < pos.length; i += 3) {
      const x = m[0] * pos[i] + m[4] * pos[i + 1] + m[8] * pos[i + 2];
      const y = m[1] * pos[i] + m[5] * pos[i + 1] + m[9] * pos[i + 2];
      const z = m[2] * pos[i] + m[6] * pos[i + 1] + m[10] * pos[i + 2];
      if (x < minX) minX = x; if (x > maxX) maxX = x;
      if (y < minY) minY = y; if (y > maxY) maxY = y;
      if (z < minZ) minZ = z; if (z > maxZ) maxZ = z;
    }
    this.height = maxZ - minZ;
    root.position.set(-(minX + maxX) / 2, -(minY + maxY) / 2, -minZ);
    root.updateMatrixWorld(true);
    this.dirty();
  }

  setRay(ev) {
    const r = this.canvas.getBoundingClientRect();
    this.pointer.set(((ev.clientX - r.left) / r.width) * 2 - 1, -((ev.clientY - r.top) / r.height) * 2 + 1);
    this.raycaster.setFromCamera(this.pointer, this.camera);
    return this.raycaster;
  }

  pick(ev, objects) {
    const hits = this.setRay(ev).intersectObjects(objects, false);
    return hits.length ? hits[0] : null;
  }

  // world "up" expressed in model space
  upLocal() {
    return new THREE.Vector3(0, 0, 1).applyQuaternion(this.root.quaternion.clone().invert());
  }

  setWireframe(on) {
    for (const m of Object.values(this.materials)) m.wireframe = on;
    this.dirty();
  }

  setShadows(on) {
    this.sun.castShadow = on;
    this.ground.visible = on;
    this.dirty();
  }

  setSilver(on) {
    for (const m of Object.values(this.materials)) {
      m.metalness = on ? 1 : 0;
      m.roughness = on ? 0.36 : ROUGH;
      m.color.set(on ? (m === this.materials.main ? 0x8d98a6 : 0xd5dbe2) : (m === this.materials.main ? GRAY : ADDON));
    }
    this.scene.environmentIntensity = on ? 0.95 : ENV;
    this.dirty();
  }
}

function poolTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 256;
  const ctx = c.getContext('2d');
  const g = ctx.createRadialGradient(128, 128, 0, 128, 128, 128);
  g.addColorStop(0, 'rgba(176, 182, 192, 0.5)');
  g.addColorStop(0.5, 'rgba(130, 136, 146, 0.2)');
  g.addColorStop(1, 'rgba(120, 126, 136, 0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 256, 256);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

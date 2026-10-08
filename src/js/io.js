// File input / output: STL and 3MF reading, STL and 3MF writing.
import * as THREE from 'three';
import { STLLoader } from 'three/addons/loaders/STLLoader.js';
import { unzipSync, zipSync, strToU8, strFromU8 } from 'three/addons/libs/fflate.module.js';

export const PROJECT_DIR = 'Metadata/deathwatch/';
const CORE_NS = 'http://schemas.microsoft.com/3dmanufacturing/core/2015/02';

export function parseSTL(buffer) {
  const geo = new STLLoader().parse(buffer);
  const soup = new Float32Array(geo.getAttribute('position').array);
  if (!soup.length) throw new Error('The STL file contains no triangles.');
  return soup;
}

function parseTransform(str) {
  const m = new THREE.Matrix4();
  if (!str) return m;
  const v = str.trim().split(/\s+/).map(Number);
  if (v.length !== 12 || v.some(isNaN)) return m;
  m.set(v[0], v[3], v[6], v[9], v[1], v[4], v[7], v[10], v[2], v[5], v[8], v[11], 0, 0, 0, 1);
  return m;
}

// Reads a 3MF. Returns { soup, project } where project is
// { json, files } when the file was saved by this tool.
export function read3MF(buffer) {
  const zip = unzipSync(new Uint8Array(buffer));
  const names = Object.keys(zip);
  const projName = names.find((n) => n === PROJECT_DIR + 'project.json');
  if (projName) {
    const files = {};
    for (const n of names) if (n.startsWith(PROJECT_DIR)) files[n.slice(PROJECT_DIR.length)] = zip[n];
    return { soup: null, project: { json: JSON.parse(strFromU8(zip[projName])), files } };
  }

  const models = {}; // path -> { objects: Map(id -> { verts, tris, comps }), items, scale }
  const UNITS = { micron: 0.001, millimeter: 1, centimeter: 10, inch: 25.4, foot: 304.8, meter: 1000 };
  for (const n of names) {
    if (!n.toLowerCase().endsWith('.model')) continue;
    const doc = new DOMParser().parseFromString(strFromU8(zip[n]), 'application/xml');
    const root = doc.documentElement;
    const model = { objects: new Map(), items: [], scale: UNITS[root.getAttribute('unit')] || 1 };
    for (const obj of root.getElementsByTagName('object')) {
      const entry = { verts: null, tris: null, comps: [] };
      const meshEl = obj.getElementsByTagName('mesh')[0];
      if (meshEl) {
        const vs = meshEl.getElementsByTagName('vertex');
        const ts = meshEl.getElementsByTagName('triangle');
        entry.verts = new Float32Array(vs.length * 3);
        for (let i = 0; i < vs.length; i++) {
          entry.verts[i * 3] = +vs[i].getAttribute('x');
          entry.verts[i * 3 + 1] = +vs[i].getAttribute('y');
          entry.verts[i * 3 + 2] = +vs[i].getAttribute('z');
        }
        entry.tris = new Uint32Array(ts.length * 3);
        for (let i = 0; i < ts.length; i++) {
          entry.tris[i * 3] = +ts[i].getAttribute('v1');
          entry.tris[i * 3 + 1] = +ts[i].getAttribute('v2');
          entry.tris[i * 3 + 2] = +ts[i].getAttribute('v3');
        }
      }
      for (const c of obj.getElementsByTagName('component')) {
        entry.comps.push({
          id: c.getAttribute('objectid'),
          path: c.getAttribute('p:path') || c.getAttributeNS('http://schemas.microsoft.com/3dmanufacturing/production/2015/06', 'path'),
          m: parseTransform(c.getAttribute('transform')),
        });
      }
      model.objects.set(obj.getAttribute('id'), entry);
    }
    for (const it of root.getElementsByTagName('item')) {
      model.items.push({ id: it.getAttribute('objectid'), m: parseTransform(it.getAttribute('transform')) });
    }
    models['/' + n.replace(/^\/+/, '')] = model;
  }

  const chunks = [];
  const v = new THREE.Vector3();
  const emit = (path, id, matrix, depth) => {
    const model = models[path];
    const obj = model && model.objects.get(id);
    if (!obj || depth > 8) return;
    if (obj.verts) {
      const out = new Float32Array(obj.tris.length * 3);
      const flip = matrix.determinant() < 0;
      for (let t = 0; t < obj.tris.length; t += 3) {
        for (let k = 0; k < 3; k++) {
          const src = obj.tris[t + (flip ? 2 - k : k)] * 3;
          v.set(obj.verts[src], obj.verts[src + 1], obj.verts[src + 2]).applyMatrix4(matrix).multiplyScalar(model.scale);
          out[(t + k) * 3] = v.x; out[(t + k) * 3 + 1] = v.y; out[(t + k) * 3 + 2] = v.z;
        }
      }
      chunks.push(out);
    }
    for (const c of obj.comps) {
      const p = c.path ? '/' + c.path.replace(/^\/+/, '') : path;
      emit(p, c.id, new THREE.Matrix4().multiplyMatrices(matrix, c.m), depth + 1);
    }
  };
  let any = false;
  for (const [path, model] of Object.entries(models)) {
    for (const it of model.items) { any = true; emit(path, it.id, it.m, 0); }
  }
  if (!any) {
    for (const [path, model] of Object.entries(models)) {
      for (const id of model.objects.keys()) emit(path, id, new THREE.Matrix4(), 0);
    }
  }
  const total = chunks.reduce((a, c) => a + c.length, 0);
  if (!total) throw new Error('No mesh found in the 3MF file.');
  const soup = new Float32Array(total);
  let o = 0;
  for (const c of chunks) { soup.set(c, o); o += c.length; }
  return { soup, project: null };
}

const f = (x) => (Math.round(x * 1e5) / 1e5).toString();
const xml = (s) => String(s).replace(/[<>&"]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;' }[c]));

// parts: [{ name, pos, idx }] in model space, matrix: model -> print space.
// extra: { 'file name': Uint8Array } stored under Metadata/deathwatch/.
// One assembly object with every part as a component, which slicers such as
// Bambu Studio load as a single object made of parts.
export function write3MF(parts, matrix, title, extra = null) {
  const out = ['<?xml version="1.0" encoding="UTF-8"?>\n',
    `<model unit="millimeter" xml:lang="en-US" xmlns="${CORE_NS}">\n`,
    ` <metadata name="Title">${xml(title)}</metadata>\n <metadata name="Application">Deathwatch Lettering Tool</metadata>\n <resources>\n`];
  parts.forEach((part, i) => {
    out.push(`  <object id="${i + 1}" name="${xml(part.name)}" type="model">\n   <mesh>\n    <vertices>\n`);
    const { pos, idx } = part;
    let chunk = [];
    for (let k = 0; k < pos.length; k += 3) {
      chunk.push(`<vertex x="${f(pos[k])}" y="${f(pos[k + 1])}" z="${f(pos[k + 2])}"/>`);
      if (chunk.length === 4096) { out.push(chunk.join('\n') + '\n'); chunk = []; }
    }
    out.push(chunk.join('\n'), '\n    </vertices>\n    <triangles>\n');
    chunk = [];
    for (let k = 0; k < idx.length; k += 3) {
      chunk.push(`<triangle v1="${idx[k]}" v2="${idx[k + 1]}" v3="${idx[k + 2]}"/>`);
      if (chunk.length === 4096) { out.push(chunk.join('\n') + '\n'); chunk = []; }
    }
    out.push(chunk.join('\n'), '\n    </triangles>\n   </mesh>\n  </object>\n');
  });
  const asm = parts.length + 1;
  out.push(`  <object id="${asm}" name="${xml(title)}" type="model">\n   <components>\n`);
  parts.forEach((_, i) => out.push(`    <component objectid="${i + 1}"/>\n`));
  const e = matrix.elements;
  const tr = [e[0], e[1], e[2], e[4], e[5], e[6], e[8], e[9], e[10], e[12], e[13], e[14]].map(f).join(' ');
  out.push(`   </components>\n  </object>\n </resources>\n <build>\n  <item objectid="${asm}" transform="${tr}"/>\n </build>\n</model>\n`);

  const files = {
    '[Content_Types].xml': strToU8('<?xml version="1.0" encoding="UTF-8"?>\n<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
      + '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
      + '<Default Extension="model" ContentType="application/vnd.ms-package.3dmanufacturing-3dmodel+xml"/>'
      + '<Default Extension="json" ContentType="application/json"/>'
      + '<Default Extension="bin" ContentType="application/octet-stream"/></Types>'),
    '_rels/.rels': strToU8('<?xml version="1.0" encoding="UTF-8"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
      + '<Relationship Target="/3D/3dmodel.model" Id="rel-1" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/></Relationships>'),
    '3D/3dmodel.model': new TextEncoder().encode(out.join('')),
  };
  if (extra) for (const [name, data] of Object.entries(extra)) files[PROJECT_DIR + name] = data;
  return zipSync(files, { level: 5 });
}

// Binary STL of all parts merged, in print space.
export function writeSTL(parts, matrix) {
  const count = parts.reduce((a, p) => a + p.idx.length / 3, 0);
  const buf = new ArrayBuffer(84 + count * 50);
  const dv = new DataView(buf);
  new Uint8Array(buf).set(strToU8('Deathwatch Lettering Tool'));
  dv.setUint32(80, count, true);
  let o = 84;
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3(), n = new THREE.Vector3();
  for (const part of parts) {
    const { pos, idx } = part;
    for (let t = 0; t < idx.length; t += 3) {
      a.fromArray(pos, idx[t] * 3).applyMatrix4(matrix);
      b.fromArray(pos, idx[t + 1] * 3).applyMatrix4(matrix);
      c.fromArray(pos, idx[t + 2] * 3).applyMatrix4(matrix);
      n.subVectors(b, a).cross(c.clone().sub(a)).normalize();
      for (const p of [n, a, b, c]) {
        dv.setFloat32(o, p.x, true); dv.setFloat32(o + 4, p.y, true); dv.setFloat32(o + 8, p.z, true);
        o += 12;
      }
      o += 2;
    }
  }
  return new Uint8Array(buf);
}

export function download(data, name, type = 'application/octet-stream') {
  const url = URL.createObjectURL(new Blob([data], { type }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

export const bytes = (typed) => new Uint8Array(typed.buffer, typed.byteOffset, typed.byteLength);
export const u8 = { strToU8, strFromU8 };

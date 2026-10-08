// Built-in test models (triangle soups, millimetres, Z up).

function soupFromGrid(points, quads, flip) {
  const out = [];
  for (const [a, b, c, d] of quads) {
    const tri = flip ? [a, c, b, a, d, c] : [a, b, c, a, c, d];
    for (const i of tri) out.push(points[i][0], points[i][1], points[i][2]);
  }
  return out;
}

// A space marine style shoulder pad: a curved shell with a raised rim.
export function shoulderPad() {
  const NT = 72, NP = 48;
  const t0 = -82 * Math.PI / 180, t1 = 82 * Math.PI / 180;
  const p0 = -18 * Math.PI / 180, p1 = 78 * Math.PI / 180;
  const R = 7.2, wall = 1.0, rim = 0.45;
  const points = [];
  const at = (r, i, j) => {
    const th = t0 + (t1 - t0) * i / NT, ph = p0 + (p1 - p0) * j / NP;
    return [r * Math.cos(ph) * Math.sin(th), -r * Math.cos(ph) * Math.cos(th), r * Math.sin(ph) * 1.12];
  };
  const id = (layer, i, j) => layer * (NT + 1) * (NP + 1) + j * (NT + 1) + i;
  for (let layer = 0; layer < 2; layer++) {
    for (let j = 0; j <= NP; j++) {
      for (let i = 0; i <= NT; i++) {
        const edge = Math.min(i, NT - i, j, (NP - j) * 3);
        points.push(at(layer ? R - wall : R + (edge < 4 ? rim : 0), i, j));
      }
    }
  }
  const outer = [], inner = [], sides = [];
  for (let j = 0; j < NP; j++) {
    for (let i = 0; i < NT; i++) {
      outer.push([id(0, i, j), id(0, i + 1, j), id(0, i + 1, j + 1), id(0, i, j + 1)]);
      inner.push([id(1, i, j), id(1, i, j + 1), id(1, i + 1, j + 1), id(1, i + 1, j)]);
    }
  }
  for (let i = 0; i < NT; i++) {
    sides.push([id(0, i, 0), id(1, i, 0), id(1, i + 1, 0), id(0, i + 1, 0)]);
    sides.push([id(0, i, NP), id(0, i + 1, NP), id(1, i + 1, NP), id(1, i, NP)]);
  }
  for (let j = 0; j < NP; j++) {
    sides.push([id(0, 0, j), id(0, 0, j + 1), id(1, 0, j + 1), id(1, 0, j)]);
    sides.push([id(0, NT, j), id(1, NT, j), id(1, NT, j + 1), id(0, NT, j + 1)]);
  }
  const soup = soupFromGrid(points, [...outer, ...inner, ...sides], false);
  // make sure the shell faces outwards (positive volume)
  let vol = 0;
  for (let t = 0; t < soup.length; t += 9) {
    vol += soup[t] * (soup[t + 4] * soup[t + 8] - soup[t + 5] * soup[t + 7])
      - soup[t + 1] * (soup[t + 3] * soup[t + 8] - soup[t + 5] * soup[t + 6])
      + soup[t + 2] * (soup[t + 3] * soup[t + 7] - soup[t + 4] * soup[t + 6]);
  }
  if (vol < 0) {
    for (let t = 0; t < soup.length; t += 9) {
      for (let k = 0; k < 3; k++) { const s = soup[t + 3 + k]; soup[t + 3 + k] = soup[t + 6 + k]; soup[t + 6 + k] = s; }
    }
  }
  return new Float32Array(soup);
}

// A plain standing plate, handy for trying things on a flat face.
export function flatPlate() {
  const w = 10, d = 1, h = 14;
  const p = [[-w, -d, 0], [w, -d, 0], [w, d, 0], [-w, d, 0], [-w, -d, h * 2], [w, -d, h * 2], [w, d, h * 2], [-w, d, h * 2]];
  const quads = [[0, 3, 2, 1], [4, 5, 6, 7], [0, 1, 5, 4], [1, 2, 6, 5], [2, 3, 7, 6], [3, 0, 4, 7]];
  return new Float32Array(soupFromGrid(p, quads, false));
}

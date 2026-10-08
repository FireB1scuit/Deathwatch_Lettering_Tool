// Built-in test models (triangle soups, millimetres, Z up).

function soupFromGrid(points, quads, flip) {
  const out = [];
  for (const [a, b, c, d] of quads) {
    const tri = flip ? [a, c, b, a, d, c] : [a, b, c, a, c, d];
    for (const i of tri) out.push(points[i][0], points[i][1], points[i][2]);
  }
  return out;
}

// A plain standing plate, handy for trying things on a flat face.
export function flatPlate() {
  const w = 10, d = 1, h = 14;
  const p = [[-w, -d, 0], [w, -d, 0], [w, d, 0], [-w, d, 0], [-w, -d, h * 2], [w, -d, h * 2], [w, d, h * 2], [-w, d, h * 2]];
  const quads = [[0, 3, 2, 1], [4, 5, 6, 7], [0, 1, 5, 4], [1, 2, 6, 5], [2, 3, 7, 6], [3, 0, 4, 7]];
  return new Float32Array(soupFromGrid(p, quads, false));
}

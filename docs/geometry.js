// Projective geometry for offside lines. Port of var_tool/geometry.py.
//
// Lines and points are homogeneous 3-vectors, image coords are pixels
// (x right, y down).
//
// * Vanishing point: two pitch lines parallel to the goal line meet at a
//   vanishing point in the image. The offside line through a player is the
//   line from their ground point to that point.
// * Rectangle homography: 4 corners of a box of known size give a full
//   image -> pitch mapping, so distances can be measured in metres.

// Width along the goal line, depth into the pitch, metres.
export const RECTANGLES = {
  penalty: [40.32, 16.5],
  goal: [18.32, 5.5],
};

export const hom = (p) => [p[0], p[1], 1];

export const cross = (a, b) => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];

export const lineThrough = (p, q) => cross(hom(p), hom(q));

/** lineA / lineB are [[x1, y1], [x2, y2]] pairs of image points. */
export function vanishingPoint(lineA, lineB) {
  const vp = cross(lineThrough(...lineA), lineThrough(...lineB));
  const n = Math.hypot(...vp);
  if (!(n > 0)) throw new Error('Calibration lines are identical');
  return vp.map((v) => v / n);
}

export const offsideLineVP = (vp, p) => cross(hom(p), vp);

/** Solve A x = b (n x n) with partial pivoting. Returns null if singular. */
function solve(A, b) {
  const n = b.length;
  const M = A.map((row, i) => [...row, b[i]]);
  const scale = Math.max(...M.flat().map(Math.abs)) || 1;
  for (let c = 0; c < n; c++) {
    let piv = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[piv][c])) piv = r;
    if (Math.abs(M[piv][c]) < 1e-12 * scale) return null;
    [M[c], M[piv]] = [M[piv], M[c]];
    for (let r = 0; r < n; r++) {
      if (r === c) continue;
      const f = M[r][c] / M[c][c];
      if (f) for (let k = c; k <= n; k++) M[r][k] -= f * M[c][k];
    }
  }
  return M.map((row, i) => row[n] / row[i]);
}

/** Homography (3x3) mapping 4 src points exactly onto 4 dst points. */
export function homographyFrom4(src, dst) {
  // Normalise src for conditioning (pixel coords are ~1000).
  const cx = src.reduce((s, p) => s + p[0], 0) / 4;
  const cy = src.reduce((s, p) => s + p[1], 0) / 4;
  const sc = Math.sqrt(2) / (src.reduce((s, p) => s + Math.hypot(p[0] - cx, p[1] - cy), 0) / 4 || 1);
  const A = [];
  const b = [];
  for (let i = 0; i < 4; i++) {
    const x = (src[i][0] - cx) * sc;
    const y = (src[i][1] - cy) * sc;
    const [u, v] = dst[i];
    A.push([x, y, 1, 0, 0, 0, -u * x, -u * y]);
    b.push(u);
    A.push([0, 0, 0, x, y, 1, -v * x, -v * y]);
    b.push(v);
  }
  const h = solve(A, b);
  if (!h || !h.every(Number.isFinite)) throw new Error('Could not compute homography from these points');
  const Hn = [[h[0], h[1], h[2]], [h[3], h[4], h[5]], [h[6], h[7], 1]];
  const T = [[sc, 0, -sc * cx], [0, sc, -sc * cy], [0, 0, 1]];
  return matMul(Hn, T);
}

function matMul(A, B) {
  return A.map((row) => [0, 1, 2].map((j) => row[0] * B[0][j] + row[1] * B[1][j] + row[2] * B[2][j]));
}

/**
 * Homography image -> pitch from 4 clicked rectangle corners.
 * Click order: the two corners on the goal line (A, B), then the far corner
 * in front of B, then the one in front of A.
 * Pitch coords: x = distance from goal line, y = along the goal line.
 */
export function rectangleHomography(imgPts, width, depth) {
  return homographyFrom4(imgPts, [[0, 0], [0, width], [depth, width], [depth, 0]]);
}

export function toPitch(H, p) {
  const x = H[0][0] * p[0] + H[0][1] * p[1] + H[0][2];
  const y = H[1][0] * p[0] + H[1][1] * p[1] + H[1][2];
  const w = H[2][0] * p[0] + H[2][1] * p[1] + H[2][2];
  return [x / w, y / w];
}

/** Image line of {x = player's distance from the goal line}: l = H^T l'. */
export function offsideLineH(H, p) {
  const x = toPitch(H, p)[0];
  return [0, 1, 2].map((j) => H[0][j] - x * H[2][j]);
}

/** Clip an infinite line to the image. Returns [[x1, y1], [x2, y2]] or null. */
export function clipLine(line, w, h) {
  const [a, b, c] = line;
  const eps = 1e-12;
  const pts = [];
  if (Math.abs(b) > eps) {
    for (const x of [0, w - 1]) {
      const y = -(a * x + c) / b;
      if (y >= -1e-6 && y <= h - 1 + 1e-6) pts.push([x, y]);
    }
  }
  if (Math.abs(a) > eps) {
    for (const y of [0, h - 1]) {
      const x = -(b * y + c) / a;
      if (x >= -1e-6 && x <= w - 1 + 1e-6) pts.push([x, y]);
    }
  }
  const uniq = [];
  for (const p of pts) {
    if (uniq.every((q) => Math.abs(p[0] - q[0]) > 0.5 || Math.abs(p[1] - q[1]) > 0.5)) uniq.push(p);
  }
  if (uniq.length < 2) return null;
  let best = null;
  let bd = -1;
  for (let i = 0; i < uniq.length; i++) {
    for (let j = i + 1; j < uniq.length; j++) {
      const d = (uniq[i][0] - uniq[j][0]) ** 2 + (uniq[i][1] - uniq[j][1]) ** 2;
      if (d > bd) {
        best = [uniq[i], uniq[j]];
        bd = d;
      }
    }
  }
  return best;
}

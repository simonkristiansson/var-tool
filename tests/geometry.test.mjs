// Tests for the browser geometry (docs/geometry.js). Run: node tests/geometry.test.mjs
import assert from 'node:assert/strict';
import * as g from '../docs/geometry.js';

// Same made-up broadcast camera as tests/test_geometry.py: pitch metres -> image px
const P2I = [[30, 25, 400], [-6, 2, 600], [-0.012, 0.004, 1]];
const img = (x, y) => {
  const p = P2I.map((r) => r[0] * x + r[1] * y + r[2]);
  return [p[0] / p[2], p[1] / p[2]];
};
const onLine = ([a, b, c], p, tol = 1e-6) => Math.abs(a * p[0] + b * p[1] + c) / Math.hypot(a, b) < tol;

let n = 0;
const test = (name, fn) => { fn(); n++; console.log('ok', name); };

for (const [px, py] of [[3, 2], [11.2, -8], [25, 15]]) {
  test(`vanishing point line ${px},${py}`, () => {
    const vp = g.vanishingPoint([img(0, -20), img(0, 25)], [img(16.5, -20), img(16.5, 20)]);
    const line = g.offsideLineVP(vp, img(px, py));
    for (const y of [-30, 0, 30]) assert.ok(onLine(line, img(px, y), 1e-3));
  });
}

test('rectangle homography line and distance', () => {
  const [w, d] = g.RECTANGLES.penalty;
  const H = g.rectangleHomography([img(0, 0), img(0, w), img(d, w), img(d, 0)], w, d);
  const p = g.toPitch(H, img(7.3, 12));
  assert.ok(Math.abs(p[0] - 7.3) < 1e-6 && Math.abs(p[1] - 12) < 1e-6, String(p));
  const line = g.offsideLineH(H, img(7.3, 12));
  for (const y of [-10, 5, 40]) assert.ok(onLine(line, img(7.3, y), 1e-3));
});

test('degenerate corners throw', () => {
  assert.throws(() => g.rectangleHomography([[0, 0], [10, 0], [20, 0], [30, 0]], 40, 16));
  assert.throws(() => g.vanishingPoint([[0, 0], [0, 0]], [[1, 1], [2, 2]]));
});

test('parallel image lines: vp at infinity', () => {
  const vp = g.vanishingPoint([[0, 0], [100, 0]], [[0, 50], [100, 50]]);
  assert.ok(onLine(g.offsideLineVP(vp, [30, 20]), [500, 20]));
});

test('clip line', () => {
  const seg = g.clipLine([0, 1, -50], 200, 100);
  assert.deepEqual(seg.map((p) => p[0]).sort((a, b) => a - b), [0, 199]);
  assert.equal(g.clipLine([0, 1, -500], 200, 100), null);
});

console.log(`\n${n} passed`);

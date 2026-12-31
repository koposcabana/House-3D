import test from 'node:test';
import assert from 'node:assert/strict';
import { squareUp } from '../core.js';
const turn = (c, a) => c.map(([x, z]) => [Math.cos(a) * x - Math.sin(a) * z, Math.sin(a) * x + Math.cos(a) * z]);
const skew = c => Math.max(...c.map((p, i) => { const a = c.at(i - 1), b = c[(i + 1) % c.length], u = [p[0] - a[0], p[1] - a[1]], v = [b[0] - p[0], b[1] - p[1]]; return Math.abs(u[0] * v[0] + u[1] * v[1]) / Math.hypot(...u) / Math.hypot(...v); }));
test('an L-shaped room at any angle becomes exactly square', () => {
  const L = [[0, 0], [5, 0], [5, 2], [3, 2], [3, 4], [0, 4]], bumps = [[.05, -.04], [-.03, .05], [.04, .02], [-.05, .05], [.02, -.05], [0, .04]];
  for (let a = 0; a < 6.3; a += 0.4) {
    const r = squareUp(turn(L.map((p, i) => [p[0] + bumps[i][0], p[1] + bumps[i][1]]), a), true);
    assert.ok(skew(r.corners) < 1e-9 && r.moved < 0.1 && r.moved > 0 && r.odd === 0, JSON.stringify(r));
  }
});
test('short walls follow the long ones, however far off their angle is', () => {
  const r = squareUp([[0, 0], [0.15, 0.05], [0.12, 0.17], [4, 0.2], [4, 3], [0, 3]], true);
  assert.equal(r.odd, 0); assert.ok(skew(r.corners) < 1e-9 && r.moved < 0.08, JSON.stringify(r));
});
test('a slanted wall stays slanted', () => {
  const r = squareUp([[0, 0], [4, 0.05], [4.05, 2], [3, 3], [0, 3]], true), [a, b] = [r.corners[2], r.corners[3]];
  assert.equal(r.odd, 1); assert.ok(Math.abs(Math.atan2(b[1] - a[1], b[0] - a[0]) * 180 / Math.PI - 136) < 5);
});
test('a room that is not square stays as marked', () => {
  const c = [[0, 0], [8, 0.9], [7, 6], [0, 5]], r = squareUp(c, true);
  assert.ok(r.far > 0.3); assert.deepEqual(r.corners, c);
  const tri = [[0, 0], [4, 0], [2, 3]]; assert.deepEqual(squareUp(tri, true).corners, tri);
});

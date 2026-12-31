import test from 'node:test';
import assert from 'node:assert/strict';
import { findCorner, upright, Lock, WALL, FLOOR, CEILING } from '../corner.js';

const N = 512;
/** Walls with an edge that bends at (cx, cy). Slopes are rows per column on each side. */
function room(cx, cy, left, right, kind) {
  const m = new Uint8Array(N * N).fill(WALL);
  for (let x = 0; x < N; x++) {
    const edge = cy + (x < cx ? (x - cx) * left : (x - cx) * right);
    for (let y = 0; y < N; y++) if (kind === CEILING ? y < edge : y > edge) m[y * N + x] = kind;
  }
  return m;
}
const near = (c, x, y) => assert.ok(c && Math.hypot(c.x * N - x, c.y * N - y) < 4, JSON.stringify(c));

test('finds a ceiling corner and a floor corner', () => {
  near(findCorner(room(230, 200, 0.4, -0.5, CEILING), N, CEILING), 230, 200);
  near(findCorner(room(300, 320, -0.4, 0.5, FLOOR), N, FLOOR), 300, 320);
});
test('a straight edge or no edge is not a corner', () => {
  assert.equal(findCorner(room(256, 200, 0.2, 0.2, CEILING), N, CEILING), null);
  assert.equal(findCorner(new Uint8Array(N * N).fill(WALL), N, CEILING), null);
});
test('a small object over the edge does not move the corner', () => {
  const m = room(230, 200, 0.4, -0.5, CEILING);
  for (let y = 120; y < 230; y++) for (let x = 300; x < 325; x++) m[y * N + x] = 0;
  near(findCorner(m, N, CEILING), 230, 200);
});
test('tells an upside down picture from where the phone points', () => {
  const up = room(230, 200, 0.4, -0.5, CEILING);
  assert.equal(upright(up, 0.6), 1);
  assert.equal(upright(up, -0.6), -1);
  assert.equal(upright(up.slice().reverse(), 0.6), -1);
  assert.equal(upright(up, 0), 0);
});
test('locks only when two of three sightings agree, and lets go after misses', () => {
  const l = new Lock(), p = (x, z) => ({ x, y: 0, z });
  l.add(p(1, 1)); assert.equal(l.point, null);
  l.add(p(3, 1)); assert.equal(l.point, null);
  l.add(p(1.06, 1)); assert.ok(Math.abs(l.point.x - 1.03) < 1e-9);
  l.add(null); l.add(null); assert.ok(l.point);
  l.add(null); l.add(null); assert.equal(l.point, null);
});

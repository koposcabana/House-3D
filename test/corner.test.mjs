import test from 'node:test';
import assert from 'node:assert/strict';
import { findCorners, upright, Sightings, WALL, FLOOR, CEILING } from '../corner.js';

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
const first = (...a) => findCorners(...a)[0];
const near = (c, x, y) => assert.ok(c && Math.hypot(c.x * N - x, c.y * N - y) < 4, JSON.stringify(c));

test('finds a ceiling corner and a floor corner', () => {
  near(first(room(230, 200, 0.4, -0.5, CEILING), N, CEILING), 230, 200);
  near(first(room(300, 320, -0.4, 0.5, FLOOR), N, FLOOR), 300, 320);
});
test('a straight edge or no edge is not a corner', () => {
  assert.deepEqual(findCorners(room(256, 200, 0.2, 0.2, CEILING), N, CEILING), []);
  assert.deepEqual(findCorners(new Uint8Array(N * N).fill(WALL), N, CEILING), []);
});
test('a small object over the edge does not move the corner', () => {
  const m = room(230, 200, 0.4, -0.5, CEILING);
  for (let y = 120; y < 230; y++) for (let x = 300; x < 325; x++) m[y * N + x] = 0;
  near(first(m, N, CEILING), 230, 200);
});
test('tells an upside down picture from where the phone points', () => {
  const up = room(230, 200, 0.4, -0.5, CEILING);
  assert.equal(upright(up, 0.6), 1);
  assert.equal(upright(up, -0.6), -1);
  assert.equal(upright(up.slice().reverse(), 0.6), -1);
  assert.equal(upright(up, 0), 0);
});
test('finds each corner of a small jog in the wall', () => {
  // The wall runs left, steps toward the viewer over 60 columns, then runs on.
  const m = new Uint8Array(N * N).fill(WALL), edge = x => x < 200 ? 300 - (x - 200) * 0.1 : x < 260 ? 300 + (x - 200) * 0.9 : 354 + (x - 260) * 0.1;
  for (let x = 0; x < N; x++) for (let y = Math.ceil(edge(x)); y < N; y++) m[y * N + x] = FLOOR;
  const found = findCorners(m, N, FLOOR);
  for (const [x, y] of [[200, 300], [260, 354]]) assert.ok(found.some(c => Math.hypot(c.x * N - x, c.y * N - y) < 6), `${x},${y} in ${JSON.stringify(found)}`);
});
test('a wavy edge does not fill the view with corners', () => {
  const m = new Uint8Array(N * N).fill(WALL);
  for (let x = 0; x < N; x++) for (let y = 0; y < 200 + 14 * Math.abs((x / 30) % 2 - 1); y++) m[y * N + x] = CEILING;
  assert.ok(findCorners(m, N, CEILING).length <= 1);
});
const eye = { x: 0, y: 1.4, z: 0 }, p = (x, z) => ({ x, y: 0, z });
test('trusts a corner after two looks agree, and lets go after misses', () => {
  const s = new Sightings();
  s.add([p(1, 1)], eye); assert.equal(s.points.length, 0);
  s.add([p(1.04, 1), p(2, 2)], eye);
  assert.equal(s.points.length, 1); assert.ok(Math.abs(s.points[0].x - 1.02) < 1e-9);
  for (let i = 0; i < 3; i++) s.add([], eye);
  assert.equal(s.points.length, 1);
  s.add([], eye); assert.equal(s.points.length, 0);
});
test('keeps close corners apart and their numbers steady', () => {
  const s = new Sightings();
  for (let i = 0; i < 3; i++) s.add([p(1, 1), p(1.15, 1)], eye);
  assert.deepEqual(s.points.map(t => [t.number, Math.round(t.x * 100)]), [[1, 100], [2, 115]]);
  for (let i = 0; i < 3; i++) s.add([p(1.15, 1), p(0.5, 1), p(1, 1)], eye);
  assert.deepEqual(s.points.map(t => [t.number, Math.round(t.x * 100)]), [[1, 100], [2, 115], [3, 50]]);
});

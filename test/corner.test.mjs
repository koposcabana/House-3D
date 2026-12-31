import test from 'node:test';
import assert from 'node:assert/strict';
import { findCorners, upright, Sightings, Choices, WALL, FLOOR, CEILING } from '../corner.js';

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
test('trusts a corner after three looks agree, and keeps it through short gaps', () => {
  const s = new Sightings();
  s.add([p(1, 1)], eye); s.add([p(1.04, 1), p(2, 2)], eye);
  assert.equal(s.points.length, 0);
  s.add([p(1.02, 1)], eye);
  assert.equal(s.points.length, 1);
  for (let i = 0; i < 20; i++) s.add([], eye, () => false);
  assert.equal(s.points.length, 1, 'looking elsewhere does not forget it');
  for (let i = 0; i < 7; i++) s.add([], eye);
  assert.equal(s.points.length, 1);
  s.add([], eye); assert.equal(s.points.length, 0);
});
test('keeps close corners apart, and their numbers and places steady', () => {
  const s = new Sightings();
  for (let i = 0; i < 4; i++) s.add([p(1, 1), p(1.15, 1)], eye);
  const before = s.points.map(t => [t.number, t.x]);
  for (let i = 0; i < 12; i++) s.add([p(1.15 + (i % 2 ? 0.03 : -0.03), 1), p(0.5, 1), p(1 + (i % 3 - 1) * 0.03, 1)], eye);
  assert.deepEqual(s.points.slice(0, 2).map(t => [t.number, t.x]), before);
  assert.equal(s.points[2].number, 3);
});
test('the offer holds still, prefers the nearest, and fades after a pick', () => {
  const c = new Choices(), at = (number, a) => ({ number, a }), t = [at(1, 2), at(2, 5), at(3, 8)], angle = k => k.a;
  c.update(1000, t.slice(0, 2), angle, 10);
  assert.deepEqual([c.list.map(k => k.number), c.best.number], [[1, 2], 1]);
  c.update(2000, t, angle, 10);
  assert.equal(c.list.length, 2, 'a third one waits');
  c.update(4100, t, angle, 10);
  assert.equal(c.list.length, 3);
  t[0].a = 5; t[1].a = 3; c.update(4200, t, angle, 10);
  assert.equal(c.best.number, 1, 'a small difference does not change the preferred one');
  t[0].a = 12; c.update(4300, t, angle, 10);
  assert.deepEqual([c.list.length, c.best.number], [3, 2], 'just past the limit still counts');
  c.fade(); c.update(9000, t, angle, 10);
  assert.deepEqual([c.list.length, c.faded.size], [0, 3]);
});

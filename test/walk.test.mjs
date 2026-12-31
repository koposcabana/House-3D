import test from 'node:test';
import assert from 'node:assert/strict';
import { Survey } from '../survey.js';
import { fresh } from '../walk.js';
import { describe, HOUSE } from './house.js';
import { look } from './math.js';
const FLOOR = -1.4, near = (p, q, e = 0.05) => assert.ok(Math.hypot(p.x - q[0], p.z - q[1]) < e, JSON.stringify([p, q]));
const shoot = (o, at) => { const { pose, view, projection } = look(o, at, true); return { camera: o, matrix: pose, view, projection }; };
const start = () => Object.assign(new Survey(FLOOR), { live: true });
/** One picture on the way, and what Claude would say about it. change edits the answer. */
function see(s, x, z, ax, az, change = k => k, more = {}) { const photo = shoot({ x, y: 0, z }, { x: ax, y: -0.7, z: az }); s.apply({ photo, seen: change(describe(photo, HOUSE, FLOOR)), spots: {}, live: true, wanted: 'walk', ...more }); return s; }
const around = (s, x, z, far = 2, n = 10) => { for (let i = 0; i < n; i++) see(s, x, z, x + far * Math.sin(i / n * 6.283), z - far * Math.cos(i / n * 6.283)); };

test('walking through a door leads to a new room, and walking back to the first one', () => {
  const s = start(); around(s, 2.5, 2); around(s, 1.5, 2.6); assert.ok(s.rooms[0].outline()); assert.equal(s.rooms.length, 1);
  see(s, 4.6, 2.85, 7, 2.85); see(s, 5.6, 2.85, 7, 0.2); assert.equal(s.rooms.length, 2); assert.equal(s.active.id, 2); assert.equal(s.active.name, 'kitchen');
  around(s, 6, 1.8); around(s, 6.2, 1.2, 2, 8); const k = s.rooms[1]; assert.ok(k.outline(), JSON.stringify(k.corners.map(c => [c.x, c.z, c.next])));
  see(s, 5.5, 2.85, 2, 2.85); see(s, 4.2, 2.85, 0.2, 0.2); assert.equal(s.active.id, 1); assert.equal(s.rooms.length, 2);
});
test('back through a door into a room that is not closed yet is not a third room', () => {
  const s = start(); see(s, 2.5, 2, 5, 3); see(s, 4.4, 2.85, 7, 2.85); see(s, 5.6, 2.85, 8.4, 0.2); assert.equal(s.rooms.length, 2);
  see(s, 4.4, 2.85, 1, 0.2); assert.equal(s.active.id, 1); assert.equal(s.rooms.length, 2);
});
test('the person can say that they are in a new room', () => { const s = start(); see(s, 2.5, 2, 5, 3); see(s, 6, 1, 8.4, 0.2, k => k, { newRoom: true }); assert.equal(s.rooms.length, 2); });
test('a corner that is not there goes away again, and one placed by hand never does', () => {
  const wrong = k => ({ ...k, corners: [...k.corners, { id: null, right_side: 'wall', floor: { x: 0.5, y: 0.6 }, ceiling: null, edge: 'floor', wall_left: null, wall_right: null }] });
  for (const hand of [false, true]) {
    const s = start(); see(s, 2.5, 3, 2.6, 0.5, wrong); const c = s.active.corners.at(-1), n = s.active.corners.length;
    if (hand) s.decide({ move: { id: c.id, x: c.x, z: c.z } });
    see(s, 2.2, 3.2, 2.6, 0.5); see(s, 2.8, 3.2, 2.6, 0.5); assert.ok(s.active.corners.length >= n, 'twice is not enough'); see(s, 2.5, 3.4, 2.6, 0.5);
    assert.equal(s.active.corners.some(k => k.id === c.id), hand);
  }
});
test('what most pictures say a side is wins, and what the person placed stays put', () => {
  const s = start(), stairs = k => ({ ...k, corners: k.corners.map(c => ({ ...c, right_side: 'stairs' })) });
  see(s, 2.5, 2, 5, 0, stairs); const c = s.active.corners.find(k => Math.hypot(k.x - 5, k.z) < 0.2); assert.equal(c.side, 'stairs');
  see(s, 2, 2.4, 5, 0); see(s, 2.6, 2.6, 5, 0); assert.equal(c.side, 'wall');
  s.decide({ move: { id: c.id, x: 4.8, z: 0.1 } }); see(s, 2, 2, 5, 0); see(s, 2.6, 2.2, 5, 0); near(c, [4.8, 0.1], 1e-9);
  const again = Survey.replay(s.record()); near(again.active.corner(c.id), [4.8, 0.1], 1e-3); assert.equal(again.active.corner(c.id).side, 'wall');
});
test('a view counts as new when it is from elsewhere, turned, or a second look much later', () => {
  const v = (x, a, at = 0) => ({ eye: { x, y: 0, z: 0 }, dir: { x: Math.sin(a), y: 0, z: -Math.cos(a) }, at });
  assert.ok(fresh(v(0, 0), [], 0)); assert.ok(!fresh(v(0.3, 0.2), [v(0, 0)], 1000)); assert.ok(fresh(v(1, 0), [v(0, 0)], 1000)); assert.ok(fresh(v(0, 0.6), [v(0, 0)], 1000));
  assert.ok(fresh(v(0, 0), [v(0, 0)], 20000)); assert.ok(!fresh(v(0, 0), [v(0, 0), v(0, 0, 16000)], 90000));
});
test('one door that two pictures put in different places is still one door, and it still leads to the next room', () => {
  const s = start(); around(s, 2.5, 2); around(s, 1.5, 2.6); see(s, 4.6, 2.85, 7, 2.85); see(s, 5.6, 2.85, 7, 0.2);
  see(s, 3, 2.6, 5, 2.9, k => ({ ...k, corners: [], openings: k.openings.map(o => ({ ...o, left: o.left && { ...o.left, x: o.left.x + 0.12, y: o.left.y - 0.03 }, right: o.right && { ...o.right, x: Math.min(1, o.right.x + 0.12), y: o.right.y - 0.03 } })) }));
  const doors = s.rooms[0].openings.filter(o => o.type === 'door' && o.mid); assert.equal(doors.length, 1, JSON.stringify(doors)); assert.equal(doors[0].to, 2);
});

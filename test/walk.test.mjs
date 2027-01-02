import test from 'node:test';
import assert from 'node:assert/strict';
import { Survey, ceilingFrom } from '../survey.js';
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

/** Pictures that look up at the ceiling corners, in a house where furniture hides every floor corner. */
const upward = (s, house, x, z, noise, n = 10) => { for (let i = 0; i < n; i++) { const photo = shoot({ x, y: 0, z }, { x: x + 2 * Math.sin(i / n * 6.283), y: 0.5, z: z - 2 * Math.cos(i / n * 6.283) }); s.apply({ photo, seen: describe(photo, house, FLOOR, noise), spots: {}, live: true, wanted: 'walk' }); } return s; };
test('where furniture hides the floor, ceiling corners make the room, and two places to stand give its height', () => {
  for (const height of [2.3, 2.44, 2.9]) for (const wobble of [0, 0.008]) {
    let seed = 5; const noise = () => { seed = seed * 16807 % 2147483647; return (seed / 2147483647 - 0.5) * wobble; }, house = { ...HOUSE, height, couches: true }, s = start();
    upward(s, house, 2.5, 2, noise); const r = s.rooms[0]; assert.equal(r.corners.length, 4, 'shown at once');
    upward(s, house, 1.4, 2.9, noise); upward(s, house, 3.6, 1.2, noise); const q = s.rooms[0], tell = JSON.stringify([height, wobble, q.height, q.corners.map(c => [c.x, c.z])]);
    assert.ok(Math.abs(q.height - height) < 0.06, tell); assert.equal(q.corners.length, 4, tell); for (const c of q.corners) near(c, [c.x > 2.5 ? 5 : 0, c.z > 2 ? 4 : 0], 0.15);
    assert.ok(q.outline(), tell); const again = Survey.replay(s.record()).rooms[0].corners.map(c => [c.x, c.z]); again.forEach(([x, z], i) => near(q.corners[i], [x, z], 0.02));
  }
});
test('one look at the floor corrects what an assumed ceiling height said', () => {
  const s = start(), house = { ...HOUSE, height: 2.9 }; upward(s, { ...house, couches: true }, 2.5, 2); const off = Math.max(...s.rooms[0].corners.map(c => Math.hypot(c.x - (c.x > 2.5 ? 5 : 0), c.z - (c.z > 2 ? 4 : 0)))); assert.ok(off > 0.3);
  s.decide({ markHeight: 2.9 }); for (const c of s.rooms[0].corners) near(c, [c.x > 2.5 ? 5 : 0, c.z > 2 ? 4 : 0], 0.05); assert.equal(s.rooms[0].corners.length, 4);
  s.undo(); assert.equal(s.rooms[0].corners.length, 4);
  assert.equal(ceilingFrom([], FLOOR), null);
});
test('a second room takes the ceiling height of the first', () => {
  const s = start(); around(s, 2.5, 2); around(s, 1.5, 2.6); see(s, 1.5, 2, 5, 0, k => k); upward(s, HOUSE, 2.5, 2); assert.ok(Math.abs(s.rooms[0].height - 2.5) < 0.05, String(s.rooms[0].height));
  see(s, 5.6, 2.85, 7, 0.2); upward(s, { ...HOUSE, couches: true }, 6, 1.8); const k = s.rooms[1]; assert.ok(k.corners.length >= 4, JSON.stringify(k.corners)); assert.ok(Math.abs(s.tall(k) - 2.5) < 0.05);
});

/** The person taps a corner that cabinets hide, so Claude only sees a piece of its upright line. */
const tapped = (s, x, z, [cx, cz]) => { const photo = shoot({ x, y: 0, z }, { x: cx, y: -0.3, z: cz }); s.said = null; s.apply({ photo, seen: { ...describe(photo, { ...HOUSE, blind: [cx, cz] }, FLOOR), told: { floor: null, ceiling: null, line: { x: 0.5, y: 0.5 }, right_side: 'wall' } }, spots: {}, live: true, wanted: 'walk' }); return s.said; };
test('a tapped corner behind cabinets is where the walls that lead to it cross the line of sight', () => {
  const s = start(), house = { ...HOUSE, blind: [0, 0] }; for (const [x, z] of [[2.5, 2], [1.5, 2.6]]) for (let i = 0; i < 10; i++) { const photo = shoot({ x, y: 0, z }, { x: x + 2 * Math.sin(i * 0.6283), y: -0.7, z: z - 2 * Math.cos(i * 0.6283) }); s.apply({ photo, seen: describe(photo, house, FLOOR), spots: {}, live: true, wanted: 'walk' }); }
  const [dashed] = s.rooms[0].corners.filter(c => c.est); near(dashed, [0, 0], 0.1); assert.ok(s.rooms[0].outline() && !s.rooms[0].settled); assert.equal(tapped(s, 2.5, 2, [0, 0]), 'placed'); assert.equal(s.rooms[0].corners.length, 4); assert.ok(s.rooms[0].settled); near(s.rooms[0].corners.at(-1), [0, 0], 0.1);
  assert.equal(tapped(s, 2, 2.4, [0, 0]), 'known'); assert.equal(Survey.replay(s.record()).rooms[0].corners.length, 4);
});
test('with no wall leading to it, a second tap from the side settles it', () => {
  const s = start(); assert.equal(tapped(s, 2.5, 3.4, [0, 0]), 'again'); s.rooms[0].corners = []; assert.ok(s.halfTold); assert.equal(tapped(s, 3.6, 1, [0, 0]), 'placed'); assert.equal(s.halfTold, undefined); near(s.rooms[0].corners.find(c => c.told), [0, 0], 0.05);
});

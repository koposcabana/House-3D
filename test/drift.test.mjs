import test from 'node:test';
import assert from 'node:assert/strict';
import { leapt, compare, moveBy, movePhoto, between, about, part, agree } from '../drift.js';
import { Survey } from '../survey.js';
import { describe, HOUSE } from './house.js';
import { look } from './math.js';
const eye = { x: 2, y: 0, z: 2 }, room = [[0, 0], [5, 0], [5, 4], [0, 4]].map(([x, z]) => ({ x, z })), near = (a, b, e = 1e-6) => assert.ok(Math.hypot(a.x - b.x, a.z - b.z) < e, JSON.stringify([a, b]));
const slip = (deg, dx, dz) => ({ turn: deg * Math.PI / 180, x: 2, z: 2, dx, dz });
test('corners where they should be are good, also when they are a little off', () => {
  assert.equal(compare(room.slice(0, 2), room, eye).state, 'good');
  assert.equal(compare([{ x: 0.08, z: -0.06 }, { x: 5.1, z: 0.1 }], room, eye).state, 'good');
  assert.equal(compare([room[0]], room, eye).state, 'fair'); assert.equal(compare([{ x: 2.5, z: 1 }], room, eye).state, 'unknown'); assert.equal(compare([], room, eye).state, 'unknown');
});
test('a turn and a shift are found from two corners', () => {
  for (const m of [slip(6, 0.3, -0.25), slip(-12, 0.1, 0.4), slip(0, 0.7, 0)]) { const c = compare(room.slice(1, 3).map(p => moveBy(m, p)), room, eye); assert.equal(c.state, 'off'); for (const p of room) near(moveBy(c.move, p), moveBy(m, p), 1e-6); assert.ok(agree(c.move, m, eye)); }
});
test('one new corner beside the known ones is a corner, not drift', () => assert.equal(compare([...room.slice(0, 2), { x: 4.6, z: 0 }], room, eye).state, 'good'));
test('a picture and a place move the same way', () => {
  const o = { x: 1, y: 0, z: 2 }, { pose, view, projection } = look(o, { x: 4, y: -0.5, z: 1 }, true), m = slip(9, 0.3, 0.2), p = movePhoto(m, { camera: o, matrix: pose, view, projection });
  const want = look(moveBy(m, o), moveBy(m, { x: 4, y: -0.5, z: 1 }), true); want.pose.forEach((v, i) => assert.ok(Math.abs(v - p.matrix[i]) < 1e-6)); want.view.forEach((v, i) => assert.ok(Math.abs(v - p.view[i]) < 1e-6, `view ${i}`));
  const b = between(pose, p.matrix); near(moveBy(b, { x: 3, z: 3 }), moveBy(m, { x: 3, z: 3 })); near(moveBy(about(m, { x: 9, z: 1 }), { x: 0, z: 0 }), moveBy(m, { x: 0, z: 0 })); near(moveBy(part(m, 0), o), o);
});
test('taking the drift out again puts the corners back, and what was moved by hand moves along', () => {
  const s = Object.assign(new Survey(-1.4), { live: true }), see = (x, z, ax, az, m, path) => { const o = { x, y: 0, z }, { pose, view, projection } = look(o, { x: ax, y: -0.7, z: az }, true), real = { camera: o, matrix: pose, view, projection }; s.apply({ photo: m ? movePhoto(m, real) : real, seen: describe(real, HOUSE, -1.4), spots: {}, live: true, path, wanted: 'walk' }); };
  see(2.5, 2, 5, 0, null, 0); const c = s.active.corners.find(k => Math.hypot(k.x - 5, k.z) < 0.1); s.decide({ move: { id: c.id, x: 4.9, z: 0.05 } }); s.log.at(-1).path = 0;
  const m = slip(8, 0.4, 0.1); see(2.5, 2.2, 5, 4, m, 5); see(2, 2, 0, 4, m, 6); const n = s.log.length;
  s.correct(e => e.path < 5 ? m : null); assert.equal(s.log.length, n);
  const at = (x, z) => { const p = moveBy(m, { x, z }); return Math.min(...s.active.corners.map(k => Math.hypot(k.x - p.x, k.z - p.z))); };
  assert.ok(at(4.9, 0.05) < 1e-6); assert.ok(at(5, 4) < 0.05 && at(0, 4) < 0.05); assert.equal(s.active.corners.filter(k => !k.est).length, 3);
});
test('a stutter while turning is no jump, but a real one is', () => {
  const at = (time, x, a) => ({ time, eye: { x, y: 0, z: 0 }, dir: { x: Math.sin(a), y: 0, z: -Math.cos(a) } });
  const turning = [...Array(20)].map((_, i) => at(i * 16, i * 0.02, i * 0.05)), still = turning.map(k => at(k.time, 0, 0));
  assert.equal(leapt(turning, at(320, 0.4, 1)), false);
  assert.equal(leapt(turning, at(320, 0.52, 1.3)), false, 'six frames in one');
  assert.equal(leapt(still, at(320, 0, 0.25)), true); assert.equal(leapt(still, at(320, 0.3, 0)), true); assert.equal(leapt(turning, at(320, 1.4, 1)), true);
  assert.equal(leapt([at(0, 0, 0), at(300, 0, 0)], at(316, 0.6, 1.5)), false, 'the place comes a frame late');
  assert.equal(leapt([], at(0, 0, 0)), false);
});

test('a turn on the spot finds a room that is far off, and does not take part of one for sure', () => {
  const s = Object.assign(new Survey(-1.4), { live: true }); s.rooms[0].corners = room.map((c, i) => ({ ...c, id: `C${i}`, next: null }));
  const m = slip(40, 1.8, -1.2), seen = room.flatMap(p => [moveBy(m, p), { ...moveBy(m, p), x: moveBy(m, p).x + 0.05 }]), t = s.checkTurn(seen, moveBy(m, eye));
  assert.equal(t.state, 'off'); assert.ok(t.sure); assert.equal(t.count, 4); for (const p of room) near(moveBy(t.move, p), moveBy(m, p), 0.06);
  assert.equal(s.checkTurn(room, eye).state, 'good'); assert.equal(s.checkTurn([{ x: 2, z: 1.2 }, { x: 3, z: 2.8 }, { x: 1, z: 3 }], eye).sure, false);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { crossing, cornerAhead } from '../seam.js';
import { Survey } from '../survey.js';
import { toDrawing } from '../drawing.js';
import { shoot } from './survey.test.mjs';
import { describe } from './house.js';
const look = (x, z, at, slip = 0) => ({ eye: { x, y: 0, z }, way: Math.atan2(at.x - x, z - at.z) + slip }), far = (a, b) => Math.hypot(a.x - b.x, a.z - b.z), ORIGIN = { x: 0, z: 0 };
test('two looks at the same line from the side say where it is, and looks that are too much alike say so', () => {
  const p = crossing(look(2, 2.5, ORIGIN), look(3, 1.6, ORIGIN)); assert.ok(far(p, ORIGIN) < 1e-6);
  const q = crossing(look(2, 2.5, ORIGIN, 0.008), look(3, 1.6, ORIGIN, -0.008)); assert.ok(far(q, ORIGIN) < 0.15, JSON.stringify(q));
  assert.equal(crossing(look(2, 2.5, ORIGIN), look(2.1, 2.4, ORIGIN)).why, 'close'); assert.equal(crossing(look(2, 2, ORIGIN), { eye: { x: 2, y: 0, z: 4 }, way: 2.5 }).why, 'apart');
});
/** What depth shows to both sides of the way to the origin: bend turns the walls, and front brings a flat thing in front of them. */
const sides = (me, { slip = 0, flat = false, outer = false } = {}) => [-1, 1].map(s => [0.08, 0.16, 0.24, 0.32, 0.4].flatMap((a, i) => [0, 1, 2, 3].map(k => {
  const w = me.way + s * (0.05 + a * 0.5), e = 0.012 * Math.sin(i * 7 + k * 3 + s) + slip * (k === 3), u = { x: Math.sin(w), z: -Math.cos(w) };
  const t = flat ? 2 / Math.cos(w - me.way) : outer ? Math.min(...[-me.eye.x / u.x, -me.eye.z / u.z].map((t, j) => { const p = { x: me.eye.x + u.x * t, z: me.eye.z + u.z * t }; return t > 0 && (j ? p.x < 0.001 : p.z < 0.001) ? t : 99; })) : Math.min(...[-me.eye.x / u.x, -me.eye.z / u.z].filter(t => t > 0));
  return { x: me.eye.x + u.x * (t + e), y: 0, z: me.eye.z + u.z * (t + e) };
})));
test('depth places the corner only when it shows two walls that meet square where the person points', () => {
  const me = look(2.2, 2.6, ORIGIN), at = cornerAhead(...sides(me), me); assert.ok(at && far(at, ORIGIN) < 0.08, JSON.stringify(at)); assert.ok(Math.abs(Math.abs(at.leftWay) - Math.PI) < 0.1 && Math.abs(at.rightWay - Math.PI / 2) < 0.1, JSON.stringify(at)); assert.ok(far(cornerAhead(...sides(me, { slip: -0.9 }), me), ORIGIN) < 0.1, 'a shelf in the lowest row does not matter');
  assert.equal(cornerAhead(...sides(me, { flat: true }), me), null, 'a couch is not a corner'); assert.equal(cornerAhead(...sides(me), { ...me, way: me.way + 0.1 }), null, 'not where the person points'); assert.equal(cornerAhead(...sides(me), me, true), null); assert.equal(cornerAhead([], [], me), null);
});
test('a first corner that is roughly placed is corrected by pictures, and its ceiling then tells the height of the room', () => {
  const FLOOR = -1.4, box = [[0, 0], [5, 0], [5, 4], [0, 4]], house = { height: 2.9, openings: [], couches: true, rooms: [{ name: 'den', poly: box }] };
  for (const [dx, dz] of [[0, 0], [0.12, 0.13], [-0.1, -0.1]]) for (const later of [false, true]) {
    const s = new Survey(FLOOR); s.live = true; s.square = true; const eye = { x: 2.6, y: 0, z: 2.1 }; s.decide({ sketch: { ...toDrawing([[0, 0], [300, 0], [300, 240], [0, 240]]), start: 0 } }); s.decide({ mark: { x: dx, z: dz, eye }, from: null, begin: true, rough: true });
    for (const at of [eye, { x: 2, y: 0, z: 2.5 }]) for (let i = 0; i < 10; i++) { const a = -0.88 + i * 0.6283, photo = shoot(at, { x: at.x + 2 * Math.sin(a), y: 0.8, z: at.z - 2 * Math.cos(a) }); s.apply({ photo, seen: describe(photo, house, FLOOR), spots: {}, live: true, wanted: 'walk' }); }
    if (later) for (let i = 0; i < 10; i++) { const a = -0.88 + i * 0.6283, photo = shoot(eye, { x: eye.x + 2 * Math.sin(a), y: -0.8, z: eye.z - 2 * Math.cos(a) }); s.apply({ photo, seen: describe(photo, { ...house, couches: false }, FLOOR), spots: {}, live: true, wanted: 'walk' }); }
    const r = s.toResult().rooms[0], off = Math.max(...box.map(([x, z]) => Math.min(...r.corners.map(c => Math.hypot(c[0] - x, c[1] - z))))), tell = JSON.stringify([dx, later, off, s.rooms[0].height, r.corners]);
    assert.ok(r.closed && r.corners.length === 4, tell); assert.ok(off < (later ? 0.12 : 0.1 + 2 * Math.hypot(dx, dz)), tell); assert.ok(Math.abs(s.tall(s.rooms[0]) - 2.9) < (dx ? 0.25 : 0.05), tell);
    assert.equal(Survey.replay(s.record()).rooms[0].corners.length, 4);
  }
});

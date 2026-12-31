import test from 'node:test';
import assert from 'node:assert/strict';
import { asBuilt, parts, pieces, triangles } from '../parts.js';
import { Survey } from '../survey.js';
const near = (p, q, e = 1e-6) => assert.ok(Math.abs(p - q) < e, `${p} is not ${q}`);
const room = (openings = [], sides = [], corners = [[0, 0], [4, 0], [4, 3], [0, 3]]) => ({ corners, height: 2.4, openings, walls: corners.map((_, i) => ({ side: sides[i], label: 'x' })) });
const stairs = (from, to) => ({ type: 'stairs down', from, to, bottom: 0, top: 0.36 });

test('stairs found along a wall take its place, also when they were placed a bit off', () => {
  const m = asBuilt(room([stairs([4.2, 0.2], [4.1, 2.8])])); assert.deepEqual(m.walls.map(w => w.side), [undefined, 'stairs down', undefined, undefined]);
  const p = parts(m); assert.equal(p.walls.length, 3); assert.deepEqual(p.open.map(o => [o.type, o.length]), [['stairs down', 3]]);
});
test('stairs along part of a wall leave the rest of it', () => {
  const m = asBuilt(room([stairs([1, 0], [2.2, 0])])), p = parts(m); assert.equal(p.walls.length, 5); assert.equal(p.open.length, 1);
  near(p.walls.reduce((s, w) => s + w.length, 0), 14 - 1.2);
});
test('stairs in the middle of the room stay where they are', () => { const p = parts(asBuilt(room([stairs([1.5, 1.5], [2.5, 1.5])]))); assert.equal(p.walls.length, 4); assert.equal(p.open.length, 1); });
test('walls are thick on the outside, whichever way the corners go', () => {
  for (const c of [[[0, 0], [4, 0], [4, 3], [0, 3]], [[0, 3], [4, 3], [4, 0], [0, 0]]]) for (const w of parts(asBuilt(room([], [], c))).walls) for (const [x, z] of [w.c, w.d]) assert.ok(Math.min(x, 4 - x, z, 3 - z) < -0.11 && Math.max(-x, x - 4) < 0.12, JSON.stringify([x, z]));
});
test('a door and a window are holes in their wall', () => {
  const [w] = parts(asBuilt(room([{ type: 'door', from: [1, 0], to: [1.8, 0], bottom: 0, top: 2 }, { type: 'window', from: [3.5, 0], to: [2.5, 0], bottom: 0.9, top: 2 }]))).walls;
  assert.deepEqual(w.holes.map(h => [h.type, h.from, h.to]), [['door', 1, 1.8], ['window', 2.5, 3.5]]);
  near(pieces(w).reduce((s, p) => s + (p.to - p.from) * (p.high[0] - p.low), 0), 4 * 2.4 - 0.8 * 2 - 1.1);
});
test('a floor with a corner that points inward is cut up whole', () => {
  const l = [[0, 0], [4, 0], [4, 2], [2, 2], [2, 4], [0, 4]]; near(triangles(l).reduce((s, [a, b, c]) => s + Math.abs((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])) / 2, 0), 12);
});
const traced = () => Survey.fromTrace({ floorY: -1.4, height: 2.4, corners: [[0, 0], [4, 0], [4, 3], [0, 3]], eyes: [{ x: 2, y: 0, z: 1.5 }], sides: ['wall', 'wall', 'wall', 'wall'] });
const down = { opening: { type: 'stairs down', a: { x: 4.1, z: 0.1 }, b: { x: 4, z: 2.9 }, low: 0, high: 0 } };
test('during a scan too, a wall with stairs along it becomes stairs, until the person says it is a wall', () => {
  const s = traced(); s.decide(down); const c = s.active.corners.find(k => k.x === 4 && k.z === 0); assert.equal(c.side, 'stairs down'); assert.equal(s.active.openings.length, 1);
  s.undo(); assert.equal(s.active.corners.find(k => k.id === c.id).side, 'wall');
  s.decide(down); s.decide({ kind: { id: c.id, type: 'wall' } }); assert.equal(s.active.corners.find(k => k.id === c.id).side, 'wall'); assert.equal(s.active.openings.length, 0);
});
test('a door drawn by hand moves onto its wall', () => { const s = traced(); s.decide({ opening: { type: 'door', a: { x: 1, z: 0.1 }, b: { x: 1.8, z: 0.12 }, low: null, high: null } }); const [o] = s.active.openings; near(o.a.z, 0); near(o.b.z, 0); near(o.high, 2.03); });

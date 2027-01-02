import test from 'node:test';
import assert from 'node:assert/strict';
import { sight, uprights, floorFrom } from '../views.js';
const way = (e, p) => Math.atan2(p.x - e.x, e.z - p.z), eye = (x, z) => ({ x, y: 0, z }), to = (e, p) => ({ x: p.x - e.x, y: p.y - e.y, z: p.z - e.z });
const line = (e, p, more = {}) => ({ eye: e, way: way(e, p), left: null, right: null, high: null, ...more });
test('a corner line seen from two sides is where the lines of sight cross', () => {
  const p = { x: 4, z: 0 }, [k, ...rest] = uprights([line(eye(1, 2), p), line(eye(2.4, 3), p)], -1.4); assert.ok(Math.hypot(k.x - 4, k.z) < 1e-6); assert.equal(rest.length, 0);
  // From nearly the same side it stays open, and so it does behind a wall that is known.
  assert.deepEqual(uprights([line(eye(1, 2), p), line(eye(1.2, 2.1), p)], -1.4), []); assert.deepEqual(uprights([line(eye(1, 2), p), line(eye(2.4, 3), p)], -1.4, () => true), []);
});
test('two different corners are not taken for one', () => {
  const a = { x: 4, z: 0 }, b = { x: 0, z: 0 }, [p, q, r] = [eye(1, 2), eye(2.4, 3), eye(3, 1.5)];
  // One view of each could cross anywhere, but their walls run in different directions.
  assert.deepEqual(uprights([line(p, a, { left: -Math.PI / 2, right: Math.PI }), line(r, b, { left: Math.PI, right: Math.PI / 2 })], -1.4), []);
  const all = uprights([line(p, a), line(q, a), line(r, a), line(p, b), line(q, b), line(r, b)], -1.4); assert.equal(all.length, 2); for (const k of [a, b]) assert.ok(all.some(c => Math.hypot(c.x - k.x, c.z - k.z) < 0.01));
});
test('where a corner line meets the ceiling gives the height too', () => {
  const p = { x: 4, y: 1.1, z: 0 }, see = e => line(e, p, { high: sight(e, to(e, p)) }), [k] = uprights([see(eye(1, 2)), see(eye(2.4, 3))], -1.4); assert.ok(Math.abs(k.tall - 2.5) < 1e-6);
});
test('the floor is where views of its edge from different distances meet', () => {
  const real = -1.47, wall = [1, 2.5, 4].map(x => ({ x, y: real, z: 0 })), view = (e, p) => ({ ...sight(e, to(e, p)), away: Math.hypot(p.x - e.x, p.z - e.z) });
  // Along a wall only the distance to it counts, so the two views need not show the same place.
  const walls = [{ normal: { x: 0, z: 1 }, views: [view(eye(1, 1), wall[0]), view(eye(2, 3.5), wall[1])] }, { normal: { x: 1, z: 0 }, views: [view(eye(3, 1), { x: 0, y: real, z: 1 }), view(eye(1, 2), { x: 0, y: real, z: 2 })] }], f = floorFrom(walls); assert.ok(Math.abs(f.y - real) < 1e-6 && f.error < 0.08, JSON.stringify(f));
  // Stepping sideways says nothing.
  assert.equal(floorFrom([{ normal: { x: 0, z: 1 }, views: [view(eye(1, 2), wall[0]), view(eye(3, 2), wall[1])] }]), null);
  // Where the wall is known, one view is enough.
  const known = { at: { x: 1, z: 0 }, per: { x: 0, z: 0 }, away: 1 }; assert.ok(Math.abs(floorFrom([1, 4].map(x => ({ normal: { x: 0, z: 1 }, views: [known, view(eye(x, 2), wall[0])] }))).y - real) < 1e-6);
});

import { Survey } from '../survey.js';
import { shoot } from './survey.test.mjs';
import { describe } from './house.js';
const FLOOR = -1.4, box = [[0, 0], [5, 0], [5, 4], [0, 4]], den = more => ({ height: 2.5, openings: [], more: true, ...more, rooms: [{ name: 'den', poly: box }] }), live = (y = FLOOR) => { const s = new Survey(y); s.live = true; return s; };
const snap = (s, house, at, aim, noise) => { const photo = shoot(at, aim); s.apply({ photo, seen: describe(photo, house, FLOOR, noise), spots: {}, live: true, path: s.photos.length, wanted: 'walk' }); };
const around = (s, house, spots, noise) => { for (const [x, z] of spots) for (let i = 0; i < 8; i++) { const a = i * Math.PI / 4; snap(s, house, { x, z }, { x: x + 2 * Math.sin(a), y: -0.7, z: z - 2 * Math.cos(a) }, noise); } };
test('a corner behind furniture asks for a view from the side, and is placed once it has one', () => {
  const s = live(), house = den({ low: [[5, 0]] }), aim = { x: 5, y: -1.4, z: 0 }; snap(s, house, { x: 2, z: 1.5 }, aim); assert.ok(s.halfTold?.auto); assert.ok(!s.active.corners.some(c => Math.hypot(c.x - 5, c.z) < 0.5));
  snap(s, house, { x: 3, z: 3 }, aim); const c = s.active.corners.find(c => Math.hypot(c.x - 5, c.z) < 0.03); assert.ok(c?.lined, JSON.stringify(s.active.corners)); assert.ok(!s.halfTold);
  assert.ok(Survey.replay(s.record()).active.corners.some(c => Math.hypot(c.x - 5, c.z) < 0.03));
});
test('the pictures tell how high the floor is, also with answers that are a bit off', () => {
  let seed = 7; const noise = () => { seed = (seed * 16807) % 2147483647; return (seed / 2147483647 - 0.5) * 0.008; };
  for (const off of [0, 0.1, -0.1]) for (const n of [undefined, noise]) { const s = live(FLOOR + off); around(s, den(), [[1, 1], [4, 3], [2.5, 2]], n); const f = s.floorCheck(); assert.ok(f && Math.abs(f.off + off) < (n ? 0.035 : 0.01), `${off} ${!!n} ${JSON.stringify(f)}`); assert.ok(f.error < 0.06); }
  // Turning on one spot cannot tell.
  const s = live(); around(s, den(), [[2, 2]]); assert.equal(s.floorCheck(), null);
});
test('where a known wall meets the ceiling gives the height of the room', () => {
  const s = live(), house = den(); around(s, { ...house, height: 9 }, [[2, 2], [3, 2.5]]); assert.ok(s.active.outline()); assert.ok(Number.isNaN(s.active.height));
  const photo = shoot({ x: 2, z: 3.5 }, { x: 2.3, y: 0.6, z: 0 }), seen = describe(photo, house, FLOOR); s.apply({ photo, seen: { ...seen, corners: [], lines: [], edges: seen.edges.filter(e => e.on === 'ceiling') }, spots: {}, live: true, path: 99, wanted: 'walk' }); assert.ok(Math.abs(s.active.height - 2.5) < 0.02, `${s.active.height}`);
});
test('a wall of which no corner was seen is placed from where it meets the floor', async () => {
  const { toDrawing } = await import('../drawing.js'), eye = { x: 2.5, y: 0, z: 1.5 }, s = live(); s.decide({ sketch: { ...toDrawing([[0, 0], [300, 0], [300, 270], [0, 270]]), start: 0 } }); s.decide({ mark: { x: 0, z: 0, eye }, from: null, begin: true }); s.decide({ turned: 0, exact: true }); s.decide({ mark: { x: 5, z: 0, eye }, from: null }); assert.ok(!s.active.outline());
  for (const at of [{ x: 2.5, z: 1.5 }, { x: 2.2, z: 2.2 }]) { const photo = shoot(at, { x: 2.5, y: FLOOR, z: 4 }), seen = describe(photo, den(), FLOOR); s.apply({ photo, seen: { ...seen, corners: [], lines: [] }, spots: {}, live: true, path: 9, wanted: 'walk' }); }
  assert.ok(s.active.outline()); assert.ok(Math.abs(Math.max(...s.active.corners.map(c => c.z)) - 4) < 0.03);
});
test('two corners seen only at the ceiling get their place and the height of the room from a view from the side', () => {
  const s = live(), house = den({ couches: true }); for (const at of [{ x: 1.2, z: 2.5 }, { x: 3.2, z: 3.2 }]) snap(s, house, at, { x: 5, y: 0.5, z: 0 }); assert.ok(s.active.corners.some(c => Math.hypot(c.x - 5, c.z) < 0.03), JSON.stringify(s.active.corners)); assert.ok(Math.abs(s.active.height - 2.5) < 0.03);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { sight, uprights, floorFrom, crossing } from '../views.js';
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
  const s = live(), house = den({ low: [[5, 0]], rugs: true }), aim = { x: 5, y: -1.4, z: 0 }; snap(s, house, { x: 2, z: 1.5 }, aim); assert.ok(s.halfTold?.auto); assert.ok(!s.active.corners.some(c => Math.hypot(c.x - 5, c.z) < 0.5));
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
test('where two square floor lines cross under an upright line is a corner, from one picture', () => {
  const e = eye(2, 2), run = (a, b) => ({ on: [{ x: a[0], z: a[1] }, { x: b[0], z: b[1] }] }), back = run([2, 0], [4, 0]), side = run([5, 1], [5, 2.5]), at = line(e, { x: 5, z: 0 }), k = crossing(at, [back, side], -1.4);
  assert.ok(Math.hypot(k.x - 5, k.z) < 1e-6); assert.ok(Math.abs(k.left + Math.PI / 2) < 1e-6 && Math.abs(Math.abs(k.right) - Math.PI) < 1e-6); assert.equal(k.tall, null);
  // Not square, an upright line somewhere else, as with a wall that juts out, pieces too short for the gap, or only one wall.
  assert.equal(crossing(at, [back, run([5, 1], [4.2, 2.5])], -1.4), null); assert.equal(crossing(line(e, { x: 4.4, z: 0 }), [back, side], -1.4), null); assert.equal(crossing(at, [run([2, 0], [2.4, 0]), side], -1.4), null); assert.equal(crossing(at, [back], -1.4), null);
  const p = { x: 5, y: 1.1, z: 0 }; assert.ok(Math.abs(crossing(line(e, p, { high: sight(e, to(e, p)) }), [back, side], -1.4).tall - 2.5) < 1e-6);
});
test('a corner behind furniture is placed from one picture that shows the floor line on both sides', () => {
  let seed = 3; const noise = () => { seed = (seed * 16807) % 2147483647; return (seed / 2147483647 - 0.5) * 0.008; };
  for (const [n, slack] of [[undefined, 0.02], [noise, 0.15]]) for (const [at, wide, aims] of [[{ x: 1.3, z: 2.5 }, 0.5, [[5, 0]]], [{ x: 2, z: 1.8 }, 0.9, [[5, 0], [3, 0], [5, 2]]]]) {
    // A phone held upright sees little to the sides, so behind something wide it takes a turn to see both floor lines.
    const s = live(); for (const [x, z] of aims) snap(s, den({ low: [[5, 0]], wide }), at, { x, y: -1.4, z }, n); const c = s.active.corners.find(c => Math.hypot(c.x - 5, c.z) < slack); assert.ok(c?.crossed, JSON.stringify(s.active.corners)); assert.ok(!s.halfTold); assert.ok(c.leftWay !== null && c.rightWay !== null);
    // It rests on the height of the floor, so it moves along with it.
    const r = Survey.replay(s.record()); r.refloor(FLOOR - 0.1); assert.ok(r.active.corners.some(c => Math.hypot(c.x - 5, c.z) > 0.05 + (n ? -0.05 : 0)));
    // A view from the side does not make a second one.
    snap(s, den({ low: [[5, 0]], wide }), { x: 3.4, z: 3.3 }, { x: 5, y: -1.4, z: 0 }, n); assert.equal(s.active.corners.filter(c => Math.hypot(c.x - 5, c.z) < 1).length, 1);
  }
});
test('a tapped corner behind a cabinet is placed from the floor lines beside it', () => {
  const s = live(), at = { x: 1.3, z: 2.5 }, photo = shoot(at, { x: 5, y: -1.9, z: 0 }), seen = describe(photo, den({ low: [[5, 0]], wide: 0.5 }), FLOOR), [l] = seen.lines;
  s.apply({ photo, seen: { ...seen, corners: [], lines: [], told: { floor: null, ceiling: null, line: l.line, right_side: 'wall' } }, spots: {}, live: true, path: 0, wanted: 'walk' }); assert.equal(s.said, 'placed'); assert.ok(s.active.corners.some(c => Math.hypot(c.x - 5, c.z) < 0.02));
});
test('a corner that is never seen itself tells how high the floor is, from near and far', () => {
  for (const off of [0, 0.1, -0.1]) {
    const s = live(FLOOR + off), house = den({ low: [[5, 0]], wide: 0.7 }); for (const at of [{ x: 0.8, z: 3.4 }, { x: 2.9, z: 1.6 }]) for (const [x, z] of [[5, 0], [3.4, 0], [5, 1.6]]) snap(s, house, at, { x, y: -1.4, z });
    assert.equal(s.active.corners.filter(c => Math.hypot(c.x - 5, c.z) < 1).length, 1); const f = s.floorCheck(); assert.ok(f && Math.abs(f.off + off) < 0.01, `${off} ${JSON.stringify(f)}`);
  }
  // From one spot it stays unknown.
  const s = live(FLOOR + 0.1); for (const [x, z] of [[5, 0], [3.4, 0], [5, 1.6]]) snap(s, den({ low: [[5, 0]], wide: 0.7 }), { x: 0.8, z: 3.4 }, { x, y: -1.4, z }); assert.equal(s.floorCheck(), null);
});

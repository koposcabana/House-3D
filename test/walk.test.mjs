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
test('windows that are drawn in the wrong place are noticed, and one new picture puts them right', () => {
  const house = { height: 2.5, rooms: [{ name: 'kitchen', poly: [[0, 0], [5, 0], [5, 4], [0, 4]] }], openings: [{ type: 'window', rooms: [0], at: [[[1.2, 0], [2, 0]]] }, { type: 'window', rooms: [0], at: [[[2.6, 0], [3.4, 0]]] }] };
  const s = start(), pic = (x, z, ax, az, y = -0.3) => { const photo = shoot({ x, y: 0, z }, { x: ax, y, z: az }); return { photo, seen: describe(photo, house, FLOOR) }; }, put = (p, more) => s.apply({ ...p, spots: {}, live: true, wanted: 'walk', ...more });
  for (let i = 0; i < 10; i++) put(pic(2.3, 2.2, 2.3 + 2 * Math.sin(i * 0.628), 2.2 - 2 * Math.cos(i * 0.628), -0.7)); assert.ok(s.active.outline());
  const wins = () => s.active.openings.filter(o => o.type === 'window' && o.mid).map(o => o.mid.x).sort((a, b) => a - b), off = pic(2.3, 3.4, 2.3, 0), good = pic(2.3, 3.4, 2.3, 0);
  assert.equal(off.seen.openings.length, 2); off.seen.corners = []; for (const o of off.seen.openings) for (const k of ['left', 'right', 'top']) if (o[k]) o[k] = { ...o[k], x: o[k].x - 0.1 };
  for (const x of [2, 2.3, 2.6]) { const k = pic(x, 3.4, 2.3, 0); k.seen.corners = []; put(k); }
  const right = wins(); put(off); assert.ok(wins().every((x, i) => Math.abs(x - right[i]) < 0.1), 'one look that is off changes little');
  for (let i = 0; i < 9; i++) put(off); const wrong = wins(); assert.ok(wrong[0] < 1.45, JSON.stringify(wrong)); good.seen.corners = [];
  const slip = s.slipped(good.photo, good.seen); assert.equal(slip.count, 2); assert.ok(Math.abs(slip.by - (1.6 - wrong[0])) < 0.05, JSON.stringify(slip));
  put(good, { redo: true }); const now = wins(); assert.equal(now.length, 2); assert.ok(Math.abs(now[0] - 1.6) < 0.03 && Math.abs(now[1] - 3) < 0.03, JSON.stringify(now)); assert.equal(s.slipped(good.photo, good.seen), null);
  assert.deepEqual(Survey.replay(s.record()).active.openings.filter(o => o.type === 'window' && o.mid).length, 2);
  // One that is not there any more goes away when its place is read again.
  put({ photo: good.photo, seen: { ...good.seen, openings: good.seen.openings.slice(0, 1) } }, { redo: true }); assert.equal(wins().length, 1); s.undo(); assert.equal(wins().length, 2);
});
test('two windows side by side stay two when some pictures took them for one, and cut off looks help', () => {
  const house = { height: 2.5, rooms: [{ name: 'kitchen', poly: [[0, 0], [5, 0], [5, 4], [0, 4]] }], openings: [{ type: 'window', rooms: [0], at: [[[1.2, 0], [1.9, 0]]] }, { type: 'window', rooms: [0], at: [[[2.05, 0], [2.75, 0]]] }] };
  const s = start(), put = (x, z, ax, change = k => k) => { const photo = shoot({ x, y: 0, z }, { x: ax, y: -0.3, z: 0 }), seen = describe(photo, house, FLOOR); s.apply({ photo, seen: change(seen), spots: {}, live: true, wanted: 'walk' }); };
  for (let i = 0; i < 10; i++) { const a = i * 0.628, photo = shoot({ x: 2.3, y: 0, z: 2.2 }, { x: 2.3 + 2 * Math.sin(a), y: -0.7, z: 2.2 - 2 * Math.cos(a) }); s.apply({ photo, seen: { ...describe(photo, house, FLOOR), openings: [] }, spots: {}, live: true, wanted: 'walk' }); }
  const one = k => { const [p, q] = [...k.openings].sort((a, b) => a.left.x - b.left.x); return { ...k, corners: [], openings: [{ ...p, right: q.right }] }; }, cut = k => ({ ...k, corners: [], openings: k.openings.map((o, i) => i ? { ...o, right: null } : { ...o, left: null }) });
  put(2, 3.4, 2, one); put(2, 3.4, 2); put(2.4, 3.2, 2, one); put(1.6, 3, 2, cut); put(2.2, 3.5, 2, one);
  const all = s.active.openings.filter(o => o.type === 'window' && o.mid).map(o => [Math.min(o.a.x, o.b.x), Math.max(o.a.x, o.b.x)]).sort((a, b) => a[0] - b[0]); assert.equal(all.length, 2, JSON.stringify(all));
  [[1.2, 1.9], [2.05, 2.75]].forEach((w, i) => assert.ok(Math.abs(all[i][0] - w[0]) < 0.05 && Math.abs(all[i][1] - w[1]) < 0.05, JSON.stringify(all)));
});

test('stairs and wide openings have a header when wall was seen above them, and the person decides over it', () => {
  const room = (over, sides = ['wall', 'stairs', 'wall', 'wall'], more = {}) => { const house = { height: 2.5, rooms: [{ name: 'kitchen', poly: [[0, 0], [5, 0], [5, 1], [0, 1]], sides }], openings: [], ...more }, s = start(); for (const [x, z] of [[2, 0.5], [3, 0.6]]) for (let i = 0; i < 10; i++) for (const y of [-0.7, 0.1]) { const photo = shoot({ x, y: 0, z }, { x: x + 2 * Math.sin(i * 0.6283), y, z: z - 2 * Math.cos(i * 0.6283) }); s.apply({ photo, seen: over(describe(photo, house, FLOOR)), spots: {}, live: true, wanted: 'walk' }); } assert.ok(s.active.outline()); return s; }, stairs = s => s.active.openings.find(o => o.type === 'stairs');
  const topped = room(k => k, undefined, { header: 2.1 }), k = stairs(topped); near({ x: k.header, z: 0 }, [2.1, 0], 0.03); near({ x: stairs(Survey.replay(topped.record())).header, z: 0 }, [k.header, 0], 0.001); assert.ok(topped.toResult().rooms[0].openings[0].header > 2);
  const bare = room(k => k); assert.equal(stairs(bare).header, null); const { x, z } = stairs(bare).mid; bare.decide({ retype: { x, z, type: 'header' } }); assert.equal(stairs(bare).header, 2.03); bare.undo(); assert.equal(stairs(bare).header, null);
  topped.decide({ retype: { x, z, type: 'no header' } }); assert.equal(stairs(topped).header, null);
  // A doorway seen there has wall above it, also when its top never showed.
  const door = room(k => ({ ...k, openings: k.openings.flatMap(o => o.type === 'stairs' ? [o, { ...o, type: 'door', open: true, top: null }] : [o]) })); assert.equal(stairs(door).header, 2.03); assert.equal(door.active.openings.length, 1);
});
test('one tap places a corner where the directions of two loose walls meet, and otherwise the line on screen stands on the nearest one', () => {
  const s = start(), r = s.rooms[0], c = (id, x, z, next = null) => ({ id, x, z, next, weight: 1, guessed: false, leftWay: null, rightWay: null, leftEye: null, rightEye: null, eyes: [] });
  r.corners = [c('A', 5, 0, 'B'), c('B', 5, 4, 'D'), c('D', 0, 4)]; s.count = 9; assert.equal(tapped(s, 2.5, 2.2, [0, 0]), 'placed'); near(r.corners.find(k => k.told), [0, 0], 0.05); assert.equal(s.halfTold, undefined);
  const q = start(), k = q.rooms[0]; k.corners = [c('A', 5, 0, 'B'), c('B', 5, 4)]; q.count = 9; q.tell(k, shoot({ x: 3, y: 0, z: 2.2 }, { x: 1, y: -0.3, z: 0 }), { line: { x: 0.5, y: 0.5 }, right_side: 'wall' }, []); assert.equal(q.said, 'again'); const h = q.halfTold; near({ x: h.eye.x + Math.sin(h.way) * h.away, z: h.eye.z - Math.cos(h.way) * h.away }, [1, 0], 0.05);
});
test('the blue line of a tapped corner goes once that corner is found in another way, and only then', () => {
  const begin = () => { const s = start(); assert.equal(tapped(s, 2.5, 3.4, [0, 0]), 'again'); return s; }, eye = { x: 2.5, y: 0, z: 2.5 };
  // By hand, also a bit beside the line. It comes back with undo, and stays gone when everything is worked out again.
  const s = begin(); s.decide({ mark: { x: 0.2, z: -0.1, eye }, from: null }); assert.equal(s.halfTold, undefined); assert.equal(Survey.replay(s.record()).halfTold, undefined); s.undo(); assert.ok(s.halfTold);
  // A picture that shows its floor.
  const q = begin(), photo = shoot({ x: 2, y: 0, z: 2 }, { x: 0, y: -1.2, z: 0 }), seen = describe(photo, HOUSE, FLOOR); assert.ok(seen.corners.some(c => c.floor)); q.apply({ photo, seen, spots: {}, live: true, wanted: 'walk' }); assert.equal(q.halfTold, undefined);
  // Another corner.
  const o = begin(); o.decide({ mark: { x: 1.2, z: 0, eye }, from: null }); assert.ok(o.halfTold);
});
test('windows on one wall that come out nearly the same share one size and height, and others keep their own', async () => {
  const { inPicture } = await import('../survey.js'), s = start(), wins = [[0.6, 1.3, 1, 2.1], [1.8, 2.54, 1.04, 2.02], [3, 3.68, 0.97, 2.2], [4.1, 4.6, 1.4, 2.0]], off = [[1.3, 2.3, 0.5, 1.6]];
  around(s, 2.5, 2); s.rooms[0].sightings = [];
  for (const [list, wall] of [[wins, t => ({ x: t, z: 0 })], [off, t => ({ x: 5, z: t })]]) for (const [a, b, low, high] of list) for (const back of [2.2, 2.8]) {
    const m = wall((a + b) / 2), at = m.z === 0 ? { x: m.x, y: 0, z: back } : { x: 5 - back, y: 0, z: m.z }, photo = shoot(at, { ...m, y: 0 }), dot = (t, h) => { const q = inPicture(photo, { ...wall(t), y: FLOOR + h }); return { x: q.x, y: q.y }; };
    s.apply({ photo, seen: { room_name: '', corners: [], openings: [{ type: 'window', left: dot(a, low), right: dot(b, low), top: dot((a + b) / 2, high), leads_to_room: false }], wall_color: null, floor_color: null }, spots: {}, live: true, wanted: 'walk' });
  }
  const list = () => s.rooms[0].openings.filter(o => o.type === 'window' && o.mid && Math.abs(o.mid.z) < 0.2).sort((p, q) => p.mid.x - q.mid.x).map(o => [Math.hypot(o.a.x - o.b.x, o.a.z - o.b.z), o.low, o.high].map(v => +v.toFixed(3)));
  const [p, q, r, small] = list(); assert.deepEqual(p, q); assert.deepEqual(q, r); near({ x: p[0], z: p[2] }, [0.707, 2.107], 0.04); near({ x: small[0], z: small[1] }, [0.5, 1.4], 0.04); assert.equal(list().length, 4);
  // One that the person says differs goes back to what was seen, and the others stay alike.
  s.decide({ retype: { x: 3.34, z: 0, type: 'own size' } }); const [a, b, c] = list(); assert.deepEqual(a, b); near({ x: c[0], z: c[2] }, [0.68, 2.2], 0.04); assert.ok(s.rooms[0].openings.some(o => o.ownSize));
  s.decide({ retype: { x: 3.34, z: 0, type: 'same size' } }); assert.deepEqual(list()[2], list()[0]);
});

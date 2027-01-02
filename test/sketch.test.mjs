import test from 'node:test';
import assert from 'node:assert/strict';
import { Survey } from '../survey.js';
import { shoot } from './survey.test.mjs';
import { describe } from './house.js';
import { toDrawing } from '../drawing.js';
import { direction } from '../core.js';
const FLOOR = -1.4, poly = [[0, 0], [5, 0], [5, 2], [3.2, 2], [3.2, 4], [0, 4]], L = { height: 2.5, openings: [], rooms: [{ name: 'kitchen', poly }] };
const DRAWN = toDrawing([[0, 0], [300, 0], [300, 130], [170, 130], [170, 260], [0, 260]]);
/** Turns around in the room and takes pictures, as in a walkthrough. */
function scan(s, house, n = 12, at = { x: 1.6, z: 1.3 }) { for (let k = 0; k < n; k++) { const a = k * 2 * Math.PI / n, photo = shoot(at, { x: at.x + 2 * Math.sin(a), y: FLOOR + 0.9, z: at.z - 2 * Math.cos(a) }); s.apply({ photo, seen: describe(photo, house, FLOOR), spots: {}, live: true, path: k, wanted: 'walk' }); } }
const has = (r, want, e = 0.05) => want.every(w => r.corners.some(c => Math.hypot(c[0] - w[0], c[1] - w[1]) < e)), live = () => { const s = new Survey(FLOOR); s.live = true; return s; };
test('a corner that is never seen no longer keeps a room open', () => {
  for (const blind of poly) for (const first of [true, false]) {
    const house = { ...L, blind }, s = live(); if (first) s.decide({ sketch: DRAWN }); scan(s, house); if (!first) { assert.ok(!s.rooms[0].settled); s.decide({ sketch: DRAWN }); }
    const r = s.toResult().rooms[0]; assert.ok(r.closed, `${blind}`); assert.equal(r.corners.length, 6); assert.ok(has(r, poly), JSON.stringify([blind, r.corners, r.fromDrawing]));
    assert.deepEqual(r.fromDrawing.filter(Boolean), ['crossed']); assert.equal(s.rooms.length, 1);
  }
});
test('the drawing gives way when the scan finds every corner, and when the corner is seen later', () => {
  const s = live(); s.decide({ sketch: DRAWN }); scan(s, { ...L, blind: [5, 2] }); assert.ok(s.active.corners.some(c => c.est));
  scan(s, L, 12, { x: 2.6, z: 1 }); const r = s.toResult().rooms[0]; assert.ok(r.closed && has(r, poly)); assert.deepEqual(r.fromDrawing.filter(Boolean), []);
});
test('undo takes the drawing back, and a recorded scan replays the same', () => {
  const s = live(); scan(s, { ...L, blind: [0, 4] }); const before = JSON.stringify(s.toResult()); s.decide({ sketch: DRAWN }); const after = JSON.stringify(s.toResult());
  assert.equal(JSON.stringify(Survey.replay(s.record()).toResult()), after); s.undo(); assert.equal(JSON.stringify(s.toResult()), before);
});
test('a dashed corner that the person moves is theirs, and sides named in the drawing stay', () => {
  const s = live(); s.decide({ sketch: { ...DRAWN, sides: ['wall', 'stairs down', 'wall', 'wall', 'wall', 'wall'] } }); scan(s, { ...L, blind: [0, 4] });
  const c = s.active.corners.find(k => k.est); s.decide({ move: { id: c.id, x: -0.2, z: 4.1 } });
  const k = s.active.corner(c.id); assert.ok(!k.est && Math.abs(k.x + 0.2) < 1e-6); scan(s, { ...L, blind: [0, 4] }); const r = s.toResult().rooms[0];
  assert.ok(r.closed && has(r, [[-0.2, 4.1]], 0.02)); assert.equal(r.sides.filter(x => x === 'stairs down').length, 1); assert.equal(r.fromDrawing.filter(Boolean).length, 0);
  s.decide({ kind: { id: s.active.corners[0].id, type: 'railing' } }); scan(s, L, 3); assert.equal(s.toResult().rooms[0].sides.filter(x => x === 'railing').length, 1);
});
test('the drawing never says how long a wall is: what rests on its proportions stays open', () => {
  const s = new Survey(FLOOR); s.hand = true; const eye = { x: 1, y: 0, z: 1 };
  s.decide({ mark: { x: 0, z: 0, eye }, from: null }); s.decide({ mark: { x: 5, z: 0, eye }, from: 'C1' }); s.decide({ sketch: DRAWN });
  const r = s.toResult().rooms[0]; assert.ok(!r.closed && r.floorArea === null); assert.equal(r.corners.length, 2); assert.equal(r.notFound, 4); assert.ok(has(r, [[0, 0], [5, 0]], 0.01));
  // Both open walls go straight down the page, and that is all there is to say about them.
  assert.equal(s.active.ends.length, 2); for (const e of s.active.ends) assert.ok(Math.abs(Math.abs(e.way) - Math.PI) < 0.01, `${e.way}`);
});
test('Photos asks for a guessed corner instead of calling the room done', () => {
  const s = new Survey(FLOOR); s.decide({ sketch: DRAWN }); s.decide({ begin: false }); const photo = shoot({ x: 2, z: 1.5 }, { x: 2, y: FLOOR + 0.9, z: -1 }); s.addPhoto(photo, describe(photo, L, FLOOR));
  const p = s.plan(photo.camera, photo); if (s.active.outline()) assert.ok(p.kind === 'corner' && p.guess && p.stand && p.aim); else assert.equal(p.kind, 'corner');
});
test('past an opening, a drawn room stays one room, and looking back into a room is not entering another', () => {
  const house = { ...L, rooms: [{ ...L.rooms[0], sides: ['wall', 'wide opening', 'wall', 'wall', 'wall', 'wall'] }] };
  for (const draw of [true, false]) {
    const s = live(); if (draw) s.decide({ sketch: DRAWN }); scan(s, house);
    // Two steps out through the opening and back in, with a picture of the room on the way back.
    const step = (at, aim, seen) => { const photo = shoot(at, { ...aim, y: FLOOR + 0.9 }); s.apply({ photo, seen: seen ?? describe(photo, house, FLOOR), spots: {}, live: true, path: 20, wanted: 'walk' }); }, none = { room_name: '', corners: [], openings: [] };
    step({ x: 4.6, z: 1 }, { x: 7, z: 1 }, none); if (draw) step({ x: 5.6, z: 1 }, { x: 8, z: 1 }, none); step({ x: 4.2, z: 1 }, { x: 0, z: 0 }); scan(s, house, 6);
    assert.equal(s.rooms.length, 1); assert.ok(s.toResult().rooms[0].closed);
  }
});
test('a scan starts at the first corner of the drawing, which settles which corner is which', () => {
  // A plain room drawn the other way around, where nothing but the first corner can tell the long wall from the opposite one.
  const box = [[0, 0], [5, 0], [5, 4], [0, 4]], house = { height: 2.5, openings: [], rooms: [{ name: 'den', poly: box }] }, drawn = { ...toDrawing([[0, 0], [300, 0], [300, 240], [0, 240]], ['stairs down', 'wall', 'wall', 'wall']), start: 2 };
  for (const begin of [0, 1, 2, 3]) {
    const s = live(); s.decide({ sketch: drawn }); const p = s.plan({ x: 2, y: 0, z: 2 }); assert.ok(p.begin && p.mark === 'first');
    const [x, z] = box[begin]; s.decide({ mark: { x: x + 0.03, z, eye: { x: 2, y: 0, z: 2 } }, from: null, begin: true }); assert.ok(!s.plan({ x: 2, y: 0, z: 2 }).begin);
    scan(s, { ...house, blind: box[(begin + 1) % 4] }, 12, { x: 2.4, z: 2 }); const r = s.toResult().rooms[0]; assert.ok(r.closed && has(r, box, 0.1), JSON.stringify(r.corners));
    // The stairs start two corners after the first one.
    const at = r.sides.indexOf('stairs down'), want = box[(begin + 2) % 4]; assert.ok(Math.hypot(r.corners[at][0] - want[0], r.corners[at][1] - want[1]) < 0.1, `${begin} ${JSON.stringify(r)}`);
    // A record is rounded, so the corners come back to within a few millimeters.
    const again = Survey.replay(s.record()).toResult().rooms[0]; assert.deepEqual(again.sides, r.sides); again.corners.forEach(([x, z], i) => assert.ok(Math.hypot(x - r.corners[i][0], z - r.corners[i][1]) < 0.005));
  }
  const s = live(); s.decide({ sketch: drawn }); s.decide({ begin: false }); assert.ok(!s.plan({ x: 2, y: 0, z: 2 }).begin); s.undo(); assert.ok(s.plan({ x: 2, y: 0, z: 2 }).begin);
});
test('filling in from the drawing works from any starting corner, with the sizes of the room and not of the drawing', () => {
  const box = [[0, 0], [1, 0], [1, 0.67], [0, 0.67]], eye = { x: 1.9, y: 0, z: 1.4 };
  for (const start of [0, 1, 2, 3]) for (const deep of [1.2, 2.88, 8]) {
    const s = new Survey(FLOOR); s.hand = true; s.decide({ mark: { x: 0, z: 0, eye }, from: null }); s.decide({ mark: { x: 3.84, z: 0, eye }, from: 'C1' }); s.decide({ mark: { x: 3.84, z: deep, eye }, from: 'C2' });
    s.decide({ sketch: { ...toDrawing(box.map((_, i) => box[(i + 4 - start) % 4])), start } });
    const r = s.toResult().rooms[0]; assert.ok(r.closed && has(r, [[0, 0], [3.84, 0], [3.84, deep], [0, deep]], 0.02), `${start} ${JSON.stringify(r.corners)}`); assert.equal(s.plan(eye).kind, 'check'); s.decide({ accept: true }); assert.equal(s.plan(eye).kind, 'ceiling');
  }
});
test('an open room shows how it would close, the result closes it that way, and it stays once the person agrees', () => {
  const two = { ...L, rooms: [{ name: 'kitchen', poly }] }, s = live(), hide = [[3.2, 2], [5, 2]], drop = k => k;
  const turn = (at, n = 12) => { for (let k = 0; k < n; k++) { const a = k * 2 * Math.PI / n, photo = shoot(at, { x: at.x + 2 * Math.sin(a), y: FLOOR + 0.9, z: at.z - 2 * Math.cos(a) }), seen = drop(describe(photo, two, FLOOR)); seen.corners = seen.corners.filter(c => { if (!c.floor) return true; const q = s.floorAtPicture(photo, c.floor); return !hide.some(h => Math.hypot(q.x - h[0], q.z - h[1]) < 0.2); }); s.apply({ photo, seen, spots: {}, live: true, path: k, wanted: 'walk' }); } };
  s.floorAtPicture = (photo, f) => { const d = direction(photo.matrix, photo.projection, f.x, f.y), t = (FLOOR - photo.camera.y) / d.y; return { x: photo.camera.x + d.x * t, z: photo.camera.z + d.z * t }; };
  turn({ x: 1.6, z: 1.3 }); const open = !s.active.outline(), before = JSON.stringify(s.active.corners);
  const r = s.toResult().rooms[0]; assert.ok(r.closed, JSON.stringify(r)); if (open) { assert.ok(s.idea(s.active).length); assert.ok(r.dashed.length); }
  assert.equal(JSON.stringify(s.active.corners), before, 'looking changes nothing');
  s.decide({ accept: true }); const own = s.toResult().rooms[0]; assert.ok(s.active.settled); assert.deepEqual(own.corners, r.corners); assert.ok(!own.dashed); assert.ok(own.fromDrawing === undefined || own.fromDrawing.every(k => !k));
  turn({ x: 1.2, z: 2.2 }); const later = s.toResult().rooms[0]; assert.ok(later.closed); assert.equal(later.corners.length, own.corners.length); assert.equal(s.rooms.length, 1);
  const again = Survey.replay(s.record()).toResult().rooms[0]; assert.ok(again.closed); assert.equal(again.corners.length, own.corners.length);
});
test('two walls that the person lines up end on one line, and stay there when more pictures come', () => {
  // The cabinets end at 4.4, and the wall on the other side of a post is at 5.
  const house = { ...L, rooms: [{ name: 'kitchen', poly: [[0, 0], [4.4, 0], [4.4, 1.4], [3.8, 1.4], [3.8, 2.2], [5, 2.2], [5, 4], [0, 4]] }] }, s = live(), all = q => { for (const at of [{ x: 1.8, z: 2 }, { x: 2.6, z: 0.9 }, { x: 2.8, z: 3.2 }]) scan(q, house, 14, at); };
  all(s); const find = (q, x, z) => q.active.corners.find(c => Math.hypot(c.x - x, c.z - z) < 0.3), a = find(s, 4.4, 0), to = find(s, 5, 2.2); assert.ok(s.active.outline() && a && to, JSON.stringify(s.active.corners.map(c => [c.x, c.z])));
  assert.ok(Math.abs(s.offLine(s.active, a.id, to.id) - 0.6) < 0.06); assert.equal(s.offLine(s.active, a.id, s.active.prev(a).id), null);
  s.decide({ align: { id: a.id, to: to.id } }); const on = q => Math.abs(q.offLine(q.active, a.id, to.id)) < 1e-3; assert.ok(on(s)); assert.ok(Math.abs(s.active.corner(a.id).x - 5) < 0.06); assert.equal(s.active.outline().length, 8);
  scan(s, house, 14, { x: 2.2, z: 2.2 }); assert.ok(on(s)); assert.ok(s.active.outline()); assert.ok(on(Survey.replay(s.record())));
});
test('lining up a wall with the one right beside it takes the step away', () => {
  const house = { ...L, rooms: [{ name: 'kitchen', poly: [[0, 0], [5, 0], [5, 1.3], [4.4, 1.3], [4.4, 2.7], [5, 2.7], [5, 4], [0, 4]] }] }, s = live(); for (const at of [{ x: 1.8, z: 2 }, { x: 2.6, z: 1 }, { x: 2.6, z: 3 }]) scan(s, house, 14, at);
  const c = (x, z) => s.active.corners.find(c => Math.hypot(c.x - x, c.z - z) < 0.3), before = JSON.stringify(s.active.corners.map(c => [c.x, c.z]));
  s.decide({ align: { id: c(4.4, 1.3).id, to: c(5, 2.7).id } }); assert.equal(s.active.outline()?.length, 4, JSON.stringify(s.active.corners.map(c => [c.x, c.z]))); assert.ok(has(s.toResult().rooms[0], [[0, 0], [5, 0], [5, 4], [0, 4]], 0.07));
  scan(s, house, 14, { x: 2.2, z: 2.2 }); assert.equal(s.active.outline()?.length, 4); for (let i = 0; i < 15; i++) s.undo(); assert.equal(JSON.stringify(s.active.corners.map(c => [c.x, c.z])), before);
});
const corner = (id, x, z, next = null, leftWay = null, rightWay = null) => ({ id, x, z, next, leftWay, rightWay, left: true, right: true, leftEye: null, rightEye: null, guessed: false, weight: 1, eyes: [{ x: 2, y: 0, z: 2 }] });
/** How far the walls run off the directions across and up, in degrees. */
const slant = lines => Math.max(...lines.map(([a, b]) => { const d = Math.atan2(b.z - a.z, b.x - a.x) * 180 / Math.PI; return Math.abs((((d % 90) + 135) % 90) - 45); }));
test('dashed walls follow the directions of the walls that are known, never a shortcut across the room', () => {
  // Two walls of an L-shaped room, with the rest not seen. The shortest way to close it is at an angle.
  for (const gap of [[[0, 4], [0, 0], [5, 0], [5, 2]], [[3.2, 2], [3.2, 4], [0, 4], [0, 0]]]) {
    const s = live(), r = s.active; s.square = true; r.corners.push(...gap.map(([x, z], i) => corner(`C${i + 1}`, x, z, i < 3 ? `C${i + 2}` : null)));
    const lines = s.idea(r); assert.ok(lines?.length, 'there is a way to close it'); assert.ok(slant(lines) < 1, JSON.stringify(lines)); s.accept(r); assert.ok(r.outline()); assert.ok(slant(r.walls()) < 1);
  }
});
test('a wall that was seen to run at an angle is dashed at that angle', () => {
  const s = live(), r = s.active, w = Math.atan2(1.5, 1.5); s.square = true;
  r.corners.push(corner('C1', 0, 4, 'C2'), corner('C2', 0, 0, 'C3'), corner('C3', 3.5, 0, null, null, Math.PI - w), corner('C4', 5, 1.5, 'C5', -w), corner('C5', 5, 4, 'C1'));
  const lines = s.idea(r) || r.walls().filter(([a]) => r.dashed.has(a.id)); assert.equal(lines.length, 1); assert.ok(Math.abs(slant(lines) - 45) < 1);
});
test('a corner that was hardly seen and lies beside its walls does not slant them', () => {
  const s = live(), r = s.active; s.square = true; r.drawing = DRAWN; r.begun = true;
  r.corners.push(...[[0, 0], [5, 0], [5, 2], [3.2, 4], [0, 4]].map(([x, z], i) => ({ ...corner(`C${i}`, x, z), weight: 2, eyes: [1, 2].map(k => ({ x: k, y: 0, z: 2 })) })), { ...corner('C9', 3.6, 2.45), weight: 0.1 });
  s.fit(r); assert.ok(r.outline()); assert.ok(slant(r.walls()) < 2, JSON.stringify(r.corners.map(c => [c.id, c.x, c.z]))); assert.deepEqual(r.spare.map(c => c.id), ['C9']);
});
test('stairs that were seen in part take the place of a short wall, and a doorway in front of them goes', () => {
  const s = live(), r = s.active, eye = { x: 2, y: 0, z: 2 }, ring = [[0, 0], [1.1, 0], [5, 0.001], [5, 4], [0, 4]]; r.corners.push(...ring.map(([x, z], i) => corner(`C${i}`, x, z, `C${(i + 1) % 5}`)));
  const to = (x, y, z) => { const d = { x: x - eye.x, y: y - eye.y, z: z - eye.z }, l = Math.hypot(d.x, d.y, d.z); return { x: d.x / l, y: d.y / l, z: d.z / l }; };
  r.sightings.push({ id: 'D1', type: 'stairs down', eye, left: to(0.25, FLOOR, 0.02), right: to(0.88, FLOOR, 0.02), top: null, shot: 1 }, { id: 'D2', type: 'door', eye, left: to(0.25, FLOOR, 0.02), right: to(0.88, FLOOR, 0.02), top: null, leads: true, shot: 1 });
  s.placeOpenings(r); s.placeOpenings(r); assert.equal(r.corner('C0').side, 'stairs down'); assert.deepEqual(r.openings.map(o => o.type), ['stairs down']);
});

test('the first picture of the first corner turns the drawing, and the person can turn it further', () => {
  const box = [[0, 0], [5, 0], [5, 4], [0, 4]], house = { height: 2.5, openings: [], rooms: [{ name: 'den', poly: box }] }, drawn = { ...toDrawing([[0, 0], [300, 0], [300, 240], [0, 240]]), start: 1 };
  // The same room, drawn in each of the four ways it can lie on the page.
  for (let q = 0; q < 4; q++) {
    const s = live(), eye = { x: 2.5, y: 0, z: 2 }; s.decide({ sketch: drawn }); assert.equal(s.lies(), null); const [x, z] = box[q]; s.decide({ mark: { x, z, eye }, from: null, begin: true }); assert.equal(s.lies().sure, false);
    const photo = shoot(eye, { x, y: FLOOR, z }); s.apply({ photo, seen: describe(photo, house, FLOOR), spots: {}, live: true, wanted: 'walk' }); const f = s.lies(), want = (q - 1) * Math.PI / 2, off = a => Math.abs(Math.atan2(Math.sin(a - want), Math.cos(a - want)));
    assert.ok(f.sure && off(f.turn) < 0.1, `${q} ${JSON.stringify(f.turn)}`); s.decide({ turned: f.turn + Math.PI / 2 }); assert.ok(s.lies().hand && off(s.lies().turn - Math.PI / 2) < 0.1); assert.ok(off(Survey.replay(s.record()).lies().turn - Math.PI / 2) < 0.1); s.undo(); assert.ok(!s.lies().hand);
  }
});

test('an opening on the floor tells how the drawing lies when furniture hides the walls, also without its first corner', () => {
  const eye = { x: 2.5, y: 0, z: 2 }, drawn = { ...toDrawing([[0, 0], [300, 0], [300, 240], [0, 240]]), start: 0 }, photo = shoot(eye, { x: 4.9, y: FLOOR + 0.3, z: 2 }), house = { height: 2.5, openings: [{ type: 'wide opening', rooms: [0], at: [[[5, 1.5], [5, 2.5]]] }], rooms: [{ name: 'den', poly: [[0, 0], [5, 0], [5, 4], [0, 4]] }] };
  for (const skip of [false, true]) {
    const s = live(); s.decide({ sketch: drawn }); s.decide(skip ? { begin: false, looking: 0.3 } : { mark: { x: 0, z: 0, eye }, from: null, begin: true }); assert.equal(s.lies().sure, false);
    const seen = { ...describe(photo, house, FLOOR), corners: [] }; assert.ok(seen.openings[0]?.left && seen.openings[0]?.right); s.apply({ photo, seen, spots: {}, live: true, wanted: 'walk' }); assert.ok(Math.abs(s.lies().turn) < 0.03, JSON.stringify(s.lies())); assert.equal(s.lies().sure, !skip);
    s.decide({ turned: 1.3 }); assert.ok(Math.abs(s.lies().turn - Math.PI / 2) < 0.03 && s.lies().hand); assert.ok(Math.abs(Survey.replay(s.record()).lies().turn - Math.PI / 2) < 0.03);
  }
});

test('what the person dialed stays, lines up with walls close to it, and sets the right angles when the walls say something else', () => {
  const drawn = { ...toDrawing([[0, 0], [300, 0], [300, 240], [0, 240]]), start: 0 }, eye = { x: 2.5, y: 0, z: 2 }, start = () => { const s = live(); s.decide({ sketch: drawn }); s.decide({ mark: { x: 0, z: 0, eye }, from: null, begin: true }); return s; };
  const free = start(); free.decide({ turned: 0.3, exact: true }); assert.equal(free.lies().turn, 0.3); assert.ok(!free.lies().line); assert.equal(Survey.replay(free.record()).lies().turn, 0.3);
  const box = [[0, 0], [5, 0], [5, 4], [0, 4]], photo = shoot(eye, { x: 0, y: FLOOR, z: 0 }), s = start(); s.apply({ photo, seen: describe(photo, { height: 2.5, openings: [], rooms: [{ name: 'den', poly: box }] }, FLOOR), spots: {}, live: true, wanted: 'walk' });
  assert.ok(s.lies(undefined, 0.05).line && Math.abs(s.lies(undefined, 0.05).turn) < 0.02); assert.equal(s.lies(undefined, 0.3).turn, 0.3);
  // Before this room shows how its walls run, the other rooms do.
  const t = live(), [a, b, c, d] = [[10, 0], [14, 0.7], [13.5, 3.7], [9.5, 3]].map(([x, z]) => ({ x, z, eye: { x: 12, y: 0, z: 2 } })); let from = null; for (const mark of [a, b, c, d]) { t.decide({ mark, from, side: 'wall' }); from = t.active.corners.at(-1).id; } t.decide({ join: [from, t.active.corners[0].id], side: 'wall' }); t.apply({ photo, seen: { ...describe(photo, { height: 2.5, openings: [], rooms: [{ name: 'den', poly: box }] }, FLOOR), corners: [], openings: [] }, spots: {}, live: true, newRoom: true, wanted: 'walk' }); assert.equal(t.rooms.length, 2); t.decide({ sketch: drawn }); t.decide({ mark: { x: 0, z: 0, eye: { x: 1.5, y: 0, z: 2 } }, from: null, begin: true }); assert.ok(t.lies().sure && Math.abs(t.lies().turn - 0.17) < 0.03, JSON.stringify(t.lies()));
});

test('the drawing can begin at a corner that is there already, and be picked again', () => {
  const eye = { x: 2, y: 0, z: 2 }, s = live(); s.decide({ sketch: { ...toDrawing([[0, 0], [300, 0], [300, 240], [0, 240]]), start: 0 } }); s.decide({ begin: false, looking: 0, stood: { x: 2, z: 2 } }); s.decide({ mark: { x: 0, z: 0, eye }, from: null });
  const at = k => k.active.corners.filter(c => c.anchor).map(c => [c.x, c.z]); assert.deepEqual(at(s), []); s.decide({ anchor: { x: 0.01, z: 0 }, turned: 0.2, exact: true }); assert.deepEqual(at(s), [[0, 0]]); assert.equal(s.lies().turn, 0.2); assert.deepEqual(at(Survey.replay(s.record())), [[0, 0]]);
  s.decide({ rebegin: true }); assert.equal(s.lies(), null); assert.equal(s.active.corners.length, 1); assert.ok(s.active.drawing && s.plan(eye).begin); s.undo(); assert.deepEqual(at(s), [[0, 0]]);
  // A first corner that only the person placed goes when it is picked again.
  const t = live(); t.decide({ sketch: s.active.drawing }); t.decide({ mark: { x: 0, z: 0, eye }, from: null, begin: true }); t.decide({ rebegin: true }); assert.equal(t.active.corners.length, 0); assert.equal(Survey.replay(t.record()).active.corners.length, 0);
});

test('a wall that is only guessed from the drawing moves to where a door was seen standing on the floor', () => {
  // The drawing is much deeper than the room, and only the first two corners were placed.
  const s = live(), eye = { x: 2.5, y: 0, z: 1.5 }; s.decide({ sketch: { ...toDrawing([[0, 0], [300, 0], [300, 270], [0, 270]]), start: 0 } }); s.decide({ mark: { x: 0, z: 0, eye }, from: null, begin: true }); s.decide({ turned: 0, exact: true }); s.decide({ mark: { x: 5, z: 0, eye }, from: null });
  assert.ok(!s.active.outline()); assert.equal(s.active.corners.length, 2); assert.equal(s.active.hunch.length, 2);
  const house = { height: 2.5, openings: [], rooms: [{ name: 'den', poly: [[0, 0], [5, 0], [5, 3.6], [0, 3.6]] }] }, door = (from, x, side) => { const photo = shoot(from, { x, y: FLOOR, z: 3.6 }), at = { x: 0.5, y: 0.5 }; s.apply({ photo, seen: { ...describe(photo, house, FLOOR), corners: [], openings: [{ type: 'door', left: null, right: null, top: null, leads_to_room: true, [side]: at }] }, spots: {}, live: true, wanted: 'walk' }); };
  door(eye, 2, 'left'); assert.ok(!s.active.outline()); door({ x: 3, y: 0, z: 1.2 }, 2.8, 'right'); const deep = Math.max(...s.active.corners.map(c => c.z)); assert.ok(Math.abs(deep - 3.6) < 0.03, `${deep}`); assert.ok(s.active.outline() && !s.active.hunch.length);
});

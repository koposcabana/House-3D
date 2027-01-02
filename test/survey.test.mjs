import test from 'node:test';
import assert from 'node:assert/strict';
import { Survey } from '../survey.js';
import { look } from './math.js';
import { HOUSE, describe, inRoom, pointOut } from './house.js';

const FLOOR = -1.4;
export function shoot(stand, aim) {
  const { pose, view, projection } = look({ x: stand.x, y: 0, z: stand.z }, aim, true);
  return { camera: { x: stand.x, y: 0, z: stand.z }, matrix: pose, view, projection };
}
/** Follows the light until the survey says it is done. */
function walk(house, { noise, start = { x: 2.5, z: 2 }, aim = { x: 0, y: -0.2, z: 0 }, drift } = {}) {
  const s = new Survey(FLOOR), steps = [];
  let photo = shoot(start, aim);
  for (let i = 0; i < 60; i++) {
    s.addPhoto(drift ? drift(photo, i) : photo, describe(photo, house, FLOOR, noise));
    let p = s.plan(photo.camera, photo);
    if (p.mark) { steps.push(`mark ${p.mark}`); p = pointOut(s, p, photo.camera, house); }
    steps.push(`${p.kind}:${p.corner || p.door || ''}`);
    if (p.kind === 'done') return { s, steps };
    assert.ok(p.stand && p.aim, JSON.stringify(p) + steps.join(' '));
const ok = house.rooms.some(r => inRoom(p.stand, r.poly));
    // With rough answers a corner can be misplaced and put the light in a wall. A person then stays where they are.
    assert.ok(ok || noise, `the light must be inside the house, not at ${JSON.stringify(p.stand)}`);
    photo = shoot(ok ? p.stand : photo.camera, p.aim);
  }
  assert.fail(`never finished: ${steps.join(' ')} ${JSON.stringify(s.toResult())}`);
}
function same(result, house, e) {
  assert.equal(result.rooms.length, house.rooms.length);
  result.rooms.forEach((r, i) => {
    const want = house.rooms[i];
    assert.equal(r.name, want.name); assert.ok(r.closed); assert.equal(r.corners.length, want.poly.length);
    for (const w of want.poly) assert.ok(r.corners.some(c => Math.hypot(c[0] - w[0], c[1] - w[1]) < e), `${r.name} is missing ${w}: ${JSON.stringify(r.corners)}`);
    assert.ok(Math.abs(r.height - house.height) < e);
  });
}
test('follows the light through a two-room house with an L-shaped kitchen', () => {
  const { s, steps } = walk(HOUSE), r = s.toResult();
  console.log(steps.length, 'pictures:', steps.join(' '));
  same(r, HOUSE, 0.02);
  assert.deepEqual(r.rooms[0].openings.map(o => [o.type, o.leadsTo]).sort(), [['door', 2], ['window', null]]);
  assert.deepEqual(r.rooms[1].openings.map(o => [o.type, o.leadsTo]), [['door', 1]]);
});
test('adds doors, windows and stairs to a traced room, whichever way around it was traced', () => {
  const home = { ...HOUSE, openings: [...HOUSE.openings, { type: 'stairs', rooms: [0], at: [[[2, 3.6], [3, 3.6]]] }] };
  for (const turn of [false, true]) {
    const corners = [[0, 0], [5, 0], [5, 4], [0, 4]];
    if (turn) corners.reverse();
    const s = Survey.fromTrace({ floorY: FLOOR, height: 2.5, corners, eyes: [{ x: 2.5, y: 0, z: 2 }] });
    assert.equal(s.plan({ x: 2.5, y: 0, z: 2 }).kind, 'free');
    // Pictures from the middle in every direction.
    for (let k = 0; k < 12; k++) { const a = k * Math.PI / 6, photo = shoot({ x: 2.5, z: 2 }, { x: 2.5 + 2 * Math.sin(a), y: FLOOR + 1.2, z: 2 - 2 * Math.cos(a) }); s.addPhoto(photo, describe(photo, home, FLOOR)); }
    const low = shoot({ x: 2.5, z: 1 }, { x: 2.5, y: FLOOR, z: 3.6 });
    s.addPhoto(low, describe(low, home, FLOOR)); // The lowest step is on the floor, so it needs its own picture.
    s.decide({ opening: { type: 'window', a: { x: 0, z: 1 }, b: { x: 0, z: 2 }, low: 1, high: 2 } });
    // The result starts at the first corner and is twice the size.
    const o = corners[0], d = s.details({ scaleFactor: 2, corners: corners.map(c => [(c[0] - o[0]) * 2, (c[1] - o[1]) * 2]) }), wall = (x, z) => corners.findIndex((c, i) => { const e = corners[(i + 1) % 4]; return Math.hypot((c[0] + e[0]) / 2 - x, (c[1] + e[1]) / 2 - z) < 0.1; }) + 1;
    const by = (t, hand = false) => d.find(k => k.type === t && k.byHand === hand);
    assert.equal(d.length, 4, JSON.stringify(d));
    assert.deepEqual([by('door').wall, by('window').wall, by('window', true).wall, by('stairs').wall], [wall(5, 2), wall(2.5, 0), wall(0, 2), null]);
    for (const [k, w, low, high] of [[by('door'), 1.8, 0, 4], [by('window'), 3, 2, 4.2], [by('window', true), 2, 2, 4]]) for (const [a, b] of [[k.width, w], [k.bottom, low], [k.top, high]]) assert.ok(Math.abs(a - b) < 0.06, JSON.stringify(k));
    assert.ok(Math.abs(by('stairs').from[1] - (3.6 - o[1]) * 2) < 0.06);
    assert.equal(s.active.corners.length, 4);
    s.undo(); assert.equal(s.active.openings.length, 3);
    assert.equal(Survey.replay(s.record()).active.openings.length, 3);
  }
});
test('a saved record gives the same house again', () => {
  const { s } = walk(HOUSE), again = Survey.replay(s.record());
  assert.deepEqual(again.toResult().rooms.map(r => [r.name, r.closed, r.corners.length, r.openings.length]), s.toResult().rooms.map(r => [r.name, r.closed, r.corners.length, r.openings.length]));
});
test('never asks for one view more than twice, and carries on once the person marks the corner', () => {
  // Claude never sees the corner at (5, 4).
  const blind = { ...HOUSE, blind: [5, 4] }, { s, steps } = walk(blind);
  assert.ok(steps.includes('mark next'), steps.join(' '));
  same(s.toResult(), HOUSE, 0.06);
  for (const a of s.photos) assert.ok(s.photos.filter(b => Math.hypot(a.camera.x - b.camera.x, a.camera.z - b.camera.z) < 0.3 && Math.abs(s.facing(a) - s.facing(b)) < 0.05).length <= 3);
});
test('copes with places that are about 1% off', () => {
  let seed = 7;
  const noise = () => { seed = seed * 16807 % 2147483647; return (seed / 2147483647 - 0.5) * 0.02; };
  same(walk(HOUSE, { noise }).s.toResult(), HOUSE, 0.3);
});
test('dragging one corner onto another joins them, and guesses follow the shape of the room', () => {
  const s = new Survey(FLOOR), eye = { x: 2, y: 0, z: 2 }, mark = (x, z, from = null) => { s.decide({ mark: { x, z, eye }, from }); return s.active.corners.at(-1).id; };
  const a = mark(0, 0), b = mark(5, 0, a), g = s.guessNext(b);
  assert.ok(Math.abs(g.x - 5) < 0.01 && g.z > 1, JSON.stringify(g)); // turns right at the corner
  const c = mark(5, 4, b), h = s.guessNext(c);
  assert.ok(Math.hypot(h.x, h.z - 4) < 0.01, JSON.stringify(h)); // as long as the wall across from it
  const extra = mark(5.4, 4.3); s.decide({ move: { id: extra, x: 5.03, z: 4.02 } });
  assert.equal(s.active.corners.length, 3); assert.equal(s.active.corner(b).next, c);
  s.decide({ move: { id: c, x: 5, z: 3 } }); assert.equal(s.active.corner(c).z, 3); assert.equal(s.active.corner(b).next, c);
  assert.equal(Survey.replay(s.record()).active.corner(c).z, 3);
  s.undo(); assert.equal(s.active.corner(c).z, 4);
});
test('a side can be stairs, a railing or an opening, and that is kept through undo and replay', () => {
  const s = new Survey(FLOOR), eye = { x: 2, y: 0, z: 2 }, mark = (x, z, from = null, side = null) => { s.decide({ mark: { x, z, eye }, from, side }); return s.active.corners.at(-1).id; };
  const a = mark(0, 0), b = mark(5, 0, a), c = mark(5, 4, b, 'stairs'), d = mark(0, 4, c, 'wide opening'), kinds = q => q.active.openings.map(o => [o.type, o.leads]);
  assert.deepEqual(kinds(s), [['stairs', false], ['wide opening', true]]);
  assert.equal(s.sideOf(b), 'stairs');
  s.decide({ join: [d, a], side: 'railing' }); assert.equal(kinds(s).length, 3);
  assert.deepEqual(kinds(Survey.replay(s.record())), kinds(s));
  s.undo(); s.decide({ kind: { id: b, type: 'wall' } }); assert.deepEqual(kinds(s), [['wide opening', true]]);
  assert.deepEqual(s.toResult().rooms[0].sides, ['wall', 'wall', 'wide opening', 'wall']);
});
test('moving a corner keeps right angles while they are on, and only then', () => {
  const s = new Survey(FLOOR), eye = { x: 2, y: 0, z: 2 }, mark = (x, z, from = null) => { s.decide({ mark: { x, z, eye }, from }); return s.active.corners.at(-1).id; };
  s.hand = true;
  const a = mark(0, 0), b = mark(5, 0.1, a), c = mark(5, 4, b), d = mark(0, 4, c); s.decide({ join: [d, a] });
  const all = () => s.chain().map(k => s.isSquare(s.active, k)), at = id => { const k = s.active.corner(id); return [k.x, k.z]; };
  assert.deepEqual(all(), [false, false, false, false]);
  s.decide({ square: true }); assert.deepEqual(all(), [true, true, true, true]);
  const before = [a, b, c, d].map(at); s.decide({ move: { id: c, x: 6, z: 4.5 } });
  assert.deepEqual(all(), [true, true, true, true]); assert.deepEqual(at(c), [6, 4.5]); assert.deepEqual(at(a), before[0]);
  assert.ok(Math.abs(at(b)[0] - 6) < 0.05 && Math.abs(at(d)[1] - 4.5) < 0.05, JSON.stringify([at(b), at(d)]));
  assert.deepEqual(Survey.replay(s.record()).chain().map(k => k.id), s.chain().map(k => k.id));
  s.undo(); assert.deepEqual([a, b, c, d].map(at), before);
  // A whole wall moves out by half a meter, and all angles stay. It cannot be pushed past the wall across from it.
  s.decide({ moveWall: { id: b, by: 0.5 } }); assert.deepEqual(all(), [true, true, true, true]);
  assert.ok(Math.abs(at(b)[0] - before[1][0] - 0.5) < 0.01 && Math.abs(at(c)[0] - before[2][0] - 0.5) < 0.01); assert.deepEqual([at(a), at(d)], [before[0], before[3]]);
  const last = s.undo(); assert.deepEqual([a, b, c, d].map(at), before); s.apply(last); assert.ok(at(b)[0] > 5.4);
  s.decide({ resize: { by: 1.1, x: before[0][0], z: before[0][1] } }); assert.deepEqual(at(a), before[0]); assert.ok(at(b)[0] > 5.9); assert.deepEqual(all(), [true, true, true, true]);
  assert.ok(Math.abs(Survey.replay(s.record()).active.corner(b).x - at(b)[0]) < 0.001); s.undo();
  s.decide({ moveWall: { id: b, by: -9 } }); assert.ok(at(b)[0] > 5.4); s.undo(); s.undo();
  s.decide({ square: false }); s.decide({ move: { id: c, x: 6, z: 4.5 } }); assert.deepEqual(at(b), before[1]);
});

/** A 4 by 3 m room placed corner by corner, with these sides as pictures named them. */
function placed(sides, corners = [[0, 0], [4, 0], [4, 3], [0, 3]], picked = []) {
  const s = new Survey(FLOOR), eye = { x: 2, y: 0, z: 1.5 }, id = [];
  s.hand = true;
  corners.forEach(([x, z], i) => { s.decide({ mark: { x, z, eye }, from: id.at(-1) ?? null, side: i ? sides[i - 1] : null, picked: picked.includes(i - 1) }); id.push(s.active.corners.at(-1).id); });
  s.decide({ join: [id.at(-1), id[0]], side: sides.at(-1), picked: picked.includes(corners.length - 1) });
  const ray = (x, y, z) => { const d = [x - eye.x, y - eye.y, z - eye.z], l = Math.hypot(...d); return { x: d[0] / l, y: d[1] / l, z: d[2] / l }; };
  const look = (type, [ax, az], [bx, bz]) => { s.active.sightings.push({ id: `T${s.active.sightings.length}`, type, eye, left: ray(ax, FLOOR, az), right: ray(bx, FLOOR, bz), top: null, leads: false }); s.placeOpenings(s.active); };
  return { s, look, sides: () => s.chain().map(c => c.side || 'wall'), found: () => s.active.openings.filter(o => o.mid).map(o => o.type) };
}
test('stairs on sides that touch are one flight, on the longest side or the one the person picked', () => {
  const at = [[0, 0], [4, 0], [4, 0.05], [4, 0.95], [3.5, 0.95], [3.5, 3], [0, 3]], sides = ['wall', 'stairs', 'stairs', 'stairs', 'wall', 'wall', 'wall'];
  const r = placed(sides, at); assert.deepEqual(r.sides(), ['wall', 'wall', 'stairs', 'wall', 'wall', 'wall', 'wall']); assert.deepEqual(r.found(), ['stairs']);
  r.look('stairs', [3.4, 0.3], [3.9, 1.4]); assert.deepEqual(r.found(), ['stairs'], 'seen again from another angle');
  assert.deepEqual(placed(sides, at, [3]).sides(), ['wall', 'wall', 'wall', 'stairs', 'wall', 'wall', 'wall']);
  assert.deepEqual(Survey.replay(r.s.record()).chain().map(c => c.side || 'wall'), r.sides());
  assert.deepEqual(placed(['stairs', 'wall', 'stairs', 'wall']).found(), ['stairs', 'stairs'], 'stairs on far sides both count');
});
test('a door lies on one wall and counts once', () => {
  const r = placed(['wall', 'wall', 'wall', 'wall']);
  r.look('door', [2.6, 3], [3.5, 3]); assert.deepEqual(r.found(), ['door']);
  r.look('door', [3.2, 2.95], [3.45, 2.95]); assert.deepEqual(r.found(), ['door'], 'a sliver of it');
  r.look('door', [2.2, 1.2], [3.9, 2.9]); assert.deepEqual(r.found(), ['door'], 'straight across the room');
  r.look('door', [0, 2.2], [0, 1.3]); assert.deepEqual(r.found(), ['door', 'door'], 'another wall');
});

test('right angles hold for every wall in the house, also in rooms that were seen turned and between walls that are not joined yet', () => {
  const s = new Survey(FLOOR), room = (id, pts, closed) => { const r = id === 1 ? s.rooms[0] : (s.rooms.push(Object.assign(Object.create(Object.getPrototypeOf(s.rooms[0])), structuredClone({ ...s.rooms[0], corners: [] }), { id })), s.rooms.at(-1)); r.corners = pts.map(([x, z], i) => ({ id: `R${id}${i}`, x, z, next: i < pts.length - 1 || closed ? `R${id}${(i + 1) % pts.length}` : null, eyes: [] })); return r; };
  const turned = (pts, deg) => { const c = Math.cos(deg / 57.3), n = Math.sin(deg / 57.3); return pts.map(([x, z]) => [c * x - n * z, n * x + c * z]); };
  room(1, [[0, 0], [6, 0.7], [6.2, 4], [0, 4]], true); room(2, turned([[7, 0], [10, 0], [10, 4], [7, 4]], 9), true); room(3, turned([[0, 6], [3, 6], [3, 9]], -8), false);
  s.square = true; assert.deepEqual(s.fitSquare(), { odd: 0 });
  const ways = s.rooms.flatMap(r => r.walls().map(([a, b]) => Math.atan2(b.z - a.z, b.x - a.x))); assert.equal(ways.length, 10);
  for (const w of ways) { const d = (w - ways[0]) / (Math.PI / 2); assert.ok(Math.abs(d - Math.round(d)) < 1e-9, String(ways)); }
  // A wall at 45 degrees is slanted for real.
  room(3, turned([[0, 6], [3, 6], [5, 8]], 3), false); assert.deepEqual(s.fitSquare(), { odd: 1 });
});

test('the floor can be moved: what pictures and the person saw on it lands where it really is', () => {
  const box = [[0, 0], [5, 0], [5, 4], [0, 4]], house = { height: 2.5, openings: [], rooms: [{ name: 'den', poly: box }] }, REAL = -1.4, s = new Survey(REAL + 0.15); s.live = true;
  for (let i = 0; i < 12; i++) { const a = i * 0.55, eye = { x: 2.2 + 0.4 * Math.sin(i), y: 0, z: 1.9 }, { pose, view, projection } = look(eye, { x: eye.x + 2 * Math.sin(a), y: -0.7, z: eye.z - 2 * Math.cos(a) }, true), photo = { camera: eye, matrix: pose, view, projection }; s.apply({ photo, seen: describe(photo, house, REAL), spots: {}, live: true, wanted: 'walk' }); }
  const off = k => { const c = k.active.corners.filter(c => !c.est); return Math.max(...box.map(([x, z]) => Math.min(...c.map(c => Math.hypot(c.x - x, c.z - z))))); }, was = s.footing, before = off(s); assert.ok(before > 0.15, `${before}`);
  s.refloor(REAL, was); assert.ok(off(s) < 0.06, `${off(s)}`); const h = s.active.height; assert.ok(Number.isNaN(h) || Math.abs(h - 2.5) < 0.06, `${h}`); assert.ok(off(Survey.replay(s.record())) < 0.06); s.refloor(was.floorY, was); assert.ok(Math.abs(off(s) - before) < 1e-6);
  // A mark of the person moves along their line of sight.
  const t = new Survey(-1.2); t.decide({ mark: { x: 3, z: 0, eye: { x: 0, y: 0, z: 0 } }, from: null }); t.refloor(-1.4); assert.ok(Math.abs(t.active.corners[0].x - 3.5) < 1e-9);
});

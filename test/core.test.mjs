import test from 'node:test';
import assert from 'node:assert/strict';
import * as C from '../core.js';
import { look, v } from './math.js';

const near = (a, b, e = 1e-6) => assert.ok(Math.abs(a - b) <= e, `${a} is not within ${e} of ${b}`);
const BOX = [[0, 0], [4, 0], [4, 3], [0, 3]];
function room(corners = BOX) {
  const r = new C.Room();
  r.floorY = -1.4;
  for (const c of corners) assert.equal(r.addCorner(...c), null);
  assert.equal(r.close(), null);
  r.setHeight(2.5);
  return r;
}
const vp = (eye, at) => { const c = look(eye, at); return C.multiply(c.projection, c.view); };
const aim = (from, to) => ({ origin: from, dir: v(to.x - from.x, to.y - from.y, to.z - from.z) });

test('the center ray marks exactly what is drawn at the crosshair', () => {
  const eye = v(2, 0, 1.5), c = look(eye, v(0, -1.4, 0));
  const hit = C.hitHorizontal(C.centerRay(c.projection, c.pose), -1.4, 15);
  const m = C.multiply(c.projection, c.view), q = C.transform(m, hit);
  const w = m[3] * hit.x + m[7] * hit.y + m[11] * hit.z + m[15];
  near(q.x / w, 0, 1e-5); near(q.y / w, 0, 1e-5);
});

test('unproject reverses the projection anywhere on screen', () => {
  const { projection: p } = look(v(0, 0, 0), v(0, 0, -1)), c = C.unproject(p, 0.8, 0.3, 2.5);
  near((p[0] * c.x + p[8] * c.z) / -c.z, 0.6, 1e-6);
  near((p[5] * c.y + p[9] * c.z) / -c.z, 0.4, 1e-6);
});

test('corners and ceiling height from aiming', () => {
  const eye = v(2, 0, 1.5);
  for (const c of BOX) { const h = C.hitHorizontal(aim(eye, v(c[0], -1.4, c[1])), -1.4, 15); near(h.x, c[0]); near(h.z, c[1]); }
  assert.equal(C.hitHorizontal(aim(eye, v(4, 1, 3)), -1.4, 15), null);
  const h = C.heightAtVertical(aim(eye, v(4, 1.1, 3)), 4, 3, -1.4);
  near(h.height, 2.5); near(h.side, 0); assert.equal(C.ceilingProblem(h), null);
  assert.equal(C.heightAtVertical(aim(eye, v(4, 1.1, 3)), 0, 0, -1.4), null);
});

test('ceiling problems say what to do', () => {
  const eye = v(2, 0, 1.5), read = (x, y, z) => C.ceilingProblem(C.heightAtVertical(aim(eye, v(x, y, z)), 2, 0, -1.4)); // corner straight ahead, toward -z
  assert.match(read(3, 1.1, 0), /cross left/);
  assert.match(read(1, 1.1, 0), /cross right/);
  assert.match(read(2, -1.2, 0), /Tilt further up/);
  assert.match(read(2, 0.3, 0), /only 5' 7"/);
  assert.equal(read(2.2, 1.1, 0), null);
});

test('floor is the lowest surface seen often, not a table or a stray point', () => {
  const f = new C.FloorFinder();
  for (let i = 0; i < 50; i++) f.add(-0.65);
  for (let i = 0; i < 3; i++) f.add(-2);
  near(f.get(), -0.65, 0.01);
  for (let i = 0; i < 20; i++) f.add(-1.4 + (i % 3) * 0.004);
  near(f.get(), -1.396, 0.01);
});

test('sizes, scale and check', () => {
  const r = room();
  near(r.length(0), 4); near(r.floorArea(), 12);
  assert.equal(r.setScale(4, 4.2), null);
  near(r.length(1), 3.15); near(r.recordCheck(3, 3), 5);
  assert.ok(r.setScale(4, 13), 'feet typed as meters is refused');
  near(r.scale, 1.05);
});

test('crossed walls are refused', () => {
  const r = new C.Room();
  r.addCorner(0, 0); r.addCorner(4, 0); r.addCorner(4, 3);
  assert.ok(r.addCorner(2, -1)); assert.equal(r.corners.length, 3);
  const b = new C.Room();
  for (const c of [[0, 0], [4, 0], [4, 3], [6, 3], [6, 1]]) b.addCorner(...c);
  assert.ok(b.close()); assert.equal(b.closed, false);
});

test('depth separates wall, furniture and opening', () => {
  const r = room(), eye = v(2, 0, 1.5);
  for (let k = 0; k < 5; k++) for (const p of [v(1.1, 0, 0.03), v(2.1, 0, 0.6), v(3.4, 0, -1)]) r.observeDepth(eye, p);
  for (const k of ['measured', 'blocked', 'beyond']) assert.ok(r.walls[0].fraction(k) > 0, k);
  for (const i of [1, 2, 3]) assert.equal(r.walls[i].fraction('unseen'), 1);
});

test('a blank wall needs two angles', () => {
  const r = room(), eye = v(2, 0, 2.5);
  for (let k = 0; k < 50; k++) r.observeView(eye, vp(eye, v(2, -0.2, 0)), 6);
  assert.equal(r.walls[0].ready(), false);
  assert.ok(r.walls[0].fraction('oneAngle') > 0.2);
  for (let x = 0.3; x < 3.8; x += 0.2) for (let t = 0.4; t < 4; t += 0.8) r.observeView(v(x, 0, 2.5), vp(v(x, 0, 2.5), v(t, -0.2, 0)), 6);
  assert.ok(r.walls[0].ready());
  assert.equal(r.walls[2].fraction('unseen'), 1);
});

test('a wall drawn too close is flagged', () => {
  const r = room([[0, 0.4], [4, 0.4], [4, 3], [0, 3]]), eye = v(2, 0, 2.5);
  for (let x = 0.05; x < 4; x += 0.06) for (let y = -1.38; y < 1.1; y += 0.06) r.observeDepth(eye, v(x, y, 0));
  assert.ok(r.walls[0].looksTooClose());
});

test('moving a corner clears only its two walls, tracking updates clear none', () => {
  const r = room();
  r.walls.forEach(w => { w.confirmed = true; });
  r.refineCorner(1, 4.01, 0);
  assert.deepEqual(r.walls.map(w => w.confirmed), [true, true, true, true]);
  r.moveCorner(0, 0.1, 0);
  assert.deepEqual(r.walls.map(w => w.confirmed), [false, true, true, false]);
});

test('undo walks all the way back', () => {
  const r = room();
  r.undo(); assert.equal(r.closed, false); assert.equal(r.walls.length, 3);
  for (let i = 0; i < 5; i++) r.undo();
  assert.equal(r.corners.length + r.walls.length, 0);
});

test('corners are suggested only where walls nearly meet', () => {
  const c = C.suggestCorners([[0.5, 0, 3.6, 0], [4, 0.5, 4, 2.5], [0.5, 0.02, 3, 0.02], [10, 5, 10, 8]], 0.7);
  assert.equal(c.length, 1); near(c[0][0], 4); near(c[0][1], 0, 0.03);
});

test('lengths', () => {
  near(C.parseLength('12\' 4.5"'), 3.7719); near(C.parseLength('12’ 4.5”'), 3.7719); near(C.parseLength('12 ft 4'), 3.7592);
  near(C.parseLength('80 in'), 2.032); near(C.parseLength('3,2 m'), 3.2);
  assert.ok(Number.isNaN(C.parseLength('12')), 'a bare number is ambiguous');
  assert.equal(C.feet(3.7719), '12\' 4.5"'); assert.equal(C.feet(3.0479), '10\' 0"');
});

test('lines behind the camera are cut', () => {
  const m = new C.LineMesh();
  m.begin(vp(v(0, 0, 0), v(0, 0, -1)), 0.5);
  m.line(v(0, -1, 5), v(0, -1, 3), 0.01, [1, 1, 1, 1]); assert.equal(m.vertexCount, 0);
  m.line(v(0, -1, 5), v(0, -1, -3), 0.01, [1, 1, 1, 1]); assert.equal(m.vertexCount, 6);
  for (let i = 0; i < 6; i++) assert.ok(m.data[i * 8 + 3] > 0);
});

test('results are scaled and valid before anything is set', () => {
  assert.equal(JSON.parse(JSON.stringify(new C.Room().toResult())).height, null);
  const r = room(); r.setScale(4, 4.2);
  assert.equal(r.toResult().walls[0].length, 4.2);
});

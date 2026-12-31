import test from 'node:test';
import assert from 'node:assert/strict';
import { Room } from '../core.js';
import { prompt, turnTo, wallsToMeasure, currentWall } from '../guide.js';

const v = (x, y, z) => ({ x, y, z });
const state = (room, more = {}) => ({ room, camera: v(2, 0, 1.5), dir: v(0, 0, -1), target: v(1, -1.4, 1), targetCorner: -1, ceiling: false, ceilingNow: null,
  measuring: false, from: null, fixing: [], slowFloor: false, scaleSkipped: false, checkSkipped: false, ...more });
function room(n = 4, close = true) {
  const r = new Room();
  r.floorY = -1.4;
  [[0, 0], [4, 0], [4, 3], [0, 3]].slice(0, n).forEach(c => r.addCorner(...c));
  if (n) r.setHeight(2.5);
  if (close) r.close();
  return r;
}

test('steps come in order, each with at most one main button', () => {
  const r = new Room(), seen = [];
  const now = more => { const p = prompt(state(r, more)); seen.push(p.step); return p; };
  assert.equal(now().main, null);
  assert.equal(now({ slowFloor: true }).alts[0].action, 'useFloor');
  r.floorY = -1.4; assert.equal(now().main.action, 'addCorner');
  r.addCorner(0, 0); assert.equal(now({ ceilingNow: { height: 1.4, side: 0, distance: 2 } }).main.enabled, false);
  assert.match(now({ ceilingNow: { height: 2.5, side: 0, distance: 2 } }).main.label, /8' 2.5"/);
  r.setHeight(2.5); assert.equal(now().main.label, 'Next: accept corner 2');
  r.addCorner(4, 0); r.addCorner(4, 3); assert.equal(now({ targetCorner: 0 }).main.action, 'close');
  r.close(); assert.equal(now().step, 5);
  r.walls.forEach(w => { w.confirmed = true; }); assert.equal(now().main.action, 'typeWall');
  r.setScale(4, 4.1); assert.match(now().text, /One more/);
  r.recordCheck(3, 3); assert.equal(now().main.action, 'details'); assert.equal(now().alts[0].action, 'finish');
  assert.deepEqual(seen, [...seen].sort());
});

test('an already marked corner cannot be marked twice', () => {
  assert.equal(prompt(state(room(2, false), { targetCorner: 1 })).main.enabled, false);
  assert.equal(prompt(state(room(2, false), { targetCorner: 0 })).main.enabled, false);
});

test('turning directions match a person holding the phone', () => {
  const me = v(0, 0, 0), north = v(0, 0, -1);
  assert.equal(Math.round(turnTo(me, north, 1, 0)), 90);
  assert.equal(Math.round(turnTo(me, north, -1, 0)), -90);
  assert.equal(Math.round(Math.abs(turnTo(me, north, 0, 1))), 180);
  const r = room();
  r.walls[0].confirmed = true;
  assert.match(prompt(state(r)).text, /^Wall 2 of 4: turn right/);
  r.walls[1].confirmed = r.walls[2].confirmed = true;
  assert.match(prompt(state(r)).text, /^Wall 4 of 4: turn left/);
});

test('coverage asks for a first look, then a second angle, then confirmation', () => {
  const r = room(), w = r.walls[0], s = state(r, { dir: v(-1, 0, -1) });
  assert.match(prompt(s).text, /tilt slowly/);
  w.angles.fill(1); assert.match(prompt(s).text, /step sideways/);
  assert.equal(prompt(s).alts[0].action, 'enough');
  w.angles.fill(0b1001); assert.equal(prompt(state(r)).main.action, 'confirmWall');
  w.behind.fill(5); assert.match(prompt(state(r)).text, /wide opening/);
});

test('skipping coverage still asks for confirmation', () => {
  const r = room();
  r.walls[0].enough = true;
  assert.equal(prompt(state(r)).main.action, 'confirmWall');
});

test('fixing a shared corner sends the user back to the earlier wall', () => {
  const r = room();
  r.walls[0].confirmed = true;
  assert.equal(currentWall(r), 1);
  r.moveCorner(1, 4.2, 0);
  assert.equal(currentWall(r), 0);
});

test('the check uses a wall running the other way', () => assert.deepEqual(wallsToMeasure(room()), [0, 1]));

test('skipping the scale ends the scan, not the check', () => {
  const r = room();
  r.walls.forEach(w => { w.confirmed = true; });
  assert.equal(prompt(state(r, { scaleSkipped: true })).main.action, 'details');
});

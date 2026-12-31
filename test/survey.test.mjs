import test from 'node:test';
import assert from 'node:assert/strict';
import { Survey } from '../survey.js';
import { look } from './math.js';
import { HOUSE, describe, inRoom } from './house.js';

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
    const p = s.plan(photo.camera, photo);
    steps.push(`${p.kind}:${p.corner || p.door || ''}`);
    if (p.kind === 'done') return { s, steps };
    assert.ok(p.stand && p.aim, JSON.stringify(p) + steps.join(' '));
    assert.ok(house.rooms.some(r => inRoom(p.stand, r.poly)), `the light must be inside the house, not at ${JSON.stringify(p.stand)}`);
    photo = shoot(p.stand, p.aim);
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
test('copes with places that are about 1% off', () => {
  let seed = 7;
  const noise = () => { seed = seed * 16807 % 2147483647; return (seed / 2147483647 - 0.5) * 0.02; };
  same(walk(HOUSE, { noise }).s.toResult(), HOUSE, 0.3);
});

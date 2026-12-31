import test from 'node:test';
import assert from 'node:assert/strict';
import { fuse } from '../shots.js';
const FLOOR = -1.4, AT = { x: 2, z: 3 }, eye = (x, z) => ({ x, y: 0, z });
const look = (e, { off = 0, floor = true } = {}) => { const a = Math.atan2(AT.x - e.x, AT.z - e.z) + off, d = Math.hypot(AT.x - e.x, AT.z - e.z), at = y => ({ x: Math.sin(a) * d, y, z: Math.cos(a) * d }); return { eye: e, floor: floor ? at(FLOOR) : null, line: at(-0.3) }; };
const near = (p, e) => assert.ok(p && Math.hypot(p.x - AT.x, p.z - AT.z) < e, JSON.stringify(p));
test('one look at the floor is enough, and one at the line above it is not', () => { near(fuse([look(eye(0, 0))], FLOOR), 0.01); assert.equal(fuse([look(eye(0, 0), { floor: false })], FLOOR), null); });
test('two angles settle a corner whose floor is hidden, unless they come from the same direction', () => {
  near(fuse([look(eye(0, 0), { floor: false }), look(eye(3, 0), { floor: false })], FLOOR), 0.01);
  assert.equal(fuse([look(eye(0, 0), { floor: false }), look(eye(0.05, 0), { floor: false })], FLOOR), null);
});
test('a look that disagrees with three others is left out', () => { const p = fuse([look(eye(0, 0)), look(eye(3, 0)), look(eye(1, 1)), look(eye(2.5, 1), { off: 0.4 })], FLOOR); near(p, 0.03); assert.equal(p.used, 3); });

import test from 'node:test';
import assert from 'node:assert/strict';
import { Tilt, elevation } from '../tilt.js';
import { Room } from '../core.js';
test('the tilt sensor gives the angle of the back camera', () => {
  for (const [b, g, want] of [[0, 0, -90], [90, 0, 0], [120, 0, 30], [90, 40, 0]]) assert.ok(Math.abs(elevation(b, g) * 180 / Math.PI - want) < 1e-6);
});
test('it is only used once it agrees with AR, and while it is fresh', () => {
  const t = new Tilt(), eye = { x: 0, y: 0, z: 0 };
  t.read({ beta: 92, gamma: 0 }, 0); assert.equal(t.ray(eye, 0, -3, 0), null);
  for (let i = 0; i < 30; i++) t.learn(0, 10);
  assert.ok(Math.abs(t.ray(eye, 0, -3, 10).dir.y) < 1e-6);
  t.read({ beta: 112, gamma: 0 }, 20); assert.ok(Math.abs(t.ray(eye, 0, -3, 20).dir.y - Math.sin(Math.PI / 9)) < 1e-6);
  assert.equal(t.ray(eye, 0, -3, 900), null);
});
test('a measured ceiling height stays true when the scale is corrected', () => {
  const r = new Room(); r.floorY = -1; r.addCorner(0, 0); r.addCorner(4, 0); r.setHeight(2.4, 2.4);
  r.setScale(4, 4.2); assert.ok(Math.abs(r.height * r.scale - 2.4) < 1e-9);
});

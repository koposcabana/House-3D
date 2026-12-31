import test from 'node:test';
import assert from 'node:assert/strict';
import { Gesture } from '../gesture.js';
import { Room } from '../core.js';

function record() {
  const log = [], on = Object.fromEntries(['start', 'drag', 'turn', 'end', 'tap'].map(k => [k, (...a) => log.push([k, ...a])]));
  return { log, g: new Gesture(on), names: () => [...new Set(log.map(l => l[0]))].join() };
}
test('a tap with a slight wobble stays a tap', () => {
  const { g, log } = record();
  g.down(1, 100, 100); g.move(1, 106, 103); g.up(1);
  assert.deepEqual(log, [['tap', [100, 100]]]);
});
test('one finger drags', () => {
  const { g, names } = record();
  g.down(1, 100, 100); g.move(1, 120, 100); g.move(1, 140, 100); g.up(1);
  assert.equal(names(), 'start,drag,end');
});
test('a twist turns without resizing, and a pinch resizes without turning', () => {
  const twist = record(), pinch = record();
  for (const r of [twist, pinch]) { r.g.down(1, 100, 100); r.g.down(2, 300, 100); }
  for (let i = 1; i <= 10; i++) { const a = i * 0.05; twist.g.move(2, 100 + 200 * Math.cos(a), 100 + 200 * Math.sin(a)); pinch.g.move(2, 300 + i * 10, 100); }
  const sum = r => r.log.filter(l => l[0] === 'turn').reduce((s, l) => [s[0] + l[1], s[1] * l[2]], [0, 1]);
  const [ta, tg] = sum(twist), [pa, pg] = sum(pinch);
  assert.ok(ta > 0.35 && tg === 1); assert.ok(Math.abs(pa) < 1e-9 && pg > 1.3);
});
test('lifting one of two fingers does not drag or tap', () => {
  const { g, log } = record();
  g.down(1, 100, 100); g.down(2, 300, 100); g.up(2); g.move(1, 200, 200); g.up(1);
  assert.deepEqual(log, []);
});
test('realigning keeps the pivot in place and a measured length true', () => {
  const r = new Room();
  r.floorY = 0;
  for (const c of [[1, 1], [5, 1], [5, 4], [1, 4]]) r.addCorner(...c);
  r.close(); r.setHeight(2.5); r.setScale(4, 4.2);
  r.realign({ x: 1, z: 1, angle: Math.PI / 2, grow: 1.1 });
  assert.deepEqual(r.corners[0], [1, 1]);
  assert.ok(Math.abs(r.corners[1][0] - 1) < 1e-9 && Math.abs(r.corners[1][1] - 5.4) < 1e-9);
  assert.ok(Math.abs(r.length(0) - 4.2) < 1e-9);
});

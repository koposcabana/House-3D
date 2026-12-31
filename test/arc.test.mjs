import test from 'node:test';
import assert from 'node:assert/strict';
import { Arc, arcTurn } from '../gesture.js';
test('the arc is fine near the start, and up is counterclockwise', () => {
  assert.equal(arcTurn(3), 0);
  assert.ok(arcTurn(14) < 1 && arcTurn(130) > 15);
  const log = [], arc = new Arc({ start: () => log.push('start'), turn: a => log.push(a), show() {}, end: () => log.push('end'), tap: () => log.push('tap') });
  arc.down(1, 300); arc.up(1); arc.up(1);
  arc.down(1, 300); arc.move(2, 0); arc.move(1, 200); arc.move(1, 300); arc.up(1);
  assert.deepEqual([log[0], log[1], log[2] < 0, log[2] + log[3], log[4], log.length], ['tap', 'start', true, 0, 'end', 5]);
});

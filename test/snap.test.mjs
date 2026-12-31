import test from 'node:test';
import assert from 'node:assert/strict';
import { Survey } from '../survey.js';
import { DragTrace } from '../trace.js';
const eye = { x: 1, y: 0, z: 2 };
/** The corner step after the given corners, with right angles on or off. */
function at(corners, square = true) {
  const s = new Survey(-1.4); s.hand = true; s.square = s.squareStart = square;
  for (const [x, z] of corners) s.decide({ mark: { x, z, eye }, from: s.active.corners.at(-1)?.id ?? null });
  return Object.assign(Object.create(DragTrace.prototype), { survey: s, plan: s.plan(eye), saved: {} });
}
const near = (p, x, z, e = 0.01) => assert.ok(Math.hypot(p.x - x, p.z - z) < e, JSON.stringify([p, x, z]));
test('next to a door frame, a corner seen a bit off lands on the right angle', () => {
  const t = at([[0, 0], [0.15, 0]]);
  near(t.snap({ x: 0.2, z: 0.12 }), 0.15, 0.12); // 23 degrees off, but only 5 cm.
  near(t.snap({ x: 0.08, z: 0.1 }), 0.15, 0.1); // Never back over the wall that is there.
  near(at([[0, 0], [0.15, 0]], false).snap({ x: 0.2, z: 0.12 }), 0.2, 0.12);
});
test('a long slanted wall stays slanted', () => near(at([[0, 0], [3, 0]]).snap({ x: 4, z: 1 }), 4, 1));
test('the first long wall sets the direction, and the short ones before it follow', () => {
  const t = at([[0, 0], [0.15, 0.03]]), p = t.snap({ x: 0.15, z: 3 }); near(p, 0.15, 3);
  t.survey.decide({ mark: { ...p, eye }, from: t.survey.active.corners.at(-1).id });
  const [a, b, c] = t.survey.active.corners; assert.ok(Math.abs(a.z - b.z) < 0.003 && Math.abs(b.x - c.x) < 0.01, JSON.stringify([a, b, c].map(k => [k.x, k.z])));
});

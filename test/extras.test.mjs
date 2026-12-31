import test from 'node:test';
import assert from 'node:assert/strict';
import { Survey } from '../survey.js';
import { topEdge, footprint } from '../extras.js';
import { wallTop, ceilingProblem } from '../core.js';
import { describe } from './house.js';
import { look } from './math.js';
const FLOOR = -1.4, eye = { x: 2.5, y: 0, z: 2 }, corners = [[0, 0], [5, 0], [5, 4], [0, 4]];
const attic = { height: 2.4, tops: [1.2, 1.2, 1.2, 1.2], openings: [], rooms: [{ name: 'attic', poly: corners }], folds: [[[5, 3, 2], [0, 3, 2]]], halfWalls: [[[1, 1.5], [2.5, 1.5], 1]], fixtures: [{ type: 'outlet', at: [2, 0.4, 0] }] };
const shoot = (o, at) => { const { pose, view, projection } = look(o, at, true); return { camera: o, matrix: pose, view, projection }; };

test('a ridge bends the top of the walls it touches', () => {
  assert.deepEqual(wallTop([0, 0], [4, 0], 1, 1, [{ from: [2, 0], to: [2, 5], fromHeight: 3, toHeight: 3 }]).map(p => p.h), [1, 3, 1]);
  assert.deepEqual(wallTop([0, 0], [4, 0], 1, 2, []).map(p => p.h), [1, 2]);
});
test('a low ceiling is only accepted when the person says so', () => {
  const h = { height: 1.3, side: 0, distance: 2 };
  assert.match(ceilingProblem(h), /only/); assert.equal(ceilingProblem(h, true), null);
});
test('Claude suggests, the person decides, and it is never asked twice', () => {
  const s = Survey.fromTrace({ floorY: FLOOR, height: 2.4, corners, eyes: [eye] });
  const snap = at => { const k = shoot({ x: 2.5, y: 0, z: 3.8 }, at); s.addPhoto(k, describe(k, attic, FLOOR)); };
  snap({ x: 2, y: -0.5, z: 0 }); snap({ x: 0.4, y: -0.4, z: 0 }); snap({ x: 4.6, y: -0.4, z: 0 }); snap({ x: 1, y: -1, z: 1.5 }); snap({ x: 2.5, y: -1, z: 1.5 }); snap({ x: 0, y: 1, z: 2 }); snap({ x: 5, y: 1, z: 2 });
  const kinds = () => s.waiting.map(h => h.item.kind).sort();
  assert.deepEqual([...new Set(kinds())], ['ceiling', 'fixture', 'fold', 'half wall']);
  const one = k => s.waiting.filter(h => h.item.kind === k).map(h => h.item), [low] = one('half wall'), [ridge] = one('fold');
  assert.ok(one('half wall').length === 1 && Math.abs(Math.abs(low.a.x - low.b.x) - 1.5) < 0.05 && Math.abs(low.high - 1) < 0.05 && Math.abs(low.thick) > 0.11 && footprint(low)[2].z < 1.45, JSON.stringify(low));
  assert.ok(one('fold').length === 1 && Math.abs(ridge.a.h - 3) < 0.06 && Math.abs(Math.abs(ridge.a.x - ridge.b.x) - 5) < 0.05, JSON.stringify(ridge));
  assert.equal(s.active.extras.length, 0);
  const n = s.waiting.length, no = s.waiting.find(h => h.item.kind === 'half wall').id;
  s.decide({ hints: [no], yes: false }); s.decide({ hints: s.waiting.map(h => h.id), yes: true });
  assert.equal(s.active.extras.length, n - 1);
  snap({ x: 2, y: -0.5, z: 0 }); assert.equal(s.waiting.filter(h => h.item.kind !== 'ceiling').length, 0);
  assert.equal(s.active.height, 2.4);
  const again = Survey.replay(s.record()); assert.equal(again.active.extras.length, n - 1); assert.equal(again.waiting.length, 0);
  const edge = topEdge(s.active, s.active.corner('C1'), s.active.corner('C2')); assert.ok(edge.length === 2 && edge.every(p => Math.abs(p.h - 1.2) < 0.05), JSON.stringify(edge));
});
test('stairs can go up or down from the same edge', async () => {
  const { steps } = await import('../extras.js'), a = { x: 0, z: 0 }, b = { x: 1, z: 0 }, up = steps(a, b).flat(), down = steps(a, b, 'stairs down').flat();
  assert.ok(Math.abs(Math.max(...up.map(p => p.h)) - 0.72) < 1e-9 && Math.min(...up.map(p => p.h)) === 0);
  assert.deepEqual(down.map(p => [p.x, p.z, -p.h || 0]), up.map(p => [p.x, p.z, p.h || 0]));
});

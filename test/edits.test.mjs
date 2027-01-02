import test from 'node:test';
import assert from 'node:assert/strict';
import { Survey } from '../survey.js';
import { angleAt, trouble } from '../edits.js';
import { answer } from '../ask.js';
import { shoot } from './survey.test.mjs';
import { describe } from './house.js';
const FLOOR = -1.4, house = { height: 2.5, openings: [{ type: 'door', rooms: [0], at: [[[0, 1.2], [0, 2.1]]] }], rooms: [{ name: 'kitchen', poly: [[0, 0], [4.4, 0], [4.4, 1.4], [3.8, 1.4], [3.8, 2.2], [5, 2.2], [5, 4], [0, 4]] }] };
function scan(s, at, n = 14, change = o => o) { for (let k = 0; k < n; k++) { const a = k * 2 * Math.PI / n, photo = shoot(at, { x: at.x + 2 * Math.sin(a), y: FLOOR + 0.9, z: at.z - 2 * Math.cos(a) }), seen = describe(photo, house, FLOOR); s.apply({ photo, seen: { ...seen, openings: seen.openings.map(o => change(o, k)) }, spots: {}, live: true, path: k, wanted: 'walk' }); } }
const ready = change => { const s = new Survey(FLOOR); s.live = true; s.square = s.squareStart = true; for (const at of [{ x: 1.8, z: 2 }, { x: 2.6, z: 0.9 }, { x: 2.8, z: 3.2 }]) scan(s, at, 14, change); assert.ok(s.active.outline()); return s; };
const at = (s, x, z) => s.active.corners.find(c => Math.hypot(c.x - x, c.z - z) < 0.35), len = (s, id) => { const a = s.active.corner(id), b = s.active.corner(a.next); return Math.hypot(a.x - b.x, a.z - b.z); };
test('a typed length holds when more pictures come, at either end, and Undo takes it back', () => {
  for (const end of ['start', 'end']) {
    const s = ready(), id = at(s, 5, 4).id, was = len(s, id), e = { size: { id, length: 5.4, end } }, stays = end === 'end' ? s.active.corner(id) : s.active.corner(s.active.corner(id).next), place = { x: stays.x, z: stays.z };
    s.decide(e); assert.equal(trouble(s, s.active, e, 8), null); assert.ok(Math.hypot(stays.x - place.x, stays.z - place.z) < 1e-9, 'the other end stays'); scan(s, { x: 2.2, z: 2.2 }); assert.ok(Math.abs(len(s, id) - 5.4) < 0.005, `${len(s, id)}`);
    const again = Survey.replay(s.record()); assert.ok(Math.abs(len(again, id) - 5.4) < 0.005); for (let i = 0; i < 15; i++) s.undo(); assert.ok(Math.abs(len(s, id) - was) < 1e-9);
  }
});
test('an angle that is set holds, also while right angles are on', () => {
  for (const turn of ['next', 'prev']) for (const deg of [80, 110]) {
    const s = ready(), id = at(s, 0, 4).id, e = { angle: { id, deg, turn } }; assert.ok(Math.abs(angleAt(s.active, s.active.corner(id)) - 90) < 0.5); s.decide(e); assert.equal(trouble(s, s.active, e, 8), null, `${turn} ${deg}`);
    scan(s, { x: 2.2, z: 2.2 }); assert.ok(Math.abs(angleAt(s.active, s.active.corner(id)) - deg) < 0.1); assert.ok(s.active.outline());
  }
});
test('an edit that cannot be says so', () => {
  const s = ready(), id = at(s, 3.8, 2.2).id, e = { size: { id, length: 9, end: 'start' } }; s.decide(e); assert.match(trouble(s, s.active, e, 8) || '', /cross|fit/);
});
test('moving a corner by hand lets go of the length that was typed there', () => {
  const s = ready(), id = at(s, 5, 4).id; s.decide({ size: { id, length: 5.4, end: 'end' } }); assert.equal(s.active.held.length, 1); s.decide({ move: { id, x: 5.2, z: 4.2 } }); assert.equal(s.active.held.length, 0);
});
test('a doorway without a door: most pictures decide, and the person decides over them', () => {
  const type = s => s.toResult().rooms[0].openings.map(o => o.type);
  assert.deepEqual(type(ready(o => ({ ...o, open: true }))), ['framed opening']); assert.deepEqual(type(ready((o, k) => ({ ...o, open: false }))), ['door']);
  const s = ready(); assert.deepEqual(type(s), ['door']); const { x, z } = s.active.openings[0].mid; s.decide({ retype: { x, z, type: 'framed opening' } }); scan(s, { x: 2.2, z: 2.2 }); assert.deepEqual(type(s), ['framed opening']); s.decide({ retype: { x, z, type: 'nothing' } }); assert.deepEqual(type(s), []); s.undo(); assert.deepEqual(type(s), ['framed opening']);
  const say = type => answer({ stop_reason: 'end_turn', content: [{ type: 'text', text: JSON.stringify({ corners: [], openings: [{ type, left: { x: 10, y: 10 }, right: { x: 50, y: 10 }, top: null, leads_to_room: true }] }) }] }, 100, 100).openings[0];
  assert.deepEqual([say('framed opening').type, say('framed opening').open, say('door').open, say('window').open], ['door', true, false, undefined]);
});
test('an opening of which only the top shows is kept, but not such a window', () => {
  const say = type => answer({ stop_reason: 'end_turn', content: [{ type: 'text', text: JSON.stringify({ corners: [], openings: [{ type, left: null, right: null, top: { x: 50, y: 20 }, leads_to_room: false }] }) }] }, 100, 100).openings.length;
  assert.deepEqual(['stairs down', 'framed opening', 'window'].map(say), [1, 1, 0]);
});

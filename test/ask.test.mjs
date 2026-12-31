import test from 'node:test';
import assert from 'node:assert/strict';
import * as sdk from '../claude/anthropic.js';
import { answer, explain, request, SCHEMA } from '../ask.js';

const known = { room: 'kitchen', corners: [{ id: 'C1', x: 0.5, floor: { x: 0.5, y: 0.75 } }, { id: 'C2', x: 0.25, floor: null }, { id: 'C3', x: 1.8, floor: null }] };
const good = { upside_down: false, room_name: 'kitchen', wall_color: '#ffffff', floor_color: null, openings: [{ type: 'door', left: { x: 9000, y: 1 }, right: null, leads_to_room: true }],
  corners: [{ id: 'C1', floor: { x: 392, y: 1302 }, ceiling: null, edge: 'floor', wall_left: null, wall_right: { x: 784, y: 868 } }, { id: null, floor: null, ceiling: null, edge: 'floor', wall_left: null, wall_right: null }] };
const reply = (stop_reason, body) => ({ stop_reason, content: [{ type: 'thinking', thinking: '' }, { type: 'text', text: body }] });

test('the request names known corners in pixels and allows a fallback only where one exists', () => {
  const r = request({ model: 'claude-opus-5-6', image: 'AAAA', width: 784, height: 1736, known });
  assert.match(r.messages[0].content[1].text, /C1: expected near x 392, y 1302/);
  assert.match(r.messages[0].content[1].text, /C2: its upright line is expected near x 196/);
  assert.doesNotMatch(r.messages[0].content[1].text, /C3/);
  assert.equal(r.fallbacks, 'default');
  assert.equal(request({ model: 'claude-haiku-5-5', image: 'AAAA', width: 784, height: 1736, known }).fallbacks, undefined);
});
test('every object in the schema is strict', () => {
  const walk = s => { if (s?.type === 'object') { assert.equal(s.additionalProperties, false); assert.deepEqual(s.required, Object.keys(s.properties)); } if (s && typeof s === 'object') Object.values(s).forEach(walk); };
  walk(SCHEMA);
});
test('pixels become fractions, and places outside the picture are dropped', () => {
  const a = answer(reply('end_turn', JSON.stringify(good)), 784, 1736);
  assert.deepEqual(a.corners.map(c => [c.floor, c.wall_right]), [[{ x: 0.5, y: 0.75 }, { x: 1, y: 0.5 }]]);
  assert.deepEqual(a.openings, []);
});
test('unusable answers and failures say what to do', () => {
  for (const [stop, fix] of [['refusal', 'retake'], ['max_tokens', 'resend'], ['schema_enforcement_failed', 'resend']]) assert.throws(() => answer(reply(stop, '{'), 1, 1), e => e.fix === fix);
  assert.throws(() => answer(reply('end_turn', '{'), 1, 1), e => e.fix === 'resend');
  const http = (status, message) => explain(sdk.APIError.generate(status, { error: { message } }, message, new Headers()), sdk);
  assert.match(http(401, 'x').message, /did not accept the key/);
  assert.match(http(400, 'Your credit balance is too low').message, /out of credit/);
  assert.match(http(429, 'x').message, /Wait a minute/);
  assert.match(http(529, 'x').message, /problem \(529\)/);
  assert.match(explain(new sdk.APIConnectionError({}), sdk).message, /connection/);
});

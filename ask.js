// Asks Claude what is in one picture. Pictures go straight from the phone to Anthropic, with the person's own key.

export const MODELS = {
  'claude-opus-5-6': { name: 'Opus 5.6 (most careful)', input: 4, output: 20 },
  'claude-haiku-5-5': { name: 'Haiku 5.5 (cheapest)', input: 0.1, output: 0.5 },
};
const KEY = 'room-scan-claude-key', MODEL = 'room-scan-claude-model';
const read = k => { try { return localStorage.getItem(k); } catch { return null; } };
const write = (k, v) => { try { if (v) localStorage.setItem(k, v); else localStorage.removeItem(k); return true; } catch { return false; } };
const SQUARE = 'room-scan-square';
export const saved = { get key() { return read(KEY) || ''; }, set key(v) { write(KEY, v.trim()); }, get model() { return MODELS[read(MODEL)] ? read(MODEL) : 'claude-opus-5-6'; }, set model(v) { write(MODEL, v); },
  get square() { return read(SQUARE) === 'on'; }, set square(v) { write(SQUARE, v ? 'on' : ''); } };

const object = properties => ({ type: 'object', properties, required: Object.keys(properties), additionalProperties: false });
const maybe = (schema, description) => ({ anyOf: [schema, { type: 'null' }], description });
const point = object({ x: { type: 'integer' }, y: { type: 'integer' } });
export const SCHEMA = object({
  upside_down: { type: 'boolean', description: 'True when the floor is at the top of the picture.' },
  room_name: { type: 'string', description: 'A plain name such as kitchen, or an empty string when unclear.' },
  corners: { type: 'array', items: object({
    id: maybe({ type: 'string' }, 'The id of the known corner this is, or null for a new one.'),
    floor: maybe(point, 'Where the two walls meet the floor.'),
    ceiling: maybe(point, 'Where the two walls meet the ceiling.'),
    edge: { type: 'string', enum: ['floor', 'ceiling'], description: 'Which edge wall_left and wall_right are on.' },
    wall_left: maybe(point, 'A second point on the edge of the wall to the left of this corner.'),
    wall_right: maybe(point, 'A second point on the edge of the wall to the right of this corner.'),
    right_side: { type: 'string', enum: ['wall', 'stairs', 'stairs down', 'wide opening', 'railing', 'unclear'], description: 'What the side of the room to the right of this corner is.' },
    line: maybe(point, 'Only when floor and ceiling are both null: a place on its upright line that you can see clearly, as low as possible.'),
  }) },
  edges: { type: 'array', items: object({ on: { type: 'string', enum: ['floor', 'ceiling'] }, start: point, end: point }), description: 'Long straight pieces where one wall meets the floor or the ceiling, at most 4.' },
  openings: { type: 'array', items: object({
    type: { type: 'string', enum: ['door', 'framed opening', 'wide opening', 'window', 'stairs', 'stairs down'] },
    left: maybe(point, 'Left side, or null when cut off or hidden.'),
    right: maybe(point, 'Right side, or null when cut off or hidden.'),
    top: maybe(point, 'A point on its top edge, straight above the middle. For stairs and wide openings: where the wall or trim above the way through begins. Null when it is open up to the ceiling, or when out of view.'),
    leads_to_room: { type: 'boolean' },
  }) },
  wall_color: maybe({ type: 'string' }, 'Hex color such as #e8e0d0.'),
  floor_color: maybe({ type: 'string' }, 'Hex color such as #8a6040.'),
});

/** The questions for one picture of one corner. */
const SIDE = { type: 'string', enum: ['wall', 'stairs', 'stairs down', 'wide opening', 'railing', 'unclear'] }, { corners, edges, ...REST } = SCHEMA.properties;
// A schema may only hold so many places that can be null, so a traced room, which has its corners and its floor, goes without these.
const { line, ...PLAIN } = corners.items.properties;
export const CORNER = object({ ...REST, corner: maybe(object({
  floor: maybe(point, 'Where its upright line meets the floor. Null when furniture hides that place or it is outside the picture.'),
  ceiling: maybe(point, 'Where its upright line meets the ceiling. Null when out of view.'),
  line: maybe(point, 'Any place on its upright line that you can see clearly, as low as possible.'),
  left_side: { ...SIDE, description: 'What the side of the room to the left of this corner is.' },
  right_side: { ...SIDE, description: 'What the side of the room to the right of this corner is.' },
}), 'The corner the person pointed at, or null when there is none near the middle of the picture.') });
const ONE = `

This time the person goes around the room and pictures one corner at a time, sometimes from several places.
- Report only the corner they pointed at, in corner. They aimed the middle of the picture at it, so it is normally the one closest to the middle. A corner listed as known is one they already have. Do not report that one, unless it is clearly what they aimed at.
- Never work out floor from where furniture stands. Use null and give line instead: the same corner from another place then settles where it is.`;

/** The questions when the person tapped a corner during a walkthrough: everything, and that corner. */
export const TAPPED = object({ ...SCHEMA.properties, corner: CORNER.properties.corner });
const TAP = `

This time the person tapped the picture to point out a corner of the room that is hard to see. They stand in the room, so take it that there is one.
- Find the upright line where two walls meet nearest to the tap, and report it in corner. The tap is only roughly right, by up to about an eighth of the picture's width.
- Kitchen cabinets, counters, shelves or furniture may hide its floor and its ceiling. Then use null for those, and give line: a place on the upright line that you can see, such as between a counter and the cabinets above it. When things cover all of it, work out line from where the two wall surfaces would meet.
- The front corner of a cabinet or counter is not the corner. Follow the walls behind it.
- Never work out floor or ceiling from where cabinets or furniture stand.
- Report all other corners in corners as usual, but not this one again.`;

/** The extra questions for a room that is already traced. */
export const DETAILS = object({ ...REST, corners: { type: 'array', items: object(PLAIN) },
  fixtures: { type: 'array', items: object({ type: { type: 'string', enum: ['outlet', 'light switch', 'thermostat', 'vent', 'network jack'] }, at: point }) },
  half_walls: { type: 'array', items: object({
    left: maybe(point, 'Where its left end meets the floor.'),
    right: maybe(point, 'Where its right end meets the floor.'),
    top: maybe(point, 'Its top edge, straight above the left end.'),
  }) },
  ceiling_lines: { type: 'array', items: object({ start: maybe(point, 'One end, where it meets a wall.'), end: maybe(point, 'The other end, where it meets a wall.') }) },
});
const MORE = `

This room is already traced, so its details matter most.
- fixtures are power outlets, light switches, thermostats, air vents and network or cable jacks on the walls. Give the middle of the cover plate. Report plates side by side in one frame once. Leave out anything you are not sure about, and do not report furniture, lamps, cords or pictures.
- half_walls are low walls that stop well below the ceiling and stand in the room or stick out from a wall. Use null for an end out of view. Do not report counters, cabinets, railings or furniture. A low outer wall under a slanted ceiling is not one: report its corners instead, with ceiling where the walls meet the slanted ceiling.
- ceiling_lines are the straight lines where two flat parts of the ceiling meet at an angle, such as the ridge of a slanted ceiling. Give both ends, where the line meets the walls, or null for an end out of view. Do not report beams, crown molding or the edges between walls and ceiling.`;

const SYSTEM = `You help build an empty 3D outline of a home from phone pictures. For each picture, report where the walls meet. The app knows exactly where the phone was, so each point you give is turned into a real position. A wrong point bends a wall, so leave out what you cannot place well.

Coordinates are pixels from the top left of the picture.

Corners
- A corner is an upright line where two walls of this room meet. It can point inward or outward, as at the end of a wall or around a boxed-in pipe or chimney. When several small corners are close together, report each one.
- Not every side of a room is a wall. A side can also be the bottom step of stairs, a railing, or a wide opening where the room runs on into another area with no wall between. The place where a wall meets such a side, or where the side ends, is a corner too.
- Stairs going up: this room ends at the front of the bottom step. Its corners are the two ends of that step, where its front meets the floor, and wall_left or wall_right runs along the bottom of its front. Leave out all corners and walls above, beside and behind the steps. Stairs going down: this room ends at the edge of the floor, where the first step drops away. Its corners are the two ends of that edge.
- Stairs come as two types. Use stairs only when the steps rise from this floor, and stairs down when they drop below it. When you look down on the tops of the steps and they get lower as they go away from this floor, it is stairs down.
- right_side says what is to the right of the corner, seen from inside this room: wall, stairs, stairs down, wide opening or railing. A wall with a door, window or opening in the middle of it is still a wall. Use unclear when you cannot tell.
- Door and window frames, cabinets, counters, furniture, curtains, beams and changes of paint color are not corners. Look past furniture to the real walls.
- floor is where that line meets the floor itself, not the top of a baseboard. ceiling is where it meets the ceiling itself.
- Always give ceiling when the place where the walls meet the ceiling is in the picture. It settles where the corner is, also when a couch, bed or cabinet hides the floor.
- When furniture hides the floor point, use null for floor. Only when its ceiling point and its upright line are out of sight too, and the wall edges on both sides show where the floor point must be, give that point. Use null when a point is outside the picture.
- When furniture or the edge of the picture hides both its floor and its ceiling point, but you can clearly see part of the upright line where the two walls meet, still report the corner, with null for both and a point on that line in line. Then also report in edges the parts of the floor edge that you can see on both sides of it, even short ones: where those two cross settles where the corner is. Otherwise the same line seen from another place does. Leave the corner out when you cannot see that line either.
- wall_left and wall_right show which way each wall runs. Give a point where that wall meets the floor, as far from the corner as the wall runs straight and stays in the picture. If the floor edge cannot be seen on either side, use the ceiling edge for both and set edge to ceiling. Use null for a wall that faces away from the camera, is hidden or is outside the picture.
- Report only this room. Leave out corners seen through a doorway.
- edges are places where one wall meets the floor or the ceiling, also when no corner of that wall is in the picture. Give two points on the same straight edge, as far apart as you can see it, exactly where the wall or its baseboard touches the floor, or where the wall touches the ceiling. Report only edges that you can see, never where one must run behind furniture, and not the bottom of cabinets, doors or stairs.

Openings
- Report doors, doorways, wide openings to other rooms, windows and stairs. Report each one once. Use door only when you can see the door itself, open or closed, or its hinges. A doorway with trim around it and no door in it is a framed opening. Where stairs begin right behind a doorway, report only the stairs, with the top of that doorway as their top. Do not report cabinet doors, appliances, mirrors, pictures or screens.
- For a door or opening, left and right are where its two sides meet the floor. For a window, they are its lower corners. For stairs, they are the two ends of the lowest step you can see, where it meets the floor. For stairs down, they are the two ends of the edge of this floor where the steps begin. Give points only for the opening itself, not its trim. When only its upper part shows, still report it, with its top.
- leads_to_room is true for another room, a hallway or a walk-in closet. It is false for windows, stairs of both types, shallow closets and doors that go outside. A closed inside door usually leads to a room.

Colors are the main wall color and the main floor color as they would look in plain daylight, without shadows or tint from lamps.`;

/** The request for one picture. known is from Survey.known, and width and height are the picture's size in pixels. */
export function request({ model, image, width, height, known, details = false, one = false, tap = null }) {
  const list = known.corners.filter(c => c.floor || c.x > 0 && c.x < 1).map(c => c.floor ? `${c.id}: expected near x ${Math.round(c.floor.x * width)}, y ${Math.round(c.floor.y * height)}` : `${c.id}: its upright line is expected near x ${Math.round(c.x * width)}, with its floor point outside the picture`);
  const text = [`This picture is ${width} by ${height} pixels.`, known.room ? `The room so far is called ${known.room}.` : '',
    list.length ? `Corners already known, with where they should be. Expected places can be off by a few percent. Reuse the id when you see the same corner, and report where you actually see it:\n${list.join('\n')}` : 'No known corner is expected in this picture.',
    tap ? `The person tapped at x ${Math.round(tap.x * width)}, y ${Math.round(tap.y * height)}.` : ''].filter(Boolean).join('\n');
  const body = { model, max_tokens: 12000, system: details ? SYSTEM + MORE : one ? SYSTEM + ONE : tap ? SYSTEM + TAP : SYSTEM, output_config: { effort: 'medium', format: { type: 'json_schema', schema: details ? DETAILS : one ? CORNER : tap ? TAPPED : SCHEMA } },
    messages: [{ role: 'user', content: [{ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: image } }, { type: 'text', text }] }] };
  // If a safety filter stops the first model by mistake, another one answers instead.
  return model.startsWith('claude-opus') ? { ...body, betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' } : body;
}

export class AskError extends Error { constructor(message, fix) { super(message); this.fix = fix; } }

/** Claude's answer with every place from 0 to 1 instead of pixels. Throws AskError when it cannot be used. */
export function answer(message, width, height) {
  if (message.stop_reason === 'refusal') throw new AskError('Claude would not describe that picture. Take it again from a slightly different spot.', 'retake');
  if (message.stop_reason !== 'end_turn') throw new AskError('Claude’s answer was cut short. Send the picture again.', 'resend');
  let a;
  try { a = JSON.parse(message.content.filter(b => b.type === 'text').map(b => b.text).join('')); } catch { throw new AskError('Claude’s answer could not be read. Send the picture again.', 'resend'); }
  const at = p => p && p.x >= 0 && p.x <= width && p.y >= 0 && p.y <= height ? { x: p.x / width, y: p.y / height } : null;
  const c = a.corner && { ...a.corner, floor: at(a.corner.floor), ceiling: at(a.corner.ceiling), line: at(a.corner.line) };
  return { ...a, corner: c && (c.floor || c.ceiling || c.line) ? c : null, corners: (a.corners || []).map(c => ({ ...c, floor: at(c.floor), ceiling: at(c.ceiling), wall_left: at(c.wall_left), wall_right: at(c.wall_right) })).filter(c => c.floor || c.ceiling),
    lines: (a.corners || []).filter(c => !at(c.floor) && !at(c.ceiling) && at(c.line)).map(c => ({ line: at(c.line), right_side: c.right_side })), edges: (a.edges || []).map(e => ({ on: e.on, start: at(e.start), end: at(e.end) })).filter(e => e.start && e.end),
    openings: a.openings.map(o => ({ ...o, ...(o.type === 'framed opening' ? { type: 'door', open: true } : o.type === 'door' ? { open: false } : {}), left: at(o.left), right: at(o.right), top: at(o.top) })).filter(o => o.left || o.right || o.top && o.type !== 'window'),
    fixtures: (a.fixtures || []).map(f => ({ ...f, at: at(f.at) })).filter(f => f.at), half_walls: (a.half_walls || []).map(w => ({ left: at(w.left), right: at(w.right), top: at(w.top) })).filter(w => w.left || w.right),
    ceiling_lines: (a.ceiling_lines || []).map(l => ({ start: at(l.start), end: at(l.end) })).filter(l => l.start || l.end) };
}

/** Says in plain words what went wrong and what to do. */
export function explain(e, sdk) {
  if (e instanceof AskError) return e;
  if (e instanceof sdk.AuthenticationError) return new AskError('Anthropic did not accept the key. Finish, then check it on the first page.', 'key');
  if (e instanceof sdk.PermissionDeniedError || e instanceof sdk.NotFoundError) return new AskError('This key is not allowed to use the chosen model. Finish, then try the other model.', 'key');
  if (e instanceof sdk.BadRequestError && /credit|billing/i.test(e.message)) return new AskError('The Anthropic account is out of credit. Add some, then send the picture again.', 'resend');
  if (e instanceof sdk.BadRequestError && /retention/i.test(e.message)) return new AskError('This account’s data settings do not allow the chosen model. Finish, then try the other model.', 'key');
  if (e instanceof sdk.RateLimitError) return new AskError('Too many pictures in a short time. Wait a minute, then send it again.', 'resend');
  if (e instanceof sdk.APIConnectionError) return new AskError('The picture did not get through. Check the connection, then send it again.', 'resend');
  if (e instanceof sdk.APIError) return new AskError(`Anthropic had a problem (${e.status || 'unknown'}). Send the picture again.`, 'resend');
  return new AskError(`Something went wrong: ${e.message}`, 'resend');
}

export class Claude {
  constructor(key, model) { this.key = key; this.model = model; this.cost = 0; this.ms = []; }
  /** Switches to another key. */
  use(key) { this.key = key; this.client = null; }
  /** The library is only downloaded when this mode is used. */
  load() { return this.loading ||= import('./claude/anthropic.js?v=53').catch(e => { this.loading = null; throw e; }); }
  async describe(picture, signal) {
    const sdk = await this.load().catch(() => { throw new AskError('Claude’s connection code did not load. Check the connection, then send the picture again.', 'resend'); });
    this.client ||= new sdk.default({ apiKey: this.key, dangerouslyAllowBrowser: true, timeout: 90000, maxRetries: 2 });
    const started = performance.now();
    try {
      const m = await this.client.beta.messages.create(request({ ...picture, model: this.model }), { signal }), price = MODELS[this.model];
      this.cost += (m.usage.input_tokens * price.input + m.usage.output_tokens * price.output) / 1e6;
      this.ms.push(Math.round(performance.now() - started));
      return answer(m, picture.width, picture.height);
    } catch (e) { if (signal?.aborted) throw e; throw explain(e, sdk); }
  }
}

// Changes to the finished walls that the person types or taps: walls on one line, the angle at a corner and the length of a wall. No browser dependencies.
const far = (a, b) => Math.hypot(a.x - b.x, a.z - b.z), bearing = (a, b) => Math.atan2(b.x - a.x, -(b.z - a.z)), TURN = 2 * Math.PI;

/** The angle at a corner on the inside of the room, in degrees from 0 to 360, or null at a loose end. */
export function angleAt(room, c) {
  const a = c && room.prev(c), b = c && room.corner(c.next); if (!a || !b) return null;
  return ((bearing(c, a) - bearing(c, b)) % TURN + TURN) % TURN * 180 / Math.PI;
}
/** Whether no wall of a room crosses another one. */
export function whole(poly) {
  const t = (u, v, k) => (v.x - u.x) * (k.z - u.z) - (v.z - u.z) * (k.x - u.x);
  return poly.every((p, i) => poly.every((q, j) => { const r = poly[(i + 1) % poly.length], s = poly[(j + 1) % poly.length]; return p === q || r === q || s === p || !(t(p, r, q) * t(p, r, s) < 0 && t(q, s, p) * t(q, s, r) < 0); }));
}
/** Corners that an edit has set count as placed by hand. */
function settle(survey, room, list) {
  for (const c of list) Object.assign(c, { est: null, guessed: false, weight: 9, pinned: !!survey.live });
  for (const c of list) for (const k of [c, room.prev(c), room.corner(c.next)]) if (k) k.leftWay = k.rightWay = null;
}
/**
 * Sets the angle at a corner. One of its two walls turns around the corner: turn says whether that is the 'next' one, clockwise, or 'prev'.
 * The far end of that wall runs along the wall behind it, so only the one corner there moves.
 */
function setAngle(survey, room, { id, deg, turn }) {
  const c = room.corner(id), on = turn !== 'prev', n = c && (on ? room.corner(c.next) : room.prev(c)), m = c && (on ? room.prev(c) : room.corner(c.next)); if (!n || !m || n === m) return;
  const was = angleAt(room, c), w = bearing(c, m) + (on ? -1 : 1) * deg * Math.PI / 180, ux = Math.sin(w), uz = -Math.cos(w), f = on ? room.corner(n.next) : room.prev(n), l = far(c, n);
  if (Math.abs(was - deg) < 0.01) return;
  let to = null;
  if (f && f !== m && f !== c) {
    const k = far(n, f), vx = (f.x - n.x) / k, vz = (f.z - n.z) / k, cross = ux * vz - uz * vx;
    // Along the wall behind it, unless that wall would become much longer or turn around.
    if (Math.abs(cross) > 0.25) { const s = ((n.x - c.x) * vz - (n.z - c.z) * vx) / cross, p = { x: c.x + ux * s, z: c.z + uz * s }; if (s > 0.1 && s < 2.5 * l && (f.x - p.x) * vx + (f.z - p.z) * vz > 0.05) to = p; }
  }
  Object.assign(n, to || { x: c.x + ux * l, z: c.z + uz * l });
  settle(survey, room, [c, n]);
}
/** Sets the length of the wall that starts at a corner. Its start or its end moves, and the wall at that end moves along without turning. */
function setLength(survey, room, { id, length, end }) {
  const a = room.corner(id), b = a && room.corner(a.next); if (!b) return;
  const l = far(a, b), by = length - l, start = end === 'start', [p, q] = start ? [b, a] : [a, b], ux = (q.x - p.x) / l, uz = (q.z - p.z) / l, side = start ? room.prev(a) : b, other = side && (start ? side : room.corner(b.next));
  if (Math.abs(by) < 1e-5) return;
  if (side && other) {
    const [s, e] = start ? [side, a] : [b, other], k = far(s, e), lean = ux * (e.z - s.z) / k + uz * (s.x - e.x) / k;
    if (Math.abs(lean) > 0.35) { if (survey.slideWall(room, s, by * lean)) settle(survey, room, [a, b, other]); return; }
  }
  Object.assign(q, { x: q.x + ux * by, z: q.z + uz * by }); settle(survey, room, [a, b]);
}
/** Puts one wall on the line of another. */
function align(survey, room, { id, to }) {
  const by = survey.offLine(room, id, to); if (by === null || Math.abs(by) < 1e-6) return;
  if (!survey.flatten(room, id, by)) survey.shiftWall(room, { id, by });
}
const DO = { align, angle: setAngle, size: setLength };
/** Which corners an edit decides about. */
const about = (room, { kind, id, turn }) => { const c = room.corner(id); return c ? [id, ...(kind === 'angle' ? [turn === 'prev' ? room.prev(c)?.id : c.next] : [c.next])] : []; };
/** Carries an edit out, and keeps it, so that later pictures do not undo it. */
export function edit(survey, room, e) {
  for (const kind of Object.keys(DO)) if (e[kind]) {
    DO[kind](survey, room, e[kind]);
    // The person knows this room, so later pictures add no corners to it.
    if (survey.live && room.outline()) room.sure = true;
    room.held = [...room.held.filter(k => !(k.kind === kind && k.id === e[kind].id) && !(kind === 'align' && k.kind === kind && k.to === e.align.id)), { kind, ...e[kind] }];
  }
}
/** What was moved by hand since then no longer has to keep its line, angle or length. */
export function release(room, ids) { room.held = room.held.filter(k => !about(room, k).some(id => ids.includes(id))); }
/** Puts the edits back after later pictures moved something. */
export function hold(survey, room) {
  for (const { kind, ...k } of room.held) {
    if (kind === 'align') { const by = survey.offLine(room, k.id, k.to); if (by !== null && Math.abs(by) > 1e-4) survey.slideWall(room, room.corner(k.id), by); } else DO[kind](survey, room, k);
  }
}
/** What keeps an edit from being as asked, in words, or null when it is. */
export function trouble(survey, room, e, before) {
  const out = room.outline(); if (!out || !whole(out)) return 'That would make walls cross each other, so nothing changed.';
  if (e.align) { const by = survey.offLine(room, e.align.id, e.align.to); return by === null ? out.length < before ? null : 'Those two walls are not parallel, so they cannot be on one line.' : Math.abs(by) < 0.01 ? null : 'There is no room to move that wall.'; }
  if (e.angle) return Math.abs(angleAt(room, room.corner(e.angle.id)) - e.angle.deg) < 0.5 ? null : 'That angle does not fit here. Try the other wall.';
  const a = room.corner(e.size.id), b = a && room.corner(a.next); return b && Math.abs(far(a, b) - e.size.length) < 0.01 ? null : 'That length does not fit here. Try moving the other end.';
}

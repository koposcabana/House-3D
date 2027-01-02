// Builds a house from pictures. Each picture comes with the phone's exact position and a list of what Claude saw in
// it. This file turns those into rooms and picks the next place to stand. No browser dependencies.
import { direction, hitHorizontal, heightAtVertical, transform, squareUp, mainTurn } from './core.js?v=53';
import { fitDrawing, facing } from './drawing.js?v=53';
import { sight, crossing, uprights, floorFrom } from './views.js?v=53';
import { compare, moveBy, movePhoto } from './drift.js?v=53';
import { along, stairWall } from './parts.js?v=53';
import { edit, hold, release } from './edits.js?v=53';
import { SIDES, isStairs, isOpen, suggestions, topAt, moved, footprint } from './extras.js?v=53';

/** What to do when the person points out the next corner, after a side of this kind. */
export const markNext = side => `Where does ${SIDES[side].the} to the right of the yellow line end?`;
/** Up to how many degrees a wall may lean and still count as one that should be square. */
export const LEAN = 25;
const middle = (a, b) => ({ x: (a.x + b.x) / 2, z: (a.z + b.z) / 2 });
const DEG = 180 / Math.PI, far = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);
/** Compass direction from a to b: 0 is -z, growing clockwise seen from above, which is to the right. */
export const bearing = (a, b) => Math.atan2(b.x - a.x, a.z - b.z);
/** How far to turn right to get from one direction to another, 0 to 2 pi. */
const right = (from, to) => { const d = (to - from) % (2 * Math.PI); return d < 0 ? d + 2 * Math.PI : d; };
const wrap = a => Math.atan2(Math.sin(a), Math.cos(a));
const toward = (p, angle, d) => ({ x: p.x + Math.sin(angle) * d, z: p.z - Math.cos(angle) * d });

/** Where a point in the room falls in a picture, { x, y } from 0 to 1 from the top left, or null when behind it. */
export function inPicture(photo, p) {
  const q = transform(photo.view, p), w = -q.z, P = photo.projection;
  return w < 0.1 ? null : { x: ((P[0] * q.x + P[8] * q.z) / w + 1) / 2, y: (1 - (P[5] * q.y + P[9] * q.z) / w) / 2 };
}
/** Half of how wide a picture sees, as an angle. */
const halfWidth = photo => Math.atan(1 / photo.projection[0]);

function inside(p, poly) {
  let odd = false;
  poly.forEach((a, i) => { const b = poly[(i + 1) % poly.length]; if (a.z > p.z !== b.z > p.z && p.x < (b.x - a.x) * (p.z - a.z) / (b.z - a.z) + a.x) odd = !odd; });
  return odd;
}
const area = poly => poly.reduce((s, a, i) => { const b = poly[(i + 1) % poly.length]; return s + a.x * b.z - b.x * a.z; }, 0) / 2;

/** One room. A corner's next is the corner at the right end of the wall on its right, seen from inside. */
class Space {
  constructor(id) { this.id = id; this.name = ''; this.corners = []; this.heights = []; this.openings = []; this.fixed = []; this.extras = []; this.hints = []; this.partials = []; this.sightings = []; this.edges = []; this.looks = []; this.footprints = []; this.runs = []; this.tops = []; this.edgeTop = null; this.ends = []; this.hunch = []; this.fitted = false; this.measured = []; this.highs = []; this.parallax = null; this.used = []; this.sights = []; this.leadsTo = new Map(); this.wallColor = this.floorColor = null; this.skipped = new Set(); this.drawing = null; this.begun = false; this.sure = false; this.held = []; this.retyped = []; this.turned = this.looked = null; this.spare = []; }
  get height() { const h = this.heightSet ? [this.heights[0]] : [...this.heights].sort((a, b) => a - b); return h.length ? h[h.length >> 1] : this.parallax ?? this.edgeTop ?? NaN; }
  corner(id) { return this.corners.find(c => c.id === id); }
  prev(c) { return this.corners.find(k => k.next === c.id); }
  /** The corners in order once the walls join up all the way around, otherwise null. */
  outline() {
    for (const start of this.corners) {
      const seen = [start];
      for (let c = this.corner(start.next); c && !seen.includes(c); c = this.corner(c.next)) seen.push(c);
      if (seen.length >= 3 && seen.at(-1).next === start.id && Math.abs(area(seen)) > 0.5) return seen;
    }
    return null;
  }
  /** Whether the walls join up, with nothing in between that is only a guess. */
  get settled() { return !this.bridged && !this.corners.some(c => c.est === 'guess') && !!this.outline(); }
  walls() { return this.corners.flatMap(a => { const b = this.corner(a.next); return b ? [[a, b]] : []; }); }
}

/** What the person's word about a door or window is about: the wall above it, its size, or what it is. */
const topic = t => /header|size/.exec(t.type)?.[0] || 'type';
const middleOf = list => [...list].sort((a, b) => a - b)[list.length >> 1];
/**
 * The ceiling height from places on the ceiling that were seen from different spots, or null. Each of highs is { at, per, left, right }: seen from
 * there, a ceiling at height y is at the place at + per * y, and left and right are the directions of the walls. Only at the real height do two views meet.
 */
export function ceilingFrom(highs, floorY) {
  const found = [];
  highs.forEach((p, i) => highs.slice(i + 1).forEach(q => {
    const ax = q.at.x - p.at.x, az = q.at.z - p.at.z, dx = q.per.x - p.per.x, dz = q.per.z - p.per.z, l = dx * dx + dz * dz, same = ['left', 'right'].filter(k => p[k] != null && q[k] != null);
    // The same corner, seen from far enough apart.
    if (l < 0.12 || !same.length || same.some(k => Math.abs(wrap(p[k] - q[k])) > 0.2)) return;
    const y = -(ax * dx + az * dz) / l, h = y - floorY;
    if (h > 2 && h < 4.5 && Math.hypot(ax + dx * y, az + dz * y) < 0.12) found.push(h);
  }));
  const near = h => found.filter(k => Math.abs(k - h) < 0.1), best = found.map(near).sort((a, b) => b.length - a.length)[0];
  return best?.length > 1 ? middleOf(best) : null;
}

export class Survey {
  constructor(floorY) { this.floorY = floorY; this.log = []; this.ceilings = new Map(); this.reset(); }
  /**
   * Starts from a room that is already traced, to add doors, windows and stairs. trace is { floorY, height, corners,
   * eyes }, with corners as [x, z] in order around the room and eyes as places the phone has been.
   */
  static fromTrace(trace) { const s = new Survey(trace.floorY); s.trace = trace; s.reset(); return s; }
  reset() {
    this.start();
    if (!this.trace) return;
    const { corners, height, eyes } = this.trace, n = corners.length, r = this.active, way = area(corners.map(([x, z]) => ({ x, z }))) > 0 ? 1 : n - 1;
    r.heights = [height]; this.count = n;
    // Each corner also remembers which traced wall starts there.
    r.corners = corners.map(([x, z], i) => ({ id: `C${i + 1}`, x, z, weight: 9, next: `C${(i + way) % n + 1}`, wall: way === 1 ? i : (i + n - 1) % n, left: true, right: true, leftWay: null, rightWay: null, leftEye: null, rightEye: null, eyes: [...eyes] }));
    const { sides, openings = [], look = {} } = this.trace;
    Object.assign(r, look); r.fixed = openings.map(o => ({ ...structuredClone(o), id: `D${++this.count}` }));
    if (sides) for (const c of r.corners) Object.assign(c, { side: sides[c.wall], sideSet: true, picked: true });
    this.placeOpenings(r);
  }
  start() { this.square = this.trace?.square ?? this.squareStart ?? false; this.rooms = [new Space(1)]; this.active = this.rooms[0]; this.photos = []; this.count = 0; this.shifted = 0; this.tries = new Map(); }

  /**
   * Adds a picture. photo is { camera, matrix, view, projection } from the moment it was taken. seen is Claude's
   * answer with places from 0 to 1 from the top left. spots is where the on-phone model found { floor, ceiling } corners.
   */
  addPhoto(photo, seen, spots = {}) { const p = this.plan(photo.camera, photo); this.apply({ photo, seen, spots, through: p.kind === 'door', wanted: p.kind + (p.door || p.corner || '') }); }
  /** The person's own decisions: { mark: { x, z, eye }, from: id or null, side }, where eye is where the phone was and side is what lies between, { kind: { id, type } } for what the side after a corner is, { markHeight: meters, real: the typed height or nothing }, { square: true or false },
   * { move: { id, x, z } }, { moveWall: { id, by } } with id where the wall starts and by in meters out of the room, { resize: { by, x, z } } to make everything by times as big around a place that stays, { sketch: a drawing for drawing.js, or null to take it away }, { begin: true } with a mark for the corner where the drawing starts, and rough when it was worked out from where the walls meet above furniture, or { begin: false } to go on without it, with looking as the way the person looked then and stood as where, { accept: true } when the dashed lines are right, { turned } when the person says how the drawing is turned in the house, { add: an item for extras.js }, { hints: [ids], yes }, { opening: { type, a, b, low, high } }, { join: [from, to] }, { align: { id, to } } to put one wall on the line of another, { angle: { id, deg, turn } } and { size: { id, length, end } }, see edits.js, { retype: { x, z, type } } for what a door or window at a place really is, or 'nothing', { skipWall: id }, { skipDoor: id }, { skipHeight: true }. */
  decide(what) { this.apply({ room: this.active.id, ...what }); }
  apply(entry) { this.log.push(entry); if (!this.hand && !this.trace && !entry.photo) entry.places ||= this.placesOf(entry); this.run(entry); this.settle(); if (!this.redoing) this.level(); }
  /** How high the ceiling is, or most likely is while this room has not shown it: a house mostly has one ceiling height. */
  tall(room) {
    if (!Number.isNaN(room.height)) return room.height;
    const others = this.rooms.filter(r => r !== room && r.height > 0).map(r => r.height);
    return this.ceilings.get(room.id) ?? (others.length ? middleOf(others) : 2.44);
  }
  /** When the ceiling turns out higher or lower than was assumed, the corners that were placed by it move. */
  level() {
    for (let i = 0; i < 3; i++) {
      const off = this.rooms.filter(r => { const own = r.height, want = Number.isNaN(own) ? middleOf(this.rooms.filter(k => k.height > 0).map(k => k.height)) ?? this.ceilings.get(r.id) : own; return want && r.used.some(h => Math.abs(h - want) > 0.03) && this.ceilings.set(r.id, want); });
      if (!off.length || this.redoing) return;
      this.restore(this.log);
    }
  }
  /** Where the corners are that a decision names, so that it still finds them when the pictures before it move. */
  placesOf(e) {
    const ids = [e.align?.id, e.align?.to, e.angle?.id, e.size?.id, e.from, e.kind?.id, e.move?.id, e.moveWall?.id, ...(e.join || []), e.skipWall].filter(Boolean);
    return ids.flatMap(id => { const c = this.rooms.map(r => r.corner(id)).find(Boolean); return c ? [{ id, x: c.x, z: c.z }] : []; });
  }
  /** Whether what a picture shows is where it should be. See drift.js. */
  check(photo, seen, spots = {}, lately = []) {
    const r = this.active, heights = [...r.heights], found = this.place(photo, r, seen.corners || [], spots);
    r.heights = heights;
    // Places that rest on an assumed ceiling height say little about drift.
    const sure = Number.isNaN(r.height) ? found.filter(f => f.tall === null) : found, known = this.rooms.flatMap(k => k.corners.filter(c => !c.guessed || c.guessed !== 'told' && !Number.isNaN(k.height))), missing = c => { const q = inPicture(photo, { x: c.x, y: this.floorY, z: c.z }); return !!q && q.x > 0.08 && q.x < 0.92 && q.y > 0.05 && q.y < 0.95 && !found.some(f => far(f, c) < 0.12); };
    const now = sure.map(({ x, z, leftWay, rightWay, eye }) => ({ x, z, leftWay: leftWay?.angle ?? null, rightWay: rightWay?.angle ?? null, eye })), all = [...lately.filter(k => !now.some(f => far(f, k) < 0.4)), ...now];
    return { ...compare(all, known, photo.camera, now, missing), seen: now };
  }
  /** Compares everything that was seen on one turn on the spot with the whole house. The lines may be far off, but a turn sees most of a room. */
  checkTurn(seen, eye) {
    const one = [];
    // The same corner in two pictures counts once.
    for (const c of seen) { const k = one.find(o => far(o, c) < 0.35); if (k) { k.n++; k.x += (c.x - k.x) / k.n; k.z += (c.z - k.z) / k.n; k.leftWay ??= c.leftWay; k.rightWay ??= c.rightWay; } else one.push({ ...c, n: 1 }); }
    const to = compare(one, this.rooms.flatMap(k => k.corners.filter(c => !c.est)), eye, one, () => false, { most: 4, widest: 80 * Math.PI / 180 });
    return { ...to, seen: one.length, sure: to.count >= 3 || to.count === 2 && one.length < 4 };
  }
  /** The same for corners that the on-phone model found, which are places in the picture. */
  glance(photo, spots, lately = []) {
    const found = spots.flatMap(p => { const q = hitHorizontal({ origin: photo.camera, dir: direction(photo.matrix, photo.projection, p.x, p.y) }, this.floorY, 5); return q ? [{ x: q.x, z: q.z, eye: photo.camera }] : []; });
    return { ...compare([...lately.filter(k => !found.some(f => far(f, k) < 0.4)), ...found], this.rooms.flatMap(k => k.corners.filter(c => !c.est)), photo.camera, found), seen: found };
  }
  /** Moves each picture and decision by what how says for it, and works everything out again. how may return null to leave one as it is. */
  correct(how) {
    this.restore(this.log.map(e => {
      const m = how(e);
      if (!m) return e;
      if (e.photo) return { ...e, photo: movePhoto(m, e.photo) };
      const at = p => p && moveBy(m, p), k = { ...e, places: e.places?.map(at) };
      if (e.mark) k.mark = { ...at(e.mark), eye: at(e.mark.eye) };
      if (e.move) k.move = at(e.move);
      if (e.retype) k.retype = at(e.retype);
      if (e.resize) k.resize = at(e.resize);
      if (e.opening) k.opening = { ...e.opening, a: at(e.opening.a), b: at(e.opening.b) };
      return k;
    }));
  }
  /** What refloor goes back to. */
  get footing() { return { floorY: this.floorY, log: this.log, ceilings: new Map(this.ceilings) }; }
  /**
   * Puts the floor at another height and works everything out again, starting from what footing gave before. Pictures keep their lines of sight, so what was
   * seen on the floor lands closer or farther away. So does what the person pointed at from a known place. Places that did not rest on the floor stay.
   */
  refloor(y, { floorY, log, ceilings } = this.footing) {
    let eye = null; const first = log.find(e => e.photo)?.photo.camera || log.find(e => e.mark?.eye)?.mark.eye || null, by = k => (k.y - y) / (k.y - floorY), at = (p, k) => p && k ? { ...p, x: k.x + (p.x - k.x) * by(k), z: k.z + (p.z - k.z) * by(k) } : p;
    const steps = y === floorY ? log : log.map(e => {
      if (e.photo) { eye = e.photo.camera; return e; }
      const k = e.mark?.eye || e.move?.eye || eye || first; if (!k || k.y - floorY < 0.3 || k.y - y < 0.3) return e;
      const to = { ...e, places: e.places?.map(p => at(p, k)) }; for (const n of ['move', 'anchor', 'retype', 'resize']) if (e[n]) to[n] = at(e[n], k);
      if (e.mark && !e.rough) to.mark = at(e.mark, k);
      if (e.markHeight && !e.real) to.markHeight = e.markHeight * by(k);
      if (e.looks) to.looks = e.looks.map(l => l.height ? { ...l, height: l.height * by(k) } : l);
      if (e.opening) to.opening = { ...e.opening, a: at(e.opening.a, k), b: at(e.opening.b, k) };
      return to;
    });
    this.floorY = y; this.ceilings = new Map([...ceilings].map(([id, h]) => [id, h + floorY - y])); this.restore(steps); this.level();
  }
  /** Works everything out again from a list of steps. */
  restore(log) {
    const outer = this.redoing; this.redoing = true;
    this.log = []; this.reset();
    for (const e of log) {
      // Corners can have other names now, so each one is looked up by its place.
      const name = id => { const p = e.places?.find(k => k.id === id), c = p && this.rooms.flatMap(r => r.corners).map(c => ({ c, d: far(c, p) })).sort((a, b) => a.d - b.d)[0]; return c?.d < 0.6 ? c.c.id : id; };
      const k = e.photo || !e.places?.length ? e : { ...e, ...(e.from ? { from: name(e.from) } : {}), ...Object.fromEntries(['kind', 'move', 'moveWall', 'angle', 'size'].filter(n => e[n]).map(n => [n, { ...e[n], id: name(e[n].id) }])), ...(e.join ? { join: e.join.map(name) } : {}), ...(e.skipWall ? { skipWall: name(e.skipWall) } : {}), ...(e.align ? { align: { id: name(e.align.id), to: name(e.align.to) } } : {}), places: undefined };
      this.apply(k);
    }
    this.redoing = outer;
  }
  /** Takes back the last picture or decision by working everything out again without it. */
  undo() { const log = this.log, last = log.pop(); this.log = []; this.redoing = true; this.reset(); for (const e of log) this.apply(e); this.redoing = false; this.level(); return last; }

  run(e) {
    if (!e.photo) {
      const r = this.rooms.find(k => k.id === e.room) || this.active;
      if (e.sketch !== undefined) { this.unfit(r); r.drawing = e.sketch && structuredClone(e.sketch); r.begun = r.sure = false; r.turned = r.looked = null; for (const c of r.corners) { delete c.drawn; if (c.anchor && r.drawing) { c.drawn = r.drawing.start || 0; r.begun = true; } } }
      if (e.begin === false) { r.begun = true; r.looked = e.looking ?? null; r.stood = e.stood || null; } // Goes on without the first corner.
      // The drawing stays, and its first corner is placed again. One that only the person saw goes.
      if (e.rebegin) { this.unfit(r); r.begun = r.sure = false; r.turned = r.looked = r.stood = null; for (const c of r.corners.filter(c => c.anchor)) { delete c.anchor; delete c.drawn; if (c.begun && !c.leftEye && !c.rightEye && c.eyes.length < 2 && !c.next && !r.prev(c)) r.corners = r.corners.filter(k => k !== c); } }
      // The first corner of the drawing is one that is there already.
      if (e.anchor && r.drawing) { this.unfit(r); const c = r.corners.filter(c => !c.est && far(c, e.anchor) < 0.6).sort((a, b) => far(a, e.anchor) - far(b, e.anchor))[0]; if (c) { for (const k of r.corners) { delete k.anchor; delete k.drawn; } c.anchor = r.begun = true; c.drawn = r.drawing.start || 0; } }
      if (e.turned !== undefined) { r.turned = e.turned; r.exact = !!e.exact; }
      // What is pointed out adds to what was seen, and the drawing is fitted again afterward.
      if (e.mark || e.join) this.unfit(r);
      if (e.mark) { const c = e.rough ? this.roughly(r, e.mark) : this.mark(r, e.mark, r.corner(e.from), e.side, !!e.picked); if (e.begin && r.drawing) { if (e.mark.leftWay != null && c.leftWay === null && c.rightWay === null) Object.assign(c, { leftWay: e.mark.leftWay, rightWay: e.mark.rightWay, leftSure: 0.1, rightSure: 0.1 }); c.anchor = c.begun = r.begun = true; c.drawn = r.drawing.start || 0; } if (e.after && !c.side) c.side = e.after; }
      // What pictures of this one corner also showed.
      for (const k of e.looks || []) {
        r.name ||= k.name; r.wallColor = k.wallColor || r.wallColor; r.floorColor = k.floorColor || r.floorColor;
        if (k.height) r.measured.push(k.height);
        for (const o of k.openings) r.sightings.push({ ...structuredClone(o), id: `D${++this.count}`, leads: false });
      }
      if (e.kind && r.corner(e.kind.id)?.drawn !== undefined) (r.drawing.picked ||= {})[r.corner(e.kind.id).drawn] = e.kind.type;
      if (e.kind) Object.assign(r.corner(e.kind.id) || {}, { side: e.kind.type, sideSet: true, picked: true, keepWall: e.kind.type === 'wall' });
      if (e.accept) { this.accept(r); if (this.live) this.fitSquare(); }
      if (e.markHeight) { r.heights = [e.markHeight]; r.heightSet = !!this.live; r.realHeight = e.real ?? null; }
      if (e.square !== undefined) this.square = e.square;
      if (e.square || e.looks?.length || e.mark || e.join) this.fitSquare();
      if (e.opening) r.fixed.push({ ...structuredClone(e.opening), id: `D${++this.count}` });
      if (e.add) r.extras.push(structuredClone(e.add));
      for (const h of r.hints) if (e.hints?.includes(h.id)) { h.answer = e.yes; if (e.yes) r.extras.push(structuredClone(h.item)); }
      if (e.move) this.shift(r, e.move);
      if (e.move) release(r, [e.move.id]);
      if (e.moveWall) release(r, [e.moveWall.id, r.corner(e.moveWall.id)?.next]);
      if (e.moveWall) this.shiftWall(r, e.moveWall);
      edit(this, r, e);
      if (e.retype) r.retyped = [...r.retyped.filter(k => far(k, e.retype) > 0.3 || topic(k) !== topic(e.retype)), e.retype];
      if (e.resize) this.resize(e.resize);
      if (e.join) { const c = r.corner(e.join[0]); c.next = e.join[1]; if (e.side) Object.assign(c, { side: e.side, sideSet: true, picked: !!e.picked }); }
      if (e.skipWall) r.skipped.add(e.skipWall);
      if (e.skipHeight) r.heights.push(2.44);
      if (e.skipDoor) for (const k of this.rooms) if (k.openings.some(o => o.id === e.skipDoor)) k.leadsTo.set(e.skipDoor, 'skipped');
      if (this.hand) this.clockwise(r);
      for (const k of this.rooms) if ((k.drawing || k.bridged || this.live) && !(e.kind || e.skipWall || e.skipHeight || e.skipDoor || e.hints || e.add)) this.fit(k);
      if (e.sketch !== undefined) this.fitSquare();
      for (const k of this.rooms) hold(this, k);
      this.oneFlight(r);
      for (const k of this.rooms) this.placeOpenings(k);
      return;
    }
    this.wanted = e.wanted;
    this.tries.set(e.wanted, (this.tries.get(e.wanted) || 0) + 1);
    const { photo, seen, spots } = e, room = e.live ? this.walkInto(photo.camera, e.newRoom, r => this.shows(r, photo, e.seen)) : this.enter(photo.camera, e.through);
    this.photos.push({ ...photo, room: room.id });
    const whole = e.redo ? this.forget(room, photo, seen) : new Map();
    if (seen.room_name) room.name ||= seen.room_name;
    for (const [k, from] of [['wallColor', seen.wall_color], ['floorColor', seen.floor_color]]) if (/^#[0-9a-f]{6}$/i.test(from || '')) room[k] = from;
    const told = seen.told, found = this.place(photo, room, [...(seen.corners || []), ...(told && (told.floor || told.ceiling) ? [{ ...told, told: true, id: null, edge: 'floor', wall_left: null, wall_right: null }] : [])], spots);
    for (const f of found) if (f.up) { room.used.push(f.tall); room.highs.push({ at: { x: f.eye.x - f.up.x * f.eye.y, z: f.eye.z - f.up.z * f.eye.y }, per: f.up, left: f.leftWay?.angle, right: f.rightWay?.angle }); }
    if (found.some(f => f.up)) room.parallax = ceilingFrom(room.highs, this.floorY);
    // A walkthrough is checked before a picture counts, in walk.js.
    if (!e.live) this.straighten(room, found);
    this.unfit(room);
    if (e.live) this.doubt(room, photo, found);
    // A traced room keeps its shape.
    if (!this.trace) { for (const f of found) this.merge(room, f); this.gather(room, photo, seen, found); if (told) this.tell(room, photo, told, found); this.link(room); this.fit(room); this.fitSquare(); hold(this, room); }
    this.oneFlight(room);
    const look = p => p ? direction(photo.matrix, photo.projection, p.x, p.y) : null;
    for (const o of seen.openings || []) room.sightings.push({ id: `D${++this.count}`, type: o.type, eye: photo.camera, left: look(o.left), right: look(o.right), top: look(o.top), shot: this.photos.length, leads: !this.trace && o.type !== 'window' && !isStairs(o.type) && !!o.leads_to_room, ...(o.open === undefined ? {} : { open: o.open }), ...whole.get(o) });
    // What the on-phone model takes for the edge of the floor.
    const line = (spots.floor || []).flatMap(p => { const q = hitHorizontal({ origin: photo.camera, dir: look(p) }, this.floorY, 8); return q ? [{ x: q.x, z: q.z }] : []; }); if (line.length > 2) room.edges.push(line);
    if (!this.trace && room.drawing) { this.fit(room); this.fitSquare(); hold(this, room); }
    if (!this.trace) this.topOut(room);
    this.placeOpenings(room);
    this.connect();
    if (this.trace) for (const item of suggestions(room, photo, seen, this.floorY, (eye, dir) => this.onWall(room, eye, dir))) room.hints.push({ id: `H${++this.count}`, item, answer: null });
  }
  /** Keeps what a picture shows of upright corner lines and of the edges of the floor and the ceiling, so that it can be put together with other views. */
  gather(room, photo, seen, found) {
    const eye = photo.camera, look = p => direction(photo.matrix, photo.projection, p.x, p.y), shot = this.photos.length;
    for (const f of found) {
      if (f.high && f.tall !== null) room.looks.push({ eye, way: f.high.way, left: f.leftWay?.angle ?? null, right: f.rightWay?.angle ?? null, high: f.high, c: f.c, shot });
      if (f.foot && f.c) room.footprints.push({ c: f.c, view: f.foot });
      for (const view of f.sides) room.footprints.push({ c: null, view });
    }
    for (const e of seen.edges || []) {
      const ends = [e.start, e.end].map(look); if (e.on === 'ceiling') { if (ends.every(d => d.y > 0.05)) room.tops.push(ends.map(dir => ({ eye, dir }))); continue; }
      const on = ends.map(dir => hitHorizontal({ origin: eye, dir }, this.floorY, 8)); if (on.some(p => !p) || far(...on) < 0.4) continue;
      for (const [i, dir] of ends.entries()) room.footprints.push({ c: null, view: { ...sight(eye, dir), away: far(eye, on[i]) } });
      room.runs.push({ on: on.map(({ x, z }) => ({ x, z })), eye, shot });
    }
    const lone = (seen.lines || []).map(l => ({ eye, way: bearing({ x: 0, z: 0 }, look(l.line)), left: null, right: null, high: null, side: l.right_side, c: null, shot }));
    room.looks.push(...lone); if (!room.looks.length || this.hand) return;
    const shut = (from, p) => { const d = far(from, p), k = this.onWall(room, from, { x: (p.x - from.x) / d, y: 0, z: (p.z - from.z) / d }); return !!k && far(from, k) < d - 0.3; };
    // Where the floor lines on both sides of an upright line cross, no view from the side is needed. Turning to see both lines is fine, but over many pictures the phone can drift.
    const runs = room.runs.filter(r => shot - r.shot < 8);
    for (const l of runs.length > 1 ? room.looks.filter(l => shot - l.shot < 8 && (!l.c || room.corners.includes(l.c))) : []) {
      const { eye } = l, p = crossing(l, runs, this.floorY); if (!p || shut(eye, p)) continue;
      const near = room.corners.find(c => c !== l.c && !c.est && far(c, p) < 0.35);
      // Seen from one spot, the place where the lines cross is a place on the floor in that direction, at whatever height the floor is. From near and far, that tells the height.
      const own = crossing(l, runs.filter(r => far(r.eye, eye) < 0.05), this.floorY), spot = own && { ...sight(eye, { x: own.x - eye.x, y: this.floorY - eye.y, z: own.z - eye.z }), away: far(eye, own) };
      if (spot && !l.spot) room.footprints.push({ c: near || l.c || null, view: l.spot = spot, mine: l });
      if (l.c && l.c.guessed !== true) continue;
      if (near && near.guessed !== true) { if (p.tall !== null && !(near.topped > 0)) { near.topped = 1; room.heights.push(p.tall); } if (l.c) this.drop(room, l.c, near); else l.c = near; continue; }
      let to = l.c || near; if (!to) { if (room.sure) continue; to = { id: `C${++this.count}`, next: null, leftWay: null, rightWay: null, eyes: [] }; room.corners.push(to); }
      Object.assign(to, to.pinned ? {} : { x: p.x, z: p.z, weight: 0.3 / Math.max(1, far(eye, p)) ** 2, guessed: false }, { crossed: true, left: true, right: true, leftEye: eye, rightEye: eye, leftWay: p.left, rightWay: p.right, side: to.side || (SIDES[l.side] ? l.side : null) });
      if (p.tall !== null) { to.topped = 1; room.heights.push(p.tall); }
      if (!to.eyes.some(e => far(e, eye) < 0.05)) to.eyes.push(eye); l.c = to; for (const k of room.footprints) if (k.mine === l) k.c = to;
    }
    for (const p of uprights(room.looks, this.floorY, shut)) {
      // The ceiling alone put it at a distance that was only assumed. Now it is known, and that can have been more than one corner.
      const mine = [...new Set(p.lines.map(l => l.c).filter(c => c && room.corners.includes(c) && (c.guessed === true || c.lined || c.crossed)))], known = room.corners.find(c => !mine.includes(c) && far(c, p) < 0.35), c = known || mine[0];
      if (p.tall !== null && !(c?.topped > 0)) room.heights.push(p.tall);
      if (known && !known.est && known.guessed !== true) { if (p.tall !== null) known.topped = 1; for (const k of mine) if (k !== known) this.drop(room, k, known); continue; }
      let to = c; if (!to) { if (room.sure) continue; to = { id: `C${++this.count}`, next: null, left: true, right: true, leftWay: null, rightWay: null, leftEye: null, rightEye: null, eyes: [] }; room.corners.push(to); }
      Object.assign(to, to.pinned ? {} : { x: p.x, z: p.z, weight: 0.5, guessed: false }, { lined: true, told: true, topped: p.tall === null ? to.topped : 1, side: to.side || p.lines.map(l => l.side).find(s => SIDES[s]) || null });
      for (const l of p.lines) if (!to.eyes.some(e => far(e, l.eye) < 0.05)) to.eyes.push(l.eye);
      for (const k of mine) if (k !== to) this.drop(room, k, to);
    }
    // What still waits for a view from the side. Only the newest is asked for, and never one that the walls that are known explain.
    const known = l => room.corners.some(c => c.guessed !== true && far(c, l.eye) > 0.3 && Math.abs(wrap(bearing(l.eye, c) - l.way)) < 0.06), open = lone.filter(l => !known(l));
    for (const s of room.sights) if (s.auto && !s.done && (known(s) || open.length || shot - s.shot > 7)) s.done = true;
    const l = open[0], block = l && this.onWall(room, eye, { x: Math.sin(l.way), y: 0, z: -Math.cos(l.way) }); if (l && !room.sure) room.sights.unshift({ eye: { x: eye.x, z: eye.z }, way: l.way, done: false, auto: true, shot, had: room.corners.filter(c => this.stands(c)).map(c => c.id), away: block ? far(eye, block) : 2.5 });
  }
  /** After everything moved, older views no longer fit together with what comes next. */
  alone(room) { room.looks = []; room.footprints = []; room.runs = []; room.tops = []; }
  /** Takes out a corner that turned out to be another one. */
  drop(room, c, to) { const before = room.prev(c); if (before) before.next = before === to ? null : to.id; if (!to.next && c.next !== to.id) to.next = c.next; room.corners = room.corners.filter(k => k !== c); for (const l of [...room.looks, ...room.footprints]) if (l.c === c) l.c = to; }
  /**
   * The height of the floor as the pictures have it: one place on it, or one wall along it, only fits all views from near and far at the real height. Returns { off, error, places }, with off as how much higher
   * that is than the floor here, or null. In a room, a corner that was placed from its upright line alone counts as known.
   */
  floorCheck() {
    if (this.checkedAt?.log === this.log && this.checkedAt.n === this.log.length && this.checkedAt.y === this.floorY) return this.checkedAt.is;
    const groups = this.rooms.flatMap(r => {
      // A corner that is not joined up yet has the start of its walls.
      const loose = r.corners.filter(c => !c.est && c.guessed !== true).flatMap(c => [[c.next, c.rightWay], [r.prev(c), c.leftWay]].flatMap(([there, w]) => there || w === null ? [] : [[c, { ...toward(c, w, 3), lined: c.lined }]]));
      const walls = [...r.walls(), ...loose].filter(([a, b]) => far(a, b) > 0.4).map(([a, b]) => { const l = far(a, b); return { a, b, l, normal: { x: (b.z - a.z) / l, z: (a.x - b.x) / l }, views: a.lined && b.lined ? [{ at: a, per: { x: 0, z: 0 }, away: 1 }] : [] }; }), corners = new Map();
      for (const { c, view } of r.footprints) {
        if (c) { if (!r.corners.includes(c)) continue; if (!corners.has(c)) corners.set(c, { views: c.lined ? [{ at: { x: c.x, z: c.z }, per: { x: 0, z: 0 }, away: 1 }] : [] }); corners.get(c).views.push(view); continue; }
        const p = { x: view.at.x + view.per.x * this.floorY, z: view.at.z + view.per.z * this.floorY }, off = w => Math.abs((p.x - w.a.x) * w.normal.x + (p.z - w.a.z) * w.normal.z), on = walls.filter(w => { const t = -(p.x - w.a.x) * w.normal.z + (p.z - w.a.z) * w.normal.x; return off(w) < 0.4 && t > -0.2 && t < w.l + 0.2; }).sort((v, w) => off(v) - off(w));
        // Close to a corner it could be on either wall.
        if (on.length && !(on[1] && off(on[1]) < 0.4)) on[0].views.push(view);
      }
      return [...corners.values(), ...walls].filter(g => g.views.length > 1);
    }), f = floorFrom(groups), is = f && Math.abs(f.y - this.floorY) < 0.5 ? { off: f.y - this.floorY, error: f.error, places: f.places } : null;
    this.checkedAt = { log: this.log, n: this.log.length, y: this.floorY, is }; return is;
  }
  /** The ceiling height from where walls that are known meet it. One view is enough for that, but two places have to agree. */
  topOut(room) {
    const all = room.tops.flatMap(pair => { const h = pair.map(({ eye, dir }) => { const k = this.onWall(room, eye, dir); return k && k.y - this.floorY; }); return h.every(k => k > 1.9 && k < 5) && Math.abs(h[0] - h[1]) < 0.2 ? [(h[0] + h[1]) / 2] : []; }), mid = middleOf(all), same = all.filter(h => Math.abs(h - mid) < 0.15);
    room.edgeTop = same.length && same.length > all.length / 2 ? middleOf(same) : null;
  }
  /** What Claude suggested that the person has not answered yet. */
  get waiting() { return this.active.hints.filter(h => h.answer === null); }

  /**
   * Seen from different places, the trim and the walls beside stairs can look like stairs too. Of stairs on sides that
   * touch, only one counts: what the person picked, or else the longest. The others are walls.
   */
  oneFlight(room) {
    const is = c => c?.next && room.corner(c.next) && isStairs(c.side), all = room.corners.filter(is), done = new Set();
    for (const c of [...all.filter(k => !is(room.prev(k))), ...all]) {
      const run = [];
      for (let k = c; is(k) && !done.has(k); k = room.corner(k.next)) { done.add(k); run.push(k); }
      if (run.length < 2) continue;
      const long = k => far(k, room.corner(k.next)), keep = run.some(k => k.picked) ? run.filter(k => k.picked) : [run.reduce((a, b) => long(b) > long(a) ? b : a)];
      for (const k of run) if (!keep.includes(k)) k.side = 'wall';
    }
  }
  /** Stairs that run along a wall take its place, unless the person said that it is a wall. */
  onStairs(room, found) {
    return found.flatMap(o => {
      if (o.side || !isStairs(o.type) || !o.a || !o.b) return [o];
      const walls = room.walls(), hit = stairWall(walls, o.a, o.b), [a, b] = hit ? walls[hit.index] : [];
      if (!hit) return [o];
      if (a.keepWall || (a.side && a.side !== 'wall')) return [];
      if (!hit.whole) return [o];
      Object.assign(a, { side: o.type, sideSet: true });
      return [{ ...o, id: `S${a.id}`, side: true, a: { x: a.x, z: a.z }, b: { x: b.x, z: b.z }, low: 0, high: null, fixed: true, leads: false }];
    });
  }
  /**
   * In a room with all its walls, a door or window lies along one wall. One that was measured across two walls, or beside
   * one, moves onto the wall it fits, and goes when it fits none. The same one seen twice becomes one.
   */
  tidy(room, found) {
    const walls = room.walls(), sure = found.filter(o => o.fixed), steps = found.filter(o => isStairs(o.type) && o.a && o.b), out = [];
    for (const o of found) {
      // What looked like a doorway in front of stairs is the way onto the stairs.
      if (!o.fixed && o.type === 'door' && o.a && o.b && steps.some(s => { const k = along(s.a, s.b, o.a, o.b); return k.off < 0.5 && k.to - k.from > 0.5 * Math.min(k.wide, k.length); })) continue;
      if (o.fixed && !o.side && ['door', 'window'].includes(o.type) && o.a && o.b) {
        // One drawn by hand sits in its wall, also after the corner at the end of that wall turned out a bit different.
        const fit = walls.map(([a, b]) => ({ a, b, ...along(a, b, o.a, o.b) })).filter(k => k.off < 0.35 && k.to - k.from > 0.5 * k.wide).sort((p, q) => p.off - q.off)[0];
        if (fit) { const at = t => ({ x: fit.a.x + (fit.b.x - fit.a.x) * t / fit.length, z: fit.a.z + (fit.b.z - fit.a.z) * t / fit.length }); Object.assign(o, { a: at(fit.from), b: at(fit.to) }); }
      }
      if (o.fixed || isStairs(o.type) || !o.a || !o.b) { out.push(o); continue; }
      const fits = walls.map(([a, b]) => {
        const l = far(a, b), ux = (b.x - a.x) / l, uz = (b.z - a.z) / l, on = p => { const t = (p.x - a.x) * ux + (p.z - a.z) * uz; return { t: Math.max(0, Math.min(l, t)), off: Math.hypot((p.x - a.x) * uz - (p.z - a.z) * ux, t - Math.max(0, Math.min(l, t))) }; };
        const p = on(o.a), q = on(o.b), at = t => ({ x: a.x + ux * t, z: a.z + uz * t });
        return { a, off: Math.max(p.off, q.off), wide: Math.abs(p.t - q.t), from: Math.min(p.t, q.t), to: Math.max(p.t, q.t), at };
      }).filter(k => k.off < 0.35 && k.wide > 0.4 && k.wide > 0.6 * far(o.a, o.b) && (!k.a.side || k.a.side === 'wall')).sort((p, q) => p.off - q.off)[0];
      if (!fits) continue;
      out.push({ ...o, a: { ...o.a, ...fits.at(fits.from) }, b: { ...o.b, ...fits.at(fits.to) }, on: fits });
    }
    // Of two that share most of the narrower one, the wider stays: the other was partly out of view.
    const wide = o => far(o.a, o.b), kept = [];
    for (const o of [...sure, ...out.filter(k => !k.fixed).sort((p, q) => !!q.agreed - !!p.agreed || (q.a && q.b ? wide(q) : 0) - (p.a && p.b ? wide(p) : 0))]) {
      const twin = o.on && kept.find(k => {
        if (!k.a || !k.b || (k.type === 'window') !== (o.type === 'window')) return false;
        const l = wide(o), ux = (o.b.x - o.a.x) / l, uz = (o.b.z - o.a.z) / l, [p, q] = [k.a, k.b].map(e => ({ t: (e.x - o.a.x) * ux + (e.z - o.a.z) * uz, off: Math.abs((e.x - o.a.x) * uz - (e.z - o.a.z) * ux) }));
        return p.off < 0.1 && q.off < 0.1 && Math.min(l, Math.max(p.t, q.t)) - Math.max(0, Math.min(p.t, q.t)) > 0.5 * Math.min(l, wide(k));
      });
      if (!twin) kept.push(o); else {
        if (!twin.fixed) twin.leads ||= o.leads;
        // Where it leads stays known, whichever of the two is kept.
        const to = room.leadsTo.get(o.id); if (to && !room.leadsTo.has(twin.id)) room.leadsTo.set(twin.id, to);
      }
    }
    for (const o of kept) delete o.on;
    return kept;
  }

  /** Every run of walls that are joined, in all rooms, as lists of corners. */
  runs() {
    return this.rooms.flatMap(r => {
      const out = r.outline(), done = new Set(out || []), all = out ? [{ list: out, closed: true }] : [];
      for (const start of r.corners.filter(c => !r.prev(c))) { const list = []; for (let c = start; c && !done.has(c); c = r.corner(c.next)) { done.add(c); list.push(c); } if (list.length > 1) all.push({ list, closed: false }); }
      return all;
    });
  }
  /**
   * With right angles on, every wall of the house runs along or square to the others, however the rooms were seen. Only a wall that
   * leans more than LEAN degrees stays, because then it is slanted for real or a corner is missing. Returns { odd: how many of those }, or null.
   */
  fitSquare() {
    // A wall with an angle that the person set keeps it.
    const turned = new Set(this.rooms.flatMap(r => r.held.filter(k => k.kind === 'angle' && Math.abs(k.deg % 180 - 90) > 0.5).map(k => k.turn === 'prev' ? r.corner(k.id) && r.prev(r.corner(k.id)) : r.corner(k.id))));
    const runs = this.square ? this.runs() : [], walls = runs.flatMap(({ list, closed }) => list.slice(0, closed ? undefined : -1).filter(a => !turned.has(a)).map(a => { const i = list.indexOf(a); const b = list[(i + 1) % list.length]; return { angle: Math.atan2(b.z - a.z, b.x - a.x), length: far(a, b) }; }));
    if (walls.length < 2) return null;
    // The walls that were seen are more exact than a dial, unless they say something else altogether.
    const seen = mainTurn(walls).turn, told = this.rooms.filter(r => r.drawing && r.exact && r.turned !== null).map(r => this.lies(r)?.turn).find(t => t != null), apart = told == null ? 0 : (told - seen) - Math.PI / 2 * Math.round((told - seen) / (Math.PI / 2)), turn = Math.abs(apart) > 0.17 ? seen + apart : seen; let odd = 0;
    for (const { list, closed } of runs) { const to = squareUp(list.map(c => [c.x, c.z]), closed, { within: LEAN, most: Infinity, axis: turn, free: new Set(list.flatMap((c, i) => turned.has(c) ? [i] : [])) }); odd += to.odd; to.corners.forEach(([x, z], i) => Object.assign(list[i], { x, z })); }
    return { odd };
  }
  /** Whether right angles are on and this corner has one. */
  isSquare(room, c) {
    const a = this.square && room.prev(c), b = a && room.corner(c.next);
    return !!b && Math.abs(Math.abs(wrap(bearing(c, a) - bearing(c, b))) - Math.PI / 2) < 0.03;
  }
  /**
   * Moves a corner. A right angle at either end of one of its walls is kept by sliding that whole wall, so the corner at
   * the other end moves along.
   */
  slide(room, c, to) {
    const dx = to.x - c.x, dz = to.z - c.z, fixed = this.isSquare(room, c), along = [room.prev(c), room.corner(c.next)].filter(n => n && (fixed || this.isSquare(room, n))).map(n => {
      const l = far(c, n) || 1, ux = (c.x - n.x) / l, uz = (c.z - n.z) / l, d = dx * ux + dz * uz;
      return { n, x: n.x + dx - d * ux, z: n.z + dz - d * uz };
    });
    for (const { n, x, z } of along) Object.assign(n, { x, z });
    Object.assign(c, { x: to.x, z: to.z });
  }

  /**
   * Moves the wall that starts at a corner sideways. Its ends run along the walls beside it, so every angle stays as it
   * is. An end with no wall beside it, or one that carries straight on, moves square to the wall. Returns whether it fit.
   */
  slideWall(room, a, by) {
    const b = room.corner(a?.next), l = b && far(a, b);
    if (!l) return false;
    const nx = (b.z - a.z) / l, nz = (a.x - b.x) / l;
    const end = (c, beside) => {
      const m = beside && far(beside, c), ux = m ? (c.x - beside.x) / m : 0, uz = m ? (c.z - beside.z) / m : 0, lean = ux * nx + uz * nz;
      if (Math.abs(lean) < 0.35) return { x: c.x + nx * by, z: c.z + nz * by };
      return m + by / lean < 0.05 ? null : { x: c.x + ux * by / lean, z: c.z + uz * by / lean };
    };
    const p = end(a, room.prev(a)), q = end(b, room.corner(b.next));
    // The wall may not shrink to nothing or turn around.
    if (!p || !q || ((q.x - p.x) * (b.x - a.x) + (q.z - p.z) * (b.z - a.z)) / l < 0.05) return false;
    Object.assign(a, p); Object.assign(b, q);
    return true;
  }
  shiftWall(room, { id, by }) {
    const a = room.corner(id);
    if (!this.slideWall(room, a, by)) return;
    const b = room.corner(a.next);
    a.est = b.est = null; a.guessed = b.guessed = false;
    a.weight = b.weight = 9; a.pinned = b.pinned = !!this.live;
    for (const k of [a, b, room.prev(a), room.corner(b.next)]) if (k) k.leftWay = k.rightWay = null;
    this.link(room);
  }

  /** Makes everything bigger or smaller around one place, heights included. */
  resize({ by, x, z }) {
    const move = p => ({ x: x + (p.x - x) * by, z: z + (p.z - z) * by });
    for (const r of this.rooms) {
      for (const c of r.corners) { Object.assign(c, move(c)); c.eyes = c.eyes.map(k => ({ ...k, ...move(k) })); for (const k of ['leftEye', 'rightEye']) if (c[k]) c[k] = { ...c[k], ...move(c[k]) }; }
      for (const s of r.sightings) s.eye = { ...s.eye, ...move(s.eye) };
      for (const s of r.sights) { s.eye = move(s.eye); s.away *= by; }
      this.alone(r);
      for (const k of [...r.fixed, ...r.extras, ...r.partials]) moved(k, move);
      r.heights = r.heights.map(h => h * by); r.measured = r.measured.map(h => h * by);
    }
  }

  /** Moves a corner to where the person dragged it. Dropped onto another corner, the two become one. */
  /** How far out of the room the wall that starts at id has to move to lie on the line of another one, or null when they are not parallel. */
  offLine(room, id, to) {
    const a = room.corner(id), b = a && room.corner(a.next), c = room.corner(to), d = c && room.corner(c.next); if (!b || !d || a === c) return null;
    const l = far(a, b), m = far(c, d), nx = (b.z - a.z) / l, nz = (a.x - b.x) / l, ux = (d.x - c.x) / m, uz = (d.z - c.z) / m; if (Math.abs(ux * nx + uz * nz) > 0.26) return null;
    const p = middle(a, b), t = (p.x - c.x) * ux + (p.z - c.z) * uz;
    return (c.x + ux * t - p.x) * nx + (c.z + uz * t - p.z) * nz;
  }
  /** When a wall moves onto the line of one right beside it, the step between them goes, and the corners of that step with it. */
  flatten(room, id, by) {
    const a = room.corner(id), b = room.corner(a.next), l = far(a, b), nx = (b.z - a.z) / l, nz = (a.x - b.x) / l, out = room.outline(); if (!out?.includes(a)) return false;
    const to = new Map([[a, { x: a.x + nx * by, z: a.z + nz * by }], [b, { x: b.x + nx * by, z: b.z + nz * by }]]), at = c => to.get(c) || c;
    if (far(at(a), room.prev(a)) > 0.05 && far(at(b), room.corner(b.next)) > 0.05) return false;
    let left = [...out]; const touched = new Set([a, b, room.prev(a), room.corner(b.next)]);
    for (let i = 0; i < left.length && left.length > 3;) {
      const c = left[i], p = left[(i + left.length - 1) % left.length], q = left[(i + 1) % left.length], straight = Math.abs(wrap(bearing(at(p), at(c)) - bearing(at(c), at(q)))) < 0.05;
      if (touched.has(c) && (far(at(c), at(q)) < 0.05 || far(at(p), at(c)) < 0.05 || straight)) { left = left.filter(k => k !== c); i = 0; } else i++;
    }
    if (left.length < 4 || area(left.map(at)) < 0.5) return false;
    this.accept(room);
    for (const [c, p] of to) Object.assign(c, p, { weight: 9, pinned: !!this.live, guessed: false });
    room.corners = left; left.forEach((c, i) => { c.next = left[(i + 1) % left.length].id; if (touched.has(c)) c.leftWay = c.rightWay = null; });
    return true;
  }
  shift(room, { id, x, z }) {
    const c = room.corner(id), onto = room.corners.find(k => k !== c && far(k, { x, z }) < (this.hand ? 0.04 : 0.12));
    if (!c) return;
    const before = room.prev(c), next = room.corner(c.next);
    if (onto) {
      if (before && before !== onto && !room.prev(onto)) before.next = onto.id; else if (before) before.next = null;
      if (next && next !== onto) onto.next ||= next.id;
      if (!onto.sideSet && c.side) Object.assign(onto, { side: c.side, sideSet: c.sideSet, picked: c.picked });
      onto.eyes.push(...c.eyes); onto.weight = Math.max(onto.weight, 4);
      room.corners = room.corners.filter(k => k !== c);
    } else { this.slide(room, c, { x, z }); c.est = null; c.weight = 9; c.guessed = false; c.pinned = !!this.live; }
    // What pictures said about the directions of these walls no longer fits.
    for (const k of [onto || c, before, next]) if (k) k.leftWay = k.rightWay = null;
    this.link(room);
  }
  /** Where the next corner most likely is, going right from the corner with this id, or null when there is nothing to go by. */
  guessNext(id, join = null, side = this.sideOf(id)) {
    const r = this.active, c = r.corner(id), last = join && r.corner(join);
    if (last) return { x: last.x, z: last.z };
    const seen = c && this.opened(r, c);
    if (seen?.type === side) return { x: seen.b.x, z: seen.b.z };
    const b = c && r.prev(c), a = b && r.prev(b);
    if (!c || !b && c.rightWay === null) return null;
    // Most rooms turn right at each corner, and opposite walls are often the same length.
    const way = c.rightWay ?? bearing(b, c) + Math.PI / 2, length = a && Math.abs(wrap(bearing(b, a) - way)) < 0.35 ? far(a, b) : isStairs(side) ? 1 : 1.5;
    return toward(c, way, length);
  }
  /** Stairs or a wide opening that starts right at this corner, as seen in a picture. */
  opened(room, c) { return room.openings.find(o => !o.side && SIDES[o.type] && o.mid && far(o.a, c) < 0.5 && far(o.b, c) > 0.5); }
  /** What the side to the right of a corner is, as far as is known. */
  sideOf(id) { const r = this.active, c = r.corner(id); return c?.side || c && !c.next && this.opened(r, c)?.type || 'wall'; }

  /** A room can be traced either way around. Everything else expects each corner's next to be on its right. */
  clockwise(room) {
    const o = room.outline();
    if (!o || area(o) > 0) return;
    const sides = o.map(c => [c.side, c.sideSet, c.picked]), before = i => (i + o.length - 1) % o.length;
    o.forEach((c, i) => { c.next = o[before(i)].id; [c.side, c.sideSet, c.picked] = sides[before(i)]; });
  }
  /** The corners from the first to the last, in the order they are joined. */
  chain(room = this.active) {
    const out = room.outline();
    if (out) return out;
    const list = [];
    for (let c = room.corners.find(k => !room.prev(k)); c && !list.includes(c); c = room.corner(c.next)) list.push(c);
    return list;
  }
  /** The next step when the person places every corner: all corners in order, then the ceiling. */
  handPlan(camera) {
    const r = this.active, out = r.outline(), step = { room: r.id, stand: null, aim: null };
    if (!r.corners.length) return { ...step, kind: 'corner', mark: 'first', text: 'Start at any corner of the room, where the walls meet the floor.' };
    if (!out) {
      const end = [...r.corners].reverse().find(c => !c.next), start = this.chain()[0];
      return { ...step, kind: 'corner', mark: 'next', corner: end.id, join: r.corners.length > 2 && start && start !== end ? [end.id, start.id] : null, text: markNext(this.sideOf(end.id)) };
    }
    if (r.corners.some(c => c.est)) return { ...step, kind: 'check', text: '' };
    if (Number.isNaN(r.height)) return { ...step, kind: 'ceiling', mark: 'height', corner: [...out].sort((a, b) => Math.abs(far(a, camera) - 2.5) - Math.abs(far(b, camera) - 2.5))[0].id, text: '' };
    return { ...step, kind: 'done', text: '' };
  }

  /** Places a corner of which the person could not see the floor. It is only about there, so pictures may still move it, and one that was seen already stays. */
  roughly(room, p) {
    const near = room.corners.filter(c => !c.est && far(c, p) < 0.5).sort((a, b) => far(a, p) - far(b, p))[0], c = near || { id: `C${++this.count}`, x: p.x, z: p.z, weight: 0.3, guessed: 'told', sighted: true, next: null, leftWay: null, rightWay: null, leftEye: null, rightEye: null, eyes: [] };
    if (!near) room.corners.push(c);
    Object.assign(c, { told: true, left: true, right: true }); c.eyes.push(p.eye);
    // Depth also shows how the walls run there. Pictures say it better.
    if (p.leftWay != null && c.leftWay === null && c.rightWay === null) Object.assign(c, { leftWay: p.leftWay, rightWay: p.rightWay, leftSure: 0.1, rightSure: 0.1 });
    return c;
  }
  /** Places a corner the person pointed at. It is the right end of the wall that starts at from. */
  mark(room, p, from, side = null, picked = false) {
    const near = room.corners.filter(c => c !== from && c.next !== from?.id && far(c, p) < (this.hand ? 0.03 : 0.35)).sort((a, b) => far(a, p) - far(b, p))[0];
    const c = near || { id: `C${++this.count}`, next: null, left: false, right: false, leftWay: null, rightWay: null, leftEye: null, rightEye: null, eyes: [] };
    if (!near) room.corners.push(c);
    // The person's aim counts for more than a few pictures.
    Object.assign(c, { x: p.x, z: p.z, weight: 4, pinned: !!this.live, guessed: false });
    c.eyes.push(p.eye);
    if (from) {
      const old = room.prev(c);
      if (old && old !== from) {
        old.next = null;
        // Two corners close together with the same next corner are one corner that was placed twice.
        if (far(old, from) < 1) {
          const extra = old.weight > from.weight ? from : old, keep = extra === from ? old : from, before = room.prev(extra);
          if (before && before !== keep && !room.prev(keep)) before.next = keep.id;
          else if (before) before.next = null;
          room.corners = room.corners.filter(k => k !== extra);
          keep.eyes.push(...extra.eyes);
          from = keep;
        }
      }
      from.next = c.id; from.right = c.left = true;
      if (side) Object.assign(from, { side, sideSet: true, picked });
    }
    this.link(room);
    return c;
  }

  /** The room a picture belongs to. Walking through a doorway starts a new one. */
  /**
   * The room a picture of a walkthrough is in. The person changes rooms by going through a door or opening between one
   * picture and the next, by stepping into a room that is already closed, or by saying so.
   */
  walkInto(camera, asked, sees = () => false) {
    const last = this.photos.at(-1), from = this.active, here = this.rooms.find(r => { const o = r.settled && r.outline(); return o && inside(camera, o); });
    if (asked && from.corners.length) { this.rooms.push(this.active = new Space(this.rooms.length + 1)); return this.active; }
    if (here) return this.active = here;
    // A drawing says where this room ends. What shows past an opening is another room, and the person says when they go there.
    if (from.drawing) return from;
    // A picture that shows corners of this room was taken in this room, whatever was walked past.
    if (sees(from)) return from;
    if (!last || !from.corners.length) return from;
    const side = (p, q, k) => (q.x - p.x) * (k.z - p.z) - (q.z - p.z) * (k.x - p.x), wider = o => { const l = far(o.a, o.b) || 1, ux = (o.b.x - o.a.x) / l * 0.25, uz = (o.b.z - o.a.z) / l * 0.25; return [{ x: o.a.x - ux, z: o.a.z - uz }, { x: o.b.x + ux, z: o.b.z + uz }]; };
    const passed = o => { const [a, b] = wider(o); return side(a, b, last.camera) * side(a, b, camera) < 0 && side(last.camera, camera, a) * side(last.camera, camera, b) < 0; };
    const ways = this.rooms.flatMap(r => r.openings.filter(o => o.mid && o.type !== 'window' && !isStairs(o.type) && (r === from || o.to === from.id)).map(o => ({ r, o }))).filter(k => passed(k.o) && (k.r === from) === side(k.o.a, k.o.b, camera) < 0); // Stepping back in is not leaving.
    const way = ways[0];
    if (way) {
      const known = this.rooms.find(r => r.id === (way.r === from ? way.o.to : way.r.id));
      if (known) return this.active = known;
    } else if (!from.settled || inside(camera, from.outline())) return from;
    this.rooms.push(this.active = new Space(this.rooms.length + 1));
    if (way) { way.r.leadsTo.set(way.o.id, this.active.id); this.placeOpenings(way.r); }
    return this.active;
  }
  /**
   * Whether a picture shows corners of this room from the inside. Corners on the two sides of a wall are close together, but their walls run in
   * other directions, so those have to fit as well.
   */
  shows(room, photo, seen) {
    const heights = [...room.heights], found = this.place(photo, room, seen.corners || [], {}); room.heights = heights;
    let fit = 0;
    for (const f of found) {
      const c = room.corners.filter(k => !k.est && far(k, f) < 0.4).sort((p, q) => far(p, f) - far(q, f))[0], ways = c ? ['leftWay', 'rightWay'].filter(k => c[k] !== null && f[k]).map(k => Math.abs(wrap(c[k] - f[k].angle)) < 0.35) : [];
      if (ways.length && ways.every(Boolean)) fit += ways.length;
    }
    return fit > 1;
  }
  /** Takes out a corner that only one picture showed, once three others had a clear view of its place and showed nothing. */
  doubt(room, photo, found) {
    const crossed = c => room.walls().some(([a, b]) => { if (a === c || b === c) return false; const s = (p, q, k) => (q.x - p.x) * (k.z - p.z) - (q.z - p.z) * (k.x - p.x); return s(a, b, photo.camera) * s(a, b, c) < 0 && s(photo.camera, c, a) * s(photo.camera, c, b) < 0; });
    for (const c of [...room.corners]) {
      if (c.pinned || c.told || c.eyes.length > 1 || found.some(f => far(f, c) < 0.6)) continue;
      const q = inPicture(photo, { x: c.x, y: this.floorY, z: c.z }), d = far(photo.camera, c);
      if (!q || q.x < 0.1 || q.x > 0.9 || q.y < 0.05 || q.y > 0.92 || d < 0.7 || d > 4.5 || crossed(c)) continue;
      c.missed = (c.missed || 0) + 1;
      if (c.missed < 3) continue;
      const before = room.prev(c), after = room.corner(c.next);
      room.corners = room.corners.filter(k => k !== c);
      // The two walls it stood between may be one wall.
      if (before) before.next = after && after !== before && Math.abs(wrap(bearing(before, c) - bearing(c, after))) < 0.35 ? after.id : null;
      this.link(room);
    }
  }
  enter(camera, through) {
    if (this.trace) return this.active;
    const here = this.rooms.find(r => { const o = r.outline(); return o && inside(camera, o); });
    // At a doorway the phone can still look like it is in the old room, so asking twice settles it.
    // A room just entered stays the current one until its first corner is placed.
    if (!through && this.rooms.length > 1 && !this.active.corners.length) return this.active;
    const from = through && this.rooms.find(r => r.openings.some(o => `door${o.id}` === this.wanted));
    if (here && from && here !== from) from.leadsTo.set(this.wanted.slice(4), here.id); // The door leads to a room that is already mapped.
    if (here && !(from === here && this.tries.get(this.wanted) > 1)) { for (const r of this.rooms) this.placeOpenings(r); return this.active = here; }
    if (through || this.active.outline()) { this.active = new Space(this.rooms.length + 1); this.rooms.push(this.active);
      // That doorway is dealt with, even if its far side is never recognized.
      if (from) { from.leadsTo.set(this.wanted.slice(4), this.active.id); this.placeOpenings(from); }
    }
    return this.active;
  }

  /** Works out where each corner Claude saw is in the house. */
  place(photo, room, corners, spots) {
    const ray = p => ({ origin: photo.camera, dir: direction(photo.matrix, photo.projection, p.x, p.y) });
    // Claude's places are approximate. When the on-phone model found an edge bend close by, that is more exact.
    const exact = (p, list) => {
      const near = (list || []).map(s => ({ s, d: Math.hypot(s.x - p.x, (s.y - p.y) * 1.5) })).sort((a, b) => a.d - b.d)[0];
      return near?.d < 0.06 ? near.s : p;
    };
    return [...corners].sort((a, b) => (a.floor || a.ceiling)?.x - (b.floor || b.ceiling)?.x).flatMap(c => {
      const low = c.floor && exact(c.floor, spots.floor), high = c.ceiling && exact(c.ceiling, spots.ceiling);
      let at = low && hitHorizontal(ray(low), this.floorY, 9);
      // A traced room has its height, and its ceiling may differ from corner to corner. See suggestions in extras.js.
      if (this.trace && !at) return [];
      if (at && high && !this.trace) { const h = heightAtVertical(ray(high), at.x, at.z, this.floorY); if (h && h.height > 1.9 && h.height < 6 && Math.abs(h.side) < 0.5) room.heights.push(h.height); }
      if (!at && high) {
        // In a small room the floor and ceiling do not fit in one picture. Above a corner that is already placed, the
        // ceiling alone gives the height.
        const above = room.corners.filter(k => (!k.guessed || k.sighted) && (!c.id || !room.corner(c.id) || k.id === c.id)).map(k => ({ ...heightAtVertical(ray(high), k.x, k.z, this.floorY), k, away: far(photo.camera, k) }))
          .filter(h => h.height > 1.9 && h.height < 6 && Math.abs(h.side) < 0.08 * h.away + 0.03).sort((a, b) => Math.abs(a.side) - Math.abs(b.side))[0];
        // Above one that is only roughly placed it is a rough height, until the room shows its own.
        if (above?.k.sighted && above.k.guessed) { if (!this.ceilings.has(room.id)) this.ceilings.set(room.id, above.height); } else if (above) room.heights.push(above.height);
      }
      const tall = this.tall(room), guessed = !at && !!high && !this.trace && !room.heights.length;
      if (!at && high) at = hitHorizontal(ray(high), this.floorY + tall, 9);
      if (!at) return [];
      // Which way each wall runs, from a second place along its bottom (or top) edge.
      const level = c.edge === 'ceiling' ? this.floorY + tall : this.floorY;
      const way = p => { const q = p && !Number.isNaN(level) && hitHorizontal(ray(p), level, 12); const d = q && far(at, q); return d > 0.25 ? { angle: bearing(at, q), sure: Math.min(d, 2) / Math.max(1, far(photo.camera, at)) } : null; };
      const up = guessed && ray(high);
      const on = (p, r = p && ray(p)) => r && r.dir.y < -0.05 ? { ...sight(photo.camera, r.dir), away: far(photo.camera, hitHorizontal(r, this.floorY, 50) || photo.camera) } : null;
      return [{ told: !!c.told, foot: on(low), sides: c.edge === 'ceiling' ? [] : [c.wall_left, c.wall_right].map(p => on(p)).filter(Boolean), high: !low && high && ray(high).dir.y > 0.02 ? { way: bearing({ x: 0, z: 0 }, ray(high).dir), ...sight(photo.camera, ray(high).dir) } : null, tall: guessed ? tall : null, up: up && { x: up.dir.x / up.dir.y, z: up.dir.z / up.dir.y }, x: at.x, z: at.z, id: c.id, left: !!c.wall_left || !!c.told, right: !!c.wall_right || !!c.told, side: SIDES[c.right_side] ? c.right_side : null, leftWay: way(c.wall_left), rightWay: way(c.wall_right), eye: photo.camera, weight: (guessed ? 0.3 : 1) / Math.max(1, far(photo.camera, at)) ** 2 }];
    });
  }

  match(room, f, taken) {
    const known = room.corner(f.id);
    if (known && !taken.has(known) && far(known, f) < 0.9) return known;
    // The farther away, the less exact a place on the floor is.
    const slack = Math.min(0.7, Math.max(0.35, 0.03 * far(f, f.eye) ** 2));
    return room.corners.filter(c => !taken.has(c) && far(c, f) < slack).sort((a, b) => far(a, f) - far(b, f))[0];
  }

  /** Tracking drifts. When two or more known corners all appear moved the same way, the whole model follows. */
  straighten(room, found) {
    const taken = new Set(), pairs = found.flatMap(f => { const c = this.match(room, f, taken); if (!c || c.guessed === 'told') return []; taken.add(c); return [[c, f]]; });
    if (pairs.length < 2) return;
    const mean = i => ({ x: pairs.reduce((s, p) => s + p[i].x, 0) / pairs.length, z: pairs.reduce((s, p) => s + p[i].z, 0) / pairs.length }), a = mean(0), b = mean(1);
    let dot = 0, cross = 0;
    for (const [c, f] of pairs) { const px = c.x - a.x, pz = c.z - a.z, qx = f.x - b.x, qz = f.z - b.z; dot += px * qx + pz * qz; cross += px * qz - pz * qx; }
    const t = Math.atan2(cross, dot), move = p => ({ x: b.x + Math.cos(t) * (p.x - a.x) - Math.sin(t) * (p.z - a.z), z: b.z + Math.sin(t) * (p.x - a.x) + Math.cos(t) * (p.z - a.z) });
    const before = Math.max(...pairs.map(([c, f]) => far(c, f))), after = Math.max(...pairs.map(([c, f]) => far(move(c), f)));
    if (before < 0.12 || after > before / 2 || Math.abs(t) > 0.2) return;
    this.shifted = Math.max(this.shifted, before);
    for (const r of this.rooms) {
      for (const c of r.corners) { Object.assign(c, move(c)); c.eyes = c.eyes.map(move); for (const k of ['leftEye', 'rightEye']) c[k] &&= move(c[k]); }
      for (const s of r.sightings) s.eye = move(s.eye);
      for (const s of r.sights) s.eye = move(s.eye);
      this.alone(r);
      for (const k of [...r.fixed, ...r.extras, ...r.partials, ...r.hints.map(h => h.item)]) moved(k, move);
      this.placeOpenings(r);
    }
  }

  merge(room, f) {
    this.taken = this.taken && this.taken.photo === this.photos.length ? this.taken : { photo: this.photos.length, set: new Set() };
    let c = this.match(room, f, this.taken.set);
    // The first corner may have been placed roughly. One in the same direction from where the person stood then is that one.
    if (!c) c = room.corners.find(k => k.anchor && k.guessed === 'told' && !this.taken.set.has(k) && k.eyes[0] && far(k, f) < 1.2 && Math.abs(wrap(bearing(k.eyes[0], f) - bearing(k.eyes[0], k))) < 0.08);
    if (!c && room.sure && !f.told) return; // The person said that this room is complete.
    if (!c) { c = { id: `C${++this.count}`, x: f.x, z: f.z, weight: 0, guessed: true, next: null, left: false, right: false, leftWay: null, rightWay: null, leftEye: null, rightEye: null, eyes: [] }; room.corners.push(c); }
    // Once the floor of a corner is seen, that says where it is.
    if (c.guessed === 'told' || c.guessed && f.tall === null) { c.guessed = f.tall !== null; c.weight = 0; }
    if (f.told) c.told = true;
    if (f.foot) c.crossed = false;
    const w = c.weight + f.weight;
    // What the person placed stays there.
    if (!c.pinned) { c.x = (c.x * c.weight + f.x * f.weight) / w; c.z = (c.z * c.weight + f.z * f.weight) / w; c.weight = w; }
    for (const k of ['left', 'right']) if (f[k]) {
      c[k] = true; c[`${k}Eye`] = f.eye;
      const w = f[`${k}Way`];
      // A direction read from a longer piece of wall is steadier.
      if (w && w.sure >= (c[`${k}Sure`] || 0) * 0.9) { c[`${k}Way`] = w.angle; c[`${k}Sure`] = w.sure; }
    }
    // The person's word counts for more than a picture.
    if (f.side && !c.sideSet) {
      // In a walkthrough most pictures decide, so one wrong answer goes away by itself.
      if (this.live) { c.votes ||= {}; c.votes[f.side] = (c.votes[f.side] || 0) + 1; c.side = Object.keys(c.votes).reduce((a, b) => c.votes[b] > c.votes[a] ? b : a); } else c.side = f.side;
    }
    c.eyes.push(f.eye); f.c = c;
    this.taken.set.add(c);
  }

  /**
   * The person pointed out a corner. When its floor or ceiling shows, it is placed like any other. Behind cabinets only the direction is known, and
   * then the wall that leads to it, or the same corner tapped from another spot, says how far away it is. this.said becomes what came of it: placed, again or known.
   */
  tell(room, photo, told, found) {
    if (found.some(f => f.told)) { this.said = 'placed'; return; }
    this.said = null;
    const p = told.line; if (!p) return;
    const eye = photo.camera, d = direction(photo.matrix, photo.projection, p.x, p.y), way = Math.atan2(d.x, -d.z), ahead = (k, w) => toward(k, w, 1);
    const near = room.corners.filter(c => far(c, eye) > 0.3 && Math.abs(wrap(bearing(eye, c) - way)) < 0.045)[0];
    if (near) { near.told = true; this.said = 'known'; for (const s of room.sights) if (!s.done && this.passes(s, near)) s.done = true; return; }
    const shot = this.photos.length, beside = crossing({ eye, way }, room.runs.filter(r => shot - r.shot < 8), this.floorY);
    /** Where the line of sight crosses the line from a place in some direction, or null when it does not, or hardly turns away from it. */
    const cross = (from, w, least) => {
      const a = ahead({ x: 0, z: 0 }, way), b = ahead({ x: 0, z: 0 }, w), det = a.x * b.z - a.z * b.x; if (Math.abs(det) < 0.2) return null;
      const x = from.x - eye.x, z = from.z - eye.z, t = (x * b.z - z * b.x) / det, u = (x * a.z - z * a.x) / det;
      return t > 0.4 && t < 9 && u > least && u < 9 ? { x: eye.x + a.x * t, z: eye.z + a.z * t } : null;
    };
    // Walls that lead away from a corner to an end that is not known yet.
    const walls = room.corners.flatMap(c => [...(!c.next && c.rightWay !== null ? [{ c, right: true, at: cross(c, c.rightWay, 0.3) }] : []), ...(!room.prev(c) && c.leftWay !== null ? [{ c, right: false, at: cross(c, c.leftWay, 0.3) }] : [])]).filter(k => k.at);
    const one = walls.length && walls.every(k => far(k.at, walls[0].at) < 0.4), again = [...room.sights].reverse().filter(s => !s.done).map(s => ({ s, at: cross(s.eye, s.way, 0.4) })).find(k => k.at);
    // Walls follow the directions of the house, so a place where lines from two loose ends meet the line of sight is that corner.
    const lead = again || one ? [] : this.leads(room).flatMap(({ c, w }) => { const at = cross(c, w, 0.1); return at ? [{ c, at }] : []; }), block = this.onWall(room, eye, { x: Math.sin(way), y: 0, z: -Math.cos(way) }), deep = k => far(k, eye), clear = lead.filter(k => !block || deep(k.at) < deep(block) + 0.15);
    const pairs = clear.flatMap((k, i) => clear.slice(i + 1).filter(q => q.c !== k.c && far(q.at, k.at) < 0.2).map(q => middle(k.at, q.at))), meet = pairs.length && pairs.every(p => far(p, pairs[0]) < 0.3) ? pairs[0] : null;
    const at = beside ? { x: beside.x, z: beside.z } : again ? again.at : one ? { x: walls.reduce((s, k) => s + k.at.x, 0) / walls.length, z: walls.reduce((s, k) => s + k.at.z, 0) / walls.length } : meet;
    if (!at) {
      // How far away it is stays open. For the line on screen, the nearest place that fits is the best guess.
      const away = Math.min(...[...clear, ...walls].map(k => deep(k.at)).filter(d => d > 0.6), block ? deep(block) : 9);
      room.sights.push({ eye: { x: eye.x, z: eye.z }, way, done: false, shot, had: room.corners.filter(c => this.stands(c)).map(c => c.id), away: away < 9 ? away : 2.5 }); this.said = 'again'; return;
    }
    if (again) again.s.done = true;
    let c = room.corners.find(k => far(k, at) < 0.3);
    if (!c) { c = { id: `C${++this.count}`, ...at, weight: 0.2, guessed: 'told', next: null, leftWay: null, rightWay: null, leftEye: null, rightEye: null, eyes: [] }; room.corners.push(c); }
    Object.assign(c, { told: true, left: true, right: true, side: c.side || (SIDES[told.right_side] ? told.right_side : null) }); c.eyes.push(eye);
    for (const k of walls) if (k.c !== c && far(k.at, at) < 0.4) { if (k.right && !k.c.next && !room.prev(c)) k.c.next = c.id; else if (!k.right && !c.next && !room.prev(k.c)) c.next = k.c.id; }
    this.said = 'placed';
  }
  /** The ways in which walls may go on from corners that miss one: along the directions of the house, but not back along the wall that is there. */
  leads(room) {
    const walls = this.rooms.flatMap(r => r.walls()).map(([a, b]) => ({ angle: bearing(a, b), length: far(a, b) })); if (!walls.length) return [];
    const { turn } = mainTurn(walls), axes = [0, 1, 2, 3].map(k => turn + k * Math.PI / 2);
    return room.corners.flatMap(c => { const before = room.prev(c), next = room.corner(c.next), there = before || next; return before && next ? [] : axes.filter(w => !there || Math.abs(wrap(w - bearing(c, there))) > 0.5).map(w => ({ c, w })); });
  }
  /** The last line of sight to a corner that still needs a second look, or undefined. */
  get halfTold() { return this.halves[0]; }
  /** All of them, the newest first, and what the person pointed out before what pictures showed. */
  get halves() { return this.active.sights.filter(s => !s.done).reverse(); }
  /** Whether a corner was seen, and does not only follow from the drawing or the other walls. */
  stands(c) { return !c.est; }
  /** Whether a corner is the one that a direction was pointed out for. Both are only roughly right, by up to about a foot. */
  passes(s, c) { const d = far(s.eye, c), turn = Math.abs(wrap(bearing(s.eye, c) - s.way)); return d > 0.3 && turn < 0.3 && Math.sin(turn) * d < 0.35; }
  /** A corner that waits for a second look needs none once it was found in any other way. Ones that were there already before it was pointed out or seen are not it. */
  settle() { for (const r of this.rooms) for (const s of r.sights) if (!s.done && r.corners.some(c => this.stands(c) && !s.had.includes(c.id) && this.passes(s, c))) s.done = true; }

  /** How much of the stretch between two points has been in a picture of this room, and the first point that has not. */
  covered(room, a, b) {
    const photos = this.photos.filter(p => p.room === room.id), n = Math.max(4, Math.ceil(far(a, b) / 0.3));
    let hit = 0, gap = null;
    for (let i = 0; i <= n; i++) {
      const p = { x: a.x + (b.x - a.x) * i / n, y: this.floorY + 1.2, z: a.z + (b.z - a.z) * i / n };
      if (photos.some(k => { const q = inPicture(k, p); return q && q.x > -0.02 && q.x < 1.02; })) hit++; else gap ||= p;
    }
    return { share: hit / (n + 1), gap };
  }

  /** Takes what came from the drawing out of a room again, so that only what was seen or placed is left. */
  unfit(room) {
    room.fitted = false; room.ends = []; room.hunch = [];
    if (!room.drawing && !room.bridged) return;
    room.bridged = false;
    room.corners = [...room.corners.filter(c => !c.est), ...room.spare]; room.spare = [];
    for (const c of room.corners) if (c.own !== undefined) { c.next = room.corner(c.own) ? c.own : null; delete c.own; }
  }
  /**
   * Closes a room by its drawing: the drawing says how many corners there are and in what order, and what was seen says where they are. A corner that
   * was not seen gets est: 'crossed' when the walls beside it were, or 'guess'. A room that closes by itself with at least as many corners needs no drawing.
   */
  fit(room) {
    this.unfit(room);
    if (room.sure && room.outline()) return;
    if (!room.drawing) { if (this.live) this.bridge(room); return; }
    const n = room.drawing.corners.length, out = room.outline();
    if (out && out.length >= n) return;
    const list = room.corners, at = new Map();
    // Placed one after the other, clockwise, the corners follow the drawing from where it starts.
    if (this.hand) { for (const c of list) if (c.drawn != null) at.set(c, c.drawn); let i = null; for (const c of this.chain(room)) { i = c.drawn ?? (i === null ? room.drawing.start || 0 : (i + 1) % n); if (![...at].some(([k, v]) => k !== c && v === i)) at.set(c, i); } }
    else for (const c of list) if (c.anchor) at.set(c, c.drawn);
    const seen = list.map(c => ({ at: at.get(c), near: !this.hand && at.has(c), x: c.x, z: c.z, leftWay: c.leftWay, rightWay: c.rightWay, weight: c.weight, views: c.eyes.length, was: c.drawn, held: c.weight >= 4, sure: !!c.pinned || !!c.told })), faces = this.lies(room), fixed = faces?.sure ? faces.turn : null;
    // When the person turned the drawing, walls at its first corner that say otherwise were taken for each other.
    if (faces?.hand && faces.corner) { const k = seen[list.indexOf(faces.corner)], { corners } = room.drawing, [p, q, o] = [0, 1, n - 1].map(d => corners[(faces.corner.drawn + d) % n]), way = b => Math.atan2(b[0] - p[0], p[1] - b[1]) + faces.turn; if (k && [[k.rightWay, way(q)], [k.leftWay, way(o)]].some(([w, d]) => w !== null && Math.abs(wrap(w - d)) > 0.7)) k.leftWay = k.rightWay = null; }
    const to = fitDrawing(room.drawing, seen, fixed) || (fixed !== null && !faces.hand ? fitDrawing(room.drawing, seen) : null);
    if (!to) { if (this.live) this.bridge(room); return; }
    const all = to.at.map((p, i) => {
      const k = to.of.indexOf(i);
      if (k >= 0) return list[k];
      let id = `K${room.id}-${i}`; while (list.some(c => c.id === id)) id += 'b';
      return { id, x: p.x, z: p.z, est: p.from, guessed: 'told', weight: 0, next: null, left: true, right: true, leftWay: null, rightWay: null, leftEye: null, rightEye: null, eyes: [] };
    });
    for (const c of list) { c.own = c.next; if (!all.includes(c)) { c.next = null; if (!c.anchor) delete c.drawn; } }
    all.forEach((c, i) => {
      const side = room.drawing.picked?.[i] || (room.drawing.sides?.[i] !== 'wall' && room.drawing.sides?.[i]);
      c.drawn = i; c.next = all[(i + 1) % n].id;
      if (side) Object.assign(c, { side, sideSet: true, picked: true, keepWall: side === 'wall' });
    });
    room.corners = all; room.spare = list.filter(c => !all.includes(c)); room.fitted = true; this.slideGuesses(room); this.leaveOpen(room);
  }
  /**
   * The drawing says how many corners there are and which way the walls run, never how long they are. So a corner of which the place would rest on its proportions
   * is left out, and the walls that go there stay open: ends has where each starts and which way it goes, and hunch where the missing corners may be, only to know where to look.
   */
  leaveOpen(room) {
    const out = new Set(room.corners.filter(c => c.est === 'guess')); if (!out.size) return;
    room.hunch = [...out].map(({ id, x, z, drawn }) => ({ id, x, z, drawn }));
    for (const [a, b] of room.walls()) if (out.has(a) !== out.has(b)) { const [at, to] = out.has(b) ? [a, b] : [b, a]; room.ends.push({ id: at.id, way: bearing(at, to), side: a.side }); }
    room.corners = room.corners.filter(c => !out.has(c)); for (const c of room.corners) if (!room.corner(c.next)) c.next = null;
  }
  /**
   * A wall that is only guessed from the drawing moves to where doors and openings were seen standing on the floor, when pictures agree on that. One edge of a
   * door is enough for it: the door is on some wall, and no wall that was seen runs there.
   */
  slideGuesses(room) {
    const list = room.outline(); if (this.hand || this.trace || !room.drawing || !list?.some(c => c.est)) return;
    const spots = room.sightings.filter(s => s.type !== 'window').flatMap(s => [s.left, s.right].flatMap(dir => { const p = dir && hitHorizontal({ origin: s.eye, dir }, this.floorY, 8); return p ? [{ x: p.x, z: p.z, eye: s.eye, shot: s.shot }] : []; }));
    // So does the line where a wall meets the floor.
    for (const k of room.runs) for (const p of k.on) spots.push({ ...p, eye: k.eye, shot: k.shot, run: bearing(...k.on) });
    if (spots.length < 2) return;
    const walls = room.walls().map(([a, b]) => { const l = far(a, b) || 1, ux = (b.x - a.x) / l, uz = (b.z - a.z) / l; return { a, b, l, guess: !!a.est && !!b.est, off: p => (p.x - a.x) * uz - (p.z - a.z) * ux, along: p => (p.x - a.x) * ux + (p.z - a.z) * uz, nx: uz, nz: -ux }; });
    const near = (w, p) => Math.abs(w.off(p)) < 0.35 && w.along(p) > -0.35 && w.along(p) < w.l + 0.35;
    const loose = spots.filter(p => !walls.some(w => !w.guess && near(w, p))), middle = l => [...l].sort((a, b) => a - b)[l.length >> 1];
    for (const w of walls.filter(w => w.guess)) {
      // Seen from inside the room, and with no other guessed wall closer to it.
      // A door in a corner could be on either wall. Then the edge of the floor that the phone saw in one picture tells.
      const edge = room.edges.map(pts => { const d = middle(pts.map(w.off)), on = pts.filter(p => Math.abs(w.off(p) - d) < 0.1).map(w.along); return on.length > 2 && Math.max(...on) - Math.min(...on) > 0.35 ? d : null; }).filter(d => d !== null), told = p => edge.some(d => Math.abs(w.off(p) - d) < 0.12);
      const mine = spots.filter(p => p.run === undefined ? loose.includes(p) || told(p) : Math.abs(Math.sin(p.run - bearing(w.a, w.b))) < 0.15).filter(p => w.along(p) > -0.35 && w.along(p) < w.l + 0.35 && Math.abs(w.off(p)) < Math.min(1.8, 0.45 * Math.max(...walls.map(k => k.l))) && walls.every(k => k === w || !k.guess || Math.abs(k.off(p)) >= Math.abs(w.off(p))) && Math.sign(w.off(p.eye)) === -1 && w.off(p.eye) < w.off(p) - 0.3).map(p => ({ d: w.off(p), shot: p.shot })).sort((a, b) => a.d - b.d);
      const mid = mine[mine.length >> 1]?.d, same = mine.filter(k => Math.abs(k.d - mid) < 0.15); if (new Set(same.map(k => k.shot)).size < 2 || same.length < 0.6 * mine.length) continue;
      const d = same.reduce((s, k) => s + k.d, 0) / same.length; for (const c of [w.a, w.b]) { c.x += w.nx * d; c.z += w.nz * d; }
      // Its ends are known now where the wall beside it starts at a corner that was seen.
      if (!room.prev(w.a)?.est) w.a.est = 'crossed'; if (!room.corner(w.b.next)?.est) w.b.est = 'crossed';
    }
  }

  /**
   * How the drawing of a room is turned, as { turn, sure, hand, corner }, or null before its first corner is placed. dial is where the person is turning it
   * right now, and lead a corner to take for the first one while that is not placed. What they dialed stays as it is, except close to the walls that were seen: then it lines up with those, and has line set.
   */
  lies(room = this.active, dial = null, lead = null) {
    const a = room.drawing && room.corners.find(c => c.anchor) || lead; if (!room.drawing || !room.begun) return null;
    // Doorways, openings and stairs show how the walls run too, by where they stand on the floor.
    const floor = (eye, dir) => dir && hitHorizontal({ origin: eye, dir }, this.floorY, 8), sides = room.sightings.filter(s => s.type !== 'window').flatMap(s => { const p = floor(s.eye, s.left), q = floor(s.eye, s.right); return p && q && far(p, q) > 0.5 && far(p, q) < 6 ? [bearing(p, q)] : []; });
    const ways = [...room.corners.filter(c => c !== a && !c.est).flatMap(c => [c.leftWay, c.rightWay]).filter(w => w !== null), ...sides], rough = dial ?? room.turned ?? (a ? null : room.looked), exact = dial !== null || room.turned !== null && room.exact;
    if (rough !== null) {
      // The person turns it by quarters, so the walls say how it lies exactly.
      const all = [...ways, ...(a ? [a.leftWay, a.rightWay].filter(w => w !== null) : [])], { corners } = room.drawing, flat = corners.some((c, i) => { const b = corners[(i + 1) % corners.length]; return c[0] === b[0] || c[1] === b[1]; });
      const near = all.length && flat ? [0, 1, 2, 3].map(q => wrap(mainTurn(all.map(angle => ({ angle, length: 1 }))).turn + q * Math.PI / 2)).sort((p, q) => Math.abs(wrap(p - rough)) - Math.abs(wrap(q - rough)))[0] : rough;
      const off = Math.abs(wrap(near - rough)), line = all.length > 0 && flat && (!exact || off < 0.07 || off < 0.17 && all.length > 5);
      return { turn: line || !exact ? near : rough, sure: dial !== null || room.turned !== null, hand: dial !== null || room.turned !== null, corner: a, line };
    }
    if (!a) return null;
    // Before this room shows how its walls run, the rest of the house does.
    const house = this.rooms.filter(r => r !== room).flatMap(r => r.walls().filter(([p, q]) => far(p, q) > 0.8).map(([p, q]) => bearing(p, q)));
    const at = facing(room.drawing, a.anchor ? a.drawn ?? (room.drawing.start || 0) : room.drawing.start || 0, { rightWay: a.rightWay, leftWay: a.leftWay, eye: a.eyes[0] && far(a, a.eyes[0]) > 0.2 ? bearing(a, a.eyes[0]) : null, ways: ways.length ? ways : house });
    return at && { ...at, hand: false, corner: a };
  }

  /**
   * Closes the last gaps of a walkthrough room when there is a way that uses every corner: straight along the lines of the house, and with at most
   * one corner that is missing, where the walls beside it cross. Such a corner is only a guess until it is seen. With loose, it finds the shortest way
   * that makes a whole room, also with more corners missing or a wall that is not straight. That is only shown, and counts when the person agrees.
   */
  bridge(room, loose = false) {
    const starts = room.corners.filter(c => !room.prev(c)), runs = starts.map(c => { const list = []; for (let k = c; k && !list.includes(k); k = room.corner(k.next)) list.push(k); return list; });
    if (!runs.length || runs.length > (loose ? 7 : 5) || room.corners.length < 3 || runs.reduce((n, r) => n + r.length, 0) !== room.corners.length) return;
    const walls = room.walls().map(([a, b]) => ({ angle: bearing(a, b), length: far(a, b) })); if (walls.length < 2) return;
    const { turn } = mainTurn([...walls, ...this.rooms.filter(r => r !== room).flatMap(r => r.walls()).map(([a, b]) => ({ angle: bearing(a, b), length: far(a, b) }))]), off = (w, v) => Math.abs(wrap(w - v)), axes = [0, 1, 2, 3].map(k => turn + k * Math.PI / 2), before = new Map(room.walls().map(([a, b]) => [b, a]));
    // Where a wall goes that was not seen is open, but it does not run back along the wall before it.
    const leaves = (a, w) => a.rightWay === null ? !before.has(a) || off(w, bearing(a, before.get(a))) > 0.5 : off(a.rightWay, w) < 0.3, enters = (b, w) => b.leftWay === null ? !b.next || off(w, bearing(b, room.corner(b.next))) > 0.5 : off(b.leftWay, w) < 0.3;
    const faces = (a, b) => [a.rightEye, b.leftEye].every(e => !e || (b.x - a.x) * (e.z - a.z) - (b.z - a.z) * (e.x - a.x) > 0);
    const whole = poly => area(poly) > 1 && poly.every((p, i) => poly.every((q, j) => { const r = poly[(i + 1) % poly.length], s = poly[(j + 1) % poly.length], t = (u, v, k) => (v.x - u.x) * (k.z - u.z) - (v.z - u.z) * (k.x - u.x); return p === q || r === q || s === p || !(t(p, r, q) * t(p, r, s) < 0 && t(q, s, p) * t(q, s, r) < 0); }));
    /** The ways to get from the end of one run to the start of another: [] straight on, or [corner]. */
    const ways = (a, b) => {
      const w = bearing(a, b), d = far(a, b), near = Math.max(0.05, Math.atan(0.2 / d));
      if (d > 0.1 && axes.some(k => off(k, w) < Math.min(0.15, near) || off(k, w) < 0.14 && (a.rightWay !== null || b.leftWay !== null)) && leaves(a, w) && enters(b, w + Math.PI) && faces(a, b)) return [[]];
      return axes.flatMap(k => { const ux = Math.sin(k), uz = -Math.cos(k), l = (b.x - a.x) * ux + (b.z - a.z) * uz, x = { x: a.x + ux * l, z: a.z + uz * l }; return l > 0.15 && far(x, b) > 0.15 && leaves(a, k) && enters(b, bearing(b, x)) && faces(a, x) && faces(x, b) ? [[x]] : []; });
    };
    if (loose) {
      // A wall that nobody saw follows the directions of the house: with one corner on the way, or with a step halfway when both ends point the same way.
      // It is slanted only when what was seen at one of its ends says so, or as a last resort.
      const join = (a, b) => [[], ...axes.slice(0, 2).flatMap(k => {
        const ux = Math.sin(k), uz = -Math.cos(k), l = (b.x - a.x) * ux + (b.z - a.z) * uz, to = s => ({ x: a.x + ux * s, z: a.z + uz * s }), x = to(l), m = to(l / 2), side = far(x, b);
        return Math.abs(l) > 0.15 && side > 0.15 ? [[x], ...(Math.abs(l) > 0.6 ? [[m, { x: m.x + b.x - x.x, z: m.z + b.z - x.z }]] : [])] : [];
      })].map(w => {
        const v = bearing(a, b), level = w.length || Math.min(...axes.map(k => off(k, v))) * far(a, b) < 0.16 || axes.some(k => off(k, v) < 0.035), told = !level && [[a.rightWay, v], [b.leftWay, v + Math.PI]].some(([s, t]) => s != null && off(s, t) < 0.15 && !axes.some(k => off(k, s) < 0.2));
        const all = [a, ...w, b], seen = (leaves(a, bearing(a, all[1])) ? 0 : 2) + (enters(b, bearing(b, all.at(-2))) ? 0 : 2) + all.slice(1).filter((p, i) => !faces(all[i], p)).length * 2;
        return { w, cost: all.slice(1).reduce((n, p, i) => n + far(all[i], p), 0) + 0.5 * w.length + (w.length > 1 ? 0.5 : 0) + seen + (level ? 0 : told ? 0.5 : 20) };
      }).sort((p, q) => p.cost - q.cost);
      const ties = new Map(), tie = (a, b) => { const k = `${a.id} ${b.id}`; if (!ties.has(k)) ties.set(k, join(a, b)); return ties.get(k); };
      let best = null, steps = 0; const go = (used, path, links, cost) => {
        if (best && cost >= best.cost || ++steps > 20000) return;
        const a = path.at(-1);
        if (used.length === runs.length) { for (const k of tie(a, path[0])) if (!(best && cost + k.cost >= best.cost) && whole([...path, ...k.w])) best = { links: [...links, [a, k.w, path[0]]], cost: cost + k.cost }; return; }
        for (const { r, k } of runs.filter(r => !used.includes(r)).flatMap(r => tie(a, r[0]).map(k => ({ r, k }))).sort((p, q) => p.k.cost - q.k.cost)) go([...used, r], [...path, ...k.w, ...r], [...links, [a, k.w, r[0]]], cost + k.cost);
      };
      go([runs[0]], runs[0], [], 0);
      if (best) this.tieUp(room, best.links);
      return;
    }
    const found = [], go = (used, path, links, guess, length) => {
      const a = path.at(-1);
      if (used.size === runs.length) { for (const w of ways(a, path[0])) if (w.length + guess < 2 && whole([...path, ...w])) found.push({ links: [...links, [a, w, path[0]]], guess: guess + w.length, length: length + far(a, path[0]) }); return; }
      for (const r of runs) if (!used.has(r)) for (const w of ways(a, r[0])) if (w.length + guess < 2) go(new Set([...used, r]), [...path, ...w, ...r], [...links, [a, w, r[0]]], guess + w.length, length + far(a, r[0]));
    };
    go(new Set([runs[0]]), runs[0], [], 0, 0);
    found.sort((p, q) => p.guess - q.guess || p.length - q.length);
    // Two ways with a missing corner each are as likely, so neither is shown.
    const [best, other] = found; if (!best || best.guess && other && other.length < best.length * 1.3) return;
    this.tieUp(room, best.links);
  }
  /** Joins the ends of walls, each straight or by way of corners that were not seen. */
  tieUp(room, links) {
    for (const c of room.corners) c.own = c.next;
    room.bridged = true; room.dashed = new Set(links.map(([a]) => a.id));
    let n = 0;
    for (const [a, way, b] of links) { let from = a; for (const x of way) {
      let id = `K${room.id}-x${n++ || ''}`; while (room.corner(id)) id += 'b'; from.next = id; room.dashed.add(id);
      room.corners.push(from = { id, ...x, est: 'guess', guessed: 'told', weight: 0, next: null, left: true, right: true, leftWay: null, rightWay: null, leftEye: null, rightEye: null, eyes: [] });
    } from.next = b.id; }
  }

  /** Closes an open room of a walkthrough the likeliest way, only while use runs. */
  withIdea(room, use, straight = false) {
    if (!this.live || this.hand || room.corners.length < 3 || room.outline() || room.fitted) return use(false);
    this.bridge(room, true);
    const closed = room.bridged, were = this.rooms.flatMap(r => r.corners).filter(c => !c.est || !room.corners.includes(c)).map(c => ({ c, x: c.x, z: c.z }));
    if (closed) { if (straight) this.fitSquare(); this.placeOpenings(room); }
    try { return use(closed); } finally { if (closed) { for (const { c, x, z } of were) Object.assign(c, { x, z }); this.unfit(room); this.placeOpenings(room); } }
  }
  /** The walls that would close an open room, as pairs of places, or null. They are shown as dashed lines. */
  idea(room) {
    const k = `${this.log.length} ${room.corners.map(c => `${c.x.toFixed(3)} ${c.z.toFixed(3)} ${c.next}`)}`;
    if (room.ideaOf !== k) { room.ideaOf = k; room.ideaIs = this.withIdea(room, closed => closed ? room.walls().filter(([a]) => room.dashed.has(a.id)).map(w => w.map(({ x, z, est }) => ({ x, z, est }))) : null); }
    return room.ideaIs;
  }
  /** The person says that the dashed lines are right, so they stay, and later pictures add no corners to this room. */
  accept(room) {
    if (!room.outline() && this.live && !room.fitted) this.bridge(room, true);
    if (!room.outline()) return; // Nothing to agree with.
    for (const c of room.corners) { delete c.own; if (c.est) Object.assign(c, { est: null, guessed: false, weight: 4, pinned: !!this.live }); }
    room.bridged = false; if (this.live) { room.spare = []; room.sure = true; }
  }
  /** Before one view is read again: what was known about the windows and doors in it goes, and its corners may move. */
  forget(room, photo, seen) {
    // Of one that is cut off now, the other edge follows from how wide it was.
    const whole = new Map(), toward = (o, e) => o[e] && this.onWall(room, photo.camera, direction(photo.matrix, photo.projection, o[e].x, o[e].y));
    for (const o of seen.openings || []) {
      const p = ['door', 'window'].includes(o.type) && !(o.left && o.right) && toward(o, o.left ? 'left' : 'right'); if (!p) continue;
      const w = p.from, e = room.corner(w.next), l = far(w, e), ux = (e.x - w.x) / l, uz = (e.z - w.z) / l, edge = o.left ? 'a' : 'b', k = room.openings.filter(k => k.mid && k.type === o.type && Math.abs((k.mid.x - w.x) * uz - (k.mid.z - w.z) * ux) < 0.3).sort((x, y) => far(x[edge], p) - far(y[edge], p))[0];
      if (!k || far(k[edge], p) > 0.8) continue;
      const by = far(k.a, k.b) * (o.left ? 1 : -1), d = { x: p.x + ux * by - photo.camera.x, y: p.y - photo.camera.y, z: p.z + uz * by - photo.camera.z }, n = Math.hypot(d.x, d.y, d.z);
      whole.set(o, { [o.left ? 'right' : 'left']: { x: d.x / n, y: d.y / n, z: d.z / n } });
    }
    const inView = p => { const q = p && inPicture(photo, p); return !!q && q.x > 0.02 && q.x < 0.98 && q.y > 0 && q.y < 1; };
    for (const c of room.corners) if (!c.pinned && !c.est && inView({ x: c.x, y: this.floorY, z: c.z })) c.weight *= 0.1;
    room.sightings = room.sightings.filter(s => {
      if (isStairs(s.type)) return true;
      const ends = [s.left, s.right].map(d => d && this.onWall(room, s.eye, d)).filter(Boolean); if (!ends.length) return true;
      const p = { x: 0, y: 0, z: 0 }; for (const e of ends) for (const k of ['x', 'y', 'z']) p[k] += e[k] / ends.length;
      const d = { x: p.x - photo.camera.x, y: p.y - photo.camera.y, z: p.z - photo.camera.z }, l = Math.hypot(d.x, d.y, d.z) || 1, front = this.onWall(room, photo.camera, { x: d.x / l, y: d.y / l, z: d.z / l });
      return !(inView(p) && front && far(front, p) < 0.4);
    });
    return whole;
  }
  /**
   * How far the windows and doors in a picture are from where they were drawn, when they all say the same: { count, by, move } with by in meters along
   * the wall, or null. Corners say it better, but in a kitchen they are often behind cabinets.
   */
  slipped(photo, seen) {
    const r = this.active, all = [];
    for (const o of seen.openings || []) {
      if (!['door', 'window'].includes(o.type) || !o.left || !o.right) continue;
      const [a, b] = [o.left, o.right].map(p => this.onWall(r, photo.camera, direction(photo.matrix, photo.projection, p.x, p.y))); if (!a || !b || a.from !== b.from) continue;
      const w = a.from, e = r.corner(w.next), l = far(w, e), ux = (e.x - w.x) / l, uz = (e.z - w.z) / l, t = p => (p.x - w.x) * ux + (p.z - w.z) * uz, off = p => Math.abs((p.x - w.x) * uz - (p.z - w.z) * ux), here = (t(a) + t(b)) / 2;
      const k = r.openings.filter(k => k.mid && k.type === o.type && off(k.mid) < 0.3).map(k => ({ k, d: here - t(k.mid) })).sort((p, q) => Math.abs(p.d) - Math.abs(q.d))[0];
      if (k && Math.abs(k.d) < 1.2) all.push({ d: k.d, ux, uz });
    }
    if (!all.length) return null;
    const by = all.reduce((s, k) => s + k.d, 0) / all.length, { ux, uz } = all[0];
    if (Math.abs(by) < 0.08 || all.some(k => k.ux !== ux || k.uz !== uz || Math.abs(k.d - by) > 0.12)) return null;
    return { count: all.length, by, move: { turn: 0, x: photo.camera.x, z: photo.camera.z, dx: ux * by, dz: uz * by } };
  }

  /** Joins corners by a wall when a flat wall was seen leaving one and reaching the other, with nothing unseen between. */
  link(room) {
    for (let again = true; again;) {
      again = false;
      // In a walkthrough the shortest gap closes first, so a far corner does not take the place of a near one.
      const pairs = room.corners.flatMap(a => { const next = this.partner(room, a); return next ? [{ a, next, d: far(a, next) }] : []; });
      for (const { a, next } of this.live ? pairs.sort((p, q) => p.d - q.d) : pairs) {
        if (this.partner(room, a) !== next) continue;
        const old = room.corner(a.next);
        // In a walkthrough two corners whose walls point at each other are joined early. A corner found between them later splits the wall.
        const straight = this.live && a.right && next.left && [[a.rightWay, bearing(a, next)], [next.leftWay, bearing(next, a)]].every(([way, to]) => way === null || Math.abs(wrap(way - to)) < 0.1);
        if (!straight && this.covered(room, a, next).gap) continue;
        a.next = next.id;
        // A corner found between two joined ones splits their wall.
        if (old && !next.next) next.next = old.id;
        again = true;
        if (this.live) break;
      }
    }
  }
  /** The free corner that the wall to the right of a must lead to, or undefined. */
  partner(room, a) {
    const old = room.corner(a.next), agrees = (p, q, angle, most = 0.18) => angle === null || Math.abs(wrap(bearing(p, q) - angle)) < Math.max(most, this.live ? Math.atan(most * 1.2 / far(p, q)) : 0); // Over a short wall, a few inches are many degrees.
    // A wall seen at both ends, or one that points straight at the other corner from either end.
    const joined = n => (a.right && n.left && (a.rightWay !== null || n.leftWay !== null)) || (a.rightWay !== null && agrees(a, n, a.rightWay, 0.12)) || (n.leftWay !== null && agrees(n, a, n.leftWay, 0.12));
    // Seen from inside, a room lies to the right of the line from each corner to the next.
    const faces = (n, eye) => !eye || (n.x - a.x) * (eye.z - a.z) - (n.z - a.z) * (eye.x - a.x) > 0;
    return room.corners.filter(n => n !== a && n !== old && !room.prev(n) && n.next !== a.id && joined(n) && agrees(a, n, a.rightWay) && agrees(n, a, n.leftWay)
      && faces(n, a.rightEye) && faces(n, n.leftEye) && (!old || far(a, n) < far(a, old))).sort((p, q) => far(a, p) - far(a, q))[0];
  }

  /** Where a line of sight meets the nearest wall, as { x, y, z, from } with the corner that wall starts at, or null. */
  onWall(room, eye, dir) {
    let best = null;
    for (const [a, b] of room.walls()) {
      const wx = b.x - a.x, wz = b.z - a.z, det = dir.x * wz - dir.z * wx;
      if (Math.abs(det) < 1e-6) continue;
      const t = ((a.x - eye.x) * wz - (a.z - eye.z) * wx) / det, u = ((a.x - eye.x) * dir.z - (a.z - eye.z) * dir.x) / det;
      if (t > 0.2 && u > -0.05 && u < 1.05 && (!best || t < best.t)) best = { t, x: eye.x + t * dir.x, y: eye.y + t * dir.y, z: eye.z + t * dir.z, from: a };
    }
    return best;
  }

  /**
   * Places every door and window seen so far on the walls known now. Done again after each picture, because a
   * window can only be placed once its wall is known.
   */
  /**
   * In a walkthrough the same window is seen many times, also cut off, from far away or read together with the one beside it. All those looks
   * together say where it is, so one that is off changes little. Returns what they agree on as found, and the sightings that need the simpler way as rest.
   */
  agreeOn(room) {
    const rest = [], looks = [];
    for (const s of room.sightings) {
      const ends = ['door', 'window'].includes(s.type) ? [s.left, s.right].map(d => d && this.onWall(room, s.eye, d)) : [], [p, q] = ends, one = p || q, w = one && one.from;
      if (!one || p && q && p.from !== q.from || s.left && !p || s.right && !q) { rest.push(s); continue; }
      const e = room.corner(w.next), l = far(w, e), ux = (e.x - w.x) / l, uz = (e.z - w.z) / l, t = k => k ? (k.x - w.x) * ux + (k.z - w.z) * uz : null;
      // A look from nearby and straight on is the most exact.
      const sure = k => k ? Math.abs((k.x - s.eye.x) * uz - (k.z - s.eye.z) * ux) / Math.max(0.3, far(k, s.eye)) ** 2 : 0;
      const [a, b] = [t(p), t(q)]; if (a !== null && b !== null && (b - a < 0.3 || b - a > 6)) continue;
      looks.push({ s, w, ux, uz, type: s.type, a, b, sureA: sure(p), sureB: sure(q), low: s.type === 'window' ? ((p || q).y + (q || p).y) / 2 - this.floorY : null, top: s.top && this.onWall(room, s.eye, s.top), sureTop: 1 / Math.max(1, far(one, s.eye)) ** 2 });
    }
    const found = [], best = list => { const all = list.filter(k => k.at !== null).sort((x, y) => x.at - y.at), half = all.reduce((n, k) => n + k.sure, 0) / 2; let n = 0; return all.find(k => (n += k.sure) >= half)?.at ?? all.at(-1)?.at ?? null; }, mid = list => { const k = list.filter(v => v !== null).sort((x, y) => x - y); return k.length ? k[k.length >> 1] : null; };
    for (const key of new Set(looks.map(k => `${k.w.id} ${k.type}`))) {
      const mine = looks.filter(k => `${k.w.id} ${k.type}` === key), { w, ux, uz, type } = mine[0], gaps = [], groups = [], halves = [];
      // Two in one picture with a post between them are two, also when other pictures took them for one.
      for (const p of mine) for (const q of mine) if (p !== q && p.s.shot === q.s.shot && p.b !== null && q.a !== null && q.a - p.b > 0.02 && q.a - p.b < 0.8) gaps.push((p.b + q.a) / 2);
      for (const k of mine) {
        const over = k.a !== null && k.b !== null && gaps.some(g => g > k.a + 0.2 && g < k.b - 0.2);
        if (k.a === null || k.b === null || over) { for (const e of ['a', 'b']) if (k[e] !== null) halves.push({ k, e, at: k[e], sure: k[e === 'a' ? 'sureA' : 'sureB'] }); continue; }
        const fit = g => Math.max(Math.abs(g.a - k.a), Math.abs(g.b - k.b)), g = groups.filter(g => fit(g) < 0.4 && Math.min(g.b, k.b) - Math.max(g.a, k.a) > 0.5 * Math.max(g.b - g.a, k.b - k.a)).sort((x, y) => fit(x) - fit(y))[0] || (groups.push({ list: [], lefts: [], rights: [] }), groups.at(-1));
        g.list.push(k); g.lefts.push({ at: k.a, sure: k.sureA }); g.rights.push({ at: k.b, sure: k.sureB }); g.a = best(g.lefts); g.b = best(g.rights);
      }
      for (const h of halves) {
        const g = groups.map(g => ({ g, d: Math.abs(g[h.e] - h.at) })).filter(k => k.d < 0.4).sort((x, y) => x.d - y.d)[0]?.g;
        if (g) { g[h.e === 'a' ? 'lefts' : 'rights'].push(h); g.more = (g.more || 0) + 0.5; } else if (!groups.some(g => h.at > g.a - 0.4 && h.at < g.b + 0.4) && (h.k.a === null || h.k.b === null)) rest.push(h.k.s);
      }
      const votes = g => g.list.length + (g.more || 0), kept = [];
      for (const g of groups) { g.a = best(g.lefts); g.b = best(g.rights); }
      for (const g of groups.filter(g => g.b - g.a > 0.3).sort((x, y) => votes(y) - votes(x) || y.list.at(-1).s.shot - x.list.at(-1).s.shot)) if (!kept.some(k => Math.min(k.b, g.b) - Math.max(k.a, g.a) > 0.3 * Math.min(k.b - k.a, g.b - g.a))) kept.push(g);
      for (const g of kept) {
        const at = t => ({ x: w.x + ux * t, z: w.z + uz * t }), ids = g.list.map(k => k.s.id), high = mid(g.list.map(k => k.top ? k.top.y - this.floorY : null));
        found.push({ id: ids.find(id => room.leadsTo.has(id)) || ids[0], type, agreed: true, a: at(g.a), b: at(g.b), low: mid(g.list.map(k => k.low)), high, leads: g.list.some(k => k.s.leads),
          looks: { lows: g.list.filter(k => k.low !== null).map(k => ({ at: k.low, sure: Math.max(k.sureA, k.sureB) })), highs: g.list.filter(k => k.top).map(k => ({ at: k.top.y - this.floorY, sure: k.sureTop })), wide: Math.min(...[g.lefts, g.rights].map(l => l.reduce((n, k) => n + k.sure, 0))) } });
      }
    }
    return { found, rest: room.sightings.filter(s => rest.includes(s)) };
  }
  ownSize(room, m) { return room.retyped.filter(t => topic(t) === 'size' && far(t, m) < 0.5).at(-1)?.type === 'own size'; }
  /**
   * Windows on one wall are nearly always the same size and at the same height. Those that come out close share one width, bottom and top, from all looks at them, where the clearest count most. One that clearly
   * differs stays as it is, and so does one that the person drew or said has its own size.
   */
  matchWindows(room, found, tall) {
    const walls = room.walls().map(([a, b]) => ({ a, l: far(a, b), ux: (b.x - a.x) / far(a, b), uz: (b.z - a.z) / far(a, b) })), sets = [];
    const told = m => this.ownSize(room, m) || room.retyped.some(t => topic(t) === 'type' && far(t, m) < 0.6);
    const sane = k => ({ low: k.low > 0 && k.low < tall - 0.3 ? k.low : null, high: k.high > Math.max(k.low || 0, 0) + 0.3 && k.high < tall + 0.1 ? k.high : null });
    for (const k of found) {
      if (k.type !== 'window' || k.fixed || !k.a || !k.b || told(middle(k.a, k.b))) continue;
      const m = middle(k.a, k.b), on = walls.map(w => { const x = m.x - w.a.x, z = m.z - w.a.z; return { w, t: x * w.ux + z * w.uz, off: Math.abs(x * w.uz - z * w.ux) }; }).filter(p => p.off < 0.3 && p.t > 0 && p.t < p.w.l).sort((p, q) => p.off - q.off)[0]; if (!on) continue;
      const one = { k, ...on, wide: far(k.a, k.b), ...sane(k), looks: k.looks || { lows: [{ at: k.low, sure: 0.2 }], highs: [{ at: k.high, sure: 0.2 }], wide: 0.2 } };
      const close = (p, q, most) => p === null || q === null || Math.abs(p - q) < most, set = sets.find(s => s[0].w === on.w && s.every(o => close(o.wide, one.wide, Math.max(0.12, 0.15 * Math.max(o.wide, one.wide))) && close(o.low, one.low, 0.15) && close(o.high, one.high, 0.25)));
      if (set) set.push(one); else sets.push([one]);
    }
    // Each look counts by how clear it was, and one that is far off from the rest does not count.
    const mean = list => { const all = list.filter(k => k.sure > 0), mid = middleOf(all.map(k => k.at)), near = all.filter(k => Math.abs(k.at - mid) < 0.25), w = near.reduce((n, k) => n + k.sure, 0); return w ? near.reduce((n, k) => n + k.at * k.sure, 0) / w : null; };
    for (const set of sets.filter(s => s.length > 1)) {
      const wide = mean(set.map(o => ({ at: o.wide, sure: o.looks.wide || 0.01 }))), [low, high] = ['low', 'high'].map(e => mean(set.filter(o => o[e] !== null).flatMap(o => o.looks[`${e}s`])));
      for (const { k, w, t, l = w.l } of set) {
        const from = Math.max(0, Math.min(l - wide, t - wide / 2)), at = d => ({ x: w.a.x + w.ux * d, z: w.a.z + w.uz * d });
        Object.assign(k, { a: at(from), b: at(from + wide), low: low ?? k.low, high: high ?? k.high, matched: true });
      }
    }
  }
  placeOpenings(room) {
    const tall = Number.isNaN(room.height) ? 2.44 : room.height, spot = c => ({ x: c.x, z: c.z });
    // A side that is not a wall is an opening from one corner to the next.
    const sides = room.walls().filter(([a]) => a.side && a.side !== 'wall').map(([a, b]) => ({ id: `S${a.id}`, type: a.side, side: true, a: spot(a), b: spot(b), low: 0, high: a.side === 'wide opening' ? tall : null, fixed: true, leads: a.side === 'wide opening' }));
    let found = [...sides, ...room.fixed.map(k => ({ ...k, fixed: true, leads: false }))], near = (p, q) => p && q && far(p, q) < 0.5, group = t => t === 'wide opening' ? 'door' : isStairs(t) ? 'stairs' : t;
    const agreed = this.live ? this.agreeOn(room) : { found: [], rest: room.sightings };
    found.push(...agreed.found.filter(k => !found.some(o => o.fixed && group(o.type) === group(k.type) && near(middle(o.a, o.b), middle(k.a, k.b)))));
    for (const s of agreed.rest) {
      const floor = dir => { const p = hitHorizontal({ origin: s.eye, dir }, this.floorY, 9); return p && { ...p, y: this.floorY }; };
      const hit = dir => !dir ? null : isStairs(s.type) ? floor(dir) || this.onWall(room, s.eye, dir) : this.onWall(room, s.eye, dir) || (s.type === 'window' ? null : floor(dir));
      const a = hit(s.left), b = hit(s.right), top = s.top && !isStairs(s.type) ? this.onWall(room, s.eye, s.top) : null;
      if ((!a && !b) || (a && b && (far(a, b) < 0.3 || far(a, b) > 6))) continue;
      const mid = a && b && { x: (a.x + b.x) / 2, z: (a.z + b.z) / 2 };
      let k = found.find(o => group(o.type) === group(s.type) && (near(o.a, a) || near(o.b, b) || mid && o.a && o.b && near({ x: (o.a.x + o.b.x) / 2, z: (o.a.z + o.b.z) / 2 }, mid)));
      // A room rarely has two flights close together, and their ends are hard to place, so nearby stairs are the same ones.
      if (!k && isStairs(s.type)) k = found.find(o => isStairs(o.type) && [o.a, o.b, o.a && o.b && middle(o.a, o.b)].some(p => p && [a, b, mid].some(q => q && far(p, q) < 1.2)));
      if (k?.fixed || k?.agreed) continue;
      if (!k) found.push(k = { id: s.id, type: s.type, a: null, b: null, low: null, high: null, leads: false });
      k.a = a || k.a; k.b = b || k.b; k.leads ||= s.leads;
      if (s.type === 'window' && (a || b)) k.low = ((a || b).y + (b || a).y) / 2 - this.floorY;
      if (top) k.high = top.y - this.floorY;
    }
    // One picture may show only the left side of a door and another only the right.
    for (const k of found.filter(o => o.a && !o.b)) {
      const m = found.filter(o => !o.a && group(o.type) === group(k.type) && far(o.b, k.a) < (k.type === 'door' ? 1.4 : 4)).sort((p, q) => far(p.b, k.a) - far(q.b, k.a))[0];
      if (m) { k.b = m.b; k.leads ||= m.leads; k.low ??= m.low; k.high ??= m.high; found.splice(found.indexOf(m), 1); }
    }
    if ((this.hand || this.trace || this.live) && room.outline()) found = this.tidy(room, this.onStairs(room, found));
    this.matchWindows(room, found, tall);
    const usual = { window: [0.9, 2], stairs: [0, 0.36], 'stairs down': [0, 0.36], railing: [0, 0.95] };
    for (const k of found) {
      const [low, high] = usual[k.type] || [0, 2.03];
      // Heights that make no sense fall back to the usual ones.
      k.low = k.type === 'window' && k.low > 0 && k.low < tall - 0.3 ? k.low : low;
      k.high = !isOpen(k.type) && k.high > Math.max(k.low + 0.3, k.type === 'window' ? 0 : 1.7) && k.high < tall + 0.1 ? Math.min(k.high, tall) : Math.max(high, k.low + 0.3);
    }
    // Pictures may not agree on whether a doorway has a door in it, so most of them decide.
    const votes = room.sightings.filter(s => s.type === 'door' && s.open !== undefined).map(s => { const ends = [s.left, s.right].map(d => d && this.onWall(room, s.eye, d)).filter(Boolean); return { s, x: ends.reduce((n, p) => n + p.x, 0) / ends.length, z: ends.reduce((n, p) => n + p.z, 0) / ends.length, slack: ends.length > 1 ? 0.5 : 0.8 }; });
    for (const k of found) if (k.type === 'door' && k.a && k.b) k.open = votes.reduce((n, v) => far(v, middle(k.a, k.b)) < v.slack ? n + (v.s.open ? 1 : -1) : n, 0) > 0;
    room.openings = found.map(({ looks, ...k }) => ({ ...k, to: room.leadsTo.get(k.id) ?? null, mid: k.a && k.b ? { x: (k.a.x + k.b.x) / 2, z: (k.a.z + k.b.z) / 2 } : null }));
    // What the person says that one is counts more. It is found again by its place.
    for (const t of room.retyped) {
      if (/header|size/.test(t.type)) continue;
      const k = room.openings.filter(o => o.mid && !o.side).sort((p, q) => far(p.mid, t) - far(q.mid, t))[0]; if (!k || far(k.mid, t) > 0.6) continue;
      if (t.type === 'nothing') { room.openings = room.openings.filter(o => o !== k); continue; }
      if ((t.type === 'window') !== (k.type === 'window')) [k.low, k.high] = usual[t.type] || [0, 2.03];
      k.open = t.type === 'framed opening'; k.type = k.open ? 'door' : t.type;
    }
    for (const k of room.openings) if (k.mid && k.type === 'window' && this.ownSize(room, k.mid)) k.ownSize = true;
    for (const k of room.openings) if (k.mid && (isStairs(k.type) || k.type === 'wide opening')) {
      k.header = this.header(room, k, tall);
      if (k.type === 'wide opening') k.high = k.header || tall;
    }
  }
  /**
   * How high the way through to stairs or another room is when there is wall above it, or null when it is open up to the ceiling. Pictures
   * tell it by the top they saw there. A doorway seen at that place has wall above it too, also when its top was out of view.
   */
  header(room, { a, b, mid }, tall) {
    const told = room.retyped.filter(t => /header/.test(t.type) && far(t, mid) < 0.6).at(-1); if (told?.type === 'no header') return null;
    const l = far(a, b) || 1e-9, ux = (b.x - a.x) / l, uz = (b.z - a.z) / l, tops = [], alone = []; let framed = 0;
    for (const s of room.sightings) {
      if (s.type === 'window') continue;
      const hit = d => { const det = d && d.x * uz - d.z * ux; if (!d || Math.abs(det) < 0.05) return null; const t = ((a.x - s.eye.x) * uz - (a.z - s.eye.z) * ux) / det; return t > 0.2 && t < 12 ? { t: (s.eye.x + t * d.x - a.x) * ux + (s.eye.z + t * d.z - a.z) * uz, h: s.eye.y + t * d.y - this.floorY } : null; };
      const top = hit(s.top), ends = [s.left, s.right].filter(Boolean).map(hit);
      // What is seen through the opening, farther away, would not stand on the floor here.
      const fine = top && top.t > -0.2 && top.t < l + 0.2 && top.h > 1.7 && top.h < tall + 0.4;
      if (!ends.length) { if (fine) alone.push(top.h); continue; }
      if (ends.some(k => !k) || !isStairs(s.type) && (ends.some(k => Math.abs(k.h) > 0.35) || (ends.length > 1 ? Math.min(l, Math.max(ends[0].t, ends[1].t)) - Math.max(0, Math.min(ends[0].t, ends[1].t)) < 0.5 * l : Math.min(Math.abs(ends[0].t), Math.abs(ends[0].t - l)) > 0.4))) continue;
      if (s.type === 'door') framed++;
      if (fine) tops.push(top.h);
    }
    // From close by only the upper part may be in a picture. That counts when no other look showed the top.
    if (!tops.length) tops.push(...alone);
    const high = tops.length ? tops.sort((p, q) => p - q)[tops.length >> 1] : framed || told ? 2.03 : null;
    return high !== null && high < tall - 0.1 ? high : told ? Math.min(2.03, tall - 0.15) : null;
  }

  /** The same doorway seen from both sides joins two rooms. */
  connect() {
    const all = this.rooms.flatMap(r => r.openings.filter(o => o.type !== 'window' && o.mid).map(o => ({ r, o })));
    for (const p of all) for (const q of all) if (p.r !== q.r && far(p.o.mid, q.o.mid) < 0.7) { this.join(p, q.r.id); this.join(q, p.r.id); }
    // A new room also counts as reached once one of its pictures was taken just past the doorway.
    for (const { r, o } of all) if (o.leads && !o.to) {
      const k = this.photos.find(k => k.room !== r.id && far(k.camera, o.mid) < 1.5 && !(r.outline() && inside(k.camera, r.outline())));
      if (k) this.join({ r, o }, k.room);
    }
  }
  join({ r, o }, to) { o.to = to; r.leadsTo.set(o.id, to); }

  /**
   * The next picture to take from where the person is now: { kind, room, stand, aim, turn, corner, text }.
   * kind is start, corner, ceiling, wall, opening, door or done. stand is on the floor, aim is the point to center.
   */
  plan(camera, lens) {
    if (this.hand) return this.handPlan(camera);
    // Adding features to a traced room is free: the person decides what to picture.
    if (this.trace) return { kind: 'free', room: this.active.id, stand: null, aim: null, text: '' };
    const r = this.active, eye = this.floorY + 1.4, half = lens ? halfWidth(lens) : 0.32, name = r.name ? `the ${r.name}` : 'this room';
    // How far to tilt down, so that the floor at this distance is well inside the picture.
    const tall = lens ? Math.atan(1 / lens.projection[5]) : 0.6, low = d => Math.tan(Math.min(1.2, Math.max(0.2, Math.atan(1.4 / Math.max(d, 0.1)) - tall * 0.65)));
    if (r.drawing && !r.begun) return { kind: 'corner', mark: 'first', begin: true, room: r.id, stand: null, aim: null, text: '' };
    const last = this.photos.at(-1);
    const repeats = (stand, aim) => this.photos.filter(k => k.room === r.id && far(k.camera, stand) < 0.8 && Math.abs(wrap(this.facing(k) - bearing(stand, aim))) < half * 0.7).length;
    if (!r.corners.length && last?.room === r.id) {
      if (this.photos.filter(k => k.room === r.id).length > 3) return { kind: 'corner', mark: 'first', room: r.id, stand: null, aim: null, text: 'I still cannot place a corner here. Put the cross on any corner of this room, right where the walls meet the floor, and mark it.' };
      const b = this.facing(last) + half * 1.7;
      return { kind: 'corner', room: r.id, stand: last.camera, aim: { ...toward(last.camera, b, 3), y: eye - 0.6 }, text: 'I could not place a corner in that picture. Turn right a little, or point at any corner, and take another.' };
    }
    if (!r.corners.length) return { kind: 'start', room: r.id, stand: null, aim: null, text: 'Stand well back and take a picture of any corner of the room, from floor to ceiling.' };
    const outline = r.outline(), shots = this.photos.filter(p => p.room === r.id), spots = shots.map(p => p.camera);
    const middle = { x: r.corners.reduce((s, c) => s + c.x, 0) / r.corners.length, z: r.corners.reduce((s, c) => s + c.z, 0) / r.corners.length };
    /** A place already known to be open floor, about 3 meters from the target and not far to walk. */
    const standFor = (t, from = [...spots, ...(outline && inside(middle, outline) ? [middle] : [])]) => from.map(p => ({ p, cost: Math.abs(Math.min(far(p, t), 4) - 3) + 0.3 * far(p, camera) })).sort((a, b) => a.cost - b.cost)[0].p;
    // A corner that shows, but not where it meets the floor, needs a view from the side. After two tries it waits for the person.
    const side = !this.live && r.sights.find(s => s.auto && !s.done && this.photos.length - s.shot < 2);
    if (side) {
      const at = toward(side.eye, side.way, side.away), [stand] = [1, -1].map(k => toward(side.eye, side.way + k * Math.PI / 2, 1.3)).filter(p => !outline || inside(p, outline)).sort((a, b) => far(a, middle) - far(b, middle)), d = far(stand || side.eye, at);
      if (stand) return { kind: 'corner', room: r.id, corner: null, side, stand, aim: { x: at.x, y: eye - low(d) * d, z: at.z }, text: 'I see this corner, but not where it meets the floor. Take two steps to the side and picture it again, so I can work out how far away it is.' };
    }
    if (!outline) {
      const loose = r.corners.filter(c => !c.next), facing = lens ? Math.atan2(-lens.matrix[8], lens.matrix[10]) : 0;
      const end = loose.sort((a, b) => Math.abs(wrap(bearing(camera, a) - facing)) - Math.abs(wrap(bearing(camera, b) - facing)))[0];
      // Follow the wall to the first part not in a picture yet, or get the start of that wall when its direction is not
      // known. When all of that has been seen, the next corner is hidden, so look from close to this one,
      // then from the other places pictures were taken: a wall that turns away can only be seen from its far side.
      // Only places the corner was seen from are used, so the light is never behind a wall.
      const close = e => toward(end, bearing(end, e), Math.min(1, far(end, e)));
      const usual = standFor(end, end.eyes), tries = [usual, close(usual), ...end.eyes.filter(e => e !== usual).map(close), ...[...spots].sort((a, b) => far(a, end) - far(b, end))], next = this.partner(r, end);
      let stand, p;
      // A corner can be missed in one picture, so when everything has been seen once, look again.
      for (const [stand_, need] of [1, 2].flatMap(n => tries.map(t => [t, n]))) {
        stand = stand_;
        const mine = shots.filter(k => far(k.camera, stand) < 0.6), count = test => mine.filter(test).length, shown = q => need <= count(k => { const at = inPicture(k, { ...q, y: this.floorY }); return at && at.x > 0.02 && at.x < 0.98 && at.y < 0.97; });
        p = null;
        if (next) { p = this.covered(r, end, next).gap; if (p) break; }
        if (end.rightWay !== null) for (let d = 0.3; d < 8 && !p; d += 0.2) { const q = toward(end, end.rightWay, d); if (!shown(q)) p = toward(stand, bearing(stand, q) + half * 0.75, Math.min(4, far(stand, q))); }
        else {
          // Put this corner at the left of the picture, so that the start of its right wall is in the same picture.
          const tried = need <= count(k => { const at = inPicture(k, { ...end, y: this.floorY }); return at && at.x > 0 && at.x < 0.4 && at.y < 0.99; });
          if (!tried) p = toward(stand, bearing(stand, end) + half * 0.7, far(stand, end));
        }
        if (p) break;
      }
      const stuck = !p, d = far(stand, p ||= end);
      const other = next || loose.length === 1 && r.corners.find(c => c !== end && !r.prev(c)), join = r.corners.length > 2 && other ? [end.id, other.id] : null;
      const aim = { x: p.x, y: eye - low(d) * d, z: p.z };
      // Asking for the same picture again and again gets nowhere, so the person points the corner out instead.
      if (stuck || repeats(stand, aim) > 1 || this.tries.get(`corner${end.id}`) > 5) return { kind: 'corner', mark: 'next', room: r.id, corner: end.id, stand: null, aim: null, join, stuck,
        text: markNext(this.sideOf(end.id)) };
      return { kind: 'corner', room: r.id, corner: end.id, stand, aim, join, stuck, text: stuck ? `I cannot tell where ${SIDES[this.sideOf(end.id)].the} to the right of the yellow line goes. Try a picture from another spot.` : `I need ${SIDES[this.sideOf(end.id)].the} to the right of the yellow line.` };
    }
    // A corner that is only a guess from the drawing is worth a picture, twice at most.
    const guess = outline.filter(c => c.est === 'guess' && !(this.tries.get(`corner${c.id}`) > 1) && !(this.live && this.photos.filter(k => { const q = inPicture(k, { x: c.x, y: this.floorY, z: c.z }); return q && q.x > 0.05 && q.x < 0.95 && q.y > 0 && q.y < 1 && far(k.camera, c) < 6; }).length > 3)).sort((a, b) => far(a, camera) - far(b, camera))[0];
    if (guess) {
      const stand = standFor(guess), d = far(stand, guess), aim = { x: guess.x, y: eye - low(d) * d, z: guess.z };
      if (repeats(stand, aim) < 2) return { kind: 'corner', room: r.id, corner: guess.id, guess: true, stand, aim, text: 'This corner is only from your drawing. Get it in the picture, so I know where it really is.' };
    }
    if (Number.isNaN(r.height)) {
      const c = [...outline].sort((a, b) => Math.abs(far(a, camera) - 3) - Math.abs(far(b, camera) - 3))[0];
      if (this.tries.get(`ceiling${c.id}`) > 1) return { kind: 'ceiling', mark: 'height', room: r.id, corner: c.id, stand: null, aim: null, text: `I cannot see the ceiling clearly. ` };
      const stand = standFor(c), d = far(stand, c), all = Math.tan(tall) * d > 1.45;
      return { kind: 'ceiling', room: r.id, corner: c.id, stand, aim: { x: c.x, y: this.floorY + (all ? 1.3 : 1.4 + Math.min(1, d)), z: c.z }, text: all ? 'I need the corner at the yellow line from floor to ceiling, to get the ceiling height.' : 'I need the ceiling above the yellow line, to get its height.' };
    }
    for (const [i, a] of outline.entries()) {
      const b = outline[(i + 1) % outline.length], c = this.covered(r, a, b);
      if (a.side && a.side !== 'wall' || c.share > 0.8 || this.tries.get(`wall${a.id}`) > 1 + far(a, b) / 1.5 || r.skipped.has(a.id)) continue;
      // With the first unseen part near the left edge, the picture also covers what comes after it.
      const stand = standFor(c.gap);
      return { kind: 'wall', room: r.id, corner: a.id, wall: a.wall, stand, aim: { ...toward(stand, bearing(stand, c.gap) + half * 0.75, far(stand, c.gap)), y: eye - 0.2 }, text: 'I have not seen all of this wall yet. It may have a door or window.' };
    }
    const cut = r.openings.find(o => !o.mid && !o.to && (this.tries.get(`opening${o.id}`) || 0) < 2);
    if (cut) {
      // The missing side is about 90 cm further along the wall, so center on half of that.
      const p = cut.a || cut.b, stand = standFor(p), b = bearing(stand, p) + (cut.a ? 1 : -1) * Math.atan2(0.45, Math.max(1, far(stand, p)));
      return { kind: 'opening', room: r.id, door: cut.id, stand, aim: { ...toward(stand, b, far(stand, p)), y: eye - 0.6 }, text: `I only saw one side of this ${cut.type}. Get all of it in the picture.` };
    }
    const doors = this.rooms.flatMap(k => k.openings.filter(o => o.leads && o.mid && !o.to).map(o => ({ k, o }))).sort((a, b) => far(a.o.mid, camera) - far(b.o.mid, camera));
    if (doors.length) {
      const { k, o } = doors[0], poly = k.outline() || k.corners, across = Math.atan2(o.b.x - o.a.x, o.a.z - o.b.z);
      let out = across + Math.PI / 2;
      if (inside(toward(o.mid, out, 0.3), poly)) out += Math.PI;
      return { kind: 'door', room: k.id, door: o.id, stand: toward(o.mid, out, 1.2), aim: { ...toward(o.mid, out, 4), y: eye - 0.5 }, text: `${name[0].toUpperCase()}${name.slice(1)} is done. Go through this ${o.type === 'wide opening' ? 'opening' : 'door'} and take a picture of a corner in the next room.` };
    }
    return { kind: 'done', room: r.id, stand: null, aim: null, text: 'Every room I know about is mapped.' };
  }
  facing(p) { return Math.atan2(-p.matrix[8], p.matrix[10]); }

  /** What Claude is told about the room so far, with each known corner's place in the new picture. */
  known(photo) {
    const r = this.active;
    return { room: r.name || null, closed: !!r.outline(), corners: r.corners.filter(c => !c.est).map(c => {
      const q = inPicture(photo, { x: c.x, y: this.floorY, z: c.z }), turn = wrap(bearing(photo.camera, c) - this.facing(photo)) * DEG;
      return { id: c.id, x: q && Math.abs(turn) < 60 ? q.x : null, floor: q && q.x > -0.1 && q.x < 1.1 && q.y > -0.1 && q.y < 1.3 ? q : null, degreesRight: Math.round(turn) };
    }) };
  }

  /** Everything that went in, as one line of text without the pictures, so that a scan can be worked out again later. */
  record() {
    const n = x => typeof x === 'number' ? Math.round(x * 1e4) / 1e4 : x, list = m => [...m].map(n);
    return JSON.stringify({ floorY: this.floorY, hand: this.hand, live: this.live, square: this.squareStart, trace: this.trace, projection: this.photos.length ? list(this.photos[0].projection) : null,
      steps: this.log.map(e => e.photo ? { matrix: list(e.photo.matrix), seen: e.seen, spots: e.spots, through: e.through, live: e.live, newRoom: e.newRoom, path: e.path, wanted: e.wanted, redo: e.redo } : e) }, (k, v) => n(v));
  }
  /** Works a recorded scan out again. */
  static replay(text) {
    const r = JSON.parse(text), s = r.trace ? Survey.fromTrace(r.trace) : new Survey(r.floorY);
    s.hand = r.hand; s.live = r.live; s.squareStart = r.square; if (!r.trace) s.square = !!r.square;
    for (const e of r.steps) {
      const m = e.matrix;
      // The view is the inverse of the pose: the rotation turned over, and the position taken through it.
      s.apply(m ? { ...e, photo: { camera: { x: m[12], y: m[13], z: m[14] }, matrix: m, projection: r.projection,
        view: [m[0], m[4], m[8], 0, m[1], m[5], m[9], 0, m[2], m[6], m[10], 0, ...[0, 4, 8].map(i => -(m[i] * m[12] + m[i + 1] * m[13] + m[i + 2] * m[14])), 1] } } : e);
    }
    return s;
  }

  /** Turns places in a traced room into the units and place of its result. */
  toTrace(result) {
    const r = this.active, [p, q] = [r.corner('C1'), r.corner('C2')], [P, Q] = result.corners, k = result.scaleFactor, n = x => Math.round(x * 1000) / 1000;
    const t = Math.atan2(Q[1] - P[1], Q[0] - P[0]) - Math.atan2(q.z - p.z, q.x - p.x);
    const place = c => [n(P[0] + k * (Math.cos(t) * (c.x - p.x) - Math.sin(t) * (c.z - p.z))), n(P[1] + k * (Math.sin(t) * (c.x - p.x) + Math.cos(t) * (c.z - p.z)))];
    return { k, n, place };
  }
  /** Ceiling heights, half walls and small items in a traced room, in the units and place of its result. */
  extras(result) {
    const r = this.active, { k, n, place } = this.toTrace(result), of = kind => r.extras.filter(e => e.kind === kind);
    return { ceiling: { corners: result.corners.map((_, i) => n(topAt(r, `C${i + 1}`) * k)), folds: of('fold').map(e => ({ from: place(e.a), to: place(e.b), fromHeight: n(e.a.h * k), toHeight: n(e.b.h * k) })) },
      halfWalls: of('half wall').map(e => ({ from: place(e.a), to: place(e.b), length: n(far(e.a, e.b) * k), height: n(e.high * k), thickness: n(Math.abs(e.thick) * k), thicknessMarked: !!e.marked, corners: footprint(e).map(place) })),
      fixtures: of('fixture').map(e => ({ type: e.type, wall: r.corner(e.at.corner).wall + 1, at: place(e.at), height: n(e.at.h * k) })) };
  }

  /** Doors, windows and stairs in a traced room, in the units and place of its result. */
  details(result) {
    const r = this.active, { k, n, place } = this.toTrace(result);
    const off = (a, b, c) => { const l = far(a, b) ** 2, u = Math.min(1, Math.max(0, ((c.x - a.x) * (b.x - a.x) + (c.z - a.z) * (b.z - a.z)) / l)); return far(c, { x: a.x + u * (b.x - a.x), z: a.z + u * (b.z - a.z) }); };
    return r.openings.filter(o => o.mid).map(o => {
      const near = r.walls().map(([a, b]) => ({ wall: a.wall + 1, d: Math.max(off(a, b, o.a), off(a, b, o.b)) })).sort((a, b) => a.d - b.d)[0];
      return { type: o.type, wall: near.d < 0.3 ? near.wall : null, width: n(far(o.a, o.b) * k), bottom: n(o.low * k), top: n(o.high * k), from: place(o.a), to: place(o.b), byHand: !!o.fixed };
    });
  }

  toResult(extra = {}) {
    const n = x => Number.isFinite(x) ? Math.round(x * 1000) / 1000 : null, pt = p => [n(p.x), n(p.z)];
    return { units: 'meters', ...extra, photos: this.photos.length, driftFixed: n(this.shifted), rooms: this.rooms.filter(r => r.corners.length).map(r => this.withIdea(r, idea => {
      const o = r.outline();
      const all = o || r.corners;
      return { room: r.id, name: r.name || `Room ${r.id}`, closed: !!o, height: n(r.height), floorArea: o ? n(Math.abs(area(o))) : null, wallColor: r.wallColor, floorColor: r.floorColor,
        corners: all.map(pt), ...(o ? {} : { joined: r.walls().map(w => w.map(c => all.indexOf(c))) }), sides: all.map(c => c.side || 'wall'), ...(r.drawing || r.bridged ? { fromDrawing: (o || r.corners).map(c => c.est || null), notInDrawing: r.spare.length, ...(r.ends.length ? { notFound: r.hunch.length, open: r.ends.map(e => [all.findIndex(c => c.id === e.id), n(e.way)]) } : {}) } : {}), openings: r.openings.filter(k => k.mid).map(k => ({ type: k.open && k.type === 'door' ? 'framed opening' : k.type, from: pt(k.a), to: pt(k.b), bottom: n(k.low), top: n(k.high), ...(k.header ? { header: n(k.header) } : {}), leadsTo: k.to, ...(k.matched ? { matched: true } : {}), ...(k.ownSize ? { ownSize: true } : {}) })), ...(idea ? { dashed: o.flatMap((c, i) => r.dashed.has(c.id) ? [i] : []) } : {}) };
    }, true)) };
  }
}

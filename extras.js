// What a traced room has besides its walls: ceiling heights that differ, ridges and folds, half walls, and small
// things such as outlets. No browser dependencies.
import { direction, heightAtVertical, hitHorizontal, feet, wallTop } from './core.js?v=43';

/** What a side of a room can be, with its color and what it is called in a sentence. */
export const SIDES = {
  wall: { color: '#ffffff', the: 'the wall', label: 'Wall' }, stairs: { color: '#ff8ad0', the: 'the bottom step', label: 'Stairs going up' },
  'stairs down': { color: '#ff8ad0', the: 'the top edge of the stairs', label: 'Stairs going down' },
  'wide opening': { color: '#d9c2ff', the: 'the opening', label: 'Opening to another area' }, railing: { color: '#7fe0d0', the: 'the railing', label: 'Railing' },
};
/** Stairs go up from this floor unless they are of the type stairs down. */
export const isStairs = type => type === 'stairs' || type === 'stairs down';
/** Whether a side has no wall or ceiling line above it. */
export const isOpen = type => isStairs(type) || type === 'railing';
/** What to call something in a sentence. */
export const typeName = type => isStairs(type) ? SIDES[type].label.toLowerCase() : type === 'framed opening' ? 'opening' : type;
/** The first steps of stairs that start on the line from a to b, left to right seen from the room, and go up or down. Each line is a list of { x, z, h }. */
export function steps(a, b, type = 'stairs', count = 4) {
  const l = Math.hypot(b.x - a.x, b.z - a.z) || 1, ox = (b.z - a.z) / l, oz = -(b.x - a.x) / l, at = (p, deep, h) => ({ x: p.x + ox * deep, z: p.z + oz * deep, h }), sides = [[], []], out = [];
  for (let i = 0; i <= count; i++) for (const deep of i ? [i - 1, i] : [0]) {
    const [p, q] = [a, b].map(e => at(e, deep * 0.26, i * (type === 'stairs' ? 0.18 : -0.18)));
    sides[0].push(p); sides[1].push(q); out.push([p, q]);
  }
  return [...sides, ...out];
}
export const FIXTURES = { outlet: '#ffe673', 'light switch': '#7ef0c0', thermostat: '#ff9d9d', vent: '#b9c7d4', 'network jack': '#c9a3ff' };
const far = (a, b) => Math.hypot(a.x - b.x, a.z - b.z), middle = (a, b) => ({ x: (a.x + b.x) / 2, z: (a.z + b.z) / 2 });

/** The ceiling height at a corner. The latest mark wins. */
export const topAt = (room, id) => room.extras.reduce((h, e) => e.kind === 'ceiling' ? e.tops[id] ?? h : h, room.height);
const folds = room => room.extras.filter(e => e.kind === 'fold');
/** The top edge of a wall as points { x, z, h } from its first corner to its last. */
export const topEdge = (room, a, b) => wallTop([a.x, a.z], [b.x, b.z], topAt(room, a.id), topAt(room, b.id), folds(room).map(f => ({ from: [f.a.x, f.a.z], to: [f.b.x, f.b.z], fromHeight: f.a.h, toHeight: f.b.h }))).map(p => ({ x: p.at[0], z: p.at[1], h: p.h }));

/** Moves everything a stored item points at, when tracking drift is taken out. */
export function moved(item, move) { for (const k of ['a', 'b', 'at']) if (item[k]) Object.assign(item[k], move(item[k])); }

/** Whether two items describe the same thing in the room. */
function same(p, q) {
  if (p.kind !== q.kind) return false;
  if (p.kind === 'fixture') return p.type === q.type && far(p.at, q.at) < 0.15 && Math.abs(p.at.h - q.at.h) < 0.15;
  if (p.kind === 'ceiling') return Object.keys(p.tops).some(id => id in q.tops && Math.abs(p.tops[id] - q.tops[id]) < 0.25);
  const flip = far(p.a, q.a) + far(p.b, q.b) > far(p.a, q.b) + far(p.b, q.a), [a, b] = flip ? [q.b, q.a] : [q.a, q.b];
  return Math.max(far(p.a, a), far(p.b, b)) < 0.6;
}

/** How far the line between two ends is from running along one of the room's walls, in radians. */
function slant(room, p, q) {
  const way = Math.atan2(q.at.z - p.at.z, q.at.x - p.at.x);
  return Math.min(...room.walls().map(([a, b]) => Math.abs(Math.sin(way - Math.atan2(b.z - a.z, b.x - a.x)))));
}

/**
 * Turns what Claude saw in a picture into items for the person to confirm. onWall finds where a line of sight meets a
 * wall. Leaves out what is already marked, and what the person already answered.
 */
export function suggestions(room, photo, seen, floorY, onWall) {
  const ray = p => ({ origin: photo.camera, dir: direction(photo.matrix, photo.projection, p.x, p.y) }), eye = photo.camera, out = [];
  const add = item => {
    if (item.kind === 'half wall') item.thick = usualThickness(item, eye);
    if (![...room.extras, ...room.hints.map(h => h.item), ...out].some(k => same(k, item))) out.push(item); };
  const wall = p => { const w = p && onWall(eye, ray(p).dir); return w && { x: w.x, z: w.z, h: w.y - floorY, corner: w.from.id }; };
  for (const f of seen.fixtures || []) { const at = wall(f.at); if (at && FIXTURES[f.type] && at.h > 0.05 && at.h < 3.5) add({ kind: 'fixture', type: f.type, at }); }
  for (const c of seen.corners || []) if (c.ceiling) {
    // The nearest known corner that this line of sight passes over or under.
    const above = room.corners.filter(k => !c.id || !room.corner(c.id) || k.id === c.id).map(k => ({ ...heightAtVertical(ray(c.ceiling), k.x, k.z, floorY), k, away: far(eye, k) }))
      .filter(h => h.height > 0.4 && h.height < 7 && Math.abs(h.side) < 0.08 * h.away + 0.03).sort((a, b) => Math.abs(a.side) - Math.abs(b.side))[0];
    if (above && Math.abs(above.height - topAt(room, above.k.id)) > 0.25) add({ kind: 'ceiling', tops: { [above.k.id]: above.height } });
  }
  // A ridge or half wall is often too long for one picture, so an end seen alone waits for the other one.
  const ends = room.partials, join = (part, fits, item) => {
    const other = ends.filter(k => k.kind === part.kind && fits(k)).sort((p, q) => slant(room, p, part) - slant(room, q, part) || far(p.at, part.at) - far(q.at, part.at))[0];
    if (other && slant(room, other, part) < 0.17) add(item(other)); else if (!ends.some(k => k.kind === part.kind && k.side === part.side && far(k.at, part.at) < 0.3)) ends.push(part);
  };
  for (const l of seen.ceiling_lines || []) {
    const [a, b] = [l.start, l.end].map(wall).map(p => p && p.h > 1 && p.h < 8 ? p : null);
    if (a && b) { if (far(a, b) > 0.5) add({ kind: 'fold', a, b }); }
    else if (a || b) { const at = a || b; join({ kind: 'fold', at }, k => k.at.corner !== at.corner && Math.abs(k.at.h - at.h) < 0.4, k => ({ kind: 'fold', a: k.at, b: at })); }
  }
  for (const w of seen.half_walls || []) {
    const [a, b] = [w.left, w.right].map(p => { const q = p && hitHorizontal(ray(p), floorY, 9); return q && { x: q.x, z: q.z }; }), top = a && w.top && heightAtVertical(ray(w.top), a.x, a.z, floorY), high = top && top.height > 0.3 && top.height < 2.2 ? top.height : null;
    if (a && b) { if (high && far(a, b) > 0.3 && far(a, b) < 8) add({ kind: 'half wall', a, b, high }); }
    else if (a && high || b) { const at = a || b, side = a ? 'left' : 'right'; join({ kind: 'half wall', at, side, high }, k => k.side !== side && far(k.at, at) > 0.3 && far(k.at, at) < 6, k => ({ kind: 'half wall', a: a || k.at, b: b || k.at, high: high || k.high })); }
  }
  return out;
}

/** A 2x4 wall with half an inch of drywall on each side: 4.5 inches. */
export const USUAL_THICKNESS = 0.1143;
const across = (e, p) => ((p.z - e.a.z) * (e.b.x - e.a.x) - (p.x - e.a.x) * (e.b.z - e.a.z)) / far(e.a, e.b);
/** How far a point is from the marked face of a half wall. The sign says which side it is on. */
export const thickness = across;
/** The usual thickness, on the side away from the person, because the face they mark is the one toward them. */
export const usualThickness = (e, eye) => across(e, eye) > 0 ? -USUAL_THICKNESS : USUAL_THICKNESS;
/** The four corners of a half wall on the floor: the marked face, then the other face. */
export function footprint({ a, b, thick = 0 }) {
  const l = far(a, b), x = -(b.z - a.z) / l * thick, z = (b.x - a.x) / l * thick;
  return [a, b, { x: b.x + x, z: b.z + z }, { x: a.x + x, z: a.z + z }];
}

const wallName = (room, id) => `wall ${room.corner(id).wall + 1}`;
/** Says what an item is, such as "an outlet on wall 2". */
export function say(room, e) {
  if (e.kind === 'fixture') return `${/^[aeiou]/.test(e.type) ? 'an' : 'a'} ${e.type} on ${wallName(room, e.at.corner)}`;
  if (e.kind === 'half wall') return `a half wall ${feet(e.high)} tall`;
  if (e.kind === 'fold') return 'a ridge or fold in the ceiling, along the pink line';
  const [[id, h]] = Object.entries(e.tops);
  return `a ceiling height of ${feet(h)} at the lit corner, not ${feet(topAt(room, id))}`;
}
/** A point to look at to see an item, as { x, z, h }. */
export function lookAt(room, e) {
  if (e.kind === 'fixture') return e.at;
  if (e.kind === 'half wall') return { ...middle(e.a, e.b), h: e.high };
  if (e.kind === 'fold') return { ...middle(e.a, e.b), h: (e.a.h + e.b.h) / 2 };
  const [[id, h]] = Object.entries(e.tops), c = room.corner(id);
  return { x: c.x, z: c.z, h };
}

/** Puts the end of a half wall exactly on a wall when it is close to one, and squares the half wall to the room when it is nearly square. */
export function halfWallEnd(room, p, from = null) {
  let best = null;
  for (const [a, b] of room.walls()) {
    const l = far(a, b), ux = (b.x - a.x) / l, uz = (b.z - a.z) / l, t = (p.x - a.x) * ux + (p.z - a.z) * uz, off = Math.abs((p.x - a.x) * uz - (p.z - a.z) * ux);
    if (t > -0.1 && t < l + 0.1 && (!best || off < best.off)) best = { off, x: a.x + t * ux, z: a.z + t * uz, ux, uz };
  }
  if (!best) return p;
  if (from) {
    const dx = p.x - from.x, dz = p.z - from.z, along = dx * best.ux + dz * best.uz, across = -dx * best.uz + dz * best.ux, [big, small] = Math.abs(along) > Math.abs(across) ? [along, across] : [across, along];
    if (Math.abs(small) < Math.abs(big) * 0.14) return big === along ? { x: from.x + along * best.ux, z: from.z + along * best.uz } : { x: from.x - across * best.uz, z: from.z + across * best.ux };
  }
  return best.off < 0.2 ? { x: best.x, z: best.z } : p;
}

/** "2 outlets, 1 half wall" for the items marked so far. */
export function counts(room) {
  const n = {};
  for (const e of room.extras) { const t = e.kind === 'fixture' ? e.type : e.kind === 'fold' ? 'ceiling fold' : e.kind === 'ceiling' ? 'ceiling height' : e.kind; n[t] = (n[t] || 0) + 1; }
  return n;
}

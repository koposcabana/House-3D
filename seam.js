// Finds a corner of a room from the upright line where two walls meet, for when furniture hides where it meets the floor. Places are { x, z } seen from above. No browser dependencies.

const far = (a, b) => Math.hypot(a.x - b.x, a.z - b.z), wrap = a => Math.atan2(Math.sin(a), Math.cos(a));
/**
 * Where two lines of sight to the same upright line cross. Each is { eye, way }, with way as a compass direction. Returns { x, z }, or { why }: 'close' when
 * both look from nearly the same side, so that a small slip would move the corner a lot, and 'apart' when they do not meet in front of the person.
 */
export function crossing(p, q) {
  const a = { x: Math.sin(p.way), z: -Math.cos(p.way) }, b = { x: Math.sin(q.way), z: -Math.cos(q.way) }, det = a.x * b.z - a.z * b.x, x = q.eye.x - p.eye.x, z = q.eye.z - p.eye.z;
  if (Math.abs(det) < 0.17) return { why: Math.hypot(x, z) > 1.5 ? 'apart' : 'close' };
  const t = (x * b.z - z * b.x) / det, u = (x * a.z - z * a.x) / det;
  return t > 0.4 && u > 0.4 && t < 10 && u < 10 ? { x: p.eye.x + a.x * t, z: p.eye.z + a.z * t } : { why: 'apart' };
}
/** The straight wall that most of these places lie on, as { x, z, ux, uz }, or null. */
function wall(list) {
  let best = null;
  for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) {
    const a = list[i], b = list[j], l = far(a, b); if (l < 0.12) continue;
    const ux = (b.x - a.x) / l, uz = (b.z - a.z) / l, on = list.filter(p => Math.abs((p.x - a.x) * uz - (p.z - a.z) * ux) < 0.03);
    if (!best || on.length > best.length) best = on;
  }
  if (!best || best.length < 6 || best.length < 0.6 * list.length) return null;
  const x = best.reduce((s, p) => s + p.x, 0) / best.length, z = best.reduce((s, p) => s + p.z, 0) / best.length;
  let xx = 0, xz = 0, zz = 0; for (const p of best) { xx += (p.x - x) ** 2; xz += (p.x - x) * (p.z - z); zz += (p.z - z) ** 2; }
  const way = Math.atan2(2 * xz, xx - zz) / 2;
  return { x, z, ux: Math.cos(way), uz: Math.sin(way) };
}
/**
 * The corner straight ahead, from the places that the phone's depth shows to the left and right of it. Depth is often wrong on plain walls and shows furniture
 * in front of them, so it only counts when both sides are straight walls that meet square, right where the person points. outer is true for a corner that sticks into the room. Returns { x, z, leftWay, rightWay }, the last two being where its walls run, or null.
 */
export function cornerAhead(left, right, { eye, way }, outer = false) {
  const p = wall(left), q = wall(right), det = p && q && p.ux * q.uz - p.uz * q.ux; if (!det || Math.abs(det) < 0.94) return null;
  const t = ((q.x - p.x) * q.uz - (q.z - p.z) * q.ux) / det, at = { x: p.x + p.ux * t, z: p.z + p.uz * t }, away = far(at, eye), off = wrap(Math.atan2(at.x - eye.x, eye.z - at.z) - way);
  if (!(away > 0.5 && away < 7) || Math.abs(off) * away > 0.12) return null;
  // Seen from above, a corner of the room lies behind the line between its walls, and one that sticks out lies in front of it.
  const mid = { x: (p.x + q.x) / 2, z: (p.z + q.z) / 2 }, behind = (at.x - mid.x) * Math.sin(way) - (at.z - mid.z) * Math.cos(way);
  const to = k => Math.atan2(k.x - at.x, at.z - k.z); return outer === behind < 0 ? { ...at, leftWay: to(p), rightWay: to(q) } : null;
}

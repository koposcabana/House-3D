// Finds out when the phone's sense of place no longer fits what it sees, and by how much. No browser dependencies.
// A move is { turn, x, z, dx, dz }: turn around the place x, z by turn, then shift by dx, dz.
const far = (a, b) => Math.hypot(a.x - b.x, a.z - b.z), wrap = a => Math.atan2(Math.sin(a), Math.cos(a)), bearing = (a, b) => Math.atan2(b.x - a.x, a.z - b.z);
export const moveBy = (m, p) => { const c = Math.cos(m.turn), s = Math.sin(m.turn), x = p.x - m.x, z = p.z - m.z; return { ...p, x: m.x + m.dx + c * x - s * z, z: m.z + m.dz + s * x + c * z }; };
/** The same move seen from another place: turned around p. */
export const about = (m, p) => { const q = moveBy(m, p); return { turn: m.turn, x: p.x, z: p.z, dx: q.x - p.x, dz: q.z - p.z }; };
/** Only a share of a move, from 0 to 1. */
export const part = (m, share) => ({ ...m, turn: m.turn * share, dx: m.dx * share, dz: m.dz * share });
/** The move between two poses, given as matrices, turned around the first one. */
export function between(from, to) {
  const yaw = m => Math.atan2(m[2] - m[8], m[0] + m[10]); // Turned about the upright axis.
  return { turn: wrap(yaw(to) - yaw(from)), x: from[12], z: from[14], dx: to[12] - from[12], dz: to[14] - from[14] };
}
/** A picture as it would be from the moved place. */
export function movePhoto(m, photo) {
  const c = Math.cos(m.turn), s = Math.sin(m.turn), a = photo.matrix, out = Array.from(a);
  for (const i of [0, 4, 8]) { out[i] = c * a[i] - s * a[i + 2]; out[i + 2] = s * a[i] + c * a[i + 2]; }
  const at = moveBy(m, { x: a[12], z: a[14] }); out[12] = at.x; out[14] = at.z;
  const view = [out[0], out[4], out[8], 0, out[1], out[5], out[9], 0, out[2], out[6], out[10], 0, ...[0, 4, 8].map(i => -(out[i] * out[12] + out[i + 1] * out[13] + out[i + 2] * out[14])), 1];
  return { ...photo, camera: { ...photo.camera, x: at.x, z: at.z }, matrix: out, view };
}
/** The move that brings the first of each pair closest to the second. */
function fit(pairs, eye) {
  const mean = i => ({ x: pairs.reduce((s, p) => s + p[i].x, 0) / pairs.length, z: pairs.reduce((s, p) => s + p[i].z, 0) / pairs.length }), a = mean(0), b = mean(1);
  let dot = 0, cross = 0;
  for (const [c, f] of pairs) { const px = c.x - a.x, pz = c.z - a.z, qx = f.x - b.x, qz = f.z - b.z; dot += px * qx + pz * qz; cross += px * qz - pz * qx; }
  return about({ turn: Math.atan2(cross, dot), ...a, dx: b.x - a.x, dz: b.z - a.z }, eye);
}

const MOST = 2, WIDEST = 35 * Math.PI / 180;
/** Whether a corner seen now and a known one have walls in the same directions, after a turn. */
const ways = (c, f, turn, most = 0.25) => ['leftWay', 'rightWay'].every(k => c[k] == null || f[k] == null || Math.abs(wrap(c[k] + turn - f[k])) < most);
/**
 * Compares corners seen lately with the corners known so far. Both have { x, z } and may have leftWay and rightWay. A phone held
 * upright rarely sees two corners at once, so seen can hold those of the last few pictures. now are the ones in the newest picture, and only what fits at least one of them counts.
 * missing says whether a known corner should have been in the newest picture but was not. Returns { state, count, move }, where state is good when at least two are
 * where they should be, fair when one is, off when they only fit after a move that applies to all of them, hint when that rests on one corner and its walls, and unknown when nothing can be said.
 */
export function compare(seen, known, eye, now = seen, missing = () => false, { most = MOST, widest = WIDEST } = {}) {
  const slack = f => 0.12 + 0.035 * far(f, f.eye || eye), fresh = new Set(now);
  const pairs = m => {
    const taken = new Set(), out = [];
    for (const f of [...seen].sort((a, b) => fresh.has(b) - fresh.has(a))) {
      const best = known.map(c => ({ c, d: far(moveBy(m, c), f) })).filter(k => !taken.has(k.c) && k.d < slack(f) && ways(k.c, f, m.turn)).sort((a, b) => a.d - b.d)[0];
      if (best) { taken.add(best.c); out.push([best.c, f]); }
    }
    return out.some(([, f]) => fresh.has(f)) ? out : [];
  };
  const none = { turn: 0, x: eye.x, z: eye.z, dx: 0, dz: 0 }, still = pairs(none).length, size = m => Math.hypot(m.dx, m.dz) / most + Math.abs(m.turn) / widest;
  let best = null;
  const weigh = (move, found) => { const count = found.length, score = count - 0.5 * size(move); if (count && Math.hypot(move.dx, move.dz) <= most && Math.abs(move.turn) <= widest && (!best || score > best.score)) best = { move, count, score }; };
  for (const f of now) for (const g of seen) {
    const l = far(f, g);
    if (f === g || l < 0.8) continue;
    for (const c of known) for (const d of known) {
      if (c === d || Math.abs(far(c, d) - l) > 0.1 + 0.05 * l) continue;
      const turn = wrap(bearing(f, g) - bearing(c, d));
      if (Math.abs(turn) > widest || !ways(c, f, turn) || !ways(d, g, turn)) continue;
      const found = pairs(fit([[c, f], [d, g]], eye));
      if (found.length > 1) weigh(fit(found, eye), found);
    }
  }
  if (!still && !best) for (const f of now) for (const c of known) {
    // One corner with both its walls tells the turn and the shift too, but a real corner close by can look the same.
    if (f.leftWay == null || f.rightWay == null || c.leftWay == null || c.rightWay == null || far(c, f) > 1 || !missing(c)) continue;
    const a = wrap(f.leftWay - c.leftWay), b = wrap(f.rightWay - c.rightWay);
    if (Math.abs(wrap(a - b)) < 0.15) weigh(about({ turn: a + wrap(b - a) / 2, x: c.x, z: c.z, dx: f.x - c.x, dz: f.z - c.z }, eye), [[c, f]]);
  }
  if (best && best.count > still && (Math.hypot(best.move.dx, best.move.dz) > 0.12 || Math.abs(best.move.turn) > 0.035)) return { state: best.count > 1 ? 'off' : 'hint', count: best.count, move: best.move };
  return { state: still > 1 ? 'good' : still ? 'fair' : 'unknown', count: still, move: null };
}
/**
 * Whether the phone leapt between two frames. track holds the last frames as { time, eye, dir }, oldest first. When the phone stutters, one short
 * frame shows the way of several, so a leap must also be more than going on at the pace of the last moments would explain.
 */
export function leapt(track, now) {
  const last = track[track.length - 1]; if (!last) return false;
  const way = (a, b) => [Math.hypot(a.eye.x - b.eye.x, a.eye.y - b.eye.y, a.eye.z - b.eye.z), Math.acos(Math.max(-1, Math.min(1, a.dir.x * b.dir.x + a.dir.y * b.dir.y + a.dir.z * b.dir.z)))];
  // The place can be a frame late, so after a long frame a short one shows the way of both.
  const before = track[track.length - 2], late = before && last.time - before.time > 40 ? last.time - before.time : 0, gap = Math.max(1, now.time - last.time) + late, step = way(last, now), pace = [0, 0];
  for (const a of track) for (const b of track) if (b.time - a.time >= 60) way(a, b).forEach((w, i) => { pace[i] = Math.max(pace[i], w / (b.time - a.time)); });
  // Nobody walks 5 meters a second or turns twice around in one.
  return [[0.15, 0.005], [0.14, 0.0125]].some(([least, fastest], i) => step[i] > least && step[i] / gap > fastest && step[i] - pace[i] * (gap + 150) > least);
}
/** Whether two moves say about the same thing at a place. */
export const agree = (a, b, p) => { const [m, n] = [about(a, p), about(b, p)]; return Math.hypot(m.dx - n.dx, m.dz - n.dz) < 0.3 && Math.abs(wrap(m.turn - n.turn)) < 0.08; };

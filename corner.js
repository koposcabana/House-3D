// Finds room corners in a map of wall, floor and ceiling pixels. No browser dependencies.

export const OTHER = 0, WALL = 1, FLOOR = 2, CEILING = 3;

/** For each column, the row where the wall meets the ceiling (or floor), or -1 where they do not touch. */
export function boundary(map, n, kind) {
  const out = new Float32Array(n).fill(-1), gap = Math.round(n * 0.02), down = kind === CEILING;
  for (let x = 0; x < n; x++) {
    // Walk from the ceiling (or floor) side to the last such pixel that has wall just past it.
    for (let i = n - 2; i >= 0; i--) {
      const y = down ? i : n - 1 - i;
      if (map[y * n + x] !== kind) continue;
      let wall = 0;
      for (let g = 1; g <= gap * 2; g++) { const yy = down ? y + g : y - g; if (yy >= 0 && yy < n && map[yy * n + x] === WALL) wall++; }
      if (wall >= gap) { out[x] = down ? y + 0.5 : y - 0.5; break; }
      break;
    }
  }
  return out;
}

/** Straight line through most of the points, ignoring stray ones. */
function fit(b, from, to) {
  const pts = [];
  for (let x = from; x < to; x += 2) if (b[x] >= 0) pts.push([x, b[x]]);
  if (pts.length < (to - from) / 2 * 0.6) return null;
  let keep = pts, line;
  for (let pass = 0; pass < 3; pass++) {
    let sx = 0, sy = 0, sxx = 0, sxy = 0;
    for (const [x, y] of keep) { sx += x; sy += y; sxx += x * x; sxy += x * y; }
    const k = keep.length, m = (k * sxy - sx * sy) / (k * sxx - sx * sx);
    line = { m, c: (sy - m * sx) / k };
    keep = [...pts].sort((p, q) => Math.abs(p[1] - m * p[0] - line.c) - Math.abs(q[1] - m * q[0] - line.c)).slice(0, Math.ceil(pts.length * 0.75));
  }
  line.error = keep.reduce((s, [x, y]) => s + Math.abs(y - line.m * x - line.c), 0) / keep.length;
  return line;
}

/**
 * Places where the wall's edge changes direction, best first, at most 5. Each is { x, y, bend, score } with x and y
 * from 0 to 1 and the top left as origin. aspect is picture width / height. Long stretches of edge are the most
 * reliable, but small jogs in a wall only have short ones, so several lengths are tried.
 */
export function findCorners(map, n, kind, aspect = 1) {
  const b = boundary(map, n, kind), all = [];
  [0.2, 0.1, 0.055].forEach((share, short) => {
    const half = Math.round(n * share), edge = Math.round(n * Math.min(0.12, share)), tight = n * [0.012, 0.007, 0.004][short];
    for (let x = edge; x <= n - edge; x += short ? 2 : 4) {
      const l = fit(b, Math.max(0, x - half), x), r = fit(b, x, Math.min(n, x + half));
      if (!l || !r || l.error > tight || r.error > tight) continue;
      const bend = Math.abs(Math.atan(l.m / aspect) - Math.atan(r.m / aspect)) * 180 / Math.PI;
      if (bend < [12, 22, 35][short]) continue;
      const cx = (r.c - l.c) / (l.m - r.m), cy = l.m * cx + l.c;
      if (Math.abs(cx - x) > n * [0.03, 0.02, 0.012][short] || cy < 0 || cy >= n) continue;
      const near = b.slice(Math.max(0, Math.round(cx) - 6), Math.round(cx) + 7).filter(y => y >= 0);
      if (!near.length || Math.min(...near.map(y => Math.abs(y - cy))) > n * 0.03) continue;
      const score = (l.error + r.error) / n * 20 + Math.hypot(cx / n - 0.5, cy / n - 0.5) - bend / 300 + short * 0.15;
      all.push({ x: cx / n, y: cy / n, bend, score, short });
    }
  });
  const out = [];
  for (const c of all.sort((p, q) => p.score - q.score)) if (out.every(o => Math.hypot(o.x - c.x, o.y - c.y) > 0.045)) out.push(c);
  // Curtains, plants and clutter make a wavy edge with bends everywhere. Then only the long, clear bends count.
  const small = out.filter(c => c.short);
  return (small.length > 3 ? out.filter(c => !c.short) : out).slice(0, 5);
}

/**
 * Whether a picture was the right way up: 1 yes, -1 upside down, 0 cannot tell. up is how far the camera looks
 * up, from -1 to 1. Looking down there should be floor, not ceiling, and it should be below the walls.
 */
export function upright(map, up) {
  if (Math.abs(up) < 0.25) return 0;
  const n = Math.sqrt(map.length), count = [0, 0, 0, 0], rows = [0, 0, 0, 0];
  for (let i = 0; i < map.length; i += 7) { count[map[i]]++; rows[map[i]] += Math.floor(i / n); }
  const [right, wrong] = up > 0 ? [CEILING, FLOOR] : [FLOOR, CEILING], enough = map.length / 7 * 0.08;
  if (count[wrong] > count[right] + enough) return -1;
  if (count[right] < enough || count[WALL] < enough) return 0;
  const below = (rows[right] / count[right] - rows[WALL] / count[WALL]) / n;
  return Math.abs(below) < 0.1 ? 0 : below > 0 === up < 0 ? 1 : -1;
}

/**
 * Follows every corner seen in the room. One counts once three of the last four looks agree on where it is. It then
 * keeps its number and its place, and goes only after being missing for several looks straight at it.
 * Points are { x, y, z } in meters.
 */
export class Sightings {
  /** taken lists numbers already used elsewhere. */
  constructor(taken = () => []) { this.taken = taken; this.clear(); }
  clear() { this.tracks = []; }
  /** The corners to trust, by number. */
  get points() { return this.tracks.filter(t => t.number).sort((a, b) => a.number - b.number); }

  /** Adds everything found in one look. camera is where the picture was taken, and inView says which places it showed. */
  add(points, camera, inView = () => true) {
    const gap = (p, q) => Math.hypot(p.x - q.x, p.y - q.y, p.z - q.z), pairs = [];
    points.forEach((p, i) => this.tracks.forEach(t => {
      const d = gap(p, t.mean);
      if (d < Math.max(0.09, gap(p, camera) * 0.045)) pairs.push({ d, i, t });
    }));
    const used = new Set(), hit = new Set();
    for (const { i, t } of pairs.sort((a, b) => a.d - b.d)) {
      if (used.has(i) || hit.has(t)) continue;
      used.add(i); hit.add(t);
      t.recent = [...t.recent, points[i]].slice(-8);
      const mean = k => t.recent.reduce((s, q) => s + q[k], 0) / t.recent.length;
      t.mean = { x: mean('x'), y: mean('y'), z: mean('z') };
      // Small corrections would only make the ring jitter.
      if (!t.number || gap(t.mean, t) > 0.05) Object.assign(t, t.mean);
      t.seen = [...t.seen, 1].slice(-4); t.misses = 0;
    }
    for (const t of this.tracks) if (!hit.has(t) && inView(t)) { t.seen = [...t.seen, 0].slice(-4); t.misses++; }
    this.tracks = this.tracks.filter(t => t.misses < (t.number ? 8 : 3));
    points.forEach((p, i) => { if (!used.has(i)) this.tracks.push({ ...p, mean: p, recent: [p], seen: [1], misses: 0, number: 0 }); });
    for (const t of this.tracks) {
      if (t.number || t.seen.reduce((s, k) => s + k, 0) < 3) continue;
      const busy = [...this.taken(), ...this.tracks.map(o => o.number)];
      for (let k = 1; !t.number; k++) if (!busy.includes(k)) t.number = k;
    }
  }
}

/** The numbered corners on offer. The list holds still long enough to read and tap, and one is preferred. */
export class Choices {
  constructor() { this.clear(); }
  clear() { this.list = []; this.best = this.chosen = null; this.changed = 0; this.faded = new Set(); }
  /** Sets the current offer aside. Those corners can still be picked. */
  fade() { for (const t of this.list) this.faded.add(t); this.list = []; this.best = this.chosen = null; }
  /** The one the Next button accepts: the person's own choice, otherwise the preferred one. */
  get next() { return this.chosen || this.best; }

  /** tracks are the corners to consider, angle gives degrees from the cross, and limit is how far away counts. */
  update(now, tracks, angle, limit) {
    // Aiming somewhere else drops a choice that was never accepted.
    if (this.chosen && angle(this.chosen) > limit + 20) this.chosen = null;
    const keep = this.list.filter(t => tracks.includes(t) && angle(t) < limit + 6);
    const more = tracks.filter(t => !keep.includes(t) && !this.faded.has(t) && angle(t) < limit);
    const add = more.length && (keep.length < 2 || now - this.changed > 3000) ? more.sort((a, b) => angle(a) - angle(b)).slice(0, 5 - keep.length) : [];
    if (add.length) this.changed = now;
    this.list = [...keep, ...add].sort((a, b) => a.number - b.number);
    const near = [...this.list].sort((a, b) => angle(a) - angle(b))[0];
    if (!this.list.includes(this.best) || angle(near) < angle(this.best) - 3) this.best = near || null;
  }
}

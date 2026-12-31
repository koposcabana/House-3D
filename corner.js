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
 * Follows every corner seen in the room. One counts only once two of the last three looks agree on where it is.
 * Points are { x, y, z } in meters. Each keeps its number, from 1 to 9, for as long as it is seen.
 */
export class Sightings {
  constructor() { this.clear(); }
  clear() { this.tracks = []; }
  /** The corners to trust, by number. */
  get points() { return this.tracks.filter(t => t.number).sort((a, b) => a.number - b.number); }

  /** Adds everything found in one look. camera is where the picture was taken: far corners are less exact. */
  add(points, camera) {
    const gap = (p, q) => Math.hypot(p.x - q.x, p.y - q.y, p.z - q.z), pairs = [];
    points.forEach((p, i) => this.tracks.forEach(t => {
      const d = gap(p, t);
      if (d < Math.max(0.07, gap(p, camera) * 0.035)) pairs.push({ d, i, t });
    }));
    const used = new Set(), hit = new Set();
    for (const { i, t } of pairs.sort((a, b) => a.d - b.d)) {
      if (used.has(i) || hit.has(t)) continue;
      used.add(i); hit.add(t);
      t.recent.push(points[i]);
      if (t.recent.length > 4) t.recent.shift();
      for (const k of ['x', 'y', 'z']) t[k] = t.recent.reduce((s, q) => s + q[k], 0) / t.recent.length;
      t.seen = [...t.seen, 1].slice(-3);
    }
    for (const t of this.tracks) if (!hit.has(t)) t.seen = [...t.seen, 0].slice(-3);
    for (const t of this.tracks) t.misses = hit.has(t) ? 0 : t.misses + 1;
    this.tracks = this.tracks.filter(t => t.misses < (t.number ? 4 : 2));
    points.forEach((p, i) => { if (!used.has(i)) this.tracks.push({ ...p, recent: [p], seen: [1], misses: 0, number: 0 }); });
    for (const t of this.tracks) {
      if (t.number || t.seen.reduce((s, k) => s + k, 0) < 2) continue;
      for (let k = 1; k <= 9 && !t.number; k++) if (!this.tracks.some(o => o.number === k)) t.number = k;
    }
  }
}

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
 * The corner nearest the middle of the picture: a place where the wall's edge changes direction.
 * Returns { x, y } from 0 to 1 with the top left as origin, or null. aspect is picture width / height.
 */
export function findCorner(map, n, kind, aspect = 1) {
  const b = boundary(map, n, kind), half = Math.round(n * 0.2), edge = Math.round(n * 0.12);
  let best = null;
  for (let x = edge; x <= n - edge; x += 4) {
    const l = fit(b, Math.max(0, x - half), x), r = fit(b, x, Math.min(n, x + half));
    if (!l || !r || l.error > n * 0.012 || r.error > n * 0.012) continue;
    const bend = Math.abs(Math.atan(l.m / aspect) - Math.atan(r.m / aspect)) * 180 / Math.PI;
    if (bend < 12) continue;
    const cx = (r.c - l.c) / (l.m - r.m), cy = l.m * cx + l.c;
    if (Math.abs(cx - x) > n * 0.03 || cy < 0 || cy >= n) continue;
    const near = b.slice(Math.max(0, Math.round(cx) - 6), Math.round(cx) + 7).filter(y => y >= 0);
    if (!near.length || Math.min(...near.map(y => Math.abs(y - cy))) > n * 0.03) continue;
    const score = (l.error + r.error) / n * 20 + Math.hypot(cx / n - 0.5, cy / n - 0.5) - bend / 300;
    if (!best || score < best.score) best = { x: cx / n, y: cy / n, bend, score };
  }
  return best;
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

/** Trusts a sighting only once two of the last three agree on where it is. Points are { x, y, z } in meters. */
export class Lock {
  constructor(within = 0.12) { this.within = within; this.clear(); }
  clear() { this.recent = []; this.point = null; this.misses = 0; }
  add(p) {
    this.recent.push(p);
    if (this.recent.length > 3) this.recent.shift();
    const gap = q => Math.hypot(q.x - p.x, q.y - p.y, q.z - p.z);
    const same = p && this.recent.filter(q => q && gap(q) < this.within);
    if (same?.length >= 2) {
      const mean = k => same.reduce((s, q) => s + q[k], 0) / same.length;
      this.point = { x: mean('x'), y: mean('y'), z: mean('z') };
      this.misses = 0;
    } else if (++this.misses >= 4) this.point = null;
  }
}

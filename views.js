// Works out from several views what one view cannot say: how far away an upright corner line is, and how high the floor is. Places are { x, z } seen from above, and y is up. No browser dependencies.
const far = (a, b) => Math.hypot(a.x - b.x, a.z - b.z), wrap = a => Math.atan2(Math.sin(a), Math.cos(a)), bearing = (a, b) => Math.atan2(b.x - a.x, a.z - b.z);
/** The place at a given height on a line of sight is at + per * height, so it is known without choosing a height yet. */
export const sight = (eye, dir) => ({ at: { x: eye.x - dir.x / dir.y * eye.y, z: eye.z - dir.z / dir.y * eye.y }, per: { x: dir.x / dir.y, z: dir.z / dir.y } });

/** The place closest to all lines of sight, which each have { eye, way }, with off, the largest distance to one of them, and turn, the largest angle between two. */
function meet(lines) {
  let a = 0, b = 0, c = 0, p = 0, q = 0;
  for (const l of lines) { const nx = Math.cos(l.way), nz = Math.sin(l.way), d = nx * l.eye.x + nz * l.eye.z; a += nx * nx; b += nx * nz; c += nz * nz; p += nx * d; q += nz * d; }
  const det = a * c - b * b; if (det < 1e-6) return null;
  const at = { x: (p * c - q * b) / det, z: (q * a - p * b) / det };
  return { ...at, off: Math.max(...lines.map(l => Math.abs(Math.cos(l.way) * (at.x - l.eye.x) + Math.sin(l.way) * (at.z - l.eye.z)))), turn: Math.max(...lines.flatMap(l => lines.map(k => Math.abs(Math.sin(l.way - k.way))))) };
}
/** How high the ceiling would be above the floor if an upright line of sight stood at a place, or null when its top was not seen. */
const top = (l, p, floorY) => { if (!l.high) return null; const { at, per } = l.high, s = per.x ** 2 + per.z ** 2; return s < 1e-4 ? null : ((p.x - at.x) * per.x + (p.z - at.z) * per.z) / s - floorY; };
/**
 * Places a corner from one spot when its floor point is hidden: where the floor lines of the two walls beside it cross, as long as they stand square and the upright line between the walls runs through the same
 * place. line is { eye, way, high } as in uprights, and runs are the pieces of floor line seen from about then, { on: [place, place] }. Returns { x, z, left, right, tall }, with the directions of its walls, or null.
 */
export function crossing(line, runs, floorY) {
  const { eye, way } = line, found = [];
  const sides = runs.map(({ on }) => ({ on, l: far(...on), way: bearing(...on), turn: Math.max(...on.map(p => wrap(bearing(eye, p) - way))), least: Math.min(...on.map(p => wrap(bearing(eye, p) - way))) }));
  for (const a of sides) for (const b of sides) {
    // One wall is to the left of the upright line, and the other one to the right.
    if (a === b || a.turn > 0.03 || b.least < -0.03 || Math.abs(Math.cos(a.way - b.way)) > Math.sin(10 * Math.PI / 180)) continue;
    const p = meet([{ eye: a.on[0], way: a.way }, { eye: b.on[0], way: b.way }]), away = p && far(eye, p); if (!p || away < 0.5 || away > 7 || Math.abs(wrap(bearing(eye, p) - way)) * away > 0.06 + 0.015 * away) continue;
    // A short piece says little about a place far beyond its end.
    const gap = s => Math.min(...s.on.map(k => far(k, p))); if ([a, b].some(s => gap(s) > Math.min(2.5, 2 * s.l) || Math.max(...s.on.map(k => far(k, p))) < s.l - 0.1)) continue;
    const tall = top(line, p, floorY); if (tall !== null && (tall < 1.9 || tall > 5)) continue;
    const to = s => bearing(p, far(s.on[0], p) > far(s.on[1], p) ? s.on[0] : s.on[1]); found.push({ x: p.x, z: p.z, left: to(a), right: to(b), tall, reach: gap(a) / a.l + gap(b) / b.l });
  }
  // The longest pieces closest to it are the most exact. When others say something else, it stays open.
  found.sort((p, q) => p.reach - q.reach); if (!found.length || found.some(p => far(p, found[0]) > 0.35)) return null;
  const { reach, ...p } = found[0]; return p;
}
/**
 * Finds upright corner lines that were seen from different sides. Each of lines is { eye, way, left, right, high }: the compass direction it was seen in, the directions of its walls when known, and the
 * line of sight to where it meets the ceiling, as from sight(), or null. blocked says whether a known wall stands between an eye and a place. Two views only count when nothing else fits either of them, or when both
 * also agree on the height of the ceiling there. Returns [{ x, z, lines, tall }], with tall as how high the ceiling is at it, or null.
 */
export function uprights(lines, floorY, blocked = () => false) {
  const ahead = (l, p) => { const d = far(l.eye, p); return d > 0.5 && d < 7 && Math.abs(wrap(bearing(l.eye, p) - l.way)) < 0.5; }, near = (l, p) => ahead(l, p) && Math.abs(wrap(bearing(l.eye, p) - l.way)) * far(l.eye, p) < 0.05 + 0.015 * far(l.eye, p) && !blocked(l.eye, p);
  const like = (l, k) => ['left', 'right'].every(s => l[s] == null || k[s] == null || Math.abs(wrap(l[s] - k[s])) < 0.35);
  const found = [];
  lines.forEach((l, i) => lines.slice(i + 1).forEach(k => {
    if (!like(l, k) || Math.abs(Math.sin(l.way - k.way)) < 0.2) return;
    const p = meet([l, k]); if (!p || !near(l, p) || !near(k, p)) return;
    const on = lines.filter(m => near(m, p) && like(m, l) && like(m, k)), q = meet(on), tops = on.map(m => top(m, q, floorY)).filter(h => h !== null), tall = tops.length > 1 && Math.max(...tops) - Math.min(...tops) < 0.18 && Math.min(...tops) > 1.9 && Math.max(...tops) < 5 ? tops.reduce((s, h) => s + h, 0) / tops.length : null;
    if (tops.length > 1 && tall === null || q.off > 0.2) return;
    found.push({ x: q.x, z: q.z, lines: on, tall, score: on.length + (tall === null ? 0 : 1) });
  }));
  found.sort((p, q) => q.score - p.score);
  const out = [];
  for (const p of found) {
    if (out.some(q => far(p, q) < 0.3 || p.lines.some(l => q.lines.includes(l)))) continue;
    const rival = found.some(q => q !== p && far(p, q) > 0.3 && q.score >= p.score && q.lines.some(l => p.lines.includes(l)));
    if (!rival) out.push(p);
  }
  return out.map(({ x, z, lines, tall }) => ({ x, z, lines, tall }));
}

/**
 * How high the floor is, from places on it that were seen from different distances. Only at the real height do the views of one place meet. Each of groups is { views, normal }: views are
 * { at, per, away }, as from sight(), with the distance to the phone. With normal, they lie along one wall and only count across it. A view with per at 0 is a place that is known by itself.
 * Returns { y, error, places }, with error as how far off it can well be, or null when the views do not say enough.
 */
export function floorFrom(groups) {
  const list = groups.flatMap(({ views, normal }) => {
    const axes = normal ? [p => p.x * normal.x + p.z * normal.z] : [p => p.x, p => p.z]; let info = 0, sum = 0, rest = 0, n = 0;
    for (const on of axes) {
      const k = views.map(v => ({ a: on(v.at), b: on(v.per), w: 1 / Math.max(1, v.away) ** 2 })), w = k.reduce((s, v) => s + v.w, 0), ma = k.reduce((s, v) => s + v.w * v.a, 0) / w, mb = k.reduce((s, v) => s + v.w * v.b, 0) / w;
      for (const v of k) { info += v.w * (v.b - mb) ** 2; sum -= v.w * (v.b - mb) * (v.a - ma); rest += v.w * (v.a - ma) ** 2; } n += k.length - 1;
    }
    // Views from about the same distance say nothing about the height.
    return info > 0.03 ? [{ y: sum / info, info, rest: Math.max(0, rest - sum * sum / info), n }] : [];
  }).sort((a, b) => a.y - b.y);
  const all = list.reduce((s, k) => s + k.info, 0); let run = 0; const mid = list.find(k => (run += k.info) >= all / 2)?.y, same = list.filter(k => Math.abs(k.y - mid) < 0.15), info = same.reduce((s, k) => s + k.info, 0);
  if (same.length < 2 || info < 0.6 * all) return null;
  const y = same.reduce((s, k) => s + k.y * k.info, 0) / info, n = same.reduce((s, k) => s + k.n, 0), rest = same.reduce((s, k) => s + k.rest + k.info * (k.y - y) ** 2, 0);
  // Places in a picture are never better than about 2 cm, however well they happen to agree.
  return { y, error: 2 * Math.sqrt(Math.max(rest / Math.max(1, n), 0.0004) / info), places: same.length };
}

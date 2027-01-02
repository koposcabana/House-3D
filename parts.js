// Turns the lines of a scan into the parts a room is built from: walls with a thickness and openings in them, doors,
// windows, stairs and railings. No browser dependencies.
import { wallTop, feet } from './core.js?v=48';
import { isStairs, USUAL_THICKNESS as THICK } from './extras.js?v=48';

const hypot = Math.hypot, list = p => Array.isArray(p) ? p : [p.x, p.z];
/** Where something from p to q lies along the line from a to b: { from, to, off, length }, with off as how far it is beside it. */
export function along(a, b, p, q) {
  [a, b, p, q] = [a, b, p, q].map(list);
  const l = hypot(b[0] - a[0], b[1] - a[1]) || 1e-9, ux = (b[0] - a[0]) / l, uz = (b[1] - a[1]) / l, on = k => [(k[0] - a[0]) * ux + (k[1] - a[1]) * uz, Math.abs((k[0] - a[0]) * uz - (k[1] - a[1]) * ux)], [s, e] = [on(p), on(q)];
  return { from: Math.max(0, Math.min(s[0], e[0])), to: Math.min(l, Math.max(s[0], e[0])), off: Math.max(s[1], e[1]), wide: hypot(q[0] - p[0], q[1] - p[1]), length: l };
}
/** The wall that stairs take the place of: { index, from, to, whole }, or null when they stand free. walls are pairs of ends. */
export function stairWall(walls, p, q) {
  const fits = walls.map(([a, b], index) => ({ index, ...along(a, b, p, q) })).filter(k => k.off < 0.5 && k.to - k.from > 0.5 * k.wide).sort((x, y) => (y.to - y.from) - (x.to - x.from) || x.off - y.off)[0];
  if (!fits) return null;
  // Stairs are often seen only in part, so a short rest of the wall beside them belongs to them too.
  const span = fits.to - fits.from, whole = span > 0.6 * fits.length || span > 0.4 * fits.length && fits.length - span < 0.6;
  return { index: fits.index, whole, from: whole || fits.from < 0.2 ? 0 : fits.from, to: whole || fits.length - fits.to < 0.2 ? fits.length : fits.to };
}

/** The same model, but where stairs were found along a wall there are only stairs, and the wall stops beside them. */
export function asBuilt(model) {
  const corners = [...model.corners], n = corners.length, all = model.walls.map((w, i) => ({ ...w, ends: w.ends || [i, (i + 1) % n], of: i })), cuts = new Map(), openings = [];
  for (const o of model.openings || []) {
    if (!isStairs(o.type)) { openings.push(o); continue; }
    if (all.some(w => isStairs(w.side) && [w.ends, [...w.ends].reverse()].some(([i, j]) => hypot(corners[i][0] - o.from[0], corners[i][1] - o.from[1]) < 0.3 && hypot(corners[j][0] - o.to[0], corners[j][1] - o.to[1]) < 0.3))) { openings.push(o); continue; }
    const walls = all.filter(w => !w.side || w.side === 'wall'), hit = stairWall(walls.map(w => w.ends.map(i => corners[i])), o.from, o.to);
    if (!hit) { openings.push(o); continue; }
    const w = walls[hit.index];
    if (!cuts.has(w)) cuts.set(w, { ...hit, type: o.type, header: o.header });
  }
  const walls = all.flatMap(w => {
    const cut = cuts.get(w);
    if (!cut) return [w];
    const [i, j] = w.ends, [a, b] = [corners[i], corners[j]], l = hypot(b[0] - a[0], b[1] - a[1]), add = t => t <= 0 ? i : t >= l ? j : corners.push([a[0] + (b[0] - a[0]) * t / l, a[1] + (b[1] - a[1]) * t / l]) - 1, [s, e] = [add(cut.from), add(cut.to)];
    openings.push({ type: cut.type, from: corners[s], to: corners[e], bottom: 0, top: 0.36, header: cut.header });
    return [[i, s, 'wall'], [s, e, cut.type], [e, j, 'wall']].filter(([p, q]) => p !== q).map(([p, q, side]) => ({ ...w, ends: [p, q], side, label: w.label && feet(hypot(corners[q][0] - corners[p][0], corners[q][1] - corners[p][1])) }));
  });
  const tops = model.tops && corners.map((c, i) => model.tops[i] ?? model.height);
  return { ...model, corners, walls, openings, tops };
}

/** The walls of each room in order, so that the inside of the room is on the right hand of each one. */
function loops(walls, corners) {
  const left = new Set(walls), out = [];
  while (left.size) {
    let run = [[...left].find(w => ![...left].some(k => k !== w && k.ends[1] === w.ends[0])) || [...left][0]].flat();
    left.delete(run[0]);
    for (let next; (next = [...left].find(k => k.ends[0] === run.at(-1).ends[1])); run.push(next)) left.delete(next);
    const closed = run.length > 2 && run.at(-1).ends[1] === run[0].ends[0], pts = run.map(w => corners[w.ends[0]]);
    if (!closed) pts.push(corners[run.at(-1).ends[1]]);
    if (pts.reduce((s, p, i) => { const q = pts[(i + 1) % pts.length]; return s + p[0] * q[1] - q[0] * p[1]; }, 0) < 0) run = run.reverse().map(w => ({ ...w, ends: [w.ends[1], w.ends[0]] }));
    out.push({ run, closed });
  }
  return out;
}

/**
 * The parts of a model from asBuilt. Each wall has its inner ends a and b, its outer ends c (beside b) and d (beside a), its
 * length, the way out as nx and nz, holes for doors and windows as { type, from, to, low, high } along it, and top as { t, h } points.
 * Lines without a wall are in open, with their type, and header as the height where wall begins above them.
 */
export function parts(model) {
  const { corners, height } = model, walls = [], open = [], floors = [], solid = w => !w.side || w.side === 'wall';
  const heightOf = i => model.tops?.[i] ?? height;
  for (const { run, closed } of loops(model.walls, corners)) {
    if (closed) floors.push(run.map(w => corners[w.ends[0]]));
    const made = run.map(w => {
      const [a, b] = w.ends.map(i => corners[i]), length = hypot(b[0] - a[0], b[1] - a[1]) || 1e-9;
      return { w, a, b, length, ux: (b[0] - a[0]) / length, uz: (b[1] - a[1]) / length, nx: (b[1] - a[1]) / length, nz: -(b[0] - a[0]) / length, label: w.label, color: w.color };
    });
    made.forEach((m, i) => {
      if (!solid(m.w)) {
        const o = (model.openings || []).find(o => o.header && (isStairs(o.type) || o.type === 'wide opening') && (f => f.off < 0.3 && f.to - f.from > 0.5 * m.length)(along(m.a, m.b, o.from, o.to)));
        open.push({ ...m, type: m.w.side, ...(o ? { header: o.header, top: wallTop(m.a, m.b, heightOf(m.w.ends[0]), heightOf(m.w.ends[1]), model.folds).map(p => ({ t: hypot(p.at[0] - m.a[0], p.at[1] - m.a[1]), h: p.h })) } : {}) }); return;
      }
      const turn = (p, k) => { const o = made[k < 0 && closed ? made.length - 1 : k === made.length && closed ? 0 : k], dot = o ? m.nx * o.nx + m.nz * o.nz : 0, join = o && o !== m && solid(o.w) && dot > -0.7; return join ? [p[0] + THICK * (m.nx + o.nx) / (1 + dot), p[1] + THICK * (m.nz + o.nz) / (1 + dot)] : [p[0] + THICK * m.nx, p[1] + THICK * m.nz]; };
      const top = wallTop(m.a, m.b, heightOf(m.w.ends[0]), heightOf(m.w.ends[1]), model.folds).map(p => ({ t: hypot(p.at[0] - m.a[0], p.at[1] - m.a[1]), h: p.h }));
      walls.push({ ...m, c: turn(m.b, i + 1), d: turn(m.a, i - 1), holes: [], top });
    });
  }
  for (const o of model.openings || []) {
    if (isStairs(o.type) || o.type === 'railing' || o.type === 'half wall') continue;
    if (open.some(k => { const f = along(k.a, k.b, o.from, o.to); return f.off < 0.3 && f.to - f.from > 0.5 * f.wide; })) continue;
    const best = walls.map(w => ({ w, ...along(w.a, w.b, o.from, o.to) })).filter(k => k.off < 0.35 && k.to - k.from > 0.5 * k.wide).sort((p, q) => p.off - q.off)[0];
    if (best) best.w.holes.push({ type: o.type, from: best.from, to: best.to, low: o.bottom || 0, high: o.top });
  }
  for (const w of walls) {
    // Of openings that overlap, the first one stays.
    w.holes = w.holes.filter((h, i) => !w.holes.slice(0, i).some(k => Math.min(k.to, h.to) - Math.max(k.from, h.from) > 0.05)).sort((p, q) => p.from - q.from);
  }
  const free = (model.openings || []).filter(o => isStairs(o.type) && !open.some(k => isStairs(k.type) && along(k.a, k.b, o.from, o.to).off < 0.3))
    .map(o => { const [a, b] = [o.from, o.to], length = hypot(b[0] - a[0], b[1] - a[1]) || 1e-9; return { type: o.type, a, b, length, ux: (b[0] - a[0]) / length, uz: (b[1] - a[1]) / length, nx: (b[1] - a[1]) / length, nz: -(b[0] - a[0]) / length }; });
  return { walls, floors, open: [...open, ...free] };
}
/** The height of a wall at a distance from its start. */
export function topAlong({ top }, t) {
  const i = Math.max(1, top.findIndex(p => p.t >= t - 1e-9)), a = top[i - 1], b = top[i] || top.at(-1);
  return a.h + (b.h - a.h) * Math.min(1, Math.max(0, (t - a.t) / ((b.t - a.t) || 1)));
}
/** A wall cut into upright pieces { from, to, low, high: [at from, at to] } around its openings. */
export function pieces(w) {
  const marks = [...new Set([0, w.length, ...w.top.map(p => p.t), ...w.holes.flatMap(h => [h.from, h.to])])].filter(t => t >= 0 && t <= w.length + 1e-6).sort((a, b) => a - b), out = [];
  marks.slice(1).forEach((to, i) => {
    const from = marks[i], hole = w.holes.find(h => h.from <= from + 1e-6 && h.to >= to - 1e-6), high = [topAlong(w, from), topAlong(w, to)];
    if (to - from < 1e-6) return;
    if (!hole) { out.push({ from, to, low: 0, high }); return; }
    if (hole.low > 0.01) out.push({ from, to, low: 0, high: [hole.low, hole.low] });
    if (Math.min(...high) > hole.high + 0.01) out.push({ from, to, low: hole.high, high });
  });
  return out;
}
/** Cuts a floor into triangles, as lists of three corners. */
export function triangles(poly) {
  const cross = (a, b, c) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]), out = [], p = [...poly];
  while (p.length > 3) {
    const n = p.length, i = p.findIndex((b, i) => { const a = p[(i + n - 1) % n], c = p[(i + 1) % n]; return cross(a, b, c) > 1e-9 && !p.some(k => k !== a && k !== b && k !== c && cross(a, b, k) > -1e-9 && cross(b, c, k) > -1e-9 && cross(c, a, k) > -1e-9); });
    if (i < 0) { p.splice(p.findIndex((b, i) => Math.abs(cross(p[(i + n - 1) % n], b, p[(i + 1) % n])) < 1e-9) + 0 || 0, 1); continue; }
    out.push([p[(i + n - 1) % n], p[i], p[(i + 1) % n]]); p.splice(i, 1);
  }
  return [...out, p];
}
/** The heading that puts the longest wall level on the screen. */
export function level({ walls }) {
  const w = [...walls].sort((a, b) => b.length - a.length)[0], quarter = Math.PI / 2, a = w ? Math.atan2(w.uz, w.ux) : 0;
  return a - Math.round(a / quarter) * quarter;
}
export { THICK };

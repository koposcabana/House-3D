// A quick drawing of a room: turns a finger stroke into straight walls, and fits them to the corners a scan finds. No browser dependencies.
// A drawing is { corners: [[x, y], ...], sides: [...] }, clockwise as seen from above, with its longest extent as 1. sides[i] runs from corner i to the next.
import { mainTurn } from './core.js?v=49';

const wrap = a => Math.atan2(Math.sin(a), Math.cos(a)), far = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const area = p => p.reduce((s, a, i) => { const b = p[(i + 1) % p.length]; return s + a[0] * b[1] - b[0] * a[1]; }, 0) / 2;
/** Whether a side runs across (0), up or down (1), or slanted (null). */
const lean = (a, b) => { const w = Math.abs(b[0] - a[0]), h = Math.abs(b[1] - a[1]); return Math.atan2(Math.min(w, h), Math.max(w, h)) * 180 / Math.PI; };
const axisOf = (a, b) => lean(a, b) > 30 ? null : Math.abs(b[0] - a[0]) >= Math.abs(b[1] - a[1]) ? 0 : 1;
/** The corners that share one coordinate because straight walls join them: for each corner a group number, for x and for y. */
function groups(corners) {
  const n = corners.length, of = [0, 1].map(() => corners.map((_, i) => i));
  corners.forEach((a, i) => { const j = (i + 1) % n, axis = axisOf(a, corners[j]); if (axis === null) return; const g = of[1 - axis], from = g[j], to = g[i]; g.forEach((k, m) => { if (k === from) g[m] = to; }); });
  return of;
}
/** Makes walls that are nearly across or upright exactly so. */
function straight(corners) {
  const of = groups(corners), out = corners.map(c => [...c]);
  for (const k of [0, 1]) for (const g of new Set(of[k])) { const mine = out.filter((_, i) => of[k][i] === g), mean = mine.reduce((s, c) => s + c[k], 0) / mine.length; for (const c of mine) c[k] = mean; }
  return out;
}
/** Keeps the places where a line turns. */
function thin(list, slack) {
  if (list.length < 3) return list;
  const [a, b] = [list[0], list.at(-1)], l = far(a, b); let most = 0, at = 0;
  list.forEach((p, i) => { const d = l < 1e-9 ? far(a, p) : Math.abs((b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0])) / l; if (d > most) { most = d; at = i; } });
  return most < slack ? [a, b] : [...thin(list.slice(0, at + 1), slack).slice(0, -1), ...thin(list.slice(at), slack)];
}
/** The straight walls in a stroke, as corners clockwise, or null when it is not the outline of a room. */
export function tidy(stroke) {
  const size = p => Math.max(...[0, 1].map(k => Math.max(...p.map(c => c[k])) - Math.min(...p.map(c => c[k]))));
  if (stroke.length < 4) return null;
  const big = size(stroke), middle = [0, 1].map(k => stroke.reduce((s, c) => s + c[k], 0) / stroke.length);
  if (!(big > 0)) return null;
  // The line is taken as closed. It starts at the place farthest from the middle, because that is surely a corner.
  const from = stroke.reduce((b, c, i) => far(c, middle) > far(stroke[b], middle) ? i : b, 0), loop = [...stroke.slice(from), ...stroke.slice(0, from + 1)];
  let p = thin(loop, big * 0.05).slice(0, -1);
  for (let again = true; again && p.length > 3;) {
    again = false;
    for (let i = 0; i < p.length && !again; i++) {
      const a = p[i], j = (i + 1) % p.length, b = p[j], c = p[(i + 2) % p.length];
      if (far(a, b) < big * (lean(a, b) > 15 ? 0.17 : 0.07)) { p[i] = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]; p.splice(j, 1); again = true; } // A wobble.
      else if (axisOf(a, b) !== null && axisOf(a, b) === axisOf(b, c)) { p.splice(j, 1); again = true; } // One wall.
    }
  }
  if (p.length < 3) return null;
  p = straight(p);
  if (Math.abs(area(p)) < big * big * 0.08) return null;
  return area(p) > 0 ? p : p.reverse();
}
/** The corner where the finger first touched down. */
export const begins = (corners, at) => corners.reduce((b, c, i) => far(c, at) < far(corners[b], at) ? i : b, 0);
/** A drawing in its stored form. sides belong to the corners. */
export function toDrawing(corners, sides = []) {
  const low = [0, 1].map(k => Math.min(...corners.map(c => c[k]))), big = Math.max(...[0, 1].map(k => Math.max(...corners.map(c => c[k])) - low[k]));
  return { corners: corners.map(c => [0, 1].map(k => Math.round((c[k] - low[k]) / big * 1e4) / 1e4)), sides: corners.map((_, i) => sides[i] || 'wall') };
}
/** Moves one corner, and the walls at it stay straight. Returns the new corners, or null when that would fold the room over. */
export function pull(corners, i, to) {
  const of = groups(corners), out = corners.map((c, k) => [0, 1].map(d => of[d][k] === of[d][i] ? to[d] : c[d]));
  const fine = corners.every((a, k) => { const j = (k + 1) % corners.length, b = corners[j], [p, q] = [out[k], out[j]]; return (b[0] - a[0]) * (q[0] - p[0]) + (b[1] - a[1]) * (q[1] - p[1]) > 0; });
  return fine && area(out) > 0 ? out : null;
}

/**
 * How a drawing is turned in the house when one of its corners is known: what to add to a direction in the drawing. i is that corner, rightWay and leftWay
 * are where its two walls run, or null, eye is the direction from it to the person, who stands in the room, and ways are directions of other walls in the house.
 * Returns { turn, sure }. It is not sure while it only rests on where the person stands.
 */
export function facing({ corners }, i, { rightWay = null, leftWay = null, eye = null, ways = [] }) {
  const n = corners.length, way = (a, b) => Math.atan2(b[0] - a[0], a[1] - b[1]), right = way(corners[i], corners[(i + 1) % n]), left = way(corners[i], corners[(i + n - 1) % n]), sweep = (left - right + 4 * Math.PI) % (2 * Math.PI);
  const inside = (turn, slack) => eye === null || Math.abs(wrap(eye - turn - right - sweep / 2)) < sweep / 2 + slack;
  const at = [[rightWay, right], [leftWay, left]].filter(([w]) => w !== null).map(([w, d]) => wrap(w - d)), mean = at.length > 1 ? wrap(at[0] + wrap(at[1] - at[0]) / 2) : at[0];
  if (at.length && (at.length < 2 || Math.abs(wrap(at[1] - at[0])) < 0.5) && inside(mean, 0.15)) return { turn: mean, sure: true };
  const all = [...ways, ...at.map(t => t + right)];
  if (all.length && eye !== null && axisOf(corners[i], corners[(i + 1) % n]) !== null) {
    const { turn } = mainTurn(all.map(angle => ({ angle, length: 1 }))), fits = [0, 1, 2, 3].map(q => wrap(turn + q * Math.PI / 2)).filter(t => inside(t, 0.1));
    if (fits.length === 1) return { turn: fits[0], sure: true };
  }
  return eye === null ? null : { turn: wrap(eye - right - sweep / 2), sure: false };
}

/**
 * Finds which drawn corner each seen corner is, and where that puts all of them. A drawing is only roughly to scale, so its two directions stretch
 * separately, and a wall that was seen sets its own place. seen are { x, z, leftWay, rightWay, weight, was }, with was the drawn corner it was last taken for and held when the person put it there. at is set when it is certain which drawn corner it is, and near
 * when it still has to lie where the others say it is. given is about how the drawing is turned, when that is known.
 * Returns { at, of } or null. at has { x, z, from } for each drawn corner, with from 'seen', 'crossed' when the walls beside it were seen and cross there,
 * or 'guess' when its place still rests on the proportions of the drawing. of has the drawn corner, or null, for each seen one.
 */
export function fitDrawing({ corners }, seen, given = null) {
  const n = corners.length, m = seen.length, angles = seen.flatMap(c => [c.leftWay, c.rightWay].filter(w => w != null));
  if (m < 2) return null;
  // Directions in the house count clockwise from -z. In the drawing, up is -y, so they are the same.
  const way = (a, b) => Math.atan2(b[0] - a[0], a[1] - b[1]), right = corners.map((c, i) => way(c, corners[(i + 1) % n])), left = corners.map((c, i) => way(c, corners[(i + n - 1) % n]));
  // Corners of which the place in the drawing is known say how it is turned by the walls between them, never by a diagonal.
  const walls = angles.length ? [] : seen.flatMap(a => seen.filter(b => a.at != null && b.at === (a.at + 1) % n).map(b => ({ angle: way([a.x, a.z], [b.x, b.z]) - right[a.at], length: Math.hypot(b.x - a.x, b.z - a.z) })));
  const straightTurn = walls.length ? mainTurn(walls).turn : angles.length ? mainTurn(angles.map(angle => ({ angle, length: 1 }))).turn : mainTurn(seen.slice(1).map((c, i) => ({ angle: way([seen[i].x, seen[i].z], [c.x, c.z]), length: Math.hypot(c.x - seen[i].x, c.z - seen[i].z) }))).turn;
  const fits = (c, i, turn) => c.at != null && !c.near ? c.at === i : (c.at == null || c.at === i) && [[c.rightWay, right[i]], [c.leftWay, left[i]]].every(([w, d]) => w == null || Math.abs(wrap(w - turn - d)) < 0.5);
  let best = null;
  for (let q = 0; q < 4; q++) {
    const turn = wrap(straightTurn + q * Math.PI / 2); if (given !== null && Math.abs(wrap(turn - given)) > 0.7) continue; const cos = Math.cos(turn), sin = Math.sin(turn), p = seen.map(c => [cos * c.x + sin * c.z, cos * c.z - sin * c.x]), may = seen.map(c => corners.map((_, i) => fits(c, i, turn)));
    for (let a = 0; a < m; a++) for (let b = a + 1; b < m; b++) for (let i = 0; i < n; i++) if (may[a][i]) for (let j = 0; j < n; j++) {
      if (i === j || !may[b][j]) continue;
      const d = [0, 1].map(k => corners[j][k] - corners[i][k]), e = [0, 1].map(k => p[b][k] - p[a][k]), own = [0, 1].map(k => Math.abs(d[k]) > 0.12 ? e[k] / d[k] : null);
      if (own.some(s => s !== null && !(s > 0.8 && s < 25)) || own[0] === null && own[1] === null) continue;
      const size = own.map((s, k) => s ?? own[1 - k]), odd = Math.abs(Math.log(size[0] / size[1]));
      // Two corners on one wall lie on one line.
      if (odd > 0.75 || own.some((s, k) => s === null && Math.abs(e[k] - d[k] * size[k]) > 0.35)) continue;
      const base = [0, 1].map(k => (p[a][k] + p[b][k] - (corners[i][k] + corners[j][k]) * size[k]) / 2), slack = 0.2 * Math.max(...size), pairs = [];
      for (let s = 0; s < m; s++) for (let t = 0; t < n; t++) if (may[s][t]) { const off = Math.hypot(base[0] + corners[t][0] * size[0] - p[s][0], base[1] + corners[t][1] * size[1] - p[s][1]); const room = seen[s].at != null && !seen[s].near ? 1e9 : seen[s].near ? 1.5 * slack : seen[s].held && seen[s].was === t ? 2.5 * slack : slack; if (off < room) pairs.push([s, t, off / room]); }
      const of = seen.map(() => null), used = new Set(); let score = -0.6 * odd;
      for (const [s, t, off] of pairs.sort((x, y) => x[2] - y[2])) if (of[s] === null && !used.has(t)) { of[s] = t; used.add(t); score += (1 - 0.5 * off) * Math.min(2, 0.6 + 0.4 * (seen[s].views || 1)) + (seen[s].was === t ? 0.15 : 0); }
      if (used.size > 1 && seen.every((c, s) => !c.near || of[s] === c.at) && (!best || score > best.score + 1e-9)) best = { score, of, turn, p, size, base };
    }
  }
  if (!best || best.of.filter(t => t !== null).length < 0.4 * m) return null;
  const { of, turn, p, size, base } = best, place = groups(corners), known = [0, 1].map(k => {
    const all = new Map();
    for (const g of new Set(place[k])) {
      const mine = of.flatMap((t, s) => t !== null && place[k][t] === g ? [{ v: p[s][k], w: seen[s].weight || 1 }] : []).sort((x, y) => y.w - x.w);
      if (!mine.length) continue;
      // Where two corners of one wall disagree by a lot, the one that was seen better counts.
      const near = mine.filter(c => Math.abs(c.v - mine[0].v) < 0.25);
      all.set(g, near.reduce((s, c) => s + c.v * c.w, 0) / near.reduce((s, c) => s + c.w, 0));
    }
    return all;
  });
  const coordinate = (t, k) => {
    const g = place[k][t]; if (known[k].has(g)) return { v: known[k].get(g), sure: true };
    const u = corners[t][k], list = [...known[k]].map(([h, v]) => ({ u: corners[place[k].indexOf(h)][k], v })).sort((x, y) => x.u - y.u), low = list.filter(c => c.u <= u).at(-1), high = list.find(c => c.u > u);
    if (low && high) return { v: low.v + (high.v - low.v) * (u - low.u) / (high.u - low.u), sure: false };
    const c = low || high; return { v: c ? c.v + (u - c.u) * size[k] : base[k] + u * size[k], sure: false };
  };
  const flat = corners.map((_, t) => [0, 1].map(k => coordinate(t, k)));
  // A wall that came out backward means that the corners were taken for the wrong ones.
  if (corners.some((a, i) => { const j = (i + 1) % n, b = corners[j], d = [0, 1].map(k => (b[k] - a[k]) * (flat[j][k].v - flat[i][k].v)); return d[0] + d[1] <= 0; })) return null;
  // A corner that was hardly seen and lies well beside the lines that better corners on its walls set would only slant those walls. It waits until it is seen better.
  const beside = of.map((t, s) => t === null || seen[s].at != null || seen[s].sure || seen[s].held ? 0 : Math.max(...[0, 1].map(k => Math.abs(flat[t][k].v - p[s][k])))), worst = beside.indexOf(Math.max(...beside));
  const without = m > 2 && beside[worst] > 0.25 && fitDrawing({ corners }, seen.filter((_, k) => k !== worst), given);
  if (without) return { ...without, of: [...without.of.slice(0, worst), null, ...without.of.slice(worst)] };
  // A step in the wall that was drawn but came out nearly flat hangs on a corner that was seen once: often the edge of something in front of it, such as
  // a cabinet. The drawing says more than that, so the step keeps its drawn depth, as a guess, until it is seen better.
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n, ends = [of.indexOf(i), of.indexOf(j)], drawn = Math.hypot(...[0, 1].map(k => (corners[j][k] - corners[i][k]) * size[k])), made = Math.hypot(...[0, 1].map(k => flat[j][k].v - flat[i][k].v));
    if (ends.includes(-1) || drawn < 0.4 || made > 0.3 * drawn) continue;
    const s = ends.filter(s => !((seen[s].views || 1) > 1) && seen[s].at == null && !seen[s].sure).sort((p, q) => (seen[p].weight || 0) - (seen[q].weight || 0))[0];
    const again = s !== undefined && m > 2 && fitDrawing({ corners }, seen.filter((_, k) => k !== s), given);
    if (again) return { ...again, of: [...again.of.slice(0, s), null, ...again.of.slice(s)] };
  }
  const cos = Math.cos(turn), sin = Math.sin(turn);
  return { of, at: flat.map(([x, y], t) => ({ x: cos * x.v - sin * y.v, z: sin * x.v + cos * y.v, from: of.includes(t) ? 'seen' : x.sure && y.sure ? 'crossed' : 'guess' })) };
}

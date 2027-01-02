// Draws a model as an architect's floor plan: walls filled in, doors with their swing, windows, stairs and sizes.
import { asBuilt, parts, THICK } from './parts.js?v=51';
import { FIXTURES, isStairs } from './extras.js?v=51';
import { feet } from './core.js?v=51';

const INK = '#1b2430', THIN = '#5b6775', TREAD = 0.26, TREADS = 6;

export function drawPlan(canvas, model, { heading = 0, zoom = 1, panX = 0, panY = 0 } = {}) {
  const ratio = devicePixelRatio || 1, W = canvas.clientWidth, H = canvas.clientHeight, g = canvas.getContext('2d');
  if (canvas.width !== Math.round(W * ratio) || canvas.height !== Math.round(H * ratio)) { canvas.width = Math.round(W * ratio); canvas.height = Math.round(H * ratio); }
  g.setTransform(ratio, 0, 0, ratio, 0, 0); g.fillStyle = '#fbfbf8'; g.fillRect(0, 0, W, H);
  if (!model.corners.length) return;
  const built = asBuilt(model), { walls, floors, open } = parts(built), cos = Math.cos(-heading), sin = Math.sin(-heading), flat = ([x, z]) => [x * cos - z * sin, x * sin + z * cos];
  const reach = [...built.corners, ...open.filter(o => isStairs(o.type)).flatMap(o => [o.a, o.b].map(p => [p[0] + o.nx * TREAD * (TREADS + 1), p[1] + o.nz * TREAD * (TREADS + 1)]))].map(flat), [x0, x1] = [Math.min, Math.max].map(f => f(...reach.map(p => p[0]))), [y0, y1] = [Math.min, Math.max].map(f => f(...reach.map(p => p[1])));
  const k = zoom * Math.min((W - 110) / Math.max(1, x1 - x0), (H - 110) / Math.max(1, y1 - y0)), at = p => { const [x, y] = flat(p); return [W / 2 + panX + k * (x - (x0 + x1) / 2), H / 2 + panY + k * (y - (y0 + y1) / 2)]; };
  const path = (pts, close) => { g.beginPath(); pts.forEach((p, i) => g[i ? 'lineTo' : 'moveTo'](...at(p))); if (close) g.closePath(); }, line = (pts, w = 1, color = THIN, dash = []) => { g.strokeStyle = color; g.lineWidth = w; g.setLineDash(dash); path(pts); g.stroke(); g.setLineDash([]); };
  /** A place t along a part and out from its inner line. */
  const on = (o, t, out = 0) => [o.a[0] + o.ux * t + o.nx * out, o.a[1] + o.uz * t + o.nz * out];
  g.lineJoin = 'miter'; g.lineCap = 'butt'; g.textAlign = 'center'; g.textBaseline = 'middle';
  g.fillStyle = INK;
  for (const w of walls) {
    const stops = [0, ...w.holes.flatMap(h => [h.from, h.to]), w.length];
    for (let i = 0; i < stops.length; i += 2) if (stops[i + 1] - stops[i] > 0.005) { path([on(w, stops[i]), on(w, stops[i + 1]), i + 2 === stops.length ? w.c : on(w, stops[i + 1], THICK), i ? on(w, stops[i], THICK) : w.d], true); g.fill(); }
  }
  floors.forEach((f, i) => { g.fillStyle = '#fff'; path(f, true); g.fill(); const color = (model.fills || []).find(k => k.corners.length === f.length && k.corners.includes(f[0]))?.color || model.fills?.[i]?.color; if (color) { g.globalAlpha = 0.25; g.fillStyle = color; g.fill(); g.globalAlpha = 1; } });
  const hung = [];
  for (const w of walls) for (const h of w.holes) {
    const wide = h.to - h.from;
    line([on(w, h.from), on(w, h.from, THICK)], 1.5, INK); line([on(w, h.to), on(w, h.to, THICK)], 1.5, INK);
    if (h.type === 'window') for (const out of [0, THICK / 2, THICK]) line([on(w, h.from, out), on(w, h.to, out)], 1.2, INK);
    else if (h.type === 'door') {
      // A door between two rooms is in a wall of each, but there is only one.
      const m = on(w, (h.from + h.to) / 2); if (hung.some(k => Math.hypot(k[0] - m[0], k[1] - m[1]) < 0.5)) continue; hung.push(m);
      // The leaf hangs on the side nearest to a corner. A wide one gets two leaves.
      const first = h.from <= w.length - h.to, leaves = wide > 1.25 ? [[h.from, 1, wide / 2], [h.to, -1, wide / 2]] : [first ? [h.from, 1, wide] : [h.to, -1, wide]];
      for (const [hinge, way, r] of leaves) { line([on(w, hinge), on(w, hinge, -r)], 2, INK); line(Array.from({ length: 13 }, (_, i) => { const a = i / 12 * Math.PI / 2; return on(w, hinge + way * r * Math.sin(a), -r * Math.cos(a)); }), 1); }
    } else for (const out of [0, THICK]) line([on(w, h.from, out), on(w, h.to, out)], 1, THIN, [5, 4]);
  }
  const write = (text, p, size, color = INK, turn = 0) => { g.save(); g.translate(...at(p)); g.rotate(turn); g.font = `600 ${size}px system-ui, sans-serif`; g.lineWidth = 4; g.strokeStyle = '#fbfbf8'; g.strokeText(text, 0, 0); g.fillStyle = color; g.fillText(text, 0, 0); g.restore(); };
  for (const o of open) {
    if (isStairs(o.type)) {
      for (const t of [0, o.length]) line([on(o, t), on(o, t, TREAD * (TREADS + 0.5))], 1.5, INK);
      for (let i = 0; i <= TREADS; i++) line([on(o, 0, i * TREAD), on(o, o.length, i * TREAD)], 1, INK);
      // The zigzag says that the flight goes on.
      const m = o.length / 2, end = TREAD * (TREADS + 0.5); line([on(o, 0, end), on(o, m - 0.1, end), on(o, m - 0.04, end + 0.12), on(o, m + 0.04, end - 0.12), on(o, m + 0.1, end), on(o, o.length, end)], 1.5, INK);
      const tip = TREAD * (TREADS - 0.6); line([on(o, m, TREAD * 0.5), on(o, m, tip)], 1.5, INK); line([on(o, m - 0.08, tip - 0.14), on(o, m, tip), on(o, m + 0.08, tip - 0.14)], 1.5, INK);
      write(o.type === 'stairs' ? 'UP' : 'DN', on(o, m, TREAD * 2.5), 13);
    } else if (o.type === 'railing') { for (const out of [0, 0.05]) line([on(o, 0, out), on(o, o.length, out)], 1.2, INK); for (let i = 0, n = Math.max(1, Math.round(o.length / 0.4)); i <= n; i++) { g.fillStyle = INK; const [x, y] = at(on(o, o.length * i / n, 0.025)); g.fillRect(x - 2, y - 2, 4, 4); } }
    else for (const out of [0, THICK]) line([on(o, 0, out), on(o, o.length, out)], 1, THIN, [5, 4]);
  }
  for (const f of model.folds || []) line([f.from, f.to], 1, THIN, [9, 4, 2, 4]);
  for (const h of model.halfWalls || []) { path(h.corners, true); g.fillStyle = '#c9cfd6'; g.fill(); g.strokeStyle = INK; g.lineWidth = 1; g.stroke(); }
  for (const m of model.marks || []) { const [x, y] = at(m.at); g.fillStyle = FIXTURES[m.type]; g.strokeStyle = INK; g.lineWidth = 1; g.beginPath(); g.arc(x, y, 4, 0, 7); g.fill(); g.stroke(); }
  // Sizes: a line with a tick at each end. What does not fit is left out until the plan is zoomed in.
  const size = (o, from, to, px) => {
    const text = feet(to - from), out = px / k; g.font = '600 12px system-ui, sans-serif';
    if ((to - from) * k < g.measureText(text).width + 8) return;
    const [p, q] = [on(o, from, out), on(o, to, out)], tick = 4 / k;
    line([p, q]); for (const t of [from, to]) { line([on(o, t, out - 5 / k), on(o, t, out + 5 / k)]); line([on(o, t - tick, out - tick), on(o, t + tick, out + tick)], 1.5, INK); }
    let turn = Math.atan2(at(q)[1] - at(p)[1], at(q)[0] - at(p)[0]); if (turn > Math.PI / 2 - 0.01 || turn < -Math.PI / 2 - 0.01) turn += Math.PI;
    write(text, [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2], 12, INK, turn);
  };
  const thick = THICK * k, within = (p, f) => f.reduce((odd, a, i) => { const b = f[(i + 1) % f.length]; return (a[1] > p[1]) !== (b[1] > p[1]) && p[0] < (b[0] - a[0]) * (p[1] - a[1]) / (b[1] - a[1]) + a[0] ? !odd : odd; }, false);
  if (model.walls.some(w => w.label)) {
    // The sizes of a wall between two rooms would land in the other room, so they stay out.
    for (const w of walls) { if (floors.some(f => within(on(w, w.length / 2, THICK + 0.2), f))) continue; if (w.holes.length) { const stops = [0, ...w.holes.flatMap(h => [h.from, h.to]), w.length]; stops.slice(1).forEach((t, i) => size(w, stops[i], t, thick + 15)); } size(w, 0, w.length, thick + (w.holes.length ? 34 : 15)); }
    for (const o of open) size(o, 0, o.length, -14);
  }
  floors.forEach((f, i) => {
    const area = Math.abs(f.reduce((s, p, i) => { const q = f[(i + 1) % f.length]; return s + p[0] * q[1] - q[0] * p[1]; }, 0)) / 2, c = [0, 1].map(j => (Math.min(...f.map(p => p[j])) + Math.max(...f.map(p => p[j]))) / 2), name = model.names?.[i];
    if (name) { const [x, y] = at(c); g.font = '600 15px system-ui, sans-serif'; g.fillStyle = INK; g.fillText(name, x, y - 9); }
    const [x, y] = at(c); g.font = '13px system-ui, sans-serif'; g.fillStyle = THIN; g.fillText(`${Math.round(area * 10.7639)} sq ft`, x, y + (name ? 9 : 0));
  });
  return at;
}

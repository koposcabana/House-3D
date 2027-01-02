import { wallTop } from './core.js?v=52';
import { asBuilt, along } from './parts.js?v=52';
import { FIXTURES, SIDES, steps, isStairs, isOpen, typeName } from './extras.js?v=52';

const OPENING = { 'half wall': '#ffffff', door: '#ffa24d', 'framed opening': '#ffa24d', window: '#8fd3ff', 'wide opening': '#d9c2ff', stairs: SIDES.stairs.color, 'stairs down': SIDES['stairs down'].color, railing: SIDES.railing.color };

/**
 * Draws one or more rooms as a small 3D outline. A wall joins a corner to the next one unless it has ends. active is the wall to light up, and tilt goes from 0 (side view) to 1 (from above). openings are
 * doors, windows and stairs as { type, from, to, bottom, top }. tops are the ceiling heights at the corners when they differ, folds are
 * ridges as { from, to, fromHeight, toHeight }, marks are outlets and the like as { type, at, height }, halfWalls are { corners, height }, and spots are places on the floor to point out as { at, color }. fills are floors to color, and light is where to stand next and what to point at. heading turns it so that up is the way the user faces, and you marks where they stand.
 */
export function drawModel(canvas, model) { draw(canvas, model.openings?.some(o => isStairs(o.type)) ? asBuilt(model) : model); }
function draw(canvas, { corners, walls, height, heading = 0, you = null, fills = [], light = null, active = -1, tilt = 0.6, openings = [], tops = null, folds = [], marks = [], halfWalls = [], spots = [], squares = [], zoom = 1, panX = 0, panY = 0, turning = false }) {
  const ratio = devicePixelRatio || 1, W = canvas.clientWidth, H = canvas.clientHeight, g = canvas.getContext('2d');
  if (canvas.width !== Math.round(W * ratio)) { canvas.width = Math.round(W * ratio); canvas.height = Math.round(H * ratio); }
  g.setTransform(ratio, 0, 0, ratio, 0, 0);
  g.clearRect(0, 0, W, H);
  if (!corners.length && !light) return;
  const cos = Math.cos(-heading), sin = Math.sin(-heading);
  const flat = ([x, z]) => [x * cos - z * sin, (x * sin + z * cos) * tilt], low = corners.map(flat), me = you && flat(you), rise = 0.625 * Math.sqrt(1 - tilt * tilt), up = ([x, y], h) => [x, y - h * rise], topOf = i => tops?.[i] ?? height, high = [...low.map((p, i) => up(p, topOf(i))), ...folds.flatMap(f => [up(flat(f.from), f.fromHeight), up(flat(f.to), f.toHeight)])];
  openings = [...openings, ...halfWalls.flatMap(({ corners: [a, b, c, d], height }) => [[d, c], [a, d], [b, c], [a, b]].map(([from, to], i) => ({ type: 'half wall', from, to, bottom: 0, top: height, quiet: i < 3 })))];
  const flight = o => steps({ x: o.from[0], z: o.from[1] }, { x: o.to[0], z: o.to[1] }, o.type), below = openings.filter(o => o.type === 'stairs down').flatMap(o => flight(o).flat().map(q => up(flat([q.x, q.z]), q.h)));
  const glow = light && [flat(light.at), flat(light.aim)], shown = [...low, ...below, ...spots.map(s => flat(s.at)), ...(me ? [me] : []), ...(glow ? [glow[0]] : [])], xs = shown.map(p => p[0]), ys = [...shown, ...high].map(p => p[1]);
  const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
  let k = Math.min((W - 60) / Math.max(0.5, x1 - x0), (H - 40) / Math.max(0.5, y1 - y0)), mx = (x0 + x1) / 2, my = (y0 + y1) / 2;
  if (turning && corners.length) {
    // Turned by hand, it keeps its size and turns around its own middle, instead of being fitted again from each side.
    const [ex, ez] = [0, 1].map(i => corners.map(c => c[i])), cx = (Math.min(...ex) + Math.max(...ex)) / 2, cz = (Math.min(...ez) + Math.max(...ez)) / 2, wide = Math.max(1, ...corners.map(c => Math.hypot(c[0] - cx, c[1] - cz)));
    [mx, my] = up(flat([cx, cz]), height / 2);
    k = zoom * Math.min((W - 50) / (2 * wide), (H - 30) / (2 * Math.hypot(wide, 0.625 * height / 2)));
  }
  const at = ([x, y]) => [W / 2 + panX + k * (x - mx), H / 2 + panY + k * (y - my)];
  const line = (a, b, w) => { g.lineWidth = w; g.beginPath(); g.moveTo(...at(a)); g.lineTo(...at(b)); g.stroke(); };
  g.lineCap = g.lineJoin = 'round'; g.textAlign = 'center'; g.font = `${W > 300 ? '600 15' : '12'}px system-ui, sans-serif`;
  for (const f of fills) {
    g.fillStyle = f.color; g.globalAlpha = 0.6;
    g.beginPath(); f.corners.forEach((c, i) => g[i ? 'lineTo' : 'moveTo'](...at(flat(c)))); g.fill();
    g.globalAlpha = 1;
  }
  if (glow) {
    // A lamp where to stand, shining toward the place to photograph.
    const [x, y] = at(glow[0]), b = Math.atan2(glow[1][1] - glow[0][1], glow[1][0] - glow[0][0]), beam = g.createRadialGradient(x, y, 0, x, y, 60);
    beam.addColorStop(0, 'rgba(255, 230, 115, .9)'); beam.addColorStop(1, 'rgba(255, 230, 115, 0)');
    g.fillStyle = beam;
    g.beginPath(); g.moveTo(x, y); g.arc(x, y, 60, b - 0.35, b + 0.35); g.fill();
    g.fillStyle = '#ffe673'; g.beginPath(); g.arc(x, y, 6, 0, 7); g.fill();
  }
  const ends = (w, i) => w.ends || [i, (i + 1) % low.length], bare = (w, n) => isOpen(w.side) && !openings.some(o => o.header && (f => f.off < 0.3 && f.to - f.from > 0.5 * f.length)(along(...ends(w, n).map(i => corners[i]), o.from, o.to))), alone = new Set(walls.flatMap((w, i) => bare(w, i) ? [] : ends(w, i)));
  walls.forEach((w, n) => {
    const [i, j] = ends(w, n), top = wallTop(corners[i], corners[j], topOf(i), topOf(j), folds).map(p => up(flat(p.at), p.h));
    g.strokeStyle = w.state === 2 ? '#40e673' : w.state === 1 ? '#fff' : '#ffbf33';
    if (n === active) {
      g.fillStyle = 'rgba(89, 179, 255, .45)'; g.strokeStyle = '#59b3ff';
      g.beginPath(); [low[i], low[j], ...[...top].reverse()].forEach((p, k) => g[k ? 'lineTo' : 'moveTo'](...at(p))); g.fill();
    }
    if (w.side && w.side !== 'wall') g.strokeStyle = OPENING[w.side];
    line(low[i], low[j], n === active ? 5 : 2.5);
    // Railings have no wall above them, and stairs only when they begin behind a doorway.
    if (!bare(w, n)) top.slice(1).forEach((p, k) => line(top[k], p, 1)); 
    for (const c of [i, j]) if (alone.has(c)) line(low[c], high[c], 1);
  });
  // Right angles.
  g.strokeStyle = '#fff';
  for (const [a, b, c] of squares) { line(flat(a), flat(b), 1.2); line(flat(b), flat(c), 1.2); }
  g.strokeStyle = '#ff8ad0';
  for (const f of folds) line(up(flat(f.from), f.fromHeight), up(flat(f.to), f.toHeight), 2);
  for (const o of openings) {
    const a = flat(o.from), b = flat(o.to), color = OPENING[o.type] || '#fff';
    g.strokeStyle = g.fillStyle = color;
    if (isStairs(o.type)) { for (const l of flight(o)) l.slice(1).forEach((q, i) => line(up(flat([l[i].x, l[i].z]), l[i].h), up(flat([q.x, q.z]), q.h), 1.5)); if (!o.header) continue; }
    g.globalAlpha = 0.35;
    g.beginPath(); [up(a, o.bottom), up(b, o.bottom), up(b, o.header || o.top), up(a, o.header || o.top)].forEach((p, i, q) => { g[i ? 'lineTo' : 'moveTo'](...at(p)); }); g.closePath(); g.fill();
    g.globalAlpha = 1; g.lineWidth = 2; g.stroke();
  }
  for (const k of marks) {
    const [x, y] = at(up(flat(k.at), k.height)), s = W > 300 ? 5 : 3;
    g.fillStyle = FIXTURES[k.type]; g.strokeStyle = '#11161c'; g.lineWidth = 1.5;
    g.fillRect(x - s, y - s, 2 * s, 2 * s); g.strokeRect(x - s, y - s, 2 * s, 2 * s);
  }
  g.fillStyle = '#fff';
  low.forEach(p => { g.beginPath(); g.arc(...at(p), 3, 0, 7); g.fill(); });
  for (const s of spots) { g.fillStyle = s.color; g.strokeStyle = '#11161c'; g.lineWidth = 1.5; g.beginPath(); g.arc(...at(flat(s.at)), 6, 0, 7); g.fill(); g.stroke(); }
  if (me) {
    const [x, y] = at(me);
    g.fillStyle = g.strokeStyle = '#59b3ff'; g.lineWidth = 3;
    g.beginPath(); g.arc(x, y, 5, 0, 7); g.fill();
    g.beginPath(); g.moveTo(x - 6, y - 9); g.lineTo(x, y - 15); g.lineTo(x + 6, y - 9); g.stroke();
    g.fillStyle = '#fff';
  }
  g.lineWidth = 5; g.strokeStyle = '#11161c';
  if (W > 300) for (const o of openings) if (!o.quiet) {
    const a = flat(o.from), b = flat(o.to), [x, y] = at([(a[0] + b[0]) / 2, (a[1] + b[1]) / 2 - (o.type === 'stairs' ? 0.7 : o.type === 'stairs down' ? -0.6 : (o.bottom + o.top) / 2) * rise]);
    g.fillStyle = OPENING[o.type] || '#fff'; g.strokeText(typeName(o.type), x, y); g.fillText(typeName(o.type), x, y);
  }
  g.fillStyle = '#fff';
  walls.forEach((w, n) => {
    const [i, j] = ends(w, n), a = at(low[i]), b = at(low[j]), x = (a[0] + b[0]) / 2, y = (a[1] + b[1]) / 2 - 4;
    g.strokeText(w.label, x, y); g.fillText(w.label, x, y);
  });
}

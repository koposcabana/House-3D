// The page where a room is drawn with a finger. The line becomes straight walls, whose corners and sides can be changed.
import { tidy, toDrawing, pull } from './drawing.js?v=39';
import { SIDES } from './extras.js?v=39';

const SPACE = 46, COLOR = { wall: '#fff', stairs: SIDES.stairs.color, 'stairs down': SIDES['stairs down'].color, 'wide opening': SIDES['wide opening'].color, railing: SIDES.railing.color };
const KEY = 'room-scan-drawing';
export const kept = { get drawing() { try { return JSON.parse(localStorage.getItem(KEY)); } catch { return null; } }, set drawing(d) { try { if (d) localStorage.setItem(KEY, JSON.stringify(d)); else localStorage.removeItem(KEY); } catch { /* Private browsing: it lasts until the page closes. */ } } };

/** Draws the outline as large as fits. Returns where the corners are. */
export function paint(canvas, { corners = [], sides = [], start = 0 }, { lit = null, line = null, first = false, edge = SPACE, at = null } = {}) {
  const W = canvas.clientWidth, H = canvas.clientHeight, ratio = devicePixelRatio || 1, g = canvas.getContext('2d');
  canvas.width = Math.round(W * ratio); canvas.height = Math.round(H * ratio); g.setTransform(ratio, 0, 0, ratio, 0, 0); g.clearRect(0, 0, W, H); g.lineCap = g.lineJoin = 'round';
  const wide = Math.max(...corners.map(c => c[0])), tall = Math.max(...corners.map(c => c[1])), k = Math.min((W - 2 * edge) / wide, (H - 2 * edge) / tall), p = at || corners.map(([x, y]) => [W / 2 + (x - wide / 2) * k, H / 2 + (y - tall / 2) * k]), small = edge < SPACE;
  if (line) { g.strokeStyle = '#59b3ff'; g.lineWidth = 5; g.beginPath(); line.forEach((q, i) => g[i ? 'lineTo' : 'moveTo'](...q)); g.stroke(); return p; }
  if (p.length) { g.fillStyle = 'rgba(255, 255, 255, .07)'; g.beginPath(); p.forEach((q, i) => g[i ? 'lineTo' : 'moveTo'](...q)); g.fill(); }
  p.forEach((a, i) => { const b = p[(i + 1) % p.length]; g.strokeStyle = i === lit ? '#59b3ff' : COLOR[sides[i]] || '#fff'; g.lineWidth = i === lit ? 9 : small ? 2.5 : 5; g.beginPath(); g.moveTo(...a); g.lineTo(...b); g.stroke(); });
  if (small) return p;
  g.font = '600 15px system-ui, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
  p.forEach((a, i) => { const t = sides[i]; if (!t || t === 'wall') return; const b = p[(i + 1) % p.length]; g.lineWidth = 6; g.strokeStyle = '#11161c'; g.fillStyle = COLOR[t]; const q = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]; g.strokeText(SIDES[t].label, ...q); g.fillText(SIDES[t].label, ...q); });
  p.forEach((a, i) => { const go = first && i === start; g.fillStyle = go ? '#40e673' : '#fff'; g.beginPath(); g.arc(...a, go ? 13 : 8, 0, 7); g.fill(); });
  return p;
}

export class Sketch {
  /** parts are the elements: box, canvas, hint, kinds (a row of buttons with data-side), use, over and cancel. */
  constructor(parts) {
    Object.assign(this, parts); this.corners = null; this.sides = []; this.start = 0; this.done = null; this.finger = null; this.lit = null;
    const c = this.canvas, at = e => { const b = c.getBoundingClientRect(); return [e.clientX - b.left, e.clientY - b.top]; };
    c.addEventListener('pointerdown', e => { if (this.finger) return; try { c.setPointerCapture(e.pointerId); } catch { /* The finger already left. */ } this.down(e.pointerId, at(e)); });
    c.addEventListener('pointermove', e => { if (this.finger?.id === e.pointerId) this.move(at(e)); });
    for (const t of ['pointerup', 'pointercancel']) c.addEventListener(t, e => { if (this.finger?.id === e.pointerId) this.up(t === 'pointercancel'); });
    for (const b of this.kinds.children) b.onclick = () => { if (this.lit === null) return; this.sides[this.lit] = b.dataset.side; this.lit = null; this.show(); };
    this.over.onclick = () => { this.corners = null; this.sides = []; this.start = 0; this.lit = null; this.problem = ''; this.show(); };
    this.cancel.onclick = () => this.close();
    this.use.onclick = () => { const { done } = this, d = { ...toDrawing(this.corners, this.sides), start: this.start }; this.close(); done(d); };
  }
  /** first says that corners are placed one by one, so it matters where that begins. */
  open({ drawing, first = false, done }) {
    this.done = done; this.first = first; this.problem = ''; this.lit = this.finger = null; this.box.hidden = false;
    if (drawing) { const p = paint(this.canvas, drawing); this.corners = p; this.sides = [...drawing.sides]; this.start = drawing.start || 0; } else { this.corners = null; this.sides = []; this.start = 0; }
    this.show();
  }
  close() { this.box.hidden = true; this.done = this.finger = null; }
  get isOpen() { return !this.box.hidden; }
  show() {
    const { corners: p, lit } = this;
    paint(this.canvas, { corners: p || [], sides: this.sides, start: this.start }, { lit, first: this.first, at: p || [], line: this.finger?.line });
    this.hint.textContent = this.problem || (!p ? 'Draw around the room with one finger, in one go, as seen from above. Rough is fine.' : lit !== null ? 'What is the blue side?' : `${p.length} corners. Drag a corner to move it. Tap a side that is not a wall.${this.first ? ' You begin at the green corner. Tap another corner to begin there.' : ''}`);
    this.use.disabled = !p; this.kinds.style.visibility = lit === null ? 'hidden' : '';
  }
  down(id, at) {
    this.problem = '';
    if (!this.corners) { this.finger = { id, line: [at] }; this.show(); return; }
    const near = this.corners.map((c, i) => ({ i, d: Math.hypot(c[0] - at[0], c[1] - at[1]) })).sort((a, b) => a.d - b.d)[0];
    this.finger = { id, at, moved: false, corner: near.d < 34 ? near.i : null, by: near.d < 34 ? [this.corners[near.i][0] - at[0], this.corners[near.i][1] - at[1]] : null };
  }
  move(at) {
    const f = this.finger;
    if (f.line) { if (Math.hypot(at[0] - f.line.at(-1)[0], at[1] - f.line.at(-1)[1]) > 3) { f.line.push(at); this.show(); } return; }
    f.moved ||= Math.hypot(at[0] - f.at[0], at[1] - f.at[1]) > 8;
    if (!f.moved || f.corner === null) return;
    const inside = (v, most) => Math.max(12, Math.min(most - 12, v)), to = pull(this.corners, f.corner, [inside(at[0] + f.by[0], this.canvas.clientWidth), inside(at[1] + f.by[1], this.canvas.clientHeight)]);
    if (to) { this.corners = to; this.show(); }
  }
  up(lost) {
    const f = this.finger; this.finger = null;
    if (f.line) {
      const p = lost ? null : tidy(f.line);
      if (p) { this.corners = p; this.sides = p.map(() => 'wall'); this.start = 0; this.problem = ''; } else this.problem = 'That did not make a room. Draw all the way around, back to where you began.';
    } else if (!f.moved && !lost) {
      if (f.corner !== null) { if (this.first) this.start = f.corner; this.lit = null; }
      else {
        const off = this.corners.map((a, i) => { const b = this.corners[(i + 1) % this.corners.length], l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1, t = Math.max(0, Math.min(1, ((f.at[0] - a[0]) * (b[0] - a[0]) + (f.at[1] - a[1]) * (b[1] - a[1])) / l ** 2)); return { i, d: Math.hypot(a[0] + t * (b[0] - a[0]) - f.at[0], a[1] + t * (b[1] - a[1]) - f.at[1]) }; }).sort((a, b) => a.d - b.d)[0];
        this.lit = off.d < 40 ? off.i : null;
      }
    }
    this.show();
  }
}

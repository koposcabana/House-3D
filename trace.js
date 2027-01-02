// Trace: the person drags a green circle from corner to corner around one room and confirms each one. No pictures.
import * as C from './core.js?v=51';
import { mainTurn } from './core.js?v=51';
import { Survey, bearing } from './survey.js?v=51';
import { PhotoScan } from './photo.js?v=51';

const flat = (a, b) => Math.hypot(a.x - b.x, a.z - b.z), toward = (p, angle, d) => ({ x: p.x + Math.sin(angle) * d, z: p.z - Math.cos(angle) * d });
const quarter = Math.PI / 2;

export class DragTrace extends PhotoScan {
  constructor(session, gl, tools) { super(session, gl, tools); this.hand = true; this.scale = null; }
  get hasResult() { return !!this.survey?.active.corners.length; }
  begun(y) { this.survey = new Survey(y); this.survey.hand = true; this.survey.square = this.survey.squareStart = this.saved.square; this.replan(); }
  /** The corner the room closes at, once there are enough corners. */
  get start() { const p = this.plan; return p?.mark === 'next' && p.join ? this.survey.active.corner(p.join[1]) : null; }

  /** Moves a place onto a right angle with the walls so far, when right angles are on and it is close to one. slack is how far it may move, in meters. */
  snap(at, slack = 0.08) {
    const start = this.start, r = this.survey.active, c = this.plan.mark === 'next' && r.corner(this.plan.corner), p = { x: at.x, z: at.z }, walls = r.walls().map(([a, b]) => ({ angle: bearing(a, b), length: flat(a, b) })), d = c && flat(c, p);
    if (!this.square || !c || !walls.length || d < 0.01) return p;
    // After only short walls, the first long one tells the direction of the room better than they do. They follow it later.
    if (d > 1 && d > 3 * walls.reduce((s, w) => s + w.length, 0)) return p;
    const { turn: main } = mainTurn(walls), a = bearing(c, p), before = r.prev(c), back = before && bearing(c, before), apart = (x, y) => Math.abs(Math.atan2(Math.sin(x - y), Math.cos(x - y)));
    // The nearest of the four directions, but never back over the last wall.
    const turn = [0, 1, 2, 3].map(k => main + k * quarter).filter(t => !before || apart(t, back) > 0.8).sort((x, y) => apart(x, a) - apart(y, a))[0], off = apart(turn, a);
    if (off > 12 * Math.PI / 180 && !(off < 1.2 && d * Math.sin(off) < slack)) return p;
    let l = Math.max(0.03, d * Math.cos(off));
    // Straight across from the first corner, the last wall is square too.
    if (start) { const e = Math.sin(turn) * (start.x - c.x) - Math.cos(turn) * (start.z - c.z); if (Math.abs(l - e) < 0.12 && e > 0.1) l = e; }
    return toward(c, turn, l);
  }
  /** Puts the circle down. It snaps to the first corner, and to right angles when those are on. */
  setMarker(at, exact = false) {
    const first = this.putting?.a;
    if (first) {
      // Both edges are in one wall, so the second one stays on the line through the first.
      const c = this.survey.active.corner(this.plan.corner), l = c && flat(c, first);
      const t = l > 0.1 ? ((at.x - c.x) * (first.x - c.x) + (at.z - c.z) * (first.z - c.z)) / l : 0, p = l > 0.1 ? { x: c.x + (first.x - c.x) * t / l, z: c.z + (first.z - c.z) * t / l } : this.snap(at);
      this.marker = { ...p, touched: true }; return;
    }
    if (this.putting && !exact) { this.marker = { ...this.snap(at), touched: true }; return; }
    // Small steps go exactly where they are sent.
    if (exact) { this.marker = { x: at.x, z: at.z, touched: true }; return; }
    const start = this.start;
    const p = this.snap(at);
    this.marker = start && flat(at, start) < 0.15 ? { x: start.x, z: start.z, touched: true, closes: true } : { ...p, touched: true };
  }
  /** Nothing is guessed. The circle stays in the middle of the screen until it is moved another way. */
  guess() {
    const p = this.plan;
    if (this.guessed !== p) {
      this.putting = null;
      this.guessed = p; this.marker = null; this.tallSet = p.mark !== 'height' || this.survey.active.measured.length > 0;
      if (p.corner) this.side = this.survey.sideOf(p.corner);
    }
    if (p.mark === 'height' && !this.tallSet) { const h = this.heightAt(this.ray.dir); if (h > 1.2 && h < 7) this.tall = h; }
    if (!this.marking) { if (!this.grab && !this.steady) this.marker = null; return; }
    if (this.grab || this.lining || this.marker?.touched) return;
    const q = C.hitHorizontal(this.ray, this.survey.floorY, 9);
    if (q) { this.setMarker(q); this.marker.touched = false; this.marker.free = true; } else this.marker = null;
  }

  /** Buttons that only Trace has. Returns whether it was one of them. */
  more(action) {
    const r = this.survey?.active;
    if (action.startsWith('put:')) { this.choosing = null; this.side = 'wall'; this.sidePicked = null; this.putting = { type: action.slice(4), a: null, plan: this.plan }; this.marker = null; }
    else if (action === 'putOff') { this.putting = null; this.marker = null; }
    else if (action === 'putHere') this.putHere();
    else if (action === 'aim') { this.marker = null; this.tallSet = this.plan.mark !== 'height'; }
    else if (action === 'details') this.details(this);
    else if (action === 'realSide') {
      const hit = this.survey.onWall(r, this.camera, this.ray.dir)?.from || r.walls().sort((a, b) => flat(...b) - flat(...a))[0][0];
      this.choosing = { corner: hit.id };
      this.typeSide(hit.id);
    } else if (action === 'typeSide') this.typeSide(this.choosing.corner);
    else return false;
    return true;
  }
  /** Marks one edge of the door or window being drawn. The second edge finishes it, and the wall carries on. */
  putHere() {
    const at = this.marker?.free && this.touch?.marker || this.marker, { type, a } = this.putting, c = this.survey.active.corner(this.plan.corner);
    if (!at) { this.toast('Point at the floor first.'); return; }
    if (!a) { this.putting.a = { x: at.x, z: at.z }; this.marker = null; return; }
    if (flat(a, at) < 0.3) { this.toast(`That ${type} is less than a foot wide. Move the circle to its other edge.`); return; }
    // From left to right as seen from the room, which is the way the corners go.
    const [p, q] = flat(c, a) < flat(c, at) ? [a, at] : [at, a], n = k => ({ x: k.x, z: k.z });
    this.survey.decide({ opening: { type, a: n(p), b: n(q), low: null, high: null } });
    this.putting = null; this.marker = null; this.replan(); this.save(this.result());
    this.toast(`Added the ${type}. Now go on to the end of this wall.`);
  }
  typeSide(id) {
    this.askLength('Real length of the side lit in blue, corner to corner', real => {
      const before = this.scale;
      this.scale = { id, real };
      const problem = this.room.scaleSet ? null : 'That does not match the scan. Check the side and the units.';
      if (problem) { this.scale = before; return problem; }
      const after = this.scale;
      this.note({ undo: () => { this.scale = before; }, redo: () => { this.scale = after; } });
      this.choosing = null;
      this.toast(`Size corrected by ${(Math.abs(this.room.scale - 1) * 100).toFixed(1)}%.`);
      this.save(this.result());
    });
  }

  /** The outline in the form the results page and the details step use. */
  get room() {
    const s = this.survey, a = s.active, list = s.chain(), r = new C.Room();
    r.floorY = s.floorY; r.corners = list.map(c => [c.x, c.z]); r.closed = !!a.outline();
    r.walls = Array.from({ length: Math.max(0, list.length - (r.closed ? 0 : 1)) }, (_, i) => r.newWall(i));
    if (!Number.isNaN(a.height)) r.setHeight(a.height, a.realHeight ?? null);
    for (const w of r.walls) w.confirmed = true;
    const c = this.scale && a.corner(this.scale.id), d = c && a.corner(c.next);
    if (d) r.setScale(flat(c, d), this.scale.real);
    return r;
  }
  get scaleFactor() { return this.scale ? this.room.scale : 1; }
  /** Doors and windows seen on the way. Sides that are not walls are kept apart. */
  get openings() { return this.survey.active.openings.filter(o => o.mid && !o.side).map(({ type, a, b, low, high }) => ({ type, a: { x: a.x, z: a.z }, b: { x: b.x, z: b.z }, low, high })); }
  about() { const r = this.plan?.kind === 'done' ? this.room : null; return r ? `${r.corners.length} sides, ${Math.round(r.floorArea() * 10.7639)} sq ft.` : ' '; }
  result() {
    const s = this.survey, room = this.room, sides = s.chain().map(c => c.side || 'wall');
    const r = room.toResult({ version: this.version, mode: 'drag', date: new Date().toISOString(), rightAngles: this.square, heightFrom: this.heightFrom ?? null, sides, name: s.active.name || null, wallColor: s.active.wallColor, floorColor: s.active.floorColor, log: s.record() });
    const openings = this.openings;
    if (room.closed && (openings.length || sides.some(k => k !== 'wall'))) r.openings = Survey.fromTrace({ floorY: s.floorY, height: s.active.height, corners: room.corners, eyes: [], sides, openings }).details(r);
    return r;
  }
}

// Trace: the person drags a green circle from corner to corner around one room and confirms each one. No pictures.
import * as C from './core.js?v=23';
import { Survey, bearing } from './survey.js?v=23';
import { PhotoScan } from './photo.js?v=23';

const flat = (a, b) => Math.hypot(a.x - b.x, a.z - b.z), toward = (p, angle, d) => ({ x: p.x + Math.sin(angle) * d, z: p.z - Math.cos(angle) * d });
const quarter = Math.PI / 2;

export class DragTrace extends PhotoScan {
  constructor(session, gl, tools) { super(session, gl, tools); this.hand = true; this.square = this.saved.square; this.scale = null; }
  get hasResult() { return !!this.survey?.active.corners.length; }
  begun(y) { this.survey = new Survey(y); this.survey.hand = true; this.replan(); }
  /** The corner the room closes at, once there are enough corners. */
  get start() { const p = this.plan; return p?.mark === 'next' && p.join ? this.survey.active.corner(p.join[1]) : null; }

  /** Puts the circle down. It snaps to the first corner, and to right angles when those are on. */
  setMarker(at, exact = false) {
    // Small steps go exactly where they are sent.
    if (exact) { this.marker = { x: at.x, z: at.z, touched: true }; return; }
    const start = this.start, r = this.survey.active, c = this.plan.mark === 'next' && r.corner(this.plan.corner), [side] = r.walls();
    let p = { x: at.x, z: at.z };
    if (this.square && c && side) {
      const main = bearing(...side), a = bearing(c, p), turn = Math.round((a - main) / quarter) * quarter + main;
      if (Math.abs(a - turn) < 12 * Math.PI / 180) {
        let d = flat(c, p) * Math.cos(a - turn);
        // Straight across from the first corner, the last wall is square too.
        if (start) { const e = Math.sin(turn) * (start.x - c.x) - Math.cos(turn) * (start.z - c.z); if (Math.abs(d - e) < 0.12 && e > 0.1) d = e; }
        p = toward(c, turn, d);
      }
    }
    this.marker = start && flat(at, start) < 0.15 ? { x: start.x, z: start.z, touched: true, closes: true } : { ...p, touched: true };
  }
  /** Nothing is guessed. The circle stays in the middle of the screen until it is moved another way. */
  guess() {
    const p = this.plan;
    if (this.guessed !== p) {
      this.guessed = p; this.marker = null; this.tallSet = p.mark !== 'height' || this.survey.active.measured.length > 0;
      if (p.corner) this.side = this.survey.sideOf(p.corner);
    }
    if (p.mark === 'height' && !this.tallSet) { const h = this.heightAt(this.ray.dir); if (h > 1.2 && h < 7) this.tall = h; }
    if (!this.marking) { if (!this.grab && !this.steady) this.marker = null; return; }
    if (this.grab || this.lining || this.marker?.touched) return;
    const q = C.hitHorizontal(this.ray, this.survey.floorY, 9);
    if (q) { this.setMarker(q); this.marker.touched = false; this.marker.free = true; } else this.marker = null;
  }
  toggleSquare() {
    this.square = this.saved.square = !this.square;
    const s = this.survey;
    if (!this.square) { this.toast('Right angles are off.'); return; }
    if (!s?.active.outline()) { this.toast('Right angles are on. The green circle snaps to them.'); return; }
    const to = C.squareUp(s.active.outline().map(c => [c.x, c.z]), true);
    if (to.far) { this.toast(`A corner would have to move ${C.feet(to.far * this.scaleFactor)}, so nothing changed.`); return; }
    s.decide({ square: true });
    this.toast(`Right angles are on. No corner moved more than ${(to.moved * this.scaleFactor * 39.37).toFixed(1)} inches. Back undoes it.`);
    this.replan(); this.save(this.result());
  }

  /** Buttons that only Trace has. Returns whether it was one of them. */
  more(action) {
    const r = this.survey?.active;
    if (action === 'aim') { this.marker = null; this.tallSet = this.plan.mark !== 'height'; }
    else if (action === 'details') this.details(this);
    else if (action === 'realSide') {
      const hit = this.survey.onWall(r, this.camera, this.ray.dir)?.from || r.walls().sort((a, b) => flat(...b) - flat(...a))[0][0];
      this.choosing = { corner: hit.id };
      this.typeSide(hit.id);
    } else if (action === 'typeSide') this.typeSide(this.choosing.corner);
    else return false;
    return true;
  }
  typeSide(id) {
    this.askLength('Real length of the side lit in blue, corner to corner', real => {
      const before = this.scale;
      this.scale = { id, real };
      const problem = this.room.scaleSet ? null : 'That does not match the scan. Check the side and the units.';
      if (problem) { this.scale = before; return problem; }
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
  back() {
    // The typed length goes first, because it came last.
    if (this.scale && this.plan?.kind === 'done' && !this.lining && !this.undoTurn && !this.choosing) { this.scale = null; this.toast('The typed length is gone.'); this.save(this.result()); return; }
    super.back();
  }
  result() {
    const s = this.survey, room = this.room, sides = s.chain().map(c => c.side || 'wall');
    const r = room.toResult({ version: this.version, mode: 'drag', date: new Date().toISOString(), rightAngles: this.square, heightFrom: this.heightFrom ?? null, sides, name: s.active.name || null, wallColor: s.active.wallColor, floorColor: s.active.floorColor, log: s.record() });
    const openings = this.openings;
    if (room.closed && (openings.length || sides.some(k => k !== 'wall'))) r.openings = Survey.fromTrace({ floorY: s.floorY, height: s.active.height, corners: room.corners, eyes: [], sides, openings }).details(r);
    return r;
  }
}

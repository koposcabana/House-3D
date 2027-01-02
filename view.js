// Lets fingers or a mouse turn, zoom and move a wireframe. drawModel uses heading, tilt, zoom, panX and panY from here.
const START = { heading: 0.5, tilt: 0.6, zoom: 1, panX: 0, panY: 0 }, clamp = (v, a, b) => Math.min(b, Math.max(a, v));

export class View {
  /** changed is called after each move. */
  constructor(canvas, changed) {
    Object.assign(this, START, { canvas, changed }); this.fingers = new Map(); this.tapped = 0; this.moved = 0; this.flat = false;
    canvas.addEventListener('pointerdown', e => { try { canvas.setPointerCapture(e.pointerId); } catch { /* The finger already left. */ } this.fingers.set(e.pointerId, [e.clientX, e.clientY]); if (this.fingers.size === 1) this.moved = 0; else this.moved = 99; });
    canvas.addEventListener('pointermove', e => this.move(e.pointerId, e.clientX, e.clientY));
    canvas.addEventListener('pointerup', e => this.up(e.pointerId));
    canvas.addEventListener('pointercancel', e => { this.fingers.delete(e.pointerId); });
    canvas.addEventListener('wheel', e => { e.preventDefault(); this.zoomBy(Math.exp(-e.deltaY * 0.0015), e.clientX, e.clientY); this.changed(); }, { passive: false });
  }
  get state() { const { heading, tilt, zoom, panX, panY } = this; return { heading, tilt, zoom, panX, panY, turning: true }; }
  reset(to = {}) { Object.assign(this, START, to); this.fingers.clear(); }
  /** Zooms so that what is at a place on the screen stays there. */
  zoomBy(by, x, y) {
    const zoom = clamp(this.zoom * by, 0.5, 12), k = zoom / this.zoom, b = this.canvas.getBoundingClientRect(), px = x - b.left - b.width / 2, py = y - b.top - b.height / 2;
    this.panX = px - (px - this.panX) * k; this.panY = py - (py - this.panY) * k; this.zoom = zoom;
    this.keep(b);
  }
  /** The model cannot be pushed out of sight. */
  keep({ width, height } = this.canvas.getBoundingClientRect()) { const w = width * 0.5 * Math.max(1, this.zoom), h = height * 0.5 * Math.max(1, this.zoom); this.panX = clamp(this.panX, -w, w); this.panY = clamp(this.panY, -h, h); }
  move(id, x, y) {
    const from = this.fingers.get(id);
    if (!from) return;
    const before = [...this.fingers.values()];
    this.fingers.set(id, [x, y]);
    this.moved += Math.hypot(x - from[0], y - from[1]);
    if (before.length === 1 && this.flat) { this.panX += x - from[0]; this.panY += y - from[1]; this.keep(); }
    else if (before.length === 1) { this.heading += (x - from[0]) * 0.01; this.tilt = clamp(this.tilt + (y - from[1]) * 0.003, 0.1, 1); }
    else if (before.length === 2) {
      const now = [...this.fingers.values()], far = ([a, b]) => Math.max(20, Math.hypot(a[0] - b[0], a[1] - b[1])), mid = ([a, b]) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], [p, q] = [mid(before), mid(now)];
      this.panX += q[0] - p[0]; this.panY += q[1] - p[1];
      this.zoomBy(far(now) / far(before), ...q);
    } else return;
    this.changed();
  }
  up(id) {
    const at = this.fingers.get(id);
    if (!this.fingers.delete(id) || this.fingers.size || this.moved > 8) return;
    if (this.tap) { const b = this.canvas.getBoundingClientRect(); this.tap([at[0] - b.left, at[1] - b.top]); return; }
    // Two quick taps bring it back to the start.
    if (performance.now() - this.tapped < 350) { this.reset({ heading: this.home ?? START.heading }); this.changed(); this.tapped = 0; } else this.tapped = performance.now();
  }
}

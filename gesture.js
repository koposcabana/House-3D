// Turns touches on the camera view into moves for the outline. Positions are in screen pixels.
const SLOP = 12, TURN = 5 * Math.PI / 180, GROW = 0.08;

/**
 * One finger drags, two fingers turn and resize. A small movement does nothing, so a tap stays a tap and a twist
 * does not also resize. on has start(), drag(from, to), turn(angle, grow), end() and tap(point).
 */
export class Gesture {
  constructor(on) { this.on = on; this.fingers = new Map(); this.reset(); }
  reset() { this.active = false; this.began = null; this.pair = null; this.turning = false; this.growing = false; this.many = false; }
  begin() { if (!this.active) { this.active = true; this.on.start(); } }
  measure() {
    const [a, b] = [...this.fingers.values()];
    return { angle: Math.atan2(b[1] - a[1], b[0] - a[0]), span: Math.max(20, Math.hypot(b[0] - a[0], b[1] - a[1])) };
  }
  down(id, x, y) {
    this.fingers.set(id, [x, y]);
    if (this.fingers.size === 1) this.began = [x, y];
    if (this.fingers.size === 2) { this.many = true; this.pair = this.measure(); this.turning = this.growing = false; }
  }
  move(id, x, y) {
    const from = this.fingers.get(id);
    if (!from) return;
    this.fingers.set(id, [x, y]);
    if (this.fingers.size === 1 && !this.many) {
      if (!this.active && Math.hypot(x - this.began[0], y - this.began[1]) < SLOP) return;
      this.begin();
      this.on.drag(from, [x, y]);
    } else if (this.fingers.size === 2) {
      const now = this.measure(), was = this.pair, turned = Math.atan2(Math.sin(now.angle - was.angle), Math.cos(now.angle - was.angle)), grown = now.span / was.span;
      // Starting to turn or resize uses up the movement so far, so the outline does not jump.
      if (!this.turning && Math.abs(turned) > TURN) { this.turning = true; was.angle = now.angle; }
      else if (this.turning) { this.begin(); this.on.turn(turned, 1); was.angle = now.angle; }
      if (!this.growing && Math.abs(grown - 1) > GROW) { this.growing = true; was.span = now.span; }
      else if (this.growing) { this.begin(); this.on.turn(0, grown); was.span = now.span; }
    }
  }
  up(id, cancelled = false) {
    if (!this.fingers.delete(id) || this.fingers.size) return;
    const { active, many, began } = this;
    this.reset();
    if (active) this.on.end(); else if (!many && !cancelled) this.on.tap(began);
  }
}

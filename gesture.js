// Turns touches on the camera view into moves for the outline. Positions are in screen pixels.
const SLOP = 12, TURN = 5 * Math.PI / 180, PINCH = 16;

/** Degrees to turn for a slide of so many pixels: fine near the start, faster further out. */
export function arcTurn(pixels) {
  const d = Math.max(0, Math.abs(pixels) - 4);
  return Math.sign(pixels) * (0.06 * d + 0.0007 * d * d) || 0;
}

/** A round dial. What it turns follows the finger around its middle, so farther out the same movement turns it less. on has start(), turn(angle since the start) and end(). */
export class Dial {
  constructor(on) { this.on = on; this.id = null; }
  down(id, x, y) { if (this.id !== null) return; this.id = id; this.last = Math.hypot(x, y) < 20 ? null : Math.atan2(y, x); this.sum = 0; this.on.start(); }
  /** x and y count from the middle of the dial. Close to it, an angle means nothing. */
  move(id, x, y) {
    if (id !== this.id) return;
    if (Math.hypot(x, y) < 20) { this.last = null; return; }
    const a = Math.atan2(y, x); if (this.last !== null) { const d = a - this.last; this.sum += Math.atan2(Math.sin(d), Math.cos(d)); this.on.turn(this.sum); }
    this.last = a;
  }
  up(id) { if (id !== this.id) return; this.id = null; this.on.end(); }
}

/**
 * The turn button. Holding it opens an arc, and sliding up or down turns the room counterclockwise or clockwise as
 * seen from above. on has start(), turn(radians), show(offset, degrees), end() and tap().
 */
export class Arc {
  constructor(on) { this.on = on; this.id = null; }
  down(id, y) {
    if (this.id !== null) return;
    this.id = id; this.y = y; this.degrees = 0; this.active = false;
    this.on.show(0, 0);
  }
  move(id, y) {
    if (id !== this.id) return;
    const degrees = arcTurn(y - this.y);
    if (degrees && !this.active) { this.active = true; this.on.start(); }
    if (this.active && degrees !== this.degrees) { this.on.turn((degrees - this.degrees) * Math.PI / 180); this.degrees = degrees; }
    this.on.show(y - this.y, degrees);
  }
  up(id) {
    if (id !== this.id) return;
    this.id = null;
    if (this.active) this.on.end(); else this.on.tap();
  }
}

/**
 * One finger drags and two fingers turn or pinch. A small movement does nothing, so a tap stays a tap.
 * on has start(), drag(from, to), turn(angle), end() and tap(point), and may have pinch(ratio, middle), where ratio is
 * how much farther apart the fingers are than just before.
 */
export class Gesture {
  constructor(on) { this.on = on; this.fingers = new Map(); this.reset(); }
  reset() { this.active = false; this.began = null; this.pair = null; this.turning = false; this.apart = null; this.pinching = false; this.many = false; }
  begin() { if (!this.active) { this.active = true; this.on.start(); } }
  measure() {
    const [a, b] = [...this.fingers.values()];
    return Math.atan2(b[1] - a[1], b[0] - a[0]);
  }
  /** How far apart two fingers are, and the place between them. */
  spread() { const [a, b] = [...this.fingers.values()]; return { d: Math.max(20, Math.hypot(a[0] - b[0], a[1] - b[1])), middle: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2] }; }
  down(id, x, y) {
    this.fingers.set(id, [x, y]);
    if (this.fingers.size === 1) this.began = [x, y];
    if (this.fingers.size === 2) { this.many = true; this.pair = this.measure(); this.turning = false; this.apart = this.spread().d; this.pinching = false; }
  }
  move(id, x, y) {
    const from = this.fingers.get(id);
    if (!from) return;
    this.fingers.set(id, [x, y]);
    if (this.fingers.size === 1 && !this.many) {
      if (!this.active && Math.hypot(x - this.began[0], y - this.began[1]) < SLOP) return;
      // The small movement that started it counts too, so what is dragged stays under the finger.
      const first = this.active ? from : this.began;
      this.begin();
      this.on.drag(first, [x, y]);
    } else if (this.fingers.size === 2) {
      const now = this.measure(), turned = Math.atan2(Math.sin(now - this.pair), Math.cos(now - this.pair));
      // Starting to turn uses up the movement so far, so the outline does not jump.
      if (!this.turning && Math.abs(turned) > TURN) { this.turning = true; this.pair = now; }
      else if (this.turning) { this.begin(); this.on.turn(turned); this.pair = now; }
      if (!this.on.pinch) return;
      const { d, middle } = this.spread();
      if (!this.pinching && Math.abs(d - this.apart) > PINCH) { this.pinching = true; this.apart = d; }
      else if (this.pinching) { this.begin(); this.on.pinch(d / this.apart, middle); this.apart = d; }
    }
  }
  up(id, cancelled = false) {
    if (!this.fingers.delete(id) || this.fingers.size) return;
    const { active, many, began } = this;
    this.reset();
    if (active) this.on.end(); else if (!many && !cancelled) this.on.tap(began);
  }
}

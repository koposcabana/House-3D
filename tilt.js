// How far up the phone points, from its motion sensors. Those keep working when the camera sees only a plain ceiling
// and AR loses its place.
const RAD = Math.PI / 180;

/** The angle of the back camera above level, in radians, from the angles a deviceorientation event gives. */
export const elevation = (beta, gamma) => Math.asin(Math.max(-1, Math.min(1, -Math.cos(beta * RAD) * Math.cos(gamma * RAD))));

export class Tilt {
  constructor() { this.now = null; this.at = -1e9; this.offset = 0; this.samples = 0; }
  read({ beta, gamma }, time) { if (Number.isFinite(beta) && Number.isFinite(gamma)) { this.now = elevation(beta, gamma); this.at = time; } }
  /** While AR works, learns how far the sensors are from what AR says. */
  learn(angle, time) {
    if (time - this.at > 100) return;
    this.samples++;
    this.offset += (angle - this.now - this.offset) * Math.max(0.05, 1 / this.samples);
  }
  /** The line of sight from where the phone last was toward something at (x, z), or null when the sensors cannot be trusted. */
  ray(origin, x, z, time) {
    if (time - this.at > 500 || this.samples < 20 || Math.abs(this.offset) > 12 * RAD) return null;
    const a = this.now + this.offset, dx = x - origin.x, dz = z - origin.z, d = Math.hypot(dx, dz) || 1;
    return { origin: { ...origin }, dir: { x: dx / d * Math.cos(a), y: Math.sin(a), z: dz / d * Math.cos(a) } };
  }
}

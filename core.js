// Room geometry with no browser dependencies. Points are {x, y, z} in meters, y up.

export const DEFAULT_HEIGHT = 2.44;
export const DEPTH_TOLERANCE = 0.12;

const v = (x, y, z) => ({ x, y, z });
const plus = (a, b, s = 1) => v(a.x + b.x * s, a.y + b.y * s, a.z + b.z * s);
const minus = (a, b) => v(a.x - b.x, a.y - b.y, a.z - b.z);
const size = a => Math.hypot(a.x, a.y, a.z);
export const distance = (a, b) => size(minus(a, b));
const unit = a => { const n = size(a); return v(a.x / n, a.y / n, a.z / n); };

/** Column-major 4x4 product a * b. */
export function multiply(a, b) {
  const r = new Float32Array(16);
  for (let c = 0; c < 4; c++) for (let i = 0; i < 4; i++) {
    r[c * 4 + i] = a[i] * b[c * 4] + a[4 + i] * b[c * 4 + 1] + a[8 + i] * b[c * 4 + 2] + a[12 + i] * b[c * 4 + 3];
  }
  return r;
}

/** Column-major matrix applied to a point; w is 1. */
export const transform = (m, p) => v(
  m[0] * p.x + m[4] * p.y + m[8] * p.z + m[12],
  m[1] * p.x + m[5] * p.y + m[9] * p.z + m[13],
  m[2] * p.x + m[6] * p.y + m[10] * p.z + m[14]);

/** Camera-space point for a screen position (0..1, top left origin) at a depth along the view axis. */
export function unproject(projection, sx, sy, depth) {
  return v((2 * sx - 1 + projection[8]) / projection[0] * depth, (1 - 2 * sy + projection[9]) / projection[5] * depth, -depth);
}

/** World ray through the exact center of the screen. */
export function centerRay(projection, camera) {
  const origin = v(camera[12], camera[13], camera[14]);
  return { origin, dir: unit(minus(transform(camera, unproject(projection, 0.5, 0.5, 1)), origin)) };
}

/** World direction through a place in the view, given from 0 to 1 from the top left. */
export function direction(camera, projection, sx, sy) {
  return unit(minus(transform(camera, unproject(projection, sx, sy, 1)), v(camera[12], camera[13], camera[14])));
}

/** The point a set distance along a ray. */
export const along = (ray, d) => plus(ray.origin, unit(ray.dir), d);

/** Degrees between where a ray points and a point in the room. */
export function angleTo(ray, p) {
  const a = unit(ray.dir), b = unit(minus(p, ray.origin));
  return Math.acos(Math.min(1, Math.max(-1, a.x * b.x + a.y * b.y + a.z * b.z))) * 180 / Math.PI;
}

/** Where the ray meets a level surface, or null when it points away or lands too far off. */
export function hitHorizontal(ray, y, maxDistance) {
  const d = unit(ray.dir);
  if (Math.abs(d.y) < 0.02) return null;
  const t = (y - ray.origin.y) / d.y;
  if (t <= 0 || t > maxDistance) return null;
  const p = plus(ray.origin, d, t);
  return v(p.x, y, p.z);
}

/**
 * Height above y where the ray passes closest to the vertical line at (x, z), plus how far to the side it
 * passes (positive is right of the line). Null when the line is behind the phone.
 */
export function heightAtVertical(ray, x, z, y) {
  const o = ray.origin, d = unit(ray.dir), h2 = d.x * d.x + d.z * d.z;
  const t = ((x - o.x) * d.x + (z - o.z) * d.z) / h2;
  if (h2 < 1e-4 || t <= 0) return null;
  const n = Math.sqrt(h2), px = o.x + t * d.x - x, pz = o.z + t * d.z - z;
  return { height: o.y + t * d.y - y, side: (-px * d.z + pz * d.x) / n, distance: Math.hypot(x - o.x, z - o.z) };
}

/**
 * The top edge of the wall from a to b as [{ at: [x, z], h }]. ha and hb are the ceiling heights at its ends. Where the
 * end of a ridge or fold touches the wall, the edge bends to meet it.
 */
export function wallTop(a, b, ha, hb, folds = []) {
  const dx = b[0] - a[0], dz = b[1] - a[1], l = Math.hypot(dx, dz) || 1;
  const bends = folds.flatMap(f => [[f.from, f.fromHeight], [f.to, f.toHeight]]).map(([p, h]) => ({ at: p, h, t: ((p[0] - a[0]) * dx + (p[1] - a[1]) * dz) / l, off: Math.abs((p[0] - a[0]) * dz - (p[1] - a[1]) * dx) / l }))
    .filter(p => p.off < 0.12 && p.t > 0.05 && p.t < l - 0.05).sort((p, q) => p.t - q.t);
  return [{ at: a, h: ha }, ...bends.map(({ at, h }) => ({ at, h })), { at: b, h: hb }];
}

/** Why a ceiling reading cannot be right, or null when it can. low means the person said this corner has a low ceiling. */
export function ceilingProblem(h, low = false) {
  if (!h) return 'The corner you marked is behind you. Turn around to face it.';
  if (Math.abs(h.side) > Math.max(0.4, h.distance * 0.2)) return `Move the cross ${h.side > 0 ? 'left' : 'right'}, onto the blue line above the corner.`;
  if (h.height < (low ? 0.4 : 1.2)) return 'Tilt further up, to where the walls meet the ceiling.';
  if (h.height < 1.9 && !low) return `That makes the ceiling only ${feet(h.height)} high. If the cross is on the ceiling, go back one step and mark the corner again.`;
  if (h.height > 6) return `That makes the ceiling ${feet(h.height)} high. If the cross is on the ceiling, go back one step and mark the corner again.`;
  return null;
}

/** Points where detected walls [ax, az, bx, bz] would meet if each were extended by at most reach meters. */
export function suggestCorners(walls, reach) {
  const out = [], over = (t, l) => t < 0 ? -t * l : t > 1 ? (t - 1) * l : 0;
  walls.forEach((p, i) => walls.slice(i + 1).forEach(q => {
    const rx = p[2] - p[0], rz = p[3] - p[1], sx = q[2] - q[0], sz = q[3] - q[1];
    const lp = Math.hypot(rx, rz), lq = Math.hypot(sx, sz), cross = rx * sz - rz * sx;
    // Under 30 degrees apart the intersection is unreliable.
    if (lp < 0.2 || lq < 0.2 || Math.abs(cross) / (lp * lq) < 0.5) return;
    const t = ((q[0] - p[0]) * sz - (q[1] - p[1]) * sx) / cross, u = ((q[0] - p[0]) * rz - (q[1] - p[1]) * rx) / cross;
    if (over(t, lp) > reach || over(u, lq) > reach) return;
    const c = [p[0] + t * rx, p[1] + t * rz];
    if (!out.some(k => Math.hypot(k[0] - c[0], k[1] - c[1]) < 0.1)) out.push(c);
  }));
  return out;
}

const orient = (a, b, c) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
const cross = (a, b, c, d) => orient(a, b, c) * orient(a, b, d) < 0 && orient(c, d, a) * orient(c, d, b) < 0;

/** The lowest level surface seen often enough to trust: tables and beds sit above the floor. */
export class FloorFinder {
  constructor() { this.bins = new Map(); }
  add(y) {
    const k = Math.round(y / 0.04), b = this.bins.get(k) || { n: 0, sum: 0 };
    b.n++; b.sum += y; this.bins.set(k, b);
  }
  get() {
    let best = null;
    for (const [k, b] of this.bins) if (b.n >= 12 && (!best || k < best.k)) best = { k, y: b.sum / b.n };
    return best ? best.y : NaN;
  }
}

/**
 * What the camera has learned about one wall, on a grid of about 25 cm cells. A blank wall may never
 * give depth, so a cell also counts once it has been looked at from two clearly different directions.
 */
export class Wall {
  constructor(length, height) {
    this.cols = Math.max(1, Math.ceil(length / 0.25));
    this.rows = Math.max(1, Math.ceil(height / 0.25));
    const n = this.cols * this.rows;
    this.hits = new Uint32Array(n); this.front = new Uint32Array(n); this.behind = new Uint32Array(n); this.angles = new Uint32Array(n);
    this.confirmed = false;
    /** The user chose to move on without full coverage. */
    this.enough = false;
  }
  addDepth(along, up, offset, tolerance) {
    const c = Math.min(this.cols - 1, Math.floor(along * this.cols)), r = Math.min(this.rows - 1, Math.floor(up * this.rows));
    (Math.abs(offset) <= tolerance ? this.hits : offset > 0 ? this.front : this.behind)[r * this.cols + c]++;
  }
  addView(cell, bearing) { this.angles[cell] |= 1 << Math.min(11, Math.max(0, Math.floor((bearing + 90) / 15))); }
  /** unseen, oneAngle, seen, measured, blocked (furniture in front) or beyond (depth lands past the wall). */
  cell(c, r) {
    const i = r * this.cols + c, most = Math.max(this.hits[i], this.front[i], this.behind[i]);
    if (most >= 3) return this.hits[i] === most ? 'measured' : this.front[i] === most ? 'blocked' : 'beyond';
    const a = this.angles[i];
    if (!a) return 'unseen';
    // Two bins apart, so hovering on a bin edge does not count as two angles.
    return 31 - Math.clz32(a) - (31 - Math.clz32(a & -a)) >= 2 ? 'seen' : 'oneAngle';
  }
  fraction(...kinds) {
    let n = 0;
    for (let r = 0; r < this.rows; r++) for (let c = 0; c < this.cols; c++) if (kinds.includes(this.cell(c, r))) n++;
    return n / (this.rows * this.cols);
  }
  resolved() { return 1 - this.fraction('unseen', 'oneAngle'); }
  ready() { return this.resolved() >= 0.7; }
  looksTooClose() { return this.fraction('beyond') > 0.4; }
  /** The third of the wall (0, 1 or 2 from its first corner) with the least information. */
  weakestThird() {
    const bad = [0, 0, 0], total = [0, 0, 0];
    for (let c = 0; c < this.cols; c++) for (let r = 0; r < this.rows; r++) {
      const t = Math.min(2, Math.floor(c * 3 / this.cols)), k = this.cell(c, r);
      total[t]++;
      if (k === 'unseen' || k === 'oneAngle') bad[t]++;
    }
    const share = bad.map((b, i) => total[i] ? b / total[i] : -1);
    return share.indexOf(Math.max(...share));
  }
  /** Whether that third mainly needs a first look, rather than a second angle. */
  mostlyUnseen(third) {
    let unseen = 0, one = 0;
    for (let c = 0; c < this.cols; c++) for (let r = 0; r < this.rows; r++) {
      if (Math.min(2, Math.floor(c * 3 / this.cols)) !== third) continue;
      const k = this.cell(c, r);
      if (k === 'unseen') unseen++; else if (k === 'oneAngle') one++;
    }
    return unseen > one;
  }
}

/** How far an angle is from the nearest right angle to another, and how far that puts the end of a wall sideways. */
const offTurn = (a, b) => (a - b) - Math.PI / 2 * Math.round((a - b) / (Math.PI / 2));
/** An inch of error turns a short wall a lot, so short walls may be farther off as an angle. */
const SIDEWAYS = 0.06;
/**
 * The direction that most of the length of some walls runs along or square to. walls have { angle, length }. Returns
 * { turn, agree } with the walls that go along with it.
 */
export function mainTurn(walls, within = 10) {
  const near = t => walls.filter(w => { const d = Math.abs(offTurn(w.angle, t)); return d < within * Math.PI / 180 || w.length * Math.sin(d) < SIDEWAYS; }), total = l => l.reduce((s, w) => s + w.length ** 2, 0);
  let turn = 0, best = -1;
  for (const w of walls) { const t = total(near(w.angle)); if (t > best) { best = t; turn = w.angle; } }
  // Long walls show their direction much more exactly than short ones.
  turn += near(turn).reduce((s, w) => s + offTurn(w.angle, turn) * w.length ** 2, 0) / (best || 1);
  return { turn, agree: near(turn) };
}

/**
 * Makes every wall that is nearly parallel or at a right angle to the others exactly so, moving the corners as little
 * as it can. Returns { corners, moved (the farthest any corner went), odd (walls left as they were) }. When a corner
 * would have to move more than most, the room is not close enough to square and stays as marked. axis is the direction to follow, for
 * walls that belong to a bigger house.
 */
export function squareUp(corners, closed, { within = 10, most = 0.3, axis: given = null, free = null } = {}) {
  const n = corners.length, walls = [];
  for (let i = 0; i < (closed ? n : n - 1); i++) {
    const [a, b] = [corners[i], corners[(i + 1) % n]];
    walls.push({ i, j: (i + 1) % n, angle: Math.atan2(b[1] - a[1], b[0] - a[0]), length: Math.hypot(b[0] - a[0], b[1] - a[1]) });
  }
  const quarter = Math.PI / 2, { turn, agree: straight } = given === null ? mainTurn(walls, within) : { turn: given, agree: walls.filter(w => !free?.has(w.i)).filter(w => { const d = Math.abs(offTurn(w.angle, given)); return d < within * Math.PI / 180 || w.length * Math.sin(d) < SIDEWAYS; }) };
  if (straight.length < (given === null ? 2 : 1)) return { corners, moved: 0, odd: walls.length };
  const c = Math.cos(turn), s = Math.sin(turn), local = corners.map(([x, z]) => [c * x + s * z, c * z - s * x]);
  // Corners along one straight wall share one coordinate: the average of where they were marked.
  for (const axis of [0, 1]) {
    const group = corners.map((_, i) => i);
    for (const w of straight) if (Math.abs(Math.round((w.angle - turn) / quarter)) % 2 !== axis) { const [p, q] = [group[w.i], group[w.j]]; group.forEach((g, i) => { if (g === q) group[i] = p; }); }
    for (const g of new Set(group)) { const mine = local.filter((_, i) => group[i] === g), mean = mine.reduce((t, p) => t + p[axis], 0) / mine.length; for (const p of mine) p[axis] = mean; }
  }
  const square = local.map(([u, v]) => [c * u - s * v, s * u + c * v]), moved = Math.max(...square.map((p, i) => Math.hypot(p[0] - corners[i][0], p[1] - corners[i][1])));
  return moved > most ? { corners, moved: 0, odd: walls.length, far: moved } : { corners: square, moved, odd: walls.length - straight.length };
}

/** One room: floor corners in order, a flat floor and a flat ceiling. Stored in tracking meters. */
export class Room {
  constructor() {
    this.corners = []; this.walls = []; this.closed = false;
    this.floorY = NaN; this.height = NaN; this.scale = 1; this.scaleSet = false; this.checkError = NaN;
  }
  get heightKnown() { return !Number.isNaN(this.height); }
  get heightOrDefault() { return this.heightKnown ? this.height : DEFAULT_HEIGHT; }
  ends(i) { return [this.corners[i], this.corners[(i + 1) % this.corners.length]]; }
  rawLength(i) { const [a, b] = this.ends(i); return Math.hypot(b[0] - a[0], b[1] - a[1]); }
  length(i) { return this.rawLength(i) * this.scale; }
  newWall(i) { return new Wall(this.rawLength(i), this.heightOrDefault); }

  /** Returns null on success, otherwise a message for the user. */
  addCorner(x, z) {
    if (this.closed) return 'The room is already closed. Undo to add more corners.';
    const n = this.corners.length, p = [x, z], last = this.corners[n - 1];
    if (last) {
      if (Math.hypot(last[0] - x, last[1] - z) < 0.03) return 'That is too close to the last corner.';
      for (let i = 0; i + 2 < n; i++) {
        if (cross(this.corners[i], this.corners[i + 1], last, p)) return 'That wall would cross another wall. Mark corners in order around the room.';
      }
    }
    this.corners.push(p);
    if (n) this.walls.push(this.newWall(n - 1));
    return null;
  }
  close() {
    const n = this.corners.length, c = this.corners;
    if (this.closed) return null;
    if (n < 3) return 'Mark at least 3 corners first.';
    for (let i = 1; i + 2 < n; i++) {
      if (cross(c[i], c[i + 1], c[n - 1], c[0])) return 'The last wall would cross another wall. Undo and mark corners in order.';
    }
    this.closed = true;
    this.walls.push(this.newWall(n - 1));
    return null;
  }
  undo() {
    if (this.closed) { this.closed = false; this.walls.pop(); } else { this.corners.pop(); this.walls.pop(); }
  }
  /** The user moved a corner: what was learned about its walls no longer applies. */
  moveCorner(i, x, z) {
    this.corners[i] = [x, z];
    for (const w of [i, (i + this.corners.length - 1) % this.corners.length]) if (w < this.walls.length) this.walls[w] = this.newWall(w);
  }
  /** Tracking refined a corner slightly: keep coverage and confirmations. */
  refineCorner(i, x, z) { this.corners[i] = [x, z]; }
  /**
   * Lines the whole room up again: turns it by angle around (x, z), then slides it by (dx, dz).
   * What was learned about the walls is kept, since the walls themselves are the same.
   */
  realign({ x = 0, z = 0, angle = 0, dx = 0, dz = 0 }) {
    const c = Math.cos(angle), s = Math.sin(angle);
    this.corners = this.corners.map(([px, pz]) => [x + dx + c * (px - x) - s * (pz - z), z + dz + s * (px - x) + c * (pz - z)]);
  }
  /** real is the height in real meters when the person measured it. Correcting the scale leaves that alone. */
  setHeight(h, real = null) { this.height = h; this.realHeight = real; this.walls = this.walls.map((_, i) => this.newWall(i)); }

  setScale(raw, real) {
    if (raw < 0.3) return 'Those points are too close together. Pick a longer distance.';
    const s = real / raw;
    if (!(s > 0.5 && s < 2)) return 'That does not match the scan. Check the points and the units.';
    this.scale = s; this.scaleSet = true; if (this.realHeight) this.height = this.realHeight / s; this.checkError = NaN;
    return null;
  }
  recordCheck(raw, real) { return this.checkError = (raw * this.scale / real - 1) * 100; }
  floorArea() {
    if (!this.closed) return NaN;
    let s = 0;
    this.corners.forEach((_, i) => { const [a, b] = this.ends(i); s += a[0] * b[1] - b[0] * a[1]; });
    return Math.abs(s / 2) * this.scale ** 2;
  }

  /** Nearest wall along origin + t * dir. */
  nearestWall(o, d) {
    let best = null;
    for (let i = 0; i < this.walls.length; i++) {
      const [a, b] = this.ends(i), wx = b[0] - a[0], wz = b[1] - a[1], det = d.x * wz - d.z * wx;
      if (Math.abs(det) < 1e-9) continue;
      const t = ((a[0] - o.x) * wz - (a[1] - o.z) * wx) / det, along = ((a[0] - o.x) * d.z - (a[1] - o.z) * d.x) / det;
      const up = (o.y + t * d.y - this.floorY) / this.heightOrDefault;
      if (t > 1e-6 && along >= 0 && along <= 1 && up >= 0 && up <= 1 && (!best || t < best.t)) best = { wall: i, t, along, up };
    }
    return best;
  }

  observeDepth(camera, point, tolerance = DEPTH_TOLERANCE) {
    if (Number.isNaN(this.floorY)) return;
    const hit = this.nearestWall(camera, minus(point, camera));
    if (!hit) return;
    const [a, b] = this.ends(hit.wall), len = this.rawLength(hit.wall), nx = (b[1] - a[1]) / len, nz = -(b[0] - a[0]) / len;
    const side = p => (p.x - a[0]) * nx + (p.z - a[1]) * nz;
    this.walls[hit.wall].addDepth(hit.along, hit.up, side(camera) >= 0 ? side(point) : -side(point), tolerance);
  }
  /** Marks every wall cell the camera can see. m is projection * view, column-major. */
  observeView(camera, m, maxDistance) {
    if (Number.isNaN(this.floorY)) return;
    this.walls.forEach((w, i) => {
      const [a, b] = this.ends(i), len = this.rawLength(i), ux = (b[0] - a[0]) / len, uz = (b[1] - a[1]) / len;
      for (let r = 0; r < w.rows; r++) for (let c = 0; c < w.cols; c++) {
        const p = this.wallPoint(i, (c + 0.5) / w.cols, (r + 0.5) / w.rows);
        if (distance(p, camera) > maxDistance) continue;
        const q = transform(m, p), cw = m[3] * p.x + m[7] * p.y + m[11] * p.z + m[15];
        if (cw < 0.05 || Math.abs(q.x) > cw || Math.abs(q.y) > cw || this.nearestWall(camera, minus(p, camera))?.wall !== i) continue;
        const dx = camera.x - p.x, dz = camera.z - p.z;
        w.addView(r * w.cols + c, Math.atan2(dx * ux + dz * uz, Math.abs(dx * uz - dz * ux)) * 180 / Math.PI);
      }
    });
  }
  wallPoint(i, along, up) {
    const [a, b] = this.ends(i);
    return v(a[0] + along * (b[0] - a[0]), this.floorY + up * this.heightOrDefault, a[1] + along * (b[1] - a[1]));
  }

  toResult(extra = {}) {
    const n = x => Number.isNaN(x) ? null : Math.round(x * 1000) / 1000, o = this.corners[0] || [0, 0], s = this.scale;
    return {
      units: 'meters', ...extra, scaleFactor: Math.round(s * 1e5) / 1e5, scaleSet: this.scaleSet, checkErrorPercent: n(this.checkError),
      closed: this.closed, heightSet: this.heightKnown, height: n(this.height * s), floorArea: n(this.floorArea()),
      corners: this.corners.map(c => [n((c[0] - o[0]) * s), n((c[1] - o[1]) * s)]),
      walls: this.walls.map((w, i) => ({
        wall: i + 1, length: n(this.length(i)), confirmed: w.confirmed, measured: n(w.fraction('measured')),
        seenOnly: n(w.fraction('seen')), blocked: n(w.fraction('blocked')), beyond: n(w.fraction('beyond')),
      })),
    };
  }
}

/** Meters from text such as 12' 4.5", 12 ft 4, 80 in, 3.2 m or 240 cm; NaN when there is no clear unit. */
export function parseLength(text) {
  const s = text.trim().toLowerCase().replace(/[’′]/g, "'").replace(/[”″]/g, '"').replace(',', '.'), num = '(\\d+(?:\\.\\d+)?)';
  const f = s.match(new RegExp(`^${num}\\s*(?:'|ft|feet|foot)\\s*(?:${num}\\s*(?:"|''|in|inches|inch)?)?$`));
  if (f) return f[1] * 0.3048 + (f[2] || 0) * 0.0254;
  const m = s.match(new RegExp(`^${num}\\s*("|''|in|inches|inch|cm|mm|m)$`));
  return m ? m[1] * ({ m: 1, cm: 0.01, mm: 0.001 }[m[2]] || 0.0254) : NaN;
}

export function feet(meters) {
  const halves = Math.round(meters / 0.0254 * 2);
  return `${Math.floor(halves / 24)}' ${halves % 24 / 2}"`;
}

/** World lines and quads as clip-space triangles, because phones ignore GL line width. */
export class LineMesh {
  constructor() { this.data = new Float32Array(8 * 8192); }
  begin(m, aspect) { this.m = m; this.aspect = aspect; this.size = 0; }
  get vertexCount() { return this.size / 8; }
  clip(p) { const m = this.m; return [0, 1, 2, 3].map(i => m[i] * p.x + m[4 + i] * p.y + m[8 + i] * p.z + m[12 + i]); }
  /** width is a fraction of half the screen height. */
  line(from, to, width, color) {
    let a = this.clip(from), b = this.clip(to);
    if (a[3] < 0.05 && b[3] < 0.05) return;
    const cut = (p, q) => { const t = (0.05 - p[3]) / (q[3] - p[3]); return p.map((x, i) => x + t * (q[i] - x)); };
    if (a[3] < 0.05) a = cut(a, b); else if (b[3] < 0.05) b = cut(b, a);
    this.ribbon(a, b, width, color);
  }
  /** A line in screen units, where (0, 0) is the center and 1 is half the height. */
  screenLine(x0, y0, x1, y1, width, color) { this.ribbon([x0 / this.aspect, y0, 0, 1], [x1 / this.aspect, y1, 0, 1], width, color); }
  ribbon(a, b, width, color) {
    const dx = (b[0] / b[3] - a[0] / a[3]) * this.aspect, dy = b[1] / b[3] - a[1] / a[3], len = Math.hypot(dx, dy);
    if (len < 1e-6) return;
    const ox = -dy / len * width / this.aspect, oy = dx / len * width;
    for (const [p, s] of [[a, 1], [a, -1], [b, 1], [b, 1], [a, -1], [b, -1]]) this.vertex(p, ox * s, oy * s, color);
  }
  dashed(from, to, width, color) {
    const d = minus(to, from), n = Math.max(1, Math.round(size(d) / 0.2));
    for (let i = 0; i < n; i++) this.line(plus(from, d, i / n), plus(from, d, (i + 0.6) / n), width, color);
  }
  quad(points, color) {
    const p = points.map(q => this.clip(q));
    for (const i of [0, 1, 2, 0, 2, 3]) this.vertex(p[i], 0, 0, color);
  }
  vertex(c, ox, oy, color) {
    if (this.size + 8 > this.data.length) { const d = new Float32Array(this.data.length * 2); d.set(this.data); this.data = d; }
    this.data.set([c[0] + ox * c[3], c[1] + oy * c[3], c[2], c[3], ...color], this.size);
    this.size += 8;
  }
}

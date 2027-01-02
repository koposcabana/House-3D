import * as C from './core.js?v=49';
import { prompt, currentWall, wallsToMeasure, lostText } from './guide.js?v=49';
import { drawModel } from './model.js?v=49';
import { Tilt } from './tilt.js?v=49';
import { Painter, ring, nameWall } from './draw.js?v=49';
import { PhotoScan } from './photo.js?v=49';
import { View } from './view.js?v=49';
import { Editor, drawMarks } from './editor.js?v=49';
import { drawPlan } from './plan.js?v=49';
import { drawSolid } from './solid.js?v=49';
import { asBuilt, parts, level } from './parts.js?v=49';
import { SIDES, isStairs, typeName } from './extras.js?v=49';
import { DragTrace } from './trace.js?v=49';
import { Walk } from './walk.js?v=49';
import { CornerShots } from './shots.js?v=49';
import { Survey } from './survey.js?v=49';
import { Claude, MODELS, saved } from './ask.js?v=49';
import { Eye } from './eye.js?v=49';
import { Sightings, Choices, FLOOR, CEILING } from './corner.js?v=49';
import { Sketch, paint, kept } from './sketch.js?v=49';
import { Gesture, Arc, Dial } from './gesture.js?v=49';

const $ = id => document.getElementById(id);
const GREEN = [0.25, 0.9, 0.45, 1], AMBER = [1, 0.75, 0.2, 1], WHITE = [1, 1, 1, 0.95], FAINT = [1, 1, 1, 0.45], BLUE = [0.35, 0.7, 1, 1];
const RED_FILL = [1, 0.3, 0.25, 0.22], AMBER_FILL = [1, 0.75, 0.2, 0.18], SHADOW = [0, 0, 0, 0.6], BLUE_FILL = [0.35, 0.7, 1, 0.16];
const MODES = { auto: 'Automatic', assist: 'Assisted', manual: 'Manual' };
// How close the cross must be to a found corner, in degrees. Assisted is looser because a tap confirms it.
const REACH = { auto: 7, assist: 12, manual: 0 };
// Corners this close to the cross are offered as choices when there are several.
const PICK = { auto: 10, assist: 14, manual: 0 };
const HOLD = 1500; // Milliseconds the cross must rest on a found corner before it is marked.
const VERSION = 'web-0.40';
const LINE = 0.0035, SAVED = 'room-scan-last';

const tilt = new Tilt();
addEventListener('deviceorientation', e => tilt.read(e, performance.now()));
let supported = null, scan = null, result = null, toastTimer, kind = 'trace', mode = 'manual';

const eye = new Eye((status, progress) => {
  $('ai').textContent = status === 'ready' ? 'Corner detection is ready.' : status === 'failed' ? 'Corner detection could not load. You can still scan by aiming and tapping.'
    : `Getting corner detection ready: ${Math.round(progress * 100)}%. This is a 39 MB download the first time.`;
});

function toast(text) {
  $('toast').textContent = text;
  $('toast').hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { $('toast').hidden = true; }, 5000);
}

/** One AR session. Buttons queue actions, which run inside the next frame because anchors need a live frame. */
class Scan {
  constructor(session, gl) {
    this.session = session; this.gl = gl;
    this.room = new C.Room(); this.floor = new C.FloorFinder(); this.mesh = new C.LineMesh();
    this.anchors = []; this.floorAnchor = null; this.actions = []; this.suggestions = [];
    this.frames = 0; this.lastDepth = 0; this.lastSave = 0; this.started = performance.now();
    this.camera = { x: 0, y: 0, z: 0 }; this.ray = null; this.target = null; this.snapped = false;
    this.targetCorner = -1; this.ceiling = false; this.measuring = false; this.from = null;
    this.fixing = []; this.scaleSkipped = false; this.checkSkipped = false; this.now = null;
    this.square = saved.square;
    this.features = new Set(session.enabledFeatures || []);
    this.sights = { [FLOOR]: new Sightings(() => this.sights[CEILING].points.map(p => p.number)), [CEILING]: new Sightings(() => this.sights[FLOOR].points.map(p => p.number)) };
    this.choice = new Choices(); this.lockStep = ''; this.lockAngle = null; this.heldSince = 0; this.undone = null; this.lastLook = 0; this.marks = []; this.undos = 0;
    this.moves = []; this.moving = null; this.beforeMove = null; this.realigned = [];
    eye.attach(session, gl);
    this.painter = new Painter(gl);
  }

  get hasResult() { return !!this.room.corners.length; }

  async begin() {
    const { session, gl } = this;
    this.layer = new XRWebGLLayer(session, gl);
    session.updateRenderState({ baseLayer: this.layer });
    this.space = await session.requestReferenceSpace('local');
    this.space.addEventListener?.('reset', () => {
      if (this.room.corners.length) toast('The phone lost its place, so the outline may have shifted. Drag or twist to line it up.');
    });
    const viewer = await session.requestReferenceSpace('viewer');
    this.hits = await session.requestHitTestSource({ space: viewer });
    session.requestAnimationFrame((t, f) => this.frame(t, f));
  }

  frame(time, f) {
    if (this.over) return; // Photo mode has taken over to add doors and windows.
    this.session.requestAnimationFrame((t, g) => this.frame(t, g));
    this.frames++;
    const gl = this.gl, pose = f.getViewerPose(this.space);
    eye.poll();
    if (mode !== 'manual' && eye.blind && !this.toldBlind && this.wanted()) { this.toldBlind = true; toast('This phone is not sharing its camera picture, so corners cannot be found for you. Aim and tap instead.'); }
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.layer.framebuffer);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    if (!pose || pose.emulatedPosition) {
      if (this.room.corners.length === 1 && !this.room.heightKnown) return this.withoutPosition(pose, time, f);
      this.ray = this.target = null;
      this.heldSince = 0;
      this.actions.length = 0;
      // Without a position the numbers cannot follow the room, so take them down rather than leave them stuck.
      this.tag(null, []); $('wallTag').hidden = true;
      this.lostAt ??= time;
      if (this.frames % 6 === 0) this.publish(lostText(time - this.lostAt), currentWall(this.room) >= 0 ? [{ action: 'enough', label: 'Skip this part', enabled: true }] : []);
      return;
    }
    this.blind = null;
    if (this.lostAt != null) {
      // Corners that were only spotted, not marked, may have shifted while the phone was lost. Look for them afresh.
      if (time - this.lostAt > 700) { this.setMode(); this.lastLook = time; }
      this.lostAt = null;
    }
    const view = pose.views[0], cam = view.transform.matrix, port = this.layer.getViewport(view);
    this.camera = { x: cam[12], y: cam[13], z: cam[14] };
    this.ray = C.centerRay(view.projectionMatrix, cam);
    this.port = port;
    tilt.learn(Math.asin(this.ray.dir.y), performance.now());
    const m = C.multiply(view.projectionMatrix, view.transform.inverse.matrix);
    this.followAnchors(f);
    this.applyMoves(f, view);
    this.readFloor(f);
    if (this.frames % 10 === 0) this.readPlanes(f);
    const ray = this.ray, camera = this.camera;
    for (const { run, aim } of this.actions.splice(0)) {
      this.ray = aim.ray; this.camera = aim.camera;
      this.updateTarget();
      run(this, f);
    }
    if (this.over) return;
    this.ray = ray; this.camera = camera;
    this.lookForCorner(time, view, port.width / port.height);
    this.choice.update(time, this.moving || !this.wanted() ? [] : this.spotted(this.wanted()), p => C.angleTo(this.ray, p), PICK[mode]);
    this.updateTarget();
    this.autoMark(time, f);
    if (this.frames % 5 === 0 && !this.moving) this.room.observeView(this.camera, m, 6);
    if (time - this.lastDepth > 200 && !this.moving) { this.lastDepth = time; this.readDepth(f, view); }
    gl.viewport(port.x, port.y, port.width, port.height);
    this.draw(m, port.width / port.height);
    if (this.frames % 6 === 0) this.publish(null);
    if (time - this.lastSave > 2000 && this.room.corners.length) { this.lastSave = time; save(this.result()); }
  }

  /**
   * The ceiling step while AR has lost its place, which happens a lot on plain ceilings. The person only tilts the
   * phone here, so where they stood last and the angle of the phone are enough to measure the height.
   */
  withoutPosition(pose, time, f) {
    const [x, z] = this.room.corners[0], view = pose?.views[0];
    if (this.lostAt == null) { this.lostAt = time; this.setMode(); this.tag(null, []); $('wallTag').hidden = true; }
    const ray = view ? { origin: { ...this.camera }, dir: C.centerRay(view.projectionMatrix, view.transform.matrix).dir } : tilt.ray(this.camera, x, z, performance.now());
    this.blind = ray ? 'tilt' : 'none';
    this.ray = ray || { origin: { ...this.camera }, dir: { x: x - this.camera.x, y: 0, z: z - this.camera.z } };
    for (const { run } of this.actions.splice(0)) run(this, f);
    if (this.room.heightKnown || !this.room.corners.length) { this.blind = null; return; }
    // The outline cannot be drawn without a position, but the cross still shows what is being pointed at.
    const { gl, mesh, port } = this;
    gl.viewport(port.x, port.y, port.width, port.height);
    mesh.begin([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1], port.width / port.height);
    if (ray) for (const [w, c] of [[0.0045, SHADOW], [0.002, WHITE]]) { mesh.screenLine(-0.035, 0, 0.035, 0, w, c); mesh.screenLine(0, -0.035, 0, 0.035, w, c); }
    this.painter.paint(mesh);
    if (this.frames % 6 === 0) this.publish(null);
  }

  followAnchors(f) {
    const at = a => a.anchor && f.trackedAnchors?.has(a.anchor) ? f.getPose(a.anchor.anchorSpace, this.space)?.transform.position : null;
    const p = this.floorAnchor && at(this.floorAnchor);
    if (p) this.room.floorY = p.y;
    if (this.moving) return;
    for (const a of this.anchors) { const q = at(a); if (q) a.at = [q.x, q.z]; }
    this.fit();
  }
  /** Where the corners were marked, squared up when right angles are on. The marks are kept, so it can be turned off. */
  fit() {
    const marked = this.anchors.map(a => a.at), to = this.square && marked.length > 2 ? C.squareUp(marked, this.room.closed) : { corners: marked, moved: 0, odd: 0 };
    to.corners.forEach(([x, z], i) => this.room.refineCorner(i, x, z));
    return to;
  }
  /** Turns right angles on or off. */
  toggleSquare(on) {
    const r = this.room, before = r.corners.map(c => [...c]);
    this.square = on; this.beforeMove = null;
    const { moved, odd, far } = this.fit(), shift = i => Math.hypot(r.corners[i][0] - before[i][0], r.corners[i][1] - before[i][1]);
    // A wall that shifted needs another look before it counts as confirmed.
    r.walls.forEach((w, i) => { if (Math.max(shift(i), shift((i + 1) % before.length)) > 0.03) w.confirmed = false; });
    if (!on) return 'Right angles are off. The corners are back where you marked them.';
    if (r.corners.length < 3) return 'Right angles are on. Walls will snap as you mark the next corners.';
    if (far) return `Right angles are on, but a corner would have to move ${C.feet(far * r.scale)}, so nothing changed.`;
    return `Right angles are on. No corner moved more than ${(moved * r.scale * 39.37).toFixed(1)} inches.${odd ? ` ${odd} wall${odd > 1 ? 's' : ''} not close to a right angle stayed the same.` : ''}`;
  }

  /** Pins a point to the real room, so it stays put as tracking improves. Without anchor support it stays as marked. */
  pin(f, x, y, z) {
    const slot = { anchor: null, gone: false, at: [x, z] };
    if (f.createAnchor) {
      f.createAnchor(new XRRigidTransform({ x, y, z }), this.space).then(a => { if (slot.gone) a.delete(); else slot.anchor = a; }, () => {});
    }
    return slot;
  }
  drop(slot) { if (slot) { slot.gone = true; slot.anchor?.delete(); } }

  readFloor(f) {
    this.hit = null;
    const matrix = f.getHitTestResults(this.hits)[0]?.getPose(this.space)?.transform.matrix;
    if (!matrix) return;
    this.hit = { x: matrix[12], y: matrix[13], z: matrix[14] };
    // Fixed once a corner exists, so a step or a lower room cannot shift this one.
    if (this.room.corners.length || this.floorChosen) return;
    // Beds, sofas and tables are usually less than a meter below a phone held at chest height.
    if (matrix[5] > 0.95 && this.hit.y < this.camera.y - 1) this.floor.add(this.hit.y);
    const y = this.floor.get();
    if (!Number.isNaN(y)) this.room.floorY = y;
  }

  readPlanes(f) {
    if (!f.detectedPlanes) return;
    const walls = [];
    for (const plane of f.detectedPlanes) {
      if (plane.orientation !== 'vertical') continue;
      const m = f.getPose(plane.planeSpace, this.space)?.transform.matrix;
      if (!m) continue;
      const pts = [...plane.polygon].map(p => C.transform(m, p)), n = Math.hypot(m[4], m[6]);
      const dx = -m[6] / n, dz = m[4] / n, along = pts.map(p => (p.x - m[12]) * dx + (p.z - m[14]) * dz);
      const lo = Math.min(...along), hi = Math.max(...along);
      if (hi - lo > 0.4) walls.push([m[12] + dx * lo, m[14] + dz * lo, m[12] + dx * hi, m[14] + dz * hi]);
    }
    this.suggestions = C.suggestCorners(walls, 0.7);
  }

  readDepth(f, view) {
    if (!this.room.walls.length || !f.getDepthInformation || this.noDepth) return;
    let depth;
    try { depth = f.getDepthInformation(view); } catch { this.noDepth = true; return; }
    if (!depth) return;
    // Smoothed depth is filled in by guesswork on plain areas, so it gets more slack than raw depth.
    const slack = this.session.depthType === 'raw' ? C.DEPTH_TOLERANCE : 0.2, m = view.transform.matrix;
    this.depthReads = (this.depthReads || 0) + 1;
    for (let y = 0.02; y < 1; y += 0.03) for (let x = 0.03; x < 1; x += 0.045) {
      const d = depth.getDepthInMeters(x, y);
      if (d > 0.3 && d < 6) this.room.observeDepth(this.camera, C.transform(m, C.unproject(view.projectionMatrix, x, y, d)), slack);
    }
  }

  /** The kind of corner this step needs, or null. */
  wanted() {
    const r = this.room;
    if (Number.isNaN(r.floorY) || this.measuring) return null;
    if (r.corners.length === 1 && !r.heightKnown) return CEILING;
    return !r.closed || this.fixing.length ? this.ceiling ? CEILING : FLOOR : null;
  }

  /** Every so often, asks the on-phone model where the corners are and works out where those are in the room. */
  lookForCorner(time, view, aspect) {
    const r = this.room, kind = this.wanted(), step = [kind, r.corners.length, r.heightKnown, this.fixing[0]].join();
    if (step !== this.lockStep) { this.lockStep = step; this.sights[CEILING].clear(); this.heldSince = 0; }
    if (!kind || this.moving || mode === 'manual' || !eye.idle || time - this.lastLook < 300) return;
    this.lastLook = time;
    // The answer comes back later, so it is worked out from where the phone was when the picture was taken.
    const matrix = view.transform.matrix.slice(), projection = view.projectionMatrix.slice(), { x, y, z } = this.camera;
    eye.look(view, aspect, kind, this.ray.dir.y, found => {
      if (this.lockStep !== step) return;
      const points = [];
      for (const c of found) {
        const p = this.cornerAt({ origin: { x, y, z }, dir: C.direction(matrix, projection, c.x, c.y) }, kind);
        if (p && points.every(q => C.distance(p, q) > 0.05)) points.push(p);
      }
      const middle = { origin: { x, y, z }, dir: C.direction(matrix, projection, 0.5, 0.5) };
      this.sights[kind].add(points, { x, y, z }, p => C.angleTo(middle, p) < 14);
    });
    this.gl.bindFramebuffer(this.gl.FRAMEBUFFER, this.layer.framebuffer);
  }

  /** The point in the room that a found corner stands for, or null when it makes no sense for this step. */
  cornerAt(ray, kind) {
    const r = this.room;
    if (r.corners.length === 1 && !r.heightKnown) {
      const [x, z] = r.corners[0], h = C.heightAtVertical(ray, x, z, r.floorY);
      return C.ceilingProblem(h, this.lowCeiling) || Math.abs(h.side) > 0.35 ? null : { x, y: r.floorY + h.height, z };
    }
    const p = C.hitHorizontal(ray, kind === CEILING ? r.floorY + r.height : r.floorY, 10);
    // A corner that is already marked is not the one to look for.
    return p && r.corners.some((c, i) => i !== this.fixing[0] && Math.hypot(c[0] - p.x, c[1] - p.z) < 0.12) ? null : p;
  }

  /** Found corners of a kind, leaving out those already marked. */
  spotted(kind) {
    const r = this.room, floor = kind === FLOOR || r.heightKnown;
    return this.sights[kind].points.filter(p => !floor || !r.corners.some((c, i) => i !== this.fixing[0] && Math.hypot(c[0] - p.x, c[1] - p.z) < 0.12));
  }

  /** Corners to choose from: more than one near the cross, or one right beside a marked corner. */
  choices() {
    const list = this.choice.list, r = this.room;
    const beside = p => (r.heightKnown || !r.corners.length) && r.corners.some((c, i) => i !== this.fixing[0] && Math.hypot(c[0] - p.x, c[1] - p.z) < 0.3);
    return list.length > 1 || list.some(beside) ? list : [];
  }

  /** Corners set aside when another was chosen. They stay on offer in case they are wanted next. */
  fadedNear() {
    const r = this.room;
    if (!this.ray || this.moving || r.closed && !this.fixing.length || this.measuring) return [];
    const kinds = this.wanted() === FLOOR || r.corners.length === 1 && !r.heightKnown ? [FLOOR] : [CEILING];
    return kinds.flatMap(k => this.spotted(k)).filter(p => this.choice.faded.has(p) && C.angleTo(this.ray, p) < 25).slice(0, 5);
  }

  /** The found corner when the cross is close to it and it is the only one, otherwise null. */
  lockedOn() {
    this.lockAngle = null;
    let best = null;
    if (!this.ray || this.moving || !this.wanted() || this.choice.chosen || this.choices().length) return null;
    for (const p of this.spotted(this.wanted())) {
      const a = C.angleTo(this.ray, p);
      if (!this.choice.faded.has(p) && (this.lockAngle === null || a < this.lockAngle)) { this.lockAngle = a; best = p; }
    }
    return best && this.lockAngle < REACH[mode] ? best : null;
  }

  /** Highlights the number the person tapped. Nothing is marked until Next. */
  pick(f, p) {
    const t = p && this.sights[p.kind].points.find(k => k.number === p.number);
    if (!t) return 'That corner is no longer in view.';
    this.choice.chosen = t;
    return null;
  }
  /** Next: marks the chosen corner, and sets the others aside. */
  accept(f, p) {
    if (!p) { this.choice.chosen = null; return 'That corner is no longer in view.'; }
    const r = this.room, first = r.corners.length === 1 && !r.heightKnown;
    let error = null;
    if (first && p.kind === CEILING) r.setHeight(p.y - r.floorY);
    else if (first) {
      // Choosing another one before the ceiling is set means the first pick was wrong.
      r.moveCorner(0, p.x, p.z);
      this.drop(this.anchors[0]);
      this.anchors[0] = this.pin(f, p.x, r.floorY, p.z);
      this.sights[CEILING].clear();
    } else {
      this.target = { x: p.x, y: p.y, z: p.z }; this.targetCorner = -1;
      error = this.fixing.length ? this.fixCorner(f) : this.addCorner(f);
    }
    if (!error) this.choice.fade();
    return error;
  }
  ignore() { this.choice.fade(); }

  /** The marked corner nearest the cross, which stays put while the outline turns around it. */
  pivot() {
    const r = this.room;
    let best = null, least = 25;
    r.corners.forEach(([x, z], i) => {
      for (const y of r.heightKnown ? [r.floorY, r.floorY + r.height] : [r.floorY]) {
        const a = C.angleTo(this.ray, { x, y, z });
        if (a < least) { least = a; best = i; }
      }
    });
    return best;
  }

  startMove(arc = false) {
    if (!this.room.corners.length || !this.ray) return;
    this.moving = { arc, pivot: this.pivot(), slid: [0, 0], angle: 0 };
    this.beforeMove = { marked: this.anchors.map(a => [...a.at]), height: this.room.height, scale: this.room.scale };
    this.heldSince = 0;
  }

  /** Carries out the finger movements since the last frame. */
  applyMoves(f, view) {
    const r = this.room, m = this.moving;
    for (const k of this.moves.splice(0)) {
      if (!m) continue;
      if (k.end) {
        this.realigned.push({ slid: +Math.hypot(...m.slid).toFixed(2), turned: +(m.angle * 180 / Math.PI).toFixed(1) });
        this.moving = null;
        this.pinAll(f);
      } else if (k.from) {
        const [dx, dz] = this.slide(view, k.from, k.to);
        m.slid[0] += dx; m.slid[1] += dz;
        this.realign({ dx, dz });
      } else {
        // Seen from below, as on a ceiling, a clockwise twist turns the room the other way.
        const angle = this.ray.dir.y > 0.15 && !k.above ? -k.angle : k.angle, [x, z] = m.pivot === null ? [this.camera.x, this.camera.z] : r.corners[m.pivot];
        m.angle += angle;
        this.realign({ x, z, angle });
      }
    }
  }

  /** How far a drag moves the outline, so that the spot under the finger stays under it. */
  slide(view, from, to) {
    const r = this.room, up = this.ray.dir.y, rays = [from, to].map(p => ({ origin: this.camera, dir: C.direction(view.transform.matrix, view.projectionMatrix, p[0], p[1]) }));
    if (up < -0.15 || (up > 0.15 && r.heightKnown)) {
      const [a, b] = rays.map(k => C.hitHorizontal(k, up < 0 ? r.floorY : r.floorY + r.height, 8));
      if (a && b) return [b.x - a.x, b.z - a.z];
    }
    // Facing a wall there is no level surface under the finger, so slide sideways at the distance of the nearest corner.
    const far = Math.min(5, Math.max(1, ...[Math.min(...r.corners.map(c => Math.hypot(c[0] - this.camera.x, c[1] - this.camera.z)))]));
    return [(rays[1].dir.x - rays[0].dir.x) * far, (rays[1].dir.z - rays[0].dir.z) * far];
  }

  /** Moves the outline and the marks behind it together. */
  realign(move) {
    this.room.realign(move);
    const marks = new C.Room();
    marks.corners = this.anchors.map(a => a.at); marks.realign(move);
    this.anchors.forEach((a, i) => { a.at = marks.corners[i]; });
  }
  pinAll(f) {
    const marked = this.anchors.map(a => a.at);
    this.anchors.forEach(a => this.drop(a));
    this.anchors = marked.map(([x, z]) => this.pin(f, x, this.room.floorY, z));
    this.fit();
  }

  /** Marks a found corner once the cross has rested on it, so there is no need to tap. */
  autoMark(time, f) {
    const main = this.now?.main, p = this.lockedOn();
    // After Back, the phone must turn away before anything is marked for the person again.
    if (this.undone && C.angleTo(this.ray, this.undone) > 15) this.undone = null;
    if (mode !== 'auto' || !p || this.moving || this.undone || this.actions.length || !main?.enabled || !['addCorner', 'setHeight'].includes(main.action)) { this.heldSince = 0; return; }
    this.heldSince ||= time;
    if (time - this.heldSince < HOLD) return;
    this.heldSince = 0;
    this.beforeMove = null;
    const error = this[main.action](f);
    if (error) { this.undone = p; return; }
    this.noteMark(main.action, true, true);
    navigator.vibrate?.([40, 60, 40]);
    $('toast').hidden = true;
    this.updateTarget();
    this.publish(null);
  }

  /** Remembers how each corner was marked, so the modes can be compared afterwards. */
  noteMark(action, found, auto) {
    if (['addCorner', 'addHere', 'setHeight', 'fixCorner', 'accept'].includes(action)) this.marks.push({ what: action, mode, found, auto });
  }

  setMode() { this.sights[FLOOR].clear(); this.sights[CEILING].clear(); this.choice.clear(); this.heldSince = 0; this.undone = null; }

  updateTarget() {
    const r = this.room;
    this.target = this.spot = null; this.snapped = false; this.targetCorner = -1;
    if (!this.ray || Number.isNaN(r.floorY)) return;
    const y = this.ceiling && r.heightKnown ? r.floorY + r.height : r.floorY, hit = C.hitHorizontal(this.ray, y, 12);
    if (!hit) return;
    this.spot = hit;
    // Corners can be close together, so while marking them only the exact spot counts as already marked. Corner 1
    // reaches further once the room can be closed.
    const marking = !r.closed && !this.measuring, reach = i => !marking || i === 0 && r.corners.length > 2 ? 0.2 : 0.03;
    let best = Infinity;
    r.corners.forEach((c, i) => { const d = Math.hypot(c[0] - hit.x, c[1] - hit.z); if (i !== this.fixing[0] && d < reach(i) && d < best) { best = d; this.targetCorner = i; } });
    const seen = this.targetCorner < 0 && this.wanted() && (r.heightKnown || !r.corners.length) && this.lockedOn();
    if (seen) { this.snapped = true; this.target = { x: seen.x, y, z: seen.z }; return; }
    const c = this.targetCorner >= 0 ? r.corners[this.targetCorner] : this.suggestions.find(s => Math.hypot(s[0] - hit.x, s[1] - hit.z) < 0.15);
    this.snapped = !!c;
    this.target = c ? { x: c[0], y, z: c[1] } : hit;
  }

  // Each action below is one button from guide.js.

  addCorner(f) {
    const t = this.target, r = this.room;
    if (!t) return 'Point at the corner first.';
    const error = r.addCorner(t.x, t.z);
    if (error) return error;
    (this.eyes ||= []).push({ ...this.camera });
    if (!this.floorAnchor) this.floorAnchor = this.pin(f, t.x, r.floorY, t.z);
    this.anchors.push(this.pin(f, t.x, r.floorY, t.z));
    return null;
  }

  /** Marks the exact spot under the cross, even right beside corner 1. */
  addHere(f) { this.target = this.spot; this.targetCorner = -1; return this.addCorner(f); }

  ceilingReading() {
    const r = this.room, [x, z] = r.corners[0], h = C.heightAtVertical(this.ray, x, z, r.floorY), p = this.wanted() === CEILING && this.lockedOn();
    return h && p ? { ...h, height: p.y - r.floorY, side: 0 } : h;
  }
  setHeight() {
    const h = this.ceilingReading(), problem = C.ceilingProblem(h, this.lowCeiling);
    if (!problem) { this.room.setHeight(h.height); this.heightFrom = this.blind ? 'tilt' : 'aim'; }
    return problem;
  }
  typeHeight() {
    askLength('Ceiling height at the corner you marked, from floor to ceiling', real => {
      if (!(real > 0.4 && real < 8)) return 'That does not look like a ceiling height.';
      this.room.setHeight(real / this.room.scale, real); this.heightFrom = 'typed';
    });
  }

  close() { const e = this.room.close(); if (!e) this.ceiling = false; return e; }
  /** Turns off the check for a ceiling that is too low, for a knee wall under a slanted ceiling. */
  lowHere() { this.lowCeiling = true; toast('Mark the height here. You can mark the higher parts at the end, under Add details.'); }
  toggleCeiling() { this.ceiling = !this.ceiling; }
  enough() { this.room.walls[currentWall(this.room)].enough = true; }
  confirmWall() { this.room.walls[currentWall(this.room)].confirmed = true; }
  fixWall() { const i = currentWall(this.room); this.fixing = [i, (i + 1) % this.room.corners.length]; }
  keepCorner() { this.fixing.shift(); }

  fixCorner(f) {
    const i = this.fixing[0], t = this.target;
    if (!t) return 'Point at the corner first.';
    if (this.targetCorner >= 0) return 'There is already a corner here.';
    this.room.moveCorner(i, t.x, t.z);
    this.drop(this.anchors[i]);
    this.anchors[i] = this.pin(f, t.x, this.room.floorY, t.z);
    this.fixing.shift();
    return null;
  }

  typeWall() {
    const i = wallsToMeasure(this.room)[this.room.scaleSet ? 1 : 0];
    const raw = this.room.rawLength(i);
    askLength(`Real length of wall ${i + 1}, corner to corner`, real => { this.finishMeasure(raw, real); });
  }
  measureOther() { this.measuring = true; this.from = null; }
  skipScale() { this.scaleSkipped = true; }
  skipCheck() { this.checkSkipped = true; }
  markEnd() {
    if (!this.target) return 'Point at the floor.';
    if (!this.from) { this.from = this.target; return null; }
    const raw = C.distance(this.from, this.target);
    this.measuring = false; this.from = null;
    askLength('Real distance between the two points', real => { this.finishMeasure(raw, real); });
    return null;
  }

  useFloor() {
    if (!this.hit) return 'Nothing found there yet. Move slowly and try again.';
    this.floorChosen = true;
    this.room.floorY = this.hit.y;
    return null;
  }

  finish() { this.session.end(); }
  details() { addDetails(this); }

  /** Undoes the most recent step. */
  back(f) {
    const r = this.room;
    if (this.beforeMove) {
      const { marked, ...rest } = this.beforeMove;
      Object.assign(r, rest); this.anchors.forEach((a, i) => { a.at = marked[i]; });
      this.beforeMove = null; this.moving = null; this.realigned.pop();
      this.pinAll(f);
      return;
    }
    this.undos++;
    this.undone = C.along(this.ray, 3); this.choice.clear(); this.lastLook = performance.now() + 1500;
    if (this.measuring) { this.measuring = false; this.from = null; return; }
    if (this.fixing.length) { this.fixing = []; return; }
    if (this.checkSkipped || !Number.isNaN(r.checkError)) { this.checkSkipped = false; r.checkError = NaN; return; }
    if (r.scaleSet || this.scaleSkipped) { r.scaleSet = false; r.scale = 1; if (r.realHeight) r.height = r.realHeight; this.scaleSkipped = false; return; }
    if (r.closed) {
      const now = currentWall(r), i = now < 0 ? r.walls.length - 1 : r.walls[now].enough ? now : now - 1;
      if (i >= 0) { r.walls[i].confirmed = false; r.walls[i].enough = false; } else r.undo();
      return;
    }
    if (r.corners.length === 1 && r.heightKnown) { r.height = NaN; r.realHeight = null; this.ceiling = false; return; }
    r.undo();
    this.drop(this.anchors.pop());
    if (!r.corners.length) { this.drop(this.floorAnchor); this.floorAnchor = null; }
  }

  finishMeasure(raw, real) {
    const r = this.room;
    if (r.scaleSet) { const e = r.recordCheck(raw, real); return toast(`The model is ${Math.abs(e).toFixed(1)}% too ${e >= 0 ? 'long' : 'short'} there.`); }
    toast(r.setScale(raw, real) || `Size corrected. The scan was off by ${(Math.abs(raw / real - 1) * 100).toFixed(1)}%.`);
  }

  result() {
    return this.room.toResult({ version: VERSION, date: new Date().toISOString(), depth: this.depthReads ? this.session.depthType || 'unspecified' : 'none',
      anchors: this.anchors.some(a => a.anchor), planes: this.features.has('plane-detection'),
      ai: { status: eye.blind ? 'no camera access' : eye.status, looks: eye.looks, ms: Math.round(eye.ms), flipped: eye.flip, backs: this.undos, marks: this.marks }, realigned: this.realigned, rightAngles: this.square, heightFrom: this.heightFrom ?? null });
  }

  draw(m, aspect) {
    const { mesh, room: r } = this, y = r.floorY;
    mesh.begin(m, aspect);
    const active = this.now?.wall ?? currentWall(r);
    r.walls.forEach((w, i) => {
      if (i === active && !w.ready() && !w.enough) {
        for (let v = 0; v < w.rows; v++) for (let u = 0; u < w.cols; u++) {
          const kind = w.cell(u, v), fill = kind === 'unseen' ? RED_FILL : kind === 'oneAngle' ? AMBER_FILL : null;
          if (fill) mesh.quad([[u, v], [u + 1, v], [u + 1, v + 1], [u, v + 1]].map(([a, b]) => r.wallPoint(i, a / w.cols, b / w.rows)), fill);
        }
      }
      const solid = w.confirmed || w.ready(), on = i === active && solid, color = on ? BLUE : w.confirmed ? GREEN : solid ? WHITE : AMBER, k = i === active ? LINE * 1.8 : LINE;
      const p = [[0, 0], [1, 0], [1, 1], [0, 1]].map(([a, b]) => r.wallPoint(i, a, b));
      // The wall this step is about is tinted blue, here and on the map.
      if (on) { mesh.quad(p, BLUE_FILL); for (const c of [p[0], p[1]]) this.ring(c, 0.12, BLUE); }
      p.forEach((a, j) => mesh[solid ? 'line' : 'dashed'](a, p[(j + 1) % 4], k, color));
    });
    if (!Number.isNaN(y)) {
      if (!r.closed) for (const [x, z] of this.suggestions) this.ring({ x, y, z }, 0.08, FAINT);
      r.corners.forEach(([x, z], i) => this.ring({ x, y, z }, 0.05, i === this.fixing[0] ? BLUE : WHITE));
      if (this.fixing.length) { const [x, z] = r.corners[this.fixing[0]]; mesh.line({ x, y, z }, { x, y: y + r.heightOrDefault, z }, LINE * 3, BLUE); }
    }
    if (r.corners.length === 1 && !r.heightKnown) {
      // A line to follow straight up from corner 1, with a mark at the height being read.
      const [x, z] = r.corners[0], h = this.ceilingReading();
      mesh.dashed({ x, y, z }, { x, y: y + 4, z }, LINE * 1.5, BLUE);
      if (h && h.height > 0.3 && h.height < 6) this.ring({ x, y: y + h.height, z }, 0.12, C.ceilingProblem(h, this.lowCeiling) ? AMBER : GREEN);
    }
    // Where the model sees a corner, even when the cross is not on it yet.
    const choices = this.choices();
    const faded = this.fadedNear();
    if (!this.moving) {
      for (const p of faded) this.ring(p, p === this.choice.chosen ? 0.08 : 0.04, p === this.choice.chosen ? GREEN : FAINT);
      if (choices.length) for (const p of choices) this.ring(p, p === this.choice.next ? 0.08 : 0.05, this.choice.chosen && p !== this.choice.next ? FAINT : GREEN);
      else if (this.wanted()) for (const p of this.spotted(this.wanted())) if (!this.choice.faded.has(p)) this.ring(p, 0.14, GREEN);
    }
    if (this.moving?.pivot != null) { const [x, z] = r.corners[this.moving.pivot]; this.ring({ x, y, z }, 0.12, AMBER); if (r.heightKnown) this.ring({ x, y: y + r.height, z }, 0.12, AMBER); }
    this.tag(m, [...choices, ...faded]);
    nameWall($('wallTag'), m, r.walls[active] && `Wall ${active + 1}`, a => r.wallPoint(active, a, 0.55));
    const t = this.target, pointing = (!r.closed && (r.heightKnown || !r.corners.length)) || this.measuring || this.fixing.length;
    if (t && pointing) {
      // Green means a corner was found. On one that is already marked the ring is white, like the mark itself.
      this.ring(t, this.snapped ? 0.1 : 0.04, this.targetCorner >= 0 ? WHITE : this.snapped ? GREEN : BLUE);
      const last = r.corners.at(-1);
      if (this.measuring && this.from) mesh.line(this.from, t, LINE, BLUE);
      else if (!r.closed && r.heightKnown && last) mesh.dashed({ x: last[0], y, z: last[1] }, { x: t.x, y, z: t.z }, LINE, BLUE);
      if (this.ceiling) mesh.dashed(t, { x: t.x, y, z: t.z }, LINE, BLUE);
    }
    // Drawn with the scene, so its center is exactly the point being measured.
    for (const [w, c] of [[0.0045, SHADOW], [0.002, WHITE]]) { mesh.screenLine(-0.035, 0, 0.035, 0, w, c); mesh.screenLine(0, -0.035, 0, 0.035, w, c); }
    this.painter.paint(mesh);
  }

  /** Puts each choice's number next to its ring, nudged apart where corners are close together. */
  tag(m, choices) {
    const placed = [];
    for (const p of choices) {
      const q = C.transform(m, p), w = m[3] * p.x + m[7] * p.y + m[11] * p.z + m[15];
      if (w < 0.05) continue;
      const x = (q.x / w + 1) / 2 * innerWidth, ring = (1 - q.y / w) / 2 * innerHeight;
      let y = ring - 30;
      while (placed.some(o => Math.hypot(o.x - x, o.y - y) < 30)) y -= 6;
      placed.push({ x, y, ring, number: p.number, look: p === this.choice.next ? 'best' : this.choice.chosen || this.choice.faded.has(p) ? 'faded' : '' });
    }
    this.tags = placed;
    const box = $('tags');
    while (box.children.length < placed.length) box.append(document.createElement('span'));
    [...box.children].forEach((el, i) => {
      el.hidden = !placed[i];
      if (placed[i]) { el.className = placed[i].look; el.textContent = placed[i].number; el.style.transform = `translate(${placed[i].x}px, ${placed[i].y}px)`; }
    });
  }

  ring(c, radius, color) { ring(this.mesh, c, radius, LINE, color); }

  /** Puts the one current instruction and its buttons on screen. */
  publish(problem, alts = []) {
    if (this.over) return;
    const r = this.room, p = this.now = problem ? { title: '', text: problem, main: null, alts }
      : prompt({ ...this, ceilingNow: r.corners.length && !r.heightKnown ? this.ceilingReading() : null, dir: this.ray.dir, slowFloor: performance.now() - this.started > 10000,
        choices: this.choices().map(c => c.number), best: this.choices().length || this.choice.chosen ? this.choice.next?.number : null, chosen: this.choice.chosen?.number ?? null, faded: this.fadedNear().map(c => c.number), moving: this.moving,
        found: this.lockAngle !== null && this.wanted() ? this.heldSince ? 'held' : this.lockAngle < REACH[mode] ? mode === 'assist' ? 'tap' : null : this.lockAngle < 25 ? 'near' : null : null });
    showPrompt(p);
    // Next accepts the highlighted corner. The others, and any set aside earlier, are listed beside each other.
    const picks = [...(p.picks || []).filter(n => n !== p.best).map(n => [n, p.chosen ? 'faded' : '']), ...(p.faded || []).filter(n => n !== p.best).map(n => [n, 'faded'])], shown = picks.join(';');
    $('picks').hidden = !picks.length;
    if ($('picks').dataset.key !== shown) {
      $('picks').dataset.key = shown;
      $('picks').replaceChildren(...picks.map(([n, look]) => { const el = document.createElement('button'); el.textContent = n; el.className = look; el.dataset.action = 'pick'; el.dataset.number = n; el.setAttribute('aria-label', `Corner ${n}`); return el; }));
    }
    $('back').textContent = this.beforeMove ? 'Undo move' : 'Back';
    $('back').disabled = !r.corners.length;
    $('turn').hidden = $('square').hidden = !!problem || r.corners.length < 2;
    $('square').setAttribute('aria-pressed', this.square);
    showMap({ corners: r.corners, active: p.wall ?? -1, height: r.heightOrDefault, spots: this.fixing.length ? [{ at: r.corners[this.fixing[0]], color: '#59b3ff' }] : [], heading: this.ray ? Math.atan2(this.ray.dir.x, -this.ray.dir.z) : 0, you: [this.camera.x, this.camera.z],
      walls: r.walls.map((k, i) => ({ state: k.confirmed ? 2 : k.ready() ? 1 : 0, label: C.feet(r.length(i)), name: `Wall ${i + 1}` })) });
  }
}

// A finger that comes down just as the choices change was meant for what was there before. For this long after a change,
// or after any button, such a touch does nothing.
const QUIET = 400;
let quietFrom = -Infinity, changedAt = -Infinity;
const quiet = () => performance.now() - quietFrom < QUIET;
$('overlay').addEventListener('click', e => { if (e.target.closest('button')) quietFrom = performance.now(); }, true);

/** Puts one instruction and its buttons on screen. */
function showPrompt(p) {
  $('title').textContent = p.title;
  if ($('step').textContent !== p.text) $('step').textContent = p.text;
  const set = (el, b) => { el.textContent = b.label; el.dataset.action = b.action; if (b.number) el.dataset.number = b.number; else delete el.dataset.number; el.disabled = !b.enabled; };
  $('main').hidden = !p.main;
  if (p.main) set($('main'), p.main);
  // Rebuilt only when the choices change, so a button is never swapped out mid-tap.
  const now = [p.main?.action, ...p.alts.map(b => b.action)].join();
  if ($('panel').dataset.now !== now) { $('panel').dataset.now = now; quietFrom = changedAt = performance.now(); }
  $('alts').classList.toggle('many', p.alts.length > 4); $('alts').classList.toggle('below', !!p.main);
  const key = p.alts.map(b => b.action + b.label).join();
  if ($('alts').dataset.key !== key) {
    $('alts').dataset.key = key;
    $('alts').replaceChildren(...p.alts.map(b => { const el = document.createElement('button'); set(el, b); return el; }));
  }
  p.alts.forEach((b, i) => { $('alts').children[i].disabled = !b.enabled; });
}

// The small wireframe opens to the full screen when tapped. There it can be turned with a finger.
let map = null, mapView = null;
/** Draws the model small, and also large while the full view is open. */
function showMap(model) {
  // It fades when something to drag is behind it.
  if (model.clear) { const l = $('live'), { top, bottom } = l.getBoundingClientRect(), [x, y] = model.clear; l.classList.toggle('see', x > 0.5 && y * innerHeight > top - 30 && y * innerHeight < bottom + 30); } else $('live').classList.remove('see');
  map = model;
  // Before the first corner, it shows where the drawing begins.
  if (model.drawing) { $('live').classList.remove('see'); paint($('live'), model.drawing, { edge: 20 }); return; }
  drawModel($('live'), { ...model, walls: model.walls.map((w, i) => i === model.active && w.name ? { ...w, label: w.name } : w) });
  if (!mapView) return;
  drawModel($('mapCanvas'), { ...model, ...mapView.state, walls: model.walls.map(w => ({ ...w, label: [w.name, w.label].filter(Boolean).join(': ') })) });
}
function openMap() {
  if (map?.drawing || !map?.corners.length) return toast(map?.drawing ? 'This is your drawing. The scan begins at its green corner.' : 'The wireframe opens once there is a corner on it.');
  mapHand.home = map.heading; mapHand.reset({ heading: map.heading }); mapView = mapHand;
  $('map').hidden = false; $('controls').hidden = true;
  showMap(map);
}
function closeMap() { mapView = null; $('map').hidden = true; $('controls').hidden = !$('dialog').hidden; }
$('live').onclick = openMap;
$('closeMap').onclick = closeMap;
const mapHand = new View($('mapCanvas'), () => { if (mapView) showMap(map); });

let useLength = null;
/** Asks for a length. use gets it in meters, and returns what is wrong with it, if anything. */
function askLength(label, use) {
  useLength = use;
  $('realLabel').textContent = label;
  $('real').value = ''; $('problem').textContent = '';
  $('dialog').hidden = false; $('controls').hidden = true;
  $('real').focus();
}
function closeDialog() { $('real').blur(); $('dialog').hidden = true; $('controls').hidden = false; }

function save(r) { try { localStorage.setItem(SAVED, JSON.stringify(r)); } catch { /* Private browsing: the result is still shown at the end. */ } }
function load() { try { return JSON.parse(localStorage.getItem(SAVED)); } catch { return null; } }

function show(id) { for (const k of ['home', 'result', 'overlay']) $(k).hidden = k !== id; }

/** The finished model, which can be turned, zoomed and moved with the fingers. */
let final = null;
const finalView = new View($('final'), () => drawFinal());
let look = 'solid', planAt = null;
function drawFinal() {
  if (!final) return;
  if (look === 'plan') { planAt = drawPlan($('final'), final, finalView.state); if (editor.host && planAt) drawMarks($('final'), planAt, editor.marks()); }
  else if (look === 'lines' || !drawSolid($('final'), final, finalView.state)) drawModel($('final'), { ...final, ...finalView.state });
}
/** Shows the finished model as solid parts, as a floor plan or as lines. */
function setLook(to) {
  look = to; finalView.flat = to === 'plan';
  for (const b of $('looks').children) b.setAttribute('aria-pressed', b.dataset.look === to);
  $('how').textContent = to === 'plan' ? 'Drag to move. Pinch to zoom: more sizes appear as you get closer.' : 'Drag to turn. Pinch to zoom, and slide two fingers to move. Double tap to start over.';
  if (final) { finalView.home = to === 'plan' ? level(parts(asBuilt(final))) : undefined; finalView.reset(to === 'plan' ? { heading: finalView.home } : {}); }
  drawFinal();
}
for (const b of $('looks').children) b.onclick = () => setLook(b.dataset.look);
function showFinal(model) { final = model; if (editor.host) drawFinal(); else setLook(look); }
/** The Edit tools work on the floor plan, and change the scan itself, so that later pictures add to what was edited. */
const editor = new Editor({ how: $('editHow'), tools: $('editTools'), choices: $('editChoices'), form: $('editForm'), input: $('editInput'), undo: $('editUndo'), redo: $('editRedo') }, { redraw: () => drawFinal(), shown: r => { result = r; save(r); showHouse(r); } });
/** What the tools change: the scan that is still on, or else the saved one, worked out again from its record. */
function editHost() {
  const s = live(), last = k => !!k?.edit;
  if (s) return { survey: s.survey, decide: e => { s.survey.decide(e); s.sync(); }, undo: (drop = false) => { s.undoStep(); if (drop) s.redone.pop(); }, redo: () => s.redoStep(), canUndo: () => last(s.survey.log.at(-1)), canRedo: () => last(s.redone.at(-1)?.entry), result: () => s.result() };
  const { rooms, photos, driftFixed, log, again, ...rest } = result, survey = Survey.replay(log), undone = [];
  return { survey, decide: e => { survey.decide(e); undone.length = 0; }, undo: (drop = false) => { const e = survey.undo(); if (!drop) undone.push(e); }, redo: () => survey.apply(undone.pop()), canUndo: () => last(survey.log.at(-1)), canRedo: () => undone.length > 0, result: () => ({ ...survey.toResult(rest), log: survey.record() }) };
}
function editing(on) {
  $('viewer').classList.toggle('editing', on); $('editTop').hidden = $('editBottom').hidden = !on;
  if (on) { setLook('plan'); fill(true); finalView.tap = p => planAt && editor.tap(p, planAt, final); editor.open(editHost()); } else { editor.close(); finalView.tap = null; $('editInput').blur(); fill(false); setLook('plan'); }
}
$('edit').onclick = () => editing(true);
$('editDone').onclick = () => editing(false);
$('zoomIn').onclick = $('zoomOut').onclick = e => { const b = $('final').getBoundingClientRect(); finalView.zoomBy(e.currentTarget.id === 'zoomIn' ? 1.4 : 1 / 1.4, b.left + b.width / 2, b.top + b.height / 2); drawFinal(); };
function fill(on) { $('viewer').classList.toggle('full', on); $('full').textContent = on ? 'Close' : 'Full screen'; document.body.style.overflow = on ? 'hidden' : ''; finalView.panX = finalView.panY = 0; drawFinal(); }
$('full').onclick = () => fill(!$('viewer').classList.contains('full'));
addEventListener('keydown', e => { if (e.key === 'Escape' && $('viewer').classList.contains('full')) { if (editor.host) editing(false); else fill(false); } });
addEventListener('resize', () => { if (!$('result').hidden) drawFinal(); });
/** A scan whose camera is still on behind the result. */
const live = () => scan?.reviewing ? scan : null;
/** Puts the result over the camera view, so that the scan can go on from it. */
function review(s) {
  const r = s.result();
  save(r); closeMap();
  $('overlay').append($('result')); $('overlay').classList.add('reviewing');
  showResult(r);
}
function leaveReview() { if (editor.host) editing(false); $('overlay').classList.remove('reviewing'); if ($('result').parentNode === $('overlay')) document.body.insertBefore($('result'), $('overlay')); fill(false); }
/** Back to the camera with the earlier lines: at once while it is still on, or else in a new session that the person lines up. */
$('relive').onclick = () => {
  const s = live();
  if (!s) { start(result); return; }
  leaveReview(); $('result').hidden = true; s.reopen();
};
function showResult(r) {
  result = r;
  const on = live();
  if (on) $('result').hidden = false; else show('result');
  $('result').scrollTop = 0; scrollTo(0, 0);
  if (!on && !history.state?.result) history.pushState({ result: true }, '');
  $('home2').hidden = !!on; $('relive').hidden = !on && !(supported && saved.key && ['walk', 'photo'].includes(r.mode) && r.log && r.rooms?.some(k => k.corners.length > 1));
  $('edit').hidden = !(r.log && r.rooms?.some(k => k.closed));
  $('shared').textContent = '';
  $('share').disabled = !navigator.share;
  $('found').replaceChildren();
  $('resultTitle').textContent = r.rooms ? 'Your house' : 'Your room';
  $('columns').replaceChildren(...(r.rooms ? ['Room', 'Floor', 'Ceiling', 'Colors'] : r.sides ? ['Side', 'Length', 'What it is'] : ['Wall', 'Length', 'Confirmed', 'Covered']).map(t => { const th = document.createElement('th'); th.textContent = t; return th; }));
  const cell = (tr, text) => { const td = tr.insertCell(); td.textContent = text; return td; };
  if (r.rooms) return showHouse(r);
  const model = { corners: r.corners, height: r.height ?? C.DEFAULT_HEIGHT, tops: r.ceiling?.corners, folds: r.ceiling?.folds, marks: r.fixtures, halfWalls: r.halfWalls, openings: r.openings || [], names: [r.name], fills: r.closed && r.floorColor ? [{ corners: r.corners, color: r.floorColor }] : [],
    walls: r.walls.map((w, i) => ({ side: r.sides?.[i], state: w.confirmed ? 2 : 1, label: C.feet(w.length), color: r.wallColor })) }, built = asBuilt(model).walls;
  $('walls').replaceChildren(...r.walls.map(w => {
    const tr = document.createElement('tr');
    cell(tr, w.wall); cell(tr, C.feet(w.length));
    if (r.sides) { const made = built.filter(k => k.of === w.wall - 1), other = made.find(k => isStairs(k.side)) || made[0]; cell(tr, made.length > 1 ? `Wall and ${typeName(other.side)}` : SIDES[other.side || 'wall'].label); return tr; }
    cell(tr, w.confirmed ? 'Yes' : 'No');
    cell(tr, `${Math.round((w.measured + w.seenOnly + w.blocked + w.beyond) * 100)}%`);
    return tr;
  }));
  const tops = [...(r.ceiling?.corners || []), ...(r.ceiling?.folds || []).flatMap(f => [f.fromHeight, f.toHeight])].sort((a, b) => a - b);
  $('summary').textContent = [
    r.floorArea === null ? 'The room was not closed.' : `Floor area ${Math.round(r.floorArea * 10.7639)} sq ft.`,
    tops[0] < tops.at(-1) - 0.03 ? `Ceiling from ${C.feet(tops[0])} to ${C.feet(tops.at(-1))}.` : r.heightSet ? `Ceiling ${C.feet(r.height)}.` : 'Ceiling height not set.',
    r.scaleSet ? 'Scale set from your measurement.' : 'Scale not set, so sizes are the phone’s own estimate.',
    r.claude?.sent && r.mode === 'corners' ? `From ${r.claude.sent} pictures, which cost about $${r.claude.dollars.toFixed(2)}.` : '',
    r.checkErrorPercent === null ? '' : `Second measurement: ${Math.abs(r.checkErrorPercent).toFixed(1)}% too ${r.checkErrorPercent >= 0 ? 'long' : 'short'}.`,
  ].filter(Boolean).join(' ');
  $('found').replaceChildren(...(r.openings || []).map(o => {
    const li = document.createElement('li'), name = typeName(o.type)[0].toUpperCase() + typeName(o.type).slice(1);
    li.textContent = `${name}${o.wall ? ` on wall ${o.wall}` : ''}: ${C.feet(o.width)} wide${isStairs(o.type) ? '' : `, ${C.feet(o.top - o.bottom)} tall`}`;
    return li;
  }));
  const tell = text => $('found').append(Object.assign(document.createElement('li'), { textContent: text }));
  for (const w of r.halfWalls || []) tell(`Half wall: ${C.feet(w.length)} long, ${C.feet(w.height)} tall, ${(w.thickness * 39.37).toFixed(1)}" thick${w.thicknessMarked ? '' : ' (standard, not measured)'}`);
  for (const f of r.ceiling?.folds || []) tell(`Ceiling ridge or fold: ${C.feet(f.fromHeight)} high${Math.abs(f.fromHeight - f.toHeight) > 0.05 ? ` at one end, ${C.feet(f.toHeight)} at the other` : ''}`);
  for (const type of new Set((r.fixtures || []).map(f => f.type))) {
    const all = r.fixtures.filter(f => f.type === type), on = [...new Set(all.map(f => f.wall))].sort().map(w => { const n = all.filter(f => f.wall === w).length; return `wall ${w}${n > 1 ? ` (${n})` : ''}`; });
    tell(`${type[0].toUpperCase()}${type.slice(1)}${all.length > 1 ? type.endsWith('switch') ? 'es' : 's' : ''}: ${all.length}, on ${on.join(', ')}`);
  }
  for (const [what, color] of [['Walls', r.wallColor], ['Floor', r.floorColor]]) if (color) $('found').append(Object.assign(document.createElement('li'), { textContent: `${what}: ` }));
  [...$('found').children].filter(li => /: $/.test(li.textContent)).forEach(li => { const i = document.createElement('i'); i.className = 'swatch'; i.style.background = li.textContent.startsWith('Walls') ? r.wallColor : r.floorColor; li.append(i); });
  showFinal(model);
}

/** An older scan that left rooms open is worked out again from what the pictures showed. The saved one stays as it is. */
function workedOut(r) {
  if (!r?.rooms || !r.log || r.version === VERSION || r.rooms.every(k => k.closed)) return r;
  try {
    const { rooms, photos, driftFixed, ...rest } = r, again = Survey.replay(r.log).toResult(rest), open = k => k.rooms.filter(q => !q.closed).length;
    return open(again) < open(r) || again.rooms.some(k => k.joined?.length) ? { ...again, again: true } : r;
  } catch { return r; }
}
function showHouse(r) {
  const cell = (tr, text) => { const td = tr.insertCell(); td.textContent = text; return td; };
  $('walls').replaceChildren(...r.rooms.map(k => {
    const tr = document.createElement('tr');
    cell(tr, k.name); cell(tr, k.closed ? `${Math.round(k.floorArea * 10.7639)} sq ft` : 'Not finished'); cell(tr, k.height ? C.feet(k.height) : 'Not seen');
    const td = cell(tr, '');
    for (const [what, color] of [['Walls', k.wallColor], ['Floor', k.floorColor]]) if (color) { const i = document.createElement('i'); i.className = 'swatch'; i.style.background = color; i.title = i.ariaLabel = `${what} ${color}`; i.role = 'img'; td.append(i); }
    return tr;
  }));
  const dashes = r.rooms.some(k => k.dashed), guesses = dashes ? 0 : r.rooms.flatMap(k => k.fromDrawing || []).filter(k => k === 'guess').length, doors = r.rooms.flatMap(k => k.openings), windows = doors.filter(o => o.type === 'window').length, area = r.rooms.reduce((s, k) => s + (k.floorArea || 0), 0);
  $('summary').textContent = `${r.rooms.length} room${r.rooms.length === 1 ? '' : 's'} from ${r.photos} pictures, ${Math.round(area * 10.7639)} sq ft in all, ${windows} window${windows === 1 ? '' : 's'}. ${r.finished ? 'Every room it knew about is mapped. ' : r.rooms.every(k => k.closed) ? `${r.rooms.length > 1 ? 'Every room is' : 'The room is'} closed all the way around. ` : 'Some walls are still missing. '}${guesses ? `${guesses} corner${guesses > 1 ? 's were' : ' was'} never seen, so ${guesses > 1 ? 'their places are guesses' : 'its place is a guess'}: see the yellow lines under Lines. ` : ''}${dashes ? 'I closed it along the dashed lines, which are yellow under Lines. If they are right, go back to the live view and tap The dashed lines are right. ' : ''}${r.again ? 'This version worked the scan out again. ' : ''}Sizes are the phone’s own estimate. Claude cost about $${r.ai.dollars.toFixed(2)}.`;
  const corners = [], walls = [], fills = [];
  for (const k of r.rooms) {
    const first = corners.length, n = k.corners.length;
    corners.push(...k.corners);
    // What is joined so far also shows while a room is open.
    for (const [a, b] of k.joined || []) walls.push({ ends: [first + a, first + b], state: 1, side: k.sides?.[a], color: k.wallColor, label: '' });
    if (!k.closed) continue;
    fills.push({ corners: k.corners, color: k.floorColor || '#56616c' });
    k.corners.forEach((c, i) => { const d = k.corners[(i + 1) % n]; walls.push({ room: k.room, i, ends: [first + i, first + (i + 1) % n], state: k.dashed?.includes(i) || [i, (i + 1) % n].some(q => k.fromDrawing?.[q] === 'guess') ? 0 : 1, side: k.sides?.[i], color: k.wallColor, label: r.rooms.length < 4 ? C.feet(Math.hypot(c[0] - d[0], c[1] - d[1])) : '' }); });
  }
  showFinal({ corners, walls, fills, openings: r.rooms.flatMap(k => k.openings), names: r.rooms.filter(k => k.closed).map(k => k.name), height: r.rooms[0]?.height ?? C.DEFAULT_HEIGHT });
}

/** Takes down everything that is placed over the camera view, and closes the full-screen wireframe. */
function clearMarks() { $('stepTag').hidden = true; $('picks').hidden = true; $('tags').replaceChildren(); $('wallTag').hidden = true; $('turn').hidden = $('square').hidden = $('lineUp').hidden = $('arrows').hidden = $('side').hidden = true; closeMap(); }
// The drawing page is used before a scan, and in one, where only what is inside the overlay shows.
const sketch = new Sketch({ box: $('draw'), canvas: $('drawCanvas'), hint: $('drawHint'), kinds: $('drawKinds'), use: $('drawUse'), over: $('drawOver'), cancel: $('drawCancel') });
let drawing = kept.drawing;
const keepDrawing = d => { drawing = kept.drawing = d; showDrawing(); };
function showDrawing() {
  $('drawn').hidden = !drawing; $('drawWhy').hidden = !!drawing; $('drawRoom').textContent = drawing ? 'Change the drawing' : 'Draw the room first (optional)';
  if (drawing) { $('drawnText').textContent = `Drawing ready: ${drawing.corners.length} corners. The scan begins at the green one.`; paint($('drawnSmall'), drawing, { edge: 10 }); }
}
function openSketch(options) { ($('overlay').hidden ? document.body : $('overlay')).append($('draw')); sketch.open(options); }
$('drawRoom').onclick = () => openSketch({ drawing, done: keepDrawing });
$('drawnOff').onclick = () => keepDrawing(null);

const photoTools = () => ({ review, eye, drawing, openSketch, orient, claude: new Claude(saved.key, saved.model), toast, save, version: VERSION, map: showMap, wallTag: $('wallTag'), stepTag: $('stepTag'), askKey, askLength, tilt, saved, details: addDetails,
  show: (p, canUndo = false, { turn = false, redo = false, lineUp = false, square = null, arrows = null } = {}) => { showPrompt(p); $('back').textContent = 'Undo'; $('back').disabled = !canUndo; $('redo').hidden = false; $('redo').disabled = !redo; $('turn').hidden = !turn; $('lineUp').hidden = !lineUp; $('side').hidden = !turn && !lineUp && square === null; $('arrows').hidden = !arrows; $('arrows').dataset.show = arrows; $('square').hidden = square === null; $('square').setAttribute('aria-pressed', !!square); } });

/** The buttons for the outline of the drawing on the floor. */
let turnedAt = 0;
function orient(on) {
  const el = $('turned'); if (on !== !el.hidden) { turnedAt = performance.now(); el.hidden = !on; $('overlay').classList.toggle('asking', on); } if (!on) return null;
  // The part of the view that nothing covers, counted from the middle up.
  const at = y => 1 - 2 * y / innerHeight; return { top: at($('prompt').getBoundingClientRect().bottom), bottom: at($('panel').getBoundingClientRect().top), side: at($('square').getBoundingClientRect().bottom || 0) };
}
for (const [id, action] of [['turnIt', 'turnDrawing'], ['turnFine', 'turnFine'], ['turnReset', 'turnReset']]) $(id).onclick = () => { if (performance.now() - turnedAt > QUIET) scan?.press?.(action); };

/** Carries a finished trace over to Photo mode in the same AR session, so both share one set of positions. */
function addDetails(from) {
  const r = from.room, done = from.result(), survey = Survey.fromTrace({ sides: done.sides, square: done.rightAngles, openings: from.openings, look: { name: done.name || '', wallColor: done.wallColor || null, floorColor: done.floorColor || null }, floorY: r.floorY, height: r.height, corners: r.corners.map(c => [...c]), eyes: [{ ...from.camera }, ...(from.eyes || [])] });
  from.over = true;
  $('mode').hidden = true;
  clearMarks();
  scan = new PhotoScan(from.session, from.gl, { ...photoTools(), survey, trace: { result: () => done } });
  scan.resume(from);
}
/** Start over: everything in the scan goes, except the drawing. The person agrees first. */
function askOver() {
  const s = scan?.survey; if (!s) return; const named = s.rooms.filter(r => r.corners.length || s.photos.some(p => p.room === r.id)).map((r, i) => r.name ? `the ${r.name}` : `room ${i + 1}`), n = s.photos.length, what = named.length ? `everything scanned so far: ${named.join(', ')}${n ? ` (${n} picture${n === 1 ? '' : 's'})` : ''}` : 'this scan';
  $('overText').textContent = `Start over? This erases ${what}. It cannot be undone.${s.rooms.some(r => r.drawing) || drawing ? ' Your drawing is kept.' : ''}`;
  $('overDialog').hidden = false; $('controls').hidden = true;
}
function closeOver() { $('overDialog').hidden = true; $('controls').hidden = false; }
function startOver() {
  const s = scan, old = s?.survey?.rooms.find(r => r.drawing)?.drawing; closeOver(); if (!s?.survey) return;
  const Kind = s.trace ? DragTrace : s.constructor, next = new Kind(s.session, s.gl, photoTools()); if (old) { const { picked, ...d } = old; next.drawing = d; }
  clearMarks(); orient(false); scan = next; s.handOver(next); changedAt = performance.now(); toast('Starting over. Nothing from before is left.');
}
$('over').onclick = askOver; $('overNo').onclick = closeOver; $('overYes').onclick = startOver;
function askKey() { $('keyDialog').hidden = false; $('controls').hidden = true; $('keyLater').value = ''; $('keyProblem').textContent = ''; $('keyLater').focus(); }
function closeKey() { $('keyLater').blur(); $('keyDialog').hidden = true; $('controls').hidden = false; }

// The first version of Trace, which aims with the cross, is still there for comparing: add ?trace=old to the address.
const oldTrace = new URL(location.href).searchParams.get('trace') === 'old';
async function start(again = null) {
  $('start').disabled = true;
  $('support').textContent = '';
  let session;
  try {
    session = await navigator.xr.requestSession('immersive-ar', {
      requiredFeatures: ['hit-test', 'dom-overlay'], optionalFeatures: ['local', 'anchors', 'depth-sensing', 'plane-detection', 'camera-access'],
      domOverlay: { root: $('overlay') },
      depthSensing: { usagePreference: ['cpu-optimized'], dataFormatPreference: ['luminance-alpha', 'unsigned-short', 'float32'], depthTypeRequest: ['raw', 'smooth'] },
    });
    const gl = $('gl').getContext('webgl2', { xrCompatible: true, alpha: true, antialias: true });
    if (!gl) throw new Error('This browser has no WebGL 2.');
    await gl.makeXRCompatible();
    show('overlay');
    closeDialog(); closeKey(); closeOver(); $('over').hidden = oldTrace && kind === 'trace';
    $('mode').hidden = !oldTrace || kind !== 'trace'; $('redo').hidden = oldTrace && kind === 'trace'; $('redo').disabled = true; $('back').textContent = $('redo').hidden ? 'Back' : 'Undo';
    clearMarks(); $('toast').hidden = $('turned').hidden = true; $('overlay').classList.remove('asking');
    const as = again?.mode || kind;
    scan = as === 'photo' ? new PhotoScan(session, gl, photoTools()) 
      : as === 'walk' ? new Walk(session, gl, photoTools()) : kind === 'corners' ? new CornerShots(session, gl, photoTools()) : oldTrace ? new Scan(session, gl) : new DragTrace(session, gl, photoTools());
    if (again) { scan.again = again; scan.drawing = null; }
    session.addEventListener('end', () => {
      const s = scan, home = s?.goHome;
      leaveReview();
      scan = null;
      ready();
      s?.waiting?.stop.abort(); s?.reading?.forEach(k => k.stop.abort());
      sketch.close();
      // A drawing is for one room, so it is used up once that room is closed.
      if (s?.hasResult) { const r = s.result(); save(r); if (drawing && s.survey?.rooms.some(k => k.drawing && k.outline())) keepDrawing(null); if (home) goHome(); else showResult(r); } else if (again) showResult(again); else show('home');
    });
    await scan.begin();
  } catch (e) {
    if (session) await session.end().catch(() => {});
    show('home');
    ready();
    $('support').textContent = e.name === 'NotAllowedError' ? 'Chrome was not allowed to use AR. Allow the camera and AR for this site, then try again.'
      : `AR could not start: ${e.message}`;
  }
}

// Tapping nudges the phone, so an action uses the aim from the moment the finger landed.
let aimAtTouch = null;
const aimNow = () => scan?.ray && scan.sights ? { ray: scan.ray, camera: scan.camera, seen: [FLOOR, CEILING].flatMap(kind => scan.sights[kind].points.map(p => ({ ...p, kind }))) } : null;
$('controls').addEventListener('pointerdown', () => { aimAtTouch = aimNow(); scan?.touched?.(); });
$('controls').addEventListener('click', e => {
  const { action, number } = e.target.closest('button')?.dataset || {}, aim = aimAtTouch || aimNow();
  aimAtTouch = null;
  if (action && e.target.closest('#panel') && performance.now() - changedAt < QUIET) return;
  if (action && scan?.press) scan.press(action);
  else if (action === 'enough' && scan?.lostAt != null) scan.enough(); // Needs no aim, so it works while the phone is lost.
  else if (action && aim) act(action, aim, number);
});
function act(action, aim, number) {
  scan?.actions.push({ aim, run: (s, f) => {
    // The prompt may have moved on since the tap, for example when a wall was finished.
    const offered = action === 'pick' ? s.wanted() || s.fadedNear().length : [s.now?.main, ...(s.now?.alts || [])].some(b => b?.action === action);
    if (!offered) return;
    $('toast').hidden = true;
    const found = action === 'accept' || !!s.lockedOn() && s.targetCorner < 0, error = s[action](f, aim.seen.find(p => p.number === Number(number)));
    s.beforeMove = null;
    if (!error) s.noteMark(action, found, false);
    if (error) toast(error); else navigator.vibrate?.(30);
    s.updateTarget();
    s.publish(null);
  } });
}

const gesture = new Gesture({
  start: () => scan?.startMove?.(),
  drag: (from, to) => scan?.moves?.push({ from: place(from), to: place(to) }),
  turn: angle => scan?.moves?.push({ angle }),
  pinch: (ratio, middle) => { if (scan?.pinch) scan.moves.push({ ratio, middle: place(middle) }); },
  end: () => scan?.moves?.push({ end: true }),
  // Tapping a numbered corner in the view is the same as tapping its button.
  tap: ([x, y]) => {
    const near = (scan?.tags || []).map(t => ({ n: t.number, d: Math.min(Math.hypot(t.x - x, t.y - y), Math.hypot(t.x - x, t.ring - y)) })).sort((a, b) => a.d - b.d)[0], aim = aimNow();
    if (near?.d < 44 && aim) act('pick', aim, near.n);
    scan?.tapped?.(place([x, y]));
  },
});
const place = ([x, y]) => [x / innerWidth, y / innerHeight];
$('pad').addEventListener('pointerdown', e => !quiet() && gesture.down(e.pointerId, e.clientX, e.clientY));
$('pad').addEventListener('pointermove', e => gesture.move(e.pointerId, e.clientX, e.clientY));
$('pad').addEventListener('pointerup', e => gesture.up(e.pointerId));
$('pad').addEventListener('pointercancel', e => gesture.up(e.pointerId, true));
// The turn button sits at the right edge. Its arc opens to the left, so the finger never covers the marker.
const arc = new Arc({
  start: () => (scan?.startTurn ? scan.startTurn() : scan?.startMove?.(true)),
  turn: angle => scan?.moves?.push({ angle, above: true }),
  show: (offset, degrees) => {
    $('overlay').classList.add('turning'); $('toast').hidden = true;
    const y = Math.max(-130, Math.min(130, offset)), n = Math.abs(degrees);
    $('knob').setAttribute('transform', `translate(${-Math.sqrt(150 * 150 - y * y)} ${y})`);
    $('degrees').textContent = `${n.toFixed(n < 10 ? 1 : 0)}°`;
  },
  end: () => { $('overlay').classList.remove('turning'); scan?.moves?.push({ end: true }); },
  tap: () => { $('overlay').classList.remove('turning'); toast('Hold this button, then slide up or down to turn the room.'); },
});
$('turn').addEventListener('pointerdown', e => { try { $('turn').setPointerCapture(e.pointerId); } catch { /* The finger already left. */ } arc.down(e.pointerId, e.clientY); });
$('turn').addEventListener('pointermove', e => arc.move(e.pointerId, e.clientY));
for (const t of ['pointerup', 'pointercancel', 'lostpointercapture']) $('turn').addEventListener(t, e => arc.up(e.pointerId));
// The dial turns the outline of the drawing. Its ring follows the finger, and the outline does the same on the floor.
const dial = new Dial({
  start: () => scan?.turnDial?.(0),
  turn: by => { const k = scan?.turnDial?.(by); if (!k) return; $('dial').classList.toggle('line', k.line); $('dialText').textContent = k.line ? 'In line' : `${Math.round(k.degrees)}°`; $('dialRing').setAttribute('transform', `rotate(${k.degrees.toFixed(1)})`); $('dial').setAttribute('aria-valuenow', Math.round(k.degrees)); },
  end: () => { scan?.turnDial?.(null); $('dial').classList.remove('line'); $('dialText').textContent = ''; $('dialRing').removeAttribute('transform'); },
});
const fromMiddle = e => { const b = $('dial').getBoundingClientRect(); return [e.clientX - b.left - b.width / 2, e.clientY - b.top - b.height / 2]; };
$('dial').addEventListener('pointerdown', e => { if (performance.now() - turnedAt < QUIET) return; try { $('dial').setPointerCapture(e.pointerId); } catch { /* The finger already left. */ } dial.down(e.pointerId, ...fromMiddle(e)); });
$('dial').addEventListener('pointermove', e => dial.move(e.pointerId, ...fromMiddle(e)));
for (const t of ['pointerup', 'pointercancel', 'lostpointercapture']) $('dial').addEventListener(t, e => dial.up(e.pointerId));
// Each tap on an arrow is a step of 1 cm. Holding it keeps going, faster after a second.
let nudging = null;
const stopNudge = () => { clearTimeout(nudging); nudging = null; };
for (const b of $('arrows').children) {
  const [x, y] = b.dataset.step.split(',').map(Number);
  b.addEventListener('pointerdown', () => {
    stopNudge();
    let n = 0;
    const step = () => { const by = n > 20 ? 3 : 1; scan?.actions.push(() => { for (let i = 0; i < by; i++) scan?.nudge?.(x, y); }); nudging = setTimeout(step, n++ ? 60 : 350); };
    step();
  });
  for (const t of ['pointerup', 'pointercancel', 'pointerleave']) b.addEventListener(t, stopNudge);
  b.addEventListener('contextmenu', e => e.preventDefault());
}
$('lineUp').onclick = () => scan?.press?.('lineUp');
$('square').onclick = () => scan?.press ? scan.press('square') : scan?.actions.push({ aim: aimNow(), run: s => { saved.square = !s.square; toast(s.toggleSquare(!s.square)); navigator.vibrate?.(30); s.publish(null); } });
$('turn').addEventListener('contextmenu', e => e.preventDefault());
$('redo').onclick = () => scan?.press?.('redo');
$('back').onclick = () => { if (scan?.press) scan.press('back'); else if (scan?.ray) scan.actions.push({ aim: aimNow(), run: (s, f) => { s.back(f); s.updateTarget(); s.publish(null); } }); };
function setMode(m) {
  mode = MODES[m] ? m : 'manual';
  try { localStorage.setItem('room-scan-mode', mode); } catch { /* Private browsing: the choice lasts until the page closes. */ }
  $('mode').textContent = MODES[mode];
  $('mode').setAttribute('aria-label', `Marking mode: ${MODES[mode]}. Tap to change.`);
  scan?.setMode?.();
}
$('mode').onclick = () => {
  const all = Object.keys(REACH);
  setMode(all[(all.indexOf(mode) + 1) % all.length]);
  toast({ auto: 'Automatic: hold still on a corner and it is marked.', assist: 'Assisted: point near a corner, then tap when it locks on.', manual: 'Manual: put the cross exactly on the corner, then tap.' }[mode]);
};
/** Trace drags a circle from corner to corner. Photos sends pictures to Claude. */
function setKind(k) {
  kind = ['photo', 'corners', 'walk'].includes(k) ? k : 'trace';
  try { localStorage.setItem('room-scan-kind', kind); } catch { /* Private browsing: the choice lasts until the page closes. */ }
  document.querySelector(`[name=kind][value=${kind}]`).checked = true;
  $('claudeWhy').textContent = kind !== 'trace' ? '' : 'Optional. After a trace, photos can add the doors, windows and stairs.';
  $('claudeBox').open = kind !== 'trace' && !saved.key;
  ready();
}
$('kinds').onchange = e => setKind(e.target.value);
try { setMode(localStorage.getItem('room-scan-mode')); } catch { setMode('manual'); }
$('finish').onclick = () => { const s = scan; if (!s) return; if (s.wrapUp && !s.lining?.again) s.actions.push(() => s.wrapUp()); else if (s.finished && !s.lining?.again) s.finished(); else s.session.end(); };
$('cancel').onclick = closeDialog;
$('dialog').onsubmit = e => {
  e.preventDefault();
  const real = C.parseLength($('real').value);
  if (!(real > 0)) { $('problem').textContent = 'Include a unit, such as 80 in or 3.2 m.'; return; }
  const problem = scan && useLength(real);
  if (problem) { $('problem').textContent = problem; return; }
  closeDialog();
};
$('start').onclick = () => start();

// Photo mode needs the person's own Anthropic key, which stays in this browser.
$('model').replaceChildren(...Object.entries(MODELS).map(([id, m]) => new Option(m.name, id)));
$('model').value = saved.model;
$('model').onchange = () => { saved.model = $('model').value; };
const BAD_KEY = 'That does not look like an Anthropic key. It starts with sk-ant-.', keyLooksRight = key => /^sk-ant-\S{20,}$/.test(key);
$('keyDialog').onsubmit = e => {
  e.preventDefault();
  const key = $('keyLater').value.trim();
  if (!keyLooksRight(key)) { $('keyProblem').textContent = BAD_KEY; return; }
  saved.key = key;
  scan?.claude?.use(key);
  closeKey(); ready();
};
$('keyCancel').onclick = closeKey;
$('keyForm').onsubmit = e => {
  e.preventDefault();
  const key = $('key').value.trim();
  if (!keyLooksRight(key)) { $('keyState').textContent = BAD_KEY; return; }
  saved.key = key;
  $('key').value = '';
  ready();
  if (!saved.key) $('keyState').textContent = 'This browser would not save the key. Turn off private browsing and try again.';
};
$('forget').onclick = () => { saved.key = ''; ready(); };
function ready() {
  const key = saved.key, photo = kind !== 'trace';
  $('keyForm').hidden = !!key; $('forget').hidden = !key;
  $('keyState').textContent = key ? `Key saved on this phone, ending in ${key.slice(-4)}.` : '';
  $('start').disabled = !supported || photo && !key;
  $('start').textContent = supported === null ? 'Checking this phone' : !supported ? 'Not available here' : photo && !key ? 'Add your key below first' : 'Start scanning';
}
// Also the phone's own back button and swipe lead home, and out of the full screen model first.
history.replaceState(null, '');
$('again').onclick = $('home2').onclick = () => { const s = live(); if (s) { s.goHome = true; s.session.end(); return; } if (history.state?.result) history.back(); else goHome(); };
function goHome() { fill(false); show('home'); refreshLast(); scrollTo(0, 0); }
addEventListener('popstate', () => {
  if ($('result').hidden) return;
  if ($('viewer').classList.contains('full')) { fill(false); history.pushState({ result: true }, ''); } else goHome();
});
$('last').onclick = () => showResult(workedOut(load()));
$('copy').onclick = async () => {
  try { await navigator.clipboard.writeText(JSON.stringify(result, null, 1)); $('shared').textContent = 'Copied.'; } catch { $('shared').textContent = 'Copying was blocked. Use Share instead.'; }
};
$('share').onclick = () => navigator.share({ title: 'Room scan', text: JSON.stringify(result, null, 1) }).catch(e => { if (e.name !== 'AbortError') $('shared').textContent = 'Sharing was blocked. Use Copy instead.'; });

function refreshLast() { $('last').hidden = !load(); }
refreshLast();
// Browsers can keep an old copy of this page for several minutes, so ask the site which version is current.
$('version').textContent = `Version ${VERSION.replace('web-', '')}`; $('scanVersion').textContent = VERSION.replace('web-', 'v');
/** Whether this runs from its own icon instead of in a browser tab. */
function installed() { return matchMedia('(display-mode: standalone)').matches; }
let offer = null;
addEventListener('beforeinstallprompt', e => { e.preventDefault(); offer = e; });
addEventListener('appinstalled', () => { $('install').hidden = true; $('installHow').hidden = false; $('installHow').textContent = 'Installed. Open Room Scan from your home screen or app list.'; });
$('install').hidden = installed();
$('install').onclick = async () => {
  const how = $('installHow'), ask = offer; offer = null;
  if (ask) { await ask.prompt(); if ((await ask.userChoice).outcome === 'accepted') return; }
  how.hidden = false;
  how.textContent = /EdgA/.test(navigator.userAgent) ? 'In Edge, open the menu at the bottom and tap Add to phone. Edge may add a shortcut instead of a full app. It opens the same page.'
    : 'In Chrome, open the ⋮ menu, tap Add to home screen, then Install. If Install is missing or blocked, choose Create shortcut. It opens the same page.';
};
async function checkVersion() {
  const mine = new URL(import.meta.url).searchParams.get('v');
  const page = await fetch(`./?now=${Date.now()}`, { cache: 'no-store' }).then(r => r.ok ? r.text() : ''), latest = page.match(/app\.js\?v=(\d+)/)?.[1];
  if (!latest || Number(latest) <= Number(mine)) return;
  // The installed app has no address bar to reload from, so it moves to the new version by itself when nothing is going on.
  const open = new URL(location.href).searchParams.get('v');
  if (installed() && open !== latest && !$('home').hidden && !scan && !$('key').value) { location.replace(`./?v=${latest}`); return; }
  $('version').textContent = `Version ${VERSION.replace('web-', '')}. A newer one is out.`;
  $('update').hidden = false;
  $('update').onclick = () => { location.href = `./?v=${latest}`; };
}
const check = () => checkVersion().catch(() => { /* Offline: carry on with this copy. */ });
check();
// An installed app can stay open in the background for days.
let checked = Date.now();
addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && Date.now() - checked > 600000) { checked = Date.now(); check(); } });
const ok = await navigator.xr?.isSessionSupported('immersive-ar').catch(() => false);
supported = !!ok;
try { setKind(localStorage.getItem('room-scan-kind')); } catch { setKind('trace'); }
if (!ok) $('support').textContent = 'Open this page in Chrome on an Android phone that supports AR.';

showDrawing();

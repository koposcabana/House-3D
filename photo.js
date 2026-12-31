// Photo mode: one picture at a time. Claude finds the corners, and a light shows where to take the next picture.
import * as C from './core.js?v=11';
import { Survey } from './survey.js?v=11';
import { Painter, ring } from './draw.js?v=11';
import { turnTo, lostText } from './guide.js?v=11';
import { drawModel } from './model.js?v=11';
import { FLOOR, CEILING } from './corner.js?v=11';

const GREEN = [0.25, 0.9, 0.45, 1], AMBER = [1, 0.75, 0.2, 1], WHITE = [1, 1, 1, 0.95], FAINT = [1, 1, 1, 0.3], BLUE = [0.35, 0.7, 1, 1], LIGHT = [1, 0.9, 0.45, 1];
const LINE = 0.0035, NEAR = 0.6, ON_TARGET = 12;
const button = (action, label, enabled = true) => ({ action, label, enabled });
const flat = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);

/** The one instruction to show. s has survey, plan, camera, dir, busy (seconds waiting), problem, shots, slowFloor. */
export function photoPrompt(s) {
  const n = s.shots + 1, title = `Picture ${n}${s.survey?.active.name ? `: ${s.survey.active.name}` : ''}`;
  if (!s.survey) return { title: 'Find the floor', text: 'Point the phone at the floor and move it slowly from side to side.', main: null, alts: s.slowFloor ? [button('useFloor', 'Use this spot as the floor')] : [] };
  if (s.steadying) return { title, text: 'Hold still.', main: null, alts: [] };
  if (s.busy !== null) return { title, text: `Claude is looking at the picture. ${s.busy} s`, main: null, alts: [button('stop', 'Cancel this picture')] };
  if (s.problem) return { title, text: s.problem.message, main: s.problem.fix === 'resend' ? button('resend', 'Send it again') : s.problem.fix === 'key' ? button('finish', 'Finish') : button('take', 'Take picture'), alts: s.problem.fix === 'retake' ? [] : [button('take', 'Take a new picture')] };
  const p = s.plan, take = button('take', 'Take picture');
  if (p.kind === 'done') return { title: 'All done', text: p.text, main: button('finish', 'See my house'), alts: [button('take', 'Take another picture')] };
  if (p.mark) {
    const height = p.mark === 'height', back = button('take', 'Take a picture instead');
    return { title: height ? 'Mark the ceiling' : 'Mark the corner yourself', text: p.text, main: button('mark', height ? 'Next: this is the ceiling' : 'Next: this is the corner', s.aimed),
      alts: [...(p.join ? [button('join', 'It is one I already have: close the room')] : []), ...(height ? [button('skipHeight', 'Skip the ceiling height')] : []), back] };
  }
  const alts = [];
  if (p.kind === 'corner' || p.kind === 'start') alts.push(button('byHand', p.corner ? 'Mark the next corner myself' : 'Mark a corner myself'));
  if (p.join) alts.push(button('join', 'Those two corners share one wall'));
  if (p.kind === 'wall') alts.push(button('skipWall', 'Skip this wall'));
  if (p.kind === 'ceiling') alts.push(button('skipHeight', 'Skip the ceiling height'));
  if (p.kind === 'door' || p.kind === 'opening') alts.push(button('skipDoor', p.kind === 'door' ? 'Do not map that room' : 'Skip this'));
  let how = '';
  if (p.stand) {
    const away = flat(s.camera, p.stand), turn = turnTo(s.camera, s.dir, p.stand.x, p.stand.z), look = turnTo(s.camera, s.dir, p.aim.x, p.aim.z);
    const off = C.angleTo({ origin: s.camera, dir: s.dir }, p.aim), side = t => t > 0 ? 'right' : 'left';
    if (away > NEAR) how = Math.abs(turn) > 35 ? `The light is ${C.feet(away).replace(/ .*/, '')} away. Turn ${side(turn)} to find it.` : `Walk to the light, ${C.feet(away).replace(/ .*/, '')} ahead.`;
    else if (off > ON_TARGET) how = Math.abs(look) > ON_TARGET ? `Turn ${side(look)} until the cross is in the yellow ring.` : `Tilt ${p.aim.y - s.camera.y > s.dir.y / Math.hypot(s.dir.x, s.dir.z) * flat(s.camera, p.aim) ? 'up' : 'down'} until the cross is in the yellow ring.`;
    else how = 'Good. Take the picture.';
  }
  return { title, text: [p.text, how].filter(Boolean).join(' '), main: take, alts };
}

export class PhotoScan {
  /** tools has eye, claude, toast, show(prompt) and version. */
  constructor(session, gl, tools) {
    Object.assign(this, tools, { session, gl });
    this.floor = new C.FloorFinder(); this.mesh = new C.LineMesh(); this.painter = new Painter(gl);
    this.survey = null; this.plan = null; this.actions = []; this.frames = 0; this.lastLook = 0; this.started = performance.now();
    this.camera = { x: 0, y: 0, z: 0 }; this.ray = null; this.lens = null; this.sent = 0; this.waiting = null; this.problem = null; this.last = null; this.steady = null;
    this.eye.attach(session, gl);
  }
  get hasResult() { return !!this.survey?.photos.length; }

  async begin() {
    this.layer = new XRWebGLLayer(this.session, this.gl);
    this.session.updateRenderState({ baseLayer: this.layer });
    this.space = await this.session.requestReferenceSpace('local');
    this.space.addEventListener?.('reset', () => { if (this.hasResult) this.toast('The phone lost its place, so the outline may have shifted. The next pictures should line it up again.'); });
    this.hits = await this.session.requestHitTestSource({ space: await this.session.requestReferenceSpace('viewer') });
    this.session.requestAnimationFrame((t, f) => this.frame(t, f));
    this.claude.load().catch(() => {});
  }

  frame(time, f) {
    this.session.requestAnimationFrame((t, g) => this.frame(t, g));
    this.frames++;
    const gl = this.gl, pose = f.getViewerPose(this.space);
    this.eye.poll();
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.layer.framebuffer);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    if (!pose || pose.emulatedPosition) {
      this.ray = null; this.actions.length = 0; this.steady = null;
      this.lostAt ??= time;
      if (this.frames % 6 === 0) this.show({ title: '', text: lostText(time - this.lostAt), main: null, alts: [] });
      return;
    }
    this.lostAt = null;
    const view = pose.views[0], cam = view.transform.matrix, port = this.layer.getViewport(view), aspect = port.width / port.height, before = this.ray;
    this.camera = { x: cam[12], y: cam[13], z: cam[14] };
    this.ray = C.centerRay(view.projectionMatrix, cam);
    this.lens = { matrix: cam, projection: view.projectionMatrix };
    this.readFloor(f);
    for (const run of this.actions.splice(0)) run();
    if (this.steady) this.settle(time, view, aspect, before);
    // A few looks before the first picture show whether the camera picture arrives upside down.
    else if (this.eye.idle && !this.waiting && time - this.lastLook > 600 && (this.eye.looks < 4 || this.eye.votes)) { this.lastLook = time; this.eye.look(view, aspect, FLOOR, this.ray.dir.y, () => {}); }
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.layer.framebuffer);
    gl.viewport(port.x, port.y, port.width, port.height);
    this.draw(C.multiply(view.projectionMatrix, view.transform.inverse.matrix), aspect);
    if (this.frames % 6 === 0) this.publish();
  }

  readFloor(f) {
    const m = f.getHitTestResults(this.hits)[0]?.getPose(this.space)?.transform.matrix;
    this.hit = m ? m[13] : null;
    if (this.survey || !m) return;
    if (m[5] > 0.95 && m[13] < this.camera.y - 1) this.floor.add(m[13]);
    const y = this.floor.get();
    if (!Number.isNaN(y)) this.begun(y);
  }
  begun(y) { this.survey = new Survey(y); this.replan(); }
  replan() { this.plan = this.survey.plan(this.camera, this.lens); }
  /** Remembers the aim from when a finger landed, because tapping nudges the phone. */
  touched() { this.touch = this.ray && { ray: this.ray, camera: { ...this.camera } }; }
  /** Marks the corner or ceiling under the cross. Returns what is wrong, or null. */
  mark() {
    const s = this.survey, p = this.plan, { ray, camera } = this.touch || { ray: this.ray, camera: { ...this.camera } }, c = s.active.corner(p.corner);
    if (p.mark === 'height') {
      const h = C.heightAtVertical(ray, c.x, c.z, s.floorY), problem = C.ceilingProblem(h);
      if (problem) return problem;
      s.decide({ markHeight: h.height });
      return null;
    }
    const at = C.hitHorizontal(ray, s.floorY, 12);
    if (!at) return 'Point at the floor, right at the corner.';
    if (c && flat(at, c) < 0.03) return `That is ${s.label(c)}. Mark the next one.`;
    s.decide({ mark: { x: at.x, z: at.z, eye: camera }, from: p.mark === 'next' ? p.corner : null });
    return null;
  }

  /** Waits until the phone is still, so that the picture is sharp, but no longer than two seconds. */
  settle(time, view, aspect, before) {
    const s = this.steady, moved = before ? C.angleTo(this.ray, C.along({ origin: this.ray.origin, dir: before.dir }, 1)) : 9;
    s.since ||= time;
    s.still = moved < 0.4 ? s.still + 1 : 0;
    if ((s.still < 6 && time - s.since < 2000) || (this.eye.status === 'ready' && !this.eye.idle && time - s.since < 3000)) return;
    this.steady = null;
    const shot = this.eye.capture(view, aspect);
    if (!shot) { this.problem = { message: 'This phone is not sharing its camera picture, so Photo mode cannot work. Finish, then choose another mode.', fix: 'key' }; return; }
    const photo = { camera: { ...this.camera }, matrix: view.transform.matrix.slice(), projection: view.projectionMatrix.slice(), view: view.transform.inverse.matrix.slice() };
    const spots = new Promise(done => {
      if (!this.eye.idle) return done({});
      this.eye.look(view, aspect, [FLOOR, CEILING], this.ray.dir.y, ([floor, ceiling]) => done({ floor, ceiling }));
      setTimeout(() => done({}), 5000);
    });
    navigator.vibrate?.(40);
    this.last = { ...shot, photo, spots };
    this.send();
  }

  async send() {
    const shot = this.last, stop = new AbortController();
    this.waiting = { since: performance.now(), stop }; this.problem = null; this.sent++;
    try {
      const known = this.survey.known(shot.photo), ask = async () => this.claude.describe({ image: await jpeg(shot), width: shot.width, height: shot.height, known }, stop.signal);
      let seen = await ask();
      if (seen.upside_down && !stop.signal.aborted) {
        // The camera picture arrived the wrong way up. Turn this one over, and all later ones.
        this.eye.flip = !this.eye.flip; shot.spots = {};
        turnOver(shot);
        seen = await ask();
      }
      const spots = await shot.spots;
      if (stop.signal.aborted) return;
      const corners = count(this.survey);
      this.survey.addPhoto(shot.photo, seen, spots);
      this.last = null;
      const more = count(this.survey) - corners;
      this.toast(more > 0 ? `Added ${more} corner${more > 1 ? 's' : ''}.` : seen.corners.length ? 'No new corner in that one. It still helps.' : 'Claude saw no corner in that picture.');
      navigator.vibrate?.([40, 60, 40]);
      this.replan();
      this.save(this.result());
    } catch (e) {
      if (!stop.signal.aborted) this.problem = { message: e.message, fix: e.fix || 'resend' };
    } finally { if (this.waiting?.stop === stop) this.waiting = null; }
  }

  /** Runs a button in the next frame. */
  press(action) {
    this.actions.push(() => {
      const now = this.now;
      if (action !== 'back' && ![now?.main, ...(now?.alts || [])].some(b => b?.action === action)) return;
      const p = this.plan;
      if (action === 'take') { this.problem = this.last = null; this.steady = { still: 0, since: 0 }; }
      else if (action === 'resend') this.send();
      else if (action === 'stop') { this.waiting?.stop.abort(); this.waiting = null; this.last = null; }
      else if (action === 'finish') this.session.end();
      else if (action === 'useFloor') { if (this.hit === null) this.toast('Nothing found there yet. Move slowly and try again.'); else this.begun(this.hit); }
      else if (action === 'byHand') this.plan = { ...p, mark: p.corner ? 'next' : 'first', stand: null, aim: null, text: p.corner ? `Follow the wall to the right of the yellow line at ${this.survey.label(this.survey.active.corner(p.corner))}. Put the cross on the next corner, right where the walls meet the floor.` : 'Put the cross on any corner, right where the walls meet the floor.' };
      else if (action === 'mark') {
        const problem = this.mark();
        if (problem) this.toast(problem); else { this.replan(); this.save(this.result()); }
      }
      else if (action === 'back') this.back();
      else {
        this.survey.decide(action === 'join' ? { join: p.join } : action === 'skipWall' ? { skipWall: p.corner } : action === 'skipHeight' ? { skipHeight: true } : { skipDoor: p.door });
        this.replan(); this.save(this.result());
      }
      navigator.vibrate?.(30);
      this.publish();
    });
  }
  /** Undoes the last picture or choice. */
  back() {
    this.steady = null;
    if (this.waiting || this.problem) { this.waiting?.stop.abort(); this.waiting = this.problem = this.last = null; return; }
    if (this.plan?.mark && !this.survey.plan(this.camera, this.lens).mark) { this.replan(); return; } // Only leaves marking by hand.
    if (!this.survey?.log.length) return;
    this.survey.undo(); this.replan(); this.save(this.result());
  }

  result() {
    const ms = [...this.claude.ms].sort((a, b) => a - b);
    return this.survey.toResult({ version: this.version, mode: 'photo', date: new Date().toISOString(), finished: this.plan.kind === 'done',
      ai: { model: this.claude.model, sent: this.sent, typicalMs: ms[ms.length >> 1] ?? null, marked: this.survey.log.filter(e => e.mark || e.markHeight).length, dollars: +this.claude.cost.toFixed(3), phoneModel: this.eye.status, flipped: this.eye.flip }, log: this.survey.record() });
  }

  publish() {
    if (!this.ray) return;
    const s = this.survey, now = this.now = photoPrompt({ survey: s, plan: this.plan, camera: this.camera, dir: this.ray.dir, shots: s?.photos.length || 0, steadying: !!this.steady,
      busy: this.waiting ? Math.floor((performance.now() - this.waiting.since) / 1000) : null, problem: this.problem, aimed: this.plan?.mark === 'height' || !!(s && C.hitHorizontal(this.ray, s.floorY, 12)), slowFloor: performance.now() - this.started > 10000 });
    this.show(now, !!(s?.log.length || this.waiting || this.problem));
    const p = !this.waiting && this.plan?.stand ? this.plan : null;
    drawModel(this.canvas, { ...houseModel(s), heading: Math.atan2(this.ray.dir.x, -this.ray.dir.z), you: [this.camera.x, this.camera.z], light: p && { at: [p.stand.x, p.stand.z], aim: [p.aim.x, p.aim.z] } });
  }

  draw(m, aspect) {
    const { mesh, survey: s, plan: p } = this;
    mesh.begin(m, aspect);
    if (s) {
      const y = s.floorY;
      for (const r of s.rooms) {
        const top = y + (Number.isNaN(r.height) ? C.DEFAULT_HEIGHT : r.height), mine = r === s.active, color = mine ? r.outline() ? GREEN : WHITE : FAINT, k = mine ? LINE * 1.4 : LINE;
        for (const [a, b] of r.walls()) for (const h of [y, top]) mesh.line({ x: a.x, y: h, z: a.z }, { x: b.x, y: h, z: b.z }, k, color);
        for (const c of r.corners) {
          const loose = mine && (!c.next || !r.prev(c));
          mesh[loose ? 'dashed' : 'line']({ x: c.x, y, z: c.z }, { x: c.x, y: top, z: c.z }, k, loose ? AMBER : color);
          if (mine) ring(mesh, { x: c.x, y, z: c.z }, 0.05, LINE, loose ? AMBER : color);
        }
        for (const o of r.openings) if (o.mid) {
          const [lo, hi] = o.type === 'window' ? [y + 0.9, y + 2] : [y, y + 2.03], q = [[o.a, lo], [o.b, lo], [o.b, hi], [o.a, hi]].map(([c, h]) => ({ x: c.x, y: h, z: c.z }));
          q.forEach((a, i) => mesh.line(a, q[(i + 1) % 4], LINE, BLUE));
        }
      }
      if (p?.mark === 'next' && !this.waiting) {
        // The wall to follow starts at this line, and the dashes run to where the cross meets the floor.
        const c = s.active.corner(p.corner), at = C.hitHorizontal(this.ray, y, 12);
        mesh.line({ x: c.x, y, z: c.z }, { x: c.x, y: y + 2.4, z: c.z }, LINE * 3, LIGHT);
        if (at) { mesh.dashed({ x: c.x, y, z: c.z }, at, LINE, BLUE); ring(mesh, at, 0.05, LINE, BLUE); }
      }
      if (p?.stand && !this.waiting && !this.steady) this.light(p, y);
    }
    for (const [w, c] of [[0.0045, [0, 0, 0, 0.6]], [0.002, WHITE]]) { mesh.screenLine(-0.035, 0, 0.035, 0, w, c); mesh.screenLine(0, -0.035, 0, 0.035, w, c); }
    this.painter.paint(mesh);
  }

  /** A pool of light on the floor where to stand, and a beam from eye height to the place to point at. */
  light(p, y) {
    const { mesh } = this, at = { x: p.stand.x, y, z: p.stand.z }, away = flat(this.camera, at), here = away < NEAR;
    for (let i = 0; i < 16; i++) {
      const edge = (k, r, h) => ({ x: at.x + r * Math.cos(k * Math.PI / 8), y: h, z: at.z + r * Math.sin(k * Math.PI / 8) });
      mesh.quad([at, edge(i, 0.32, y), edge(i + 1, 0.32, y), at], [1, 0.9, 0.45, 0.45]);
      // The column would only be in the way once standing in it.
      if (!here) mesh.quad([edge(i, 0.32, y), edge(i + 1, 0.32, y), edge(i + 1, 0.1, y + 2.1), edge(i, 0.1, y + 2.1)], [1, 0.9, 0.45, 0.1]);
    }
    ring(mesh, at, 0.32, LINE * 1.5, LIGHT);
    // The ring to aim at faces the place to stand.
    const eye = here ? this.camera : { x: at.x, y: y + 1.4, z: at.z }, far = C.distance(eye, p.aim), dx = (p.aim.x - eye.x) / far, dy = (p.aim.y - eye.y) / far, dz = (p.aim.z - eye.z) / far, n = Math.hypot(dx, dz) || 1, r = far * 0.09;
    const side = { x: -dz / n, y: 0, z: dx / n }, up = { x: -dy * side.z, y: dx * side.z - dz * side.x, z: dy * side.x };
    const spot = i => { const a = r * Math.cos(i * Math.PI / 12), b = r * Math.sin(i * Math.PI / 12); return { x: p.aim.x + side.x * a + up.x * b, y: p.aim.y + up.y * b, z: p.aim.z + side.z * a + up.z * b }; };
    for (let i = 0; i < 24; i++) {
      mesh.line(spot(i), spot(i + 1), LINE * 1.6, LIGHT);
      if (!here && i % 6 === 0) mesh.line(eye, spot(i), LINE * 0.7, [1, 0.9, 0.45, 0.5]);
    }
  }
}

const count = s => s.rooms.reduce((n, r) => n + r.corners.length, 0);
function turnOver({ pixels, width, height }) {
  const row = width * 4, keep = pixels.slice();
  for (let y = 0; y < height; y++) pixels.set(keep.subarray((height - 1 - y) * row, (height - y) * row), y * row);
}
async function jpeg({ pixels, width, height }) {
  const c = new OffscreenCanvas(width, height);
  c.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(pixels.buffer), width, height), 0, 0);
  const bytes = new Uint8Array(await (await c.convertToBlob({ type: 'image/jpeg', quality: 0.88 })).arrayBuffer());
  let text = '';
  for (let i = 0; i < bytes.length; i += 32768) text += String.fromCharCode(...bytes.subarray(i, i + 32768));
  return btoa(text);
}

/** What drawModel needs to show every room. Works on a live survey. */
export function houseModel(s) {
  const corners = [], walls = [], fills = [];
  let height = C.DEFAULT_HEIGHT;
  for (const r of s?.rooms || []) {
    const first = corners.length, mine = r === s.active, outline = r.outline();
    if (mine && !Number.isNaN(r.height)) height = r.height;
    corners.push(...r.corners.map(c => [c.x, c.z]));
    for (const [a, b] of r.walls()) walls.push({ ends: [first + r.corners.indexOf(a), first + r.corners.indexOf(b)], state: outline ? 2 : 1, label: mine && outline ? C.feet(flat(a, b)) : '' });
    if (outline) fills.push({ corners: outline.map(c => [c.x, c.z]), color: r.floorColor || '#56616c' });
  }
  return { corners, walls, fills, height };
}

import * as C from './core.js';
import { drawModel } from './model.js';

const $ = id => document.getElementById(id);
const GREEN = [0.25, 0.9, 0.45, 1], AMBER = [1, 0.75, 0.2, 1], WHITE = [1, 1, 1, 0.95], FAINT = [1, 1, 1, 0.45], BLUE = [0.35, 0.7, 1, 1];
const RED_FILL = [1, 0.3, 0.25, 0.22], AMBER_FILL = [1, 0.75, 0.2, 0.18], SHADOW = [0, 0, 0, 0.6];
const LINE = 0.0035, SAVED = 'room-scan-last';

let scan = null, result = null, toastTimer;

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
    this.targetCorner = -1; this.carried = -1; this.aimed = -1; this.ceiling = false; this.measuring = false; this.from = null;
    this.features = new Set(session.enabledFeatures || []);
    this.program = buildProgram(gl); this.buffer = gl.createBuffer();
  }

  async begin() {
    const { session, gl } = this;
    this.layer = new XRWebGLLayer(session, gl);
    session.updateRenderState({ baseLayer: this.layer });
    this.space = await session.requestReferenceSpace('local');
    const viewer = await session.requestReferenceSpace('viewer');
    this.hits = await session.requestHitTestSource({ space: viewer });
    session.requestAnimationFrame((t, f) => this.frame(t, f));
  }

  frame(time, f) {
    this.session.requestAnimationFrame((t, g) => this.frame(t, g));
    this.frames++;
    const gl = this.gl, pose = f.getViewerPose(this.space);
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.layer.framebuffer);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    if (!pose || pose.emulatedPosition) {
      this.ray = this.target = null;
      this.actions.length = 0;
      if (this.frames % 6 === 0) this.publish('Lost track of the room. Move slowly, and point at edges or furniture in good light.');
      return;
    }
    const view = pose.views[0], cam = view.transform.matrix, port = this.layer.getViewport(view);
    this.camera = { x: cam[12], y: cam[13], z: cam[14] };
    this.ray = C.centerRay(view.projectionMatrix, cam);
    const m = C.multiply(view.projectionMatrix, view.transform.inverse.matrix);
    this.followAnchors(f);
    this.readFloor(f);
    if (this.frames % 10 === 0) this.readPlanes(f);
    const ray = this.ray, camera = this.camera;
    for (const { run, aim } of this.actions.splice(0)) {
      this.ray = aim.ray; this.camera = aim.camera;
      this.updateTarget();
      run(this, f);
    }
    this.ray = ray; this.camera = camera;
    this.updateTarget();
    if (this.frames % 5 === 0) this.room.observeView(this.camera, m, 6);
    if (time - this.lastDepth > 200) { this.lastDepth = time; this.readDepth(f, view); }
    gl.viewport(port.x, port.y, port.width, port.height);
    this.draw(m, port.width / port.height);
    if (this.frames % 6 === 0) this.publish(null);
    if (time - this.lastSave > 2000 && this.room.corners.length) { this.lastSave = time; save(this.result()); }
  }

  followAnchors(f) {
    const at = a => a.anchor && f.trackedAnchors?.has(a.anchor) ? f.getPose(a.anchor.anchorSpace, this.space)?.transform.position : null;
    const p = this.floorAnchor && at(this.floorAnchor);
    if (p) this.room.floorY = p.y;
    this.anchors.forEach((a, i) => { const q = at(a); if (q && i !== this.carried) this.room.refineCorner(i, q.x, q.z); });
  }

  /** Pins a point to the real room, so it stays put as tracking improves. Without anchor support it stays as marked. */
  pin(f, x, y, z) {
    const slot = { anchor: null, gone: false };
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
    if (matrix[5] > 0.95 && this.hit.y < this.camera.y - 0.6) this.floor.add(this.hit.y);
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

  updateTarget() {
    const r = this.room;
    this.target = null; this.snapped = false; this.targetCorner = -1;
    this.aimed = this.ray ? r.wallAt(this.ray) : -1;
    if (!this.ray || Number.isNaN(r.floorY)) return;
    const y = this.ceiling && r.heightKnown ? r.floorY + r.height : r.floorY, hit = C.hitHorizontal(this.ray, y, 12);
    if (!hit) return;
    let best = 0.2;
    r.corners.forEach((c, i) => { const d = Math.hypot(c[0] - hit.x, c[1] - hit.z); if (i !== this.carried && d < best) { best = d; this.targetCorner = i; } });
    const c = this.targetCorner >= 0 ? r.corners[this.targetCorner] : this.suggestions.find(s => Math.hypot(s[0] - hit.x, s[1] - hit.z) < 0.15);
    this.snapped = !!c;
    this.target = c ? { x: c[0], y, z: c[1] } : hit;
  }

  mark(f) {
    const t = this.target, r = this.room;
    if (!t) return toast(`Aim at the point where the walls meet the ${this.ceiling ? 'ceiling' : 'floor'}.`);
    if (this.measuring) {
      if (!this.from) { this.from = t; return; }
      const raw = C.distance(this.from, t);
      this.measuring = false; this.from = null;
      return askLength(raw);
    }
    if (this.carried >= 0) {
      const i = this.carried;
      r.moveCorner(i, t.x, t.z);
      this.drop(this.anchors[i]);
      this.anchors[i] = this.pin(f, t.x, r.floorY, t.z);
      this.carried = -1;
      return;
    }
    if (this.targetCorner === 0 && r.corners.length >= 3 && !r.closed) { const e = r.close(); return e && toast(e); }
    if (this.targetCorner >= 0) { this.carried = this.targetCorner; return; }
    const error = r.addCorner(t.x, t.z);
    if (error) return toast(error);
    if (!this.floorAnchor) this.floorAnchor = this.pin(f, t.x, r.floorY, t.z);
    this.anchors.push(this.pin(f, t.x, r.floorY, t.z));
  }

  setHeight() {
    const r = this.room;
    if (!r.corners.length) return toast('Mark a corner first.');
    const facing = Math.atan2(this.ray.dir.z, this.ray.dir.x);
    let best = null;
    for (const c of r.corners) {
      const h = C.heightAtVertical(this.ray, c[0], c[1], 0.3) - r.floorY, a = Math.atan2(c[1] - this.camera.z, c[0] - this.camera.x) - facing;
      const off = Math.abs(Math.atan2(Math.sin(a), Math.cos(a)));
      if (h > 1.8 && h < 6 && (!best || off < best.off)) best = { h, off };
    }
    if (!best) return toast('Aim at the ceiling directly above a corner you marked.');
    r.setHeight(best.h);
    toast(`Ceiling height ${C.feet(best.h * r.scale)}`);
  }

  confirm() {
    if (this.aimed < 0) return toast('Aim at a wall to confirm it.');
    const w = this.room.walls[this.aimed];
    w.confirmed = !w.confirmed;
  }

  undo() {
    if (this.measuring) { this.measuring = false; this.from = null; return; }
    if (this.carried >= 0) { this.carried = -1; return; }
    const wasClosed = this.room.closed;
    this.room.undo();
    if (!wasClosed) this.drop(this.anchors.pop());
    if (!this.room.corners.length) { this.drop(this.floorAnchor); this.floorAnchor = null; }
  }

  toggleAim() {
    if (!this.ceiling && !this.room.heightKnown) return toast('Set the ceiling height first, then you can mark corners up there.');
    this.ceiling = !this.ceiling;
  }

  startMeasure() {
    if (Number.isNaN(this.room.floorY)) return toast('Find the floor first.');
    this.measuring = true; this.from = null; this.carried = -1;
  }

  useFloor() {
    if (!this.hit) return toast('Nothing found there yet. Move slowly and try again.');
    this.floorChosen = true;
    this.room.floorY = this.hit.y;
  }

  finishMeasure(raw, real) {
    const r = this.room;
    if (r.scaleSet) { const e = r.recordCheck(raw, real); return toast(`Check: the model is ${Math.abs(e).toFixed(1)}% too ${e >= 0 ? 'long' : 'short'}.`); }
    toast(r.setScale(raw, real) || `Scale set. The scan was off by ${(Math.abs(raw / real - 1) * 100).toFixed(1)}% before this.`);
  }

  result() {
    return this.room.toResult({ version: 'web-0.1', date: new Date().toISOString(), depth: this.depthReads ? this.session.depthType || 'unspecified' : 'none',
      anchors: this.anchors.some(a => a.anchor), planes: this.features.has('plane-detection') });
  }

  draw(m, aspect) {
    const { mesh, room: r } = this, y = r.floorY;
    mesh.begin(m, aspect);
    r.walls.forEach((w, i) => {
      if (!w.confirmed) {
        for (let v = 0; v < w.rows; v++) for (let u = 0; u < w.cols; u++) {
          const kind = w.cell(u, v), fill = kind === 'unseen' ? RED_FILL : kind === 'oneAngle' ? AMBER_FILL : null;
          if (fill) mesh.quad([[u, v], [u + 1, v], [u + 1, v + 1], [u, v + 1]].map(([a, b]) => r.wallPoint(i, a / w.cols, b / w.rows)), fill);
        }
      }
      const solid = w.confirmed || w.ready(), color = w.confirmed ? GREEN : solid ? WHITE : AMBER, k = i === this.aimed ? LINE * 1.8 : LINE;
      const p = [[0, 0], [1, 0], [1, 1], [0, 1]].map(([a, b]) => r.wallPoint(i, a, b));
      p.forEach((a, j) => mesh[solid ? 'line' : 'dashed'](a, p[(j + 1) % 4], k, color));
    });
    if (!Number.isNaN(y)) {
      if (!r.closed) for (const [x, z] of this.suggestions) this.ring({ x, y, z }, 0.08, FAINT);
      r.corners.forEach(([x, z], i) => this.ring({ x, y, z }, 0.05, i === this.carried ? BLUE : WHITE));
    }
    const t = this.target;
    if (t) {
      this.ring(t, this.snapped ? 0.1 : 0.04, this.snapped ? GREEN : BLUE);
      const last = r.corners.at(-1);
      if (this.measuring && this.from) mesh.line(this.from, t, LINE, BLUE);
      else if (!r.closed && this.carried < 0 && last && !this.measuring) mesh.dashed({ x: last[0], y, z: last[1] }, { x: t.x, y, z: t.z }, LINE, BLUE);
      if (this.ceiling) mesh.dashed(t, { x: t.x, y, z: t.z }, LINE, BLUE);
    }
    // Drawn with the scene, so its center is exactly the point being measured.
    for (const [w, c] of [[0.0045, SHADOW], [0.002, WHITE]]) { mesh.screenLine(-0.035, 0, 0.035, 0, w, c); mesh.screenLine(0, -0.035, 0, 0.035, w, c); }
    const gl = this.gl;
    gl.useProgram(this.program);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.buffer);
    gl.bufferData(gl.ARRAY_BUFFER, mesh.data.subarray(0, mesh.size), gl.STREAM_DRAW);
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 4, gl.FLOAT, false, 32, 0);
    gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 4, gl.FLOAT, false, 32, 16);
    gl.drawArrays(gl.TRIANGLES, 0, mesh.vertexCount);
  }

  ring(c, radius, color) {
    const at = i => ({ x: c.x + radius * Math.cos(i * Math.PI / 8), y: c.y, z: c.z + radius * Math.sin(i * Math.PI / 8) });
    for (let i = 0; i < 16; i++) this.mesh.line(at(i), at(i + 1), LINE, color);
  }

  publish(problem) {
    const r = this.room, w = this.aimed, lines = [];
    $('step').textContent = problem || (this.measuring ? (this.from ? 'Mark the other end.' : 'Mark one end at floor level, such as the bottom of a door frame.')
      : this.carried >= 0 ? `Aim at the right spot for corner ${this.carried + 1}, then drop it.` : r.nextStep(this.camera));
    if (this.measuring && this.from && this.target) lines.push(C.feet(C.distance(this.from, this.target) * r.scale));
    else if (w >= 0) lines.push(`Wall ${w + 1}: ${C.feet(r.length(w))}, ${Math.round(r.walls[w].resolved() * 100)}% covered`);
    if (r.closed && !this.measuring) lines.push(`Floor: ${Math.round(r.floorArea() * 10.7639)} sq ft`);
    $('detail').textContent = problem ? '' : lines.join('\n');
    const atFirst = this.targetCorner === 0 && r.corners.length >= 3 && !r.closed, atCorner = this.targetCorner >= 0;
    $('mark').textContent = this.measuring ? 'Mark end' : this.carried >= 0 ? 'Drop corner' : atFirst ? 'Close room' : atCorner ? 'Move corner' : 'Mark corner';
    $('mark').disabled = !!problem || !this.target || (r.closed && !this.measuring && this.carried < 0 && !atCorner);
    $('height').textContent = r.heightKnown ? 'Redo height' : 'Set height';
    $('confirm').textContent = w >= 0 && r.walls[w].confirmed ? 'Unconfirm' : 'Confirm wall';
    $('confirm').disabled = w < 0;
    $('aim').textContent = this.ceiling ? 'Aim: ceiling' : 'Aim: floor';
    $('floorRow').hidden = !(Number.isNaN(r.floorY) && performance.now() - this.started > 10000);
    drawModel($('live'), { corners: r.corners, height: r.heightOrDefault, heading: this.ray ? Math.atan2(this.ray.dir.x, -this.ray.dir.z) : 0,
      walls: r.walls.map((k, i) => ({ state: k.confirmed ? 2 : k.ready() ? 1 : 0, label: C.feet(r.length(i)) })) });
  }
}

function buildProgram(gl) {
  const p = gl.createProgram();
  for (const [type, source] of [
    [gl.VERTEX_SHADER, '#version 300 es\nlayout(location=0) in vec4 p; layout(location=1) in vec4 c; out vec4 v; void main(){ v=vec4(c.rgb*c.a,c.a); gl_Position=vec4(p.xy,0.0,p.w); }'],
    [gl.FRAGMENT_SHADER, '#version 300 es\nprecision mediump float; in vec4 v; out vec4 c; void main(){ c=v; }']]) {
    const s = gl.createShader(type);
    gl.shaderSource(s, source); gl.compileShader(s); gl.attachShader(p, s);
  }
  gl.linkProgram(p);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error('The overlay could not start on this phone.');
  return p;
}

let pendingRaw = 0;
function askLength(raw) {
  pendingRaw = raw;
  $('real').value = ''; $('problem').textContent = '';
  $('dialog').hidden = false; $('controls').hidden = true;
  $('real').focus();
}
function closeDialog() { $('real').blur(); $('dialog').hidden = true; $('controls').hidden = false; }

function save(r) { try { localStorage.setItem(SAVED, JSON.stringify(r)); } catch { /* Private browsing: the result is still shown at the end. */ } }
function load() { try { return JSON.parse(localStorage.getItem(SAVED)); } catch { return null; } }

function show(id) { for (const k of ['home', 'result', 'overlay']) $(k).hidden = k !== id; }

function showResult(r) {
  result = r;
  show('result');
  const cell = (tr, text) => { tr.insertCell().textContent = text; };
  $('walls').replaceChildren(...r.walls.map(w => {
    const tr = document.createElement('tr');
    cell(tr, w.wall); cell(tr, C.feet(w.length)); cell(tr, w.confirmed ? 'Yes' : 'No');
    cell(tr, `${Math.round((w.measured + w.seenOnly + w.blocked + w.beyond) * 100)}%`);
    return tr;
  }));
  $('summary').textContent = [
    r.floorArea === null ? 'The room was not closed.' : `Floor area ${Math.round(r.floorArea * 10.7639)} sq ft.`,
    r.heightSet ? `Ceiling ${C.feet(r.height)}.` : 'Ceiling height not set.',
    r.scaleSet ? 'Scale set from your measurement.' : 'Scale not set, so sizes are the phone’s own estimate.',
    r.checkErrorPercent === null ? '' : `Second measurement: ${Math.abs(r.checkErrorPercent).toFixed(1)}% too ${r.checkErrorPercent >= 0 ? 'long' : 'short'}.`,
  ].filter(Boolean).join(' ');
  $('shared').textContent = '';
  $('share').disabled = !navigator.share;
  drawModel($('final'), { corners: r.corners, height: r.height ?? C.DEFAULT_HEIGHT,
    walls: r.walls.map(w => ({ state: w.confirmed ? 2 : 1, label: C.feet(w.length) })) });
}

async function start() {
  $('start').disabled = true;
  $('support').textContent = '';
  let session;
  try {
    session = await navigator.xr.requestSession('immersive-ar', {
      requiredFeatures: ['hit-test', 'dom-overlay'], optionalFeatures: ['local', 'anchors', 'depth-sensing', 'plane-detection'],
      domOverlay: { root: $('overlay') },
      depthSensing: { usagePreference: ['cpu-optimized'], dataFormatPreference: ['luminance-alpha', 'unsigned-short', 'float32'], depthTypeRequest: ['raw', 'smooth'] },
    });
    const gl = $('gl').getContext('webgl2', { xrCompatible: true, alpha: true, antialias: true });
    if (!gl) throw new Error('This browser has no WebGL 2.');
    await gl.makeXRCompatible();
    show('overlay');
    closeDialog();
    scan = new Scan(session, gl);
    session.addEventListener('end', () => {
      const s = scan;
      scan = null;
      $('start').disabled = false;
      if (s?.room.corners.length) { const r = s.result(); save(r); showResult(r); } else show('home');
    });
    await scan.begin();
  } catch (e) {
    if (session) await session.end().catch(() => {});
    show('home');
    $('start').disabled = false;
    $('support').textContent = e.name === 'NotAllowedError' ? 'Chrome was not allowed to use AR. Allow the camera and AR for this site, then try again.'
      : `AR could not start: ${e.message}`;
  }
}

// Tapping nudges the phone, so an action uses the aim from the moment the finger landed.
let aimAtTouch = null;
const aimNow = () => scan?.ray ? { ray: scan.ray, camera: scan.camera } : null;
$('controls').addEventListener('pointerdown', () => { aimAtTouch = aimNow(); });
const act = run => () => {
  const aim = aimAtTouch || aimNow();
  aimAtTouch = null;
  if (aim) scan?.actions.push({ run, aim });
};
$('mark').onclick = act((s, f) => s.mark(f));
$('height').onclick = act(s => s.setHeight());
$('confirm').onclick = act(s => s.confirm());
$('measure').onclick = act(s => s.startMeasure());
$('aim').onclick = act(s => s.toggleAim());
$('undo').onclick = act(s => s.undo());
$('floor').onclick = act(s => s.useFloor());
$('finish').onclick = () => scan?.session.end();
$('cancel').onclick = closeDialog;
$('dialog').onsubmit = e => {
  e.preventDefault();
  const real = C.parseLength($('real').value);
  if (!(real > 0)) { $('problem').textContent = 'Include a unit, such as 80 in or 3.2 m.'; return; }
  scan?.finishMeasure(pendingRaw, real);
  closeDialog();
};
$('start').onclick = start;
$('again').onclick = () => { show('home'); refreshLast(); };
$('last').onclick = () => showResult(load());
$('copy').onclick = async () => {
  try { await navigator.clipboard.writeText(JSON.stringify(result, null, 1)); $('shared').textContent = 'Copied.'; } catch { $('shared').textContent = 'Copying was blocked. Use Share instead.'; }
};
$('share').onclick = () => navigator.share({ title: 'Room scan', text: JSON.stringify(result, null, 1) }).catch(e => { if (e.name !== 'AbortError') $('shared').textContent = 'Sharing was blocked. Use Copy instead.'; });

function refreshLast() { $('last').hidden = !load(); }
refreshLast();
const ok = await navigator.xr?.isSessionSupported('immersive-ar').catch(() => false);
$('start').disabled = !ok;
$('start').textContent = ok ? 'Start scanning' : 'Not available here';
if (!ok) $('support').textContent = 'Open this page in Chrome on an Android phone that supports AR.';

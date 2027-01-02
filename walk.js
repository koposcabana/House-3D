// Walkthrough: the person just walks. Pictures are taken on their own whenever the view is steady and new, Claude reads
// them in the background, and the parts of the house appear and get corrected along the way.
import * as C from './core.js?v=53';
import { inPicture } from './survey.js?v=53';
import { FLOOR, CEILING } from './corner.js?v=53';
import { moveBy, movePhoto, about, part, between, agree, leapt } from './drift.js?v=53';
import { PhotoScan } from './photo.js?v=53';

const flat = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);
export const BATCH = 40, AT_ONCE = 4;
/** A turn on the spot is one picture for each of these parts of a circle. */
export const PARTS = 9;
/** Whether a view shows something that the views so far do not. A place is looked at again once, later on, because a second angle corrects the first. */
export function fresh(view, views, now) {
  const alike = views.filter(k => flat(k.eye, view.eye) < 0.8 && k.dir.x * view.dir.x + k.dir.y * view.dir.y + k.dir.z * view.dir.z > Math.cos(24 * Math.PI / 180));
  return !alike.length || alike.length < 2 && now - alike[0].at > 15000;
}

export class Walk extends PhotoScan {
  constructor(session, gl, tools) { super(session, gl, tools); this.blank = 0; this.taken = []; this.paused = false; this.limit = BATCH; this.quietFor = 0; this.next = false; this.ending = false; this.lastShot = -9999;
    // path is how far the phone has gone, where turning counts too. good is the path up to which the model is known to fit.
    this.path = 0; this.good = 0; this.unsure = null; this.held = []; this.trips = []; this.lastGlance = 0; this.pins = []; this.lastPins = 0; this.fixed = []; this.gone = false; this.track = []; this.signs = []; this.spin = null; this.leap = null; this.tip = null; this.lately = []; this.glimpses = []; this.off = null; this.probe = null; this.query = null; this.slip = null; this.reviewing = false; this.atDone = null; }
  async begin() { await super.begin(); this.space.addEventListener?.('reset', () => this.doubt('The phone lost its place.')); }
  frame(time, f) { this.xrFrame = f; if (this.lostAt != null && time - this.lostAt > 400) this.gone = true; super.frame(time, f); }
  /** From here on nothing is added to the model until a picture shows that it still fits, or how far it is off. */
  doubt(why, jump = true) {
    if (this.reviewing) { this.moved = why; return; }
    if (jump && this.spin?.parts.size) { this.held.push(...this.spin.items); this.startSpin(); this.toast('The view jumped, so the turn starts over.'); }
    this.signs.push([why, Math.round(this.path * 10) / 10]);
    if (!this.survey || this.survey.active.corners.length + this.survey.rooms.length < 3 || this.unsure) { if (this.unsure) this.unsure.lone = 0; if (this.unsure && jump) { this.unsure.jump = this.path; this.path += 0.001; } return; }
    this.unsure = { why, jump: jump ? this.path : null, from: this.path, moves: [], tries: 0, stuck: false };
    if (jump) this.path += 0.001; // What comes next is after the jump, also when the phone stands still.
    navigator.vibrate?.([60, 60, 60]);
  }
  /** Turning on the spot shows a whole room at once, which says better than one or two corners where the phone is. */
  startSpin() { this.path += 0.02; this.spin = { path: this.path - 0.01, eye: null, parts: new Set(), items: [], last: false }; this.lately = []; this.glimpses = []; this.trips = []; this.limit = Math.max(this.limit, this.sent + PARTS); this.problem = null; }
  /** Which part of the circle this is, counted from where the turn began, or null when it has its picture already. */
  partOf(dir) { const way = Math.atan2(dir.x, -dir.z), s = this.spin, k = Math.round((way - (s.from ?? way)) / (2 * Math.PI / PARTS)); return s.parts.has((k + 2 * PARTS) % PARTS) ? null : { way, k: (k + 2 * PARTS) % PARTS }; }
  endSpin() {
    const { spin, survey } = this, { items } = spin; this.spin = null;
    // The pictures of the turn wait with the others, and come in once it is known where they belong.
    this.held.push(...items);
    const { state, move, sure, count } = survey.checkTurn(items.flatMap(k => k.seen), spin.eye || this.camera);
    if (sure && state === 'off') { this.fix(move, spin.path); this.release(); }
    else if (sure && state === 'good') { this.settled(); this.release(false); this.toast('In step: the lines are where they should be.'); }
    else if (this.unsure || survey.active.corners.length > 2) {
      if (!this.unsure) this.doubt('The turn did not match the lines.', false);
      if (this.unsure) { this.unsure.lone = 0; this.unsure.stuck = true; } else this.release();
      this.toast(count ? 'I found only some of the corners. Line up the room by hand.' : 'I did not find the corners of this room. Line up the room by hand.');
    } else this.release();
  }
  /** The corners seen on the last few meters, but none from before a jump. */
  recent(list, path, most) { const from = this.unsure?.jump ?? -1; return list.filter(k => k.path > from && Math.abs(path - k.path) < most); }
  settled() { this.slip = null; this.good = this.path; this.unsure = null; this.trips = []; this.leap = null; }
  /** Nothing known was in view for a while, so nothing says that the model is off. The pictures come in rather than being lost, and a later check can still move them. */
  trust() { const { good, unsure } = this; this.settled(); this.good = good; this.leap = unsure.jump; this.release(false); }
  /** Moves what was seen up to each point of the walk. how gets a path and returns a move or null. */
  bend(how) {
    this.survey.correct(e => how(e.path ?? 0));
    for (const k of [...this.held, ...this.reading]) { const m = how(k.path); if (m) k.shot.photo = movePhoto(m, k.shot.photo); }
    for (const k of this.taken) { const m = how(k.path); if (m) { const p = { x: k.eye.x + k.dir.x, z: k.eye.z + k.dir.z }, a = moveBy(m, k.eye), b = moveBy(m, p); k.eye = a; k.dir = { x: b.x - a.x, y: k.dir.y, z: b.z - a.z }; } }
    for (const list of [this.lately, this.glimpses]) list.forEach((k, i) => { const m = how(k.path); if (m) list[i] = { ...moveBy(m, k), eye: moveBy(m, k.eye), leftWay: k.leftWay == null ? null : k.leftWay + m.turn, rightWay: k.rightWay == null ? null : k.rightWay + m.turn }; });
    this.redone = []; this.replan();
  }
  /** The phone is off by a move. What it says now counts, so everything before moves to fit. What was seen while it went wrong moves by a share. */
  fix(move, path) {
    const u = this.unsure, start = this.good, jump = u?.jump ?? this.leap, end = Math.max(path, start + 0.01), share = p => jump != null ? p <= jump ? 1 : 0 : 1 - Math.min(1, Math.max(0, (p - start) / (end - start)));
    const between = jump != null ? 0 : this.survey.log.filter(e => e.photo && e.path > start).length, inches = Math.round(Math.hypot(move.dx, move.dz) * 39.37), degrees = Math.round(Math.abs(move.turn) * 180 / Math.PI);
    this.bend(p => { const s = share(p); return s > 0 ? part(move, s) : null; });
    this.fixed.push({ inches, degrees, pictures: between }); this.settled(); this.good = path;
    for (const k of this.pins) k.base = null; // Where they are now is right.
    this.toast(`Back in step. I was off by ${inches} inch${inches === 1 ? '' : 'es'} and ${degrees}°.${between ? ` Corrected ${between} picture${between === 1 ? '' : 's'}.` : ''}`);
    navigator.vibrate?.(60);
  }
  /** Watches for signs that the phone lost its place: a jump, a gap in tracking, or corners that are not where they should be. */
  sense(view, aspect, time, was) {
    const moved = C.distance(this.camera, was.eye), turned = Math.acos(Math.min(1, this.ray.dir.x * was.dir.x + this.ray.dir.y * was.dir.y + this.ray.dir.z * was.dir.z));
    const now = { time, eye: { ...this.camera }, dir: this.ray.dir };
    if (leapt(this.track, now)) { this.track = []; this.doubt('The view jumped.'); }
    else { this.path += moved + turned * 0.3; if (this.gone) this.doubt('The phone lost its place for a moment.'); }
    this.track = [...this.track.filter((k, i, all) => time - k.time < 350 || i === all.length - 1), now]; this.gone = false;
    this.follow(time);
    if (this.busy || !this.eye.idle || time - this.lastGlance < 700 || time - this.lastShot < 300 || this.quietFor < 2) return;
    if (this.spin) return;
    this.lastGlance = time;
    const photo = { camera: { ...this.camera }, matrix: view.transform.matrix.slice(), projection: view.projectionMatrix.slice() }, path = this.path, space = this.space, survey = this.survey;
    this.eye.look(view, aspect, FLOOR, this.ray.dir.y, spots => {
      if (space !== this.space || survey !== this.survey || this.busy) return;
      const { state, move, seen } = survey.glance(photo, spots, this.recent(this.glimpses, path, 3));
      this.glimpses = [...this.recent(this.glimpses, path, 3), ...seen.map(k => ({ ...k, path }))].slice(-12);
      if (state === 'good' && !this.unsure) { this.good = Math.max(this.good, path); this.trips = []; }
      if (state !== 'off') return;
      this.trips = [...this.trips.filter(k => time - k.time < 6000 && agree(k.move, move, photo.camera)), { move, time }];
      if (this.trips.length > 2) this.doubt('The corners no longer line up.', false);
    });
  }
  /** Anchors are places the phone keeps track of by itself. When it corrects its own map they move, and the pictures taken beside them move along. */
  follow(time) {
    const f = this.xrFrame;
    if (time - this.lastPins < 500 || this.busy) return;
    this.lastPins = time;
    for (const k of this.pins) { const m = k.anchor && f.trackedAnchors?.has(k.anchor) ? f.getPose(k.anchor.anchorSpace, this.space)?.transform.matrix : null; k.now = m && Array.from(m); if (m && (k.space !== this.space || !k.base)) { k.base = k.now; k.space = this.space; } }
    const live = this.pins.filter(k => k.now), moves = live.map(k => between(k.base, k.now)), big = moves.some(m => Math.hypot(m.dx, m.dz) > 0.05 || Math.abs(m.turn) > 0.012);
    // Twice in a row the same, so it is not still moving.
    const same = this.pinned && this.pinned.length === moves.length && moves.every((m, i) => Math.hypot(m.dx - this.pinned[i].dx, m.dz - this.pinned[i].dz) < 0.01);
    this.pinned = moves;
    if (!big || !same) return;
    const nearest = p => live.reduce((a, b, i) => Math.abs(b.path - p) < Math.abs(live[a].path - p) ? i : a, 0), last = this.unsure?.jump ?? this.path;
    // What was seen after the correction is already right.
    this.bend(p => p <= last ? moves[nearest(p)] : null);
    for (const k of live) k.base = k.now;
    this.pinned = null;
    this.save(this.result());
  }
  pin(path) {
    const f = this.xrFrame;
    if (!f?.createAnchor || this.pins.some(k => flat(k.at, this.camera) < 1.5) || this.pins.length > 40) return;
    const k = { anchor: null, at: { ...this.camera }, path, space: this.space, base: null }; this.pins.push(k);
    f.createAnchor(new XRRigidTransform({ x: this.camera.x, y: this.survey.floorY, z: this.camera.z }), this.space).then(a => { k.anchor = a; }, () => { this.pins = this.pins.filter(p => p !== k); });
  }
  /** The person moved the room by hand, which says where the phone really is. What was seen since the last good check moves by a share. */
  noteTurn(from) {
    const to = this.space;
    if (from === to) return;
    const m = this.xrFrame.getPose(from, to)?.transform.matrix, before = this.survey.log, start = this.good, end = Math.max(this.path, start + 0.01), jump = this.unsure?.jump;
    if (m) { const move = between([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1], m); this.bend(p => { const s = jump != null ? p > jump ? 1 : 0 : Math.min(1, Math.max(0, (p - start) / (end - start))); return s > 0 ? part(about(move, this.camera), s) : null; }); }
    const after = this.survey.log;
    this.note({ undo: () => { this.space = from; this.survey.restore(before); }, redo: () => { this.space = to; this.survey.restore(after); } });
    this.settled(); this.release();
  }
  /** Shows all the time whether the model still fits what the phone sees. */
  publish() {
    super.publish();
    const n = this.survey?.rooms.reduce((s, r) => s + r.corners.length, 0) || 0, far = this.path - this.good, state = this.unsure ? 'off' : far > 14 || this.slip ? 'due' : 'ok';
    this.stepTag.hidden = n < 3; this.stepTag.dataset.state = state;
    const text = { off: 'Finding my place', due: this.slip ? 'Lines may be off' : 'Check due: look back', ok: 'In step' }[state]; if (this.stepTag.textContent !== text) this.stepTag.textContent = text;
  }
  busyReading() { return false; }
  /** Adds the pictures that were waiting, oldest first. */
  release(all = true) { for (const k of this.held.splice(0)) if (all || !k.off) this.add(k); this.replan(); this.save(this.result()); }
  add({ shot, answer: { seen, spots }, newRoom, path }, redo) { this.survey.apply({ photo: shot.photo, seen, spots, live: true, newRoom, path, wanted: 'walk', ...(redo ? { redo } : {}) }); }
  decidePath() { for (const e of this.survey.log) e.path ??= this.path; }

  begun(y) { super.begun(y); this.survey.live = true; this.replan(); }
  /** What to look at next is only advice here, so nothing waits for it. */
  replan() { super.replan(); if (this.plan.mark && !this.plan.begin) this.plan = { ...this.plan, mark: null }; this.plan = { ...this.plan, stand: null }; }
  /** Whether the person is changing something by hand. The room holds still meanwhile. */
  get busy() { return !!(this.flooring || this.aligning || this.off || this.query || this.reviewing || this.marking || this.grab || this.moves.length || this.picked || this.choosing || this.tracing || this.lining || this.moving || this.sizing); }
  /** How many pictures this room has while it is still open and was not drawn. */
  get open() { const r = this.survey?.active; return !r || r.drawing || r.outline() ? 0 : this.survey.photos.filter(k => k.room === r.id).length; }
  /** What the prompt shows about the walk. */
  get walk() {
    const p = this.plan;
    return { off: this.off, turnable: !!this.survey?.lies() && !(this.survey.active.outline() && this.survey.active.corners.every(c => !c.est)), bare: !!this.survey && !this.survey.active.drawing && this.survey.active.corners.length < 3, query: this.query, probing: !!this.probe, dashed: this.dashed, paused: this.paused, sent: this.sent, dollars: this.claude.cost, reading: this.reading.length, full: this.sent >= this.limit, behind: this.reading.length >= AT_ONCE, ending: this.ending, unsure: this.unsure?.why, stuck: !!this.unsure?.stuck, spin: this.spin && { done: this.spin.parts.size, of: PARTS, last: this.spin.last }, done: p?.kind === 'done', rooms: this.survey?.rooms.length || 0,
      hint: this.half?.auto ? 'I see the corner at the blue line, but not where it meets the floor. Show me the floor line on both sides of it, or take two steps to the side and look again.' : this.half ? 'Take a few steps to the side, then tap the same corner again. The blue upright line is my guess of where it is.' : this.unturned ? this.survey.lies().corner.guessed ? 'Look up at the ceiling above your green corner, with both walls in view, so I can turn your drawing the right way.' : 'Look at your green corner again with both of its walls in view, so I can turn your drawing the right way.' : this.path - this.good > 14 && this.survey?.rooms.length + this.survey?.active.corners.length > 3 ? 'Look back at two corners you already have, or tap Something is off, so I can check that I am still in step.' : this.slip ? 'The windows and doors here are not where I drew them. Point at them and tap Something is off.' : this.survey?.active.fitted && this.survey.active.hunch.length ? `${this.survey.active.hunch.length} corner${this.survey.active.hunch.length > 1 ? 's are' : ' is'} still missing. Follow a dashed wall to its end and show me the corner there, or tap it. A door on a wall helps too.` : this.survey?.active.outline() && Number.isNaN(this.survey.active.height) ? 'I have not seen the ceiling yet, so its dashed line is a guess. Look up at a corner of the room, or set it with the round button with two arrows.' : this.dashed ? 'If the dashed lines are right, tap the button that says so. If not, look at those corners, or tap one where it really is.' : p?.guess ? 'The dashed corner is only my guess. Look at it, or tap it, so I know where it really is.' : this.open > 11 ? 'I cannot close this room yet. Tap Pause, then Draw this room, and I fit the corners to your drawing.' : p?.kind === 'corner' && p.corner ? 'Next, look along the wall from the yellow line. If I miss a corner, tap it.' : p?.kind === 'ceiling' ? 'Tilt up to where the walls meet the ceiling.' : p?.kind === 'wall' ? 'I have not seen all the walls of this room yet.' : p?.kind === 'door' ? 'This room is done. Walk on to the next one.' : p?.kind === 'done' ? 'Every room I know about is mapped.' : 'Look at where the walls meet the floor.' };
  }

  /** Whether pictures came after the first corner of the drawing, and none showed yet how its walls run. */
  get unturned() { const f = this.survey?.lies(); return !!f?.corner && !f.sure && this.survey.photos.some(k => k.room === this.survey.active.id) && !this.reading.length; }
  /** A corner that waits for a second tap. After a while, or from far away, the person has moved on, so it no longer shows. */
  get half() {
    // Each has its own 40 seconds, also when another one shows in between or the places shift a little.
    const now = performance.now(), since = this.halfSince ||= new Map(), id = k => `${this.survey.active.id} ${k.shot} ${k.way.toFixed(4)}`;
    for (const k of this.survey?.halves || []) { if (!since.has(id(k))) since.set(id(k), now); if (now - since.get(id(k)) < 40000 && Math.hypot(k.eye.x - this.camera.x, k.eye.z - this.camera.z) < 4) return k; }
    return null;
  }
  /** Whether dashed lines are shown that the person can agree with. */
  get dashed() { const s = this.survey, r = s?.active; return !!r && (r.outline() ? r.bridged || r.corners.some(c => c.est) : !!s.idea(r)); }
  /** Compares one view that the person says is wrong with the lines, and sets right what is off. */
  judge(item, { state, move }) {
    const s = this.survey, { shot: { photo }, answer: { seen }, path } = item; this.probe = null;
    if (state === 'off') { this.fix(move, path); this.release(); this.add(item); return; }
    const slip = s.slipped(photo, seen);
    if (state === 'unknown' && slip) { this.query = { ...slip, item, inches: Math.round(Math.abs(slip.by) * 39.37) }; navigator.vibrate?.(60); return; }
    this.redraw(item, state);
  }
  /** Lets this one picture say where the windows, doors and corners in it are. */
  redraw(item, state = 'unknown') {
    const s = this.survey, spots = () => s.active.openings.filter(o => o.mid).map(o => ({ type: o.type, a: o.a, b: o.b })), corners = () => s.active.corners.map(c => ({ id: c.id, x: c.x, z: c.z })), was = spots(), had = corners();
    if (this.unsure) { this.settled(); this.release(false); } else if (state === 'good') this.settled();
    this.slip = null; this.add(item, true);
    const now = spots(), moved = now.filter(o => !was.some(k => k.type === o.type && flat(k.a, o.a) < 0.04 && flat(k.b, o.b) < 0.04)).length, gone = Math.max(0, was.length - now.length), turned = corners().filter(c => { const k = had.find(k => k.id === c.id); return !k || flat(k, c) > 0.03; }).length;
    const say = [moved && `${moved} window${moved > 1 ? 's or doors' : ' or door'}`, turned && `${turned} corner${turned > 1 ? 's' : ''}`].filter(Boolean).join(' and ');
    if (say || gone) this.toast(`${say ? `Redrew ${say} from this view.` : ''}${gone ? ` Took away ${gone} that ${gone > 1 ? 'are' : 'is'} not there.` : ''} Undo takes it back.`.trim());
    else this.off = 'same';
  }
  /** Done, or Finish early: what was on the screen is what the result shows, also when the last pictures would open the room again. */
  wrapUp() {
    const s = this.survey, whole = () => s.rooms.filter(r => r.outline() || s.idea(r)).length, before = this.atDone || { log: s.log.slice(), whole: whole() };
    this.atDone = null; this.ending = false;
    if (!this.spin) { this.unsure = this.held.length ? null : this.unsure; this.release(false); }
    if (whole() < before.whole) {
      s.restore(before.log);
      for (let n = this.history.filter(h => h.log).length - s.log.length; n > 0; n--) this.history.splice(this.history.findLastIndex(h => h.log), 1);
      this.replan(); this.save(this.result());
    }
    this.finished();
  }

  guess(view, aspect, time) {
    super.guess(view, aspect, time);
    this.watch(view, aspect, time);
  }
  /** While walking, a tap says: there is a corner here. The next picture asks Claude about that place. */
  pointOut(at) {
    if (this.paused || this.ending || this.problem || this.spin || !this.survey || !this.ray) return false;
    if (this.tip?.item) { this.toast('Claude is still looking at the last corner you tapped.'); return true; }
    const d = C.direction(this.lens.matrix, this.lens.projection, ...at), far = 2.5;
    this.tip = { at: { x: this.camera.x + d.x * far, y: this.camera.y + d.y * far, z: this.camera.z + d.z * far }, tap: at, time: performance.now(), item: null };
    this.limit = Math.max(this.limit, this.sent + 1);
    this.toast('Looking for a corner there. Hold still for a moment.'); navigator.vibrate?.(20);
    return true;
  }
  /** Tells the person what came of a tap. */
  told(said, rough) {
    this.toast({ placed: 'Corner placed.', known: 'I already have that corner.', again: `${rough ? 'I cannot make it out, so I go by your tap.' : 'I see it.'} Tap the same corner again from a few steps to the side, and I know how far away it is.` }[said] || 'I could not place that corner. Tap it again from another spot.');
    navigator.vibrate?.(said === 'placed' ? [40, 60, 40] : 30);
  }
  /** Takes a picture when the phone is calm and sees something new. */
  watch(view, aspect, time) {
    const { dir } = this.ray, was = this.was; this.was = { dir, eye: { ...this.camera }, time };
    if (!was) return;
    const gap = Math.max(1, time - was.time), turned = Math.acos(Math.min(1, dir.x * was.dir.x + dir.y * was.dir.y + dir.z * was.dir.z)) * 180 / Math.PI / gap * 1000, speed = C.distance(this.camera, was.eye) / gap * 1000;
    this.sense(view, aspect, time, was);
    this.quietFor = turned < 25 && speed < 0.8 ? this.quietFor + 1 : 0;
    // The first answer shows whether the camera picture arrives upside down, so nothing else goes out before it.
    const atOnce = this.spin ? PARTS : this.taken.some(k => k.answered) ? AT_ONCE : 1;
    const tip = this.tip && !this.tip.item && this.tip, probe = this.probe && !this.probe.item && this.probe, asked = tip || probe;
    if (tip && time - tip.time > 5000) { this.tip = null; this.toast('Hold the phone still after you tap a corner. Tap it again.'); return; }
    if (this.paused && !probe || this.ending || this.problem || this.busy || this.sent >= this.limit || this.reading.length >= atOnce + (asked ? 1 : 0) || this.eye.status === 'ready' && !this.eye.idle && time - this.lastShot < 4000 || this.quietFor < (asked ? 2 : 4) || time - this.lastShot < (asked ? 300 : 900) || dir.y < -0.9 || dir.y > (this.spin ? 0.35 : 0.6) || this.spin?.last) return;
    const look = { eye: { ...this.camera }, dir: { ...dir }, at: time, path: this.path };
    // To find its place again it may look at the same things once more, but standing still costs nothing.
    const part = this.spin && this.partOf(dir);
    if (this.spin ? !part : !asked && !this.next && !fresh(look, this.unsure ? this.taken.filter(k => k.path >= this.unsure.from) : this.taken, time)) return;
    const shot = this.eye.capture(view, aspect);
    // The camera picture can take a moment to arrive at the start.
    if (!shot) { if (++this.blank > 60) this.problem = { message: 'This phone is not sharing its camera picture, so Walkthrough cannot work. Finish, then choose Trace.', fix: 'camera' }; return; }
    const spots = new Promise(done => {
      if (!this.eye.idle) return done({});
      this.eye.look(view, aspect, [FLOOR, CEILING], dir.y, ([floor, ceiling]) => done({ floor, ceiling }));
      setTimeout(() => done({}), 5000);
    });
    this.lastShot = time; this.taken.push(look);
    const photo = { camera: look.eye, matrix: view.transform.matrix.slice(), projection: view.projectionMatrix.slice(), view: view.transform.inverse.matrix.slice() }, item = { look, newRoom: this.next, path: this.path, spin: this.spin, part: part?.k };
    // The phone moved a little since the tap.
    if (tip) { const q = inPicture(photo, tip.at); if (q && q.x > 0 && q.x < 1 && q.y > 0 && q.y < 1) { item.tap = q; tip.item = item; } else { this.tip = null; this.toast('The corner went out of view. Tap it again.'); } }
    if (probe) { item.probe = true; probe.item = item; }
    if (part) { this.spin.from ??= part.way; this.spin.eye ||= { ...this.camera }; this.spin.parts.add(part.k); if (this.spin.parts.size === PARTS) this.spin.last = true; }
    this.next = false; this.pin(this.path); if (this.unsure && !this.spin && ++this.unsure.tries > 8) this.unsure.stuck = true;
    this.sendAlong({ ...shot, photo, spots, flip: this.eye.flip }, item);
  }
  async sendAlong(shot, item) {
    Object.assign(item, { shot, stop: new AbortController() });
    this.sent++; this.reading.push(item);
    try { item.answer = await this.ask(shot, { known: this.survey.known(shot.photo), tap: item.tap }, item.stop); if (item.tap) { const c = item.answer.seen.corner; item.answer.seen.told = c ? { floor: c.floor, ceiling: c.ceiling, line: c.line || item.tap, right_side: c.right_side } : { line: item.tap, rough: true }; } item.look.answered = true; }
    catch (e) {
      if (item.stop.signal.aborted) return;
      // The view counts as not seen, so it is taken again when the person looks there.
      this.reading = this.reading.filter(k => k !== item); this.taken = this.taken.filter(k => k !== item.look); if (this.tip?.item === item) this.tip = null; if (this.probe?.item === item) this.probe = null; if (item.spin) { item.spin.parts.delete(item.part); item.spin.last = false; }
      if (item.newRoom) { const after = this.reading.find(k => k.look.at > item.look.at); if (after) after.newRoom = true; else this.next = true; }
      if (e.fix !== 'retake') this.problem = { message: e.message.replace(/,? (then )?send (it|the picture) again\.?/i, ', then carry on.').replace(/\. Send the picture again\./, '.'), fix: e.fix || 'resend' };
    }
  }
  /** Pictures count in the order they were taken, because that order says which room each one is in. */
  takeAnswers() {
    if (this.busy) return;
    let some = false;
    if (this.survey) this.decidePath();
    while (this.reading[0]?.answer) {
      const item = this.reading.shift(), s = this.survey, before = tally(s), { shot, answer: { seen, spots }, path } = item, u = this.unsure, early = u?.jump != null && path <= u.jump, { state, move, count, seen: corners } = s.check(shot.photo, seen, spots, early ? [] : this.recent(this.lately, path, 6));
      if (item.spin) { item.seen = corners; if (item.spin === this.spin) this.spin.items.push(item); else this.held.push(item); some = true; continue; }
      if (item.probe) { this.judge(item, { state, move }); some = true; if (this.query) break; continue; }
      // Windows and doors that are all off by the same amount are a sign too, where no corner is in view.
      const slip = state === 'unknown' && !u && !early && s.slipped(shot.photo, seen); if (slip?.count > 1 && Math.abs(slip.by) > 0.2) this.slip = slip; else if (state === 'good') this.slip = null;
      if (!early) this.lately = [...this.recent(this.lately, path, 6), ...corners.map(k => ({ ...k, path }))].slice(-16);
      some = true;
      const rough = seen.told?.rough; if (this.tip?.item === item) this.tip = null; s.said = null;
      // Pictures from before the jump are fine.
      if (!u && state !== 'off' && state !== 'hint' || early) { this.add(item); if (state === 'good') this.good = Math.max(this.good, path); }
      else if (state === 'good') { this.settled(); this.good = path; this.release(false); this.add(item); }
      else if (state === 'off' || state === 'hint') {
        if (!u) { this.doubt('The corners no longer line up.', false); if (this.unsure) this.unsure.lone = 3; }
        // One picture can be wrong, so a second one has to agree, unless there was another sign or many corners say so.
        const sure = state === 'off' && (!this.unsure || count > 2 || this.unsure.jump != null) || this.unsure?.moves.some(m => agree(m, move, shot.photo.camera)) || this.trips.some(k => agree(k.move, move, shot.photo.camera));
        if (this.unsure) { this.unsure.moves.push(move); this.unsure.seen ??= path; }
        item.off = true; this.held.push(item);
        if (sure) { this.fix(move, path); this.release(); }
      } else {
        // One picture said it was off. When the next ones do not say so too, that picture was wrong, and it is left out.
        this.held.push(item);
        if (u.lone && (state === 'fair' || !--u.lone)) { const { good } = this; this.settled(); this.good = good; this.release(false); }
        else if (!u.moves.length && (u.blind = (u.blind || 0) + 1) > 4) this.trust();
      }
      const now = tally(s), more = Object.keys(now).filter(k => now[k] > (before[k] || 0));
      if (item.tap && !this.unsure) this.told(s.said, rough);
      else if (more.length && !this.unsure && state !== 'off') { this.toast(`Added: ${more.join(', ')}.`); navigator.vibrate?.(30); }
    }
    if (this.spin?.last && !this.reading.length) { this.endSpin(); some = true; }
    // Nothing waits on after a turn that was called off.
    if (!this.spin && !this.unsure && this.held.length) this.release(false);
    if (some) { this.replan(); this.save(this.result()); }
    if (this.ending && !this.reading.length) this.wrapUp();
  }
  more(action) {
    if (action === 'pause') this.paused = true;
    else if (action === 'go') { this.paused = false; this.problem = null; if (this.sent >= this.limit) this.limit = this.sent + BATCH; }
    else if (action === 'fits') { this.settled(); this.release(); }
    else if (action === 'spin') this.startSpin();
    else if (action === 'spinDone') this.spin.last = true;
    else if (action === 'spinCancel') { this.held.push(...this.spin.items); this.spin = null; }
    else if (action === 'newRoom') { this.next = true; this.toast('The next picture starts a new room.'); }
    else if (action === 'end') { const s = this.survey; this.probe = null; if (this.ending || !this.reading.length) this.wrapUp(); else { this.ending = true; this.atDone = { log: s.log.slice(), whole: s.rooms.filter(r => r.outline() || s.idea(r)).length }; } }
    else if (action === 'off') this.off = 'ask';
    else if (action === 'offCheck') { this.off = null; this.problem = null; this.probe = { item: null }; this.limit = Math.max(this.limit, this.sent + 1); }
    else if (action === 'offSpin') { this.off = null; this.paused = false; this.startSpin(); }
    else if (action === 'offTurn') { this.off = null; this.turnShown = { room: this.survey.active.id, drawing: this.survey.active.drawing, open: true, asked: true }; navigator.vibrate?.(30); }
    else if (action === 'offLine') { this.off = null; if (this.survey.active.corners.length) this.startLining(); else this.toast('There are no lines to move yet.'); }
    else if (action === 'offClose') this.off = null;
    else if (action === 'moveAll') { const { move, item, inches } = this.query, before = this.survey.log.slice(); this.query = null; this.bend(() => move); const after = this.survey.log.slice(); this.note({ undo: () => this.survey.restore(before), redo: () => this.survey.restore(after) }); this.fixed.push({ inches, degrees: 0, pictures: 0, asked: true }); this.settled(); for (const k of this.pins) k.base = null; this.release(); this.add(item); this.toast(`Moved everything by ${inches} inch${inches === 1 ? '' : 'es'}. Undo takes it back.`); this.replan(); this.save(this.result()); }
    else if (action === 'moveThese') { const { item } = this.query; this.query = null; this.redraw(item); this.replan(); this.save(this.result()); }
    else if (action === 'corner') { this.off = null; const p = this.survey.plan(this.camera, this.lens), next = p.kind === 'corner' && p.corner; this.problem = null; this.plan = { ...p, corner: next ? p.corner : undefined, mark: next ? 'next' : 'first', join: next ? p.join : null, stand: null, aim: null, text: next ? '' : 'Where is a corner of this room?' }; }
    else if (action === 'noCorner') this.replan();
    else return false;
    return true;
  }
  /** Undo closes what is open, or takes back the last step, also while pictures are being read. */
  back() { if (this.flooring || this.seam || this.hidden) { super.back(); return; } if (this.off || this.query) { this.off = this.query = null; return; } if (this.probe && !this.probe.item) { this.probe = null; return; } if (this.plan?.begin && !this.problem && !(this.grab || this.picked || this.lining || this.choosing)) this.undoStep(); else if (this.busy || this.problem) { this.problem = null; if (this.marking) this.replan(); else super.back(); } else this.undoStep(); }
  result() { return { ...super.result(), mode: 'walk', driftFixes: this.fixed, driftSigns: this.signs, leftOut: this.held.length }; }
}
const tally = s => { const n = {}; for (const r of s.rooms) { if (r.corners.length) n.corner = (n.corner || 0) + r.corners.length; for (const o of r.openings) if (o.mid) { const t = o.type === 'wide opening' ? 'opening' : o.type.startsWith('stairs') ? 'stairs' : o.type; n[t] = (n[t] || 0) + 1; } } return n; };

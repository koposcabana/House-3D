// Walkthrough: the person just walks. Pictures are taken on their own whenever the view is steady and new, Claude reads
// them in the background, and the parts of the house appear and get corrected along the way.
import * as C from './core.js?v=34';
import { FLOOR, CEILING } from './corner.js?v=34';
import { PhotoScan } from './photo.js?v=34';

const flat = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);
export const BATCH = 40, AT_ONCE = 4;
/** Whether a view shows something that the views so far do not. A place is looked at again once, later on, because a second angle corrects the first. */
export function fresh(view, views, now) {
  const alike = views.filter(k => flat(k.eye, view.eye) < 0.8 && k.dir.x * view.dir.x + k.dir.y * view.dir.y + k.dir.z * view.dir.z > Math.cos(24 * Math.PI / 180));
  return !alike.length || alike.length < 2 && now - alike[0].at > 15000;
}

export class Walk extends PhotoScan {
  constructor(session, gl, tools) { super(session, gl, tools); this.blank = 0; this.taken = []; this.paused = false; this.limit = BATCH; this.quietFor = 0; this.next = false; this.ending = false; this.lastShot = -9999; }
  begun(y) { super.begun(y); this.survey.live = true; this.replan(); }
  /** What to look at next is only advice here, so nothing waits for it. */
  replan() { super.replan(); if (this.plan.mark) this.plan = { ...this.plan, mark: null }; this.plan = { ...this.plan, stand: null }; }
  /** Whether the person is changing something by hand. The room holds still meanwhile. */
  get busy() { return !!(this.marking || this.grab || this.moves.length || this.picked || this.choosing || this.tracing || this.lining || this.moving || this.sizing); }
  /** What the prompt shows about the walk. */
  get walk() {
    const p = this.plan;
    return { paused: this.paused, sent: this.sent, dollars: this.claude.cost, reading: this.reading.length, full: this.sent >= this.limit, behind: this.reading.length >= AT_ONCE, ending: this.ending, done: p?.kind === 'done', rooms: this.survey?.rooms.length || 0,
      hint: p?.kind === 'corner' && p.corner ? 'Next, look along the wall from the yellow line.' : p?.kind === 'ceiling' ? 'Tilt up to where the walls meet the ceiling.' : p?.kind === 'wall' ? 'I have not seen all the walls of this room yet.' : p?.kind === 'door' ? 'This room is done. Walk on to the next one.' : p?.kind === 'done' ? 'Every room I know about is mapped.' : 'Look at where the walls meet the floor.' };
  }

  guess(view, aspect, time) {
    super.guess(view, aspect, time);
    this.watch(view, aspect, time);
  }
  /** Takes a picture when the phone is calm and sees something new. */
  watch(view, aspect, time) {
    const { dir } = this.ray, was = this.was; this.was = { dir, eye: { ...this.camera }, time };
    if (!was) return;
    const gap = Math.max(1, time - was.time), turned = Math.acos(Math.min(1, dir.x * was.dir.x + dir.y * was.dir.y + dir.z * was.dir.z)) * 180 / Math.PI / gap * 1000, speed = C.distance(this.camera, was.eye) / gap * 1000;
    this.quietFor = turned < 25 && speed < 0.8 ? this.quietFor + 1 : 0;
    // The first answer shows whether the camera picture arrives upside down, so nothing else goes out before it.
    const atOnce = this.taken.some(k => k.answered) ? AT_ONCE : 1;
    if (this.paused || this.ending || this.problem || this.busy || this.sent >= this.limit || this.reading.length >= atOnce || this.quietFor < 4 || time - this.lastShot < 900 || dir.y < -0.9 || dir.y > 0.6) return;
    const look = { eye: { ...this.camera }, dir: { ...dir }, at: time };
    if (!this.next && !fresh(look, this.taken, time)) return;
    const shot = this.eye.capture(view, aspect);
    // The camera picture can take a moment to arrive at the start.
    if (!shot) { if (++this.blank > 60) this.problem = { message: 'This phone is not sharing its camera picture, so Walkthrough cannot work. Finish, then choose Trace.', fix: 'camera' }; return; }
    const spots = new Promise(done => {
      if (!this.eye.idle) return done({});
      this.eye.look(view, aspect, [FLOOR, CEILING], dir.y, ([floor, ceiling]) => done({ floor, ceiling }));
      setTimeout(() => done({}), 5000);
    });
    this.lastShot = time; this.taken.push(look);
    const photo = { camera: look.eye, matrix: view.transform.matrix.slice(), projection: view.projectionMatrix.slice(), view: view.transform.inverse.matrix.slice() }, item = { look, newRoom: this.next };
    this.next = false;
    this.sendAlong({ ...shot, photo, spots, flip: this.eye.flip }, item);
  }
  async sendAlong(shot, item) {
    Object.assign(item, { shot, stop: new AbortController() });
    this.sent++; this.reading.push(item);
    try { item.answer = await this.ask(shot, { known: this.survey.known(shot.photo) }, item.stop); item.look.answered = true; }
    catch (e) {
      if (item.stop.signal.aborted) return;
      // The view counts as not seen, so it is taken again when the person looks there.
      this.reading = this.reading.filter(k => k !== item); this.taken = this.taken.filter(k => k !== item.look);
      if (item.newRoom) { const after = this.reading.find(k => k.look.at > item.look.at); if (after) after.newRoom = true; else this.next = true; }
      if (e.fix !== 'retake') this.problem = { message: e.message.replace(/,? (then )?send (it|the picture) again\.?/i, ', then carry on.').replace(/\. Send the picture again\./, '.'), fix: e.fix || 'resend' };
    }
  }
  /** Pictures count in the order they were taken, because that order says which room each one is in. */
  takeAnswers() {
    if (this.busy) return;
    let some = false;
    while (this.reading[0]?.answer) {
      const { shot, answer: { seen, spots }, newRoom } = this.reading.shift(), s = this.survey, before = tally(s);
      s.apply({ photo: shot.photo, seen, spots, live: true, newRoom, wanted: 'walk' });
      const now = tally(s), more = Object.keys(now).filter(k => now[k] > (before[k] || 0));
      if (more.length) { this.toast(`Added: ${more.join(', ')}.`); navigator.vibrate?.(30); }
      some = true;
    }
    if (some) { this.replan(); this.save(this.result()); }
    if (this.ending && !this.reading.length) this.session.end();
  }
  more(action) {
    if (action === 'pause') this.paused = true;
    else if (action === 'go') { this.paused = false; this.problem = null; if (this.sent >= this.limit) this.limit = this.sent + BATCH; }
    else if (action === 'newRoom') { this.next = true; this.toast('The next picture starts a new room.'); }
    else if (action === 'end') { if (this.ending || !this.reading.length) this.session.end(); else { this.ending = true; } }
    else if (action === 'corner') { const p = this.survey.plan(this.camera, this.lens), next = p.kind === 'corner' && p.corner; this.problem = null; this.plan = { ...p, corner: next ? p.corner : undefined, mark: next ? 'next' : 'first', join: next ? p.join : null, stand: null, aim: null, text: next ? '' : 'Where is a corner of this room?' }; }
    else if (action === 'noCorner') this.replan();
    else return false;
    return true;
  }
  /** Undo closes what is open, or takes back the last step, also while pictures are being read. */
  back() { if (this.busy || this.problem) { this.problem = null; if (this.marking) this.replan(); else super.back(); } else this.undoStep(); }
  result() { return { ...super.result(), mode: 'walk' }; }
}
const tally = s => { const n = {}; for (const r of s.rooms) { if (r.corners.length) n.corner = (n.corner || 0) + r.corners.length; for (const o of r.openings) if (o.mid) { const t = o.type === 'wide opening' ? 'opening' : o.type.startsWith('stairs') ? 'stairs' : o.type; n[t] = (n[t] || 0) + 1; } } return n; };

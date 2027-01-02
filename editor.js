// The Edit tools on the finished floor plan: walls on one line, angles, lengths, and what a door or window really is.
import { angleAt, trouble } from './edits.js?v=53';
import { feet, parseLength } from './core.js?v=53';

const BLUE = '#2f7df6', YELLOW = '#e8a100', far = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const between = (p, a, b) => { const l = far(a, b) || 1e-9, t = Math.max(0, Math.min(1, ((p[0] - a[0]) * (b[0] - a[0]) + (p[1] - a[1]) * (b[1] - a[1])) / l / l)); return far(p, [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]); };
const ABOVE = ['stairs', 'stairs down', 'wide opening'], KINDS = [['door', 'Door'], ['framed opening', 'Opening without a door'], ['window', 'Window'], ['nothing', 'Nothing there']];
/** An angle as people say it: an outside corner of 270° on the inside is a 90° corner too. */
const said = deg => deg > 180 ? 360 - deg : deg, neat = n => `${+n.toFixed(1)}°`;

export class Editor {
  /** ui has the elements { how, tools, choices, form, input, set, undo, redo }. redraw draws the plan again, and shown gets each new result. */
  constructor(ui, { redraw, shown }) {
    Object.assign(this, { ui, redraw, shown, host: null });
    for (const b of ui.tools.children) b.onclick = () => this.use(b.dataset.tool);
    ui.undo.onclick = () => { this.host.undo(); this.after('Took that back.'); };
    ui.redo.onclick = () => { this.host.redo(); this.after('Did that again.'); };
    ui.form.onsubmit = e => { e.preventDefault(); this.typed(); };
  }
  /** host has the survey and how to change it: { survey, decide, undo, redo, canUndo, canRedo, result }. */
  open(host) { this.host = host; this.picked = null; this.use('line'); this.shown(host.result()); }
  close() { this.host = null; this.picked = null; }
  get room() { return this.picked && this.host.survey.rooms.find(r => r.id === this.picked.room); }
  /** What use gives while a room is closed, also when it only closes along dashed lines. */
  with(room, use) { return this.host.survey.withIdea(room, () => use(room.outline()), true); }
  use(tool) { this.tool = tool; this.picked = null; this.note = ''; this.ui.input.value = ''; this.show(); }

  /** A tap on the plan. at turns a place in the house into one on the canvas. */
  tap(p, at, model) {
    const walls = model.walls.filter(w => w.room !== undefined).map(w => { const [a, b] = w.ends.map(i => model.corners[i]); return { ...w, a, b, d: between(p, at(a), at(b)) }; }).sort((x, y) => x.d - y.d), wall = walls[0]?.d < 30 && walls[0];
    this.note = '';
    if (this.tool === 'opening') {
      const o = model.openings.filter(o => ABOVE.includes(o.type) || KINDS.some(k => k[0] === o.type)).map(o => ({ o, d: between(p, at(o.from), at(o.to)) })).sort((x, y) => x.d - y.d)[0];
      if (o?.d < 34) { const room = walls.map(w => ({ w, d: between([(o.o.from[0] + o.o.to[0]) / 2, (o.o.from[1] + o.o.to[1]) / 2], w.a, w.b) })).sort((x, y) => x.d - y.d)[0]?.w.room; this.picked = { room, opening: o.o }; } else this.note = 'Nothing there. Tap right on a door, window or opening.';
    } else if (this.tool === 'angle') {
      const c = walls.map(w => ({ w, d: far(p, at(w.a)) })).sort((x, y) => x.d - y.d)[0];
      if (c?.d < 36) this.picked = { room: c.w.room, i: c.w.i, turn: 'next' }; else this.note = 'No corner there. Tap closer to one.';
    } else if (!wall) this.note = 'No wall there. Tap right on one.';
    else if (this.tool === 'line' && this.picked) { this.lineUp(wall); return; }
    else this.picked = { room: wall.room, i: wall.i, end: 'end' };
    this.ids(); this.show();
    if (this.picked && (this.tool === 'angle' || this.tool === 'length')) this.ui.input.value = '';
  }
  /** The corner that was tapped, by its name in the survey, so that it is found again after changes. */
  ids() { const r = this.room; if (r && this.picked.i !== undefined) this.picked.id = this.with(r, out => out?.[this.picked.i]?.id); }
  lineUp(wall) {
    const { room, id } = this.picked, r = this.room, other = this.with(r, out => out?.[wall.i]?.id);
    if (wall.room !== room) { this.note = 'That wall is in another room. Pick walls of one room.'; this.show(); return; }
    if (other === id) { this.note = 'That is the blue wall itself. Tap another one.'; this.show(); return; }
    if (this.with(r, () => this.host.survey.offLine(r, other, id)) === null) { this.note = 'That wall is not parallel to the blue one, so they cannot be on one line.'; this.show(); return; }
    this.change({ align: { id: other, to: id } }, 'Lined up. Tap another wall, or pick another tool.');
  }
  typed() {
    const text = this.ui.input.value, r = this.room; if (!r) return;
    if (this.tool === 'length') { const m = parseLength(/^\s*\d+(\.\d+)?\s*$/.test(text) ? `${text} ft` : text); if (!(m >= 0.1 && m < 40)) { this.note = 'Type a length such as 9\' 3.5" or 112 in.'; this.show(); return; } this.change({ size: { id: this.picked.id, length: m, end: this.picked.end } }, `That wall is now ${feet(m)}.`); } else this.turnTo(parseFloat(text));
    this.ui.input.blur();
  }
  turnTo(n) {
    if (!(n >= 20 && n <= 160)) { this.note = 'Type an angle from 20 to 160 degrees.'; this.show(); return; }
    this.change({ angle: { id: this.picked.id, deg: this.angle() > 180 ? 360 - n : n, turn: this.picked.turn } }, `That corner is now ${neat(n)}.`);
  }
  angle() { const r = this.room; return this.with(r, () => angleAt(r, r.corner(this.picked.id))); }
  /** Carries out one edit, and takes it back when it cannot be as asked. */
  change(what, done) {
    const { host } = this, r = this.room, closed = r.outline(), before = this.with(r, out => out?.length || 0), e = { room: r.id, edit: true, ...(closed ? {} : { accept: true }), ...what };
    host.decide(e);
    const wrong = what.retype ? null : trouble(host.survey, host.survey.rooms.find(k => k.id === r.id), e, before);
    if (wrong) host.undo(true);
    this.after(wrong || done);
  }
  after(note) {
    this.note = note; const r = this.room;
    if (this.picked?.id && !(r && this.with(r, out => out?.some(c => c.id === this.picked.id)))) this.picked = null;
    if (this.picked?.opening) this.picked = null;
    this.ui.input.value = ''; this.shown(this.host.result()); this.show();
  }
  /** The places to mark on the plan, as { line: [from, to], color } or { dot, color }. */
  marks() {
    if (!this.host || !this.picked) return [];
    const { opening, id, turn, end } = this.picked, r = this.room;
    if (opening) return [{ line: [opening.from, opening.to], color: YELLOW }];
    return this.with(r, () => {
      const pt = c => [c.x, c.z], c = r.corner(id), n = c && r.corner(c.next), p = c && r.prev(c); if (!n) return [];
      if (this.tool === 'angle') return [{ line: [pt(c), pt(n)], color: turn === 'next' ? YELLOW : BLUE }, ...(p ? [{ line: [pt(p), pt(c)], color: turn === 'next' ? BLUE : YELLOW }] : []), { dot: pt(c), color: BLUE }];
      return [{ line: [pt(c), pt(n)], color: BLUE }, ...(this.tool === 'length' ? [{ dot: pt(end === 'start' ? c : n), color: YELLOW }] : [])];
    });
  }
  /** What to do next, and the buttons for it. */
  show() {
    const { ui, tool, picked, host } = this, r = this.room; let text, choices = [], ask = null;
    if (tool === 'line') text = picked ? 'The blue wall stays. Tap each wall that should line up with it.' : 'Tap the wall that should stay where it is.';
    else if (tool === 'angle') { text = picked ? `This corner is ${neat(said(this.angle()))}. The yellow wall turns, and the blue one stays.` : 'Tap a corner to set its angle.'; if (picked) choices = [['90°', () => this.turnTo(90)], ['45°', () => this.turnTo(45)], ['135°', () => this.turnTo(135)], ['Turn the other wall', () => { picked.turn = picked.turn === 'next' ? 'prev' : 'next'; this.show(); }]]; ask = 'Degrees'; } else if (tool === 'length') {
      text = picked ? `This wall is ${feet(this.with(r, () => { const a = r.corner(picked.id), b = r.corner(a.next); return Math.hypot(a.x - b.x, a.z - b.z); }))}. The end with the yellow dot moves.` : 'Tap a wall to change its length.'; if (picked) choices = [['Move the other end', () => { picked.end = picked.end === 'end' ? 'start' : 'end'; this.show(); }]]; ask = 'Such as 9\' 3.5"';
    } else { text = picked ? ABOVE.includes(picked.opening.type) ? 'Is there wall above the yellow one?' : 'What is the yellow one?' : 'Tap a door, window, opening or stairs to change what it is.'; if (picked && ABOVE.includes(picked.opening.type)) { const { from: a, to: b } = picked.opening, say = (type, note) => () => this.change({ retype: { x: (a[0] + b[0]) / 2, z: (a[1] + b[1]) / 2, type } }, note); choices = picked.opening.header ? [['Open up to the ceiling', say('no header', 'That is now open up to the ceiling.')]] : [['Wall above it', say('header', 'There is now wall above it.')]]; } else if (picked) choices = KINDS.filter(k => k[0] !== picked.opening.type).map(([type, label]) => [label, () => { const { from: a, to: b } = picked.opening; this.change({ retype: { x: (a[0] + b[0]) / 2, z: (a[1] + b[1]) / 2, type } }, type === 'nothing' ? 'Took it away.' : `That is now ${type === 'window' ? 'a window' : type === 'door' ? 'a door' : 'an opening without a door'}.`); }]);
      // Windows side by side share one size, unless the person says otherwise.
      if (picked?.opening.type === 'window' && (picked.opening.matched || picked.opening.ownSize)) { const { from: a, to: b, ownSize } = picked.opening; choices.push([ownSize ? 'Same size as the others' : 'Not the same size', () => this.change({ retype: { x: (a[0] + b[0]) / 2, z: (a[1] + b[1]) / 2, type: ownSize ? 'same size' : 'own size' } }, ownSize ? 'It can share its size with the others again.' : 'It now has the size that was seen.')]); }
    }
    ui.how.textContent = this.note ? `${this.note} ${picked && tool === 'line' ? '' : text}`.trim() : text;
    for (const b of ui.tools.children) b.setAttribute('aria-pressed', b.dataset.tool === tool);
    ui.choices.replaceChildren(...choices.map(([label, run]) => { const b = document.createElement('button'); b.type = 'button'; b.textContent = label; b.onclick = run; return b; }));
    ui.form.style.visibility = ask && picked ? 'visible' : 'hidden'; if (ask) { ui.input.placeholder = ask; ui.input.inputMode = tool === 'angle' ? 'decimal' : 'text'; ui.input.setAttribute('aria-label', tool === 'angle' ? 'Angle in degrees' : 'Length'); }
    ui.undo.disabled = !host?.canUndo(); ui.redo.disabled = !host?.canRedo();
    this.redraw();
  }
}
/** Draws the marks over a plan that was just drawn. */
export function drawMarks(canvas, at, marks) {
  const g = canvas.getContext('2d'); g.lineCap = 'round'; g.setLineDash([]);
  for (const m of marks) if (m.line) { g.strokeStyle = m.color; g.lineWidth = 7; g.beginPath(); g.moveTo(...at(m.line[0])); g.lineTo(...at(m.line[1])); g.stroke(); }
  for (const m of marks) if (m.dot) { g.fillStyle = m.color; g.strokeStyle = '#fff'; g.lineWidth = 3; g.beginPath(); g.arc(...at(m.dot), 10, 0, 7); g.fill(); g.stroke(); }
}

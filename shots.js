// Corners: the person goes around one room clockwise and pictures each corner from wherever it is seen best. Several
// angles of the same corner are combined into one place.
import * as C from './core.js?v=26';
import { DragTrace } from './trace.js?v=26';

const flat = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);

/**
 * Combines looks at one corner. A look is { eye, floor, line }, where floor points at the corner's place on the floor
 * and line at any place straight above it. One look at the floor tells the direction well and the distance less
 * well, and more so from far away. A look at the line tells only the direction. Returns { x, z, spread, used } or
 * null when the looks do not settle a place. spread is how far the looks disagree, in meters.
 */
export function fuse(looks, floorY) {
  const parts = looks.flatMap(({ eye, floor, line }) => {
    const dir = floor || line, l = dir && Math.hypot(dir.x, dir.z);
    if (!l || l < 1e-3) return [];
    const hit = floor && C.hitHorizontal({ origin: eye, dir: floor }, floorY, 12), d = hit ? flat(hit, eye) : 3, h = Math.max(0.5, eye.y - floorY);
    return [{ eye, hit, ux: dir.x / l, uz: dir.z / l, across: 1 / (0.01 * d + 0.01) ** 2, along: hit ? 1 / (0.01 * (d * d + h * h) / h + 0.01) ** 2 : 0 }];
  });
  const solve = list => {
    let a = 0, b = 0, c = 0, p = 0, q = 0;
    const add = (nx, nz, at, w) => { const k = nx * at.x + nz * at.z; a += w * nx * nx; b += w * nx * nz; c += w * nz * nz; p += w * nx * k; q += w * nz * k; };
    for (const k of list) { add(-k.uz, k.ux, k.eye, k.across); if (k.hit) add(k.ux, k.uz, k.hit, k.along); }
    const det = a * c - b * b, weakest = (a + c) / 2 - Math.hypot((a - c) / 2, b);
    if (weakest < 1 / 0.35 ** 2) return null; // Still open by more than about a foot.
    const at = { x: (c * p - b * q) / det, z: (a * q - b * p) / det };
    // How far each look misses that place. A look that points away from it is as bad as it gets.
    const miss = list.map(k => { const x = at.x - k.eye.x, z = at.z - k.eye.z; return x * k.ux + z * k.uz < 0 ? 9 : k.hit ? flat(k.hit, at) : Math.abs(x * k.uz - z * k.ux); });
    return { ...at, miss, spread: Math.max(...miss), used: list.length };
  };
  let list = parts, best = list.length ? solve(list) : null;
  // With three or more looks, one that disagrees with the others is left out.
  while (best && list.length > 2 && best.spread > 0.15) {
    const without = list.map((_, i) => solve(list.filter((_, k) => k !== i))).map((s, i) => ({ s, i })).filter(k => k.s).sort((x, y) => x.s.spread - y.s.spread)[0];
    if (!without || without.s.spread > best.spread / 2) break;
    list = list.filter((_, k) => k !== without.i); best = without.s;
  }
  return best && best.spread < 5 ? { x: best.x, z: best.z, spread: best.spread, used: best.used } : null;
}

export class CornerShots extends DragTrace {
  constructor(session, gl, tools) { super(session, gl, tools); this.one = true; this.taken = []; this.byCircle = null; }
  /** Names the corner being worked on, so that its pictures stay with it. */
  get key() { const p = this.plan; return p && `${p.mark}${p.corner || ''}`; }
  get here() { return this.taken.filter(k => k.key === this.key); }
  /** What the pictures of this corner say so far, for the prompt. Null when the circle is placed by hand. */
  get views() {
    if (!['first', 'next'].includes(this.plan?.mark) || this.byCircle === this.key) return null;
    const all = this.here, done = all.filter(k => k.seen), good = done.filter(k => k.look), at = this.place, inches = Math.max(1, Math.round((at?.spread || 0) * 39.37)), left = good.length - (at?.used || 0);
    const text = !done.length ? '' : !good.length ? 'Claude found no corner near the middle of that picture. Put the cross right on the corner and take another.'
      : !at ? 'I see the corner, but not how far away it is. Take another picture from a few steps to the side.'
      : at.used < 2 ? 'Found it.' : at.spread > 0.15 ? `The ${at.used} angles are up to ${inches} inches apart. Another angle would help.` : `${at.used} angles agree within ${inches} inch${inches > 1 ? 'es' : ''}.${left ? ` I left out ${left} that did not fit.` : ''}`;
    return { count: done.length, pending: all.length - done.length, text };
  }
  get place() { const looks = this.here.flatMap(k => k.look || []); return looks.length ? fuse(looks, this.survey.floorY) : null; }

  guess() {
    if (this.byCircle === this.key) { super.guess(); return; }
    if (this.plan.mark === 'height') { super.guess(); return; }
    if (!this.marking) { if (!this.grab && !this.steady) this.marker = null; return; }
    if (this.guessed !== this.plan) { this.guessed = this.plan; this.marker = null; this.side = this.survey.sideOf(this.plan.corner); this.update(); }
  }
  /** Puts the circle where the pictures say. A new picture counts for more than an earlier drag. */
  update() {
    const at = this.place, start = this.start, left = this.here.map(k => k.seen?.corner?.left_side).filter(k => k && k !== 'unclear').at(-1);
    if (left && this.sidePicked !== this.plan) this.side = left;
    this.marker = !at ? null : start && flat(at, start) < 0.3 ? { x: start.x, z: start.z, closes: true } : { x: at.x, z: at.z };
  }
  setMarker(at, exact) { if (this.views && !this.marker) return; super.setMarker(at, exact); }

  /** Sends the picture and carries on, so another angle can be taken meanwhile. */
  async send() {
    const shot = this.last, item = shot.item || { key: this.key }, stop = new AbortController();
    shot.item = item; item.stop = stop; this.problem = null; this.sent++;
    if (!this.taken.includes(item)) { this.taken.push(item); this.noteShot(item); }
    try {
      const known = this.survey.known(shot.photo), { seen, spots } = await this.ask(shot, { known, one: true }, stop);
      if (stop.signal.aborted) return;
      item.seen = seen; item.photo = shot.photo;
      const c = seen.corner, ray = p => p && C.direction(shot.photo.matrix, shot.photo.projection, p.x, p.y);
      if (c) {
        // On plain walls the on-phone model places the edge more exactly.
        const near = c.floor && c.left_side === 'wall' && c.right_side === 'wall' && (spots.floor || []).map(s => ({ s, d: Math.hypot(s.x - c.floor.x, (s.y - c.floor.y) * 1.5) })).sort((a, b) => a.d - b.d)[0];
        item.look = { eye: shot.photo.camera, floor: ray(near?.d < 0.04 ? near.s : c.floor), line: ray(c.line || c.ceiling), ceiling: ray(c.ceiling) };
      }
      if (this.last === shot) this.last = null;
      if (item.key === this.key) { this.update(); navigator.vibrate?.([40, 60, 40]); }
    } catch (e) {
      if (stop.signal.aborted) return;
      this.taken = this.taken.filter(k => k !== item); this.history = this.history.filter(h => h.item !== item);
      if (item.key === this.key) { this.last = shot; this.problem = { message: e.message, fix: e.fix || 'resend' }; }
    }
  }
  /** What the pictures of this corner add to the room besides its place. */
  learned(at) {
    if (this.byCircle === this.key) return {};
    const good = this.here.filter(k => k.seen), after = good.map(k => k.seen.corner?.right_side).filter(k => k && k !== 'unclear').at(-1), color = c => /^#[0-9a-f]{6}$/i.test(c || '') ? c : null;
    return { after, looks: good.map(({ seen, photo, look }) => {
      const dir = p => p && C.direction(photo.matrix, photo.projection, p.x, p.y), h = look?.ceiling && C.heightAtVertical({ origin: photo.camera, dir: look.ceiling }, at.x, at.z, this.survey.floorY);
      return { name: seen.room_name || '', wallColor: color(seen.wall_color), floorColor: color(seen.floor_color), height: h && h.height > 1.9 && h.height < 6 && Math.abs(h.side) < 0.3 ? h.height : null,
        openings: seen.openings.map(o => ({ type: o.type, eye: { ...photo.camera }, left: dir(o.left), right: dir(o.right), top: dir(o.top) })) };
    }) };
  }
  replan() {
    super.replan();
    const h = this.plan.mark === 'height' && [...this.survey.active.measured].sort((a, b) => a - b);
    if (h?.length) { this.tall = h[h.length >> 1]; this.plan.text = 'I measured the ceiling from your pictures.'; }
  }
  more(action) {
    if (action !== 'byCircle') return super.more(action);
    const before = this.byCircle, after = this.key, set = k => { this.byCircle = k; this.guessed = null; };
    set(after);
    this.note({ undo: () => set(before), redo: () => set(after) });
    return true;
  }
  /** Lets Undo take a picture away, and Redo bring it back once Claude has answered it. */
  noteShot(item) {
    const show = () => { this.problem = this.last = null; if (this.marking) this.update(); };
    this.note({ item, undo: () => { item.stop?.abort(); this.taken = this.taken.filter(k => k !== item); show(); return !!item.seen; }, redo: () => { this.taken.push(item); show(); } });
  }
  result() {
    const ms = [...this.claude.ms].sort((a, b) => a - b);
    return { ...super.result(), mode: 'corners', claude: { model: this.claude.model, sent: this.sent, typicalMs: ms[ms.length >> 1] ?? null, dollars: +this.claude.cost.toFixed(3) } };
  }
}

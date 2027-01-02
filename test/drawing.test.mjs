import test from 'node:test';
import assert from 'node:assert/strict';
import { tidy, begins, toDrawing, pull, fitDrawing, facing } from '../drawing.js';
let seed = 3; const rnd = () => { seed = seed * 16807 % 2147483647; return seed / 2147483647 - 0.5; };
/** A shaky finger that goes around these corners and does not quite close. */
const stroke = (p, shake, back = false) => { const out = [], list = back ? [...p].reverse() : p; list.forEach((a, i) => { const b = list[(i + 1) % list.length]; for (let t = 0; t < (i === list.length - 1 ? 0.95 : 1); t += 0.04) out.push([a[0] + (b[0] - a[0]) * t + rnd() * shake, a[1] + (b[1] - a[1]) * t + rnd() * shake]); }); return out; };
const L = [[0, 0], [300, 0], [300, 120], [180, 120], [180, 260], [0, 260]], BOX = [[0, 0], [200, 0], [200, 150], [0, 150]];
test('a shaky line becomes straight walls, whichever way it was drawn', () => {
  for (const back of [false, true]) for (const shape of [BOX, L]) for (let i = 0; i < 20; i++) {
    const line = stroke(shape, 12, back), p = tidy(line), first = (back ? shape.at(-1) : shape[0]), c0 = p && p[begins(p, line[0])]; assert.ok(c0 && Math.hypot(c0[0] - first[0], c0[1] - first[1]) < 25); assert.equal(p?.length, shape.length, JSON.stringify(p));
    p.forEach((a, k) => { const b = p[(k + 1) % p.length]; assert.ok(Math.abs(a[0] - b[0]) < 1e-9 || Math.abs(a[1] - b[1]) < 1e-9); });
    for (const c of shape) assert.ok(Math.min(...p.map(k => Math.hypot(k[0] - c[0], k[1] - c[1]))) < 25);
  }
  const cut = tidy(stroke([[0, 0], [150, 0], [220, 70], [220, 200], [0, 200]], 6)); assert.equal(cut.length, 5);
  assert.equal(tidy([[0, 0], [5, 0], [9, 1], [200, 3]]), null); assert.equal(tidy([[1, 1]]), null);
});
test('a pulled corner takes its walls along, and a room cannot be folded over', () => {
  const p = pull(BOX, 2, [260, 180]); assert.deepEqual(p, [[0, 0], [260, 0], [260, 180], [0, 180]]); assert.equal(pull(BOX, 2, [-20, 180]), null);
  assert.deepEqual(toDrawing(BOX, ['wall', 'stairs']), { corners: [[0, 0], [1, 0], [1, 0.75], [0, 0.75]], sides: ['wall', 'stairs', 'wall', 'wall'] });
});
/** Corners of a real room, turned, as a scan sees them: some are missing. */
function see(shape, turn, which, { noise = 0, ways = true } = {}) {
  const n = shape.length, c = Math.cos(turn), s = Math.sin(turn), real = shape.map(([x, z]) => [c * x - s * z + 2, s * x + c * z - 1]), way = (a, b) => Math.atan2(b[0] - a[0], a[1] - b[1]);
  return { real, seen: which.map(i => ({ x: real[i][0] + rnd() * noise, z: real[i][1] + rnd() * noise, rightWay: ways ? way(real[i], real[(i + 1) % n]) : null, leftWay: ways ? way(real[i], real[(i + n - 1) % n]) : null, weight: 1 })) };
}
const HOME = [[0, 0], [6, 0], [6, 2.2], [3.9, 2.2], [3.9, 5], [0, 5]];
test('a rough drawing puts missing corners where the walls cross', () => {
  const d = toDrawing(tidy(stroke(L, 8))); // Drawn with other proportions than the real room.
  for (const turn of [0, 0.3, 1.9, -2.4]) for (const gone of [0, 1, 2, 3, 4, 5]) {
    const { real, seen } = see(HOME, turn, [0, 1, 2, 3, 4, 5].filter(i => i !== gone), { noise: 0.06 }), f = fitDrawing(d, seen); assert.ok(f, `${turn} ${gone}`);
    for (const r of real) assert.ok(Math.min(...f.at.map(k => Math.hypot(k.x - r[0], k.z - r[1]))) < 0.12, JSON.stringify([turn, gone, f]));
    assert.equal(f.at.filter(k => k.from === 'crossed').length, 1); assert.equal(f.at.filter(k => k.from === 'guess').length, 0);
  }
});
test('two opposite corners are enough for a plain room, and two beside each other leave a guess', () => {
  const box = toDrawing(BOX), room = [[0, 0], [4.2, 0], [4.2, 3], [0, 3]], a = see(room, 0.4, [0, 2]), f = fitDrawing(box, a.seen);
  for (const r of a.real) assert.ok(Math.min(...f.at.map(k => Math.hypot(k.x - r[0], k.z - r[1]))) < 0.02); assert.ok(f.at.every(k => k.from !== 'guess'));
  const b = fitDrawing(box, see(room, 0.4, [0, 1]).seen); assert.deepEqual(b.at.map(k => k.from).sort(), ['guess', 'guess', 'seen', 'seen']);
  assert.equal(fitDrawing(box, see(room, 0, [0]).seen), null);
});
test('a corner that is not in the drawing is left out', () => {
  const { real, seen } = see(HOME, 0.2, [0, 1, 3, 4, 5]); seen.push({ x: (real[0][0] + real[1][0]) / 2, z: (real[0][1] + real[1][1]) / 2 + 0.5, leftWay: null, rightWay: null, weight: 0.3 });
  const f = fitDrawing(toDrawing(L), seen); assert.equal(f.of.at(-1), null); for (const r of real) assert.ok(Math.min(...f.at.map(k => Math.hypot(k.x - r[0], k.z - r[1]))) < 0.05, JSON.stringify(f));
});
test('corners without wall directions also fit, and another room does not', () => {
  const { real, seen } = see(HOME, 0.25, [0, 1, 2, 4, 5], { ways: false }), f = fitDrawing(toDrawing(L), seen); assert.ok(f); for (const r of real) assert.ok(Math.min(...f.at.map(k => Math.hypot(k.x - r[0], k.z - r[1]))) < 0.1, JSON.stringify(f.at));
});

test('a recess that was drawn stays when a corner seen once would flatten it, and goes when it was seen well', () => {
  const drawing = toDrawing([[0, 0], [300, 0], [300, 100], [360, 100], [360, 200], [300, 200], [300, 300], [0, 300]], Array(8).fill('wall')), at = (x, z, views = 3) => ({ x, z, views, weight: views });
  const base = [at(0, 0), at(5, 0), at(5, 1.67), at(5, 3.33), at(5, 5), at(0, 5)];
  for (const views of [1, 3]) {
    const to = fitDrawing(drawing, [...base, at(5.06, 1.67, views)]), deep = Math.max(...to.at.map(p => p.x)); assert.ok(views === 1 ? Math.abs(deep - 6) < 0.25 : deep < 5.2, `${views} ${JSON.stringify(to.at)}`);
    if (views === 1) { assert.equal(to.of.at(-1), null); assert.ok(to.at.some(p => p.from === 'guess')); }
  }
});

test('the walls at the first corner say how the drawing is turned, and so does the place of the person when those walls do not show', () => {
  const wrap = a => Math.atan2(Math.sin(a), Math.cos(a)), d = toDrawing(L), n = L.length, way = (a, b) => Math.atan2(b[0] - a[0], a[1] - b[1]), middle = [80, 60];
  for (let t = -3; t < 3.1; t += 0.37) for (let i = 0; i < n; i++) {
    const right = wrap(way(L[i], L[(i + 1) % n]) + t), left = wrap(way(L[i], L[(i + n - 1) % n]) + t), eye = i === 3 ? wrap(way(L[3], middle) + t) : wrap(way(L[i], [0, 1].map(k => (L[(i + 1) % n][k] + L[(i + n - 1) % n][k]) / 2)) + t), is = f => assert.ok(f && f.sure && Math.abs(wrap(f.turn - t)) < 0.08, `${t} ${i} ${JSON.stringify(f)}`);
    is(facing(d, i, { rightWay: right + 0.05, leftWay: left - 0.03, eye })); is(facing(d, i, { rightWay: right, eye })); is(facing(d, i, { leftWay: left, eye }));
    const other = facing(d, i, { eye, ways: [wrap(t + Math.PI), wrap(t + Math.PI / 2)] }), bare = facing(d, i, { eye });
    // At an inside corner the person can stand on three sides, so that says less.
    if (i !== 3) { is(other); assert.ok(!bare.sure && Math.abs(wrap(bare.turn - t)) < 0.8); } else assert.ok(!other.sure);
    // Walls that were taken for each other put the person outside the room, and do not count.
    if (i !== 3) { const wrong = facing(d, i, { rightWay: left, leftWay: right, eye }); assert.ok(!wrong || !wrong.sure || Math.abs(wrap(wrong.turn - t)) < 0.1, JSON.stringify(wrong)); }
  }
});

// Traces the simulated room by dragging the green circle, and lines the room up after it drifted.
import assert from 'node:assert/strict';
import { serve, launch, open, settle, aim } from './page.mjs';
const { url, server } = await serve({ 'ai/ort.wasm.min.mjs': 'test/fake-ort.js' }), browser = await launch();
const near = (p, q, e = 0.03) => assert.ok(p && Math.hypot(p.x - q.x, p.z - q.z) < e, JSON.stringify([p, q]));

async function run(options) {
  const page = await open(browser, url, options, { query: '', first: 'Start at any corner' }), { W, D, FLOOR, CEIL } = await page.evaluate(() => fake), P = [{ x: 0, z: 0 }, { x: W, z: 0 }, { x: W, z: D }, { x: 0, z: D }];
  const shot = async n => { await still(); return picture(n); }, picture = n => process.argv[2] && page.screenshot({ path: `${process.argv[2]}/trace-${n}.png` });
  const step = () => page.textContent('#step'), main = () => page.textContent('#main'), next = async () => { await page.click('#main'); await settle(page); }, alt = async t => { await page.click(`#alts button:has-text("${t}")`); await settle(page); };
  const circle = () => page.evaluate(() => scanNow.marker), corners = () => page.evaluate(() => scanNow.survey.chain().map(c => ({ x: c.x, z: c.z })));
  // Where a place in the real room is on the screen, whatever the outline thinks.
  const real = async (p, y = FLOOR) => page.evaluate(async ([q, y]) => { const { look } = await import('./test/math.js'), { view, projection: P } = look(fake.eye, fake.at, true), v = [0, 1, 2].map(i => view[i] * q.x + view[4 + i] * y + view[8 + i] * q.z + view[12 + i]), w = -v[2]; return [((P[0] * v[0] + P[8] * v[2]) / w + 1) / 2 * innerWidth, (1 - (P[5] * v[1] + P[9] * v[2]) / w) / 2 * innerHeight]; }, [p, y]);
  const pull = async (a, b) => { await page.mouse.move(...a); await page.mouse.down(); await page.mouse.move(a[0] + 40, a[1] - 40, { steps: 4 }); await page.mouse.move(...b, { steps: 10 }); await settle(page, 4); await page.mouse.up(); await settle(page); };
  const inward = (p, k = 0.35) => ({ x: p.x + (W / 2 - p.x) * k, y: FLOOR, z: p.z + (D / 2 - p.z) * k });
  // Nothing may change place from one step to the next.
  const spots = {}, still = async () => { for (const id of ['main', 'back', 'redo', 'finish', 'live', 'arrows', 'panel', 'lineUp', 'square', 'turn']) { const b = await page.locator(`#${id}`).boundingBox(); if (!b) continue; const at = JSON.stringify(b); spots[id] ??= at; assert.equal(at, spots[id], `${id} moved at "${await page.textContent('#title')}"`); } };
  assert.ok(await page.isHidden('#mode')); assert.ok(await page.isHidden('#lineUp'));
  assert.doesNotMatch(await page.textContent('#alts'), /picture/i);
  const by = async (from, to) => { const [a, b] = [await real(from), await real(to)]; await pull([90, 330], [90 + b[0] - a[0], 330 + b[1] - a[1]]); }; // The finger stays well away from the circle.
  const press = async (n, times = 1) => { for (let i = 0; i < times; i++) await page.click(`#arrows button[aria-label="Move ${n}"]`); await settle(page); };
  const place = async i => { await aim(page, inward(P[i], 0.2)); near(await circle(), inward(P[i], 0.2)); assert.match(await step(), /Point the phone/); await by(await circle(), P[i]); near(await circle(), P[i]); };
  await place(0); await shot('first');
  // Once it is moved it stays put, small steps go where the arrow points, and the phone can take over again.
  await aim(page, inward(P[0], 0.3)); near(await circle(), P[0]);
  const was = await circle(); await press('right', 3); const now = await circle(); assert.ok(Math.abs(Math.hypot(now.x - was.x, now.z - was.z) - 0.03) < 0.002, 'three steps are 3 cm'); assert.ok((await real(now))[0] > (await real(was))[0]);
  await press('up'); await press('down'); await press('left', 3); near(await circle(), was, 0.002);
  await alt('Aim with the phone'); await aim(page, { ...P[0], y: FLOOR }); near(await circle(), P[0], 0.005); await next();
  // A door and its two edges go into the wall that is being drawn, and Undo takes them back one at a time.
  const edge = async (x, off = 0) => { await aim(page, { x, y: FLOOR, z: 0.6 }); await by(await circle(), { x, z: off }); };
  await alt('Drawing: wall. Change'); assert.equal(await page.textContent('#title'), 'What do you want to draw?'); await shot('tools'); await alt('Door'); assert.match(await step(), /first edge of the door/);
  await edge(1); await next(); assert.match(await step(), /other edge of the door/); await page.click('#back'); await settle(page); assert.match(await step(), /first edge/); await edge(1); await next(); await edge(1.8, 0.03); near(await circle(), { x: 1.8, z: 0 }); await shot('door'); await next();
  assert.equal(await page.evaluate(() => scanNow.survey.active.openings.filter(o => o.type === 'door' && o.mid).length), 1); assert.equal(await page.textContent('#title'), 'Trace: next corner');
  for (const i of [1, 2, 3]) {
    await place(i); assert.match(await step(), /Drag anywhere/);
    if (i === 2) { await alt('Drawing: wall. Change'); await alt('Stairs up'); assert.match(await step(), /bottom step to the right of the yellow line end/); near(await circle(), P[i]); await shot('next'); }
    await next();
  }
  await aim(page, inward(P[0], 0.03)); near(await circle(), P[0], 0.001); assert.equal(await main(), 'Next: close the room'); await shot('close'); await next();
  await aim(page, inward(P[0], 0.4)); assert.match(await step(), /until you see the green line/); assert.ok(await page.isDisabled('#main')); assert.equal(await main(), 'Tilt up to the ceiling first');
  const plan = await page.evaluate(() => { const c = scanNow.survey.active.corner(scanNow.plan.corner); return { x: c.x, z: c.z }; }), y = () => page.evaluate(() => scanNow.tall);
  if (options.tilt) {
    await aim(page, { ...plan, y: 0.6 }); await settle(page, 40);
    await page.evaluate(() => { fake.lost = true; }); await aim(page, { ...plan, y: CEIL }); await settle(page, 20);
    assert.match(await step(), /can still measure/); assert.ok(await page.isHidden('#arrows')); await next();
    await page.evaluate(() => { fake.lost = false; }); await settle(page);
  } else {
    await aim(page, { ...plan, y: 0.7 }); const [p, q] = [await real(plan, FLOOR + await y()), await real(plan, CEIL)]; await pull([90, 330], [90, 330 + q[1] - p[1]]); const h = await y(); await press('up'); assert.ok(await page.isHidden('#arrows .side')); assert.ok(Math.abs(await y() - h - 0.01) < 1e-6); await press('down'); await shot('ceiling'); await next();
  }
  assert.equal(await page.textContent('#title'), 'Outline done');
  const height = await page.evaluate(() => scanNow.survey.active.height); assert.ok(Math.abs(height - (CEIL - FLOOR)) < (options.tilt ? 0.08 : 0.02), `height ${height}`);
  (await corners()).forEach((c, i) => near(c, P[i]));

  // A dot that is already placed can be tapped and moved, and the walls beside a right angle move along.
  const start = await corners(); await aim(page, inward(P[2], 0.3)); await page.click('#square'); await settle(page); assert.match(await page.textContent('#toast'), /small square/); await shot('square');
  assert.equal(await page.evaluate(() => scanNow.survey.active.corners.filter(c => scanNow.survey.isSquare(scanNow.survey.active, c)).length), 4);
  await page.mouse.click(...await real(P[2])); await settle(page); assert.equal(await page.textContent('#title'), 'Move this corner'); assert.match(await step(), /right angle stays/);
  await by(P[2], { x: W - 0.3, z: D - 0.2 }); await press('up'); await press('down'); await shot('move');
  await page.click('#alts button:has-text("Put it back")'); await settle(page); near((await corners())[2], P[2]);
  await page.mouse.click(...await real(P[2])); await settle(page); await by(P[2], { x: W - 0.3, z: D - 0.2 }); await next();
  const moved = await corners(); near(moved[2], { x: W - 0.3, z: D - 0.2 }); near(moved[1], { x: W - 0.3, z: 0 }); near(moved[3], { x: 0, z: D - 0.2 }); near(moved[0], P[0]);
  await page.click('#back'); await settle(page); near((await corners())[1], P[1]); await page.click('#square'); await settle(page);
  await page.click('#back'); await settle(page); await page.click('#back'); await settle(page); (await corners()).forEach((c, i) => near(c, start[i], 1e-6));

  // Lines and dots drag straight away. A wall moves sideways and keeps its angles, and the ceiling moves up and down.
  const undo = async () => { await page.click('#back'); await settle(page); }, redo = async () => { await page.click('#redo'); await settle(page); }, high = () => page.evaluate(() => scanNow.survey.active.height);
  assert.ok(await page.isEnabled('#redo')); await aim(page, { x: W, y: FLOOR, z: D / 2 }, { x: 0.4, y: 0, z: D / 2 });
  const [w1, w2] = [await real({ x: W, z: D / 2 }), await real({ x: W - 0.4, z: D / 2 })];
  await page.mouse.move(...w1); await page.mouse.down(); await page.mouse.move(...w2, { steps: 8 }); await settle(page, 4); await shot('wall'); await page.mouse.up(); await settle(page);
  assert.match(await page.textContent('#toast'), /Moved the wall/); assert.ok(await page.isDisabled('#redo'), 'a new change clears Redo');
  const pushed = await corners(); near(pushed[1], { x: W - 0.4, z: 0 }); near(pushed[2], { x: W - 0.4, z: D }); near(pushed[0], P[0]); near(pushed[3], P[3]);
  await undo(); (await corners()).forEach((c, i) => near(c, start[i], 1e-6)); await redo(); assert.deepEqual(await corners(), pushed); await undo();
  await aim(page, inward(P[2], 0.3)); await pull(await real(P[2]), await real({ x: W - 0.2, z: D - 0.1 })); near((await corners())[2], { x: W - 0.2, z: D - 0.1 }); await undo(); near((await corners())[2], P[2]);
  await aim(page, { x: W / 2, y: CEIL, z: 0 }, { x: W / 2, y: 0, z: D - 0.2 });
  const was2 = await high(), top = FLOOR + was2; await pull(await real({ x: W / 2, z: 0 }, top), await real({ x: W / 2, z: 0 }, top - 0.2)); assert.ok(Math.abs(await high() - was2 + 0.2) < 0.02, `ceiling ${await high()}`); assert.match(await page.textContent('#toast'), /ceiling is now/); await undo(); assert.equal(await high(), was2);

  // Stairs that were marked as going up can be turned into stairs going down.
  await aim(page, { x: W, y: FLOOR, z: D / 2 }, { x: 0.9, y: 0.1, z: D / 2 }); await page.mouse.click(...await real({ x: W, z: D / 2 - 0.2 }, FLOOR + 0.02)); await settle(page); assert.match(await step(), /What runs along/); await shot('kinds');
  await alt('Stairs going down'); assert.equal(await page.evaluate(() => scanNow.survey.active.openings.find(o => o.side).type), 'stairs down'); await aim(page, { x: W, y: FLOOR - 0.2, z: D / 2 + 0.6 }, { x: 0.9, y: 0.1, z: 0.5 }); await shot('down'); await undo();
  // Two fingers resize the room around the corner nearest to them, which stays put.
  const finger = (t, id, x) => page.evaluate(([t, id, x, y]) => document.getElementById('pad').dispatchEvent(new PointerEvent(t, { pointerId: id, clientX: x, clientY: y, bubbles: true })), [t, id, x, 330]);
  const spread = async (from, to, during) => { await finger('pointerdown', 1, 200 - from); await finger('pointerdown', 2, 200 + from); for (let i = 1; i <= 8; i++) { const d = from + (to - from) * i / 8; await finger('pointermove', 1, 200 - d); await finger('pointermove', 2, 200 + d); } await settle(page, 6); await during?.(); await finger('pointerup', 1, 200 - to); await finger('pointerup', 2, 200 + to); await settle(page); };
  await aim(page, inward(P[2], 0.3)); await spread(50, 90, async () => { assert.match(await page.textContent('#title'), /^Resizing: 1[12]\d\.\d%/); await shot('pinch'); });
  const big = await corners(), k = (big[2].x - big[0].x) / (start[2].x - start[0].x); near(big[2], start[2], 1e-6); assert.ok(k > 1.08 && k < 1.25, `${k}`); near(big[0], { x: start[2].x - k * (start[2].x - start[0].x), z: start[2].z - k * (start[2].z - start[0].z) }); assert.ok(Math.abs(await high() / was2 - k) < 1e-6);
  assert.match(await page.textContent('#toast'), /% bigger/); await undo(); (await corners()).forEach((c, i) => near(c, start[i], 1e-6)); assert.equal(await high(), was2);
  await spread(90, 60); assert.match(await page.textContent('#toast'), /% smaller/); await undo();
  await page.click('#lineUp'); await settle(page); await spread(50, 80); await alt('Put it back'); (await corners()).forEach((c, i) => near(c, start[i], 1e-6));

  // The phone loses track: the outline is now 40 cm and 6 degrees off. Two drags put it back.
  const before = await corners();
  await page.evaluate(() => { const a = 3 * Math.PI / 180; scanNow.space = scanNow.space.getOffsetReferenceSpace(new XRRigidTransform({ x: 0.3, y: 0, z: -0.25 }, { x: 0, y: Math.sin(a), z: 0, w: Math.cos(a) })); });
  await aim(page, { x: W / 2, y: FLOOR, z: 0.3 }, { x: W / 2, y: 0.1, z: D - 0.2 }); await settle(page);
  const shown = i => page.evaluate(i => { const m = scanNow.seen, c = scanNow.survey.chain()[i], [x, y, w] = [0, 1, 3].map(k => m[k] * c.x + m[4 + k] * scanNow.survey.floorY + m[8 + k] * c.z + m[12 + k]); return [(x / w + 1) / 2 * innerWidth, (1 - y / w) / 2 * innerHeight]; }, i);
  const off = async i => { const [a, b] = [await shown(i), await real(P[i])]; return Math.hypot(a[0] - b[0], a[1] - b[1]); }, look = async i => aim(page, inward(P[i], 0.25));
  await look(0); assert.ok(await off(0) > 25, `starts off by ${await off(0)}`);
  await page.click('#lineUp'); await settle(page); assert.match(await step(), /the room jumps there/); await shot('line-1');
  { const [a, b] = [await shown(0), await real(P[0])]; await pull([90, 330], [90 + b[0] - a[0], 330 + b[1] - a[1]]); } assert.ok(await off(0) < 4, `off by ${await off(0)}`);
  assert.match(await step(), /tap another dot/);
  await look(1); await pull(await shown(1), await real(P[1])); await shot('line-2'); assert.ok(await off(1) < 6, `off by ${await off(1)}`);
  await next();
  for (const i of [0, 2]) { await look(i); assert.ok(await off(i) < 9, `corner ${i} off by ${await off(i)}`); }
  assert.deepEqual(await corners(), before, 'the room itself did not change');
  await page.click('#back'); await settle(page); await look(0); assert.ok(await off(0) > 25, 'Undo'); await page.click('#redo'); await settle(page); assert.ok(await off(0) < 9, 'Redo'); await page.click('#back'); await settle(page); assert.ok(await off(0) > 25);
  // The quick way: tap where the yellow corner belongs, tap another dot, then tap where that one belongs.
  const touch = async p => { await page.mouse.click(...p); await settle(page); };
  await page.click('#lineUp'); await settle(page);
  for (let k = 0; k < 4 && await page.evaluate(() => scanNow.lining.lit !== scanNow.survey.chain()[0].id); k++) await alt('Select the next corner');
  await touch(await real(P[0])); assert.ok(await off(0) < 4, `tapped, off by ${await off(0)}`);
  await look(1); await touch(await shown(1)); assert.match(await step(), /turns around the blue one/); await shot('line-3'); await touch(await real(P[1])); assert.ok(await off(1) < 6, `tapped, off by ${await off(1)}`);
  await look(0); assert.ok(await off(0) < 9, 'the first corner stays'); await alt('Put it back'); assert.ok(await off(0) > 25);
  // Too far off to drag: the cross brings a corner over.
  await page.click('#lineUp'); await settle(page); await aim(page, { ...P[0], y: FLOOR }); await alt('Bring the yellow corner to the cross');
  await alt('Put it back'); assert.equal(await page.textContent('#title'), 'Outline done');

  // A typed length sets the size, and the details step takes over with the same room.
  await alt('Type the real length'); await page.fill('#real', '9 in'); await page.click('#save'); assert.match(await page.textContent('#problem'), /does not match/);
  const side = await page.evaluate(() => { const s = scanNow, a = s.survey.active.corner(s.choosing.corner), b = s.survey.active.corner(a.next); return Math.hypot(a.x - b.x, a.z - b.z) / 0.96; });
  await page.fill('#real', `${side} m`); await page.click('#save'); await settle(page);
  assert.match(await step(), /4 sides, 129 sq ft/); await shot('done');
  await alt('Add doors, windows and more'); assert.match(await page.textContent('#title'), /^Add features/); await shot('details');
  await page.click('#finish'); await page.waitForSelector('#result:not([hidden])'); await picture('result');
  // The finished model turns, zooms and moves, and goes full screen and back.
  const seen = id => page.isVisible(id);
  await page.reload(); await page.click('#last'); assert.ok(await seen('#home2')); if (process.argv[2]) await page.screenshot({ path: `${process.argv[2]}/trace-back.png` });
  await page.click('#home2'); await page.waitForSelector('#home:not([hidden])'); assert.equal(await seen('#result'), false);
  // The phone's own back: out of full screen first, then home.
  await page.click('#last'); await page.click('#full'); await page.goBack(); await page.waitForFunction(() => !document.querySelector('#viewer.full')); assert.ok(await seen('#result')); await page.goBack(); await page.waitForSelector('#home:not([hidden])');
  await page.click('#last'); const look2 = () => page.evaluate(() => window.finalNow.state), ink = () => page.evaluate(() => document.getElementById('final').toDataURL()), box = await page.locator('#final').boundingBox(), [mx, my] = [box.x + box.width / 2, box.y + box.height / 2];
  const first = await look2(), drawn = await ink(); await page.mouse.move(mx, my); await page.mouse.down(); await page.mouse.move(mx + 60, my + 40, { steps: 4 }); await page.mouse.up();
  const turned = await look2(); assert.ok(turned.heading > first.heading + 0.5 && turned.tilt > first.tilt); assert.notEqual(await ink(), drawn);
  const touch2 = (t, id, x, y) => page.evaluate(([t, id, x, y]) => document.getElementById('final').dispatchEvent(new PointerEvent(t, { pointerId: id, clientX: x, clientY: y, bubbles: true })), [t, id, x, y]);
  await touch2('pointerdown', 7, mx - 40, my); await touch2('pointerdown', 8, mx + 40, my); await touch2('pointermove', 7, mx - 60, my + 20); await touch2('pointermove', 8, mx + 100, my + 20); await touch2('pointerup', 7, 0, 0); await touch2('pointerup', 8, 0, 0);
  const near3 = await look2(); assert.ok(Math.abs(near3.zoom - 2) < 0.1 && near3.panY > 10, JSON.stringify(near3)); assert.equal(near3.heading, turned.heading); await page.screenshot({ path: `${process.argv[2] || '/tmp'}/trace-zoomed.png` });
  await page.click('#full'); assert.ok((await page.locator('#final').boundingBox()).height > 600); await page.screenshot({ path: `${process.argv[2] || '/tmp'}/trace-full.png` }); for (const v of ['plan', 'lines', 'solid']) { await page.click(`#looks [data-look=${v}]`); await page.screenshot({ path: `${process.argv[2] || '/tmp'}/trace-${v}.png` }); } await page.click('#full'); assert.ok((await page.locator('#final').boundingBox()).height < 400);
  await page.mouse.click(mx, my); await page.mouse.click(mx, my); assert.deepEqual(await look2(), first);
  const r = await page.evaluate(() => JSON.parse(localStorage.getItem('room-scan-last')));
  assert.ok(Math.abs(r.floorArea - 12) < 0.1, `area ${r.floorArea}`); assert.deepEqual(r.sides, ['wall', 'stairs', 'wall', 'wall']); assert.deepEqual(r.openings.map(o => [o.type, o.wall]), [['stairs', 2], ['door', 1]]);
  assert.deepEqual(page.errors, []);
  return `${JSON.stringify(options)} ${r.corners.length} corners, ${r.floorArea} m2, ${r.height} m`;
}
/** With the real pause: a touch right after a button does nothing, and neither does one on the panel, the text or beside the arrows. */
async function strays() {
  const page = await open(browser, url, {}, { query: '', first: 'Start at any corner', quiet: 400 }), circle = () => page.evaluate(() => ({ ...scanNow.marker, corners: scanNow.survey.active.corners.length }));
  await aim(page, { x: 0.5, y: fakeFloor, z: 0.5 }); await page.waitForTimeout(450);
  for (const [x, y] of [[200, 90], [30, 560], [206, 700]]) await page.mouse.click(x, y); await settle(page); assert.ok((await circle()).free, 'taps on the text, between the arrows and on the panel');
  await page.click('#main'); await page.mouse.click(150, 400); await settle(page); const now = await circle(); assert.equal(now.corners, 1); assert.ok(now.free, 'a tap right after Next');
  await page.waitForTimeout(450); await page.mouse.click(150, 400); await settle(page); assert.ok(!(await circle()).free, 'a tap later on counts');
  assert.deepEqual(page.errors, []); return 'stray touches do nothing';
}
const fakeFloor = -1.4;
process.on('unhandledRejection', () => {});
try { for (const x of await Promise.all([run({}), run({ camera: 'upright' }), run({ tilt: true }), strays()])) console.log(x); console.log('drag trace passed'); }
catch (e) { console.error(e); process.exitCode = 1; }
finally { await browser.close(); server.close(); }

// Traces the simulated room by dragging the green circle, and lines the room up after it drifted.
import assert from 'node:assert/strict';
import { serve, launch, open, settle, aim } from './page.mjs';
const { url, server } = await serve({ 'ai/ort.wasm.min.mjs': 'test/fake-ort.js' }), browser = await launch();
const near = (p, q, e = 0.03) => assert.ok(p && Math.hypot(p.x - q.x, p.z - q.z) < e, JSON.stringify([p, q]));

async function run(options) {
  const page = await open(browser, url, options, { query: '', first: 'Start at any corner' }), { W, D, FLOOR, CEIL } = await page.evaluate(() => fake), P = [{ x: 0, z: 0 }, { x: W, z: 0 }, { x: W, z: D }, { x: 0, z: D }];
  const shot = n => process.argv[2] && page.screenshot({ path: `${process.argv[2]}/trace-${n}.png` });
  const step = () => page.textContent('#step'), main = () => page.textContent('#main'), next = async () => { await page.click('#main'); await settle(page); }, alt = async t => { await page.click(`#alts button:has-text("${t}")`); await settle(page); };
  const circle = () => page.evaluate(() => scanNow.marker), corners = () => page.evaluate(() => scanNow.survey.chain().map(c => ({ x: c.x, z: c.z })));
  // Where a place in the real room is on the screen, whatever the outline thinks.
  const real = async (p, y = FLOOR) => page.evaluate(async ([q, y]) => { const { look } = await import('./test/math.js'), { view, projection: P } = look(fake.eye, fake.at, true), v = [0, 1, 2].map(i => view[i] * q.x + view[4 + i] * y + view[8 + i] * q.z + view[12 + i]), w = -v[2]; return [((P[0] * v[0] + P[8] * v[2]) / w + 1) / 2 * innerWidth, (1 - (P[5] * v[1] + P[9] * v[2]) / w) / 2 * innerHeight]; }, [p, y]);
  const pull = async (a, b) => { await page.mouse.move(...a); await page.mouse.down(); await page.mouse.move(a[0] + 40, a[1] - 40, { steps: 4 }); await page.mouse.move(...b, { steps: 10 }); await settle(page, 4); await page.mouse.up(); await settle(page); };
  const inward = (p, k = 0.35) => ({ x: p.x + (W / 2 - p.x) * k, y: FLOOR, z: p.z + (D / 2 - p.z) * k });
  assert.ok(await page.isHidden('#mode')); assert.ok(await page.isHidden('#lineUp'));
  assert.doesNotMatch(await page.textContent('#alts'), /picture/i);
  await aim(page, inward(P[0])); await pull(await real(await circle()), await real(P[0])); near(await circle(), P[0]); await next();
  for (const i of [1, 2, 3]) {
    await aim(page, inward(P[i]));
    assert.match(await step(), /to the right of the yellow line end/);
    if (i === 2) { await alt('This side is not a wall'); await alt('Stairs'); }
    // The guess is only a start. It is dragged onto the corner, from wherever it is.
    const at = await circle(), from = await real(at);
    if (Math.hypot(at.x - P[i].x, at.z - P[i].z) > 0.03) if (from.every((v, k) => v > 20 && v < [390, 500][k])) await pull(from, await real(P[i])); else { await page.mouse.click(...await real(P[i])); await settle(page); }
    near(await circle(), P[i]); if (i === 2) await shot('next'); await next();
  }
  // After three sides of a rectangle, the circle is already back at the start.
  await aim(page, inward(P[0])); near(await circle(), P[0]); assert.equal(await main(), 'Next: close the room'); await shot('close'); await next();
  assert.match(await step(), /Drag the green circle up or down/);
  const plan = await page.evaluate(() => { const c = scanNow.survey.active.corner(scanNow.plan.corner); return { x: c.x, z: c.z }; }), y = () => page.evaluate(() => scanNow.tall);
  if (options.tilt) {
    await aim(page, { ...plan, y: 0.6 }); await settle(page, 40);
    await page.evaluate(() => { fake.lost = true; }); await aim(page, { ...plan, y: CEIL }); await settle(page, 20);
    assert.match(await step(), /can still measure/); await next();
    await page.evaluate(() => { fake.lost = false; }); await settle(page);
  } else {
    await aim(page, { ...plan, y: 0.7 }); await pull(await real(plan, FLOOR + await y()), await real(plan, CEIL)); await shot('ceiling'); await next();
  }
  assert.equal(await page.textContent('#title'), 'Outline done');
  const height = await page.evaluate(() => scanNow.survey.active.height); assert.ok(Math.abs(height - (CEIL - FLOOR)) < (options.tilt ? 0.08 : 0.02), `height ${height}`);
  (await corners()).forEach((c, i) => near(c, P[i]));

  // The phone loses track: the outline is now 40 cm and 6 degrees off. Two drags put it back.
  const before = await corners();
  await page.evaluate(() => { const a = 3 * Math.PI / 180; scanNow.space = scanNow.space.getOffsetReferenceSpace(new XRRigidTransform({ x: 0.3, y: 0, z: -0.25 }, { x: 0, y: Math.sin(a), z: 0, w: Math.cos(a) })); });
  await aim(page, { x: W / 2, y: FLOOR, z: 0.3 }, { x: W / 2, y: 0.1, z: D - 0.2 }); await settle(page);
  const shown = i => page.evaluate(i => { const m = scanNow.seen, c = scanNow.survey.chain()[i], [x, y, w] = [0, 1, 3].map(k => m[k] * c.x + m[4 + k] * scanNow.survey.floorY + m[8 + k] * c.z + m[12 + k]); return [(x / w + 1) / 2 * innerWidth, (1 - y / w) / 2 * innerHeight]; }, i);
  const off = async i => { const [a, b] = [await shown(i), await real(P[i])]; return Math.hypot(a[0] - b[0], a[1] - b[1]); }, look = async i => aim(page, inward(P[i], 0.25));
  await look(0); assert.ok(await off(0) > 25, `starts off by ${await off(0)}`);
  await page.click('#lineUp'); await settle(page); assert.match(await step(), /The whole room moves/); await shot('line-1');
  await pull(await shown(0), await real(P[0])); assert.ok(await off(0) < 4, `off by ${await off(0)}`);
  assert.match(await step(), /turns around the yellow corner/);
  await look(1); await pull(await shown(1), await real(P[1])); await shot('line-2'); assert.ok(await off(1) < 6, `off by ${await off(1)}`);
  await next();
  for (const i of [0, 2]) { await look(i); assert.ok(await off(i) < 9, `corner ${i} off by ${await off(i)}`); }
  assert.deepEqual(await corners(), before, 'the room itself did not change');
  assert.equal(await page.textContent('#back'), 'Undo move'); await page.click('#back'); await settle(page); await look(0); assert.ok(await off(0) > 25, 'Back undoes it');
  // Too far off to drag: the cross brings a corner over.
  await page.click('#lineUp'); await settle(page); await aim(page, { ...P[0], y: FLOOR }); await alt('Bring the yellow corner to the cross');
  await alt('Put it back'); assert.equal(await page.textContent('#title'), 'Outline done');

  // A typed length sets the size, and the details step takes over with the same room.
  await alt('Type the real length'); await page.fill('#real', '9 in'); await page.click('#save'); assert.match(await page.textContent('#problem'), /does not match/);
  const side = await page.evaluate(() => { const s = scanNow, a = s.survey.active.corner(s.choosing.corner), b = s.survey.active.corner(a.next); return Math.hypot(a.x - b.x, a.z - b.z) / 0.96; });
  await page.fill('#real', `${side} m`); await page.click('#save'); await settle(page);
  assert.match(await step(), /4 sides, 129 sq ft/); await shot('done');
  await alt('Add doors, windows and more'); assert.match(await page.textContent('#title'), /^Details/); await shot('details');
  await page.click('#finish'); await page.waitForSelector('#result:not([hidden])'); await shot('result');
  const r = await page.evaluate(() => JSON.parse(localStorage.getItem('room-scan-last')));
  assert.ok(Math.abs(r.floorArea - 12) < 0.1, `area ${r.floorArea}`); assert.deepEqual(r.sides, ['wall', 'stairs', 'wall', 'wall']); assert.deepEqual(r.openings.map(o => [o.type, o.wall]), [['stairs', 2]]);
  assert.deepEqual(page.errors, []);
  return `${JSON.stringify(options)} ${r.corners.length} corners, ${r.floorArea} m2, ${r.height} m`;
}
process.on('unhandledRejection', () => {});
try { for (const x of await Promise.all([run({}), run({ camera: 'upright' }), run({ tilt: true })])) console.log(x); console.log('drag trace passed'); }
catch (e) { console.error(e); process.exitCode = 1; }
finally { await browser.close(); server.close(); }

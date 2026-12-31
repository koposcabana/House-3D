// Walks the simulated room through the real page. Run: node test/e2e.mjs [folder for screenshots]
import assert from 'node:assert/strict';
import { serve, launch, open as openPage, settle, aim, claude } from './page.mjs';
const shots = process.argv[2], { url, server } = await serve({ 'ai/ort.wasm.min.mjs': 'test/fake-ort.js' }), browser = await launch(), open = (options, more) => openPage(browser, url, options, more);
const step = page => page.textContent('#step');
const near = (a, b, e) => assert.ok(Math.abs(a - b) < e, `${a} should be ${b}`);
const near2 = (a, b) => assert.ok(Math.hypot(a[0] - b[0], a[1] - b[1]) < 0.01, `${a} should be ${b}`);
const shot = (page, n) => shots && page.screenshot({ path: `${shots}/${n}.png` });

const page = await open({ camera: 'upright' }, { mode: null }), { S, W, D, FLOOR, CEIL } = await page.evaluate(() => fake);
const floor = [[0, 0], [W, 0], [W, D], [0, D]], main = () => page.textContent('#main'), alt = text => page.click(`#alts button:has-text("${text}")`);
const at = ([x, z], y = FLOOR) => ({ x, y, z });
const tap = async () => { await page.click('#main'); await settle(page); };

assert.equal(await page.textContent('#mode'), 'Manual', 'manual unless changed during a scan');
await aim(page, at(floor[0]));
assert.equal(await main(), 'Next: accept corner 1');
await tap();
assert.match(await step(page), /^Tilt further up/);
assert.ok(await page.isDisabled('#main'));
await aim(page, at(floor[0], CEIL - 0.1)); await shot(page, '0-ceiling');
await aim(page, at(floor[0], CEIL)); await tap();
for (const i of [1, 2]) { await aim(page, at(floor[i])); assert.equal(await main(), `Next: accept corner ${i + 1}`); if (i === 2) await shot(page, '1-corner'); await tap(); }
// Back removes only the last corner, and the hidden-corner option marks it from the ceiling.
await page.click('#back'); await settle(page);
assert.equal(await main(), 'Next: accept corner 3');
await alt('Corner hidden?'); await aim(page, at(floor[2], CEIL)); await tap();
await alt('Aim at the floor');
await aim(page, at(floor[3])); await tap();
await aim(page, at(floor[0])); assert.equal(await main(), 'Close the room'); await tap();

// From here a stand-in person does only what each prompt says.
let fixed = false, stepX = 0;
const seen = new Set();
for (let turn = 0; turn < 150; turn++) {
  const text = await step(page), wall = Number(text.match(/^Wall (\d)/)?.[1]) - 1;
  if (!(wall >= 0)) break;
  seen.add(text.replace(/^Wall \d of \d: /, ''));
  const center = [W / 2, D / 2];
  if (/turn (left|right)/.test(text)) {
    await page.evaluate(sign => { const e = fake.eye, a = Math.atan2(fake.at.z - e.z, fake.at.x - e.x) + sign * 0.35; fake.at = { x: e.x + Math.cos(a), y: -0.2, z: e.z + Math.sin(a) }; }, /right/.test(text) ? 1 : -1);
    await settle(page);
  } else if (/tilt|sideways/.test(text)) {
    if (turn < 12) await shot(page, '2-wall');
    const a = floor[wall], b = floor[(wall + 1) % 4], len = Math.hypot(b[0] - a[0], b[1] - a[1]), u = [(b[0] - a[0]) / len, (b[1] - a[1]) / len];
    if (/sideways/.test(text)) {
      stepX = stepX > 0.8 ? -1 : stepX + 0.7;
      await page.evaluate(([x, z]) => { const e = fake.eye; fake.at = { x: fake.at.x + x - e.x, y: fake.at.y, z: fake.at.z + z - e.z }; fake.eye = { x, y: 0, z }; }, [center[0] + u[0] * stepX, center[1] + u[1] * stepX]);
      await settle(page);
    }
    for (const y of [-0.9, 0.5]) { await page.evaluate(k => { fake.at = { ...fake.at, y: k }; }, y); await settle(page); }
  } else if (/lines sit/.test(text)) {
    if (wall === 1 && !fixed) { // say no once: shift corner 2 and put it back
      fixed = true;
      await alt('No, fix'); await settle(page);
      assert.match(await step(page), /corner at the blue line in the right spot/);
      await shot(page, '3-fix'); await aim(page, at(floor[1])); await tap();
      await alt('This corner is fine'); await settle(page);
      assert.match(await step(page), /^Wall 1 of 4/, 'wall 1 shares the moved corner, so it is checked again');
    } else { if (wall === 3) await shot(page, '3-confirm'); await tap(); }
  } else assert.fail(`no rule for: ${text}`);
}
console.log([...seen].join(' | '));

assert.match(await step(page), /^Measure wall [13]/);
// The wall to measure is named in the view, lit up, and found by turning.
const target = Number((await step(page)).match(/wall (\d)/)[1]) - 1, middle = k => ({ x: (floor[k][0] + floor[(k + 1) % 4][0]) / 2, y: -0.2, z: (floor[k][1] + floor[(k + 1) % 4][1]) / 2 });
await aim(page, middle((target + 1) % 4)); assert.match(await step(page), /Turn left to see it/);
await aim(page, middle(target)); assert.doesNotMatch(await step(page), /Turn/);
assert.equal(await page.textContent('#wallTag:not([hidden])'), `Wall ${target + 1}`);
await shot(page, '4-wall');
await page.click('#live'); await settle(page); assert.ok(await page.isHidden('#controls'));
const picture = () => page.evaluate(() => document.getElementById('mapCanvas').toDataURL());
const flat = await picture();
await page.mouse.move(100, 400); await page.mouse.down(); await page.mouse.move(180, 460, { steps: 5 }); await page.mouse.up();
assert.notEqual(await picture(), flat, 'dragging turns it');
await shot(page, '4-map');
await page.click('#closeMap'); assert.ok(await page.isVisible('#controls')); assert.ok(await page.isHidden('#map'));
await page.click('#main'); await settle(page);
await page.fill('#real', '4'); await page.click('#save');
assert.match(await page.textContent('#problem'), /Include a unit/);
await shot(page, '4-measure');
await page.fill('#real', '4 m'); await page.click('#save'); await settle(page);
assert.match(await step(page), /^One more/);
await alt('Measure something else'); await aim(page, at(floor[1])); await tap(); await aim(page, at(floor[2])); await page.click('#main'); await settle(page);
await page.fill('#real', '3 m'); await page.click('#save'); await settle(page);
assert.equal(await main(), 'Add details');
await page.evaluate(() => { fake.lost = true; });
await settle(page);
assert.match(await step(page), /lost its place/);
assert.ok(await page.isHidden('#main'));
await page.evaluate(() => { fake.lost = false; });
await settle(page);
// Doors, windows and stairs, on the same room. The first picture asks for the key.
const traced = await page.evaluate(() => JSON.parse(localStorage.getItem('room-scan-last'))), press = async a => { await page.click(`#controls button[data-action="${a}"]`); await settle(page); };
const calls = [];
await claude(page, { height: CEIL - FLOOR, rooms: [{ name: 'office', poly: floor }], openings: [{ type: 'door', rooms: [0], at: [[[W, 1], [W, 1.8]]] }, { type: 'window', rooms: [0], at: [[[1, 0], [2, 0]]] }], fixtures: [{ type: 'outlet', at: [3, 0.4, 0] }, { type: 'light switch', at: [W, 1.2, 2] }] }, FLOOR, { calls });
await page.click('#main'); await settle(page);
assert.match(await page.textContent('#title'), /^Add features/); assert.ok(await page.isHidden('#mode')); assert.ok(await page.isHidden('#square'));
assert.match(await step(page), /from anywhere/); assert.ok(await page.isHidden('#wallTag'));
await press('take'); assert.ok(await page.isVisible('#keyDialog')); await shot(page, '6-key');
await page.fill('#keyLater', 'x'); await page.click('#keyDialog button:has-text("Save")'); assert.match(await page.textContent('#keyProblem'), /does not look/);
await page.fill('#keyLater', `sk-ant-${'x'.repeat(30)}`); await page.click('#keyDialog button:has-text("Save")'); assert.ok(await page.isHidden('#keyDialog'));
// Pictures from anywhere, one after the other, without waiting for Claude in between.
const views = [[W, D / 2], [W, 0.6], [W / 2, 0], [0.8, 0], [W - 0.6, 0], [W, D - 0.7]];
for (const [i, [x, z]] of views.entries()) {
  await aim(page, { x, y: FLOOR + 1, z }, { x: 1, y: 0, z: D - 0.6 });
  await page.click('#controls button[data-action=take]');
  for (let k = 0; calls.length <= i && k < 200; k++) await new Promise(r => setTimeout(r, 20));
  assert.equal(calls.length, i + 1, `picture ${i + 1}: ${await step(page)}`); await settle(page);
  if (i === 2) { await shot(page, '6-doors'); assert.equal(await page.textContent('#main'), 'Take picture'); }
}
await page.waitForFunction(n => !scanNow.reading.length && scanNow.survey.photos.length === n, views.length, { timeout: 8000 }); await settle(page);
// Undo takes the last picture out, and Redo brings it back.
await page.click('#back'); await settle(page); assert.equal(await page.evaluate(() => scanNow.survey.photos.length), views.length - 1); await page.click('#redo'); await settle(page); assert.equal(await page.evaluate(() => scanNow.survey.photos.length), views.length);
// What Claude suggests waits until the person wants to check it, at the latest when they are done.
let asked = 0; await press('finish'); assert.match(await page.textContent('#toast'), /Check these first/); await press('later'); await press('check');
while (await page.evaluate(() => scanNow.survey.waiting.length)) { const { type, at: q } = await page.evaluate(() => scanNow.survey.waiting[0].item); await aim(page, { x: q.x, y: FLOOR + q.h, z: q.z }); assert.match(await step(page), new RegExp(`${type} on wall [12]\\. Is it in the right place`)); if (!asked++) await shot(page, '7-check'); await press('hintYes'); }
assert.match(await step(page), /1 outlet/); assert.match(await step(page), /1 light switch/);
assert.ok(calls.length && calls.every(c => c.q.output_config.format.schema.properties.fixtures));
assert.match(await step(page), /1 door/); assert.match(await step(page), /1 window/);
// Turning here keeps the traced walls and turns the view of them, around the corner in the cross.
const V0 = { x: W, y: FLOOR, z: D }, sees = () => page.evaluate(() => ({ c: scanNow.camera, d: scanNow.ray.dir, corners: JSON.stringify(scanNow.survey.active.corners) }));
await aim(page, V0, { x: W / 2, y: 0, z: D / 2 });
const was = await sees(), box = await page.locator('#turn').boundingBox();
await page.mouse.move(box.x + 28, box.y + 28); await page.mouse.down(); await page.mouse.move(box.x + 28, box.y + 128, { steps: 8 }); await settle(page);
assert.match(await step(page), /ringed corner/); await shot(page, '6-turn');
await page.mouse.up(); await settle(page);
const now = await sees(), spin = v => Math.atan2(v[1], v[0]) * 180 / Math.PI, arm = s => [s.c.x - W, s.c.z - D], gone = spin(arm(was)) - spin(arm(now));
assert.ok(gone > 10 && gone < 15, `turned ${gone}`); assert.equal(now.corners, was.corners);
const k = (now.c.y - FLOOR) / -now.d.y; near2([now.c.x + k * now.d.x, now.c.z + k * now.d.z], [W, D]);
await page.click('#back:has-text("Undo")'); await settle(page); near2(arm(await sees()), arm(was));
// Marking by hand: a wide opening on wall 3, undone once, and stairs.
const V = (x, y, z) => ({ x, y, z }), eye = V(W / 2, 0, D / 2);
await press('trace'); await shot(page, '6-kinds'); await press('group:opening'); await press('trace:wide opening');
await aim(page, V(3, FLOOR + 0.02, D), eye); await press('point');
await aim(page, V(W, 0.3, 1.5)); await press('point'); assert.match(await page.textContent('#toast'), /same wall/);
await aim(page, V(1, FLOOR + 2.1, D)); await shot(page, '6-mark'); await press('point');
assert.match(await step(page), /1 wide opening/);
await page.click('#back'); await settle(page); assert.doesNotMatch(await step(page), /wide opening/);
await press('trace'); await press('group:opening'); await press('trace:stairs');
await aim(page, V(0.3, FLOOR, 1)); await press('point'); await aim(page, V(0.3, FLOOR, 2)); await press('point');
assert.match(await step(page), /stairs/);
// Heights can be typed while pointing at the lower part of a wall. Taken back again.
const start0 = async t => { await press('trace'); await press('group:shape'); await press(`trace:${t}`); };
await start0('ceiling at a corner'); await aim(page, V(W, FLOOR, 0), eye); await press('typeTop'); await page.fill('#real', '2 m'); await page.click('#save'); await settle(page);
near(await page.evaluate(() => Object.values(scanNow.survey.active.extras.at(-1).tops)[0]), 2 * S, 0.01); await page.click('#back'); await settle(page);
// An attic: knee walls 1 and 3, a ridge between walls 2 and 4, one corner put back up, a half wall and two outlets.
const start = async (g, t) => { await press('trace'); await press(`group:${g}`); await press(`trace:${t}`); }, mark = async (x, h, z) => { await aim(page, V(x, FLOOR + h, z)); await press('point'); };
await start('shape', 'knee wall'); await mark(2, 1.2, 0); await start('shape', 'knee wall'); await mark(2, 1.2, D);
await start('shape', 'ceiling ridge or fold'); await mark(W, 2.6, D / 2); await aim(page, V(0, FLOOR + 2.6, D / 2)); await shot(page, '7-ridge'); await press('point');
await start('shape', 'ceiling at a corner'); await aim(page, V(0, FLOOR + 1.5, 0)); await shot(page, '7-corner'); await press('point');
await start('shape', 'half wall'); await mark(0.05, 0, 2); await mark(1.2, 0, 2.05); await aim(page, V(1.2, FLOOR + 1.05, 2)); await press('point'); await aim(page, V(1.2, FLOOR + 1.05, 2)); await press('point'); assert.match(await page.textContent('#toast'), /same edge/); await aim(page, V(0.8, FLOOR + 1.05, 2.15)); await shot(page, '7-half'); await press('point');
// A second one with the standard thickness, taken back.
await start('shape', 'half wall'); await mark(2, 0, 2.2); await mark(3, 0, 2.2); await mark(3, 1, 2.2); await press('usualThick'); assert.match(await step(page), /2 half walls/); await page.click('#back'); await settle(page);
await start('fixture', 'outlet'); await mark(1, 0.3, D); await mark(2.5, 0.3, D); await shot(page, '7-outlets'); await mark(3, 0.3, D); await page.click('#back'); await settle(page);
assert.match(await step(page), /Marked: 2/); await press('untrace');
assert.match(await step(page), /3 outlets/); assert.match(await step(page), /1 half wall/);
await page.click('#live'); await settle(page); await shot(page, '6-map'); await page.click('#closeMap');
await page.click('#controls button[data-action=finish]');
await page.waitForSelector('#result:not([hidden])');
await page.evaluate(() => { document.getElementById('gl').style.display = 'none'; });
if (shots) await page.screenshot({ path: `${shots}/5-result.png`, fullPage: true });
const r = await page.evaluate(() => JSON.parse(localStorage.getItem('room-scan-last')));
console.log(JSON.stringify(r));
[4, 3, 4, 3].forEach((l, i) => near(r.walls[i].length, l, 0.02));
near(r.height, 2.5, 0.02); near(r.floorArea, 12, 0.1); near(r.scaleFactor, 1 / S, 0.005); near(r.checkErrorPercent, 0, 0.5);
assert.deepEqual([r.corners, r.walls.map(w => w.length)], [traced.corners, traced.walls.map(w => w.length)], 'photos never change the traced shape');
assert.deepEqual(r.openings.map(o => [o.type, o.wall]), [['door', 2], ['window', 1], ['stairs', 4]].sort((a, b) => r.openings.findIndex(o => o.type === a[0]) - r.openings.findIndex(o => o.type === b[0])));
const q = 1 / S;
[1.5, 1.2, 1.2, 1.2].forEach((h, i) => near(r.ceiling.corners[i], h * q, 0.03));
near(r.ceiling.folds[0].fromHeight, 2.6 * q, 0.03); near(r.ceiling.folds[0].from[1], D / 2 * q, 0.03);
near(r.halfWalls[0].length, 1.2 * q, 0.05); near(r.halfWalls[0].height, 1.05 * q, 0.03); near(r.halfWalls[0].thickness, 0.15 * q, 0.03); assert.equal(r.halfWalls.length, 1); near(r.halfWalls[0].corners[3][1] - r.halfWalls[0].corners[0][1], 0.15 * q, 0.03); near(r.halfWalls[0].from[0], 0, 0.01); near(r.halfWalls[0].from[1], r.halfWalls[0].to[1], 0.01);
assert.deepEqual(r.fixtures.map(f => [f.type, f.wall]).sort(), [['light switch', 2], ['outlet', 1], ['outlet', 3], ['outlet', 3]]);
for (const f of r.fixtures) near(f.height, (f.type === 'outlet' ? f.wall === 1 ? 0.4 : 0.3 : 1.2) * q, 0.06);
assert.match(await page.textContent('#found'), /Outlets: 3, on wall 1, wall 3 \(2\)/); assert.match(await page.textContent('#summary'), /Ceiling from/);
const found = t => r.openings.find(o => o.type === t);
near(found('door').width, 0.8 / S, 0.12); near(found('window').width, 1 / S, 0.12); near(found('stairs').width, 1 / S, 0.05);
assert.match(await page.textContent('#found'), /Door on wall 2/); assert.ok(!JSON.stringify(r).includes('sk-ant'));
assert.ok(r.walls.every(w => w.confirmed));
assert.ok(r.walls[0].blocked > 0, 'sofa counted as blocking');
assert.equal(r.walls[1].measured, 0, 'blank wall never reports measured depth');
await page.reload();
await page.click('#last');
assert.ok(await page.isVisible('#result'), 'last scan reopens');
assert.deepEqual(page.errors, []);

// A phone without anchors or depth still works.
const bare = await open({ bare: true });
await aim(bare, at(floor[0])); await bare.click('#main'); await settle(bare);
// Losing the place on a plain ceiling: this phone has no tilt to go by, so the height can be typed.
await bare.evaluate(() => { fake.lost = true; }); await settle(bare);
assert.match(await bare.textContent('#step'), /cannot follow this plain ceiling/);
await bare.click('#main'); await settle(bare); await bare.fill('#real', '3 in'); await bare.click('#save'); assert.match(await bare.textContent('#problem'), /does not look like/);
await bare.fill('#real', '8 ft'); await bare.click('#save'); await bare.evaluate(() => { fake.lost = false; }); await settle(bare);
assert.match(await bare.textContent('#title'), /Other corners/); near(await bare.evaluate(() => scanNow.room.height), 2.438, 0.01);
await bare.click('#back'); await settle(bare); assert.match(await bare.textContent('#title'), /Ceiling height/);
await aim(bare, at(floor[0], FLOOR + 1.2)); assert.ok(await bare.isDisabled('#main'));
await bare.click('#alts button:has-text("low or slanted")'); await settle(bare);
await bare.click('#main'); await settle(bare); assert.match(await bare.textContent('#title'), /Other corners/);
await bare.click('#finish');
await bare.waitForSelector('#result:not([hidden])');
assert.deepEqual(bare.errors, []);
await browser.close(); server.close();
console.log('end-to-end passed');

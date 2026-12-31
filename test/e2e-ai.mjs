// Scans the simulated room by aiming only, never tapping, with the camera and corner finder on.
import assert from 'node:assert/strict';
import { serve, launch, open, settle, aim } from './page.mjs';
const { url, server } = await serve({ 'ai/ort.wasm.min.mjs': 'test/fake-ort.js' }), browser = await launch();
const pause = ms => new Promise(r => setTimeout(r, ms)), text = (page, id) => page.textContent(id);

async function scan(camera, browser) {
  const page = await open(browser, url, { camera });
  await page.waitForFunction(() => /is ready/.test(document.getElementById('ai').textContent), null, { timeout: 15000 });
  const { W, D, FLOOR, CEIL } = await page.evaluate(() => { fake.sofa = false; return fake; }), F = [[0, 0], [W, 0], [W, D], [0, D]];
  const until = re => page.waitForFunction(r => new RegExp(r).test(document.getElementById('title').textContent + document.getElementById('main').textContent), re, { timeout: 12000 })
    .catch(async () => assert.fail(`wanted ${re}, got: ${await page.textContent('#title')} | ${await page.textContent('#step')} | ${await page.textContent('#main')} | ${page.errors}`));
  // Aim about 10 cm off each time, as a person would.
  const off = ([x, z], y) => ({ x: x + (x ? -0.08 : 0.08), y, z: z + (z ? -0.06 : 0.06) });
  await aim(page, off(F[0], FLOOR)); await until('Step 3');
  await aim(page, off(F[0], CEIL)); await page.waitForFunction(() => /Hold still/.test(document.getElementById('step').textContent), null, { timeout: 8000 });
  if (process.argv[2]) await page.screenshot({ path: `${process.argv[2]}/ai-${camera.replace(' ', '-')}.png` });
  await until('Step 4');
  for (const i of [1, 2]) { await aim(page, off(F[i], FLOOR)); await until(`Next: accept corner ${i + 2}`); }
  // Back must stick: the corner is not marked again until the phone has turned away.
  await page.click('#back'); await until('Next: accept corner 3');
  await new Promise(r => setTimeout(r, 4500));
  assert.equal(await page.textContent('#main'), 'Next: accept corner 3');
  await aim(page, off(F[1], FLOOR)); await settle(page); await aim(page, off(F[2], FLOOR)); await until('Next: accept corner 4');
  await aim(page, off(F[3], FLOOR)); await until('Next: accept corner 5');
  await aim(page, off(F[0], FLOOR)); await until('Close the room');
  await page.click('#main'); await settle(page);
  await page.click('#finish'); await page.waitForSelector('#result:not([hidden])');
  const r = await page.evaluate(() => JSON.parse(localStorage.getItem('room-scan-last')));
  const near = (a, b, e) => assert.ok(Math.abs(a - b) < e, `${a} should be ${b}`);
  r.walls.forEach((w, i) => near(w.length, i % 2 ? D : W, 0.04));
  near(r.height, CEIL - FLOOR, 0.04);
  assert.equal(r.ai.flipped, camera === 'upside down');
  assert.deepEqual(page.errors, []);
  return [camera, r.walls.map(w => w.length), r.height, r.ai];
}
// Assisted waits for a tap and lands on the corner; manual uses the raw aim.
async function modes() {
  const page = await open(browser, url, { camera: 'upright' });
  await page.waitForFunction(() => /is ready/.test(document.getElementById('ai').textContent), null, { timeout: 15000 });
  const { W, FLOOR, CEIL } = await page.evaluate(() => { fake.sofa = false; return fake; });
  await page.click('#mode'); assert.equal(await text(page, '#mode'), 'Assisted');
  await aim(page, { x: 0.15, y: FLOOR, z: 0.12 });
  await page.waitForFunction(() => /Tap Next/.test(document.getElementById('step').textContent), null, { timeout: 8000 });
  await pause(2500);
  assert.equal(await text(page, '#main'), 'Next: accept corner 1', 'assisted never marks by itself');
  await page.click('#main'); await settle(page);
  await aim(page, { x: 0.1, y: CEIL, z: 0.1 });
  await page.waitForFunction(() => /Tap to set/.test(document.getElementById('step').textContent), null, { timeout: 8000 });
  await page.click('#main'); await settle(page);
  await page.click('#mode'); assert.equal(await text(page, '#mode'), 'Manual');
  await aim(page, { x: W - 0.15, y: FLOOR, z: 0.1 }); await pause(2000);
  assert.equal(await text(page, '#main'), 'Next: accept corner 2');
  assert.doesNotMatch(await text(page, '#step'), /green ring|Locked/);
  await page.click('#main'); await settle(page);
  await page.click('#finish'); await page.waitForSelector('#result:not([hidden])');
  const r = await page.evaluate(() => JSON.parse(localStorage.getItem('room-scan-last')));
  assert.deepEqual(r.ai.marks.map(m => [m.mode, m.found]), [['assist', true], ['assist', true], ['manual', false]]);
  assert.ok(Math.abs(r.height - (CEIL - FLOOR)) < 0.04, `height ${r.height}`);
  // Corner 1 landed on the real corner, corner 2 exactly where the cross was.
  assert.ok(Math.abs(r.walls[0].length - Math.hypot(W - 0.15, 0.1)) < 0.04, `wall ${r.walls[0].length}`);
  assert.deepEqual(page.errors, []);
  return ['modes', r.ai];
}
// Corners 12 cm apart: Next takes each one, including one right beside corner 1.
async function close() {
  const page = await open(browser, url, {});
  const { FLOOR, CEIL } = await page.evaluate(() => { fake.sofa = false; return fake; }), next = async want => { assert.equal(await text(page, '#main'), want); await page.click('#main'); await settle(page); };
  await page.click('#mode'); await page.click('#mode');
  await aim(page, { x: 0, y: FLOOR, z: 0.12 }); await next('Next: accept corner 1');
  await aim(page, { x: 0, y: CEIL, z: 0.12 }); await page.click('#main'); await settle(page);
  await aim(page, { x: 0.12, y: FLOOR, z: 0.12 }); await next('Next: accept corner 2');
  assert.ok(await page.isDisabled('#main'), 'a second tap on the same spot does nothing');
  await aim(page, { x: 0.12, y: FLOOR, z: 0 }); await next('Next: accept corner 3');
  await aim(page, { x: 0.02, y: FLOOR, z: 0.02 });
  assert.equal(await text(page, '#main'), 'Close the room');
  await page.click('#alts button:has-text("No, this is another corner")'); await settle(page);
  assert.equal((await page.evaluate(() => new Promise(r => setTimeout(() => r(JSON.parse(localStorage.getItem('room-scan-last'))), 2100)))).corners.length, 4);
  assert.deepEqual(page.errors, []);
  return ['close'];
}
// A pipe boxed into the corner makes three small corners. The person picks each by number.
async function jog() {
  const page = await open(browser, url, { camera: 'upright' });
  await page.waitForFunction(() => /is ready/.test(document.getElementById('ai').textContent), null, { timeout: 15000 });
  const J = 0.35, { FLOOR } = await page.evaluate(j => { fake.sofa = false; fake.jog = j; return fake; }, J), main = () => text(page, '#main');
  const wait = (re, why) => page.waitForFunction(r => new RegExp(r).test(document.getElementById('step').textContent), re, { timeout: 8000 }).catch(async () => assert.fail(`${why}: ${await text(page, '#step')}`));
  await aim(page, { x: J, y: FLOOR, z: J });
  await wait('I see 3 corners', 'offers all three');
  const tags = () => page.evaluate(() => [...document.querySelectorAll('#tags span:not([hidden])')].map(e => { const b = e.getBoundingClientRect(); return { n: e.textContent, look: e.className, x: b.x + b.width / 2, y: b.y + b.height / 2 }; }).sort((a, b) => a.x - b.x));
  let first = await tags();
  await pause(2500);
  // Nothing marks itself or moves while there is a choice.
  assert.deepEqual(await tags(), first);
  assert.equal(first.length, 3);
  assert.equal(first.filter(t => t.look === 'best').length, 1);
  assert.equal(await main(), `Next: accept number ${first.find(t => t.look === 'best').n}`);
  if (process.argv[2]) await page.screenshot({ path: `${process.argv[2]}/ai-pick.png` });
  // Losing track takes the numbers down at once. They come back only once found again.
  await page.evaluate(() => { fake.lost = true; }); await settle(page);
  assert.deepEqual(await tags(), []);
  assert.match(await text(page, '#step'), /lost its place/);
  await pause(3200); assert.match(await text(page, '#step'), /Step back, point at the floor/);
  if (process.argv[2]) await page.screenshot({ path: `${process.argv[2]}/ai-lost.png` });
  await page.evaluate(() => { fake.lost = false; }); await settle(page);
  assert.deepEqual(await tags(), [], 'old places are not trusted');
  await wait('I see 3 corners', 'finds all three again');
  first = await tags();
  // Left to right as seen from the middle of the room: (0, J), (J, J), (J, 0).
  const choose = async n => { await page.click(`#picks button[data-number="${n}"]`); await settle(page); }, next = async () => { await page.click('#main'); await settle(page); };
  const use = async n => { if (await main() !== `Next: accept number ${n}`) await choose(n); assert.equal(await main(), `Next: accept number ${n}`); await next(); };
  // Tapping numbers only moves the highlight, as often as wanted. Next accepts.
  for (const n of [first[0].n, first[1].n, first[2].n].filter(n => n !== first.find(t => t.look === 'best').n)) {
    await choose(n);
    assert.match(await text(page, '#title'), /Step 2/);
    assert.deepEqual((await tags()).map(t => [t.n, t.look]), first.map(t => [t.n, t.n === n ? 'best' : 'faded']));
  }
  if (process.argv[2]) await page.screenshot({ path: `${process.argv[2]}/ai-chosen.png` });
  await use(first[2].n);
  assert.match(await text(page, '#title'), /Step 3/);
  assert.deepEqual((await tags()).map(t => [t.n, t.look]), first.slice(0, 2).map(t => [t.n, 'faded']), 'the others fade');
  if (process.argv[2]) await page.screenshot({ path: `${process.argv[2]}/ai-faded.png` });
  await use(first[0].n); // changed my mind about corner 1
  assert.match(await text(page, '#title'), /Step 3/);
  assert.deepEqual((await tags()).map(t => t.n), first.slice(1).map(t => t.n));
  await page.click('#mode'); await page.click('#mode'); // manual, for the ceiling
  await aim(page, { x: 0, y: 1.1 * 0.96, z: J }); await page.click('#main'); await settle(page);
  await page.click('#mode'); // automatic again
  await aim(page, { x: J, y: FLOOR, z: J });
  await wait('I see 2 corners', 'offers the rest');
  // This time tap the number in the view itself.
  const tag = (await tags()).at(-2);
  await page.mouse.click(tag.x, tag.y); await settle(page);
  assert.equal(await main(), `Next: accept number ${tag.n}`);
  await next();
  assert.equal(await main(), 'Next: accept corner 3');
  assert.deepEqual((await tags()).map(t => t.look), ['faded']);
  await page.click('#finish'); await page.waitForSelector('#result:not([hidden])');
  const r = await page.evaluate(() => JSON.parse(localStorage.getItem('room-scan-last')));
  assert.ok(Math.abs(r.walls[0].length - J) < 0.04, `wall ${r.walls[0].length} should be ${J}`);
  assert.deepEqual(page.errors, []);
  return ['jog', r.walls[0].length, r.ai.marks.map(k => k.what)];
}

// The outline is off; dragging and twisting line it up, and Undo puts it back.
async function align() {
  const page = await open(browser, url, {});
  const { W, D, FLOOR, CEIL } = await page.evaluate(() => { fake.sofa = false; return fake; });
  const at = (x, z, y = FLOOR) => ({ x, y, z }), tap = async () => { await page.click('#main'); await settle(page); };
  await aim(page, at(0, 0)); await tap(); await aim(page, at(0, 0, CEIL)); await tap();
  for (const c of [[W, 0], [W, D], [0, D]]) { await aim(page, at(...c)); await tap(); }
  await aim(page, at(0, 0)); await tap();
  const read = () => page.evaluate(() => new Promise(r => setTimeout(() => r(JSON.parse(localStorage.getItem('room-scan-last'))), 2100)));
  const before = await read();
  // Fingers either side of the cross, on corner 1.
  const touch = (type, id, x, y) => page.evaluate(([t, i, a, b]) => document.getElementById('pad').dispatchEvent(new PointerEvent(t, { pointerId: i, clientX: a, clientY: b, bubbles: true })), [type, id, x, y]);
  const two = async (type, angle, span) => { for (const [id, s] of [[11, 1], [12, -1]]) await touch(type, id, 206 + s * span * Math.cos(angle), 400 + s * span * Math.sin(angle)); };
  await two('pointerdown', 0, 80);
  for (let i = 1; i <= 10; i++) await two('pointermove', i * 0.04, 80);
  await settle(page);
  assert.match(await text(page, '#title'), /Lining up/);
  if (process.argv[2]) await page.screenshot({ path: `${process.argv[2]}/ai-align.png` });
  for (let i = 1; i <= 10; i++) await two('pointermove', 0.4, 80 + i * 4); // spreading does nothing
  await two('pointerup', 0.4, 120); await settle(page);
  assert.equal(await text(page, '#back'), 'Undo move');
  const after = await read(), m = after.realigned[0];
  assert.ok(m.turned > 12 && m.turned < 24, JSON.stringify(m));
  assert.equal(after.walls[0].length, before.walls[0].length);
  assert.ok(Math.abs(Math.atan2(after.corners[1][1], after.corners[1][0]) * 180 / Math.PI - m.turned) < 0.5, 'clockwise seen from above');
  await page.click('#back'); await settle(page);
  assert.equal(await text(page, '#back'), 'Back');
  const undone = await read();
  assert.deepEqual([undone.corners, undone.height, undone.realigned], [before.corners, before.height, []]);
  await page.mouse.move(206, 400); await page.mouse.down(); await page.mouse.move(260, 400, { steps: 6 }); await page.mouse.up(); await settle(page);
  const slid = (await read()).realigned[0];
  assert.ok(slid.slid > 0.1 && slid.turned === 0, JSON.stringify(slid));
  await page.click('#back'); await settle(page);
  // The turn button: up is counterclockwise seen from above, down is clockwise.
  const box = await page.locator('#turn').boundingBox(), mid = [box.x + 28, box.y + 28], turned = [];
  await page.click('#turn'); assert.match(await text(page, '#toast'), /^Hold this/); assert.equal(await text(page, '#back'), 'Back');
  for (const dy of [-60, 100]) {
    await page.mouse.move(...mid); await page.mouse.down(); await page.mouse.move(mid[0], mid[1] + dy, { steps: 8 }); await settle(page); await page.waitForTimeout(200);
    assert.ok(await page.isHidden('#main')); assert.match(await text(page, '#title'), /Lining up/);
    if (process.argv[2]) await page.screenshot({ path: `${process.argv[2]}/ai-arc${dy}.png` });
    await page.mouse.up(); await settle(page);
    const r = await read(); turned.push(r.realigned[0].turned);
    assert.ok(Math.abs(Math.atan2(r.corners[1][1], r.corners[1][0]) * 180 / Math.PI - turned.at(-1)) < 0.5);
    assert.equal(await text(page, '#back'), 'Undo move'); await page.click('#back'); await settle(page);
  }
  assert.ok(turned[0] < -4 && turned[0] > -8 && turned[1] > 10 && turned[1] < 15, `${turned}`);
  assert.deepEqual((await read()).corners, before.corners);
  assert.deepEqual(page.errors, []);
  return ['align', m, slid, turned];
}
// Corners marked a little off: 90° makes the walls square, off puts the marks back, and it applies to new corners too.
async function square() {
  const page = await open(browser, url, {}, { mode: 'manual' });
  const { W, D, FLOOR, CEIL } = await page.evaluate(() => { fake.sofa = false; return fake; });
  const at = (x, z, y = FLOOR) => ({ x, y, z }), tap = async () => { await page.click('#main'); await settle(page); }, marks = [[0, 0], [W - 0.03, 0.12], [W - 0.1, D - 0.02], [0.04, D - 0.1]];
  await aim(page, at(0, 0)); await tap(); await aim(page, at(0, 0, CEIL)); await tap();
  assert.ok(await page.isHidden('#square'));
  for (const c of marks.slice(1, 3)) { await aim(page, at(...c)); await tap(); }
  const corners = () => page.evaluate(() => scanNow.room.corners.map(c => [...c])), angles = c => c.map((p, i) => { const a = c.at(i - 1), b = c[(i + 1) % c.length]; return Math.abs((p[0] - a[0]) * (b[0] - p[0]) + (p[1] - a[1]) * (b[1] - p[1])); });
  const press = async () => { await page.click('#square'); await settle(page); };
  await press(); assert.match(await text(page, '#toast'), /No corner moved more than \d/);
  assert.ok(angles(await corners())[1] < 1e-6);
  await aim(page, at(...marks[3])); await tap(); await aim(page, at(0, 0)); await tap();
  const on = await corners(); assert.equal(on.length, 4); assert.ok(Math.max(...angles(on)) < 1e-6, JSON.stringify(on));
  await aim(page, at(W / 2, D)); if (process.argv[2]) await page.screenshot({ path: `${process.argv[2]}/ai-square.png` });
  // Dragging keeps it square, and undo brings it back.
  await page.mouse.move(206, 500); await page.mouse.down(); await page.mouse.move(260, 500, { steps: 6 }); await page.mouse.up(); await settle(page);
  assert.ok(Math.max(...angles(await corners())) < 1e-6);
  await page.click('#back:has-text("Undo move")'); await settle(page);
  const near = (a, b) => a.forEach((p, i) => assert.ok(Math.hypot(p[0] - b[i][0], p[1] - b[i][1]) < 0.002, JSON.stringify([a, b])));
  near(await corners(), on);
  await press(); near(await corners(), marks);
  assert.deepEqual(page.errors, []);
  return ['square', on];
}
// A plain ceiling makes AR lose its place. The phone's own tilt then finishes the ceiling step.
async function plain() {
  const page = await open(browser, url, { tilt: true }, { mode: 'manual' });
  const { FLOOR, CEIL } = await page.evaluate(() => { fake.sofa = false; return fake; });
  await aim(page, { x: 0, y: FLOOR, z: 0 }); await page.click('#main'); await settle(page, 30);
  await page.evaluate(() => { fake.lost = true; }); await aim(page, { x: 0, y: CEIL - 1, z: 0 });
  assert.match(await text(page, '#step'), /using the phone’s tilt.*only 4/); assert.ok(await page.isDisabled('#main'));
  await aim(page, { x: 0, y: CEIL, z: 0 }); if (process.argv[2]) await page.screenshot({ path: `${process.argv[2]}/ai-tilt.png` });
  await page.click('#main'); await settle(page); await page.evaluate(() => { fake.lost = false; }); await settle(page);
  const height = await page.evaluate(() => scanNow.room.height);
  assert.ok(Math.abs(height - (CEIL - FLOOR)) < 0.03, `height ${height}`);
  assert.deepEqual(page.errors, []);
  return ['plain', height];
}
try { for (const x of await Promise.all([plain(), square(), jog(), close(), align(), modes(), scan('upright', browser), scan('upside down', browser)])) console.log(JSON.stringify(x)); console.log('aim-only scan passed'); }
finally { await browser.close(); server.close(); }

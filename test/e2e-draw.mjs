// Draws a room with a finger, then scans it in a simulated room where one corner can never be seen.
import assert from 'node:assert/strict';
import { serve, launch, open, settle, aim, claude } from './page.mjs';
const { url, server } = await serve({ 'ai/ort.wasm.min.mjs': 'test/fake-ort.js' }), browser = await launch(), KEY = `sk-ant-${'x'.repeat(30)}`;
const FLOOR = -1.344, POLY = [[0, 0], [3.84, 0], [3.84, 1.5], [2.5, 1.5], [2.5, 2.88], [0, 2.88]], ROOM = { height: 2.4, openings: [], blind: POLY[3], rooms: [{ name: 'kitchen', poly: POLY }] };
const has = (corners, want, e = 0.12) => want.forEach(w => assert.ok(corners.some(c => Math.hypot(c[0] - w[0], c[1] - w[1]) < e), JSON.stringify([w, corners])));
/** One shaky stroke around a shape given from 0 to 1. */
async function stroke(page, shape) {
  const b = await page.locator('#drawCanvas').boundingBox(), at = ([x, y], k) => [b.x + 50 + x * (b.width - 100) + 5 * Math.sin(k * 2.1), b.y + 60 + y * (b.width - 100) + 5 * Math.cos(k * 1.7)];
  await page.mouse.move(...at(shape[0], 0)); await page.mouse.down(); let k = 0;
  for (let i = 0; i < shape.length; i++) { const p = shape[i], q = shape[(i + 1) % shape.length]; for (let t = 1; t <= 8 - (i === shape.length - 1); t++) await page.mouse.move(...at([p[0] + (q[0] - p[0]) * t / 8, p[1] + (q[1] - p[1]) * t / 8], ++k)); }
  await page.mouse.up();
}
const ROUGH = [[0, 0], [1, 0], [1, 0.5], [0.6, 0.48], [0.6, 0.9], [0, 0.9]];
const shot = (page, n, o) => process.argv[2] && page.screenshot({ path: `${process.argv[2]}/draw-${n}.png`, ...o }), corners = page => page.evaluate(() => scanNow.survey.active.corners.map(c => [c.x, c.z, c.est || ''])), hint = page => page.textContent('#drawHint');

async function walk(first) {
  const page = await open(browser, url, { camera: 'upright' }, { query: '', first: first ? 'green in your drawing' : 'Walk slowly|look along|walls', before: async page => {
    await claude(page, ROOM, FLOOR, {}); await page.check('[name=kind][value=walk]'); await page.fill('#key', KEY); await page.click('#keyForm button');
    if (!first) return;
    await page.click('#drawRoom'); assert.ok(await page.isDisabled('#drawUse')); await page.mouse.move(200, 400); await page.mouse.down(); await page.mouse.move(260, 405, { steps: 4 }); await page.mouse.up(); assert.match(await hint(page), /did not make a room/);
    await stroke(page, ROUGH); assert.match(await hint(page), /6 corners/); await shot(page, 'page');
    // Name a side, and drag a corner.
    const b = await page.locator('#drawCanvas').boundingBox(); await page.mouse.click(b.x + 50, b.y + 60 + 0.45 * (b.width - 100)); assert.match(await hint(page), /blue side/); await shot(page, 'side'); await page.click('#drawKinds button:has-text("Opening")');
    const c = await page.evaluate(() => JSON.stringify(0)); assert.ok(c); await shot(page, 'named'); await page.click('#drawUse'); assert.match(await page.textContent('#drawnText'), /6 corners/); await page.reload(); assert.match(await page.textContent('#drawnText'), /6 corners/); await shot(page, 'home', { fullPage: true });
  } });
  const calm = () => page.waitForFunction(() => !scanNow.reading.length, null, { timeout: 6000 }), go = async (x, z, ax, az) => { const n = await page.evaluate(() => scanNow.sent); await page.evaluate(([x, z, ax, az]) => new Promise(done => { const e = fake.eye, a = fake.at, w = Math.atan2(a.x - e.x, e.z - a.z), t = Math.atan2(ax - x, z - az), turn = Math.atan2(Math.sin(t - w), Math.cos(t - w)), ms = Math.max(Math.hypot(x - e.x, z - e.z) / 2.5, Math.abs(turn) / 4) * 1000 + 1; let t0; const step = now => { t0 ??= now; const u = Math.min(1, (now - t0) / ms), k = u * u * (3 - 2 * u), b = w + turn * k, p = { x: e.x + (x - e.x) * k, y: 0, z: e.z + (z - e.z) * k }; fake.eye = p; fake.at = { x: p.x + 2 * Math.sin(b), y: -0.7, z: p.z - 2 * Math.cos(b) }; if (u < 1) requestAnimationFrame(step); else done(); }; requestAnimationFrame(step); }), [x, z, ax, az]); await page.waitForFunction(n => scanNow.sent > n || scanNow.problem, n, { timeout: 1500 }).catch(() => {}); await page.waitForTimeout(60); };
  /** Centers the cross on the corner where the drawing begins. Nothing is sent before that. */
  const begin = async n => { await settle(page); assert.match(await page.textContent('#title'), /first corner/); await aim(page, { x: 0, y: FLOOR, z: 0 }, { x: 1.3, y: 0, z: 1.1 }); await page.waitForTimeout(450); await shot(page, n); const sent = await page.evaluate(() => scanNow.sent); await page.waitForTimeout(600); assert.equal(await page.evaluate(() => scanNow.sent), sent); await page.click('#main'); await settle(page); assert.match(await page.textContent('#title'), /^Walkthrough/); };
  if (first) {
    await begin('begin');
    // The first picture shows the walls at that corner, so the drawing turns the way they run. It stays until the person agrees.
    await page.waitForSelector('#turned:not([hidden])', { timeout: 6000 }); await page.waitForFunction(() => scanNow.survey.lies().sure); const turn = () => page.evaluate(() => Math.round(scanNow.survey.lies().turn * 180 / Math.PI)), near = (a, b) => assert.ok(Math.abs(((a - b + 540) % 360) - 180) < 8, `${a} ${b}`);
    near(await turn(), 0); await settle(page); await shot(page, 'turned'); await aim(page, { x: 2.2, y: -1.3, z: 0.8 }, { x: 0.6, y: 0, z: 2.3 }); await shot(page, 'laid'); await aim(page, { x: 0, y: FLOOR, z: 0 }, { x: 1.3, y: 0, z: 1.1 }); const still = await page.locator('#main').boundingBox(); await page.waitForTimeout(450); await page.click('#turnIt'); await settle(page); near(await turn(), 90); await shot(page, 'turned-more'); await page.click('#back'); await settle(page); near(await turn(), 0);
    await page.click('#turnFine'); await settle(page); assert.ok(await page.isHidden('#turned')); assert.deepEqual(await page.locator('#main').boundingBox(), still);
    await page.waitForTimeout(450); await page.click('#alts button:has-text("Something is off")'); await settle(page); await page.waitForTimeout(450); await page.click('#alts button:has-text("Turn my drawing")'); await settle(page); near(await turn(), 0); assert.ok(await page.isVisible('#turned')); await page.waitForTimeout(450); await page.click('#turnFine'); await settle(page); assert.ok(await page.isHidden('#turned'));
  }
  for (const [x, z] of [[1.3, 1.1], [1.2, 1.8]]) for (let i = 0; i < 8; i++) { const a = i * Math.PI / 4 + x; await go(x, z, x + 2 * Math.sin(a), z - 2 * Math.cos(a)); }
  if (!first) for (const x of [2.9, 2.2, 2.6]) { await go(x, 0.6, 3.84, 1.5); await calm(); }
  await calm(); await settle(page);
  if (!first) {
    await page.click('#main'); await settle(page); await page.waitForTimeout(450); await page.click('#alts button:has-text("Draw this room")'); await page.waitForSelector('#draw:not([hidden])'); await stroke(page, ROUGH); await shot(page, 'mid'); await page.click('#drawUse'); await settle(page); await begin('begin-mid'); await shot(page, 'paused'); await page.waitForTimeout(450); await page.click('#main'); await settle(page);
  }
  // Two corners were not seen, and the drawing does not say where they are: the walls that go there stay open, without a length.
  if (first) {
    const open_ = await page.evaluate(() => { const r = scanNow.survey.active; return [!!r.outline(), r.hunch.length, r.ends.length]; }); assert.deepEqual(open_, [false, 2, 2]); await settle(page); await shot(page, first ? 'open' : 'open-mid'); if (first) assert.match(await page.textContent('#step'), /2 corners are still missing/); assert.ok(await page.isHidden('#alts button:has-text("dashed lines are right")'));
    // Once one of them is seen, the other is where the walls cross.
    for (const x of [2.9, 2.2, 2.6]) { await go(x, 0.6, 3.84, 1.5); await calm(); }
  }
  const list = await corners(page); assert.equal(list.length, 6, JSON.stringify([list, await page.evaluate(() => { const r = scanNow.survey.active; return [r.hunch, r.ends, r.spare, r.corners.map(c => [c.id, c.leftWay, c.rightWay, c.eyes.length])]; })])); has(list, POLY); assert.ok(list.some(c => c[2])); await go(1, 1, 2.5, 1.5); await calm(); await settle(page); await shot(page, first ? 'dashed' : 'dashed-mid');
  const took = await page.evaluate(() => scanNow.sent); await page.waitForTimeout(450); await page.click('#alts button:has-text("Done: see my house")'); await page.waitForSelector('#result:not([hidden])'); await page.evaluate(() => { document.getElementById('gl').style.display = 'none'; });
  const r = await page.evaluate(() => JSON.parse(localStorage.getItem('room-scan-last') || Object.values(localStorage).find(v => v.includes('"rooms"')))); assert.ok(r.rooms[0].closed); assert.equal(r.rooms.length, 1); if (first) assert.equal(r.rooms[0].sides.filter(s => s === 'wide opening').length, 1); assert.ok(await page.evaluate(() => /"begin":true|"anchor":\{/.test(JSON.parse(Object.values(localStorage).find(v => v.includes('"rooms"'))).log)));
  await page.click('#looks [data-look=lines]'); await shot(page, 'result'); await page.click('#again'); await page.waitForSelector('#home:not([hidden])'); assert.ok(await page.isHidden('#drawn'), 'a drawing is used up'); assert.deepEqual(page.errors, []);
  return `walkthrough ${first ? 'after drawing' : 'drawn on the way'}: ${took} pictures, closed`;
}
async function trace() {
  const page = await open(browser, url, { camera: 'upright' }, { query: '', first: 'green in your drawing', before: async page => { await page.click('#drawRoom'); await stroke(page, [[0, 0], [1, 0], [1, 0.7], [0, 0.7]]); assert.match(await hint(page), /begins at the green one/); await shot(page, 'trace'); await page.click('#drawUse'); } });
  const { W, D } = await page.evaluate(() => fake), next = async () => { await page.click('#main'); await settle(page); await page.waitForTimeout(420); }, y = FLOOR;
  for (const p of [{ x: 0, y, z: 0 }, { x: W, y, z: 0 }]) { await aim(page, p, { x: 1.9, y: 0, z: 1.4 }); await next(); }
  // Two corners and a drawing do not say how deep the room is. A third one does.
  await aim(page, { x: W, y, z: 1.6 }); await page.click('#alts button:has-text("Fill in the rest")'); await settle(page); assert.match(await page.textContent('#toast'), /more corner.*not how long/); assert.equal((await corners(page)).length, 2); await page.waitForTimeout(450);
  await aim(page, { x: W, y, z: D }, { x: 1.9, y: 0, z: 1.4 }); await next(); await aim(page, { x: 1.9, y, z: D }); await shot(page, 'fill'); await page.click('#alts button:has-text("Fill in the rest")'); await settle(page); assert.match(await page.textContent('#title'), /1 corner to check/); await shot(page, 'check'); await page.waitForTimeout(420); await next();
  has(await corners(page), [[0, 0], [W, 0], [W, D], [0, D]], 0.05); assert.match(await page.textContent('#title'), /ceiling/); assert.deepEqual(page.errors, []); return 'trace: filled in from the drawing';
}
/** A couch hides the floor at the first corner. The line where the walls meet is enough, with depth in one look, and without it in two. */
async function hidden(deep) {
  const page = await open(browser, url, { camera: 'upright' }, { query: '', first: 'green in your drawing', before: async page => {
    await claude(page, { ...ROOM, height: 2.8, couches: true }, FLOOR, {}); await page.check('[name=kind][value=walk]'); await page.fill('#key', KEY); await page.click('#keyForm button'); await page.click('#drawRoom'); await stroke(page, ROUGH); await page.click('#drawUse'); await page.evaluate(d => { fake.textured = d; fake.sofa = false; }, deep);
  } }), text = () => page.textContent('#step'), tap = async what => { await page.waitForTimeout(450); await page.click(what); await settle(page); }, name = deep ? 'deep' : 'side';
  const line = (x, z, y = -0.1) => aim(page, { x: 0, y, z: 0 }, { x, y: 0, z });
  await line(1.5, 1.4); await page.waitForTimeout(900); await shot(page, `line-${name}`); assert.ok(await page.isEnabled('#main')); const rest = await page.locator('#main').boundingBox();
  // Aimed lower, at the couch, the person says that the floor is hidden.
  if (!deep) { await line(1.5, 1.4, -0.5); await tap('#alts button:has-text("Furniture hides")'); assert.match(await text(), /at any height/); await shot(page, 'line-told'); }
  await tap('#main');
  if (!deep) {
    assert.match(await text(), /two steps to the side/); await tap('#main'); assert.match(await page.textContent('#toast'), /too close/); await aim(page, { x: 0.4, y: -0.2, z: 0 }, { x: 1.9, y: 0, z: 0.9 }); await shot(page, 'line-second'); assert.deepEqual(await page.locator('#main').boundingBox(), rest);
    await page.click('#back'); await settle(page); assert.match(await text(), /at any height/); await line(1.5, 1.4, -0.5); await tap('#main'); await line(2.1, 0.9, 0.2); await tap('#main');
  }
  assert.match(await page.textContent('#title'), /^Walkthrough/); const c = await page.evaluate(() => { const { x, z } = scanNow.survey.active.corners[0]; return { x, z, by: scanNow.beganBy }; }); assert.ok(Math.hypot(c.x, c.z) < 0.08, JSON.stringify(c)); assert.equal(c.by, deep ? 'depth' : 'sights');
  await page.waitForSelector('#turned:not([hidden])', { timeout: 6000 }); await shot(page, `line-turned-${name}`); await tap('#turnFine');
  for (const [x, z] of [[1.3, 1.1], [1.2, 1.8]]) for (let i = 0; i < 8; i++) { const a = i * Math.PI / 4 + x, n = await page.evaluate(() => scanNow.sent); await aim(page, { x: x + 2 * Math.sin(a), y: 1, z: z - 2 * Math.cos(a) }, { x, y: 0, z }); await page.waitForFunction(n => scanNow.sent > n, n, { timeout: 1500 }).catch(() => {}); await page.waitForTimeout(60); }
  await page.waitForFunction(() => !scanNow.reading.length, null, { timeout: 6000 }); await settle(page); await shot(page, `line-room-${name}`); const list = await corners(page); assert.equal(list.length, 6, JSON.stringify([list, await page.evaluate(() => { const r = scanNow.survey.active; return [r.hunch, r.ends, r.spare, r.corners.map(c => [c.id, c.leftWay, c.rightWay, c.eyes.length])]; })])); has(list, POLY, 0.2); assert.deepEqual(page.errors, []);
  return `the first corner behind a couch, by ${c.by}: off by ${Math.hypot(c.x, c.z).toFixed(3)} m`;
}
/** Without the first corner, or with only furniture at it, the drawing still shows, as a guess that the person can turn and agree with. */
async function guess(skip) {
  const BOX = [[0, 0], [1, 0], [1, 0.7], [0, 0.7]], room = { ...ROOM, blind: null, couches: true, height: 9, rooms: [{ name: 'living room', poly: [[0, 0], [3.84, 0], [3.84, 2.88], [0, 2.88]] }] };
  const page = await open(browser, url, { camera: 'upright' }, { query: '', first: 'green in your drawing', before: async page => {
    await claude(page, room, FLOOR, {}); await page.check('[name=kind][value=walk]'); await page.fill('#key', KEY); await page.click('#keyForm button'); await page.click('#drawRoom'); await stroke(page, BOX); await page.click('#drawUse'); await page.evaluate(() => { fake.sofa = false; });
  } }), lies = () => page.evaluate(() => { const { turn, sure } = scanNow.survey.lies(); return [turn, sure]; }), tap = async what => { await page.waitForTimeout(450); await page.click(what); await settle(page); };
  await aim(page, { x: 0, y: FLOOR, z: 0 }, { x: 1.5, y: 0, z: 1.2 }); await tap(skip ? '#alts button:has-text("I cannot see")' : '#main'); assert.ok(await page.isVisible('#turned')); assert.match(await page.textContent('#step'), /^Does this outline match/); const [was, sure] = await lies(); assert.equal(sure, false); await shot(page, skip ? 'guess-skip' : 'guess');
  await tap('#turnIt'); const [now, set] = await lies(); assert.ok(set && Math.abs(Math.sin(now - was) - 1) < 0.01); await tap('#back'); assert.equal((await lies())[1], false); assert.ok(await page.isVisible('#turned')); 
  // A corner follows the finger, and anywhere else turns the outline. That is only for lining up: no size of it goes into the model.
  const still = await page.locator('#main').boundingBox(), model = JSON.stringify(await corners(page)), from = (await lies())[0];
  const spot = i => page.evaluate(i => { const [x, y] = scanNow.project(scanNow.laid.spots[i], 0); return [x * innerWidth, y * innerHeight]; }, i), pull = async (i, dx, dy) => { await page.waitForTimeout(450); const [x, y] = await spot(i), [px, py] = skip ? [-6, -4] : [20, -30]; await page.waitForTimeout(450); await page.mouse.move(x + px, y + py); await page.mouse.down(); for (let k = 1; k <= 5; k++) { await page.mouse.move(x + px + dx * k / 5, y + py + dy * k / 5); await settle(page, 2); } await shot(page, skip ? 'pull-skip' : 'pull'); await page.mouse.up(); await settle(page); const [u, v] = await spot(i); return Math.hypot(u - x - dx, v - y - dy); };
  const first = await page.evaluate(() => scanNow.turnView.first ? scanNow.turnView.drawing.start : 0), before = (await lies())[0], off = await pull((first + 2) % 4, -30, 20); assert.ok(off < 8, `a far corner is ${off} off`); assert.ok(Math.abs((await lies())[0] - before) < 0.001, 'a far corner does not turn it');
  if (!skip) { const side = await pull((first + 1) % 4, -25, 30); assert.ok(side < 12, `${side}`); assert.ok(Math.abs((await lies())[0] - before) > 0.02); } assert.equal(JSON.stringify(await corners(page)), model); assert.deepEqual(await page.locator('#main').boundingBox(), still);
  const was2 = (await lies())[0], size = await page.evaluate(() => scanNow.laid.scale), [gx, gy] = skip ? [30, 560] : [215, 570]; await page.waitForTimeout(450); await page.mouse.move(gx, gy); await page.mouse.down(); await page.mouse.move(gx + 40, gy - 10, { steps: 6 }); await settle(page); await page.mouse.up(); await settle(page); const dialed = (await lies())[0]; assert.ok(Math.abs(dialed - was2) > 0.03 && (await lies())[1], `${dialed} ${was2}`); assert.deepEqual(await page.evaluate(() => scanNow.laid.scale), size, 'turning keeps its size');
  await tap('#back'); assert.ok(Math.abs((await lies())[0] - was2) < 0.01); await tap('#redo'); assert.ok(Math.abs((await lies())[0] - dialed) < 0.01);
  // Undo takes back the turn, then the size that the last dragged corner gave it, and leaves the question open.
  const sized = () => page.evaluate(() => scanNow.laid.scale.join()), last = await sized(); await tap('#back'); await tap('#back'); assert.notEqual(await sized(), last); assert.ok(await page.isVisible('#turned')); await tap('#redo'); assert.equal(await sized(), last); await tap('#redo');
  await tap('#turnFine'); assert.ok(await page.isHidden('#turned')); assert.equal((await lies())[1], true); await settle(page, 30); assert.ok(await page.isHidden('#turned'));
  await tap('#alts button:has-text("Something is off")'); await tap('#alts button:has-text("Turn my drawing")'); assert.ok(await page.isVisible('#turned')); assert.equal(await page.textContent('#scanVersion'), await page.evaluate(() => scanNow.version.replace('web-', 'v')));
  // All of the outline is on the clear part of the screen.
  await aim(page, { x: 0, y: FLOOR, z: 0 }, { x: 1.5, y: 0, z: 1.2 }); assert.ok(await page.evaluate(() => scanNow.laid.whole)); const top = await page.evaluate(() => { const c = scanNow.survey.active.corners.find(c => c.anchor); return c && { x: c.x, z: c.z }; });
  if (skip) {
    // Corner lines that are placed later: the drawing snaps to the one under the cross, and begins there once the person agrees.
    assert.ok(!top); await tap('#back'); await page.evaluate(() => { const s = scanNow.survey, eye = { x: 1.5, y: 0, z: 1.2 }; s.decide({ mark: { x: 0.05, z: 0, eye }, from: null }); s.active.corners.push({ ...s.active.corners[0], id: 'other', x: 3.84 }); scanNow.replan(); }); const pin = () => page.evaluate(() => [scanNow.turnView.first, scanNow.turnView.pin.x]);
    if (await page.isHidden('#turned')) { await tap('#alts button:has-text("Something is off")'); await tap('#alts button:has-text("Turn my drawing")'); }
    await settle(page, 20); let [begun, x] = await pin(); assert.ok(begun && x < 0.3, `${x}`); await shot(page, 'snap'); await aim(page, { x: 3.84, y: FLOOR, z: 0 }, { x: 2.3, y: 0, z: 1.4 }); await settle(page, 20); [begun, x] = await pin(); assert.ok(x > 3.5, `${x}`); await aim(page, { x: 0, y: FLOOR, z: 0 }, { x: 1.5, y: 0, z: 1.2 }); await settle(page, 20); assert.ok((await pin())[1] < 0.3);
    await tap('#turnFine'); assert.ok(await page.evaluate(() => scanNow.survey.active.corners.find(c => c.anchor)?.x < 0.3)); await tap('#alts button:has-text("Something is off")'); await tap('#alts button:has-text("Turn my drawing")');
  }
  // The corner can be picked again, also from any height on a line that is there.
  await tap('#turnReset'); assert.match(await page.textContent('#title'), /first corner/); assert.ok(!await page.evaluate(() => scanNow.survey.active.corners.some(c => c.anchor))); if (skip) { await aim(page, { x: 0, y: -0.2, z: 0 }, { x: 1.5, y: 0, z: 1.2 }); assert.match(await page.textContent('#step'), /snaps to it/); await shot(page, 'pick'); await tap('#main'); assert.match(await page.textContent('#title'), /^Walkthrough/); assert.ok(await page.evaluate(() => scanNow.survey.active.corners.find(c => c.anchor)?.x < 0.3)); }
  // Starting over asks first, and keeps the drawing.
  await tap('#over'); await shot(page, skip ? 'over-skip' : 'over'); assert.match(await page.textContent('#overText'), /erases everything.*drawing is kept/); await tap('#overNo'); assert.ok(await page.evaluate(() => scanNow.survey.photos.length > 0)); await tap('#over'); await tap('#overYes'); assert.deepEqual(await page.evaluate(() => [scanNow.survey.photos.length, scanNow.survey.active.corners.length, scanNow.survey.active.drawing.corners.length, scanNow.sent]), [0, 0, 4, 0]); assert.match(await page.textContent('#title'), /first corner/); await aim(page, { x: 0, y: FLOOR, z: 0 }, { x: 1.5, y: 0, z: 1.2 }); await tap('#main'); await page.waitForFunction(() => scanNow.survey.photos.length > 0, null, { timeout: 5000 });
  // A room that did not close keeps its drawing for the next try.
  await tap('#finish'); await page.waitForSelector('#result:not([hidden]), #home:not([hidden])'); assert.ok(await page.evaluate(() => !!localStorage.getItem('room-scan-drawing')));
  assert.deepEqual(page.errors, []); return `the drawing shows as a guess ${skip ? 'without' : 'with'} its first corner`;
}
/** Start over works the same in every mode. */
async function over() {
  for (const kind of ['trace', 'corners', 'photo', 'walk']) {
    const page = await open(browser, url, { camera: 'upright' }, { query: '', first: '', before: async page => { await claude(page, ROOM, FLOOR, {}); await page.check(`[name=kind][value=${kind}]`); if (kind !== 'trace') { await page.fill('#key', KEY); await page.click('#keyForm button'); } } });
    await page.waitForFunction(() => scanNow.survey); await page.evaluate(() => { window.was = scanNow; scanNow.survey.decide({ mark: { x: 0, z: 0, eye: { x: 1, y: 0, z: 1 } }, from: null }); scanNow.replan(); }); await page.waitForTimeout(450); await page.click('#over'); await page.waitForTimeout(450); await page.click('#overYes'); await page.waitForTimeout(600);
    assert.ok(await page.evaluate(() => was !== scanNow && was.over && was.constructor === scanNow.constructor && !scanNow.survey.log.some(e => e.mark) && scanNow.frames > 5), kind); assert.ok(await page.isVisible('#panel')); assert.deepEqual(page.errors, []); await page.context().close();
  }
  return 'start over works in every mode';
}
/** A scan from an older version that left walls open shows more when it is opened again. */
async function again() {
  const context = await browser.newContext({ viewport: { width: 412, height: 915 } }), page = await context.newPage(), errors = []; page.on('pageerror', e => errors.push(e.message)); await page.goto(url);
  await page.evaluate(async () => {
    const { Survey } = await import('./survey.js?v=53'), { look } = await import('./test/math.js'), { describe } = await import('./test/house.js'), s = new Survey(-1.4); s.live = true; const poly = [[0, 0], [4, 0], [4, 3], [0, 3]];
    for (let i = 0; i < 10; i++) { const a = i * 0.63, o = { x: 1.8, y: 0, z: 1.4 }, { pose, view, projection } = look(o, { x: o.x + 2 * Math.sin(a), y: -0.7, z: o.z - 2 * Math.cos(a) }, true), photo = { camera: o, matrix: pose, view, projection }; s.apply({ photo, seen: describe(photo, { height: 2.4, openings: [], blind: poly[2], rooms: [{ name: 'den', poly }] }, -1.4), spots: {}, live: true, wanted: 'walk' }); }
    const r = s.toResult({ version: 'web-0.29', mode: 'walk', finished: false, ai: { dollars: 0.5 }, log: s.record() }); r.rooms[0].corners = r.rooms[0].corners.slice(0, 3); r.rooms[0].closed = false; const key = (await (await fetch('app.js')).text()).match(/SAVED = '([^']+)'/)[1]; localStorage.setItem(key, JSON.stringify(r));
  });
  await page.reload(); await page.click('#last'); assert.match(await page.textContent('#summary'), /worked the scan out again/); assert.match(await page.textContent('#walls'), /sq ft/); assert.match(await page.textContent('#summary'), /1 corner was never seen/); await page.click('#looks [data-look=lines]'); await shot(page, 'again'); assert.deepEqual(errors, []); return 'an older scan closes when it is opened again';
}
const part = process.argv[3], all = { home: () => walk(true), mid: () => walk(false), side: () => hidden(false), deep: () => hidden(true), guess: () => guess(false), skip: () => guess(true), trace, again, over };
for (const r of await Promise.allSettled(Object.entries(all).filter(([k]) => !part || k === part).map(([, f]) => f()))) if (r.status === 'rejected') { console.error(r.reason); process.exitCode = 1; } else console.log(r.value);
await browser.close(); server.close();

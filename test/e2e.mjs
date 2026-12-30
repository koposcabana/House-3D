// Walks the simulated room through the real page. Run: node test/e2e.mjs [folder for screenshots]
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
const { chromium } = createRequire('/opt/node22/lib/node_modules/')('playwright');
const root = new URL('../', import.meta.url), shots = process.argv[2];
const types = { html: 'text/html', js: 'text/javascript' };
const server = createServer(async (q, s) => {
  const path = new URL(q.url, 'http://x').pathname.slice(1) || 'index.html';
  try { const b = await readFile(new URL(path, root)); s.setHeader('content-type', types[path.split('.').pop()] || 'text/plain'); s.end(b); } catch { s.statusCode = 404; s.end(); }
}).listen(0);
const url = `http://localhost:${server.address().port}/`;
const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });

async function open(options) {
  const page = await browser.newPage({ viewport: { width: 412, height: 915 } });
  page.errors = [];
  page.on('pageerror', e => page.errors.push(e.message));
  page.on('console', m => m.type() === 'error' && page.errors.push(m.text()));
  await page.route('**/app.js', async r => {
    const res = await r.fetch();
    await r.fulfill({ response: res, body: `import { install } from './test/fake-xr.js'; install(${JSON.stringify(options)});\n${(await res.text()).replace("const ok = await", 'await 0; const ok = await')}` });
  });
  await page.goto(url);
  await page.click('#start:enabled');
  await page.waitForFunction(() => /corner where two walls/.test(document.getElementById('step').textContent), null, { timeout: 8000 })
    .catch(async e => { throw new Error(`${await page.textContent('#step')} | ${await page.textContent('#support')} | ${page.errors} | ${e.message}`); });
  return page;
}
const settle = (page, n = 13) => page.evaluate(k => new Promise(r => { const end = fake.frames + k; const go = () => fake.frames >= end ? r() : setTimeout(go, 5); go(); }), n);
const aim = async (page, at, eye) => { await page.evaluate(([a, e]) => { fake.at = a; if (e) fake.eye = e; }, [at, eye]); await settle(page); };
const step = page => page.textContent('#step');
const shot = (page, n) => shots && page.screenshot({ path: `${shots}/${n}.png` });

const page = await open({}), { S, W, D, FLOOR, CEIL } = await page.evaluate(() => fake);
const floor = [[0, 0], [W, 0], [W, D], [0, D]], label = () => page.textContent('#mark');
for (const [i, [x, z]] of floor.entries()) {
  await aim(page, { x, y: FLOOR, z });
  assert.equal(await label(), 'Mark corner');
  await page.click('#mark');
  if (i === 1) { await aim(page, { x: W, y: FLOOR, z: D * 0.7 }); await shot(page, '1-marking'); }
}
await aim(page, { x: 0.05, y: FLOOR, z: 0.05 });
assert.equal(await label(), 'Close room');
await page.click('#mark');
await aim(page, { x: W, y: CEIL, z: 0 });
await page.click('#height');
await settle(page);
assert.equal(await page.textContent('#height'), 'Redo height');
await aim(page, { x: 1.5, y: -0.3, z: 0 });
await settle(page);
assert.match(await step(page), /^Wall \d: point at its/);
await shot(page, '2-coverage');

// Look around from several places until the page stops asking for more angles.
const places = [];
for (const [ex, ez] of [[0.8, 0.9], [W - 0.8, 0.9], [W - 0.8, D - 0.6], [0.8, D - 0.6], [W / 2, D / 2]]) {
  for (let a = 0; a < 360; a += 24) for (const y of [-0.7, 0.4]) places.push([{ x: ex + Math.cos(a / 57.3), y, z: ez + Math.sin(a / 57.3) }, { x: ex, y: 0, z: ez }]);
}
for (const [at, eye] of places) {
  await page.evaluate(([a, e]) => { fake.at = a; fake.eye = e; }, [at, eye]);
  await page.waitForTimeout(205); await settle(page, 6);
}
await settle(page);
assert.match(await step(page), /^Wall 1: check that the outline matches/);
for (const at of [{ x: W / 2, z: 0 }, { x: W, z: D / 2 }, { x: W / 2, z: D }, { x: 0, z: D / 2 }]) { await aim(page, { ...at, y: 0.2 }, { x: W / 2, y: 0, z: D / 2 }); await page.click('#confirm'); }
await settle(page);
assert.match(await step(page), /^Tap Measure and mark both ends/);
await shot(page, '3-confirmed');

async function measure(a, b, text) {
  await page.click('#measure');
  for (const p of [a, b]) { await aim(page, { x: p[0], y: FLOOR, z: p[1] }); await page.click('#mark'); await settle(page); }
  if (text === '4 m') { await page.fill('#real', '4'); await page.click('#save'); assert.match(await page.textContent('#problem'), /Include a unit/); await shot(page, '4-measure'); }
  await page.fill('#real', text);
  await page.click('#save');
  await settle(page);
}
await measure([0, 0], [W, 0], '4 m');
await measure([W, 0], [W, D], '3 m');
assert.match(await step(page), /^Done/);
await page.evaluate(() => { fake.lost = true; });
await settle(page);
assert.match(await step(page), /^Lost track/);
assert.ok(await page.isDisabled('#mark'));
await page.evaluate(() => { fake.lost = false; });
await page.click('#finish');
await page.waitForSelector('#result:not([hidden])');
await shot(page, '5-result');
const r = await page.evaluate(() => JSON.parse(localStorage.getItem('room-scan-last')));
console.log(JSON.stringify(r));
const near = (a, b, e) => assert.ok(Math.abs(a - b) < e, `${a} should be ${b}`);
[4, 3, 4, 3].forEach((l, i) => near(r.walls[i].length, l, 0.02));
near(r.height, 2.5, 0.02); near(r.floorArea, 12, 0.1); near(r.scaleFactor, 1 / S, 0.005); near(r.checkErrorPercent, 0, 0.5);
assert.ok(r.walls.every(w => w.confirmed));
assert.ok(r.walls[0].blocked > 0, 'sofa counted as blocking');
assert.equal(r.walls[1].measured, 0, 'blank wall never reports measured depth');
await page.reload();
await page.click('#last');
assert.ok(await page.isVisible('#result'), 'last scan reopens');
assert.deepEqual(page.errors, []);

// A phone without anchors or depth still works.
const bare = await open({ bare: true });
await aim(bare, { x: 0, y: FLOOR, z: 0 }); await bare.click('#mark');
await aim(bare, { x: W, y: FLOOR, z: 0 }); await bare.click('#mark'); await settle(bare);
await bare.click('#undo'); await bare.click('#finish');
await bare.waitForSelector('#result:not([hidden])');
assert.deepEqual(bare.errors, []);
await browser.close(); server.close();
console.log('end-to-end passed');

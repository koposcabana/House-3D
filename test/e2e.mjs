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
  page.setDefaultTimeout(5000);
  page.errors = [];
  page.on('pageerror', e => page.errors.push(e.message));
  page.on('console', m => m.type() === 'error' && page.errors.push(m.text()));
  await page.route('**/app.js*', async r => {
    const res = await r.fetch();
    await r.fulfill({ response: res, body: `import { install } from './test/fake-xr.js'; install(${JSON.stringify(options)});\n${(await res.text()).replace("const ok = await", 'await 0; const ok = await')}` });
  });
  await page.goto(url);
  await page.click('#start:enabled', { timeout: 5000 });
  await page.waitForFunction(() => /corner where two walls/.test(document.getElementById('step').textContent), null, { timeout: 8000 })
    .catch(async e => { throw new Error(`${await page.textContent('#step')} | ${await page.textContent('#support')} | ${page.errors} | ${e.message}`); });
  return page;
}
const settle = (page, n = 13) => page.evaluate(k => new Promise(r => { const end = fake.frames + k; const go = () => fake.frames >= end ? r() : setTimeout(go, 5); go(); }), n);
const aim = async (page, at, eye) => { await page.evaluate(([a, e]) => { fake.at = a; if (e) fake.eye = e; }, [at, eye]); await settle(page); };
const step = page => page.textContent('#step');
const shot = (page, n) => shots && page.screenshot({ path: `${shots}/${n}.png` });

const page = await open({}), { S, W, D, FLOOR, CEIL } = await page.evaluate(() => fake);
const floor = [[0, 0], [W, 0], [W, D], [0, D]], main = () => page.textContent('#main'), alt = text => page.click(`#alts button:has-text("${text}")`);
const at = ([x, z], y = FLOOR) => ({ x, y, z });
const tap = async () => { await page.click('#main'); await settle(page); };

await aim(page, at(floor[0]));
assert.equal(await main(), 'Mark corner 1');
await tap();
assert.match(await step(page), /^Tilt further up/);
assert.ok(await page.isDisabled('#main'));
await aim(page, at(floor[0], CEIL - 0.1)); await shot(page, '0-ceiling');
await aim(page, at(floor[0], CEIL)); await tap();
for (const i of [1, 2]) { await aim(page, at(floor[i])); assert.equal(await main(), `Mark corner ${i + 1}`); if (i === 2) await shot(page, '1-corner'); await tap(); }
// Back removes only the last corner, and the hidden-corner option marks it from the ceiling.
await page.click('#back'); await settle(page);
assert.equal(await main(), 'Mark corner 3');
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
      assert.match(await step(page), /right spot for corner 2/);
      await aim(page, at(floor[1])); await tap();
      await alt('This corner is fine'); await settle(page);
      assert.match(await step(page), /^Wall 1 of 4/, 'wall 1 shares the moved corner, so it is checked again');
    } else { if (wall === 3) await shot(page, '3-confirm'); await tap(); }
  } else assert.fail(`no rule for: ${text}`);
}
console.log([...seen].join(' | '));

assert.match(await step(page), /^Measure wall [13]/);
await page.click('#main'); await settle(page);
await page.fill('#real', '4'); await page.click('#save');
assert.match(await page.textContent('#problem'), /Include a unit/);
await shot(page, '4-measure');
await page.fill('#real', '4 m'); await page.click('#save'); await settle(page);
assert.match(await step(page), /^One more/);
await alt('Measure something else'); await aim(page, at(floor[1])); await tap(); await aim(page, at(floor[2])); await page.click('#main'); await settle(page);
await page.fill('#real', '3 m'); await page.click('#save'); await settle(page);
assert.equal(await main(), 'See my room');
await page.evaluate(() => { fake.lost = true; });
await settle(page);
assert.match(await step(page), /^Lost track/);
assert.ok(await page.isHidden('#main'));
await page.evaluate(() => { fake.lost = false; });
await settle(page);
await page.click('#main');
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
await aim(bare, at(floor[0])); await bare.click('#main'); await settle(bare);
await bare.click('#finish');
await bare.waitForSelector('#result:not([hidden])');
assert.deepEqual(bare.errors, []);
await browser.close(); server.close();
console.log('end-to-end passed');

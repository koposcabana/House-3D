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
  for (const i of [1, 2]) { await aim(page, off(F[i], FLOOR)); await until(`Mark corner ${i + 2}`); }
  // Back must stick: the corner is not marked again until the phone has turned away.
  await page.click('#back'); await until('Mark corner 3');
  await new Promise(r => setTimeout(r, 4500));
  assert.equal(await page.textContent('#main'), 'Mark corner 3');
  await aim(page, off(F[1], FLOOR)); await settle(page); await aim(page, off(F[2], FLOOR)); await until('Mark corner 4');
  await aim(page, off(F[3], FLOOR)); await until('Mark corner 5');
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
  await page.waitForFunction(() => /Tap to mark/.test(document.getElementById('step').textContent), null, { timeout: 8000 });
  await pause(2500);
  assert.equal(await text(page, '#main'), 'Mark corner 1', 'assisted never marks by itself');
  await page.click('#main'); await settle(page);
  await aim(page, { x: 0.1, y: CEIL, z: 0.1 });
  await page.waitForFunction(() => /Tap to set/.test(document.getElementById('step').textContent), null, { timeout: 8000 });
  await page.click('#main'); await settle(page);
  await page.click('#mode'); assert.equal(await text(page, '#mode'), 'Manual');
  await aim(page, { x: W - 0.15, y: FLOOR, z: 0.1 }); await pause(2000);
  assert.equal(await text(page, '#main'), 'Mark corner 2');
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
try { for (const x of await Promise.all([modes(), scan('upright', browser), scan('upside down', browser)])) console.log(JSON.stringify(x)); console.log('aim-only scan passed'); }
finally { await browser.close(); server.close(); }

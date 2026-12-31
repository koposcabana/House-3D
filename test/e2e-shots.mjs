// Goes around the simulated room and pictures each corner. Claude's side is a stand-in over the real connection code.
import assert from 'node:assert/strict';
import { serve, launch, open, settle, aim, claude } from './page.mjs';
const { url, server } = await serve({ 'ai/ort.wasm.min.mjs': 'test/fake-ort.js' }), browser = await launch(), KEY = `sk-ant-${'x'.repeat(30)}`;
const W = 3.84, D = 2.88, FLOOR = -1.344, CEIL = 1.056, P = [[0, 0], [W, 0], [W, D], [0, D]];
const HOUSE = { height: 2.4, rooms: [{ name: 'entryway', poly: P, sides: ['wall', 'stairs', 'wall', 'wall'] }], openings: [{ type: 'window', rooms: [0], at: [[[0.3, 0], [0.9, 0]]] }] };
async function run(camera) {
  let hide = false; const calls = [], failures = [];
  const page = await open(browser, url, { camera }, { query: '', first: 'see one corner of the room best', before: async page => {
    await claude(page, HOUSE, FLOOR, { calls, failures, over: camera === 'upside down', hidden: () => hide });
    await page.check('[name=kind][value=corners]'); assert.equal(await page.textContent('#start'), 'Add your key below first');
    await page.fill('#key', KEY); await page.click('#keyForm button');
  } });
  const shot = n => process.argv[2] && camera === 'upright' && page.screenshot({ path: `${process.argv[2]}/corners-${n}.png` });
  const step = () => page.textContent('#step'), main = () => page.textContent('#main'), alt = async t => { await page.click(`#alts button:has-text("${t}")`); await settle(page); };
  const take = async () => { const n = await page.evaluate(() => scanNow.views.count); await page.click('#controls button[data-action=take]'); await page.waitForFunction(n => scanNow.problem || scanNow.views?.count > n && !scanNow.views.pending && !scanNow.steady, n, { timeout: 8000 }).catch(async e => { throw new Error(`${await step()} ${page.errors} ${e.message}`); }); await settle(page); };
  const stand = (i, side = 0) => { const [x, z] = P[i], e = { x: W / 2 + (W / 2 - x) * 0.6, y: 0, z: D / 2 + (D / 2 - z) * 0.6 }; e.x += side * Math.sign(x - W / 2) * 1.6; return aim(page, { x, y: FLOOR + 0.45, z }, e); };
  const circle = async i => { const m = await page.evaluate(() => scanNow.marker); assert.ok(m && Math.hypot(m.x - P[i][0], m.z - P[i][1]) < 0.05, JSON.stringify([i, m])); };
  await stand(0); await shot('first'); await take(); await circle(0); assert.match(await step(), /Found it/);
  await stand(0, 1); await take(); await circle(0); assert.match(await step(), /2 angles agree within \d inch/); await shot('agree');
  await page.click('#back'); await settle(page); assert.match(await step(), /Found it/); // Undo takes away one picture, and Redo brings it back.
  await page.click('#redo'); await settle(page); assert.match(await step(), /2 angles agree/); await page.click('#back'); await settle(page);
  await page.click('#main'); await settle(page);
  // The floor of this corner is hidden, so it takes two angles. One picture also fails on the way.
  hide = true; failures.push('cut'); await stand(1); assert.match(await step(), /to the right of the yellow line ends/);
  await take(); assert.match(await step(), /cut short/); await page.click('#main'); await page.waitForFunction(() => scanNow.views?.count === 1); await settle(page);
  assert.match(await step(), /few steps to the side/); assert.equal(await main(), 'Take another angle'); await shot('hidden');
  await stand(1, 1); await take(); await circle(1); hide = false; await page.click('#main'); await settle(page);
  // Claude said that stairs follow.
  assert.match(await step(), /where the bottom step to the right/);
  await stand(2); await take(); await circle(2); await page.click('#main'); await settle(page);
  await alt('Place it by hand instead'); await page.click('#back'); await settle(page);
  await stand(3); await take(); await circle(3); await page.click('#main'); await settle(page);
  await stand(0); await take(); assert.equal(await main(), 'Next: close the room'); await page.click('#main'); await settle(page);
  assert.match(await step(), /measured the ceiling from your pictures/); await page.click('#main'); await settle(page);
  assert.equal(await page.textContent('#title'), 'Outline done'); await shot('done');
  await alt('Add doors, windows and more'); assert.deepEqual(await page.evaluate(() => scanNow.survey.active.openings.map(o => o.type).sort()), ['stairs', 'window'], 'details keep what was seen');
  await page.click('#finish'); await page.waitForSelector('#result:not([hidden])'); await shot('result');
  const r = await page.evaluate(() => JSON.parse(localStorage.getItem('room-scan-last')));
  assert.ok(Math.abs(r.floorArea - W * D) < 0.3 && Math.abs(r.height - 2.4) < 0.06, `${r.floorArea} ${r.height}`);
  assert.deepEqual([r.sides, r.openings.map(o => o.type).sort(), r.name, r.wallColor], [['wall', 'stairs', 'wall', 'wall'], ['stairs', 'window'], 'entryway', '#e8e0d0']);
  assert.ok(!JSON.stringify(r).includes('sk-ant')); assert.deepEqual(page.errors, []);
  return `${camera}: ${calls.length} pictures, ${r.floorArea} m2, ${r.height} m`;
}
process.on('unhandledRejection', () => {});
try { for (const x of await Promise.all([run('upright'), run('upside down')])) console.log(x); console.log('corner pictures passed'); }
catch (e) { console.error(e); process.exitCode = 1; }
finally { await browser.close(); server.close(); }

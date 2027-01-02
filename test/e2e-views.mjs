// Hidden corners and the floor are worked out from several views: node test/e2e-views.mjs <folder for screenshots>
import assert from 'node:assert/strict';
import { serve, launch, open, settle, aim, claude } from './page.mjs';
const { url, server } = await serve({ 'ai/ort.wasm.min.mjs': 'test/fake-ort.js' }), browser = await launch(), KEY = `sk-ant-${'x'.repeat(30)}`, FLOOR = -1.344, W = 3.84, D = 2.88, ROOM = { height: 2.4, openings: [], more: true, low: [[W, 0]], rooms: [{ name: 'den', poly: [[0, 0], [W, 0], [W, D], [0, D]] }] };
const start = async kind => {
  const page = await open(browser, url, { camera: 'upright' }, { query: '', first: '', before: async page => { await claude(page, ROOM, FLOOR, {}); await page.check(`[name=kind][value=${kind}]`); await page.fill('#key', KEY); await page.click('#keyForm button'); await page.evaluate(() => { fake.sofa = false; }); } });
  await page.waitForFunction(() => window.scanNow?.survey && !document.getElementById('main').hidden); await settle(page);
  const shot = n => process.argv[2] && page.screenshot({ path: `${process.argv[2]}/views-${n}.png` }), text = () => page.textContent('#step'), tap = async what => { await page.waitForTimeout(450); await page.click(what); await settle(page); };
  const hidden = () => page.evaluate(W => scanNow.survey.active.corners.filter(c => Math.hypot(c.x - W, c.z) < 0.06).length, W);
  return { page, shot, text, tap, hidden };
};
async function walk() {
  const { page, shot, text, tap, hidden } = await start('walk'), go = async (at, eye) => { const n = await page.evaluate(() => scanNow.sent); await aim(page, at, eye); await page.waitForFunction(n => scanNow.sent > n, n, { timeout: 2500 }).catch(() => {}); await page.waitForFunction(() => !scanNow.reading.length); await settle(page); }, low = { x: W, y: FLOOR, z: 0 };
  await go(low, { x: 1.2, y: 0, z: 1.3 }); assert.match(await text(), /not where it meets the floor.*two steps to the side/); assert.equal(await hidden(), 0); await shot('ask');
  await go(low, { x: 2.3, y: 0, z: 2.3 }); assert.equal(await hidden(), 1); assert.doesNotMatch(await text(), /two steps/); await shot('found');
  for (const [x, z] of [[1.3, 1.1], [2.5, 1.8]]) for (let i = 0; i < 8; i++) { const a = i * Math.PI / 4 + x; await go({ x: x + 2 * Math.sin(a), y: -0.7, z: z - 2 * Math.cos(a) }, { x, y: 0, z }); }
  assert.ok(await page.evaluate(() => !!scanNow.survey.active.outline())); const f = await page.evaluate(() => scanNow.survey.floorCheck()); assert.ok(f && Math.abs(f.off) < 0.03, JSON.stringify(f));
  // The phone took something else for the floor: the pictures notice it, and can put it right.
  await page.evaluate(() => { const s = scanNow.survey; s.refloor(s.floorY + 0.1); scanNow.warned = false; scanNow.replan(); }); await settle(page); assert.match(await page.textContent('#toast'), /pictures put the floor about 4 inches lower/); await shot('differ');
  await aim(page, { x: 1.9, y: 1, z: 0 }, { x: 1.9, y: 0, z: 2.2 }); await page.waitForTimeout(1000); await tap('#floor'); assert.match(await text(), /My pictures put the floor .*lower than the blue grid/); await shot('compare'); await tap('#alts button:has-text("in my pictures")'); await tap('#main'); assert.ok(Math.abs(await page.evaluate(() => scanNow.survey.floorY) - FLOOR) < 0.03); assert.equal(await hidden(), 1);
  assert.deepEqual(page.errors, []); return 'walkthrough: a hidden corner and the floor come from several views';
}
async function photo() {
  const { page, shot, text, hidden } = await start('photo'), take = async () => { await page.waitForTimeout(450); await page.click('#main'); await page.waitForFunction(() => scanNow.waiting, null, { timeout: 3000 }).catch(() => {}); await page.waitForFunction(() => !scanNow.waiting && !scanNow.steady, null, { timeout: 8000 }); await settle(page); }, low = { x: W, y: FLOOR, z: 0 };
  await aim(page, { x: 0, y: -1, z: 0 }, { x: 1.6, y: 0, z: 1.5 }); await take(); await aim(page, low, { x: 1.2, y: 0, z: 1.3 }); await take(); assert.match(await text(), /not where it meets the floor.*two steps to the side/); await shot('photo');
  const stand = await page.evaluate(() => scanNow.plan.stand); assert.ok(stand.x > 0 && stand.x < W && stand.z > 0 && stand.z < D, JSON.stringify(stand)); await aim(page, low, { ...stand, y: 0 }); await take(); assert.equal(await hidden(), 1); assert.deepEqual(page.errors, []); return 'photos: the light leads to the view from the side';
}
async function turn() {
  const { page, shot, text, hidden } = await start('walk'), eye = { x: 1.3, y: 0, z: 1.8 }, go = async at => { const n = await page.evaluate(() => scanNow.sent); await aim(page, at, eye); await page.waitForFunction(n => scanNow.sent > n, n, { timeout: 2500 }).catch(() => {}); await page.waitForFunction(() => !scanNow.reading.length); await settle(page); };
  await go({ x: W, y: FLOOR, z: 0 }); assert.match(await text(), /floor line on both sides/); assert.equal(await hidden(), 0);
  await go({ x: 2.1, y: FLOOR, z: 0 }); await go({ x: W, y: FLOOR, z: 1.7 }); assert.equal(await hidden(), 1); await shot('turn'); assert.doesNotMatch(await text(), /two steps/);
  assert.deepEqual(page.errors, []); return 'walkthrough: floor lines on both sides place a hidden corner without a step';
}
const done = await Promise.allSettled([walk(), photo(), turn()]); for (const k of done) console.log(k.value || k.reason); await browser.close(); server.close(); process.exit(done.every(k => k.value) ? 0 : 1);

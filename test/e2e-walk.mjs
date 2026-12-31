// Walks through a simulated two-room house without touching anything, with answers that arrive late and out of order.
import assert from 'node:assert/strict';
import { serve, launch, open, settle, claude } from './page.mjs';
const { url, server } = await serve({ 'ai/ort.wasm.min.mjs': 'test/fake-ort.js' }), browser = await launch(), KEY = `sk-ant-${'x'.repeat(30)}`;
const W = 3.84, D = 2.88, FLOOR = -1.344, HOUSE = { height: 2.4, rooms: [{ name: 'living room', poly: [[0, 0], [W, 0], [W, D], [0, D]], sides: ['wall', 'wall', 'stairs', 'wall'] }, { name: 'office', poly: [[3.94, 0], [6.6, 0], [6.6, D], [3.94, D]] }],
  openings: [{ type: 'door', rooms: [0, 1], at: [[[W, 1.2], [W, 2]], [[3.94, 2], [3.94, 1.2]]] }, { type: 'window', rooms: [0], at: [[[1, 0], [2, 0]]] }] };

async function run(trouble) {
  const calls = [], failures = trouble ? [null, { status: 401, body: { type: 'error', error: { type: 'authentication_error', message: 'invalid x-api-key' } } }] : [], shot = n => process.argv[2] && page.screenshot({ path: `${process.argv[2]}/walk-${n}.png` });
  const page = await open(browser, url, { camera: 'upright' }, { query: '', first: 'Walk slowly|look along|walls', before: async page => {
    await claude(page, HOUSE, FLOOR, { calls, failures, delay: n => n % 3 ? 100 : 900 });
    await page.check('[name=kind][value=walk]'); await page.fill('#key', KEY); await page.click('#keyForm button');
    if (!trouble) await page.screenshot({ path: `${process.argv[2] || '/tmp'}/walk-home.png`, fullPage: true });
  } });
  const text = id => page.textContent(id), state = () => page.evaluate(() => ({ sent: scanNow.sent, reading: scanNow.reading.length, rooms: scanNow.survey?.rooms.length, active: scanNow.survey?.active.id, closed: scanNow.survey?.rooms.map(r => !!r.outline()), kind: scanNow.plan?.kind, problem: scanNow.problem?.message }));
  /** Moves the phone, and lets it take a picture there if it wants to. */
  const go = async (x, z, ax, az, y = -0.6) => { const n = (await state()).sent; await page.evaluate(([x, z, ax, az, y]) => { fake.eye = { x, y: 0, z }; fake.at = { x: ax, y, z: az }; }, [x, z, ax, az, y]); await page.waitForFunction(n => scanNow.sent > n || scanNow.problem, n, { timeout: 1300 }).catch(() => {}); for (let i = 0; i < 100 && calls.length < (await state()).sent; i++) await page.waitForTimeout(20); await page.waitForTimeout(60); }; // The stand-in answers for where the phone is when the request arrives.
  const turn = async (x, z, n = 9, from = 0) => { for (let i = 0; i < n; i++) { const a = from + i / n * 2 * Math.PI; await go(x, z, x + 2 * Math.sin(a), z - 2 * Math.cos(a)); } };
  const calm = () => page.waitForFunction(() => !scanNow.reading.length, null, { timeout: 6000 });
  if (trouble) {
    await go(1.9, 1.4, 3.8, 0); await calm(); await go(1.9, 1.4, 3.8, 2.8); await page.waitForFunction(() => scanNow.problem); await settle(page);
    assert.match(await text('#step'), /did not accept the key/); assert.equal(await text('#main'), 'Enter another key'); const n = (await state()).sent;
    await go(1, 1, 0, 0); assert.equal((await state()).sent, n, 'nothing is sent while there is a problem');
    await page.click('#main'); await settle(page); await page.fill('#keyLater', KEY); await page.click('#keyDialog button:not([type])'); await go(1.9, 1.4, 3.8, 2.8); assert.ok((await state()).sent > n);
    // A pause stops the pictures, and a long walk stops by itself after a batch.
    await calm(); await settle(page); await page.click('#main'); await settle(page); assert.match(await text('#step'), /Paused/); const m = (await state()).sent; await go(2.6, 2.2, 0, 0); assert.equal((await state()).sent, m);
    await page.click("#main"); await settle(page); await page.evaluate(() => { scanNow.limit = scanNow.sent; }); await settle(page); assert.match(await text('#step'), /Take up to 40 more/); const full = (await state()).sent; await go(0.6, 2.2, 3.8, 0); assert.equal((await state()).sent, full);
    await page.click('#main'); await go(0.6, 2.2, 3.8, 0); assert.ok((await state()).sent > full); await calm(); await settle(page);
    // By hand: a corner, and Undo.
    await page.click('#alts button:has-text("Place a corner myself")'); await settle(page); assert.match(await text('#title'), /Mark the corner yourself/); await page.click('#alts button:has-text("Go on without it")'); await settle(page); assert.match(await text('#title'), /^Walkthrough/);
    return `trouble, ${(await state()).sent} pictures`;
  }
  await turn(1.9, 1.4); await shot('one'); await go(1.9, 1.4, 3.8, 0, 0.9); await turn(1, 1.9, 6, 0.4); await calm(); await settle(page); await shot('room');
  assert.deepEqual((await state()).closed, [true], JSON.stringify(await state())); assert.match(await text('#title'), /living room \(\d+ pictures, about \$0\.\d\d\)/);
  await go(3.3, 1.6, 5.5, 1.6); await go(4.6, 1.6, 6.5, 0.1); await calm(); assert.equal((await state()).active, 2);
  await turn(5.2, 1.4); await go(5.2, 1.4, 6.6, 2.88, 0.9); await turn(5.6, 1.9, 6, 0.3); await calm(); await settle(page); await shot('two');
  const s = await state(); assert.deepEqual([s.rooms, s.closed], [2, [true, true]], await page.evaluate(() => JSON.stringify(scanNow.survey.rooms.map(r => r.corners)))); assert.ok(s.sent <= 40, `${s.sent} pictures`);
  await page.click('#alts button:has-text("Done: see my house")'); await page.waitForSelector('#result:not([hidden])', { timeout: 8000 }); await page.evaluate(() => { document.getElementById('gl').style.display = 'none'; }); await shot('result'); await page.click('#looks [data-look=plan]'); await shot('plan');
  const r = await page.evaluate(() => JSON.parse(localStorage.getItem('room-scan-last')));
  assert.equal(r.mode, 'walk'); assert.equal(JSON.stringify(r).includes('sk-ant'), false); assert.deepEqual(r.rooms.map(k => [k.name, k.closed, k.corners.length]), [['living room', true, 4], ['office', true, 4]]);
  for (const [k, want] of [[0, W * D], [1, 2.66 * D]]) assert.ok(Math.abs(r.rooms[k].floorArea - want) < 0.4, `area ${r.rooms[k].floorArea} should be ${want}`);
  assert.deepEqual(r.rooms[0].openings.map(o => [o.type, o.leadsTo]).sort(), [['door', 2], ['stairs', null], ['window', null]], JSON.stringify(r.rooms[0].openings));
  assert.deepEqual(page.errors, []); return `${s.sent} pictures, ${r.rooms.map(k => k.floorArea)} m2, $${r.ai.dollars}`;
}
process.on('unhandledRejection', () => {});
try { for (const x of await Promise.all([run(false), run(true)])) console.log(x); console.log('walkthrough passed'); }
catch (e) { console.error(e); process.exitCode = 1; }
finally { await browser.close(); server.close(); }

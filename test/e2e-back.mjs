// The result of a walkthrough leads back to the live view, and a view that is wrong can be put right.
import assert from 'node:assert/strict';
import { serve, launch, open, settle, aim, claude } from './page.mjs';
const { url, server } = await serve({ 'ai/ort.wasm.min.mjs': 'test/fake-ort.js' }), browser = await launch(), KEY = `sk-ant-${'x'.repeat(30)}`;
const FLOOR = -1.344, POLY = [[0, 0], [3.84, 0], [3.84, 1.5], [2.5, 1.5], [2.5, 2.88], [0, 2.88]], ROOM = { height: 2.4, blind: POLY[3], openings: [{ type: 'window', rooms: [0], at: [[[0.9, 0], [1.4, 0]]] }, { type: 'window', rooms: [0], at: [[[1.9, 0], [2.4, 0]]] }], rooms: [{ name: 'kitchen', poly: POLY }] };
const shot = (page, n) => process.argv[2] && page.screenshot({ path: `${process.argv[2]}/back-${n}.png` });
try {
  const page = await open(browser, url, { camera: 'upright' }, { query: '', first: 'Walk slowly|look along|walls', before: async page => { await claude(page, ROOM, FLOOR, {}); await page.check('[name=kind][value=walk]'); await page.fill('#key', KEY); await page.click('#keyForm button'); } });
  const text = id => page.textContent(id), press = async t => { await page.waitForTimeout(450); await page.click(`#panel button:has-text("${t}")`); await settle(page); }, calm = () => page.waitForFunction(() => !scanNow.reading.length, null, { timeout: 6000 }), list = () => page.evaluate(() => scanNow.survey.active.corners.map(c => [c.x, c.z]));
  const look = async (x, z, ax, az, y = -0.7) => { await aim(page, { x: ax, y, z: az }, { x, y: 0, z }); await page.waitForTimeout(950); await calm(); await settle(page); };
  const has = (all, want, e = 0.12) => want.forEach(w => assert.ok(all.some(c => Math.hypot(c[0] - w[0], c[1] - w[1]) < e), JSON.stringify([w, all])));
  for (let i = 0; i < 9; i++) { const a = i * 0.7; await look(1.3, 1.3, 1.3 + 2 * Math.sin(a), 1.3 - 2 * Math.cos(a)); }
  await page.evaluate(() => { scanNow.settled(); }); await settle(page); await shot(page, 'dashed');
  await press('The dashed lines are right'); assert.match(await text('#toast'), /closed along those lines/); assert.ok(await page.evaluate(() => scanNow.survey.active.settled)); has(await list(), POLY); assert.match(await text('#alts'), /Place a corner myself/);
  // Done, and back again while the camera is still on.
  const before = await list(); await press('Done: see my house'); await page.waitForSelector('#result:not([hidden])'); await shot(page, 'result'); assert.ok(await page.isHidden('#panel')); assert.match(await text('#walls'), /sq ft/); assert.doesNotMatch(await text('#summary'), /dashed|guess/);
  const sent = await page.evaluate(() => scanNow.sent); await page.waitForTimeout(1200); assert.equal(await page.evaluate(() => scanNow.sent), sent, 'no pictures while the result shows');
  await page.click('#relive'); await settle(page); assert.ok(await page.isVisible('#panel')); assert.ok(await page.isHidden('#result')); assert.match(await text('#step'), /Paused/); assert.deepEqual(await list(), before); await shot(page, 'again');
  // Both windows were drawn too far to the left. The person says so.
  const wins = () => page.evaluate(() => scanNow.survey.active.openings.filter(o => o.type === 'window' && o.mid).map(o => o.mid.x).sort((a, b) => a - b));
  await page.evaluate(() => { const s = scanNow.survey, at = s.log.findLastIndex(e => e.photo), e = s.log[at]; for (const k of s.active.sightings) for (const n of ['left', 'right', 'top']) if (k[n]) { const a = -0.14, d = k[n]; k[n] = { x: d.x * Math.cos(a) - d.z * Math.sin(a), y: d.y, z: d.x * Math.sin(a) + d.z * Math.cos(a) }; } s.placeOpenings(s.active); });
  const wrong = await wins(); assert.ok(wrong.length === 2 && wrong[0] < 1, JSON.stringify(wrong));
  await aim(page, { x: 1.65, y: 0.1, z: 0 }, { x: 1.65, y: 0, z: 2.75 }); await shot(page, 'wrong'); await press('Something is off'); await shot(page, 'off'); await press('Check what I am looking at'); await page.waitForTimeout(900); await calm(); await settle(page);
  if (/How much/.test(await text('#title'))) { assert.match(await text('#step'), /to the right/); await shot(page, 'ask'); await press('No, only these'); }
  assert.match(await text('#toast'), /Redrew 2 windows/); const now = await wins(); assert.ok(Math.abs(now[0] - 1.15) < 0.06 && Math.abs(now[1] - 2.15) < 0.06, JSON.stringify(now)); await shot(page, 'fixed');
  await press('Something is off'); await press('Nothing is wrong'); assert.match(await text('#step'), /Paused/);
  // A wall is lined up with another one by tapping both.
  const tap = async (x, y, z) => { await page.waitForTimeout(450); const q = await page.evaluate(p => { const g = scanNow.project({ x: p[0], z: p[2] }, p[1]); return g && [g[0] * innerWidth, g[1] * innerHeight]; }, [x, y, z]); assert.ok(q, 'in view'); await page.mouse.click(...q); await settle(page); };
  await aim(page, { x: 1.25, y: -0.5, z: 2.88 }, { x: 1.2, y: 0, z: 0.5 }); await tap(1.25, 1.3, 2.88); assert.match(await text('#title'), /What is this side/); await shot(page, 'side'); await press('Line up other walls with it'); assert.match(await text('#title'), /Line up two walls/); await shot(page, 'align');
  await aim(page, { x: 3.1, y: -0.5, z: 1.5 }, { x: 0.6, y: 0, z: 0.5 }); await tap(3.1, 1.3, 1.5); assert.match(await text('#toast'), /Lined up. The wall moved 4'/); assert.ok(!(await list()).some(c => Math.abs(c[1] - 1.5) < 0.1)); await page.waitForTimeout(450); await page.click('#main'); await settle(page); await shot(page, 'aligned'); assert.match(await text('#step'), /Paused/); await page.click('#back'); await settle(page); has(await list(), POLY);
  // The Edit tools change the scan that is still on, and the live view shows it.
  await press('Done: see my house'); await page.waitForSelector('#result:not([hidden])'); await page.click('#edit'); await page.click('#editTools [data-tool=length]');
  const spot = async (x, z) => { const [px, py] = await page.evaluate(p => planAt(p), [x, z]), b = await page.locator('#final').boundingBox(); await page.mouse.click(b.x + px, b.y + py); };
  await spot(1.9, 0.02); await shot(page, 'edit'); await page.fill('#editInput', "13' 6\""); await page.click('#editSet'); assert.match(await text('#editHow'), /now 13' 6"/); await page.click('#editDone'); await page.click('#relive'); await settle(page);
  const wide = async () => { const l = (await list()).map(c => c[0]); return Math.max(...l) - Math.min(...l); }; assert.ok(Math.abs(await wide() - 13.5 * 0.3048) < 0.05, `${await wide()}`); await page.click('#back'); await settle(page); has(await list(), POLY);
  // The camera goes off, and the scan goes on in a new session that starts somewhere else.
  await press('Done: see my house'); await page.evaluate(() => { scanNow.session.end(); }); await page.waitForSelector('#result:not([hidden])'); await page.evaluate(() => { document.getElementById('gl').style.display = 'none'; }); assert.ok(await page.isVisible('#relive')); await shot(page, 'ended');
  const old = await list(); await page.click('#relive'); await aim(page, { x: 1.3, y: FLOOR, z: 1.6 }, { x: 1.3, y: 0, z: 1 }); await page.waitForFunction(() => /first corner/.test(document.getElementById('title').textContent), null, { timeout: 8000 });
  await page.evaluate(() => { scanNow.space = scanNow.space.getOffsetReferenceSpace(new XRRigidTransform({ x: 1.3, y: 0, z: -2 }, { x: 0, y: Math.sin(0.4), z: 0, w: Math.cos(0.4) })); }); await settle(page); await shot(page, 'first');
  const place = async () => { const c = await page.evaluate(() => { const c = scanNow.survey.active.corner(scanNow.lining.lit); return { x: c.x, z: c.z }; }); await aim(page, { x: c.x, y: FLOOR, z: c.z }, { x: 1.3, y: 0, z: 1.2 }); await page.waitForTimeout(450); };
  await place(); await press('The cross is on that corner'); await press('Next: a second corner'); await place(); await shot(page, 'second'); await press('The cross is on that corner'); await press('Done: the lines fit the room');
  assert.match(await text('#step'), /Paused/); { const k = await list(); assert.equal(k.length, old.length); has(k, old, 0.005); } await shot(page, 'lined');
  const q = await page.evaluate(() => { const c = scanNow.camera; return [c.x, c.y, c.z]; }); assert.ok(Math.hypot(q[0] - 1.3, q[2] - 1.2) < 0.05 && Math.abs(q[1]) < 0.05, JSON.stringify(q));
  const had = await page.evaluate(() => scanNow.sent); await press('Carry on'); await look(1.5, 1.4, 3.84, 0); await look(1.4, 1.2, 0, 2.88); assert.ok(await page.evaluate(() => scanNow.sent) > had); assert.equal((await list()).length, old.length); has(await list(), POLY);
  await press('Done: see my house'); await page.waitForSelector('#result:not([hidden])'); await page.click('#again'); await page.waitForSelector('#home:not([hidden])'); assert.deepEqual(page.errors, []); console.log('back to the live view, and a wrong view put right');
} catch (e) { console.error(e); process.exitCode = 1; }
await browser.close(); server.close();

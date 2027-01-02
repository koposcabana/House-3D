// The Edit tools on the finished floor plan: walls on one line, an angle, a length, and a doorway without a door, each with Undo.
import assert from 'node:assert/strict';
import { serve, launch } from './page.mjs';
import { shoot } from './survey.test.mjs';
import { describe } from './house.js';
import { Survey } from '../survey.js';
const FLOOR = -1.4, house = { height: 2.5, openings: [{ type: 'door', rooms: [0], at: [[[0, 1.2], [0, 2.1]]] }, { type: 'window', rooms: [0], at: [[[3.3, 4], [2.5, 4]]] }, { type: 'window', rooms: [0], at: [[[1.5, 4], [0.8, 4]]] }], rooms: [{ name: 'kitchen', poly: [[0, 0], [4.4, 0], [4.4, 1.4], [3.8, 1.4], [3.8, 2.2], [5, 2.2], [5, 4], [0, 4]] }] };
function made() {
  const s = new Survey(FLOOR); s.live = true; s.square = s.squareStart = true;
  for (const at of [{ x: 1.8, z: 2 }, { x: 2.6, z: 0.9 }, { x: 2.8, z: 3.2 }]) for (let k = 0; k < 14; k++) { const a = k * Math.PI / 7, photo = shoot(at, { x: at.x + 2 * Math.sin(a), y: FLOOR + 0.9, z: at.z - 2 * Math.cos(a) }); s.apply({ photo, seen: describe(photo, house, FLOOR), spots: {}, live: true, path: k, wanted: 'walk' }); }
  return { ...s.toResult({ version: 'test', mode: 'walk', ai: { dollars: 0 } }), log: s.record() };
}
const { url, server } = await serve(), browser = await launch(), shot = (page, n) => process.argv[2] && page.screenshot({ path: `${process.argv[2]}/edit-${n}.png` });
try {
  const context = await browser.newContext({ viewport: { width: 412, height: 800 }, hasTouch: true }), page = await context.newPage(), errors = []; page.setDefaultTimeout(5000);
  page.on('pageerror', e => errors.push(e.message));
  // The plan says where each place in the house is on the screen.
  await page.route('**/app.js*', async r => { const res = await r.fetch(); await r.fulfill({ response: res, body: (await res.text()).replace('planAt = drawPlan(', 'planAt = window.planAt = drawPlan(') }); });
  await page.addInitScript(r => { if (!localStorage.getItem('room-scan-last')) localStorage.setItem('room-scan-last', r); }, JSON.stringify(made()));
  await page.goto(url); await page.click('#last'); await page.click('#looks [data-look=plan]'); await shot(page, 'start');
  const saved = () => page.evaluate(() => JSON.parse(localStorage.getItem('room-scan-last')).rooms[0]), near = (r, x, z) => r.corners.some(c => Math.hypot(c[0] - x, c[1] - z) < 0.1), how = () => page.textContent('#editHow'), press = t => page.click(`#editTop button:has-text("${t}")`);
  const tap = async (x, z) => { const [px, py] = await page.evaluate(p => planAt(p), [x, z]), b = await page.locator('#final').boundingBox(); await page.touchscreen.tap(b.x + px, b.y + py); };
  await page.click('#edit'); assert.match(await how(), /should stay/); assert.ok(await page.isDisabled('#editUndo')); const first = await saved(), places = () => page.evaluate(() => ['editTools', 'editUndo', 'editInput', 'final'].map(k => document.getElementById(k).getBoundingClientRect().top)), rest = await places();
  // The wall at 5 stays, and the one at 4.4 lines up with it. A wall that is square to it cannot.
  await tap(5, 3.2); assert.match(await how(), /blue wall stays/); await shot(page, 'anchor'); await tap(2, 0); assert.match(await how(), /not parallel/); await tap(4.4, 0.7); assert.match(await how(), /Lined up/); let r = await saved(); assert.ok(near(r, 5, 0) && near(r, 5, 1.4) && !near(r, 4.4, 0), JSON.stringify(r.corners)); await shot(page, 'line');
  await page.click('#editUndo'); assert.deepEqual((await saved()).corners, first.corners); await page.click('#editRedo'); assert.deepEqual((await saved()).corners, r.corners);
  // More than one wall can follow the same one.
  await tap(3.8, 1.8); r = await saved(); assert.ok(r.corners.every(c => c[0] < 0.1 || Math.abs(c[0] - 5) < 0.1), JSON.stringify(r.corners)); assert.equal(r.corners.length, 4); await page.click('#editUndo'); assert.equal((await saved()).corners.length, 8);
  // A length: the end with the dot moves, and the walls there move along.
  await page.click('#editTools [data-tool=length]'); await tap(2, 4); assert.match(await how(), /16' \d/); await shot(page, 'length'); await page.fill('#editInput', "17' 0\""); await page.click('#editSet'); assert.match(await how(), /now 17' 0"/); r = await saved(); const long = () => Math.max(...r.corners.map(c => c[0])) - Math.min(...r.corners.map(c => c[0])); assert.ok(Math.abs(long() - 17 * 0.3048) < 0.05, `${long()}`); assert.ok(r.closed);
  await page.fill('#editInput', 'abc'); await page.click('#editSet'); assert.match(await how(), /such as/); await page.click('#editUndo');
  // An angle: 45 degrees at the corner by the origin, then back to square.
  await page.click('#editTools [data-tool=angle]'); await tap(0, 4); assert.match(await how(), /corner is 90°/); await shot(page, 'angle'); assert.deepEqual(await places(), rest, 'nothing changes its place'); await page.fill('#editInput', '80'); await page.click('#editSet'); assert.match(await how(), /now 80°/); const bent = await saved(); assert.ok(bent.closed); assert.notDeepEqual(bent.corners, first.corners); await shot(page, 'angled'); await press('90°'); assert.match(await how(), /now 90°/);
  // The doorway has no door in it.
  await page.click('#editTools [data-tool=opening]'); await tap(0, 1.65); assert.match(await how(), /What is the yellow one/); await press('Opening without'); assert.deepEqual((await saved()).openings.filter(o => o.type !== 'window').map(o => o.type), ['framed opening']); await shot(page, 'opening'); await page.click('#editUndo'); assert.deepEqual((await saved()).openings.filter(o => o.type !== 'window').map(o => o.type), ['door']); await page.click('#editRedo');
  // Windows side by side share one size, until the person says that one differs.
  const sizes = async () => (await saved()).openings.filter(o => o.type === 'window').map(o => Math.hypot(o.from[0] - o.to[0], o.from[1] - o.to[1])).sort(), win = async () => { const o = (await saved()).openings.filter(o => o.type === 'window').sort((p, q) => p.from[0] - q.from[0])[0]; await tap((o.from[0] + o.to[0]) / 2, (o.from[1] + o.to[1]) / 2); };
  let [p, q] = await sizes(); assert.ok(Math.abs(p - q) < 0.005, `${p} ${q}`); await win(); await shot(page, 'window'); await press('Not the same size'); [p, q] = await sizes(); assert.ok(Math.abs(p - q) > 0.07, `${p} ${q}`); await win(); await press('Same size as the others'); [p, q] = await sizes(); assert.ok(Math.abs(p - q) < 0.005); assert.deepEqual(await places(), rest);
  await page.click('#editDone'); assert.ok(await page.isVisible('#edit')); await page.click('#looks [data-look=solid]'); await shot(page, 'solid');
  // What was edited is still there after opening the page again, and can still be taken back.
  const end = await saved(); await page.reload(); await page.click('#last'); await page.click('#edit'); assert.deepEqual((await saved()).corners, end.corners); assert.ok(await page.isEnabled('#editUndo')); await page.click('#editDone');
  assert.deepEqual(errors, []); console.log('edited the floor plan');
} catch (e) { console.error(e); process.exitCode = 1; }
await browser.close(); server.close();

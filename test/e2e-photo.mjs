// Maps a simulated two-room house in Photo mode by following the light. Claude's side is a stand-in that answers over
// the real connection code with what each picture would show.
import assert from 'node:assert/strict';
import { serve, launch, open, settle, aim, claude } from './page.mjs';
const { url, server } = await serve({ 'ai/ort.wasm.min.mjs': 'test/fake-ort.js' }), browser = await launch(), KEY = `sk-ant-${'x'.repeat(30)}`;
const W = 3.84, D = 2.88, FLOOR = -1.344, HOUSE = { height: 2.4, rooms: [{ name: 'living room', poly: [[0, 0], [W, 0], [W, D], [0, D]], sides: ['wall', 'wall', 'stairs', 'wall'] }, { name: 'office', poly: [[3.94, 0], [6.6, 0], [6.6, D], [3.94, D]] }],
  openings: [{ type: 'door', rooms: [0, 1], at: [[[W, 1.2], [W, 2]], [[3.94, 2], [3.94, 1.2]]] }, { type: 'window', rooms: [0], at: [[[1, 0], [2, 0]]] }] };
const shot = (page, name) => process.argv[2] && page.screenshot({ path: `${process.argv[2]}/photo-${name}.png` });
const text = (page, id) => page.textContent(id);

async function run(camera, trouble) {
  const calls = [], failures = trouble ? [{ status: 401, body: { type: 'error', error: { type: 'authentication_error', message: 'invalid x-api-key' } } }, 'cut', 'refusal'] : [];
  const page = await open(browser, url, { camera }, { first: 'picture of any corner', before: async page => {
    await claude(page, HOUSE, FLOOR, { calls, failures, over: camera === 'upside down' });
    assert.match(await text(page, '#version'), /^Version \d/); assert.ok(await page.isHidden('#update'));
    await page.check('[name=kind][value=photo]');
    assert.equal(await text(page, '#start'), 'Add your key below first');
    await page.fill('#key', 'hello'); await page.click('#keyForm button'); assert.match(await text(page, '#keyState'), /does not look like/);
    await page.fill('#key', KEY); await page.click('#keyForm button'); assert.match(await text(page, '#keyState'), /ending in xxxx/);
    if (!trouble && camera === 'upright') await page.screenshot({ path: `${process.argv[2] || '/tmp'}/photo-home.png`, fullPage: true });
  } });
  const plan = () => page.evaluate(() => { const { plan: p, survey: s } = scanNow; return { kind: p.kind, stand: p.stand, aim: p.aim, photos: s.photos.length }; });
  const press = async (action, until) => { await page.click(`#controls button[data-action=${action}]`); await page.waitForFunction(until, null, { timeout: 8000 }).catch(async e => { throw new Error(`${await text(page, '#step')} ${page.errors} ${e.message}`); }); await settle(page); };
  const take = n => press('take', `scanNow.survey.photos.length === ${n} && !scanNow.waiting`);
  await aim(page, { x: 0.1, y: -0.2, z: 0.1 }, { x: 2.4, y: 0, z: 1.9 });
  if (trouble) {
    await press('take', 'scanNow.problem'); assert.match(await text(page, '#step'), /did not accept the key/);
    await press('take', 'scanNow.problem && !scanNow.waiting && /cut short/.test(scanNow.problem.message)');
    await press('resend', '/would not describe/.test(scanNow.problem?.message)');
    await take(1); await page.click('#back'); await settle(page);
    assert.equal((await plan()).photos, 0, 'Back takes the picture away');
    assert.ok(await page.isDisabled('#back'));
    await page.click('#finish'); await page.waitForSelector('#home:not([hidden])');
    await page.evaluate(() => { document.getElementById('gl').style.display = 'none'; }); // Only the simulation leaves it on screen.
    await page.click('#forget'); assert.equal(await page.evaluate(() => JSON.stringify(localStorage).includes('sk-ant')), false);
    return ['trouble', calls.length];
  }
  await take(1);
  // Marking by hand: the green circle guesses the next corner, and finds it once it is in view.
  await page.click('#alts button:has-text("Mark the next corner myself")'); await settle(page);
  assert.doesNotMatch(await text(page, '#step'), /corner \d/);
  await aim(page, { x: W - 0.25, y: FLOOR, z: 0.15 });
  const circle = () => page.evaluate(() => scanNow.marker), near = (p, x, z, e = 0.08) => assert.ok(p && Math.hypot(p.x - x, p.z - z) < e, JSON.stringify([p, x, z]));
  await page.waitForFunction(() => scanNow.marker?.seen, null, { timeout: 8000 }); near(await circle(), W, 0); await settle(page);
  assert.match(await text(page, '#main'), /green circle is right/); await shot(page, `${camera[0]}-mark`);
  // Dragging moves the circle by as much as the finger moved, and it stays where it was put.
  const onScreen = p => page.evaluate(q => { const m = scanNow.mesh.m, [x, y, w] = [0, 1, 3].map(i => m[i] * q.x + m[4 + i] * q.y + m[8 + i] * q.z + m[12 + i]); return [(x / w + 1) / 2 * innerWidth, (1 - y / w) / 2 * innerHeight]; }, { ...p, y: FLOOR });
  const drag = async (p, q) => { await page.mouse.move(...await onScreen(p)); await page.mouse.down(); await page.mouse.move(...await onScreen(q), { steps: 8 }); await page.mouse.up(); await settle(page); };
  await drag(await circle(), { x: W - 0.2, z: 0.2 }); near(await circle(), W - 0.2, 0.2); await settle(page, 60); near(await circle(), W - 0.2, 0.2);
  // A stray tap leaves it there. Undo puts it back, and from there a tap still places it.
  await page.mouse.click(...await onScreen({ x: W, z: 0 })); await settle(page); near(await circle(), W - 0.2, 0.2);
  await page.click('#back'); await settle(page); near(await circle(), W, 0);
  await page.mouse.click(...await onScreen({ x: W, z: 0 })); await settle(page); near(await circle(), W, 0, 0.02);
  await page.click('#main'); await settle(page);
  const read = () => page.evaluate(() => scanNow.survey.active.corners.map(c => [c.x, c.z, !!c.next])), c = await read();
  assert.ok(c.length === 2 && c[0][2] && Math.hypot(c[1][0] - W, c[1][1]) < 0.02, JSON.stringify(c));
  // A corner that is already placed can be dragged too, and Back puts it back.
  await drag({ x: W, z: 0 }, { x: W - 0.3, z: 0.1 }); near({ x: (await read())[1][0], z: (await read())[1][1] }, W - 0.3, 0.1);
  assert.match(await text(page, '#toast'), /Moved the corner/); assert.equal((await read())[0][2], true, 'still joined');
  await page.click('#back'); await settle(page); assert.deepEqual(await read(), c);
  // Tapping a side that is there asks what it is. The same question comes up for a side being marked.
  const alt = async t => { await page.click(`#alts button:has-text("${t}")`); await settle(page); };
  await page.mouse.click(...await onScreen({ x: W - 0.35, z: 0 })); await settle(page);
  assert.match(await text(page, '#step'), /blue line/); await shot(page, `${camera[0]}-pick`); await alt('Railing');
  assert.deepEqual(await page.evaluate(() => scanNow.survey.active.openings.filter(o => o.mid).map(o => o.type)), ['railing']);
  await page.click('#back'); await settle(page); await page.click('#back'); await settle(page);
  assert.equal(await page.evaluate(() => scanNow.survey.active.corners.length), 1);
  await alt('Mark the next corner myself'); await alt('This side is not a wall'); await alt('Stairs going up');
  assert.match(await text(page, '#step'), /bottom step to the right of the yellow line end/);
  await aim(page, { x: W - 0.6, y: FLOOR, z: 0.35 }); await page.mouse.click(...await onScreen({ x: W, z: 0 })); await settle(page);
  await shot(page, `${camera[0]}-stairs`); await page.click('#main'); await settle(page);
  assert.deepEqual(await page.evaluate(() => scanNow.survey.active.openings.filter(o => o.side).map(o => o.type)), ['stairs']);
  await page.click('#back'); await settle(page);
  let i = 1, away = false, door = false;
  for (let p; (p = await plan()).kind !== 'done'; i++) {
    assert.ok(i < 45, `never finished: ${await text(page, '#step')}`);
    if (i === 1) { await shot(page, `${camera[0]}-next`); assert.match(await text(page, '#step'), /yellow ring|Take the picture/); }
    if (p.kind === 'door' && !door) { door = true; await aim(page, { ...p.stand, y: FLOOR }); assert.match(await text(page, '#step'), /Walk to the light/); await shot(page, `${camera[0]}-door`); await aim(page, { ...p.stand, y: FLOOR, x: -9 }); assert.match(await text(page, '#step'), /Turn (left|right) to find/); }
    await aim(page, p.aim, { x: p.stand.x, y: 0, z: p.stand.z });
    assert.match(await text(page, '#step'), /Take the picture/);
    await take(i + 1);
  }
  assert.equal(await text(page, '#title'), 'All done'); await shot(page, `${camera[0]}-done`);
  await page.click('#main'); await page.waitForSelector('#result:not([hidden])'); await shot(page, `${camera[0]}-result`);
  const r = await page.evaluate(() => JSON.parse(localStorage.getItem('room-scan-last')));
  assert.equal(JSON.stringify(r).includes('sk-ant'), false, 'the key is never in the results');
  assert.deepEqual(r.rooms.map(k => [k.name, k.closed, k.corners.length]), [['living room', true, 4], ['office', true, 4]]);
  for (const [k, want] of [[0, W * D], [1, 2.66 * D]]) assert.ok(Math.abs(r.rooms[k].floorArea - want) < 0.35, `area ${r.rooms[k].floorArea} should be ${want}`);
  assert.deepEqual(r.rooms[0].openings.map(o => [o.type, o.leadsTo]).sort(), [['door', 2], ['stairs', null], ['window', null]]);
  assert.deepEqual(r.rooms[0].sides.filter(k => k !== 'wall'), ['stairs']);
  assert.equal(r.ai.flipped, camera === 'upside down');
  for (const c of calls) assert.ok(c.h.authorization === `Bearer ${KEY}` && c.q.model === 'claude-opus-5-6' && c.jpg[0] === 0xff && c.jpg[1] === 0xd8, JSON.stringify([c.h, c.q.model, c.jpg.length, c.jpg[0]]));
  if (process.argv[2]) (await import('node:fs')).writeFileSync(`${process.argv[2]}/photo-${camera[0]}.jpg`, calls.at(1).jpg);
  assert.deepEqual(page.errors, []);
  return [camera, `${r.photos} pictures`, r.rooms.map(k => k.corners), r.ai];
}
process.on('unhandledRejection', () => {}); // Requests still open when a check fails would hide the real reason.
try { for (const x of await Promise.all([run('upright'), run('upside down'), run('upright', true)])) console.log(JSON.stringify(x)); console.log('photo mode passed'); }
catch (e) { console.error(e); process.exitCode = 1; }
finally { await browser.close(); server.close(); }

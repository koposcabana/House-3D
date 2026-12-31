// Maps a simulated two-room house in Photo mode by following the light. Claude's side is a stand-in that answers over
// the real connection code with what each picture would show.
import assert from 'node:assert/strict';
import { serve, launch, open, settle, aim } from './page.mjs';
import { describe } from './house.js';
import { look } from './math.js';
const { url, server } = await serve({ 'ai/ort.wasm.min.mjs': 'test/fake-ort.js' }), browser = await launch(), KEY = `sk-ant-${'x'.repeat(30)}`;
const W = 3.84, D = 2.88, FLOOR = -1.344, HOUSE = { height: 2.4, rooms: [{ name: 'living room', poly: [[0, 0], [W, 0], [W, D], [0, D]] }, { name: 'office', poly: [[3.94, 0], [6.6, 0], [6.6, D], [3.94, D]] }],
  openings: [{ type: 'door', rooms: [0, 1], at: [[[W, 1.2], [W, 2]], [[3.94, 2], [3.94, 1.2]]] }, { type: 'window', rooms: [0], at: [[[1, 0], [2, 0]]] }] };
const shot = (page, name) => process.argv[2] && page.screenshot({ path: `${process.argv[2]}/photo-${name}.png` });
const text = (page, id) => page.textContent(id);

async function run(camera, trouble) {
  const calls = [], failures = trouble ? [{ status: 401, body: { type: 'error', error: { type: 'authentication_error', message: 'invalid x-api-key' } } }, 'cut', 'refusal'] : [];
  let over = camera === 'upside down';
  const page = await open(browser, url, { camera }, { first: 'picture of any corner', before: async page => {
    await page.route('https://api.anthropic.com/**', async r => {
      const headers = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' };
      if (r.request().method() === 'OPTIONS') return r.fulfill({ status: 204, headers });
      const q = r.request().postDataJSON(), h = r.request().headers();
      const [image, words] = q.messages[0].content, [, w, high] = words.text.match(/(\d+) by (\d+) pixels/).map(Number), jpg = Buffer.from(image.source.data, 'base64');
      calls.push({ q, h, jpg });
      const fail = failures.shift(), send = m => r.fulfill({ status: 200, headers, json: { id: 'msg_1', type: 'message', role: 'assistant', model: q.model, usage: { input_tokens: 3000, output_tokens: 700 }, ...m } });
      if (fail?.status) return r.fulfill({ status: fail.status, headers, json: fail.body });
      if (fail) return send({ stop_reason: fail === 'cut' ? 'max_tokens' : 'refusal', content: [] });
      const { eye, at } = await page.evaluate(() => ({ eye: fake.eye, at: fake.at })), { pose, view, projection } = look(eye, at, true);
      const s = describe({ camera: eye, matrix: pose, view, projection }, HOUSE, FLOOR), px = p => p && { x: Math.round(p.x * w), y: Math.round(p.y * high) };
      const body = { upside_down: over, ...s, corners: s.corners.map(c => ({ ...c, floor: px(c.floor), ceiling: px(c.ceiling), wall_left: px(c.wall_left), wall_right: px(c.wall_right) })), openings: s.openings.map(o => ({ ...o, left: px(o.left), right: px(o.right) })) };
      over = false;
      await send({ stop_reason: 'end_turn', content: [{ type: 'text', text: JSON.stringify(body) }] });
    });
    assert.match(await text(page, '#version'), /^Version \d/); assert.ok(await page.isHidden('#update'));
    assert.ok(await page.isHidden('#claude'));
    await page.check('[name=mode][value=photo]');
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
  // Marking by hand: the cross on the next corner, then Next. Back undoes it.
  await page.click('#alts button:has-text("Mark the next corner myself")'); await settle(page);
  await aim(page, { x: W, y: FLOOR, z: 0 }); await shot(page, `${camera[0]}-mark`);
  await page.click('#main'); await settle(page);
  const c = await page.evaluate(() => scanNow.survey.active.corners.map(c => [c.x, c.z, !!c.next]));
  assert.ok(c.length === 2 && c[0][2] && Math.hypot(c[1][0] - W, c[1][1]) < 0.02, JSON.stringify(c));
  await page.click('#back'); await settle(page);
  assert.equal(await page.evaluate(() => scanNow.survey.active.corners.length), 1);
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
  assert.deepEqual(r.rooms[0].openings.map(o => [o.type, o.leadsTo]).sort(), [['door', 2], ['window', null]]);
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

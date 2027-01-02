// Walks through a simulated two-room house without touching anything, with answers that arrive late and out of order.
import assert from 'node:assert/strict';
import { serve, launch, open, settle, claude } from './page.mjs';
const { url, server } = await serve({ 'ai/ort.wasm.min.mjs': 'test/fake-ort.js' }), browser = await launch(), KEY = `sk-ant-${'x'.repeat(30)}`;
const W = 3.84, D = 2.88, FLOOR = -1.344, HOUSE = { height: 2.4, header: 2.05, rooms: [{ name: 'living room', poly: [[0, 0], [W, 0], [W, D], [0, D]], sides: ['wall', 'wall', 'stairs', 'wall'] }, { name: 'office', poly: [[3.94, 0], [6.6, 0], [6.6, D], [3.94, D]] }],
  openings: [{ type: 'door', rooms: [0, 1], at: [[[W, 1.2], [W, 2]], [[3.94, 2], [3.94, 1.2]]] }, { type: 'window', rooms: [0], at: [[[1, 0], [2, 0]]] }] };

// Claude's places are never exact: here up to 1.2% of the picture off.
let seed = 7; const rough = () => { seed = (seed * 16807) % 2147483647; return (seed / 2147483647 - 0.5) * 0.024; };
async function run(trouble, drift = '') {
  const calls = [], failures = trouble ? [null, { status: 401, body: { type: 'error', error: { type: 'authentication_error', message: 'invalid x-api-key' } } }] : [], shot = n => process.argv[2] && page.screenshot({ path: `${process.argv[2]}/walk-${n}.png` });
  const page = await open(browser, url, { camera: 'upright' }, { query: '', first: 'Walk slowly|look along|walls', before: async page => {
    await claude(page, drift === 'couch' ? { ...HOUSE, couches: true } : drift === 'tap' ? { ...HOUSE, blind: HOUSE.rooms[0].poly[0] } : HOUSE, FLOOR, { calls, failures, delay: n => n % 3 ? 100 : 900, noise: drift === 'noisy' ? rough : undefined });
    await page.check('[name=kind][value=walk]'); await page.fill('#key', KEY); await page.click('#keyForm button');
    if (!trouble) await page.screenshot({ path: `${process.argv[2] || '/tmp'}/walk-home.png`, fullPage: true });
  } });
  const text = id => page.textContent(id), state = () => page.evaluate(() => ({ sent: scanNow.sent, reading: scanNow.reading.length, rooms: scanNow.survey?.rooms.length, active: scanNow.survey?.active.id, closed: scanNow.survey?.rooms.map(r => !!r.outline()), kind: scanNow.plan?.kind, problem: scanNow.problem?.message }));
  /** Moves the phone, and lets it take a picture there if it wants to. */
  const go = async (x, z, ax, az, y = -0.6) => { const n = (await state()).sent;
    // At a walking pace, because a jump means that the phone lost its place.
    await page.evaluate(([x, z, ax, az, y]) => new Promise(done => {
      const e = fake.eye, a = fake.at, way = Math.atan2(a.x - e.x, e.z - a.z), to = Math.atan2(ax - x, z - az), turn = Math.atan2(Math.sin(to - way), Math.cos(to - way)), far = Math.hypot(ax - x, az - z), tilt = (a.y - e.y) / Math.hypot(a.x - e.x, a.z - e.z), last = y / far, ms = Math.max(Math.hypot(x - e.x, z - e.z) / 2.5, Math.abs(turn) / 4, Math.abs(Math.atan(last) - Math.atan(tilt)) / 4) * 1000 + 1; let t0;
      const step = t => { t0 ??= t; const u = Math.min(1, (t - t0) / ms), k = u * u * (3 - 2 * u), b = way + turn * k, p = { x: e.x + (x - e.x) * k, y: 0, z: e.z + (z - e.z) * k }; fake.eye = p; fake.at = k === 1 ? { x: ax, y, z: az } : { x: p.x + 2 * Math.sin(b), y: 2 * (tilt + (last - tilt) * k), z: p.z - 2 * Math.cos(b) }; if (k < 1) requestAnimationFrame(step); else done(); };
      requestAnimationFrame(step);
    }), [x, z, ax, az, y]); await page.waitForFunction(n => scanNow.sent > n || scanNow.problem, n, { timeout: 1500 }).catch(() => {}); for (let i = 0; i < 100 && calls.length < (await state()).sent; i++) await page.waitForTimeout(20); await page.waitForTimeout(60); }; // The stand-in answers for where the phone is when the request arrives.
  const turn = async (x, z, n = 9, from = 0) => { for (let i = 0; i < n; i++) { const a = from + i / n * 2 * Math.PI; await go(x, z, x + 2 * Math.sin(a), z - 2 * Math.cos(a)); } };
  /** The phone goes wrong on the way: bit by bit, all at once, or all at once and it notices. The house must come out right anyway. */
  const drifting = async () => {
    const slip = (...a) => page.evaluate(a => fake.slip(...a), a), tag = () => page.getAttribute('#stepTag', 'data-state'), tags = new Set();
    await turn(1.9, 1.4); await calm(); assert.equal(await tag(), 'ok');
    if (drift === 'slow') for (let i = 0; i < 6; i++) { await slip(1.2, 0.05, 0.04); const a = 0.4 + i; await go(1 + i * 0.1, 1.9, 1 + 2 * Math.sin(a), 1.9 - 2 * Math.cos(a)); tags.add(await tag()); }
    else if (drift === 'noisy') await turn(1, 1.9, 6, 0.4);
    else {
      await slip(11, 0.5, 0.25, drift === 'known'); await settle(page); tags.add(await tag()); if (drift === 'jump') { await shot('drift'); assert.match(await text('#step'), /Look at a corner you already have/); }
      await turn(1, 1.9, 6, 0.4);
    }
    await calm(); await settle(page); const back = async () => { await go(1.9, 1.4, 3.8, 0); await go(1.9, 1.4, 0, 2.8); await go(1.9, 1.4, 0, 0); await calm(); await settle(page); };
    // When it asks to look at known corners, the person does.
    await back(); for (let i = 0; i < 2 && await tag() !== 'ok'; i++) await back();
    await shot(`drift-${drift}`);
    assert.ok(['slow', 'noisy'].includes(drift) || tags.has('off'), [...tags].join()); assert.equal(await tag(), "ok", `${await text("#step")} ${await page.evaluate(() => JSON.stringify([scanNow.signs, scanNow.fixed, scanNow.path]))}`);
    await go(3.3, 1.6, 5.5, 1.6); await go(4.6, 1.6, 6.5, 0.1); await turn(5.2, 1.4); await turn(5.6, 1.9, 6, 0.3); await calm(); await settle(page);
    const { rooms, fixes, stuck } = await page.evaluate(() => ({ rooms: scanNow.survey.rooms.map(r => r.corners.map(c => ({ x: c.x, z: c.z }))), fixes: scanNow.fixed, stuck: scanNow.unsure }));
    // Compared by distances, because the whole model may be turned.
    const all = HOUSE.rooms.map(r => r.poly.map(([x, z]) => ({ x, z }))), gap = (a, b) => Math.hypot(a.x - b.x, a.z - b.z); let worst = 0;
    assert.deepEqual(rooms.map(r => r.length), [4, 4], JSON.stringify([rooms, fixes, stuck, await page.evaluate(() => scanNow.signs)]));
    const sets = rooms.map((r, k) => { const t = all[k]; return [0, 1, 2, 3].map(s => [...r.keys()].map(i => i)).length && (() => { const c = { x: r.reduce((s, p) => s + p.x, 0) / 4, z: r.reduce((s, p) => s + p.z, 0) / 4 }, sorted = [...r].sort((a, b) => Math.atan2(a.z - c.z, a.x - c.x) - Math.atan2(b.z - c.z, b.x - c.x)); return [0, 1, 2, 3].map(s => sorted.map((_, i) => sorted[(i + s) % 4])).map(o => ({ o, e: Math.max(...o.map((p, i) => Math.abs(gap(p, o[(i + 1) % 4]) - gap(t[i], t[(i + 1) % 4])))) })); })(); });
    worst = Math.min(...sets[0].flatMap(a => sets[1].map(b => { const p = [...a.o, ...b.o], q = all.flat(); return Math.max(...p.flatMap((u, i) => p.map((v, j) => Math.abs(gap(u, v) - gap(q[i], q[j]))))); })));
    assert.ok(worst < 0.25, `off by ${worst} m ${JSON.stringify([rooms, fixes])}`); if (drift === 'noisy') assert.deepEqual(fixes, [], 'no false alarm'); else if (drift !== 'known') assert.ok(fixes.length, 'it was noticed');
    assert.deepEqual(page.errors, []); return `${drift}: worst distance off by ${worst.toFixed(3)} m, fixes ${JSON.stringify(fixes)}, ${(await state()).sent} pictures`;
  };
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
    await page.click('#main'); await settle(page); await page.click('#alts button:has-text("Something is off")'); await settle(page); await page.click('#alts button:has-text("Place a corner myself")'); await settle(page); assert.match(await text('#title'), /Mark the corner yourself/); await page.click('#alts button:has-text("Go on without it")'); await settle(page); assert.match(await text('#title'), /^Walkthrough/);
    return `trouble, ${(await state()).sent} pictures`;
  }
  if (drift === 'tap') {
    // Cabinets hide one corner. A tap shows Claude where it is.
    await turn(1.9, 1.4); await calm(); await settle(page); assert.equal(await page.evaluate(() => scanNow.survey.rooms[0].corners.filter(c => !c.est).length), 3);
    const tapIt = async (x, z, by = 0) => {
      await go(x, z, 0, 0, -0.2); await settle(page); const n = (await state()).sent; await page.waitForFunction(() => !scanNow.reading.length);
      const [px, py] = await page.evaluate(() => { const p = new DOMPoint(0, fake.FLOOR + 1.2, 0), m = scanNow.lens, v = new DOMMatrix([...m.matrix]).inverse().transformPoint(p), c = new DOMMatrix([...m.projection]).transformPoint(v); return [(c.x / c.w + 1) / 2 * innerWidth, (1 - c.y / c.w) / 2 * innerHeight]; });
      await page.mouse.click(px + by, py); await page.waitForFunction(n => scanNow.sent > n, n, { timeout: 4000 }); await calm(); await settle(page);
    };
    // While one waits for a second tap, an upright line stands there, and it goes away by itself when the person has moved on.
    await page.evaluate(() => { const { eye, way } = (e => ({ eye: e, way: Math.atan2(0.6 - e.x, e.z - 0.1) }))({ x: scanNow.camera.x, z: scanNow.camera.z }); scanNow.survey.active.sights.push({ eye, way, done: false, shot: 1, had: scanNow.survey.active.corners.map(c => c.id), away: 1.6 }); }); await settle(page); assert.match(await text('#step'), /blue upright line/); await go(1.9, 1.4, 0.6, 0.1, -0.1); await settle(page); await shot('half');
    await page.evaluate(() => { for (const [k, t] of scanNow.halfSince) scanNow.halfSince.set(k, t - 41000); }); await settle(page); assert.doesNotMatch(await text('#step'), /blue upright line/); await page.evaluate(() => { scanNow.survey.active.sights = []; });
    await tapIt(1.9, 1.4, 14); await shot('tap');
    const { corners, closed, tip } = await page.evaluate(() => ({ corners: scanNow.survey.rooms[0].corners.map(c => [c.x, c.z]), closed: !!scanNow.survey.rooms[0].outline(), tip: scanNow.tip })); assert.equal(tip, null);
    assert.equal(corners.length, 4, JSON.stringify([corners, await text('#toast')])); const off = Math.min(...corners.map(([x, z]) => Math.hypot(x, z))); assert.ok(off < 0.12, `off by ${off}`); assert.ok(closed); assert.match(await text('#toast'), /Corner placed/);
    // It stays after more pictures that do not show it.
    await turn(1.2, 1.9, 6, 0.3); await calm(); await settle(page); assert.equal(await page.evaluate(() => scanNow.survey.rooms[0].corners.length), 4);
    await tapIt(2.4, 1.2); assert.match(await text('#toast'), /already have/);
    assert.deepEqual(page.errors, []); return `tap: corner off by ${off.toFixed(3)} m`;
  }
  if (drift === 'couch') {
    // Furniture hides every floor corner, so only the ceiling shows where the walls are.
    for (const [x, z] of [[1.9, 1.4], [1, 2.1], [2.9, 0.8]]) for (let i = 0; i < 9; i++) { const a = i * 2 * Math.PI / 9; await go(x, z, x + 2 * Math.sin(a), z - 2 * Math.cos(a), 0.45); }
    await calm(); await settle(page); await shot('couch');
    const { corners, height } = await page.evaluate(() => ({ corners: scanNow.survey.rooms[0].corners.map(c => [c.x, c.z]), height: scanNow.survey.rooms[0].height })); assert.equal(corners.length, 4, JSON.stringify(corners));
    const off = Math.max(...corners.map(([x, z]) => Math.min(...HOUSE.rooms[0].poly.map(([a, b]) => Math.hypot(a - x, b - z))))); assert.ok(off < 0.1, `off by ${off}`); assert.ok(Math.abs(height - HOUSE.height) < 0.06, `height ${height}`);
    assert.deepEqual(page.errors, []); return `couch: corners off by ${off.toFixed(3)} m, ceiling ${height.toFixed(2)} m`;
  }
  if (drift === 'spin') {
    // Far off, and only the spin says so: nothing else is looked at in between.
    await turn(1.9, 1.4); await calm(); await settle(page); await page.evaluate(() => fake.slip(24, 0.9, -0.6)); await settle(page); assert.equal(await page.getAttribute('#stepTag', 'data-state'), 'off');
    await page.click('#alts button:has-text("Something is off")'); await settle(page); await page.click('#alts button:has-text("Spin to resync")'); await settle(page); assert.match(await text('#title'), /^Spin to resync: \d of 9/); await shot('spin');
    for (let i = 0; i < 24 && await page.evaluate(() => !!scanNow.walk.spin && !scanNow.walk.spin.last); i++) { const a = 0.3 + i * 2 * Math.PI / 9; await go(1.9, 1.5, 1.9 + 2 * Math.sin(a), 1.5 - 2 * Math.cos(a)); }
    await calm(); await settle(page); assert.equal(await page.getAttribute('#stepTag', 'data-state'), 'ok', await text('#step'));
    const { corners, fixes } = await page.evaluate(() => ({ corners: scanNow.survey.rooms.map(r => r.corners.length), fixes: scanNow.fixed })); assert.deepEqual(corners, [4]); assert.equal(fixes.length, 1); assert.ok(Math.abs(fixes[0].degrees - 24) < 2, JSON.stringify(fixes));
    // Where each corner is drawn is where it really is.
    const off = await page.evaluate(() => { const back = fake.drift.inverse(); return Math.max(...scanNow.survey.rooms[0].corners.map(c => { const p = back.transformPoint(new DOMPoint(c.x, 0, c.z)); return Math.min(...[[0, 0], [fake.W, 0], [fake.W, fake.D], [0, fake.D]].map(([x, z]) => Math.hypot(p.x - x, p.z - z))); })); });
    assert.ok(off < 0.1, `off by ${off}`);
    // Again when nothing is wrong, and called off halfway.
    const n = (await state()).sent; await page.click('#alts button:has-text("Something is off")'); await settle(page); await page.click('#alts button:has-text("Spin to resync")'); await go(1.9, 1.5, 3.8, 0); await page.click('#alts button:has-text("Cancel")'); await calm(); await settle(page); assert.equal(await page.evaluate(() => scanNow.held.length), 0); assert.ok((await state()).sent > n);
    assert.deepEqual(page.errors, []); return `spin: ${JSON.stringify(fixes)}, corners off by ${off.toFixed(3)} m`;
  }
  if (drift) return drifting();
  await turn(1.9, 1.4); await shot('one'); await go(1.9, 1.4, 3.8, 0, 0.9); await turn(1, 1.9, 6, 0.4); await go(1.9, 0.6, 1.92, 2.88, 0.4); await calm(); await settle(page); await shot('room');
  assert.deepEqual((await state()).closed, [true], JSON.stringify(await state())); assert.match(await text('#title'), /living room \(\d+ pictures, about \$0\.\d\d\)/);
  await go(3.3, 1.6, 5.5, 1.6); await go(4.6, 1.6, 6.5, 0.1); await calm(); assert.equal((await state()).active, 2);
  await turn(5.2, 1.4); await go(5.2, 1.4, 6.6, 2.88, 0.9); await turn(5.6, 1.9, 6, 0.3); await calm(); await settle(page); await shot('two');
  const s = await state(); assert.deepEqual([s.rooms, s.closed], [2, [true, true]], await page.evaluate(() => JSON.stringify(scanNow.survey.rooms.map(r => r.corners)))); assert.ok(s.sent <= 40, `${s.sent} pictures`);
  await page.click('#alts button:has-text("Done: see my house")'); await page.waitForSelector('#result:not([hidden])', { timeout: 8000 }); await page.evaluate(() => { document.getElementById('gl').style.display = 'none'; }); await shot('result'); await page.click('#looks [data-look=plan]'); await shot('plan');
  const r = await page.evaluate(() => JSON.parse(localStorage.getItem('room-scan-last')));
  assert.equal(r.mode, 'walk'); assert.equal(JSON.stringify(r).includes('sk-ant'), false); assert.deepEqual(r.rooms.map(k => [k.name, k.closed, k.corners.length]), [['living room', true, 4], ['office', true, 4]]);
  for (const [k, want] of [[0, W * D], [1, 2.66 * D]]) assert.ok(Math.abs(r.rooms[k].floorArea - want) < 0.4, `area ${r.rooms[k].floorArea} should be ${want}`);
  assert.deepEqual(r.rooms[0].openings.map(o => [o.type, o.leadsTo]).sort(), [['door', 2], ['stairs', null], ['window', null]], JSON.stringify(r.rooms[0].openings));
  assert.ok(Math.abs(r.rooms[0].openings.find(o => o.type === 'stairs').header - 2.05) < 0.06, 'the stairs are behind a doorway, with wall above it');
  assert.deepEqual(page.errors, []); return `${s.sent} pictures, ${r.rooms.map(k => k.floorArea)} m2, $${r.ai.dollars}`;
}
process.on('unhandledRejection', () => {});
// Too many phones at once make each one stutter, so there are two halves: 'one', 'two', or both in turn.
const halves = { one: [[false], [true], [false, 'spin'], [false, 'noisy'], [false, 'tap']], two: [[false, 'slow'], [false, 'jump'], [false, 'known'], [false, 'couch']] };
try { for (const runs of process.argv[3] ? [halves[process.argv[3]]] : Object.values(halves)) for (const x of await Promise.all(runs.map(([a, b]) => run(a, b).catch(e => { process.exitCode = 1; return e; })))) console.log(x); if (!process.exitCode) console.log('walkthrough passed'); }
catch (e) { console.error(e); process.exitCode = 1; }
finally { await browser.close(); server.close(); }

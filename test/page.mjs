// Opens the real page over a simulated AR room.
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
const { chromium } = createRequire('/opt/node22/lib/node_modules/')('playwright');
import { describe } from './house.js';
import { look } from './math.js';
const root = new URL('../', import.meta.url), types = { html: 'text/html', js: 'text/javascript', mjs: 'text/javascript', wasm: 'application/wasm', jpg: 'image/jpeg', png: 'image/png', webmanifest: 'application/manifest+json' };

/** Serves the site. swap maps a path to the file to send instead. */
export async function serve(swap = {}) {
  const server = createServer(async (q, s) => {
    const path = new URL(q.url, 'http://x').pathname.slice(1) || 'index.html', file = swap[path] || path;
    try { const b = await readFile(new URL(file, root)); s.setHeader('content-type', types[file.split('.').pop()] || 'application/octet-stream'); s.end(b); } catch { s.statusCode = 404; s.end(); }
  });
  await new Promise(r => server.listen(0, r));
  return { server, url: `http://localhost:${server.address().port}/` };
}
export const launch = () => chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });

export async function open(browser, url, options, { before = async () => {}, first = 'corner where two walls', mode = 'auto', query = '?trace=old', quiet = 0 } = {}) {
  const context = await browser.newContext({ viewport: { width: 412, height: 915 } }), page = await context.newPage();
  page.setDefaultTimeout(5000);
  page.errors = [];
  page.on('pageerror', e => page.errors.push(e.message));
  page.on('console', m => m.type() === 'error' && page.errors.push(m.text()));
  await page.route('**/app.js*', async r => {
    const res = await r.fetch();
    await r.fulfill({ response: res, body: `import { install } from './test/fake-xr.js'; install(${JSON.stringify(options)});\n${(await res.text()).replace('const finalView =', 'const finalView = window.finalNow =').replace('planAt = drawPlan(', 'planAt = window.planAt = drawPlan(').replace('const QUIET = 400', `const QUIET = ${quiet}`).replace('const ok = await', 'await 0; const ok = await').replaceAll(/\bscan = (?=new PhotoScan|kind ===|as ===|next;)/g, 'window.scanNow = scan = ')}` });
  });
  if (mode) await page.addInitScript(m => { if (!localStorage.getItem('room-scan-mode')) localStorage.setItem('room-scan-mode', m); }, mode);
  await page.goto(url + query);
  await before(page);
  await page.click('#start:enabled', { timeout: 5000 });
  await page.waitForFunction(re => new RegExp(re).test(document.getElementById('step').textContent), first, { timeout: 8000 })
    .catch(async e => { throw new Error(`${await page.textContent('#step')} | ${await page.textContent('#support')} | ${page.errors} | ${e.message}`); });
  return page;
}
export const settle = (page, n = 13) => page.evaluate(k => new Promise(r => { const end = fake.frames + k; const go = () => fake.frames >= end ? r() : setTimeout(go, 5); go(); }), n);
export const aim = async (page, at, eye) => { await page.evaluate(([a, e]) => { fake.at = a; if (e) fake.eye = e; }, [at, eye]); await settle(page); };
/** A stand-in for Claude that answers over the real connection code with what each picture would show. */
export async function claude(page, house, floorY, { calls = [], failures = [], over = false, delay = () => 0, noise, hidden = () => false } = {}) {
  await page.route('https://api.anthropic.com/**', async r => {
    const headers = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' };
    if (r.request().method() === 'OPTIONS') return r.fulfill({ status: 204, headers });
    const q = r.request().postDataJSON(), h = r.request().headers();
    const [image, words] = q.messages[0].content, [, w, high] = words.text.match(/(\d+) by (\d+) pixels/).map(Number), jpg = Buffer.from(image.source.data, 'base64');
    calls.push({ q, h, jpg });
    const fail = failures.shift(), send = m => r.fulfill({ status: 200, headers, json: { id: 'msg_1', type: 'message', role: 'assistant', model: q.model, usage: { input_tokens: 3000, output_tokens: 700 }, ...m } });
    if (fail?.status) return r.fulfill({ status: fail.status, headers, json: fail.body });
    if (fail) return send({ stop_reason: fail === 'cut' ? 'max_tokens' : 'refusal', content: [] });
    const { eye, at } = await page.evaluate(n => window.scanNow?.taken && fake.took[n] || { eye: fake.eye, at: fake.at }, calls.length), { pose, view, projection } = look(eye, at, true);
    const s = describe({ camera: eye, matrix: pose, view, projection }, house, floorY, noise), px = p => p && { x: Math.round(p.x * w), y: Math.round(p.y * high) };
    const body = { upside_down: over, ...s, corners: [...s.corners.map(c => ({ ...c, floor: px(c.floor), ceiling: px(c.ceiling), wall_left: px(c.wall_left), wall_right: px(c.wall_right), line: null })), ...(s.lines || []).map(l => ({ id: null, floor: null, ceiling: null, edge: 'floor', wall_left: null, wall_right: null, right_side: l.right_side, line: px(l.line) }))], lines: undefined, edges: (s.edges || []).map(e => ({ on: e.on, start: px(e.start), end: px(e.end) })), openings: s.openings.map(o => ({ ...o, left: px(o.left), right: px(o.right), top: px(o.top) })), fixtures: s.fixtures.map(f => ({ ...f, at: px(f.at) })), ceiling_lines: s.ceiling_lines.map(l => ({ start: px(l.start), end: px(l.end) })), half_walls: s.half_walls.map(w => ({ left: px(w.left), right: px(w.right), top: px(w.top) })) };
    over = false;
    const tap = words.text.match(/tapped at x (\d+), y (\d+)/);
    if (tap) {
      // Behind cabinets only a piece of the upright line shows, at the height of a counter.
      const [x, z] = house.blind, v = view, p = { x, y: floorY + 1.2, z }, Q = i => v[i] * p.x + v[4 + i] * p.y + v[8 + i] * p.z + v[12 + i], d = -Q(2), P = projection;
      const lx = ((P[0] * Q(0) + P[8] * Q(2)) / d + 1) / 2 * w, ly = (1 - (P[5] * Q(1) + P[9] * Q(2)) / d) / 2 * high;
      body.corner = d > 0.1 && Math.abs(lx - tap[1]) < w / 6 ? { floor: null, ceiling: null, line: { x: Math.round(lx), y: Math.round(ly) }, left_side: 'wall', right_side: 'wall' } : null;
    } else if (q.output_config.format.schema.properties.corner) {
      const c = body.corners.filter(c => c.floor).sort((a, b) => Math.abs(a.floor.x - w / 2) - Math.abs(b.floor.x - w / 2))[0], hide = c && hidden(eye);
      body.corner = c ? { floor: hide ? null : c.floor, ceiling: c.ceiling, line: { x: c.floor.x, y: c.floor.y - 60 }, left_side: 'wall', right_side: c.right_side } : null; delete body.corners;
    }
    await new Promise(done => setTimeout(done, delay(calls.length)));
    await send({ stop_reason: 'end_turn', content: [{ type: 'text', text: JSON.stringify(body) }] });
  });
}

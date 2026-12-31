// Opens the real page over a simulated AR room.
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
const { chromium } = createRequire('/opt/node22/lib/node_modules/')('playwright');
const root = new URL('../', import.meta.url), types = { html: 'text/html', js: 'text/javascript', mjs: 'text/javascript', wasm: 'application/wasm', jpg: 'image/jpeg' };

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

export async function open(browser, url, options, { before = async () => {}, first = 'corner where two walls' } = {}) {
  const context = await browser.newContext({ viewport: { width: 412, height: 915 } }), page = await context.newPage();
  page.setDefaultTimeout(5000);
  page.errors = [];
  page.on('pageerror', e => page.errors.push(e.message));
  page.on('console', m => m.type() === 'error' && page.errors.push(m.text()));
  await page.route('**/app.js*', async r => {
    const res = await r.fetch();
    await r.fulfill({ response: res, body: `import { install } from './test/fake-xr.js'; install(${JSON.stringify(options)});\n${(await res.text()).replace('const ok = await', 'await 0; const ok = await').replace('scan = photo ?', 'window.scanNow = scan = photo ?')}` });
  });
  await page.goto(url);
  await before(page);
  await page.click('#start:enabled', { timeout: 5000 });
  await page.waitForFunction(re => new RegExp(re).test(document.getElementById('step').textContent), first, { timeout: 8000 })
    .catch(async e => { throw new Error(`${await page.textContent('#step')} | ${await page.textContent('#support')} | ${page.errors} | ${e.message}`); });
  return page;
}
export const settle = (page, n = 13) => page.evaluate(k => new Promise(r => { const end = fake.frames + k; const go = () => fake.frames >= end ? r() : setTimeout(go, 5); go(); }), n);
export const aim = async (page, at, eye) => { await page.evaluate(([a, e]) => { fake.at = a; if (e) fake.eye = e; }, [at, eye]); await settle(page); };

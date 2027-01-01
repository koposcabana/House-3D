// The page can be installed as an app, and the installed app moves to a new version by itself.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { serve, launch } from './page.mjs';
const { server, url } = await serve(), browser = await launch();
try {
  const context = await browser.newContext({ viewport: { width: 412, height: 915 } }), page = await context.newPage(), errors = []; page.on('pageerror', e => errors.push(e.message));
  await page.goto(url); const cdp = await context.newCDPSession(page), { manifest, errors: bad } = await cdp.send('Page.getAppManifest'); assert.deepEqual(bad, []); assert.ok(manifest);
  const { installabilityErrors } = await cdp.send('Page.getInstallabilityErrors'); assert.deepEqual(installabilityErrors.filter(e => e.errorId !== 'in-incognito'), []);
  const m = JSON.parse(await readFile(new URL('../manifest.webmanifest', import.meta.url), 'utf8'));
  for (const i of m.icons) assert.equal(await page.evaluate(async src => { const p = new Image(); p.src = src; await p.decode(); return `${p.naturalWidth}x${p.naturalHeight}`; }, i.src), i.sizes);
  await page.waitForFunction(() => document.getElementById('version').textContent); await page.click('#install'); await page.waitForSelector('#installHow:not([hidden])'); if (process.argv[2]) await page.screenshot({ path: `${process.argv[2]}/install.png`, fullPage: true });
  // A newer version is out: a tab offers it, and the installed app goes there, once.
  const now = Number((await (await fetch(url)).text()).match(/app\.js\?v=(\d+)/)[1]), newer = async p => p.route('**/?now=*', r => r.fulfill({ contentType: 'text/html', body: `<script src="app.js?v=${now + 1}"></script>` }));
  const tab = await context.newPage(); await newer(tab); await tab.goto(url); await tab.waitForSelector('#update:not([hidden])'); assert.equal(tab.url(), url);
  const app = await context.newPage(); let loads = 0; app.on('load', () => loads++); await newer(app); await app.addInitScript(() => { const real = matchMedia; window.matchMedia = q => q.includes('standalone') ? { matches: true } : real.call(window, q); });
  await app.goto(url); await app.waitForURL(`**/?v=${now + 1}`); await app.waitForSelector('#update:not([hidden])'); await app.waitForTimeout(500); assert.equal(loads, 2, 'no loop'); assert.ok(await app.isHidden('#install'));
  assert.deepEqual(errors, []); console.log('install passed');
} catch (e) { console.error(e); process.exitCode = 1; } finally { await browser.close(); server.close(); }

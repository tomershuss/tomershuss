// node scripts/visuals-scn.cjs <scenario> <name> <jsBefore|-> <waitMs> [<jsBefore> <waitMs> ...]  -> shots/visuals-<name>-<k>.png, prints eval results
const { chromium } = require('playwright');
(async () => {
  const [scenario, name, ...rest] = process.argv.slice(2);
  const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--enable-webgl'] });
  const page = await browser.newPage({ viewport: { width: 1000, height: 640 }, deviceScaleFactor: 1 });
  page.on('console', (m) => { if (m.type() === 'error') console.log('[err]', m.text()); });
  page.on('pageerror', (e) => console.log('[pageerror]', e.message));
  await page.goto(`http://127.0.0.1:5181/dev.html?disable=overlays&scenario=${scenario}`, { waitUntil: 'load' });
  await page.waitForFunction(() => window.__astrolabe && window.__astrolabe.renderer.ctx.n > 0, null, { timeout: 60000 });
  const files = [];
  for (let k = 0; k * 2 < rest.length; k++) {
    const js = rest[k * 2], wait = Number(rest[k * 2 + 1] || 1500);
    if (js && js !== '-') console.log(`eval${k}:`, JSON.stringify(await page.evaluate(js)));
    await page.waitForTimeout(wait);
    const f = `shots/visuals-${name}-${k}.png`;
    await page.screenshot({ path: f });
    files.push(f);
  }
  console.log(JSON.stringify(await page.evaluate(() => ({ errs: window.__astrolabe.renderer.layerErrors, n: window.__astrolabe.renderer.ctx.n, t: window.__astrolabe.client.frame.time, fps: window.__astrolabe.renderer.fps }))));
  console.log(files.join(' '));
  await browser.close();
})();

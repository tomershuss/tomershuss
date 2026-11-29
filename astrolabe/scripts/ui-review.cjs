// Scripted walk through the UI for visual review: node scripts/ui-review.cjs <baseUrl> <outPrefix> [scenario]
const { chromium } = require('playwright');
(async () => {
  const [base, prefix = 'shots/review', scenario = 'solar-system'] = process.argv.slice(2);
  const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--enable-webgl'] });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
  const errors = [];
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('pageerror', (e) => errors.push('pageerror ' + e.message));
  await page.goto(`${base}/?tour=0&scenario=${scenario}`, { waitUntil: 'load' });
  await page.waitForTimeout(7000);
  const A = () => page.evaluate(() => ({ n: window.__astrolabe.client.bodies.length, fps: window.__astrolabe.renderer?.fps, errs: window.__astrolabe.renderer?.layerErrors, sps: window.__astrolabe.store.getState().stats.stepsPerSecond, dt: window.__astrolabe.store.getState().stats.dt }));
  console.log('state', JSON.stringify(await A()));
  await page.screenshot({ path: `${prefix}-1-main.png` });
  // Select Earth via the store, focus it.
  await page.evaluate(() => { const a = window.__astrolabe; const e = a.client.byName('Earth') ?? a.client.bodies[1]; a.store.getState().set({ selectedId: e.id }); a.runtime.focusBody(e.id, true); });
  await page.waitForTimeout(5000);
  await page.screenshot({ path: `${prefix}-2-earth.png` });
  await page.keyboard.press('c');
  await page.waitForTimeout(2500);
  await page.screenshot({ path: `${prefix}-3-charts.png` });
  await page.keyboard.press('c');
  // Open left panel tabs
  for (const [i, name] of [[0, 'objects'], [1, 'scenarios'], [2, 'add']]) {
    await page.evaluate((tab) => { const m = window.__astrolabe; }, name);
  }
  console.log('errors', errors.slice(0, 10));
  await browser.close();
})();

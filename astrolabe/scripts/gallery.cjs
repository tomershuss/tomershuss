// Screenshot every scenario (optionally pressing its first action): node scripts/gallery.cjs <baseUrl> [ids,comma] [waitMs] [actionIndex]
const { chromium } = require('playwright');
(async () => {
  const [base, only = '', wait = '7000', action = ''] = process.argv.slice(2);
  const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--enable-webgl'] });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
  const errors = [];
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('pageerror', (e) => errors.push('pageerror ' + e.message));
  await page.goto(`${base}/?tour=0`, { waitUntil: 'load' });
  await page.waitForTimeout(2500);
  const ids = only ? only.split(',') : await page.evaluate(() => window.__astrolabe.scenarios.map((s) => s.id));
  for (const id of ids) {
    errors.length = 0;
    await page.evaluate((sid) => {
      const a = window.__astrolabe; a.runtime.loadScenario(sid);
      a.ui.getState().set({ experimentOpen: false, leftOpen: false });
    }, id);
    await page.waitForTimeout(action !== '' ? 2500 : Number(wait));
    if (action !== '') {
      await page.evaluate(([sid, k]) => {
        const a = window.__astrolabe; const sc = a.scenarioById(sid);
        sc.actions?.[k]?.run({ client: a.client, loadUniverse: a.runtime.loadUniverse, setConfig: a.runtime.setConfig });
      }, [id, Number(action)]);
      await page.waitForTimeout(Number(wait));
    }
    const st = await page.evaluate(() => { const a = window.__astrolabe, s = a.store.getState(); return { n: s.bodies.length, t: s.stats.time, rate: s.stats.achievedRate, lim: s.stats.limited, integ: s.stats.integrator, fps: a.renderer?.fps, errs: a.renderer?.layerErrors, ev: s.events.slice(-3).map((e) => e.message) }; });
    await page.screenshot({ path: `shots/gal-${id}${action !== '' ? '-a' + action : ''}.png` });
    console.log(id, JSON.stringify(st), errors.slice(0, 3).join(' | '));
  }
  await browser.close();
})();

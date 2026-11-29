// Co-rotating frame check: Sun–Jupiter frame, Trojans should librate about L4/L5.
const { chromium } = require('playwright');
(async () => {
  const base = process.argv[2] || 'http://127.0.0.1:5182';
  const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--enable-webgl'] });
  const page = await browser.newPage({ viewport: { width: 1100, height: 750 }, deviceScaleFactor: 1 });
  page.on('pageerror', (e) => console.log('pageerror', e.message));
  await page.goto(`${base}/dev.html?rate=17280000&dist=2.1e12&el=1.35&disable=visuals&select=Jupiter&view=lagrange`, { waitUntil: 'load' });
  await page.waitForTimeout(2000);
  await page.evaluate(() => { const a = window.__astrolabe; const id = (n) => a.client.byName(n).id; a.store.getState().setView({ rotating: { a: id('Sun'), b: id('Jupiter') } }); });
  await page.waitForTimeout(9000);
  console.log(JSON.stringify(await page.evaluate(() => { const a = window.__astrolabe; return { n: a.client.bodies.length, ev: a.store.getState().events.slice(-3).map((e) => e.message), view: a.store.getState().view.rotating, errs: a.renderer.layerErrors, t_yr: a.client.frame.time / 3.156e7, rotating: a.renderer.ctx.rotating }; })));
  await page.screenshot({ path: 'shots/overlays-rot.png' });
  await browser.close();
})();

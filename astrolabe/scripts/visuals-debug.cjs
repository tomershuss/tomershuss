// Ad-hoc debugging: node scripts/visuals-debug.cjs <port> <scenario> <focus> <dist> <az> <el> <name> [js to eval before shot]
const { chromium } = require('playwright');
(async () => {
  const [port, scenario, focus, dist, az, el, name, js] = process.argv.slice(2);
  const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--enable-webgl'] });
  const page = await browser.newPage({ viewport: { width: 1100, height: 700 }, deviceScaleFactor: 1 });
  page.on('console', (m) => { if (m.type() === 'error') console.log('[err]', m.text()); });
  page.on('pageerror', (e) => console.log('[pageerror]', e.message));
  await page.goto(`http://127.0.0.1:${port}/dev.html?disable=overlays&scenario=${scenario}&paused=1`, { waitUntil: 'load' });
  await page.waitForFunction(() => window.__astrolabe && window.__astrolabe.client.bodies.length > 0, null, { timeout: 60000 });
  await page.waitForTimeout(2000);
  await page.evaluate(([focus]) => { const a = window.__astrolabe; a.renderer.focusOn(a.client.bodies.find((x) => x.name === focus).id, { instant: true }); }, [focus]);
  await page.waitForTimeout(400);
  await page.evaluate(([dist, az, el]) => { window.__astrolabe.renderer.rig.minDistance = 1; window.__astrolabe.renderer.setCamera({ distance: Number(dist), azimuth: Number(az), elevation: Number(el) }, true); }, [dist, az, el]);
  await page.waitForTimeout(600);
  if (js) console.log('eval:', JSON.stringify(await page.evaluate(js)));
  await page.waitForTimeout(1500);
  await page.screenshot({ path: `shots/visuals-${name}.png` });
  await browser.close();
})();

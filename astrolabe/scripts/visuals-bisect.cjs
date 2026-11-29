const { chromium } = require('playwright');
(async () => {
  const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--enable-webgl'] });
  const page = await browser.newPage({ viewport: { width: 700, height: 450 }, deviceScaleFactor: 1 });
  page.on('console', (m) => { if (m.type() === 'error') console.log('[err]', m.text()); });
  await page.goto(`http://127.0.0.1:5181/dev.html?disable=overlays&scenario=solar-system&paused=1`, { waitUntil: 'load' });
  await page.waitForFunction(() => window.__astrolabe && window.__astrolabe.client.bodies.length > 0 && window.__astrolabe.renderer.ctx.n > 0, null, { timeout: 60000 });
  await page.waitForTimeout(1500);
  await page.evaluate(() => { const a = window.__astrolabe; a.renderer.focusOn(a.client.bodies.find((x) => x.name === 'Mars').id, { instant: true }); a.renderer.rig.minDistance = 1; a.renderer.setCamera({ distance: 4.6e6, azimuth: -0.5, elevation: 0.1 }, true); });
  const steps = [
    ['base', '1'],
    ['nodots', '(()=>{const L=window.__astrolabe.renderer.layers.find(l=>l.name==="bodies"); L.dots.material.visible=false; return 1})()'],
    ['nosky', '(()=>{window.__astrolabe.renderer.layers.find(l=>l.name==="sky").group.visible=false; return 1})()'],
    ['noglow', '(()=>{const L=window.__astrolabe.renderer.layers.find(l=>l.name==="bodies"); for (const v of L.visuals.values()) if (v.glow) v.glow.mesh.material.visible=false; return 1})()'],
    ['noatmo', '(()=>{const L=window.__astrolabe.renderer.layers.find(l=>l.name==="bodies"); for (const v of L.visuals.values()) if (v.atmo) v.atmo.mesh.material.visible=false; return 1})()'],
    ['nobodies', '(()=>{const L=window.__astrolabe.renderer.layers.find(l=>l.name==="bodies"); for (const v of L.visuals.values()) v.mesh.material.visible=false; return 1})()'],
  ];
  const files = [];
  for (const [name, js] of steps) {
    await page.evaluate(js);
    await page.waitForTimeout(1200);
    await page.screenshot({ path: `shots/visuals-bis-${name}.png` });
    files.push(`shots/visuals-bis-${name}.png`);
  }
  console.log(files.join(' '));
  await browser.close();
})();

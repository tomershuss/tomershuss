// Loads a "zoo" of unusual bodies (various stars, black hole, ringed giants, fragments, craft) and shoots each.
const { chromium } = require('playwright');
(async () => {
  const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--enable-webgl'] });
  const page = await browser.newPage({ viewport: { width: 800, height: 520 }, deviceScaleFactor: 1 });
  page.on('console', (m) => { if (m.type() === 'error') console.log('[err]', m.text()); });
  page.on('pageerror', (e) => console.log('[pageerror]', e.message));
  await page.goto(`http://127.0.0.1:5181/dev.html?disable=overlays&scenario=solar-system&paused=1`, { waitUntil: 'load' });
  await page.waitForFunction(() => window.__astrolabe && window.__astrolabe.renderer.ctx.n > 0, null, { timeout: 60000 });
  await page.evaluate(() => {
    const a = window.__astrolabe;
    const AU = 1.495978707e11, MS = 1.98841e30, LS = 3.828e26, RS = 6.957e8;
    let id = 1;
    const b = (o) => ({ id: id++, vel: [0, 0, 0], color: '#ffffff', ...o });
    const bodies = [
      b({ name: 'Blue', kind: 'star', mass: 3 * MS, radius: 2.5 * RS, pos: [0, 0, 0], luminosity: 80 * LS, color: '#9cc4ff', visual: { style: 'star' } }),
      b({ name: 'Red', kind: 'star', mass: 0.2 * MS, radius: 0.25 * RS, pos: [0.3 * AU, 0.1 * AU, 0], luminosity: 0.006 * LS, color: '#ff8a5c', visual: { style: 'star' } }),
      b({ name: 'Hole', kind: 'blackhole', mass: 10 * MS, radius: 29500, pos: [-0.4 * AU, 0.3 * AU, 0], color: '#b79cff', visual: { style: 'blackhole' } }),
      b({ name: 'Giant', kind: 'planet', mass: 2e27, radius: 7e7, pos: [1 * AU, 0, 0], color: '#d9b38c', visual: { style: 'gas', seed: 7, rings: { inner: 1.3, outer: 2.4, style: 'icy', opacity: 0.8 } } }),
      b({ name: 'Giant2', kind: 'planet', mass: 2e27, radius: 6e7, pos: [1 * AU, 0.02 * AU, 0], color: '#86a6f0', visual: { style: 'gas', seed: 3 } }),
      b({ name: 'Frag', kind: 'fragment', mass: 1e22, radius: 6e5, pos: [0, 1 * AU, 0], color: '#ff9a5c', gen: 1, visual: { style: 'lava', seed: 4 } }),
      b({ name: 'Probe', kind: 'spacecraft', mass: 1000, radius: 5, pos: [0, -1 * AU, 0], color: '#9fe8ff', visual: { style: 'metal' } }),
      b({ name: 'Rock', kind: 'asteroid', mass: 1e18, radius: 2e5, pos: [0.7 * AU, 0.7 * AU, 0], color: '#a9a39a', visual: { style: 'rocky', seed: 11 } }),
      b({ name: 'Icy', kind: 'moon', mass: 1e21, radius: 6e5, pos: [-0.7 * AU, 0.7 * AU, 0], color: '#dddddd', visual: { style: 'ice', seed: 5 } }),
      b({ name: 'Comet', kind: 'comet', mass: 1e14, radius: 5e3, pos: [-0.7 * AU, -0.7 * AU, 0], color: '#9fe8ff', visual: { style: 'comet' } }),
      b({ name: 'Unknown', kind: 'planet', mass: 6e24, radius: 6.4e6, pos: [0.7 * AU, -0.7 * AU, 0], color: '#88cc88' }),
    ];
    const cfg = a.store.getState().config;
    a.runtime.loadUniverse({ format: 'astrolabe-universe', version: 1, name: 'zoo', time: 0, epochJD: 2451545, bodies, config: { ...cfg, collisions: 'none', roche: false }, view: { paused: true, focus: 'Blue', distance: 3 * AU } });
  });
  await page.waitForTimeout(2500);
  const views = [['Blue', 1.2e10, 0.3], ['Red', 1.3e9, 0.3], ['Hole', 6e5, 0.3], ['Giant', 5e8, 0.35], ['Giant2', 2.6e8, 0.2], ['Frag', 2.6e6, 0.2], ['Probe', 22, 0.2], ['Rock', 9e5, 0.2], ['Icy', 2.6e6, 0.2], ['Comet', 2.2e4, 0.2], ['Unknown', 2.8e7, 0.2], ['Blue', 4.5e11, 1.0]];
  const files = [];
  let k = 0;
  for (const [name, dist, el] of views) {
    await page.evaluate(([name, dist, el]) => {
      const a = window.__astrolabe; const b = a.client.bodies.find((x) => x.name === name);
      a.renderer.focusOn(b.id, { instant: true }); a.renderer.rig.minDistance = 1;
      const f = a.client.frame, i = a.client.indexOf(b.id);
      const az = name === 'Blue' ? 0.5 : Math.atan2(-f.pos[i * 3 + 1], -f.pos[i * 3]) + 0.6;
      a.renderer.setCamera({ distance: dist, azimuth: az, elevation: el }, true);
    }, [name, dist, el]);
    await page.waitForTimeout(1300);
    const f = `shots/visuals-zoo-${k++}.png`;
    await page.screenshot({ path: f });
    files.push(f);
  }
  console.log(JSON.stringify(await page.evaluate(() => window.__astrolabe.renderer.layerErrors)));
  console.log(files.join(' '));
  await browser.close();
})();

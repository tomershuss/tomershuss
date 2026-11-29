// Batch screenshots for the visuals work stream: one page load, many camera views.
//   node scripts/visuals-shots.cjs <port> <scenario> <view> [<view> ...]
// view = name:focus:dist[:az[:el[:scale[:wait]]]]   (dist in metres; scale = true|enhanced)
const { chromium } = require('playwright');
(async () => {
  const [port, scenario, ...views] = process.argv.slice(2);
  const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--enable-webgl'] });
  const page = await browser.newPage({ viewport: { width: 1100, height: 700 }, deviceScaleFactor: 1 });
  const errors = [];
  page.on('console', (m) => { if (m.type() === 'error' || (m.type() === 'warning' && !/GPU stall/.test(m.text()))) errors.push(`[${m.type()}] ${m.text()}`); });
  page.on('pageerror', (e) => errors.push(`[pageerror] ${e.message}`));
  const extra = process.env.SHOT_QUERY ? `&${process.env.SHOT_QUERY}` : '';
  await page.goto(`http://127.0.0.1:${port}/dev.html?disable=overlays&scenario=${scenario}${process.env.RUN ? '' : '&paused=1'}${extra}`, { waitUntil: 'load' });
  await page.waitForFunction(() => window.__astrolabe && window.__astrolabe.client.bodies.length > 0, null, { timeout: 60000 });
  await page.waitForTimeout(2500);
  if (process.env.RUN) await page.addInitScript(() => { window.__keepRunning = true; });
  const ready = async () => {
    await page.waitForFunction(() => window.__astrolabe && window.__astrolabe.client.bodies.length > 0 && window.__astrolabe.renderer.ctx.n > 0, null, { timeout: 60000 });
    await page.waitForTimeout(1200);
  };
  for (const v of views) {
    const [name, focus, dist, az, el, scale, wait] = v.split(':');
    // Other work streams edit files while this runs, and a hot reload destroys the page context: retry.
    for (let attempt = 0; attempt < 4; attempt++) {
      try {
        await ready();
        const res = await page.evaluate(([focus, dist, az, el, scale]) => {
          const a = window.__astrolabe;
          if (focus === '-') return 'kept';
          const b = a.client.bodies.find((x) => x.name === focus);
          if (!b) return 'no body ' + focus + ' in ' + a.client.bodies.slice(0, 12).map((x) => x.name).join(',');
          if (!window.__keepRunning) a.runtime.setPaused(true);
          a.store.getState().setView({ scaleMode: scale === 'true' ? 'true' : 'enhanced' });
          a.renderer.focusOn(b.id, { instant: true });
          a.renderer.rig.minDistance = 1; // the rig still holds the previous focus body's limit this frame
          const cam = { distance: Number(dist) };
          if (az !== undefined && az !== '') {
            if (String(az).startsWith('s')) {
              // 's<offset>': azimuth relative to the sun-ward direction (s0 = fully lit face).
              const f = a.client.frame, i = a.client.indexOf(b.id), si = a.client.bodies.findIndex((x) => (x.luminosity || 0) > 0);
              const base = si >= 0 && si !== i ? Math.atan2(f.pos[si * 3 + 1] - f.pos[i * 3 + 1], f.pos[si * 3] - f.pos[i * 3]) : 0;
              cam.azimuth = base + Number(String(az).slice(1) || 0);
            } else cam.azimuth = Number(az);
          }
          if (el !== undefined && el !== '') cam.elevation = Number(el);
          a.renderer.setCamera(cam, true);
          return 'ok';
        }, [focus, dist, az, el, scale]);
        await page.waitForTimeout(Number(wait || 1500));
        const info = await page.evaluate(() => ({ errs: window.__astrolabe.renderer.layerErrors, fps: Math.round(window.__astrolabe.renderer.fps * 10) / 10 }));
        await page.screenshot({ path: `shots/visuals-${name}.png` });
        console.log(name, res, JSON.stringify(info));
        break;
      } catch (e) {
        console.log(name, 'retry:', String(e.message).split('\n')[0]);
        await page.waitForTimeout(1500);
      }
    }
  }
  if (errors.length) console.log([...new Set(errors)].slice(0, 20).join('\n'));
  await browser.close();
})();

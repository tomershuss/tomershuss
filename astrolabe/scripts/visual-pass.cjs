// Full visual pass: every scenario, before and after each of its actions.
//   node scripts/visual-pass.cjs <baseUrl> [onlyIds,comma]
// Writes shots/pass-<id>-<step>.png and prints one JSON line per shot.
const { chromium } = require('playwright');
const D = 86400, Y = 365.25 * D;
// step: { a: action index (omit for none), reload: load the scenario fresh first, rate: sim s per s, wait: ms, js: extra expression }
const PLAN = {
  'solar-system': [{ wait: 7000 }, { js: "A.runtime.focusBody(A.client.byName('Saturn').id, true)", wait: 6000 }],
  'solar-system-longterm': [{ wait: 7000 }],
  'jovian-system': [{ wait: 7000 }],
  'sun-vanishes': [{ wait: 4000 }, { a: 0, rate: 25 * D, wait: 9000 }],
  'jupiter-star': [{ a: 0, rate: 25 * D, wait: 10000 }, { reload: true, a: 1, wait: 6000, js: "A.runtime.focusBody(A.client.byName('Jupiter').id, true)" }],
  'two-moons': [{ wait: 7000 }],
  'earth-stops': [{ a: 0, rate: 5 * D, wait: 15000 }, { reload: true, a: 1, rate: 3 * D, wait: 9000 }],
  'rogue-star': [{ rate: 6 * Y, wait: 13000 }],
  'sun-black-hole': [{ wait: 6000 }, { js: "A.runtime.focusBody(A.client.byName('Sun (black hole)').id, false), A.renderer.setCamera({ distance: 4e5 })", wait: 5000 }],
  'roche-moon': [{ wait: 4000 }, { a: 0, wait: 30000 }, { reload: true, a: 1, wait: 26000 }],
  'planet-collision': [{ wait: 23000 }, { a: 1, wait: 14000 }, { a: 2, wait: 24000 }],
  'protoplanetary-disk': [{ wait: 12000 }, { a: 1, wait: 10000 }],
  'circumbinary': [{ wait: 10000 }],
  'three-body': [{ wait: 8000 }, { a: 2, rate: 60 * D, wait: 16000 }],
  'three-body-chaos': [{ rate: 4 * Y, wait: 18000 }],
  'slingshot': [{ wait: 5000 }, { rate: 90 * D, wait: 13000 }],
  'lagrange': [{ wait: 12000 }, { a: 1, wait: 14000 }],
  'mercury-precession': [{ wait: 7000 }, { a: 2, rate: 40 * D, wait: 12000 }, { a: 3, wait: 7000 }],
  'kepler-laws': [{ wait: 9000 }],
};
(async () => {
  const [base, only = ''] = process.argv.slice(2);
  const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--enable-webgl'] });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
  const errors = [];
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text().slice(0, 200)); });
  page.on('pageerror', (e) => errors.push('pageerror ' + e.message.slice(0, 200)));
  await page.goto(`${base}/?tour=0`, { waitUntil: 'load' });
  await page.waitForTimeout(3000);
  const ids = only ? only.split(',') : Object.keys(PLAN);
  for (const id of ids) {
    const steps = PLAN[id] ?? [{ wait: 7000 }];
    for (let k = 0; k < steps.length; k++) {
      const st = steps[k];
      errors.length = 0;
      if (k === 0 || st.reload) {
        await page.evaluate((sid) => { const A = window.__astrolabe; A.runtime.loadScenario(sid); A.ui.getState().set({ experimentOpen: false, leftOpen: false, chartsOpen: false }); }, id);
        await page.waitForTimeout(2200);
        await page.evaluate(() => window.__astrolabe.ui.getState().set({ chartsOpen: false, experimentOpen: false }));
      }
      if (st.a !== undefined) {
        await page.evaluate(([sid, a]) => { const A = window.__astrolabe; A.scenarioById(sid).actions[a].run({ client: A.client, loadUniverse: A.runtime.loadUniverse, setConfig: A.runtime.setConfig }); }, [id, st.a]);
        await page.waitForTimeout(1200);
        await page.evaluate(() => window.__astrolabe.ui.getState().set({ chartsOpen: false, experimentOpen: false }));
      }
      if (st.rate) await page.evaluate((r) => window.__astrolabe.runtime.setRate(r), st.rate);
      if (st.js) await page.evaluate(`(() => { const A = window.__astrolabe; ${st.js}; })()`);
      await page.waitForTimeout(st.wait);
      const info = await page.evaluate(() => { const A = window.__astrolabe, s = A.store.getState(); return { n: s.bodies.length, p: s.stats.particleCount, tYr: +(s.stats.time / 31557600).toFixed(3), lim: s.stats.limited, integ: s.stats.integrator, layerErrors: A.renderer?.layerErrors, ev: s.events.slice(-2).map((e) => e.message.slice(0, 70)) }; });
      const file = `shots/pass-${id}-${k}.png`;
      await page.screenshot({ path: file });
      console.log(JSON.stringify({ id, k, action: st.a ?? null, ...info, errors: errors.slice(0, 3) }));
    }
  }
  await browser.close();
})();

// Runs a SimHost on the page's main thread (same code as the worker) and logs any advance() call
// that changes the orbital energy by more than round-off.
const { chromium } = require('playwright');
const base = process.argv[2] || 'http://127.0.0.1:5184';
(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage();
  page.on('pageerror', (e) => console.log('[pageerror]', e.message));
  await page.goto(`${base}/instruments.html?canvas=0&panels=none&paused=1`, { waitUntil: 'load' });
  await page.waitForTimeout(800);
  const out = await page.evaluate(async (belt) => {
    const { SimHost } = await import('/src/sim/SimHost.ts');
    const { buildSolarSystem } = await import('/src/data/solarSystem.ts');
    const host = new SimHost(() => {});
    host.handle({ type: 'load', universe: buildSolarSystem(belt ? {} : { belt: 0, trojans: 0 }).build('ss', {}, { view: { rate: 432000 } }) });
    const sim = host.sim;
    const adv = sim.advance.bind(sim);
    const calls = [];
    sim.advance = (dt, o) => { const s0 = sim.stepCount; const E0 = sim.orbitalEnergy(); const r = adv(dt, o); const E1 = sim.orbitalEnergy(); calls.push({ dt, steps: sim.stepCount - s0, last: sim.lastDt, dE: (E1 - E0) / Math.abs(E0), t: sim.time / 86400 }); return r; };
    const t0 = performance.now();
    await new Promise((res) => { const loop = () => { const t1 = performance.now(); while (performance.now() - t1 < 30) host.tick(); if (performance.now() - t0 < 8000) setTimeout(loop, 0); else res(); }; loop(); });
    const jumps = [];
    calls.forEach((c, i) => { if (Math.abs(c.dE) > 2e-14 && jumps.length < 6) jumps.push({ i, c, prev: calls.slice(Math.max(0, i - 4), i).map((q) => [q.dt, q.steps, q.last]) }); });
    const dts = calls.map((c) => c.dt).filter((d) => d > 0);
    return { calls: calls.length, t: sim.time / 86400, jumps, minDt: Math.min(...dts), tinyCalls: calls.filter((c) => c.dt > 0 && c.dt < 1).length, sample: calls.slice(100, 110).map((c) => [c.dt, c.steps, c.last]) };
  }, process.argv[3] === 'belt');
  console.log(JSON.stringify(out, null, 1).slice(0, 3000));
  await browser.close();
})();

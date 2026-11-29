// Exercises the launch and move tools in the renderer harness with real mouse input.
//   node scripts/overlays-tools.cjs [baseUrl]
const { chromium } = require('playwright');
(async () => {
  const base = process.argv[2] || 'http://127.0.0.1:5182';
  const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--enable-webgl'] });
  const page = await browser.newPage({ viewport: { width: 1200, height: 800 }, deviceScaleFactor: 1 });
  const errors = [];
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('pageerror', (e) => errors.push(e.message));

  // ---- Launch: from empty space near Earth, in the Earth–Moon system view ----
  await page.goto(`${base}/dev.html?focus=Earth&dist=2.2e9&el=0.9&rate=3600&tool=launch&disable=visuals`, { waitUntil: 'load' });
  await page.waitForTimeout(2500);
  const before = await page.evaluate(() => window.__astrolabe.client.bodies.length);
  await page.evaluate(() => window.__astrolabe.store.getState().setLaunch({ speedPerPixel: 12 }));
  await page.mouse.move(700, 400);
  await page.mouse.down();
  await page.mouse.move(700, 370, { steps: 4 });
  await page.mouse.move(690, 300, { steps: 6 });
  await page.waitForTimeout(900);
  await page.screenshot({ path: 'shots/overlays-launch-aim.png' });
  await page.mouse.up();
  await page.waitForTimeout(1200);
  const after = await page.evaluate(() => {
    const a = window.__astrolabe, st = a.store.getState();
    const b = a.client.bodies[a.client.bodies.length - 1];
    const s = a.client.bodyState(b.id);
    const e = a.client.bodyState(a.client.byName('Earth').id);
    return { n: a.client.bodies.length, name: b.name, kind: b.kind, selected: st.selectedId === b.id,
      distFromEarth: Math.hypot(s.pos[0] - e.pos[0], s.pos[1] - e.pos[1], s.pos[2] - e.pos[2]),
      relSpeed: Math.hypot(s.vel[0] - e.vel[0], s.vel[1] - e.vel[1], s.vel[2] - e.vel[2]), errs: a.renderer.layerErrors };
  });
  console.log('launch: bodies', before, '->', after.n, JSON.stringify(after));
  await page.evaluate(() => { const a = window.__astrolabe; a.store.getState().set({ tool: 'select' }); a.store.getState().setView({ prediction: true }); a.runtime.setRate(20000); });
  await page.waitForTimeout(3000);
  await page.screenshot({ path: 'shots/overlays-launch-after.png' });

  // ---- Launch from a body's surface (the Moon), then cancel one with Escape ----
  await page.evaluate(() => { const st = window.__astrolabe.store.getState(); st.set({ tool: 'launch' }); st.setLaunch({ speedPerPixel: 40 }); });
  const moon = await page.evaluate(() => { const c = window.__astrolabe.renderer.ctx; const i = c.bodies.findIndex((b) => b.name === 'Moon'); return [c.screen[i * 4], c.screen[i * 4 + 1]]; });
  await page.mouse.move(moon[0], moon[1]);
  await page.mouse.down();
  await page.mouse.move(moon[0] + 60, moon[1] - 40, { steps: 6 });
  await page.keyboard.press('Escape');
  await page.mouse.up();
  await page.waitForTimeout(400);
  const n2 = await page.evaluate(() => window.__astrolabe.client.bodies.length);
  console.log('escape cancel: bodies', after.n, '->', n2);
  const moon2 = await page.evaluate(() => { const c = window.__astrolabe.renderer.ctx; const i = c.bodies.findIndex((b) => b.name === 'Moon'); return [c.screen[i * 4], c.screen[i * 4 + 1]]; });
  await page.mouse.move(moon2[0], moon2[1]);
  await page.mouse.down();
  await page.mouse.move(moon2[0] + 80, moon2[1] - 50, { steps: 6 });
  await page.waitForTimeout(500);
  await page.screenshot({ path: 'shots/overlays-launch-body.png' });
  await page.mouse.up();
  await page.waitForTimeout(800);
  const fromMoon = await page.evaluate(() => {
    const a = window.__astrolabe; const b = a.client.bodies[a.client.bodies.length - 1];
    const s = a.client.bodyState(b.id), m = a.client.bodyState(a.client.byName('Moon').id);
    return { n: a.client.bodies.length, name: b.name, altOverMoonRadius: Math.hypot(s.pos[0] - m.pos[0], s.pos[1] - m.pos[1], s.pos[2] - m.pos[2]) / m.radius };
  });
  console.log('launch from Moon:', JSON.stringify(fromMoon));

  // ---- Move: drag Mars in the system view ----
  await page.goto(`${base}/dev.html?dist=6e11&el=1.1&rate=86400&tool=move&disable=visuals`, { waitUntil: 'load' });
  await page.waitForTimeout(2500);
  const m0 = await page.evaluate(() => {
    const a = window.__astrolabe, c = a.renderer.ctx; const i = c.bodies.findIndex((b) => b.name === 'Mars');
    const s = a.client.bodyState(c.bodies[i].id);
    return { x: c.screen[i * 4], y: c.screen[i * 4 + 1], pos: s.pos, vel: s.vel, paused: a.store.getState().paused };
  });
  await page.mouse.move(m0.x, m0.y);
  await page.mouse.down();
  await page.mouse.move(m0.x + 60, m0.y + 40, { steps: 8 });
  await page.waitForTimeout(400);
  const mid = await page.evaluate(() => ({ paused: window.__astrolabe.store.getState().paused, framePaused: window.__astrolabe.client.frame.paused }));
  await page.screenshot({ path: 'shots/overlays-move.png' });
  await page.mouse.up();
  await page.waitForTimeout(600);
  const m1 = await page.evaluate(() => {
    const a = window.__astrolabe, c = a.renderer.ctx; const i = c.bodies.findIndex((b) => b.name === 'Mars');
    const s = a.client.bodyState(c.bodies[i].id);
    return { x: c.screen[i * 4], y: c.screen[i * 4 + 1], pos: s.pos, paused: a.store.getState().paused, selected: a.store.getState().selectedId === c.bodies[i].id, errs: a.renderer.layerErrors };
  });
  console.log('move: screen', [m0.x, m0.y].map(Math.round), '->', [m1.x, m1.y].map(Math.round), 'moved (AU)', (Math.hypot(m1.pos[0] - m0.pos[0], m1.pos[1] - m0.pos[1], m1.pos[2] - m0.pos[2]) / 1.496e11).toFixed(3), 'dz (m)', (m1.pos[2] - m0.pos[2]).toExponential(2), 'paused during', JSON.stringify(mid), 'after', m1.paused, 'selected', m1.selected, 'errs', JSON.stringify(m1.errs));
  if (errors.length) console.log('console errors:\n' + errors.slice(0, 10).join('\n'));
  await browser.close();
})();

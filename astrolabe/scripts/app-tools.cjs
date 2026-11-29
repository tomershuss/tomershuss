// Launch and move tools, and "place in orbit", exercised in the FULL application with real mouse and keyboard input.
//   node scripts/app-tools.cjs [baseUrl]
const { chromium } = require('playwright');
(async () => {
  const base = process.argv[2] || 'http://127.0.0.1:5173';
  const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--enable-webgl'] });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
  const errors = [];
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text().slice(0, 200)); });
  page.on('pageerror', (e) => errors.push('pageerror ' + e.message.slice(0, 200)));
  const state = () => page.evaluate(() => { const A = window.__astrolabe, s = A.store.getState(); return { n: A.client.bodies.length, tool: s.tool, sel: s.selectedId, paused: s.paused, last: A.client.bodies[A.client.bodies.length - 1]?.name }; });
  const scr = (name) => page.evaluate((nm) => { const c = window.__astrolabe.renderer.ctx; const i = c.bodies.findIndex((b) => b.name === nm); return [c.screen[i * 4], c.screen[i * 4 + 1], c.screen[i * 4 + 2]]; }, name);

  await page.goto(`${base}/?tour=0&scenario=two-moons`, { waitUntil: 'load' });
  await page.waitForTimeout(6000);
  await page.evaluate(() => { const A = window.__astrolabe; A.ui.getState().set({ experimentOpen: false, chartsOpen: false }); A.store.getState().set({ selectedId: null }); });
  await page.waitForTimeout(800);

  // ---- 1. Launch tool via the toolbar button ----
  await page.locator('.tool-switch button', { hasText: 'Launch' }).click();
  await page.waitForTimeout(500);
  const s0 = await state();
  const earth = await scr('Earth');
  // Start 180 px to the right of Earth, drag up-left to aim.
  const x0 = earth[0] + 180, y0 = earth[1] + 20;
  await page.mouse.move(x0, y0);
  await page.mouse.down();
  await page.mouse.move(x0 - 10, y0 - 40, { steps: 5 });
  await page.mouse.move(x0 - 30, y0 - 120, { steps: 8 });
  await page.waitForTimeout(1500);
  await page.screenshot({ path: 'shots/tools-launch-aim.png' });
  const hint = await page.evaluate(() => Array.from(document.querySelectorAll('.ov-root *')).map((e) => e.textContent).filter((t) => t && /km\/s|m\/s/.test(t)).slice(0, 3));
  await page.mouse.up();
  await page.waitForTimeout(2500);
  const s1 = await state();
  const probe = await page.evaluate(() => {
    const A = window.__astrolabe; const b = A.client.bodies[A.client.bodies.length - 1];
    const s = A.client.bodyState(b.id), e = A.client.bodyState(A.client.byName('Earth').id);
    return { name: b.name, kind: b.kind, dist_km: Math.hypot(s.pos[0] - e.pos[0], s.pos[1] - e.pos[1], s.pos[2] - e.pos[2]) / 1e3, relSpeed: Math.hypot(s.vel[0] - e.vel[0], s.vel[1] - e.vel[1], s.vel[2] - e.vel[2]), inspector: !!document.querySelector('.inspector-panel') };
  });
  console.log('LAUNCH  bodies', s0.n, '->', s1.n, '| tool', s0.tool, '| selected new body:', s1.sel !== null, '|', JSON.stringify(probe), '| readout', JSON.stringify(hint));
  await page.waitForTimeout(3000);
  await page.screenshot({ path: 'shots/tools-launch-after.png' });

  // ---- 2. Escape cancels an aim ----
  await page.mouse.move(x0 + 60, y0 + 90);
  await page.mouse.down();
  await page.mouse.move(x0 + 120, y0 + 30, { steps: 6 });
  await page.keyboard.press('Escape');
  await page.mouse.up();
  await page.waitForTimeout(600);
  const s2 = await state();
  console.log('ESCAPE  bodies', s1.n, '->', s2.n, '(should be unchanged) | tool now', s2.tool);

  // ---- 3. Move tool via keyboard shortcut "2": drag Selene (paused, so screen positions hold still) ----
  await page.keyboard.press('Space');
  await page.waitForTimeout(700);
  await page.keyboard.press('2');
  await page.waitForTimeout(400);
  const rel = () => page.evaluate(() => { const A = window.__astrolabe; const s = A.client.bodyState(A.client.byName('Selene').id), e = A.client.bodyState(A.client.byName('Earth').id); return { r: [s.pos[0] - e.pos[0], s.pos[1] - e.pos[1], s.pos[2] - e.pos[2]], paused: A.store.getState().paused, tool: A.store.getState().tool }; });
  const before = await rel();
  const sel = await scr('Selene');
  await page.mouse.move(sel[0], sel[1]);
  await page.mouse.down();
  await page.mouse.move(sel[0] + 50, sel[1] - 30, { steps: 6 });
  await page.mouse.move(sel[0] + 110, sel[1] - 60, { steps: 6 });
  await page.waitForTimeout(500);
  await page.screenshot({ path: 'shots/tools-move.png' });
  await page.mouse.up();
  await page.waitForTimeout(900);
  const after = await rel();
  const sel2 = await scr('Selene');
  const km = (v) => Math.hypot(v[0], v[1], v[2]) / 1e3;
  console.log('MOVE    tool', before.tool, '| Selene moved', km([after.r[0] - before.r[0], after.r[1] - before.r[1], after.r[2] - before.r[2]]).toFixed(0), 'km relative to Earth | out-of-plane change', ((after.r[2] - before.r[2]) / 1e3).toFixed(1), 'km | screen', sel.slice(0, 2).map(Math.round), '->', sel2.slice(0, 2).map(Math.round), '(dragged +110, -60) | distance from Earth', km(before.r).toFixed(0), '->', km(after.r).toFixed(0), 'km | still paused', after.paused);

  // ---- 4. Back to Select with "1"; click selects, double-click focuses ----
  await page.keyboard.press('1');
  await page.waitForTimeout(300);
  const moon = await scr('Moon');
  await page.mouse.click(moon[0], moon[1]);
  await page.waitForTimeout(600);
  const s4 = await page.evaluate(() => { const A = window.__astrolabe, s = A.store.getState(); return { tool: s.tool, selName: A.client.byId(s.selectedId)?.name, focus: A.client.byId(s.focusId)?.name }; });
  await page.mouse.dblclick(moon[0], moon[1]);
  await page.waitForTimeout(2500);
  const s4b = await page.evaluate(() => { const A = window.__astrolabe, s = A.store.getState(); return { focus: A.client.byId(s.focusId)?.name, dist: A.renderer.getCamera().distance }; });
  console.log('SELECT  tool', s4.tool, '| clicked Moon -> selected', s4.selName, '| double-click -> focus', s4b.focus, 'camera distance', s4b.dist.toExponential(2), 'm');
  await page.screenshot({ path: 'shots/tools-focus-moon.png' });
  await page.keyboard.press('Space');

  // ---- 5. Add panel: place a body in orbit around Earth ----
  await page.evaluate(() => { const A = window.__astrolabe; A.store.getState().set({ selectedId: A.client.byName('Earth').id }); A.ui.getState().showLeft('add'); });
  await page.waitForTimeout(900);
  const n5 = (await state()).n;
  const addBtn = page.locator('button.btn.primary', { hasText: /Add .* around/ });
  const label = await addBtn.first().textContent().catch(() => null);
  await addBtn.first().click().catch((e) => console.log('add click failed', e.message.slice(0, 120)));
  await page.waitForTimeout(2500);
  const s5 = await state();
  const orbit = await page.evaluate(() => {
    const A = window.__astrolabe; const b = A.client.bodies[A.client.bodies.length - 1];
    const s = A.client.bodyState(b.id);
    return { name: b.name, mass: b.mass, pos: s.pos.map((v) => +(v / 1.496e11).toFixed(4)) };
  });
  console.log('ADD     button "' + (label || '').trim() + '" | bodies', n5, '->', s5.n, JSON.stringify(orbit));
  await page.screenshot({ path: 'shots/tools-add.png' });

  const le = await page.evaluate(() => window.__astrolabe.renderer.layerErrors);
  console.log('layerErrors', JSON.stringify(le), '| console errors', JSON.stringify(errors.slice(0, 5)));
  await browser.close();
})();

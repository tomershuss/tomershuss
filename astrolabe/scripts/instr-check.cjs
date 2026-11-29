// Interaction checks for the instruments harness (inspector, charts, settings).
//   node scripts/instr-check.cjs [baseUrl=http://127.0.0.1:5184]
const { chromium } = require('playwright');
const base = process.argv[2] || 'http://127.0.0.1:5184';
(async () => {
  const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } });
  const errors = [];
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text().slice(0, 300)); });
  page.on('pageerror', (e) => errors.push('[pageerror] ' + e.message));
  const A = (fn, arg) => page.evaluate(fn, arg);
  const shot = (name) => page.screenshot({ path: `shots/instr-${name}.png` });

  await page.goto(`${base}/instruments.html?select=Moon&compare=Earth&rate=432000&canvas=0`, { waitUntil: 'load' });
  await page.waitForTimeout(2500);
  for (const tab of ['Orbit', 'Dynamics', 'Edit']) {
    await page.getByRole('tab', { name: tab, exact: true }).click();
    await page.waitForTimeout(400);
    await shot(`tab-${tab.toLowerCase()}`);
  }
  // Moon cross-checks.
  console.log('moon', await A(() => { const a = window.__astrolabe; const r = a.bodyReport(a.store.getState().selectedId); return { primary: r.primary.name, dist_km: r.rel.dist / 1e3, roche_km: r.roche / 1e3, P_d: r.el.period / 86400, e: r.el.e }; }));

  // Edit: double the Moon's mass through the field, then stop it.
  await A(() => window.__astrolabe.runtime.setPaused(true));
  const massField = page.locator('.form-row', { hasText: 'Mass' }).locator('input').first();
  const before = await massField.inputValue();
  await massField.fill(String(Number(before) * 2));
  await massField.press('Enter');
  await page.waitForTimeout(500);
  console.log('mass edit', before, '->', await A(() => { const a = window.__astrolabe; return a.client.byId(a.store.getState().selectedId).mass; }));
  await page.getByRole('button', { name: 'Circularise' }).click();
  await page.waitForTimeout(500);
  console.log('circularised e', await A(() => { const a = window.__astrolabe; return a.bodyReport(a.store.getState().selectedId).el.e; }));
  await page.getByRole('button', { name: 'Stop' }).click();
  await page.waitForTimeout(500);
  console.log('stopped rel speed', await A(() => { const a = window.__astrolabe; return a.bodyReport(a.store.getState().selectedId).rel.speed; }));
  await shot('edit-after');

  // Charts: add menu.
  await A(() => window.__astrolabe.runtime.resetScenario());
  await page.waitForTimeout(800);
  await A(() => { const a = window.__astrolabe; const id = (n) => a.client.byName(n).id; a.store.getState().set({ selectedId: id('Moon'), compareId: id('Earth') }); a.runtime.setRate(432000); a.runtime.setPaused(false); });
  await page.getByRole('button', { name: 'Add chart' }).click();
  await page.waitForTimeout(300);
  await shot('add-menu');
  await page.locator('.menu-item', { hasText: 'Moon – Earth distance' }).click();
  await page.getByRole('button', { name: 'Add chart' }).click();
  await page.locator('.menu-item', { hasText: 'Kinetic / potential' }).click();
  await page.waitForTimeout(2500);
  const plot = page.locator('.chart-plot').nth(2);
  const bb = await plot.boundingBox();
  await page.mouse.move(bb.x + bb.width * 0.6, bb.y + bb.height * 0.5);
  await page.waitForTimeout(300);
  await shot('charts-hover');

  // Physics: toggle GR, change G, force law.
  await page.mouse.move(10, 10);
  await A(() => window.__astrolabe.store.getState().set({ selectedId: null }));
  await page.locator('.set-row', { hasText: 'Post-Newtonian' }).locator('label.toggle').click();
  await page.locator('.seg button', { hasText: 'Power law' }).click();
  await page.locator('.seg button', { hasText: 'Bounce' }).click();
  await page.waitForTimeout(600);
  console.log('config', await A(() => { const c = window.__astrolabe.client.structure.config; return { gr: c.gr, law: c.forceLaw, col: c.collisions, G: c.G }; }));
  await shot('physics-edited');
  await page.locator('summary', { hasText: 'Advanced accuracy' }).click();
  await page.waitForTimeout(300);
  await page.locator('.panel').first().evaluate((el) => { el.scrollTop = el.scrollHeight; });
  await shot('physics-advanced');
  await page.getByRole('button', { name: 'Reset physics to defaults' }).click();
  await page.waitForTimeout(400);
  console.log('config reset', await A(() => { const c = window.__astrolabe.client.structure.config; return { gr: c.gr, law: c.forceLaw, col: c.collisions }; }));

  // View: co-rotating frame from selection.
  await A(() => { const a = window.__astrolabe; a.store.getState().set({ selectedId: a.client.byName('Jupiter').id }); });
  await page.locator('.seg button', { hasText: 'Co-rotating' }).click();
  await page.waitForTimeout(300);
  console.log('rotating', await A(() => { const a = window.__astrolabe; const r = a.store.getState().view.rotating; return r && [a.client.byId(r.a).name, a.client.byId(r.b).name]; }));
  await page.locator('.panel').nth(1).evaluate((el) => { el.scrollTop = el.scrollHeight; });
  await shot('view-rotating');

  if (errors.length) console.log('ERRORS\n' + errors.slice(0, 20).join('\n'));
  await browser.close();
})();

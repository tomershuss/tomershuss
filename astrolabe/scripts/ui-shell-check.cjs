// Shell interaction check: node scripts/ui-shell-check.cjs [baseUrl]
// Clicks through the main flows of the application shell and saves screenshots to shots/shell-*.png.
const { chromium } = require('playwright');
const base = process.argv[2] || 'http://127.0.0.1:5183/';
const only = process.argv[3];
(async () => {
  const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--enable-webgl'] });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
  page.setDefaultTimeout(8000);
  const errors = [];
  page.on('console', (m) => { if (m.type() === 'error') errors.push(`[console] ${m.text()}`); });
  page.on('pageerror', (e) => errors.push(`[pageerror] ${e.message}`));
  page.on('crash', () => { console.log('!! page crashed'); errors.push('[crash] page crashed'); });
  page.on('response', (r) => { if (r.status() >= 400) errors.push(`[http ${r.status()}] ${r.url()}`); });
  const shot = (n) => page.screenshot({ path: `shots/shell-${n}.png` });
  const state = (expr) => page.evaluate(expr);
  const log = (...a) => console.log(...a);
  const steps = {
    async objects() {
      await page.click('[data-tour="rail-objects"] button');
      await page.waitForTimeout(700);
      await page.click('.obj-row:has-text("Earth")');
      await page.waitForTimeout(600);
      log('selected:', await state('window.__astrolabe.store.getState().bodies.find(b => b.id === window.__astrolabe.store.getState().selectedId)?.name'));
      await shot('02-objects-inspector');
      await page.fill('.left-search input', 'tit');
      await page.waitForTimeout(300);
      log('filter rows:', await page.locator('.obj-row').count());
      await shot('03-objects-filter');
      await page.fill('.left-search input', '');
      await page.dblclick('.obj-row:has-text("Jupiter")');
      await page.waitForTimeout(1800);
      log('focus:', await state('window.__astrolabe.store.getState().bodies.find(b => b.id === window.__astrolabe.store.getState().focusId)?.name'));
      await shot('04-focus-jupiter');
    },
    async search() {
      await page.keyboard.press('Control+k');
      await page.waitForTimeout(250);
      await page.keyboard.type('sat');
      await page.waitForTimeout(250);
      await shot('05-search');
      await page.keyboard.press('Enter');
      await page.waitForTimeout(500);
      log('search selected:', await state('window.__astrolabe.store.getState().bodies.find(b => b.id === window.__astrolabe.store.getState().selectedId)?.name'));
    },
    async time() {
      await page.keyboard.press('Escape');
      await page.keyboard.press('.');
      await page.keyboard.press('.');
      await page.waitForTimeout(300);
      log('rate after 2x faster:', await state('window.__astrolabe.store.getState().rate'));
      await page.keyboard.press('Space');
      await page.waitForTimeout(400);
      log('paused:', await state('window.__astrolabe.store.getState().paused'));
      const t0 = await state('window.__astrolabe.client.frame.time');
      await page.click('[data-tip^="Step forward"]');
      await page.waitForTimeout(400);
      log('single step dt (s):', (await state('window.__astrolabe.client.frame.time')) - t0);
      await page.click('.rate-btn');
      await page.waitForTimeout(200);
      await shot('06-rate-menu');
      await page.click('.rate-menu button:has-text("1 year/s")');
      await page.keyboard.press('Space');
      await page.waitForTimeout(2500);
      log('limited:', await state('window.__astrolabe.store.getState().stats.limited'), 'achieved yr/s:', (await state('window.__astrolabe.store.getState().stats.achievedRate')) / 3.15576e7);
      await shot('07-limited');
      // Scrub the timeline back to 30 %.
      const box = await page.locator('.timeline').boundingBox();
      const tBefore = await state('window.__astrolabe.client.frame.time');
      await page.mouse.move(box.x + box.width * 0.3, box.y + 7);
      await page.mouse.down();
      await page.waitForTimeout(150);
      await shot('08-timeline-drag');
      await page.mouse.up();
      await page.waitForTimeout(600);
      const tAfter = await state('window.__astrolabe.client.frame.time');
      log('scrub: before', (tBefore / 86400).toFixed(1), 'd  after', (tAfter / 86400).toFixed(1), 'd  paused', await state('window.__astrolabe.store.getState().paused'));
      await page.keyboard.press('Space');
    },
    async scenarios() {
      await page.click('.universe-name');
      await page.waitForTimeout(400);
      await shot('09-scenarios');
      const cards = page.locator('.sc-card');
      const n = await cards.count();
      log('scenario cards:', n);
      const target = n > 4 ? cards.nth(4) : cards.first();
      log('loading:', await target.locator('.t span').first().textContent());
      await target.click();
      await page.waitForTimeout(2500);
      log('universe:', await state('window.__astrolabe.store.getState().universeName'), '| card open:', await page.locator('.experiment-body').count(), '| actions:', await page.locator('.experiment-actions .btn').count());
      await shot('10-experiment-card');
      if (await page.locator('.experiment-actions .btn').count()) {
        await page.locator('.experiment-actions .btn').first().click();
        await page.waitForTimeout(1500);
        log('after action: card open:', await page.locator('.experiment-body').count(), 'bodies:', await state('window.__astrolabe.store.getState().bodies.length'));
        await shot('11-experiment-action');
      }
    },
    async add() {
      await state('window.__astrolabe.runtime.loadScenario("solar-system")');
      await page.waitForTimeout(1500);
      await page.click('.experiment-head');
      await page.click('[data-tour="tab-add"], [data-tour="rail-add"] button');
      await page.waitForTimeout(300);
      const before = await state('window.__astrolabe.store.getState().bodies.length');
      await page.click('.tpl:has-text("Moon")');
      await page.selectOption('#add-parent', { label: 'Earth' });
      await page.waitForTimeout(200);
      await shot('12-add-body');
      await page.click('.btn.primary:has-text("Add")');
      await page.waitForTimeout(900);
      const st = await state('(() => { const s = window.__astrolabe.store.getState(); const b = s.bodies.find(q => q.id === s.selectedId); return { n: s.bodies.length, sel: b && b.name }; })()');
      log('add in orbit:', before, '->', st.n, 'selected', st.sel);
      await page.waitForTimeout(1200);
      log('distance new moon - Earth (km):', await state('(() => { const c = window.__astrolabe.client, s = window.__astrolabe.store.getState(); const a = c.bodyState(s.selectedId), e = c.bodyState(c.byName("Earth").id); return Math.round(Math.hypot(a.pos[0]-e.pos[0], a.pos[1]-e.pos[1], a.pos[2]-e.pos[2]) / 1000); })()'), '(asked for 76,452)');
      await page.keyboard.press('Delete');
      await page.waitForTimeout(500);
      log('after delete:', await state('window.__astrolabe.store.getState().bodies.length'));
      await shot('13-undo-toast');
      await page.click('.toast .btn:has-text("Undo")');
      await page.waitForTimeout(600);
      log('after undo:', await state('window.__astrolabe.store.getState().bodies.length'), 'paused:', await state('window.__astrolabe.store.getState().paused'));
      await page.click('.btn:has-text("with the mouse")');
      log('tool:', await state('window.__astrolabe.store.getState().tool'), 'template:', await state('window.__astrolabe.store.getState().launch.template.name'));
      await page.keyboard.press('Escape');
    },
    async save() {
      await page.click('[data-tip^="Save or load"]');
      await page.waitForTimeout(300);
      await page.fill('.dialog input.field', 'Check universe');
      await page.click('.dialog .btn.primary');
      await page.waitForTimeout(700);
      await shot('14-save-dialog');
      log('saves listed:', await page.locator('.save-row').count());
      const n0 = await state('window.__astrolabe.store.getState().bodies.length');
      await state('window.__astrolabe.runtime.loadScenario("solar-system")');
      await page.waitForTimeout(800);
      await page.click('.save-row .btn:has-text("Load")');
      await page.waitForTimeout(1200);
      log('reloaded save:', await state('window.__astrolabe.store.getState().universeName'), 'bodies', await state('window.__astrolabe.store.getState().bodies.length'), '(saved with', n0, ')');
    },
    async popovers() {
      await page.click('[data-tip^="View and camera"]');
      await page.waitForTimeout(300);
      await shot('15-view-popover');
      await page.click('[data-tip^="Physics settings"]');
      await page.waitForTimeout(300);
      await shot('16-physics-popover');
      await page.keyboard.press('Escape');
      await page.keyboard.press('c');
      await page.waitForTimeout(500);
      await shot('17-charts');
      await page.keyboard.press('c');
      await page.keyboard.press('?');
      await page.waitForTimeout(300);
      await shot('18-help');
      await page.click('.dialog .tabs button:has-text("About the physics")');
      await page.waitForTimeout(200);
      await shot('19-help-physics');
      await page.click('.dialog .tabs button:has-text("Reading the numbers")');
      await page.waitForTimeout(200);
      await shot('20-help-legend');
      await page.keyboard.press('Escape');
      await page.click('.status-btn button');
      await page.waitForTimeout(300);
      await shot('21-log');
      await page.keyboard.press('Escape');
    },
    async tour() {
      await page.goto(base + (base.includes('?') ? '&' : '?') + 'tour=1', { waitUntil: 'load' });
      await page.waitForTimeout(3500);
      await shot('22-tour-welcome');
      await page.click('.coach .btn:has-text("Start")');
      await page.waitForTimeout(500);
      // Orbit and zoom on the canvas.
      await page.mouse.move(800, 420); await page.mouse.down(); await page.mouse.move(980, 480, { steps: 8 }); await page.mouse.up();
      await page.mouse.wheel(0, -500);
      await page.waitForTimeout(1900);
      log('tour step after camera:', await state('window.__astrolabe && document.querySelector(".coach .step").textContent'));
      await shot('23-tour-select');
      await page.click('.obj-row:has-text("Earth")');
      await page.waitForTimeout(1700);
      await shot('24-tour-inspector');
      await page.click('.coach .btn:has-text("Next")');
      await page.waitForTimeout(400);
      await page.keyboard.press('.');
      await page.waitForTimeout(1700);
      await shot('25-tour-scenarios');
      await page.locator('.sc-card').nth(1).click();
      await page.waitForTimeout(2800);
      await shot('26-tour-launch');
      log('tour step now:', await page.locator('.coach .step').textContent());
      await page.click('.coach .btn:has-text("Skip step")');
      await page.waitForTimeout(400);
      await page.keyboard.press('c');
      await page.waitForTimeout(1700);
      await shot('27-tour-done');
      await page.click('.coach .btn:has-text("Finish")');
      await page.waitForTimeout(300);
      log('tour closed:', (await page.locator('.coach').count()) === 0, 'remembered:', await state('localStorage.getItem("astrolabe.tour.done.v1")'));
    },
  };
  await page.goto(base, { waitUntil: 'load' });
  await page.waitForTimeout(3500);
  for (const [name, fn] of Object.entries(steps)) {
    if (only && !only.split(',').includes(name)) continue;
    try { await fn(); log(`-- ${name} ok`); } catch (e) { log(`-- ${name} FAILED: ${e.message.split('\n')[0]}`); await shot(`fail-${name}`); }
  }
  const uniq = [...new Set(errors)];
  log(uniq.length ? `errors (${uniq.length}):\n${uniq.slice(0, 20).join('\n')}` : 'no console errors');
  await browser.close();
})();

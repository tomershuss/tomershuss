// Screenshots of each panel: node scripts/ui-panels.cjs <baseUrl> <outPrefix> [scenario]
const { chromium } = require('playwright');
(async () => {
  const [base, prefix = 'shots/panels', scenario = 'solar-system'] = process.argv.slice(2);
  const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--enable-webgl'] });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
  const errors = [];
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('pageerror', (e) => errors.push('pageerror ' + e.message));
  await page.goto(`${base}/?tour=0&scenario=${scenario}&disable=visuals`, { waitUntil: 'load' });
  await page.waitForTimeout(3500);
  const ui = (fn) => page.evaluate(`(() => { const u = window.__astrolabe.ui.getState(); ${fn} })()`);
  await ui(`u.set({ experimentOpen: false }); u.showLeft('objects');`);
  await page.waitForTimeout(900); await page.screenshot({ path: `${prefix}-objects.png` });
  await ui(`u.showLeft('scenarios');`);
  await page.waitForTimeout(900); await page.screenshot({ path: `${prefix}-scenarios.png` });
  await ui(`u.showLeft('add');`);
  await page.waitForTimeout(900); await page.screenshot({ path: `${prefix}-add.png` });
  await ui(`u.set({ leftOpen: false }); u.togglePopover('physics');`);
  await page.waitForTimeout(900); await page.screenshot({ path: `${prefix}-physics.png` });
  await ui(`u.togglePopover('view');`);
  await page.waitForTimeout(900); await page.screenshot({ path: `${prefix}-view.png` });
  await ui(`u.dismiss(); u.openDialog('help');`);
  await page.waitForTimeout(900); await page.screenshot({ path: `${prefix}-help.png` });
  await ui(`u.dismiss(); u.openDialog('save');`);
  await page.waitForTimeout(900); await page.screenshot({ path: `${prefix}-save.png` });
  console.log('errors', errors.slice(0, 10));
  await browser.close();
})();

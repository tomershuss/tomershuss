// node scripts/probe.cjs <url> <waitMs> <js...>  — evaluate expressions in sequence (each followed by a 1.5 s wait), print results
const { chromium } = require('playwright');
(async () => {
  const [url, wait, ...exprs] = process.argv.slice(2);
  const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--enable-webgl'] });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
  page.on('pageerror', (e) => console.log('pageerror', e.message));
  page.on('console', (m) => { if (m.type() === 'error') console.log('console.error', m.text().slice(0, 300)); });
  await page.goto(url, { waitUntil: 'load' });
  await page.waitForTimeout(Number(wait));
  for (const ex of exprs) {
    if (ex.startsWith('shot:')) { await page.screenshot({ path: ex.slice(5) }); console.log('saved', ex.slice(5)); continue; }
    if (ex.startsWith('wait:')) { await page.waitForTimeout(Number(ex.slice(5))); continue; }
    try { console.log(JSON.stringify(await page.evaluate(ex))); } catch (e) { console.log('ERR', e.message.slice(0, 300)); }
    await page.waitForTimeout(1500);
  }
  await browser.close();
})();

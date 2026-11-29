// Headless screenshot helper.
//   node scripts/shot.cjs <url> <out.png> [waitMs=2500] [width=1440] [height=900] [jsToEval]
// Prints console errors and the result of the optional expression (evaluated in the page).
const { chromium } = require('playwright');

(async () => {
const [url, out = 'shots/shot.png', wait = '2500', w = '1440', h = '900', js] = process.argv.slice(2);
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--enable-webgl'] });
const page = await browser.newPage({ viewport: { width: Number(w), height: Number(h) }, deviceScaleFactor: 1 });
const errors = [];
page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') errors.push(`[${m.type()}] ${m.text()}`); });
page.on('pageerror', (e) => errors.push(`[pageerror] ${e.message}`));
await page.goto(url, { waitUntil: 'load' });
await page.waitForTimeout(Number(wait));
if (js) {
  try { console.log('eval:', JSON.stringify(await page.evaluate(js))); } catch (e) { console.log('eval failed:', e.message); }
  await page.waitForTimeout(400);
}
await page.screenshot({ path: out });
if (errors.length) console.log(errors.slice(0, 25).join('\n'));
console.log('saved', out);
await browser.close();
})();

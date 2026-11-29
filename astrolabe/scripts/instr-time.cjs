// Telemetry under reversed time and timeline scrubbing.
const { chromium } = require('playwright');
const base = process.argv[2] || 'http://127.0.0.1:5184';
(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage();
  page.on('pageerror', (e) => console.log('[pageerror]', e.message));
  await page.goto(`${base}/instruments.html?canvas=0&rate=864000&charts=energy,distance:Earth:Moon`, { waitUntil: 'load' });
  await page.waitForTimeout(4000);
  const snap = () => page.evaluate(() => { const a = window.__astrolabe; const k = a.useCharts.getState().charts[1].key; const s = a.telemetry.series(k), e = a.telemetry.series('energy'); let mono = true; for (let i = 1; i < s.len; i++) if (s.t(i) <= s.t(i - 1)) mono = false; return { now_d: a.client.frame.time / 86400, len: s.len, first_d: s.firstT / 86400, last_d: s.lastT / 86400, mono, elen: e.len, elast: e.lastT / 86400 }; });
  console.log('forward ', JSON.stringify(await snap()));
  await page.evaluate(() => window.__astrolabe.runtime.setDirection(-1));
  await page.waitForTimeout(2000);
  console.log('reverse ', JSON.stringify(await snap()));
  await page.waitForTimeout(4000);
  console.log('past t=0', JSON.stringify(await snap()));
  await page.evaluate(() => { const a = window.__astrolabe; a.runtime.setDirection(1); });
  await page.waitForTimeout(3000);
  console.log('forward2', JSON.stringify(await snap()));
  await page.evaluate(() => { const a = window.__astrolabe; a.runtime.setPaused(true); const h = a.store.getState().stats.history; a.runtime.restoreTime(h.start + (h.end - h.start) * 0.3); });
  await page.waitForTimeout(800);
  console.log('scrubbed', JSON.stringify(await snap()));
  await browser.close();
})();

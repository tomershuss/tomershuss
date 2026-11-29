// Screenshots of the instruments across scenarios.  node scripts/instr-scenarios.cjs [base] [id:select:waitMs:tab ...]
const { chromium } = require('playwright');
const base = process.argv[2] || 'http://127.0.0.1:5184';
const jobs = process.argv.slice(3);
(async () => {
  const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  for (const job of jobs) {
    const [id, select, wait, tab, extra] = job.split('|');
    const page = await browser.newPage({ viewport: { width: 1500, height: 950 } });
    const errors = [];
    page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text().slice(0, 300)); });
    page.on('pageerror', (e) => errors.push('[pageerror] ' + e.message));
    await page.goto(`${base}/instruments.html?scenario=${id}&canvas=0&panels=inspector,charts${select ? `&select=${encodeURIComponent(select)}` : ''}${extra ? `&${extra}` : ''}`, { waitUntil: 'load' });
    await page.waitForTimeout(Number(wait || 4000));
    if (tab) { await page.getByRole('tab', { name: tab, exact: true }).click(); await page.waitForTimeout(300); }
    await page.screenshot({ path: `shots/instr-sc-${id}.png` });
    const info = await page.evaluate(() => { const a = window.__astrolabe; const st = a.store.getState(); return { t_yr: st.stats.time / 31557600, n: st.bodies.length, integ: st.stats.integrator, charts: a.useCharts.getState().charts.map((c) => c.key + ':' + (a.telemetry.series(c.key)?.len ?? -1)), fit: document.querySelector('.chart-fit')?.textContent }; });
    console.log(id, JSON.stringify(info));
    if (errors.length) console.log('  ERRORS', errors.slice(0, 5).join(' | '));
    await page.close();
  }
  await browser.close();
})();

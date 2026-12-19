// WEPOS v2 mobile smoke: one-tap sample invoice + storage backup/export.
// Run dev-server first (port 3211), then: node smoke-v2.js
const { chromium } = require(process.env.PLAYWRIGHT_CORE || 'playwright-core');
const fs = require('fs');
const path = require('path');
const BASE = process.env.BASE || 'http://localhost:3211';
const DIR = __dirname;

(async () => {
  const fails = [];
  const check = (n, ok, x = '') => { console.log(ok ? 'PASS' : 'FAIL', n, x); if (!ok) fails.push(n); };
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_PATH || undefined,
    args: ['--no-sandbox', '--disable-dev-shm-usage', '--no-proxy-server'],
  });
  const ctx = await browser.newContext({
    viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, acceptDownloads: true,
    userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15',
  });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));

  await page.goto(BASE + '/', { waitUntil: 'networkidle' });
  await page.evaluate(() => localStorage.clear());
  await page.reload({ waitUntil: 'networkidle' });

  check('sample button visible', await page.locator('#sampleBtn').isVisible());
  check('upfront mock banner before any tap', await page.locator('#mockBanner').isVisible() && (await page.locator('#mockBanner').innerText()).includes('MẪU (mock)'));
  check('no horizontal overflow 390px', await page.evaluate(() => document.documentElement.scrollWidth <= 390));
  await page.screenshot({ path: path.join(DIR, 'shot-v3-local-home.png') });
  check('storage note visible', (await page.locator('body').innerText()).includes('lưu ngay trên thiết bị này'));

  // one tap -> draft like a real photo
  await page.tap('#sampleBtn');
  await page.waitForSelector('#draftList .item', { timeout: 15000 });
  check('sample draft 10 items', (await page.locator('#draftList .item').count()) === 10);
  check('sample banner labelled', (await page.locator('#mockBanner').innerText()).includes('Hóa đơn mẫu'));
  check('draft info sample', (await page.locator('#draftInfo').innerText()).includes('DỮ LIỆU MẪU MÔ PHỎNG'));
  await page.screenshot({ path: path.join(DIR, 'shot-v3-local-sample-draft.png') });

  await page.tap('#saveBtn');
  await page.waitForFunction(() => JSON.parse(localStorage.getItem('wepos_products') || '[]').length === 10);
  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('wepos_products') || '[]'));
  check('sample saved 10 source=sample', saved.length === 10 && saved[0].source === 'sample', JSON.stringify(saved[0]));

  // export JSON backup (real download)
  const [dl] = await Promise.all([page.waitForEvent('download'), page.tap('#exportJsonBtn')]);
  const backupPath = path.join(DIR, 'smoke-v2-backup.json');
  await dl.saveAs(backupPath);
  const backup = JSON.parse(fs.readFileSync(backupPath, 'utf8'));
  check('export JSON 10 products', backup.products && backup.products.length === 10, dl.suggestedFilename());

  // export CSV
  const [dl2] = await Promise.all([page.waitForEvent('download'), page.tap('#exportCsvBtn')]);
  const csvPath = path.join(DIR, 'smoke-v2-kho.csv');
  await dl2.saveAs(csvPath);
  const csv = fs.readFileSync(csvPath, 'utf8');
  check('export CSV rows', csv.includes('Coca-Cola') && csv.split('\n').length >= 11);

  // wipe + restore from backup
  await page.evaluate(() => localStorage.clear());
  await page.reload({ waitUntil: 'networkidle' });
  check('store empty after wipe', (await page.locator('#savedInfo').innerText()).includes('Chưa có'));
  await page.setInputFiles('#importFile', backupPath);
  await page.waitForFunction(() => JSON.parse(localStorage.getItem('wepos_products') || '[]').length === 10);
  check('import restores 10', true);
  check('backup info shown', (await page.locator('#backupInfo').innerText()).includes('khôi phục 10'));
  await page.screenshot({ path: path.join(DIR, 'shot-v3-local-restored.png'), fullPage: true });

  check('no page errors', errors.length === 0, errors.join(' | '));
  await browser.close();
  console.log(fails.length ? `\n${fails.length} FAIL: ${fails.join(', ')}` : '\nALL PASS');
  process.exit(fails.length ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });

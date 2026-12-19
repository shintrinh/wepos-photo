// Mobile-viewport smoke + before/after measurement.
// Run: node dev-server.mjs (port 3211) in another shell, then:
//   node smoke-measure.js            (local, needs playwright-core)
//   BASE=https://wepos-photo.rosavo.workers.dev node <this file>   (live smoke, skips measure typing if SKIP_MEASURE=1)
// Typing uses pressSequentially delay=100ms/char (~10 chars/s, fast mobile
// typing with Vietnamese diacritics). Automated wall time is NOT human time;
// interaction counts (taps + fields + chars) are the primary metric.
const { chromium } = require(process.env.PLAYWRIGHT_CORE || 'playwright-core');
const path = require('path');

const BASE = process.env.BASE || 'http://localhost:3211';
const DIR = __dirname;
const ITEMS = [
  ['Coca-Cola lon 330ml', '5', 'thùng', '185000', '222000'],
  ['Mì Hảo Hảo tôm chua cay', '10', 'thùng', '98000', '118000'],
  ['Đường cát trắng 1kg', '20', 'bao', '21000', '25500'],
  ['Sữa tươi Vinamilk 180ml', '8', 'thùng', '320000', '384000'],
  ['Nước suối Aquafina 500ml', '15', 'thùng', '72000', '86500'],
  ['Bánh Chocopie hộp 12 cái', '12', 'hộp', '54000', '65000'],
  ['Dầu ăn Tường An 1L', '24', 'chai', '46000', '55500'],
  ['Gạo ST25 5kg', '6', 'bao', '145000', '174000'],
  ['Cà phê G7 hộp 21 gói', '10', 'hộp', '58000', '70000'],
  ['Khăn giấy Bless You', '30', 'gói', '9000', '11000'],
];
const DELAY = 100;

(async () => {
  const fails = [];
  const check = (n, ok, x = '') => { console.log(ok ? 'PASS' : 'FAIL', n, x); if (!ok) fails.push(n); };
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_PATH || undefined,
    args: ['--no-sandbox', '--disable-dev-shm-usage', '--no-proxy-server'],
  });
  const ctx = await browser.newContext({
    viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true,
    userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15',
  });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));

  // --- sample invoice PNG (self-made) ---
  const inv = await ctx.newPage();
  await inv.setViewportSize({ width: 808, height: 1000 });
  await inv.goto('file://' + path.join(DIR, 'sample-invoice.html'));
  await inv.screenshot({ path: path.join(DIR, 'sample-invoice.png'), fullPage: true });
  await inv.close();
  console.log('sample invoice PNG written');

  await page.goto(BASE + '/', { waitUntil: 'networkidle' });
  check('landing title', (await page.title()).includes('WEPOS'));
  check('pick button visible (mobile)', await page.locator('#pickBtn').isVisible());
  await page.evaluate(() => localStorage.clear());

  // ============ BEFORE: manual entry, 10 products ============
  let taps = 0, chars = 0;
  const t0 = Date.now();
  await page.tap('#manualBtn'); taps++;
  for (const [name, qty, unit, cost, sell] of ITEMS) {
    for (const [sel, val] of [['#mName', name], ['#mQty', qty], ['#mUnit', unit], ['#mCost', cost], ['#mSell', sell]]) {
      await page.tap(sel); taps++;
      await page.locator(sel).pressSequentially(val, { delay: DELAY });
      chars += val.length;
    }
    await page.tap('#manualAddBtn'); taps++;
  }
  await page.tap('#manualSaveBtn'); taps++;
  const manualMs = Date.now() - t0;
  let saved = await page.evaluate(() => JSON.parse(localStorage.getItem('wepos_products') || '[]'));
  check('manual saved 10', saved.length === 10, 'got ' + saved.length);
  check('manual first item', saved[0] && saved[0].name.includes('Coca-Cola') && saved[0].sellPrice === 222000);
  console.log(JSON.stringify({ flow: 'manual-10', taps, fields: 50, charsTyped: chars, wallMs: manualMs, typingDelayMsPerChar: DELAY }));

  // ============ AFTER: photo -> draft -> edit 3 sell prices -> save ============
  await page.evaluate(() => localStorage.clear());
  await page.reload({ waitUntil: 'networkidle' });
  taps = 0; chars = 0;
  const t1 = Date.now();
  await page.setInputFiles('#photo', path.join(DIR, 'sample-invoice.png')); taps++; // 1 tap to open camera/picker in real use
  await page.waitForFunction(() => !document.getElementById('extractBtn').disabled);
  check('photo preview shown', await page.locator('#preview').isVisible());
  await page.tap('#extractBtn'); taps++;
  await page.waitForSelector('#draftList .item', { timeout: 15000 });
  const draftCount = await page.locator('#draftList .item').count();
  check('draft has 10 items', draftCount === 10, 'got ' + draftCount);
  const banner = await page.locator('#mockBanner').innerText().catch(() => '');
  console.log('mock banner:', banner || '(none — vision key configured)');
  await page.screenshot({ path: path.join(DIR, 'shot-mobile-draft.png'), fullPage: false });
  // owner adjusts 3 suggested sell prices, accepts the other 7
  for (const [i, price] of [[0, '225000'], [3, '390000'], [7, '175000']]) {
    const sel = `#draftList input[data-i="${i}"][data-k="sellPrice"]`;
    await page.tap(sel); taps++;
    await page.locator(sel).selectText();
    await page.locator(sel).pressSequentially(price, { delay: DELAY });
    chars += price.length;
  }
  await page.tap('#saveBtn'); taps++;
  const photoMs = Date.now() - t1;
  saved = await page.evaluate(() => JSON.parse(localStorage.getItem('wepos_products') || '[]'));
  check('photo flow saved 10', saved.length === 10, 'got ' + saved.length);
  check('edited sell price kept', saved[0] && saved[0].sellPrice === 225000, JSON.stringify(saved[0]));
  check('suggested sell price kept (item 2)', saved[1] && saved[1].sellPrice === 118000, JSON.stringify(saved[1]));
  const runs = await page.evaluate(() => JSON.parse(localStorage.getItem('wepos_runs') || '[]'));
  console.log(JSON.stringify({ flow: 'photo-10', taps, fieldsEdited: 3, charsTyped: chars, wallMs: photoMs, inAppTimer: runs }));
  await page.screenshot({ path: path.join(DIR, 'shot-mobile-saved.png'), fullPage: true });

  // ============ text-paste parser through UI ============
  await page.fill('#pasteText', 'Trà đá vỉa hè | 40 | gói | 5.000\nBia Sài Gòn lon 330ml 10 thùng 240.000đ');
  await page.tap('#pasteBtn');
  await page.waitForFunction(() => document.querySelectorAll('#draftList .item').length === 2);
  check('paste parser draft 2 items', true);

  check('no page errors', errors.length === 0, errors.join(' | '));
  await browser.close();
  console.log(fails.length ? `\n${fails.length} FAIL: ${fails.join(', ')}` : '\nALL PASS');
  process.exit(fails.length ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });

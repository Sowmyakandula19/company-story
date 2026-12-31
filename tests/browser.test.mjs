import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const root = fileURLToPath(new URL('..', import.meta.url));
const PORT = 8765;
const URL_ = `http://localhost:${PORT}`;
let server, browser;

test.before(async () => {
  server = spawn(process.execPath, ['scripts/serve.mjs'], { cwd: root, env: { ...process.env, PORT } });
  await new Promise((done, fail) => { server.stdout.once('data', done); server.once('exit', () => fail(new Error('server did not start'))); });
  browser = await chromium.launch();
});
test.after(async () => { await browser?.close(); server?.kill(); });

async function open(viewport, data) {
  const page = await browser.newPage({ viewport });
  const errors = [];
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  page.on('pageerror', (e) => errors.push(e.message));
  if (data !== undefined) await page.route('**/data/filings.json', (r) => r.fulfill({ contentType: 'application/json', body: data }));
  await page.goto(URL_);
  return { page, errors };
}
const overflow = (page) => page.evaluate(() => document.documentElement.scrollWidth - innerWidth);

for (const [name, width, height] of [['small phone', 320, 640], ['phone', 390, 844], ['tablet', 768, 1024], ['laptop', 1366, 850]]) {
  test(`${name}: renders without errors or sideways scroll`, async () => {
    const { page, errors } = await open({ width, height });
    await page.waitForSelector('#timeline li');
    await page.locator('#financials summary').click();
    assert.equal(await overflow(page), 0);
    assert.ok(await page.locator('#recommendations li').count() > 0);
    assert.equal(await page.locator('#revenue-chart .col').count(), 9);
    const clipped = await page.$$eval('.chart', (boxes) => boxes.map((b) => b.scrollWidth - b.clientWidth));
    assert.deepEqual(clipped, [0, 0], 'every year is visible without scrolling the chart');
    assert.deepEqual(errors, []);
    await page.close();
  });
}

test('toggle, chart selection and links work', async () => {
  const { page } = await open({ width: 390, height: 844 });
  await page.waitForSelector('#timeline li');
  const bar = page.locator('#revenue-chart .col').nth(7);
  await bar.click();
  assert.match(await page.textContent('#readout'), /₹8.9 lakh.*unit is in question/);
  await page.check('#as-inferred');
  await bar.click();
  assert.match(await page.textContent('#readout'), /₹8.91 crore.*Inferred correction applied/);
  await page.locator('#profit-chart .col').nth(4).focus();
  assert.match(await page.textContent('#readout'), /no accounts/);
  await page.locator('#recommendations a').first().click();
  assert.match(await page.evaluate(() => location.hash), /^#p-/);
  assert.equal(await page.locator(await page.evaluate(() => location.hash)).count(), 1);
  await page.close();
});

for (const [name, body, title] of [
  ['empty file', '', 'No filings to show yet'],
  ['empty list', '{"filings":[]}', 'No filings to show yet'],
  ['broken JSON', '{bad', 'This data cannot be read'],
  ['wrong shape', '[1,2]', 'This data cannot be read'],
]) {
  test(`state: ${name}`, async () => {
    const { page, errors } = await open({ width: 390, height: 800 }, body);
    await page.waitForFunction((t) => document.querySelector('#status-title').textContent === t, title);
    assert.equal(await page.isVisible('#story'), false);
    assert.deepEqual(errors, []);
    await page.close();
  });
}

test('another company: falling sales, long history, markup in names is shown as text', async () => {
  const filings = Array.from({ length: 30 }, (_, i) => ({ id: `A${i}`, form: 'Accounts', filed: `${1991 + i}-10-01`,
    financial_year: `${1990 + i}-${String((91 + i) % 100).padStart(2, '0')}`, unit: 'lakhs', revenue: 500 - i * 10, profit: 5 }));
  const { page, errors } = await open({ width: 360, height: 700 }, JSON.stringify({ company: '<img src=x onerror=alert(1)>', filings }));
  await page.waitForSelector('#timeline li');
  assert.match(await page.textContent('#headline'), /Sales fell from/);
  assert.equal(await page.locator('#story img').count(), 0);
  assert.equal(await overflow(page), 0);
  assert.deepEqual(errors, []);
  await page.close();
});

test('largest allowed input renders in reasonable time', async () => {
  const filings = Array.from({ length: 5000 }, (_, i) => ({ id: `L${i}`, form: 'Loan registered', filed: '2020-05-01', financial_year: null, lender: `Bank ${i}`, amount_inr: 100 }));
  const started = Date.now();
  const { page } = await open({ width: 390, height: 800 }, JSON.stringify({ company: 'Big', filings }));
  await page.waitForSelector('#timeline li');
  assert.ok(Date.now() - started < 8000);
  await page.close();
});

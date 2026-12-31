import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { analyse, summarise, revenueChange, parseDate, fyOfDate } from '../src/data.js';
import { parseSource, InputError, LIMITS } from '../src/validate.js';
import { recommend } from '../src/recommend.js';
import { money } from '../src/format.js';

const source = JSON.parse(await readFile(new URL('../data/filings.json', import.meta.url)));
const model = analyse(source);
const acc = (fy, m = model) => m.accounts.find((a) => a.fy === fy);
const keys = (m) => m.problems.map((p) => p.key).sort();
const has = (m, ...wanted) => wanted.forEach((k) => assert.ok(keys(m).includes(k), `missing ${k} in ${keys(m)}`));
const near = (a, b) => assert.ok(Math.abs(a - b) < 0.01, `${a} != ${b}`);
const run = (...filings) => analyse({ company: 'Test Co', filings });
const accounts = (id, fy, revenue, profit = 1, extra = {}) => ({ id, form: 'Accounts', filed: `${fy + 1}-10-01`,
  financial_year: `${fy}-${String((fy + 1) % 100).padStart(2, '0')}`, unit: 'lakhs', revenue, profit, ...extra });
const event = (id, form, filed, extra = {}) => ({ id, form, filed, financial_year: null, ...extra });

test('dates: both formats, impossible dates rejected', () => {
  assert.equal(parseDate('29/10/2019').date.getTime(), parseDate('2019-10-29').date.getTime());
  for (const bad of ['2019-02-30', '0002-01-01', 'soon', null, 5]) assert.equal(parseDate(bad), null);
  assert.equal(fyOfDate(parseDate('2019-03-31').date), 2018);
  assert.equal(fyOfDate(parseDate('2019-04-01').date), 2019);
});

test('supplied data: exactly the expected problems', () => {
  assert.deepEqual(keys(model), ['dates', 'dup-S1081', 'gap-accounts', 'gap-returns', 'gapfiled-2019',
    'loan-S1190', 'revised-2021', 'unit-2023', 'units']);
});

test('supplied data: units converted, filed values kept', () => {
  near(acc(2016).revenue, 1840000); near(acc(2016).profit, -310000);
  near(acc(2022).revenue, 63800000);
  assert.deepEqual(acc(2022).reported, { revenue: 6.38, profit: 0.54, unit: 'crores' });
});

test('supplied data: the unit error is suggested, never applied', () => {
  const a = acc(2023);
  near(a.revenue, 891000);
  near(a.suggestion.revenue, 89100000); near(a.suggestion.profit, 7700000);
  assert.equal(a.suggestion.unit, 'crores'); assert.equal(a.suggestion.confidence, 'High');
  assert.equal(revenueChange(model, 2023).withheld, true);
  assert.equal(revenueChange(model, 2024).withheld, true);
});

test('supplied data: revision, duplicate, gap, loan, directors, summary', () => {
  near(acc(2021).revenue, 41290000); near(acc(2021).profit, 2980000);
  assert.deepEqual(acc(2021).history.map((h) => h.id), ['S1166', 'S1171']);
  assert.equal(model.years.length, 9);
  assert.equal(acc(2020), undefined);
  assert.equal(revenueChange(model, 2021).gap, 2);
  assert.deepEqual(model.loans.map((l) => [l.id, l.status]), [['S1102', 'Unclear']]);
  assert.deepEqual(model.directors, ['Meera Joshi', 'Farah Khan']);
  const s = summarise(model);
  assert.equal(s.trend, 'up');
  assert.deepEqual(s.lossYears.map((a) => a.fy), [2016, 2019]);
  near(s.margin, 102.3 / 1124.6);
});

test('input is not modified', () => {
  const copy = structuredClone(source);
  analyse(copy);
  assert.deepEqual(copy, source);
});

test('headline trend can be up, down or flat', () => {
  for (const [next, want] of [[200, 'up'], [50, 'down'], [100, 'flat']]) {
    assert.equal(summarise(run(accounts('S1', 2020, 100), accounts('S2', 2021, next))).trend, want);
  }
});

test('latest year stays the latest even when incomplete', () => {
  const s = summarise(run(accounts('S1', 2020, 100), accounts('S2', 2021, 100, null)));
  assert.equal(s.latest.fy, 2021);
  assert.equal(s.margin, null);
});

test('conflicting reference: neither figure is chosen', () => {
  const m = run(accounts('S1', 2020, 100), accounts('S1', 2020, 900));
  assert.equal(acc(2020, m).revenue, null);
  assert.equal(acc(2020, m).history.length, 2);
  has(m, 'clash-S1');
  assert.ok(!keys(m).includes('revised-2020'));
});

test('same figures under two references is a repeat, not a revision', () => {
  const m = run(accounts('S1', 2020, 100), accounts('S2', 2020, 100));
  has(m, 'repeat-2020');
  assert.ok(!keys(m).includes('revised-2020'));
});

test('revisions: latest wins; same-day disagreement is left out', () => {
  const m = run(accounts('S1', 2020, 100, 1, { note: 'Revised' }), accounts('S2', 2020, 90, 1, { filed: '2021-12-01' }));
  assert.equal(acc(2020, m).id, 'S2');
  assert.equal(m.problems.find((p) => p.key === 'revised-2020').level, 'serious');
  assert.equal(acc(2020, run(accounts('S1', 2020, 100), accounts('S2', 2020, 90))).revenue, null);
});

test('triple duplicates and possible twins get unique keys', () => {
  const loan = { lender: 'B', amount_inr: 5 };
  const m = run(accounts('S1', 2020, 1), accounts('S1', 2020, 1), accounts('S1', 2020, 1),
    event('S2', 'Loan registered', '2020-05-01', loan), event('S3', 'Loan registered', '2020-05-01', loan));
  has(m, 'dup-S1', 'twin-S2');
  assert.equal(new Set(keys(m)).size, m.problems.length);
});

test('unit suggestions: ends of the series, two in a row, both directions', () => {
  const flagged = (...rows) => run(...rows.map(([fy, rev, unit = 'lakhs']) => accounts(`S${fy}`, fy, rev, 1, { unit })))
    .accounts.filter((a) => a.suggestion).map((a) => [a.fy, a.suggestion.unit]);
  assert.deepEqual(flagged([2020, 500], [2021, 600], [2022, 7]), [[2022, 'crores']]);
  assert.deepEqual(flagged([2020, 500], [2021, 6], [2022, 7], [2023, 800]), [[2021, 'crores'], [2022, 'crores']]);
  assert.deepEqual(flagged([2020, 500], [2021, 600, 'crores'], [2022, 700]), [[2021, 'lakhs']]);
  assert.deepEqual(flagged([2020, 100], [2021, 400], [2022, 900]), []);
  assert.deepEqual(flagged([2020, 500], [2021, 6]), [], 'two years are not enough to judge');
});

test('loans: incomplete records never match; part payments reduce the balance', () => {
  const blank = run(event('S1', 'Loan registered', '2020-01-01'), event('S2', 'Loan repaid', '2021-01-01'));
  has(blank, 'loan-S2', 'fields');
  const part = run(event('S1', 'Loan registered', '2020-01-01', { lender: 'Some Bank', amount_inr: 100 }),
    event('S2', 'Loan repaid', '2021-01-01', { lender: ' some  bank ', amount_inr: 40 }));
  assert.equal(part.loans[0].owed, 60); assert.equal(part.loans[0].status, 'Part repaid');
  has(run(event('S1', 'Loan repaid', '2021-01-01', { lender: 'X', amount_inr: 1 })), 'loan-S1');
});

test('directors: bad names rejected, mismatches flagged', () => {
  const m = run(event('S1', 'Incorporation', '2020-05-01', { capital_inr: 1, directors: [null, 5, 'A', 'a '] }),
    event('S2', 'Director left', '2020-06-01', { name: 'Nobody' }));
  assert.equal(m.directors.length, 1);
  has(m, 'fields', 'director-S1', 'director-S2');
});

test('coverage: missing returns are reported even when there are none; wording is careful', () => {
  const m = run(accounts('S1', 2020, 1), accounts('S2', 2023, 1));
  has(m, 'gap-accounts', 'gap-returns');
  assert.match(m.problems.find((p) => p.key === 'gap-accounts').found, /does not show that they were never filed/);
  has(run(event('S1', 'Incorporation', '2020-05-01', { capital_inr: 1, directors: ['A'] })), 'no-accounts');
});

test('bad values are reported and excluded', () => {
  const m = run(accounts('S1', 2020, -5), accounts('S2', 2021, 1e308), accounts('S3', 2022, 1, 1, { unit: 'toString' }),
    accounts('S4', 2023, '100'), { id: 'S5', form: 'Annual return', filed: '2024-10-01', financial_year: 'banana' },
    { id: 'S6', form: 'Annual return', filed: '2024-10-01', financial_year: '2023-24', shareholders: -3 }, null, [], 7);
  assert.deepEqual(m.accounts.map((a) => a.revenue), [null, null, null, null]);
  has(m, 'fields', 'skipped');
  assert.equal(m.info.shareholders, null);
  assert.equal(money(acc(2021, m).revenue), 'not available');
});

test('losses and negative profit are valid', () => {
  near(acc(2020, run(accounts('S1', 2020, 10, -50))).profit, -5000000);
});

test('empty and invalid input give typed errors', () => {
  const kind = (fn, want) => assert.throws(fn, (e) => e instanceof InputError && e.kind === want);
  kind(() => parseSource(''), 'empty');
  kind(() => parseSource('{bad'), 'invalid');
  kind(() => parseSource(' '.repeat(LIMITS.bytes) + '{}'), 'invalid');
  kind(() => analyse({ filings: [] }), 'empty');
  for (const bad of [null, {}, [], 'x', { filings: {} }]) kind(() => analyse(bad), 'invalid');
  kind(() => analyse({ filings: [{}] }), 'invalid');
});

test('very large input is bounded and fast', () => {
  const many = (n) => Array.from({ length: n }, (_, i) => event(`S${i}`, i % 2 ? 'Loan repaid' : 'Loan registered', '2020-05-01', { lender: `B${i % 50}`, amount_inr: 10 }));
  assert.throws(() => run(...many(LIMITS.filings + 1)), /limit/);
  const t = performance.now();
  run(...many(LIMITS.filings));
  assert.ok(performance.now() - t < 2000, 'took too long');
  assert.throws(() => run(accounts('S1', 1900, 1), accounts('S2', 2090, 1)), /span/);
});

test('recommendations follow the data', () => {
  const titles = recommend(model).map((r) => r.title).join(' | ');
  assert.match(titles, /unit against the signed 2023-24/);
  assert.match(titles, /Sample Bank/);
  assert.equal(recommend(model)[0].priority, 'Do first');
  assert.doesNotMatch(titles, /No action needed/);
  const fell = recommend(run(accounts('S1', 2020, 100), accounts('S2', 2021, 80, -5))).map((r) => r.title);
  assert.ok(fell.includes('Find out why sales fell') && fell.includes('Review what drove the loss in the latest year'));
});

test('money is formatted the Indian way', () => {
  assert.equal(money(112460000), '₹11.25 crore');
  assert.equal(money(-310000), '−₹3.1 lakh');
  assert.equal(money(null), 'not available');
});

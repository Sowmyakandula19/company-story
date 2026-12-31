// Pure data processing: reconcile filings, detect problems, build the year-by-year model.
// Nothing here touches the DOM, and the input object is never modified.
// Reported figures are never overwritten: an inferred value lives beside them in `suggestion`.
import { money, date } from './format.js';
import { UNIT_RUPEES, LIMITS, InputError, checkShape, readFiling, fyOfDate, fyLabel } from './validate.js';

export { UNIT_RUPEES, parseDate, fyOfDate, fyLabel, fyStart } from './validate.js';

const KNOWN_FORMS = ['Incorporation', 'Accounts', 'Annual return', 'Share allotment',
  'Loan registered', 'Loan repaid', 'Director left', 'Director joined'];
const norm = (s) => s.trim().replace(/\s+/g, ' ').toLowerCase();
const listYears = (years) => (years.length > 6
  ? `${years.length} years from ${fyLabel(years[0])} to ${fyLabel(years.at(-1))}` : years.map(fyLabel).join(', '));
const few = (items) => `${items.slice(0, 12).join('; ')}${items.length > 12 ? `; and ${items.length - 12} more` : ''}`;
const idNumber = (id) => Number(id.replace(/\D/g, ''));

/** Stable text for a filing's content, ignoring how its date was written and, optionally, its id. */
function fingerprint(r, withId = true) {
  const keys = Object.keys(r.raw).filter((k) => withId || k !== 'id').sort();
  return JSON.stringify(keys.map((k) => [k, k === 'filed' ? r.filed.getTime() : r.raw[k]]));
}

function group(items, keyOf) {
  const out = new Map();
  for (const item of items) {
    const key = keyOf(item);
    if (!out.has(key)) out.set(key, []);
    out.get(key).push(item);
  }
  return out;
}

export function analyse(source) {
  checkShape(source);
  const problems = [];
  const keys = new Set();
  const flag = (p) => {
    let key = p.key;
    for (let n = 2; keys.has(key); n++) key = `${p.key}-${n}`;
    keys.add(key);
    problems.push({ years: [], ids: [], level: 'warning', basis: 'data', ...p, key });
    return key;
  };

  // 1. Validate.
  const skipped = [], invalid = [];
  let records = [];
  source.filings.forEach((raw, i) => {
    const { record, issues } = readFiling(raw, i);
    if (record) { records.push(record); invalid.push(...issues); } else skipped.push(...issues);
  });
  if (!records.length) throw new InputError(`None of the ${source.filings.length} filings could be read. ${few(skipped)}.`);
  if (skipped.length) flag({ key: 'skipped', title: `${skipped.length} filing${skipped.length > 1 ? 's' : ''} could not be read`,
    found: `${few(skipped)}.`, did: 'Left them out of every total and chart.', check: 'Correct these entries at the source.' });
  if (invalid.length) flag({ key: 'fields', title: 'Some fields are missing or invalid', found: `${few(invalid)}.`,
    did: 'Left those values blank and excluded them from calculations.', check: 'Correct these values at the source.' });

  // 2. Exact duplicates: same reference and same content.
  records = [...group(records, fingerprint).values()].map((copies) => {
    const [first] = copies;
    if (copies.length > 1) flag({ key: `dup-${first.id}`, level: 'note', ids: [first.id], years: [first.fy ?? fyOfDate(first.filed)],
      title: `Filing ${first.id} appears ${copies.length === 2 ? 'twice' : `${copies.length} times`}`,
      found: `Identical ${first.form.toLowerCase()} entries${new Set(copies.map((c) => c.dateStyle)).size > 1 ? ', with the date written in different ways' : ''}.`,
      did: 'Counted it once.', check: 'No action needed unless they were meant to differ.' });
    return first;
  });

  // 3. Same reference, different content.
  for (const [id, clash] of group(records, (r) => r.id)) {
    if (clash.length < 2) continue;
    const accounts = group(clash.filter((r) => r.form === 'Accounts'), (r) => r.fy);
    let unusable = false;
    for (const same of accounts.values()) {
      if (same.length > 1) { same.forEach((r) => { r.conflict = true; }); unusable = true; }
    }
    flag({ key: `clash-${id}`, level: 'serious', ids: [id], years: [...new Set(clash.map((r) => r.fy ?? fyOfDate(r.filed)))],
      title: `Reference ${id} is used by different filings`, found: `${clash.length} entries share this reference but their contents differ.`,
      did: unusable ? 'Did not choose between the conflicting accounts. That year’s figures are left out.' : 'Kept each entry.',
      check: `Confirm which entry under ${id} is correct.` });
  }

  // 4. Same content under different references.
  for (const same of group(records, (r) => fingerprint(r, false)).values()) {
    if (same.length < 2 || same[0].form === 'Accounts') continue;
    flag({ key: `twin-${same[0].id}`, ids: same.map((r) => r.id), years: [same[0].fy ?? fyOfDate(same[0].filed)],
      title: 'Possible duplicate under different references', found: `${same.map((r) => r.id).join(' and ')} have identical contents.`,
      did: 'Kept both, because they could be separate events.', check: 'Confirm whether this happened once or more than once.' });
  }

  const styles = new Set(records.map((r) => r.dateStyle));
  if (styles.size > 1) flag({ key: 'dates', level: 'note', title: 'Dates are written in two formats',
    found: `Both ${[...styles].join(' and ')} are used.`, did: 'Read slash dates as day/month/year.', check: 'No action needed.' });
  const unknown = records.filter((r) => !KNOWN_FORMS.includes(r.form));
  if (unknown.length) flag({ key: 'forms', title: 'Unfamiliar filing types', ids: unknown.slice(0, 12).map((r) => r.id),
    found: few(unknown.map((r) => `${r.id}: ${r.form}`)), did: 'Listed them without interpreting them.', check: 'Ask what these forms mean.' });

  const accounts = reconcileAccounts(records, flag);
  suggestUnits(accounts, flag);
  const span = checkCoverage(records, accounts, flag);
  const loans = matchLoans(records, flag);
  const directors = checkDirectors(records, flag);
  const years = buildYears(records, accounts, problems, span);

  const order = { serious: 0, warning: 1, note: 2 };
  problems.sort((a, b) => order[a.level] - order[b.level]);
  const byDate = [...records].sort((a, b) => a.filed - b.filed);
  const incorporation = byDate.find((r) => r.form === 'Incorporation');
  const holders = records.filter((r) => r.form === 'Annual return' && r.data.shareholders !== null).sort((a, b) => a.fy - b.fy).at(-1);
  return {
    company: typeof source.company === 'string' && source.company.trim() ? source.company.trim() : 'Unnamed company',
    note: typeof source.note === 'string' ? source.note : '',
    years, problems, accounts, loans, directors, filingCount: source.filings.length, usedCount: records.length,
    info: {
      incorporated: incorporation ? { date: incorporation.filed, id: incorporation.id, capital: incorporation.data.capital_inr } : null,
      shareholders: holders ? { value: holders.data.shareholders, fy: holders.fy, id: holders.id } : null,
      firstFiled: byDate[0].filed, lastFiled: byDate.at(-1).filed,
    },
  };
}

/** One entry per financial year. The latest filing applies; earlier ones are kept as history. */
function reconcileAccounts(records, flag) {
  const out = [];
  const years = group(records.filter((r) => r.form === 'Accounts'), (r) => r.fy);
  for (const [fy, list] of [...years].sort((a, b) => a[0] - b[0])) {
    list.sort((a, b) => a.filed - b.filed || idNumber(a.id) - idNumber(b.id));
    const history = list.map((r) => ({ id: r.id, filed: r.filed, note: typeof r.raw.note === 'string' ? r.raw.note : null,
      unit: r.data.unit, reported: { revenue: r.raw.revenue ?? null, profit: r.raw.profit ?? null, unit: r.raw.unit ?? null },
      revenue: r.data.revenue, profit: r.data.profit }));
    const used = history.at(-1);
    const differs = (h) => h.revenue !== used.revenue || h.profit !== used.profit;
    const tie = history.some((h) => h !== used && h.filed.getTime() === used.filed.getTime() && differs(h));
    const clash = list.some((r) => r.conflict);
    const entry = { ...used, fy, history, conflict: clash || tie, suggestion: null };
    if (entry.conflict) { entry.revenue = null; entry.profit = null; }
    const ids = history.map((h) => h.id);
    if (tie && !clash) flag({ key: `tie-${fy}`, level: 'serious', years: [fy], ids,
      title: `${fyLabel(fy)} has different accounts filed on the same day`, found: `${ids.join(', ')} disagree, and no date tells them apart.`,
      did: 'Left that year’s figures out.', check: 'Confirm which set is final.' });
    else if (!clash && history.length > 1) {
      if (history.some(differs)) {
        const earlier = history.filter(differs).at(-1);
        const change = (label, a, b) => (a === b ? '' : ` ${label}: ${money(a)} became ${money(b)}.`);
        const markedEarlier = history.slice(0, -1).some((h) => /revis/i.test(h.note ?? '')) && !/revis/i.test(used.note ?? '');
        flag({ key: `revised-${fy}`, level: markedEarlier ? 'serious' : 'warning', years: [fy], ids,
          title: `${fyLabel(fy)} accounts were filed more than once with different figures`,
          found: `${earlier.id} (${date(earlier.filed)}) was followed by ${used.id} (${date(used.filed)})${used.note ? `, marked “${used.note}”` : ''}.${change('Revenue', earlier.revenue, used.revenue)}${change('Profit', earlier.profit, used.profit)}${markedEarlier ? ' An earlier filing, not this one, is marked as revised.' : ''}`,
          did: 'Used the latest filing and kept the earlier figures in the timeline.', check: `Ask why the ${fyLabel(fy)} figures changed.` });
      } else {
        flag({ key: `repeat-${fy}`, level: 'note', years: [fy], ids, title: `${fyLabel(fy)} accounts were filed more than once`,
          found: `${ids.join(' and ')} report the same figures.`, did: 'Counted the year once.', check: 'No action needed.' });
      }
    }
    if (!entry.conflict && entry.revenue !== null && entry.profit !== null && entry.profit > entry.revenue) flag({
      key: `margin-${fy}`, years: [fy], ids: [entry.id], title: `${fyLabel(fy)} profit is larger than revenue`,
      found: `Profit ${money(entry.profit)} on revenue of ${money(entry.revenue)}.`, did: 'Showed both as reported.',
      check: 'Check for other income or a typing error.' });
    out.push(entry);
  }
  const units = new Set(out.map((a) => a.unit).filter(Boolean));
  if (units.size > 1) flag({ key: 'units', level: 'note', title: 'Money is reported in different units',
    found: `Accounts use ${[...units].join(', ')}.`, did: 'Converted to rupees for comparison (1 lakh = 1,00,000; 1 crore = 100 lakh). Filed values are shown with each filing.',
    check: 'No action needed.' });
  return out;
}

/**
 * Looks for a year that is far out of line with nearby years and fits them under another unit.
 * It only suggests; reported figures stay as they are.
 */
function suggestUnits(accounts, flag) {
  const series = accounts.filter((a) => a.revenue > 0);
  if (series.length < 3) return;
  const logs = series.map((a) => Math.log10(a.revenue));
  series.forEach((acc, i) => {
    // Up to four nearest years, so two wrong years in a row do not hide each other.
    const near = [];
    for (let d = 1; near.length < 4 && d < series.length; d++) {
      if (i - d >= 0) near.push(logs[i - d]);
      if (i + d < series.length && near.length < 4) near.push(logs[i + d]);
    }
    near.sort((a, b) => a - b);
    const mid = near.length >> 1;
    const typical = near.length % 2 ? near[mid] : (near[mid - 1] + near[mid]) / 2;
    if (Math.abs(logs[i] - typical) < 1.3) return; // within about 20 times: leave it alone
    const fit = Object.keys(UNIT_RUPEES).filter((u) => u !== acc.unit)
      .map((unit) => ({ unit, factor: UNIT_RUPEES[unit] / UNIT_RUPEES[acc.unit] }))
      .map((c) => ({ ...c, off: Math.abs(logs[i] + Math.log10(c.factor) - typical) }))
      .sort((a, b) => a.off - b.off)[0];
    if (!fit || fit.off > 0.5) return;
    const revenue = acc.revenue * fit.factor;
    const prev = series[i - 1], next = series[i + 1];
    const between = prev && next && revenue >= Math.min(prev.revenue, next.revenue) && revenue <= Math.max(prev.revenue, next.revenue);
    const confidence = between ? 'High' : prev && next ? 'Medium' : 'Low';
    const nearby = [prev, next].filter(Boolean).map((a) => `${money(a.revenue)} in ${fyLabel(a.fy)}`).join(' and ');
    const reason = `Read as ${fit.unit}, revenue fits the nearby years (${nearby}); as filed it is far out of line.`;
    acc.suggestion = { unit: fit.unit, revenue, profit: acc.profit === null ? null : acc.profit * fit.factor, confidence, reason };
    flag({ key: `unit-${acc.fy}`, level: 'serious', basis: 'inferred', years: [acc.fy], ids: [acc.id],
      title: `${fyLabel(acc.fy)} may be labelled with the wrong unit`,
      found: `Filed as revenue of ${acc.reported.revenue} ${acc.unit} (${money(acc.revenue)}). Nearby: ${nearby}.`,
      did: `Kept the reported figure. Suggested reading: ${acc.reported.revenue} ${fit.unit} (${money(revenue)}), profit converted the same way. Confidence: ${confidence}. ${reason}`,
      check: `Confirm the unit against the signed ${fyLabel(acc.fy)} accounts.` });
  });
}

/** Which years have no accounts or annual return in this file. Absence here is not proof of non-filing. */
function checkCoverage(records, accounts, flag) {
  const returns = new Set(records.filter((r) => r.form === 'Annual return').map((r) => r.fy));
  const covered = [...accounts.map((a) => a.fy), ...returns];
  const born = records.filter((r) => r.form === 'Incorporation').map((r) => fyOfDate(r.filed));
  const eventYears = records.map((r) => r.fy ?? fyOfDate(r.filed));
  const from = eventYears.reduce((a, b) => Math.min(a, b)), to = eventYears.reduce((a, b) => Math.max(a, b));
  if (to - from + 1 > LIMITS.years) throw new InputError(
    `The filings span ${to - from + 1} years (${fyLabel(from)} to ${fyLabel(to)}); the limit is ${LIMITS.years}. Check for mistyped years.`);
  if (!covered.length) {
    flag({ key: 'no-accounts', level: 'serious', basis: 'missing', title: 'No accounts or annual returns in this file',
      found: 'Only other kinds of filing are listed.', did: 'Showed what is there. No financial figures are available.',
      check: 'Obtain the accounts and annual returns.' });
    return { from, to };
  }
  const start = Math.min(...covered, ...born), end = Math.max(...covered);
  const span = Array.from({ length: end - start + 1 }, (_, i) => start + i);
  const gap = (key, level, noun, have) => {
    const years = span.filter((y) => !have.has(y));
    if (years.length) flag({ key, level, basis: 'missing', years,
      title: `No ${noun} in this file for ${years.length > 3 ? `${years.length} of ${span.length} years` : listYears(years)}`,
      found: `Not listed for ${listYears(years)}. This does not show that they were never filed.`,
      did: 'Left the gap visible. Nothing is estimated.', check: `Check the public register or ask the company for the ${noun}.` });
  };
  gap('gap-accounts', 'serious', 'accounts', new Set(accounts.map((a) => a.fy)));
  gap('gap-returns', 'warning', 'annual return', returns);

  for (const r of records) {
    if ((r.form === 'Accounts' || r.form === 'Annual return') && r.filed < Date.UTC(r.fy + 1, 2, 31)) flag({
      key: `early-${r.id}`, years: [r.fy], ids: [r.id], title: `${r.id} is dated before its financial year ended`,
      found: `${r.form} for ${fyLabel(r.fy)} dated ${date(r.filed)}.`, did: 'Kept it as filed.', check: 'Check the date and year.' });
  }
  for (const a of accounts) {
    if (a.history[0].filed > Date.UTC(a.fy + 1, 11, 31)) flag({ key: `gapfiled-${a.fy}`, level: 'note', years: [a.fy], ids: [a.history[0].id],
      title: `${fyLabel(a.fy)} accounts are dated more than 9 months after year end`,
      found: `First filing on this list is dated ${date(a.history[0].filed)}. This is an observation, not a finding that a deadline was missed.`,
      did: 'Placed the figures in the year they describe.', check: 'Compare with the deadline that applied that year.' });
  }
  return { from, to };
}

/** Matches repayments to earlier loans from the same lender. Exact amounts first, then part payments. */
function matchLoans(records, flag) {
  const usable = (r) => r.data.lender !== null && r.data.amount_inr !== null;
  const byDate = (a, b) => a.filed - b.filed || idNumber(a.id) - idNumber(b.id);
  const loans = records.filter((r) => r.form === 'Loan registered' && usable(r)).sort(byDate).map((r) => ({
    id: r.id, date: r.filed, lender: r.data.lender, amount: r.data.amount_inr, owed: r.data.amount_inr, repaidBy: [], unclear: false }));
  const byLender = group(loans, (l) => norm(l.lender));
  const exact = group(loans, (l) => `${norm(l.lender)}|${l.amount}`);
  const byRef = [...records].sort((a, b) => idNumber(a.id) - idNumber(b.id));
  const refAt = new Map(byRef.map((r, i) => [r, i]));

  for (const paid of records.filter((r) => r.form === 'Loan repaid').sort(byDate)) {
    const years = [fyOfDate(paid.filed)];
    if (!usable(paid)) {
      paid.problem = flag({ key: `loan-${paid.id}`, level: 'serious', years, ids: [paid.id], title: 'A repayment cannot be matched',
        found: `${paid.id} has no valid lender or amount.`, did: 'Did not apply it to any loan.', check: 'Get the lender and amount.' });
      continue;
    }
    const amount = paid.data.amount_inr;
    const open = (l) => l.owed > 0 && l.date <= paid.filed;
    const full = (exact.get(`${norm(paid.data.lender)}|${amount}`) ?? []).find((l) => open(l) && l.owed === amount);
    const loan = full ?? (byLender.get(norm(paid.data.lender)) ?? []).find((l) => open(l) && l.owed >= amount);
    if (loan) {
      loan.owed -= amount;
      loan.repaidBy.push(paid.id);
      if (loan.owed > 0) flag({ key: `part-${paid.id}`, level: 'note', basis: 'inferred', years, ids: [loan.id, paid.id], title: 'Part repayment recorded',
        found: `${money(amount)} paid to ${paid.data.lender} against ${money(loan.amount)}.`, did: `Applied it to ${loan.id}, the oldest open loan that could take it.`,
        check: 'Confirm the balance with the lender.' });
      continue;
    }
    const later = (exact.get(`${norm(paid.data.lender)}|${amount}`) ?? []).find((l) => l.date > paid.filed && l.owed > 0);
    if (later) later.unclear = true;
    const i = refAt.get(paid), before = byRef[i - 1], after = byRef[i + 1];
    const clue = before && after && paid.filed < before.filed
      ? ` Its reference number sits between filings dated ${date(before.filed)} and ${date(after.filed)}, so the date may be a typing error.` : '';
    paid.problem = flag({ key: `loan-${paid.id}`, level: 'serious', years: later ? [...years, fyOfDate(later.date)] : years,
      ids: [paid.id, ...(later ? [later.id] : [])],
      title: later ? 'A loan is shown as repaid before it was taken' : 'A repayment has no matching loan',
      found: `Repayment of ${money(amount)} to ${paid.data.lender} is dated ${date(paid.filed)}${later ? `, but the matching loan was registered on ${date(later.date)}` : ''}.${clue}`,
      did: 'Kept the date as filed and did not treat any loan as closed.',
      check: `Ask ${paid.data.lender} for written confirmation of the loan balance.` });
  }
  return loans.map((l) => ({ ...l, status: l.unclear ? 'Unclear' : l.owed === 0 ? 'Repaid' : l.owed < l.amount ? 'Part repaid' : 'No repayment in this file' }));
}

function checkDirectors(records, flag) {
  const board = new Map();
  const events = records.filter((r) => r.form === 'Incorporation' || r.form === 'Director joined' || r.form === 'Director left')
    .sort((a, b) => a.filed - b.filed || idNumber(a.id) - idNumber(b.id));
  const hasStart = events.some((r) => r.form === 'Incorporation' && r.data.directors.length);
  const wrong = (r, found) => flag({ key: `director-${r.id}`, years: [fyOfDate(r.filed)], ids: [r.id],
    title: 'Director records do not match', found, did: 'Showed the filing as it is.', check: 'Check the register of directors.' });
  for (const r of events) {
    if (r.form === 'Incorporation') {
      for (const name of r.data.directors) {
        if (board.has(norm(name))) wrong(r, `${r.id} lists ${name} more than once.`);
        board.set(norm(name), name);
      }
    } else if (r.data.name !== null) {
      const key = norm(r.data.name);
      if (r.form === 'Director joined') {
        if (board.has(key)) wrong(r, `${r.id}: ${r.data.name} joined but was already listed.`);
        board.set(key, r.data.name);
      } else if (!board.delete(key)) {
        wrong(r, `${r.id}: ${r.data.name} left but was not listed${hasStart ? '' : '; the file has no starting list of directors'}.`);
      } else if (!board.size) {
        wrong(r, `${r.id}: after this filing no director is listed.`);
      }
    }
  }
  return [...board.values()];
}

function buildYears(records, accounts, problems, { from, to }) {
  const byFy = group(records, (r) => r.fy ?? fyOfDate(r.filed));
  const accountsByFy = new Map(accounts.map((a) => [a.fy, a]));
  const problemsByFy = new Map();
  for (const p of problems) for (const y of new Set(p.years)) {
    if (!problemsByFy.has(y)) problemsByFy.set(y, []);
    problemsByFy.get(y).push(p);
  }
  let shareholders = null;
  return Array.from({ length: to - from + 1 }, (_, i) => from + i).map((fy) => {
    const mine = (byFy.get(fy) ?? []).sort((a, b) => a.filed - b.filed);
    const events = mine.filter((r) => r.form !== 'Accounts').map((r) => {
      const e = { id: r.id, form: r.form, date: r.filed, problem: r.problem ?? null, text: describe(r, shareholders) };
      if (r.form === 'Annual return' && r.data.shareholders !== null) shareholders = r.data.shareholders;
      return e;
    });
    return { fy, label: fyLabel(fy), accounts: accountsByFy.get(fy) ?? null, events, problems: problemsByFy.get(fy) ?? [] };
  });
}

/** One plain sentence for a non-accounts filing. */
function describe(r, previousShareholders) {
  const x = r.data;
  const rupees = (v) => (v === null ? 'an amount not given' : money(v));
  switch (r.form) {
    case 'Incorporation': return `Company set up with capital of ${rupees(x.capital_inr)}. Directors: ${x.directors.join(' and ') || 'not listed'}.`;
    case 'Annual return': {
      if (x.shareholders === null) return 'Annual return filed; shareholder count not given.';
      const changed = previousShareholders !== null && previousShareholders !== x.shareholders;
      const was = changed ? `, ${x.shareholders > previousShareholders ? 'up' : 'down'} from ${previousShareholders} at the last return on file` : '';
      return `Annual return: ${x.shareholders} shareholders${was}.`;
    }
    case 'Share allotment': return `Issued ${x.shares === null ? 'an unstated number of' : x.shares.toLocaleString('en-IN')} new shares and raised ${rupees(x.raised_inr)}.`;
    case 'Loan registered': return `Borrowed ${rupees(x.amount_inr)} from ${x.lender ?? 'an unnamed lender'}.`;
    case 'Loan repaid': return `Repayment of ${rupees(x.amount_inr)} to ${x.lender ?? 'an unnamed lender'} recorded.`;
    case 'Director left': return `${x.name ?? 'An unnamed director'} left the board.`;
    case 'Director joined': return `${x.name ?? 'An unnamed director'} joined the board.`;
    default: return `${r.form} filed.`;
  }
}

export const direction = (now, before) => (now > before ? 'up' : now < before ? 'down' : 'flat');

/**
 * Headline numbers. Years with a suspected unit error are not used for the trend,
 * and `latest` is always the latest year on file, even if incomplete.
 */
export function summarise(model) {
  const usable = model.accounts.filter((a) => a.revenue !== null && !a.suggestion);
  const latest = model.accounts.at(-1);
  if (!latest) return null;
  const first = usable[0] ?? null, last = usable.at(-1) ?? null;
  const profits = model.accounts.filter((a) => a.profit !== null && !a.suggestion);
  return { latest, first, last,
    trend: first && last && first !== last ? direction(last.revenue, first.revenue) : null,
    margin: latest.revenue > 0 && latest.profit !== null && !latest.suggestion ? latest.profit / latest.revenue : null,
    profitYears: profits.filter((a) => a.profit > 0).length,
    lossYears: profits.filter((a) => a.profit < 0),
    knownYears: profits.length };
}

/** Change from the previous accounts on file; `gap` is how many years apart they are. */
export function revenueChange(model, fy) {
  const i = model.accounts.findIndex((a) => a.fy === fy);
  const now = model.accounts[i], before = model.accounts[i - 1];
  if (!before || !(before.revenue > 0) || now.revenue === null) return null;
  const gap = fy - before.fy;
  if (now.suggestion || before.suggestion) return { withheld: true, because: (now.suggestion ? now : before).fy, from: before.fy, gap };
  return { withheld: false, ratio: now.revenue / before.revenue - 1, direction: direction(now.revenue, before.revenue), from: before.fy, gap };
}

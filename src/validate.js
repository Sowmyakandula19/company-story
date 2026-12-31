// Input checking. Nothing here guesses: a bad value is reported and left out of calculations.

export const UNIT_RUPEES = { rupees: 1, lakhs: 1e5, crores: 1e7 };
export const LIMITS = { bytes: 2 * 1024 * 1024, filings: 5000, years: 60, rupees: 1e13, minYear: 1900, maxYear: 2100 };

/** kind: 'empty' (nothing to show) or 'invalid' (cannot be read). */
export class InputError extends Error {
  constructor(message, kind = 'invalid') { super(message); this.name = 'InputError'; this.kind = kind; }
}

/** Accepts YYYY-MM-DD or DD/MM/YYYY. Returns { date, style } or null. */
export function parseDate(text) {
  if (typeof text !== 'string') return null;
  let y, m, d, style, hit;
  if ((hit = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text))) [, y, m, d] = hit, style = 'YYYY-MM-DD';
  else if ((hit = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(text))) [, d, m, y] = hit, style = 'DD/MM/YYYY';
  else return null;
  if (+y < LIMITS.minYear || +y > LIMITS.maxYear) return null;
  const out = new Date(Date.UTC(+y, +m - 1, +d));
  const real = out.getUTCMonth() === +m - 1 && out.getUTCDate() === +d;
  return real ? { date: out, style } : null;
}

/** Indian financial year (April to March), named by its starting calendar year. */
export const fyOfDate = (d) => (d.getUTCMonth() >= 3 ? d.getUTCFullYear() : d.getUTCFullYear() - 1);
export const fyLabel = (start) => `${start}-${String((start + 1) % 100).padStart(2, '0')}`;
export function fyStart(label) {
  const hit = typeof label === 'string' && /^(\d{4})-(\d{2})$/.exec(label);
  if (!hit || (+hit[1] + 1) % 100 !== +hit[2]) return null;
  return +hit[1] >= LIMITS.minYear && +hit[1] <= LIMITS.maxYear ? +hit[1] : null;
}

const text = (v) => (typeof v === 'string' && v.trim() && v.length <= 200 ? v.trim() : null);
const amount = (v, min) => (typeof v === 'number' && Number.isFinite(v) && v >= min && v <= LIMITS.rupees ? v : null);
const count = (v) => (Number.isSafeInteger(v) && v >= 0 ? v : null);

export function parseSource(json) {
  if (!json.trim()) throw new InputError('The data file is empty.', 'empty');
  if (json.length > LIMITS.bytes) throw new InputError('The data file is larger than the 2 MB limit.');
  try {
    return JSON.parse(json);
  } catch (e) {
    throw new InputError(`The data file is not valid JSON. ${e.message}`);
  }
}

export function checkShape(source) {
  if (!source || typeof source !== 'object' || !Array.isArray(source.filings)) {
    throw new InputError('The data file must be an object with a "filings" list.');
  }
  if (!source.filings.length) throw new InputError('The "filings" list has no entries.', 'empty');
  if (source.filings.length > LIMITS.filings) {
    throw new InputError(`The file has ${source.filings.length} filings. The limit is ${LIMITS.filings}.`);
  }
}

/**
 * One raw filing to { record, issues }. record is null if it cannot be placed at all.
 * record.data holds only checked values; record.raw is the untouched input.
 */
export function readFiling(raw, index) {
  const where = text(raw?.id) ?? `entry ${index + 1}`;
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { record: null, issues: [`${where}: not an object`] };
  const id = text(raw.id), form = text(raw.form), parsed = parseDate(raw.filed);
  const fy = fyStart(raw.financial_year);
  const needsYear = form === 'Accounts' || form === 'Annual return';
  const fatal = [!id && 'id', !form && 'form', !parsed && 'filing date', needsYear && fy === null && 'financial year'].filter(Boolean);
  if (fatal.length) return { record: null, issues: [`${where}: missing or invalid ${fatal.join(', ')}`] };

  const issues = [];
  const data = {};
  const read = (key, value, label = key) => {
    data[key] = value;
    if (value === null) issues.push(`${where}: ${label} ${raw[key] === undefined || raw[key] === null ? 'is missing' : 'is not a valid value'}`);
  };
  if (!needsYear && raw.financial_year !== null && raw.financial_year !== undefined && fy === null) issues.push(`${where}: financial_year is not a valid value`);

  if (form === 'Accounts') {
    read('unit', typeof raw.unit === 'string' && Object.hasOwn(UNIT_RUPEES, raw.unit) ? raw.unit : null);
    const factor = UNIT_RUPEES[data.unit];
    const rupees = (v, min) => (factor && typeof v === 'number' ? amount(v * factor, min) : null);
    read('revenue', rupees(raw.revenue, 0));
    read('profit', rupees(raw.profit, -LIMITS.rupees));
  } else if (form === 'Annual return') {
    read('shareholders', count(raw.shareholders));
  } else if (form === 'Share allotment') {
    read('shares', count(raw.shares));
    read('raised_inr', amount(raw.raised_inr, 0));
  } else if (form === 'Loan registered' || form === 'Loan repaid') {
    read('lender', text(raw.lender));
    read('amount_inr', raw.amount_inr > 0 ? amount(raw.amount_inr, 0) : null);
  } else if (form === 'Director joined' || form === 'Director left') {
    read('name', text(raw.name));
  } else if (form === 'Incorporation') {
    read('capital_inr', amount(raw.capital_inr, 0));
    const names = Array.isArray(raw.directors) ? raw.directors.map(text).filter(Boolean) : [];
    data.directors = names;
    if (!Array.isArray(raw.directors) || names.length !== raw.directors.length || !names.length) issues.push(`${where}: director list is missing or has invalid names`);
  }
  return { record: { raw, data, id, form, fy, filed: parsed.date, dateStyle: parsed.style }, issues };
}

// Turns the analysed model into DOM. Text is set with textContent only.
import { summarise, revenueChange, fyLabel } from './data.js';
import { recommend } from './recommend.js';
import { money, percent, date } from './format.js';
import { barChart } from './chart.js';

const MAX = { events: 30, problems: 100, recommendations: 20, loans: 50 };

const el = (tag, attrs = {}, ...children) => {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v);
  n.append(...children.filter((c) => c !== null && c !== false && c !== undefined && c !== ''));
  return n;
};
const $ = (id) => document.getElementById(id);
// A non-breaking hyphen keeps "2016-17" on one line.
const unbroken = (fy) => fyLabel(fy).replace('-', '\u2011');
const LEVEL = { serious: 'Check this', warning: 'Be aware', note: 'Minor' };
const BASIS = { data: 'Seen in the filings', inferred: 'Inferred', missing: 'Not in this file' };
const chip = (text, kind = '') => el('span', { class: `chip ${kind}` }, text);
const refs = (ids) => (ids?.length ? `Filing ${ids.length > 1 ? 'references' : 'reference'}: ${ids.slice(0, 12).join(', ')}${ids.length > 12 ? '…' : ''}` : '');
const limited = (items, max, make) => [...items.slice(0, max).map(make),
  ...(items.length > max ? [el('li', { class: 'quiet' }, `${items.length - max} more not shown.`)] : [])];
const profitWord = (v) => (v < 0 ? 'Loss' : 'Profit');

export function render(model) {
  renderOverview(model);
  renderRecommendations(model);
  renderCharts(model);
  renderLoans(model);
  renderTimeline(model);
  renderProblems(model);
}

function headline(s) {
  if (!s) return 'There are no accounts to summarise.';
  const { first, last } = s;
  if (!last) return 'The sales figures on file cannot be compared yet.';
  if (first === last) return `Sales were ${money(last.revenue)} in ${unbroken(last.fy)}.`;
  const years = `between ${unbroken(first.fy)} and ${unbroken(last.fy)}`;
  if (s.trend === 'flat') return `Sales were unchanged at ${money(last.revenue)} ${years}.`;
  return `Sales ${s.trend === 'up' ? 'grew' : 'fell'} from ${money(first.revenue)} to ${money(last.revenue)} ${years}.`;
}

function renderOverview(model) {
  const s = summarise(model);
  document.title = `${model.company}: Filing Story`;
  $('company').textContent = model.company;
  $('note').textContent = model.note;
  $('headline').textContent = headline(s);

  const lines = [];
  if (s) {
    const a = s.latest;
    if (a.suggestion) lines.push(`The latest accounts, for ${fyLabel(a.fy)}, may use the wrong unit, so they are left out of the headline.`);
    else if (a.profit === null) lines.push(`The latest accounts on file are for ${fyLabel(a.fy)}, but they give no usable profit figure.`);
    else lines.push(`In ${fyLabel(a.fy)}, the latest year on file, ${a.profit === 0 ? 'the company broke even' : `${profitWord(a.profit).toLowerCase()} was ${money(Math.abs(a.profit))}`}${s.margin > 0 ? `, or about ₹${Math.round(s.margin * 1000) / 10} kept from every ₹100 of sales` : ''}.`);
    if (s.knownYears) lines.push(`${s.profitYears} of ${s.knownYears} years with usable figures made a profit${s.lossYears.length ? `; losses were reported in ${s.lossYears.map((l) => fyLabel(l.fy)).join(', ')}` : ''}.`);
    const doubtful = model.accounts.filter((x) => x.suggestion).map((x) => fyLabel(x.fy));
    if (doubtful.length) lines.push(`Left out of that count because the unit is in question: ${doubtful.join(', ')}.`);
  }
  $('summary').replaceChildren(...lines.map((t) => el('p', {}, t)));

  const a = s?.latest;
  const change = a ? revenueChange(model, a.fy) : null;
  const serious = model.problems.filter((p) => p.level === 'serious').length;
  const card = (label, value, detail, kind) => el('div', {}, el('dt', {}, label), el('dd', { class: 'big' }, value),
    el('dd', {}, detail), kind ? el('dd', {}, chip(kind, kind === 'Inferred' ? 'inferred' : '')) : null);
  $('kpis').replaceChildren(
    card('Latest sales', a ? money(a.revenue) : 'Not available', !a ? 'No accounts' : !change ? fyLabel(a.fy)
      : change.withheld ? `${fyLabel(a.fy)}. Change not shown: unit in question.`
        : `${fyLabel(a.fy)}, ${change.direction === 'flat' ? 'unchanged' : `${change.direction} ${percent(change.ratio)}`}${change.gap > 1 ? ` over ${change.gap} years` : ''}`, a ? 'Reported' : null),
    card(a?.profit < 0 ? 'Latest loss' : 'Latest profit', a?.profit !== null && a ? money(Math.abs(a.profit)) : 'Not available', a ? fyLabel(a.fy) : 'No accounts', a ? 'Reported' : null),
    card('Profit margin', s && s.margin !== null ? `${s.margin < 0 ? '−' : ''}${percent(s.margin)}` : 'Not available', 'Profit ÷ sales, latest year', s ? 'Calculated' : null),
    el('div', {}, el('dt', {}, 'Data checks'), el('dd', { class: 'big' }, String(serious)),
      el('dd', {}, `need attention, of ${model.problems.length} found`), el('dd', {}, el('a', { href: '#quality' }, 'See the checks'))));

  const { incorporated, shareholders, firstFiled, lastFiled } = model.info;
  const facts = [
    ['Company name', model.company],
    ['Set up', incorporated ? `${date(incorporated.date)} (${incorporated.id})` : 'Not in this file'],
    ['Starting capital', incorporated?.capital != null ? money(incorporated.capital) : 'Not in this file'],
    ['Directors on file now', model.directors.join(', ') || 'Not in this file'],
    ['Shareholders', shareholders ? `${shareholders.value} at ${fyLabel(shareholders.fy)} (${shareholders.id})` : 'Not in this file'],
    ['Filings', `${model.filingCount} listed, ${model.usedCount} used`],
    ['Filing dates', `${date(firstFiled)} to ${date(lastFiled)}`],
  ];
  $('facts').replaceChildren(...facts.map(([k, v]) => el('div', {}, el('dt', {}, k), el('dd', {}, v))));
}

function renderRecommendations(model) {
  const list = recommend(model);
  $('recommendations').replaceChildren(...(list.length ? limited(list, MAX.recommendations, (r) => el('li', { class: `p${r.level}` },
    chip(r.priority, `p${r.level}`),
    el('h3', {}, r.title),
    el('p', {}, r.why, r.problem ? '. ' : null, r.problem ? el('a', { href: `#p-${r.problem}` }, 'See the evidence') : null),
    el('p', { class: 'quiet' }, refs(r.ids)))) : [el('li', {}, 'These filings raise no specific actions.')]));
}

function renderCharts(model) {
  const inferred = model.accounts.filter((a) => a.suggestion);
  $('toggle').hidden = !inferred.length;
  if (inferred.length) $('toggle-label').textContent = `Apply the suggested unit correction for ${inferred.map((a) => fyLabel(a.fy)).join(', ')} (inferred)`;
  const box = $('as-inferred');
  const value = (a, key) => (!a ? null : box.checked && a.suggestion ? a.suggestion[key] : a[key]);
  const state = (a) => (!a.suggestion ? '' : box.checked ? ' Inferred correction applied.' : ' As filed; the unit is in question.');

  const draw = () => {
    const series = (key) => model.years.map((y) => ({ label: y.label, value: value(y.accounts, key), flagged: Boolean(y.accounts?.suggestion) }));
    const show = (i) => {
      const y = model.years[i], a = y.accounts;
      const p = value(a, 'profit');
      $('readout').textContent = a
        ? `${y.label}: sales ${money(value(a, 'revenue'))}, ${p === null ? 'profit not available' : `${profitWord(p).toLowerCase()} ${money(Math.abs(p))}`}. Filing ${a.id}.${state(a)}`
        : `${y.label}: no accounts in this file.`;
    };
    barChart($('revenue-chart'), series('revenue'), { title: 'Revenue by financial year', onPick: show });
    barChart($('profit-chart'), series('profit'), { title: 'Profit or loss by financial year', onPick: show });
    $('table-body').replaceChildren(...model.years.map((y) => {
      const a = y.accounts, rev = value(a, 'revenue'), prof = value(a, 'profit');
      return el('tr', {}, el('th', { scope: 'row' }, y.label + (a?.suggestion ? '*' : '')),
        el('td', {}, a ? money(rev) : 'Not in file'), el('td', {}, a ? money(prof) : 'Not in file'),
        el('td', {}, a && rev > 0 && prof !== null ? `${prof < 0 ? '−' : ''}${percent(prof / rev)}` : '–'));
    }));
    $('footnote').textContent = inferred.length ? `* Unit in question. ${box.checked ? 'Showing our inferred reading.' : 'Showing the figure as filed.'}` : '';
    const latest = model.years.findLastIndex((y) => y.accounts);
    show(Math.max(0, latest));
  };

  box.addEventListener('change', draw);
  let width = 0;
  new ResizeObserver(([entry]) => {
    if (Math.floor(entry.contentRect.width) !== width) { width = Math.floor(entry.contentRect.width); draw(); }
  }).observe($('revenue-chart'));
  draw();
}

function renderLoans(model) {
  $('loans-section').hidden = !model.loans.length;
  $('loans').replaceChildren(...limited(model.loans, MAX.loans, (l) => el('li', {},
    el('strong', {}, `${money(l.amount)} from ${l.lender}`),
    el('span', {}, `Registered ${date(l.date)} (${l.id})`),
    chip(l.status, l.status === 'Repaid' ? '' : 'p1'),
    l.status === 'Part repaid' ? el('span', {}, `${money(l.owed)} not shown as repaid`) : null)));
}

function accountsBlock(model, y) {
  const a = y.accounts;
  if (!a) return [el('p', { class: 'money' }, 'No accounts in this file for this year.')];
  const c = revenueChange(model, y.fy);
  let change = '';
  if (c?.withheld) change = ` Change from ${fyLabel(c.from)} not shown, because the ${fyLabel(c.because)} unit is in question.`;
  else if (c) change = ` Sales ${c.direction === 'flat' ? 'unchanged' : `${c.direction} ${percent(c.ratio)}`} ${c.gap > 1 ? `over ${c.gap} years (since ${fyLabel(c.from)})` : 'on the year before'}.`;
  const main = a.conflict ? 'Conflicting accounts on file, so no figure is chosen.'
    : `Sales ${money(a.revenue)}. ${a.profit === null ? 'Profit not available' : `${profitWord(a.profit)} ${money(Math.abs(a.profit))}`}.${change}`;
  const filed = (h) => `${h.id}, dated ${date(h.filed)}: revenue ${h.reported.revenue ?? 'not given'}, profit ${h.reported.profit ?? 'not given'} (${h.reported.unit ?? 'no unit'})${h.note ? `, marked “${h.note}”` : ''}`;
  return [
    el('p', { class: 'money' }, main),
    a.suggestion ? el('p', { class: 'suggest' }, chip('Inferred', 'inferred'),
      ` Possibly ${money(a.suggestion.revenue)} sales and ${money(a.suggestion.profit)} profit. ${a.suggestion.confidence} confidence.`) : null,
    el('ul', { class: 'filed' }, ...limited(a.history.slice().reverse(), MAX.events, (h) => el('li', {},
      `${a.history.length > 1 && !a.conflict ? (h.id === a.id && h.filed === a.filed ? 'Used: ' : 'Earlier: ') : 'As filed: '}${filed(h)}`))),
  ];
}

function renderTimeline(model) {
  $('timeline').replaceChildren(...model.years.map((y) => {
    const a = y.accounts;
    const tone = !a || a.profit === null ? 'none' : a.profit < 0 ? 'loss' : 'gain';
    return el('li', { class: tone, id: `y-${y.label}` },
      el('h3', {}, y.label),
      ...accountsBlock(model, y),
      y.events.length ? el('ul', { class: 'events' }, ...limited(y.events, MAX.events, (e) => el('li', {},
        el('time', { datetime: e.date.toISOString().slice(0, 10) }, `${date(e.date)} · ${e.id}`), ' ', e.text,
        e.problem ? el('a', { class: 'tag', href: `#p-${e.problem}` }, 'Needs checking') : null))) : null,
      y.problems.length ? el('details', {}, el('summary', {}, `${y.problems.length} data check${y.problems.length > 1 ? 's' : ''} for this year`),
        el('ul', {}, ...limited(y.problems, MAX.events, (p) => el('li', {}, el('a', { href: `#p-${p.key}` }, p.title))))) : null);
  }));
}

function renderProblems(model) {
  const n = (level) => model.problems.filter((p) => p.level === level).length;
  $('problem-count').textContent = model.problems.length
    ? `${model.problems.length} found: ${n('serious')} to check, ${n('warning')} to be aware of, ${n('note')} minor.` : 'No problems were detected by these checks.';
  $('problems').replaceChildren(...limited(model.problems, MAX.problems, (p) => el('li', { class: p.level, id: `p-${p.key}` },
    chip(LEVEL[p.level], p.level), chip(BASIS[p.basis], p.basis === 'data' ? '' : p.basis),
    el('h3', {}, p.title),
    el('dl', {}, ...[['What we found', p.found], ['How we handled it', p.did], ['What to do', p.check]]
      .flatMap(([k, v]) => [el('dt', {}, k), el('dd', {}, v)])),
    el('p', { class: 'quiet' }, refs(p.ids)))));
}

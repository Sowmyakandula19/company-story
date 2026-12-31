// Next steps drawn from the analysed data. Rules are generic; nothing is company specific.
import { money, percent } from './format.js';
import { fyLabel } from './validate.js';
import { summarise } from './data.js';

const PRIORITY = ['Do first', 'Do next', 'Worth reviewing'];

export function recommend(model) {
  const out = [];
  const add = (level, title, why, extra = {}) => out.push({ level, priority: PRIORITY[level], title, why, ...extra });

  for (const p of model.problems) {
    if (p.level === 'note') continue;
    add(p.level === 'serious' ? 0 : 1, p.check, p.title, { problem: p.key, ids: p.ids });
  }

  const s = summarise(model);
  if (s) {
    const a = s.latest;
    if (a.profit !== null && a.profit < 0 && !a.suggestion) add(0, 'Review what drove the loss in the latest year',
      `${fyLabel(a.fy)} shows a loss of ${money(-a.profit)}.`, { ids: [a.id] });
    else if (s.margin !== null && s.margin >= 0 && s.margin < 0.05) add(2, 'Review costs and pricing',
      `The profit margin in ${fyLabel(a.fy)} is ${percent(s.margin)}, under 5%.`, { ids: [a.id] });
    const i = model.accounts.indexOf(a), before = model.accounts[i - 1];
    if (before && !a.suggestion && !before.suggestion && a.revenue !== null && before.revenue > a.revenue) add(1,
      'Find out why sales fell', `Revenue went from ${money(before.revenue)} in ${fyLabel(before.fy)} to ${money(a.revenue)} in ${fyLabel(a.fy)}.`, { ids: [before.id, a.id] });
    if (s.lossYears.length && !(a.profit < 0)) add(2, 'Keep the explanation for past losses ready for lenders and buyers',
      `Losses are reported for ${s.lossYears.map((l) => fyLabel(l.fy)).join(', ')}.`, { ids: s.lossYears.map((l) => l.id) });
  }
  const open = model.loans.filter((l) => l.status !== 'Repaid' && l.status !== 'Unclear');
  if (open.length) add(1, 'Confirm balances on loans with no full repayment on file',
    `${open.length} loan${open.length > 1 ? 's' : ''}, ${money(open.reduce((t, l) => t + l.owed, 0))} not shown as repaid.`, { ids: open.slice(0, 12).map((l) => l.id) });

  return out.sort((a, b) => a.level - b.level);
}

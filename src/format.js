// Display formatting. All money inside the app is in plain rupees.
const num = (n, d) => n.toLocaleString('en-IN', { maximumFractionDigits: d, minimumFractionDigits: 0 });

export function money(rupees) {
  if (!Number.isFinite(rupees)) return 'not available';
  const a = Math.abs(rupees);
  const sign = rupees < 0 ? '−' : '';
  if (a >= 1e7) return `${sign}₹${num(a / 1e7, 2)} crore`;
  if (a >= 1e5) return `${sign}₹${num(a / 1e5, 1)} lakh`;
  return `${sign}₹${num(a, 0)}`;
}

/** Compact form for chart labels. */
export function shortMoney(rupees) {
  const a = Math.abs(rupees);
  const sign = rupees < 0 ? '−' : '';
  if (a >= 1e7) return `${sign}₹${num(a / 1e7, 1)}Cr`;
  if (a >= 1e5) return `${sign}₹${num(a / 1e5, 0)}L`;
  return `${sign}₹${num(a, 0)}`;
}

export const percent = (ratio) => (Number.isFinite(ratio) ? `${num(Math.abs(ratio) * 100, 1)}%` : 'not available');

export function date(d) {
  return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
}

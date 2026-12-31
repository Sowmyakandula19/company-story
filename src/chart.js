// One small bar chart, drawn as SVG at the container's real pixel width so text never shrinks.
import { money, shortMoney } from './format.js';

const NS = 'http://www.w3.org/2000/svg';
const node = (name, attrs = {}, text) => {
  const n = document.createElementNS(NS, name);
  for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v);
  if (text !== undefined) n.textContent = text;
  return n;
};

/** points: [{ label, value|null, flagged }] */
export function barChart(container, points, { title, onPick }) {
  // Long histories scroll sideways instead of squashing the bars.
  const width = Math.max(Math.floor(container.clientWidth), points.length * 24);
  const values = points.map((p) => p.value ?? 0);
  const max = Math.max(0, ...values), min = Math.min(0, ...values);
  const top = 24, plot = 170, bottom = min < 0 ? 46 : 28;
  const scale = plot / (max - min || 1);
  const zero = top + max * scale;
  const slot = width / points.length;
  const bar = Math.min(44, slot - Math.min(8, slot / 4));
  const svg = node('svg', { width, height: top + plot + bottom, role: 'group', 'aria-label': title });

  const present = points.filter((p) => p.value !== null);
  const peak = present.reduce((m, p) => Math.max(m, p.value), -Infinity);

  const labels = []; // drawn last so a neighbouring bar never covers them
  points.forEach((p, i) => {
    const mid = slot * i + slot / 2, x = mid - bar / 2;
    const short = slot < 58 ? p.label.slice(2) : p.label;
    const g = node('g', { class: 'col', tabindex: 0, role: 'button',
      'aria-label': `${p.label}: ${p.value === null ? 'no accounts in the list' : money(p.value)}${p.flagged ? ', unit in question' : ''}` });
    g.append(node('rect', { x: slot * i, y: 0, width: slot, height: top + plot + bottom, class: 'hit' }));
    if (p.value === null) {
      g.append(node('rect', { x, y: zero - 70, width: bar, height: 70, class: 'missing' }));
      g.append(node('text', { x: mid, y: zero - 30, class: 'value' }, '?'));
    } else {
      const h = Math.max(2, Math.abs(p.value) * scale), r = Math.min(4, h, bar / 2);
      const down = p.value < 0, end = down ? zero + h : zero - h, s = down ? -1 : 1;
      g.append(node('path', { class: `bar ${down ? 'loss' : 'gain'}${p.flagged ? ' flagged' : ''}`,
        d: `M${x} ${zero}V${end + s * r}Q${x} ${end} ${x + r} ${end}H${x + bar - r}Q${x + bar} ${end} ${x + bar} ${end + s * r}V${zero}Z` }));
      // Label only what matters on narrow screens: first, peak, latest, losses and flagged years.
      if (slot >= 62 || i === 0 || i === points.length - 1 || p.value === peak || down || p.flagged) {
        const tx = Math.min(width - 28, Math.max(28, mid));
        labels.push(node('text', { x: tx, y: down ? end + 15 : end - 7, class: 'value' }, shortMoney(p.value) + (p.flagged ? '*' : '')));
      }
    }
    // Very narrow bars: label every other year, always including the latest.
    if (slot >= 32 || (points.length - 1 - i) % 2 === 0) {
      g.append(node('text', { x: Math.min(width - 16, Math.max(16, mid)), y: top + plot + bottom - 8, class: slot < 40 ? 'axis small' : 'axis' }, short));
    }
    for (const type of ['click', 'focus', 'pointerenter']) g.addEventListener(type, () => onPick(i));
    g.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onPick(i); } });
    svg.append(g);
  });
  svg.append(node('line', { x1: 0, x2: width, y1: zero, y2: zero, class: 'zero' }));
  svg.append(...labels);
  container.replaceChildren(svg);
}

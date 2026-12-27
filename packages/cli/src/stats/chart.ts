/**
 * The two charts of the statistics page, as inline SVG written here: no library and no script. One y axis,
 * thin bars with a gap between the parts, a legend for two or more series, labels in the colour of text.
 * A series is told by its pattern as well as by its colour, and every chart has its numbers as a table.
 *
 * The three colours passed the checks of contrast and of colour-blind separation on both surfaces of the
 * page (#f5f2ea on a screen, white in print).
 */
import type { ChangeRecord, Outcome, Point } from './model.js';
import { dayPl, form, monthShort } from './words.js';

const INK = '#111517';
const MUTED = '#4b4e46';
const SERIES: readonly { key: Outcome; label: string; fill: string }[] = [
  { key: 'stopped', label: 'zatrzymane', fill: '#9c2b1a' },
  { key: 'asked', label: 'z pytaniem do człowieka', fill: 'url(#w-pyt)' },
  { key: 'clean', label: 'bez uwag', fill: 'url(#w-ok)' },
  { key: 'incomplete', label: 'porównanie niepełne', fill: 'url(#w-np)' },
];
/**
 * The patterns of the series, once in the page and outside every view: a pattern that stands in a hidden
 * view is not drawn, so a chart of the view on the screen would lose its fills.
 */
export const CHART_DEFS = `<svg class="wzory" width="0" height="0" aria-hidden="true" focusable="false"><defs>
<pattern id="w-pyt" width="5" height="5" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect width="5" height="5" fill="#2a6fb3"/><rect width="1.6" height="5" fill="#f5f2ea"/></pattern>
<pattern id="w-ok" width="5" height="5" patternUnits="userSpaceOnUse"><rect width="5" height="5" fill="#6a8f1f"/><circle cx="2.5" cy="2.5" r="1" fill="#f5f2ea"/></pattern>
<pattern id="w-np" width="4" height="4" patternUnits="userSpaceOnUse"><rect width="4" height="4" fill="#f5f2ea"/><rect width="4" height="1.3" fill="#4b4e46"/></pattern>
</defs></svg>`;

export const CHART_CSS = `
.wykres{margin:26px 0 0;max-width:640px}
.wykres figcaption{font:700 18px/1.25 Georgia,"Times New Roman","Noto Serif",serif;margin:0 0 4px;padding-top:12px;border-top:1px solid #1115173d}
.wykres svg{display:block;max-width:100%;height:auto;margin:8px 0 4px}
svg.wzory{position:absolute}
svg.mini{display:block;max-width:100%;height:auto}
svg.mini text,.wykres text{font:12px "Segoe UI","Helvetica Neue",Arial,"Noto Sans",sans-serif}
.legenda{list-style:none;display:flex;flex-wrap:wrap;gap:4px 18px;margin:0;padding:0;font-size:13.5px;color:#111517}
.legenda svg{display:inline-block;margin:0 6px 0 0;vertical-align:-1px}
.wykres details{margin-top:4px}
.wykres summary{font:600 12px/1.2 Consolas,"Liberation Mono",Menlo,monospace;letter-spacing:.1em;text-transform:uppercase;color:#4b4e46;border:0;padding:6px 0}
.wykres table{font-size:13.5px;width:100%;margin:4px 0 0}
.wykres th,.wykres td{padding:4px 12px 4px 0;border-bottom:1px solid #11151724;text-align:right;font-weight:400}
.wykres th:first-child,.wykres td:first-child{text-align:left}
.wykres thead th{font-weight:600}
@media print{.wykres details>*{display:block}.wykres summary{display:none}}
`;

const num = (n: number): string => (Math.round(n * 10) / 10).toString();

/** Round steps for an axis of counts: 0, 1, 2 or 0, 5, 10. */
function axis(max: number): { top: number; ticks: number[] } {
  const step =
    [1, 2, 5, 10, 20, 25, 50, 100, 200, 500, 1000].find((s) => max / s <= 4) ?? Math.ceil(max / 4);
  const top = Math.max(step, Math.ceil(max / step) * step);
  const ticks: number[] = [];
  for (let t = 0; t <= top; t += step) ticks.push(t);
  return { top, ticks };
}

function monthsBetween(from: string, to: string): string[] {
  const out: string[] = [];
  let [y, m] = [Number(from.slice(0, 4)), Number(from.slice(5, 7))];
  const end = to.slice(0, 7);
  for (let i = 0; i < 36; i++) {
    const key = `${y}-${String(m).padStart(2, '0')}`;
    out.push(key);
    if (key >= end) break;
    m++;
    if (m > 12) [y, m] = [y + 1, 1];
  }
  return out;
}

const swatch = (fill: string): string =>
  `<svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true" focusable="false"><rect width="12" height="12" fill="${fill}"/></svg>`;

/** Changes of each month by their result, as stacked thin bars. */
export function barsChart(records: readonly ChangeRecord[], from: string, to: string): string {
  return bars(records, from, to, false);
}

/** The same bars without axis and table, for the overview; the whole chart with its table stands below. */
export function miniBars(
  records: readonly ChangeRecord[],
  from: string,
  to: string,
  periodFrom?: string,
): string {
  return bars(records, from, to, true, periodFrom?.slice(0, 7));
}

function bars(
  records: readonly ChangeRecord[],
  from: string,
  to: string,
  mini: boolean,
  clearFrom?: string,
): string {
  if (records.length === 0) return '';
  const months = monthsBetween(from, to);
  const counts = months.map((month) => {
    const of = records.filter((r) => r.date.startsWith(month));
    return Object.fromEntries(
      SERIES.map((s) => [s.key, of.filter((r) => r.outcome === s.key).length]),
    ) as Record<Outcome, number>;
  });
  const total = (c: Record<Outcome, number>): number =>
    c.stopped + c.asked + c.clean + c.incomplete;
  const used = SERIES.filter((s) => counts.some((c) => c[s.key] > 0));
  const { top, ticks } = axis(Math.max(1, ...counts.map(total)));
  const pitch = mini ? (months.length <= 8 ? 34 : 24) : months.length <= 8 ? 44 : 32;
  const bar = mini ? 12 : months.length <= 8 ? 18 : 14;
  const left = mini ? 2 : 28;
  const plot = mini ? 64 : 150;
  const up = 20;
  const width = left + months.length * pitch + 6;
  const height = up + plot + 24;
  const y = (v: number): number => up + plot - (v / top) * plot;
  const grid = (mini ? [0] : ticks)
    .map(
      (t) =>
        `<line x1="${left}" x2="${width}" y1="${num(y(t))}" y2="${num(y(t))}" stroke="${INK}" stroke-opacity="${t === 0 ? 1 : 0.16}" stroke-width="1"/>${mini ? '' : `<text x="${left - 7}" y="${num(y(t) + 4)}" text-anchor="end" fill="${MUTED}">${t}</text>`}`,
    )
    .join('');
  const marks = counts
    .map((c, i) => {
      const x = left + i * pitch + (pitch - bar) / 2;
      let at = 0;
      const parts = SERIES.map((s) => {
        const n = c[s.key];
        if (n === 0) return '';
        const y1 = y(at + n);
        // a gap in the colour of the page between the parts, not a line around them
        const h = y(at) - y1 - (at === 0 ? 0 : 2);
        at += n;
        return `<rect x="${num(x)}" y="${num(y1)}" width="${bar}" height="${num(Math.max(1, h))}" fill="${s.fill}"/>`;
      }).join('');
      const sum = total(c);
      const drawn = `${parts}${sum > 0 ? `<text x="${num(x + bar / 2)}" y="${num(y(sum) - 5)}" text-anchor="middle" fill="${INK}" font-weight="600">${sum}</text>` : ''}<text x="${num(x + bar / 2)}" y="${height - 6}" text-anchor="middle" fill="${MUTED}">${monthShort(months[i] ?? '')}</text>`;
      // the months before the chosen period stay, paler
      return clearFrom !== undefined && (months[i] ?? '') < clearFrom
        ? `<g opacity="0.3">${drawn}</g>`
        : drawn;
    })
    .join('');
  const all = counts.reduce((n, c) => n + total(c), 0);
  const firstClear = clearFrom === undefined ? -1 : months.findIndex((m) => m >= clearFrom);
  const chosen =
    firstClear > 0
      ? `<rect x="${num(left + firstClear * pitch + 2)}" y="${num(up + plot + 1)}" width="${num((months.length - firstClear) * pitch - 4)}" height="2.5" fill="${INK}"/>`
      : '';
  if (mini)
    return `<svg class="mini" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" role="img" aria-label="Zmiany według miesięcy: ${all} w ${months.length} miesiącach. Wykres z tabelą jest niżej.">${grid}${marks}${chosen}</svg>`;
  const table = `<details><summary>Tabela</summary><table><thead><tr><th scope="col">Miesiąc</th>${used.map((s) => `<th scope="col">${s.label}</th>`).join('')}<th scope="col">razem</th></tr></thead><tbody>${months
    .map(
      (m, i) =>
        `<tr><td>${m}</td>${used.map((s) => `<td>${counts[i]?.[s.key] ?? 0}</td>`).join('')}<td>${total(counts[i] ?? { stopped: 0, asked: 0, clean: 0, incomplete: 0 })}</td></tr>`,
    )
    .join('')}</tbody></table></details>`;
  return `<figure class="wykres"><figcaption>Zmiany według miesięcy, cały policzony okres</figcaption>
<ul class="legenda">${used.map((s) => `<li>${swatch(s.fill)}${s.label}</li>`).join('')}</ul>
<svg viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" role="img" aria-label="Wykres słupkowy: ${all} zmian w ${months.length} miesiącach, według wyniku. Liczby są w tabeli pod wykresem.">${grid}${marks}</svg>
${table}</figure>`;
}

const days = (a: string, b: string): number =>
  Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000);

/** The fields with personal data and those with a decision, over the versions of the history. */
export function trendChart(points: readonly Point[], to: string): string {
  const head = '<figure class="wykres"><figcaption>Pola z danymi osobowymi w czasie</figcaption>';
  if (points.length < 2)
    return points.length === 0
      ? ''
      : `${head}<p class="zrodlo">W policzonej historii jest jedna wersja, więc nie ma czego porównać w czasie.</p></figure>`;
  const first = points[0]?.date ?? to;
  const span = Math.max(1, days(first, to));
  const { top, ticks } = axis(Math.max(1, ...points.map((p) => p.state.fields)));
  const left = 28;
  const right = 104;
  const plotW = 330;
  const plot = 150;
  const up = 14;
  const width = left + plotW + right;
  const height = up + plot + 24;
  const x = (date: string): number => left + (days(first, date) / span) * plotW;
  const y = (v: number): number => up + plot - (v / top) * plot;
  const line = (of: (p: Point) => number): string => {
    let d = '';
    points.forEach((p, i) => {
      d += i === 0 ? `M${num(x(p.date))} ${num(y(of(p)))}` : `H${num(x(p.date))}V${num(y(of(p)))}`;
    });
    return `${d}H${num(left + plotW)}`;
  };
  const last = points.at(-1);
  const ends = [
    { label: form(last?.state.fields ?? 0, 'pole', 'pola', 'pól'), v: last?.state.fields ?? 0 },
    { label: 'z celem i osobą', v: last?.state.decided ?? 0 },
  ];
  // labels at the ends of the lines; two that would touch are moved apart
  let [ya, yb] = [y(ends[0]?.v ?? 0), y(ends[1]?.v ?? 0)];
  if (Math.abs(ya - yb) < 15)
    [ya, yb] = [
      Math.min(ya, yb) - (15 - Math.abs(ya - yb)) / 2,
      Math.max(ya, yb) + (15 - Math.abs(ya - yb)) / 2,
    ];
  const months = monthsBetween(first, to).filter((m) => `${m}-01` >= first);
  const every = Math.ceil(months.length / 7);
  const grid =
    ticks
      .map(
        (t) =>
          `<line x1="${left}" x2="${left + plotW}" y1="${num(y(t))}" y2="${num(y(t))}" stroke="${INK}" stroke-opacity="${t === 0 ? 1 : 0.16}" stroke-width="1"/><text x="${left - 7}" y="${num(y(t) + 4)}" text-anchor="end" fill="${MUTED}">${t}</text>`,
      )
      .join('') +
    months
      .filter((_, i) => i % every === 0)
      .map(
        (m) =>
          `<line x1="${num(x(`${m}-01`))}" x2="${num(x(`${m}-01`))}" y1="${up + plot}" y2="${up + plot + 4}" stroke="${INK}" stroke-width="1"/><text x="${num(x(`${m}-01`))}" y="${height - 6}" text-anchor="middle" fill="${MUTED}">${monthShort(m)}</text>`,
      )
      .join('');
  const table = `<details><summary>Tabela</summary><table><thead><tr><th scope="col">Wersja z dnia</th><th scope="col">pola</th><th scope="col">z celem i osobą</th><th scope="col">art. 9</th><th scope="col">poza mapą</th></tr></thead><tbody>${points
    .map(
      (p) =>
        `<tr><td>${dayPl(p.date)}${p.tags.length > 0 ? ` (${p.tags.join(', ')})` : ''}</td><td>${p.state.fields}</td><td>${p.state.decided}</td><td>${p.state.special}</td><td>${p.state.outsideMap}</td></tr>`,
    )
    .join('')}</tbody></table></details>`;
  const key = (dash: string, colour: string): string =>
    `<svg width="22" height="12" viewBox="0 0 22 12" aria-hidden="true" focusable="false"><line x1="0" x2="22" y1="6" y2="6" stroke="${colour}" stroke-width="2.5"${dash}/></svg>`;
  return `${head}
<ul class="legenda"><li>${key('', '#2a6fb3')}pola z danymi osobowymi</li><li>${key(' stroke-dasharray="5 3"', '#6a8f1f')}z celem i osobą odpowiedzialną</li></ul>
<svg viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" role="img" aria-label="Wykres liniowy: pola z danymi osobowymi od ${dayPl(first)} do ${dayPl(to)}. Na końcu ${ends[0]?.v ?? 0} pól, z celem i osobą odpowiedzialną ${ends[1]?.v ?? 0}. Liczby są w tabeli pod wykresem.">${grid}
<path d="${line((p) => p.state.fields)}" fill="none" stroke="#2a6fb3" stroke-width="2.5" stroke-linejoin="round"/>
<path d="${line((p) => p.state.decided)}" fill="none" stroke="#6a8f1f" stroke-width="2.5" stroke-dasharray="5 3" stroke-linejoin="round"/>
<circle cx="${left + plotW}" cy="${num(y(ends[0]?.v ?? 0))}" r="3.5" fill="#2a6fb3" stroke="#f5f2ea" stroke-width="1.5"/>
<circle cx="${left + plotW}" cy="${num(y(ends[1]?.v ?? 0))}" r="3.5" fill="#6a8f1f" stroke="#f5f2ea" stroke-width="1.5"/>
<text x="${left + plotW + 9}" y="${num(ya + 4)}" fill="${INK}"><tspan font-weight="600">${ends[0]?.v ?? 0}</tspan> ${ends[0]?.label ?? ''}</text>
<text x="${left + plotW + 9}" y="${num(yb + 4)}" fill="${INK}"><tspan font-weight="600">${ends[1]?.v ?? 0}</tspan> ${ends[1]?.label ?? ''}</text>
</svg>
<p class="zrodlo"><b>Skąd te liczby:</b> wersje z lokalnej historii git: ostatnia wersja każdego miesiąca i każda policzona zmiana, razem ${points.length}. Każdą przeczytano obecną wersją programu.</p>
${table}</figure>`;
}

/** The fields over the history as one small line with its last value; the chart with its table stands below. */
export function sparkLine(points: readonly Point[], to: string): string {
  if (points.length < 2) return '';
  const first = points[0]?.date ?? to;
  const span = Math.max(1, days(first, to));
  const values = points.map((p) => p.state.fields);
  const [low, high] = [Math.min(...values), Math.max(...values)];
  const w = 170;
  const h = 46;
  const x = (date: string): number => 2 + (days(first, date) / span) * w;
  const y = (v: number): number => 6 + (high === low ? h / 2 : (1 - (v - low) / (high - low)) * h);
  let d = '';
  points.forEach((p, i) => {
    d +=
      i === 0
        ? `M${num(x(p.date))} ${num(y(p.state.fields))}`
        : `H${num(x(p.date))}V${num(y(p.state.fields))}`;
  });
  const last = values.at(-1) ?? 0;
  return `<svg class="mini" viewBox="0 0 ${w + 40} ${h + 26}" width="${w + 40}" height="${h + 26}" role="img" aria-label="Pola z danymi osobowymi od ${dayPl(first)}: z ${values[0] ?? 0} do ${last}. Wykres z tabelą jest niżej."><path d="${d}H${w + 2}" fill="none" stroke="#2a6fb3" stroke-width="2.5" stroke-linejoin="round"/><circle cx="${w + 2}" cy="${num(y(last))}" r="3.5" fill="#2a6fb3" stroke="#f5f2ea" stroke-width="1.5"/><text x="${w + 10}" y="${num(y(last) + 4)}" fill="${INK}" font-weight="600">${last}</text><text x="2" y="${h + 22}" fill="${MUTED}">${monthShort(first)}</text><text x="${w + 2}" y="${h + 22}" text-anchor="end" fill="${MUTED}">${monthShort(to)}</text></svg>`;
}

/**
 * Words of headings and verdicts stay whole in the reports a client gets: "Wersja / zatrzym / ana" was
 * seen by everybody who opened one. Only a browser knows where a line ends, so the pages are measured in
 * the one that is installed. Without a browser the rules of the style sheet are checked and nothing else.
 */
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { describe, expect, it } from 'vitest';
import { renderChangeReportHtml } from '../src/report/change-html.js';
import { CSS, renderClientReportHtml } from '../src/report/client-html.js';
import { renderReleaseReportHtml } from '../src/report/release-html.js';
import type { ReleaseReport } from '../src/report/release.js';
import type { ChangeReport, ClientReport } from '../src/report/types.js';

const LONG = 'konsultacyjno-rozliczeniowego przedsiębiorstwa';

const client = (state: ClientReport['state']): ClientReport => ({
  version: 1,
  kind: 'client',
  simulation: state === 'simulation',
  title: '',
  client: 'Sklep Wisła',
  project: 'sklep-wisla',
  caseNumber: 'WISLA-DEMO-1',
  createdOn: '2026-12-15',
  state,
  results: [
    { right: 'Prawo do usunięcia danych', result: 'wykonano', fulfilled: true, reason: null },
    { right: 'Prawo dostępu do danych', result: 'wykonano', fulfilled: true, reason: null },
  ],
  interim: null,
  openCount: 2,
  erasureRequested: true,
  changesCompared: true,
  changes: [{ text: 'Nowy system newslettera.', question: 'Czy podstawa nadal obowiązuje?' }],
  items: (['to_complete', 'not_done', 'kept', 'done'] as const).map((status) => ({
    label: 'Ślad po usuniętych kontaktach',
    system: 'GetResponse',
    status,
    text: `Krok dla ${LONG}.`,
    confirmation: { by: 'Właścicielka', on: '2026-12-10', evidence: 'WISLA-DEMO-2' },
  })),
  decisions: [{ what: 'Faktury', by: 'Administratorka danych osobowych', on: '2026-12-09' }],
  scope: { checked: ['Sklep'], notChecked: ['Kopie zapasowe'] },
  openTasks: [{ text: `Powiadom ${LONG}`, owner: 'osoba prowadząca sprawę', due: '2027-01-19' }],
  roles: [{ role: 'osoba prowadząca sprawę', task: 'Pilnuje terminu.' }],
  nextDate: { on: '2027-01-15', meaning: 'Termin odpowiedzi' },
});

const release = (state: ReleaseReport['state'], unread = 0): ReleaseReport => ({
  version: 1,
  kind: 'release',
  simulation: true,
  title: 'Dane osobowe w nowej wersji',
  client: 'Sklep Wisła',
  project: 'Sklep internetowy',
  createdOn: '2026-12-20',
  from: { label: 'przed', on: '2026-12-20' },
  to: { label: 'z asystentem', on: '2026-12-20' },
  fromKey: '',
  scopeKey: '',
  state,
  gaps: [],
  entries: (['stopped', 'open', 'settled'] as const).map(
    (is, i) =>
      ({
        no: `Z${i + 1}`,
        state: is,
        what: 'Nowe miejsce, w którym dane mogą się zapisać',
        about: 'telefon osoby odbierającej paczkę (zamówienia)',
        to: 'Asystent Fala',
        category: 'Dane kontaktowe (e-mail, telefon)',
        answers: {
          purpose: `Obsługa ${LONG}`,
          owner: null,
          recipients: 'Kurier Bałtyk',
          retention: null,
          noticeReview: null,
        },
        exception: null,
        question: 'Czy usługa AI ma dostawać te dane? Jeśli tak, na jakiej umowie?',
      }) as unknown as ReleaseReport['entries'][number],
  ),
  facts: [],
  since: null,
  notChecked: {
    new: unread,
    files: unread,
    open: 0,
    sentences: ['Innych języków nie sprawdzono.'],
  },
  next: [{ who: 'Administrator danych', what: 'odpowiada na pytania' }],
});

const change = (state: ChangeReport['state']): ChangeReport =>
  ({
    version: 1,
    kind: 'change',
    simulation: true,
    title: 'Dane osobowe w zmianie',
    client: 'Sklep Wisła',
    project: 'sklep-wisla',
    reference: 'PR 12',
    createdOn: '2026-12-20',
    comparedWith: { label: 'main', on: '2026-12-20' },
    state,
    openCount: 1,
    gaps: [],
    added: [],
    removed: [],
    other: [],
    toCheck: { total: 0, fields: [] },
    notRead: { total: 0, places: [] },
    scope: { checked: [], notChecked: [] },
    proof: {
      tool: { name: 'stonekeep', version: '0' },
      commit: 'a'.repeat(40),
      dataMap: 'b'.repeat(64),
      policy: null,
    },
  }) as unknown as ChangeReport;

const PAGES: [name: string, html: string][] = [
  ...(['closed', 'closed_unfulfilled', 'to_complete', 'simulation'] as const).map(
    (s): [string, string] => [`request ${s}`, renderClientReportHtml(client(s))],
  ),
  ...(['incomplete', 'stopped', 'to_decide', 'settled', 'no_change'] as const).flatMap(
    (s): [string, string][] => [
      [`release ${s}`, renderReleaseReportHtml(release(s))],
      [`release ${s}, unread files`, renderReleaseReportHtml(release(s, 3))],
    ],
  ),
  ...(['incomplete', 'to_decide', 'decided', 'no_change'] as const).map((s): [string, string] => [
    `change ${s}`,
    renderChangeReportHtml(change(s)),
  ]),
];

/** A browser of this computer. `STONEKEEP_TEST_BROWSER` names another one. */
const BROWSER = [
  process.env.STONEKEEP_TEST_BROWSER,
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
  '/usr/bin/chromium-browser',
  '/usr/bin/microsoft-edge',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
].find((f) => f !== undefined && f !== '' && existsSync(f));

// A green run must not hide that the pages were never measured.
if (BROWSER === undefined)
  process.stderr.write(
    '[stonekeep tests] SKIPPED: no browser here, so nobody measured whether words of the client reports break. Name one in STONEKEEP_TEST_BROWSER.\n',
  );

/** Runs in the browser: every word of these parts has to stand in one line, and no page may be too wide. */
const MEASURE = `
const out = [];
for (const f of document.querySelectorAll('iframe')) {
  const d = f.contentDocument, root = d.documentElement;
  if (root.scrollWidth > root.clientWidth) out.push(f.title + ': wider than the screen by ' + (root.scrollWidth - root.clientWidth));
  let words = 0;
  for (const part of d.querySelectorAll('h1,h2,h3,dt,thead th,tbody th b,.w,.badge,.meta span,.zm .do')) {
    const walk = d.createTreeWalker(part, 4);
    for (let node; (node = walk.nextNode()); )
      for (const m of node.data.matchAll(/[^\\s\\/-]+/g)) {
        const range = d.createRange();
        range.setStart(node, m.index);
        range.setEnd(node, m.index + m[0].length);
        words++;
        const lines = new Set([...range.getClientRects()].map((r) => Math.round(r.top)));
        if (lines.size > 1) out.push(f.title + ': ' + part.className + ' ' + part.tagName + ' ' + m[0]);
      }
  }
  if (words < 8) out.push(f.title + ': only ' + words + ' words measured');
}
document.body.textContent = 'MEASURED ' + document.querySelectorAll('iframe').length + JSON.stringify(out) + 'END';`;

function measure(pages: [string, string][], widths: readonly number[]): string[] {
  const dir = mkdtempSync(join(tmpdir(), 'stonekeep-words-'));
  try {
    const attribute = (s: string): string => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;');
    /** What a printer gets: the rules for paper count, those for a screen do not. */
    const paper = (html: string): string =>
      html.replaceAll('@media print', '@media all').replaceAll('@media screen', '@media speech');
    const frames = pages.flatMap(([name, html]) => [
      ...widths.map((w): [string, number, string] => [`${name}, ${w} px`, w, html]),
      [`${name}, paper`, 703, paper(html)] as [string, number, string],
    ]);
    const file = join(dir, 'pages.html');
    writeFileSync(
      file,
      `<!doctype html><meta charset="utf-8"><body>${frames.map(([t, w, h]) => `<iframe title="${attribute(t)}" style="border:0;width:${w}px;height:900px" srcdoc="${attribute(h)}"></iframe>`).join('')}<script>addEventListener('load', () => {${MEASURE}})</script>`,
    );
    const r = spawnSync(
      BROWSER ?? '',
      [
        ...[
          '--headless=new',
          '--disable-gpu',
          '--no-first-run',
          '--disable-sync',
          '--disable-extensions',
        ],
        ...['--disable-background-networking', '--disable-component-update', '--no-sandbox'],
        ...[`--user-data-dir=${join(dir, 'profile')}`, '--dump-dom', pathToFileURL(file).href],
      ],
      { encoding: 'utf8', maxBuffer: 2 ** 26, timeout: 120_000 },
    );
    const said = /MEASURED (\d+)(\[.*\])END/s.exec(r.stdout);
    if (said?.[1] !== String(frames.length))
      throw new Error(`the browser measured nothing: ${r.stderr.slice(0, 500)}`);
    const text = (said[2] ?? '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
    return JSON.parse(text) as string[];
  } finally {
    rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
}

describe('words in the reports for a client', () => {
  it('the style breaks words only where nothing else helps, and codes anywhere', () => {
    expect(CSS).toMatch(/body\{[^}]*overflow-wrap:break-word/);
    const anywhere = [...CSS.matchAll(/([^{}]+)\{[^}]*overflow-wrap:anywhere/g)];
    expect(anywhere.map((m) => m[1]?.trim())).toEqual(['code,.kod']);
  });

  it.skipIf(BROWSER === undefined)(
    'every verdict and heading stands whole, on a phone, on a screen and on paper',
    () => {
      expect(measure(PAGES, [1900, 1500, 1024, 780, 750, 390, 320])).toEqual([]);
    },
    180_000,
  );

  it.skipIf(BROWSER === undefined)(
    'the measurement sees the fault it is for',
    () => {
      const [name, html] = PAGES.find(([n]) => n === 'release stopped, unread files') ?? ['', ''];
      const old = html
        .replace('overflow-wrap:break-word', 'overflow-wrap:anywhere')
        .replace('flex:none;max-width:44%;min-width:min-content', 'white-space:normal')
        .replace('.state p{min-width:0;', '.state p{');
      const found = measure([[name, old]], [1900, 1500, 1024, 780, 750, 390, 320]).join('; ');
      expect(found).toContain('zatrzymana');
    },
    120_000,
  );
});

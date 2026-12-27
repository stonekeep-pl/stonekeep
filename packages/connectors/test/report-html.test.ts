import { StonekeepError } from '@stonekeep/core';
import { describe, expect, it } from 'vitest';
import { issuedBy } from '../src/report/build.js';
import { renderClientReportHtml } from '../src/report/client-html.js';
import type { ClientReport } from '../src/report/types.js';

const base: ClientReport = {
  version: 1,
  kind: 'client',
  simulation: false,
  title: 'ignored',
  client: 'Sklep Kwiatowy',
  project: 'sklep-kwiaty',
  caseNumber: 'RODO-2026-014',
  createdOn: '2026-12-15',
  state: 'to_complete',
  results: [
    {
      right: 'Prawo do usunięcia danych',
      result: 'w toku',
      fulfilled: false,
      reason: null,
    },
  ],
  interim: null,
  openCount: 1,
  erasureRequested: true,
  changesCompared: true,
  changes: [{ text: 'Nowy system newslettera.', question: 'Czy podstawa nadal obowiązuje?' }],
  items: [
    { label: 'Zapisane karty', system: 'PayU', status: 'done', text: 'Usunięte.' },
    { label: 'Faktury', system: 'sklep', status: 'kept', text: 'Zachowane.' },
    {
      label: 'Newsletter',
      system: 'Mailchimp',
      status: 'to_complete',
      text: 'Brak potwierdzenia.',
    },
  ],
  decisions: [{ what: 'Faktury zostają', by: 'Właścicielka', on: '2026-12-09' }],
  scope: { checked: ['Sklep'], notChecked: ['Kopie zapasowe'] },
  openTasks: [{ text: 'Sprawdzić panel', owner: 'Administrator', due: null }],
  roles: [{ role: 'Właścicielka', task: 'Decyduje.' }],
  nextDate: { on: '2027-01-15', meaning: 'Termin odpowiedzi' },
};

describe('renderClientReportHtml', () => {
  it('is one self-contained document: no scripts, no external references', () => {
    const html = renderClientReportHtml(base);
    expect(html.startsWith('<!doctype html>')).toBe(true);
    expect(html).toContain('<html lang="pl">');
    expect(html).toContain('<title>Raport zmian i realizacji wniosku</title>');
    expect(html).not.toMatch(/<script|<link|<img|<iframe|@import|@font-face|url\(|src=|href=/i);
    expect(html).not.toMatch(/https?:\/\//);
    expect(html).toContain("default-src 'none'");
  });

  it('states the overall state in words and sorts open items first', () => {
    const html = renderClientReportHtml(base);
    expect(html).toContain('class="state to_complete"');
    expect(html).toContain('Do uzupełnienia');
    expect(html.indexOf('Newsletter')).toBeLessThan(html.indexOf('Zapisane karty'));
    expect(renderClientReportHtml({ ...base, state: 'closed' })).toContain('Zamknięte');
    expect(renderClientReportHtml({ ...base, state: 'simulation' })).toContain('Symulacja');
  });

  it('marks a simulation on the page and in every printed page margin', () => {
    const sim = renderClientReportHtml({ ...base, simulation: true });
    expect(sim).toContain('@top-right{content:"SYMULACJA');
    expect(sim).toContain('class="sim"');
    expect(renderClientReportHtml(base)).not.toContain('SYMULACJA');
  });

  it('uses table headers with scope and headings in order', () => {
    const html = renderClientReportHtml(base);
    expect(html).toContain('<th scope="col">');
    expect(html).toContain('<th scope="row">');
    expect(html.match(/<h1>/g)).toHaveLength(1);
    expect((html.match(/<h2 /g) ?? []).length).toBeGreaterThanOrEqual(7);
  });

  it('escapes HTML, quotes and control or bidi characters everywhere', () => {
    const evil = '<img src=x onerror=alert(1)>"\'`&\u202Eabc\u0007\u2066d\u200Be';
    const html = renderClientReportHtml({
      ...base,
      client: evil,
      project: evil,
      caseNumber: evil,
      changes: [{ text: evil, question: evil }],
      items: [
        {
          label: evil,
          system: evil,
          status: 'kept',
          text: evil,
          confirmation: { by: evil, on: evil, evidence: evil },
        },
      ],
      decisions: [{ what: evil, by: evil, on: evil }],
      scope: { checked: [evil], notChecked: [evil] },
      openTasks: [{ text: evil, owner: evil, due: evil }],
      roles: [{ role: evil, task: evil }],
      nextDate: { on: evil, meaning: evil },
    });
    expect(html).not.toContain('<img');
    // eslint-disable-next-line no-control-regex
    expect(html).not.toMatch(/[\u202A-\u202E\u2066-\u2069\u200B-\u200F\u0000-\u0008\u000B-\u001F]/);
    expect(html).toContain('&lt;img src=x onerror=alert(1)&gt;&quot;&#39;&#96;&amp;abcde');
    // The page-margin text is a CSS string: no way out of the quotes or the style element.
    const css = html.slice(html.indexOf('<style>') + 7, html.indexOf('</style>'));
    expect(css).not.toContain('<');
    expect(css).toContain('\\22 ');
  });

  it('lets long unbroken strings wrap and keeps rows whole', () => {
    const html = renderClientReportHtml(base);
    expect(html).toContain('overflow-wrap:break-word');
    expect(html).toContain('table-layout:fixed');
    expect(html).toContain('tr{break-inside:avoid');
    expect(html).toContain('thead{display:table-header-group}');
  });

  it('reads well with empty lists and missing values', () => {
    const html = renderClientReportHtml({
      ...base,
      changesCompared: false,
      changes: [],
      openCount: 0,
      results: [],
      items: [],
      decisions: [],
      openTasks: [],
      roles: [],
      nextDate: null,
      scope: { checked: [], notChecked: [] },
      client: '',
    });
    for (const text of [
      'Nie porównywano',
      'nie zawiera pozycji',
      'Brak decyzji',
      'Nic nie czeka',
      'Nie zapisano ról',
      'Nie wyznaczono kolejnej daty',
      'To nie znaczy, że wszystko sprawdzono',
    ]) {
      expect(html).toContain(text);
    }
    expect(html).not.toContain('undefined');
    expect(html).not.toContain('null');
  });

  it('tells the reader to compare the checksum with one received separately', () => {
    const html = renderClientReportHtml(base);
    expect(html).toContain('sumą, którą dostałeś osobno');
    // the option is for whoever runs the program: it stands in the technical appendix
    expect(html).not.toContain('--manifest-sha256');
    expect(html).toContain('podmienione razem z manifestem');
    expect(html).toContain('nie dowodzi, że dostawca usunął dane');
  });

  it('says "not compared" unless a comparison was made', () => {
    const none = { ...base, changesCompared: false, changes: [] };
    expect(renderClientReportHtml(none)).toContain('Nie porównywano z poprzednim raportem');
    expect(renderClientReportHtml(none)).not.toContain('nie zapisano zmian');
    const compared = renderClientReportHtml({ ...none, changesCompared: true });
    expect(compared).toContain('nie zapisano zmian');
  });

  it('is called a report of changes only where changes are in it', () => {
    const both = renderClientReportHtml(base);
    expect(both).toContain('<h1>Raport zmian i realizacji wniosku</h1>');
    const request = renderClientReportHtml({ ...base, changesCompared: false, changes: [] });
    expect(request).toContain('<title>Raport realizacji wniosku</title>');
    expect(request).toContain('<h1>Raport realizacji wniosku</h1>');
    expect(request).not.toContain('Raport zmian');
  });

  it('gives both tables the name of their heading', () => {
    const html = renderClientReportHtml(base);
    expect(html).toContain('<table aria-labelledby="s-open">');
    expect(html).toContain('<table aria-labelledby="s-items">');
    expect(renderClientReportHtml({ ...base, openTasks: [], items: [] })).not.toContain('<table');
  });

  it('says of a signature only what holds without seeing the files beside the page', () => {
    const html = renderClientReportHtml(base);
    expect(html).toContain(
      'Bez podpisu (osobny plik podpis-manifest) nic nie potwierdza, kto raport wystawił',
    );
    expect(html).toContain('porównaj jego odcisk z odciskiem podanym Ci osobno');
    expect(html).not.toMatch(/raport (jest|został) podpisany/i);
  });

  it('shows the real number of open tasks in the banner and puts them first', () => {
    const html = renderClientReportHtml(base);
    expect(html).toContain('Otwarte zadania: 1.');
    expect(html.indexOf('s-open')).toBeLessThan(html.indexOf('s-changes'));
  });

  it('says that no erasure was asked for instead of listing empty systems', () => {
    const none = { ...base, erasureRequested: false, items: [], decisions: [] };
    const html = renderClientReportHtml(none);
    expect(html).toContain('Usunięcie danych nie było częścią tego wniosku');
    expect(renderClientReportHtml({ ...none, state: 'closed' })).toContain(
      'Wszystkie żądania spełniono.',
    );
    for (const text of ['nie zawiera pozycji', 'Zakres sprawdzenia', 'Brak decyzji', 'Pozycje:'])
      expect(html).not.toContain(text);
    // Results that are there all the same are never hidden.
    expect(renderClientReportHtml({ ...none, items: base.items })).toContain('Zapisane karty');
  });

  it('never shows a case that ended without the work as done', () => {
    const html = renderClientReportHtml({
      ...base,
      state: 'closed_unfulfilled',
      openCount: 0,
      openTasks: [],
      results: [
        {
          right: 'Prawo do usunięcia danych',
          result: 'wykonano częściowo',
          fulfilled: false,
          reason: 'dostawca odmówił wykonania',
        },
      ],
      items: [{ label: 'Transakcje', system: 'P24', status: 'not_done', text: 'x' }],
    });
    expect(html).toContain('Zamknięte, nie wykonano w całości');
    expect(html).toContain('<b>wykonano częściowo</b> (dostawca odmówił wykonania)');
    expect(html).toContain('Nie wykonano</span>');
    expect(html).toContain('niewykonane: 1');
    expect(html).not.toContain('Każda pozycja jest wykonana');
  });

  it('tells a step nobody knows about from one that waits', () => {
    const item = { label: 'Aliasy', system: 'P24', status: 'to_complete', text: 'x' } as const;
    const page = (i: ClientReport['items'][number]) =>
      renderClientReportHtml({ ...base, items: [i] });
    expect(page(item)).not.toContain('Nie wiadomo, czy to wykonano');
    expect(page({ ...item, unknown: true })).toContain('<b>Nie wiadomo, czy to wykonano.</b> x');
    expect(page({ ...item, status: 'done', unknown: true })).not.toContain(
      'Nie wiadomo, czy to wykonano',
    );
  });

  it('shows who confirmed a manual step and where the proof is', () => {
    const html = renderClientReportHtml({
      ...base,
      items: [
        {
          label: 'A',
          system: 'B',
          status: 'done',
          text: 'C',
          confirmation: { by: 'Właścicielka', on: '2026-12-10', evidence: 'plik.pdf' },
        },
      ],
    });
    expect(html).toContain('Właścicielka, 10 grudnia 2026');
    expect(html).toContain('plik.pdf');
  });

  it('keeps the status badge inside its column on screen (no overlap with the text column)', () => {
    const html = renderClientReportHtml(base);
    // Print keeps the badge on one line; on screen it may wrap and the column is wider.
    expect(html).toContain('@media screen{.badge{white-space:normal');
    expect(html).toMatch(/@media screen\{[^@]*col\.c2\{width:27%\}/);
    expect(html).toMatch(/@media screen and \(max-width:760px\)\{table,/);
  });
});

describe('what was done, what was not there, and who says so', () => {
  const row = (label: string, more: Partial<ClientReport['items'][number]>) => ({
    label,
    system: 'sklep',
    status: 'done' as const,
    text: 'x',
    ...more,
  });
  const items = [
    row('Konto', {}),
    row('Zapisane karty', { nothing: true }),
    row('Newsletter', { nothing: true }),
  ];

  it('counts a place that held nothing apart from work that was done', () => {
    const html = renderClientReportHtml({
      ...base,
      simulation: false,
      state: 'to_complete',
      items,
    });
    expect(html).toContain('wykonane: 1, nie było danych: 2.');
    expect(html.match(/Wykonane<\/span>/g)).toHaveLength(1);
    expect(html.match(/Nie było danych<\/span>/g)).toHaveLength(2);
  });

  it('says of a trial that the work was done in a trial', () => {
    const html = renderClientReportHtml({ ...base, simulation: true, state: 'simulation', items });
    expect(html).toContain('wykonane w próbie: 1, nie było danych: 2.');
    expect(html).not.toContain('Wykonane</span>');
  });

  it('names who made the report at the top, or says that nobody is named', () => {
    const issuer = 'Studio Fala <b>, opiekun projektu, biuro@studio.example';
    const html = renderClientReportHtml({ ...base, issuer });
    expect(html).toContain('<b>Przygotował:</b> Studio Fala &lt;b&gt;, opiekun projektu');
    expect(renderClientReportHtml(base)).toContain(
      '<b>Przygotował:</b> <span class="nil">nie wskazano</span>',
    );
  });

  it('lets a contact into that one text, and no PESEL, key or password', () => {
    const typed = 'Studio Fala, tel. +48 600 700 800, biuro@studio.example';
    expect(issuedBy(`  ${typed}\n`)).toEqual({ issuer: typed });
    expect(issuedBy(undefined)).toEqual({});
    for (const bad of ['Fala 44051401359', 'hasło: Zima2026!', 'x'.repeat(201)])
      expect(() => issuedBy(bad), bad).toThrow(StonekeepError);
  });
});

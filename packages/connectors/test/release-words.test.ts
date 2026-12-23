/**
 * The release report in the words of a shop owner (review of the owner's reading): a state that says what
 * blocks and what waits, one datum that is settled and open at once says why, a footer on every printed
 * page, the signature in plain words, and no word that somebody had to ask about.
 */
import { describe, expect, it } from 'vitest';
import { releaseStateWord, renderReleaseReportHtml } from '../src/report/release-html.js';
import type { ReleaseReport } from '../src/report/release.js';

const entry = (
  no: string,
  state: ReleaseReport['entries'][number]['state'],
  what: string,
  about = 'telefon (zamówienia)',
): ReleaseReport['entries'][number] => ({
  no,
  key: no,
  state,
  what,
  about,
  to: null,
  category: null,
  answers: null,
  exception: null,
  question: state === 'settled' ? null : 'Pytanie?',
});

const report = (over: Partial<ReleaseReport> = {}): ReleaseReport => ({
  version: 1,
  kind: 'release',
  simulation: false,
  title: 'Dane osobowe w nowej wersji',
  client: 'Sklep Wisła',
  project: 'sklep',
  createdOn: '2026-12-20',
  from: { label: '1.4.0', on: '2026-12-01' },
  to: { label: '1.5.0', on: '2026-12-20' },
  fromKey: '',
  scopeKey: '',
  state: 'to_decide',
  gaps: [],
  entries: [
    entry('Z1', 'open', 'Nowy odbiorca danych'),
    entry('Z2', 'open', 'Dane mogą trafić do usługi AI', 'pesel'),
  ],
  facts: [],
  since: null,
  notChecked: { new: 0, files: 0, open: 0, sentences: [] },
  next: [{ who: 'Administrator danych', what: 'odpowiada na pytania' }],
  ...over,
});

const flat = (html: string) => html.replace(/\s+/g, ' ');

describe('the state of a report with open questions', () => {
  it('says that nothing blocks, and how many questions wait, in every number', () => {
    const word = (n: number) =>
      releaseStateWord(
        report({
          entries: Array.from({ length: n }, (_, i) =>
            entry(`Z${i + 1}`, 'open', 'Nowy odbiorca danych', `d${i}`),
          ),
        }),
      );
    expect(word(1)).toContain('Nic nie blokuje, ale 1 pytanie czeka');
    expect(word(3)).toContain('Nic nie blokuje, ale 3 pytania czekają');
    expect(word(5)).toContain('Nic nie blokuje, ale 5 pytań czeka');
    expect(word(22)).toContain('22 pytania czekają');
  });

  it('is printed on the page too', () => {
    expect(flat(renderReleaseReportHtml(report()))).toContain(
      'Nic nie blokuje, ale 2 pytania czekają',
    );
  });

  it('does not say it when something is stopped, or the report is incomplete', () => {
    const stopped = report({
      state: 'stopped',
      entries: [entry('Z1', 'stopped', 'Nowy odbiorca danych')],
    });
    expect(releaseStateWord(stopped)).not.toContain('Nic nie blokuje');
    expect(releaseStateWord(report({ state: 'incomplete', gaps: ['x'] }))).not.toContain(
      'Nic nie blokuje',
    );
    expect(renderReleaseReportHtml(stopped)).not.toContain('Nic nie blokuje');
  });
});

describe('one datum, two lists', () => {
  const both = report({
    entries: [
      entry('Z1', 'open', 'Nowy odbiorca danych'),
      entry('Z2', 'settled', 'Nowe dane'),
      entry('Z3', 'open', 'Dane mogą trafić do usługi AI', 'pesel'),
    ],
  });

  it('gives the reason beside both entries', () => {
    const html = flat(renderReleaseReportHtml(both));
    expect(html).toContain('Dlaczego dwa razy');
    expect(html).toContain('te same dane są też na liście ustalonych (Z2)');
    expect(html).toContain('ta sama pozycja jest też wśród pytań (Z1)');
    expect(html).toContain('Nowy odbiorca danych');
  });

  it('says nothing of the kind where no datum stands in both', () => {
    expect(renderReleaseReportHtml(report())).not.toContain('Dlaczego dwa razy');
  });
});

describe('the page itself', () => {
  const html = renderReleaseReportHtml(report());

  it('puts client, version and date in the footer of every printed page', () => {
    expect(html).toMatch(/@bottom-left\{content:"Sklep Wisła · wersja 1\.5\.0 · 20 grudnia 2026"/);
    expect(html).toContain('@top-left{content:"Dane osobowe w nowej wersji"');
  });

  it('speaks of the signature in words for somebody without a command line', () => {
    const t = flat(html);
    expect(t).toContain('Czy raport jest podpisany');
    expect(t).toContain(
      'podpis pokazuje, którym kluczem go podpisano i że nic w nim nie zmieniono',
    );
    expect(t).toContain('nie pokazuje, że to najnowszy raport');
    expect(t).toContain('odcisk klucza');
  });

  it('keeps the words that had to be asked about out of the page', () => {
    const answered = {
      ...entry('Z1', 'open', 'Nowe dane'),
      answers: { purpose: 'a', owner: 'b', recipients: 'c', retention: 'd', noticeReview: 'e' },
    };
    const t = renderReleaseReportHtml(
      report({ entries: [answered], notChecked: { new: 2, files: 0, open: 0, sentences: [] } }),
    );
    expect(t).not.toContain('Nowe miejsca bez sprawdzenia');
    expect(t).not.toContain('>Informacja dla osób<');
    expect(t).toContain('Dane, tabele i pliki, których nikt jeszcze nie przejrzał: 2');
    expect(t).toContain('Tekst dla osób, których dane dotyczą');
  });
});

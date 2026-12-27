/** Which fact of the tool answers which question. A wrong offer is worse than none. */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { questionnaire as qn } from '../src/index.js';

interface Case {
  id: string;
  text: string;
  must: string[];
  may: string[];
}
const setOf = (n: number): Case[] =>
  JSON.parse(
    readFileSync(new URL(`../eval/ankieta/zestaw-${n}.json`, import.meta.url), 'utf8'),
  ) as Case[];

describe('what a question asks for', () => {
  it.each([
    ['Jakie dane osobowe klientów są zapisywane w systemie?', ['mapa-danych']],
    ['Komu przekazywane są dane?', ['odbiorcy']],
    ['Czy numery PESEL są zapisywane w logach?', ['dziennik']],
    ['W jakim celu zbierają Państwo dane pracowników?', ['polityka']],
    ['Jak długo przechowują Państwo dane klientów?', ['retencja', 'dokument:okresy']],
    ['Czy prowadzą Państwo rejestr czynności przetwarzania (art. 30 RODO)?', ['rejestr']],
  ])('%s', (text, facts) => {
    expect(qn.factsAsked(text).sort()).toEqual([...facts].sort());
  });

  it.each([
    'Czy logowanie do danych klientów wymaga drugiego składnika?',
    'Jak szybko usuwają Państwo podatności w bibliotekach?',
    'Kto ma dostęp do danych produkcyjnych i kiedy przejrzano uprawnienia?',
    'Kto przegląda logi i jak długo je przechowujecie?',
    'W jakim kraju stoją serwery, na których są zapisane dane naszych studentów?',
    'Czy dane w bazie są szyfrowane i kto ma klucze?',
    'Czy w ostatnim roku doszło do naruszenia ochrony danych?',
    'Czy odtwarzali Państwo dane z kopii zapasowej?',
    'Jak weryfikują Państwo podwykonawców, którym powierzają dane?',
    'Jakie środki bezpieczeństwa fizycznego chronią dane?',
  ])('nothing fits: %s', (text) => {
    expect(qn.factsAsked(text)).toEqual([]);
  });

  // read and repaired after their first look: these guard against regressions and measure nothing
  it.each([
    [1, 0],
    [2, 2],
  ])('set %i keeps its number of questions with a wrong offer: %i', (n, most) => {
    const wrong = setOf(n).filter((q) =>
      qn.factsAsked(q.text).some((f) => !q.must.includes(f) && !q.may.includes(f)),
    );
    expect(wrong.map((q) => q.id).length).toBeLessThanOrEqual(most);
    const missed = setOf(n).filter((q) => q.must.length > 0 && qn.factsAsked(q.text).length === 0);
    expect(missed.length).toBeLessThanOrEqual(1);
  });
});

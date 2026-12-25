// Sentences a first-time user read: grammar by the number of rows, the next step after a stop for
// questions, and reasons of the engine and of `setup` that stood in English in Polish output.
import { expect, it } from 'vitest';
import { reasonPl } from '../src/parser-pl.js';
import { shop, TWO } from './shop-run.js';

const s = shop('sentences');

it('one invoice "wygląda", and after a stop for questions the next step is to answer them', async () => {
  const url = await s.start(
    `${TWO} CREATE TABLE faktury (id int PRIMARY KEY, klient_id int NOT NULL REFERENCES klienci, numer_faktury text, kwota_brutto numeric); INSERT INTO faktury VALUES (1,1,'FV/1',10);`,
  );
  const said = (await s.run(url, ['delete', '--subject-env', 'KTO'])).out.replace(/\s+/g, ' ');
  expect(said).toContain('faktury: 1 wiersz, który wygląda na dokumenty księgowe.');
  // the plan shows the invoice as deleted until somebody answers, so it may not claim the first answer
  expect(said).toContain('Plan poniżej policzono bez odpowiedzi');
  expect(said).toMatch(/usuń faktury 1 wiersz/);
  expect(said).toMatch(/Zatrzymano: Ktoś musi najpierw rozstrzygnąć/);
  expect(said).not.toContain('ten system nie został jeszcze obsłużony');
  expect(said).toMatch(
    /Następny krok: Odpowiedz na pytania[^.]*, potem uruchom polecenie ponownie \((postgres|MySQL|MariaDB)\)/,
  );
}, 240_000);

it('reasons written by the program are said in Polish; words of a person stay as they are', () => {
  expect(reasonPl('the CHECK constraint klienci_email_check refuses a placeholder')).toBe(
    'ograniczenie CHECK klienci_email_check nie przyjmuje wartości zastępczej',
  );
  expect(reasonPl('the unique index klienci_email_key refuses a second placeholder')).toBe(
    'indeks unikalny klienci_email_key nie przyjmuje drugiej takiej samej wartości zastępczej',
  );
  expect(reasonPl('the type adres_email refuses a placeholder')).toBe(
    'typ adres_email nie przyjmuje wartości zastępczej',
  );
  expect(
    reasonPl('Accounting records are usually subject to statutory retention (verify the period)'),
  ).toBe(
    'dokumenty księgowe zwykle trzeba przechowywać przez okres wymagany prawem (sprawdź, jaki)',
  );
  expect(reasonPl('ustawa o rachunkowości, 5 lat')).toBe('ustawa o rachunkowości, 5 lat');
});

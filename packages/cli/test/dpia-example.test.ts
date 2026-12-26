/**
 * The example of the shop Rumianek, carried through as its README says: pre-check, risks, document, and
 * then a change of the code that makes a part of the assessment older than the project. The files of the
 * example are what these steps write; `STONEKEEP_WRITE_EXAMPLE=1` makes them again.
 */
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { main, type Io } from '../src/index.js';

const example = fileURLToPath(new URL('../../../examples/sklep-rumianek/', import.meta.url));
const write = process.env['STONEKEEP_WRITE_EXAMPLE'] === '1';
const DAY = ['--date', '2026-12-21'];
let dir: string;

async function run(...argv: string[]) {
  let out = '';
  let err = '';
  const io: Io = { stdout: (t) => (out += t), stderr: (t) => (err += t), cwd: dir, env: {} };
  const code = await main(argv, io);
  return { code, out, err };
}
const dpia = (...argv: string[]) => run('dpia', ...argv, ...DAY);
const text = (file: string): string => readFileSync(join(dir, file), 'utf8').replace(/\r\n/g, '\n');
const committed = (file: string): string =>
  readFileSync(join(example, file), 'utf8').replace(/\r\n/g, '\n');

/** The commands of the README, in its order. */
export const STEPS: readonly (readonly string[])[] = [
  [
    'kryterium',
    'zlecenia-nfz',
    'duza-skala',
    'nie',
    '--role',
    'kierownik sklepu',
    '--uwaga',
    'około 400 zleceń rocznie, jeden sklep',
  ],
  [
    'kryterium',
    'zlecenia-nfz',
    'osoby-wymagajace-ochrony',
    'tak',
    '--role',
    'kierownik sklepu',
    '--uwaga',
    'pacjenci, w tym osoby starsze',
  ],
  ['kryterium', 'zlecenia-nfz', 'pozostale', 'nie', '--role', 'kierownik sklepu'],
  [
    'potrzeba',
    'zlecenia-nfz',
    'tak',
    '--role',
    'właściciel sklepu',
    '--reason',
    'Dane o zdrowiu i osoby wymagające szczególnej opieki: dwa różne kryteria. Oceny nie robi za nas inspektor; przeprowadza ją kierownik sklepu, decyduję ja.',
  ],
  ['kryterium', 'zamowienia', 'pozostale', 'nie', '--role', 'kierownik sklepu'],
  [
    'potrzeba',
    'zamowienia',
    'nie',
    '--role',
    'właściciel sklepu',
    '--reason',
    'Zwykła sprzedaż wysyłkowa, żadne kryterium nie jest spełnione.',
  ],
  ['kryterium', 'newsletter', 'pozostale', 'nie', '--role', 'kierownik sklepu'],
  [
    'potrzeba',
    'newsletter',
    'nie',
    '--role',
    'właściciel sklepu',
    '--reason',
    'Sam adres e-mail, za zgodą; żadne kryterium nie jest spełnione.',
  ],
  [
    'odpowiedz',
    'zlecenia-nfz',
    'opis',
    'Dane pochodzą z dwóch źródeł: numer zlecenia i PESEL podaje pacjent albo osoba, którą upoważnił, a treść zlecenia (w tym rozpoznanie) sklep pobiera z systemu NFZ. Zlecenie wystawia osoba uprawniona, np. lekarz; NFZ je potwierdza i rozlicza refundację. Sklep wydaje wyrób i przekazuje NFZ dane o realizacji. Baza działa u dostawcy hostingu, panel zleceń jest częścią platformy sklepu; obaj dostawcy przetwarzają dane na podstawie umów powierzenia. Dostęp do zleceń mają dwie osoby z obsługi. Dane są usuwane po 5 latach od końca roku realizacji.',
    '--role',
    'kierownik sklepu',
  ],
  [
    'odpowiedz',
    'zlecenia-nfz',
    'skala',
    'Około 400 zleceń rocznie, klienci z jednego województwa. Pacjent nie ma wpływu na zakres danych: określa go wzór zlecenia.',
    '--role',
    'kierownik sklepu',
  ],
  [
    'odpowiedz',
    'zlecenia-nfz',
    'tajemnica',
    'Zlecenia obsługują dwie osoby, które podpisały zobowiązanie do zachowania poufności. Przepisu, z którego wynikałaby ich tajemnica zawodowa, nie umiem wskazać. Pytanie do inspektora: czy lit. h jest tu właściwą przesłanką.',
    '--role',
    'kierownik sklepu',
  ],
  [
    'odpowiedz',
    'zlecenia-nfz',
    'drogi',
    'Raportu stonekeep flows jeszcze nie ma. Programista przejrzał kod 14 grudnia 2026 r.: dane zlecenia nie trafiają do logów ani do wiadomości e-mail; wiadomość do pacjenta zawiera tylko numer zamówienia. Poza bazą dane idą wyłącznie do systemu NFZ.',
    '--role',
    'kierownik sklepu',
  ],
  [
    'odpowiedz',
    'zlecenia-nfz',
    'niezbednosc',
    'PESEL, rozpoznanie i numer zlecenia są wymagane do rozliczenia refundacji. Nie zbieramy niczego poza treścią zlecenia, a okres 5 lat wynika z rozliczeń z NFZ.',
    '--role',
    'kierownik sklepu',
  ],
  [
    'odpowiedz',
    'zlecenia-nfz',
    'prawa',
    'Klauzula informacyjna jest przy formularzu zlecenia. Wnioski osób obsługuje kierownik sklepu; usunięcie przed upływem 5 lat nie jest możliwe z powodu obowiązku rozliczeniowego.',
    '--role',
    'kierownik sklepu',
  ],
  [
    'odpowiedz',
    'zlecenia-nfz',
    'opinie-osob',
    'Nie pytano pacjentów: zakres danych wynika z przepisów o refundacji i sklep nie może go zmienić.',
    '--role',
    'kierownik sklepu',
  ],
  [
    'ryzyko',
    'zlecenia-nfz',
    'nieuprawniony-dostep',
    '--prawdopodobienstwo',
    '3',
    '--waga',
    '3',
    '--srodek',
    'logowanie dwuetapowe do panelu',
    '--srodek',
    'dostęp do zleceń tylko dla dwóch osób',
    '--po-prawdopodobienstwo',
    '2',
    '--po-waga',
    '3',
    '--role',
    'kierownik sklepu',
  ],
  [
    'ryzyko',
    'zlecenia-nfz',
    'niepozadana-zmiana',
    '--prawdopodobienstwo',
    '2',
    '--waga',
    '2',
    '--srodek',
    'historia zmian zlecenia: błąd widać i można go cofnąć',
    '--po-prawdopodobienstwo',
    '2',
    '--po-waga',
    '1',
    '--role',
    'kierownik sklepu',
  ],
  [
    'ryzyko',
    'zlecenia-nfz',
    'utrata-danych',
    '--prawdopodobienstwo',
    '2',
    '--waga',
    '3',
    '--srodek',
    'codzienna szyfrowana kopia zapasowa, odtwarzana próbnie co kwartał',
    '--po-prawdopodobienstwo',
    '2',
    '--po-waga',
    '1',
    '--role',
    'kierownik sklepu',
  ],
  [
    'ryzyko',
    'zlecenia-nfz',
    'zdrowie',
    '--prawdopodobienstwo',
    '2',
    '--waga',
    '4',
    '--srodek',
    'rozpoznanie widoczne tylko w widoku zlecenia, nie na liście',
    '--po-prawdopodobienstwo',
    '1',
    '--po-waga',
    '4',
    '--role',
    'kierownik sklepu',
  ],
  [
    'ryzyko',
    'zlecenia-nfz',
    'tozsamosc',
    '--prawdopodobienstwo',
    '3',
    '--waga',
    '3',
    '--srodek',
    'PESEL zamaskowany w panelu poza chwilą rozliczenia',
    '--srodek',
    'szyfrowanie kolumny z numerem PESEL',
    '--termin',
    '2027-03-31',
    '--odpowiada',
    'programista',
    '--dzis-prawdopodobienstwo',
    '2',
    '--dzis-waga',
    '3',
    '--po-prawdopodobienstwo',
    '1',
    '--po-waga',
    '3',
    '--role',
    'kierownik sklepu',
  ],
  [
    'ryzyko',
    'zlecenia-nfz',
    'dane-wrazliwe-u-odbiorcy',
    '--prawdopodobienstwo',
    '2',
    '--waga',
    '3',
    '--srodek',
    'umowy powierzenia z dostawcą hostingu i z dostawcą platformy',
    '--srodek',
    'NFZ dostaje tylko dane wymagane do rozliczenia',
    '--po-prawdopodobienstwo',
    '1',
    '--po-waga',
    '3',
    '--role',
    'kierownik sklepu',
  ],
  [
    'ryzyko',
    'zlecenia-nfz',
    '--dodaj',
    'Osoba odbierająca wyrób dowiaduje się o rozpoznaniu pacjenta',
    '--skutek',
    'Ktoś z rodziny albo sąsiad poznaje chorobę pacjenta wbrew jego woli.',
    '--prawdopodobienstwo',
    '2',
    '--waga',
    '3',
    '--srodek',
    'na dokumencie wydania nie ma rozpoznania ani numeru PESEL',
    '--po-prawdopodobienstwo',
    '1',
    '--po-waga',
    '3',
    '--role',
    'kierownik sklepu',
  ],
  ['ryzyko', 'zlecenia-nfz', '--innych-nie-ma', '--role', 'kierownik sklepu'],
  [
    'iod',
    'zlecenia-nfz',
    'Zalecam: 1) potwierdzić u prawnika przesłankę z art. 9 ust. 2, bo sklep nie jest podmiotem leczniczym; 2) przegląd uprawnień do zleceń co pół roku; 3) pseudonimizację rozpoznań w bazie.',
    '--role',
    'IOD',
  ],
  [
    'stanowisko',
    'zlecenia-nfz',
    'czesciowo',
    '--role',
    'właściciel sklepu',
    '--reason',
    'Zalecenia 1 i 2 przyjmujemy: opinia prawna do 31 stycznia 2027 r., przegląd uprawnień w czerwcu i grudniu. Zalecenia 3 nie przyjmujemy teraz: platforma sklepu nie pozwala trzymać rozpoznań osobno; wrócimy do tego przy przeglądzie oceny.',
  ],
  [
    'konsultacje',
    'zlecenia-nfz',
    'nie',
    '--role',
    'właściciel sklepu',
    '--reason',
    'Ujawnienie rozpoznania miałoby skutek nieodwracalny (waga 4), ale rozpoznanie widzą dwie osoby i tylko w widoku zlecenia. Do 31 marca 2027 r. PESEL nie jest szyfrowany w bazie; uwzględnia to wartość na dziś. Żadne ryzyko nie ma dziś obu wartości co najmniej 3.',
  ],
  ['zakoncz', 'zlecenia-nfz', '--role', 'właściciel sklepu'],
  ['przeglad', 'zlecenia-nfz', '--do', '2027-12-21', '--role', 'właściciel sklepu'],
  ['przeglad', 'zamowienia', '--do', '2027-12-21', '--role', 'właściciel sklepu'],
  ['przeglad', 'newsletter', '--do', '2027-12-21', '--role', 'właściciel sklepu'],
];

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), 'stonekeep-rumianek-'));
  cpSync(join(example, 'projekt'), dir, { recursive: true });
  rmSync(join(dir, 'stonekeep.dpia.yaml'), { force: true });
  rmSync(join(dir, 'stonekeep-datamap.json'), { force: true });
  expect((await run('scan')).code).toBe(0);
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));

describe('the example of the shop Rumianek', () => {
  it('starts with what the facts say and nothing more', async () => {
    const first = await dpia('wstepna', 'zlecenia-nfz');
    expect(first.out).toContain('Wstępna ocena: brak odpowiedzi');
    expect(first.out).toContain('[tak] dane-wrazliwe');
    expect(first.out).toContain('zlecenia_nfz.rozpoznanie_choroby');
    expect((await dpia('sprawdz')).code).toBe(4);
  });

  it('carries the assessment through; closing is refused while an answer is missing', async () => {
    for (const step of STEPS) {
      if (step[0] === 'zakoncz') {
        // one step before the end: the question of Art. 36 is answered, the rest too
        const early = await dpia('dokument', 'zlecenia-nfz');
        expect(early.out).not.toContain('Ocena zakończona');
        expect(early.out).toContain('Brak decyzji. Ocena nie jest zakończona.');
      }
      const r = await dpia(...step);
      expect(r, step.join(' ')).toMatchObject({ code: 0 });
    }
    expect(await dpia('sprawdz')).toMatchObject({ code: 0 });
    const doc = await dpia('dokument', 'zlecenia-nfz', '-o', 'ocena-zlecenia-nfz.md');
    expect(doc.code).toBe(0);
    expect(text('ocena-zlecenia-nfz.md')).toContain(
      '**Ocena zakończona warunkowo: jeden środek ma zacząć działać do 2027-03-31.**',
    );
    expect((await dpia('dokument', 'zlecenia-nfz', '-o', 'ocena-zlecenia-nfz.html')).code).toBe(0);
    const html = text('ocena-zlecenia-nfz.html');
    expect(html).toContain('<!doctype html>');
    expect(html).not.toMatch(/<script|https?:\/\//);
    if (write)
      for (const file of [
        'stonekeep.dpia.yaml',
        'stonekeep-datamap.json',
        'ocena-zlecenia-nfz.md',
        'ocena-zlecenia-nfz.html',
      ])
        writeFileSync(join(example, 'projekt', file), text(file));
    expect(text('stonekeep.dpia.yaml')).toBe(committed('projekt/stonekeep.dpia.yaml'));
    expect(text('stonekeep-datamap.json')).toBe(committed('projekt/stonekeep-datamap.json'));
    expect(text('ocena-zlecenia-nfz.md')).toBe(committed('projekt/ocena-zlecenia-nfz.md'));
  });

  it('after a change of the code says which parts are older than the project, and why', async () => {
    cpSync(join(example, 'zmiana/002_orzeczenie.sql'), join(dir, 'migracje/002_orzeczenie.sql'));
    expect((await run('scan')).code).toBe(0);
    const r = await dpia('sprawdz');
    if (write) writeFileSync(join(example, 'po-zmianie.txt'), r.out);
    expect(r.code).toBe(1);
    expect(r.out.replace(/\r\n/g, '\n')).toBe(committed('po-zmianie.txt'));
    // the health column is of a category that was there; the bank account brings a new one
    expect(r.out).toContain(
      'nowa kolumna zlecenia_nfz.stopien_niepelnosprawnosci w kategorii, która już tu była',
    );
    expect(r.out).toContain(
      'nowa kolumna zlecenia_nfz.numer_rachunku_bankowego wnosi kategorię danych',
    );
    expect(r.out).toMatch(/Bez zmian, nadal aktualne \(\d+\): .*prawa.*ryzyko:tozsamosc/);
    // the other activities are not touched
    expect(r.out).toMatch(
      /zamowienia: Realizacja zamówień\n {2}oceny nie przeprowadzamy \(decyzja aktualna\)/,
    );
    const doc = await dpia('dokument', 'zlecenia-nfz');
    expect(doc.out).toContain('**Do ponownego przejrzenia.**');
    expect(doc.out).not.toContain('**Ocena zakończona');
    expect(doc.out).toContain('Decyzja wymaga potwierdzenia');
  });
});

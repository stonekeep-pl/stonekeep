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
  // 1. is an assessment needed?
  [
    'kryterium',
    'zlecenia-nfz',
    'duza-skala',
    'nie',
    '--role',
    'IOD',
    '--uwaga',
    'około 400 zleceń rocznie, jeden sklep',
  ],
  [
    'kryterium',
    'zlecenia-nfz',
    'osoby-wymagajace-ochrony',
    'tak',
    '--role',
    'IOD',
    '--uwaga',
    'pacjenci, w tym osoby starsze',
  ],
  ['kryterium', 'zlecenia-nfz', 'pozostale', 'nie', '--role', 'IOD'],
  [
    'potrzeba',
    'zlecenia-nfz',
    'tak',
    '--role',
    'właściciel sklepu',
    '--reason',
    'Dane o zdrowiu pacjentów, czyli osób wymagających szczególnej opieki: dwa kryteria z wytycznych WP 248.',
  ],
  ['kryterium', 'zamowienia', 'pozostale', 'nie', '--role', 'IOD'],
  [
    'potrzeba',
    'zamowienia',
    'nie',
    '--role',
    'właściciel sklepu',
    '--reason',
    'Zwykła sprzedaż wysyłkowa, żadne kryterium nie jest spełnione.',
  ],
  ['kryterium', 'newsletter', 'pozostale', 'nie', '--role', 'IOD'],
  [
    'potrzeba',
    'newsletter',
    'nie',
    '--role',
    'właściciel sklepu',
    '--reason',
    'Sam adres e-mail, za zgodą; żadne kryterium nie jest spełnione.',
  ],
  // 2. what only a person knows
  [
    'odpowiedz',
    'zlecenia-nfz',
    'opis',
    'Pacjent albo osoba przez niego upoważniona podaje numer zlecenia i PESEL. Sklep pobiera zlecenie z systemu NFZ, wydaje wyrób i rozlicza refundację. Dostęp mają dwie osoby z obsługi zleceń.',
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
    'niezbednosc',
    'PESEL, rozpoznanie i numer zlecenia są wymagane do rozliczenia refundacji. Nie zbieramy niczego poza treścią zlecenia.',
    '--role',
    'IOD',
  ],
  [
    'odpowiedz',
    'zlecenia-nfz',
    'prawa',
    'Klauzula informacyjna jest przy formularzu zlecenia. Wnioski osób obsługuje kierownik sklepu; usunięcie przed upływem 5 lat nie jest możliwe z powodu obowiązku rozliczeniowego.',
    '--role',
    'IOD',
  ],
  [
    'odpowiedz',
    'zlecenia-nfz',
    'opinie-osob',
    'Nie pytano pacjentów: zakres danych wynika z przepisów o refundacji i sklep nie może go zmienić.',
    '--role',
    'IOD',
  ],
  // 3. risks to people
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
    'IOD',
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
    'historia zmian zlecenia',
    '--po-prawdopodobienstwo',
    '1',
    '--po-waga',
    '2',
    '--role',
    'IOD',
  ],
  [
    'ryzyko',
    'zlecenia-nfz',
    'utrata-danych',
    '--prawdopodobienstwo',
    '2',
    '--waga',
    '2',
    '--srodek',
    'codzienna szyfrowana kopia zapasowa',
    '--po-prawdopodobienstwo',
    '1',
    '--po-waga',
    '2',
    '--role',
    'IOD',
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
    'IOD',
  ],
  [
    'ryzyko',
    'zlecenia-nfz',
    'tozsamosc',
    '--prawdopodobienstwo',
    '2',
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
    '--po-prawdopodobienstwo',
    '1',
    '--po-waga',
    '3',
    '--role',
    'IOD',
  ],
  [
    'ryzyko',
    'zlecenia-nfz',
    'dane-wrazliwe-u-odbiorcy',
    '--nie-dotyczy',
    '--reason',
    'Jedynym odbiorcą jest NFZ, który i tak wystawił zlecenie i ma te dane.',
    '--role',
    'IOD',
  ],
  // 4. the officer, Art. 36, the decision
  [
    'iod',
    'zlecenia-nfz',
    'Bez zastrzeżeń. Zalecam przegląd uprawnień do zleceń co pół roku.',
    '--role',
    'IOD',
  ],
  [
    'konsultacje',
    'zlecenia-nfz',
    'nie',
    '--role',
    'właściciel sklepu',
    '--reason',
    'Po zastosowaniu środków żadne ryzyko nie ma jednocześnie istotnego prawdopodobieństwa i istotnej wagi.',
  ],
  ['zakoncz', 'zlecenia-nfz', '--role', 'właściciel sklepu'],
  // 5. the day of the next review (Art. 35(11))
  ['przeglad', 'zlecenia-nfz', '--do', '2027-12-21', '--role', 'IOD'],
  ['przeglad', 'zamowienia', '--do', '2027-12-21', '--role', 'IOD'],
  ['przeglad', 'newsletter', '--do', '2027-12-21', '--role', 'IOD'],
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
    expect(text('ocena-zlecenia-nfz.md')).toContain('**Ocena zakończona.**');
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
    expect(doc.out).not.toContain('**Ocena zakończona.**');
    expect(doc.out).toContain('Decyzja wymaga potwierdzenia');
  });
});

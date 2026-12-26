/**
 * The audit of the shop Rumianek, carried through by commands: every control point answered, three
 * findings, one corrective action accepted, the closing, the report. Then a change of the code and a
 * deadline that passes. The files of the example are what these steps write;
 * `STONEKEEP_WRITE_EXAMPLE=1` makes them again.
 */
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { audit } from '@stonekeep/core';
import { main, type Io } from '../src/index.js';

const example = fileURLToPath(new URL('../../../examples/sklep-rumianek/', import.meta.url));
const write = process.env['STONEKEEP_WRITE_EXAMPLE'] === '1';
const AUDIT_DAY = '2026-12-22';
const LATER = '2027-01-15';
const FILES = ['stonekeep.audyt.yaml', 'audyt.md', 'audyt.html'];
let dir: string;

async function run(...argv: string[]) {
  let out = '';
  let err = '';
  const io: Io = { stdout: (t) => (out += t), stderr: (t) => (err += t), cwd: dir, env: {} };
  const code = await main(argv, io);
  return { code, out, err };
}
const audyt = (day: string, ...argv: string[]) => run('audyt', ...argv, '--date', day);
const text = (file: string): string => readFileSync(join(dir, file), 'utf8').replace(/\r\n/g, '\n');
const committed = (file: string): string =>
  readFileSync(join(example, file), 'utf8').replace(/\r\n/g, '\n');

type Answer = readonly [id: string, result: string, words: string];

/** What the inspector of the invented shop answered. `s` fulfilled, `c` partly, `n` not, `x` not applicable. */
export const ANSWERS: readonly Answer[] = [
  [
    'podstawa-prawna',
    's',
    'Rejestr czynności: każda z trzech czynności ma podstawę; przegląd rejestru z grudnia 2026 r.',
  ],
  [
    'zgoda',
    'c',
    'Formularz newslettera zapisuje dzień zgody, a link do wypisania jest w stopce każdej wiadomości.',
  ],
  [
    'dane-szczegolne',
    's',
    'Rejestr czynności, czynność zlecenia-nfz: wyjątek z art. 9 ust. 2 lit. h; podstawą są przepisy o refundacji wyrobów medycznych.',
  ],
  [
    'minimalizacja',
    's',
    'Przegląd pól z mapy danych z grudnia 2026 r.: notatka w folderze „RODO”, każda grupa pól ma opisany cel.',
  ],
  [
    'polityki',
    'c',
    'Dokument „Zasady ochrony danych w sklepie” w folderze „RODO”: dostęp, uprawnienia, naruszenia, żądania osób.',
  ],
  [
    'klauzula',
    's',
    'Klauzule przy rejestracji, zamówieniu, zleceniu NFZ i newsletterze porównane z rejestrem 22 grudnia 2026 r.; treść w repozytorium sklepu, folder „teksty”.',
  ],
  [
    'klauzula-inne-zrodlo',
    's',
    'Dane osoby odbierającej wyrób podaje pacjent; informacja dla tej osoby jest na potwierdzeniu odbioru. Wzór w folderze „RODO”.',
  ],
  [
    'sprzeciw-marketing',
    's',
    'Pierwsza wiadomość newslettera zawiera osobny akapit o sprzeciwie; sprzeciw trafia na listę wykluczeń tego samego dnia. Zrzut wiadomości w folderze „RODO”.',
  ],
  [
    'rejestr-czynnosci',
    's',
    'Plik stonekeep.ropa.yaml bez pozycji TODO; wydruk z grudnia 2026 r. w folderze „RODO”.',
  ],
  [
    'rejestr-pokrycie',
    's',
    'Każda z czterech tabel z mapy danych ma czynność w rejestrze; sprawdzono na liście z tego punktu.',
  ],
  [
    'rejestr-przetwarzajacego',
    'x',
    'Sklep nie przetwarza danych w imieniu innych administratorów.',
  ],
  [
    'wybor-przetwarzajacych',
    's',
    'Dla firmy kurierskiej i operatora płatności: ankiety dostawców z listopada 2026 r. w folderze „Dostawcy”.',
  ],
  ['umowy-powierzenia', 'n', ''],
  ['dalsze-powierzenie', 'x', 'Sklep nie jest podmiotem przetwarzającym dla nikogo.'],
  [
    'polecenie-administratora',
    's',
    'Lista pięciu ról z dostępem do panelu, upoważnienia podpisane przy zatrudnieniu; przegląd uprawnień co pół roku, ostatni w październiku 2026 r.',
  ],
  [
    'zadania-termin',
    's',
    'Rejestr żądań w arkuszu „Żądania osób”: dwa żądania w 2026 r., odpowiedzi po 9 i po 14 dniach. Wzory odpowiedzi w folderze „RODO”.',
  ],
  [
    'dostep-kopia',
    's',
    'Próba na koncie testowym z listopada 2026 r.: dane zebrane z czterech tabel w 20 minut; wynik sprawdził kierownik sklepu.',
  ],
  [
    'sprostowanie-usuniecie',
    's',
    'Procedura usunięcia konta z listą danych, które zostają do końca okresu z rejestru; próba na koncie testowym z listopada 2026 r.',
  ],
  [
    'powiadomienie-odbiorcow',
    's',
    'Procedura usunięcia: wiadomość do firmy kurierskiej i operatora płatności według wzoru; NFZ dostaje korektę zlecenia w swoim systemie.',
  ],
  [
    'przenoszenie',
    's',
    'Eksport konta klienta do pliku JSON z panelu; przykładowy plik z konta testowego w folderze „RODO”.',
  ],
  [
    'decyzje-automatyczne',
    'x',
    'Sklep nie podejmuje decyzji bez udziału człowieka: zamówienia i zlecenia zatwierdza pracownik.',
  ],
  [
    'okresy',
    's',
    'Rejestr czynności: okres i jego powód przy każdej czynności (przepisy o rachunkowości, rozliczenie refundacji, wycofanie zgody).',
  ],
  [
    'usuwanie-po-okresie',
    's',
    'Zadanie cykliczne usuwa zamówienia i zlecenia po okresie z rejestru; ostatnie wykonanie 2 stycznia 2026 r., zapis w dzienniku zadań. Kopie zapasowe rotują co 30 dni.',
  ],
  [
    'srodki-bezpieczenstwa',
    's',
    'Opis środków w rejestrze i w dokumencie zasad; dla zleceń NFZ osobne środki opisane w ocenie skutków.',
  ],
  [
    'testowanie-srodkow',
    's',
    'Przegląd uprawnień z października 2026 r. i skan podatności sklepu z listopada 2026 r.; raporty w folderze „Bezpieczeństwo”.',
  ],
  [
    'odtwarzanie',
    's',
    'Próba odtworzenia bazy z kopii zapasowej z 14 listopada 2026 r.: 40 minut, wykonał programista, odtworzono całą bazę na serwerze testowym.',
  ],
  [
    'szkolenia',
    's',
    'Lista pięciu osób z dniem wprowadzenia; instrukcja „Co robić przy incydencie” wisi w biurze.',
  ],
  [
    'zgloszenie-naruszenia',
    's',
    'Procedura naruszeń z rolami i wzorem zgłoszenia w folderze „RODO”; próba z września 2026 r.',
  ],
  [
    'rejestr-naruszen',
    's',
    'Rejestr naruszeń w folderze „RODO”: jedno zdarzenie w 2026 r. (przesyłka do złego adresata), z oceną ryzyka i powodem niezgłoszenia.',
  ],
  [
    'zawiadomienie-osob',
    's',
    'Wzór zawiadomienia i kryteria wysokiego ryzyka w procedurze naruszeń; kanał: e-mail z adresu sklepu.',
  ],
  [
    'naruszenie-u-przetwarzajacego',
    's',
    'Umowy z firmą kurierską i operatorem płatności: zgłoszenie do sklepu w 24 godziny, kontakt po obu stronach.',
  ],
  [
    'dpia-potrzeba',
    's',
    'Plik stonekeep.dpia.yaml: wstępna ocena i decyzja właściciela sklepu dla każdej z trzech czynności.',
  ],
  [
    'dpia-wykonanie',
    's',
    'Ocena skutków dla czynności zlecenia-nfz zakończona 21 grudnia 2026 r.; dokument ocena-zlecenia-nfz.html.',
  ],
  [
    'iod-wyznaczenie',
    's',
    'Notatka z analizy art. 37 ust. 1 z marca 2026 r.; inspektor wyznaczony dobrowolnie, dokument wyznaczenia w folderze „RODO”.',
  ],
  [
    'iod-kontakt',
    's',
    'Kontakt do inspektora w stopce sklepu i w każdej klauzuli; potwierdzenie zawiadomienia Prezesa UODO w folderze „RODO”.',
  ],
  [
    'iod-pozycja',
    's',
    'Inspektor opiniuje nowych dostawców i zmiany w formularzach, podlega właścicielowi sklepu i nie pełni w sklepie innej funkcji.',
  ],
  [
    'przekazania',
    's',
    'Ankiety dostawców z listopada 2026 r.: firma kurierska i operator płatności przetwarzają dane w Polsce i w Niemczech; rejestr nie ma przekazań.',
  ],
  [
    'faza-projektowania',
    's',
    'Każda zmiana schematu przechodzi przez stonekeep check w CI; nowe pola opiniuje inspektor. Przykład: zmiana z listopada 2026 r.',
  ],
  [
    'domyslna-ochrona',
    's',
    'Przegląd formularzy z grudnia 2026 r.: telefon jest nieobowiązkowy, recenzje publikowane są bez nazwiska.',
  ],
];

const RESULT = { s: 'spelnione', c: 'czesciowo', n: 'niespelnione', x: 'nie-dotyczy' } as const;
const answerStep = ([id, r, words]: Answer): string[] => {
  const result = RESULT[r as keyof typeof RESULT];
  return [
    'ocen',
    id,
    result,
    ...(r === 'x' ? ['--reason', words] : r === 'n' ? [] : ['--dowod', words]),
    '--role',
    'IOD',
  ];
};

const FINDINGS: readonly (readonly string[])[] = [
  [
    'ustalenie',
    'zgoda',
    'Sklep zapisuje dzień zgody na newsletter, ale nie zapisuje, którą wersję treści zgody osoba widziała.',
    '--dzialanie',
    'Dodać do zapisu zgody identyfikator wersji treści.',
    '--odpowiada',
    'programista',
    '--termin',
    '2027-03-31',
    '--role',
    'IOD',
  ],
  [
    'ustalenie',
    'polityki',
    'Dokument zasad nie ma dnia ostatniego przeglądu ani osoby, która go przegląda.',
    '--dzialanie',
    'Przejrzeć dokument, dopisać dzień przeglądu i rolę odpowiedzialną za następny.',
    '--odpowiada',
    'kierownik sklepu',
    '--termin',
    '2027-01-31',
    '--role',
    'IOD',
  ],
  [
    'ustalenie',
    'umowy-powierzenia',
    'Dostawca hostingu przetwarza dane sklepu, a nie ma go wśród odbiorców w rejestrze i nie ma z nim umowy powierzenia.',
    '--dzialanie',
    'Zawrzeć umowę powierzenia z dostawcą hostingu i dopisać go do rejestru czynności.',
    '--odpowiada',
    'właściciel sklepu',
    '--termin',
    '2027-01-31',
    '--role',
    'IOD',
  ],
];

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), 'stonekeep-rumianek-audyt-'));
  cpSync(join(example, 'projekt'), dir, { recursive: true });
  for (const file of FILES) rmSync(join(dir, file), { force: true });
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));

describe('the audit of the shop Rumianek', () => {
  it('starts with facts and no answer', async () => {
    const list = await audyt(AUDIT_DAY, 'sprawdz');
    expect(list.code).toBe(4);
    expect(list.out).toContain(`Brak odpowiedzi (${audit.CONTROLS.length}):`);
    const point = await audyt(AUDIT_DAY, 'punkt', 'dane-szczegolne');
    expect(point.out).toContain('zlecenia_nfz.rozpoznanie_choroby');
    expect(point.out).toContain('[migracje/001_start.sql:');
    expect(point.out).toContain('Wynik: brak odpowiedzi');
    expect((await audyt(AUDIT_DAY, 'zakoncz', '--role', 'właściciel sklepu')).code).toBe(4);
  });

  it('is carried through by commands; closing is refused until nothing is missing', async () => {
    expect(ANSWERS.map((x) => x[0])).toEqual(audit.CONTROLS.map((c) => c.id));
    for (const answer of ANSWERS) {
      const r = await audyt(AUDIT_DAY, ...answerStep(answer));
      expect(r, answer[0]).toMatchObject({ code: 0 });
    }
    // three points say that something is wrong and no finding says what is done about it
    const early = await audyt(AUDIT_DAY, 'zakoncz', '--role', 'właściciel sklepu');
    expect(early.code).toBe(4);
    expect(early.err).toContain('bez ustalenia i działania naprawczego (3)');
    for (const finding of FINDINGS)
      expect(await audyt(AUDIT_DAY, ...finding), finding[1]).toMatchObject({ code: 0 });
    const closed = await audyt(AUDIT_DAY, 'zakoncz', '--role', 'właściciel sklepu');
    expect(closed.code).toBe(0);
    expect(closed.err).toContain('program nie sprawdził');
    expect(
      (await audyt(AUDIT_DAY, 'przeglad', '--do', '2027-12-22', '--role', 'właściciel sklepu'))
        .code,
    ).toBe(0);
    expect((await audyt(AUDIT_DAY, 'sprawdz')).code).toBe(0);

    // three weeks later one action is accepted by another role than the one that carried it out
    const done = await audyt(
      LATER,
      'wykonano',
      'polityki-1',
      '--dowod',
      'Dokument zasad w wersji z 12 stycznia 2027 r. ma dzień przeglądu i wskazuje kierownika sklepu.',
      '--role',
      'IOD',
    );
    expect(done).toMatchObject({ code: 0, err: '' });
    expect(done.out).toContain('Wynik punktu „polityki” się nie zmienił');
    expect((await audyt(LATER, 'sprawdz')).code).toBe(0);

    expect((await audyt(LATER, 'raport', '-o', 'audyt.md')).code).toBe(0);
    expect((await audyt(LATER, 'raport', '-o', 'audyt.html')).code).toBe(0);
    const md = text('audyt.md');
    expect(md).toContain('**Audyt zakończony.**');
    const html = text('audyt.html');
    expect(html).toContain('<!doctype html>');
    expect(html).not.toMatch(/<script|https?:\/\//);
    if (write) for (const file of FILES) writeFileSync(join(example, 'projekt', file), text(file));
    for (const file of FILES) expect(text(file), file).toBe(committed(`projekt/${file}`));
  });

  it('gives no score, no share and no word of compliance', () => {
    for (const file of ['audyt.md', 'audyt.html']) {
      const body = text(file).replace(/<style>[\s\S]*?<\/style>/, '');
      expect(body, file).not.toMatch(/\d\s*%|procent|punktacj|ocena ogólna|wynik ogólny/i);
      expect(body, file).not.toMatch(/zgodn[yaie]+ z RODO|spełnia wymagania RODO/i);
      expect(body, file).not.toContain('—');
      expect(body, file).toContain('nie certyfikuje i nie poświadcza zgodności z przepisami');
    }
  });

  it('after a change of the code and a passed deadline says what is old and what is late', async () => {
    cpSync(join(example, 'zmiana/002_orzeczenie.sql'), join(dir, 'migracje/002_orzeczenie.sql'));
    expect((await run('scan')).code).toBe(0);
    const r = await audyt('2027-03-05', 'sprawdz');
    if (write) writeFileSync(join(example, 'po-zmianie-audyt.txt'), r.out);
    expect(r.code).toBe(1);
    expect(r.out.replace(/\r\n/g, '\n')).toBe(committed('po-zmianie-audyt.txt'));
    expect(r.out).toContain('! minimalizacja');
    expect(r.out).toContain('zlecenia_nfz.numer_rachunku_bankowego');
    expect(r.out).toContain('! umowy-powierzenia-1: termin 2027-01-31');
    // points that rest on no fact that changed stay as they are
    expect(r.out).not.toContain('! zgloszenie-naruszenia');
    const report = await audyt('2027-03-05', 'raport');
    expect(report.out).toContain('**Do ponownego przejrzenia.**');
    expect(report.out).not.toContain('**Audyt zakończony.**');
    expect(report.out).toContain('**PO TERMINIE**');
  });
});

/**
 * The audit of the shop Rumianek, carried through by commands: every control point answered (the
 * points about work for other firms by one answer about the scope), three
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
// days that have passed, so that the example is also clean on the clock of whoever runs it
const LATER = '2026-12-27';
const DEADLINE_PASSED = '2027-03-20';
const OWN = 'wlasny-zlecenia-papierowe';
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

const OWNER = 'właściciel sklepu';

/** The last part is the role when it is not the inspector: nobody judges points about themselves. */
type Answer = readonly [id: string, result: string, words: string, role?: string];

/** What the inspector of the invented shop answered. `s` fulfilled, `c` partly, `n` not, `x` not applicable. */
export const ANSWERS: readonly Answer[] = [
  [
    'podstawa-prawna',
    's',
    'Rejestr czynności: każda z trzech czynności ma podstawę; przegląd rejestru z grudnia 2026 r.',
  ],
  [
    'ograniczenie-celu',
    's',
    'Przegląd z grudnia 2026 r.: dane z zamówień i zleceń służą tylko realizacji i rozliczeniu; newsletter trafia wyłącznie na adresy z osobną zgodą. Notatka w folderze „RODO”.',
  ],
  [
    'zgoda',
    'c',
    'Formularz newslettera zapisuje dzień zgody, a link do wypisania jest w stopce każdej wiadomości.',
  ],
  [
    'zgoda-oddzielona',
    's',
    'Formularz zamówienia: zgoda na newsletter to osobne pole, niezaznaczone z góry; zamówienie przechodzi bez niej. Zrzuty formularzy z grudnia 2026 r. w folderze „RODO”.',
  ],
  [
    'zgoda-dziecka',
    'x',
    'Sklep sprzedaje wyroby medyczne dorosłym: regulamin wymaga pełnoletności, a newsletter nie jest kierowany do dzieci.',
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
    'wybor-przetwarzajacych',
    's',
    'Dla firmy kurierskiej i operatora płatności: ankiety dostawców z listopada 2026 r. w folderze „Dostawcy”.',
  ],
  ['umowy-powierzenia', 'n', ''],
  [
    'wspoladministratorzy',
    'x',
    'Sklep sam ustala cele i sposoby przetwarzania; nie prowadzi wspólnych akcji z partnerami ani strony w serwisie społecznościowym.',
  ],
  [
    'polecenie-administratora',
    's',
    'Lista pięciu ról z dostępem do panelu, upoważnienia podpisane przy zatrudnieniu; przegląd uprawnień co pół roku, ostatni w październiku 2026 r.',
  ],
  // one answer about the scope: the other points of this area take it and are not asked
  [
    'rola-przetwarzajacego',
    'x',
    'Sklep przetwarza tylko dane własnych klientów i pacjentów; nie prowadzi systemów innych firm i nie ma dostępu do cudzych baz.',
    OWNER,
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
    'sprzeciw',
    'x',
    'Żadna czynność w rejestrze nie opiera się na prawnie uzasadnionym interesie ani na zadaniu publicznym; sprzeciw wobec marketingu ma osobny punkt.',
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
    'dane-produkcyjne-w-testach',
    's',
    'Środowisko testowe działa na danych zmyślonych z generatora; przegląd komputerów zespołu z listopada 2026 r. nie znalazł zrzutów bazy. Notatka w folderze „Bezpieczeństwo”.',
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
    'konsultacje-uprzednie',
    'x',
    'Jedyna ocena skutków (zlecenia-nfz) nie wskazała wysokiego ryzyka, które zostaje po zastosowaniu środków; odpowiedź jest zapisana w pliku ocen.',
    OWNER,
  ],
  [
    'iod-wyznaczenie',
    's',
    'Notatka z analizy art. 37 ust. 1 z marca 2026 r.; inspektor wyznaczony dobrowolnie, dokument wyznaczenia w folderze „RODO”.',
    OWNER,
  ],
  [
    'iod-kontakt',
    's',
    'Strona „Ochrona danych” podaje imię, nazwisko i adres e-mail inspektora od dnia wyznaczenia; potwierdzenie zawiadomienia Prezesa UODO z marca 2026 r., złożonego 9 dni po wyznaczeniu, jest w folderze „RODO”.',
    OWNER,
  ],
  [
    'iod-pozycja',
    's',
    'Inspektor opiniuje nowych dostawców i zmiany w formularzach, podlega właścicielowi sklepu i nie pełni w sklepie innej funkcji.',
    OWNER,
  ],
  [
    'przekazania',
    's',
    'Ankiety dostawców z listopada 2026 r.: firma kurierska i operator płatności przetwarzają dane w Polsce i w Niemczech; rejestr nie ma przekazań.',
  ],
  ['przedstawiciel-w-unii', 'x', 'Spółka ma siedzibę w Polsce.'],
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
  [
    'marketing-zgoda',
    's',
    'Newsletter trafia tylko na adresy z zapisaną zgodą na informację handlową; sklep nie wysyła ofert SMS-em i nie dzwoni z ofertą.',
  ],
  [
    'cookies',
    's',
    'Przegląd strony z grudnia 2026 r.: przed zgodą zapisują się tylko pliki koszyka i sesji, a statystyka uruchamia się po zgodzie. Zrzuty w folderze „RODO”.',
  ],
  [
    'dane-kandydatow-i-pracownikow',
    's',
    'Formularz rekrutacyjny i kwestionariusz osobowy porównane z Kodeksem pracy w grudniu 2026 r.; zgoda na przyszłe rekrutacje jest osobna i dobrowolna.',
    OWNER,
  ],
  [
    'monitoring-pracownikow',
    'x',
    'Sklep nie ma kamer i nie kontroluje poczty ani komputerów pracowników.',
    OWNER,
  ],
];

const RESULT = { s: 'spelnione', c: 'czesciowo', n: 'niespelnione', x: 'nie-dotyczy' } as const;
const answerStep = ([id, r, words, role]: Answer): string[] => {
  const result = RESULT[r as keyof typeof RESULT];
  return [
    'ocen',
    id,
    result,
    ...(r === 'x' ? ['--reason', words] : r === 'n' ? [] : ['--dowod', words]),
    '--role',
    role ?? 'IOD',
  ];
};

const FINDINGS: readonly (readonly string[])[] = [
  [
    'ustalenie',
    'zgoda',
    'Sklep zapisuje dzień zgody na newsletter, ale nie zapisuje, którą wersję treści zgody osoba widziała.',
    '--waga',
    'srednia',
    '--dzialanie',
    'Dodać do zapisu zgody identyfikator wersji treści.',
    '--odpowiada',
    'programista',
    '--termin',
    '2027-06-30',
    '--role',
    'IOD',
  ],
  [
    'ustalenie',
    'polityki',
    'Dokument zasad nie ma dnia ostatniego przeglądu ani osoby, która go przegląda.',
    '--waga',
    'mala',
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
    '--waga',
    'duza',
    '--dzialanie',
    'Zawrzeć umowę powierzenia z dostawcą hostingu i dopisać go do rejestru czynności.',
    '--odpowiada',
    'właściciel sklepu',
    '--termin',
    '2027-03-15',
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
    // a point of the shop's own: the health fund asks for it in its contract, the program sees no paper
    const own = await audyt(
      AUDIT_DAY,
      'wlasny',
      OWN,
      'Czy papierowe zlecenia NFZ leżą w zamkniętej szafie i czy są niszczone po okresie przechowywania?',
      '--dlaczego',
      'Umowa z oddziałem funduszu wymaga ochrony dokumentacji papierowej. Program widzi bazę danych, papieru nie.',
      '--zrodlo',
      'umowa z oddziałem NFZ (przykład), część o ochronie dokumentacji',
      '--role',
      'IOD',
    );
    expect(own).toMatchObject({ code: 0, err: '' });
    expect((await audyt(AUDIT_DAY, 'sprawdz')).out).toContain(
      `Brak odpowiedzi (${audit.CONTROLS.length + 1}):`,
    );
    const point = await audyt(AUDIT_DAY, 'punkt', 'dane-szczegolne');
    expect(point.out).toContain('zlecenia_nfz.rozpoznanie_choroby');
    expect(point.out).toContain('[migracje/001_start.sql:');
    expect(point.out).toContain('Wynik: brak odpowiedzi');
    expect((await audyt(AUDIT_DAY, 'zakoncz', '--role', 'właściciel sklepu')).code).toBe(4);
  });

  it('is carried through by commands; closing is refused until nothing is missing', async () => {
    // every point but the six that the answer about the scope covers
    expect(ANSWERS.map((x) => x[0])).toEqual(
      audit.CONTROLS.filter((c) => c.area !== 'przetwarzajacy' || c.gate === true).map((c) => c.id),
    );
    for (const answer of ANSWERS) {
      const r = await audyt(AUDIT_DAY, ...answerStep(answer));
      expect(r, answer[0]).toMatchObject({ code: 0 });
    }
    // the catalogue is answered; the shop's own point still stands in the way
    const withoutOwn = await audyt(AUDIT_DAY, 'zakoncz', '--role', OWNER);
    expect(withoutOwn.code).toBe(4);
    expect(withoutOwn.err).toContain(`punkty bez odpowiedzi (1): ${OWN}`);
    expect(
      await audyt(
        AUDIT_DAY,
        'ocen',
        OWN,
        'spelnione',
        '--dowod',
        'Szafa w biurze zamykana na klucz, klucz u kierownika sklepu; protokół niszczenia z grudnia 2026 r. w folderze „RODO”.',
        '--role',
        'IOD',
      ),
    ).toMatchObject({ code: 0, err: '' });
    // three points say that something is wrong and no finding says what is done about it
    const early = await audyt(AUDIT_DAY, 'zakoncz', '--role', 'właściciel sklepu');
    expect(early.code).toBe(4);
    expect(early.err).toContain('bez ustalenia i działania naprawczego (3)');
    for (const finding of FINDINGS)
      expect(await audyt(AUDIT_DAY, ...finding), finding[1]).toMatchObject({ code: 0 });
    const closed = await audyt(AUDIT_DAY, 'zakoncz', '--role', 'właściciel sklepu');
    expect(closed.code).toBe(0);
    expect(closed.err).toContain('program nie sprawdził');
    // the owner answered the points about the inspector, so nobody judged the own position
    expect(closed.err).not.toContain('ocenił sam inspektor');
    expect(
      (await audyt(AUDIT_DAY, 'przeglad', '--do', '2027-12-22', '--role', 'właściciel sklepu'))
        .code,
    ).toBe(0);
    expect((await audyt(AUDIT_DAY, 'sprawdz')).code).toBe(0);

    // five days later one action is accepted by another role than the one that carried it out
    const done = await audyt(
      LATER,
      'wykonano',
      'polityki-1',
      '--dowod',
      'Dokument zasad w wersji z 24 grudnia 2026 r. ma dzień przeglądu i wskazuje kierownika sklepu.',
      '--role',
      'IOD',
    );
    expect(done).toMatchObject({ code: 0, err: '' });
    expect(done.out).toContain('Wynik punktu „polityki” się nie zmienił');
    expect((await audyt(LATER, 'sprawdz')).code).toBe(0);
    // the point is assessed again and the audit is closed again: the closing of December is kept to compare
    expect(
      await audyt(
        LATER,
        'ocen',
        'polityki',
        'spelnione',
        '--dowod',
        'Dokument „Zasady ochrony danych w sklepie” w wersji z 24 grudnia 2026 r.: dostęp, uprawnienia, naruszenia, żądania osób, dzień przeglądu i rola odpowiedzialna.',
        '--role',
        'IOD',
      ),
    ).toMatchObject({ code: 0 });
    expect((await audyt(LATER, 'sprawdz')).code).toBe(1);
    expect((await audyt(LATER, 'zakoncz', '--role', OWNER)).code).toBe(0);
    expect((await audyt(LATER, 'sprawdz')).code).toBe(0);

    expect((await audyt(LATER, 'raport', '-o', 'audyt.md')).code).toBe(0);
    expect((await audyt(LATER, 'raport', '-o', 'audyt.html')).code).toBe(0);
    const md = text('audyt.md');
    expect(md).toContain(
      '**Przegląd zakończony 2026-12-27, niespełnione: 1, działania w toku: 2.** To własny przegląd firmy, nie certyfikat i nie poświadczenie zgodności z przepisami.',
    );
    expect(md).not.toContain('Audyt zakończony');
    expect(md).toContain(
      'Wynik „nie dotyczy” z jednej odpowiedzi o zakresie (rola-przetwarzajacego) ma 8 z nich',
    );
    expect(md).toContain(
      '- **Drogi danych w kodzie:** nie sprawdzono: nie podano raportu dróg danych',
    );
    expect(md).toContain(
      '- **Odpowiedzi wbrew faktom z projektu:** program nie widzi faktu, który przeczy którejś odpowiedzi',
    );
    expect(md).toContain(
      'punkty bez odpowiedzi: 0; odpowiedzi do ponownego przejrzenia: 0; działania naprawcze w toku: 2, po terminie: 0',
    );
    expect(md).not.toContain('**Co jest otwarte:** nic');
    expect(md).toContain('## Porównanie z poprzednim zakończeniem');
    expect(md).toMatch(
      /\*\*Lepiej:\*\*\n\n- Czy macie spisane zasady[^\n]*\(polityki\): z „częściowo” na „spełnione”/,
    );
    expect(md).toContain('punkt własny firmy');
    const html = text('audyt.html');
    expect(html).toContain('<!doctype html>');
    expect(html).not.toMatch(/<script|https?:\/\//);
    // a finished review has no frame and no mark that could pass for a seal
    expect(html).toContain('<div class="fin"');
    expect(html).not.toContain('class="state');
    // on the clock of the machine, without --date: no entry of the example lies in the future
    const today = await run('audyt', 'sprawdz');
    expect(today.out + today.err).not.toContain('późniejszą niż dzień polecenia');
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

  it('a late action changes the headline of a finished audit', async () => {
    const check = await audyt(DEADLINE_PASSED, 'sprawdz');
    expect(check.code).toBe(1);
    expect(check.out).toContain('zakończony, ale 1 działanie naprawcze jest po terminie');
    const report = await audyt(DEADLINE_PASSED, 'raport');
    expect(report.out).toContain(
      '**Przegląd zakończony 2026-12-27, ale 1 działanie naprawcze jest po terminie; niespełnione: 1, działania w toku: 1.**',
    );
    const html = await audyt(DEADLINE_PASSED, 'raport', '--format', 'html');
    expect(html.out).toMatch(
      /Przegląd zakończony [^<]*2026, ale 1 działanie naprawcze jest po terminie; niespełnione: 1, działania w toku: 1<\/span>/,
    );
    expect(html.out).toMatch(/class="state to_complete"/);
  });

  it('after a change of the code and a passed deadline says what is old and what is late', async () => {
    cpSync(join(example, 'zmiana/002_orzeczenie.sql'), join(dir, 'migracje/002_orzeczenie.sql'));
    expect((await run('scan')).code).toBe(0);
    const r = await audyt(DEADLINE_PASSED, 'sprawdz');
    if (write) writeFileSync(join(example, 'po-zmianie-audyt.txt'), r.out);
    expect(r.code).toBe(1);
    expect(r.out.replace(/\r\n/g, '\n')).toBe(committed('po-zmianie-audyt.txt'));
    expect(r.out).toContain('! minimalizacja');
    expect(r.out).toContain('zlecenia_nfz.numer_rachunku_bankowego');
    expect(r.out).toContain('! umowy-powierzenia-1 (duża): termin 2027-03-15');
    // points that rest on no fact that changed stay as they are
    expect(r.out).not.toContain('! zgloszenie-naruszenia');
    const report = await audyt(DEADLINE_PASSED, 'raport');
    expect(report.out).toContain('**Do ponownego przejrzenia.**');
    expect(report.out).not.toContain('**Przegląd zakończony');
    expect(report.out).toContain('**PO TERMINIE**');
  });
});

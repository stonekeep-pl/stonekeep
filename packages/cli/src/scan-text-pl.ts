/** The Polish sentences of `scan` and `check`. No import at run time: the web page uses them too. */
import type { FieldToCheck, NotChecked, Reason } from '@stonekeep/core';

export interface ScanTexts {
  scanned: (files: number, all: number, found: number) => string;
  wrote: (file: string) => string;
  dryRun: string;
  disclaimer: string;
  ok: (found: number, files: number) => string;
  unmapped: (n: number) => string;
  resolve: string;
  what: (place: NotChecked) => string;
  because: (reason: Reason) => string;
  probable: (n: number) => string;
  confirmed: (n: number) => string;
  toCheck: (n: number, tables: number) => string;
  toCheckHow: string;
  /** Heading of a table with several open columns. */
  questions: (n: number) => string;
  oneDecision: string;
  asPersonal: string;
  /** Stands where the person writes why. */
  noteHere: string;
  notAssessed: (n: number) => string;
  notAssessedHow: string;
  passedThings: (tables: string) => string;
  passedKeys: (tables: string) => string;
  passedOrder: (columns: string) => string;
  /** Said once, when the map first goes to version 2. */
  newVersion: string;
  /** The map went back to version 1 behind our back. */
  olderWrote: string;
  passedRecord: (tables: string) => string;
  moreTables: (n: number) => string;
  why: Record<FieldToCheck['why'], string>;
  maybe: (category: string) => string;
  notChecked: (n: number) => string;
  notCheckedHow: string;
  more: (n: number) => string;
  notFound: string;
  category: (code: string) => string;
}

const CATEGORY_PL: Record<string, string> = {
  contact: 'dane kontaktowe',
  identity: 'dane identyfikacyjne',
  government_id: 'numery urzędowe i dokumentów',
  financial: 'dane finansowe',
  location: 'adres i lokalizacja',
  online_identifier: 'identyfikatory internetowe',
  demographic: 'dane demograficzne',
  special_category: 'szczególne kategorie (art. 9 i 10 RODO)',
  health: 'dane o zdrowiu (art. 9 RODO)',
  credential: 'hasła i kody dostępu',
  other: 'inne dane o osobie',
};

const quoted = (words: readonly string[], open: string, close: string): string =>
  `${open}${words.join(' ')}${close}`;
const plFields = (n: number): string =>
  n === 1 ? 'pole' : n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 12 || n % 100 > 14) ? 'pola' : 'pól';

// `what`, `because` and `why` stand alone because the web page takes only these three.
export const what: ScanTexts['what'] = ({ kind, name = '' }) => {
  switch (kind) {
    case 'form':
      return `schemat ${name}: tej postaci Stonekeep nie czyta`;
    case 'later':
      return 'SQL, który uruchomi dopiero funkcja lub tekst; jego tabel nie odczytano';
    case 'view':
      return `widok „${name}”: z plików nie wynika, jakie ma kolumny`;
    case 'reference':
      return 'odwołanie do schematu, którego nie ma w przeczytanych plikach';
    case 'base':
      return `klasa bazowa „${name}”, której pól nie udało się odczytać`;
    case 'type':
      return `typ „${name}”, którego nie definiuje żaden plik`;
    case 'deep':
      return `pola „${name}” zagnieżdżone zbyt głęboko lub zbyt liczne`;
    case 'link':
      return 'dowiązanie do schematu spoza tego folderu, za którym Stonekeep nie idzie. Uruchom skan tam, gdzie leży schemat, albo dodaj go do projektu';
    case 'change':
      return `zmiana tabeli „${name}”, której nie udało się zrozumieć`;
    case 'line':
      return `wiersz w „${name}”, który nie jest definicją pola`;
    case 'column':
      return `kolumna w „${name}”, której nie udało się zrozumieć`;
    default:
      return 'polecenie, którego nie udało się zrozumieć';
  }
};

export const because: ScanTexts['because'] = (r) => {
  const context =
    r.context === 'table'
      ? ', a tabela dotyczy ludzi'
      : r.context === 'fields'
        ? ', a inne kolumny tej tabeli opisują osobę'
        : '';
  switch (r.by) {
    case 'decision':
      return 'tak zdecydował człowiek w stonekeep.config.json';
    case 'format':
      return `zadeklarowany format to ${quoted(r.words, '„', '”')}`;
    case 'type':
      return `typ pola to ${quoted(r.words, '„', '”')}${context}`;
    case 'comment':
      return `mówi o tym komentarz w schemacie${context}`;
    default:
      return `w nazwie jest ${quoted(r.words, '„', '”')}${context}`;
  }
};

export const why: ScanTexts['why'] = {
  free_text: 'wolny tekst, ludzie mogą tu wpisać dane osobowe',
  unclear: 'nazwa może oznaczać dane osobowe, a tabela tego nie rozstrzyga',
  unrecognised: 'nierozpoznane, w tabeli o ludziach',
  retyped:
    'decyzja dotyczyła węższego typu, teraz zmieści się tu więcej; jest nadal słuszna? wystarczy nowa mapa (stonekeep scan)',
};

export const PL: ScanTexts = {
  what,
  because,
  why,
  scanned: (files, all, found) =>
    `Stonekeep scan: przeczytane pliki: ${files}, pola w schematach: ${all}, pola z danymi osobowymi: ${found}`,
  wrote: (file) => `Zapisano ${file}`,
  dryRun: 'Próba: mapa danych nie została zapisana.',
  disclaimer:
    'Uwaga: rozpoznawanie opiera się na nazwach i wymaga sprawdzenia przez człowieka. Stonekeep pomaga pilnować danych osobowych, ale nie gwarantuje zgodności z prawem.',
  ok: (found, files) =>
    `OK    Stonekeep check: pola z danymi osobowymi: ${found}, wszystkie są w mapie danych (przeczytane pliki: ${files})`,
  unmapped: (n) => `FAIL  Stonekeep check: ${n} ${plFields(n)} z danymi osobowymi poza mapą danych`,
  resolve:
    '\nCo zrobić:\n' +
    '  - uruchom `stonekeep scan` i dołącz do zmiany nowy stonekeep-datamap.json (recenzent zobaczy wtedy nowe dane osobowe) albo\n' +
    '  - dodaj wpis w „overrides” w stonekeep.config.json („category” albo „ignore”: true, jeśli to nie są dane osobowe).\n',
  probable: (n) =>
    `Prawdopodobne: ${n}. Rozpoznane po nazwie, typie lub formacie. Nikt ich jeszcze nie potwierdził.`,
  confirmed: (n) =>
    `Potwierdzone przez człowieka: ${n} (kategoria wpisana w stonekeep.config.json).`,
  toCheck: (n, tables) =>
    `Sprawdź sam: ${n} ${plFields(n)}, których nazwa nie rozstrzyga (tabele: ${tables}). Nie liczą się jako znalezione i nie blokują sprawdzenia:`,
  toCheckHow:
    'To dane osobowe? Wpisz „category” w „overrides” w stonekeep.config.json. To nie są dane osobowe? Wpisz „ignore”: true.',
  questions: (n) => `${n} ${plFields(n)} do sprawdzenia:`,
  asPersonal: 'dane osobowe:',
  oneDecision: 'bez danych osobowych (zostaw tylko te, których jesteś pewien, i napisz dlaczego):',
  noteHere: 'powód: ',
  notAssessed: (n) =>
    `Tabele nieocenione: ${n}. Nic w nich nie wskazuje na ludzi, ale nikt tego jeszcze nie potwierdził:`,
  notAssessedHow:
    'Nie ma tam danych osobowych? Wklej wiersz do „overrides” w stonekeep.config.json. Nowa kolumna w takiej tabeli wróci jako pytanie.',
  passedThings: (tables) =>
    `Pominięte jako listy rzeczy: ${tables}. Nic nie trzeba robić. Jeśli w którejś są dane ludzi, wpisz jej kolumny do „overrides” w stonekeep.config.json.`,
  passedKeys: (tables) => `Tabele z samymi kluczami i datami zapisu: ${tables}.`,
  passedRecord: (tables) =>
    `Dane wpisu o osobie, bez osobnych pytań: ${tables}. To też dane tej osoby: liczą się przy kopii i usuwaniu. Jeśli któraś kolumna mówi coś więcej, nadaj jej kategorię w „overrides”.`,
  newVersion:
    'Mapa danych ma teraz wersję 2, bo zapisuje typy kolumn, o których zdecydowano. Stonekeep 0.9.0 nie przeczyta już tej mapy, więc w jednym zespole używajcie jednej wersji. Powrót: stonekeep migracja --undo (kopia: stonekeep-mapa-kopia.json).',
  olderWrote:
    'Mapę zapisała starsza wersja Stonekeep i usunęła z niej typy kolumn, o których zdecydowano. Uruchom „stonekeep scan” w tej wersji i zapisz mapę, a starszą zaktualizuj u wszystkich.',
  passedOrder: (columns) =>
    `Kolumny uznane za porządkowe (klucze, daty zapisu, liczniki): ${columns}.`,
  moreTables: (n) => `  ... i jeszcze tabele: ${n} (pełna lista: --json)`,
  maybe: (category) => ` (może: ${category})`,
  notChecked: (n) =>
    `Nie sprawdzono: ${n}. Te miejsca Stonekeep widział, ale nie umie ich odczytać:`,
  notCheckedHow:
    'Mogą tam być dane osobowe. Obejrzyj te miejsca sam albo wyeksportuj schemat do SQL.',
  more: (n) => `  ... i jeszcze ${n} (pełna lista: --json)`,
  notFound:
    'Pole, którego tu nie ma, nie zostało rozpoznane jako dane osobowe w odczytanych plikach. To nie dowód, że danych osobowych w nim nie ma.',
  category: (code) => CATEGORY_PL[code] ?? code,
};

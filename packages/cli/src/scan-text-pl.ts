/** The Polish sentences of `scan` and `check`. No import at run time: the web page uses them too. */
import type { FieldToCheck, NotChecked, Reason } from '@stonekeep/core';

export interface ScanTexts {
  scanned: (files: number, all: number, found: number) => string;
  wrote: (file: string) => string;
  /** The list of files of `init` was written too: both belong to one commit. */
  wroteList: (file: string, list: string) => string;
  /** The copy of the map of version 1 was written in this run: it belongs to the same commit. */
  wroteCopy: (copy: string) => string;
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
  /** Instead of the sentence of the scanner, which is English. */
  nothingRead: string;
  notWhole: string;
  partialMap: (kept: number) => string;
  mapLeft: string;
  mapNotWritten: string;
  unreadSources: (n: number) => string;
  unreadHow: string;
  stale: (n: number, scan: string) => string;
  changed: (n: number) => string;
  /** One annotation in a pull request. */
  unmappedField: (id: string, category: string, confidence: string) => string;
  changedField: (id: string, was: string, is: string) => string;
  moreTables: (n: number) => string;
  /** Said under the questions: what one pasted line does, and what it never does. */
  oneLineOneTable: string;
  /** Decisions "no personal data" whose reason is still the empty one of the pasted line. */
  noReason: (n: number) => string;
  /** The codes that "category" takes, each with its name. */
  categoryCodes: (codes: readonly (readonly [string, string])[]) => string;
  /** A whole `overrides` with two pasted lines: where a line goes, and the comma between two. */
  whereItGoes: string;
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
  wroteList: (file, list) =>
    `Zapisano też ${list} (lista plików, które utworzył init, ze skrótem mapy). Do repozytorium dodaj oba pliki: git add ${file} ${list}`,
  wroteCopy: (copy) =>
    `Kopię poprzedniej mapy (${copy}) też dodaj do repozytorium: git add ${copy}`,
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
    `Sprawdź sam: ${n} ${plFields(n)}, ${n === 1 ? 'którego' : 'których'} nazwa nie rozstrzyga (tabele: ${tables}). Nie liczą się jako znalezione i nie blokują sprawdzenia:`,
  toCheckHow:
    'To dane osobowe? Wpisz „category” w „overrides” w stonekeep.config.json. To nie są dane osobowe? Wpisz „ignore”: true.',
  questions: (n) => `${n} ${plFields(n)} do sprawdzenia:`,
  asPersonal: 'dane osobowe:',
  oneDecision: 'bez danych osobowych (zostaw tylko te, których jesteś pewien, i napisz dlaczego):',
  noteHere: 'powód: ',
  notAssessed: (n) =>
    `Tabele nieocenione: ${n}. Nic w nich nie wskazuje na ludzi, ale nikt tego jeszcze nie potwierdził:`,
  notAssessedHow:
    'Nie ma tam danych osobowych? Wklej wiersz do „overrides” w stonekeep.config.json. Są? Wpisz tam przy kolumnie „category”, np. "contact". Nowa kolumna w takiej tabeli wróci jako pytanie.',
  passedThings: (tables) =>
    `Pominięte jako listy rzeczy: ${tables}. Nic nie trzeba robić. Jeśli w którejś są dane ludzi, wpisz jej kolumny do „overrides” w stonekeep.config.json.`,
  passedKeys: (tables) => `Tabele z samymi kluczami i datami zapisu: ${tables}.`,
  passedRecord: (tables) =>
    `Kwoty, daty i podobne kolumny w tabelach o ludziach: ${tables}. Nie trzeba o nich decydować. Należą do osoby, której dotyczy wiersz, więc obejmuje je kopia danych i usunięcie. Jeśli któraś mówi coś więcej, nadaj jej kategorię w „overrides”.`,
  nothingRead:
    'Nie odczytano żadnego schematu. Stonekeep czyta migracje SQL (.sql), Prismę (.prisma), encje TypeORM (.ts), Drizzle (.ts), migracje Laravela i encje Doctrine (.php), modele i migracje Django, SQLAlchemy, SQLModel i Alembic (.py), JSON Schema i OpenAPI (.json, .yaml). Nie czyta modeli Rails ani Hibernate, ani Liquibase XML. Sprawdź ścieżkę i „exclude” w ustawieniach albo wyeksportuj schemat do SQL, dodaj go do projektu i uruchom polecenie jeszcze raz, np. „pg_dump --schema-only” albo „liquibase update-sql”',
  notWhole:
    'Skan nie obejmuje całego repozytorium: popraw pliki wymienione wyżej albo wpisz je w „exclude”. Do tego czasu „stonekeep scan” kończy się kodem 4, a „stonekeep check” błędem (z --allow-incomplete oba kodem 0).',
  partialMap: (kept) =>
    `Mapa danych jest oznaczona jako niepełna („incomplete”: true), a ropa, porady, dokumenty, raporty i MCP o tym mówią. ${kept > 0 ? `Z poprzedniej mapy zachowano pola, których ten skan nie potwierdził: ${kept}. ` : ''}Pełny skan zapisze mapę bez oznaczenia i bez tych pól, jeśli ich już nie ma.`,
  mapLeft: 'Dotychczasowa mapa danych została bez zmian.',
  mapNotWritten: 'Mapy danych nie zapisano.',
  unreadSources: (n) =>
    `Nie odczytano plików ze schematem: ${n}, więc sprawdzenie nie obejmuje całego repozytorium:`,
  unreadHow:
    'Popraw te pliki, wpisz je w „exclude” w stonekeep.config.json, jeśli nie ma w nich schematu, albo podaj --allow-incomplete.',
  stale: (n, scan) =>
    `Pola z mapy danych, których nie ma już w kodzie: ${n} (nową mapę zapisze ${scan}):`,
  changed: (n) => `Pola, które mają teraz inną kategorię: ${n}:`,
  unmappedField: (id, category, confidence) =>
    `Pole z danymi osobowymi „${id}” poza mapą danych (kategoria: ${category}, pewność ${confidence}). Uruchom \`stonekeep scan\` i dołącz do zmiany stonekeep-datamap.json albo dodaj wpis w „overrides” w stonekeep.config.json.`,
  changedField: (id, was, is) =>
    `Pole „${id}” ma w mapie kategorię ${was}, a teraz rozpoznano ${is}.`,
  newVersion:
    'Mapa danych ma teraz wersję 2, bo zapisuje typy kolumn, o których zdecydowano. Stonekeep 0.9.0 nie przeczyta już tej mapy, więc w jednym zespole używajcie jednej wersji. Powrót: stonekeep migracja --undo (kopia: stonekeep-mapa-kopia.json).',
  olderWrote:
    'Mapę zapisała starsza wersja Stonekeep i usunęła z niej typy kolumn, o których zdecydowano. Uruchom „stonekeep scan” w tej wersji i zapisz mapę, a starszą zaktualizuj u wszystkich.',
  passedOrder: (columns) =>
    `Kolumny uznane za porządkowe (klucze, daty zapisu, liczniki): ${columns}.`,
  moreTables: (n) =>
    `  ... i jeszcze tabele: ${n} (wszystkie, z wierszami do wklejenia: stonekeep scan --pytania; pełna lista: --json)`,
  oneLineOneTable:
    'Jeden wklejony wiersz rozstrzyga tylko kolumny, które wymienia. Nowa kolumna w tej tabeli wróci jako pytanie, a tego, co znaleziono, wiersz nie zmienia.',
  whereItGoes:
    'Gdzie wkleić wiersz: w stonekeep.config.json, między nawiasami „overrides”. Dwa wiersze dzieli przecinek, po ostatnim go nie ma. Wiersz „bez danych osobowych” wkleja się tak samo. Przykład z dwoma wierszami (nazwy są zmyślone, wklej swoje):\n' +
    '  "overrides": {\n' +
    '    "tabela_a.kolumna_1": { "category": "other" },\n' +
    '    "tabela_b.kolumna_2": { "category": "contact" }\n' +
    '  }',
  categoryCodes: (codes) =>
    `Kody do wpisania w „category” (wpisuje się kod, nie polską nazwę): ${codes.map(([code, name]) => `${code} (${name})`).join(', ')}.`,
  noReason: (n) =>
    `Kolumny uznane za wolne od danych osobowych bez podanego powodu: ${n}. Decyzje obowiązują. W stonekeep.config.json mają puste „powód: ”. Dopisz tam, dlaczego tak jest i kto tak zdecydował.`,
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

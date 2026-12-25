/**
 * What the scanner says about a file it could not read, in Polish. The scanner itself speaks English: its
 * sentences stand in JSON and SARIF, where programs read them, so they are turned here, where people do.
 * A sentence that is not known stays as it is; `parser-pl.test.ts` finds every one that the sources can say.
 */
const AT = String.raw`(.+?) near line (\d+)`;
const at = (file = '', line = ''): string => `${file}, wiersz ${line}`;
const LIST = '(?:\\. (?:Split it, or list|List) it under "exclude" if it holds no schema)?';

const megabytesPl = (bytes = ''): string => `${Number(bytes) / 1024 / 1024} MB`;

/** The limits for all schemas together. */
function whySkipped(why = ''): string {
  const size = /more than (\d+) MB together/.exec(why)?.[1];
  if (size !== undefined)
    return `schematy tego projektu mają razem ponad ${size} MB. Dane i zrzuty wpisz w „exclude” albo skanuj części projektu osobno`;
  const columns = /^the project has more than (\d+) columns/.exec(why)?.[1];
  if (columns !== undefined)
    return `projekt ma więcej niż ${columns} kolumn. Zrzuty wpisz w „exclude” albo skanuj części projektu osobno`;
  return why.startsWith('the time for reading was up')
    ? 'skończył się czas na czytanie. Skanuj części projektu osobno'
    : why.startsWith('the time for judging was up')
      ? 'skończył się czas na ocenę nazw. Skanuj części projektu osobno'
      : why;
}

const SENTENCES: readonly (readonly [RegExp, (...parts: string[]) => string])[] = [
  [
    new RegExp(
      `^A quote, comment or block opened in ${AT} is never closed: what follows it was not read$`,
    ),
    (f, l) =>
      `${at(f, l)}: cudzysłów, komentarz lub blok nie ma końca, więc reszty pliku nie odczytano`,
  ],
  [
    new RegExp(
      `^Table "(.+)" in ${AT} takes its columns from "(.+)", which no file defines: they were not read$`,
    ),
    (t, f, l, s) =>
      `${at(f, l)}: tabela „${t}” bierze kolumny z „${s}”, której nie ma w plikach, więc ich nie odczytano`,
  ],
  [
    new RegExp(
      `^Table "(.+)" in ${AT} is a partition of "(.+)", which no file defines: its columns were not read$`,
    ),
    (t, f, l, s) =>
      `${at(f, l)}: tabela „${t}” jest częścią „${s}”, której nie ma w plikach, więc jej kolumn nie odczytano`,
  ],
  [
    new RegExp(
      `^Table "(.+)" in ${AT} is made by a query whose columns cannot all be told from the files: it was not read completely$`,
    ),
    (t, f, l) =>
      `${at(f, l)}: tabela „${t}” powstaje z zapytania, a z plików nie wynikają wszystkie jej kolumny, więc odczytano ją tylko w części`,
  ],
  [
    new RegExp(`^Unbalanced brackets in CREATE TABLE in ${AT}: its columns were not read$`),
    (f, l) => `${at(f, l)}: w CREATE TABLE brakuje nawiasu, więc kolumn tej tabeli nie odczytano`,
  ],
  [
    new RegExp(`^A CREATE TABLE in ${AT} was not understood: the columns of "(.+)" were not read$`),
    (f, l, t) =>
      `${at(f, l)}: nie udało się zrozumieć CREATE TABLE, więc kolumn tabeli „${t}” nie odczytano`,
  ],
  [
    new RegExp(`^A CREATE TABLE in ${AT} was not understood: its columns were not read$`),
    (f, l) =>
      `${at(f, l)}: nie udało się zrozumieć CREATE TABLE, więc kolumn tej tabeli nie odczytano`,
  ],
  [
    new RegExp(`^Could not parse a statement in ${AT}$`),
    (f, l) => `${at(f, l)}: nie udało się odczytać polecenia SQL`,
  ],
  [
    /^Could not parse (.+?): (?:class )?"(.+)" has no closing brace$/,
    (f, what) => `${f}: „${what}” nie ma klamry zamykającej, więc pól nie odczytano`,
  ],
  [
    /^Could not parse (.+?): it has syntax errors, so its fields were not read$/,
    (f) => `${f}: błędy składni, więc pól nie odczytano`,
  ],
  [/^Could not parse (.+)$/, (f) => `${f}: nie udało się odczytać pliku`],
  [
    /^Skipped (.+?): larger than (\d+) bytes, and (it has the marks of a schema|the data map has fields from it)\. Split it, or list it under "exclude" if it holds no schema$/,
    (f, n, why) =>
      `${f}: plik jest za duży (limit: ${megabytesPl(n)}), a ${why.startsWith('the') ? 'mapa danych ma z niego pola' : 'wygląda na schemat'}. Podziel go albo, jeśli nie ma w nim schematu, wpisz w „exclude”`,
  ],
  [
    /^Skipped (.+?): larger than (\d+) bytes; it has no marks of a schema$/,
    (f, n) => `${f}: plik jest za duży (limit: ${megabytesPl(n)}); nie widać w nim schematu`,
  ],
  [
    /^Skipped (.+?): larger than (\d+) bytes; its first (\d+) bytes have no marks of a schema$/,
    (f, n, seen) =>
      `${f}: plik jest za duży (limit: ${megabytesPl(n)}); w pierwszych ${megabytesPl(seen)} nie widać schematu, reszty nie przejrzano`,
  ],
  [
    new RegExp(`^Skipped (.+?): larger than (\\d+) bytes${LIST}$`),
    (f, n) =>
      `${f}: plik jest za duży (limit: ${megabytesPl(n)}). Podziel go albo, jeśli nie ma w nim schematu, wpisz w „exclude”`,
  ],
  [
    /^Skipped (.+?): not a regular file \(a pipe, a device or a link to one\), which is never opened$/,
    (f) =>
      `${f}: to nie jest zwykły plik (potok, urządzenie albo dowiązanie do nich), więc go nie otwarto. Zastąp go zwykłym plikiem albo wpisz w „exclude”`,
  ],
  [
    new RegExp(`^Skipped (.+?): not a text file${LIST}$`),
    (f) => `${f}: to nie jest plik tekstowy. Jeśli nie ma w nim schematu, wpisz go w „exclude”`,
  ],
  [
    /^Could not read directory (.+?): ([\s\S]+)$/,
    (d, why) => `${d}: nie udało się otworzyć folderu (${why})`,
  ],
  [
    /^A name of (.+?) characters in (.+?) near line (.+?) was not judged: the longest that is read has (.+)$/,
    (n, f, l, most) =>
      `${at(f, l)}: nazwa ma ${n} znaków, więc jej nie oceniono (najdłuższa czytana ma ${most})`,
  ],
  [
    new RegExp(`^${AT}: the time for reading was up, so the rest of the file was not read$`),
    (f, l) => `${at(f, l)}: skończył się czas na czytanie, więc reszty pliku nie odczytano`,
  ],
  [
    /^(.+): the time for reading was up, so they were not read to the end$/,
    (what) => `Skończył się czas na czytanie, więc nie odczytano do końca: ${what}`,
  ],
  [
    /^Skipped (\d+) more files: ([\s\S]+)$/,
    (n, why) => `Pominięto jeszcze plików: ${n}, bo ${whySkipped(why)}`,
  ],
  [/^Skipped (.+?): ([\s\S]+)$/, (f, why) => `${f}: pominięto, bo ${whySkipped(why)}`],
  [
    /^Not judged (\d+) more files: ([\s\S]+)$/,
    (n, why) => `Nie oceniono nazw w kolejnych plikach: ${n}, bo ${whySkipped(why)}`,
  ],
  [
    /^Not judged (.+?): ([\s\S]+)$/,
    (f, why) => `${f}: nie oceniono wszystkich nazw, bo ${whySkipped(why)}`,
  ],
  [/^Could not read (.+?): ([\s\S]+)$/, (f, why) => `${f}: nie udało się otworzyć pliku (${why})`],
  [/^Failed to parse (.+?): ([\s\S]+)$/, (what, why) => `Nie udało się odczytać: ${what} (${why})`],
  [
    /^(.+?) removes or renames something in table "(.+)", which is created only in (.+?)\. The paths look like two projects, so its fields were kept\. [\s\S]+$/,
    (f, t, other) =>
      `${f} usuwa lub zmienia coś w tabeli „${t}”, którą tworzy tylko ${other}. Ścieżki wyglądają na dwa projekty, więc jej pola zostały. Jeśli to jeden projekt, wpisz „ignore”: true przy starych polach w „overrides”`,
  ],
];

/** What a person meets who runs a command before the first `scan`, or with a damaged map. */
const RIGHT_FILE_PL =
  'Sprawdź, czy to właściwy plik. Projekt, który potrzebuje więcej, skanuj częściami, folder po folderze.';

/** The sentence of a map that would be larger than every command reads. */
export function mapTooLargePl(message: string): string {
  const said =
    /^The data map would have (.+?) \((\d+) fields\), more than the (.+?) that the other commands read\. Nothing was written\. Scan the project in parts of at most about (\d+) personal fields \((\d+) if its policy[\s\S]*More: (\S+)$/.exec(
      message,
    );
  if (!said) return message;
  return `Mapa danych miałaby ${said[1] ?? ''} (pól: ${said[2] ?? ''}), a pozostałe polecenia czytają najwyżej ${said[3] ?? ''}. Nie zapisano jej, więc dotychczasowa mapa została bez zmian. Skanuj projekt w częściach, z których każda ma najwyżej około ${said[4] ?? ''} pól z danymi osobowymi (około ${said[5] ?? ''}, jeśli jej zasady mają objąć wszystkie): dla każdej części plik ustawień (wystarczy w nim „{}”) i własna mapa, „stonekeep scan <folder> --config <ustawienia> --datamap <mapa>”, a te same --config i --datamap dla check i pr. Część we własnym folderze ma tam własne zasady; części wycięte z jednego folderu przez „exclude” mają wspólne zasady tego folderu. Więcej: ${said[6] ?? ''}`;
}

export function mapProblemPl(message: string): string {
  if (/^The data map would have /.test(message)) return mapTooLargePl(message);
  const policy = /^Policy (.+?) is too large: more than ([\d.]+) MB/.exec(message);
  if (policy)
    return `Plik zasad ${policy[1] ?? ''} jest za duży: ma ponad ${policy[2] ?? ''} MB, a tyle wynosi granica dla zasad projektu, które piszą ludzie. Sprawdź, czy to właściwy plik. Projekt z większą liczbą decyzji sprawdzaj częściami, folder po folderze.`;
  const gone = /^Datamap not found: (.+)\n/.exec(message);
  if (gone)
    return `Nie ma mapy danych: ${gone[1] ?? ''}\nNajpierw uruchom \`stonekeep scan\` i dodaj do repozytorium plik, który powstanie. Jeśli scan odpowiedział, że mapa byłaby za duża, podaj tu też każdej części projektu jej własne --config i --datamap.`;
  const connector = /^Cannot read connector config (.+?): ENOENT\b/.exec(message);
  if (connector)
    return `Nie ma pliku ${connector[1] ?? ''}. Ten plik mówi programowi, która tabela opisuje osobę i co wolno usunąć. Propozycję przygotuje \`stonekeep setup --offline\` (niczego nie wysyła, pyta przed zapisem); można go też napisać ręcznie według packages/docs/engine.md.`;
  const kind = /^Cannot read datamap (.+?): (not a file|larger than ([\d.]+) MB)/.exec(message);
  if (kind)
    return `Nie da się odczytać mapy danych ${kind[1] ?? ''}: ${kind[3] === undefined ? 'to nie jest zwykły plik.' : `plik jest większy niż ${kind[3]} MB, a tyle wynosi granica dla pliku JSON projektu. ${RIGHT_FILE_PL}`}`;
  const long = /^Cannot parse datamap (.+?): more than (\d+) entries in its lists/.exec(message);
  if (long)
    return `Mapa danych ${long[1] ?? ''} ma ponad ${long[2] ?? ''} wpisów, a tyle wynosi granica dla pliku projektu. ${RIGHT_FILE_PL}`;
  // the settings, the policy or another file of the project in place of which stands a pipe or a device
  const rules = /^Cannot read rules file (.+?): not a (?:regular )?file$/.exec(message);
  if (rules)
    return `Nie da się odczytać pliku reguł ${rules[1] ?? ''}: to nie jest zwykły plik (na przykład potok albo urządzenie). Postaw w tym miejscu zwykły plik i uruchom polecenie jeszcze raz.`;
  const other = /^Cannot read (?:policy )?(.+?): not a (?:regular )?file$/.exec(message);
  if (other)
    return `Nie da się odczytać ${other[1] ?? ''}: to nie jest zwykły plik (na przykład potok albo urządzenie). Postaw w tym miejscu zwykły plik i uruchom polecenie jeszcze raz.`;
  const broken = /^Cannot parse datamap (.+?): ([\s\S]+)$/.exec(message);
  if (broken)
    return `Nie da się odczytać mapy danych ${broken[1] ?? ''}, bo to nie jest poprawny JSON (${broken[2] ?? ''}). Przywróć ją z historii repozytorium albo utwórz na nowo: \`stonekeep scan\`.`;
  return message;
}

export function parserProblemPl(sentence: string): string {
  for (const [pattern, say] of SENTENCES) {
    const found = pattern.exec(sentence);
    if (found) return say(...found.slice(1));
  }
  return sentence;
}

/**
 * 42501, in words: which right is missing, by what the run was doing when the server refused, and what to
 * grant. Undefined for any other error. `message` is the sanitized one of the engine, which names the table
 * only where the server named it plainly. `readsOnly`: the command changes nothing (a dry run, a copy), so
 * the right can only be the one to read. Where nothing tells, no single right is named.
 */
export function noTableRightPl(message: string, readsOnly = false): string | undefined {
  if (!/\b42501\b/.test(message)) return undefined;
  const table = /table "([^"]+)"/.exec(message)?.[1];
  const on = table ?? 'tabela';
  const where = table === undefined ? 'jednej z tabel' : `tabeli ${table}`;
  const step = /during (subject lock|delete on|detach on|anonymize on|copying)/.exec(message)?.[1];
  const right =
    step === 'detach on' || step === 'anonymize on'
      ? 'UPDATE'
      : step === 'delete on'
        ? 'DELETE'
        : step === 'copying' || readsOnly
          ? 'SELECT'
          : undefined;
  const columns =
    'Prawa tylko do pojedynczych kolumn nie wystarczą, bo program czyta i zmienia całe wiersze: nadaj prawo do całej tabeli albo odbierz jej prawa do pojedynczych kolumn. Tabelę, której rola nie może czytać wcale, program pomija, nazywa i zostawia wiersze, których ta tabela może potrzebować.';
  if (right === 'SELECT')
    return `Baza odmówiła dostępu (42501): ta rola nie może czytać całych wierszy ${where}. Niczego nie zmieniono. Nadaj jej prawo do całej tabeli (GRANT SELECT ON ${on} TO rola). ${columns}`;
  // The lock (`SELECT ... FOR UPDATE`) needs both, and the server does not say which of them is missing.
  if (step === 'subject lock')
    return (
      `Baza odmówiła dostępu (42501): blokada wiersza osoby przed zmianą wymaga praw SELECT i UPDATE do ${where}, a tej roli brakuje co najmniej jednego z nich. Niczego nie zmieniono. ` +
      `Nadaj oba (GRANT SELECT, UPDATE ON ${on} TO rola) i uruchom polecenie ponownie.`
    );
  if (right !== undefined)
    return (
      `Baza odmówiła dostępu (42501): tej roli brakuje prawa ${right} do ${where}. Niczego nie zmieniono. ` +
      `Nadaj je (GRANT ${right} ON ${on} TO rola) i uruchom polecenie ponownie.`
    );
  return `Baza odmówiła dostępu (42501)${table === undefined ? '' : ` do tabeli ${table}`}: tej roli brakuje jednego z praw, których potrzebuje to polecenie. Niczego nie zmieniono. Usuwanie i czyszczenie danych potrzebują praw SELECT, UPDATE i DELETE do tabel sprawy, a kopia danych samego SELECT. ${columns}`;
}

/**
 * A reason that the program wrote in English, in Polish: what the engine says about a column it could
 * not empty, and the reason that `setup` proposes for accounting records. Words of a person are returned
 * as they are.
 */
export function reasonPl(reason: string): string {
  const limit =
    /^the (CHECK constraint|unique index|type) (.+) refuses a (second )?placeholder$/.exec(reason);
  if (limit)
    return limit[1] === 'CHECK constraint'
      ? `ograniczenie CHECK ${limit[2] ?? ''} nie przyjmuje wartości zastępczej`
      : limit[1] === 'unique index'
        ? `indeks unikalny ${limit[2] ?? ''} nie przyjmuje drugiej takiej samej wartości zastępczej`
        : `typ ${limit[2] ?? ''} nie przyjmuje wartości zastępczej`;
  return reason ===
    'Accounting records are usually subject to statutory retention (verify the period)'
    ? 'dokumenty księgowe zwykle trzeba przechowywać przez okres wymagany prawem (sprawdź, jaki)'
    : reason;
}

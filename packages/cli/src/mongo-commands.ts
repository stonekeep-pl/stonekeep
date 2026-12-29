/**
 * `stonekeep mongo`: the collections of a MongoDB database and the names of their fields, the documents of
 * one person, a copy of them. Reads only. Deletion is refused before anything is opened.
 *
 * Every output says what the reading was checked on (one real server, MongoDB 8.3.18, with the drivers
 * 8.0.0, 7.10.1 and 6.22.0), what was not checked, and that the server at hand is another version where
 * it says so. Nothing printed here holds a value of a document or the key of the person: names of
 * collections and fields, words for types, counts.
 */
import { existsSync } from 'node:fs';
import { dirname, relative, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import {
  StonekeepError,
  collectSchemaFields,
  errorMessage,
  loadConfig,
  mongo,
} from '@stonekeep/core';
import type { Io } from './index.js';

type MongoDriver = mongo.MongoDriver;
type Question = mongo.MongoQuestion;

export interface MongoDeps {
  /** The driver the user installed. Tests give a stand-in. */
  loadDriver: () => Promise<MongoDriver>;
  now: () => Date;
}

const HELP = `stonekeep mongo: baza MongoDB obok baz SQL. Tylko czyta: kolekcje i nazwy pól, dokumenty jednej osoby, ich kopia.

${mongo.CHECKED_PL}

Użycie:
  stonekeep mongo schema                      Kolekcje, nazwy i typy pól z próbki dokumentów (alias: schemat)
  stonekeep mongo find --subject-env <Z>      Dokumenty jednej osoby: kolekcje i liczby (alias: szukaj)
  stonekeep mongo export --subject-env <Z> --out <plik.zip>   Kopia dokumentów jednej osoby (alias: kopia)
  stonekeep mongo delete                      Odmawia: usuwania z MongoDB jeszcze nie ma (alias: usun)

Adres bazy program czyta ze zmiennej środowiskowej, którą nazywa plik ${mongo.MONGO_CONFIG_FILENAME}
(domyślnie STONEKEEP_MONGO_URL). Potrzebny jest pakiet mongodb w wersji 6, 7 albo 8: npm install mongodb@8
(wersja 8 wymaga Node.js 22.24 lub nowszego; na starszym: npm install mongodb@7).

Opcje:
      --config <plik>     Plik konfiguracji (domyślnie: ${mongo.MONGO_CONFIG_FILENAME})
      --subject-env <Z>   Klucz osoby ze zmiennej środowiskowej Z
      --subject <klucz>   Klucz osoby wprost; zostaje w historii powłoki, lepiej użyć --subject-env
      --key <pole>        Które pole z subject.keys zawiera ten klucz (domyślnie: pierwsze)
      --out <plik.zip>    Tylko export: gdzie zapisać kopię
      --dry-run           Tylko export: pokaż, co trafiłoby do kopii, i niczego nie zapisuj
      --json              Wynik do odczytu przez program
  -h, --help              Ta pomoc

Kody wyjścia: 0 w porządku; 2 błąd; 4 wynik jest niepełny albo są pytania; 5 odmowa (delete).
`;

/** One sentence, before any file is read or any connection is opened. */
export const MONGO_DELETE_REFUSED =
  'Stonekeep nie usuwa jeszcze danych z MongoDB, więc niczego w tej bazie nie zmienił i wniosku osoby nie może dla niej zamknąć: dokumenty tej osoby musi usunąć administrator bazy. To decyzja, a nie brak testu: odczyt sprawdzono na prawdziwym serwerze, a usuwania z MongoDB program nie ma.';

/** The sentence of every output, and one more where the server at hand is not the version that was checked. */
const checkedPl = (serverVersion: string | undefined): string => {
  const other = mongo.otherServerPl(serverVersion);
  return other === undefined ? mongo.CHECKED_PL : `${mongo.CHECKED_PL} ${other}`;
};
const INSTEAD =
  'Co działa: „stonekeep mongo find” pokaże kolekcje i liczby dokumentów tej osoby, a „stonekeep mongo export” zapisze same dokumenty do pliku, z którym administrator może je odszukać.';

const parse = (argv: readonly string[]) =>
  parseArgs({
    args: [...argv],
    allowPositionals: true,
    strict: true,
    options: {
      config: { type: 'string', short: 'c' },
      subject: { type: 'string' },
      'subject-env': { type: 'string' },
      key: { type: 'string' },
      out: { type: 'string', short: 'o' },
      'dry-run': { type: 'boolean', default: false },
      apply: { type: 'boolean', default: false },
      json: { type: 'boolean', default: false },
      help: { type: 'boolean', short: 'h', default: false },
    },
  });
type Values = ReturnType<typeof parse>['values'];

const SUBCOMMANDS: Readonly<Record<string, 'schema' | 'find' | 'export' | 'delete'>> = {
  schema: 'schema',
  schemat: 'schema',
  find: 'find',
  szukaj: 'find',
  export: 'export',
  kopia: 'export',
  delete: 'delete',
  usun: 'delete',
  usuń: 'delete',
};

/** 1 dokument, 2 dokumenty, 5 dokumentów. */
const count = (n: number, one: string, few: string, many: string): string => {
  const last = n % 10;
  const teen = n % 100 >= 12 && n % 100 <= 14;
  return `${n} ${n === 1 ? one : last >= 2 && last <= 4 && !teen ? few : many}`;
};
const documents = (n: number): string => count(n, 'dokument', 'dokumenty', 'dokumentów');

/** The subject key is personal data: taken from a flag or a variable, never printed. */
function subjectFrom(values: Values, io: Io): string {
  if (values.subject !== undefined && values['subject-env'] !== undefined)
    throw new StonekeepError('CONFIG', 'Podaj --subject albo --subject-env, nie oba naraz.');
  const name = values['subject-env'];
  const value = name !== undefined ? io.env[name] : values.subject;
  if (value === undefined || value.length === 0)
    throw new StonekeepError(
      'CONFIG',
      name !== undefined
        ? `Zmienna środowiskowa ${name} (klucz osoby) nie jest ustawiona.`
        : 'Podaj klucz osoby: --subject-env <ZMIENNA> albo --subject <klucz>.',
    );
  return value;
}

const KIND_PL: Readonly<Record<mongo.CollectionKind, string>> = {
  collection: 'kolekcja',
  capped: 'kolekcja o stałym rozmiarze',
  view: 'widok',
  timeseries: 'szereg czasowy',
  system: 'kolekcja serwera',
};

type Role = 'people' | 'configured' | 'not-personal' | 'outside';
const ROLE_PL: Readonly<Record<Role, string>> = {
  people: 'osoby',
  configured: 'w konfiguracji',
  'not-personal': 'bez danych osób według konfiguracji',
  outside: 'poza konfiguracją',
};

function roleOf(name: string, config: mongo.MongoConfig): Role {
  if (name === config.subject.collection) return 'people';
  if (
    Object.hasOwn(config.collections, name) ||
    config.references.some((r) => r.from.collection === name || r.to.collection === name)
  )
    return 'configured';
  return Object.hasOwn(config.notPersonal, name) ? 'not-personal' : 'outside';
}

async function schema(
  config: mongo.MongoConfig,
  root: string,
  values: Values,
  io: Io,
  deps: MongoDeps,
): Promise<number> {
  const driver = await deps.loadDriver();
  const judging = loadConfig(root);
  const read = await mongo.withMongo(driver, config, io.env, async (db, server) => {
    let infos: mongo.CollectionInfo[];
    try {
      infos = await db
        .listCollections({}, { nameOnly: false, maxTimeMS: config.connection.timeoutMs })
        .toArray();
    } catch (error) {
      throw mongo.sanitizeMongoError(error, 'listing the collections');
    }
    const collections = [];
    for (const info of infos.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))) {
      const role = roleOf(info.name, config);
      // the collections of the server itself are named and not opened
      if (mongo.kindOf(info) === 'system') {
        collections.push({ collection: info.name, kind: 'system' as const, role, read: false });
        continue;
      }
      const sample = await mongo.sampleCollection(db, info, {
        sample: config.sample,
        timeoutMs: config.connection.timeoutMs,
      });
      collections.push({ ...sample, role, read: true, ...mongo.judgeSample(sample, judging) });
    }
    return { serverVersion: server.version, collections };
  });

  // What the schemas of the project say about references: a proposal for the config, nothing more.
  let proposed: mongo.ProposedReference[] = [];
  try {
    proposed = mongo.proposedReferences(collectSchemaFields(judging).fields);
  } catch {
    proposed = []; // a project that cannot be scanned still has its database read
  }

  if (values.json) {
    io.stdout(
      `${JSON.stringify(
        {
          adapter: 'mongodb',
          checked: mongo.checkedFor(read.serverVersion),
          checkedServer: mongo.CHECKED_SERVER,
          driverWrittenFor: mongo.WRITTEN_FOR,
          driverRunWith: mongo.RUN_WITH,
          database: config.connection.database,
          ...read,
          proposedReferences: proposed,
        },
        null,
        2,
      )}\n`,
    );
    return 0;
  }
  const lines: string[] = [
    `Baza MongoDB „${config.connection.database}”${read.serverVersion === undefined ? '' : ` (serwer ${read.serverVersion})`}: ${count(read.collections.length, 'kolekcja', 'kolekcje', 'kolekcji')}. Program czyta nazwy i typy pól z próbki dokumentów i nie wypisuje żadnej wartości.`,
    '',
  ];
  for (const c of read.collections) {
    if (!('sampled' in c)) {
      lines.push(`${c.collection}: ${KIND_PL[c.kind]}, nie czytana`, '');
      continue;
    }
    const seen = c.timeLimit
      ? `serwer przerwał czytanie po limicie czasu, obejrzano ${documents(c.sampled)}`
      : c.whole
        ? `obejrzano wszystkie dokumenty (${c.sampled})`
        : `obejrzano ${documents(c.sampled)}${c.estimated === null ? '' : ` z około ${c.estimated}`}, więc rzadkie pola mogły się nie pokazać`;
    lines.push(`${c.collection}: ${KIND_PL[c.kind]}, ${ROLE_PL[c.role]}; ${seen}`);
    if (c.personal.length > 0)
      lines.push(
        `  wygląda na dane osobowe: ${c.personal.map((p) => `${p.path} (${p.category})`).join(', ')}`,
      );
    if (c.toDecide.length > 0)
      lines.push(`  do decyzji człowieka: ${c.toDecide.map((p) => p.path).join(', ')}`);
    for (const d of c.dynamicKeys)
      lines.push(
        `  ${d.under}: ${count(d.keys, 'klucz wygląda', 'klucze wyglądają', 'kluczy wygląda')} na dane (adres, numer, identyfikator), więc nie są wypisane; pola pod nimi stoją pod „*”`,
      );
    if (c.cut) lines.push('  pól jest więcej albo są głębiej, niż program wypisuje');
    for (const f of c.fields)
      lines.push(`  ${f.path}  ${f.types.join(' | ')}  ${f.seen}/${c.sampled}`);
    if (c.role === 'outside' && (c.personal.length > 0 || c.toDecide.length > 0))
      lines.push(
        `  Tej kolekcji nie ma w ${mongo.MONGO_CONFIG_FILENAME}: „stonekeep mongo find” jej nie przeszuka i powie o tym.`,
      );
    lines.push('');
  }
  if (proposed.length > 0) {
    lines.push(
      'Powiązania zapisane w schematach projektu. To propozycja, program niczego z niej nie przyjął:',
      ...proposed.map((p) => `  ${p.from} -> ${p.to} (${p.source})`),
      `Wpisz te, które są prawdziwe, do „references” w ${mongo.MONGO_CONFIG_FILENAME}, z nazwami kolekcji z bazy.`,
      '',
    );
  }
  lines.push(checkedPl(read.serverVersion));
  io.stdout(`${lines.join('\n')}\n`);
  return 0;
}

/** What a question means and what a person can do about it, in a sentence. */
function questionPl(q: Question, config: mongo.MongoConfig): string {
  const at = q.path === undefined ? q.collection : `${q.collection}.${q.path}`;
  const n = q.documents ?? 0;
  const file = mongo.MONGO_CONFIG_FILENAME;
  switch (q.kind) {
    case 'subject_not_found':
      return `${at}: żaden dokument nie ma tego klucza. Sprawdź, czy klucz i pole (--key) są właściwe.`;
    case 'subject_not_unique':
      return `${at}: ten klucz ${n === 1 ? 'ma' : 'mają'} ${documents(n)}. To może być kilka osób, więc żadnego z nich nie uznano za tę osobę i niczego nie szukano po ich pozostałych polach. Podaj klucz, który ma jedna osoba, na przykład --key _id.`;
    case 'other_type':
      return `${at}: ${documents(n)} ma tę samą wartość zapisaną w innym typie (tekst zamiast identyfikatora albo liczby, albo odwrotnie). Nie uznano ${n === 1 ? 'go' : 'ich'} za dokumenty tej osoby. Jeśli kolekcja tak zapisuje ten klucz, dopisz przy tym polu „as” w ${file}.`;
    case 'other_spelling':
      return `${at}: ${documents(n)} ma ten klucz zapisany inną wielkością liter albo ze spacją. Nie uznano ${n === 1 ? 'go' : 'ich'} za dokumenty tej osoby; sprawdź je ręcznie. Inne różnice w zapisie program pomija.`;
    case 'shared':
      return `${at}: ${documents(n)} wskazuje też inną osobę. ${n === 1 ? 'Jest policzony' : 'Są policzone'} osobno${config.collections[q.collection]?.shared === 'include' ? ' i w kopii oznaczone' : ' i nie trafiają do kopii'}; zdecyduj, co z ${n === 1 ? 'nim' : 'nimi'} zrobić.`;
    case 'not_searched':
      return `${at}: tej kolekcji nie ma w ${file}, a nazwy jej pól wyglądają na dane osobowe. Nie została przeszukana. Dopisz ją do „collections” albo do „notPersonal” z powodem.`;
    case 'no_collection':
      return `${at}: ${file} wymienia tę kolekcję, a w bazie jej nie ma. Sprawdź nazwę bazy i kolekcji.`;
    case 'time_limit':
      return `${at}: serwer przerwał czytanie po limicie czasu (connection.timeoutMs). Dokumentów z tej kolekcji może brakować.`;
    case 'too_many':
      return `${at}: dokumentów jest więcej niż limit maxDocuments (${config.maxDocuments}). Wzięto tylko tyle, reszty brakuje.`;
    case 'depth':
      return `${at}: powiązania prowadzą dalej niż „depth” (${config.depth}). Dalszych dokumentów nie szukano.`;
  }
}

async function person(
  command: 'find' | 'export',
  config: mongo.MongoConfig,
  root: string,
  values: Values,
  io: Io,
  deps: MongoDeps,
): Promise<number> {
  const subject = subjectFrom(values, io);
  const dryRun = values['dry-run'];
  let out: string | undefined;
  if (command === 'export' && !dryRun) {
    if (values.out === undefined)
      throw new StonekeepError(
        'CONFIG',
        'Podaj, gdzie zapisać kopię: --out <plik.zip>. Z --dry-run program pokaże wynik i niczego nie zapisze.',
      );
    out = resolve(io.cwd, values.out);
    if (existsSync(out))
      throw new StonekeepError(
        'SAFETY',
        'Plik podany w --out już istnieje. Niczego nie zapisano; podaj nową nazwę.',
      );
  } else if (values.out !== undefined && command === 'find')
    throw new StonekeepError('CONFIG', '--out działa tylko z „stonekeep mongo export”.');

  const driver = await deps.loadDriver();
  const judging = loadConfig(root);
  const found = await mongo.withMongo(driver, config, io.env, async (db, server) => ({
    ...(await mongo.findPerson({ config, db, driver, subject, keyField: values.key, judging })),
    ...(server.version === undefined ? {} : { serverVersion: server.version }),
  }));
  const { result } = found;
  const several = result.questions.some((q) => q.kind === 'subject_not_unique');
  const total = result.collections.reduce((sum, c) => sum + c.documents, 0);

  let written = false;
  let refused: string | undefined;
  if (command === 'export' && several)
    refused =
      'Kopii nie zapisano: ten klucz ma kilka dokumentów w kolekcji osób, więc nie wiadomo, czyje dane trafiłyby do pliku. Podaj klucz, który ma jedna osoba, na przykład --key _id.';
  else if (out !== undefined && total > 0) {
    await mongo.writeMongoCopy(out, found, config, deps.now());
    written = true;
  }

  const code = refused !== undefined ? 2 : result.complete ? 0 : 4;
  if (values.json) {
    io.stdout(
      `${JSON.stringify(
        {
          adapter: 'mongodb',
          checked: mongo.checkedFor(found.serverVersion),
          checkedServer: mongo.CHECKED_SERVER,
          driverWrittenFor: mongo.WRITTEN_FOR,
          driverRunWith: mongo.RUN_WITH,
          database: config.connection.database,
          ...(found.serverVersion === undefined ? {} : { serverVersion: found.serverVersion }),
          ...result,
          ...(command === 'export' ? { written, dryRun } : {}),
          // a request for erasure cannot be closed for this database, whatever was found
          deletion: 'refused',
        },
        null,
        2,
      )}\n`,
    );
    if (refused !== undefined) io.stderr(`error: ${refused}\n`);
    return code;
  }

  const lines: string[] = [];
  const people = config.subject.collection;
  lines.push(
    several
      ? `Osoba: klucz nie wskazuje jednej osoby w kolekcji ${people}.`
      : result.subjectDocuments === 0
        ? `Osoba: w kolekcji ${people} nie ma dokumentu z tym kluczem.`
        : `Osoba: ${documents(result.subjectDocuments)} w kolekcji ${people}.`,
  );
  if (result.collections.length > 0) {
    lines.push('', 'Dokumenty tej osoby (kolekcja, liczba, jak znalezione):');
    for (const c of result.collections)
      lines.push(
        `  ${c.collection}: ${c.documents}${c.shared > 0 ? `, osobno ${c.shared} wspólnych z inną osobą` : ''}; ${c.via.join(', ')}${c.retained === true ? '; konfiguracja każe je zachować (retain)' : ''}`,
      );
  } else lines.push('', 'Nie znaleziono żadnego dokumentu tej osoby.');
  if (result.questions.length > 0) {
    lines.push('', `Do wyjaśnienia (${result.questions.length}):`);
    for (const q of result.questions) lines.push(`  - ${questionPl(q, config)}`);
  }
  if (result.noSign.length > 0)
    lines.push(
      '',
      `Kolekcje spoza konfiguracji, w których nazwy pól nie wskazują na osoby (nie przeszukane): ${result.noSign.join(', ')}.`,
    );
  lines.push(
    '',
    result.complete
      ? 'W kolekcjach z konfiguracji to wszystko, co program znalazł, i nic nie zostało do wyjaśnienia.'
      : 'Wynik jest niepełny: dopóki zostaje coś do wyjaśnienia, dane tej osoby mogą być także gdzie indziej.',
  );
  if (command === 'export')
    lines.push(
      refused ??
        (written
          ? `Kopię zapisano: ${relative(io.cwd, out ?? '') || '.'} (${documents(total)}). Zawiera dane osoby: przechowuj ją i przekaż tak, jak dane osobowe.`
          : dryRun
            ? `Próba (--dry-run): do kopii trafiłoby ${documents(total)}. Niczego nie zapisano.`
            : 'Kopii nie zapisano, bo nie ma czego zapisać.'),
    );
  lines.push('', `Usuwanie: ${MONGO_DELETE_REFUSED}`, '', checkedPl(found.serverVersion));
  io.stdout(`${lines.join('\n')}\n`);
  return code;
}

export async function runMongoCommand(
  argv: readonly string[],
  io: Io,
  deps: MongoDeps = { loadDriver: () => mongo.loadMongoDriver(), now: () => new Date() },
): Promise<number> {
  let parsed: ReturnType<typeof parse>;
  try {
    parsed = parse(argv);
  } catch (error) {
    // the text of the parser names options only, never their values
    io.stderr(`error: ${errorMessage(error)}\n\n${HELP}`);
    return 2;
  }
  const { values, positionals } = parsed;
  const [typed, ...extra] = positionals;
  if (values.help || typed === 'help' || typed === undefined) {
    io.stdout(HELP);
    return values.help || typed === 'help' ? 0 : 2;
  }
  const command = Object.hasOwn(SUBCOMMANDS, typed) ? SUBCOMMANDS[typed] : undefined;
  if (command === undefined || extra.length > 0) {
    io.stderr(
      `error: ${command === undefined ? 'nieznane polecenie po „mongo”' : 'za dużo argumentów'}. Do wyboru: schema, find, export, delete.\n\n${HELP}`,
    );
    return 2;
  }
  // Before the config is read and before any connection: nothing can have been changed.
  if (command === 'delete') {
    if (values.json)
      io.stdout(
        `${JSON.stringify({ adapter: 'mongodb', checked: mongo.CHECKED, deletion: 'refused', changed: false, closable: false }, null, 2)}\n`,
      );
    io.stderr(`error: ${MONGO_DELETE_REFUSED}\n${INSTEAD}\n${mongo.CHECKED_PL}\n`);
    return 5;
  }
  try {
    if (values.apply)
      throw new StonekeepError(
        'CONFIG',
        '--apply nie ma tu zastosowania: „stonekeep mongo” tylko czyta. Niczego nie odczytano.',
      );
    const file = resolve(io.cwd, values.config ?? mongo.MONGO_CONFIG_FILENAME);
    if (!existsSync(file))
      throw new StonekeepError(
        'CONFIG',
        `Nie ma pliku ${relative(io.cwd, file) || file}. Napisz go według wzoru z packages/docs/mongodb.md albo wskaż inny: --config <plik>. Niczego nie odczytano.`,
      );
    const config = mongo.loadMongoConfig(file);
    const root = dirname(file);
    return command === 'schema'
      ? await schema(config, root, values, io, deps)
      : await person(command, config, root, values, io, deps);
  } catch (error) {
    if (!(error instanceof StonekeepError)) throw error;
    io.stderr(`error: ${error.message}\n`);
    return 2;
  }
}

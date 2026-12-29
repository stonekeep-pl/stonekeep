/**
 * Reads two revisions of a project from the local repository and lets `reviewRevisions` judge the
 * difference. Used by `stonekeep pr` and by the report of a release, so both say the same.
 */
import { createHash } from 'node:crypto';
import {
  closeSync,
  existsSync,
  lstatSync,
  openSync,
  readFileSync,
  readdirSync,
  readSync,
  readlinkSync,
  realpathSync,
  statSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, isAbsolute, join, posix, relative, resolve } from 'node:path';
import {
  CHANGE_POLICY_FILENAME,
  CONFIG_FILENAME,
  CI_DIR,
  TWIG_FILE,
  DEFAULT_EXCLUDED_DIRS,
  MAX_FILE_BYTES,
  PATHS_TIME_BUDGET_MS,
  StonekeepError,
  ambiguousText,
  analysePaths,
  changedFiles,
  changedNetworkCalls,
  type MovedCall,
  check,
  classifyFields,
  collectSchemaFields,
  configSchema,
  copyBaseFiles,
  createDataMap,
  fieldFinder,
  dateInZone,
  besideFindings,
  changedEnvAddresses,
  changedSettingsAddresses,
  envAddresses,
  envFilesOf,
  isProductionEnv,
  isBesideCode,
  outsideHosts,
  settingsKind,
  SETTINGS_PL,
  withSettingsHosts,
  decodeSource,
  errorMessage,
  findingsThroughEnv,
  flowsConfigSchema,
  isServerEnvFile,
  globToRegExp,
  identityKey,
  ignoredPaths,
  isSchemaSource,
  isBundle,
  isCodeFile,
  isComponentFile,
  kindOfFile,
  listFiles,
  loadConfig,
  mergeTransfers,
  partsOf,
  typeScriptIn,
  parseChangePolicy,
  parseRetentionPolicy,
  policyRef,
  readDataMap,
  readFileAt,
  reopened,
  resolveMergeBase,
  reviewMessage,
  reviewRevisions,
  skippedKind,
  someFiles,
  transfersFromLost,
  transfersFromPaths,
  transfersFromSchema,
  unmergeTransfers,
  type BaseSnapshot,
  type ChangeReview,
  type ChangedFile,
  type PathFinding,
  type PathReport,
  type CheckResult,
  type FieldIdentity,
  type DataMap,
  type BesideFile,
  type ServerEnvFile,
  type EnvChange,
  type FlowsConfigInput,
  type LoadedChangePolicy,
  type NetworkCall,
  type Location,
  type LostField,
  type Unassessed,
  describedTables,
  type ResolvedConfig,
  type RetentionState,
  type Scope,
  type Transfer,
  type Unchecked,
  type UnreadFile,
  makeTemporary,
  readOwnBytes,
  removeTemporary,
} from '@stonekeep/core';
import { parserProblemPl } from './parser-pl.js';
import { reviewAgainst, type ReviewWithVersions } from './review-command.js';
import { because, textsOf } from './scan-text.js';

/** Where the rules about keeping data are, the same places as in `stonekeep przejrzystosc`. */
/** From so many new open columns on, the report says how a whole table is settled. */
const SETTLED_TOGETHER = 3;

const RETENTION_FILES = ['stonekeep.retention.yaml', 'retencja/reguly.yaml'];

export interface Compared {
  config: ResolvedConfig;
  checked: CheckResult;
  review: ReviewWithVersions;
  changes: ChangeReview;
  proposed?: LoadedChangePolicy | undefined;
  /** Files of code that were read in the checked version. 0: the program has seen no code at all. */
  codeFiles: number;
}

export interface CompareOptions {
  base: string;
  config?: string | undefined;
  datamap?: string | undefined;
  allowIncomplete?: boolean | undefined;
  /** YYYY-MM-DD. Default: today. */
  today?: string | undefined;
}

/** One line of the reader's own words for an unreadable thing; never text of the file. */
const reason = (error: unknown): string => errorMessage(error).split('\n')[0] ?? '';

function loadRules(text: string | undefined, source: string): LoadedChangePolicy | undefined {
  if (text === undefined) return undefined;
  const policy = parseChangePolicy(text, source);
  return { policy, ref: policyRef(policy, text) };
}

/** `Sklep Wisła` in the settings and `sklep-wisla` in the rules are one name. */
const slug = (name: string): string =>
  name
    .toLowerCase()
    .replaceAll('ł', 'l')
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');

const unix = (text: string | undefined): string | undefined => text?.replace(/\r\n/g, '\n');

/** The changed files with their content, to see that they stay the same until the end. */
function stateOf(root: string, base: string): Map<string, string> | undefined {
  try {
    const { inside } = changedFiles(root, resolveMergeBase(root, base));
    const digest = (path: string): string => {
      try {
        // a pipe in place of a changed file would be waited for without end
        return createHash('sha256')
          .update(readOwnBytes(join(root, path)))
          .digest('hex');
      } catch {
        return ''; // deleted, a folder or not to be opened: the list itself says what it was
      }
    };
    return new Map(inside.map((f) => [f.path, `${f.mode} ${f.deleted} ${digest(f.path)}`]));
  } catch {
    return undefined; // the comparison itself says what is wrong with the repository
  }
}

/**
 * A service, a front end or a plugin with no schema of its own: `scan` has nothing to write a map from, so
 * the advice to run it would lead nowhere. Its code can still be judged. Undefined where there is a map, one
 * was named, or anything of a schema was found: then the map has to be made first.
 */
function projectWithoutSchema(
  config: ResolvedConfig,
  options: CompareOptions,
  reading: { allowIncomplete: boolean },
): CheckResult | undefined {
  if (options.datamap !== undefined || existsSync(config.datamapPath)) return undefined;
  const found = check(config, { version: 1, fields: [] }, reading);
  const isNoSchema = found.incomplete.every((x) => x.startsWith('No schema was read'));
  return found.nothingRead === true && isNoSchema ? found : undefined;
}

export async function compareRevisions(root: string, options: CompareOptions): Promise<Compared> {
  const loaded = loadConfig(root, { configPath: options.config, datamapPath: options.datamap });
  const atStart = stateOf(loaded.root, options.base);
  const ignored = new Set(atStart === undefined ? [] : ignoredPaths(loaded.root));
  // as patterns: the path itself, and what stands in it for a wildcard is any one character
  const patterns = [...ignored].map((path) => `/${path.replace(/[*?]/g, '?')}`);
  const visible = { ...loaded, exclude: [...loaded.exclude, ...patterns] };
  const reading = { allowIncomplete: options.allowIncomplete === true };
  const codeOnly = projectWithoutSchema(visible, options, reading);
  // without a schema the code is all there is to judge: it is not left to a section that nobody has written
  const config = codeOnly ? { ...loaded, flows: loaded.flows ?? {} } : loaded;
  const checked = codeOnly ?? check(visible, readDataMap(config.datamapPath), reading);
  let firstMap: ChangeReview['comparedWith']['firstMap'];
  const review = reviewAgainst(options.base, config, checked, {
    config: options.config,
    datamap: options.datamap,
    leftOut: patterns,
    withoutSchema: codeOnly !== undefined,
    insteadOfMap: (earlier) => {
      const map = mapOfSchema(config, earlier);
      firstMap = map ? 'schema' : 'list';
      return map;
    },
  });
  const { base, head } = review;
  // The base had fields and this version has nothing to read them from: that is no project without a schema.
  const lostSchema = codeOnly !== undefined && base.map.fields.length > 0;
  const today = options.today ?? dateInZone(new Date().toISOString());
  const gaps: string[] = [];
  const notes: string[] = [];
  const local = (file: string): string | undefined => {
    const path = join(config.root, file);
    if (!existsSync(path)) return undefined;
    try {
      return readOwnBytes(path).toString('utf8');
    } catch (error) {
      throw new StonekeepError(
        'CONFIG',
        `${file} nie jest zwykłym plikiem (na przykład potok albo urządzenie), więc go nie odczytano. Zastąp go zwykłym plikiem i uruchom polecenie jeszcze raz.`,
        { cause: error },
      );
    }
  };

  // --- whose rules ---------------------------------------------------------------------------------
  // The base branch as it is today holds what has been accepted: an older branch does not escape a ban
  // that was agreed after it started. The version where the branch started only says whether this
  // branch edited the file.
  const start = base.readFile(CHANGE_POLICY_FILENAME);
  let tip = start;
  try {
    tip = readFileAt(config.root, options.base, CHANGE_POLICY_FILENAME);
  } catch (error) {
    gaps.push(`Nie odczytano zasad z gałęzi bazowej: ${reason(error)}`);
  }
  const mine = local(CHANGE_POLICY_FILENAME);
  let accepted: LoadedChangePolicy | undefined;
  try {
    accepted = loadRules(tip, `${options.base}:${CHANGE_POLICY_FILENAME}`);
  } catch (error) {
    // Nobody can say what was forbidden there. The change that repairs the file needs a person.
    gaps.push(
      `Zasady na gałęzi bazowej są uszkodzone (${CHANGE_POLICY_FILENAME}), więc nie wiadomo, czego zabraniały`,
    );
    notes.push(reason(error));
  }
  const proposed = unix(mine) === unix(start) ? accepted : loadRules(mine, CHANGE_POLICY_FILENAME);

  const named = proposed?.policy ?? accepted?.policy;
  const scope: Scope = {
    ...(named?.organization !== undefined && { organization: named.organization }),
    // not the name of the folder: it differs between computers, and alerts are matched by these ids
    project: named?.project ?? (review.pathPrefix || 'projekt'),
  };

  for (const a of checked.ambiguous) notes.push(ambiguousText(a));
  for (const [key, what] of [
    ['project', 'projektu'],
    ['organization', 'organizacji'],
  ] as const) {
    const [here, there] = [config[key], named?.[key]];
    if (here !== undefined && there !== undefined && slug(here) !== slug(there))
      notes.push(
        `Dwie różne nazwy ${what}: „${here}” w ${CONFIG_FILENAME} i „${there}” w ${CHANGE_POLICY_FILENAME}. Sprawdź, czy to zasady tego projektu.`,
      );
  }

  const unseen = ignored.size === 0 ? [] : listFiles(config.root, [], () => undefined);
  const skipped = unseen.filter((f) => (isSchemaSource(f) || isCodeFile(f)) && within(ignored, f));
  if (skipped.length > 0)
    notes.push(
      `Pominięto pliki, które git ignoruje, bo nie są częścią zmiany: ${someFiles(skipped)}.`,
    );

  // --- what could not be compared --------------------------------------------------------------------
  const say = textsOf('pl');
  if (codeOnly && !lostSchema) {
    // a schema that the settings leave out is there all the same, and the reader has to know it
    const read = new Set(listFiles(config.root, config.exclude, () => undefined));
    const hidden = listFiles(config.root, [], () => undefined).filter(
      (f) => /\.(?:sql|prisma)$/i.test(f) && !read.has(f) && !within(ignored, f),
    );
    const byNames =
      'oceniono sam kod: dane osobowe rozpoznano po nazwach. Kolumn bazy program tu nie zna.';
    notes.push(
      hidden.length > 0
        ? `Schemat jest w plikach, które ustawienia pomijają („exclude” w ${CONFIG_FILENAME}): ${someFiles(hidden)}. Dlatego ${byNames} Jeśli to schemat tej bazy, usuń wpis z „exclude” i uruchom \`stonekeep scan\`.`
        : `W projekcie nie ma pliku schematu, który program czyta, więc ${byNames} Jeśli projekt ma bazę, dodaj jej schemat (np. eksport do pliku .sql) i uruchom \`stonekeep scan\`.`,
    );
  } else if (checked.nothingRead) gaps.push('Nie odczytano żadnego schematu bazy danych');
  if (options.allowIncomplete !== true && (!codeOnly || lostSchema))
    for (const item of checked.incomplete.slice(0, 20)) gaps.push(unreadSchema(item));
  for (const n of [...(base.notes ?? [])]) {
    if (n.code === 'base-map-elsewhere')
      gaps.push(
        `Nie wiadomo, z którą mapą w wersji bazowej porównać ten projekt: ${n.items.join(', ')}`,
      );
    if (n.code === 'base-unreadable')
      gaps.push(`W wersji bazowej uszkodzone są pliki: ${n.items.join(', ')}`);
    if (n.code === 'base-name-unclear' || n.code === 'base-map-outside')
      notes.push(reviewMessage(n));
  }
  // the map of this version was written by a scan that did not read everything: said in every result
  if (checked.mapIncomplete !== undefined)
    notes.push(reviewMessage({ code: 'map-incomplete', items: [checked.mapIncomplete] }));
  if (firstMap === 'schema')
    notes.push(
      `${base.notes?.some((n) => n.code === 'base-map-outside') ? 'Wcześniejszej mapy nie ma' : 'Wersja bazowa nie miała mapy danych'}, więc porównano schematy obu wersji. Mapa jest pierwszym spisem (pola: ${head.map.fields.length}) i nikt jej jeszcze nie porównał z wcześniejszą: przejrzyj ją w całości.`,
    );
  if (firstMap === 'list' && (!codeOnly || lostSchema))
    notes.push(
      'To pierwszy spis, a nie porównanie: wersja bazowa nie miała mapy danych, a jej schematu nie udało się odczytać w całości. Nie wiadomo, które pola są nowe.',
    );
  // Said in the first sentence and not a gap: CI does this with every push to the main branch, where
  // the changes have been checked in their pull requests. A red result there would tell nobody
  // anything and teach everybody to ignore it. A report for a client is another matter: see `wydanie`.
  const self = review.result.notes?.some((n) => n.code === 'base-is-head') === true;

  // --- where the code sends data ---------------------------------------------------------------------
  let changed: ChangedFile[] = [];
  let elsewhere: string[] = [];
  let touched: string[] | undefined;
  if (base.commit !== undefined)
    try {
      const all = changedFiles(config.root, base.commit);
      changed = all.inside;
      touched = changed.flatMap((f) => [f.path, f.movedFrom ?? f.path]);
      elsewhere = all.outside.filter((p) => kindOfFile(p, () => undefined).kind !== 'quiet');
    } catch (error) {
      if (!(error instanceof StonekeepError)) throw error;
      gaps.push(`Nie ustalono, które pliki zmieniono: ${reason(error)}`);
    }
  const { inBase, hadName, typeBefore, tables } = schemaOfBase(config, base, checked, touched);
  const identityOf = new Map(checked.identities.map((f) => [f.id, f]));
  /** New, when the base had none of these columns. One of them is enough for a table to be old. */
  const since = (ids: readonly string[]): Pick<Unchecked, 'isNew' | 'unsure'> => {
    const was = ids.map((id) => {
      const f = identityOf.get(id);
      return f && (hadName(head.map.renamed?.[id]?.from) || inBase(f));
    });
    if (was.includes(true)) return { isNew: false };
    return was.includes(false) ? { isNew: true } : { isNew: true, unsure: true };
  };
  /**
   * The new columns of a table that the base passed over as a list of things, and that waits now: `init`
   * and `check` said of it that nothing has to be done, and this change is what ended that.
   */
  let listsBefore: ReadonlySet<string> | undefined;
  const cameToList = (table: string, columns: readonly string[]): string[] | undefined => {
    const fresh = columns.filter((c) => since([`${table}.${c}`]).isNew);
    if (fresh.length === 0 || since(columnsOf(table)).isNew) return undefined;
    try {
      listsBefore ??= listsOfThingsIn(config, base);
    } catch {
      listsBefore = new Set();
    }
    return listsBefore.has(table) ? fresh : undefined;
  };
  const columnsOf = (table: string): string[] =>
    checked.identities.filter((f) => f.id === `${table}.${f.field}`).map((f) => f.id);
  const record =
    // without the earlier schema nobody knows which ones are new, and the note says so
    firstMap === 'list'
      ? []
      : checked.passedOver
          .filter((p) => p.as === 'record')
          .flatMap((p) => p.columns.map((c) => `${p.table}.${c}`));
  const unchecked: Unchecked[] = [
    // accepted by whoever runs the check, and still not read
    ...(options.allowIncomplete === true ? checked.incomplete : []).map((item): Unchecked => ({
      kind: 'file',
      text: unreadSchema(item),
      isNew: true,
    })),
    ...checked.notChecked.map((n): Unchecked => ({
      kind: 'file',
      text: say.what(n),
      file: n.file,
      line: n.line,
      isNew: base.readFile(n.file) === undefined,
    })),
    ...checked.toCheck.map((f): Unchecked => ({
      kind: 'field',
      text: `Pole „${f.id}”, którego nazwa nie rozstrzyga: ${say.why[f.why]}`,
      file: f.location.file,
      line: f.location.line,
      // settled before for another type: that is new, whatever the base calls it
      ...(f.why === 'retyped' ? { isNew: true } : since([f.id])),
    })),
    // settled for another type: after `scan` the new map holds the new one, and only the base still knows
    ...reopened(
      base.map,
      checked.settled.filter((s) => !checked.toCheck.some((f) => f.id === s.id)),
    ).map((f): Unchecked => ({
      kind: 'field',
      text: `Pole „${f.id}”: ${say.why[f.why]}`,
      file: f.location.file,
      line: f.location.line,
      isNew: true,
    })),
    ...checked.notAssessed.map(({ table, columns, location }): Unchecked => {
      const came = cameToList(table, columns);
      return {
        kind: 'table',
        text:
          came === undefined
            ? `Tabela „${table}”: nic w niej nie wskazuje na ludzi, ale nikt jej jeszcze nie ocenił`
            : `Tabela „${table}”: dotąd pominięta jako lista rzeczy, bez pytań. Ta zmiana dodaje ${came.length === 1 ? `kolumnę ${came.join('')}, której nazwa tego nie rozstrzyga` : `kolumny ${came.join(', ')}, których nazwy tego nie rozstrzygają`}, więc tabela czeka na ocenę`,
        file: location.file,
        line: location.line,
        ...(came === undefined ? since(columnsOf(table)) : { isNew: true }),
      };
    }),
    // the table was there and has a new column: the line about the table alone would not tell
    ...checked.notAssessed.flatMap(({ table, columns, location, added }) =>
      since(columnsOf(table)).isNew || cameToList(table, columns) !== undefined
        ? []
        : columns.flatMap((column): Unchecked[] => {
            const id = `${table}.${column}`;
            const text = `Pole „${id}” w tabeli, której nikt jeszcze nie ocenił`;
            // the migration that added the column, and not the one that made the table
            const { file, line } =
              added !== undefined && Object.hasOwn(added, column)
                ? (added[column] ?? location)
                : location;
            return since([id]).isNew ? [{ kind: 'field', text, file, line, ...since([id]) }] : [];
          }),
    ),
    ...record
      .filter((id) => since([id]).unsure)
      .map((id): Unchecked => ({
        kind: 'field',
        text: `Pole „${id}”: kwota, data lub podobna kolumna w tabeli o ludziach`,
        ...since([id]),
      })),
    ...(elsewhere.length > 0
      ? [
          {
            kind: 'code' as const,
            text: `Poza katalogiem projektu zmieniono plików z kodem: ${elsewhere.length}. Ta kontrola ich nie czyta.`,
            isNew: false,
          },
        ]
      : []),
  ];
  if (unchecked.some((u) => u.isNew && (u.kind === 'field' || u.kind === 'table')))
    for (const [was, is] of renamedTables(tables(), columnsByTable(checked.identities)))
      notes.push(
        `Wygląda na zmianę nazwy tabeli: ${was} → ${is}. Jej kolumny są dlatego na liście jako nowe. Jeśli to ta sama tabela, przenieś decyzje: stonekeep migracja --rename ${was}=${is}`,
      );
  // Each open column has a line of its own here. Whoever answers them does it table by table, and the
  // lines for that are in the scan: said where the person meets the questions.
  const openNew = unchecked.filter((u) => u.isNew && (u.kind === 'field' || u.kind === 'table'));
  if (openNew.length >= SETTLED_TOGETHER)
    notes.push(
      'Nowe pola do sprawdzenia rozstrzyga się tabelami, jednym wierszem w „overrides” na tabelę. Gotowe wiersze z nazwami kolumn pokazuje: stonekeep scan --dry-run --pytania. Wiersz dotyczy tylko kolumn, które wymienia, a nowa kolumna wróci jako pytanie.',
    );
  const code = await codeTransfers(config, base, head, scope, changed, {
    fields: checked.toCheck,
    tables: checked.notAssessed,
    described: describedTables(checked),
  });
  const unread = unreadFiles(
    config,
    base,
    changed,
    code,
    new Map(checked.notChecked.filter((n) => n.kind === 'form').map((n) => [n.file, say.what(n)])),
    checked.incomplete,
    options.allowIncomplete === true,
  );
  // The place is the choice of the project, so these are no gap. Still nobody has read them, and a file
  // that was moved there, changed and renamed in one step can only be seen here.
  const aside = changed.filter(
    (f) =>
      !f.deleted &&
      f.modeBefore === undefined &&
      f.movedFrom === undefined &&
      /^(?:analysed|code)$/.test(kindOfFile(f.path, () => undefined).kind) &&
      leftOut(f.path, code.settings)?.reason === 'excluded',
  );
  if (aside.length > 0)
    notes.push(
      `Nowe pliki z kodem w miejscach pominiętych w ustawieniach (${aside.length}): ${aside
        .map((f) => f.path)
        .sort()
        .join(', ')}. Nikt ich tu nie sprawdził.`,
    );
  for (const one of code.gaps) gaps.push(one);
  const listed = new Set(unread.map((u) => u.file));
  for (const one of code.unchecked.filter((u) => u.file === undefined || !listed.has(u.file)))
    unchecked.push(one);

  // --- how long data is kept -------------------------------------------------------------------------
  const retentionOf = (read: (file: string) => string | undefined, which: string) => {
    for (const file of RETENTION_FILES) {
      const text = read(file);
      if (text === undefined) continue;
      const state = retentionState(text, file);
      if (state) return state;
      gaps.push(`Nie odczytano reguł przechowywania (${which}): ${file}`);
      return undefined;
    }
    return undefined;
  };
  const before = retentionOf((f) => base.readFile(f), 'wersja bazowa');
  const now = retentionOf(local, 'ta wersja');

  const atEnd = stateOf(config.root, options.base);
  const moved = [...new Set([...(atStart?.keys() ?? []), ...(atEnd?.keys() ?? [])])].filter(
    (f) => atStart?.get(f) !== atEnd?.get(f),
  );
  if (moved.length > 0)
    gaps.push(
      `W trakcie sprawdzania zmieniły się pliki (${moved.length}): ${someFiles(moved)}. Wynik może dotyczyć innej wersji niż podana. Uruchom sprawdzenie jeszcze raz.`,
    );

  const hasAnswers =
    Object.keys(base.policy?.fields ?? {}).length > 0 ||
    base.map.fields.some((f) => f.rule === 'override');
  const changes = reviewRevisions({
    scope,
    comparedWith: {
      label: options.base,
      commit: base.commit,
      ...(self && { self }),
      ...(firstMap && { firstMap }),
    },
    base: {
      snapshot: base,
      transfers: mergeTransfers(
        unmergeTransfers([...transfersFromSchema(base, scope), ...code.before]),
      ),
      lost: code.lost.before,
      retention: before,
    },
    head: {
      snapshot: head,
      transfers: mergeTransfers(
        unmergeTransfers([...transfersFromSchema(head, scope), ...code.now]),
      ),
      lost: code.lost.now,
      retention: now,
    },
    findings: review.result,
    named: namedInThisChange(code.settings),
    notReadNow: schemaFilesNotRead(config.root, [...checked.incomplete, ...checked.warnings]),
    unmapped: checked.unmapped,
    // a part that was not read could hold the field
    ...(checked.incomplete.length === 0 && { identities: checked.identities }),
    accepted,
    proposed,
    ...(hasAnswers && {
      types: {
        before: (id: string, earlier: string | undefined) => {
          const f = identityOf.get(id);
          return f && typeBefore(f, head.map.renamed?.[id]?.from ?? earlier);
        },
        now: (id: string) => identityOf.get(id)?.type,
      },
    }),
    unchecked,
    record: record
      .filter((id) => {
        const { isNew, unsure } = since([id]);
        return isNew && !unsure;
      })
      .sort(),
    unread,
    network: code.network,
    isNewLine: (file: string, line: number) => code.newLines.has(`${file}:${line}`),
    recognised: Object.fromEntries(
      Object.entries(checked.reasons).map(([id, r]) => [id, because(r, 'pl')]),
    ),
    gaps,
    notes,
    today,
  });
  return { config, checked, review, changes, proposed, codeFiles: code.filesRead };
}

/** Files that the scan of this version names as not read and that are there: their fields are not gone. */
function schemaFilesNotRead(root: string, said: readonly string[]): string[] {
  const files = said.flatMap((s) => {
    const file =
      /^(?:Skipped|Could not read|Could not parse|Failed to parse|Not judged) (.+?)(?::|;|,|$)/.exec(
        s,
      )?.[1];
    return file === undefined ? [] : [file];
  });
  return [...new Set(files)].filter((file) => existsSync(join(root, file)));
}

/**
 * A schema file that was not read, or one that was read and whose names were not all judged: in a big
 * project its other tables can be asked about in the same result, so the words must not say "not read".
 */
export function unreadSchema(item: string): string {
  if (/^Not judged /.test(item)) return parserProblemPl(item);
  // SQL and Prisma are schemas by their name; TypeScript, JSON and YAML only by what they hold
  const file = /^(?:Skipped|Could not read|Could not parse|Failed to parse) (.+?)(?::|$)/.exec(
    item,
  )?.[1];
  const byContent = file !== undefined && /\.(?:[cm]?ts|json|ya?ml)$/i.test(file);
  return `${byContent ? 'Nie odczytano pliku' : 'Nie odczytano pliku schematu'}: ${parserProblemPl(item)}`;
}

/** Nothing was compared when the earlier version had no room, so there is no result to show either. */
function diskError(error: unknown): unknown {
  const { code, syscall } = error as NodeJS.ErrnoException;
  if (code === undefined || syscall === undefined) return error;
  return new StonekeepError(
    'IO',
    `Nie udało się zapisać wcześniejszej wersji w folderze tymczasowym ${tmpdir()} (${code}). Zwolnij miejsce albo wskaż inny folder w zmiennej ${process.platform === 'win32' ? 'TEMP' : 'TMPDIR'} i uruchom polecenie jeszcze raz.`,
    { cause: error },
  );
}

/** What a schema can be read from. */
const MAY_HOLD_SCHEMA = /\.(?:sql|prisma|[cm]?ts|json|ya?ml)$/i;

/** Reads the schema that the base had. `rules` are the settings that it is read with. */
function readSchemaOf<T>(
  config: ResolvedConfig,
  base: BaseSnapshot,
  rules: Partial<ResolvedConfig>,
  read: (config: ResolvedConfig) => T,
): T {
  let root: string | undefined;
  try {
    root = makeTemporary('stonekeep-schema-');
    if (base.commit !== undefined)
      copyBaseFiles(config.root, base.commit, (f) => MAY_HOLD_SCHEMA.test(f), root);
    const datamapPath = join(root, relative(config.root, config.datamapPath));
    return read({ ...config, ...rules, root, datamapPath });
  } catch (error) {
    throw diskError(error);
  } finally {
    if (root !== undefined) removeTemporary(root);
  }
}

/** The tables that the base passed over as lists of things, as `scan` there would have said it. */
function listsOfThingsIn(config: ResolvedConfig, base: BaseSnapshot): ReadonlySet<string> {
  if (base.commit === undefined) return new Set();
  return readSchemaOf(
    config,
    base,
    base.scanRules,
    (earlier) =>
      new Set(
        check(earlier, { version: 1, fields: [] })
          .passedOver.filter((p) => p.as === 'things')
          .map((p) => p.table),
      ),
  );
}

/**
 * What the map of the base would have said, with the settings of today: there were no accepted ones.
 * Undefined when that schema, or a part of it, is not read: then nobody knows what it held.
 */
function mapOfSchema(config: ResolvedConfig, base: BaseSnapshot): DataMap | undefined {
  return readSchemaOf(config, base, {}, (earlier) => {
    const { fields, incomplete, notChecked } = collectSchemaFields(earlier);
    const whole = fields.length > 0 && incomplete.length === 0;
    return whole && !notChecked.some((n) => n.kind === 'form')
      ? createDataMap(classifyFields(fields, earlier))
      : undefined;
  });
}

/**
 * Did the base have this column? Its schema is read as a whole: a step that renames a table says nothing when
 * it is read alone, and a word in the text of a file does not say which table it belongs to. Undefined when
 * the base has something that was not read and that is not there today in the same way.
 */
function schemaOfBase(
  config: ResolvedConfig,
  base: BaseSnapshot,
  checked: CheckResult,
  /** Names of the changed files, before and now. Undefined: nobody knows which ones changed. */
  touched: readonly string[] | undefined,
): {
  inBase: (f: FieldIdentity) => boolean | undefined;
  /** Had it a field with this name, which a person has changed since? */
  hadName: (name: string | undefined) => boolean;
  typeBefore: (f: FieldIdentity, earlierName: string | undefined) => string | undefined;
  tables: () => Tables;
} {
  const none = (): Tables => new Map();
  if (base.commit === undefined)
    return {
      inBase: () => undefined,
      hadName: () => false,
      typeBefore: () => undefined,
      tables: none,
    };
  if (touched?.some((f) => MAY_HOLD_SCHEMA.test(f)) === false)
    return {
      inBase: () => true,
      hadName: () => false,
      typeBefore: () => undefined,
      tables: none,
    };
  const unread = (r: Pick<CheckResult, 'incomplete' | 'notChecked'>): string[] => [
    ...r.incomplete,
    ...r.notChecked.map((n) => `${n.kind} ${n.file} ${n.what}`),
  ];
  let kept:
    | {
        known: ReadonlySet<string>;
        whole: boolean;
        tables: Tables;
        types: ReadonlyMap<string, string | undefined>;
      }
    | undefined;
  const read = () =>
    (kept ??= readSchemaOf(config, base, base.scanRules, (earlier) => {
      const schema = collectSchemaFields(earlier);
      const today = new Set(unread(checked));
      return {
        known: new Set(schema.fields.map(identityKey)),
        tables: columnsByTable(schema.fields),
        // by identity, and by the plain name for a field that has another one now
        types: new Map(
          schema.fields.flatMap((f) =>
            [identityKey(f), `${f.entity}.${f.field}`].map((k) => [
              k,
              f.fullType ?? f.nativeType ?? f.rawType,
            ]),
          ),
        ),
        whole: unread(schema).every((line) => today.has(line)),
      };
    }));
  return {
    inBase: (f) => read().known.has(identityKey(f)) || (read().whole ? false : undefined),
    hadName: (name) => name !== undefined && read().types.has(name),
    typeBefore: (f, name) => read().types.get(name ?? identityKey(f)),
    tables: () => read().tables,
  };
}

type Tables = ReadonlyMap<string, { name: string; columns: ReadonlySet<string> }>;
function columnsByTable(fields: readonly Omit<FieldIdentity, 'id'>[]): Tables {
  const tables = new Map<string, { name: string; columns: Set<string> }>();
  for (const f of fields) {
    const key = identityKey({ ...f, field: '' });
    const table = tables.get(key) ?? { name: f.entity, columns: new Set<string>() };
    tables.set(key, { ...table, columns: table.columns.add(f.field) });
  }
  return tables;
}

/** A table that is gone and one that came in the same change, with at least two thirds of the columns of both. */
function renamedTables(before: Tables, now: Tables): [was: string, is: string][] {
  const gone = [...before].filter(([key]) => !now.has(key)).map(([, t]) => t);
  const came = [...now].filter(([key]) => !before.has(key)).map(([, t]) => t);
  return gone.flatMap((was): [string, string][] => {
    const alike = came.filter((is) => {
      const same = [...was.columns].filter((c) => is.columns.has(c)).length;
      return same >= 3 && same * 3 >= Math.max(was.columns.size, is.columns.size) * 2;
    });
    // two tables that are both alike: nobody can tell which one it became
    const [is, ...more] = alike;
    return is && more.length === 0 ? [[was.name, is.name]] : [];
  });
}

function retentionState(text: string, file: string): RetentionState | undefined {
  let parsed;
  try {
    parsed = parseRetentionPolicy(text);
  } catch (error) {
    if (error instanceof StonekeepError) return undefined; // the caller says which file
    throw error;
  }
  if (!parsed.ok) return undefined;
  return {
    file,
    rules: Object.fromEntries(
      parsed.policy.rules.map((r) => [
        r.id,
        {
          digest: createHash('sha256')
            .update(
              JSON.stringify([r.kind, r.scope, r.start, r.period, r.endsEarlyOn, r.appliesWhen]),
            )
            .digest('hex'),
          columns: r.scope.columns.map((c) => `${r.scope.table}.${c}`),
        },
      ]),
    ),
  };
}

interface CodeSettings {
  flows: FlowsConfigInput;
  exclude: string[];
}

/** Targets that the settings of this version name and those of the base did not, or named otherwise. */
function namedInThisChange(settings: readonly CodeSettings[]): Record<string, string> {
  const [base, head] = settings;
  if (base === undefined || head === undefined) return {};
  const targetsOf = (s: CodeSettings): Record<string, { name: string }> => {
    const { http, targets } = flowsConfigSchema.parse(s.flows);
    return { ...http?.targets, ...targets };
  };
  const before = targetsOf(base);
  return Object.fromEntries(
    Object.entries(targetsOf(head))
      .filter(([key, t]) => !Object.hasOwn(before, key) || before[key]?.name !== t.name)
      .map(([key, t]) => [key, t.name]),
  );
}

interface CodeResult {
  before: Transfer[];
  now: Transfer[];
  /** Ways in files of the change that end where nobody can follow them. */
  lost: { before: Transfer[]; now: Transfer[] };
  gaps: string[];
  unchecked: Unchecked[];
  network: NetworkCall[];
  /** Settings of both versions; empty when the project has no section `flows`. */
  settings: CodeSettings[];
  /** `file:line` of the code that this change wrote. */
  newLines: ReadonlySet<string>;
  /** Files of this version that the analysis skipped. */
  skipped: ReadonlySet<string>;
  /** Those of them that it did not get to, or not to the end of. */
  unfinished: ReadonlySet<string>;
  /** Files of this change with syntax errors. */
  broken: ReadonlySet<string>;
  /** Files of code of the new version that were read. */
  filesRead: number;
}

/**
 * Paths in the code of both versions, found with the settings of both. A pull request that stops
 * following a logger in the configuration would otherwise make its own new path invisible.
 */
async function codeTransfers(
  config: ResolvedConfig,
  base: ReviewWithVersions['base'],
  head: ReviewWithVersions['head'],
  scope: Scope,
  changed: readonly ChangedFile[],
  unassessed: Unassessed,
): Promise<CodeResult> {
  const none: CodeResult = {
    before: [],
    now: [],
    lost: { before: [], now: [] },
    gaps: [],
    unchecked: [],
    network: [],
    settings: [],
    newLines: new Set(),
    skipped: new Set(),
    unfinished: new Set(),
    broken: new Set(),
    filesRead: 0,
  };
  const settings: CodeSettings[] = [];
  const baseText = base.readFile(CONFIG_FILENAME);
  if (baseText !== undefined)
    try {
      const raw = configSchema.safeParse(JSON.parse(baseText));
      if (raw.success && raw.data.flows)
        settings.push({ flows: raw.data.flows, exclude: raw.data.exclude });
    } catch {
      // the damaged file of the base is a finding of the older review already
    }
  if (config.flows) settings.push({ flows: config.flows, exclude: config.exclude });
  if (settings.length === 0)
    return {
      ...none,
      unchecked: [
        {
          kind: 'code',
          text: 'Kodu nie sprawdzono: projekt nie ma sekcji flows w stonekeep.config.json. Nie wiadomo, czy dane trafiają do dzienników, usług zewnętrznych lub AI.',
          isNew: false,
        },
      ],
    };
  const different = [...new Map(settings.map((s) => [JSON.stringify(s), s])).values()];
  // what this change stops to call grave stays that until the change is accepted
  const grave = head.graveBefore ?? [];
  const isGrave = fieldFinder(grave);
  const overrides = Object.fromEntries(
    Object.entries(config.overrides).filter(([name]) => isGrave(name).length === 0),
  );
  const map = createDataMap([
    ...new Map([...base.map.fields, ...head.map.fields, ...grave].map((f) => [f.id, f])).values(),
  ]);
  let temp: string | undefined;
  try {
    const folder = (temp = makeTemporary('stonekeep-base-'));
    const touched = new Set(changed.map((f) => f.movedFrom ?? f.path));
    const copied =
      base.commit === undefined
        ? undefined
        : copyBaseFiles(
            config.root,
            base.commit,
            // a folder such as `vendor` can hold thousands of files: only those of the change are read there
            (f) =>
              (isCodeFile(f) || CODE_SETTINGS.test(f) || TWIG_FILE.test(f)) &&
              (!f.split('/').some((part) => NEVER_READ.has(part) && !CI_DIR.test(part)) ||
                touched.has(f)),
            folder,
          );
    const out = { before: [] as Transfer[], now: [] as Transfer[] };
    const { lost, outside } = compareLists(config.root, copied, base, changed);
    const unread = { before: new Set<string>(), now: new Set<string>() };
    const unfinished = { before: new Set<string>(), now: new Set<string>() };
    const here = changed.filter((f) => !f.deleted);
    const first = {
      // a new file has no earlier version that could be missed
      before: changed.map((f) => f.movedFrom ?? f.path).filter((f) => copied?.includes(f) === true),
      // a link leads somewhere else, and another repository is no file
      now: here.filter((f) => f.mode.startsWith('100')).map((f) => f.path),
    };
    const nameNow = new Map(here.flatMap((f) => (f.movedFrom ? [[f.movedFrom, f.path]] : [])));
    const nameBefore = new Map([...nameNow].map(([was, now]) => [now, was]));
    let filesRead = 0;
    /** Out of time, as opposed to nested too deeply: that one will be so the next time too. */
    const late = { before: new Set<string>(), now: new Set<string>() };
    const broken = new Set<string>();
    const allBefore = new Set<string>();
    const moved: MovedCall[] = [];
    const seen = { before: new Set<string>(), now: new Set<string>() };
    const lostWays = { before: [] as LostField[], now: [] as LostField[] };
    const unknownValues = { before: [] as Location[], now: [] as Location[] };
    const unknownPieces = { before: [] as Location[], now: [] as Location[] };
    const unsettled = new Set<string>();
    /** Where a field of a person leaves the program in the new version. A log of its own is no such place. */
    const goesOut: Location[] = [];
    /** There are more unknown values than the list of places holds. */
    let isCut = false;
    const touches = (f: ChangedFile): boolean =>
      [f.path, f.movedFrom ?? f.path].some(
        (p) => isCodeFile(p) || CODE_SETTINGS.test(p) || TWIG_FILE.test(p),
      );
    const isSame =
      copied !== undefined && !changed.some(touches) && lost.length === 0 && outside.length === 0;
    const inReport: PathReport['scope'] = {
      organization: scope.organization ?? '',
      project: scope.project,
      projectFrom: 'configuration',
    };
    // a `.env` file of the change can give a variable of the server another host
    const envChanges = changedEnvAddresses(
      here
        .filter((f) => isServerEnvFile(f.path) && f.mode.startsWith('100'))
        .flatMap((f) => {
          const now = sourceText(join(config.root, f.path));
          const before = base.readFile(f.movedFrom ?? f.path);
          return now === undefined ? [] : [{ path: f.path, before, now }];
        }),
    );
    const envUsed = new Set<EnvChange>();
    // scenarios of automation, shell scripts, CI and the files of settings that give a variable its address
    const beside = besideFiles(config.root, base, changed, different);
    const knownBefore = outsideHosts(beside.before);
    const settingsChanges = changedSettingsAddresses(
      beside.now
        .filter((f) => settingsKind(f.path) !== undefined && here.some((c) => c.path === f.path))
        .map((f) => ({
          path: f.path,
          before: beside.before.find((b) => b.path === f.path)?.text,
          now: f.text,
        })),
      // the same host in one more file is no new address
    ).filter((c) => knownBefore.get(c.name)?.includes(c.host) !== true);
    // a variable that a `.env` of a developer sets is asked about there: nobody knows which file wins
    // over a pattern. What compose, CI or an `.env` for the server says, no file of one machine takes away.
    const ofServer = new Set(
      listFiles(config.root, [], () => undefined)
        .filter((p) => isServerEnvFile(p) && !isProductionEnv(p))
        .flatMap((p) => envAddresses(sourceText(join(config.root, p)) ?? '').map((a) => a.name)),
    );
    const hostsIn = (files: readonly BesideFile[]): ((name: string) => readonly string[]) => {
      const server = outsideHosts(files, 'server');
      const pattern = outsideHosts(files, 'pattern');
      return (name) => server.get(name) ?? (ofServer.has(name) ? [] : (pattern.get(name) ?? []));
    };
    const [hostsBeforeIn, hostsNowIn] = [
      hostsIn([...beside.before, ...beside.env.before]),
      hostsIn([...beside.now, ...beside.env.now]),
    ];
    const hostsOf = {
      before: hostsBeforeIn,
      // a change that takes the address out of the settings does not make the recipient unknown: the
      // repository has named it, and nothing in it says that the server got another one
      now: (name: string): readonly string[] => {
        const now = hostsNowIn(name);
        return now.length > 0 ? now : hostsBeforeIn(name);
      },
    };
    const besideRead = { n8n: 0, make: 0, shell: 0, ci: 0 };
    // one time for both versions: what the first one leaves goes to the second
    const until = performance.now() + PATHS_TIME_BUDGET_MS;
    let runs = different.length * (isSame ? 1 : 2);
    for (const { flows, exclude } of different) {
      const found = { before: [] as PathFinding[], now: [] as PathFinding[] };
      const missed = { before: new Set<string>(), now: new Set<string>() };
      let hostsBefore: ReadonlySet<string> | undefined;
      for (const [side, root] of [
        ['before', folder],
        ['now', config.root],
      ] as const) {
        // nothing that the analysis reads is different: the second run would say the same again
        if (side === 'before' && isSame) continue;
        const { findings, uncalled, coverage, warnings } = await analysePaths({
          root,
          config: flows,
          map,
          noSchema: map.fields.length === 0,
          unassessed,
          ruleSet: config.ruleSet,
          overrides,
          exclude,
          first: first[side],
          always: first[side],
          askIn: first[side],
          onRead: (f) => seen[side].add(f),
          onLost: (x) => lostWays[side].push(x),
          // who a constant is, the settings say only for the address that it had
          hostsBefore,
          onHosts: (hosts) => {
            if (side === 'now') return;
            hostsBefore = hosts;
            for (const h of hosts) allBefore.add(h);
          },
          onMoved: (call) => moved.push(call),
          scope: inReport,
          fixesFor: [],
          timeBudgetMs: Math.max(
            0,
            (until - PATHS_TIME_BUDGET_MS / 20 - performance.now()) / runs--,
          ),
        });
        // what nothing calls is in the change all the same: it asks, see `transfersFromPaths`
        found[side] = [...findings, ...(uncalled ?? [])];
        if (side === 'now')
          for (const f of findings)
            if (f.sink.kind !== 'log' && f.sink.kind !== 'storage')
              goesOut.push(f.sink.location, ...f.alsoAt);
        for (const { file, reason: why } of coverage.unread) {
          unread[side].add(file);
          if (why === 'time' || why === 'too_deep') {
            missed[side].add(file);
            unfinished[side].add(file);
          }
          if (why === 'time') late[side].add(file);
          if (why === 'syntax' && side === 'now') broken.add(file);
        }
        for (const g of coverage.gaps)
          if (g.code === 'not_settled') for (const p of g.at) unsettled.add(p.file);
          else if (g.code === 'unknown_value' || g.code === 'free_text') {
            for (const one of g.at) unknownValues[side].push(one);
            if (side === 'now' && g.more !== undefined) isCut = true;
          } else if (g.code === 'unknown_piece')
            for (const one of g.at) unknownPieces[side].push(one);
        for (const w of warnings ?? [])
          unread[side].add(
            w.code === 'import_not_matched' ? w.location.file : `modelModules: ${w.type}`,
          );
        const { ts, js, php, py = 0 } = coverage.files;
        if (side === 'now') filesRead = Math.max(filesRead, ts + js + php + py);
      }
      if (isSame) {
        found.before = found.now;
        for (const set of [missed, unfinished, unread, late])
          for (const f of set.now) set.before.add(f);
      }
      // the name of a variable in one file can be the name of the record in another: what an untouched file
      // reads and has sent to the same recipient before is no new question
      const touchedFiles = new Set(changed.flatMap((f) => [f.path, f.movedFrom ?? f.path]));
      const [old, kept] = [found.before, found.now].map((all) => {
        const asked = all.filter(isAskedByName);
        const own = asked.filter((f) => touchedFiles.has(f.source.location.file));
        return {
          all: new Set(asked.map(fieldAndRecipient)),
          own: new Set(own.map(fieldAndRecipient)),
        };
      });
      const isSettled = (f: PathFinding): boolean =>
        isAskedByName(f) &&
        [old, kept].every(
          (x) => x?.all.has(fieldAndRecipient(f)) === true && !x.own.has(fieldAndRecipient(f)),
        );
      found.before = found.before.filter((f) => !isSettled(f));
      found.now = found.now.filter((f) => !isSettled(f));
      // One version may get further than the other. What was seen in a file that the other did not
      // finish is neither new nor gone, so it counts for both. So does a file that git ignores: it
      // is on this computer only, and no part of the change.
      const { http, targets } = flowsConfigSchema.parse(flows);
      const named = { ...http?.targets, ...targets };
      const before = withSettingsHosts(found.before, hostsOf.before);
      const now = withSettingsHosts(found.now, hostsOf.now);
      const context = { map, ruleSet: config.ruleSet, targets: named };
      const besideOf = {
        before: besideFindings(beside.before, { ...context, hostsOf: hostsOf.before }),
        now: besideFindings(beside.now, { ...context, hostsOf: hostsOf.now }),
      };
      for (const kind of ['n8n', 'make', 'shell', 'ci'] as const)
        besideRead[kind] = Math.max(besideRead[kind], besideOf.now.read[kind].length);
      const way = (f: PathFinding): string =>
        `${f.source.entity}.${f.source.field}\u0000${f.sink.recipient.name}`;
      const waysBefore = new Set(before.map(way));
      const throughEnv = findingsThroughEnv(
        now,
        [...envChanges, ...settingsChanges],
        named,
        (f) => !waysBefore.has(way(f)),
      );
      for (const c of throughEnv.used) envUsed.add(c);
      out.before.push(
        ...transfersFromPaths(
          [
            ...before,
            ...seenIn(
              withSettingsHosts(found.now, hostsOf.before),
              nameBefore,
              new Set([...missed.before, ...outside]),
            ),
          ],
          scope,
          map,
        ),
        ...transfersFromPaths(besideOf.before.findings, scope, map),
      );
      out.now.push(
        ...transfersFromPaths(
          [
            ...now,
            ...throughEnv.findings,
            ...seenIn(withSettingsHosts(found.before, hostsOf.now), nameNow, missed.now),
          ],
          scope,
          map,
        ),
        ...transfersFromPaths(besideOf.now.findings, scope, map),
      );
    }
    // A file can be out of reach for a moment while the folder is listed. Then the analysis does not know
    // that there is one, so every changed file has to be confirmed as read.
    for (const f of here)
      if (
        isCodeFile(f.path) &&
        f.mode.startsWith('100') &&
        leftOut(f.path, different) === undefined &&
        !seen.now.has(f.path) &&
        !within(unread.now, f.path)
      )
        [unread, unfinished].forEach((m) => m.now.add(f.path));
    // the bytes of a file that was only moved are in both versions
    const readNow = changed.filter(
      (f) =>
        !f.deleted &&
        isScript(f.path) &&
        f.mode !== '120000' &&
        leftOut(f.path, different) === undefined,
    );
    const textOf = (root: string, path: string): { path: string; text: string }[] => {
      const source = sourceText(join(root, path));
      const text = source === undefined ? undefined : typeScriptIn(path, source);
      return text === undefined ? [] : [{ path, text }];
    };
    const texts = readNow.flatMap((f) => {
      const text = textOf(config.root, f.path);
      // read a moment ago and not now: the calls in it are not known
      const gone = text.length === 0 && sourceText(join(config.root, f.path)) === undefined;
      if (gone && !within(unread.now, f.path))
        [unread, unfinished].forEach((m) => m.now.add(f.path));
      return text;
    });
    const textsBefore = changed
      .filter((f) => isScript(f.movedFrom ?? f.path))
      .flatMap((f) => textOf(folder, f.movedFrom ?? f.path));
    const network = await changedNetworkCalls(
      textsBefore,
      texts,
      different.map((s) => s.flows),
      map,
      () => performance.now() >= until,
      { before: sourcesOf(folder, textOf), now: sourcesOf(config.root, textOf) },
      isSame ? undefined : allBefore,
    );
    // the call itself is in a file that nobody has touched, and goes to another address now
    const others = new Set([...here.map((f) => f.path), ...outside]);
    const elsewhere = new Map(
      moved
        .filter((c) => !others.has(c.location.file))
        .map(({ via, host, name, location: { file, line } }): [string, NetworkCall] => [
          `${file}:${line}`,
          { file, line, via, recipient: host, isHost: true, inCode: name },
        ]),
    );
    const isRead = (file: string): boolean =>
      seen.now.has(file) &&
      !isCut &&
      ![unread.now, unfinished.now, broken, unsettled].some((s) => within(s, file)) &&
      !network.unreadable.includes(file);
    const isPlain = ({ file, line, within: [from, to] = [line, line] }: NetworkCall): boolean =>
      isRead(file) &&
      !goesOut.some((p) => p.file === file && p.line >= from && p.line <= to) &&
      !unknownValues.now.some((p) => p.file === file && p.line >= from && p.line <= to);
    for (const side of ['before', 'now'] as const)
      for (const f of network.unfinished[side]) [unread, unfinished].forEach((m) => m[side].add(f));
    const gaps = [
      ...lost,
      ...unfinishedGaps(
        unfinished,
        late,
        nameBefore,
        new Set(here.map((f) => f.path)),
        changed.some(touches) || different.length > 1,
        unsettled,
      ),
    ];
    return {
      ...none,
      ...out,
      lost: {
        before: lostIn(lostWays.before, new Set(first.before), nameNow, scope, map),
        now: lostIn(lostWays.now, new Set(first.now), new Map(), scope, map),
      },
      gaps,
      filesRead,
      network: [
        ...network.calls.map((c) => (isPlain(c) ? { ...c, isPlain: true as const } : c)),
        ...elsewhere.values(),
      ],
      settings: different,
      newLines: linesWritten(textsBefore, texts, nameNow),
      skipped: unread.now,
      unfinished: unfinished.now,
      broken: new Set([...broken, ...network.unreadable]),
      unchecked: [
        ...[...unread.now].map((file): Unchecked => ({
          kind: 'file',
          text: 'Nie sprawdzono kodu w tym pliku albo typu z konfiguracji',
          file,
          // not reached this time, and the same as before
          isNew:
            !unread.before.has(file) &&
            (!unfinished.now.has(file) || here.some((f) => f.path === file)),
        })),
        ...newUnknown(unknownValues, nameNow),
        ...newUnknown(unknownPieces, nameNow).map((u) => ({ ...u, isPiece: true as const })),
        ...envNotes([...envChanges, ...settingsChanges], envUsed),
        ...besideNote(besideRead),
        {
          kind: 'code',
          text: `Kod: przeczytane pliki TypeScript, JavaScript, PHP i Python: ${filesRead}, razem z przekazaniami między funkcjami i plikami. Innych języków ani kodu bibliotek nie sprawdzono.${changed.some((f) => isComponentFile(f.path)) ? ' Z komponentów Vue, Svelte i Astro przeczytano tylko skrypt w TypeScript.' : ''}`,
          isNew: false,
        },
      ],
    };
  } catch (error) {
    if (!(error instanceof StonekeepError)) throw diskError(error);
    // The project asked for this analysis. Without it nobody may read the result as "nothing new".
    return {
      ...none,
      settings: different,
      gaps: [`Nie sprawdzono kodu, choć projekt tego wymaga: ${reason(error)}`],
    };
  } finally {
    if (temp !== undefined) removeTemporary(temp);
  }
}

/** Lines that the earlier text of the same file did not have, as often as they stand there more. */
function linesWritten(
  before: readonly { path: string; text: string }[],
  now: readonly { path: string; text: string }[],
  nameNow: ReadonlyMap<string, string>,
): Set<string> {
  const out = new Set<string>();
  const was = new Map(before.map((f) => [nameNow.get(f.path) ?? f.path, f.text]));
  for (const { path, text } of now) {
    const left = new Map<string, number>();
    for (const l of (was.get(path) ?? '').split('\n'))
      left.set(l.trim(), (left.get(l.trim()) ?? 0) + 1);
    text.split('\n').forEach((l, n) => {
      const known = left.get(l.trim()) ?? 0;
      if (known > 0) left.set(l.trim(), known - 1);
      else out.add(`${path}:${n + 1}`);
    });
  }
  return out;
}

/** Names of own addresses that frameworks use: nobody else is behind them. */
const OWN_ENV =
  /(?:^|_)(?:APP|SITE|FRONTEND|HOME|NEXTAUTH|SELF|BASE|PUBLIC)_(?:URL|URI|HOST|ORIGIN)$/i;

/**
 * What a `.env` file of the change does, in words: one line for each variable that data of a person leaves
 * through, and one for all the others of a file.
 */
function envNotes(changes: readonly EnvChange[], used: ReadonlySet<EnvChange>): Unchecked[] {
  const asked = changes
    .filter((c) => used.has(c))
    .map(({ file, line, name }): Unchecked => ({
      kind: 'file',
      text:
        settingsKind(file) === undefined
          ? `Plik z ustawieniami serwera wpisuje do zmiennej ${name} inny adres niż wcześniej, a przez tę zmienną wychodzą dane osobowe. Raport pyta więc o nowego odbiorcę. Z kodu nie widać, czy serwer czyta ten plik`
          : `Zmiana w ${SETTINGS_PL[settingsKind(file) ?? 'ci']} wpisuje do zmiennej ${name} nowy adres, a przez tę zmienną wychodzą dane osobowe. Raport pokazuje tego odbiorcę przy polach, które tam trafiają`,
      file,
      line,
      isNew: true,
    }));
  // an address in a file of CI or of compose that no data of a person goes to is no news
  const rest = changes.filter(
    (c) => !used.has(c) && !OWN_ENV.test(c.name) && settingsKind(c.file) === undefined,
  );
  const others = [...new Set(rest.map((c) => c.file))].map((file): Unchecked => {
    const names = rest.filter((c) => c.file === file).map((c) => c.name);
    const more = names.length > 5 ? ` i jeszcze ${names.length - 5}` : '';
    return {
      kind: 'file',
      text: `Plik z ustawieniami serwera wpisuje nowy adres do: ${names.slice(0, 5).join(', ')}${more}. W przeczytanym kodzie nie znaleziono danych osobowych, które wychodzą tą drogą`,
      file,
      isNew: true,
    };
  });
  return [...asked, ...others];
}

/** What was read beside the code, as one line of the report. */
function besideNote(read: Readonly<Record<'n8n' | 'make' | 'shell' | 'ci', number>>): Unchecked[] {
  const parts = [
    read.n8n > 0 ? `scenariusze n8n: ${read.n8n}` : '',
    read.make > 0 ? `scenariusze Make: ${read.make}` : '',
    read.shell > 0 ? `skrypty powłoki: ${read.shell}` : '',
    read.ci > 0 ? `pliki CI: ${read.ci}` : '',
  ].filter((x) => x !== '');
  if (parts.length === 0) return [];
  return [
    {
      kind: 'code',
      text: `Poza kodem przeczytano: ${parts.join(', ')}. W scenariuszu liczą się kroki, które Stonekeep zna; o krok spoza listy, który dostaje dane osobowe, raport pyta. W skrypcie i w kroku CI śledzony jest tylko wynik odczytu bazy (psql, mysql, pg_dump, mysqldump) na drodze do curl, wget, poczty, scp, rsync i ssh.`,
      isNew: false,
    },
  ];
}

const CI_FOLDERS = ['.github/workflows', '.gitlab/ci', '.circleci'];

/**
 * The files that are read beside the code, in both versions. A file that this change did not touch is the
 * same in both, so its text of today stands for the earlier one too.
 */
function besideFiles(
  root: string,
  base: ReviewWithVersions['base'],
  changed: readonly ChangedFile[],
  settings: readonly CodeSettings[],
): {
  before: BesideFile[];
  now: BesideFile[];
  /** Lists of variables for the server: `.env.production`, and what compose loads with `env_file`. */
  env: { before: ServerEnvFile[]; now: ServerEnvFile[] };
} {
  const inCi = CI_FOLDERS.flatMap((folder) => {
    try {
      return readdirSync(join(root, ...folder.split('/')), { recursive: true })
        .map((name) => `${folder}/${String(name).replaceAll('\\', '/')}`)
        .slice(0, 500);
    } catch {
      return [];
    }
  });
  const touched = new Map(changed.map((f) => [f.path, f]));
  const paths = [
    ...new Set([...listFiles(root, [], () => undefined), ...inCi, ...touched.keys()]),
  ].filter((p) => isBesideCode(p) && leftOut(p, settings) === undefined);
  const out = {
    before: [] as BesideFile[],
    now: [] as BesideFile[],
    env: { before: [] as ServerEnvFile[], now: [] as ServerEnvFile[] },
  };
  const read = (
    path: string,
    isNamed = false,
  ): { before: string | undefined; now: string | undefined } => {
    const change = touched.get(path);
    // a path that a file of the project names may lead anywhere: nothing outside of the folder is opened
    const text =
      change?.deleted === true || (isNamed && !isInside(root, path))
        ? undefined
        : sourceText(join(root, path));
    const now = change?.mode.startsWith('100') !== false ? text : undefined;
    const before = change === undefined ? text : base.readFile(change.movedFrom ?? change.path);
    return { before, now };
  };
  for (const path of paths) {
    const { before, now } = read(path);
    if (now !== undefined) out.now.push({ path, text: now });
    // under the name of today, so that a file that was only moved is the same place
    if (before !== undefined) out.before.push({ path, text: before });
  }
  const everything = [...new Set([...listFiles(root, [], () => undefined), ...touched.keys()])];
  for (const side of ['before', 'now'] as const) {
    const named = new Set([
      ...everything.filter((p) => isProductionEnv(p) && leftOut(p, settings) === undefined),
      ...out[side].flatMap(envFilesOf),
    ]);
    for (const path of [...named].sort()) {
      const text = read(path, true)[side];
      if (text !== undefined) out.env[side].push({ path, text, isEnv: true });
    }
  }
  return out;
}

/** The files that an import of a changed one can mean. Nothing outside of the folder is opened. */
function sourcesOf(
  root: string,
  textOf: (root: string, path: string) => { text: string }[],
): { has(path: string): boolean; read(path: string): string | undefined } {
  const read = (path: string): string | undefined =>
    isScript(path) && isInside(root, path) ? textOf(root, path)[0]?.text : undefined;
  return { has: (path) => read(path) !== undefined, read };
}

/** Links are followed first: a file that only looks as if it were in the folder stays closed. */
function isInside(root: string, path: string): boolean {
  try {
    const way = relative(realpathSync(root), realpathSync(join(root, path)));
    return way !== '' && !way.startsWith('..') && !isAbsolute(way);
  } catch {
    return false;
  }
}

/** A free text that no schema has: only its name in the code says what it is. */
const isAskedByName = ({ source }: PathFinding): boolean =>
  source.unassessed === true && source.basis === 'name_rule';
const fieldAndRecipient = ({ source, sink }: PathFinding): string =>
  `${source.field}|${sink.kind}|${sink.recipient.host ?? sink.recipient.name}`;

/** At most this many files are looked up in git one by one. */
const MAX_LOOKUPS = 20;

/**
 * Files of today that the earlier version does not have, as far as the copy shows. A changed one is new.
 * An unchanged one is ignored by git (`outside`), unless git can show it in the base: then the list of
 * the earlier files was cut short (`lost`), and every path in the missing ones would look new.
 */
function compareLists(
  root: string,
  copied: readonly string[] | undefined,
  base: ReviewWithVersions['base'],
  changed: readonly ChangedFile[],
): { lost: string[]; outside: string[] } {
  if (copied === undefined) return { lost: [], outside: [] };
  const known = new Set(copied);
  const touched = new Map(changed.map((f) => [f.path, f.movedFrom ?? f.path]));
  const files = listFiles(root, [], () => undefined).filter(isCodeFile);
  const outside = files.filter((f) => !touched.has(f) && !known.has(f));
  const fresh = files.flatMap((f) => touched.get(f) ?? []).filter((f) => !known.has(f));
  const lost = [...fresh.slice(0, MAX_LOOKUPS), ...outside.slice(0, MAX_LOOKUPS)].find((file) => {
    const text = base.readFile(file);
    return text !== undefined && Buffer.byteLength(text) <= MAX_FILE_BYTES;
  });
  return {
    outside,
    lost:
      lost === undefined
        ? []
        : [
            `Git nie podał wszystkich plików wcześniejszej wersji: brakuje np. ${lost}. Drogi danych z takich plików mogą wyglądać na nowe. Uruchom sprawdzenie jeszcze raz.`,
          ],
  };
}

/** Under the name that the file has now, so that the two versions can be compared. */
const lostIn = (
  lost: readonly LostField[],
  changed: ReadonlySet<string>,
  names: ReadonlyMap<string, string>,
  scope: Scope,
  map: DataMap,
): Transfer[] =>
  transfersFromLost(
    lost
      .filter((x) => changed.has(x.location.file))
      .map((x) => ({
        ...x,
        location: { ...x.location, file: names.get(x.location.file) ?? x.location.file },
      })),
    scope,
    map,
  );

/** Values that go to a log or a recipient and that nobody can follow, in files that have more of them now. */
function newUnknown(
  found: { before: readonly Location[]; now: readonly Location[] },
  nameNow: ReadonlyMap<string, string>,
): Unchecked[] {
  const places = new Map<string, Set<number>>();
  for (const { file, line } of found.now)
    places.set(file, (places.get(file) ?? new Set()).add(line));
  return [...places].flatMap(([file, set]) => {
    const was = found.before.filter((p) => (nameNow.get(p.file) ?? p.file) === file);
    if (new Set(was.map((p) => p.line)).size >= set.size) return [];
    const lines = [...set].sort((a, b) => a - b);
    return [
      {
        kind: 'value' as const,
        text: 'Nie ustalono, co trafia do dziennika albo odbiorcy',
        file,
        line: lines[0],
        lines,
        isNew: true,
      },
    ];
  });
}

/** The set names the file or a folder it is in. */
const within = (set: ReadonlySet<string>, file: string): boolean =>
  set.size > 0 && file.split('/').some((_, n, parts) => set.has(parts.slice(0, n + 1).join('/')));

/** Findings of one version in files that the other did not finish, under the names they have there. */
const seenIn = (
  findings: readonly PathFinding[],
  names: ReadonlyMap<string, string>,
  missed: ReadonlySet<string>,
): PathFinding[] =>
  findings.flatMap((f) => {
    const [location, ...alsoAt] = [f.sink.location, ...f.alsoAt]
      .map((p) => ({ ...p, file: names.get(p.file) ?? p.file }))
      .filter((p) => within(missed, p.file));
    return location ? [{ ...f, sink: { ...f.sink, location }, alsoAt }] : [];
  });

const AGAIN = 'Uruchom sprawdzenie jeszcze raz, gdy komputer jest mniej obciążony.';

/**
 * What an analysis that did not end may hide, besides a changed file itself (see `unreadFiles`). Values
 * are followed between files, so a change here can open a path that runs through a file it did not touch:
 * every file that time ran out for is a gap. One that is nested too deeply was so before this change and
 * will be so after it; it stays a remark.
 */
function unfinishedGaps(
  unfinished: { before: ReadonlySet<string>; now: ReadonlySet<string> },
  late: { before: ReadonlySet<string>; now: ReadonlySet<string> },
  nameBefore: ReadonlyMap<string, string>,
  changed: ReadonlySet<string>,
  /** Code or settings of the code are different in the two versions. */
  isCodeChanged: boolean,
  unsettled: ReadonlySet<string>,
): string[] {
  const gaps: string[] = [];
  // with another name it has the same bytes as before: nothing in it is new
  const older = [...changed].filter(
    (f) => !within(unfinished.now, f) && within(unfinished.before, f) && !nameBefore.has(f),
  );
  if (older.length > 0)
    gaps.push(
      `Nie dokończono odczytu wcześniejszej wersji ${older.length === 1 ? 'pliku' : `plików (${older.length})`}: ${someFiles(older)}. Nie wiadomo, które drogi danych są tam nowe. ${AGAIN}`,
    );
  if (!isCodeChanged) return gaps;
  const rest = [...new Set([...late.before, ...late.now])].filter((f) => !changed.has(f)).sort();
  if (rest.length > 0)
    gaps.push(
      `Nie dokończono odczytu plików, których ta zmiana nie dotyka (${rest.length}): ${someFiles(rest)}. Nowa droga danych może przez nie prowadzić. ${AGAIN}`,
    );
  if (unsettled.size > 0)
    gaps.push(
      `Zabrakło czasu, żeby prześledzić do końca wartości przekazywane między funkcjami: np. w ${someFiles([...unsettled].sort())}. ${AGAIN}`,
    );
  return gaps;
}

/** Text of a file, or undefined when it is missing, too large or not a text. */
function sourceText(path: string): string | undefined {
  try {
    const found = statSync(path);
    if (!found.isFile() || found.size > MAX_FILE_BYTES) return undefined;
    return decodeSource(readFileSync(path));
  } catch {
    return undefined;
  }
}

/** The beginning is enough to tell a script or a page that runs something. */
function beginning(path: string): string | undefined {
  let file: number | undefined;
  try {
    if (!statSync(path).isFile()) return undefined; // a pipe would be waited for
    file = openSync(path, 'r');
    const buffer = Buffer.alloc(64 * 1024);
    return decodeSource(buffer.subarray(0, readSync(file, buffer, 0, buffer.length, 0)));
  } catch {
    return undefined;
  } finally {
    if (file !== undefined) closeSync(file);
  }
}

const NEVER_READ = new Set(DEFAULT_EXCLUDED_DIRS);
/** They decide where an import leads, so both versions need their own. */
const CODE_SETTINGS = /(?:^|\/)(?:package|[jt]sconfig[^/]*)\.json$/i;
/** Code with calls that `changedNetworkCalls` can read. */
const isScript = (path: string): boolean =>
  isCodeFile(path) && (isComponentFile(path) || /\.(?:[cm]?[jt]s|[jt]sx)$/i.test(path));

/**
 * Left out by `exclude` in the settings of both versions, or a schema in a directory that is never read.
 * Code has no such directory: what a change brings and git keeps is read, also in `dist` or `vendor`.
 */
function leftOut(
  path: string,
  settings: readonly Pick<CodeSettings, 'exclude'>[],
): Pick<UnreadFile, 'reason' | 'name'> | undefined {
  const directory = path
    .split('/')
    .slice(0, -1)
    .find((part) => NEVER_READ.has(part));
  if (directory !== undefined && isSchemaSource(path))
    return { reason: 'directory', name: directory };
  const kind = isCodeFile(path) ? skippedKind(path) : undefined;
  if (kind !== undefined) return { reason: kind };
  const excluded = settings.every((s) => s.exclude.some((g) => globToRegExp(g).test(path)));
  return settings.length > 0 && excluded ? { reason: 'excluded' } : undefined;
}

/** A link inside the project to a file that is read under its own name. */
function leadsToReadFile(
  root: string,
  path: string,
  settings: readonly Pick<CodeSettings, 'exclude'>[],
): boolean {
  const full = join(root, path);
  let target: string | undefined;
  try {
    target = readlinkSync(full);
  } catch {
    target = sourceText(full)?.trim(); // Windows without links: the path stands in the file
  }
  if (!target) return false;
  const to = relative(root, resolve(dirname(full), target)).replaceAll('\\', '/');
  return (
    !to.startsWith('..') &&
    !isAbsolute(to) &&
    (isCodeFile(to) || isSchemaSource(to)) &&
    leftOut(to, settings) === undefined &&
    existsSync(join(root, to)) &&
    !lstatSync(join(root, to)).isSymbolicLink()
  );
}

/** What code imports as data or style, not as more code. */
const ASSET =
  /\.(?:css|scss|sass|less|styl|pcss|json5?|jsonc|ya?ml|svg|png|jpe?g|gif|webp|avif|ico|woff2?|ttf|otf|eot|mp[34]|wav|ogg|webm|pdf|html?)$/i;
const IMPORTS = /(?:\bfrom|\bimport|\brequire)\s*\(?\s*['"](\.{1,2}\/[^'"\n]+)['"]/g;
const GENERATED = /@generated\b/;
const folderOf = (path: string): string => path.slice(0, path.lastIndexOf('/') + 1);
const nameOf = (path: string): string => path.slice(folderOf(path).length);
const stemOf = (path: string): string => path.replace(/(?:\.d)?\.[^./]+$/, '');

/**
 * Files of this change that nothing has read, each with the reason. A green result is about the
 * others only, so this list has to be complete: whatever is not known to be harmless is on it.
 *
 * Whatever keeps a file from being read can be written by the same change. So the question is not how
 * harmless the reason sounds but who put the file out of the check. What was outside before, or was
 * never meant to be read, is a remark; what this change puts outside is a gap (`meant`). A folder such as
 * `dist`, a mark `@generated` and the name of a declaration file put nothing outside: such a file is read.
 */
function unreadFiles(
  config: ResolvedConfig,
  base: ReviewWithVersions['base'],
  changed: readonly ChangedFile[],
  code: CodeResult,
  forms: ReadonlyMap<string, string>,
  incomplete: readonly string[],
  allowIncomplete: boolean,
): UnreadFile[] {
  const checksCode = code.settings.length > 0;
  const now = (path: string): string | undefined => sourceText(join(config.root, path));
  const earlier = (path: string): string | undefined => base.readFile(path);
  /** Is the code of this file read? Of a component only its text can tell: it needs a script in TypeScript. */
  const isRead = (path: string, textOf: (path: string) => string | undefined): boolean => {
    if (!checksCode || !isCodeFile(path) || leftOut(path, code.settings) !== undefined)
      return false;
    return !isComponentFile(path) || typeScriptIn(path, textOf(path) ?? '') !== undefined;
  };
  const gone = changed.filter((f) => f.deleted && isRead(f.path, earlier)).map((f) => f.path);
  const imported = new Set(
    changed
      .filter((f) => !f.deleted && isRead(f.path, now))
      .flatMap((f) =>
        [...(now(f.path) ?? '').matchAll(IMPORTS)].map(([, to = '']) =>
          posix.join(posix.dirname(f.path), to),
        ),
      ),
  );
  /** Code that was read, or is imported as code, and now stands where nobody reads it. */
  const takenOut = (f: ChangedFile): boolean => {
    if (isRead(f.path, now)) return false;
    if (f.movedFrom !== undefined) return isRead(f.movedFrom, earlier);
    if (isCodeFile(f.path) && !isComponentFile(f.path))
      return (
        gone.some((g) => nameOf(g) === nameOf(f.path)) ||
        // a program that imports a "test" runs it
        (skippedKind(f.path) !== undefined && [f.path, stemOf(f.path)].some((p) => imported.has(p)))
      );
    if (ASSET.test(f.path)) return false;
    // another language under its own name is said to be one: that is for the rules of the client
    const named = kindOfFile(f.path, () => undefined).kind === 'code';
    return (imported.has(f.path) && !named) || gone.some((g) => stemOf(g) === stemOf(f.path));
  };
  const meant = (f: ChangedFile, reason: UnreadFile['reason']): boolean => {
    const isCode =
      checksCode &&
      (isComponentFile(f.path)
        ? isRead(f.path, now) || isRead(f.path, earlier)
        : isCodeFile(f.path));
    const before = f.movedFrom ?? f.path;
    switch (reason) {
      case 'language':
        // a component that lost its script sends nothing from it
        return isCode && /<script\b/i.test(now(f.path) ?? '');
      case 'size':
      case 'syntax':
      case 'not-finished':
      case 'binary':
      case 'not-regular':
        return isCode;
      case 'library':
        // by its name it was never meant to be read; by its long lines it may have been read before
        return (
          isCode && skippedKind(f.path) === undefined && !isBundle(base.readFile(before) ?? '')
        );
      case 'excluded':
        return (
          isCode && !base.scanRules.exclude.some((pattern) => globToRegExp(pattern).test(f.path))
        );
      case 'submodule':
        return f.modeBefore !== f.mode;
      case 'link':
        // an unread schema file is a gap of `check` already, unless somebody accepted that
        return (
          (isCode || (isSchemaSource(f.path) && !allowIncomplete)) &&
          leftOut(f.path, isCode ? code.settings : [config]) === undefined &&
          !leadsToReadFile(config.root, f.path, isCode ? code.settings : [config])
        );
      default:
        return reason === 'renamed';
    }
  };
  /** Code that the analysis should have read and did not. */
  const skipped = (path: string): Pick<UnreadFile, 'reason'> | undefined => {
    if (isRead(path, now) && isBundle(sourceText(join(config.root, path)) ?? ''))
      return { reason: 'library' };
    if (code.broken.has(path)) return { reason: 'syntax' };
    if (!within(code.skipped, path)) return undefined;
    const { reason } = notRead(join(config.root, path));
    // a word in the text must not turn a file that was cut off into a generated one
    return {
      reason: reason === 'generated' && within(code.unfinished, path) ? 'not-finished' : reason,
    };
  };
  /** The script of a component is read, the markup is not: it is named when this change touched it. */
  const ofComponent = (
    path: string,
    kind: ReturnType<typeof kindOfFile>,
  ): Pick<UnreadFile, 'reason' | 'name'> | undefined => {
    const name = 'name' in kind ? { name: kind.name } : {};
    const text = now(path);
    if (text === undefined) return notRead(join(config.root, path));
    const { code: script, rest } = partsOf(path, text);
    if (script === undefined) return { reason: 'language', ...name };
    if (!checksCode) return { reason: 'settings' };
    const out = skipped(path) ?? leftOut(path, code.settings);
    if (out) return out;
    return rest === partsOf(path, earlier(path) ?? '').rest
      ? undefined
      : { reason: 'markup', ...name };
  };
  const why = (
    path: string,
    mode: string,
    commits?: ChangedFile['commits'],
  ): Pick<UnreadFile, 'reason' | 'name'> | undefined => {
    const full = join(config.root, path);
    if (mode === '160000') {
      // git gives zeros for a commit that is checked out and not recorded yet
      const short = (id: string): string => (/^0+$/.test(id) ? 'niezapisany' : id.slice(0, 7));
      const name = commits && `z ${short(commits.before)} na ${short(commits.now)}`;
      return { reason: 'submodule', ...(name !== undefined && { name }) };
    }
    const kind = kindOfFile(path, () => beginning(full));
    const isLink = mode === '120000';
    // before the form of a schema in it: one more line must not change the reason
    const unread = isCodeFile(path) && !isLink ? skipped(path) : undefined;
    if (unread) return unread;
    const form = forms.get(path);
    if (form !== undefined) return { reason: 'form', name: form };
    if (kind.kind === 'quiet') return undefined;
    if (isLink) return { reason: 'link' };
    if (isComponentFile(path)) return ofComponent(path, kind);
    if (kind.kind === 'code') return { reason: 'language', name: kind.name };
    if (kind.kind === 'unknown') return { reason: 'unknown-type', name: kind.name };
    const out = leftOut(path, kind.kind === 'schema' ? [config] : code.settings);
    if (out) return out;
    if (kind.kind === 'schema')
      return incomplete.some((line) => line.includes(path)) ? notRead(full) : undefined;
    return checksCode ? undefined : { reason: 'settings' };
  };
  return changed
    .filter((f) => !f.deleted)
    .flatMap((f) => {
      const now = takenOut(f) ? { reason: 'renamed' as const } : why(f.path, f.mode, f.commits);
      if (now === undefined) return [];
      // only moved, and it was not read before either: this change brings nothing
      if (f.movedFrom !== undefined && why(f.movedFrom, f.mode) !== undefined) return [];
      return [{ file: f.path, ...now, ...(meant(f, now.reason) && { meant: true as const }) }];
    })
    .sort((a, b) => (a.file < b.file ? -1 : 1));
}

/** The analysis only says that it skipped the file. */
function notRead(path: string): Pick<UnreadFile, 'reason'> {
  try {
    const found = statSync(path);
    // a pipe or a device: nobody can say what it holds, and it is never opened
    if (!found.isFile()) return { reason: 'not-regular' };
    if (found.size > MAX_FILE_BYTES) return { reason: 'size' };
  } catch {
    return { reason: 'not-finished' };
  }
  const text = sourceText(path);
  if (text === undefined) return { reason: 'binary' };
  return { reason: GENERATED.test(text.slice(0, 4096)) ? 'generated' : 'not-finished' };
}

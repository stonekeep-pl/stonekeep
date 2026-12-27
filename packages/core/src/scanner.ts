import { closeSync, openSync, readFileSync, readSync, statSync } from 'node:fs';
import { basename, join, relative, sep } from 'node:path';
import {
  classify,
  conceptsNearby,
  entityKind,
  isDictionary,
  leadsToPerson,
  mayBeNobodys,
  needsALook,
  reasonToAsk,
  type Question,
  type ClassifyInput,
} from './classifier.js';
import { CONFIG_FILENAME, MIGRATION_BACKUP_FILENAME, type ResolvedConfig } from './config.js';
import { StonekeepError, errorMessage } from './errors.js';
import { globToRegExp, leadsToSchema, listFiles } from './files.js';
import {
  fieldFinder,
  identify,
  identityKey,
  tableId,
  type AmbiguousId,
  type FieldIdentity,
} from './identity.js';
import { normalizeName, openness } from './normalize.js';
import {
  completesRecord,
  moneyOf,
  type Meaning,
  keepsOrder,
  keysTo,
  followOrders,
  listsOfThings,
  shapeOf,
} from './roles.js';
import { insideProject } from './project-path.js';
import { ROPA_FILENAME } from './ropa.js';
import { compareStrings } from './text.js';
import { TimeUp, tick, withinTime } from './time-limit.js';
import { schemaMarks } from './parsers/marks.js';
import {
  afterLaravelDumps,
  isPhpMigrationPath,
  looksLikePhpMigration,
  readPhpMigrations,
} from './parsers/php-migrations.js';
import {
  isEntityPath,
  looksLikeDoctrine,
  parseDoctrine,
  phpClassHeads,
  withoutEntityDoubles,
} from './parsers/doctrine.js';
import { isDoctrineXmlPath, looksLikeDoctrineXml } from './parsers/doctrine-xml.js';
import { looksLikeDrizzle, parseDrizzle } from './parsers/drizzle.js';
import { looksLikePySchema, parsePythonSchemas } from './parsers/python.js';
import { parsePrisma } from './parsers/prisma.js';
import { mayBeSchema, parseSchemaDocument } from './parsers/schema.js';
import { parseSql, type SourceFile } from './parsers/sql.js';
import { classHeads, looksLikeTypeOrm, parseTypeOrm } from './parsers/typeorm.js';
import { mayBeUnsupported, unsupportedForm } from './parsers/unsupported.js';
import { mayBeDbt, parseDbt } from './parsers/dbt.js';
import {
  isMongoScriptPath,
  looksLikeMongoValidator,
  parseMongoValidators,
} from './parsers/mongo-validator.js';
import { looksLikeMongoose, parseMongoose } from './parsers/mongoose.js';
import type {
  Classification,
  DataMap,
  DataMapField,
  FieldToCheck,
  NotChecked,
  Reason,
  SchemaField,
  PassedOver,
  SettledColumn,
  TableToAssess,
  Openness,
} from './types.js';

/** Skip very large files (generated dumps, bundles). */
export const MAX_FILE_BYTES = 5 * 1024 * 1024;

/**
 * Schemas of one project together. The largest real ones have a few megabytes; more comes from dumps of
 * data, or from somebody who wants the check to run until the machine gives up.
 */
export const MAX_PROJECT_BYTES = 25 * 1024 * 1024;
/**
 * Columns that are judged. It is reached before the limit of time on an ordinary computer, so that two
 * computers say the same about one project. A large ERP has a hundred thousand.
 */
export const MAX_FIELDS = 200_000;
/** For the whole scan, reading and judging. An ordinary project needs a second. */
export const MAX_SCAN_MS = 300_000;

/** How much of a file that is too large is searched for the marks of a schema, and how much at once. */
const MAX_SEARCHED = 50 * 1024 * 1024;
const PIECE = 1024 * 1024;
/** Kept of the piece before, so that a mark which is cut in two is seen. */
const OVERLAP = 256;
/**
 * The marks by which the parsers know a schema: an entity of TypeORM, or what `schemaMarks` looks for.
 * In a file over the limit, which is read piece by piece and never held in memory.
 */
function marksOf(path: string, rel: string): 'schema' | 'none' | 'none-so-far' {
  const isCode = /\.[cm]?ts$/i.test(rel);
  // `from` and `subarray`: the page of the preview has no more of Buffer than that
  const buffer = Buffer.from(new Uint8Array(PIECE));
  const file = openSync(path, 'r');
  try {
    const marks = schemaMarks();
    let code = '';
    for (let at = 0; at < MAX_SEARCHED;) {
      const read = readSync(file, buffer, 0, PIECE, at);
      if (read === 0) return !isCode && marks.end() ? 'schema' : 'none';
      at += read;
      // the marks are plain letters in every encoding; UTF-16 has a zero beside each
      const text = buffer.subarray(0, read).toString('latin1').replaceAll('\0', '');
      if (!isCode) {
        if (marks.add(text)) return 'schema';
        continue;
      }
      // a letter stands for what was cut off, so that the end of a longer word is not taken for a mark
      code = (code && `x${code.slice(-OVERLAP)}`) + text;
      if (looksLikeTypeOrm(code)) return 'schema';
    }
    if (!isCode && marks.end()) return 'schema';
    return 'none-so-far';
  } finally {
    closeSync(file);
  }
}

/** A name that the scan would read as a schema. */
function schemaLike(rel: string): boolean {
  const lower = rel.toLowerCase();
  const name = basename(lower);
  return (
    /\.(?:sql|prisma)$/.test(lower) ||
    (/\.[cm]?ts$/.test(lower) && !/\.d\.[cm]?ts$/.test(lower)) ||
    (/\.(?:json|ya?ml)$/.test(lower) &&
      !NON_SCHEMA_JSON.has(name) &&
      !/^tsconfig.*\.json$/.test(name))
  );
}

/** Where a link leads is a file or a folder: anything else (a device, a pipe) would not end when read. */
function plainOrFolder(path: string): boolean {
  try {
    const found = statSync(path);
    return found.isFile() || found.isDirectory();
  } catch {
    return true; // it leads nowhere: nothing to wait for, and the link is said where it is
  }
}
/** Databases allow 128 characters at most. A longer one is data, or made to be slow. */
const MAX_NAME = 500;
/** So many skipped files are named one by one. */
const MAX_NAMED = 100;

/** Smaller limits, for tests. */
export interface ScanLimits {
  bytes?: number;
  fields?: number;
  ms?: number;
}

/**
 * Set only in the build of the page `podglad.html` (packages/site/podglad/buduj.mjs), which has no room for the readers
 * of Mongoose, of the validators of MongoDB and of dbt. Such a file is named there as it was before 0.11.
 */
declare const STONEKEEP_PAGE: true | undefined;

const nothingRead = (files: number): string =>
  `No schema was read: ${files === 0 ? 'no file of a known kind was found' : `${files} file${files === 1 ? '' : 's'} looked at, none defines a table or a model`}. ` +
  // One sentence for the program and for the page podglad.html: it says what Stonekeep reads. The page leaves some
  // of these kinds to the program and names such a file.
  'Stonekeep reads SQL migrations (.sql), Prisma (.prisma), TypeORM entities (.ts), Drizzle (.ts), Laravel migrations and Doctrine entities (.php), models and migrations of Django, SQLAlchemy, SQLModel and Alembic (.py), JSON Schema and OpenAPI (.json, .yaml), Mongoose (.js, .ts), MongoDB validators and dbt (.yml). ' +
  'It does not read Rails or Hibernate models or Liquibase XML. Check the path and "exclude" in the config, ' +
  'or export the schema to SQL, commit it and run again, e.g. `pg_dump --schema-only` or `liquibase update-sql`';

const NON_SCHEMA_JSON = new Set([
  'package.json',
  'package-lock.json',
  'composer.json',
  'composer.lock',
  'pnpm-lock.yaml',
  'yarn.lock',
  CONFIG_FILENAME,
  // Stonekeep's own files are configuration, not schemas.
  ROPA_FILENAME,
  'stonekeep.connector.yaml',
  'stonekeep.ankieta.json',
  'stonekeep.accounts.json',
  'stonekeep-files.json',
  MIGRATION_BACKUP_FILENAME,
]);

export interface ScanResult {
  /** PII fields at or above `minConfidence`, sorted by id. */
  fields: DataMapField[];
  /** Why each field was reported, by its id. Kept apart because the data map has a fixed form. */
  reasons: Record<string, Reason>;
  /**
   * Fields nobody can judge by their name (free text, unclear or unknown names in tables about
   * people). Neither found nor cleared, sorted by id. They do not block `check`.
   */
  toCheck: FieldToCheck[];
  /** Tables in which nothing speaks of people, until somebody has said so. They do not block `check`. */
  notAssessed: TableToAssess[];
  /** Passed over by structure, so that nothing is left out without a word. */
  passedOver: PassedOver[];
  /** Columns that a person settled as not personal, with the type they have now. */
  settled: SettledColumn[];
  /** What the parsers saw and could not read, without a known loss. Does not block `check`. */
  notChecked: NotChecked[];
  /** Every schema field the parsers found (PII or not). */
  schemaFieldCount: number;
  filesScanned: number;
  /** Non-fatal problems. Contain file paths only, never file contents. */
  warnings: string[];
  /**
   * Schema sources that could not be read or parsed (file paths only). When this is not empty
   * the result does not cover the whole repository, so `check` treats it as a failure.
   */
  incomplete: string[];
  /**
   * No schema field was found at all. That is not "no personal data": the project may keep its
   * schema in a form Stonekeep does not know. Look at this and not at `filesScanned`, which also
   * counts every JSON and YAML file. The reason is in `incomplete`.
   */
  nothingRead?: true;
  /** Decisions in the config whose short name fits several fields. They decide nothing. */
  ambiguous: AmbiguousId[];
  /** Every schema field that was read, personal or not, as the data map would name it. */
  identities: FieldIdentity[];
  /** How much each of them can hold, in the same order. */
  holds: (Openness | undefined)[];
}

/**
 * Decode a source file. Handles UTF-8 with or without a byte order mark and UTF-16 with one
 * (SQL Server tools save scripts as UTF-16). Returns `undefined` for binary content.
 */
export function decodeSource(bytes: Buffer): string | undefined {
  if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe)
    return bytes.subarray(2).toString('utf16le');
  if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
    const swapped = Buffer.from(bytes.subarray(2, 2 + ((bytes.length - 2) & ~1)));
    swapped.swap16();
    return swapped.toString('utf16le');
  }
  // a NUL byte never occurs in UTF-8 text: this is a binary file or UTF-16 without a mark
  if (bytes.subarray(0, 8192).includes(0)) return undefined;
  const text = bytes.toString('utf8');
  return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
}

export function fieldId(entity: string, field: string): string {
  return `${entity}.${field}`;
}

function toPosix(p: string): string {
  return p.split(sep).join('/');
}

/** Extract schema fields from every supported file under the config root. */
export function collectSchemaFields(
  config: ResolvedConfig,
  { bytes = MAX_PROJECT_BYTES, ms = MAX_SCAN_MS }: ScanLimits = {},
): {
  fields: SchemaField[];
  filesScanned: number;
  warnings: string[];
  incomplete: string[];
  notChecked: NotChecked[];
  /** Files that are schemas only by what they hold, and that could not be read: a warning, see `scan`. */
  unreadable: { file: string; problem: string; mapped: string }[];
} {
  // the first statement of the function: only there does the build of the page take it for a constant
  const WHOLE = typeof STONEKEEP_PAGE === 'undefined';
  const warnings: string[] = [];
  const incomplete: string[] = [];
  const unreadable: { file: string; problem: string; mapped: string }[] = [];
  /** A SQL or Prisma file is a schema by its name; any other only by its content, which was not seen. */
  const unread = (
    rel: string,
    certain: boolean,
    problem: string,
    /** The same when the map has fields from the file: then it did hold a schema. */
    mapped = problem,
  ): void => {
    if (certain) incomplete.push(problem);
    else {
      warnings.push(problem);
      unreadable.push({ file: rel, problem, mapped });
    }
  };
  const notChecked: NotChecked[] = [];
  const skipped = (what: NotChecked): void => {
    notChecked.push(what);
  };
  const datamapRel = toPosix(relative(config.root, config.datamapPath));
  const sql: SourceFile[] = [];
  const prisma: SourceFile[] = [];
  const typeorm: SourceFile[] = [];
  const schemaDocs: SourceFile[] = [];
  /** Migrations written in PHP (Laravel, Doctrine): replayed with the SQL files. */
  const php: SourceFile[] = [];
  /** Files that import the column builders of Drizzle: tables, and objects of shared columns. */
  const drizzle: SourceFile[] = [];
  const mongoose: SourceFile[] = [];
  const validators: SourceFile[] = [];
  /** Where a script goes that speaks of MongoDB: a file may hold schemas of Mongoose and a validator. */
  const mongoBuckets = (content: string): SourceFile[][] => [
    ...(WHOLE && looksLikeMongoose(content) ? [mongoose] : []),
    ...(WHOLE && looksLikeMongoValidator(content) ? [validators] : []),
  ];
  /** Classes mapped with Doctrine ORM, and the classes of the other PHP files with what they extend. */
  const doctrine: SourceFile[] = [];
  /** Models and migrations in Python: Django, SQLAlchemy, SQLModel, Alembic. */
  const python: SourceFile[] = [];
  const plainPhpClasses = new Map<string, string | undefined>();
  /** Classes of files without columns: one of them may stand between an entity and its base. */
  const plainClasses = new Map<string, string | undefined>();

  // `certain` marks files that are schema sources by their extension alone (SQL, Prisma).
  // Skipping one of those leaves a hole in the scan; a skipped JSON or YAML file is usually data.
  const read = (rel: string, certain: boolean): string | undefined => {
    const abs = join(config.root, rel);
    try {
      const found = statSync(abs);
      if (!found.isFile()) {
        // what a pipe holds nobody can see, so the scan is not whole whatever its name
        incomplete.push(
          `Skipped ${rel}: not a regular file (a pipe, a device or a link to one), which is never opened`,
        );
        return undefined;
      }
      if (found.size > MAX_FILE_BYTES) {
        const large = `Skipped ${rel}: larger than ${MAX_FILE_BYTES} bytes`;
        const todo = '. Split it, or list it under "exclude" if it holds no schema';
        // a JSON, YAML or TypeScript file is a schema only by what it holds
        const marks = certain ? undefined : marksOf(abs, rel);
        if (marks === undefined || marks === 'schema')
          incomplete.push(large + (marks ? ', and it has the marks of a schema' : '') + todo);
        else
          unread(
            rel,
            false,
            marks === 'none'
              ? `${large}; it has no marks of a schema`
              : `${large}; its first ${MAX_SEARCHED} bytes have no marks of a schema`,
            `${large}, and the data map has fields from it${todo}`,
          );
        return undefined;
      }
      const text = decodeSource(readFileSync(abs));
      if (text === undefined) {
        unread(
          rel,
          certain,
          `Skipped ${rel}: not a text file` +
            (certain ? '. List it under "exclude" if it holds no schema' : ''),
        );
      }
      return text;
    } catch (error) {
      incomplete.push(`Could not read ${rel}: ${errorMessage(error)}`);
      return undefined;
    }
  };

  /** A file that only might be a schema: when it cannot be read there is nothing to say. */
  const peek = (rel: string): string | undefined => {
    try {
      const abs = join(config.root, rel);
      const found = statSync(abs);
      if (!found.isFile() || found.size > MAX_FILE_BYTES) return undefined;
      return decodeSource(readFileSync(abs));
    } catch {
      return undefined;
    }
  };
  const noteUnsupported = (rel: string, text: string | undefined): boolean => {
    const form = text === undefined ? undefined : unsupportedForm(rel, text);
    if (form === undefined) return false;
    skipped({
      file: rel,
      kind: 'form',
      name: form,
      // The page podglad.html does not carry the reader of Mongoose: there such a file is one the program reads.
      what:
        !WHOLE && form === 'Mongoose' && /mongoose/.test(text ?? '')
          ? 'read by the program only'
          : `${form} schema, a form Stonekeep does not read`,
    });
    return true;
  };

  /** A pipe, a device or a link to one, with the name of a source: what it holds nobody can see. */
  const notRegular = (file: string): void => {
    if (!schemaLike(file)) return;
    incomplete.push(
      `Skipped ${file}: not a regular file (a pipe, a device or a link to one), which is never opened`,
    );
  };
  const started = Date.now();
  /** What is left for one step of the work. */
  const left = (): number => Math.max(0, ms - (Date.now() - started));
  let taken = 0;
  const tooMuch: string[] = [];
  const tooLate: string[] = [];
  let filesScanned = 0;
  const files = listFiles(
    config.root,
    config.exclude,
    (dir, error) => incomplete.push(`Could not read directory ${dir}: ${errorMessage(error)}`),
    {
      // a pipe or a device with the name of a schema is a schema that cannot be read
      onOther: (file) => notRegular(file),
      onLink: (file) => {
        if (schemaLike(file) && !plainOrFolder(join(config.root, file))) notRegular(file);
        else if (leadsToSchema(config.root, file))
          skipped({
            file,
            kind: 'link',
            what: 'a link to a schema outside this folder, which Stonekeep does not follow. Scan where the schema is, or add it to the project',
          });
      },
    },
  );
  for (const rel of files) {
    if (rel === datamapRel) continue;
    const lower = rel.toLowerCase();
    const bucket = lower.endsWith('.sql')
      ? sql
      : lower.endsWith('.prisma')
        ? prisma
        : /\.[cm]?ts$/.test(lower) && !/\.d\.[cm]?ts$/.test(lower)
          ? typeorm
          : /\.(json|ya?ml)$/.test(lower) &&
              !NON_SCHEMA_JSON.has(basename(lower)) &&
              !/^tsconfig.*\.json$/.test(basename(lower))
            ? schemaDocs
            : undefined;
    if (!bucket) {
      const isPhp = lower.endsWith('.php');
      const isPy = lower.endsWith('.py');
      const text =
        mayBeUnsupported(rel) ||
        isPhp ||
        isPy ||
        isDoctrineXmlPath(rel) ||
        (WHOLE && isMongoScriptPath(rel))
          ? peek(rel)
          : undefined;
      if (isPy) {
        if (text === undefined || !looksLikePySchema(text)) continue;
        if (left() === 0) tooLate.push(rel);
        else if (taken + text.length > bytes) tooMuch.push(rel);
        else {
          taken += text.length;
          python.push({ path: rel, content: text });
          filesScanned++;
        }
        continue;
      }
      const migration = isPhp && text !== undefined && looksLikePhpMigration(text, rel);
      // a schema of Drizzle in JavaScript or in a .tsx, in the folders where schemas lie
      const scripted =
        text !== undefined && /\.(?:[cm]?js|[jt]sx)$/.test(lower) && looksLikeDrizzle(text);
      if (scripted) {
        if (left() === 0) tooLate.push(rel);
        else if (taken + text.length > bytes) tooMuch.push(rel);
        else {
          taken += text.length;
          drizzle.push({ path: rel, content: text });
          filesScanned++;
        }
        continue;
      }
      // schemas of Mongoose and validators of MongoDB, in the same folders and in playgrounds of mongosh
      if (
        WHOLE &&
        text !== undefined &&
        (/\.(?:[cm]?js|[jt]sx)$/.test(lower) || isMongoScriptPath(rel))
      ) {
        const ofMongo = mongoBuckets(text);
        if (ofMongo.length > 0) {
          if (left() === 0) tooLate.push(rel);
          else if (taken + text.length > bytes) tooMuch.push(rel);
          else {
            taken += text.length;
            for (const list of ofMongo) list.push({ path: rel, content: text });
            filesScanned++;
          }
          continue;
        }
      }
      const mapped =
        text !== undefined &&
        (isPhp ? looksLikeDoctrine(text) : isDoctrineXmlPath(rel) && looksLikeDoctrineXml(text));
      if (text !== undefined && (migration || mapped)) {
        if (left() === 0) tooLate.push(rel);
        else if (taken + text.length > bytes) tooMuch.push(rel);
        else {
          taken += text.length;
          if (migration) php.push({ path: rel, content: text });
          if (mapped) doctrine.push({ path: rel, content: text });
          filesScanned++;
        }
      } else if (isPhp && text !== undefined) {
        if (!noteUnsupported(rel, text))
          for (const [name, base] of phpClassHeads(text)) plainPhpClasses.set(name, base);
      } else if (
        text === undefined &&
        (isDoctrineXmlPath(rel) || (isPhp && (isPhpMigrationPath(rel) || isEntityPath(rel))))
      )
        skipped({
          file: rel,
          kind: 'form',
          name: isPhp ? 'PHP' : 'Doctrine XML mapping',
          what: `${isPhp ? (isPhpMigrationPath(rel) ? 'a PHP migration' : 'a PHP entity') : 'a Doctrine XML mapping'} that is larger than ${MAX_FILE_BYTES} bytes or no text; it was not read`,
        });
      else if (mayBeUnsupported(rel)) noteUnsupported(rel, text);
      continue;
    }
    if (left() === 0) {
      tooLate.push(rel);
      continue;
    }
    const content = read(rel, bucket === sql || bucket === prisma);
    if (content === undefined) continue;
    if (bucket === typeorm && !looksLikeTypeOrm(content)) {
      if (looksLikeDrizzle(content)) {
        if (taken + content.length > bytes) tooMuch.push(rel);
        else {
          taken += content.length;
          drizzle.push({ path: rel, content });
          filesScanned++;
        }
        continue;
      }
      if (WHOLE) {
        const ofMongo = mongoBuckets(content);
        if (ofMongo.length > 0) {
          if (taken + content.length > bytes) tooMuch.push(rel);
          else {
            taken += content.length;
            for (const list of ofMongo) list.push({ path: rel, content });
            filesScanned++;
          }
          continue;
        }
      }
      noteUnsupported(rel, content);
      for (const [name, base] of classHeads(content)) plainClasses.set(name, base);
      continue;
    }
    if (bucket === schemaDocs && noteUnsupported(rel, content)) continue;
    if (taken + content.length > bytes) {
      // JSON and YAML that cannot be a schema is data, and how much there is of it does not matter
      if (bucket !== schemaDocs || mayBeSchema(content) || (WHOLE && mayBeDbt(content)))
        tooMuch.push(rel);
      continue;
    }
    if (bucket !== schemaDocs || mayBeSchema(content) || (WHOLE && mayBeDbt(content)))
      taken += content.length;
    bucket.push({ path: rel, content });
    filesScanned++;
  }

  for (const [names, why] of [
    [
      tooMuch,
      `the schemas of this project have more than ${Math.round(bytes / 1024 / 1024)} MB together. List data and dumps under "exclude", or scan the parts of the project one by one`,
    ],
    [tooLate, 'the time for reading was up. Scan the parts of the project one by one'],
  ] as const) {
    for (const name of names.slice(0, MAX_NAMED)) incomplete.push(`Skipped ${name}: ${why}`);
    if (names.length > MAX_NAMED)
      incomplete.push(`Skipped ${names.length - MAX_NAMED} more files: ${why}`);
  }

  const fields: SchemaField[] = [];
  const report = (problem: string): void => {
    incomplete.push(problem);
  };
  // A parser that throws must not take the rest of the scan with it, and must not go unnoticed.
  const safely = (label: string, fn: () => SchemaField[]): void => {
    try {
      // a loop, not a spread: a spread of a very large array overflows the call stack
      for (const field of withinTime(left(), fn)) {
        const long = [
          field.entity,
          field.field.split('.').pop() ?? '',
          field.columnName ?? '',
        ].find((name) => name.length > MAX_NAME);
        if (long === undefined) fields.push(field);
        else
          incomplete.push(
            `A name of ${long.length} characters in ${field.location.file} near line ${field.location.line} was not judged: the longest that is read has ${MAX_NAME}`,
          );
      }
    } catch (error) {
      if (error instanceof TimeUp) {
        incomplete.push(`${label}: the time for reading was up, so they were not read to the end`);
        return;
      }
      incomplete.push(`Failed to parse ${label}: ${errorMessage(error)}`);
    }
  };
  // The files of one source are one database: they are read together and apart from the others.
  const named = Object.entries(config.sources).map(
    ([name, globs]) => [name, globs.map(globToRegExp)] as const,
  );
  const sourceOf = (file: string): string | undefined =>
    named.find(([, globs]) => globs.some((re) => re.test(file)))?.[0];
  // a migration in PHP stands for SQL statements, which run in one history with the SQL files
  safely('PHP migrations', () => {
    for (const file of readPhpMigrations(afterLaravelDumps(sql, php), report, skipped))
      sql.push(file);
    return [];
  });
  for (const name of [undefined, ...named.map(([n]) => n)])
    safely('SQL migrations', () =>
      parseSql(
        sql.filter((f) => sourceOf(f.path) === name),
        report,
        (question) => warnings.push(question),
        skipped,
      ),
    );
  safely('Prisma schema', () => parsePrisma(prisma, report, skipped));
  safely('TypeORM entities', () => parseTypeOrm(typeorm, report, skipped, plainClasses));
  safely('Doctrine entities', () => parseDoctrine(doctrine, report, skipped, plainPhpClasses));
  safely('Drizzle tables', () => parseDrizzle(drizzle, report, skipped));
  safely('Python models', () => parsePythonSchemas(python, report, skipped));
  if (WHOLE) safely('Mongoose schemas', () => parseMongoose(mongoose, report, skipped));
  // a file of the project names it, so it may be a link that leads out of the project
  const load = (path: string): string | undefined =>
    insideProject([config.root], path) === undefined ? undefined : peek(path);
  if (WHOLE)
    safely('MongoDB validators', () =>
      parseMongoValidators(validators, skipped, { load, skipped }),
    );
  for (const f of schemaDocs) {
    safely(f.path, () => parseSchemaDocument(f, report, { load, skipped }));
    if (WHOLE) safely(f.path, () => parseDbt(f, report, skipped));
  }
  // a column the SQL has and an entity of Doctrine maps is one column: the field of the SQL
  const kept = withoutEntityDoubles(fields);
  for (const f of kept) f.dataSource = sourceOf(f.location.file);
  return { fields: kept, filesScanned, warnings, incomplete, notChecked, unreadable };
}

/** Categories that only a person can have, so one such column says whom the table describes. */
const OF_PEOPLE = new Set(['identity', 'contact', 'demographic', 'government_id', 'health']);
const CLEAR = 0.7;

/**
 * What the columns of a table say about it. One that clearly describes a person (`true`) means that
 * the others are about the same person: `name` next to `email` is somebody's name, `name` next to
 * `color` is not. A column that only leads to a person (`user_id`) says less.
 */
function tablesAboutPeople(
  fields: readonly SchemaField[],
  config: Judging,
  isKey: (f: SchemaField) => boolean,
  /** The schema has a table of parents. */
  parents: boolean,
  step: () => void,
): ReadonlyMap<string, true | 'linked'> {
  const found = new Map<string, true | 'linked'>();
  for (const f of fields) {
    step();
    const table = tableKey(f);
    if (found.get(table) === true) continue;
    const c = isKey(f)
      ? undefined
      : classify(
          { names: namesOf(f), rawType: typeOf(f), format: f.format, ...tableOf(f) },
          config.ruleSet,
        );
    // the columns of a list of medicines speak of medicines, not of patients
    const ofThings = /^(?:health|demographic)$/.test(c?.category ?? '');
    // a warehouse has a telephone too
    const ofPlace =
      c?.category === 'contact' &&
      /^(?:thing|company)$/.test(entityKind(f.entity, config.ruleSet, false));
    const telling = !ofPlace && (!ofThings || !isDictionary(f.entity, config.ruleSet));
    if (c && c.confidence >= CLEAR && OF_PEOPLE.has(c.category) && telling) found.set(table, true);
    else if (
      (leadsToPerson(namesOf(f), f.rawType, config.ruleSet) && !leadsToItself(f, parents)) ||
      (f.references !== undefined && entityKind(f.references, config.ruleSet, false) === 'person')
    )
      found.set(table, 'linked');
  }
  return found;
}

/**
 * `parent_id` in `categories` leads to another category. Only where the schema has a table of parents may
 * it lead to one, or where the table is about people anyway.
 */
const PARENT = /^(?:parent|rodzic|nadrzedn[aey]?)(?:_?id)?$/;
const PARENTS = /^(?:parents?|rodzice?|opiekun\w*|guardians?)$/;
const leadsToItself = (f: SchemaField, parents: boolean): boolean =>
  f.references === undefined
    ? PARENT.test(normalizeName(f.field)) && !parents
    : f.references === f.entity;

/** For each field, what the other fields of its table speak of. */
function nearby(
  fields: readonly SchemaField[],
  config: Judging,
): ReadonlyMap<SchemaField, ReadonlySet<string>> {
  const tables = new Map<string, SchemaField[]>();
  for (const f of fields) {
    const table = tables.get(tableKey(f));
    if (table) table.push(f);
    else tables.set(tableKey(f), [f]);
  }
  const out = new Map<SchemaField, ReadonlySet<string>>();
  for (const table of tables.values()) {
    tick();
    const sets = conceptsNearby(table.map(namesOf), config.ruleSet);
    table.forEach((f, i) => out.set(f, sets[i] ?? new Set()));
  }
  return out;
}

/** `auth.users` says nothing about `app.users`. */
const tableKey = (f: SchemaField): string => identityKey({ ...f, field: '' });

const typeOf = (f: SchemaField): string | undefined => f.nativeType ?? f.rawType;
const tableOf = (f: SchemaField): { entity: string; table: string | undefined } => ({
  entity: f.entity,
  table: f.tableName,
});

function namesOf(f: SchemaField): string[] {
  const leaf = f.field.split('.').pop()?.replace(/\[\]$/, '') ?? f.field;
  return f.columnName !== undefined ? [leaf, f.columnName] : [leaf];
}

/** What the words of a name say together. One that tells something about a person decides. */
function meaningOf(words: readonly string[], ruleSet: ResolvedConfig['ruleSet']): Meaning {
  const known = words
    .filter((w) => w.length > 0 && !/^\d+$/.test(w))
    .map((w) => ruleSet.vocabulary?.words(w, { guess: false }) ?? []);
  const concepts = known.map((w) => w.flatMap((x) => x.concepts));
  if (
    concepts.some((c) =>
      c.some((x) => ruleSet.telling?.has(x) || SENSITIVE.has(x) || /^@(?:person|freeText)/.test(x)),
    )
  )
    return 'telling';
  return concepts.every((c) => c.length > 0) ? 'ordinary' : 'unknown';
}

/** Concepts of which a number, a date or a yes and no already say something sensitive. */
const SENSITIVE = new Set(
  (
    'symptom disease diagnosis medicine blood pregnancy vaccination allergy disability religion political union trade ' +
    'criminal psych injury disorder orientation sexual pay income debt medical medctx medfact sickleave sick vital ' +
    'sample dose examination result finfact faith leave membership conduct ' +
    'visa migration-status foreigner plate vehicle budget'
  ).split(' '),
);
const isSensitive = (entity: string, ruleSet: ResolvedConfig['ruleSet']): boolean =>
  (ruleSet.vocabulary?.words(entity, { guess: false }) ?? []).some((w) =>
    w.concepts.some((c) => SENSITIVE.has(c)),
  );

/** Classify schema fields with the configured rules and apply per-field overrides. */
export function classifyFields(
  fields: readonly SchemaField[],
  config: ResolvedConfig,
): DataMapField[] {
  return inTime(MAX_SCAN_MS, fields.length, () => judgeFields(fields, config).found);
}

/** The part of the configuration that judging needs. */
export type Judging = Pick<ResolvedConfig, 'ruleSet' | 'minConfidence' | 'overrides'>;

/**
 * The same judgement for a table of a live database. `questions` are columns that are neither
 * personal for sure nor safe: whoever deletes or masks must not read them as "no". A column that is
 * in neither list is not known to be personal.
 */
export function judgeTable(
  table: {
    name: string;
    columns: readonly { name: string; type?: string | undefined }[];
    /** A foreign key leads from its rows to a person, whatever the column is called. */
    linked?: boolean;
  },
  config: Judging,
): {
  found: { column: string; category: string; rule: string; confidence: number }[];
  questions: { column: string; why: FieldToCheck['why']; category?: string }[];
} {
  const fields = table.columns.map(({ name, type }): SchemaField => ({
    entity: table.name,
    field: name,
    // a dot in a column name is no path here
    columnName: name,
    ...(type !== undefined ? { rawType: type } : {}),
    source: 'sql',
    location: { file: '', line: 0 },
  }));
  // The catalog names no schema. `auth.users.handle` set to a category counts here too, because a
  // wrong "no" leaves data behind; set to `ignore` it does not, the table may be the other one.
  const overrides = { ...config.overrides };
  for (const f of fields) {
    const id = fieldId(f.entity, f.field);
    const fuller = Object.entries(config.overrides).find(
      ([key, o]) => /[./]$/.test(key.slice(0, -id.length)) && key.endsWith(id) && o.ignore !== true,
    );
    if (fuller && overrides[id] === undefined) overrides[id] = fuller[1];
  }
  const { found, toCheck } = judgeFields(
    fields,
    { ...config, overrides },
    table.linked === true ? new Set([table.name]) : undefined,
    undefined,
    true,
  );
  return {
    found: found.map((f) => ({
      column: f.field,
      category: f.category,
      rule: f.rule,
      confidence: f.confidence,
    })),
    questions: toCheck.map((f) => ({
      column: f.field,
      why: f.why,
      ...(f.category !== undefined ? { category: f.category } : {}),
    })),
  };
}

const placeOf = (
  f: SchemaField,
): Pick<DataMapField, 'entity' | 'field' | 'schema' | 'dataSource'> => ({
  entity: f.entity,
  field: f.field,
  // left out, not `undefined`: the page compares its result with the JSON of the CLI
  ...(f.schema !== undefined && { schema: f.schema }),
  ...(f.dataSource !== undefined && { dataSource: f.dataSource }),
});

/** A decision counts for the one field it can mean. The full id is stronger than a short name. */
function resolveOverrides(
  overrides: Judging['overrides'],
  identities: readonly FieldIdentity[],
): { overrideOf: Map<string, Judging['overrides'][string]>; ambiguous: AmbiguousId[] } {
  const overrideOf = new Map<string, Judging['overrides'][string]>();
  const ambiguous: AmbiguousId[] = [];
  const find = fieldFinder(identities);
  for (const [written, override] of Object.entries(overrides)) {
    const candidates = find(written).map((f) => f.id);
    const [id, ...more] = candidates;
    if (more.length > 0) ambiguous.push({ where: 'overrides', id: written, candidates });
    else if (id !== undefined && (id === written || !overrideOf.has(id)))
      overrideOf.set(id, override);
  }
  return { overrideOf, ambiguous };
}

/**
 * Nothing is passed over. One finding, one question or one key to a person makes a table one about people,
 * and then every column of it is found, asked about, or only keeps the row in order. Any other table is
 * "not assessed" until a person has said that it holds nothing personal, unless its structure shows goods
 * or a list of codes.
 */
function everyColumn(
  columns: readonly { f: SchemaField; id: string }[],
  state: {
    about: (f: SchemaField) => boolean;
    told: (id: string) => boolean;
    decided: (id: string) => boolean;
    /** The name or the table hints at a category. */
    hinted: (id: string) => boolean;
    /** The table itself is about health, beliefs, pay or crime. */
    sensitive: (f: SchemaField) => boolean;
    meaningOf: (words: readonly string[]) => Meaning;
    ask: (f: SchemaField, id: string) => void;
    /** A row of this table is a person. */
    ofPerson: (f: SchemaField) => boolean;
    /** Every table of the project is here. Without that nobody can say that a table lists goods. */
    whole: boolean;
  },
): { notAssessed: TableToAssess[]; passedOver: PassedOver[] } {
  const tables = new Map<string, { f: SchemaField; id: string }[]>();
  for (const c of columns) {
    const table = tables.get(tableKey(c.f));
    if (table) table.push(c);
    else tables.set(tableKey(c.f), [c]);
  }
  const notAssessed: TableToAssess[] = [];
  const passedOver: PassedOver[] = [];
  const all = [...tables.values()].flatMap((table) => {
    tick();
    const [first] = table;
    if (!first) return [];
    const about = state.about(first.f) || table.some(({ id }) => state.told(id));
    const shape = shapeOf(
      first.f.entity,
      table.map(({ f }) => f),
      about,
    );
    return [{ table, first, shape }];
  });
  followOrders(all.map((t) => t.shape));
  const judged = all.map((t) => {
    tick();
    const ofPerson = state.ofPerson(t.first.f);
    const waiting = t.table.filter(({ id }) => !state.told(id) && !state.decided(id));
    return { ...t, ofPerson, waiting, open: waiting.filter(({ f }) => !keepsOrder(f, ofPerson)) };
  });
  const things = listsOfThings(
    judged.map(({ shape, open }) => ({ shape, open: open.map(({ f }) => f) })),
  );
  for (const { table, first, shape, ofPerson, waiting, open } of judged) {
    tick();
    const name = tableId({ ...placeOf(first.f), id: first.id });
    const isOpen = new Set(open);
    const order = waiting.filter((c) => !isOpen.has(c));
    const names = (of: typeof table): string[] => [...new Set(of.map(({ f }) => f.field))];
    const pass = (as: PassedOver['as'], of: typeof table): void => {
      if (of.length > 0) passedOver.push({ table: name, as, columns: names(of) });
    };
    pass(order.length === table.length ? 'keys' : 'order', order);
    if (shape.about) {
      const kind = {
        ofPerson,
        sensitive: state.sensitive(first.f),
        money: moneyOf(
          first.f.tableName ?? first.f.entity,
          table.map(({ f }) => f),
          ofPerson,
        ),
      };
      const record = open.filter(
        ({ f, id }) => !state.hinted(id) && completesRecord(f, kind, state.meaningOf),
      );
      pass('record', record);
      const stated = new Set(record.map((c) => c.id));
      for (const { f, id } of open) if (!stated.has(id)) state.ask(f, id);
    } else if (state.whole && things.has(shape)) pass('things', open);
    else if (open.length > 0) {
      const { file, line } = first.f.location;
      const elsewhere = open.filter(
        ({ f }) => f.location.file !== file || f.location.line !== line,
      );
      notAssessed.push({
        table: name,
        columns: names(open),
        location: first.f.location,
        ...(elsewhere.length > 0 && {
          added: Object.fromEntries(elsewhere.map(({ f }) => [f.field, f.location])),
        }),
      });
    }
  }
  return { notAssessed, passedOver };
}

/** The findings, and apart from them the fields a person has to look at. */
export function judgeFields(
  fields: readonly SchemaField[],
  config: Judging,
  /** Tables whose rows lead to a person by a key that only the database knows. */
  linked: ReadonlySet<string> = new Set(),
  /** With the fields that a marker hides: a short name may mean one of them too. */
  all: readonly SchemaField[] = fields,
  /** Ask only where something speaks for personal data: for commands that change data. */
  onlyLikely?: true,
  /**
   * `fields` are the whole tables that the limits allow. `visible`: the fields of every table, for what a
   * table is told by the names of the others. `step` is called for each field, twice.
   */
  part?: { visible: readonly SchemaField[]; step: () => void },
): {
  found: DataMapField[];
  toCheck: FieldToCheck[];
  reasons: Record<string, Reason>;
  ambiguous: AmbiguousId[];
  identities: FieldIdentity[];
  notAssessed: TableToAssess[];
  passedOver: PassedOver[];
  settled: SettledColumn[];
} {
  const byId = new Map<string, DataMapField>();
  const toCheck = new Map<string, FieldToCheck>();
  const reasons: Record<string, Reason> = {};
  const step = (): void => {
    part?.step();
    tick();
  };
  const visible = part?.visible ?? fields;
  const entities = [...new Set(visible.map((f) => f.entity))];
  const isKey = keysTo(entities);
  const parents = entities.some((e) => PARENTS.test(normalizeName(e)));
  const people = tablesAboutPeople(fields, config, isKey, parents, step);
  const near = nearby(fields, config);
  const isPerson = (f: SchemaField): boolean =>
    entityKind(f.entity, config.ruleSet, false) === 'person';
  const ids = identify(all);
  const identities = all.map((f, i): FieldIdentity => ({
    ...placeOf(f),
    id: ids[i] ?? fieldId(f.entity, f.field),
    type: f.fullType ?? typeOf(f),
  }));
  const idOf = new Map(all.map((f, i) => [f, identities[i]?.id ?? '']));
  const { overrideOf, ambiguous } = resolveOverrides(config.overrides, identities);
  const inputs = new Map<string, { input: ClassifyInput; auto: Classification | undefined }>();
  const ordered = [...fields].sort(
    (a, b) => compareStrings(a.location.file, b.location.file) || a.location.line - b.location.line,
  );
  for (const f of ordered) {
    step();
    const id = idOf.get(f) ?? fieldId(f.entity, f.field);
    if (byId.has(id)) continue;
    const override = overrideOf.get(id);
    if (override?.ignore === true) continue;

    const input: ClassifyInput = {
      names: namesOf(f),
      rawType: typeOf(f),
      format: f.format,
      ...tableOf(f),
      people: people.get(tableKey(f)) ?? (linked.has(f.entity) ? 'linked' : false),
      near: near.get(f),
      comment: f.comment,
    };
    const auto = isKey(f) ? undefined : classify(input, config.ruleSet);
    inputs.set(id, { input, auto });
    const classification =
      override?.category !== undefined
        ? {
            category: override.category,
            rule: 'override',
            confidence: 1,
            reason: { by: 'decision' as const, words: [] },
          }
        : auto !== undefined && auto.confidence >= config.minConfidence
          ? auto
          : undefined;
    const open =
      !onlyLikely &&
      classification !== undefined &&
      classification === auto &&
      mayBeNobodys(input, classification, config.ruleSet);
    if (!classification || open) {
      const question: Question | undefined = open
        ? { why: 'unclear', category: classification.category }
        : needsALook(input, auto, config.ruleSet);
      // what the schema declares is stronger than what a name resembles
      if (question && (onlyLikely || !keepsOrder(f, isPerson(f))))
        toCheck.set(id, {
          id,
          entity: f.entity,
          field: f.field,
          ...question,
          source: f.source,
          location: f.location,
        });
      continue;
    }
    toCheck.delete(id);

    byId.set(id, {
      id,
      ...placeOf(f),
      category: classification.category,
      rule: classification.rule,
      confidence: classification.confidence,
      source: f.source,
      location: f.location,
    });
    if (classification.reason) reasons[id] = classification.reason;
  }
  const { notAssessed, passedOver } = onlyLikely
    ? { notAssessed: [], passedOver: [] }
    : everyColumn(
        ordered.map((f) => ({ f, id: idOf.get(f) ?? fieldId(f.entity, f.field) })),
        {
          about: (f) =>
            people.has(tableKey(f)) ||
            /^(?:person|about)$/.test(entityKind(f.entity, config.ruleSet, false)),
          ofPerson: isPerson,
          whole: visible.length === fields.length,
          told: (id) => byId.has(id) || toCheck.has(id),
          decided: (id) => overrideOf.has(id),
          hinted: (id) => inputs.get(id)?.auto !== undefined,
          sensitive: (f) => isSensitive(f.entity, config.ruleSet),
          meaningOf: (words) => meaningOf(words, config.ruleSet),
          ask: (f, id) => {
            const input = inputs.get(id);
            toCheck.set(id, {
              id,
              entity: f.entity,
              field: f.field,
              ...(input
                ? reasonToAsk(input.input, input.auto, config.ruleSet)
                : { why: 'unrecognised' as const }),
              source: f.source,
              location: f.location,
            });
          },
        },
      );
  // settled by a decision, or by a marker in the schema
  const judged = new Set(visible);
  const settled = all.flatMap((f): SettledColumn[] => {
    const id = idOf.get(f) ?? '';
    const holds = openness(typeOf(f));
    if (holds === undefined || (judged.has(f) && overrideOf.get(id)?.ignore !== true)) return [];
    return [{ id, ...placeOf(f), holds, source: f.source, location: f.location }];
  });
  const sorted = <T extends { id: string }>(found: Iterable<T>): T[] =>
    [...found].sort((a, b) => compareStrings(a.id, b.id));
  return {
    found: sorted(byId.values()),
    toCheck: sorted(toCheck.values()),
    reasons,
    ambiguous,
    identities,
    notAssessed,
    passedOver,
    settled,
  };
}

/** Scan the configured root for personal data fields. Read-only; writes nothing. */
export function scan(
  config: ResolvedConfig,
  limits: ScanLimits = {},
  /** The map before this scan: a file it has fields from, and that could not be read now, is a hole. */
  earlier?: DataMap,
): ScanResult {
  const until = Date.now() + (limits.ms ?? MAX_SCAN_MS);
  const collected = collectSchemaFields(config, limits);
  const { judged, incomplete } = judgeWithin(collected.fields, config, limits, until);
  // A TypeScript, JSON or YAML file that cannot be read is a warning: it may hold no schema. When the
  // map has fields from it, it did, and without it those fields would look gone.
  const mapped = new Set(earlier?.fields.map((f) => f.location.file) ?? []);
  const lost = collected.unreadable.filter((u) => mapped.has(u.file));
  const problems = [...collected.incomplete, ...lost.map((u) => u.mapped), ...incomplete];
  return {
    fields: judged.found,
    reasons: judged.reasons,
    toCheck: judged.toCheck,
    notAssessed: judged.notAssessed,
    passedOver: judged.passedOver,
    settled: judged.settled,
    notChecked: collected.notChecked,
    schemaFieldCount: collected.fields.length,
    filesScanned: collected.filesScanned,
    warnings: collected.warnings.filter((w) => !lost.some((u) => u.problem === w)),
    // A file that could not be parsed already names the reason.
    incomplete:
      collected.fields.length === 0 && problems.length === 0
        ? [nothingRead(collected.filesScanned)]
        : problems,
    ...(collected.fields.length === 0 ? { nothingRead: true } : {}),
    ambiguous: judged.ambiguous,
    identities: judged.identities,
    holds: collected.fields.map((f) => openness(typeOf(f))),
  };
}

/**
 * Judges as many tables as the limits allow, in the order of the files. Only whole tables: a column of
 * another file can tell that a table is about people, so without it the others would look harmless. What was
 * not judged is in no list of the result, and the files where it stands are named.
 */
function judgeWithin(
  read: readonly SchemaField[],
  config: ResolvedConfig,
  { fields: most = MAX_FIELDS, ms = MAX_SCAN_MS }: ScanLimits,
  /** What reading left. Half of it for a judgement, so that a smaller one still fits after it. */
  until: number,
): { judged: ReturnType<typeof judgeFields>; incomplete: string[] } {
  // before equal ids are merged: a marker on one definition says nothing about the other
  const visible = applyInlineIgnores(read, config);
  let why = `the project has more than ${most} columns. List dumps under "exclude", or scan the parts of the project one by one`;
  for (let room = most, attempt = 1; ; attempt++) {
    const chosen = wholeTables(visible, room);
    const whole = chosen.length === visible.length;
    if (chosen.length === 0 && visible.length > 0) throw tooSlow(visible.length, ms);
    let steps = 0;
    const part = {
      visible,
      step: () => {
        steps++;
      },
    };
    try {
      const time = until - Date.now();
      if (time <= 0) throw tooSlow(visible.length, ms);
      const judged = withinTime(attempt === 3 ? time : time / 2, () =>
        judgeFields(chosen, config, undefined, read, undefined, part),
      );
      const incomplete: string[] = [];
      if (whole) return { judged, incomplete };
      const has = new Set(chosen);
      // in the order of their names: the order of reading changes with a later ALTER of an earlier table
      const left = [
        ...new Set(visible.filter((f) => !has.has(f)).map((f) => f.location.file)),
      ].sort();
      for (const name of left.slice(0, MAX_NAMED)) incomplete.push(`Not judged ${name}: ${why}`);
      if (left.length > MAX_NAMED)
        incomplete.push(`Not judged ${left.length - MAX_NAMED} more files: ${why}`);
      return { judged, incomplete };
    } catch (error) {
      if (!(error instanceof TimeUp)) throw error;
      if (attempt === 3) throw tooSlow(visible.length, ms);
      // each field takes two steps, half of the time is kept for what comes after them, and the next
      // attempt has half of what is left
      room = Math.floor(steps / 8);
      why = 'the time for judging was up. Scan the parts of the project one by one';
    }
  }
}

/** The tables that fit, whole, the first files first. */
function wholeTables(fields: readonly SchemaField[], room: number): readonly SchemaField[] {
  if (fields.length <= room) return fields;
  const tables = new Map<string, SchemaField[]>();
  for (const f of [...fields].sort((a, b) => compareStrings(a.location.file, b.location.file))) {
    const table = tables.get(tableKey(f));
    if (table) table.push(f);
    else tables.set(tableKey(f), [f]);
  }
  const chosen = new Set<SchemaField>();
  for (const table of tables.values())
    if (chosen.size + table.length <= room) for (const f of table) chosen.add(f);
  return fields.filter((f) => chosen.has(f));
}

const tooSlow = (count: number, ms: number): StonekeepError =>
  new StonekeepError(
    'IO',
    `Ocena nazw (${count}) trwała dłużej niż ${Math.round(ms / 1000)} s, więc została przerwana i nie ma wyniku. Skanuj części projektu osobno albo dopisz zrzuty danych do „exclude”.`,
  );

/** For a judgement that is needed whole. */
function inTime<T>(ms: number, count: number, judge: () => T): T {
  try {
    return withinTime(ms, judge);
  } catch (error) {
    throw error instanceof TimeUp ? tooSlow(count, ms) : error;
  }
}

const INLINE_IGNORE = /stonekeep-ignore/;
/** A line that holds only a comment containing the marker (`--`, `//`, `#`, `/*`, `*`). */
const IGNORE_COMMENT_LINE = /^\s*(--|\/\/|#|\/\*|\*).*stonekeep-ignore/;

/**
 * Drop fields whose definition line contains a `stonekeep-ignore` marker, or whose
 * previous line is a comment-only line with the marker. A trailing marker on one
 * field never suppresses the next field. Only looks for the marker.
 */
function applyInlineIgnores(fields: readonly SchemaField[], config: ResolvedConfig): SchemaField[] {
  /**
   * Each line is looked at once: a table written on one line has all its columns there, and testing that
   * line again for each of sixty thousand columns took most of a scan.
   */
  const cache = new Map<string, { marked: Set<number>; markedComment: Set<number> } | undefined>();
  const markersOf = (file: string) => {
    if (!cache.has(file)) {
      try {
        const marked = new Set<number>();
        const markedComment = new Set<number>();
        decodeSource(readFileSync(join(config.root, file)))
          ?.split(/\r?\n/)
          .forEach((line, i) => {
            if (!INLINE_IGNORE.test(line)) return;
            marked.add(i);
            if (IGNORE_COMMENT_LINE.test(line)) markedComment.add(i);
          });
        cache.set(file, { marked, markedComment });
      } catch {
        cache.set(file, undefined);
      }
    }
    return cache.get(file);
  };
  return fields.filter((f) => {
    const m = markersOf(f.location.file);
    if (!m) return true;
    const at = f.location.line - 1;
    return !(m.marked.has(at) || m.markedComment.has(at - 1));
  });
}

/**
 * Which SQL files belong to one database? The parser sees only paths, so the answer comes from them:
 *
 * - A file or folder that starts with a number (`002_x.sql`, `V2__x.sql`, `20240101_init/`) is a
 *   step. Steps in one folder run one after another.
 * - Folders that only sort SQL (`db`, `migrations`, `schema`, ...) are not a project. What is left
 *   of the path names the project: `apps/panel/migrations` and `apps/panel/db` are both
 *   `apps/panel`, `apps/sklep/migrations` is another one.
 *
 * A later statement may change or remove a table only inside its own project, and only DROP TABLE (or
 * CREATE OR REPLACE) removes a definition. A second CREATE without DROP never replaces the first, not
 * even between two steps: a database refuses it, and with IF NOT EXISTS it does nothing, so the first
 * definition is the one that exists. Where the paths leave a doubt, both stay: a field too many is a
 * question to a person, a lost field is not seen by anybody.
 *
 * `auth.users` and `app.users` are two tables, and so are the tables after `USE a` and `USE b`. A name
 * without a schema may mean any of them.
 */
import { coarseType } from '../normalize.js';

const STEP = /^(?:v(?:er(?:sion)?)?[._-]?)?\d/i;
/** A folder that can only be a migration, wherever it lies. */
const TIMESTAMP = /^\d{8,}/;
const SQL_FOLDERS = new Set(
  (
    'db baza database databases sql migration migrations migracje migrate schemat schematy schema schemas ddl tables init initdb ' +
    'base baseline zmiany change changes changelog changelogs update updates patches versions up down ' +
    'deploy revert verify prisma drizzle supabase hasura flyway liquibase alembic knex typeorm ' +
    'postgres postgresql pg mysql mariadb mssql sqlite public dbo default resources'
  ).split(' '),
);

export interface Place {
  file: string;
  folder: string;
  /** The folder whose files run as one sequence: without the folder of a single migration. */
  history: string;
  project: string;
  step: boolean;
}

export function placeOf(file: string): Place {
  const parts = file.split('/');
  let step = STEP.test(parts.pop() ?? '');
  const folder = parts.join('/');
  const last = (): string => parts[parts.length - 1] ?? '';
  const sorts = (name: string | undefined): boolean => SQL_FOLDERS.has((name ?? '').toLowerCase());
  const isStepFolder = (): boolean =>
    TIMESTAMP.test(last()) || (STEP.test(last()) && sorts(parts[parts.length - 2]));
  while (parts.length > 0 && isStepFolder()) {
    parts.pop();
    step = true;
  }
  const history = parts.join('/');
  while (parts.length > 0 && (sorts(last()) || isStepFolder())) parts.pop();
  return { file, folder, history, project: parts.join('/'), step };
}

/** The database and the schema that a statement names, in lower case. Missing: not said. */
export interface Scope {
  database?: string | undefined;
  schema?: string | undefined;
}
const agrees = (a: string | undefined, b: string | undefined): boolean =>
  a === undefined || b === undefined || a === b;
export const mayBeSame = (a: Scope, b: Scope): boolean =>
  agrees(a.database, b.database) && agrees(a.schema, b.schema);
export const isSame = (a: Scope, b: Scope): boolean =>
  a.database === b.database && a.schema === b.schema;

/** The same file, or two numbered files of one folder: the second runs after the first. */
export const followsDirectly = (earlier: Place, later: Place): boolean =>
  earlier.file === later.file || (earlier.folder === later.folder && earlier.step && later.step);

export interface Definition {
  name: string;
  place: Place;
  scope: Scope;
  columns: ReadonlyMap<string, { name: string; rawType: string | undefined }>;
}

/** Columns that only one of the two has, or that have another kind of type. */
function differences(a: Definition, b: Definition): string[] {
  const out: string[] = [];
  const place = (d: Definition): string => {
    if (a.place.file !== b.place.file) return d.place.file;
    const named = [d.scope.database, d.scope.schema].filter((x) => x !== undefined).join('.');
    return named !== '' ? named : `definition ${d === a ? 1 : 2} of ${d.place.file}`;
  };
  for (const [key, col] of a.columns) {
    const other = b.columns.get(key);
    if (!other) out.push(`${col.name} only in ${place(a)}`);
    else if (coarseType(col.rawType) !== coarseType(other.rawType))
      out.push(`${col.name} has another type`);
  }
  for (const [key, col] of b.columns)
    if (!a.columns.has(key)) out.push(`${col.name} only in ${place(b)}`);
  return out;
}

const SHOWN = 5;
const some = (items: readonly string[]): string =>
  items.slice(0, SHOWN).join(', ') +
  (items.length > SHOWN ? ` and ${items.length - SHOWN} more` : '');

/**
 * What to tell a person about a table defined in several places. Nothing when the places belong to
 * one project and agree, e.g. migrations and a snapshot of their result.
 */
export function describeDefinitions(all: readonly Definition[]): string | undefined {
  const [first, ...rest] = all;
  if (!first || rest.length === 0) return undefined;
  const several = new Set(all.map((d) => d.place.project)).size > 1;
  const differ = [...new Set(rest.flatMap((d) => differences(first, d)))];
  if (!several && differ.length === 0) return undefined;
  const files = [...new Set(all.map((d) => d.place.file))];
  const apart = rest.some((d) => !mayBeSame(first.scope, d.scope));
  const again = rest.some((d, i) =>
    all
      .slice(0, i + 1)
      .some((early) => mayBeSame(early.scope, d.scope) && followsDirectly(early.place, d.place)),
  );
  return (
    `Table "${first.name}" is defined ${all.length} times (${some(files)}). The fields of all definitions are kept. ` +
    (differ.length > 0 ? `They differ: ${some(differ)}. ` : '') +
    (several
      ? 'The data map has one entry per table and field, so it cannot tell the projects apart: scan each project folder on its own, or name them under "sources" in stonekeep.config.json'
      : again
        ? 'It is created again without DROP TABLE, which a database refuses, so the first definition may be the real one. If the old one is gone, add DROP TABLE or list its file under "exclude"; if these are two databases, give each its own folder'
        : apart
          ? 'They are in different schemas or databases, so the data map keeps their fields apart'
          : 'Check which definition is current and list the old file under "exclude"')
  );
}

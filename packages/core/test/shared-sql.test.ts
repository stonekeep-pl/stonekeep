/**
 * The files that write one statement for every server speak through the dialect. A cast of PostgreSQL in one
 * of them passes the types, is green on PostgreSQL, and ends every run on MySQL and MariaDB with a syntax
 * error: that happened with one look at small numbers.
 */
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const folder = fileURLToPath(new URL('../src/engine/', import.meta.url));

/** One text for every server. */
const SHARED = [
  ...[
    'copy',
    'elsewhere',
    'foreign-contacts',
    'hanging',
    'her-keys',
    'key-names',
    'kinds',
    'left-out',
    'looking',
  ],
  ...['others', 'ownership', 'pii', 'places', 'statements', 'unclear-rows', 'unnamed', 'walls'],
];
/** Asks PostgreSQL in its own words, and where another server runs, this part is not asked or has its own. */
const OWN_WORDS = [
  ...['account', 'anonymize', 'breach', 'catalog', 'coltypes', 'dialect', 'fingerprint'],
  ...['large-objects', 'links', 'mask', 'own-code', 'own-values', 'postgres', 'replication'],
  ...['row-plan', 'schema-mark', 'scope', 'settle', 'short-reads', 'sql', 'staying', 'unseen'],
  ...['unsupported', 'way', 'ways-out'],
  // Large objects, parts of a table on another server, and what a function only computes: PostgreSQL alone.
  ...['object-places', 'only-computes', 'parts'],
];
/** Parts that another server never reaches, and why. */
const NEVER_REACHED: Readonly<Record<string, readonly string[]>> = {
  // Tables that inherit from a table: only PostgreSQL has them, so the list of heirs is empty elsewhere.
  copy: ['::regclass'],
  // The cheap look of `LIKE ANY` before a phone is compared: MySQL and MariaDB compare every row instead.
  places: ['::text'],
  // Her number in an array of numbers: only for the types `_int2`, `_int4` and `_int8`, which other servers lack.
  unnamed: ['unnest(', '::text', '= ANY (', '::text'],
  // Not SQL: the name `file::memory:`, which SQLite gives to a database without a file.
  sqlite: ['::memory'],
  // The shared `count(*)::text` is found here, to be turned round.
  'sqlite-sql': ['::text'],
};
/** Speaks to SQLite alone. Its words are not PostgreSQL's either, so these are looked through as well. */
const SQLITE = ['sqlite', 'sqlite-catalog', 'sqlite-sql', 'sqlite-triggers'];
/** No statement in them. */
const NO_SQL = [
  ...['built-text', 'bundle', 'commit', 'config', 'context', 'graph', 'index', 'password-key'],
  ...['chance', 'plan-facts', 'shop-config', 'strategies', 'types'],
];

const PATTERNS =
  /::[a-z]\w*|\bbtrim\(|= ANY \(|IS (?:NOT )?DISTINCT FROM|\bbool_(?:or|and)\(|\b(?:string|array|json)_agg\(|\bunnest\(|\bILIKE\b| !?~\*? ['$]|\bpg_(?:class|namespace|attribute|constraint|type|proc|index)\b|\bto_regclass\b|\bcurrent_setting\(/g;
const foreign = (text: string): string[] =>
  text
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/^\s*\/\/.*$/gm, '')
    // The only form that `mysql-sql.ts` turns round itself.
    .replaceAll('count(*)::text', 'count(*)')
    .match(PATTERNS) ?? [];

describe('SQL in the shared files of the engine', () => {
  it('every file is in one of the lists, so a new one is thought about', () => {
    const there = readdirSync(folder)
      .filter((f) => f.endsWith('.ts') && !f.startsWith('mysql'))
      .map((f) => f.slice(0, -3));
    expect([...SHARED, ...OWN_WORDS, ...SQLITE, ...NO_SQL].sort()).toEqual(there.sort());
  });

  it.each([...SHARED, ...SQLITE, ...NO_SQL])(
    '%s.ts has nothing that only PostgreSQL understands',
    (file) => {
      expect(foreign(readFileSync(`${folder}${file}.ts`, 'utf8'))).toEqual(
        NEVER_REACHED[file] ?? [],
      );
    },
  );

  it('would have found the statement that ended every run', () => {
    const line = 'SELECT 1 FROM t WHERE btrim("precision"::text) = ANY ($1::text[]) LIMIT 1';
    expect(foreign(line)).toEqual(['btrim(', '::text', '= ANY (', '::text']);
    expect(foreign('SELECT count(*)::text AS n FROM t')).toEqual([]);
  });
});

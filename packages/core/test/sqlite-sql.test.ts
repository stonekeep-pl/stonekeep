/**
 * The words of SQLite, without a file: how a value becomes SQL, how a statement of the engine is rewritten,
 * how its patterns are read, and which address names a file. The functions are run on both drivers.
 */
import { describe, expect, it } from 'vitest';
import { StonekeepError } from '../src/index.js';
import { checksIn, typeName } from '../src/engine/sqlite-catalog.js';
import {
  defineFunctions,
  FUNCTIONS,
  literal,
  patternOf,
  render,
} from '../src/engine/sqlite-sql.js';
import { sqliteError, sqlitePath } from '../src/engine/sqlite.js';
import type { SqliteFile, SqliteStatement } from '../src/optional.js';

describe('a value as SQL of SQLite', () => {
  it('writes harmless texts in quotes and every other text as bytes', () => {
    expect(literal('anna.kot@poczta-wymyslona.example')).toBe(
      "'anna.kot@poczta-wymyslona.example'",
    );
    // A quote, a backslash, a NUL and a letter outside ASCII never stand in the statement as they are.
    for (const value of ["O'Hara", 'a\\b', 'a\u0000b', 'Wróbel', 'a;b', 'a"b', 'a\nb', '%', "'"]) {
      const sql = literal(value);
      expect(sql, value).toBe(`CAST(X'${Buffer.from(value, 'utf8').toString('hex')}' AS TEXT)`);
      expect(sql).toMatch(/^CAST\(X'[0-9a-f]*' AS TEXT\)$/);
    }
    expect(literal(null)).toBe('NULL');
    expect(literal(undefined)).toBe('NULL');
    expect(literal(7)).toBe('7');
    expect(literal(12345678901234567890n)).toBe('12345678901234567890');
    expect(literal(true)).toBe('1');
  });

  it('writes digits as a number only when they are one, and bytes only when they are hexadecimal', () => {
    expect(literal({ digits: '42' })).toBe('42');
    expect(literal({ digits: '-3.50' })).toBe('-3.50');
    // Not a number as SQLite reads one: it stays a text, never a piece of SQL.
    expect(literal({ digits: '1 OR 1=1' })).toBe(
      `CAST(X'${Buffer.from('1 OR 1=1').toString('hex')}' AS TEXT)`,
    );
    expect(literal({ digits: '007' })).toBe("'007'");
    expect(literal({ digits: '1e5' })).toBe("'1e5'");
    expect(literal({ bytes: '00ff' })).toBe("X'00ff'");
    expect(() => literal({ bytes: "00' OR 1" })).toThrow(StonekeepError);
    expect(() => literal(Number.NaN)).toThrow(StonekeepError);
    expect(() => literal({})).toThrow(StonekeepError);
  });
});

describe('a statement of the engine as SQLite takes it', () => {
  it('puts values in place of $n, lists for IN and rows for IN of several columns', () => {
    expect(render('SELECT 1 WHERE a = $1 AND b IN $2', ['x', ['1', '2']])).toBe(
      "SELECT 1 WHERE a = 'x' AND b IN ('1', '2')",
    );
    expect(
      render('WHERE (a, b) IN $1', [
        [
          ['1', 'x'],
          ['2', 'y'],
        ],
      ]),
    ).toBe("WHERE (a, b) IN (VALUES ('1', 'x'), ('2', 'y'))");
    // An empty list matches nothing, and is still SQL.
    expect(render('WHERE a IN $1', [[]])).toBe('WHERE a IN (SELECT NULL WHERE 0)');
    expect(() => render('WHERE a = $2', ['x'])).toThrow(/No value for \$2/);
  });

  it('leaves $n, lower( and comments inside quotes and names alone', () => {
    expect(
      render(`SELECT '$1', "lower($1)", [upper(x)], \`$1\` -- $1\n/* $1 */ WHERE a = $1`, ['v']),
    ).toBe(`SELECT '$1', "lower($1)", [upper(x)], \`$1\` -- $1\n/* $1 */ WHERE a = 'v'`);
  });

  it('names our lower and upper, which know every letter, in the statements of the engine only', () => {
    expect(render('SELECT lower(a), UPPER(b), follower(c), lower (d)')).toBe(
      'SELECT sk_lower(a), sk_upper(b), follower(c), lower (d)',
    );
  });

  it('turns the exact comparison written for MySQL into a comparison of text, sign by sign', () => {
    expect(
      render(
        'CAST(CONVERT(c."a" USING utf8mb4) AS BINARY) = CAST(CONVERT($1 USING utf8mb4) AS BINARY)',
        ['Ż'],
      ),
    ).toBe(
      `(CAST((c."a") AS TEXT) COLLATE BINARY) = (CAST((CAST(X'c5bb' AS TEXT)) AS TEXT) COLLATE BINARY)`,
    );
    expect(render('SELECT "main"."moje ""t""".*, count(*)::text FROM x')).toBe(
      'SELECT "moje ""t""".*, count(*) FROM x',
    );
  });
});

describe('patterns of the engine', () => {
  it('reads the classes of PostgreSQL and lets . stand for a line break', () => {
    expect(patternOf('^[[:space:]]*[[:digit:]]+$').test(' \n 12')).toBe(true);
    expect(patternOf('[[:alpha:]]+').exec('12 żółw 3')?.[0]).toBe('żółw');
    expect(patternOf('a.b').test('a\nb')).toBe(true);
    expect(patternOf('ŻÓŁW', 'i').test('żółw')).toBe(true);
  });
  it('refuses what it cannot read instead of matching something else', () => {
    for (const pattern of ['[[:punct:]]', '\\mword', '\\yword\\y', '\\Astart'])
      expect(() => patternOf(pattern), pattern).toThrow(/cannot be read here/);
  });
});

describe('the functions defined on a connection', () => {
  /** A file that only keeps what is defined on it. */
  const defined = new Map<string, (...args: unknown[]) => unknown>();
  const file: SqliteFile = {
    driver: 'node:sqlite',
    prepare: (): SqliteStatement => ({ reader: false, all: () => [], run: () => ({ changes: 0 }) }),
    exec: () => undefined,
    define: (name, fn) => void defined.set(name, fn),
    close: () => undefined,
  };
  defineFunctions(file);
  const call = (name: string, ...args: unknown[]): unknown => defined.get(name)?.(...args);

  it('are exactly the listed ones, and none has the name of a function of SQLite', () => {
    expect([...defined.keys()].sort()).toEqual([...FUNCTIONS].sort());
    for (const name of FUNCTIONS) expect(name).toMatch(/^sk_/);
  });
  it('know the letters SQLite does not', () => {
    expect(call('sk_lower', 'ŻÓŁĆ Straße')).toBe('żółć straße');
    expect(call('sk_upper', 'żółć')).toBe('ŻÓŁĆ');
    expect(call('sk_lower', null)).toBeNull();
    // A number is lowered as its text; an integer of SQLite arrives as a bigint.
    expect(call('sk_lower', 7n)).toBe('7');
  });
  it('match, replace and cut with a pattern, and NULL stays NULL', () => {
    expect(call('sk_regexp', '^\\d{3}$', '123')).toBe(1n);
    expect(call('sk_regexp', '^\\d{3}$', '12a')).toBe(0n);
    expect(call('sk_regexp', '^\\d{3}$', null)).toBeNull();
    expect(call('sk_re_replace', '+48 601-202-303', '[^0-9]', '')).toBe('48601202303');
    expect(call('sk_re_replace', null, 'a', 'b')).toBeNull();
    expect(call('sk_sha256', 'abc')).toBe(
      'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
    );
    expect(call('sk_sha256', null)).toBeNull();
  });
});

describe('the type of a column', () => {
  it.each([
    ['INTEGER', 'int8'],
    ['BIGINT UNSIGNED', 'int8'],
    ['VARCHAR(40)', 'text'],
    ['NVARCHAR(40)', 'text'],
    ['CLOB', 'text'],
    ['BLOB', 'bytea'],
    ['DOUBLE PRECISION', 'float8'],
    ['BOOLEAN', 'bool'],
    ['DATE', 'date'],
    ['DATETIME', 'timestamp'],
    ['TIMESTAMP', 'timestamp'],
    ['JSON', 'json'],
    ['DECIMAL(10,2)', 'numeric'],
    // No type, or a word SQLite does not know: anything can be in it, so it is searched as text.
    ['', 'text'],
    ['UUID', 'text'],
    ['STRING', 'text'],
  ])('%s is read as %s', (declared, name) => {
    expect(typeName(declared, false)).toBe(name);
  });
  it('ANY of a STRICT table holds anything', () => {
    expect(typeName('ANY', true)).toBe('text');
  });
});

describe('CHECK constraints of a table', () => {
  it('are taken as written, with brackets inside and without what stands in texts and comments', () => {
    expect(
      checksIn(`CREATE TABLE t (
        a TEXT CHECK (length(a) > (1 + 1)), -- CHECK (nie)
        b TEXT DEFAULT 'CHECK (tez nie)',
        "check (c)" INT,
        CONSTRAINT d check(b IN ('x)', 'y') AND a <> b)
      )`),
    ).toEqual(['length(a) > (1 + 1)', "b IN ('x)', 'y') AND a <> b"]);
  });
});

describe('the address of the file', () => {
  it('takes a path and a plain file: URL', () => {
    expect(sqlitePath('dane/sklep.sqlite', 'C:/praca').replaceAll('\\', '/')).toMatch(
      /praca\/dane\/sklep\.sqlite$/,
    );
    expect(sqlitePath('file:///C:/dane/sklep%20stary.db').replaceAll('\\', '/')).toMatch(
      /dane\/sklep stary\.db$/,
    );
  });
  it.each([
    ['', /memory/],
    [':memory:', /memory/],
    ['file::memory:', /memory/],
    ['file:sklep.db?mode=memory', /memory|options/],
    ['file:///C:/dane/sklep.db?immutable=1', /options/],
    ['file:///C:/dane/sklep.db#x', /options/],
    ['postgres://u:haslo@h/db', /not a file/],
    ['mysql://h/db', /not a file/],
    ['https://przyklad.example/baza.sqlite', /not a file/],
  ])('refuses "%s"', (address, why) => {
    const error = (() => {
      try {
        sqlitePath(address);
        return undefined;
      } catch (e) {
        return e as Error;
      }
    })();
    expect(error).toBeInstanceOf(StonekeepError);
    expect(error?.message).toMatch(why);
    // The address itself may hold a password: it is never repeated.
    expect(error?.message).not.toContain('haslo');
  });
});

describe('an error of SQLite', () => {
  it('keeps its kind and never its text, which can hold a value of a row', () => {
    const raw = Object.assign(new Error('UNIQUE constraint failed: klienci.email'), {
      code: 'SQLITE_CONSTRAINT_UNIQUE',
    });
    const e = sqliteError(raw) as Error & { code?: string; table?: string; column?: string };
    expect(e.code).toBe('SQLITE_CONSTRAINT_UNIQUE');
    expect(e.table).toBe('klienci');
    expect(e.column).toBe('email');
    const secret = sqliteError(
      Object.assign(new Error('CHECK constraint failed: pesel = 90010112345'), {
        code: 'ERR_SQLITE_ERROR',
        errcode: 275,
        errstr: 'constraint failed',
      }),
    ) as Error & { code?: string };
    expect(`${secret.message} ${JSON.stringify(secret)}`).not.toContain('90010112345');
    expect(secret.code).toMatch(/^SQLITE_CONSTRAINT/);
    // A table or a column that is gone has the code the engine knows from PostgreSQL.
    expect(
      (
        sqliteError(Object.assign(new Error('no such table: main.stare'), { errcode: 1 })) as {
          code?: string;
        }
      ).code,
    ).toBe('42P01');
    expect(
      (
        sqliteError(Object.assign(new Error('no such column: x'), { code: 'SQLITE_ERROR' })) as {
          code?: string;
        }
      ).code,
    ).toBe('42703');
  });
});

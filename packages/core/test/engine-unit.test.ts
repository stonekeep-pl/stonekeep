import { describe, expect, it } from 'vitest';
import {
  Masker,
  applyConfig,
  childrenFirst,
  csvCell,
  defaultStrategy,
  parentsFirst,
  parseConnectorConfig,
  type Catalog,
  type ColumnInfo,
  type ForeignKeyInfo,
} from '../src/engine/index.js';
import { deniedTable, lockedTable } from '../src/engine/mysql.js';
import { render } from '../src/engine/mysql-sql.js';
import { onlyUsed, qt } from '../src/engine/sql.js';

const col = (over: Partial<ColumnInfo> = {}): ColumnInfo => ({
  name: 'email',
  dataType: 'text',
  udtName: 'text',
  nullable: true,
  maxLength: null,
  identity: null,
  generated: false,
  ...over,
});

const fk = (table: string, refTable: string): ForeignKeyInfo => ({
  name: `${table}_fk`,
  table,
  columns: ['x'],
  refTable,
  refColumns: ['id'],
  onDelete: 'a',
  onUpdate: 'a',
  source: 'database',
});

describe('connector config (zod-validated YAML)', () => {
  const minimal = 'version: 1\nconnector: postgres\nsubject: { table: users, key: id }\n';

  it('applies safe defaults', () => {
    const { config } = parseConnectorConfig(minimal);
    expect(config.connection).toMatchObject({ urlEnv: 'STONEKEEP_DATABASE_URL', schema: 'public' });
    expect(config.mask.secretEnv).toBe('STONEKEEP_MASK_SECRET');
  });

  it.each([
    ['unknown keys', `${minimal}typo: 1\n`],
    ['inline connection URLs', `${minimal}connection: { url: "postgres://u:p@h/db" }\n`],
    ['retaining the subject table', `${minimal}tables: { users: { retain: { reason: x } } }\n`],
    [
      'bad FK references',
      `${minimal}tables: { a: { foreignKeys: [{ column: b, references: nope }] } }\n`,
    ],
    ['unknown mask strategies', `${minimal}mask: { columns: { users.email: scramble } }\n`],
  ])('rejects %s', (_, yaml) => {
    expect(() => parseConnectorConfig(yaml)).toThrow(/Invalid connector config/);
  });

  // PostgreSQL allows such a name in quotes, so only the database can say whether it is one.
  it('rejects SQL injection in identifiers: a name the database does not have', () => {
    const raw: Catalog = { schema: 'public', tables: new Map(), foreignKeys: [] };
    const users = { name: 'users', primaryKey: ['id'], columns: [] };
    raw.tables.set('users', users);
    const head = 'version: 1\nconnector: postgres\nsubject: ';
    for (const [yaml, sentence] of [
      [
        `${head}{ table: "users; drop table x", key: id }\n`,
        'table "users; drop table x" not found in schema "public"',
      ],
      [
        `${head}{ table: users, key: "id; drop table x" }\n`,
        'column "users.id; drop table x" not found',
      ],
      [
        `${head}{ table: users, key: id }\ntables: { "x\\"; drop table x; --": { exclude: true } }\n`,
        'table "x"; drop table x; --" not found in schema "public"',
      ],
    ] as const)
      expect(() => applyConfig(raw, parseConnectorConfig(yaml).config)).toThrow(sentence);
    expect(qt('public', 'x"; drop table x; --')).toBe('"public"."x""; drop table x; --"');
  });

  it.each([
    ['version: 7', 'has version 7', 'ma inną wersję'],
    ['version: "1"', 'has version "1"', 'ma inną wersję'],
    ['', 'has no version', 'nie ma wersji'],
  ])('another version (%j) gets one message in both languages, not schema errors', (v, en, pl) => {
    const yaml = `${v}\nconnector: postgres\nsubject: { table: users, key: id }\nold_key: 1\n`;
    let message = '';
    try {
      parseConnectorConfig(yaml, 'stonekeep.connector.yaml');
    } catch (error) {
      message = (error as Error).message;
    }
    expect(message).toContain(
      `stonekeep.connector.yaml: it ${en}; this Stonekeep reads only version 1.`,
    );
    expect(message).toContain(`Konfiguracja konektora ${pl}, a ten program czyta tylko wersję 1.`);
    expect(message).not.toMatch(/old_key|Invalid literal|Expected/i);
  });
});

describe('Masker', () => {
  const m = new Masker('unit-test-secret-0123456789');

  it('is deterministic per (secret, strategy, value)', () => {
    expect(m.mask('email', 'jane@corp.com', col())).toBe(m.mask('email', 'jane@corp.com', col()));
    expect(m.mask('email', 'jane@corp.com', col())).not.toBe(
      m.mask('email', 'john@corp.com', col()),
    );
    expect(new Masker('another-secret-0123456789').mask('email', 'jane@corp.com', col())).not.toBe(
      m.mask('email', 'jane@corp.com', col()),
    );
  });

  it('produces well-formed values of the right shape', () => {
    expect(m.mask('email', 'jane@corp.com', col())).toMatch(
      /^[a-z0-9]+\.[a-z0-9]+\.[0-9a-f]{10}@example\.com$/,
    );
    expect(m.mask('ip', '198.51.100.7', col())).toMatch(/^10\.\d+\.\d+\.\d+$/);
    expect(m.mask('ip', '2001:db8::1', col())).toMatch(/^fd00:/);
    expect(m.mask('date', '1990-05-04', col())).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(m.mask('number', '4155550199', col())).toMatch(/^[1-9]\d{9}$/);
    expect(m.mask('uuid', 'x', col())).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-a[0-9a-f]{3}-[0-9a-f]{12}$/,
    );
  });

  it('keeps NULLs, honours keep/null and column length limits', () => {
    expect(m.mask('email', null, col())).toBeNull();
    expect(m.mask('keep', 'x', col())).toBe('x');
    expect(m.mask('null', 'x', col())).toBeNull();
    expect(m.mask('token', 'x', col({ maxLength: 8 }))?.length).toBe(8);
  });

  it('chooses type-safe default strategies', () => {
    expect(defaultStrategy(col({ udtName: 'inet', name: 'whatever' }), 'token')).toBe('ip');
    expect(defaultStrategy(col({ udtName: 'int8', name: 'phone' }), 'phone')).toBe('number');
    expect(defaultStrategy(col({ name: 'first_name' }), 'person-name')).toBe('first-name');
    expect(defaultStrategy(col({ name: 'postal_code' }), 'postal-address')).toBe('zip');
    expect(defaultStrategy(col({ udtName: 'jsonb', nullable: false }), 'x')).toBe('json-empty');
  });
});

describe('a statement put together from optional parts', () => {
  it('keeps what its text uses, numbered again, and nothing else', () => {
    expect(onlyUsed('SELECT $1::int, $2::text', [1, 'a'])).toEqual([
      'SELECT $1::int, $2::text',
      [1, 'a'],
    ]);
    expect(onlyUsed('SELECT x = ANY ($2::text[])', ['key', ['5']])).toEqual([
      'SELECT x = ANY ($1::text[])',
      [['5']],
    ]);
    expect(onlyUsed('SELECT $3, $1, $3, $12', [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12])).toEqual([
      'SELECT $2, $1, $2, $3',
      [1, 3, 12],
    ]);
    expect(onlyUsed("SELECT 'a' ~ '^[0-9]+$'", ['key'])).toEqual(["SELECT 'a' ~ '^[0-9]+$'", []]);
  });

  it('MySQL and MariaDB put each value by its number: a left-over value shifts nothing, with onlyUsed or without', () => {
    // The session of these servers writes the values into the text itself, by the number of each mark; a
    // positional `?` is never sent. A value that no mark names is not written anywhere.
    const text = `SELECT "cena$2" AS n, 'od $2' AS t, $3 AS c, $1 AS a FROM "x$2" WHERE b IN $4`;
    const values = ['a', 'left over', 'c', ['5', '6']];
    const wanted = `SELECT "cena$2" AS n, 'od $2' AS t, 'c' AS c, 'a' AS a FROM "x$2" WHERE b IN ('5', '6')`;
    expect(render(text, values)).toBe(wanted);
    expect(render(...onlyUsed(text, values))).toBe(wanted);
    // Without onlyUsed the left-over value is still there; with it, it is gone and nothing moved.
    expect(onlyUsed(text, values)[1]).toEqual(['a', 'c', ['5', '6']]);
    // A mark without a value is an error, never another value.
    expect(() => render('SELECT $2', ['a'])).toThrow('No value for $2');
  });

  it('MySQL and MariaDB: a comment is no text and holds no mark, as the server reads it', () => {
    // An apostrophe in a comment would otherwise open a text, and the marks after it would stay unfilled.
    expect(
      render("/* it's $1 */ SELECT $1 AS a -- don't $2\n, $2 AS b # it's $1\n FROM t", ['x', 'y']),
    ).toBe("/* it's $1 */ SELECT 'x' AS a -- don't $2\n, 'y' AS b # it's $1\n FROM t");
    expect(render('/* schema mark */ SELECT $1', ['s'])).toBe("/* schema mark */ SELECT 's'");
    // A mark inside a text stays a mark of nobody, a dash pair without a space is no comment for MySQL.
    expect(render("SELECT '--' AS c, 5--$1", [2])).toBe("SELECT '--' AS c, 5--2");
  });

  it('a lock that another session holds names the table only where the statement has no other', () => {
    expect(lockedTable(`DELETE FROM "sklep"."zamowienia" WHERE "id" IN ('1', '2')`)).toEqual({
      table: 'zamowienia',
    });
    expect(lockedTable(`UPDATE "zamowienia" SET "a" = NULL WHERE "id" = '1'`)).toEqual({
      table: 'zamowienia',
    });
    // The same table twice is still one.
    expect(
      lockedTable(`DELETE FROM "s"."pozycje" WHERE "id" IN (SELECT "id" FROM "s"."pozycje" p)`),
    ).toEqual({ table: 'pozycje' });
    // It may have waited for any of them: none is named.
    for (const two of [
      `DELETE FROM "s"."pozycje" WHERE "z" IN (SELECT "id" FROM "s"."zamowienia")`,
      `WITH x AS (SELECT 1) DELETE FROM "s"."pozycje"`,
      `SELECT * FROM (SELECT "id" FROM "s"."pozycje") d`,
      `SELECT * FROM "s"."pozycje" p JOIN "s"."zamowienia" z ON z."id" = p."z"`,
    ])
      expect([two, lockedTable(two)]).toEqual([two, {}]);
  });

  it('a right that is missing names only the table of the message of the server', () => {
    const two = 'SELECT * FROM "s"."a" JOIN "s"."b" ON true';
    for (const message of [
      "SELECT command denied to user 'anna'@'localhost' for table 'opinie'",
      "SELECT command denied to user 'anna'@'localhost' for table 'sklep.opinie'",
      "SELECT command denied to user 'anna'@'h' for table `sklep`.`opinie`",
      "SELECT command denied to user 'anna'@'h' for column 'tresc' in table 'opinie'",
    ])
      expect([message, deniedTable(message, two)]).toEqual([
        message,
        { table: 'opinie', command: 'SELECT' },
      ]);
    // Never the login, and nothing that is no plain name: then the statement, which has two tables here.
    expect(deniedTable("SELECT command denied to user 'anna'@'h'", two)).toEqual({
      command: 'SELECT',
    });
    expect(
      deniedTable("DELETE command denied to user 'anna'@'h' for table 'pozycje'", two),
    ).toEqual({
      table: 'pozycje',
      command: 'DELETE',
    });
    expect(deniedTable("for table 'a b'", 'DELETE FROM "s"."c" WHERE "x" = 1')).toEqual({
      table: 'c',
    });
  });

  it('gives a value that is needed in two types a mark for each', () => {
    // The key of the request as a text, and bare beside an integer key: typed once, it is 42883.
    expect(
      onlyUsed('SELECT 1 WHERE $1::text IS NOT NULL AND "id" = $1 AND x = ANY ($2::text[])', [
        7,
        ['5'],
      ]),
    ).toEqual([
      'SELECT 1 WHERE $1::text IS NOT NULL AND "id" = $2 AND x = ANY ($3::text[])',
      [7, 7, ['5']],
    ]);
    // Two casts of one value are two marks; the same cast twice, written either way, is one.
    expect(onlyUsed('SELECT $1::int, $1::text, $1 :: TEXT, $1::int', ['7'])).toEqual([
      'SELECT $1::int, $2::text, $2 :: TEXT, $1::int',
      ['7', '7'],
    ]);
    // Nothing to split: the statement stays as it was.
    const same =
      'SELECT 1 WHERE a = $1 AND b = $1 AND c = ANY ($2::text[]) AND d = ANY ($2::text[])';
    expect(onlyUsed(same, ['k', ['5']])).toEqual([same, ['k', ['5']]]);
  });

  it('reads no mark inside a quoted name or a text: a column may be called "cena$1"', () => {
    // Both values are used, by $1 and $2 outside the quotes: nothing may change.
    const same = `SELECT "cena$3", 'od $4 do $1' FROM t WHERE "a""$5" = $1 AND b = $2`;
    expect(onlyUsed(same, ['k', 'v'])).toEqual([same, ['k', 'v']]);
    // $1 stands only inside quotes, so its value is left out and $2 becomes $1; the quoted parts stay.
    expect(
      onlyUsed(`SELECT "cena$1", 'it''s $1', "x""$1" FROM t WHERE "cena$2" = ANY ($2::text[])`, [
        'key',
        ['5'],
      ]),
    ).toEqual([
      `SELECT "cena$1", 'it''s $1', "x""$1" FROM t WHERE "cena$2" = ANY ($1::text[])`,
      [['5']],
    ]);
  });
});

describe('table ordering', () => {
  const fks = [fk('orders', 'users'), fk('items', 'orders'), fk('users', 'users')];

  it('deletes children first and inserts parents first (ignoring self-references)', () => {
    expect(childrenFirst(['users', 'orders', 'items'], fks)).toEqual(['items', 'orders', 'users']);
    expect(parentsFirst(['items', 'users', 'orders'], fks)).toEqual(['users', 'orders', 'items']);
  });

  it('rejects multi-table cycles for inserts', () => {
    expect(() => parentsFirst(['a', 'b'], [fk('a', 'b'), fk('b', 'a')])).toThrow(/cycle/);
  });
});

describe('csvCell', () => {
  it.each([
    ['plain', 'plain'],
    ['a,b', '"a,b"'],
    ['say "hi"', '"say ""hi"""'],
    ['=1+1', "'=1+1"],
    ['@SUM(A1)', "'@SUM(A1)"],
    [null, ''],
    [42, '42'],
    [{ a: 1 }, '"{""a"":1}"'],
  ])('%j -> %s', (input, expected) => {
    expect(csvCell(input)).toBe(expected);
  });
});

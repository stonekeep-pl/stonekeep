/**
 * One pattern, three languages of patterns: PostgreSQL, ICU (MySQL) and PCRE (MariaDB) have to find her
 * values in the same texts. And a search that ran out of time ends only itself, not the transaction. On
 * PostgreSQL the cheap look before the pattern finds the same rows with it and without it, in texts made
 * out of the pattern and in texts of other people.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type pg from 'pg';
import { sqlOf } from '../../src/engine/dialect.js';
import { MysqlConnector, loadEngineContext, parseConnectorConfig } from '../../src/engine/index.js';
import { mariadb, mysql as plain } from '../../src/engine/mysql-catalog.js';
import {
  herValue,
  holdsHers,
  likeOf,
  patternOf,
  type HerValue,
  same,
} from '../../src/engine/own-values.js';
import { asText } from '../../src/engine/sql.js';
import { VALUES, dice, parse, write } from '../written-forms.js';
import { CONNECTOR_YAML, sql, startHarness, type PgHarness } from './harness.js';
import { mysqlHarness, run, SERVERS } from './mysql-harness.js';

type Kind = Parameters<typeof herValue>[0];
const CASES: readonly { kind: Kind; value: string; yes: string[]; no: string[] }[] = [
  {
    kind: 'mail',
    value: 'Anna.N+sklep@x-y.pl',
    yes: [
      'anna.n+sklep@x-y.pl',
      'Anna Nowak Polna 1 ANNA.N+SKLEP@X-Y.PL 600100200',
      '{"billing":{"email":"anna.n+sklep@x-y.pl"}}',
      'a:1:{s:5:"email";s:19:"anna.n+sklep@x-y.pl";}',
      'Proszę pisać na anna.n+sklep@x-y.pl.',
      'pierwsza linia\nanna.n+sklep@x-y.pl\ntrzecia',
      // As other programs write it: in an address, in HTML, in JSON.
      '/konto?mail=anna.n%2Bsklep%40x-y.pl&x=1',
      'mail%3Danna.n%2bsklep%40x-y.pl',
      '<a>anna.n&#43;sklep&#64;x-y.pl</a>',
      '<a>anna.n&plus;sklep&commat;x-y.pl</a>',
      '<a>anna.n&#0000043;sklep&#0000064;x-y.pl</a>',
      '<a>anna.n&#x2B;sklep&#x0040;x-y.pl</a>',
      '{"e":"anna.n\\u002bsklep\\u0040x-y.pl"}',
    ],
    no: [
      'hanna.n+sklep@x-y.pl',
      'anna.n+sklep@x-y.pl.example',
      'annaxn+sklep@x-y.pl',
      'anna.nnnsklep@x-y.pl',
      'anna.n+sklep@x-y',
    ],
  },
  {
    // `=` of these servers calls them equal.
    kind: 'mail',
    value: 'wąs@x.pl',
    yes: ['wąs@x.pl', 'do WĄS@x.pl'],
    no: ['was@x.pl', 'WAS@X.PL'],
  },
  {
    kind: 'phone',
    value: '+48 600 100 200',
    yes: [
      '600100200',
      'tel. 600-100-200, po 16',
      '0048600100200',
      '(48) 600.100.200',
      '+49 600100200',
      'tel. +48\u00a0600\u2013100\u2013200.',
      'tel=600%20100%20200',
      '600&nbsp;100&#160;200',
      '{"t":"600\\u00a0100\\u00a0200"}',
    ],
    no: ['6001002001', '1600100200', '600100201', '600 100 20'],
  },
  {
    kind: 'number',
    value: '90010112345',
    yes: ['PESEL: 900101-12345'],
    no: ['190010112345', '9001011234'],
  },
  {
    kind: 'text',
    value: 'cus_9F3a1b',
    yes: ['{"id":"cus_9f3a1b"}'],
    no: ['cus_9f3a1bc', 'xcus_9f3a1b'],
  },
];
const texts = CASES.flatMap(({ kind, value, yes, no }) => {
  const one = herValue(kind, value) as HerValue;
  const hers = { pattern: one.pattern, like: [likeOf(kind, value)], each: [one] };
  return [
    ...yes.map((text) => ({ hers, text, fits: true })),
    ...no.map((text) => ({ hers, text, fits: false })),
  ];
});
const wanted = texts.map((t) => [t.text, t.fits]);

describe('PostgreSQL', () => {
  let harness: PgHarness;
  beforeAll(async () => {
    harness = await startHarness();
  }, 60_000);
  afterAll(() => harness.stop());

  it('finds her values in exactly these texts', async () => {
    const url = await harness.newDatabase();
    const found: unknown[] = [];
    for (const { text, hers } of texts) {
      const params: unknown[] = [text];
      const [r] = await sql<{ x: string }>(
        url,
        `SELECT (${sqlOf({}).matches('$1', hers, params)})::text AS x`,
        params,
      );
      found.push([text, r?.x === 'true']);
    }
    expect(found).toEqual(wanted);
  });
});

/** The session of the engine itself, with all its settings. */
class Session extends MysqlConnector {
  inside<T>(fn: (client: pg.Client) => Promise<T>): Promise<T> {
    return this.withClient('test', {} as never, fn);
  }
}

describe.skipIf(SERVERS.length === 0).each(SERVERS)('$name', (server) => {
  const harness = mysqlHarness(server);
  const mysql = server.name === 'mariadb' ? mariadb : plain;
  afterAll(() => harness.stop());
  const session = (url: string): Session =>
    new Session({
      config: parseConnectorConfig(
        'version: 1\nconnector: mysql\nsubject: { table: klienci, key: id }\n',
      ).config,
      url,
      pii: { ...loadEngineContext(CONNECTOR_YAML).pii, datamap: undefined },
    });

  it.each([
    ['text of today', 'longtext CHARACTER SET utf8mb4'],
    ['an old column of three bytes', 'longtext CHARACTER SET utf8mb3'],
    [
      'a collation that ignores accents',
      'varchar(190) CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci',
    ],
    ['a column of one language', 'varchar(190) CHARACTER SET latin2'],
  ])('finds her values in exactly these texts: %s', async (_, type) => {
    const p = await harness.place();
    await run(p.admin, `CREATE TABLE t (id int PRIMARY KEY, v ${type})`);
    // The long dash is not among the signs of latin2, so such a text cannot be in that column.
    const here = texts.filter(({ text }) => !type.includes('latin2') || !text.includes('\u2013'));
    expect(texts.length - here.length).toBe(type.includes('latin2') ? 1 : 0);
    for (const [i, { text }] of here.entries())
      await run(p.admin, 'INSERT INTO t VALUES (?, ?)', [i, text]);
    const found = await session(p.url).inside(async (client) => {
      const out: unknown[] = [];
      for (const [i, { text, hers }] of here.entries()) {
        const params: unknown[] = [i];
        const r = await client.query<{ x: string }>(
          `SELECT ${mysql.yesNo(mysql.matches('"v"', hers, params))} AS x FROM t WHERE id = $1`,
          params,
        );
        out.push([text, r.rows[0]?.x === 'true']);
      }
      return out;
    });
    expect(found).toEqual(here.map((t) => [t.text, t.fits]));
  });

  // Up to 10,000 signs MySQL compares the pattern, above that the bare value; one value alone in a pattern
  // works to about 20,000. Behind 3,000,000 signs each text is a row of 3 MB that goes through all the
  // REPLACE of the bare value: its texts go in four parts, so that the time of one part leaves room on a busy
  // machine (one case of all of them took 42 to 47 s alone).
  it.each([
    ...[2001, 9_800, 10_100, 60_000].map((length) => [length, 1, 1] as const),
    ...[1, 2, 3, 4].map((part) => [3_000_000, part, 4] as const),
  ])(
    'finds every one of them behind %i signs of other text too, texts %i of %i',
    async (length, part, parts) => {
      const p = await harness.place();
      const there = texts.filter((t) => t.fits).filter((_, i) => i % parts === part - 1);
      expect(there.length).toBeGreaterThan(0);
      await run(p.admin, 'CREATE TABLE t (id int PRIMARY KEY, v longtext)');
      for (const [i, { text }] of there.entries())
        await run(p.admin, "INSERT INTO t VALUES (?, CONCAT(REPEAT('6 ab@ ', ?), ?))", [
          i,
          Math.ceil(length / 6),
          text,
        ]);
      const found = await session(p.url).inside(async (client) => {
        const out: string[] = [];
        for (const [i, { text, hers }] of there.entries()) {
          const params: unknown[] = [i];
          const r = await client.query(
            `SELECT 1 AS x FROM t WHERE id = $1 AND ${mysql.matches('"v"', hers, params)}`,
            params,
          );
          if (r.rows.length === 1) out.push(text);
        }
        return out;
      });
      expect(found).toEqual(there.map((t) => t.text));
    },
    60_000,
  );

  it('a phone and the number of its desk are written as PostgreSQL writes them', async () => {
    // Two desks are two people: Bartek at 15 is not Anna at 12, and a phone without a desk is neither.
    const phones = [
      '600 700 800',
      '+48 600 700 800',
      '0048 600-700-800',
      '600700800 wew. 12',
      '600-700-800 ext 12',
      '600 700 800 w. 012',
      '600 700 800 x12',
      '600700800#15',
      'Tel: (48) 600.700.800, WEW. 12',
      '22 100 20 30 wew 7',
      'tel. 600 700 800 w 5 minut',
      '600 700 800 wew. 1234567',
      '12 345 wew. 9',
      '48600700800x',
      'brak',
    ];
    const pg = await startHarness();
    const wanted: unknown[] = [];
    try {
      const url = await pg.newDatabase();
      for (const v of phones) {
        const [r] = await sql<{ s: string | null }>(url, `SELECT ${same('phone', '$1')} AS s`, [v]);
        wanted.push([v, r?.s ?? null]);
      }
    } finally {
      await pg.stop();
    }
    const p = await harness.place();
    const found = await session(p.url).inside(async (client) => {
      const out: unknown[] = [];
      for (const v of phones) {
        const r = await client.query<{ s: string | null }>(
          `SELECT ${same('phone', '$1', mysql)} AS s`,
          [v],
        );
        out.push([v, r.rows[0]?.s ?? null]);
      }
      return out;
    });
    expect(found).toEqual(wanted);
    // Not one phone of the list is the same as another one with another desk.
    expect(new Set(wanted.map((w) => (w as [string, string])[1])).size).toBeGreaterThan(5);
  }, 120_000);

  it('a set of signs is taken off both ends, and different values are counted, as PostgreSQL does', async () => {
    // her-keys.ts `numbering`: ' 0-.?xX' around a value is a placeholder; what stays is counted once each.
    const signs = ' 0-.?xX';
    const texts = [
      ...['0', '000', ' - ', '?', 'x', 'X0x', '0.0', '', ' 12 ', '012', '120', 'x12x', '-1-'],
      ...['A', 'a', 'ą', 'Ą', 'a ', 'ß', 'ss', 'x\\y', "o'k", '[0]', '^0', '1-2'],
    ];
    const pg = await startHarness();
    const wanted: unknown[] = [];
    let wantedCount: unknown;
    try {
      const url = await pg.newDatabase();
      for (const v of texts) {
        const [r] = await sql<{ s: string }>(
          url,
          `SELECT ${sqlOf({}).trimSet('$1::text', signs)} AS s`,
          [v],
        );
        wanted.push([v, r?.s]);
      }
      const [n] = await sql<{ d: number }>(
        url,
        `SELECT ${sqlOf({}).toInt(`count(DISTINCT ${sqlOf({}).trim('x')})`)} AS d FROM unnest($1::text[]) x`,
        [texts],
      );
      wantedCount = Number(n?.d);
    } finally {
      await pg.stop();
    }
    const p = await harness.place();
    await run(p.admin, 'CREATE TABLE t (id int PRIMARY KEY, v varchar(20))');
    for (const [i, v] of texts.entries()) await run(p.admin, 'INSERT INTO t VALUES (?, ?)', [i, v]);
    const { found, count } = await session(p.url).inside(async (client) => {
      const out: unknown[] = [];
      for (const v of texts) {
        const r = await client.query<{ s: string }>(
          `SELECT ${mysql.trimSet(mysql.asText('$1'), signs)} AS s`,
          [v],
        );
        out.push([v, r.rows[0]?.s]);
      }
      const n = await client.query<{ d: number }>(
        `SELECT ${mysql.toInt(`count(DISTINCT ${mysql.trim(mysql.asText('"v"'))})`)} AS d FROM t`,
      );
      // A, a, ą, Ą, ß and ss are six values, never one.
      const six = await client.query<{ d: number }>(
        `SELECT ${mysql.toInt(`count(DISTINCT ${mysql.trim(mysql.asText('"v"'))})`)} AS d FROM t WHERE "v" IN ('A', 'a', 'ą', 'Ą', 'ß', 'ss')`,
      );
      expect(Number(six.rows[0]?.d)).toBe(6);
      return { found: out, count: Number(n.rows[0]?.d) };
    });
    expect(found).toEqual(wanted);
    // Trimmed first, as numbering does: 'a' and 'a ' are one value on every server. Untrimmed, utf8mb4_bin
    // (PAD SPACE) would call them one here and PostgreSQL two.
    expect(count).toBe(wantedCount);
  }, 120_000);

  it('a text with nothing but one number is told as PostgreSQL tells it', async () => {
    // `+12345`, `012345` and `12345.0` are numbers; one value of another form takes the column out of the search.
    const texts = [
      ...['12345', '+12345', '0012345', '12345.0', '12345,5', ' 12345 ', '12345.', '.5', ''],
      ...['+', '++1', '-12345', '1 2', '12a', 'nie wiem', '12345\n', '\t7\t', '1.2.3', '١٢٣'],
    ];
    const pg = await startHarness();
    const wanted: unknown[] = [];
    try {
      const url = await pg.newDatabase();
      for (const v of texts) {
        const [r] = await sql<{ s: boolean }>(
          url,
          `SELECT ${sqlOf({}).notOnlyDigits('$1::text')} AS s`,
          [v],
        );
        wanted.push([v, r?.s]);
      }
    } finally {
      await pg.stop();
    }
    const p = await harness.place();
    const found = await session(p.url).inside(async (client) => {
      const out: unknown[] = [];
      for (const v of texts) {
        const r = await client.query<{ s: number | string }>(
          `SELECT ${mysql.notOnlyDigits('$1')} AS s`,
          [v],
        );
        out.push([v, Number(r.rows[0]?.s) === 1]);
      }
      return out;
    });
    expect(found).toEqual(wanted);
    expect(wanted.filter((w) => !(w as [string, boolean])[1])).toHaveLength(12);
  }, 120_000);

  it('a letter that only folds onto hers is another letter', async () => {
    const p = await harness.place();
    await run(
      p.admin,
      "CREATE TABLE t (id int PRIMARY KEY, v longtext); INSERT INTO t VALUES (1, 'ba\u017fia@x.pl'), (2, 'BASIA@x.pl');",
    );
    const one = herValue('mail', 'basia@x.pl') as HerValue;
    const hers = { pattern: one.pattern, like: [likeOf('mail', 'basia@x.pl')], each: [one] };
    const params: unknown[] = [];
    const r = await session(p.url).inside((client) =>
      client.query(`SELECT id FROM t WHERE ${mysql.matches('"v"', hers, params)}`, params),
    );
    expect(r.rows).toEqual([{ id: '2' }]);
  });

  it('a search that ran out of time is "not known", and the transaction goes on', async () => {
    const p = await harness.place();
    await run(
      p.admin,
      `CREATE TABLE t (id int PRIMARY KEY, v longtext); INSERT INTO t VALUES (1, REPEAT('a', 200000)), (2, REPEAT('b', 200000)), (3, REPEAT('c', 200000));`,
    );
    const slow =
      'SELECT count(*) AS n FROM t a JOIN t b JOIN t c JOIN t d JOIN t e JOIN t f JOIN t g WHERE SHA2(CONCAT(a.v, b.v, c.v, d.v, e.v, f.v, g.v), 512) = 1';
    const seen = await session(p.url).inside(async (client) => {
      await client.query('START TRANSACTION');
      await client.query("UPDATE t SET v = 'mine' WHERE id = 3");
      const began = Date.now();
      const result = await mysql.other?.withinTime(client, 150, 60_000, () => client.query(slow));
      const took = Date.now() - began;
      // Not lost: the next statement runs, sees the row and can be rolled back.
      const still = (await client.query("SELECT id FROM t WHERE v = 'mine'")).rows.length;
      const after = await mysql.other?.withinTime(client, 5000, 60_000, () =>
        client.query('SELECT 1 AS x'),
      );
      await client.query('ROLLBACK');
      return { result, quick: took < 5000, still, after: after?.rows };
    });
    expect(seen).toEqual({ result: undefined, quick: true, still: 1, after: [{ x: '1' }] });
    expect(await run(p.admin, "SELECT id FROM t WHERE v = 'mine'")).toEqual([]);
  });

  it('a pattern that reached a limit of the server is "not known", never "no"', async () => {
    const p = await harness.place();
    await run(
      p.admin,
      "CREATE TABLE t (id int PRIMARY KEY, v longtext); INSERT INTO t VALUES (1, REPEAT('a', 60000));",
    );
    const answer = await session(p.url).inside(async (client) =>
      mysql.other?.withinTime(client, 5000, 60_000, () =>
        client.query('SELECT (v REGEXP $1) AS x FROM t', ['(a|aa)+[bc]']),
      ),
    );
    expect(answer).toBeUndefined();
  });

  it('the mark of the tables tells every change, and nothing else changes it', async () => {
    const p = await harness.place();
    await run(
      p.admin,
      'CREATE TABLE a (id int PRIMARY KEY); CREATE TABLE b (id int PRIMARY KEY, a_id int, v text); INSERT INTO a VALUES (1);',
    );
    class Marked extends Session {
      mark(): Promise<string> {
        return this.inside((client) => this.schemaMark(client));
      }
    }
    const { config } = parseConnectorConfig(
      'version: 1\nconnector: mysql\nsubject: { table: klienci, key: id }\n',
    );
    const it_ = new Marked({
      config,
      url: p.url,
      pii: { ...loadEngineContext(CONNECTOR_YAML).pii, datamap: undefined },
    });
    const marks = [await it_.mark()];
    await run(
      p.admin,
      "INSERT INTO a VALUES (2); INSERT INTO b VALUES (1, 1, 'x'); ANALYZE TABLE a, b;",
    );
    expect(await it_.mark()).toBe(marks[0]);
    // The server keeps the time of a table in whole seconds.
    await new Promise((ok) => setTimeout(ok, 1100));
    for (const change of [
      'ALTER TABLE b ADD c int DEFAULT 1',
      'ALTER TABLE b MODIFY c bigint DEFAULT 1',
      'ALTER TABLE b MODIFY c bigint NOT NULL DEFAULT 1',
      'ALTER TABLE b ADD FOREIGN KEY (a_id) REFERENCES a (id)',
      'CREATE TRIGGER t BEFORE DELETE ON b FOR EACH ROW SET @x = 1',
      'CREATE TABLE d (id int)',
      'DROP TABLE d',
      'DROP TABLE b; CREATE TABLE b (id int PRIMARY KEY, a_id int, v text)',
    ]) {
      await run(p.admin, change);
      marks.push(await it_.mark());
    }
    // `DROP TABLE d` brings back the mark from before `CREATE TABLE d`, as it should.
    expect(marks.map((m) => marks.indexOf(m))).toEqual([0, 1, 2, 3, 4, 5, 6, 5, 8]);
  });
});

describe('PostgreSQL: the cheap look before the pattern', () => {
  let harness: PgHarness;
  let url: string;
  beforeAll(async () => {
    harness = await startHarness();
    url = await harness.newDatabase();
  }, 60_000);
  afterAll(async () => {
    await harness.stop();
  });

  it('finds every row the pattern alone finds, value by value and all values at once', async () => {
    const roll = dice(7);
    const texts = VALUES.flatMap(([kind, value], of) => {
      const forms = parse(patternOf(kind, value) ?? '');
      return Array.from({ length: 400 }, () => ({ of, t: write(forms, roll) }));
    });
    await sql(url, 'CREATE TABLE wpisy (id int PRIMARY KEY, czyje int, tresc text)');
    await sql(
      url,
      'INSERT INTO wpisy SELECT x.n, x.o, x.t FROM unnest($1::int[], $2::text[]) WITH ORDINALITY x (o, t, n)',
      [texts.map((x) => x.of), texts.map((x) => x.t)],
    );
    const rows = (where: string, params: unknown[]): Promise<{ id: number; czyje: number }[]> =>
      sql(url, `SELECT id, czyje FROM wpisy WHERE ${where} ORDER BY id`, params);
    const alone = `lower(${asText('tresc')}) ~ $1::text`;
    const all = { pattern: '', like: [] as string[], each: [] };
    for (const [of, [kind, value]] of VALUES.entries()) {
      const hers = { pattern: patternOf(kind, value) ?? '', like: [likeOf(kind, value)], each: [] };
      const found = await rows(alone, [hers.pattern]);
      expect([value, found.filter((x) => x.czyje === of).length > 200]).toEqual([value, true]);
      const params: unknown[] = [];
      const where = holdsHers(hers, params)('tresc');
      expect([value, await rows(where, params)]).toEqual([value, found]);
      all.pattern += `${all.pattern === '' ? '' : '|'}${hers.pattern}`;
      all.like.push(...hers.like);
    }
    const params: unknown[] = [];
    const where = holdsHers(all, params)('tresc');
    expect(await rows(where, params)).toEqual(await rows(alone, [all.pattern]));
  }, 120_000);

  it('in every locale of the server, whatever letters the text and her own row are written in', async () => {
    const there = await sql<{ n: string }>(
      url,
      `SELECT DISTINCT collname::text AS n FROM pg_collation WHERE collencoding IN (-1, pg_char_to_encoding(getdatabaseencoding())) AND collname IN ('C', 'pl-x-icu', 'tr-x-icu', 'de-x-icu', 'el-x-icu', 'en-x-icu', 'pl_PL', 'tr_TR', 'pg_c_utf8', 'pg_unicode_fast')`,
    );
    expect(there.map((x) => x.n)).toContain('C');
    const written = [
      'İLKER.Işık@example.com.tr',
      'ilker@example.com.tr',
      'ILKER@example.com.tr',
      'Jörg.Straße@example.de',
      'STRAẞE@example.de',
      'ΟΔΟΣ@example.gr',
      'Żaneta.ŁĄCKA@przykład.pl',
    ];
    for (const { n } of there)
      for (const value of written) {
        const hers = { pattern: patternOf('mail', value) ?? '', like: [likeOf('mail', value)] };
        const params: unknown[] = [];
        const where = holdsHers(hers, params)('t').replaceAll('"default"', `"${n}"`);
        params.push(value);
        const [r] = await sql<Record<'as' | 'lowered' | 'json', boolean>>(
          url,
          `SELECT bool_and(${where}) FILTER (WHERE k = 1) AS as, bool_and(${where}) FILTER (WHERE k = 2) AS lowered,
                  bool_and(${where}) FILTER (WHERE k = 3) AS json
             FROM (SELECT 1, $3::text UNION ALL SELECT 2, lower($3::text COLLATE "${n}")
                   UNION ALL SELECT 3, json_build_object('e', $3::text)::text) x (k, t)`,
          params,
        );
        expect([n, value, r]).toEqual([n, value, { as: true, lowered: true, json: true }]);
      }
  });
});

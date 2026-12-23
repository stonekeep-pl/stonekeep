/**
 * The server itself on the cheap look before the pattern: it finds the same rows with it and without it, in
 * texts made out of the pattern and in texts of other people.
 */
import { afterAll, beforeAll, expect, it } from 'vitest';
import { holdsHers, likeOf, patternOf } from '../../src/engine/own-values.js';
import { asText } from '../../src/engine/sql.js';
import { VALUES, dice, parse, write } from '../written-forms.js';
import { sql, startHarness, type PgHarness } from './harness.js';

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
  const all = { pattern: '', like: [] as string[] };
  for (const [of, [kind, value]] of VALUES.entries()) {
    const hers = { pattern: patternOf(kind, value) ?? '', like: [likeOf(kind, value)] };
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

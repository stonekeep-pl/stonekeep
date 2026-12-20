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

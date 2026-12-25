/**
 * How much work the reading of undeclared links takes as a database grows. Counted, not timed: every
 * comparison of two names goes through `String.prototype.replace`, so the number of its calls is the work.
 * Twice the tables may cost a little more than twice the work, never four times.
 */
import type pg from 'pg';
import { describe, expect, it } from 'vitest';
import type { Catalog } from '../src/engine/catalog.js';
import { parseConnectorConfig } from '../src/engine/config.js';
import { impliedKeys } from '../src/engine/links.js';
import { nobodyBelow, nowhere } from '../src/engine/places.js';

/** A shop of `n` tables without a foreign key: each has a key, a customer and a pointer to a neighbour. */
function shop(n: number): Catalog {
  const column = (name: string, type = 'int8') => ({
    name,
    dataType: type,
    udtName: type,
    nullable: true,
    maxLength: null,
    identity: null,
    generated: false,
  });
  const tables = new Map(
    [...Array(n).keys()].map((i) => [
      `rzecz${i}`,
      {
        name: `rzecz${i}`,
        primaryKey: ['id'],
        columns: [
          column('id'),
          column('klient_id'),
          column(`rzecz${(i + 1) % n}_id`),
          column('opis', 'text'),
        ],
      },
    ]),
  );
  tables.set('klienci', {
    name: 'klienci',
    primaryKey: ['id'],
    columns: [column('id'), column('email', 'text')],
  });
  return { schema: 'public', foreignKeys: [], tables };
}

const { config } = parseConnectorConfig(
  'version: 1\nconnector: postgres\nsubject: { table: klienci, key: id }\n',
);

/** The calls of `replace` while `work` runs. Only counted: a list of them would not fit in memory. */
async function counted(work: () => unknown): Promise<number> {
  const real = Object.getOwnPropertyDescriptor(String.prototype, 'replace');
  if (real === undefined) throw new Error('no String.prototype.replace');
  const replace = real.value as (this: string, ...args: unknown[]) => string;
  let calls = 0;
  Object.defineProperty(String.prototype, 'replace', {
    ...real,
    value(this: string, ...args: unknown[]): string {
      calls += 1;
      return replace.apply(this, args);
    },
  });
  try {
    await work();
  } finally {
    Object.defineProperty(String.prototype, 'replace', real);
  }
  return calls;
}

describe('the work grows with the database, not with its square', () => {
  it('reading the links that names imply', async () => {
    const small = await counted(() => impliedKeys(shop(40), config));
    const twice = await counted(() => impliedKeys(shop(80), config));
    // The test measures something: every table has one such link.
    expect(impliedKeys(shop(40), config)).toHaveLength(40);
    expect(twice / small).toBeLessThan(2.5);
  });

  it('looking for rows of nobody below hers reads the links once, not for every table', async () => {
    // No row of hers is known, so nothing is read from the database: only the names are compared.
    const none = {
      query: () => Promise.reject(new Error('no row of hers, nothing to read')),
    } as unknown as pg.Client;
    const below = (n: number): Promise<number> =>
      counted(() => nobodyBelow(none, shop(n), config, '1', [], new Map(), nowhere(), undefined));
    const [small, twice] = [await below(40), await below(80)];
    expect(twice / small).toBeLessThan(2.5);
  });
});

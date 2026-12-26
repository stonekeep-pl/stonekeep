/** A raw query that names its table: the fields it returns are fields of that table, not of every table. */
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { analysePaths, resolveConfig, type DataMap } from '../src/index.js';

let root: string;
beforeEach(() => (root = mkdtempSync(join(tmpdir(), 'stonekeep-query-'))));
afterEach(() => rmSync(root, { recursive: true, force: true }));

const MAP: DataMap = {
  version: 1,
  fields: ['klienci.email', 'klienci.imie', 'newsletter.email', 'newsletter.imie'].map((id) => {
    const [entity = '', field = ''] = id.split('.');
    return {
      id,
      entity,
      field,
      category: field === 'email' ? 'contact' : 'identity',
      confidence: 0.9,
      rule: 'test',
      source: 'sql',
      location: { file: 'migrations/1.sql', line: 1 },
    };
  }),
};
const code = (query: string): string => `import pg from "pg";
const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
export async function wyslijZyczenia() {
  const r = await pool.query(${query});
  for (const k of r.rows as { email: string; imie: string }[]) {
    await fetch("https://api.sendgrid.com/v3/mail/send", {
      method: "POST",
      body: JSON.stringify({ to: k.email, subject: \`Wszystkiego najlepszego, \${k.imie}!\` }),
    });
  }
}
`;
async function sources(query: string) {
  writeFileSync(join(root, 'urodziny.ts'), code(query));
  const { ruleSet } = resolveConfig(root, {});
  const r = await analysePaths({
    root,
    config: { organization: 'agencja', project: 'sklep' },
    map: MAP,
    ruleSet,
    first: ['urodziny.ts'],
    always: ['urodziny.ts'],
    askIn: ['urodziny.ts'],
  });
  return r.findings.map((f) => f.source);
}

it('SELECT ... FROM klienci: only the fields of klienci', async () => {
  const found = await sources(
    `"SELECT email, imie FROM klienci WHERE to_char(ur,'MM-DD') = '01-01'"`,
  );
  expect(found.map((s) => s.fieldIds).sort()).toEqual([['klienci.email'], ['klienci.imie']]);
});

it('a query that does not name one table leaves the table open', async () => {
  for (const query of [
    'process.env.ZAPYTANIE ?? ""',
    '"SELECT email, imie FROM klienci, newsletter"',
    '"SELECT email, imie FROM klienci AS k, newsletter AS n WHERE k.id = n.id"',
    `'SELECT email, imie FROM klienci UNION SELECT email, imie FROM "newsletter"'`,
    // A view, or a table that the map does not hold: nobody may be left out for that.
    '"SELECT email, imie FROM widok_osob"',
    '"UPDATE klienci SET imie = imie RETURNING email, imie"',
  ])
    expect((await sources(query)).map((s) => s.fieldIds)).toEqual([[], []]);
});

// These six stood in the list above until the columns of a SELECT were read (see flows-paths-sql-rows): the
// reader of then knew a query only by its one table, so every join was "open". A column that names its
// table (`k.email`) says where it comes from, and a table inside WHERE or a FROM inside a function gives no
// column, so the answer is the table and not a guess over every table with such a field.
it('a column that names its table is a field of that table, also in a join', async () => {
  for (const query of [
    '"SELECT k.email, n.imie FROM klienci k JOIN newsletter n ON n.email = k.email"',
    '"SELECT k.email, n.imie FROM klienci k, newsletter n"',
    `'SELECT k.email, n.imie FROM klienci k JOIN "newsletter" n ON n.email = k.email'`,
  ])
    expect((await sources(query)).map((s) => s.fieldIds).sort()).toEqual([
      ['klienci.email'],
      ['newsletter.imie'],
    ]);
  for (const query of [
    '"SELECT email, imie FROM klienci WHERE id IN (SELECT id FROM newsletter)"',
    '"SELECT email, imie, EXTRACT(YEAR FROM ur) FROM klienci"',
  ])
    expect((await sources(query)).map((s) => s.fieldIds).sort()).toEqual([
      ['klienci.email'],
      ['klienci.imie'],
    ]);
});

it('an alias, an order by two columns and a schema change nothing', async () => {
  for (const query of [
    '"SELECT k.email, k.imie FROM klienci k WHERE k.id > 5 ORDER BY k.email, k.imie LIMIT 5"',
    '"SELECT email, imie FROM public.klienci"',
  ])
    expect((await sources(query)).map((f) => f.fieldIds).sort()).toEqual([
      ['klienci.email'],
      ['klienci.imie'],
    ]);
});

it('the same through the answer written in place and through an index', async () => {
  writeFileSync(
    join(root, 'urodziny.ts'),
    code('"x"').replace(
      /const r = .*\n.*for \(const k of r\.rows as/,
      'for (const k of (await pool.query("select email, imie from newsletter")).rows as',
    ),
  );
  const { ruleSet } = resolveConfig(root, {});
  const r = await analysePaths({
    root,
    config: { organization: 'agencja', project: 'sklep' },
    map: MAP,
    ruleSet,
  });
  expect(r.findings.map((f) => f.source.fieldIds).sort()).toEqual([
    ['newsletter.email'],
    ['newsletter.imie'],
  ]);
});

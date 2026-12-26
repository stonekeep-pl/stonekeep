/**
 * Rows of a SELECT written in the code. The text of the query says which columns of which table come back,
 * so they are followed through `rows`, `rows[0]`, `map` and destructuring, with no word from the caller.
 * A query that cannot be read is said to be unread, and a field read from its answer is a question.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { analysePaths, resolveConfig, type DataMap } from '../src/index.js';

let root: string;
beforeEach(() => (root = mkdtempSync(join(tmpdir(), 'stonekeep-sql-rows-'))));
afterEach(() => rmSync(root, { recursive: true, force: true }));

const MAP: DataMap = {
  version: 1,
  fields: [
    'klienci.imie',
    'klienci.telefon',
    'klienci.adres',
    'klienci.email',
    'klienci.pesel',
    'newsletter.email',
  ].map((id) => {
    const [entity = '', field = ''] = id.split('.');
    return {
      id,
      entity,
      field,
      category: field === 'pesel' ? 'government_id' : 'contact',
      confidence: 0.9,
      rule: 'test',
      source: 'sql',
      location: { file: 'db/1.sql', line: 1 },
    };
  }),
};

/** No `askIn`: this is what `flows` reads, where a value that nobody knows stays without a word. */
async function read(files: Record<string, string>) {
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, name)), { recursive: true });
    writeFileSync(join(root, name), text);
  }
  const { ruleSet } = resolveConfig(root, {});
  const r = await analysePaths({ root, config: {}, map: MAP, ruleSet });
  return {
    ways: r.findings
      .map(
        (f) =>
          `${f.source.fieldIds.length ? f.source.fieldIds.join('|') : `${f.source.entity}.${f.source.field}`} -> ${f.sink.recipient.name} [${f.certainty}]`,
      )
      .sort(),
    gaps: r.coverage.gaps.map((g) => g.code),
  };
}

const PG = `import { Pool } from 'pg';
const pool = new Pool({ connectionString: process.env.DATABASE_URL });
const send = (dane: unknown) =>
  fetch('https://api.kurier.example/v1/przesylki', { method: 'POST', body: JSON.stringify(dane) });
`;

describe('the rows of a SELECT that is written in the code', () => {
  it('columns go through { rows }, rows[0] and the fields of the row', async () => {
    const { ways, gaps } = await read({
      'a.ts': `${PG}export async function nadaj(id: number) {
  const { rows } = await pool.query('SELECT imie, telefon, adres FROM klienci WHERE id = $1', [id]);
  const k = rows[0];
  await send({ odbiorca: k.imie, tel: k.telefon, adres: k.adres });
}
`,
    });
    expect(ways).toEqual([
      'klienci.adres -> api.kurier.example [followed]',
      'klienci.imie -> api.kurier.example [followed]',
      'klienci.telefon -> api.kurier.example [followed]',
    ]);
    expect(gaps).toEqual([]);
  });

  it('a column of another table of that name is not meant', async () => {
    const { ways } = await read({
      'a.ts': `${PG}export async function eksport() {
  const { rows } = await pool.query('SELECT email FROM klienci');
  for (const r of rows) await send({ e: r.email });
}
`,
    });
    expect(ways).toEqual(['klienci.email -> api.kurier.example [followed]']);
  });

  it('SELECT *: a field, and the whole row with every column the map knows', async () => {
    const one = await read({
      'a.ts': `${PG}export async function nadaj(id: number) {
  const wynik = await pool.query('SELECT * FROM klienci WHERE id = $1', [id]);
  await send({ tel: wynik.rows[0].telefon });
}
`,
    });
    expect(one.ways).toEqual(['klienci.telefon -> api.kurier.example [followed]']);
    const whole = await read({
      'a.ts': `${PG}export async function nadaj(id: number) {
  const { rows } = await pool.query('SELECT * FROM klienci WHERE id = $1', [id]);
  await send(rows[0]);
}
`,
    });
    expect(whole.ways.map((w) => w.split(' ')[0])).toEqual([
      'klienci.adres',
      'klienci.email',
      'klienci.imie',
      'klienci.pesel',
      'klienci.telefon',
    ]);
  });

  it('an alias, a join and a template string; a column that was not chosen does not leave', async () => {
    const { ways, gaps } = await read({
      'a.ts': `${PG}export async function nadaj(id: number) {
  const { rows } = await pool.query(\`
    SELECT k.telefon AS tel, k.adres, k.pesel, z.kwota
      FROM zamowienia z JOIN klienci k ON k.id = z.klient_id
     WHERE z.id = \${id}\`);
  for (const { tel, adres } of rows) await send({ tel, adres });
}
`,
    });
    expect(ways).toEqual([
      'klienci.adres -> api.kurier.example [followed]',
      'klienci.telefon -> api.kurier.example [followed]',
    ]);
    expect(gaps).toEqual([]);
  });

  it('rows.map, the pair of mysql2, and a function of the project around the query', async () => {
    const mapped = await read({
      'a.ts': `${PG}export async function eksport() {
  const { rows } = await pool.query('SELECT email, telefon FROM klienci');
  await send(rows.map((r) => ({ e: r.email })));
}
`,
    });
    expect(mapped.ways).toEqual(['klienci.email -> api.kurier.example [followed]']);
    const pair = await read({
      'a.ts': `import mysql from 'mysql2/promise';
const db = mysql.createPool(process.env.DB ?? '');
export async function eksport() {
  const [rows] = await db.query('SELECT email, pesel FROM klienci');
  await fetch('https://api.kurier.example/import', { method: 'POST', body: JSON.stringify(rows) });
}
`,
    });
    expect(pair.ways.map((w) => w.split(' ')[0])).toEqual(['klienci.email', 'klienci.pesel']);
    const wrapped = await read({
      'db.ts': `import { Pool } from 'pg';
export const pool = new Pool();
export const query = (text: string, params?: unknown[]) => pool.query(text, params);
`,
      'a.ts': `import { query } from './db';
export async function eksport() {
  const { rows } = await query('SELECT email, telefon FROM klienci WHERE id = $1', [1]);
  await fetch('https://api.kurier.example/import', { method: 'POST', body: JSON.stringify({ e: rows[0].email }) });
}
`,
    });
    expect(wrapped.ways).toEqual(['klienci.email -> api.kurier.example [followed]']);
  });

  it('columns that say nothing of a person give nothing', async () => {
    const { ways, gaps } = await read({
      'a.ts': `${PG}export async function stany() {
  const { rows } = await pool.query('SELECT sku, COUNT(*) AS ile FROM zamowienia_pozycje GROUP BY sku');
  await send(rows);
}
`,
    });
    expect(ways).toEqual([]);
    expect(gaps).toEqual([]);
  });
});

describe('a query that cannot be read', () => {
  it('is said to be unread, and nothing is claimed about its rows', async () => {
    const { ways, gaps } = await read({
      'a.ts': `${PG}export async function eksport(sql: string) {
  const { rows } = await pool.query(sql);
  await send(rows);
}
`,
    });
    expect(ways).toEqual([]);
    expect(gaps).toEqual(['raw_query']);
  });

  it('a field read from its answer by a name that speaks is a question, without a guessed table', async () => {
    const { ways, gaps } = await read({
      'a.ts': `${PG}export async function eksport(sql: string) {
  const { rows } = await pool.query(sql);
  await send({ p: rows[0].pesel });
}
`,
    });
    expect(ways).toEqual(['wynik zapytania.pesel -> api.kurier.example [uncertain]']);
    expect(gaps).toEqual(['raw_query']);
  });

  it('a SELECT from a query in brackets is unread as well', async () => {
    const { gaps } = await read({
      'a.ts': `${PG}export async function eksport() {
  const { rows } = await pool.query('SELECT x.email FROM (SELECT email FROM klienci) x');
  await send(rows);
}
`,
    });
    expect(gaps).toEqual(['raw_query']);
  });
});

describe('the same in PHP', () => {
  it.each([
    [
      '$wpdb->get_row with prepare and the prefix of the shop',
      `function zglos($id) {
  global $wpdb;
  $k = $wpdb->get_row($wpdb->prepare("SELECT email, telefon FROM {$wpdb->prefix}klienci WHERE id = %d", $id));
  wp_remote_post('https://api.kurier.example/k', ['body' => ['t' => $k->telefon]]);
}`,
    ],
    [
      'PDO: prepare, execute, fetch',
      `function zglos(PDO $pdo, $id) {
  $stmt = $pdo->prepare('SELECT imie, telefon FROM klienci WHERE id = ?');
  $stmt->execute([$id]);
  $k = $stmt->fetch(PDO::FETCH_ASSOC);
  wp_remote_post('https://api.kurier.example/k', ['body' => ['t' => $k['telefon']]]);
}`,
    ],
    [
      'Db of PrestaShop with the prefix as a constant',
      `function zglos() {
  $rows = Db::getInstance()->executeS('SELECT telefon FROM ' . _DB_PREFIX_ . 'klienci WHERE active = 1');
  foreach ($rows as $r) { wp_remote_post('https://api.kurier.example/k', ['body' => ['t' => $r['telefon']]]); }
}`,
    ],
  ])('%s', async (_name, code) => {
    const { ways, gaps } = await read({ 'a.php': `<?php\n${code}\n` });
    expect(ways).toEqual(['klienci.telefon -> api.kurier.example [followed]']);
    expect(gaps).toEqual([]);
  });

  it('a count gives nothing, and a query in a variable is said to be unread', async () => {
    const count = await read({
      'a.php': `<?php
function ile() {
  global $wpdb;
  error_log('klientow ' . $wpdb->get_var("SELECT COUNT(*) FROM {$wpdb->prefix}klienci"));
}
`,
    });
    expect(count).toEqual({ ways: [], gaps: [] });
    const unread = await read({
      'a.php': `<?php
function zglos($sql) {
  global $wpdb;
  $k = $wpdb->get_row($sql);
  wp_remote_post('https://api.kurier.example/k', ['body' => ['e' => $k->email]]);
}
`,
    });
    expect(unread.gaps).toEqual(['raw_query']);
    expect(unread.ways).toEqual(['wynik zapytania.email -> api.kurier.example [uncertain]']);
  });
});

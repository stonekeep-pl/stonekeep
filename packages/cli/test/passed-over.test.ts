// What a scan passes over is named, and a settled column comes back when its type lets in more.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { ReleaseReport } from '@stonekeep/connectors';
import type { ChangeReview } from '@stonekeep/core';
import { main } from '../src/index.js';

let dir: string;
beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), 'stonekeep-passed-'));
});
afterAll(() => rmSync(dir, { recursive: true, force: true, maxRetries: 3 }));
const write = (file: string, text: string) => writeFileSync(join(dir, file), text);
async function run(...args: string[]) {
  let out = '';
  let err = '';
  const io = {
    stdout: (t: string) => (out += t),
    stderr: (t: string) => (err += t),
    env: {},
    cwd: dir,
  };
  return { code: await main(args, io), out, err };
}
const git = (...args: string[]) =>
  execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.test', ...args], {
    cwd: dir,
    stdio: 'pipe',
  });
const schema = (amount: string) =>
  `CREATE TABLE kategorie (id int, nazwa text);
CREATE TABLE produkty (id int, nazwa text, cena numeric, kategoria_id int, created_at timestamp);
CREATE TABLE produkt_kategoria (produkt_id int, kategoria_id int);
CREATE TABLE wpisy_qx (id int, miara_qz ${amount});\n`;

it('names the lists, the tables of keys and the columns that keep order', async () => {
  write('a.sql', schema('numeric'));
  const pl = (await run('scan', '--lang', 'pl')).out;
  expect(pl).toContain('Pominięte jako listy rzeczy: kategorie, produkty.');
  expect(pl).toContain('Tabele z samymi kluczami i datami zapisu: produkt_kategoria.');
  expect(pl).toContain('Kolumny uznane za porządkowe');
  expect(pl).toContain('created_at');
  const en = (await run('check', '--lang', 'en')).out;
  expect(en).toContain('Passed over as lists of things: kategorie, produkty.');
  const json = JSON.parse((await run('scan', '--json')).out) as { passedOver: object[] };
  expect(json.passedOver).toContainEqual({ table: 'kategorie', as: 'things', columns: ['nazwa'] });
});

it('states the record of a person once for the table, and says that it is data', async () => {
  write(
    'a.sql',
    'CREATE TABLE wizyty (id int, klient_id int, data_wizyty date, kwota numeric(10,2), opis text);\n',
  );
  const pl = (await run('scan', '--lang', 'pl')).out;
  expect(pl).toContain(
    'Kwoty, daty i podobne kolumny w tabelach o ludziach: wizyty (data_wizyty, kwota).',
  );
  expect(pl).toContain('Należą do osoby, której dotyczy wiersz');
  expect(pl).toContain('wizyty.opis');
  const en = (await run('check', '--lang', 'en')).out;
  expect(en).toContain(
    'Amounts, dates and the like in tables about people: wizyty (data_wizyty, kwota).',
  );
});

it('never offers to ignore what is a question with a reason', async () => {
  write(
    'a.sql',
    'CREATE TABLE dostawcy (id int, email text, nip text, osoba_kontaktowa text, nazwa_firmy text, uwagi text);\n',
  );
  const { out } = await run('scan', '--lang', 'pl');
  const ignoring = out.split('\n').filter((l) => l.includes('"ignore": true'));
  expect(ignoring).toHaveLength(1);
  // only the names that nobody knows, and with a place for the reason
  expect(ignoring[0]).toContain('nazwa_firmy');
  expect(ignoring[0]).toContain('"note": ');
  for (const name of ['nip', 'osoba_kontaktowa', 'uwagi']) expect(ignoring[0]).not.toContain(name);
  expect(out).toMatch(/"dostawcy\.nip": \{ "category": "government_id" \}/);
  expect(out).toMatch(/"dostawcy\.uwagi": \{ "category": "other" \}/);
  // and what is offered is a configuration that the program takes
  const offered = [...out.matchAll(/^ {4}.*?(".+?": \{ .+ \})$/gm)].map((m) => m[1]);
  write('stonekeep.config.json', `{ "overrides": { ${offered.join(', ')} } }`);
  const settled = await run('scan', '--json');
  expect(settled.code).toBe(0);
  expect((JSON.parse(settled.out) as { toCheck: object[] }).toCheck).toEqual([]);
  rmSync(join(dir, 'stonekeep.config.json'));
});

it('asks again about a settled amount that became a text: check, scan and pr', async () => {
  write(
    'stonekeep.config.json',
    JSON.stringify({ overrides: { 'wpisy_qx.miara_qz': { ignore: true } } }),
  );
  write('a.sql', schema('numeric'));
  await run('scan');
  git('init', '-q', '-b', 'main');
  git('add', '-A');
  git('commit', '-qm', 'a');
  expect((await run('check', '--lang', 'pl')).out).not.toContain('wpisy_qx.miara_qz');
  write('a.sql', schema('text'));
  expect((await run('check', '--lang', 'pl')).out).toContain('wpisy_qx.miara_qz');
  // the scan says it once more and writes the new type down; the change of the map shows it
  expect((await run('scan', '--lang', 'pl')).out).toContain('wpisy_qx.miara_qz');
  expect((await run('check', '--lang', 'pl')).out).not.toContain('wpisy_qx.miara_qz');
  const pr = JSON.parse(
    (await run('pr', '--base', 'main', '--format', 'json')).out,
  ) as ChangeReview;
  const again = pr.unchecked.filter((u) => u.text.includes('wpisy_qx.miara_qz'));
  expect(again.map((u) => [u.kind, u.isNew])).toEqual([['field', true]]);
});

describe('a new column that is only stated with the record', () => {
  const visits = 'CREATE TABLE wizyty (id int, klient_id int, data_wizyty date';
  let repo: string;
  beforeAll(async () => {
    repo = dir;
    dir = mkdtempSync(join(tmpdir(), 'stonekeep-nowe-'));
    write('a.sql', `${visits});\nCREATE TABLE zakupy (id int, klient_id int, kwota numeric);\n`);
    await run('scan');
    git('init', '-q', '-b', 'main');
    git('config', 'core.autocrlf', 'false');
    git('add', '-A');
    git('commit', '-qm', 'a');
    git('tag', 'A');
  });
  afterAll(() => {
    rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
    dir = repo;
  });
  const LINE = 'Nowe kwoty, daty i podobne kolumny w tabelach o ludziach';
  const review = async () =>
    JSON.parse((await run('pr', '--base', 'A', '--format', 'json')).out) as ChangeReview;

  it('says nothing about the columns that were there, also in a new place', async () => {
    const all = `${visits});\nCREATE TABLE zakupy (id int, klient_id int, kwota numeric);\n`;
    write('a.sql', 'SELECT 1;\n');
    write('b.sql', all);
    await run('scan');
    expect((await review()).record).toBeUndefined();
    expect((await run('pr', '--base', 'A')).out).not.toContain(LINE);
    rmSync(join(dir, 'b.sql'));
    write('a.sql', all);
  });

  it('names it in `pr` without a question and without another exit code', async () => {
    // `kwota` stands in the same file already, in another table; the other one comes by a new name
    write('b.sql', 'ALTER TABLE wizyty ADD COLUMN kwota numeric;\n');
    write('c.sql', 'ALTER TABLE zakupy RENAME COLUMN kwota TO cena;\n');
    await run('scan');
    git('add', '-A');
    git('commit', '-qm', 'b');
    const json = await review();
    expect(json.record).toEqual(['wizyty.kwota', 'zakupy.cena']);
    expect([json.items, json.unchecked.filter((u) => u.isNew), json.decision]).toEqual([
      [],
      [],
      'show',
    ]);
    const text = await run('pr', '--base', 'A');
    expect(text.code).toBe(0);
    expect(text.out).toContain(`${LINE}: „wizyty.kwota”, „zakupy.cena”.`);
    expect(text.out).not.toContain('Bez zmian w danych osobowych');
    const md = (await run('pr', '--base', 'A', '--format', 'markdown')).out;
    expect(md).toContain(`${LINE}: \`wizyty.kwota\`, \`zakupy.cena\`.`);
  });

  it('names it for the client, and does not call the data the same', async () => {
    const r = await run('wydanie', '--base', 'A', '--client', 'Sklep', '-o', 'raport');
    expect(r.code).toBe(0);
    const html = readFileSync(join(dir, 'raport', 'raport-wydania.html'), 'utf8');
    expect(html).toContain(`${LINE}: 2. To: kwota (wizyty), cena (zakupy).`);
    expect(html).not.toContain('takie same jak w poprzedniej wersji');
    expect(html).not.toContain('Nie widać zmian');
    const json = JSON.parse(
      readFileSync(join(dir, 'raport', 'raport-wydania.json'), 'utf8'),
    ) as ReleaseReport;
    expect([json.entries, json.notChecked.new]).toEqual([[], 0]);
  });
});

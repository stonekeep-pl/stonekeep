// An answer was about a date. The column is a text now and can hold more, so the answer is an earlier one.
// Real repositories, invented shop.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { ReleaseReport } from '@stonekeep/connectors';
import type { ChangeReview } from '@stonekeep/core';
import { main } from '../src/index.js';

let dir: string;
const git = (...args: string[]) =>
  execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.test', ...args], {
    cwd: dir,
    stdio: 'pipe',
  });
const write = (file: string, text: string) => writeFileSync(join(dir, file), text);
async function run(...args: string[]) {
  let [out, err] = ['', ''];
  const io = {
    stdout: (t: string) => (out += t),
    stderr: (t: string) => (err += t),
    env: {},
    cwd: dir,
  };
  return { code: await main(args, io), out, err };
}
const commit = (message: string) => {
  git('add', '-A');
  git('commit', '-q', '--allow-empty', '-m', message);
};
const table = (type: string) =>
  write('a.sql', `CREATE TABLE klienci (id int, email text, data_urodzenia ${type});\n`);
const answer = (purpose: string) =>
  write(
    'stonekeep.policy.yaml',
    `version: 1\nfields:\n  klienci.data_urodzenia:\n    purpose: ${purpose}\n    owner: kierownik sklepu\n`,
  );
async function was(type: string, answered = true) {
  table(type);
  if (answered) answer('rabat urodzinowy');
  await run('scan');
  commit('A');
  git('switch', '-q', '-c', 'zmiana');
}
async function becomes(type: string) {
  table(type);
  await run('scan');
  commit('B');
}
const aboutType = async () =>
  (
    JSON.parse((await run('pr', '--base', 'main', '--format', 'json')).out) as ChangeReview
  ).items.filter((i) => i.fieldId === 'klienci.data_urodzenia');

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'stonekeep-typ-'));
  git('init', '-q', '-b', 'main');
  git('config', 'core.autocrlf', 'false');
});
afterEach(() => rmSync(dir, { recursive: true, force: true, maxRetries: 3 }));

describe('an answer about a field whose type changed', () => {
  it.each([
    ['date', 'text'],
    ['varchar(6)', 'text'],
    ['int', 'varchar(80)'],
    ['date', 'jsonb'],
    ['varchar(255)', 'jsonb'],
  ])('%s that became %s is asked about again, with the old answer', async (from, to) => {
    await was(from);
    await becomes(to);
    const [item, ...more] = await aboutType();
    expect(more).toEqual([]);
    expect([item?.before, item?.after, item?.decision]).toEqual([from, to, 'review']);
    const { out } = await run('pr', '--base', 'main');
    expect(out).toContain(`typ pola zmienił się od odpowiedzi: ${from} → ${to}`);
    expect(out).toContain('rabat urodzinowy');
  });

  it.each([
    ['varchar(50)', 'varchar(60)'],
    ['int', 'bigint'],
    ['timestamp', 'timestamptz'],
    ['text', 'date'],
    ['varchar(255)', 'text'],
  ])('%s that became %s asks nobody', async (from, to) => {
    await was(from);
    await becomes(to);
    expect(await aboutType()).toEqual([]);
  });

  it('is quiet once a person has answered again', async () => {
    await was('date');
    table('text');
    answer('rabat urodzinowy i życzenia');
    await run('scan');
    commit('B');
    const { out } = await run('pr', '--base', 'main');
    expect(out).not.toContain('typ pola zmienił się');
  });

  it('a field without an answer has nothing to go stale', async () => {
    await was('date', false);
    await becomes('text');
    expect((await run('pr', '--base', 'main')).out).not.toContain('typ pola zmienił się');
  });

  it('the same for a category that a person confirmed in the configuration', async () => {
    write(
      'stonekeep.config.json',
      '{ "overrides": { "klienci.data_urodzenia": { "category": "demographic", "note": "rabat" } } }',
    );
    await was('date', false);
    await becomes('text');
    const { out } = await run('pr', '--base', 'main');
    expect(out).toContain('typ pola zmienił się od odpowiedzi: date → text');
  });

  it('stays an open question in the report of a release, although every answer is there', async () => {
    table('date');
    write(
      'stonekeep.policy.yaml',
      'version: 1\nfields:\n  klienci.data_urodzenia:\n    purpose: rabat urodzinowy\n    owner: kierownik sklepu\n    recipients: []\n    retention: rok od zakupu\n    noticeReview: nie\n',
    );
    await run('scan');
    commit('A');
    git('switch', '-q', '-c', 'zmiana');
    await becomes('text');
    const args = ['--base', 'main', '--client', 'Sklep', '--project', 'sklep', '-o', 'r'];
    expect((await run('wydanie', ...args)).code).toBe(0);
    const report = JSON.parse(
      readFileSync(join(dir, 'r/raport-wydania.json'), 'utf8'),
    ) as ReleaseReport;
    const entry = report.entries.find((e) => e.about.startsWith('data urodzenia'));
    expect(entry?.what).toBe('Typ pola zmienił się od odpowiedzi: date → text');
    expect([entry?.state, entry?.answers?.purpose]).toEqual(['open', 'rabat urodzinowy']);
  });
});

describe('a type that SQL does not spell out, or a new name that comes with it', () => {
  const answerFor = (id: string) =>
    write(
      'stonekeep.policy.yaml',
      `version: 1\nfields:\n  ${id}:\n    purpose: rabat urodzinowy\n    owner: kierownik sklepu\n`,
    );
  async function step(files: Record<string, string>, message: string) {
    for (const [file, text] of Object.entries(files)) write(file, text);
    await run('scan');
    commit(message);
  }
  async function asks(from: string, to: string) {
    const { out } = await run('pr', '--base', 'main');
    expect(out).toContain(`typ pola zmienił się od odpowiedzi: ${from} → ${to}`);
    expect(out).toContain('rabat urodzinowy');
  }
  const branch = () => git('switch', '-q', '-c', 'zmiana');

  it('a column renamed and retyped in a migration', async () => {
    answerFor('klienci.data_ur');
    await step({ 'a.sql': 'CREATE TABLE klienci (id int, email text, data_ur date);\n' }, 'A');
    branch();
    await step(
      {
        'b.sql':
          'ALTER TABLE klienci RENAME COLUMN data_ur TO opis_urodzin;\nALTER TABLE klienci ALTER COLUMN opis_urodzin TYPE text;\n',
      },
      'B',
    );
    await asks('date', 'text');
  });

  it('a column renamed and retyped in place', async () => {
    answerFor('klienci.data_ur');
    await step({ 'a.sql': 'CREATE TABLE klienci (id int, email text, data_ur date);\n' }, 'A');
    branch();
    await step({ 'a.sql': 'CREATE TABLE klienci (id int, email text, opis_urodzin text);\n' }, 'B');
    await asks('date', 'text');
  });

  it('a length in Prisma', async () => {
    answerFor('Klient.pesel');
    const prisma = (type: string) => `model Klient {\n  id Int @id\n  pesel ${type}\n}\n`;
    await step({ 'schema.prisma': prisma('String @db.Char(11)') }, 'A');
    branch();
    await step({ 'schema.prisma': prisma('String') }, 'B');
    await asks('Char(11)', 'String');
  });

  it('a length in TypeORM', async () => {
    answerFor('Klient.pesel');
    const entity = (column: string) =>
      `import { Column, Entity, PrimaryGeneratedColumn } from 'typeorm';\n@Entity()\nexport class Klient {\n  @PrimaryGeneratedColumn() id: number;\n  @Column(${column}) pesel: string;\n}\n`;
    await step({ 'klient.entity.ts': entity("{ type: 'varchar', length: 11 }") }, 'A');
    branch();
    await step({ 'klient.entity.ts': entity("'text'") }, 'B');
    await asks('varchar(11)', 'text');
  });

  it('an enum of PostgreSQL', async () => {
    answerFor('klienci.plec');
    await step(
      {
        'a.sql':
          "CREATE TYPE plec_t AS ENUM ('k', 'm');\nCREATE TABLE klienci (id int, email text, plec plec_t);\n",
      },
      'A',
    );
    branch();
    await step({ 'a.sql': 'CREATE TABLE klienci (id int, email text, plec text);\n' }, 'B');
    await asks('enum', 'text');
  });

  it('a domain that changed while the column stayed', async () => {
    answerFor('klienci.pesel');
    const sql = (type: string) =>
      `CREATE DOMAIN pesel_t AS ${type};\nCREATE TABLE klienci (id int, email text, pesel pesel_t);\n`;
    await step({ 'a.sql': sql('char(11)') }, 'A');
    branch();
    await step({ 'a.sql': sql('text') }, 'B');
    await asks('char(11)', 'text');
  });

  it.each([
    ['telefon', 'varchar(20)', 'varchar(64)'],
    ['email', 'varchar(100)', 'text'],
    ['imie', 'varchar(20)', 'varchar(60)'],
    ['ulica', 'varchar(50)', 'varchar(255)'],
  ])('%s from %s to %s asks nobody: its form is known', async (column, from, to) => {
    answerFor(`klienci.${column}`);
    await step({ 'a.sql': `CREATE TABLE klienci (id int, ${column} ${from});\n` }, 'A');
    branch();
    await step({ 'a.sql': `CREATE TABLE klienci (id int, ${column} ${to});\n` }, 'B');
    expect((await run('pr', '--base', 'main')).out).not.toContain('typ pola zmienił się');
  });

  it.each([
    ['telefon', 'int', 'text[]'],
    ['telefon', 'varchar(20)', 'varchar(20)[]'],
    ['email', 'varchar(255)', 'text[]'],
    ['imie', 'varchar(20)', 'text'],
    ['imie', 'varchar(20)', 'varchar(20)[]'],
    ['pesel', 'char(11)', 'varchar(255)'],
    ['plec', 'char(1)', 'varchar(60)'],
  ])(
    '%s from %s to %s is asked about: it holds more than its form needs',
    async (column, from, to) => {
      answerFor(`klienci.${column}`);
      await step({ 'a.sql': `CREATE TABLE klienci (id int, ${column} ${from});\n` }, 'A');
      branch();
      await step({ 'a.sql': `CREATE TABLE klienci (id int, ${column} ${to});\n` }, 'B');
      await asks(from, to);
    },
  );
});

describe('one value that becomes a list', () => {
  const answerFor = (id: string) =>
    write(
      'stonekeep.policy.yaml',
      `version: 1\nfields:\n  ${id}:\n    purpose: rabat urodzinowy\n    owner: kierownik sklepu\n`,
    );
  async function step(files: Record<string, string>, message: string) {
    for (const [file, text] of Object.entries(files)) write(file, text);
    await run('scan');
    commit(message);
  }
  const said = async () => (await run('pr', '--base', 'main')).out;
  const branch = () => git('switch', '-q', '-c', 'zmiana');
  const prisma = (line: string) =>
    `model Klient {\n  id Int @id\n  ${line}\n  orders Order[]\n}\nmodel Order {\n  id Int @id\n  klientId Int\n}\n`;

  it.each([
    ['email', 'String', 'String', 'String[]'],
    ['telefon', 'Int', 'Int', 'Int[]'],
    ['telefon', 'String @db.VarChar(20)', 'VarChar(20)', 'String[]'],
    ['imie', 'String @db.VarChar(20)', 'VarChar(20)', 'String[]'],
  ])('Prisma %s %s that became a list', async (column, was, from, to) => {
    answerFor(`Klient.${column}`);
    await step({ 'schema.prisma': prisma(`${column} ${was}`) }, 'A');
    branch();
    await step({ 'schema.prisma': prisma(`${column} ${to}`) }, 'B');
    const out = await said();
    expect(out).toContain(`typ pola zmienił się od odpowiedzi: ${from} → ${to}`);
    expect(out).not.toContain('Klient.orders');
  });

  it.each([
    [
      "@Column('text') email: string;",
      "@Column('text', { array: true }) email: string[];",
      'text',
      'text[]',
    ],
    ['@Column() email: string;', '@Column({ array: true }) email: string;', 'string', 'string[]'],
  ])('TypeORM %s that became %s', async (was, now, from, to) => {
    answerFor('Klient.email');
    const entity = (column: string) =>
      `import { Column, Entity, PrimaryGeneratedColumn } from 'typeorm';\n@Entity()\nexport class Klient {\n  @PrimaryGeneratedColumn() id: number;\n  ${column}\n}\n`;
    await step({ 'klient.entity.ts': entity(was) }, 'A');
    branch();
    await step({ 'klient.entity.ts': entity(now) }, 'B');
    expect(await said()).toContain(`typ pola zmienił się od odpowiedzi: ${from} → ${to}`);
  });

  it('SQL: a number that became a list of numbers', async () => {
    answerFor('klienci.telefon');
    await step({ 'a.sql': 'CREATE TABLE klienci (id int, telefon bigint);\n' }, 'A');
    branch();
    await step({ 'a.sql': 'CREATE TABLE klienci (id int, telefon bigint[]);\n' }, 'B');
    expect(await said()).toContain('typ pola zmienił się od odpowiedzi: bigint → bigint[]');
  });

  it('a project that changed nothing asks nothing, also with a map of an older program', async () => {
    answerFor('Klient.email');
    write(
      'stonekeep.config.json',
      '{ "overrides": { "Klient.tagi": { "ignore": true, "note": "słowa kluczowe" } } }',
    );
    await step({ 'schema.prisma': prisma('email String[]\n  tagi String[]') }, 'A');
    // as 6e3c49f and 0.9.0 wrote it: the list was not in the type
    const map = JSON.parse(readFileSync(join(dir, 'stonekeep-datamap.json'), 'utf8')) as {
      settled?: Record<string, string>;
    };
    write(
      'stonekeep-datamap.json',
      JSON.stringify({ ...map, settled: { 'Klient.tagi': 'text' } }, null, 2) + '\n',
    );
    commit('the map of an older program');
    branch();
    await step({ 'README.md': 'sklep\n' }, 'B');
    expect(await said()).not.toContain('typ pola zmienił się');
    const check = JSON.parse((await run('check', '--format', 'json')).out) as {
      toCheck: { why: string }[];
    };
    expect(check.toCheck.filter((f) => f.why === 'retyped')).toEqual([]);
  });
});

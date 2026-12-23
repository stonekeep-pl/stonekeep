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

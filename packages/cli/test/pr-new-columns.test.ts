// A column is new when its table did not have it, whatever other words stand in the same file.
// Real repositories, invented shops.
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { ChangeReview } from '@stonekeep/core';
import { main } from '../src/index.js';

let dir: string;
const git = (...args: string[]) =>
  execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.test', ...args], {
    cwd: dir,
    stdio: 'pipe',
  });
const write = (file: string, text: string) => {
  mkdirSync(dirname(join(dir, file)), { recursive: true });
  writeFileSync(join(dir, file), text);
};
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
const commit = async (message: string) => {
  await run('scan');
  git('add', '-A');
  git('commit', '-q', '--allow-empty', '-m', message);
};
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'stonekeep-kolumny-'));
  git('init', '-q', '-b', 'main');
  git('config', 'core.autocrlf', 'false');
});
afterEach(() => rmSync(dir, { recursive: true, force: true, maxRetries: 3 }));

const ORDERS = 'CREATE TABLE orders (id int, user_id int, email text, uwagi text);\n';
const USERS = (more = '') => `CREATE TABLE users (id int, email text${more});\n`;
const after = async (base: Record<string, string>, change: () => void) => {
  for (const [file, text] of Object.entries(base)) write(file, text);
  await commit('A');
  git('tag', 'A');
  change();
  await commit('B');
  const r = await run('pr', '--base', 'A', '--format', 'json');
  const review = JSON.parse(r.out) as ChangeReview;
  const named = (wanted: boolean) =>
    review.unchecked
      .filter((u) => u.isNew === wanted && /^(?:field|table)$/.test(u.kind))
      .map((u) => `${/„([^”]+)”/.exec(u.text)?.[1]}${u.unsure ? ' ?' : ''}`)
      .sort();
  return { code: r.code, review, fresh: named(true), old: named(false) };
};
const client = async () => {
  const r = await run('wydanie', '--base', 'A', '--client', 'Sklep', '-o', 'raport');
  return { ...r, html: readFileSync(join(dir, 'raport/raport-wydania.html'), 'utf8') };
};

describe('a new column with a common name', () => {
  it('is new although another table in the same file has that name already', async () => {
    const r = await after({ 'a.sql': ORDERS + USERS() }, () =>
      write('a.sql', ORDERS + USERS(', uwagi text')),
    );
    expect([r.fresh, r.old, r.code]).toEqual([['users.uwagi'], ['orders.uwagi'], 0]);
    const text = (await run('pr', '--base', 'A')).out;
    expect(text).toContain('[nowe] Pole „users.uwagi”');
    expect(text).not.toContain('[nowe] Pole „orders.uwagi”');
    const { html } = await client();
    expect(html).toContain(
      'Nowe dane, których nazwa nie mówi, co w nich jest: 1. To: uwagi (users)',
    );
  });

  it('is new next to a table that got another name', async () => {
    const r = await after({ '1.sql': ORDERS + USERS() }, () =>
      write(
        '2.sql',
        'ALTER TABLE orders RENAME TO zamowienia;\nALTER TABLE users ADD COLUMN uwagi text;\n',
      ),
    );
    expect(r.fresh).toContain('users.uwagi');
    const said = 'Wygląda na zmianę nazwy tabeli: orders → zamowienia.';
    expect(r.review.notes.filter((n) => n.startsWith(said))).toHaveLength(1);
  });

  it('says nothing about a name that changed when another table only came', async () => {
    const r = await after({ '1.sql': ORDERS + USERS() }, () =>
      write('2.sql', 'CREATE TABLE zwroty (id int, user_id int, email text, uwagi text);\n'),
    );
    expect(r.fresh).toEqual(['zwroty.uwagi']);
    expect(r.review.notes.join()).not.toContain('zmianę nazwy');
  });

  it('is new in a file that moved, and what only moved is not', async () => {
    const r = await after({ 'db/1.sql': ORDERS + USERS() }, () => {
      rmSync(join(dir, 'db/1.sql'));
      write('migracje/1.sql', ORDERS + USERS());
    });
    expect([r.fresh, r.old]).toEqual([[], ['orders.uwagi']]);
    write('migracje/2.sql', 'ALTER TABLE users ADD COLUMN uwagi text;\n');
    await commit('C');
    const review = JSON.parse(
      (await run('pr', '--base', 'A', '--format', 'json')).out,
    ) as ChangeReview;
    expect(review.unchecked.filter((u) => u.isNew).map((u) => u.text)).toEqual([
      expect.stringContaining('users.uwagi'),
    ]);
  });

  it('is named in a table that was there and that nobody has assessed', async () => {
    const table = (more = '') => `CREATE TABLE wpisy_qx (id int, miara_qz text${more});\n`;
    const r = await after({ 'a.sql': USERS() + table() }, () =>
      write('a.sql', USERS() + table(', dane text')),
    );
    expect([r.fresh, r.old]).toEqual([['wpisy_qx.dane'], ['wpisy_qx']]);
  });
});

it('nobody knows whether it is new when a part of the earlier schema could not be read', async () => {
  const r = await after({ 'a.sql': ORDERS, 'b.sql': 'CREATE TABLE users (\n  id int,\n' }, () =>
    write('b.sql', USERS(', uwagi text, kwota numeric')),
  );
  expect([r.fresh, r.old]).toEqual([['users.kwota ?', 'users.uwagi ?'], ['orders.uwagi']]);
  expect((await run('pr', '--base', 'A')).out).toContain(
    '[nie wiadomo, czy nowe] Pole „users.uwagi”',
  );
  expect((await run('pr', '--base', 'A', '--format', 'markdown')).out).toContain(
    '**Nie wiadomo, czy nowe:**',
  );
  const { html } = await client();
  expect(html).toContain('nie wiadomo, czy są nowe');
  expect(html).not.toContain('Nowe pola');
});

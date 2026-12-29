/** What somebody meets on the first day: no schema that can be read, no right to write, open questions. */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { main } from '../src/index.js';

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'stonekeep-pierwszy-'));
});
afterEach(() => rmSync(dir, { recursive: true, force: true, maxRetries: 3 }));
const put = (file: string, text: string): void => {
  mkdirSync(dirname(join(dir, file)), { recursive: true });
  writeFileSync(join(dir, file), text);
};
async function run(...args: string[]) {
  const io = { out: '', err: '' };
  const code = await main(args, {
    stdout: (t) => (io.out += t),
    stderr: (t) => (io.err += t),
    cwd: dir,
    env: {},
  });
  return { code, ...io, all: io.out + io.err };
}
const USERS = 'CREATE TABLE users (id int PRIMARY KEY, email text, full_name text);\n';

it('a Laravel shop is read from its migrations, without a command to run first', async () => {
  put(
    'database/migrations/2024_01_01_000000_create_users_table.php',
    "<?php\nSchema::create('users', function ($table) { $table->string('email'); });\n",
  );
  const r = await run('init', '--ci', 'none');
  expect(r.code).toBe(0);
  expect(r.all).not.toContain('php artisan schema:dump');
  const scan = await run('scan', '--json');
  const map = JSON.parse(scan.out) as { fields: { id: string }[] };
  expect(map.fields.map((f) => f.id)).toEqual(['users.email']);
});

it('a Django project is read from its models: no export to SQL is asked for', async () => {
  put(
    'app/models.py',
    'from django.db import models\nclass User(models.Model):\n    email = models.EmailField()\n',
  );
  const r = await run('init', '--ci', 'none');
  expect(r.code).toBe(0);
  expect(r.all).not.toContain('manage.py sqlmigrate');
  const scan = await run('scan', '--json');
  const map = JSON.parse(scan.out) as { fields: { id: string }[] };
  expect(map.fields.map((f) => f.id)).toEqual(['app_user.email']);
});

it('a Rails project is told how to get a schema Stonekeep reads', async () => {
  put('db/schema.rb', 'create_table "users" do |t|\n  t.string "email"\nend\n');
  const r = await run('init', '--ci', 'none');
  expect(r.code).toBe(2);
  expect(r.all).toContain('pg_dump --schema-only');
});

it('a place that cannot be written to is named, without a stack trace', async () => {
  put('db/1.sql', USERS);
  put('.github', 'a file where a folder has to be\n');
  const r = await run('init', '--ci', 'github');
  expect(r.code).toBe(2);
  expect(r.all).not.toMatch(/\n\s+at .*\(?.*:\d+:\d+\)?/);
  expect(r.all).toMatch(/Nie można zapisać|nie da się zapisać/i);
});

it('tables that wait for a person are listed, with the way to decide', async () => {
  put(
    'db/1.sql',
    `${USERS}CREATE TABLE parametry (id int PRIMARY KEY, wartosc text, uwagi2 text);\n`,
  );
  const { out } = await run('init', '--ci', 'none');
  expect(out).toMatch(/czekają na decyzję człowieka: 1/);
  expect(out).toMatch(/"parametry\.\{wartosc,uwagi2\}": \{ "ignore": true/);
  expect(out).toMatch(/Są\? Wpisz tam przy kolumnie „category”/);
});

it('a category that nobody knows is named and does not count as confirmed', async () => {
  put('db/1.sql', USERS);
  put('stonekeep.config.json', '{ "overrides": { "users.email": { "category": "wymyslona" } } }\n');
  const r = await run('scan');
  expect(r.all).toMatch(/users\.email[^\n]*wymyslona/);
  expect(r.all).toMatch(/nie zna/);
  expect(r.all).not.toMatch(/Potwierdzone przez człowieka: [1-9]/);
});

it('after init there is a way to the request of a person', async () => {
  put('db/1.sql', USERS);
  const { out } = await run('init', '--ci', 'none');
  expect(out).toMatch(/poprosi o kopię albo usunięcie/);
  expect(out).toMatch(/stonekeep(?:\.cmd)? setup/);
  expect(out).toMatch(/stonekeep(?:\.cmd)? discover/);
});

it('a guide is named by an address that opens, not by a path inside the sources of Stonekeep', async () => {
  put('db/1.sql', USERS);
  const { out } = await run('init', '--ci', 'none');
  expect(out).toContain(
    '(https://github.com/stonekeep-pl/stonekeep/blob/main/packages/docs/engine.md)',
  );
  expect(out).not.toMatch(/[( ]packages\/docs\//);
  // the same for the first engine command without its file
  const none = await run('discover');
  expect(none.code).toBe(2);
  expect(none.all).toContain(
    'według https://github.com/stonekeep-pl/stonekeep/blob/main/packages/docs/engine.md',
  );
  expect(none.all).not.toMatch(/ packages\/docs\//);
});

it('one open field is "którego", several are "których"', async () => {
  put('db/1.sql', `${USERS}CREATE TABLE opinie (id int PRIMARY KEY, email text, tresc text);\n`);
  const one = await run('scan', '--dry-run');
  expect(one.out).toMatch(/Sprawdź sam: 1 pole, którego nazwa nie rozstrzyga/);
  put('db/2.sql', 'CREATE TABLE zgloszenia (id int PRIMARY KEY, email text, uwagi text);\n');
  const two = await run('scan', '--dry-run');
  expect(two.out).toMatch(/Sprawdź sam: 2 pola, których nazwa nie rozstrzyga/);
});

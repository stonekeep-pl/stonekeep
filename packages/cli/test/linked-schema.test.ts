// A folder `prisma` that is a link: the schema is not read, and that is said instead of "nothing found".
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { main } from '../src/index.js';

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'stonekeep-link-'));
  for (const d of ['sklep/db', 'wspolne/prisma', 'wspolne/zdjecia'])
    mkdirSync(join(dir, d), { recursive: true });
  writeFileSync(join(dir, 'sklep/db/1.sql'), 'CREATE TABLE users (id int, email text);\n');
  writeFileSync(
    join(dir, 'wspolne/prisma/schema.prisma'),
    'model Klient {\n id Int @id\n pesel String\n}\n',
  );
  writeFileSync(join(dir, 'wspolne/zdjecia/a.png'), '');
});
afterEach(() => rmSync(dir, { recursive: true, force: true, maxRetries: 3 }));
// a junction: on Windows everybody may make one
const link = (to: string, name: string) => symlinkSync(join(dir, to), join(dir, name), 'junction');
async function run(...args: string[]) {
  let out = '';
  const say = (t: string) => (out += t);
  const code = await main(args, { stdout: say, stderr: say, env: {}, cwd: join(dir, 'sklep') });
  return { code, out };
}

it('names a linked folder with a schema, in scan and in check, without another exit code', async () => {
  link('wspolne/prisma', 'sklep/prisma');
  const scan = await run('scan', '--lang', 'pl');
  expect(scan.code).toBe(0);
  expect(scan.out).toMatch(/^ {2}prisma\s.*dowiązanie do schematu/m);
  const check = await run('check', '--lang', 'en');
  expect(check.code).toBe(0);
  expect(check.out).toContain('a link to a schema outside this folder');
});

it('names it also when it was the only schema', async () => {
  rmSync(join(dir, 'sklep/db'), { recursive: true });
  link('wspolne/prisma', 'sklep/prisma');
  writeFileSync(join(dir, 'sklep/stonekeep-datamap.json'), '{ "version": 1, "fields": [] }');
  for (const command of ['scan', 'check']) {
    const { code, out } = await run(command, '--lang', 'pl');
    expect(out, command).toContain('dowiązanie do schematu');
    expect(code, command).not.toBe(0);
  }
});

it('says nothing about a link to pictures, or to a folder that is read at its own place', async () => {
  link('wspolne/zdjecia', 'sklep/zdjecia');
  link('sklep/db', 'sklep/migracje');
  expect((await run('scan', '--lang', 'pl')).out).not.toContain('dowiązanie');
});

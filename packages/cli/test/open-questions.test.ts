/** The record, the advice and the documents come from the map, which knows no questions. */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, expect, it } from 'vitest';
import { main } from '../src/index.js';

const root = mkdtempSync(join(tmpdir(), 'stonekeep-open-'));
afterAll(() => {
  rmSync(root, { recursive: true, force: true });
});

let n = 0;
async function project(columns: string) {
  const cwd = join(root, String(++n));
  mkdirSync(cwd);
  writeFileSync(
    join(cwd, 'schema.sql'),
    `CREATE TABLE klienci (id int PRIMARY KEY, email text${columns});`,
  );
  const run = async (...argv: string[]) => {
    let stdout = '';
    let stderr = '';
    const code = await main(argv, {
      stdout: (t) => (stdout += t),
      stderr: (t) => (stderr += t),
      cwd,
      env: {},
    });
    return { code, stdout, stderr };
  };
  expect((await run('scan', '.')).code).toBe(0);
  expect((await run('ropa', '.', '--init', '--lang', 'pl')).code).toBe(0);
  return run;
}
const COMMANDS = [
  ['ropa', '.', '--date', '2026-12-16'],
  ['porady', '.'],
  ['dokumenty', '.', '--dry-run'],
];

it.each(COMMANDS)('%s names the fields nobody has decided about', async (...argv) => {
  const r = await (await project(', uwagi text'))(...argv);
  expect(r.stderr).toMatch(/nie ma pewności.*klienci\.uwagi/);
  // it is a note for who runs it, not a part of the result
  expect(r.stdout).not.toContain('klienci.uwagi');
});

it.each(COMMANDS)('%s says nothing when nothing is open', async (...argv) => {
  expect((await (await project(''))(...argv)).stderr).not.toContain('nie ma pewności');
});

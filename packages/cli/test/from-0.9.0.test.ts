/**
 * A project that 0.9.0 left behind (packages/cli/test/from-0.9.0: files written by the real 0.9.0
 * CLI on an invented shop) meets this version. Every file is read, or refused in words that say
 * what to do; nothing from 0.9.0 lets `delete` change data without the new plan; a dry run changes nothing.
 */
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import { EXIT_ERROR, EXIT_OK, type Io } from '../src/index.js';
import { main } from './agreed.js';

const FIXTURE = fileURLToPath(new URL('./from-0.9.0', import.meta.url));
const temps: string[] = [];
afterAll(() => temps.forEach((t) => rmSync(t, { recursive: true, force: true })));

function project(): string {
  const dir = mkdtempSync(join(tmpdir(), 'stonekeep-z090-'));
  temps.push(dir);
  cpSync(FIXTURE, dir, { recursive: true });
  mkdirSync(join(dir, '.git'));
  return dir;
}
const snapshot = (dir: string): Record<string, string> =>
  Object.fromEntries(
    readdirSync(dir, { recursive: true, withFileTypes: true })
      .filter((e) => e.isFile())
      .map((e) => join(e.parentPath, e.name))
      .map((f) => [relative(dir, f), readFileSync(f, 'utf8')]),
  );

async function run(cwd: string, argv: string[], env: Io['env'] = {}) {
  let stdout = '';
  let stderr = '';
  const io: Io = { stdout: (t) => (stdout += t), stderr: (t) => (stderr += t), cwd, env };
  return { code: await main(argv, io), stdout, stderr };
}

describe('files of 0.9.0 in this version', () => {
  it('reads the map, the config and the record; the wider detection is named, then settled by a scan', async () => {
    const dir = project();
    const first = await run(dir, ['check', '.']);
    expect(first.code).toBe(1);
    expect(first.stdout).toContain('invoices.nabywca_nazwa');
    expect(first.stdout).toContain('invoices.nabywca_nip');
    expect(first.stdout).toContain('stonekeep-datamap.json');

    expect((await run(dir, ['scan', '.'])).code).toBe(EXIT_OK);
    expect((await run(dir, ['check', '.'])).code).toBe(EXIT_OK);
    expect((await run(dir, ['ropa', '.'])).stdout).toContain('Rejestr czynności przetwarzania');
  });

  it('verifies a consent evidence segment that 0.9.0 exported', async () => {
    const dir = project();
    const r = await run(dir, ['evidence', 'verify', 'evidence.json']);
    expect(r.code).toBe(EXIT_OK);
    expect(r.stdout).toContain('VALID');
  });

  it('does not close a request on a report of 0.9.0, and says so in Polish', async () => {
    const dir = project();
    for (const file of ['report-delete.json', 'plan-dry-run.json']) {
      const r = await run(dir, ['request-status', file]);
      expect(r.code).toBe(4);
      expect(r.stdout).toContain('starszy format (0.9.0 lub wcześniejszy)');
      expect(r.stdout).toContain('wniosku nie można');
    }
  });

  it('does not take a dry-run report of 0.9.0 for the plan a person saw', async () => {
    const dir = project();
    const before = snapshot(dir);
    const env = { STONEKEEP_DATABASE_URL: 'postgresql://x:y@127.0.0.1:1/z', KLIENT: '1' };
    for (const argv of [
      ['delete', '--subject-env', 'KLIENT', '--apply'],
      ['delete', '--subject-env', 'KLIENT', '--apply', '--plan', 'plan-dry-run.json'],
      ['delete', '--subject-env', 'KLIENT', '--apply', '--plan', 'report-delete.json'],
      ['delete', '--subject-env', 'KLIENT', '--mode', 'anonymize', '--apply'],
    ]) {
      const r = await run(dir, argv, env);
      const said = `${r.stdout}${r.stderr}`;
      // Exit 2 (usage, or the database does not answer here) or 5 (the plan is not the one shown).
      expect([EXIT_ERROR, 5], argv.join(' ')).toContain(r.code);
      expect(said, argv.join(' ')).not.toMatch(
        /rows? affected|wykonano|COMPLETED|ZAKOŃCZONO|Gotowe/,
      );
      expect(said, argv.join(' ')).toMatch(
        /Nothing was changed|żaden wiersz nie został zmieniony|Niczego nie zmieniono|Niczego nie zmieniono/,
      );
    }
    expect(snapshot(dir)).toEqual(before);
  });

  it('a connector config of another version: one message in both languages, nothing is run', async () => {
    const dir = project();
    const file = join(dir, 'stonekeep.connector.yaml');
    writeFileSync(file, readFileSync(file, 'utf8').replace('version: 1', 'version: 7'));
    const env = { STONEKEEP_DATABASE_URL: 'postgresql://x:y@127.0.0.1:1/z', KLIENT: '1' };
    for (const command of ['delete', 'export']) {
      const r = await run(dir, [command, '--subject-env', 'KLIENT'], env);
      expect(r.code).toBe(EXIT_ERROR);
      expect(r.stderr).toContain('it has version 7; this Stonekeep reads only version 1.');
      expect(r.stderr).toContain('ma inną wersję, a ten program czyta tylko wersję 1.');
      expect(r.stderr).not.toContain('Invalid literal');
    }
  });

  it('shows what odlacz would leave when 0.9.0 wrote no list of its files, and removes nothing', async () => {
    const dir = project();
    const before = snapshot(dir);
    const r = await run(dir, ['odlacz', '--dry-run']);
    expect(r.code).toBe(EXIT_OK);
    expect(r.stdout).toContain('stonekeep-files.json (init w wersji 0.9.0 go nie tworzył)');
    expect(r.stdout).toContain('Niczego nie usunięto');
    expect(snapshot(dir)).toEqual(before);
  });
});

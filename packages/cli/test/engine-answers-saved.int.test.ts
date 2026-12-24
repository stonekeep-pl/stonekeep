/**
 * The answers of a person are written into the connector config. That changes a file, so it is said with the
 * lines, asked, and the old file stays beside it, also in a dry run. Ctrl+D at a question is an answer.
 */
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { sql, startHarness, type PgHarness } from '../../core/test/integration/harness.js';
import { Interrupted } from '../src/hint.js';
import { askOn, main, type Io } from '../src/index.js';

const dir = mkdtempSync(join(tmpdir(), 'stonekeep-zapis-'));
const NAME = 'stonekeep.connector.yaml';
const file = join(dir, NAME);
const copy = `${file}.kopia-1`;
const BASE =
  '# my shop\nversion: 1\nconnector: postgres\nsubject: { table: klienci, key: id } # people\n';
let harness: PgHarness;
let url: string;
beforeAll(async () => {
  harness = await startHarness();
  url = await harness.newDatabase();
  await sql(
    url,
    `CREATE TABLE klienci (id int PRIMARY KEY, email text);
     CREATE TABLE faktury (id int PRIMARY KEY, klient_id int REFERENCES klienci (id), numer text);
     CREATE TABLE zamowienia (id int PRIMARY KEY, klient_id int REFERENCES klienci (id), obsluguje_id int REFERENCES klienci (id));
     INSERT INTO klienci VALUES (1, 'a@example.test'), (2, 'b@example.test');
     INSERT INTO zamowienia VALUES (20, 2, 1); INSERT INTO faktury VALUES (100, 1, 'FV/1');`,
  );
}, 60_000);
afterAll(async () => {
  await harness.stop();
  rmSync(dir, { recursive: true, force: true });
});
beforeEach(() => {
  for (const name of readdirSync(dir)) rmSync(join(dir, name), { force: true });
  writeFileSync(file, BASE);
});

/** `save`: what is said to "shall it be written"; every other question gets Enter. */
async function run(command: string, save: string | Error, other: string | Error = '') {
  const asked: string[] = [];
  let stdout = '';
  let stderr = '';
  const io: Io = {
    stdout: (t) => (stdout += t),
    stderr: (t) => (stderr += t),
    cwd: dir,
    env: { STONEKEEP_DATABASE_URL: url, KTO: '1' },
    ask: (q) => {
      asked.push(q);
      const answer = q.startsWith('Zapisać je?') ? save : other;
      return typeof answer === 'string' ? Promise.resolve(answer) : Promise.reject(answer);
    },
  };
  const code = await main([command, '--subject-env', 'KTO'], io);
  return { code, stdout, stderr, asked };
}

describe('answers that change a file', () => {
  it('are shown with the file and the lines, asked about, and written with a copy', async () => {
    const r = await run('delete', 'tak');
    expect(r.code).toBe(0);
    const after = readFileSync(file, 'utf8');
    expect(after).not.toBe(BASE);
    expect(readFileSync(copy, 'utf8')).toBe(BASE);
    const question = r.asked.find((q) => q.startsWith('Zapisać je?'));
    expect(question).toContain(`${NAME}.kopia-1`);
    // every new line was on the screen before it was in the file
    const shown = r.stdout.slice(0, r.stdout.indexOf('Zapisano odpowiedzi'));
    expect(shown).toContain(`trafią do pliku ${NAME}`);
    for (const line of after.split('\n').filter((l) => !BASE.split('\n').includes(l)))
      expect(shown).toContain(`  + ${line}`);
    const last = r.stdout.trimEnd().split('\n').at(-1);
    expect(last).toContain('W bazie niczego nie zmieniono');
    expect(last).toContain(NAME);
    expect(last).toContain(`${NAME}.kopia-1`);
    expect(r.stdout).not.toContain('PRÓBA: niczego');
  });

  it.each(['nie', ''])('%j writes nothing, and the plan keeps the questions open', async (no) => {
    const r = await run('delete', no);
    expect(r.code).toBe(5);
    expect(readFileSync(file, 'utf8')).toBe(BASE);
    expect(readdirSync(dir)).toEqual([NAME]);
    expect(r.stdout).toContain('Nie zapisano tych odpowiedzi');
    expect(r.stdout).not.toContain('Zapisano tylko');
  });

  it('a copy that is there already is never written over', async () => {
    writeFileSync(copy, 'moje');
    await run('delete', 'tak');
    expect(readFileSync(copy, 'utf8')).toBe('moje');
    expect(readFileSync(`${file}.kopia-2`, 'utf8')).toBe(BASE);
  });
});

describe('Ctrl+D at a question', () => {
  it.each(['delete', 'export'])(
    '%s: said in a sentence, exit code 5, nothing written',
    async (command) => {
      for (const at of ['first', 'save'] as const) {
        const stop = new Interrupted();
        const r = await run(command, stop, at === 'first' ? stop : command === 'export' ? '2' : '');
        expect(r.code).toBe(5);
        expect(r.stderr).toContain('Przerwano.');
        expect(r.stdout + r.stderr).not.toContain('Nieoczekiwany');
        expect(r.stderr).not.toMatch(/\n\s+at /);
        expect(readFileSync(file, 'utf8')).toBe(BASE);
        expect(existsSync(copy)).toBe(false);
      }
    },
  );

  it('the terminal says it in every version of Node.js', async () => {
    const input = new PassThrough();
    const answer = askOn(input, new PassThrough(), 'Pytanie? ');
    input.end();
    await expect(answer).rejects.toBeInstanceOf(Interrupted);
    const typed = new PassThrough();
    const told = askOn(typed, new PassThrough(), 'Pytanie? ');
    typed.write('tak\n');
    expect(await told).toBe('tak');
  });
});

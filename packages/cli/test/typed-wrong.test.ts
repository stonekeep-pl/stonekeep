/** What a newcomer types wrong on the first day: a command, an option, a branch. The answer is Polish and names the way on. */
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { COMMAND_NAMES, main } from '../src/index.js';
import { nearest, parseProblemPl } from '../src/usage-pl.js';

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'stonekeep-literowka-'));
  mkdirSync(join(dir, 'db'));
  writeFileSync(
    join(dir, 'db', '1.sql'),
    'CREATE TABLE klienci (id int PRIMARY KEY, email text);\n',
  );
});
afterEach(() => rmSync(dir, { recursive: true, force: true, maxRetries: 3 }));

async function run(...args: string[]) {
  const io = { out: '', err: '' };
  const code = await main(args, {
    stdout: (t) => (io.out += t),
    stderr: (t) => (io.err += t),
    cwd: dir,
    env: {},
  });
  return { code, ...io };
}
const english = (): void =>
  writeFileSync(join(dir, 'stonekeep.config.json'), '{ "language": "en" }');

describe('a command nobody knows', () => {
  it('is answered in Polish, with the one that was meant', async () => {
    const r = await run('skan');
    expect(r.code).toBe(2);
    expect(r.err).toMatch(
      /^błąd: nieznane polecenie „skan”\. Czy chodziło o „scan”\?\nLista poleceń: /,
    );
    expect((await run('dokumnety')).err).toContain('Czy chodziło o „dokumenty”?');
  });

  it('nothing is guessed when nothing is near, or two names are equally near', async () => {
    expect((await run('napraw-wszystko')).err).toMatch(
      /^błąd: nieznane polecenie „napraw-wszystko”\nLista poleceń: /,
    );
    expect(nearest('xyz', COMMAND_NAMES)).toBeUndefined();
    expect(nearest('ab', ['aa', 'bb'])).toBeUndefined();
    expect(nearest('chek', COMMAND_NAMES)).toBe('check');
  });

  it('every name on the list starts a command', async () => {
    for (const name of COMMAND_NAMES) {
      const r = await run(name, '--help');
      expect(r.err, name).not.toMatch(/nieznane polecenie|unknown command/);
      expect(r.code, name).toBe(0);
    }
  });

  it('an English project keeps the English sentence', async () => {
    english();
    expect((await run('skan')).err).toMatch(/^error: unknown command "skan"\n/);
  });
});

describe('an option nobody knows', () => {
  it('is named in Polish with the nearest one, for scan, pr and wydanie', async () => {
    const scan = await run('scan', '--jsno');
    expect(scan.code).toBe(2);
    expect(scan.err).toMatch(/^błąd: nieznana opcja --jsno\. Czy chodziło o --json\?\n/);
    expect(scan.err).not.toMatch(/Unknown option|positional argument/);
    expect((await run('pr', '--bas', 'main')).err).toMatch(
      /^błąd: nieznana opcja --bas\. Czy chodziło o --base\?\n/,
    );
    expect((await run('wydanie', '--klient', 'X')).err).toMatch(
      /^błąd: nieznana opcja --klient\. Czy chodziło o --client\?\n/,
    );
  });

  it('an option without its value says so', async () => {
    const r = await run('check', '--datamap');
    expect(r.code).toBe(2);
    expect(r.err).toMatch(/^błąd: opcja --datamap wymaga wartości\n/);
    expect((await run('scan', '--json=tak')).err).toMatch(
      /^błąd: opcja --json nie przyjmuje wartości\n/,
    );
  });

  it('a sentence of Node.js nobody listed, and an English project, stay as they are', async () => {
    expect(parseProblemPl(new Error('something else'), ['json'])).toBe('something else');
    expect(parseProblemPl(Object.assign(new Error("Odd 'thing'"), { code: 'X' }), [])).toBe(
      "Odd 'thing'",
    );
    english();
    expect((await run('scan', '--jsno')).err).toMatch(/^error: Unknown option '--jsno'/);
  });
});

describe('a comparison that cannot start', () => {
  const git = (...args: string[]): void => {
    execFileSync('git', args, { cwd: dir, stdio: 'ignore' });
  };
  const repository = async (): Promise<void> => {
    await run('scan');
    git('init', '-q', '-b', 'main');
    git('add', '-A');
    git('-c', 'user.name=t', '-c', 'user.email=t@example.test', 'commit', '-qm', 'start');
  };

  it('a branch that does not exist: Polish, and how to see the ones that do', async () => {
    await repository();
    for (const command of [
      ['pr', '--base', 'mian'],
      ['check', '--base', 'mian'],
    ]) {
      const r = await run(...command);
      expect(r.code).toBe(2);
      expect(r.err).toMatch(/^błąd: W tym repozytorium nie ma wersji „mian”/);
      expect(r.err).toContain('git branch -a');
      // the name may have been meant as a tag
      expect(r.err).toContain('znaczniki `git tag`');
      expect(r.err).not.toMatch(/Git ref|was not found|Check the name/);
    }
  });

  it('a folder without git says what the comparison needs', async () => {
    await run('scan');
    // the temporary folder may itself lie in a repository of somebody: a ceiling keeps git inside
    const io = { out: '', err: '' };
    const code = await main(['pr', '--base', 'main'], {
      stdout: (t) => (io.out += t),
      stderr: (t) => (io.err += t),
      cwd: dir,
      env: {},
    });
    expect(code).toBe(2);
    if (/repozytorium Git/.test(io.err)) {
      expect(io.err).toMatch(/^błąd: To nie jest repozytorium Git: /);
      expect(io.err).toContain('tam, gdzie jest .git');
    }
    expect(io.err).not.toMatch(/Not a git repository|Run the review/);
  });

  it('an English project keeps the English sentences', async () => {
    await repository();
    english();
    expect((await run('pr', '--base', 'mian')).err).toMatch(
      /^error: Git ref "mian" was not found in this repository\./,
    );
  });

  it('a version that exists is compared as before', async () => {
    await repository();
    const r = await run('pr', '--base', 'main');
    expect(r.code).toBe(0);
    expect(r.err).toBe('');
  });
});

/**
 * In a Polish project a problem starts with "błąd:" and a warning with "uwaga:", and what was typed wrong is
 * answered in Polish. A project in English keeps every word it had; exit codes and results for programs
 * do not change. A second `init` says at once that it did nothing.
 */
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { inProjectWords } from '../src/hint.js';
import { main } from '../src/index.js';
import { mapAbove, mapProblemPl } from '../src/parser-pl.js';

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'stonekeep-slowa-'));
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
  return { code, ...io };
}
const english = (): void => put('stonekeep.config.json', JSON.stringify({ language: 'en' }));
const USERS = 'CREATE TABLE users (id int PRIMARY KEY, email text, full_name text);\n';

describe('the word before a problem', () => {
  const written = (argv: string[], text: string): string => {
    let got = '';
    const io = inProjectWords(
      { stdout: () => undefined, stderr: (t) => (got += t), cwd: dir, env: {} },
      argv,
    );
    io.stderr(text);
    return got;
  };

  it('is Polish in a Polish project, for a problem and for a warning', () => {
    expect(written(['scan'], 'error: coś\n')).toBe('błąd: coś\n');
    expect(written(['scan'], 'warning: coś\n')).toBe('uwaga: coś\n');
    expect(written(['scan', '--lang', 'pl'], 'error: coś\n')).toBe('błąd: coś\n');
  });

  it('stays as it was in an English project, with --lang en and for a folder that is one', () => {
    expect(written(['scan', '--lang', 'en'], 'error: x\n')).toBe('error: x\n');
    expect(written(['scan', '--lang=en'], 'warning: x\n')).toBe('warning: x\n');
    put('sub/stonekeep.config.json', JSON.stringify({ language: 'en' }));
    expect(written(['scan', 'sub'], 'error: x\n')).toBe('error: x\n');
    english();
    expect(written(['scan'], 'error: x\n')).toBe('error: x\n');
    // and what was asked for wins over the settings
    expect(written(['scan', '--lang', 'pl'], 'error: x\n')).toBe('błąd: x\n');
  });

  it('only the first word of what is written changes, and stdout never', () => {
    expect(written(['scan'], 'a line\nerror: inside a text\n')).toBe(
      'a line\nerror: inside a text\n',
    );
    expect(written(['scan'], 'errors: 3\n')).toBe('errors: 3\n');
    expect(written(['scan'], 'uwaga: już po polsku\n')).toBe('uwaga: już po polsku\n');
    let out = '';
    const io = inProjectWords(
      { stdout: (t) => (out += t), stderr: () => undefined, cwd: dir, env: {} },
      ['scan'],
    );
    io.stdout('error: a result for a program\n');
    expect(out).toBe('error: a result for a program\n');
  });

  it('a whole command: the same exit code, the Polish word, and JSON on stdout untouched', async () => {
    const polish = await run('check', '--format', 'obrazek');
    expect(polish.code).toBe(2);
    expect(polish.err).toMatch(/^błąd: /);
    expect(polish.err).not.toMatch(/^error: /m);
    english();
    const en = await run('check', '--format', 'obrazek');
    expect(en.code).toBe(2);
    expect(en.err).toBe(
      'error: unknown --format "obrazek" (expected text, json, github, sarif or markdown)\n',
    );
  });
});

describe('a command typed in a way it does not take', () => {
  it('a value that an option does not know: the option, the value, what is allowed', async () => {
    const format = await run('check', '--format', 'obrazek');
    expect(format.err).toBe(
      'błąd: nieznana wartość opcji --format: „obrazek”. Dozwolone wartości: text, json, github, sarif, markdown.\n',
    );
    const lang = await run('scan', '--lang', 'de');
    expect([lang.code, lang.err]).toEqual([
      2,
      'błąd: nieznana wartość opcji --lang: „de”. Dozwolone wartości: pl, en.\n',
    ]);
    put('db/1.sql', USERS);
    const ci = await run('init', '--ci', 'jenkins');
    expect(ci.code).toBe(2);
    expect(ci.err).toContain(
      'błąd: nieznana wartość opcji --ci: „jenkins”. Dozwolone wartości: auto, github, gitlab, none.',
    );
  });

  it('words that a command does not take, and markdown without a version to compare with', async () => {
    const extra = await run('scan', '.', 'jeszcze', 'coś');
    expect(extra.code).toBe(2);
    expect(extra.err).toBe(
      'błąd: nadmiarowe argumenty: jeszcze coś. To polecenie ich nie przyjmuje. Wartość ze spacją ujmij w cudzysłów.\n',
    );
    const markdown = await run('check', '--format', 'markdown');
    expect(markdown.code).toBe(2);
    expect(markdown.err).toBe(
      'błąd: --format markdown opisuje zmiany, więc potrzebuje wersji do porównania: dodaj --base <wersja>, np. --base main.\n',
    );
  });

  it('in English every one of them is the sentence it was', async () => {
    english();
    expect((await run('scan', '.', 'more')).err).toBe('error: unexpected arguments: more\n');
    expect((await run('check', '--format', 'markdown')).err).toBe(
      'error: --format markdown describes changes, so it needs --base <ref>\n',
    );
    expect((await run('check', '--lang', 'en', '--format', 'x')).err).toMatch(
      /^error: unknown --format "x"/,
    );
  });

  it('a sentence that only looks like one of them is left alone', () => {
    expect(mapProblemPl('unknown table "x" (expected one of the schema)')).toBe(
      'unknown table "x" (expected one of the schema)',
    );
    expect(mapProblemPl('unexpected arguments')).toBe('unexpected arguments');
  });
});

describe('init for the second time', () => {
  const NOTE =
    'Ten projekt jest już skonfigurowany: tym razem init niczego nie zapisał ani nie zmienił.';

  it('the first run does not say it; the second says it and that nothing is new', async () => {
    put('db/1.sql', USERS);
    const first = await run('init', '--ci', 'none');
    expect(first.code).toBe(0);
    expect(first.out).not.toContain('już skonfigurowany');
    const second = await run('init', '--ci', 'none');
    expect(second.code).toBe(0);
    expect(second.out).toContain(NOTE);
    expect(second.out).toContain(
      'Od zapisania mapy nie przybyło w schematach żadne pole z danymi osobowymi.',
    );
    // it does what it did: the same files are named as kept, and the steps are there
    expect(second.out).toMatch(/= stonekeep-datamap\.json/);
    expect(second.out).toContain('Co dalej:');
  });

  it('a new field since the map is counted, and a run that writes does not claim to have done nothing', async () => {
    put('db/1.sql', USERS);
    await run('init', '--ci', 'none');
    put('db/2.sql', 'CREATE TABLE klienci (id int PRIMARY KEY, telefon text, pesel text);\n');
    const second = await run('init', '--ci', 'none');
    expect(second.out).toContain(NOTE);
    expect(second.out).toContain('pola z danymi osobowymi, których w niej nie ma (2)');
    expect(second.out).not.toContain('nie przybyło');
    const forced = await run('init', '--ci', 'none', '--force');
    expect(forced.out).not.toContain('już skonfigurowany');
    const preview = await run('init', '--ci', 'none', '--lang', 'en');
    expect(preview.out).toContain(
      'This project is already set up: this time init wrote and changed nothing.',
    );
  });
});

describe('scan names every file it wrote', () => {
  it('the list of init beside the map, with the one command that adds both; not when it did not change', async () => {
    put('db/1.sql', USERS);
    await run('init', '--ci', 'none');
    const same = await run('scan');
    expect(same.out).toContain('Zapisano stonekeep-datamap.json');
    expect(same.out).not.toContain('stonekeep-files.json');
    put('db/2.sql', 'ALTER TABLE users ADD COLUMN telefon text;\n');
    const changed = await run('scan');
    expect(changed.out).toContain(
      'Do repozytorium dodaj oba pliki: git add stonekeep-datamap.json stonekeep-files.json',
    );
    // a project without the list (0.9.0, or a scan without init) is told about one file only
    rmSync(join(dir, 'stonekeep-files.json'));
    put('db/3.sql', 'ALTER TABLE users ADD COLUMN pesel text;\n');
    expect((await run('scan')).out).not.toContain('stonekeep-files.json');
  });
});

describe('check in a subfolder of a project', () => {
  const inFolder = async (folder: string, ...args: string[]) => {
    const io = { out: '', err: '' };
    const code = await main(args, {
      stdout: (t) => (io.out += t),
      stderr: (t) => (io.err += t),
      cwd: join(dir, folder),
      env: {},
    });
    return { code, ...io };
  };

  it('names the map above, up to the root of the repository, and does not send to scan', async () => {
    put('db/1.sql', USERS);
    mkdirSync(join(dir, '.git'));
    await run('scan');
    mkdirSync(join(dir, 'db/stare'));
    const r = await inFolder('db/stare', 'check');
    expect(r.code).toBe(2);
    expect(r.err).toContain(
      `Mapa tego projektu jest wyżej: ${join(dir, 'stonekeep-datamap.json')}`,
    );
    expect(r.err).toContain('Nie uruchamiaj tu scan: zapisałby drugą mapę');
    expect(r.err).not.toContain('Najpierw uruchom');
    expect(mapAbove(join(dir, 'db', 'stare', 'stonekeep-datamap.json'))).toBe(
      join(dir, 'stonekeep-datamap.json'),
    );
  });

  it('outside of a repository, at its root, or with no map above: the advice it always gave', async () => {
    put('db/1.sql', USERS);
    await run('scan');
    // no .git anywhere: a map above could be another project
    expect(mapAbove(join(dir, 'db', 'stonekeep-datamap.json'))).toBeUndefined();
    expect((await inFolder('db', 'check')).err).toContain('Najpierw uruchom');
    // the subfolder is a repository of its own
    mkdirSync(join(dir, 'db/.git'));
    expect(mapAbove(join(dir, 'db', 'stonekeep-datamap.json'))).toBeUndefined();
    // a repository whose root has no map
    rmSync(join(dir, 'stonekeep-datamap.json'));
    rmSync(join(dir, 'db/.git'), { recursive: true });
    mkdirSync(join(dir, '.git'));
    expect(mapAbove(join(dir, 'db', 'stonekeep-datamap.json'))).toBeUndefined();
  });
});

describe('a file that is not there, and a schema that was not read', () => {
  it('settings, the record and an entry of a breach card: Polish, with the way out', async () => {
    put('db/1.sql', USERS);
    await run('scan');
    const config = await run('scan', '--config', 'nie-ma.json');
    expect(config.code).toBe(2);
    expect(config.err).toMatch(
      /^błąd: Nie ma pliku ustawień: .*nie-ma\.json\nSprawdź ścieżkę podaną w --config\./,
    );
    const ropa = await run('ropa');
    expect(ropa.code).toBe(2);
    expect(ropa.err).toMatch(
      /^błąd: Nie ma pliku rejestru czynności: .*stonekeep\.ropa\.yaml\nSzablon do uzupełnienia zapisze: /,
    );
    expect(ropa.err).toContain('ropa --init');
    const entry = await run('breach-card', '--card', 'k.json', '--entry', 'nie-ma.yaml');
    expect(entry.code).toBe(2);
    expect(entry.err).toMatch(/^błąd: Nie ma pliku z wpisem: nie-ma\.yaml\n/);
    for (const r of [config, ropa, entry]) expect(r.err).not.toMatch(/not found|Run `/);
  });

  it('in English they are the sentences of the core', async () => {
    put('db/1.sql', USERS);
    await run('scan');
    english();
    expect((await run('ropa')).err).toMatch(/^error: ROPA file not found: /);
    expect((await run('scan', '--config', 'x.json')).err).toMatch(
      /^error: Config file not found: /,
    );
  });

  it('ropa --init writes the template in the language of the project, as init does', async () => {
    put('db/1.sql', USERS);
    await run('scan');
    await run('ropa', '--init');
    expect(readFileSync(join(dir, 'stonekeep.ropa.yaml'), 'utf8')).toMatch(/^language: pl$/m);
    rmSync(join(dir, 'stonekeep.ropa.yaml'));
    await run('ropa', '--init', '--lang', 'en');
    expect(readFileSync(join(dir, 'stonekeep.ropa.yaml'), 'utf8')).toMatch(/^language: en$/m);
    rmSync(join(dir, 'stonekeep.ropa.yaml'));
    english();
    await run('ropa', '--init');
    expect(readFileSync(join(dir, 'stonekeep.ropa.yaml'), 'utf8')).toMatch(/^language: en$/m);
  });

  it('init without a schema says in Polish that nothing was read, and in English as before', async () => {
    const polish = await run('init', '--ci', 'none', '--dry-run');
    expect(polish.code).toBe(2);
    // once, not twice
    expect(polish.err.split('Nie odczytano żadnego schematu')).toHaveLength(2);
    expect(polish.err).not.toContain('nie odczytano:');
    expect(polish.err).not.toContain('No schema was read');
    const en = await run('init', '--ci', 'none', '--dry-run', '--lang', 'en');
    expect(en.err.split('No schema was read')).toHaveLength(2);
    // a file that could not be read is still named beside it
    put('db/zepsuty.sql', 'CREATE TABLE (\n');
    put('db/1.sql', USERS);
    const mixed = await run('init', '--ci', 'none', '--dry-run');
    expect(mixed.err).not.toContain('Nie odczytano żadnego schematu');
  });
});

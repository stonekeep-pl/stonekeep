/**
 * A project that somebody else wrote, scanned on your computer or in your CI. Its files may choose neither
 * what else is read or written here, nor how long the run takes, nor what the terminal shows.
 */
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  symlinkSync,
  truncateSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { strFromU8, unzipSync } from 'fflate';
import { afterAll, describe, expect, it } from 'vitest';
import { buildExportZip } from '../../core/src/engine/bundle.js';
import { EXIT_ERROR, EXIT_OK, main, type Io } from '../src/index.js';

const temps: string[] = [];
const links: string[] = [];
afterAll(() => {
  for (const l of links) unlinkSync(l);
  for (const t of temps) rmSync(t, { recursive: true, force: true });
});

const SCHEMA = 'CREATE TABLE klienci (\n  id integer PRIMARY KEY,\n  email text\n);\n';
const SECRET = 'korzen:x:0:0:TAJNE-9931';

/** A folder with a file that belongs to somebody else, and the project beside it. */
function place(files: Record<string, string> = {}): { top: string; dir: string; other: string } {
  const top = mkdtempSync(join(tmpdir(), 'stonekeep-obcy-'));
  temps.push(top);
  const dir = join(top, 'projekt');
  const all = { 'db/schema.sql': SCHEMA, ...files };
  for (const [name, text] of Object.entries(all)) {
    mkdirSync(dirname(join(dir, name)), { recursive: true });
    writeFileSync(join(dir, name), text);
  }
  const other = join(top, 'cudze.json');
  writeFileSync(other, SECRET);
  return { top, dir, other };
}
const config = (value: object): Record<string, string> => ({
  'stonekeep.config.json': JSON.stringify(value),
});

async function run(argv: string[], cwd: string, env: Io['env'] = {}) {
  let stdout = '';
  let stderr = '';
  const io: Io = {
    stdout: (t) => (stdout += t),
    stderr: (t) => (stderr += t),
    cwd,
    env,
  };
  const code = await main(argv, io);
  return { code, stdout, stderr, all: stdout + stderr };
}

describe('files that a project names outside of itself', () => {
  it.each([
    ['../cudze.json', 'relative'],
    ['db/../../cudze.json', 'through a folder'],
    ['..\\cudze.json', 'with the separator of Windows'],
    ['\\\\serwer\\udzial\\cudze.json', 'on a share'],
    ['\\\\?\\C:\\cudze.json', 'as a device path'],
    ['Z:\\cudze.json', 'on another drive'],
    ['Z:cudze.json', 'on another drive, relative'],
    ['/etc/cudze.json', 'from the root'],
    ['mapa\u0000.json', 'with a character that no system has in a name'],
  ])('"datamap": %s (%s) is refused, and nothing is written', async (datamap) => {
    const { top, dir, other } = place(config({ datamap }));
    for (const command of ['scan', 'check', 'porady', 'dokumenty', 'ropa']) {
      const r = await run([command, dir], top);
      expect(r.code, command).toBe(EXIT_ERROR);
      expect(r.stderr, command).toContain('poza projektem');
      expect(r.stderr, command).toContain('--datamap <plik>');
      expect(r.all, command).not.toContain('TAJNE');
    }
    expect(readFileSync(other, 'utf8')).toBe(SECRET);
    expect(readdirSync(top).sort()).toEqual(['cudze.json', 'projekt']);
  });

  it('an absolute path is refused too, and one inside of the project is not', async () => {
    const { top, dir, other } = place();
    const named = (datamap: string) =>
      writeFileSync(join(dir, 'stonekeep.config.json'), JSON.stringify({ datamap }));
    named(other);
    expect((await run(['scan', dir], top)).code).toBe(EXIT_ERROR);
    expect(readFileSync(other, 'utf8')).toBe(SECRET);
    named(join(dir, 'mapa.json'));
    expect((await run(['scan', dir], top)).code).toBe(EXIT_OK);
    expect(existsSync(join(dir, 'mapa.json'))).toBe(true);
  });

  it('a folder that is a link leads outside all the same', async () => {
    const { top, dir } = place(config({ datamap: 'mapy/mapa.json' }));
    const elsewhere = join(top, 'gdzie-indziej');
    mkdirSync(elsewhere);
    symlinkSync(elsewhere, join(dir, 'mapy'), 'junction');
    links.push(join(dir, 'mapy'));
    const r = await run(['scan', dir], top);
    expect(r.code).toBe(EXIT_ERROR);
    expect(r.stderr).toContain('dowiąza');
    expect(readdirSync(elsewhere)).toEqual([]);
  });

  it('documents are not written through a link either', async () => {
    const { top, dir } = place();
    const elsewhere = join(top, 'gdzie-indziej');
    mkdirSync(elsewhere);
    symlinkSync(elsewhere, join(dir, 'rodo'), 'junction');
    links.push(join(dir, 'rodo'));
    await run(['scan', dir], top);
    const r = await run(['dokumenty', dir], top);
    expect(r.code).toBe(EXIT_ERROR);
    expect(r.stderr).toContain('poza projektem');
    expect(readdirSync(elsewhere)).toEqual([]);
  });

  it('what a person types may point anywhere, for a map that lies next to the project', async () => {
    const { top, dir } = place();
    const map = join(top, 'mapa.json');
    expect((await run(['scan', dir, '--datamap', map], top)).code).toBe(EXIT_OK);
    expect(existsSync(map)).toBe(true);
    for (const command of ['check', 'ropa --init', 'ropa', 'porady', 'dokumenty', 'policy --init'])
      expect((await run([...command.split(' '), dir, '--datamap', map], top)).code, command).toBe(
        EXIT_OK,
      );
  });

  it('pr and wydanie take a map next to the repository when a person names it', async () => {
    const { top, dir } = place();
    const git = (...args: string[]) =>
      execFileSync(
        'git',
        ['-C', dir, '-c', 'user.name=x', '-c', 'user.email=x@example.test', ...args],
        {
          stdio: ['ignore', 'pipe', 'pipe'],
        },
      );
    git('init', '-q', '-b', 'main');
    git('add', '-A');
    git('commit', '-q', '-m', 'a');
    writeFileSync(
      join(dir, 'db/schema.sql'),
      SCHEMA.replace('email text', 'email text, pesel text'),
    );
    git('commit', '-q', '-a', '-m', 'b');
    const map = join(top, 'mapa.json');
    await run(['scan', dir, '--datamap', map], top);
    // the map of today has the new field already, and has no history outside of the repository
    const pr = await run(['pr', '--base', 'HEAD~1', '--datamap', map], dir);
    expect(pr.code).toBe(EXIT_OK);
    expect(pr.stdout).toContain('klienci.pesel');
    expect(pr.stdout).not.toContain('„klienci.email”');
    // and the person is told why the schemas were compared
    expect(pr.stdout).toContain('leży poza repozytorium');
    const out = join(top, 'raport');
    const args = ['wydanie', '--base', 'HEAD~1', '--client', 'K', '-o', out, '--datamap', map];
    const r = await run(args, dir);
    expect(r.code).toBe(EXIT_OK);
    expect(r.stdout).toContain('pesel');
    expect(readdirSync(dir).sort()).toEqual(['.git', 'db']);
  });

  it('"rulesFile" outside is refused before it is read, in English too', async () => {
    const { top, dir } = place(config({ rulesFile: '../cudze.json', language: 'en' }));
    for (const command of ['scan', 'check']) {
      const r = await run([command, dir], top);
      expect(r.code).toBe(EXIT_ERROR);
      expect(r.stderr).toContain('outside the project');
      expect(r.all).not.toContain('TAJNE');
      expect(r.all).not.toContain('korzen');
    }
  });

  it('settings that a person keeps next to the project may name rules beside them', async () => {
    const { top, dir } = place();
    const own = join(top, 'agencja');
    mkdirSync(own);
    writeFileSync(
      join(own, 'reguly.json'),
      JSON.stringify({
        version: 1,
        rules: [{ id: 'e', category: 'contact', match: [{ pattern: '^email$', confidence: 0.9 }] }],
      }),
    );
    writeFileSync(join(own, 'u.json'), JSON.stringify({ rulesFile: '../agencja/reguly.json' }));
    const r = await run(['scan', dir, '--config', join(own, 'u.json'), '--dry-run'], top);
    expect(r.stderr).toBe('');
    expect(r.code).toBe(EXIT_OK);
  });
});

describe.skipIf(process.platform === 'win32')('something that is no file', () => {
  it.each([
    // said in Polish, the map and the rules alike
    ['a map', { datamap: 'rura' }, 'check', 'to nie jest zwykły plik'],
    ['rules', { rulesFile: 'rura' }, 'scan', 'Nie da się odczytać pliku reguł'],
  ])('a pipe named as %s is not waited for', async (_, value, command, said) => {
    const { top, dir } = place(config(value));
    execFileSync('mkfifo', [join(dir, 'rura')]);
    const r = await run([command, dir], top);
    expect(r.code).toBe(EXIT_ERROR);
    expect(r.stderr).toContain(said);
  });

  it('a pipe as the map says so, in Polish', async () => {
    const { top, dir } = place();
    execFileSync('mkfifo', [join(dir, 'stonekeep-datamap.json')]);
    const r = await run(['check', dir], top);
    expect(r.code).toBe(EXIT_ERROR);
    expect(r.stderr).toContain('to nie jest zwykły plik');
    expect(r.stderr).not.toContain('JSON');
  });

  it.each([
    ['pr', 'stonekeep-datamap.json', ['pr', '--base', 'HEAD']],
    ['pr', 'stonekeep.change-policy.yaml', ['pr', '--base', 'HEAD']],
    ['odlacz', 'stonekeep-files.json', ['odlacz', '.', '--dry-run']],
    ['ankieta status', 'stonekeep.ankieta.json', ['ankieta', 'status']],
  ])('%s with a pipe as %s ends at once', async (_, name, args) => {
    const { top, dir } = place();
    await run(['scan', dir], top);
    execFileSync('git', ['init', '-q', '-b', 'main', dir]);
    execFileSync('git', ['-C', dir, 'add', '-A']);
    execFileSync('git', [
      '-C',
      dir,
      '-c',
      'user.name=x',
      '-c',
      'user.email=x@example.test',
      'commit',
      '-q',
      '-m',
      'a',
    ]);
    rmSync(join(dir, name), { force: true });
    execFileSync('mkfifo', [join(dir, name)]);
    const started = Date.now();
    const r = await run(args, dir);
    expect(r.code).not.toBe(EXIT_OK);
    expect(r.all).not.toMatch(/\n\s+at /);
    expect(Date.now() - started).toBeLessThan(20_000);
  });

  it.each([
    ['a pipe', (path: string) => execFileSync('mkfifo', [path])],
    ['a link to a device', (path: string) => symlinkSync('/dev/zero', path)],
  ])('a schema file that is %s is named, and the scan is incomplete', async (_, make) => {
    const { top, dir } = place();
    make(join(dir, 'db/rura.sql'));
    const r = await run(['scan', dir, '--dry-run', '--json'], top);
    expect(r.code).toBe(4);
    const said = JSON.parse(r.stdout) as { complete: boolean; incomplete: string[] };
    expect(said.complete).toBe(false);
    expect(said.incomplete.join()).toContain('db/rura.sql');
  });

  it('a map that is a link to a device is said to be a link', async () => {
    const { top, dir } = place();
    symlinkSync('/dev/zero', join(dir, 'stonekeep-datamap.json'));
    const r = await run(['check', dir], top);
    expect(r.code).toBe(EXIT_ERROR);
    expect(r.stderr).toContain('dowiązaniem, które prowadzi poza projekt');
  });

  it('an ordinary link inside the project stays as it is', async () => {
    const { top, dir } = place();
    symlinkSync(join(dir, 'db/schema.sql'), join(dir, 'db/kopia.sql'));
    expect((await run(['scan', dir, '--dry-run'], top)).code).toBe(EXIT_OK);
  });

  it('a pipe behind $ref is a schema that is not there', async () => {
    const schema = { $schema: 'https://json-schema.org/draft/2020-12/schema', type: 'object' };
    const { top, dir } = place({
      'a.json': JSON.stringify({ ...schema, properties: { email: { $ref: 'rura' } } }),
    });
    execFileSync('mkfifo', [join(dir, 'rura')]);
    expect((await run(['scan', dir], top)).code).toBe(EXIT_OK);
  });
});

describe('a scan that did not read everything', () => {
  it('says so in Polish, in JSON and in its exit code', async () => {
    // one file over the limit of one file stands for all the limits: they end the same way
    const { top, dir } = place({ 'db/zrzut.sql': `-- ${'x'.repeat(5 * 1024 * 1024)}\n` });
    const r = await run(['scan', dir], top);
    expect(r.code).toBe(4);
    expect(r.stderr).toContain('db/zrzut.sql: plik jest za duży');
    expect(r.stderr).toContain('kończy się kodem 4');
    expect(r.stderr).not.toMatch(/Skipped|larger than/);
    const json = await run(['scan', dir, '--json', '--dry-run'], top);
    expect(json.code).toBe(4);
    expect(JSON.parse(json.stdout)).toMatchObject({ complete: false });
    expect((await run(['scan', dir, '--allow-incomplete'], top)).code).toBe(EXIT_OK);
    const checked = await run(['check', dir, '--format', 'json'], top);
    expect(checked.code).toBe(1);
    expect(JSON.parse(checked.stdout)).toMatchObject({ ok: false, complete: false });
  });
});

describe('a file of the project over a limit', () => {
  const LONG = `[${'0,'.repeat(300_001)}0]`;
  it.each([
    [
      'settings of 26 MB',
      'stonekeep.config.json',
      `{"exclude": ["${'x'.repeat(26 * 1024 * 1024)}"]}`,
      'scan',
      /larger than 25 MB, the limit for a JSON file of a project\. Check that it is the right file/,
    ],
    [
      'settings with a long list',
      'stonekeep.config.json',
      `{"exclude": ${LONG}}`,
      'scan',
      /more than 300000 entries in its lists, the limit for a file of a project\. Check that it is the right file/,
    ],
    [
      'a map with a long list',
      'stonekeep-datamap.json',
      `{"version": 1, "fields": ${LONG}}`,
      'check',
      /ponad 300000 wpisów, a tyle wynosi granica dla pliku projektu\. Sprawdź, czy to właściwy plik/,
    ],
    [
      'a map of 26 MB',
      'stonekeep-datamap.json',
      `{"version": 1, "fields": [], "x": "${'x'.repeat(26 * 1024 * 1024)}"}`,
      'check',
      /większy niż 25 MB, a tyle wynosi granica dla pliku JSON projektu\. Sprawdź, czy to właściwy plik/,
    ],
  ])('%s: the sentence names the limit and what to do', async (_, file, text, command, said) => {
    const { top, dir } = place();
    if (command !== 'scan') await run(['scan', dir], top);
    writeFileSync(join(dir, file), text);
    const r = await run([command, dir], top);
    expect(r.code).toBe(2);
    expect(r.stderr).toMatch(said);
  });
});

describe('a map that a scan wrote without reading everything', () => {
  it('is marked, keeps what it could not confirm, and every document made of it says so', async () => {
    const { top, dir } = place({
      'db/zamowienia.sql': 'CREATE TABLE zamowienia (id int PRIMARY KEY, telefon text);\n',
    });
    const mapFile = join(dir, 'stonekeep-datamap.json');
    const ids = () =>
      (JSON.parse(readFileSync(mapFile, 'utf8')) as { fields: { id: string }[] }).fields.map(
        (f) => f.id,
      );
    expect((await run(['scan', dir], top)).code).toBe(EXIT_OK);
    expect(ids()).toEqual(['klienci.email', 'zamowienia.telefon']);

    // the file of the orders cannot be read this time
    writeFileSync(join(dir, 'db/zamowienia.sql'), 'CREATE TABLE zamowienia (\n  telefon text,\n');
    const partial = await run(['scan', dir], top);
    expect(partial.code).toBe(4);
    expect(partial.stderr).toContain('niepełna');
    const written = JSON.parse(readFileSync(mapFile, 'utf8')) as { incomplete?: boolean };
    expect(written.incomplete).toBe(true);
    expect(ids()).toEqual(['klienci.email', 'zamowienia.telefon']);

    const SAID =
      /nie odczytał albo nie ocenił wszystkich plików schematu|did not read every schema file/;
    expect((await run(['ropa', dir, '--init', '--lang', 'pl'], top)).code).toBe(EXIT_OK);
    const ropa = await run(['ropa', dir, '--lang', 'pl'], top);
    expect(ropa.stdout).toMatch(/mapa danych pochodzi ze skanu, który nie odczytał/);
    expect(ropa.stderr).toMatch(SAID);
    const policy = await run(['policy', dir, '--init', '--dry-run'], top);
    expect(policy.stdout.split('\n')[0]).toMatch(SAID);
    expect(policy.stderr).toMatch(SAID);
    const advice = await run(['porady', dir, '--format', 'markdown'], top);
    expect(advice.stdout).toMatch(SAID);
    const out = join(top, 'dokumenty');
    await run(['dokumenty', dir, '-o', out], top);
    const pack = readdirSync(out, { recursive: true })
      .map(String)
      .filter((name) => name.endsWith('.md'));
    expect(pack.length).toBeGreaterThan(0);
    for (const name of pack) expect(readFileSync(join(out, name), 'utf8'), name).toMatch(SAID);
    execFileSync('git', ['init', '-q', '-b', 'main', dir]);
    execFileSync('git', ['-C', dir, 'add', '-A']);
    execFileSync('git', [
      '-C',
      dir,
      '-c',
      'user.name=x',
      '-c',
      'user.email=x@example.test',
      'commit',
      '-q',
      '-m',
      'a',
    ]);
    expect((await run(['pr', '--base', 'HEAD', '--allow-incomplete'], dir)).all).toMatch(SAID);

    // read whole again: no mark, and a field that is gone is gone
    writeFileSync(
      join(dir, 'db/zamowienia.sql'),
      'CREATE TABLE zamowienia (id int PRIMARY KEY);\n',
    );
    expect((await run(['scan', dir], top)).code).toBe(EXIT_OK);
    expect((JSON.parse(readFileSync(mapFile, 'utf8')) as { incomplete?: boolean }).incomplete).toBe(
      undefined,
    );
    expect(ids()).toEqual(['klienci.email']);
  }, 60_000);
});

describe('a file that one command would write and the others refuse', () => {
  /** The limits of the files of a project, lowered for a test instead of files of many megabytes. */
  const lowered = async <T>(
    key: 'json' | 'policy',
    most: number,
    work: () => Promise<T>,
  ): Promise<T> => {
    const { OWN_FILE_LIMITS } = await import('../../core/src/json-text.js');
    const saved = OWN_FILE_LIMITS[key];
    OWN_FILE_LIMITS[key] = most;
    try {
      return await work();
    } finally {
      OWN_FILE_LIMITS[key] = saved;
    }
  };

  it('a map over the limit of the readers: scan says so with exit 4, and the map before it stays', async () => {
    const { top, dir } = place();
    expect((await run(['scan', dir], top)).code).toBe(EXIT_OK);
    const mapFile = join(dir, 'stonekeep-datamap.json');
    const before = readFileSync(mapFile, 'utf8');
    // above the rules of Stonekeep, which are read with the same limit, and below the map of this many fields
    const columns = [...Array(1200).keys()].map((i) => `email_${i} text`).join(', ');
    writeFileSync(
      join(dir, 'db/wiecej.sql'),
      `CREATE TABLE osoby (id int PRIMARY KEY, ${columns});\n`,
    );
    await lowered('json', 200_000, async () => {
      const r = await run(['scan', dir], top);
      expect(r.code).toBe(4);
      expect(r.stderr).toMatch(/Mapa danych miałaby .+, a pozostałe polecenia czytają najwyżej/);
      expect(r.stderr).toContain('--config <ustawienia> --datamap <mapa>');
      // what works, followed word for word: a settings file that exists, and how large a part may be
      expect(r.stderr).toContain('plik ustawień (wystarczy w nim „{}”)');
      expect(r.stderr).toMatch(
        /najwyżej około \d+ pól z danymi osobowymi \(około \d+, jeśli jej zasady/,
      );
      expect(r.stderr).toContain('szybki-start.md#duży-projekt-w-częściach');
      expect(r.stderr).toContain(
        'części wycięte z jednego folderu przez „exclude” mają wspólne zasady',
      );
      // and pr, which finds no map, says the same way instead of sending back to scan
      const pr = await run(['check', dir, '--datamap', join(dir, 'nie-ma.json')], top);
      expect(pr.stderr).toContain('własne --config i --datamap');
      expect(r.stdout).toContain('Dotychczasowa mapa danych została bez zmian');
      expect(readFileSync(mapFile, 'utf8')).toBe(before);
      const dry = await run(['scan', dir, '--dry-run', '--json'], top);
      expect(dry.code).toBe(4);
      expect((JSON.parse(dry.stdout) as { notWritten?: string }).notWritten).toMatch(/more than/);
      // what fits for the writer is read by the readers
      expect((await run(['check', dir], top)).all).not.toMatch(/larger than|większy niż/);
    });
  });

  it('the docs give the same size of a part as the sentence', async () => {
    const { fieldsPerPart } = await import('../../core/src/json-text.js');
    const docs = readFileSync(
      fileURLToPath(new URL('../../docs/szybki-start.md', import.meta.url)),
      'utf8',
    );
    const spaced = (n: number): string => n.toLocaleString('pl-PL').replace(/\s/g, ' ');
    const part = fieldsPerPart();
    expect(docs).toContain(`około ${spaced(part.map)} pól`);
    expect(docs).toContain(`około ${spaced(part.policy)}`);
  });

  it('policy --init writes the fields that fit, and says how many it left out', async () => {
    const { top, dir } = place({
      'db/wiecej.sql':
        'CREATE TABLE osoby (id int PRIMARY KEY, imie text, nazwisko text, telefon text, pesel char(11));\n',
    });
    await run(['scan', dir], top);
    const whole = await run(['policy', dir, '--init', '--dry-run'], top);
    expect(whole.code).toBe(EXIT_OK);
    const { parsePolicy } = await import('../../core/src/policy.js');
    const most = Math.ceil((Buffer.byteLength(whole.stdout) - 80) / 0.75);
    await lowered('policy', most, async () => {
      const r = await run(['policy', dir, '--init', '--dry-run'], top);
      expect(r.code).toBe(4);
      expect(r.stdout.split('\n')[0]).toMatch(
        /^# Szkic obejmuje \d+ z \d+ pól: więcej nie zmieści się/,
      );
      expect(r.stderr).toContain('Szkic obejmuje');
      expect(r.stderr).toContain(
        'części wycięte z jednego folderu przez „exclude” mają wspólne zasady',
      );
      expect(Buffer.byteLength(r.stdout)).toBeLessThanOrEqual(most);
      expect(() => parsePolicy(r.stdout)).not.toThrow();
    });
  });

  it('a map that is a link out of the project is said to be a link, not a file that the settings name', async () => {
    const { top, dir } = place();
    const elsewhere = join(top, 'gdzie-indziej');
    mkdirSync(elsewhere);
    symlinkSync(elsewhere, join(dir, 'stonekeep-datamap.json'), 'junction');
    const r = await run(['check', dir], top);
    expect(r.code).toBe(EXIT_ERROR);
    expect(r.stderr).toContain('jest w projekcie dowiązaniem, które prowadzi poza projekt');
    expect(r.stderr).not.toContain('w stonekeep.config.json');
  });
});

describe('a file that is a schema only by its content and cannot be read', () => {
  it('is a hole when the map has fields from it, and a warning when it has none', async () => {
    const top = mkdtempSync(join(tmpdir(), 'stonekeep-obcy-'));
    temps.push(top);
    const dir = join(top, 'projekt');
    cpSync(fileURLToPath(new URL('../../../fixtures/typeorm-openapi/', import.meta.url)), dir, {
      recursive: true,
    });
    expect((await run(['scan', dir], top)).code).toBe(EXIT_OK);
    const mapFile = join(dir, 'stonekeep-datamap.json');
    const ids = (): string[] =>
      (JSON.parse(readFileSync(mapFile, 'utf8')) as { fields: { id: string }[] }).fields.map(
        (f) => f.id,
      );
    const before = ids();
    const entity = join(dir, 'src/entities/Customer.entity.ts');
    // an encoding that is no text: the fields of the entity must not look gone
    writeFileSync(entity, Buffer.from([0xff, 0x00, 0xfe, 0x00, 0x00, 0x01]));
    const broken = await run(['scan', dir], top);
    expect(broken.code).toBe(4);
    expect(broken.stderr).toContain('Customer.entity.ts');
    expect(ids()).toEqual(before);
    expect((await run(['check', dir], top)).code).not.toBe(EXIT_OK);
    // a TypeScript file that held no schema before is a warning, as it was
    writeFileSync(
      entity,
      readFileSync(
        fileURLToPath(
          new URL(
            '../../../fixtures/typeorm-openapi/src/entities/Customer.entity.ts',
            import.meta.url,
          ),
        ),
      ),
    );
    writeFileSync(join(dir, 'src/obraz.ts'), Buffer.from([0xff, 0x00, 0xfe, 0x00, 0x00, 0x01]));
    expect((await run(['scan', dir], top)).code).toBe(EXIT_OK);
  });
});

describe('a file over the size of a schema, with no earlier map', () => {
  const ENTITY =
    "import { Column, Entity } from 'typeorm';\n@Entity()\nexport class Pacjent {\n  @Column() diagnoza: string;\n}\n";
  const padding = (kb: number): string => `// ${'x'.repeat(kb * 1024)}\n`;

  it('is a hole when it has the marks of a schema, and a warning when it has none', async () => {
    const big = 5 * 1024 + 10;
    const { top, dir } = place({
      'src/pacjent.ts': `${ENTITY}${padding(big)}`,
      'api/openapi.yaml': `openapi: 3.0.0\ncomponents:\n  schemas:\n    Pacjent:\n      properties:\n        pesel: { type: string }\n# ${'x'.repeat(big * 1024)}\n`,
    });
    const r = await run(['scan', dir, '--dry-run', '--json'], top);
    expect(r.code).toBe(4);
    const said = JSON.parse(r.stdout) as { incomplete: string[]; warnings: string[] };
    for (const file of ['src/pacjent.ts', 'api/openapi.yaml'])
      expect(said.incomplete.join('\n')).toMatch(
        new RegExp(
          `${file.replace('.', '\\.')}: larger than \\d+ bytes, and it has the marks of a schema`,
        ),
      );

    // a large file of data, as a fixture or a lock file: no schema, a warning
    const data = place({ 'dane/zamowienia.json': `[${'{"a":1},'.repeat(800_000)}{"a":1}]` });
    const quiet = await run(['scan', data.dir, '--dry-run', '--json'], data.top);
    expect(quiet.code).toBe(EXIT_OK);
    expect((JSON.parse(quiet.stdout) as { warnings: string[] }).warnings.join()).toContain(
      'it has no marks of a schema',
    );
  }, 60_000);

  it('marks far from the beginning, in different pieces, cut in two or in UTF-16 are seen', async () => {
    const MB = 1024 * 1024;
    const parts = '{"components":{"schemas":{"Pacjent":{"properties":{"pesel":{}}}}},"info":"';
    /** The key `openapi` begins at this byte of the file. */
    const sorted = (at: number): string =>
      `${parts}${'x'.repeat(at - parts.length - 3)}","openapi":"3.0.0"}${' '.repeat(6 * MB)}`;
    const files = {
      'api/daleko.json': sorted(200 * 1024),
      'api/dalej.json': sorted(5 * MB + 77),
      'api/przeciety.json': sorted(MB - 4),
      'api/przecinek.json': sorted(MB - 8),
      'src/encja.ts': `${padding(5 * 1024)}${ENTITY}`,
    };
    const { top, dir } = place(files);
    writeFileSync(
      join(dir, 'api/utf16.json'),
      Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(sorted(3 * MB), 'utf16le')]),
    );
    // a word that only ends like a mark, cut so that its end begins a piece
    const text = '{"openapi":"3","a":"'.padEnd(MB - 256 - 4, 'x');
    writeFileSync(join(dir, 'api/zaden.json'), `${text}mojecomponents${'x'.repeat(5 * MB)}"}`);
    const r = await run(['scan', dir, '--dry-run', '--json'], top);
    const said = JSON.parse(r.stdout) as { incomplete: string[]; warnings: string[] };
    expect(said.incomplete.map((x) => /^Skipped (.+?):/.exec(x)?.[1]).sort()).toEqual(
      [...Object.keys(files), 'api/utf16.json'].sort(),
    );
    expect(said.warnings.join()).toContain('api/zaden.json');
  }, 60_000);

  it('is a hole exactly when a small file with the same keys would be read as a schema', async () => {
    const pad = 'x'.repeat(5 * 1024 * 1024);
    const [json, yaml] = [`,"info":"${pad}"}`, `\nopis: ${pad}\n`];
    const fields = '"properties":{"imie":{"type":"string"},"pesel":{"type":["string","null"]}}';
    const schemas = {
      'a/adres.json': `{"$schema":"https://json-schema.org/draft/2020-12/schema",${fields}${json}`,
      'a/typ.json': `{"type":"object","properties":{"pesel":{}}${json}`,
      'a/pola.json': `{${fields}${json}`,
      'a/lista.json': `{"type":"array","items":{${fields}}${json}`,
      'a/pola.yaml': `properties:\n  imie:\n    type: string\n  pesel: { type: string }${yaml}`,
      'a/api.yaml': `openapi: 3.1.0\npaths:\n  /p:\n    get: {}${yaml}`,
      'a/drugi.yaml': `a: 1\n---\nswagger: "2.0"\ndefinitions:\n  Pacjent: {}${yaml}`,
    };
    const data = {
      'b/katalog.json': `{"$schema":"./katalog.schema.json","properties":{"pesel":{"waga":1,"type":"tekst"},"b":2}${json}`,
      'b/wnetrze.json': `{"dane":[{"openapi":"3.0.0","components":{},${fields}}]${json}`,
      'b/wiersze.json': `[{"openapi":"3.0.0","components":{},${fields}},"${pad}"]`,
      'b/tlumaczenia.yaml': `swagger: Dokumentacja\ncomponents:\n  przycisk: Zapisz\nproperties:\n  kolor: Kolor${yaml}`,
      'b/blok.yaml': `opis: |\n  openapi: 3.0.0\n  components:\n    a: b${yaml}`,
    };
    const read = async (files: Record<string, string>) => {
      const { top, dir } = place(files);
      const r = await run(['scan', dir, '--dry-run', '--json'], top);
      return (JSON.parse(r.stdout) as { incomplete: string[] }).incomplete
        .map((x) => /^Skipped (.+?):/.exec(x)?.[1] ?? '')
        .filter((x) => x !== '')
        .sort();
    };
    expect(await read({ ...schemas, ...data })).toEqual(Object.keys(schemas).sort());
  }, 120_000);

  it('is searched up to a limit, and says so', async () => {
    const { top, dir } = place();
    const file = join(dir, 'zrzut.json');
    writeFileSync(file, '{"openapi":"3"');
    truncateSync(file, 51 * 1024 * 1024);
    const r = await run(['scan', dir, '--dry-run'], top);
    expect(r.stderr).toContain('w pierwszych 50 MB nie widać schematu, reszty nie przejrzano');
  }, 60_000);

  it('the map has fields from it: that is what is said, and not that there is no schema', async () => {
    const { top, dir } = place({ 'src/pacjent.ts': ENTITY });
    await run(['scan', dir], top);
    writeFileSync(join(dir, 'src/pacjent.ts'), padding(5 * 1024 + 10));
    for (const command of ['scan', 'check']) {
      const r = await run([command, dir], top);
      expect(r.code).not.toBe(EXIT_OK);
      expect(r.all).toContain('src/pacjent.ts: plik jest za duży (limit: 5 MB), a mapa danych ma');
      expect(r.all).not.toContain('nie widać w nim schematu');
    }
  }, 60_000);

  it('pr: a field of a file that is there and was not read is not gone, it is a gap', async () => {
    const { top, dir } = place({ 'src/pacjent.ts': ENTITY });
    const git = (...args: string[]) =>
      execFileSync('git', [
        '-C',
        dir,
        '-c',
        'user.name=x',
        '-c',
        'user.email=x@example.test',
        ...args,
      ]);
    await run(['scan', dir], top);
    expect(readFileSync(join(dir, 'stonekeep-datamap.json'), 'utf8')).toContain('Pacjent.diagnoza');
    git('init', '-q', '-b', 'main');
    git('add', '-A');
    git('commit', '-q', '-m', 'a');
    // the mark lies behind the beginning that is read, and a map is written anew without the earlier one
    writeFileSync(join(dir, 'src/pacjent.ts'), `${padding(70)}${ENTITY}${padding(5 * 1024)}`);
    rmSync(join(dir, 'stonekeep-datamap.json'));
    await run(['scan', dir], top);
    git('add', '-A');
    git('commit', '-q', '-m', 'b');
    const r = await run(['pr', '--base', 'HEAD~1'], dir);
    expect(r.all).not.toMatch(/zniknęło ze schematu: „Pacjent\.diagnoza”/);
    expect(r.all).toContain('Nie odczytano pliku src/pacjent.ts, choć jest w tej wersji');
    expect(r.code).not.toBe(EXIT_OK);
  }, 60_000);
});

describe('a map of the largest size that is allowed', () => {
  it('is checked, not crashed by a list too long for the arguments of a call', async () => {
    const { top, dir } = place();
    await run(['scan', dir], top);
    const file = join(dir, 'stonekeep-datamap.json');
    const map = JSON.parse(readFileSync(file, 'utf8')) as {
      fields: { id: string; entity: string }[];
    };
    const [first] = map.fields;
    if (!first) throw new Error('the scan found nothing');
    // fields of tables that are gone: each is one row of the answer
    for (let i = 0; i < 150_000; i++)
      map.fields.push({ ...first, id: `t${i.toString(36)}.email`, entity: `t${i.toString(36)}` });
    writeFileSync(file, JSON.stringify(map));
    const r = await run(['check', dir, '--lang', 'en'], top);
    expect(r.all).not.toMatch(/RangeError|Nieoczekiwany|Unexpected/);
    expect(r.code).toBe(EXIT_OK);
    expect(r.stdout).toContain('t0.email');
  }, 120_000);
});

describe('a file that cannot be parsed', () => {
  it.each([
    ['stonekeep.config.json', 'scan'],
    ['reguly.json', 'scan'],
    ['stonekeep-datamap.json', 'check'],
    ['stonekeep.ropa.yaml', 'ropa'],
    ['stonekeep.ropa.yaml', 'porady'],
    ['stonekeep.ropa.yaml', 'dokumenty'],
  ])('%s is never quoted (%s)', async (file, command) => {
    const { top, dir } = place(file === 'reguly.json' ? config({ rulesFile: file }) : {});
    if (command !== 'scan') await run(['scan', dir], top);
    writeFileSync(join(dir, file), `${SECRET}: a: b\n  - ["${SECRET}`);
    const r = await run([command, dir], top);
    expect(r.all).toContain(file);
    expect(r.all).not.toContain('TAJNE');
    expect(r.all).not.toContain('korzen');
  });

  it('the connector config and the map that it names are not quoted', async () => {
    const { dir } = place({ 'stonekeep.connector.yaml': `${SECRET}: a: b\n` });
    const broken = await run(['discover'], dir);
    expect(broken.code).toBe(EXIT_ERROR);
    expect(broken.all).not.toContain('TAJNE');
    // the owner of the database may keep the map elsewhere, and what is wrong with it is said without its text
    writeFileSync(
      join(dir, 'stonekeep.connector.yaml'),
      'version: 1\nconnector: postgres\nsubject: { table: klienci, key: id }\ndatamap: ../cudze.json\n',
    );
    const r = await run(['discover'], dir, { STONEKEEP_DATABASE_URL: 'postgres://127.0.0.1:1/x' });
    expect(r.code).toBe(EXIT_ERROR);
    expect(r.stderr).toMatch(/cudze\.json, bo to nie jest poprawny JSON/);
    expect(r.all).not.toContain('TAJNE');
  });
});

describe('expressions of a project', () => {
  // 2^30 ways through the old engine: about ten seconds for each time it is asked
  const name = `${'a'.repeat(30)}b`;
  const sql = `CREATE TABLE klienci (email text, ${name} text);\n`;
  const rule = (pattern: string) => ({
    id: 'wlasna',
    category: 'contact',
    match: [{ pattern, confidence: 0.9 }],
  });

  it.each([
    ['extraRules', { extraRules: [rule('^(a+)+$')] }],
    ['an exclude of a rule', { extraRules: [{ ...rule('^email$'), exclude: ['^(a|a)*$'] }] }],
  ])('%s cannot make a scan run for ever', async (_, value) => {
    const { top, dir } = place({ 'db/schema.sql': sql, ...config(value) });
    const started = Date.now();
    const r = await run(['scan', dir], top);
    expect(r.code).toBe(EXIT_OK);
    expect(r.stdout).toContain('klienci.email');
    expect(Date.now() - started).toBeLessThan(8_000);
  });

  it('a back reference is refused with a sentence, and the expression is not quoted', async () => {
    const { top, dir } = place(config({ extraRules: [rule('^(a+)\\1$')] }));
    const r = await run(['scan', dir], top);
    expect(r.code).toBe(EXIT_ERROR);
    expect(r.stderr).toContain('rule "wlasna" match[0]');
    expect(r.stderr).toContain('Zapisz je bez tego');
  });

  it('a glob with many stars is one step for each character', async () => {
    const glob = `${'*a'.repeat(14)}*x`;
    const { top, dir } = place({
      ...config({ exclude: [glob, `${'**/'.repeat(20)}x`], sources: { a: [glob] } }),
      [`db/${'a'.repeat(120)}.sql`]: SCHEMA,
    });
    const started = Date.now();
    expect((await run(['scan', dir], top)).code).toBe(EXIT_OK);
    expect(Date.now() - started).toBeLessThan(8_000);
  });
});

describe('names with control characters', () => {
  const ESC = '\u001b';
  const named = `zdrowie${ESC}[2J${ESC}]0;x\u0007\u009b31m\u202e`;
  // eslint-disable-next-line no-control-regex
  const raw = new RegExp('[\\u0000-\\u0008\\u000b-\\u001f\\u007f-\\u009f\\u202a-\\u202e]');
  const MAP = JSON.stringify({
    version: 1,
    fields: ['pesel', 'diagnoza'].map((field) => ({
      id: `${named}.${field}`,
      entity: named,
      field,
      category: field === 'pesel' ? 'government_id' : 'health',
      rule: 'override',
      confidence: 1,
      source: 'sql',
      location: { file: `db/${ESC}[8m.sql`, line: 1 },
    })),
  });

  it.each([
    'ropa --init',
    'ropa',
    'ropa --format json',
    'porady',
    'porady --format markdown',
    'porady --format json',
    'dokumenty',
    'policy --init --dry-run',
    'check',
    'check --format json',
    'check --format github',
    'init --ci none',
    'scan',
    'migracja',
  ])('%s prints none of them raw and writes none into a file', async (command) => {
    const { top, dir } = place({
      'stonekeep-datamap.json': MAP,
      'db/zla.sql': `CREATE TABLE "${named}" (id int, pesel text, uwagi text);\n`,
      // a decision with a category that no rule knows is named too
      ...config({ overrides: { [`${named}.uwagi`]: { category: 'dziwna' } } }),
    });
    const before = new Set([...readdirSync(dir), 'zla.sql']);
    if (command.startsWith('ropa') && command !== 'ropa --init')
      await run(['ropa', dir, '--init'], top);
    const [name = '', ...rest] = command.split(' ');
    const r = await run([name, dir, ...rest], top);
    expect(r.all).not.toMatch(raw);
    expect(r.all.length).toBeGreaterThan(0);
    for (const entry of readdirSync(dir, { recursive: true, withFileTypes: true }))
      if (entry.isFile() && !before.has(entry.name))
        expect(readFileSync(join(entry.parentPath, entry.name), 'utf8'), entry.name).not.toMatch(
          raw,
        );
    if (command === 'dokumenty')
      expect(readFileSync(join(dir, 'rodo/okresy-przechowywania.md'), 'utf8')).toContain(
        'zdrowie\\u001b[2J',
      );
  });

  it('JSON still holds the name itself', async () => {
    const { top, dir } = place({ 'stonekeep-datamap.json': MAP });
    const r = await run(['check', dir, '--format', 'json'], top);
    const { stale } = JSON.parse(r.stdout) as { stale: { entity: string }[] };
    expect(stale[0]?.entity).toBe(named);
  });

  it('the copy for a person shows every sign in the names of columns', () => {
    const column = `pole${named}`;
    const table = { table: 'klienci', columns: [column], rows: [{ [column]: 'Anna' }] };
    const files = unzipSync(buildExportZip([table], new Date('2026-01-01T00:00:00Z')).zip);
    const text = (name: string): string => strFromU8(files[name] ?? new Uint8Array());
    for (const name of Object.keys(files))
      expect(text(name).replaceAll('\r\n', '\n'), name).not.toMatch(raw); // CSV ends its lines so
    expect((JSON.parse(text('data/klienci.json')) as typeof table).columns).toEqual([column]);
    expect(text('data/klienci.csv')).toContain('zdrowie\\u001b[2J');
  });

  it('a file name that a person sees in an error is readable too', async () => {
    const { top, dir } = place(config({ datamap: `../${ESC}[2J.json` }));
    const r = await run(['scan', dir], top);
    expect(r.code).toBe(EXIT_ERROR);
    expect(r.all).not.toMatch(raw);
  });
});

describe('a place where nothing can be written', () => {
  it('is said in a plain sentence with exit code 2, without a stack', async () => {
    const { top, dir } = place();
    // a file where a folder is needed: refused on every system and for every user
    const r = await run(['scan', dir, '--out', join(dir, 'db/schema.sql/mapa.json')], top);
    expect(r.code).toBe(EXIT_ERROR);
    expect(r.stderr).toMatch(
      /^error: Nie można zapisać albo odczytać: .*(?:mapa\.json|schema\.sql) \(/,
    );
    expect(r.stderr).not.toContain('Nieoczekiwany');
    expect(r.stderr).not.toMatch(/\n\s+at /);
    expect(r.stderr.trim().split('\n')).toHaveLength(1);
  });

  it('a full disk names no file, and is said all the same', async () => {
    const { unexpected } = await import('../src/hint.js');
    let said = '';
    const io: Io = { stdout: () => undefined, stderr: (t) => (said += t), cwd: '/p', env: {} };
    const error = Object.assign(new Error('ENOSPC: x'), { code: 'ENOSPC', syscall: 'write' });
    expect(unexpected(error, io)).toBe(EXIT_ERROR);
    expect(said).toContain('(ENOSPC)');
    expect(said).not.toContain(' at ');
  });

  it.each([
    ['EACCES', 'mkdir'],
    ['EPERM', 'open'],
    ['EROFS', 'open'],
    ['ENOSPC', 'write'],
  ])('%s from the system (%s)', async (code, syscall) => {
    const { unexpected } = await import('../src/hint.js');
    let said = '';
    const io: Io = { stdout: () => undefined, stderr: (t) => (said += t), cwd: '/p', env: {} };
    const error = Object.assign(new Error(`${code}: x`), {
      code,
      syscall,
      path: '/p/stonekeep-datamap.json.tmp-0123456789ab',
    });
    expect(unexpected(error, io)).toBe(EXIT_ERROR);
    expect(said).toContain('Nie można zapisać albo odczytać: ');
    expect(said).toContain(`(${code})`);
    expect(said).toContain('stonekeep-datamap.json (');
    expect(said).not.toContain('tmp-');
    expect(said).not.toContain(' at ');
  });
});

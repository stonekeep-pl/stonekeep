/**
 * `stonekeep mongo`, against the stand-in driver of core/test/mongo-standin.ts. No MongoDB server was here:
 * what these tests show, they show for the stand-in. The same command with the official driver, over a
 * local imitation of the protocol, is in mongo-real-command.test.ts.
 */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { strFromU8, unzipSync } from 'fflate';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { CONFIG_YAML, SECRETS, leaked, shop } from '../../core/test/mongo-shop.js';
import { oid, standIn, type StandInCollection } from '../../core/test/mongo-standin.js';
import type { mongo } from '@stonekeep/core';
import { generalHelp } from '../src/help.js';
import { main } from '../src/index.js';
import { MONGO_DELETE_REFUSED, runMongoCommand } from '../src/mongo-commands.js';

const CHECKED_PL =
  'Uwaga: tę część sprawdzono na jednym prawdziwym serwerze, MongoDB 8.3.18 (27.12.2026), ze sterownikami mongodb 8.0.0, 7.10.1 i 6.22.0. Nie sprawdzono innych wersji serwera, zestawu replik z kilku węzłów, przełączenia na inny węzeł po awarii, shardingu, adresów mongodb+srv ani usługi Atlas, więc tam pierwszy wynik porównaj ręcznie z bazą.';
/** The field `checked` of every JSON and of the manifest: what was checked, and what was not. */
const CHECKED =
  'odczyt sprawdzono na prawdziwym serwerze MongoDB 8.3.18 (27.12.2026) ze sterownikami mongodb 8.0.0, 7.10.1 i 6.22.0; nie sprawdzono innych wersji serwera, zestawu replik z kilku węzłów, przełączenia na inny węzeł po awarii, shardingu, adresów mongodb+srv ani usługi Atlas';
/** The stand-in says it is 7.0.14 unless told otherwise, and that is not the version that was checked. */
const OTHER = 'Ten serwer podaje wersję 7.0.14, a sprawdzono tylko 8.3.18.';
const URL_ = `mongodb://czytelnik:${SECRETS.password}@db.sklep.example.pl:27017/`;

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'stonekeep-mongo-cli-'));
  writeFileSync(join(dir, 'stonekeep.mongo.yaml'), CONFIG_YAML);
});
afterEach(() => rmSync(dir, { recursive: true, force: true, maxRetries: 3 }));

interface Ran {
  code: number;
  out: string;
  err: string;
  calls: ReturnType<typeof standIn>['calls'];
  loaded: number;
}
async function run(
  argv: string[],
  options: {
    data?: Record<string, StandInCollection | mongo.Doc[]>;
    env?: Record<string, string>;
    server?: Parameters<typeof standIn>[1];
  } = {},
): Promise<Ran> {
  const { driver, calls } = standIn({ sklep: options.data ?? shop() }, options.server);
  const io = { out: '', err: '' };
  let loaded = 0;
  const code = await runMongoCommand(
    argv,
    {
      stdout: (t) => (io.out += t),
      stderr: (t) => (io.err += t),
      cwd: dir,
      env: { SKLEP_MONGO_URL: URL_, OSOBA: SECRETS.email, ...options.env },
    },
    {
      loadDriver: () => {
        loaded++;
        return Promise.resolve(driver);
      },
      now: () => new Date('2026-12-27T10:00:00Z'),
    },
  );
  return { code, ...io, calls, loaded };
}
/** Nothing printed may hold a value of a document, the key of the person or a part of the address. */
const clean = (r: Ran): void => {
  expect(leaked(r.out + r.err)).toEqual([]);
  expect(r.out + r.err).not.toMatch(/example\.pl|czytelnik|Lipowa|203\.0\.113/);
};

describe('stonekeep mongo delete', () => {
  it('is refused in one sentence before anything is loaded, read or opened', async () => {
    rmSync(join(dir, 'stonekeep.mongo.yaml'));
    const r = await run(['delete', '--subject-env', 'OSOBA', '--apply']);
    expect(r.code).toBe(5);
    expect(r.loaded).toBe(0);
    expect(r.calls).toEqual([]);
    expect(r.out).toBe('');
    expect(r.err).toBe(
      'error: Stonekeep nie usuwa jeszcze danych z MongoDB, więc niczego w tej bazie nie zmienił i wniosku osoby nie może dla niej zamknąć: dokumenty tej osoby musi usunąć administrator bazy. To decyzja, a nie brak testu: odczyt sprawdzono na prawdziwym serwerze, a usuwania z MongoDB program nie ma.\n' +
        'Co działa: „stonekeep mongo find” pokaże kolekcje i liczby dokumentów tej osoby, a „stonekeep mongo export” zapisze same dokumenty do pliku, z którym administrator może je odszukać.\n' +
        `${CHECKED_PL}\n`,
    );
    expect(MONGO_DELETE_REFUSED).not.toMatch(/[—–]/);
  });

  it('says the same to a program, and by the Polish name', async () => {
    const r = await run(['usun', '--json']);
    expect(r.code).toBe(5);
    expect(JSON.parse(r.out)).toEqual({
      adapter: 'mongodb',
      checked: CHECKED,
      deletion: 'refused',
      changed: false,
      closable: false,
    });
  });

  it('through the program itself, where no driver is installed', async () => {
    const io = { out: '', err: '' };
    const code = await main(['mongo', 'delete'], {
      stdout: (t) => (io.out += t),
      stderr: (t) => (io.err += t),
      cwd: dir,
      env: {},
    });
    expect(code).toBe(5);
    expect(io.err).toContain('Stonekeep nie usuwa jeszcze danych z MongoDB');
  });
});

describe('stonekeep mongo schema', () => {
  it('prints collections, names, types and counts, and no value', async () => {
    const r = await run(['schema']);
    expect(r.code).toBe(0);
    clean(r);
    expect(r.out).toContain('Baza MongoDB „sklep” (serwer 7.0.14): 9 kolekcji.');
    expect(r.out).toContain('klienci: kolekcja, osoby; obejrzano wszystkie dokumenty (3)');
    expect(r.out).toMatch(/ {2}wygląda na dane osobowe: .*email \(/);
    expect(r.out).toContain('  zgody.data  date  1/3');
    expect(r.out).toContain('produkty: kolekcja, bez danych osób według konfiguracji;');
    expect(r.out).toMatch(
      /logi_logowania: kolekcja, poza konfiguracją;[\s\S]*Tej kolekcji nie ma w stonekeep\.mongo\.yaml: „stonekeep mongo find” jej nie przeszuka i powie o tym\./,
    );
    expect(r.out.trimEnd().endsWith(`${CHECKED_PL} ${OTHER}`)).toBe(true);
    expect(r.out).not.toMatch(/[—–]/);
  });

  it('as JSON: the same, with what it was checked on and that this server is another version', async () => {
    const data = shop();
    data['system.views'] = [{ _id: 'sklep.v', viewOn: 'klienci' }];
    data['sesje'] = [
      { _id: 1, tokeny: { [SECRETS.token]: { ip: '203.0.113.7' }, [SECRETS.email]: {} } },
    ];
    const r = await run(['schemat', '--json'], { data });
    expect(r.code).toBe(0);
    clean(r);
    const json = JSON.parse(r.out) as {
      checked: string;
      checkedServer: string;
      driverWrittenFor: number[];
      driverRunWith: number[];
      serverVersion: string;
      collections: {
        collection: string;
        kind: string;
        read: boolean;
        role: string;
        dynamicKeys?: unknown;
        fields?: { path: string }[];
      }[];
    };
    expect(json.checked).toBe(`${CHECKED}. ${OTHER}`);
    expect(json.checkedServer).toBe('8.3.18');
    expect(json.serverVersion).toBe('7.0.14');
    expect(json.driverWrittenFor).toEqual([6, 7, 8]);
    expect(json.driverRunWith).toEqual([6, 7, 8]);
    const by = Object.fromEntries(json.collections.map((c) => [c.collection, c]));
    expect(by['system.views']).toEqual({
      collection: 'system.views',
      kind: 'system',
      role: 'outside',
      read: false,
    });
    expect(by['sesje']?.dynamicKeys).toEqual([{ under: 'tokeny', keys: 2 }]);
    expect(by['sesje']?.fields?.map((f) => f.path)).toEqual([
      '_id',
      'tokeny',
      'tokeny.*',
      'tokeny.*.ip',
    ]);
    // the collections of the server itself are not opened
    expect(r.calls.some((c) => c.collection === 'system.views')).toBe(false);
  });

  it('proposes the references that the schemas of the project name, and takes none', async () => {
    mkdirSync(join(dir, 'models'));
    writeFileSync(
      join(dir, 'models', 'zamowienie.js'),
      "const mongoose = require('mongoose');\nconst s = new mongoose.Schema({ klient: { type: mongoose.Schema.Types.ObjectId, ref: 'Klient' }, uwagi: String });\nmodule.exports = mongoose.model('Zamowienie', s);\n",
    );
    const r = await run(['schema']);
    expect(r.out).toContain(
      'To propozycja, program niczego z niej nie przyjął:\n  Zamowienie.klient -> Klient (mongoose)\n',
    );
  });
});

describe('stonekeep mongo find', () => {
  it('prints collections and counts, the questions in Polish, and that the result is not whole', async () => {
    const r = await run(['find', '--subject-env', 'OSOBA']);
    expect(r.code).toBe(4);
    clean(r);
    expect(r.out).toContain('Osoba: 1 dokument w kolekcji klienci.');
    expect(r.out).toContain(
      '  zamowienia: 2, osobno 1 wspólnych z inną osobą; klientId, kupujacy, odbiorca.email; konfiguracja każe je zachować (retain)',
    );
    expect(r.out).toContain(
      '  - opinie.autorId: 1 dokument ma tę samą wartość zapisaną w innym typie',
    );
    expect(r.out).toContain(
      '  - logi_logowania: tej kolekcji nie ma w stonekeep.mongo.yaml, a nazwy jej pól wyglądają na dane osobowe. Nie została przeszukana.',
    );
    expect(r.out).toContain(
      '  - zamowienia: 1 dokument wskazuje też inną osobę. Jest policzony osobno i nie trafiają do kopii',
    );
    expect(r.out).toContain(
      'Wynik jest niepełny: dopóki zostaje coś do wyjaśnienia, dane tej osoby mogą być także gdzie indziej.',
    );
    expect(r.out).toContain(`Usuwanie: ${MONGO_DELETE_REFUSED}`);
    expect(r.out.trimEnd().endsWith(`${CHECKED_PL} ${OTHER}`)).toBe(true);
    expect(r.out).not.toMatch(/[—–]/);
  });

  it('as JSON it never says that a request can be closed', async () => {
    const r = await run(['szukaj', '--subject-env', 'OSOBA', '--json']);
    expect(r.code).toBe(4);
    clean(r);
    const json = JSON.parse(r.out) as Record<string, unknown>;
    expect(json).toMatchObject({
      adapter: 'mongodb',
      checked: `${CHECKED}. ${OTHER}`,
      checkedServer: '8.3.18',
      serverVersion: '7.0.14',
      subjectDocuments: 1,
      complete: false,
      deletion: 'refused',
    });
    expect(JSON.stringify(json)).not.toMatch(/closable":true|"closed"|"erased"|"done"/);
  });

  it('needs the key of the person, from a variable that is set, and never both ways', async () => {
    expect((await run(['find'])).err).toBe(
      'error: Podaj klucz osoby: --subject-env <ZMIENNA> albo --subject <klucz>.\n',
    );
    expect((await run(['find', '--subject-env', 'NIKT'])).err).toBe(
      'error: Zmienna środowiskowa NIKT (klucz osoby) nie jest ustawiona.\n',
    );
    const both = await run(['find', '--subject-env', 'OSOBA', '--subject', SECRETS.email]);
    expect(both.code).toBe(2);
    clean(both);
    expect(both.loaded).toBe(0);
  });

  it('errors name the variable of the address and nothing of the address', async () => {
    const down = await run(['find', '--subject-env', 'OSOBA'], { server: { unreachable: true } });
    expect(down.code).toBe(2);
    expect(down.err).toMatch(
      /^error: Nie udało się połączyć z bazą MongoDB pod adresem ze zmiennej SKLEP_MONGO_URL\./,
    );
    clean(down);
    const unset = await run(['find', '--subject-env', 'OSOBA'], { env: { SKLEP_MONGO_URL: '' } });
    expect(unset.err).toBe(
      'error: Zmienna środowiskowa SKLEP_MONGO_URL (adres bazy MongoDB) nie jest ustawiona. Niczego nie odczytano.\n',
    );
  });

  it('a server error in the middle is said by its number, without its text', async () => {
    const data = shop();
    data['zamowienia'] = {
      docs: [],
      fails: Object.assign(new Error(`not authorized to read { email: "${SECRETS.email}" }`), {
        name: 'MongoServerError',
        code: 13,
        codeName: 'Unauthorized',
      }),
    };
    const r = await run(['find', '--subject-env', 'OSOBA', '--json'], { data });
    expect(r.code).toBe(2);
    expect(r.out).toBe('');
    expect(r.err).toBe(
      'error: MongoDB MongoServerError, code 13, Unauthorized during the search for the documents of a person\n',
    );
  });
});

describe('stonekeep mongo export', () => {
  it('writes the ZIP with her documents and says what is not in it', async () => {
    const r = await run(['export', '--subject-env', 'OSOBA', '--out', 'anna.zip']);
    expect(r.code).toBe(4);
    clean(r);
    expect(r.out).toContain('Kopię zapisano: anna.zip (6 dokumentów). Zawiera dane osoby');
    const zip = unzipSync(readFileSync(join(dir, 'anna.zip')));
    const manifest = JSON.parse(strFromU8(zip['manifest.json'] ?? new Uint8Array())) as {
      complete: boolean;
      generatedAt: string;
      leftOut: unknown;
      missing: unknown;
    };
    expect(manifest).toMatchObject({
      complete: false,
      generatedAt: '2026-12-27T10:00:00.000Z',
      missing: [{ table: 'logi_logowania' }],
      // the copy itself says how far the reading of MongoDB was checked, and that this server is another
      checked: `${CHECKED}. ${OTHER}`,
    });
    expect(strFromU8(zip['data/klienci.json'] ?? new Uint8Array())).toContain(SECRETS.email);
    expect(Object.keys(zip).join(' ')).not.toMatch(/opinie|logi/);
  });

  it('--dry-run writes nothing, and without --out nothing is read', async () => {
    const dry = await run(['kopia', '--subject-env', 'OSOBA', '--dry-run', '--out', 'anna.zip']);
    expect(dry.out).toContain(
      'Próba (--dry-run): do kopii trafiłoby 6 dokumentów. Niczego nie zapisano.',
    );
    expect(existsSync(join(dir, 'anna.zip'))).toBe(false);
    const none = await run(['export', '--subject-env', 'OSOBA']);
    expect(none.code).toBe(2);
    expect(none.err).toMatch(/^error: Podaj, gdzie zapisać kopię: --out <plik\.zip>\./);
    expect(none.loaded).toBe(0);
  });

  it('never writes over a file, and never a copy for a key that several accounts have', async () => {
    writeFileSync(join(dir, 'jest.zip'), 'x');
    const over = await run(['export', '--subject-env', 'OSOBA', '--out', 'jest.zip']);
    expect(over.code).toBe(2);
    expect(readFileSync(join(dir, 'jest.zip'), 'utf8')).toBe('x');
    const data = shop();
    (data['klienci'] as mongo.Doc[]).push({ _id: oid(4), email: SECRETS.email, nazwisko: 'Inna' });
    const two = await run(['export', '--subject-env', 'OSOBA', '--out', 'dwie.zip'], { data });
    expect(two.code).toBe(2);
    expect(two.out).toContain('Kopii nie zapisano: ten klucz ma kilka dokumentów w kolekcji osób');
    expect(existsSync(join(dir, 'dwie.zip'))).toBe(false);
    // by the id of one account it is one person
    const one = await run(
      ['export', '--subject', oid(1).toHexString(), '--key', '_id', '--out', 'jedna.zip'],
      { data },
    );
    expect(one.out).toContain('Kopię zapisano: jedna.zip');
  });

  it('nobody found: no file', async () => {
    const r = await run(['export', '--subject', 'nikt@example.org', '--out', 'pusta.zip']);
    expect(r.out).toContain('Kopii nie zapisano, bo nie ma czego zapisać.');
    expect(existsSync(join(dir, 'pusta.zip'))).toBe(false);
    expect(r.out + r.err).not.toContain('nikt@example.org');
  });
});

describe('the version of the server at hand', () => {
  it('the checked version, or none said: the sentence alone, in words, as JSON and in the copy', async () => {
    for (const server of [{ version: '8.3.18' }, { refusesBuildInfo: true }]) {
      const schema = await run(['schema'], { server });
      expect(schema.code).toBe(0);
      expect(schema.out.trimEnd().endsWith(CHECKED_PL)).toBe(true);
      expect(schema.out).not.toContain('Ten serwer podaje');
      const found = await run(['find', '--subject-env', 'OSOBA'], { server });
      expect(found.out.trimEnd().endsWith(CHECKED_PL)).toBe(true);
      const json = JSON.parse(
        (await run(['find', '--subject-env', 'OSOBA', '--json'], { server })).out,
      ) as Record<string, unknown>;
      expect(json['checked']).toBe(CHECKED);
      expect(json['checkedServer']).toBe('8.3.18');
      expect(json['serverVersion']).toBe(server.version);
      const name = `w-${server.version ?? 'brak'}.zip`;
      await run(['export', '--subject-env', 'OSOBA', '--out', name], { server });
      const manifest = JSON.parse(
        strFromU8(unzipSync(readFileSync(join(dir, name)))['manifest.json'] ?? new Uint8Array()),
      ) as { checked: string };
      expect(manifest.checked).toBe(CHECKED);
    }
  });

  it('any other version, a patch away too: one sentence more, everywhere', async () => {
    const server = { version: '8.3.19' };
    const other = 'Ten serwer podaje wersję 8.3.19, a sprawdzono tylko 8.3.18.';
    for (const argv of [['schema'], ['find', '--subject-env', 'OSOBA']]) {
      const r = await run(argv, { server });
      expect(r.out.trimEnd().endsWith(`${CHECKED_PL} ${other}`)).toBe(true);
      const json = JSON.parse((await run([...argv, '--json'], { server })).out) as Record<
        string,
        unknown
      >;
      expect(json['checked']).toBe(`${CHECKED}. ${other}`);
      expect(json['serverVersion']).toBe('8.3.19');
    }
  });
});

describe('the command itself', () => {
  it('has a Polish help that carries the sentence, and a line in the general help', async () => {
    const r = await run(['--help']);
    expect(r.code).toBe(0);
    expect(r.out).toContain(CHECKED_PL);
    expect(r.out).not.toContain('Ten serwer podaje');
    expect(r.out).toContain('npm install mongodb');
    expect(r.out).not.toMatch(/[—–]/);
    expect(generalHelp()).toMatch(/^ {2}mongo schema\|find\|export {2}Baza MongoDB: /m);
    expect((await run([])).code).toBe(2);
    expect((await run(['napraw'])).err).toMatch(/^error: nieznane polecenie po „mongo”/);
    expect((await run(['find', '--zapisz'])).code).toBe(2);
  });

  it('without the config it says where the pattern is; with --apply it refuses', async () => {
    rmSync(join(dir, 'stonekeep.mongo.yaml'));
    const r = await run(['schema']);
    expect(r.code).toBe(2);
    expect(r.err).toMatch(
      /^error: Nie ma pliku stonekeep\.mongo\.yaml\. Napisz go według wzoru z packages\/docs\/mongodb\.md/,
    );
    writeFileSync(join(dir, 'stonekeep.mongo.yaml'), CONFIG_YAML);
    const apply = await run(['find', '--subject-env', 'OSOBA', '--apply']);
    expect(apply.err).toMatch(/^error: --apply nie ma tu zastosowania/);
    expect(apply.loaded).toBe(0);
  });

  it('through the program, without the driver: says what to install and reads nothing', async () => {
    const io = { out: '', err: '' };
    const code = await main(['mongo', 'schema'], {
      stdout: (t) => (io.out += t),
      stderr: (t) => (io.err += t),
      cwd: dir,
      env: { SKLEP_MONGO_URL: URL_ },
    });
    expect(code).toBe(2);
    expect(io.err).toMatch(/Brakuje pakietu mongodb\. Niczego nie odczytano\./);
    // the newest driver that runs on this Node.js: 8 needs 22.24
    const [major = 0, minor = 0] = process.versions.node.split('.').map(Number);
    const driver = major > 22 || (major === 22 && minor >= 24) ? 8 : 7;
    expect(io.err).toContain(`npm install mongodb@${String(driver)}, potem`);
    expect(leaked(io.err)).toEqual([]);
  });
});

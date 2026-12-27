/**
 * `stonekeep mongo` with the OFFICIAL `mongodb` driver, over a socket, against the local imitation of the
 * wire protocol of core/test/mongo-wire.ts. NOT against a MongoDB server: none was at hand.
 *
 * Runs where `STONEKEEP_MONGODB_DRIVER` names a folder in which `npm install mongodb@8` was run, and is
 * skipped everywhere else.
 */
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { strFromU8, unzipSync } from 'fflate';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { SKIPPED, realDriver, toReal } from '../../core/test/mongo-real.js';
import { CONFIG_YAML, SECRETS, leaked, shop } from '../../core/test/mongo-shop.js';
import { standIn } from '../../core/test/mongo-standin.js';
import { READ_COMMANDS, wire, type Wire } from '../../core/test/mongo-wire.js';
import { mongo } from '@stonekeep/core';
import { runMongoCommand } from '../src/mongo-commands.js';

const real = realDriver();

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'stonekeep-mongo-real-'));
  writeFileSync(join(dir, 'stonekeep.mongo.yaml'), CONFIG_YAML);
});
afterEach(() => rmSync(dir, { recursive: true, force: true, maxRetries: 3 }));

interface Ran {
  code: number;
  out: string;
  err: string;
}
async function run(argv: string[], url: string, driver: () => Promise<mongo.MongoDriver>) {
  const io = { out: '', err: '' };
  const code = await runMongoCommand(
    argv,
    {
      stdout: (t) => (io.out += t),
      stderr: (t) => (io.err += t),
      cwd: dir,
      env: { SKLEP_MONGO_URL: url, OSOBA: SECRETS.email },
    },
    { loadDriver: driver, now: () => new Date('2026-12-27T10:00:00Z') },
  );
  return { code, ...io } satisfies Ran;
}

describe.skipIf(!real)(
  `stonekeep mongo with the official driver${real ? ` ${real.version}` : ''}, against a local imitation of the protocol that is not a server`,
  () => {
    if (!real) return;
    let w: Wire;
    let url: string;
    /** The driver as the program loads it for a user: by its package, version and the Node.js it needs. */
    const official = (): Promise<mongo.MongoDriver> => mongo.loadMongoDriver(real.source);
    const stand = (): Promise<mongo.MongoDriver> =>
      Promise.resolve(standIn({ sklep: shop() }).driver);

    beforeEach(async () => {
      w = await wire({
        bson: real.bson,
        databases: { sklep: toReal(real.bson, shop()) },
        users: { czytelnik: { password: SECRETS.password, role: 'read' } },
      });
      url = `mongodb://czytelnik:${SECRETS.password}@127.0.0.1:${String(w.port)}/`;
    });
    afterEach(() => w.close());

    /** Nothing but readings arrived, and nothing printed holds a value, the login or the address. */
    const readOnlyAndClean = (r: Ran): void => {
      expect(w.sent().filter((name) => !READ_COMMANDS.some((allowed) => allowed === name))).toEqual(
        [],
      );
      expect(leaked(r.out + r.err)).toEqual([]);
      expect(r.out + r.err).not.toMatch(/127\.0\.0\.1|czytelnik|Lipowa|203\.0\.113/);
      expect(r.out + r.err).not.toContain(String(w.port));
    };

    it.each([
      [['schema']],
      [['schema', '--json']],
      [['find', '--subject-env', 'OSOBA']],
      [['find', '--subject-env', 'OSOBA', '--json']],
      [['export', '--subject-env', 'OSOBA', '--dry-run']],
      [['find', '--subject', '000000000000000000000001', '--key', '_id', '--json']],
    ])('%j prints what it prints with the stand-in, word for word', async (argv) => {
      const viaDriver = await run(argv, url, official);
      const viaStandIn = await run(argv, 'mongodb://localhost/', stand);
      expect(viaDriver).toEqual(viaStandIn);
      expect(viaDriver.out.length).toBeGreaterThan(300);
      expect(viaDriver.err).toBe('');
      expect(w.sent()).toContain('listCollections');
      readOnlyAndClean(viaDriver);
    });

    it('schema: the server it names, the collections, and the sentence that says what was checked', async () => {
      const r = await run(['schema'], url, official);
      expect(r.code).toBe(0);
      expect(r.out).toContain('Baza MongoDB „sklep” (serwer 7.0.14): 9 kolekcji.');
      expect(r.out).toContain('klienci: kolekcja, osoby; obejrzano wszystkie dokumenty (3)');
      // the imitation says 7.0.14 of itself, so the output says that only 8.3.18 was checked
      expect(
        r.out
          .trimEnd()
          .endsWith(
            `${mongo.CHECKED_PL} Ten serwer podaje wersję 7.0.14, a sprawdzono tylko 8.3.18.`,
          ),
      ).toBe(true);
      expect(mongo.CHECKED_PL).toContain(
        'sprawdzono na jednym prawdziwym serwerze, MongoDB 8.3.18 (27.12.2026), ze sterownikami mongodb 8.0.0, 7.10.1 i 6.22.0',
      );
      readOnlyAndClean(r);
    });

    it('export: the copy holds her documents with their types, byte for byte the copy made with the stand-in', async () => {
      const r = await run(['export', '--subject-env', 'OSOBA', '--out', 'a.zip'], url, official);
      const s = await run(
        ['export', '--subject-env', 'OSOBA', '--out', 'b.zip'],
        'mongodb://localhost/',
        stand,
      );
      expect(r.code).toBe(4);
      expect({ ...r, out: r.out.replaceAll('a.zip', 'b.zip') }).toEqual(s);
      const [a, b] = ['a.zip', 'b.zip'].map((name) => unzipSync(readFileSync(join(dir, name))));
      expect(Object.keys(a ?? {}).sort()).toEqual(Object.keys(b ?? {}).sort());
      for (const [name, bytes] of Object.entries(a ?? {}))
        expect(strFromU8(bytes), name).toBe(strFromU8(b?.[name] ?? new Uint8Array()));
      const manifest = JSON.parse(strFromU8(a?.['manifest.json'] ?? new Uint8Array())) as {
        checked: string;
      };
      expect(manifest.checked).toBe(mongo.checkedFor('7.0.14'));
      expect(manifest.checked).not.toBe(mongo.CHECKED);
      const klienci = strFromU8(a?.['data/klienci.json'] ?? new Uint8Array());
      expect(klienci).toContain(SECRETS.email);
      expect(klienci).toContain('"$oid": "000000000000000000000001"');
      expect(strFromU8(a?.['data/zamowienia.json'] ?? new Uint8Array())).toContain(
        '"$numberDecimal": "129.90"',
      );
      readOnlyAndClean(r);
    });

    it('the loader of the program itself, placed in a project that has the driver, finds it and loads it', async () => {
      // The built loader, copied beside the `node_modules` of the driver: there it resolves `mongodb` as
      // it does in the project of a user. In this repository it finds none, on purpose.
      const dist = fileURLToPath(new URL('../../core/dist/', import.meta.url));
      const project = mkdtempSync(join(real.folder, 'stonekeep-loader-'));
      try {
        mkdirSync(join(project, 'mongo'));
        writeFileSync(join(project, 'package.json'), '{ "type": "module" }\n');
        // without the line that names a source map, which is not copied
        for (const file of ['errors.js', 'mongo/driver.js'])
          writeFileSync(
            join(project, file),
            readFileSync(join(dist, file), 'utf8').replace(/^\/\/# sourceMappingURL=.*$/m, ''),
          );
        const loader = (await import(
          pathToFileURL(join(project, 'mongo/driver.js')).href
        )) as typeof mongo;
        const loaded = await loader.loadMongoDriver();
        expect(loaded.MongoClient).toBe(real.module.MongoClient);
        expect(loaded.ObjectId).toBe(real.module.ObjectId);
      } finally {
        rmSync(project, { recursive: true, force: true, maxRetries: 3 });
      }
    });

    it('delete is refused before the driver is loaded: nothing arrives at the other side at all', async () => {
      let loaded = 0;
      const r = await run(['delete', '--subject-env', 'OSOBA', '--apply'], url, () => {
        loaded++;
        return official();
      });
      expect(r.code).toBe(5);
      expect(loaded).toBe(0);
      expect(w.commands).toEqual([]);
    });

    it('a wrong password: exit code 2, the variable is named, nothing is read', async () => {
      const wrong = url.replace(SECRETS.password, 'zle-haslo-Xx9');
      const r = await run(['schema'], wrong, official);
      expect(r.code).toBe(2);
      expect(r.out).toBe('');
      expect(r.err).toBe(
        'error: Nie udało się połączyć z bazą MongoDB pod adresem ze zmiennej SKLEP_MONGO_URL. Sprawdź adres, hasło i to, czy serwer przyjmuje połączenia z tego komputera. Niczego nie odczytano.\n',
      );
      expect(w.sent().filter((name) => !name.startsWith('sasl'))).toEqual([]);
      expect(r.err).not.toContain('zle-haslo');
    });
  },
);

// Counted as skipped in the summary of a run, with the reason in its name.
if (!real)
  it.skip(`the official mongodb driver is not here, so nothing above ran: ${SKIPPED}`, () => {
    expect(real).toBeDefined();
  });

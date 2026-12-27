/**
 * `stonekeep uslugi`: the check of an own description without any network, and the approval that a
 * person gives on this computer. Nothing here needs a database or a service.
 */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { copyStatePl } from '../src/engine-commands.js';
import { main } from '../src/index.js';

const own = {
  version: 1,
  id: 'moj-crm',
  labelPl: 'Mój CRM',
  descriptionEn: 'The CRM of the agency: the contact with this address',
  host: 'crm.example',
  auth: { kind: 'header', header: 'x-key', format: '{secret}' },
  check: { path: '/v3/account' },
  record: {
    resource: 'contact',
    labelPl: 'Kontakt w CRM',
    recordPl: 'kontakt',
    lookPl: 'Kontakty, Szukaj',
    find: {
      by: 'email',
      path: '/v3/contacts',
      query: { email: '{value}' },
      result: 'list',
      rowsAt: 'items',
      complete: true,
      fields: { id: 'contactId', value: ['email'], name: ['name'] },
    },
    manualPl: ['Usuń kontakt w panelu CRM i zapisz datę.'],
  },
  permissionsPl: ['klucz API'],
  limitsPl: ['Opis napisała agencja.'],
  docs: [{ url: 'https://crm.example/docs', checkedOn: '2026-12-27' }],
};
const YAML = (key: string): string => `version: 1
connector: postgres
subject: { table: users, key: id }
saas:
  - { type: moj-crm, apiKey: '${key}', identity: { email: { column: email }, name: { column: full_name } } }
`;

let dir: string;
let home: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'stonekeep-uslugi-'));
  home = mkdtempSync(join(tmpdir(), 'stonekeep-uslugi-home-'));
  mkdirSync(join(dir, 'stonekeep.uslugi'));
  writeFileSync(join(dir, 'stonekeep.uslugi', 'moj-crm.json'), JSON.stringify(own));
  writeFileSync(join(dir, 'stonekeep.connector.yaml'), YAML('env:USLUGA_MOJ_CRM_KEY'));
});
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
  rmSync(home, { recursive: true, force: true });
});

async function run(args: string[], answers?: string[]) {
  const io = { stdout: '', stderr: '', asked: [] as string[] };
  const code = await main(['uslugi', ...args], {
    stdout: (t) => (io.stdout += t),
    stderr: (t) => (io.stderr += t),
    cwd: dir,
    env: { STONEKEEP_CONFIG_DIR: home, USLUGA_MOJ_CRM_KEY: 'INVENTED-SECRET-VALUE' },
    ...(answers && {
      ask: (q: string) => {
        io.asked.push(q);
        return Promise.resolve(answers.shift() ?? '');
      },
    }),
  });
  return { code, ...io };
}
const store = (): string => join(home, 'zatwierdzone-uslugi.json');

describe('uslugi sprawdz', () => {
  it('a good description passes and is told what comes next', async () => {
    const r = await run(['sprawdz', 'stonekeep.uslugi/moj-crm.json']);
    expect(r.code).toBe(0);
    expect(r.stdout).toContain('opis jest poprawny');
    expect(r.stdout).toContain('env:USLUGA_MOJ_CRM_KEY');
    expect(r.stdout).toContain('stonekeep uslugi zatwierdz moj-crm');
  });

  it('a bad one is explained in Polish, exit 1; a missing file is exit 2', async () => {
    writeFileSync(
      join(dir, 'stonekeep.uslugi', 'moj-crm.json'),
      JSON.stringify({ ...own, host: 'http://crm.example' }),
    );
    const bad = await run(['sprawdz', 'stonekeep.uslugi/moj-crm.json']);
    expect(bad.code).toBe(1);
    expect(bad.stdout).toContain('błędów: 1');
    expect((await run(['sprawdz', 'nie-ma.json'])).code).toBe(2);
  });

  it('the help is Polish and names both commands', async () => {
    const r = await run(['--help']);
    expect(r.code).toBe(0);
    expect(r.stdout).toContain('stonekeep uslugi sprawdz <plik.json>');
    expect(r.stdout).toContain('stonekeep uslugi zatwierdz <id>');
  });
});

describe('uslugi zatwierdz', () => {
  it('shows where, which secrets by name and which data, asks, and writes outside the project', async () => {
    const r = await run(['zatwierdz', 'moj-crm'], ['tak']);
    expect(r.code).toBe(0);
    expect(r.asked).toHaveLength(1);
    expect(r.stdout).toContain('https://crm.example');
    expect(r.stdout).toContain('env:USLUGA_MOJ_CRM_KEY');
    expect(r.stdout).toContain('adres e-mail osoby');
    expect(r.stdout).not.toContain('INVENTED-SECRET-VALUE');
    expect(existsSync(store())).toBe(true);
    expect(readFileSync(store(), 'utf8')).not.toContain('INVENTED-SECRET-VALUE');
    // approved in this form: nothing more to ask
    const again = await run(['zatwierdz', 'moj-crm'], []);
    expect([again.code, again.asked]).toEqual([0, []]);
  });

  it('asks again after a change of the description', async () => {
    await run(['zatwierdz', 'moj-crm'], ['tak']);
    writeFileSync(
      join(dir, 'stonekeep.uslugi', 'moj-crm.json'),
      JSON.stringify({ ...own, host: 'inny.example' }),
    );
    const r = await run(['zatwierdz', 'moj-crm'], ['nie']);
    expect(r.code).toBe(1);
    expect(r.stdout).toContain('https://inny.example');
  });

  it('anything but a clear yes writes nothing', async () => {
    for (const answer of ['', 'nie', 'y', 'ok']) {
      const r = await run(['zatwierdz', 'moj-crm'], [answer]);
      expect([answer, r.code]).toEqual([answer, 1]);
    }
    expect(existsSync(store())).toBe(false);
  });

  it('without a terminal nobody can approve', async () => {
    const r = await run(['zatwierdz', 'moj-crm']);
    expect(r.code).toBe(2);
    expect(r.stderr).toContain('wymaga terminala');
    expect(r.stderr).toContain('w CI usługi zatwierdzić się nie da');
    // a mistake of the user is one line, not a fault of the program with a stack
    expect(r.stderr).toMatch(/^(error|błąd): /);
    expect(r.stderr).not.toContain('Nieoczekiwany');
    expect(r.stderr).not.toMatch(/\n\s+at /);
    expect(existsSync(store())).toBe(false);
  });

  it('a secret that does not belong to the service is refused before any question', async () => {
    writeFileSync(join(dir, 'stonekeep.connector.yaml'), YAML('env:STONEKEEP_DATABASE_URL'));
    const r = await run(['zatwierdz', 'moj-crm'], ['tak']);
    expect(r.code).toBe(2);
    expect(r.asked).toEqual([]);
    expect(r.stderr).toContain('USLUGA_MOJ_CRM_');
  });

  it('a built-in service or an unknown name has nothing to approve', async () => {
    const r = await run(['zatwierdz', 'brevo'], ['tak']);
    expect(r.code).toBe(2);
    expect(r.stderr).toMatch(/^(error|błąd): W .* nie ma wpisu własnej usługi brevo/);
    expect(r.stderr).not.toContain('Nieoczekiwany');
    expect(r.stderr).not.toMatch(/\n\s+at /);
    const unknown = await run(['wymysl'], []);
    expect([unknown.code, unknown.stderr]).toEqual([
      2,
      expect.stringMatching(/^(error|błąd): Nieznane polecenie/),
    ]);
    expect(unknown.stderr).not.toContain('Nieoczekiwany');
  });
});

describe('the line about a copy from a service', () => {
  it('nothing found is never "this person has no data"', () => {
    const text = copyStatePl({ state: 'nothing_found', undecided: 0 });
    expect(text).toContain('nie znaleziono');
    expect(text).toContain('To nie dowód');
    expect(text).not.toContain('nie ma danych tej osoby');
  });

  it('one record with another name is not called several records', () => {
    expect(copyStatePl({ state: 'several_records', undecided: 1 })).toContain('jest jeden wpis');
    expect(copyStatePl({ state: 'several_records', undecided: 1 })).not.toContain('kilka');
    expect(copyStatePl({ state: 'several_records', undecided: 2 })).toContain(
      'pasuje kilka wpisów',
    );
  });
});

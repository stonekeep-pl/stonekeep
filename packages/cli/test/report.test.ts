import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { assessRequest, type AssessableReport } from '@stonekeep/connectors';
import { main, type Io } from '../src/index.js';

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'stonekeep-report-cli-'));
  // A run that went well technically, with an invoice nobody approved and a manual step at P24.
  const ran = {
    id: '7b0e6c9e-0b0e-4c1e-9f0a-1c2d3e4f5a6b',
    operation: 'delete',
    mode: 'delete',
    dryRun: false,
    status: 'completed',
    startedAt: '2026-12-10T09:00:00.000Z',
    finishedAt: '2026-12-10T09:00:02.000Z',
    connectors: [
      {
        connector: 'postgres',
        type: 'postgres',
        status: 'succeeded',
        durationMs: 5,
        coverage: [
          { resource: 'users', state: 'executed', reason: 'acknowledged_by_system', count: 1 },
          { resource: 'invoices', state: 'retained', reason: 'kept_by_rule', count: 2 },
        ],
      },
      {
        connector: 'przelewy24',
        type: 'przelewy24',
        status: 'succeeded',
        durationMs: 5,
        note: 'canary-note klient@example.test',
        coverage: [
          {
            resource: 'transaction',
            state: 'manual_required',
            reason: 'no_erase_api',
            count: null,
          },
        ],
      },
    ],
    hints: [],
    planned: ['postgres', 'przelewy24'],
  };
  // `delete` always saves its assessment beside the results
  writeFileSync(
    join(dir, 'delete.json'),
    JSON.stringify({ ...ran, request: assessRequest(ran as AssessableReport) }),
  );
  writeFileSync(
    join(dir, 'nazwy.yaml'),
    'version: 1\ntables:\n  users: Konto klienta\n  invoices: Faktury\nsystems:\n  postgres: sklep\n',
  );
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

async function run(...argv: string[]) {
  let out = '';
  let err = '';
  const io: Io = { stdout: (t) => (out += t), stderr: (t) => (err += t), cwd: dir, env: {} };
  return { code: await main(argv, io), out, err };
}
const create = (...extra: string[]) =>
  run(
    'report',
    'create',
    '--client',
    'Sklep Wisła',
    '--project',
    'sklep-wisla',
    '--case',
    'DSR-2026-014',
    '-o',
    'raport',
    ...extra,
  );
const file = (name: string) => readFileSync(join(dir, 'raport', name), 'utf8');

describe('stonekeep report', () => {
  it('shows what is open, in words the owner knows, and keeps the two documents apart', async () => {
    const r = await create('--deletion', 'delete.json', '--labels', 'nazwy.yaml');
    expect(r.err).toContain('nie rozpoznaje imion, nazwisk ani adresów, a hasła i klucze tylko');
    expect(r.code).toBe(0);
    expect(r.out).toContain('Stan: do uzupełnienia');
    expect(readdirSync(join(dir, 'raport')).sort()).toEqual([
      'manifest.json',
      'raport-dla-klienta.html',
      'raport-dla-klienta.json',
      'zalacznik-techniczny.html',
      'zalacznik-techniczny.json',
    ]);
    const html = file('raport-dla-klienta.html');
    expect(html).toContain('Konto klienta');
    expect(html).toContain('Do uzupełnienia');
    // The run left out a step that Przelewy24 has, and nobody asked for a comparison.
    expect(html).toContain('Aliasy BLIK');
    expect(html).toContain('Wynik nieznany');
    expect(html).toContain('Nie porównywano');
    expect(file('zalacznik-techniczny.html')).toContain('Nie porównano z poprzednią wersją');
    for (const text of [html, file('raport-dla-klienta.json')]) {
      for (const secret of ['canary-note', 'klient@example.test', 'invoices', '7b0e6c9e'])
        expect(text).not.toContain(secret);
    }
    expect(file('zalacznik-techniczny.html')).toContain('nie policzono');
  });

  it('notices a table of the data map that the report leaves out', async () => {
    const map = (entity: string) =>
      writeFileSync(
        join(dir, 'stonekeep-datamap.json'),
        JSON.stringify({
          version: 1,
          fields: [
            {
              id: `${entity}.email`,
              entity,
              field: 'email',
              category: 'contact',
              rule: 'email',
              confidence: 1,
              source: 'sql',
              location: { file: 'schema.sql', line: 1 },
            },
          ],
        }),
      );
    // only a report without its own assessment is compared with the map
    const { request, ...without } = JSON.parse(
      readFileSync(join(dir, 'delete.json'), 'utf8'),
    ) as Record<string, unknown>;
    expect(request).toBeDefined();
    writeFileSync(join(dir, 'delete.json'), JSON.stringify(without));
    map('User'); // `users` in the report
    const known = await create('--deletion', 'delete.json');
    expect(known.out).not.toContain('nic nie mówi o tych danych');
    rmSync(join(dir, 'raport'), { recursive: true });
    map('Newsletter');
    expect((await create('--deletion', 'delete.json')).out).toContain('nic nie mówi o tych danych');
    rmSync(join(dir, 'raport'), { recursive: true });
    writeFileSync(join(dir, 'stonekeep-datamap.json'), '{');
    expect((await create('--deletion', 'delete.json')).err).toContain('nie odczytano mapy danych');
  });

  it('refuses a secret in any typed text, names the field and writes nothing', async () => {
    const secret = 'sk-proj-AbcDefGhiJklMnop12';
    writeFileSync(join(dir, 'zle.yaml'), `version: 1\ntables:\n  users: ${secret}\n`);
    writeFileSync(
      join(dir, 'decyzje.yaml'),
      'version: 1\nconfirmations:\n' +
        '  - { report: 7b0e6c9e-0b0e-4c1e-9f0a-1c2d3e4f5a6b, connector: przelewy24,\n' +
        `      resource: transaction, confirmedBy: IOD, confirmedOn: 2026-12-11, evidence: ${secret} }\n`,
    );
    const refused: [string, string[]][] = [
      ['Nazwa klienta', ['--client', secret]],
      ['Nazwa projektu', ['--project', secret]],
      ['Numer sprawy', ['--case', secret]],
      ['Nazwy, „tables”', ['--labels', 'zle.yaml']],
      ['Potwierdzenie 1, „evidence”', ['--decisions', 'decyzje.yaml']],
    ];
    for (const [field, flags] of refused) {
      const r = await create('--deletion', 'delete.json', ...flags);
      expect(r.code, field).toBe(2);
      expect(r.err).toContain(field);
      expect(r.err + r.out).not.toContain(secret);
    }
    expect(existsSync(join(dir, 'raport'))).toBe(false);
  });

  it('a file with a part cut out leaves the report open and asks for the original', async () => {
    const whole = JSON.parse(readFileSync(join(dir, 'delete.json'), 'utf8')) as object;
    const asks = 'Dołącz oryginalny plik z wykonania';
    expect((await create('--deletion', 'delete.json')).out).not.toContain(asks);
    rmSync(join(dir, 'raport'), { recursive: true });
    for (const part of ['request', 'planned', 'id']) {
      const cut = Object.fromEntries(Object.entries(whole).filter(([key]) => key !== part));
      writeFileSync(join(dir, 'delete.json'), JSON.stringify(cut));
      const r = await create('--deletion', 'delete.json');
      expect(r.out, part).toContain('Stan: do uzupełnienia');
      expect(r.out, part).toContain(asks);
      rmSync(join(dir, 'raport'), { recursive: true });
    }
  });

  it('never writes into a folder that already holds something', async () => {
    expect((await create('--deletion', 'delete.json')).code).toBe(0);
    const before = file('manifest.json');
    expect((await create('--deletion', 'delete.json')).code).toBe(2);
    expect(file('manifest.json')).toBe(before);
  });

  it('verify finds a changed file, and the noted sum finds a replaced manifest', async () => {
    const made = await create('--deletion', 'delete.json');
    const sum = /SHA-256: ([0-9a-f]{64})/.exec(made.out)?.[1] ?? '';
    const ok = await run('report', 'verify', 'raport', '--manifest-sha256', sum);
    expect(ok.code).toBe(0);
    expect(ok.out).toContain('nie dowodzą');

    writeFileSync(join(dir, 'raport', 'raport-dla-klienta.html'), '<p>Zamknięte</p>');
    const changed = await run('report', 'verify', 'raport');
    expect(changed.code).toBe(1);
    expect(changed.out).toContain('plik zmieniono');
    const other = await run('report', 'verify', 'raport', '--manifest-sha256', 'a'.repeat(64));
    expect(other.code).toBe(1);
  });

  it('errors name the file, never its content', async () => {
    writeFileSync(join(dir, 'zly.json'), '{"email": "klient@example.test", ');
    const r = await create('--deletion', 'zly.json');
    expect(r.code).toBe(2);
    expect(r.err).toContain('Deletion report');
    expect(r.err).not.toContain('klient@example.test');
    expect(existsSync(join(dir, 'raport'))).toBe(false);
    expect((await run('report')).code).toBe(2);
    expect((await create('--labels', 'brak.yaml')).code).toBe(2);
  });
});

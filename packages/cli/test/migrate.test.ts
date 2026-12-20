// `stonekeep migracja`: a preview, the change with a backup, and the way back.
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { main } from '../src/index.js';

const temps: string[] = [];
afterAll(() => temps.forEach((t) => rmSync(t, { recursive: true, force: true })));

const BACKUP = 'stonekeep-mapa-kopia.json';
const entry = (id: string) => ({
  id,
  entity: id.split('.')[0],
  field: id.split('.')[1],
  category: 'contact',
  rule: 'email',
  confidence: 0.95,
  source: 'sql',
  location: { file: 'schema.sql', line: 1 },
});
const SQL =
  'CREATE TABLE auth.users (id int, email text, phone text);\nCREATE TABLE app.users (id int, email text);\n';
const POLICY =
  'version: 1\r\nfields:\r\n  users.phone: # kontakt\r\n    purpose: dostawa\r\n  users.email:\r\n    purpose: konto\r\n';

function project(sql = SQL) {
  const cwd = mkdtempSync(join(tmpdir(), 'stonekeep-migrate-'));
  temps.push(cwd);
  const write = (name: string, text: string) => writeFileSync(join(cwd, name), text);
  const read = (name: string) => readFileSync(join(cwd, name), 'utf8');
  write('schema.sql', sql);
  write(
    'stonekeep-datamap.json',
    JSON.stringify({ version: 1, fields: [entry('users.email'), entry('users.phone')] }),
  );
  write(
    'stonekeep.config.json',
    '{\n  "overrides": { "users.phone": { "category": "contact", "note": "biuro" } }\n}\n',
  );
  write('stonekeep.policy.yaml', POLICY);
  const run = async (...args: string[]) => {
    let [out, err] = ['', ''];
    const code = await main(args, {
      stdout: (t) => (out += t),
      stderr: (t) => (err += t),
      env: {},
      cwd,
    });
    return { code, out, err };
  };
  const state = () => Object.fromEntries(readdirSync(cwd).map((f) => [f, read(f)]));
  return { cwd, run, state, read, write };
}

describe('stonekeep migracja', () => {
  it('shows the plan in Polish and writes nothing', async () => {
    const p = project();
    const before = p.state();
    const { code, out } = await p.run('migracja');
    expect(code).toBe(0);
    expect(out).toContain('users.phone otrzyma nazwę auth.users.phone');
    expect(out).toContain('users.email pasuje do kilku pól: auth.users.email, app.users.email');
    expect(out).toContain('To był podgląd, niczego nie zapisano');
    expect(p.state()).toEqual(before);
  });

  it('writes with a backup, leaves the unclear name open, and takes it all back', async () => {
    const p = project();
    const before = p.state();
    expect((await p.run('migracja', '--apply')).code).toBe(0);
    const map = JSON.parse(p.read('stonekeep-datamap.json')) as {
      version: number;
      fields: { id: string }[];
    };
    expect(map.version).toBe(2);
    expect(map.fields.map((f) => f.id)).toEqual(['auth.users.phone']);
    expect(p.read('stonekeep.policy.yaml')).toBe(POLICY.replace('users.phone', 'auth.users.phone'));
    expect(p.read('stonekeep.config.json')).toContain('"auth.users.phone"');

    const check = await p.run('check');
    expect(check.code).toBe(1);
    expect(check.out).toContain('auth.users.email');
    expect(check.out).toContain('app.users.email');
    expect(check.out).not.toContain('auth.users.phone');

    expect((await p.run('migracja', '--undo')).code).toBe(0);
    expect(p.state()).toEqual(before);
  });

  it('keeps an earlier backup, and does not undo over later changes', async () => {
    const p = project();
    await p.run('migracja', '--apply');
    p.write('stonekeep.config.json', '{"overrides":{"users.phone":{"ignore":true}}}');
    const before = p.state();
    const again = await p.run('migracja', '--apply');
    expect(again.code).toBe(2);
    expect(again.err).toContain('jest już kopia z wcześniejszej migracji');
    const back = await p.run('migracja', '--undo');
    expect(back.code).toBe(2);
    expect(back.err).toContain('ktoś zmienił po migracji');
    expect(p.state()).toEqual(before);
  });

  it('refuses a backup that names another file', async () => {
    const p = project();
    const files = [{ path: 'schema.sql', before: 'x', after: 'y' }];
    p.write(BACKUP, JSON.stringify({ version: 1, files }));
    expect((await p.run('migracja', '--undo')).err).toContain('wskazuje inne pliki');
    expect(p.read('schema.sql')).toBe(SQL);
  });

  it('writes nothing when a schema could not be read', async () => {
    const p = project(`${SQL}CREATE TABLE sklep.users (id int, email text`);
    const before = p.state();
    const { code, err } = await p.run('migracja', '--apply');
    expect(code).toBe(2);
    expect(err).toContain('Niczego nie zapisano');
    expect(p.state()).toEqual(before);
  });

  it('has nothing to do without schemas, and makes no backup', async () => {
    const p = project('CREATE TABLE users (id int, email text, phone text);\n');
    await p.run('scan');
    expect((await p.run('migracja', '--apply')).out).toContain('Nie ma nic do zapisania');
    expect(existsSync(join(p.cwd, BACKUP))).toBe(false);
  });
});

describe('check and scan', () => {
  it('say in Polish which old entry and which decision is unclear', async () => {
    const p = project();
    p.write('stonekeep.config.json', '{"overrides":{"users.email":{"ignore":true}}}');
    const check = await p.run('check');
    expect(check.code).toBe(1);
    expect(check.out).toContain('Wpis „users.email” w mapie danych pasuje do kilku pól');
    expect(check.out).toContain('Decyzja „users.email” w stonekeep.config.json pasuje do kilku');
    const json = JSON.parse((await p.run('check', '--format', 'json')).out) as {
      ambiguous: unknown[];
    };
    expect(json.ambiguous).toHaveLength(2);
    expect((await p.run('scan')).err).toContain('Decyzja „users.email”');
  });

  it('check and scan refuse the map of another project', async () => {
    const p = project();
    p.write('stonekeep.config.json', '{"project":"sklep"}');
    await p.run('scan');
    const map = p.read('stonekeep-datamap.json');
    expect(map).toContain('"project": "sklep"');
    p.write('stonekeep.config.json', '{"project":"magazyn"}');
    const check = await p.run('check');
    expect(check.code).toBe(2);
    expect(check.err).toContain('należy do projektu „sklep”');
    const again = await p.run('scan');
    expect(again.code).toBe(2);
    expect(again.err).toContain('należy do projektu „sklep”');
    expect(p.read('stonekeep-datamap.json')).toBe(map);
  });
});

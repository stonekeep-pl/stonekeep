// A project of 0.9.0 gets full field names: `pr` and `wydanie` before, during and after the migration.
// Real repositories and real analysis of TypeScript, invented data.
import { execFileSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import type { ReleaseReport } from '@stonekeep/connectors';
import type { ChangeReview } from '@stonekeep/core';
import { main } from '../src/index.js';

const temps: string[] = [];
afterAll(() => temps.forEach((t) => rmSync(t, { recursive: true, force: true, maxRetries: 3 })));

const entry = (id: string, rule: string) => ({
  id,
  entity: id.split('.')[0],
  field: id.split('.')[1],
  category: 'contact',
  rule,
  confidence: rule === 'email' ? 0.95 : 0.92,
  source: 'sql',
  location: { file: 'db/1.sql', line: 1 },
});
const AUTH = 'CREATE TABLE auth.users (id int, email text, telefon text);\n';
const APP = 'CREATE TABLE app.users (id int, email text);\n';
const CODE = (more = '') => `import axios from 'axios';
import { KURIER_URL, SMS_URL } from './adresy';
import type { User } from './user';

export async function wyslij(user: User) {
  await axios.post(KURIER_URL, { tel: user.telefon });
${more}}
`;
const CONFIG = {
  project: 'Sklep Wisła',
  flows: {
    models: { User: 'users' },
    modelModules: { User: ['src/user.ts'] },
    http: {
      client: 'axios',
      targets: {
        KURIER_URL: { name: 'kurier', kind: 'external_service' },
        SMS_URL: { name: 'sms', kind: 'external_service' },
      },
    },
  },
};
const RULES = `version: 1
revision: '2026-12'
project: sklep-wisla
prohibitions:
  - id: bez-sms
    fields: [users.telefon] # ustalone w umowie
    recipients: [sms]
    reason: Klient nie zgadza się na tego odbiorcę.
exceptions:
  - rule: new-recipient
    field: users.telefon
    recipient: poczta
    owner: IOD
    reason: zgoda na czas próby
    expiresOn: 2099-01-31
`;
const LABELS = `version: 1
tables:
  users: Konta klientów
fields:
  users.telefon: telefon do dostawy # słowa klienta
`;

function project(files: Record<string, string> = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'stonekeep-pr-names-'));
  temps.push(dir);
  const git = (...args: string[]) =>
    execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.test', ...args], {
      cwd: dir,
      stdio: 'pipe',
    });
  const write = (file: string, text: string) => {
    mkdirSync(dirname(join(dir, file)), { recursive: true });
    writeFileSync(join(dir, file), text);
  };
  const read = (file: string) => readFileSync(join(dir, file), 'utf8');
  const commit = () => {
    git('add', '-A');
    git('commit', '-q', '--allow-empty', '-m', 'zmiana');
  };
  const run = async (...args: string[]) => {
    let [out, err] = ['', ''];
    const code = await main(args, {
      stdout: (t) => (out += t),
      stderr: (t) => (err += t),
      env: {},
      cwd: dir,
    });
    return { code, out, err };
  };
  const pr = async () => {
    const r = await run('pr', '--base', 'main', '--format', 'json');
    if (r.out === '') throw new Error(r.err);
    return JSON.parse(r.out) as ChangeReview;
  };
  git('init', '-q', '-b', 'main');
  git('config', 'core.autocrlf', 'false');
  const base = {
    'db/1.sql': AUTH,
    'src/user.ts': 'export interface User { email: string; telefon: string }\n',
    'src/wysylka.ts': CODE(),
    'stonekeep.config.json': JSON.stringify(CONFIG),
    'stonekeep.change-policy.yaml': RULES,
    'nazwy.yaml': LABELS,
    'stonekeep-datamap.json': JSON.stringify({
      version: 1,
      fields: [entry('users.email', 'email'), entry('users.telefon', 'phone')],
    }),
    ...files,
  };
  for (const [file, text] of Object.entries(base)) write(file, text);
  commit();
  git('switch', '-q', '-c', 'zmiana');
  const state = () =>
    Object.fromEntries(
      readdirSync(dir)
        .filter((f) => /\.(?:json|yaml)$/.test(f))
        .map((f) => [f, read(f)]),
    );
  return { dir, write, read, commit, run, pr, state };
}
const brief = (r: ChangeReview) => r.items.map((i) => `${i.decision} ${i.kind} ${i.fieldId}`);

describe('stonekeep pr across the new names', () => {
  it('the migration alone brings no new path, no new field and no block', async () => {
    const p = project();
    expect((await p.run('migracja', '--apply', '--labels', 'nazwy.yaml')).code).toBe(0);
    p.commit();
    const r = await p.pr();
    expect(r.items.filter((i) => i.kind !== 'control-changed')).toEqual([]);
    expect(r.history.transfers).toBe(1);
  });

  it('a ban with the old name stops the new path, once, with and without the migration', async () => {
    for (const migrate of [false, true]) {
      const p = project();
      if (migrate) await p.run('migracja', '--apply');
      else await p.run('scan');
      p.write('src/wysylka.ts', CODE('  await axios.post(SMS_URL, { tel: user.telefon });\n'));
      p.commit();
      const items = (await p.pr()).items.filter((i) => i.recipient === 'sms');
      expect(items.map((i) => `${i.decision} ${i.fieldId} ${i.because}`)).toEqual([
        'block auth.users.telefon bez-sms',
      ]);
    }
  });

  it('a whole object with the forbidden field is not passed over', async () => {
    // only the ban asks here: without it the new recipient would just be shown
    const mild = RULES.replace(
      'prohibitions:',
      'decisions:\n  new-recipient: pokaż\nprohibitions:',
    );
    const p = project({ 'stonekeep.change-policy.yaml': mild });
    await p.run('scan');
    p.write('src/wysylka.ts', CODE('  await axios.post(SMS_URL, user);\n'));
    p.commit();
    const items = (await p.pr()).items.filter((i) => i.recipient === 'sms');
    // the fields of the object are known, so the forbidden one is stopped and not only asked about
    expect(items.map((i) => `${i.decision} ${i.fieldId} ${i.because}`)).toEqual([
      'block auth.users.telefon bez-sms',
      'show auth.users.email new-recipient',
    ]);
  });

  it('says that an old entry is unclear, instead of only blocking both fields', async () => {
    const p = project();
    p.write('db/2.sql', APP);
    p.commit();
    const r = await p.pr();
    expect(brief(r)).toContain('block unmapped-field app.users.email');
    expect(r.notes.join('\n')).toContain('Wpis „users.email” w mapie danych pasuje do kilku pól');
    const { out } = await p.run('pr', '--base', 'main');
    expect(out).toContain('pasuje do kilku pól');
  });

  it('names two different project names, and takes one name in two spellings for one', async () => {
    const same = project();
    expect((await same.pr()).notes.join()).not.toContain('Dwie różne nazwy');
    const other = project({
      'stonekeep.change-policy.yaml': RULES.replace('sklep-wisla', 'magazyn'),
    });
    expect((await other.pr()).notes.join()).toContain(
      'Dwie różne nazwy projektu: „Sklep Wisła” w stonekeep.config.json i „magazyn”',
    );
  });
});

describe('stonekeep migracja and the files of the client', () => {
  it('changes the rules and the labels, keeps their comments, and takes it back', async () => {
    const p = project();
    const before = p.state();
    const preview = await p.run('migracja', '--labels', 'nazwy.yaml');
    expect(preview.out).toContain('Zasady klienta dla zmian (stonekeep.change-policy.yaml)');
    expect(preview.out).toContain('Nazwy w raporcie dla klienta (nazwy.yaml)');
    expect(p.state()).toEqual(before);
    // a ban stays wide, an exception gets narrow
    expect(preview.out).toContain('Zakaz na users.telefon zostaje z krótką nazwą');
    expect(preview.out).toContain('także każdą taką kolumnę dodaną później');
    await p.run('migracja', '--apply', '--labels', 'nazwy.yaml');
    expect(p.read('stonekeep.change-policy.yaml')).toBe(
      RULES.replace('field: users.telefon', 'field: auth.users.telefon'),
    );
    expect(p.read('nazwy.yaml')).toBe(LABELS.replace('users.telefon', 'auth.users.telefon'));
    // the labels have no fixed place, so the way back has to name them too
    const blind = await p.run('migracja', '--undo');
    expect(blind.code).toBe(2);
    expect(blind.err).toContain('--labels');
    expect((await p.run('migracja', '--undo', '--labels', 'nazwy.yaml')).code).toBe(0);
    expect(p.state()).toEqual(before);
  });

  it('narrows a ban only when asked to, and says what that means', async () => {
    const p = project();
    const { out } = await p.run('migracja', '--apply', '--zakazy-pelne');
    expect(out).toContain('nie obejmie takiej samej kolumny w tabeli dodanej później');
    expect(p.read('stonekeep.change-policy.yaml')).toBe(
      RULES.replaceAll('users.telefon', 'auth.users.telefon'),
    );
  });

  it('a ban still covers a table added after the migration', async () => {
    const p = project();
    await p.run('migracja', '--apply');
    p.write('db/2.sql', 'CREATE TABLE app.users (id int, telefon text);\n');
    await p.run('scan');
    p.write('src/wysylka.ts', CODE('  await axios.post(SMS_URL, { tel: user.telefon });\n'));
    p.commit();
    const items = (await p.pr()).items.filter((i) => i.recipient === 'sms');
    expect(items.map((i) => `${i.decision} ${i.fieldId}`).sort()).toEqual([
      'block app.users.telefon',
      'block auth.users.telefon',
    ]);
  });

  /** The table of the same name comes in the same change as the new recipient. */
  const second = async (rules = RULES) => {
    const p = project({ 'stonekeep.change-policy.yaml': rules });
    await p.run('migracja', '--apply');
    p.write('db/2.sql', 'CREATE TABLE app.users (id int, telefon text);\n');
    await p.run('scan');
    p.write('src/wysylka.ts', CODE('  await axios.post(SMS_URL, { tel: user.telefon });\n'));
    p.commit();
    return p;
  };
  const allowed = (name: string) => `${RULES}  - rule: bez-sms
    field: ${name}
    recipient: sms
    owner: IOD
    reason: klient zgodził się na piśmie
    expiresOn: 2099-01-31
`;

  it('an old name that fits two tables is told, and is no removed field', async () => {
    const r = await (await second()).pr();
    expect(r.items.map((i) => i.fieldId)).not.toContain('users.telefon');
    expect(r.items.filter((i) => i.recipient === 'kurier')).toEqual([]);
    expect(r.notes.join('\n')).toContain('pasują dziś do kilku pól: users.telefon');
  });

  it('an exception for one of the two tables leaves the other one stopped', async () => {
    const r = await (await second(allowed('auth.users.telefon'))).pr();
    const sms = r.items.filter((i) => i.recipient === 'sms');
    expect(sms.filter((i) => i.decision === 'block').map((i) => i.fieldId)).toEqual([
      'app.users.telefon',
    ]);
    expect(sms).toHaveLength(2);
  });

  it('an exception with the old name works as long as there is one table', async () => {
    // and so does the full one that `migracja` writes in its place
    for (const step of [['scan'], ['migracja', '--apply']]) {
      const p = project({ 'stonekeep.change-policy.yaml': allowed('users.telefon') });
      await p.run(...step);
      p.write('src/wysylka.ts', CODE('  await axios.post(SMS_URL, { tel: user.telefon });\n'));
      p.commit();
      const r = await p.pr();
      const sms = r.items.filter((i) => i.recipient === 'sms');
      expect(sms.map((i) => `${i.decision} ${i.fieldId}`)).toEqual(['show auth.users.telefon']);
      expect(r.notes.join('\n')).not.toContain('pasuje do kilku pól');
    }
  });

  it('the report counts each path once, and a decision keeps its key', async () => {
    const about = async (p: ReturnType<typeof project>) => {
      const r = await p.run('wydanie', '--base', 'main', '--client', 'Sklep Wisła', '-o', 'raport');
      const file = join(p.dir, 'raport', 'raport-wydania.json');
      if (!existsSync(file)) throw new Error(r.err);
      const { entries } = JSON.parse(readFileSync(file, 'utf8')) as ReleaseReport;
      expect(entries.map((e) => e.what).join()).not.toContain('już nie przechowuje');
      return entries.filter((e) => e.to === 'sms');
    };
    const two = await about(await second());
    expect(two.map((e) => [e.about, e.state])).toEqual([
      ['telefon (users, część app)', 'stopped'],
      ['telefon (users, część auth)', 'stopped'],
    ]);
    // the same two keys after somebody decided about one of them
    const decided = await about(await second(allowed('auth.users.telefon')));
    expect(decided.map((e) => e.key).sort()).toEqual(two.map((e) => e.key).sort());
    expect(decided.filter((e) => e.state === 'stopped').map((e) => e.about)).toEqual([
      'telefon (users, część app)',
    ]);
    // and the key of the first table is the one it has alone
    const one = project();
    await one.run('migracja', '--apply');
    one.write('src/wysylka.ts', CODE('  await axios.post(SMS_URL, { tel: user.telefon });\n'));
    one.commit();
    expect((await about(one)).map((e) => [e.about, e.key])).toEqual([
      ['telefon (users)', two[1]?.key],
    ]);
  });

  it('a ban on one of two tables: the client reads that nobody knows, and no file or code name', async () => {
    const p = project({
      'db/2.sql': APP.replace('email text', 'email text, telefon text'),
      'stonekeep.change-policy.yaml': RULES.replace('[users.telefon]', '[auth.users.telefon]'),
    });
    await p.run('scan');
    p.write('src/wysylka.ts', CODE('  await axios.post(SMS_URL, { tel: user.telefon });\n'));
    p.commit();
    const r = await p.pr();
    const [gap = '', ...more] = r.gaps;
    expect([r.ok, r.complete, more]).toEqual([false, false, []]);
    expect(gap).toContain('src/wysylka.ts:');
    expect(gap).toContain('Wskaż tabelę w flows.models: User: auth.users.');

    await p.run('wydanie', '--base', 'main', '--client', 'Sklep Wisła', '-o', 'raport');
    const text = p.read('raport/raport-wydania.json');
    const report = JSON.parse(text) as ReleaseReport;
    expect([report.state, report.gaps]).toEqual([
      'incomplete',
      ['Nie wiadomo, czy ta zmiana łamie zakaz klienta'],
    ]);
    for (const page of [text, p.read('raport/raport-wydania.html')])
      expect(page).not.toMatch(/wysylka|flows\.models|auth\.users/);
  });

  it('leaves an unclear name open and says what it does until then', async () => {
    const p = project({
      'db/2.sql': APP.replace('email text', 'email text, telefon text'),
    });
    const { out } = await p.run('migracja', '--apply');
    expect(out).toContain('users.telefon pasuje do kilku pól');
    expect(out).toContain('Zakaz klienta z taką nazwą obejmuje wszystkie te pola');
    expect(p.read('stonekeep.change-policy.yaml')).toBe(RULES);
  });
});

describe('the report for the client', () => {
  it('shows the table and not the schema, with and without labels', async () => {
    const p = project();
    await p.run('scan');
    p.write('src/wysylka.ts', CODE('  await axios.post(SMS_URL, { m: user.email });\n'));
    p.commit();
    const about = async (folder: string, ...more: string[]) => {
      const args = ['--base', 'main', '--client', 'Sklep Wisła', '-o', folder, ...more];
      const r = await p.run('wydanie', ...args);
      const file = join(p.dir, folder, 'raport-wydania.json');
      if (!existsSync(file)) throw new Error(r.err);
      return (JSON.parse(readFileSync(file, 'utf8')) as ReleaseReport).entries.map((e) => e.about);
    };
    expect(await about('raport')).toEqual(['email (users)']);
    expect(await about('raport-2', '--labels', 'nazwy.yaml')).toEqual(['email (Konta klientów)']);
  });
});

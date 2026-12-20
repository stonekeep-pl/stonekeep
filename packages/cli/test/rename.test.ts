// A model or a table got another name. A person says which one it became, and every decision goes along.
// Real repositories, invented shop.
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { ChangeReview } from '@stonekeep/core';
import { main } from '../src/index.js';

let dir: string;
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
const state = () =>
  Object.fromEntries(
    readdirSync(dir)
      .filter((f) => /\.(?:ya?ml|json)$/.test(f))
      .map((f) => [f, read(f)]),
  );
async function run(...args: string[]) {
  let [out, err] = ['', ''];
  const io = {
    stdout: (t: string) => (out += t),
    stderr: (t: string) => (err += t),
    env: {},
    cwd: dir,
  };
  return { code: await main(args, io), out, err };
}
const commit = (message: string) => {
  git('add', '-A');
  git('commit', '-q', '--allow-empty', '-m', message);
};
const model = (name: string, phone = 'telefon', type = 'String') =>
  `model ${name} {\n  id Int @id\n  email String\n  ${phone} ${type}\n  miara_qz Int\n}\n`;
const POLICY = `version: 1
fields:
  Klient.telefon: # ustalone z klientem
    purpose: kontakt w sprawie dostawy
    owner: właścicielka sklepu
    recipients: [kurier]
exceptions:
  - { field: Klient.telefon, rule: recipient-added, reason: umowa, approvedBy: IOD, expiresOn: 2099-01-31 }
`;
const RULES = `version: 1
revision: '1'
project: sklep
aiRecipients: [asystent]
prohibitions:
  - id: bez-ai
    fields: [Klient.telefon]
    sinks: [ai]
    reason: Klient nie zgadza się na AI.
exceptions:
  - rule: bez-ai
    field: Klient.telefon
    recipient: asystent
    owner: IOD
    reason: pilotaż
    expiresOn: 2099-01-31
`;
const LABELS =
  'version: 1\ntables:\n  Klient: Klienci\nfields:\n  Klient.telefon: telefon do dostawy\n';
const CONFIG =
  '{\n  "overrides": { "Klient.miara_qz": { "ignore": true, "note": "liczba sztuk" } }\n}\n';

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'stonekeep-nazwa-tabeli-'));
  git('init', '-q', '-b', 'main');
  git('config', 'core.autocrlf', 'false');
  write('prisma/schema.prisma', model('Klient'));
  write('stonekeep.config.json', CONFIG);
  write('stonekeep.policy.yaml', POLICY);
  write('stonekeep.change-policy.yaml', RULES);
  write('nazwy.yaml', LABELS);
  await run('scan');
  commit('A');
  git('switch', '-q', '-c', 'zmiana');
});
afterEach(() => rmSync(dir, { recursive: true, force: true, maxRetries: 3 }));
const becomes = async (name: string, ...more: string[]) => {
  write('prisma/schema.prisma', model(name, ...more));
  await run('scan');
};
const pr = async () =>
  JSON.parse((await run('pr', '--base', 'main', '--format', 'json')).out) as ChangeReview;

describe('migracja --rename', () => {
  it('the hint of pr is a command that can be run as it stands', async () => {
    await becomes('Customer');
    const { out } = await run('pr', '--base', 'main');
    expect(out).toContain('migracja --rename Klient=Customer');
  });

  it('shows every place and writes nothing, then moves them together, and takes them back', async () => {
    await becomes('Customer');
    const before = state();
    const args = ['migracja', '--rename', 'Klient=Customer', '--labels', 'nazwy.yaml'];
    const preview = await run(...args);
    expect(preview.code).toBe(0);
    expect(preview.out).toContain('Klient.telefon otrzyma nazwę Customer.telefon');
    expect(preview.out).toContain('To był podgląd');
    expect(state()).toEqual(before);

    expect((await run(...args, '--apply')).code).toBe(0);
    for (const file of Object.keys(before)) {
      if (file === 'stonekeep-datamap.json') continue;
      const names = read(file).replace(/wcześniej Klient\.[a-z_]+/g, '');
      expect(names, file).not.toMatch(/Klient\./);
      expect(names, file).toContain('Customer');
    }
    expect(read('nazwy.yaml')).toContain('Customer: Klienci');
    expect((await run('check')).code).toBe(0);

    expect((await run('migracja', '--undo', '--labels', 'nazwy.yaml')).code).toBe(0);
    expect(state()).toEqual(before);
  });

  it('keeps who decided and when, and notes the old name beside it', async () => {
    await becomes('Customer');
    await run('migracja', '--rename', 'Klient=Customer', '--apply');
    const policy = read('stonekeep.policy.yaml');
    for (const kept of [
      'właścicielka sklepu',
      'approvedBy: IOD',
      '2099-01-31',
      'ustalone z klientem',
    ])
      expect(policy).toContain(kept);
    expect(policy).toMatch(
      /Customer\.telefon: # ustalone z klientem; wcześniej Klient\.telefon, nazwa zmieniona \d{4}-\d\d-\d\d/,
    );
    expect(read('stonekeep.config.json')).toContain('liczba sztuk; wcześniej Klient.miara_qz');
  });

  it('one field can get another name too', async () => {
    await becomes('Customer', 'phone');
    const open = await run('migracja', '--rename', 'Klient=Customer');
    expect(open.out).toContain('--rename Klient.telefon=');
    const r = await run(
      'migracja',
      '--rename',
      'Klient=Customer',
      '--rename',
      'Klient.telefon=Customer.phone',
      '--apply',
    );
    expect(r.code).toBe(0);
    expect(read('stonekeep.policy.yaml')).toContain('Customer.phone:');
  });

  it('pr is quiet about it afterwards, and the approval of the base holds under the new name', async () => {
    await becomes('Customer');
    expect((await pr()).items.map((i) => i.kind)).toContain('renamed');
    await run('migracja', '--rename', 'Klient=Customer', '--apply');
    commit('nowa nazwa');
    const review = await pr();
    expect(review.items.filter((i) => i.decision !== 'show')).toEqual([]);
    expect(review.items.map((i) => i.kind)).not.toContain('renamed');
    expect(review.notes.join()).not.toContain('Wygląda na zmianę nazwy');
  });
});

describe('what is never guessed', () => {
  it('a name that is still in the code, and one that is not', async () => {
    const still = await run('migracja', '--rename', 'Klient=Customer', '--apply');
    expect([still.code, /nie ma .*Customer/.test(still.err)]).toEqual([2, true]);
    write('prisma/schema.prisma', model('Klient') + model('Customer'));
    await run('scan');
    const both = await run('migracja', '--rename', 'Klient=Customer', '--apply');
    expect([both.code, /Klient .*jest nadal/.test(both.err)]).toEqual([2, true]);
  });

  it('a target with a decision of its own is a question and not overwritten', async () => {
    await becomes('Customer');
    write(
      'stonekeep.policy.yaml',
      POLICY.replace('exceptions:', '  Customer.telefon:\n    purpose: reklama\nexceptions:'),
    );
    const { out } = await run('migracja', '--rename', 'Klient=Customer', '--apply');
    expect(out).toContain('ma już własną decyzję');
    const policy = read('stonekeep.policy.yaml');
    expect(policy).toContain('Klient.telefon:');
    expect(policy).toContain('purpose: reklama');
  });

  it('a column that can hold more now, or means something else, is a question', async () => {
    write('prisma/schema.prisma', model('Customer').replace('miara_qz Int', 'miara_qz String'));
    await run('scan');
    const { out } = await run('migracja', '--rename', 'Klient=Customer', '--apply');
    expect(out).toMatch(/Klient\.miara_qz.*(?:typ|znaczenie)/);
    expect(read('stonekeep.config.json')).toContain('"Klient.miara_qz"');
  });

  it('an approval cannot be carried to a field of another meaning', async () => {
    write(
      'prisma/schema.prisma',
      'model Customer {\n  id Int @id\n  email String\n  pesel String\n}\n',
    );
    await run('scan');
    const r = await run('migracja', '--rename', 'Klient.telefon=Customer.pesel', '--apply');
    expect(r.out + r.err).toMatch(/znaczenie/);
    expect(read('stonekeep.change-policy.yaml')).not.toContain('Customer.pesel');
  });
});

it('an exception on a name that is gone is named, and does not go on working', async () => {
  await becomes('Customer');
  const review = await pr();
  expect(review.notes.join('\n')).toMatch(/Wyjątek „Klient\.telefon”.*nie ma takiego pola/);
});

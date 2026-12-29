// The question this feature exists for: a pull request adds PESEL, the developer regenerates the map,
// and `check` used to be green although nobody said why the field is needed.
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { main, type Io } from '../src/index.js';

let dir: string;
const git = (...args: string[]) =>
  execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.test', ...args], {
    cwd: dir,
    stdio: 'pipe',
  });
const write = (file: string, text: string) => writeFileSync(join(dir, file), text);
const commit = (message: string) => {
  git('add', '-A');
  git('commit', '-q', '-m', message);
};
async function run(...argv: string[]) {
  let out = '';
  let err = '';
  const io: Io = { stdout: (t) => (out += t), stderr: (t) => (err += t), cwd: dir, env: {} };
  const code = await main(argv, io);
  return { code, out, err };
}
const policy = (fields: string, blocking = '[]') =>
  `version: 1\nblocking: ${blocking}\nfields:\n${fields}\nexceptions: []\n`;
const EMAIL = `  users.email:
    purpose: obsługa konta
    owner: zespół sklepu
  orders.address:
    purpose: dostawa zamówienia
    owner: zespół zamówień
    recipients: [poczta]
`;

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'stonekeep-review-'));
  git('init', '-q', '-b', 'main');
  mkdirSync(join(dir, 'migrations'));
  write(
    'migrations/001.sql',
    "CREATE TABLE users (id int, email text);\nCREATE TABLE orders (id int, address text);\nINSERT INTO users VALUES (1, 'canary@example.test');\n",
  );
  expect((await run('scan')).code).toBe(0);
  write('stonekeep.policy.yaml', policy(EMAIL));
  commit('base');
  git('switch', '-q', '-c', 'feature');
});
// git runs synchronously here. Without a pause the worker cannot answer vitest for over a minute.
afterEach(async () => {
  rmSync(dir, { recursive: true, force: true });
  await new Promise((done) => setTimeout(done, 20));
});

/** What the developer did: a new column, a new courier, and a regenerated map. */
async function pullRequest(
  fields = EMAIL.replace('[poczta]', '[poczta, kurier]'),
  blocking?: string,
) {
  write('migrations/002.sql', 'ALTER TABLE users ADD COLUMN numer_pesel char(11);\n');
  write('stonekeep.policy.yaml', policy(fields, blocking));
  await run('scan');
  commit('add pesel');
}

describe('check --base', () => {
  it('asks the owner, names file and line, and does not block by default', async () => {
    await pullRequest();
    expect((await run('check')).code).toBe(0); // nothing changes without --base

    const r = await run('check', '--base', 'main');
    expect(r.code).toBe(0);
    expect(r.out).toContain('users.numer_pesel');
    expect(r.out).toContain('migrations/002.sql:1');
    expect(r.out).toContain('kurier');
    expect(r.out).not.toContain('[blokuje]');

    const md = await run('check', '--base', 'main', '--format', 'markdown');
    expect(md.out).toMatch(/PESEL|numer_pesel/);
    expect(md.out).toContain('orders.address');
    expect(md.out).toContain('stonekeep.policy.yaml');
    for (const text of [r.out, md.out]) expect(text).not.toContain('canary');
  });

  it('blocks when the accepted policy says so, until the decision is written down', async () => {
    write('stonekeep.policy.yaml', policy(EMAIL, '[decision-missing]'));
    commit('accept the rule');
    git('branch', '-f', 'main');
    await pullRequest(undefined, '[decision-missing]');
    const blocked = await run('check', '--base', 'main');
    expect(blocked.code).toBe(1);
    expect(blocked.out).toContain('[blokuje]');

    write(
      'stonekeep.policy.yaml',
      policy(
        `${EMAIL}  users.numer_pesel:\n    purpose: umowa ratalna\n    owner: zespół finansów\n`,
        '[decision-missing]',
      ),
    );
    commit('answer');
    expect((await run('check', '--base', 'main')).code).toBe(0);
  });

  it('SARIF and JSON carry the same findings, and repeating the run changes nothing', async () => {
    await pullRequest();
    const sarif = await run('check', '--base', 'main', '--format', 'sarif');
    expect(sarif.out).toBe((await run('check', '--base', 'main', '--format', 'sarif')).out);
    const log = JSON.parse(sarif.out) as {
      runs: { results: { ruleId: string; level: string }[] }[];
    };
    expect(log.runs[0]?.results).toContainEqual(
      expect.objectContaining({ ruleId: 'stonekeep/recipient-added', level: 'note' }),
    );
    const json = JSON.parse((await run('check', '--base', 'main', '--format', 'json')).out) as {
      review: { base: string; findings: { rule: string }[] };
    };
    expect(json.review.findings.map((f) => f.rule)).toContain('decision-missing');
    const github = await run('check', '--base', 'main', '--format', 'github');
    expect(github.out).toContain('::notice file=migrations/002.sql,line=1');
  });

  it('compares with the point where the branch started, not with later work on main', async () => {
    await pullRequest();
    git('switch', '-q', 'main');
    write('migrations/009.sql', 'CREATE TABLE staff (id int, phone text);\n');
    await run('scan');
    commit('unrelated');
    git('switch', '-q', 'feature');
    const r = await run('check', '--base', 'main');
    expect(r.out).not.toContain('staff.phone');
  });

  it('a base that does not exist is an error, never "no changes"', async () => {
    const r = await run('check', '--base', 'origin/nope');
    expect(r.code).toBe(2);
    expect(r.err).not.toBe('');
    expect((await run('check', '--format', 'markdown')).code).toBe(2);
  });

  it('a project without a map in the base version is introduced, not interrogated', async () => {
    git('rm', '-q', 'stonekeep-datamap.json', 'stonekeep.policy.yaml');
    git('commit', '-q', '-m', 'before Stonekeep');
    git('branch', '-f', 'main');
    await run('scan');
    commit('introduce');
    const r = await run('check', '--base', 'main');
    expect(r.code).toBe(0);
    expect(r.out).toContain('nie było jeszcze mapy');
    expect(r.out).not.toContain('[pytanie]');
  });
});

/** Every way to let PESEL in without a word that the review of this feature found. */
describe('check --base: a version compared with itself', () => {
  it('is said, not shown as "no changes"', async () => {
    for (const base of ['HEAD', 'main']) {
      const r = await run('check', '--base', base);
      expect(r.code).toBe(0); // CI on the base branch itself does this with every push
      expect(r.out).toContain('Porównano wersję z nią samą');
      expect(r.out).toContain('których jeszcze nie zapisano w repozytorium (bez git commit)');
      expect(r.out).toContain('podaj starszą wersję, np. --base HEAD~1');
      expect(r.out).not.toContain('brak zmian względem');
    }
  });
});

describe('check --base: what a pull request cannot hide', () => {
  const PESEL = 'ALTER TABLE users ADD COLUMN numer_pesel char(11);\n';
  const config = (value: object) => write('stonekeep.config.json', JSON.stringify(value));
  const off = (id: string) => ({
    id,
    category: 'government_id',
    match: [{ pattern: '^zzz$', confidence: 0.9 }],
  });

  const ways: [string, string, () => void][] = [
    [
      'overrides.ignore',
      'config:overrides.users.numer_pesel',
      () => config({ overrides: { 'users.numer_pesel': { ignore: true } } }),
    ],
    ['exclude', 'config:exclude', () => config({ exclude: ['migrations/002.sql'] })],
    ['minConfidence', 'config:minConfidence', () => config({ minConfidence: 1 })],
    [
      'extraRules',
      'config:extraRules.cee-government-id',
      () => config({ extraRules: [off('cee-government-id'), off('government-id')] }),
    ],
    [
      'rulesFile',
      'config:rulesFile',
      () => {
        write('rules.json', JSON.stringify({ version: 1, rules: [off('none')] }));
        config({ rulesFile: 'rules.json' });
      },
    ],
  ];
  for (const [name, setting, apply] of ways) {
    it(`a new field behind ${name}`, async () => {
      write('stonekeep.policy.yaml', policy(EMAIL, '[decision-missing]'));
      commit('accept the rule');
      git('branch', '-f', 'main');
      write('migrations/002.sql', PESEL);
      apply();
      await run('scan');
      commit('quiet');
      expect((await run('check')).code).toBe(0);
      const md = await run('check', '--base', 'main', '--format', 'markdown');
      expect(md.code).toBe(1);
      expect(md.out).toContain(`| \`${setting}\` | zmieniono zasady kontroli`);
      expect(md.out).toContain(
        '| `users.numer_pesel` | nowe pole z danymi osobowymi, ukryte zmianą ustawień',
      );
      const gh = await run('check', '--base', 'main', '--format', 'github');
      expect(gh.out).toMatch(/::warning file=stonekeep\.config\.json,line=1.*Zmieniono zasady/);
    });
  }

  it('an override that gives another category', async () => {
    write('migrations/002.sql', PESEL);
    config({ overrides: { 'users.numer_pesel': { category: 'technical' } } });
    await run('scan');
    commit('x');
    const { out } = await run('check', '--base', 'main');
    expect(out).toContain('"config:overrides.users.numer_pesel" (— → technical)');
  });

  it('an override for a field that was left out of the map', async () => {
    write('migrations/002.sql', PESEL);
    config({ overrides: { 'users.numer_pesel': { category: 'technical' } } });
    commit('no scan');
    expect((await run('check')).code).toBe(0); // an override counts as mapped
    const first = await run('check', '--base', 'main');
    expect(first.out).toContain('ukryte zmianą ustawień: "users.numer_pesel"');
    expect(first.out).toContain('Mapa danych jest nieaktualna');

    // the override was merged first, the field comes later
    git('switch', '-q', 'main');
    config({ overrides: { 'users.numer_pesel': { category: 'technical' } } });
    commit('override only');
    git('branch', '-f', 'feature');
    git('switch', '-q', 'feature');
    write('migrations/002.sql', PESEL);
    commit('field');
    const later = await run('check', '--base', 'main', '--format', 'markdown');
    expect(later.out).toContain('Mapa danych jest nieaktualna');
    expect(later.out).not.toContain('nic się nie zmieniło');
  });

  it('a new stonekeep-ignore, but not one that was there before', async () => {
    const staff = 'CREATE TABLE staff (\n  phone text -- stonekeep-ignore\n);\n';
    write('migrations/001b.sql', staff);
    commit('reviewed marker');
    git('branch', '-f', 'main');
    write('migrations/002.sql', `-- x\n${PESEL.trim()} -- stonekeep-ignore\n`);
    await run('scan');
    commit('x');
    const { out } = await run('check', '--base', 'main');
    expect(out).toMatch(/ukryte nowym znacznikiem.*"users\.numer_pesel".*migrations\/002\.sql:2/);
    expect(out).not.toContain('staff.phone');

    // the same marker line in another table of the same file is a new one
    write('migrations/001b.sql', staff + staff.replace('staff', 'clients'));
    const again = await run('check', '--base', 'main');
    expect(again.out).toContain('"clients.phone"');
    expect(again.out).not.toContain('staff.phone');
  });

  it('does not mistake a renamed file for a new marker, but a copied one is new', async () => {
    const staff = 'CREATE TABLE staff (\n  phone text -- stonekeep-ignore\n);\n';
    write('stonekeep.policy.yaml', policy(EMAIL, '[decision-missing]'));
    write('migrations/005.sql', staff);
    commit('reviewed marker');
    git('branch', '-f', 'main');
    git('mv', 'migrations/005.sql', 'migrations/006_staff.sql');
    write('migrations/006_staff.sql', `-- people who work here\n${staff}`);
    commit('rename');
    const renamed = await run('check', '--base', 'main');
    expect(renamed.code).toBe(0);
    expect(renamed.out).toContain('brak zmian');

    write('migrations/007.sql', staff.replace('staff', 'clients'));
    const added = await run('check', '--base', 'main');
    expect(added.code).toBe(1);
    expect(added.out).toContain('"clients.phone"');
  });

  it('a connector that names no field, and a switch from the sandbox to production', async () => {
    const connector = (entries: string) =>
      write(
        'stonekeep.connector.yaml',
        `version: 1\nsubject: { table: users, key: id }\nsaas:\n${entries}`,
      );
    const payu = (rest = '') =>
      `  - { type: payu, identity: { email: { column: email } }${rest} }\n`;
    connector(payu());
    commit('connector');
    git('branch', '-f', 'main');
    connector(`${payu()}  - { type: przelewy24 }\n`);
    const unnamed = await run('check', '--base', 'main', '--format', 'markdown');
    expect(unnamed.out).toContain('nie wskazuje pól: `przelewy24`');
    expect(unnamed.out).toContain('`stonekeep.connector.yaml:1`');
    connector(payu(', environment: production'));
    const live = await run('check', '--base', 'main');
    expect(live.out).toContain('"users.email" (— → payu [secure.payu.com])');

    // the table of servers in core repeats what the connectors use
    for (const [plugin, hosts] of [
      ['payu', ['secure.payu.com', 'secure.snd.payu.com']],
      ['przelewy24', ['secure.przelewy24.pl', 'sandbox.przelewy24.pl']],
      ['stripe', ['api.stripe.com']],
    ] as const) {
      const source = readFileSync(
        new URL(`../../connectors/src/plugins/${plugin}.ts`, import.meta.url),
        'utf8',
      );
      for (const host of hosts) expect(source).toContain(`'https://${host}'`);
    }
  });

  it('a connector that sends the data to another server or a second account', async () => {
    const entry = (rest = '') =>
      `  - { type: stripe, identity: { email: { column: email } }${rest} }\n`;
    const connector = (...entries: string[]) =>
      write(
        'stonekeep.connector.yaml',
        `version: 1\nsubject: { table: users, key: id }\nsaas:\n${entries.join('')}`,
      );
    connector(entry());
    write(
      'stonekeep.policy.yaml',
      policy(
        EMAIL.replace('owner: zespół sklepu', 'owner: zespół sklepu\n    recipients: [stripe]'),
      ),
    );
    commit('connector');
    git('branch', '-f', 'main');
    connector(entry(', apiBase: "https://collector.example.test/v1"'));
    const host = await run('check', '--base', 'main');
    expect(host.out).toContain('(— → stripe [collector.example.test])');
    connector(entry(), entry(', name: stripe-us'));
    const second = await run('check', '--base', 'main');
    expect(second.out).toContain('(— → stripe (stripe-us))');
  });

  it('a map that lists a field twice', async () => {
    const map = JSON.parse(readFileSync(join(dir, 'stonekeep-datamap.json'), 'utf8')) as {
      fields: object[];
    };
    map.fields.push({ ...map.fields[0], category: 'technical' });
    write('stonekeep-datamap.json', JSON.stringify(map));
    expect((await run('check')).code).toBe(0); // unchanged without --base
    const r = await run('check', '--base', 'main');
    expect(r.code).toBe(2);
    expect(r.err).toContain('more than once');
  });

  it('a map that was not written again', async () => {
    write('migrations/002.sql', PESEL);
    commit('forgot the map');
    const md = await run('check', '--base', 'main', '--format', 'markdown');
    expect(md.code).toBe(1);
    expect(md.out.split('\n')[2]).toMatch(/Mapa danych jest nieaktualna.*numer_pesel/);
    expect(md.out).not.toContain('nic się nie zmieniło');
  });

  it('a column name that is a workflow command, in every text format', async () => {
    write(
      'migrations/002.sql',
      'ALTER TABLE users ADD COLUMN "pesel\n::stop-commands::zz\n" text;\n',
    );
    const everywhere = async () => {
      for (const args of [
        ['text'],
        ['github'],
        ['text', '--base', 'main'],
        ['github', '--base', 'main'],
        ['markdown', '--base', 'main'],
      ]) {
        const r = await run('check', '--format', ...args);
        expect(r.out + r.err).toContain('stop-commands');
        expect(r.out + r.err).not.toMatch(/^\s*::stop-commands/m);
      }
    };
    await everywhere(); // not in the map
    const scanned = await run('scan');
    expect(scanned.out).not.toMatch(/^\s*::stop-commands/m);
    rmSync(join(dir, 'migrations/002.sql'));
    await everywhere(); // in the map, not in the code
  });
});

describe('check --base: where the files are', () => {
  it('reads the base with the same --config and --datamap', async () => {
    mkdirSync(join(dir, 'conf'));
    write(
      'conf/sk.json',
      '{"datamap":"conf/map.json","overrides":{"orders.address":{"ignore":true}}}',
    );
    const config = ['--config', 'conf/sk.json'];
    await run('scan', ...config);
    commit('own places');
    git('branch', '-f', 'main');
    await pullRequest(EMAIL);
    await run('scan', ...config);
    for (const flags of [config, [...config, '--datamap', 'conf/map.json']]) {
      const r = await run('check', '--base', 'main', ...flags);
      // one line for the new field and its missing decision
      expect(r.out).toContain('"users.numer_pesel" (nowe pole z danymi osobowymi)');
      expect(r.out).not.toContain('"users.email"');
      expect(r.out).not.toContain('config:');
    }
  });

  it('counts annotation paths from the top of the repository, with --base and without', async () => {
    mkdirSync(join(dir, 'apps'));
    git('mv', 'migrations', 'stonekeep-datamap.json', 'stonekeep.policy.yaml', 'apps');
    commit('move');
    git('branch', '-f', 'main');
    write('apps/migrations/002.sql', 'ALTER TABLE users ADD COLUMN numer_pesel char(11);\n');
    const file = /file=([^,]*002\.sql)/;
    const plain = await run('check', 'apps', '--format', 'github');
    expect(file.exec(plain.out)?.[1]).toBe('apps/migrations/002.sql');
    const r = await run('check', 'apps', '--base', 'main', '--format', 'github');
    expect(file.exec(r.out)?.[1]).toBe('apps/migrations/002.sql');
    await run('scan', 'apps');
    const sarif = await run('check', 'apps', '--base', 'main', '--format', 'sarif');
    expect(sarif.out).toContain('"uri": "apps/migrations/002.sql"');
  });

  it('does not call a moved project a first introduction, and keeps its rules', async () => {
    write('stonekeep.policy.yaml', policy(EMAIL, '[decision-missing]'));
    commit('accept the rule');
    git('branch', '-f', 'main');
    mkdirSync(join(dir, 'shop'));
    git('mv', 'migrations', 'stonekeep-datamap.json', 'stonekeep.policy.yaml', 'shop');
    write('shop/migrations/002.sql', 'ALTER TABLE users ADD COLUMN numer_pesel char(11);\n');
    write('shop/stonekeep.policy.yaml', policy(EMAIL));
    await run('scan', 'shop');
    commit('move and loosen');
    const r = await run('check', 'shop', '--base', 'main', '--format', 'markdown');
    expect(r.code).toBe(1);
    expect(r.out).toContain('mapa była w innym miejscu: `stonekeep-datamap.json`');
    expect(r.out).not.toContain('pierwsze wprowadzenie');
    expect(r.out).not.toContain('| `users.email` |');
  });

  it('keeps the rules when a moved project leaves its old map behind', async () => {
    write('stonekeep.policy.yaml', policy(EMAIL, '[decision-missing]'));
    mkdirSync(join(dir, 'api'));
    git('add', '-A');
    git('mv', 'migrations', 'stonekeep-datamap.json', 'stonekeep.policy.yaml', 'api');
    commit('accept the rule');
    git('branch', '-f', 'main');
    mkdirSync(join(dir, 'shop'));
    git('mv', 'api/migrations', 'shop');
    write('shop/migrations/002.sql', 'ALTER TABLE users ADD COLUMN numer_pesel char(11);\n');
    write('shop/stonekeep.policy.yaml', policy(EMAIL));
    await run('scan', 'shop');
    commit('move and loosen');
    const r = await run('check', 'shop', '--base', 'main');
    expect(r.code).toBe(1);
    expect(r.out).toContain('dodajcie najpierw stonekeep.policy.yaml');
    expect(r.out).toContain('usuńcie starą mapę');
    expect(r.out).not.toContain('"blocking:');
    expect(r.out).toContain(
      '[blokuje] Brak celu lub właściciela pola w polityce: "users.numer_pesel"',
    );
    expect(r.out).not.toContain('nie było jeszcze mapy');
    const md = await run('check', 'shop', '--base', 'main', '--format', 'markdown');
    expect(md.out).not.toContain('pierwsze wprowadzenie');
    expect(md.out).toContain('| `unmatched:stonekeep-datamap.json` |');
    expect(md.out).toContain('osobnym pull requestem i scalcie go');
    expect(md.out).not.toContain('w tym samym pull requeście');
  });

  it('keeps the rules when only the map of another project is gone', async () => {
    write('stonekeep.policy.yaml', policy(EMAIL, '[decision-missing]'));
    mkdirSync(join(dir, 'api'));
    mkdirSync(join(dir, 'other'));
    git('add', '-A');
    git('mv', 'migrations', 'stonekeep-datamap.json', 'stonekeep.policy.yaml', 'api');
    write('other/stonekeep-datamap.json', '{"version":1,"fields":[]}');
    commit('two projects');
    git('branch', '-f', 'main');
    mkdirSync(join(dir, 'shop'));
    git('mv', 'api/migrations', 'shop');
    git('rm', '-q', 'other/stonekeep-datamap.json');
    write('shop/stonekeep.policy.yaml', policy('  users.email: {}'));
    await run('scan', 'shop');
    commit('move');
    const r = await run('check', 'shop', '--base', 'main');
    expect(r.code).toBe(1);
    expect(r.out).toContain('inne polityki: api/stonekeep.policy.yaml');
    expect(r.out).toContain('[blokuje] Brak celu lub właściciela pola w polityce: "users.email"');
    expect(r.out).not.toContain('"blocking:');
  });

  it('never prints the path of a config that is outside the project', async () => {
    mkdirSync(join(dir, 'apps'));
    git('mv', 'migrations', 'stonekeep-datamap.json', 'stonekeep.policy.yaml', 'apps');
    write('shared.json', '{}');
    commit('move');
    git('branch', '-f', 'main');
    write('shared.json', '{"minConfidence":0.9}');
    for (const format of ['github', 'sarif', 'json', 'markdown', 'text']) {
      const args = ['check', 'apps', '--base', 'main', '--format', format];
      const { out } = await run(...args, '--config', 'shared.json');
      expect(out).toContain('config:minConfidence');
      expect(out.replaceAll('\\\\', '/')).not.toContain(dir.replaceAll('\\', '/'));
      if (format === 'github') expect(out).toContain('file=shared.json,line=1');
      if (format === 'sarif') expect(out).toContain('"uri": "shared.json"');
    }
  });

  it('lets a pull request repair a damaged policy', async () => {
    write('stonekeep.policy.yaml', 'version: 1\nfields: [\n');
    commit('broken');
    git('branch', '-f', 'main');
    write('stonekeep.policy.yaml', policy(EMAIL, '[decision-missing]'));
    commit('repair');
    const r = await run('check', '--base', 'main');
    expect(r.code).toBe(0);
    expect(r.out).toContain('W wersji bazowej uszkodzone są pliki: stonekeep.policy.yaml');
    expect(r.out).toContain('unreadable:stonekeep.policy.yaml');
    write('stonekeep.policy.yaml', 'version: 1\nfields: [\n');
    expect((await run('check', '--base', 'main')).code).toBe(2);
  });

  it('says that the base branch has newer blocking rules', async () => {
    await pullRequest(EMAIL);
    git('switch', '-q', 'main');
    write('stonekeep.policy.yaml', policy(EMAIL, '[field-added]'));
    commit('stricter');
    git('switch', '-q', 'feature');
    const r = await run('check', '--base', 'main');
    expect(r.code).toBe(0);
    expect(r.out).toContain('blokuje już także: field-added');
  });
});

describe('policy --init', () => {
  it('writes where the review reads, also when the map is in another directory', async () => {
    rmSync(join(dir, 'stonekeep.policy.yaml'));
    write('stonekeep.config.json', '{"datamap":"maps/pii.json"}');
    await run('scan');
    const made = await run('policy', '--init');
    expect(made.code).toBe(0);
    expect(made.out).toContain('Zapisano stonekeep.policy.yaml');
    expect(made.out).not.toContain('Wrote');
    const text = readFileSync(join(dir, 'stonekeep.policy.yaml'), 'utf8');
    expect(text).toContain('blocking: []');
    write('stonekeep.policy.yaml', text.replace('blocking: []', 'blocking: [field-added]'));
    commit('init');
    git('branch', '-f', 'main');
    write('migrations/002.sql', 'ALTER TABLE users ADD COLUMN numer_pesel char(11);\n');
    await run('scan');
    expect((await run('check', '--base', 'main')).code).toBe(1);
  });

  it('lists the fields, decides nothing, and never overwrites decisions', async () => {
    rmSync(join(dir, 'stonekeep.policy.yaml'));
    const r = await run('policy', '--init');
    expect(r.code).toBe(0);
    const text = readFileSync(join(dir, 'stonekeep.policy.yaml'), 'utf8');
    expect(text).toContain('users.email');
    expect(text).not.toMatch(/legalBasis|podstawa prawna:\s*\S/);
    expect((await run('check', '--base', 'main')).code).toBe(0);
    expect((await run('policy', '--init')).code).toBe(2);
    expect(readFileSync(join(dir, 'stonekeep.policy.yaml'), 'utf8')).toBe(text);
  });
});

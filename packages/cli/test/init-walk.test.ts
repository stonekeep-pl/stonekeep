/** A new user does what `init` prints, one command after another, in a real repository. */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { VERSION } from '@stonekeep/core/scan';
import { checkedPaths, gitlabJob, githubWorkflow, isOldWorkflow } from '../src/ci.js';
import { typed, versionFor } from '../src/hint.js';
import { main, type Io } from '../src/index.js';

// The YAML library of the core; the CLI has none of its own.
const { parse: parseYaml } = createRequire(new URL('../../core/package.json', import.meta.url))(
  'yaml',
) as { parse: (text: string) => unknown };

const temps: string[] = [];
afterAll(() => temps.forEach((t) => rmSync(t, { recursive: true, force: true, maxRetries: 5 })));
const put = (dir: string, path: string, text: string): void => {
  mkdirSync(dirname(join(dir, path)), { recursive: true });
  writeFileSync(join(dir, path), text);
};
const git = (dir: string, ...args: string[]): string =>
  execFileSync(
    'git',
    ['-c', 'user.name=T', '-c', 'user.email=t@example.test', '-c', 'core.autocrlf=false', ...args],
    { cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] },
  );
const SHOP = {
  'db/001.sql':
    'CREATE TABLE customers (id integer PRIMARY KEY, email text NOT NULL, phone varchar(32));\n',
  'package.json': JSON.stringify({
    name: 'maly-sklep',
    dependencies: { axios: '1', pino: '9', openai: '4', react: '19' },
  }),
  'src/customer.ts': 'export interface Customer { id: number; email: string; phone: string }\n',
  'src/notify.ts': `import axios from 'axios';
import type { Customer } from './customer';
const COURIER_API_URL = process.env.COURIER_API_URL ?? '';
export async function notify(customer: Customer): Promise<void> {
  await axios.post(COURIER_API_URL, { phone: customer.phone });
}
`,
};
function shop({
  at = '.',
  files = SHOP,
  branch = 'main',
}: { at?: string; files?: Readonly<Record<string, string>>; branch?: string } = {}): string {
  const dir = mkdtempSync(join(tmpdir(), 'stonekeep-walk-'));
  temps.push(dir);
  for (const [path, text] of Object.entries(files)) put(join(dir, at), path, text);
  git(dir, 'init', '-q', '-b', branch);
  return dir;
}
async function run(cwd: string, argv: readonly string[], env: Io['env'] = {}) {
  let out = '';
  let err = '';
  const io: Io = { stdout: (t) => (out += t), stderr: (t) => (err += t), cwd, env };
  return { code: await main(argv, io), out, err };
}
/** The commands under "Co dalej", as a shell would split them. */
function commands(text: string): string[][] {
  const next = text.slice(text.indexOf('Co dalej:'));
  return [
    ...next.matchAll(
      /(?<![\w@5] )(?<=[ (])stonekeep(?:\.cmd)? ((?:[a-z]+)(?: (?:"[^"]*"|[^\s"()]+))*)/g,
    ),
  ].map((m) => (m[1]?.match(/"[^"]*"|\S+/g) ?? []).map((w) => w.replace(/^"|"$|[.,]$/g, '')));
}

describe('the steps that init prints', () => {
  it.each([
    ['the current folder', '.'],
    ['a folder with a space', 'apps/Mały Sklep'],
  ])(
    'work one after another: %s',
    async (_, at) => {
      const dir = shop({ at });
      git(dir, 'add', '-A');
      git(dir, 'commit', '-qm', 'sklep');
      const first = await run(dir, ['init', ...(at === '.' ? [] : [at]), '--ci', 'github']);
      expect([first.code, first.err]).toEqual([0, '']);
      const list = commands(first.out);
      expect(list.map(([name]) => name)).toEqual([
        ...['scan', 'check', 'flows', 'pr', 'wydanie'],
        ...['ropa', 'porady', 'dokumenty'],
      ]);
      const said = first.out;
      expect(said).toContain('axios (zapytania HTTP), pino (dziennik), openai (usługa AI)');
      expect(said).not.toContain('react');
      for (const argv of list) {
        // The sentence about a release names the folder to run it in.
        const cwd = argv[0] === 'wydanie' ? join(dir, at) : dir;
        const r = await run(cwd, argv);
        expect([argv.join(' '), r.code, r.err.includes('error')]).toEqual([
          argv.join(' '),
          0,
          false,
        ]);
        if (argv[0] !== 'flows') continue;
        expect(r.out).toContain('COURIER_API_URL -> „courier”, firma zewnętrzna?  src/notify.ts');
        const config = JSON.parse(readFileSync(join(dir, at, 'stonekeep.config.json'), 'utf8')) as {
          flows: unknown;
          overrides: unknown;
        };
        expect(config.flows).toEqual({
          targets: { COURIER_API_URL: { name: 'courier', kind: 'external_service' } },
        });
        expect(config.overrides).toEqual({});
        // "Zatwierdź pliki w repozytorium."
        git(dir, 'add', '-A');
        git(dir, 'commit', '-qm', 'stonekeep');
        // "Następną zmianę zrób na osobnej gałęzi"
        git(dir, 'switch', '-qc', 'zmiana');
        put(join(dir, at), 'db/002.sql', 'ALTER TABLE customers ADD COLUMN city text;\n');
        expect((await run(dir, ['scan', ...(at === '.' ? [] : [at])])).code).toBe(0);
        git(dir, 'add', '-A');
        git(dir, 'commit', '-qm', 'miasto');
      }
      const report = readFileSync(join(dir, at, 'raport/raport-wydania.json'), 'utf8');
      // The same rule as the report: settings, package.json, folder.
      const project = 'maly-sklep';
      expect(JSON.parse(report)).toMatchObject({
        project,
        client: 'Nazwa klienta',
        state: 'to_decide',
      });
      expect(report).toContain('city');
      expect(said).toContain(`Projekt nazywa się w raporcie „${project}” (z package.json)`);
    },
    120_000,
  );

  it('a change on another branch is compared with the branch that is there', async () => {
    const dir = shop({ branch: 'glowna' });
    const before = await run(dir, ['init', '--ci', 'none']);
    expect(before.out).toContain('pr --base glowna');
    git(dir, 'add', '-A');
    git(dir, 'commit', '-qm', 'sklep');
    git(dir, 'branch', '-m', 'master');
    git(dir, 'switch', '-qc', 'zmiana');
    expect((await run(dir, ['init', '--ci', 'none'])).out).toContain('pr --base master');
    git(dir, 'tag', 'v1.4.0', 'master');
    const tagged = (await run(dir, ['init', '--ci', 'none'])).out;
    expect(tagged).toContain('pr --base master');
    expect(tagged).toContain('wydanie --base v1.4.0');
  });

  it('without code there is nothing to follow, without Git nothing to compare', async () => {
    const dir = shop({ files: { 'db/001.sql': SHOP['db/001.sql'] } });
    const names = commands((await run(dir, ['init', '--ci', 'none'])).out).map(([n]) => n);
    expect(names).not.toContain('flows');
    expect(names).toContain('pr');
    rmSync(join(dir, '.git'), { recursive: true, force: true });
    const bare = commands((await run(dir, ['init', '--ci', 'none'])).out).map(([n]) => n);
    expect(bare).toEqual(['scan', 'check', 'ropa', 'porady', 'dokumenty']);
  });
});

describe('flows before and after the section', () => {
  it('without it: one command, in Polish; with recipients already there: nothing is changed', async () => {
    const dir = shop();
    await run(dir, ['init', '--ci', 'none']);
    const missing = run(dir, ['flows']);
    expect((await missing).code).toBe(2);
    expect((await missing).err).toMatch(
      /nie ma jeszcze sekcji "flows".*stonekeep(\.cmd)? flows --init/,
    );
    expect((await run(dir, ['flows', '--init'])).code).toBe(0);
    const config = readFileSync(join(dir, 'stonekeep.config.json'), 'utf8');
    const again = await run(dir, ['flows', '--init']);
    expect([again.code, again.err.includes('ma już odbiorców')]).toEqual([2, true]);
    expect(readFileSync(join(dir, 'stonekeep.config.json'), 'utf8')).toBe(config);
  });
});

describe('flows --init says what the code sends', () => {
  const server = (body: string, head = ''): string =>
    `import express from 'express';\n${head}const app = express();\napp.post('/a', async (req, res) => {\n  const { email, tel } = req.body;\n  ${body}\n  res.sendStatus(204);\n});\n`;
  const NOTHING = 'Kod nie wysyła danych osobowych pod adres';

  it('never "nothing" when something is sent, whoever gets it', async () => {
    const dir = shop({
      files: {
        'db/001.sql': SHOP['db/001.sql'],
        'src/a.ts': server(
          `await stripe.customers.create({ email });
  await fetch('https://api.smsapi.pl/sms.do', { method: 'POST', body: tel });
  await fetch('https://api.crm-przyklad.pl/contacts', { method: 'POST', body: email });
  await klient.kontakt({ email });`,
          "import Stripe from 'stripe';\nimport { klient } from 'crm-nieznany';\nconst stripe = new Stripe('x');\n",
        ),
      },
    });
    await run(dir, ['init', '--ci', 'none']);
    const { out } = await run(dir, ['flows', '--init']);
    expect(out).not.toContain(NOTHING);
    expect(out).toContain('Odbiorcy rozpoznani bez wpisu: SMSAPI, Stripe.');
    const config = JSON.parse(readFileSync(join(dir, 'stonekeep.config.json'), 'utf8')) as {
      flows: { targets: unknown };
    };
    expect(config.flows.targets).toEqual({
      'api.crm-przyklad.pl': { name: 'api.crm-przyklad.pl', kind: 'external_service' },
      'crm-nieznany': { name: 'crm-nieznany', kind: 'external_service' },
    });
    // the proposal is accepted as it was written
    expect((await run(dir, ['flows'])).out).toContain('api.crm-przyklad.pl');
  });

  it('a shop that asks its database with SQL written in the code: what leaves is said, and who gets it', async () => {
    const dir = shop({
      files: {
        'db/001.sql':
          'CREATE TABLE klienci (id integer PRIMARY KEY, imie text, telefon text, adres text, email text);\n',
        'package.json': JSON.stringify({
          name: 'sklep-sql',
          dependencies: { pg: '8', nodemailer: '6' },
        }),
        'src/wysylka.ts': `import nodemailer from 'nodemailer';
import { Pool } from 'pg';
const pool = new Pool();
const poczta = nodemailer.createTransport({ host: process.env.SMTP_HOST });
export async function nadaj(id: number): Promise<void> {
  const { rows } = await pool.query('SELECT imie, telefon, adres, email FROM klienci WHERE id = $1', [id]);
  const k = rows[0];
  await fetch('https://api.kurier-probny.example/v1/przesylki', {
    method: 'POST',
    body: JSON.stringify({ odbiorca: k.imie, telefon: k.telefon, adres: k.adres }),
  });
  await poczta.sendMail({ to: k.email, subject: 'Paczka', text: 'Dzień dobry ' + k.imie });
}
`,
      },
    });
    await run(dir, ['init', '--ci', 'none']);
    const { out } = await run(dir, ['flows', '--init']);
    expect(out).not.toContain('nie widać wysyłania');
    expect(out).not.toContain('nie ma odbiorców');
    expect(out).toContain(
      'api.kurier-probny.example -> „api.kurier-probny.example”, firma zewnętrzna?',
    );
    expect(out).toContain('Odbiorcy rozpoznani bez wpisu: poczta e-mail.');
    expect(out).toContain('**klienci.telefon**');
    expect(out).toContain('**klienci.adres**');
    expect(out).not.toContain('zapytanie SQL wpisane w kodzie');
  });

  it('only a recipient known by its package: no entry is needed, and nobody reads "there are no recipients"', async () => {
    const dir = shop({
      files: {
        'db/001.sql': 'CREATE TABLE klienci (id integer PRIMARY KEY, imie text, email text);\n',
        'src/poczta.ts': `import nodemailer from 'nodemailer';
import { Pool } from 'pg';
const pool = new Pool();
const poczta = nodemailer.createTransport({ host: process.env.SMTP_HOST });
export async function powitaj(): Promise<void> {
  const { rows } = await pool.query('SELECT imie, email FROM klienci');
  for (const k of rows) await poczta.sendMail({ to: 'biuro@partner.example', text: 'Nowy klient ' + k.imie });
}
`,
      },
    });
    await run(dir, ['init', '--ci', 'none']);
    const { out } = await run(dir, ['flows', '--init']);
    expect(out).not.toContain('nie ma odbiorców');
    expect(out).toContain('odbiorców, których znalazł Stonekeep, rozpoznał sam');
    expect(out).toContain('Odbiorcy rozpoznani bez wpisu: poczta e-mail.');
  });

  it('a query that cannot be read is said first, and never "nothing is sent"', async () => {
    const dir = shop({
      files: {
        'db/001.sql': 'CREATE TABLE klienci (id integer PRIMARY KEY, imie text, email text);\n',
        'src/eksport.ts': `import { Pool } from 'pg';
const pool = new Pool();
export async function eksport(sql: string): Promise<void> {
  const { rows } = await pool.query(sql);
  await fetch('https://api.partner.example/import', { method: 'POST', body: JSON.stringify(rows) });
}
`,
      },
    });
    await run(dir, ['init', '--ci', 'none']);
    const { out } = await run(dir, ['flows', '--init']);
    expect(out).not.toContain(NOTHING);
    expect(out).not.toContain('nie widać wysyłania');
    const first = out.indexOf('Zapytań SQL, których nie udało się odczytać: 1.');
    expect(first).toBeGreaterThan(-1);
    expect(first).toBeLessThan(out.indexOf('Nie udało się ustalić, czy kod wysyła dane osobowe'));
  });

  it('"nothing" only when nothing stayed open either', async () => {
    const quiet = shop({
      files: { 'db/001.sql': SHOP['db/001.sql'], 'src/a.ts': 'export const a = 1;\n' },
    });
    await run(quiet, ['init', '--ci', 'none']);
    const said = (await run(quiet, ['flows', '--init'])).out;
    expect(said).toContain(NOTHING);
    // the file got `"flows": {}`: the output says that, and what an empty section is for
    expect(
      (JSON.parse(readFileSync(join(quiet, 'stonekeep.config.json'), 'utf8')) as { flows: object })
        .flows,
    ).toEqual({});
    expect(said).not.toContain('Zapisano sekcję "flows"');
    expect(said).toContain(
      'Zapisano pustą sekcję "flows": {} w stonekeep.config.json: w kodzie nie ma odbiorców, których trzeba by nazwać.',
    );
    const open = shop({
      files: { 'db/001.sql': SHOP['db/001.sql'], 'src/a.ts': server('nieznana[tel](email);') },
    });
    await run(open, ['init', '--ci', 'none']);
    const { out } = await run(open, ['flows', '--init']);
    expect(out).not.toContain(NOTHING);
    expect(out).toContain('Miejsca, których nie udało się ustalić: 1.');
  });

  it('a recipient that the rules of the client call AI is AI here too', async () => {
    const dir = shop({
      files: {
        'db/001.sql': SHOP['db/001.sql'],
        'src/a.ts': server(
          "await fetch(process.env.ASYSTENT_URL!, { method: 'POST', body: email });",
        ),
        'stonekeep.change-policy.yaml':
          "version: 1\nrevision: '1'\nproject: sklep\naiRecipients: [Asystent Fala]\n",
      },
    });
    await run(dir, ['init', '--ci', 'none']);
    const file = join(dir, 'stonekeep.config.json');
    const config = JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown>;
    const targets = { ASYSTENT_URL: { name: 'Asystent Fala', kind: 'external_service' } };
    writeFileSync(file, JSON.stringify({ ...config, flows: { targets } }));
    const { out } = await run(dir, ['flows']);
    expect(out).toMatch(/zapytanie do usługi AI: usługa AI .?Asystent Fala/);
    expect(out).not.toContain('zewnętrzna firma');
  });
});

describe('--force', () => {
  it('never loses what a person wrote: a copy stays beside the file, each time another one', async () => {
    const dir = shop({});
    await run(dir, ['init', '--ci', 'github']);
    const file = (name: string): string => join(dir, name);
    const mine =
      '{ "exclude": ["stare/**"], "overrides": { "customers.email": { "ignore": true, "note": "Decyzja" } } }\n';
    put(dir, 'stonekeep.config.json', mine);
    const record = readFileSync(file('stonekeep.ropa.yaml'), 'utf8').replace(
      'TODO: nazwa administratora',
      'Sklep Maria',
    );
    put(dir, 'stonekeep.ropa.yaml', record);
    const look = await run(dir, ['init', '--force', '--dry-run', '--ci', 'none']);
    expect(look.out).toContain('stonekeep.config.json.kopia-1');
    expect(existsSync(file('stonekeep.config.json.kopia-1'))).toBe(false);
    const r = await run(dir, ['init', '--force', '--ci', 'none']);
    expect(r.code).toBe(0);
    expect(r.out).toContain('stonekeep.config.json.kopia-1');
    expect(readFileSync(file('stonekeep.config.json.kopia-1'), 'utf8')).toBe(mine);
    expect(readFileSync(file('stonekeep.ropa.yaml.kopia-1'), 'utf8')).toBe(record);
    put(dir, 'stonekeep.config.json', mine.replace('stare', 'nowe'));
    await run(dir, ['init', '--force', '--ci', 'none']);
    expect(readFileSync(file('stonekeep.config.json.kopia-1'), 'utf8')).toBe(mine);
    expect(readFileSync(file('stonekeep.config.json.kopia-2'), 'utf8')).toContain('nowe/**');
  });
});

describe('the language', () => {
  it('is the one asked for, then the one of the settings, then Polish', async () => {
    const dir = shop({});
    expect((await run(dir, ['init', '--dry-run'])).out).toContain('Co dalej');
    put(dir, 'stonekeep.config.json', '{ "language": "en" }\n');
    const settled = (await run(dir, ['init', '--ci', 'none'])).out;
    expect(settled).toContain('Review stonekeep-datamap.json');
    expect(settled).not.toContain('--lang en\n  2.'); // scan and check speak it without being asked
    const asked = (await run(dir, ['init', '--ci', 'none', '--lang', 'pl'])).out;
    expect(asked).toMatch(/stonekeep(?:\.cmd)? check --lang pl/);
  });

  it('a command that would speak another one is printed with the language', async () => {
    const dir = shop({});
    const { out } = await run(dir, ['init', '--ci', 'none', '--lang', 'en']);
    expect(out).toMatch(/stonekeep(?:\.cmd)? check --lang en/);
    expect((await run(dir, ['check', '--lang', 'en'])).out).not.toContain('Mapa');
  });
});

describe('a map from before the full names', () => {
  it('scan and check lead to one command in one line, and stop saying so once it is done', async () => {
    const dir = shop({ files: { 'db/1.sql': 'CREATE TABLE auth.users (id int, email text);\n' } });
    await run(dir, ['init', '--ci', 'none']);
    const map = join(dir, 'stonekeep-datamap.json');
    const full = readFileSync(map, 'utf8');
    expect(full).toContain('"auth.users.email"');
    const says = (text: string): number => text.match(/stonekeep(?:\.cmd)? migracja/g)?.length ?? 0;
    expect(says((await run(dir, ['check'])).out)).toBe(0);

    const old = JSON.parse(full) as { version: number; fields: Record<string, unknown>[] };
    const short = old.fields.map((f) => {
      const rest = Object.fromEntries(Object.entries(f).filter(([k]) => k !== 'schema'));
      return { ...rest, id: 'users.email' };
    });
    writeFileSync(map, JSON.stringify({ ...old, version: 1, fields: short }));
    const check = await run(dir, ['check']);
    expect([check.code, says(check.out)]).toEqual([0, 1]);
    expect(says((await run(dir, ['scan'])).out)).toBe(1);
    expect(says((await run(dir, ['scan'])).out)).toBe(0);
  });
});

describe('commands that read code, after npx', () => {
  const env = { npm_command: 'exec' };
  it('bring the compiler along, and a text that was changed once stays', () => {
    const once = typed(
      'potem: stonekeep flows --init, stonekeep check, (stonekeep pr --base main)',
      env,
      'linux',
    );
    // `flows` and `pr` came after 0.9.0: npx has to fetch a version that knows them.
    const cli = `@stonekeep/cli@${versionFor('pr')}`;
    const old = `@stonekeep/cli@${VERSION}`;
    expect(once).toBe(
      `potem: npx -p ${cli} -p typescript@5 stonekeep flows --init, npx ${old} check, (npx -p ${cli} -p typescript@5 stonekeep pr --base main)`,
    );
    expect(typed(once, env, 'linux')).toBe(once);
    expect(typed('stonekeep wydanie', {}, 'win32')).toBe('stonekeep.cmd wydanie');
  });

  it('leave the job printed for .gitlab-ci.yml as it runs there, on every system and after npx', () => {
    // The runner is Linux and has no `stonekeep.cmd`; a second npx inside the job would be wrong too.
    for (const path of ['', 'apps/Mały Sklep'])
      for (const platform of ['win32', 'linux'] as const)
        for (const how of [{}, env]) {
          const job = gitlabJob(path);
          expect(typed(job, how, platform), `${platform} ${JSON.stringify(how)}`).toBe(job);
        }
  });
});

describe('the CI files', () => {
  const both = (path: string): string[] => [githubWorkflow(path, 'pl'), gitlabJob(path)];

  it('name one version, check the map and judge the change', () => {
    for (const text of both('')) {
      expect(text.match(/@stonekeep\/cli@\S+/g)).toEqual(
        Array(2).fill(`@stonekeep/cli@${versionFor('pr')}`),
      );
      expect(text).toMatch(/stonekeep pr --base "/);
      expect(text).toContain('-p typescript@5');
      expect(isOldWorkflow(text)).toBe(false);
    }
    // a name of a branch never becomes a part of the script
    expect(githubWorkflow('', 'pl')).not.toContain('${{');
    // what runs does not change from one day to the next
    // what is not pinned says so, and how to do it
    expect(githubWorkflow('', 'pl')).toMatch(
      /# v4 to znacznik[\s\S]*skrót commitu[\s\S]*checkout@v4/,
    );
    expect(githubWorkflow('', 'en')).toMatch(/# v4 is a tag[\s\S]*commit hash[\s\S]*checkout@v4/);
    for (const text of both('')) expect(text).toMatch(/-p typescript@\d+\.\d+\.\d+ /);
    expect(githubWorkflow('', 'pl')).toMatch(/actions\/setup-node@[0-9a-f]{40} # v\d+\.\d+\.\d+\n/);
    expect(githubWorkflow('', 'pl')).toMatch(
      /actions\/checkout@\S+\n +with:\n +persist-credentials: false/,
    );
    expect(githubWorkflow('', 'pl')).toContain('fetch-depth: 0');
    expect(gitlabJob('')).toContain('GIT_DEPTH: 0');
  });

  it('a folder with a space is one word in both commands, and it is still recognised', () => {
    for (const text of both('apps/Mały Sklep')) {
      expect(text).toContain("check 'apps/Mały Sklep'");
      expect(text).toContain("stonekeep pr 'apps/Mały Sklep' --base");
      expect(checkedPaths(text)).toEqual(['apps/Mały Sklep']);
    }
  });

  it('the push that is checked goes to the default branch of this repository', async () => {
    const branches = async (dir: string) => {
      await run(dir, ['init', '--ci', 'github']);
      const text = readFileSync(join(dir, '.github/workflows/stonekeep.yml'), 'utf8');
      return (parseYaml(text) as { on: { push: { branches: unknown } } }).on.push.branches;
    };
    const commit = (dir: string) => {
      git(dir, 'add', '-A');
      git(dir, 'commit', '-qm', 'start');
    };
    expect(await branches(shop())).toEqual(['main']);
    expect(await branches(shop({ branch: 'master' }))).toEqual(['master']);
    expect(await branches(shop({ branch: '2.x' }))).toEqual(['2.x']);

    const onFeature = shop({ branch: 'master' });
    commit(onFeature);
    git(onFeature, 'checkout', '-qb', 'nowy-formularz');
    expect(await branches(onFeature)).toEqual(['master']);

    // a clone knows what the hosting calls the default branch, whatever else exists
    const hosted = shop({ branch: 'rozwoj' });
    commit(hosted);
    git(hosted, 'branch', 'main');
    const clone = mkdtempSync(join(tmpdir(), 'stonekeep-walk-'));
    temps.push(clone);
    git(clone, 'clone', '-q', hosted, '.');
    git(clone, 'checkout', '-qb', 'poprawka');
    expect(await branches(clone)).toEqual(['rozwoj']);
  });

  it('a branch name stays one literal entry', () => {
    const of = (branch: string) =>
      (
        parseYaml(githubWorkflow('', 'pl', '', branch)) as {
          on: { push: { branches: unknown } };
        }
      ).on.push.branches;
    expect(of('true')).toEqual(['true']);
    expect(of('a, b: [c')).toEqual(['a, b: \\[c']);
    expect(of('c++')).toEqual(['c\\+\\+']); // `+` is a pattern there
  });

  it('a file of an older version is left alone and named, once and not as a problem', async () => {
    const dir = shop();
    const old = githubWorkflow('', 'pl')
      .replace(/@stonekeep\/cli@[\d.]+/g, '@stonekeep/cli')
      .replace(/ {6}- if:[\s\S]*$/, '');
    put(dir, '.github/workflows/stonekeep.yml', old);
    const r = await run(dir, ['init']);
    expect(r.out).toContain('utworzyła starsza wersja');
    expect(r.out).not.toContain('! ');
    expect(readFileSync(join(dir, '.github/workflows/stonekeep.yml'), 'utf8')).toBe(old);
    expect((await run(dir, ['init', '--force'])).out).toContain('Usunięte wiersze');
    expect(readFileSync(join(dir, '.github/workflows/stonekeep.yml.kopia-1'), 'utf8')).toBe(old);
    expect((await run(dir, ['init'])).out).not.toContain('utworzyła starsza wersja');
  });
});

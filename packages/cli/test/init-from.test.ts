/** `init --from`: the second client of an agency gets the rules of the first one and nothing about it. */
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { EXIT_ERROR, EXIT_OK, main, type Io } from '../src/index.js';

let root: string;
const A = () => join(root, 'Przychodnia Zdrowie');
const B = () => join(root, 'klient-b');
const put = (dir: string, files: Record<string, unknown>) => {
  for (const [name, content] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, name)), { recursive: true });
    writeFileSync(
      join(dir, name),
      typeof content === 'string' ? content : JSON.stringify(content, null, 2),
    );
  }
};
async function run(cwd: string, ...argv: string[]) {
  let out = '';
  let err = '';
  const io: Io = { stdout: (t) => (out += t), stderr: (t) => (err += t), cwd, env: {} };
  return { code: await main(argv, io), out, err };
}
const config = () =>
  JSON.parse(readFileSync(join(B(), 'stonekeep.config.json'), 'utf8')) as Record<string, unknown>;
const map = () =>
  (
    JSON.parse(readFileSync(join(B(), 'stonekeep-datamap.json'), 'utf8')) as {
      fields: { id: string; category: string }[];
    }
  ).fields;

const SQL_B =
  'CREATE TABLE organizations (\n  id int,\n  nip varchar(10),\n  nip_wlasciciela varchar(10),\n  karta_pacjenta_nr text\n);\nCREATE TABLE users (\n  id int,\n  email text\n);\n';
const RULE = {
  id: 'karta-pacjenta',
  category: 'health',
  match: [{ pattern: '^karta_pacjenta', confidence: 0.9 }],
};
const CONFIG_A = {
  minConfidence: 0.4,
  exclude: ['stare-zdrowie/**', 'db/**'],
  overrides: {
    'organizations.nip': { ignore: true, note: 'spółka, decyzja SEKRET-A-NOTATKA' },
    'organizations.nip_wlasciciela': { ignore: true, note: 'firma, decyzja SEKRET-A-NOTATKA' },
    'wizyty_sekret_a.opis': { category: 'health', note: 'Dr Anna SEKRET-A-OSOBA' },
  },
  extraRules: [
    { ...RULE, description: 'zamówione przez SEKRET-A-OPIS' },
    {
      id: 'zdrowie-numer',
      category: 'identity',
      match: [{ pattern: '^przychodnia_zdrowie_id$', confidence: 0.9 }],
    },
  ],
};

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'stonekeep-agencja-'));
  put(A(), {
    'package.json': { name: '@sekret-a-firma/panel' },
    'stonekeep.config.json': CONFIG_A,
    'stonekeep.ropa.yaml':
      'version: 1\nlanguage: pl\ncontroller:\n  name: SEKRET-A-ADMINISTRATOR\n  contact: sekret-a@example.test\nactivities:\n  - id: a\n    name: a\n    purposes: [a]\n    legalBasis: [contract]\n    dataSubjects: [a]\n    retention: a\n',
    'stonekeep.policy.yaml':
      'version: 1\nblocking: [decision-missing]\nfields:\n  wizyty_sekret_a.opis:\n    purpose: SEKRET-A-CEL\n    owner: SEKRET-A-ZESPOL\nexceptions:\n  - field: organizations.nip_wlasciciela\n    rule: decision-missing\n    reason: SEKRET-A-POWOD\n    approvedBy: SEKRET-A-ROLA\n    expiresOn: 2027-01-01\n',
    'stonekeep-datamap.json': { version: 1, fields: [] },
  });
  put(B(), { 'db/1.sql': SQL_B });
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

const FROM = '../Przychodnia Zdrowie/stonekeep.config.json';

describe('init --from', () => {
  it('takes over rules, not decisions: a field that A ignored is in the map of B', async () => {
    const r = await run(B(), 'init', '--ci', 'none', '--from', FROM);
    expect(r.code).toBe(EXIT_OK);
    expect(config()).toEqual({
      minConfidence: 0.4,
      exclude: [],
      overrides: {},
      extraRules: [RULE],
    });
    expect(map().map((f) => [f.id, f.category])).toEqual([
      ['organizations.karta_pacjenta_nr', 'health'],
      ['organizations.nip_wlasciciela', 'government_id'],
      ['users.email', 'contact'],
    ]);
  });

  it('a field that is only a question in B is asked there, although A had decided it', async () => {
    await run(B(), 'init', '--ci', 'none', '--from', FROM);
    const { toCheck } = JSON.parse((await run(B(), 'scan', '--json')).out) as {
      toCheck: { id: string; why: string; category?: string }[];
    };
    // the tax number of an organisation: personal only if a sole trader is behind it
    expect(toCheck).toEqual([
      expect.objectContaining({
        id: 'organizations.nip',
        why: 'unclear',
        category: 'government_id',
      }),
    ]);
  });

  it('nothing of A is in any file of B', async () => {
    await run(B(), 'init', '--ci', 'none', '--from', FROM);
    const files = readdirSync(B(), { recursive: true, withFileTypes: true })
      .filter((e) => e.isFile())
      .map((e) => join(e.parentPath, e.name));
    expect(files.length).toBeGreaterThan(4);
    for (const f of files) {
      const text = `${relative(B(), f)}\n${readFileSync(f, 'utf8')}`;
      expect(text, f).not.toMatch(/sekret|zdrowie|przychodnia|Anna|firma, decyzja/i);
    }
  });

  it('a rule written with words and doubts arrives whole', async () => {
    const rule = {
      id: 'badanie',
      category: 'health',
      match: [{ words: ['health', 'result'], alone: true, not: 'thing', confidence: 0.9 }],
      doubts: ['thing', 'technical'],
      tableDoubts: ['catalog'],
      usual: 'health',
      types: ['xml'],
      typeConfidence: 0.7,
    };
    put(A(), { 'stonekeep.config.json': { ...CONFIG_A, extraRules: [rule] } });
    expect((await run(B(), 'init', '--ci', 'none', '--from', FROM)).code).toBe(EXIT_OK);
    expect(config().extraRules).toEqual([rule]);
  });

  it('says what stayed behind and why, without repeating it', async () => {
    const r = await run(B(), 'init', '--ci', 'none', '--from', FROM);
    expect(r.out).toContain('Z szablonu przeszły reguły rozpoznawania: karta-pacjenta');
    expect(r.out).toMatch(/decyzje o polach: 3/);
    expect(r.out).toMatch(/wykluczone foldery: 2/);
    expect(r.out).toMatch(/reguły, które mogą nazywać tamtego klienta: 1/);
    expect(r.out + r.err).not.toMatch(/SEKRET/);
  });

  it('keeps the blocking list of the policy and leaves every field of B open', async () => {
    const r = await run(B(), 'init', '--ci', 'none', '--from', FROM);
    const policy = readFileSync(join(B(), 'stonekeep.policy.yaml'), 'utf8');
    expect(policy).toMatch(/^blocking:\s*(\[\s*decision-missing\s*\]|\n\s*- decision-missing)/m);
    expect(policy).toContain('organizations.nip_wlasciciela');
    expect(policy).not.toContain('wizyty');
    expect(r.out).toContain('stonekeep.policy.yaml');
  });

  it('names the fields that a rule of the template hides in B', async () => {
    put(A(), {
      'stonekeep.config.json': {
        minConfidence: 0.99,
        extraRules: [
          { id: 'email', category: 'contact', match: [{ pattern: '^x$', confidence: 1 }] },
        ],
      },
    });
    const r = await run(B(), 'init', '--ci', 'none', '--from', FROM);
    expect(r.code).toBe(EXIT_OK);
    expect(r.out).toContain('users.email');
    expect(r.out).toContain('organizations.nip_wlasciciela');
    expect(r.out).toMatch(/nie pokaże/);
  });

  it('does not replace a configuration that B already has, and says that the template was not used', async () => {
    put(B(), {
      'stonekeep.config.json': { overrides: { 'users.email': { category: 'identity' } } },
    });
    const r = await run(B(), 'init', '--ci', 'none', '--from', FROM);
    expect(r.code).toBe(EXIT_ERROR);
    expect(r.err).toContain('już istnieje');
    expect(config()).toEqual({ overrides: { 'users.email': { category: 'identity' } } });
    expect(readdirSync(B()).sort()).toEqual(['db', 'stonekeep.config.json']);
  });

  it('a template that is missing, broken or the project itself stops before any file', async () => {
    put(root, { 'zly/stonekeep.config.json': '{ "overrides": {"x": "SEKRET' });
    for (const from of ['../nie-ma.json', '../zly/stonekeep.config.json']) {
      const r = await run(B(), 'init', '--ci', 'none', '--from', from);
      expect(r.code).toBe(EXIT_ERROR);
      expect(r.err).not.toContain('SEKRET');
      expect(readdirSync(B())).toEqual(['db']);
    }
  });

  it('--from takes the project folder too, and --dry-run writes nothing', async () => {
    const r = await run(
      B(),
      'init',
      '--ci',
      'none',
      '--from',
      '../Przychodnia Zdrowie',
      '--dry-run',
    );
    expect(r.code).toBe(EXIT_OK);
    expect(r.out).toContain('Z szablonu');
    expect(readdirSync(B())).toEqual(['db']);
  });

  it('does not change the project of A', async () => {
    const before = readdirSync(A()).map((f) => readFileSync(join(A(), f), 'utf8'));
    await run(B(), 'init', '--ci', 'none', '--from', FROM);
    expect(readdirSync(A()).map((f) => readFileSync(join(A(), f), 'utf8'))).toEqual(before);
  });
});

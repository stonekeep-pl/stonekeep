/** Two shops of one agency, with the same file and the same field: a decision counts for one only. */
import {
  copyFileSync,
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { main, type Io } from '../src/index.js';

const fixtures = fileURLToPath(new URL('../../../fixtures/dwa-sklepy/', import.meta.url));
const FILE = 'stonekeep-flows-decisions.json';
let dir: string;

function configure(shop: string, flows: object): void {
  writeFileSync(join(dir, shop, 'stonekeep.config.json'), JSON.stringify({ flows }));
}
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'stonekeep-decisions-'));
  cpSync(join(fixtures, 'wydanie-a'), join(dir, 'baza'), { recursive: true });
  for (const shop of ['sklep-1', 'sklep-2']) {
    cpSync(join(fixtures, 'wydanie-b'), join(dir, shop), { recursive: true });
    configure(shop, { organization: 'agencja', project: shop });
  }
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

async function run(...argv: string[]) {
  let out = '';
  let err = '';
  const io: Io = { stdout: (t) => (out += t), stderr: (t) => (err += t), cwd: dir, env: {} };
  return { code: await main(argv, io), out, err };
}
interface Report {
  findings: {
    id: string;
    variant: string;
    source: { entity: string; field: string };
    sink: { kind: string };
  }[];
  decisions?: { accepted: { id: string }[]; ignored: { id: string; why: string }[] };
}
const report = async (shop: string): Promise<Report> =>
  JSON.parse((await run('flows', shop, '--format', 'json')).out) as Report;
const logOf = (r: Report) =>
  r.findings.find((f) => f.sink.kind === 'log' && f.source.entity === 'Order') ?? {
    id: '',
    variant: '',
  };
const inAYear = new Date(Date.now() + 300 * 86_400_000).toISOString().slice(0, 10);
const accept = (shop: string, id: string, until = inAYear) =>
  run(
    'flows',
    shop,
    '--akceptuj',
    id,
    '--wlasciciel',
    'Anna Testowa',
    '--uzasadnienie',
    'Uzgodnione z klientem',
    '--do',
    until,
  );

describe('decisions about paths', () => {
  it('accepted in shop 1, open in shop 2, also when the file is copied there', async () => {
    const [one, two] = [logOf(await report('sklep-1')), logOf(await report('sklep-2'))];
    expect(one.id).toMatch(/^[0-9a-f]{16}$/);
    expect(two.id).not.toBe(one.id);

    expect((await accept('sklep-1', one.id)).code).toBe(0);
    expect((await report('sklep-1')).decisions?.accepted.map((d) => d.id)).toEqual([one.id]);
    expect((await report('sklep-2')).decisions).toBeUndefined();

    copyFileSync(join(dir, 'sklep-1', FILE), join(dir, 'sklep-2', FILE));
    const copied = await report('sklep-2');
    expect(copied.decisions?.accepted).toEqual([]);
    expect(copied.decisions?.ignored).toEqual([{ id: one.id, why: 'other_scope' }]);
    expect(logOf(copied).id).toBe(two.id);
    expect((await run('flows', 'sklep-2')).out).toContain('innej organizacji albo innego projektu');
  });

  it('only accepted paths stop --fail-on-new', async () => {
    const all = await report('sklep-1');
    const args = ['flows', 'sklep-1', '--base', 'baza', '--fail-on-new'];
    expect((await run(...args)).code).toBe(1);
    for (const f of all.findings.slice(1)) await accept('sklep-1', f.id);
    expect((await run(...args)).code).toBe(1);
    await accept('sklep-1', all.findings[0]?.id ?? '');
    expect((await run(...args)).code).toBe(0);
    // an accepted path is still shown
    expect((await report('sklep-1')).findings).toHaveLength(all.findings.length);
  });

  it('a migration that adds a table of the same name makes no new path', async () => {
    const files = {
      'prisma/schema.prisma': 'model Klient {\n  id Int @id\n  telefon String\n}\n',
      'a.ts': `import { PrismaClient } from '@prisma/client';
const prisma = new PrismaClient();
export async function a(id: number) {
  const k = await prisma.klient.findUnique({ where: { id } });
  console.log(k?.telefon);
}
`,
      'stonekeep.config.json': '{"flows": {"organization": "agencja", "project": "p"}}',
    };
    for (const root of ['przed', 'p'])
      for (const [file, text] of Object.entries(files)) {
        mkdirSync(join(dir, root, 'prisma'), { recursive: true });
        writeFileSync(join(dir, root, file), text);
      }
    for (const root of ['przed', 'p']) expect((await run('scan', root)).code).toBe(0);
    const before = await report('p');
    expect(before.findings).toHaveLength(1);
    const id = before.findings[0]?.id ?? '';
    expect((await accept('p', id)).code).toBe(0);

    mkdirSync(join(dir, 'p/db'));
    writeFileSync(
      join(dir, 'p/db/001.sql'),
      'CREATE SCHEMA crm;\nCREATE TABLE crm.klient (id int, telefon text, email text);\n',
    );
    expect((await run('scan', 'p')).code).toBe(0);
    expect(readFileSync(join(dir, 'p/stonekeep-datamap.json'), 'utf8')).toContain('db/001.sql');
    const after = await report('p');
    expect(after.findings.map((f) => [f.id, f.variant])).toEqual(
      before.findings.map((f) => [f.id, f.variant]),
    );
    expect(after.decisions).toEqual({
      accepted: [expect.objectContaining({ id })],
      ignored: [],
    });
    const r = await run('flows', 'p', '--base', 'przed', '--fail-on-new', '--format', 'json');
    expect([r.code, r.err]).toEqual([0, '']);
    const { comparison } = JSON.parse(r.out) as {
      comparison: { new: unknown[]; removed: unknown[]; unchanged: string[] };
    };
    expect(comparison).toMatchObject({ new: [], removed: [], unchanged: [id] });
  });

  describe('stonekeep migracja carries the decision', () => {
    const shop = (root: string, model: string): void => {
      mkdirSync(join(dir, root, 'prisma'), { recursive: true });
      const client = model.toLowerCase();
      for (const [file, text] of Object.entries({
        'prisma/schema.prisma': `model ${model} {\n  id Int @id\n  telefon String\n}\n`,
        'a.ts': `import { PrismaClient } from '@prisma/client';
const prisma = new PrismaClient();
export async function a(id: number) {
  const k = await prisma.${client}.findUnique({ where: { id } });
  console.log(k?.telefon);
}
`,
        'stonekeep.config.json': '{"flows": {"organization": "agencja", "project": "p"}}',
      }))
        writeFileSync(join(dir, root, file), text);
    };
    const decisions = (): string => readFileSync(join(dir, 'p', FILE), 'utf8');

    it('when the model has got another name: says so, shows it, writes it, takes it back', async () => {
      for (const root of ['przed', 'p']) shop(root, 'Klient');
      await run('scan', 'przed');
      await run('scan', 'p');
      await accept('p', (await report('p')).findings[0]?.id ?? '');
      const before = decisions();

      shop('p', 'Customer');
      await run('scan', 'p');
      expect((await report('p')).decisions?.ignored.map((d) => d.why)).toEqual(['model_renamed']);
      expect((await run('flows', 'p')).out).toMatch(
        /wygląda na zmianę nazwy modelu: uruchom stonekeep(\.cmd)? migracja/,
      );
      const base = ['flows', 'p', '--base', 'przed', '--fail-on-new'];
      expect((await run(...base)).code).toBe(1);

      const plan = await run('migracja', 'p');
      expect(plan.out).toContain('Klient.telefon otrzyma nazwę Customer.telefon');
      expect(decisions()).toBe(before);
      expect((await run('migracja', 'p', '--apply')).code).toBe(0);
      const r = await report('p');
      expect([r.decisions?.accepted.length, r.decisions?.ignored]).toEqual([1, []]);
      expect((await run(...base)).code).toBe(0);

      expect((await run('migracja', 'p', '--undo')).code).toBe(0);
      expect(decisions()).toBe(before);
    });

    it('not to another field or recipient that now stands at the place', async () => {
      shop('p', 'Klient');
      await run('scan', 'p');
      await accept('p', (await report('p')).findings[0]?.id ?? '');
      shop('p', 'Customer');
      for (const [file, from, to] of [
        ['prisma/schema.prisma', 'telefon', 'email'],
        ['a.ts', 'telefon', 'email'],
      ] as const) {
        const at = join(dir, 'p', file);
        writeFileSync(at, readFileSync(at, 'utf8').replace(from, to));
      }
      await run('scan', 'p');
      expect((await report('p')).decisions?.ignored.map((d) => d.why)).toEqual(['no_such_path']);
      const before = decisions();
      await run('migracja', 'p', '--apply');
      expect(decisions()).toBe(before);
    });

    it('to the full name of a field, and leaves one that fits two tables', async () => {
      shop('p', 'Klient');
      rmSync(join(dir, 'p/prisma'), { recursive: true });
      mkdirSync(join(dir, 'p/db'));
      const sql = (schema: string) =>
        `CREATE TABLE ${schema}.klienci (id int, telefon text, email text);\n`;
      writeFileSync(join(dir, 'p/db/1.sql'), sql('sklep'));
      writeFileSync(
        join(dir, 'p/a.ts'),
        `interface Klient { telefon: string }
export function a(k: Klient) { console.log(k.telefon); }
`,
      );
      configure('p', { organization: 'agencja', project: 'p', models: { Klient: 'klienci' } });
      await run('scan', 'p');
      const [f] = (await report('p')).findings;
      await accept('p', f?.id ?? '');
      const short = decisions().replace('sklep.klienci.telefon', 'klienci.telefon');
      expect(short).not.toBe(decisions());
      writeFileSync(join(dir, 'p', FILE), short);
      expect((await report('p')).decisions?.ignored.map((d) => d.why)).toEqual(['other_fields']);
      await run('migracja', 'p', '--apply');
      expect((await report('p')).decisions?.accepted).toHaveLength(1);

      await run('migracja', 'p', '--undo');
      writeFileSync(join(dir, 'p/db/2.sql'), sql('crm'));
      const plan = await run('migracja', 'p');
      expect(plan.out).toContain('klienci.telefon pasuje do kilku pól');
      await run('migracja', 'p', '--apply');
      expect(decisions()).toBe(short);
    });
  });

  it('needs a named scope, an owner and a date in the future', async () => {
    const { id } = logOf(await report('sklep-1'));
    expect((await accept('sklep-1', id, '2020-01-01')).code).toBe(2);
    expect((await run('flows', 'sklep-1', '--akceptuj', id)).code).toBe(2);
    configure('sklep-1', {});
    const unnamed = logOf(await report('sklep-1'));
    const r = await accept('sklep-1', unnamed.id);
    expect(r.code).toBe(2);
    expect(r.err).toContain('flows.organization');
  });

  it('an expired decision does not count', async () => {
    const { id } = logOf(await report('sklep-1'));
    await accept('sklep-1', id);
    const file = join(dir, 'sklep-1', FILE);
    writeFileSync(file, readFileSync(file, 'utf8').replaceAll(inAYear, '2020-01-01'));
    expect((await report('sklep-1')).decisions?.ignored).toEqual([{ id, why: 'expired' }]);
  });

  it('the text for the client has no files, lines or ids', async () => {
    const { id } = logOf(await report('sklep-1'));
    const r = await run('flows', 'sklep-1', '--format', 'klient');
    expect(r.code).toBe(0);
    expect(r.out).toContain('Order.phone');
    expect(r.out).toContain('do decyzji');
    expect(r.out).not.toMatch(/src\/|\.ts|:\d+:\d+|confirmOrder/);
    expect(r.out).not.toContain(id);
  });
});

/**
 * A fix may take away one path and nothing else. The courier, an insurer and the database get their
 * data for a purpose; a fix that empties a helper they share breaks them without a word.
 */
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import ts from 'typescript';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { main, type Io } from '../src/index.js';

let dir: string;
beforeEach(() => (dir = mkdtempSync(join(tmpdir(), 'stonekeep-fix-safe-'))));
afterEach(() => rmSync(dir, { recursive: true, force: true }));

async function run(...argv: string[]) {
  let out = '';
  let err = '';
  const io: Io = { stdout: (t) => (out += t), stderr: (t) => (err += t), cwd: dir, env: {} };
  return { code: await main(argv, io), out, err };
}

const CONFIG = {
  flows: {
    organization: 'agencja',
    project: 'sklep',
    targets: {
      KURIER_URL: { name: 'kurier', kind: 'external_service' },
      ZUS_URL: { name: 'zus', kind: 'external_service' },
    },
  },
};
const SCHEMA = `model Order {
  id Int @id
  number String
  phone String
  email String
  city String
}
model Shipment {
  id Int @id
  phone String
}
`;
const HEAD = `import { PrismaClient } from '@prisma/client';
import pino from 'pino';
import OpenAI from 'openai';
const prisma = new PrismaClient();
const logger = pino();
const openai = new OpenAI();
`;

async function project(files: Record<string, string>): Promise<void> {
  const all = {
    'stonekeep.config.json': JSON.stringify(CONFIG),
    'prisma/schema.prisma': SCHEMA,
    ...files,
  };
  for (const [name, text] of Object.entries(all)) {
    mkdirSync(dirname(join(dir, 'p', name)), { recursive: true });
    writeFileSync(join(dir, 'p', name), text);
  }
  expect((await run('scan', 'p')).code).toBe(0);
}

interface Finding {
  id: string;
  fixable: boolean;
  source: { field: string };
  sink: { kind: string; recipient: { name: string }; location: { file: string } };
}
const paths = async (): Promise<Finding[]> =>
  (
    JSON.parse((await run('flows', 'p', '--format', 'json')).out) as { findings: Finding[] }
  ).findings.sort((a, b) => (a.id < b.id ? -1 : 1));
const name = (f: Finding): string => `${f.source.field}>${f.sink.kind}:${f.sink.recipient.name}`;
const source = (file: string): string => readFileSync(join(dir, 'p', file), 'utf8');

function expectValid(file: string): void {
  const { diagnostics } = ts.transpileModule(source(file), { reportDiagnostics: true });
  expect(diagnostics?.map((d) => d.messageText)).toEqual([]);
}

/** Apply the fix of one path and say which paths are left. */
async function applied(which: string) {
  const before = await paths();
  const target = before.find((f) => name(f) === which);
  expect(target, `${which} in ${before.map(name).join()}`).toBeDefined();
  const r = await run('flows', 'p', '--popraw', target?.id ?? '', '--zastosuj');
  return { r, target, before: before.map(name).sort(), after: (await paths()).map(name).sort() };
}

describe('a fix takes away one path and nothing else', () => {
  it('leaves the courier and the database alone when they share the helper with the log', async () => {
    await project({
      'src/a.ts': `${HEAD}
function dane(order: { phone: string; city: string }) {
  return { tel: order.phone, miasto: order.city };
}
export async function wyslij(id: number) {
  const order = await prisma.order.findUnique({ where: { id } });
  if (!order) return;
  await fetch(process.env.KURIER_URL!, { method: 'POST', body: JSON.stringify(dane(order)) });
  await prisma.shipment.create({ data: { phone: dane(order).tel } });
  logger.info(dane(order));
}
`,
    });
    const { r, before, after } = await applied('phone>log:pino');
    expect(after).toEqual(before.filter((x) => x !== 'phone>log:pino'));
    expect(r.code).toBe(0);
    expect(source('src/a.ts')).toContain('tel: order.phone');
    expectValid('src/a.ts');
  });

  it('refuses, names what would break and writes nothing when there is no such place', async () => {
    await project({
      'src/a.ts': `${HEAD}
const opis = (o: { phone: string; email: string }) => \`tel. \${o.phone}, \${o.email}\`;
export async function zglos(id: number) {
  const order = await prisma.order.findUnique({ where: { id } });
  if (!order) return;
  await fetch(process.env.ZUS_URL!, { method: 'POST', body: opis(order) });
  logger.info(opis(order));
}
`,
    });
    const old = source('src/a.ts');
    const { r, target, before, after } = await applied('phone>log:pino');
    expect(r.code).toBe(2);
    expect(r.out).toContain('zus');
    expect(r.out).not.toContain('Zapisano');
    expect(after).toEqual(before);
    expect(source('src/a.ts')).toBe(old);
    expect(target?.fixable).toBe(false);
  });

  it('does not change a text that also goes to a function nobody knows', async () => {
    await project({
      'src/a.ts': `${HEAD}import { sms } from 'bramka-sms';
export async function potwierdz(id: number) {
  const order = await prisma.order.findUnique({ where: { id } });
  if (!order) return;
  const tekst = \`Zamówienie \${order.number}, telefon \${order.phone}\`;
  await sms.doKlienta(tekst);
  logger.info(\`wysłano: \${tekst}\`);
}
`,
    });
    const old = source('src/a.ts');
    const { r, target } = await applied('phone>log:pino');
    const now = source('src/a.ts');
    // either the log entry alone was changed, or nothing
    expect(now).toContain('telefon ${order.phone}');
    expect(r.code === 0 || now === old).toBe(true);
    expect(target?.fixable).toBe(r.code === 0);
  });

  it('a log helper with many callers is changed for the caller, not for everybody', async () => {
    await project({
      'src/a.ts': `${HEAD}
function zapisz(dane: object) {
  logger.info(dane);
}
export async function a(id: number) {
  const order = await prisma.order.findUnique({ where: { id } });
  if (order) zapisz({ phone: order.phone });
}
export async function b(id: number) {
  const s = await prisma.shipment.findUnique({ where: { id } });
  if (s) zapisz(s);
}
`,
    });
    const before = await paths();
    expect(before).toHaveLength(2);
    for (const f of before) {
      const r = await run('flows', 'p', '--popraw', f.id, '--zastosuj');
      expect(r.code).toBe(0);
      expect((await paths()).map((x) => x.id)).not.toContain(f.id);
      expectValid('src/a.ts');
      writeFileSync(join(dir, 'p/src/a.ts'), source('src/a.ts'));
      if (f === before[0]) expect(await paths()).toHaveLength(1);
    }
    expect(await paths()).toEqual([]);
  });

  it('a whole record spread into a log entry: the field is left out by its own name', async () => {
    await project({
      'src/a.ts': `${HEAD}
interface Klient { imie: string; phone: string }
export function a(klient: Klient) {
  logger.info({ zdarzenie: 'nowy', ...klient });
}
export async function b(id: number) {
  const orders = await prisma.order.findMany({ where: { id } });
  logger.warn(orders);
}
`,
    });
    for (const f of (await paths()).filter((x) => x.source.field === 'phone')) {
      const r = await run('flows', 'p', '--popraw', f.id, '--zastosuj');
      expect(r.out).not.toMatch(/Klient: undefined|Order: undefined/);
      expect(r.code === 0).toBe(f.fixable);
      expectValid('src/a.ts');
    }
    expect(source('src/a.ts')).toContain('...klient, phone: undefined');
    expect((await paths()).map(name)).not.toContain('phone>log:pino');
  });

  it('a helper that loses its last caller is no new recipient', async () => {
    await project({
      'src/a.ts': `${HEAD}
export function maska(phone: string) {
  return phone.replace(/\\d(?=\\d{3})/g, '*');
}
export async function a(id: number) {
  const order = await prisma.order.findUnique({ where: { id } });
  if (order) logger.info({ id, tel: maska(order.phone) });
}
`,
    });
    const { r, after } = await applied('phone>log:pino');
    expect(r.code).toBe(0);
    expect(after).toEqual([]);
  });

  it('does not write a text in the place of a parameter', async () => {
    await project({
      'src/a.ts': `${HEAD}
export async function a() {
  const orders = await prisma.order.findMany();
  const spis: Record<number, string> = {};
  orders.forEach((o) => {
    spis[o.id] = o.phone;
  });
  logger.info(spis);
}
`,
    });
    const [f, ...rest] = await paths();
    expect([f && name(f), rest]).toEqual(['phone>log:pino', []]);
    const r = await run('flows', 'p', '--popraw', f?.id ?? '');
    expect(r.code === 0).toBe(f?.fixable);
    expect(r.out).not.toContain("forEach(('[pominięto]')");
  });

  it('what is marked fixable can be fixed', async () => {
    await project({
      'src/a.ts': `${HEAD}
const tresc = (o: { phone: string; email: string }) => [o.phone, o.email].join(' ');
export async function a(id: number) {
  const order = await prisma.order.findUnique({ where: { id } });
  if (!order) return;
  console.log({ kontakt: { phone: order.phone, email: order.email } });
  logger.warn(tresc(order));
  logger.error(Object.values(order).join());
  for (const [k, v] of Object.entries(order)) logger.debug(k, v);
  await openai.chat.completions.create({
    model: 'm',
    messages: [{ role: 'user', content: tresc(order) }],
  });
}
`,
    });
    const all = await paths();
    expect(all.some((f) => f.fixable)).toBe(true);
    for (const f of all.filter((x) => x.fixable)) {
      const r = await run('flows', 'p', '--popraw', f.id);
      expect([name(f), r.code, r.out.slice(0, 200)]).toEqual([name(f), 0, expect.any(String)]);
    }
  });
});

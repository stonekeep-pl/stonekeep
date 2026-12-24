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

  it.each([
    ['{ tel: o.phone }', '{}'],
    ['{tel: o.phone}', '{}'],
    ['{\n    tel: o.phone,\n  }', '{}'],
    ['{ nr: o.number, tel: o.phone }', '{ nr: o.number }'],
    ['{ tel: o.phone, nr: o.number }', '{ nr: o.number }'],
  ])('%s: nothing is left of the field, no spaces either', async (was, is) => {
    const code = (entry: string): string => `${HEAD}
export async function wyslij(id: number) {
  const o = await prisma.order.findUniqueOrThrow({ where: { id } });
  logger.info(${entry});
}
`;
    await project({ 'src/a.ts': code(was) });
    const [f] = await paths();
    expect((await run('flows', 'p', '--popraw', f?.id ?? '', '--zastosuj')).code).toBe(0);
    expect(readFileSync(join(dir, 'p/src/a.ts'), 'utf8')).toBe(code(is));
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

  it('what is no personal data still arrives: the number, the text around it, a second input', async () => {
    const CASES: Record<string, [string, string[]]> = {
      'a text made by a function': [
        `const tekst = (nr: string, tel: string) => \`Zamówienie \${nr}, tel. \${tel}\`;
export async function a(id: number) {
  const order = await prisma.order.findUnique({ where: { id } });
  if (order) await openai.chat.completions.create({ model: 'm', messages: [{ role: 'user', content: tekst(order.number, order.phone) }] });
}`,
        ['Zamówienie ${nr}'],
      ],
      'a list joined to a text': [
        `export async function a(id: number) {
  const order = await prisma.order.findUnique({ where: { id } });
  if (!order) return;
  const czesci = [order.number, order.phone].join(' / ');
  logger.info(czesci);
}`,
        ['order.number', "' / '"],
      ],
      'several inputs of one function': [
        `import { format } from 'node:util';
export async function a(id: number) {
  const order = await prisma.order.findUnique({ where: { id } });
  if (order) logger.info(format('Nr %s, tel %s, o %s', order.number, order.phone, Date.now()));
}`,
        ['order.number', 'Date.now()', 'Nr %s'],
      ],
      'a value with a counter': [
        `let licznik = 0;
export async function a(id: number) {
  const order = await prisma.order.findUnique({ where: { id } });
  licznik += 1;
  if (order) logger.info({ opis: order.phone + ' #' + licznik });
}`,
        ["' #' + licznik"],
      ],
      'one of two values': [
        `export async function a(id: number) {
  const order = await prisma.order.findUnique({ where: { id } });
  if (order) logger.info({ kto: order.phone ?? order.number });
}`,
        ['order.number'],
      ],
    };
    for (const [what, [code, stays]] of Object.entries(CASES)) {
      await project({ 'src/a.ts': `${HEAD}${code}\n` });
      const f = (await paths()).find((x) => x.source.field === 'phone');
      expect([what, f !== undefined]).toEqual([what, true]);
      const r = await run('flows', 'p', '--popraw', f?.id ?? '', '--zastosuj');
      expect([what, r.code === 0]).toEqual([what, f?.fixable]);
      for (const part of stays)
        expect([what, source('src/a.ts')]).toEqual([what, expect.stringContaining(part)]);
      if (r.code === 0) expect((await paths()).map((x) => x.source.field)).not.toContain('phone');
      expectValid('src/a.ts');
    }
  });

  it('PHP: texts joined with a dot, and several inputs', async () => {
    const file = `<?php
function zapisz($id) {
    $order = wc_get_order($id);
    $nr = licz_numer($id);
    $tekst = $nr . ' / ' . $order->get_billing_phone();
    error_log($tekst);
    syslog(LOG_INFO, sprintf('Nr %s, tel %s', $nr, $order->get_billing_phone()));
    trigger_error(json_encode(['opis' => $nr . $order->get_billing_phone(), 'nr' => $nr]));
}
`;
    await project({ 'a.php': file });
    const phones = (await paths()).filter((x) => x.source.field.endsWith('phone'));
    expect(phones).toHaveLength(3);
    for (const f of phones) {
      const r = await run('flows', 'p', '--popraw', f.id, '--zastosuj');
      expect(r.code === 0).toBe(f.fixable);
    }
    // only the phone may go: each number, each text around it and each key are still there
    const now = source('a.php');
    for (const part of ["$nr . ' / '", "'Nr %s, tel %s', $nr, ", "'opis' => $nr . ", "'nr' => $nr"])
      expect(now).toContain(part);
  });

  it('the program goes on working: lists stay lists, helpers still get a text, dates stay', async () => {
    const file = `<?php
function raport($ids) {
    $adresy = [];
    $dane = ['ile' => count($ids)];
    foreach ($ids as $i => $id) {
        $k = new WC_Customer($id);
        $adresy[$i] = $k->get_billing_address_1();
        $dane['email'] = $k->get_email();
    }
    error_log('adresy: ' . implode('; ', $adresy));
    error_log(print_r($dane, true));
}
`;
    await project({ 'a.php': file });
    for (const f of await paths()) {
      const r = await run('flows', 'p', '--popraw', f.id, '--zastosuj');
      expect([name(f), r.code === 0]).toEqual([name(f), f.fixable]);
    }
    const php = source('a.php');
    expect(php).not.toMatch(/implode\([^)]*'\[pominięto\]'\)/);
    expect(php).toContain("'ile' => count($ids)");
    expect(php).toContain('print_r($dane, true)');

    await project({
      'a.php': '<?php',
      'src/a.ts': `${HEAD}
const koncowka = (o: { tel: string }) => o.tel.slice(-3);
export async function a(id: number) {
  const order = await prisma.order.findUnique({ where: { id } });
  if (!order) return;
  const dane = { nr: order.number, tel: order.phone };
  logger.info(koncowka(dane));
}
interface Pacjent { birthDate: Date; imie: string }
const rok = (d: Date) => d.getFullYear();
export function b(p: Pacjent) {
  logger.info(\`rocznik \${rok(p.birthDate)}\`);
}
`,
    });
    for (const f of await paths()) {
      const r = await run('flows', 'p', '--popraw', f.id, '--zastosuj');
      expect([name(f), r.code === 0]).toEqual([name(f), f.fixable]);
    }
    const code = source('src/a.ts');
    // either untouched, or a text in its place: never a missing key that `slice` would trip over
    expect(code).toMatch(/nr: order\.number, tel: (?:order\.phone|'\[pominięto\]')/);
    expect(code).not.toContain("rok('[pominięto]')");
    expectValid('src/a.ts');
  });

  it('the state of the program stays: a set keeps its size, a value read back is cut at the log', async () => {
    await project({
      'src/a.ts': `${HEAD}
const stan: { ostatni?: string } = {};
export async function a() {
  const orders = await prisma.order.findMany();
  const miasta = new Set<string>();
  for (const o of orders) miasta.add(o.city);
  logger.info({ ile: miasta.size });
  logger.info([...miasta].join('; '));
  stan.ostatni = orders[0]?.phone;
  console.log('ostatni', stan.ostatni);
}
`,
    });
    for (const f of await paths()) {
      const r = await run('flows', 'p', '--popraw', f.id, '--zastosuj');
      expect([name(f), r.code === 0]).toEqual([name(f), f.fixable]);
    }
    const code = source('src/a.ts');
    expect(code).toContain('miasta.add(o.city)');
    expect(code).toContain('stan.ostatni = orders[0]?.phone;');
    expect(code).toContain("console.log('ostatni', '[pominięto]')");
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

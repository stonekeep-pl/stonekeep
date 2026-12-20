/**
 * Runs small programs before and after every fix that is offered, with stand-ins for their packages and
 * without a network, and compares all that arrives. The value itself is tried full, empty, null and one
 * character long: a text in the place of an empty value can turn a condition round or change a count.
 */
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, posix } from 'node:path';
import { compileFunction } from 'node:vm';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { main, type Io } from '../src/index.js';

const shop = fileURLToPath(new URL('../../../fixtures/dwa-sklepy/wydanie-b', import.meta.url));
let dir: string;
beforeEach(() => (dir = mkdtempSync(join(tmpdir(), 'stonekeep-fix-run-'))));
afterEach(() => rmSync(dir, { recursive: true, force: true }));

async function run(...argv: string[]) {
  let out = '';
  let problem = '';
  const io: Io = {
    stdout: (t) => (out += t),
    stderr: (t) => (problem += t),
    cwd: dir,
    env: {},
  };
  const code = await main(argv, io);
  return { code, out, problem };
}

type Event = [where: string, what: string];
type Files = Record<string, string>;
const VALUES = ['+48 500 100 200', '', null, '7'] as const;
const recordOf = (phone: string | null) => ({
  id: 1,
  number: 'ZAM-77',
  numer: 'ZAM-77',
  ref: 'REF-9',
  total: 10,
  kwota: 10,
  email: 'jan@example.test',
  phone,
  telefon: phone,
});

/** Load the modules of the program with stand-ins and call it. */
async function events(files: Files, calls: [string, string, ...unknown[]][], phone: string | null) {
  const seen: Event[] = [];
  const put =
    (where: string) =>
    (...args: unknown[]) => {
      seen.push([where, JSON.stringify(args)]);
      return Promise.resolve({ ok: true, choices: [], content: [], json: () => ({}) });
    };
  const logger = { info: put('log'), warn: put('log'), error: put('log'), debug: put('log') };
  const table = {
    findUnique: () => Promise.resolve(recordOf(phone)),
    findMany: () => Promise.resolve([recordOf(phone), { ...recordOf(phone), id: 2 }]),
  };
  const packages: Record<string, unknown> = {
    pino: Object.assign(() => logger, { default: () => logger }),
    openai: {
      default: class {
        chat = { completions: { create: put('openai') } };
      },
    },
    '@anthropic-ai/sdk': {
      default: class {
        messages = { create: put('anthropic') };
      },
    },
    '@prisma/client': {
      PrismaClient: class {
        order = table;
        zamowienie = table;
      },
    },
  };
  const loaded = new Map<string, Record<string, unknown>>();
  const load = (name: string): Record<string, unknown> => {
    const known = loaded.get(name);
    if (known) return known;
    const module = { exports: {} as Record<string, unknown> };
    loaded.set(name, module.exports);
    const { outputText } = ts.transpileModule(files[name] ?? '', {
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        target: ts.ScriptTarget.ES2022,
        esModuleInterop: true,
      },
    });
    const need = (what: string): unknown =>
      what.startsWith('.')
        ? load(posix.normalize(`${posix.dirname(name)}/${what}`).replace(/(?:\.[jt]s)?$/, '.ts'))
        : packages[what];
    const start = compileFunction(outputText, [
      'require',
      'exports',
      'module',
      'console',
      'fetch',
      'process',
    ]) as (...given: unknown[]) => void;
    const sent = (to: string, init: { body?: unknown }) => put(`http ${to}`)(init.body);
    start(need, module.exports, module, { log: put('log'), info: put('log') }, sent, {
      env: { KURIER_URL: 'kurier', CRM_URL: 'crm' },
    });
    return module.exports;
  };
  for (const [file, name, ...args] of calls) {
    try {
      await (load(file)[name] as (...a: unknown[]) => unknown)(...args);
    } catch (error) {
      seen.push(['threw', String(error)]);
    }
  }
  return seen;
}

const read = (root: string): Files =>
  Object.fromEntries(
    readdirSync(root, { recursive: true, encoding: 'utf8' })
      .filter((f) => f.endsWith('.ts'))
      .map((f) => [f.replaceAll('\\', '/'), readFileSync(join(root, f), 'utf8')]),
  );

interface Finding {
  id: string;
  fixable: boolean;
  source: { field: string };
  sink: { kind: string; recipient: { name: string } };
}

/** Every path of the project on its own: fix it, run, compare. Returns what was offered and refused. */
async function checkAll(make: () => void, calls: [string, string, ...unknown[]][]) {
  const result: Record<string, 'fixed' | 'refused'> = {};
  make();
  expect((await run('scan', 'p')).code).toBe(0);
  const { findings } = JSON.parse((await run('flows', 'p', '--format', 'json')).out) as {
    findings: Finding[];
  };
  const before = read(join(dir, 'p'));
  for (const f of findings.filter((x) => x.sink.kind === 'log' || x.sink.kind === 'ai')) {
    make();
    await run('scan', 'p');
    const name = `${f.source.field}>${f.sink.recipient.name}`;
    const r = await run('flows', 'p', '--popraw', f.id, '--zastosuj');
    expect([name, r.code === 0]).toEqual([name, f.fixable]);
    result[name] = r.code === 0 ? 'fixed' : 'refused';
    if (r.code !== 0) continue;
    const after = read(join(dir, 'p'));
    for (const phone of VALUES) {
      const [a, b] = [await events(before, calls, phone), await events(after, calls, phone)];
      const where = [name, phone];
      expect([...where, b.map((e) => e[0])]).toEqual([...where, a.map((e) => e[0])]);
      a.forEach(([channel, what], i) => {
        const now = b[i]?.[1] ?? '';
        // everything but the field: numbers, texts and counts are there as often as before
        const rest = (s: string) =>
          (s.match(/ZAM-77|REF-9|jan@example\.test|ile \d+|jest \w+|brak|nowy/g) ?? []).sort();
        expect([...where, channel, rest(now)]).toEqual([...where, channel, rest(what)]);
        if (channel.startsWith('http')) expect([...where, now]).toEqual([...where, what]);
      });
    }
  }
  return result;
}

const CONFIG = JSON.stringify({
  flows: { targets: { KURIER_URL: { name: 'kurier', kind: 'external_service' } } },
});
const SCHEMA =
  'model Order {\n  id Int @id\n  number String\n  ref String\n  phone String?\n  email String\n}\n';
const HEAD = `import { PrismaClient } from '@prisma/client';
import pino from 'pino';
const prisma = new PrismaClient();
const logger = pino();
const order = (id: number) => prisma.order.findUnique({ where: { id } });
`;
const program = (code: string) => (): void => {
  rmSync(join(dir, 'p'), { recursive: true, force: true });
  for (const [name, text] of Object.entries({
    'stonekeep.config.json': CONFIG,
    'prisma/schema.prisma': SCHEMA,
    'a.ts': HEAD + code,
  })) {
    mkdirSync(dirname(join(dir, 'p', name)), { recursive: true });
    writeFileSync(join(dir, 'p', name), text);
  }
};
const phoneOf = (r: Record<string, string>): string | undefined =>
  Object.entries(r).find(([k]) => k.startsWith('phone>'))?.[1];

const CASES: Record<string, { code: string; calls: string[]; phone?: 'fixed' | 'refused' }> = {
  'a log helper that another caller gives something else': {
    code: `function zapisz(tekst: string, dane: unknown) { logger.info(tekst, { dane }); }
export async function a() { const o = await order(1); zapisz('nowy', o!.ref); zapisz('nowy', o!.phone); }`,
    calls: ['a'],
    phone: 'fixed',
  },
  'a list that is filtered and counted': {
    code: `export async function a() {
  const o = await order(1);
  const kanaly = [o!.email, o!.phone].filter(Boolean);
  logger.info('kanaly ' + kanaly.join(','));
  logger.info('ile ' + kanaly.length);
}`,
    calls: ['a'],
    phone: 'refused',
  },
  'a value that a condition asks about': {
    code: `export async function a() {
  const o = await order(1);
  const dane = { nr: o!.number, tel: o!.phone };
  logger.info(dane.tel ? 'jest tak' : 'jest nie');
  logger.info(JSON.stringify(dane) + (dane.tel || 'brak'));
}`,
    calls: ['a'],
  },
  'a helper that also tells the CRM': {
    code: `async function opis(tel: string | null) {
  await fetch(process.env.CRM_URL!, { method: 'POST', body: JSON.stringify({ nowy: 1 }) });
  return 'tel ' + tel;
}
export async function a() { const o = await order(1); logger.info(await opis(o!.phone)); }`,
    calls: ['a'],
  },
  'a function made of a text': {
    code: `export async function a() {
  const o = await order(1);
  const czytaj = new Function('x', 'return x.phone');
  logger.info(czytaj(o));
}`,
    calls: ['a'],
  },
  'a helper that takes the whole order': {
    code: `const kontakt = (o: { phone: string | null; number: string }) => o.number + ' ' + (o.phone ?? '').slice(-3);
export async function a() { const o = await order(1); logger.info(kontakt(o!)); }`,
    calls: ['a'],
  },
  'one mask for the log and the courier': {
    code: `const koncowka = (tel: string | null) => '...' + String(tel).slice(-3);
export async function a() {
  const o = await order(1);
  logger.info(koncowka(o!.phone));
  await fetch(process.env.KURIER_URL!, { method: 'POST', body: JSON.stringify({ tel: koncowka(o!.phone) }) });
}`,
    calls: ['a'],
    phone: 'fixed',
  },
};

describe('the program does the same after a fix, for a full, empty, null and short value', () => {
  it('the example shop', async () => {
    const make = (): void => {
      rmSync(join(dir, 'p'), { recursive: true, force: true });
      cpSync(shop, join(dir, 'p'), { recursive: true });
    };
    const r = await checkAll(make, [
      ['src/orders/confirm.ts', 'confirmOrder', 1],
      ['src/orders/summary.ts', 'summarise', 1],
      ['src/zamowienia/potwierdzenie.ts', 'potwierdzZamowienie', 2],
    ]);
    expect(Object.values(r)).toEqual(['fixed', 'fixed', 'fixed', 'fixed']);
  });

  for (const [what, { code, calls, phone }] of Object.entries(CASES))
    it(what, async () => {
      const r = await checkAll(
        program(code),
        calls.map((c) => ['a.ts', c]),
      );
      if (phone) expect(phoneOf(r)).toBe(phone);
    });
});

describe('the preview and the refusal say what is at stake', () => {
  it('names the other callers of a function that is changed', async () => {
    program(`const opis = (o: { phone: string | null; number: string }) => \`\${o.number} tel \${o.phone}\`;
export async function a() { const o = await order(1); logger.info(opis(o!)); }
export async function b() { const o = await order(2); logger.warn(opis(o!)); }`)();
    await run('scan', 'p');
    const { findings } = JSON.parse((await run('flows', 'p', '--format', 'json')).out) as {
      findings: Finding[];
    };
    const r = await run(
      'flows',
      'p',
      '--popraw',
      findings.find((f) => f.source.field === 'phone')?.id ?? '',
    );
    expect(r.code).toBe(0);
    expect(r.out).toMatch(/opis.*(?:wywoływana|używana)/);
    expect(r.out).toContain('a.ts:8');
  });

  it('a refusal names the condition, not another field', async () => {
    program(CASES['a list that is filtered and counted']?.code ?? '')();
    await run('scan', 'p');
    const { findings } = JSON.parse((await run('flows', 'p', '--format', 'json')).out) as {
      findings: Finding[];
    };
    const r = await run(
      'flows',
      'p',
      '--popraw',
      findings.find((f) => f.source.field === 'phone')?.id ?? '',
    );
    expect(r.code).toBe(2);
    expect(r.out).toMatch(/warun|liczb/);
    expect(r.out).not.toContain('email');
  });

  it('a PHP method that takes the whole order gets an order', async () => {
    program('')();
    writeFileSync(
      join(dir, 'p/w.php'),
      `<?php
class W {
    function kontakt($order) { return $order->get_order_number() . ' ' . $order->get_billing_phone(); }
    function a($id) { error_log($this->kontakt(wc_get_order($id))); }
    function b($id) { $o = wc_get_order($id); error_log($this->kontakt($o)); }
}
`,
    );
    await run('scan', 'p');
    const { findings } = JSON.parse((await run('flows', 'p', '--format', 'json')).out) as {
      findings: Finding[];
    };
    const f = findings.find((x) => x.source.field === 'billing_phone');
    const r = await run('flows', 'p', '--popraw', f?.id ?? '', '--zastosuj');
    expect(r.code === 0).toBe(f?.fixable);
    expect(readFileSync(join(dir, 'p/w.php'), 'utf8')).not.toContain("kontakt('[pominięto]')");
  });

  it('Drupal files and scripts in .github are read, unless they are excluded', async () => {
    program('')();
    writeFileSync(
      join(dir, 'p/shop.module'),
      `<?php\nfunction shop_form() { error_log($_POST['email']); }\n`,
    );
    mkdirSync(join(dir, 'p/.github/scripts'), { recursive: true });
    writeFileSync(
      join(dir, 'p/.github/scripts/x.js'),
      'const { email } = JSON.parse(process.env.KLIENT);\nconsole.log(email);\n',
    );
    await run('scan', 'p');
    const files = async (): Promise<string[]> => {
      const { out, problem } = await run('flows', 'p', '--format', 'json');
      expect(problem).toBe('');
      const r = JSON.parse(out) as {
        findings: { sink: { location: { file: string } } }[];
        coverage: { files: { js: number }; gaps: { code: string }[] };
      };
      expect(r.coverage.gaps.map((g) => g.code)).not.toContain('excluded_folder');
      return [`js ${r.coverage.files.js}`, ...r.findings.map((f) => f.sink.location.file)];
    };
    expect(await files()).toEqual(expect.arrayContaining(['js 1', 'shop.module']));
    writeFileSync(join(dir, 'p/stonekeep.config.json'), '{"flows": {}, "exclude": [".github/**"]}');
    expect(await files()).toContain('js 0');
  });
});

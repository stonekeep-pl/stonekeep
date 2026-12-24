import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { main, type Io } from '../src/index.js';

const fixtures = fileURLToPath(new URL('../../../fixtures/', import.meta.url));
let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'stonekeep-flows-cli-'));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

async function run(...argv: string[]) {
  let out = '';
  let err = '';
  const io: Io = { stdout: (t) => (out += t), stderr: (t) => (err += t), cwd: dir, env: {} };
  return { code: await main(argv, io), out, err };
}

describe('stonekeep flows', () => {
  beforeEach(() => cpSync(join(fixtures, 'flows/app'), dir, { recursive: true }));

  it('follows the same fixture across files: the name of a server, never values, logins, paths or source text', async () => {
    const text = await run('flows');
    expect(text.code).toBe(2);
    expect(text.err).toContain('not analysed');
    const json = await run('flows', '--json');
    const report = JSON.parse(json.out) as {
      version: number;
      findings: { certainty: string; alsoAt?: unknown[] }[];
    };
    expect(report.version).toBe(2);
    // one finding is one field and one recipient; every place in the code is still listed
    const places = report.findings.reduce((n, f) => n + 1 + (f.alsoAt?.length ?? 0), 0);
    expect(places).toBeGreaterThan(10);
    const sarif = await run('flows', '--format', 'sarif');
    const log = JSON.parse(sarif.out) as { version: string; runs: { results: unknown[] }[] };
    expect(log.version).toBe('2.1.0');
    expect(log.runs[0]?.results).toHaveLength(report.findings.length);
    const client = await run('flows', '--format', 'klient');
    expect(text.out).toContain('canary-host-7f3a.example');
    for (const r of [text, json, sarif, client]) {
      expect(r.out + r.err).not.toMatch(/CANARY_|canary-(user|db)/);
      // of an address only the host: nothing after it and no login before it
      expect(r.out + r.err).not.toMatch(/canary-host[\w.-]*[/?:]|@canary-host/);
      expect(r.out).not.toMatch(/wyciek/i);
    }
  });

  it('engine 1 asks questions and never repeats values, URLs or source text', async () => {
    const text = await run('flows', '--engine', '1');
    expect(text.code).toBe(2); // the fixture holds a file with a syntax error
    expect(text.err).toContain('not analysed');
    const json = await run('flows', '--engine', '1', '--json');
    const analysis = JSON.parse(json.out) as { findings: unknown[]; incomplete: string[] };
    expect(analysis.findings.length).toBeGreaterThan(10);
    const sarif = await run('flows', '--engine', '1', '--format', 'sarif');
    const log = JSON.parse(sarif.out) as {
      version: string;
      runs: { results: { level: string }[] }[];
    };
    expect(log.version).toBe('2.1.0');
    expect(log.runs[0]?.results).toHaveLength(analysis.findings.length);
    expect(new Set(log.runs[0]?.results.map((r) => r.level))).toEqual(new Set(['note']));
    for (const r of [text, json, sarif]) {
      // file names of the fixture hold the word "canary"; these are the planted values
      expect(r.out + r.err).not.toMatch(/CANARY_|canary-(host|user|db)/);
      expect(r.out).not.toMatch(/wyciek/i);
    }
  });

  it('ends with 2 in every format when modelModules does not fit the imports', async () => {
    rmSync(join(dir, 'src'), { recursive: true });
    mkdirSync(join(dir, 'src/models'), { recursive: true });
    writeFileSync(join(dir, 'src/models/user.ts'), 'export interface User { email: string }\n');
    writeFileSync(
      join(dir, 'src/app.ts'),
      `import { User } from './models/user';\nexport const f = (u: User) => console.log(u.email);\n`,
    );
    const configure = (entry: string): void => {
      const flows = { models: { User: 'users' }, modelModules: { User: [entry] } };
      writeFileSync(join(dir, 'stonekeep.config.json'), JSON.stringify({ flows }));
    };
    configure('src/model/user.ts');
    for (const format of ['text', 'json', 'sarif']) {
      const r = await run('flows', '--format', format);
      expect(r.code, format).toBe(2);
      expect(r.err).toContain('modelModules');
      expect(r.out).toContain('src/model/user.ts');
      expect(r.out).toContain('src/app.ts');
    }
    configure('src/models/user.ts');
    expect((await run('flows')).code).toBe(0);
  });

  it('does not change what scan and check print', async () => {
    const before = [
      await run('scan', '--dry-run', '--json'),
      await run('check', '--format', 'json'),
    ];
    const file = join(dir, 'stonekeep.config.json');
    const config = JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown>;
    delete config.flows;
    writeFileSync(file, JSON.stringify(config));
    const after = [
      await run('scan', '--dry-run', '--json'),
      await run('check', '--format', 'json'),
    ];
    expect(after).toEqual(before);
    const off = await run('flows');
    expect(off.code).toBe(2);
    expect(off.err).toContain('"flows"');
  });
});

describe('stonekeep retention plan', () => {
  /** The two files a customer copies from the Polish guide. */
  const example = (): string[] => {
    const doc = readFileSync(
      fileURLToPath(new URL('../../docs/przechowywanie.md', import.meta.url)),
      'utf8',
    ).replace(/\r\n/g, '\n');
    const [rules, facts] = [...doc.matchAll(/```yaml\n([\s\S]*?)```/g)].map((m) => m[1] ?? '');
    writeFileSync(join(dir, 'reguly.yaml'), rules ?? '');
    writeFileSync(join(dir, 'fakty.yaml'), facts ?? '');
    return ['--rules', 'reguly.yaml', '--facts', 'fakty.yaml'];
  };
  interface Plan {
    status: string;
    decisions: { outcome: string }[];
    execution: { allowed: boolean; refusals: string[] };
  }

  it('needs both files and the word plan', async () => {
    expect((await run('retention')).code).toBe(2);
    expect((await run('retention', 'plan')).code).toBe(2);
  });

  it('calculates the example of the guide and refuses to carry it out', async () => {
    const r = await run('retention', 'plan', ...example(), '--json');
    expect(r.err).toBe('');
    const plan = JSON.parse(r.out) as Plan;
    expect(plan.status).toBe('calculated');
    expect(plan.execution.allowed).toBe(false);
    expect(plan.execution.refusals).toContain('rule_not_confirmed'); // example values are no law
    const text = await run('retention', 'plan', ...example());
    // The plan believes an empty list, so the reader has to see whose statement it is.
    expect(text.out).toMatch(/Według podanych faktów bez korekt: .*Plan tego nie sprawdza/);
    expect(text.out).toMatch(/faktura/i);
  });

  it('an unknown date keeps the record instead of erasing it', async () => {
    const args = example();
    const facts = readFileSync(join(dir, 'fakty.yaml'), 'utf8');
    const changed = facts.replace(
      /\{ state: known, date: [^}]+\}/,
      '{ state: unknown, why: missing }',
    );
    expect(changed).not.toBe(facts);
    writeFileSync(join(dir, 'fakty.yaml'), changed);
    const r = await run('retention', 'plan', ...args, '--request', '--json');
    const plan = JSON.parse(r.out) as Plan;
    expect(plan.decisions.map((d) => d.outcome)).not.toContain('may_erase');
    expect(plan.execution.allowed).toBe(false);
  });
});

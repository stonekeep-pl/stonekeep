import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { check, loadConfig, readDataMap, scan } from '../src/index.js';
import type { FlowAnalysis, FlowFinding } from '../src/flows/types.js';
import { BIG_FILE, FLOW_CASES, type ExpectedFlow } from './flow-cases.js';

/** Synthetic precision/recall over the hand-labelled cases below; not a measure on real code. */
const FLOOR = { precision: 0.9, recall: 0.9, milliseconds: 5000 };
const FIXTURES = fileURLToPath(new URL('../../../fixtures/flows/', import.meta.url));
const CANARIES = ['CANARY_', 'canary-host', 'canary-user', 'canary-db'];

const temps: string[] = [];
afterAll(() => {
  for (const d of temps) rmSync(d, { recursive: true, force: true });
});
function copyProject(name: string): string {
  const dir = mkdtempSync(join(tmpdir(), `stonekeep-flows-${name}-`));
  cpSync(join(FIXTURES, name), dir, { recursive: true });
  temps.push(dir);
  return dir;
}

type Analyse = (o: { root: string; config: unknown; map: unknown }) => Promise<FlowAnalysis>;

/** One place to adapt if the entry point's argument order changes. */
async function run(root: string): Promise<{ analysis: FlowAnalysis; ms: number; leaked: string }> {
  const mod = (await import('../src/flows/index.js')) as { analyseFlows: Analyse };
  const raw = JSON.parse(readFileSync(join(root, 'stonekeep.config.json'), 'utf8')) as {
    flows: unknown;
  };
  const map = readDataMap(join(root, 'stonekeep-datamap.json'));
  const seen: string[] = [];
  const spies = (['log', 'info', 'warn', 'error', 'debug'] as const).map((m) =>
    vi
      .spyOn(console, m)
      .mockImplementation((...a: unknown[]) => void seen.push(a.map(String).join(' '))),
  );
  const t0 = performance.now();
  let analysis: FlowAnalysis;
  try {
    analysis = await mod.analyseFlows({ root, map, config: raw.flows });
  } catch (e) {
    seen.push(String(e instanceof Error ? e.stack : e));
    throw e;
  } finally {
    spies.forEach((spy) => spy.mockRestore());
  }
  return { analysis, ms: performance.now() - t0, leaked: seen.join('\n') };
}

function matches(f: FlowFinding, e: ExpectedFlow): boolean {
  if (
    e.fieldId.endsWith('.*')
      ? !f.source.fieldId.startsWith(e.fieldId.slice(0, -1))
      : f.source.fieldId !== e.fieldId
  )
    return false;
  if (f.sink.kind !== e.sinkKind || f.sink.recipient !== e.recipient || f.certainty !== e.certainty)
    return false;
  if (e.recipientName !== undefined && f.sink.recipientName !== e.recipientName) return false;
  if (e.limits === 'any') return true;
  if ('anyOf' in e.limits)
    return f.limits.some((l) => (e.limits as { anyOf: readonly string[] }).anyOf.includes(l));
  const got = [...f.limits].sort().join();
  return got === [...(e.limits as readonly string[])].sort().join();
}

const inFile = (analysis: FlowAnalysis, file: string) =>
  analysis.findings.filter((f) => f.source.location.file.replace(/\\/g, '/').endsWith(`/${file}`));

describe('flows: labelled cases (synthetic)', () => {
  let tp = 0,
    fp = 0,
    fn = 0;
  let ran: Awaited<ReturnType<typeof run>>;
  let root: string;

  it('runs on the fixture project within the time floor', async () => {
    root = copyProject('app');
    writeFileSync(
      join(root, 'src', BIG_FILE),
      `// vendored\n${'// filler line\n'.repeat(400_000)}console.log(user.email);\n`,
    );
    ran = await run(root);
    expect(ran.ms).toBeLessThan(FLOOR.milliseconds);
  });

  for (const c of FLOW_CASES) {
    it(`${c.id}: ${c.reason}`, () => {
      const found = inFile(ran.analysis, c.file);
      const allowed = [...c.required, ...(c.allowed ?? [])];
      const missing = c.required.filter((e) => !found.some((f) => matches(f, e)));
      const extra = found.filter((f) => !allowed.some((e) => matches(f, e)));
      tp += c.required.length - missing.length;
      fn += missing.length;
      fp += extra.length;
      expect({
        missing: missing.length,
        extra: extra.map((f) => [f.source.fieldId, f.sink.kind, f.certainty, f.limits]),
      }).toEqual({ missing: 0, extra: [] });
    });
  }

  it('skips a very large vendored file', () => {
    expect(inFile(ran.analysis, BIG_FILE)).toEqual([]);
  });

  it('lists the incomplete file and still analyses the others', () => {
    expect(
      ran.analysis.incomplete.some((p) => p.replace(/\\/g, '/').endsWith('c31-syntax-error.ts')),
    ).toBe(true);
    expect(ran.analysis.filesAnalysed).toBeGreaterThan(20);
    expect(inFile(ran.analysis, 'c01-direct-console.ts').length).toBe(1);
  });

  it('never executed the file with a side effect', () => {
    expect(existsSync(join(root, 'src', 'EXECUTED.marker'))).toBe(false);
    expect(existsSync(join(process.cwd(), 'EXECUTED-cwd.marker'))).toBe(false);
    expect(existsSync(join(FIXTURES, 'app', 'src', 'EXECUTED.marker'))).toBe(false);
  });

  it('carries no canary value (literals, comments, .env, query parameters, URL) in any output', () => {
    const everything = JSON.stringify(ran.analysis) + ran.leaked;
    for (const token of CANARIES) expect(everything).not.toContain(token);
  });

  it('reaches the precision and recall floors', () => {
    expect(tp + fn).toBe(FLOW_CASES.reduce((n, c) => n + c.required.length, 0));
    expect(tp).toBeGreaterThanOrEqual(15);
    const precision = tp / Math.max(1, tp + fp);
    const recall = tp / Math.max(1, tp + fn);
    expect(precision).toBeGreaterThanOrEqual(FLOOR.precision);
    expect(recall).toBeGreaterThanOrEqual(FLOOR.recall);
  });
});

describe('flows: without a `flows` section nothing changes', () => {
  it('scan and check give the same result with and without the section being present in the file system', () => {
    const plain = copyProject('no-flows');
    const base = scan(loadConfig(plain));
    writeFileSync(
      join(plain, 'stonekeep-datamap.json'),
      JSON.stringify({ version: 1, fields: base.fields.map((f) => ({ ...f })) }),
    );
    const before = check(loadConfig(plain), readDataMap(join(plain, 'stonekeep-datamap.json')));
    // the leak.ts file exists in both runs; only the config differs, and a plain config has no analysis
    expect(base.fields.length).toBeGreaterThan(0);
    const again = scan(loadConfig(plain));
    expect(again.fields).toEqual(base.fields);
    expect(check(loadConfig(plain), readDataMap(join(plain, 'stonekeep-datamap.json')))).toEqual(
      before,
    );
  });

  it('an added `flows` section is accepted by the config and leaves scan and check output unchanged', () => {
    const plain = copyProject('no-flows');
    const base = scan(loadConfig(plain));
    writeFileSync(
      join(plain, 'stonekeep-datamap.json'),
      JSON.stringify({ version: 1, fields: base.fields.map((f) => ({ ...f })) }),
    );
    const before = check(loadConfig(plain), readDataMap(join(plain, 'stonekeep-datamap.json')));
    const cfgPath = join(plain, 'stonekeep.config.json');
    const cfg = JSON.parse(readFileSync(cfgPath, 'utf8')) as object;
    writeFileSync(
      cfgPath,
      JSON.stringify({ ...cfg, flows: { models: { User: 'users' }, loggers: ['logger'] } }),
    );
    expect(scan(loadConfig(plain)).fields).toEqual(base.fields);
    expect(check(loadConfig(plain), readDataMap(join(plain, 'stonekeep-datamap.json')))).toEqual(
      before,
    );
  });

  it('analyseFlows without a config finds nothing', async () => {
    const mod = (await import('../src/flows/index.js')) as { analyseFlows: Analyse };
    const root = copyProject('no-flows');
    const map = readDataMap(join(FIXTURES, 'app', 'stonekeep-datamap.json'));
    const result = await mod.analyseFlows({ root, map, config: undefined });
    expect(result.findings).toEqual([]);
  });
});

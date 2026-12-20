// What the time of the analysis is spent on, and what the list of unread files says.
import { mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { analyseFlows, mergeTransfers, type AnalyseFlowsOptions } from '../src/index.js';

const temps: string[] = [];
afterAll(() => temps.forEach((t) => rmSync(t, { recursive: true, force: true })));
const LOGS = `interface User { email: string }
export function f(user: User) { console.log(user.email); }\n`;
function project(...files: string[]): string {
  const root = mkdtempSync(join(tmpdir(), 'stonekeep-flows-budget-'));
  temps.push(root);
  for (const file of files) {
    mkdirSync(dirname(join(root, file)), { recursive: true });
    writeFileSync(join(root, file), LOGS);
  }
  return root;
}
async function analyse(root: string, more: Partial<AnalyseFlowsOptions>) {
  const unfinished: string[] = [];
  const a = await analyseFlows({
    root,
    config: { models: { User: 'users' } },
    map: {
      version: 1,
      fields: [
        {
          id: 'users.email',
          entity: 'users',
          field: 'email',
          category: 'contact',
          rule: 'email',
          confidence: 1,
          source: 'sql',
          location: { file: 'a.sql', line: 1 },
        },
      ],
    },
    onUnfinished: (f) => unfinished.push(f),
    ...more,
  });
  return {
    read: a.findings.map((f) => f.sink.location.file),
    incomplete: a.incomplete,
    unfinished,
  };
}
/** Time for as many files: every look at the clock takes one unit. */
const timeFor = (files: number) => {
  let t = 0;
  return { timeBudgetMs: files + 1, now: () => t++ };
};

describe('the time of the analysis', () => {
  it('goes to the named files first, and to the others by name and not by the order of the disk', async () => {
    const root = project('b.ts', 'a/z.ts', 'c.ts', 'a.ts');
    expect(await analyse(root, { ...timeFor(1), first: ['c.ts', 'nie-ma.ts'] })).toEqual({
      read: ['c.ts'],
      incomplete: ['a.ts', 'a/z.ts', 'b.ts'],
      unfinished: ['a.ts', 'a/z.ts', 'b.ts'],
    });
    expect((await analyse(root, timeFor(2))).read).toEqual(['a.ts', 'a/z.ts']);
  });

  it('tells a file that could not be opened from one that is never read', async () => {
    const root = project('a.ts', 'b.ts', 'c.ts');
    writeFileSync(join(root, 'a.ts'), `// @generated\n${LOGS}`);
    let looks = 0;
    const a = await analyse(root, {
      now: () => {
        if (++looks === 2) renameSync(join(root, 'b.ts'), join(root, 'b.zajety'));
        return 0;
      },
    });
    expect(a).toEqual({ read: ['c.ts'], incomplete: ['a.ts', 'b.ts'], unfinished: ['b.ts'] });
  });
});

describe('many places of one recipient', () => {
  it('are joined without comparing each with each', () => {
    let reads = 0;
    const n = 2000;
    const list = mergeTransfers(
      Array.from({ length: 2 * n }, (_, i) => ({
        origin: 'code' as const,
        scope: { project: 'sklep' },
        fieldId: 'users.email',
        category: 'contact',
        sink: 'external' as const,
        recipient: 'kurier',
        place: {
          file: 'a.ts',
          // every place twice
          get line() {
            reads++;
            return i % n;
          },
          protection: 'none' as const,
          certain: true,
        },
      })),
    );
    expect(list.map((t) => t.places.length)).toEqual([n]);
    expect(reads).toBeLessThan(100 * n);
  });
});

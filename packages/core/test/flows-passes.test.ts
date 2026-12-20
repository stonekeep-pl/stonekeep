/** Results kept between passes must not change what is found, only how long it takes. */
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { analysePaths, resolveConfig, scan, type PathReport } from '../src/index.js';

const sets = fileURLToPath(new URL('../eval/flows/', import.meta.url));

async function both(root: string): Promise<[PathReport, PathReport]> {
  const config = resolveConfig(root, {});
  const options = {
    root,
    config: {},
    map: { version: 1 as const, fields: scan(config).fields },
    ruleSet: config.ruleSet,
  };
  return [await analysePaths(options), await analysePaths({ ...options, reuse: false })];
}

describe('shared values', () => {
  const FILES = {
    // the writer reads nothing that changes, so its result is kept
    'store.js': `let last = null;
let count = 0;
export function remember(o) { last = o.phone; count = count + 1; }
export function show() { console.log(last); }
export const box = { items: [] };
`,
    'a.js': `import { remember } from './store.js';
export function a(req) { remember(req.body); }
`,
    'b.ts': `class Queue {
  private items: { email: string }[] = [];
  private last: string | undefined;
  flush() { this.last = this.items[0]?.email; }
  add(o: { email: string }) { this.items.push(o); }
  report() { console.warn(this.last); }
}
const queue = new Queue();
export function b(req: import('express').Request) { queue.add(req.body); }
export function c() { queue.flush(); queue.report(); }
`,
  };
  it('written by functions in an earlier pass are not lost, and the analysis settles', async () => {
    const root = mkdtempSync(join(tmpdir(), 'stonekeep-passes-'));
    try {
      for (const [name, text] of Object.entries(FILES)) writeFileSync(join(root, name), text);
      const [kept, anew] = await both(root);
      expect(kept).toEqual(anew);
      const found = kept.findings.map((f) => `${f.sink.location.file} ${f.source.field}`).sort();
      expect(found).toEqual(['b.ts email', 'store.js phone']);
      expect(kept.coverage.gaps.map((g) => g.code)).not.toContain('not_settled');
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe.each(['dev', 'control-1', 'control-2', 'control-3'])('%s', (set) => {
  const projects = readdirSync(join(sets, set), { withFileTypes: true }).filter((e) =>
    e.isDirectory(),
  );
  it.each(projects.map((p) => p.name))(
    '%s: the same with and without kept results',
    async (name) => {
      const [kept, anew] = await both(join(sets, set, name));
      expect(kept.findings.length).toBeGreaterThan(0);
      expect(kept).toEqual(anew);
    },
  );
});

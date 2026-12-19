// The set itself, without running it: `pnpm eval:pr` does that and takes some minutes.
import assert from 'node:assert/strict';
import { cpSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { BASE } from './project.mjs';
import { allCases, project, summary } from './run.mjs';

test('100 different safe changes and 40 violations, no family in both parts', () => {
  const all = allCases(); // throws for a repeated case, a shared family or a missing expectation
  const count = (part, safe) => all.filter((c) => c.part === part && c.safe === safe).length;
  assert.deepEqual(
    [count('dev', true), count('heldout', true), count('dev', false), count('heldout', false)],
    [60, 40, 24, 16],
  );
});

test('the count does not hide a false block or a miss', () => {
  const s = summary([
    { safe: true, code: 0, review: true },
    { safe: true, code: 1, review: false },
    { safe: false, code: 1, found: false },
    { safe: false, code: 1, found: true },
  ]);
  assert.deepEqual([s.falseBlocks.length, s.reviewAsked, s.missed.length], [1, 1, 1]);
});

test('every edit fits the base project and changes it', () => {
  const dir = mkdtempSync(join(tmpdir(), 'stonekeep-pr-set-'));
  try {
    const p = project(join(dir, 'a'));
    for (const [f, text] of Object.entries(BASE)) p.add(f, text);
    for (const c of allCases()) {
      cpSync(join(dir, 'a'), join(dir, 'b'), { recursive: true });
      assert.doesNotThrow(() => c.edit(project(join(dir, 'b'))), `${c.family} / ${c.name}`);
      rmSync(join(dir, 'b'), { recursive: true, force: true, maxRetries: 5 });
    }
  } finally {
    rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
  }
});

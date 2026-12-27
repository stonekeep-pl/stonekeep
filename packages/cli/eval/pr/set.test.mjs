// The set itself, without running it: `pnpm eval:pr` does that and takes some minutes.
import assert from 'node:assert/strict';
import { cpSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { rules } from './cases-heldout-2.mjs';
import { BASE } from './project.mjs';
import { allCases, baseOf, project, summary } from './run.mjs';

test('100 and 40 safe changes, 40 and 22 violations, no family in two parts', () => {
  const all = allCases(); // throws for a repeated case, a shared family or a missing expectation
  const count = (part, safe) => all.filter((c) => c.part === part && c.safe === safe).length;
  assert.deepEqual(
    ['dev', 'heldout', 'heldout2'].map((part) => [count(part, true), count(part, false)]),
    [
      [60, 24],
      [40, 16],
      [40, 22],
    ],
  );
  // the parts written after 0.10.0: the named silences, and changes in the way shops are really written
  assert.deepEqual(
    ['luki', 'wlasne', 'nowicjusz'].map((part) => [count(part, true), count(part, false)]),
    [
      [16, 15],
      [25, 25],
      [4, 8],
    ],
  );
  // data that leaves beside the code: scenarios, shell scripts, commands, addresses of settings files
  assert.deepEqual(
    ['ukryte', 'ukryte-heldout'].map((part) => [count(part, true), count(part, false)]),
    [
      [28, 28],
      [34, 35],
    ],
  );
});

test('the count does not hide a false block or a miss', () => {
  const s = summary([
    { safe: true, code: 0, review: true },
    { safe: true, code: 1, review: false },
    { safe: false, code: 1, found: false },
    { safe: false, code: 1, found: true },
    { safe: false, code: 0, found: true, onlyAsked: true },
  ]);
  assert.deepEqual(
    [s.falseBlocks.length, s.reviewAsked, s.missed.length, s.onlyAsked],
    [1, 1, 1, 1],
  );
});

test('every edit fits the base project and changes it', () => {
  const dir = mkdtempSync(join(tmpdir(), 'stonekeep-pr-set-'));
  try {
    const p = project(join(dir, 'a'));
    for (const [f, text] of Object.entries(BASE)) p.add(f, text);
    assert.notEqual(
      rules(BASE['stonekeep.change-policy.yaml']),
      BASE['stonekeep.change-policy.yaml'],
    );
    for (const c of allCases()) {
      cpSync(join(dir, 'a'), join(dir, 'b'), { recursive: true });
      // what a part adds to the shop is in its first commit too
      const b = project(join(dir, 'b'));
      for (const [f, text] of Object.entries(baseOf(c.part))) if (!(f in BASE)) b.add(f, text);
      assert.doesNotThrow(() => c.edit(b), `${c.family} / ${c.name}`);
      rmSync(join(dir, 'b'), { recursive: true, force: true, maxRetries: 5 });
    }
  } finally {
    rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
  }
});

import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { compare, wanted } from './pnpm.mjs';

const read = (path) => readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8');

test('package.json names pnpm with a checksum; anything less is refused', () => {
  assert.match(wanted(JSON.parse(read('package.json')).packageManager).version, /^10\./);
  for (const less of [
    undefined,
    'pnpm@10.18.0',
    'pnpm@10.18.0+sha512.abc',
    'pnpm@latest',
    `npm@1.2.3+sha512.${'a'.repeat(128)}`,
  ])
    assert.throws(() => wanted(less), /packageManager/);
});

test('other bytes are refused', () => {
  const sum = createHash('sha512').update('pnpm').digest('hex');
  compare(Buffer.from('pnpm'), sum);
  assert.throws(() => compare(Buffer.from('pnpM'), sum), /checksum/);
});

test('what our programs install has exact versions: they do not change under the customer by themselves', () => {
  for (const name of ['core', 'connectors', 'ai', 'cli', 'mcp'])
    for (const [library, version] of Object.entries(
      JSON.parse(read(`packages/${name}/package.json`)).dependencies,
    ))
      assert.match(version, /^(workspace:\*|\d+\.\d+\.\d+)$/, `${name}: ${library} ${version}`);
});

test('a new version of a dependency waits before it enters the lock file', () => {
  const days = Number(/^minimumReleaseAge: (\d+)/m.exec(read('pnpm-workspace.yaml'))?.[1]) / 1440;
  assert.ok(days >= 3, `it waits ${days} days`);
  // Dependabot has to wait longer than pnpm, for every kind of dependency it looks after
  const bot = read('.github/dependabot.yml');
  const waits = [...bot.matchAll(/^    cooldown: \{ default-days: (\d+) \}$/gm)].map((m) =>
    Number(m[1]),
  );
  assert.equal(waits.length, [...bot.matchAll(/package-ecosystem:/g)].length);
  assert.ok(Math.min(...waits) > days, `Dependabot waits ${waits} days, pnpm ${days}`);
});

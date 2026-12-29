/**
 * The pilot kit from the sources that are built here: made twice, the same bytes, and proved.
 *
 *   pnpm build, then: node --test tools/pilot-kit/zestaw.test.mjs
 *
 * The key is made for this test and thrown away. Needs no network.
 */
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';

const here = (name) => fileURLToPath(new URL(name, import.meta.url));
for (const dist of ['core/dist/signing/index.js', 'cli/dist/index.js'])
  if (!existsSync(here(`../../packages/${dist}`))) {
    process.stderr.write(
      `packages/${dist} is missing: run \`pnpm build\` first, then \`pnpm test:kit\`.\n`,
    );
    process.exit(1);
  }
const { formatFingerprint, generateSigningKeyPair } =
  await import('../../packages/core/dist/signing/index.js');
const work = mkdtempSync(join(tmpdir(), 'stonekeep-kit-test-'));
after(() => rmSync(work, { recursive: true, force: true, maxRetries: 5 }));
const key = join(work, 'klucz');
const pair = generateSigningKeyPair();
writeFileSync(key, pair.privateKeyPem);
// the proof starts its guard by itself and counts what it catches
const env = Object.fromEntries(
  Object.entries(process.env).filter(
    ([k]) => !/^(?:NODE_OPTIONS|STONEKEEP_TESTS_BLOCKED)$/.test(k),
  ),
);
const node = (...args) => spawnSync(process.execPath, args, { encoding: 'utf8', env });
const make = (folder) => {
  const out = join(work, folder);
  const r = node(here('zrob.mjs'), '--key', key, '--out', out, '--no-build', '--draft');
  assert.equal(r.status, 0, r.stderr);
  const zip = readdirSync(out).find((f) => f.endsWith('.zip'));
  return { path: join(out, zip), bytes: readFileSync(join(out, zip)), out: r.stdout };
};

test('the kit is the same, byte for byte, and passes its proof', () => {
  const kit = make('a');
  assert.ok(kit.bytes.equals(make('b').bytes), 'two kits from one commit differ');
  assert.ok(!kit.bytes.includes('PRIVATE KEY'), 'the key is in the kit');
  assert.ok(!kit.out.includes('PRIVATE'));
  const r = node(
    here('sprawdz.mjs'),
    kit.path,
    '--fingerprint',
    formatFingerprint(pair.fingerprint),
  );
  assert.equal(r.status, 0, r.stdout + r.stderr);
});

test('refuses to make a kit without a key', () => {
  const r = node(
    here('zrob.mjs'),
    '--key',
    join(work, 'nie-ma'),
    '--out',
    join(work, 'c'),
    '--no-build',
    '--draft',
  );
  assert.equal(r.status, 1);
  assert.match(r.stderr, /key file does not exist/);
  assert.ok(!readdirSync(work).includes('c'));
});

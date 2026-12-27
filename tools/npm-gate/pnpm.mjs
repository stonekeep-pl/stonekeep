/**
 * Installs the pnpm that `packageManager` in package.json names, after comparing its checksum.
 *
 *   node tools/npm-gate/pnpm.mjs            downloads, compares, `npm install --global`
 *   node tools/npm-gate/pnpm.mjs --check    downloads and compares only
 *
 * For the release: `pnpm/action-setup` cuts the checksum off and never looks at it (read in its v6.1.1), so
 * there the sum in package.json would be a decoration. pnpm brings no dependencies and runs no install script.
 */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

/** `pnpm@1.2.3+sha512.<128 hex digits>` and nothing less: without a sum there is nothing to compare. */
export function wanted(packageManager) {
  const m = /^pnpm@(\d+\.\d+\.\d+)\+sha512\.([0-9a-f]{128})$/.exec(packageManager ?? '');
  if (!m) throw new Error('packageManager in package.json has to be pnpm@<version>+sha512.<sum>');
  return { version: m[1], sum: m[2] };
}

export function compare(bytes, sum) {
  const got = createHash('sha512').update(bytes).digest('hex');
  if (got !== sum) throw new Error(`the checksum of pnpm is ${got}, package.json says ${sum}`);
}

async function main() {
  const manifest = JSON.parse(
    readFileSync(fileURLToPath(new URL('../../package.json', import.meta.url)), 'utf8'),
  );
  const { version, sum } = wanted(manifest.packageManager);
  const response = await globalThis.fetch(`https://registry.npmjs.org/pnpm/-/pnpm-${version}.tgz`, {
    signal: globalThis.AbortSignal.timeout(60_000),
  });
  if (!response.ok) throw new Error(`npm answered ${response.status}`);
  const bytes = new Uint8Array(await response.arrayBuffer());
  compare(bytes, sum);
  process.stdout.write(`pnpm ${version}: the checksum is the one in package.json\n`);
  if (process.argv.includes('--check')) return;
  const work = mkdtempSync(join(tmpdir(), 'stonekeep-pnpm-'));
  try {
    const file = join(work, 'pnpm.tgz');
    writeFileSync(file, bytes);
    const args = ['install', '--global', '--ignore-scripts', '--no-audit', '--no-fund', file];
    // npm is a .cmd file on Windows, which needs a shell there
    if (process.platform === 'win32')
      execFileSync(['npm', ...args.map((a) => `"${a}"`)].join(' '), {
        stdio: 'inherit',
        shell: true,
      });
    else execFileSync('npm', args, { stdio: 'inherit' });
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();

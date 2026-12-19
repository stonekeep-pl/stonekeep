/**
 * Installs the CLI built from this checkout, so that the action can be tried before anything is
 * published:
 *
 *   pnpm build
 *   node tools/action-selftest/install-local.mjs <folder>
 *
 * Packs @stonekeep/{core,connectors,ai,cli} as `pnpm pack` does for npm, installs the four tarballs
 * into <folder> with npm (the three libraries come from the registry, or from the cache with
 * `npm_config_offline=true`), prints the path of the `stonekeep` executable and, in GitHub Actions,
 * writes it to the output `cli`. Publishes nothing and changes nothing outside <folder>.
 */
import { spawnSync } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const NAMES = ['core', 'connectors', 'ai', 'cli'];
const windows = process.platform === 'win32';

const target = process.argv[2];
if (target === undefined || target.startsWith('-')) {
  process.stderr.write('usage: node tools/action-selftest/install-local.mjs <folder>\n');
  process.exit(2);
}
const folder = resolve(target);

/** npm and pnpm are .cmd files on Windows, which need a shell there; every argument is quoted. */
function tool(name, args, cwd) {
  const r = windows
    ? spawnSync([name, ...args.map((a) => `"${a}"`)].join(' '), { cwd, shell: true })
    : spawnSync(name, args, { cwd });
  if (r.status !== 0) {
    process.stderr.write(`${name} ${args.join(' ')} failed:\n${r.stdout}${r.stderr}`);
    process.exit(1);
  }
}

const tarballs = mkdtempSync(join(tmpdir(), 'stonekeep-local-'));
try {
  for (const name of NAMES) {
    if (!existsSync(join(ROOT, 'packages', name, 'dist'))) {
      process.stderr.write(`packages/${name}/dist is missing: run \`pnpm build\` first\n`);
      process.exit(2);
    }
    tool('pnpm', ['pack', '--pack-destination', tarballs], join(ROOT, 'packages', name));
  }
  mkdirSync(folder, { recursive: true });
  tool(
    'npm',
    [
      'install',
      '--prefix',
      folder,
      '--no-audit',
      '--no-fund',
      '--ignore-scripts',
      ...readdirSync(tarballs).map((f) => join(tarballs, f)),
    ],
    folder,
  );
} finally {
  rmSync(tarballs, { recursive: true, force: true });
}

// The shell script that npm writes next to the .cmd file: the action runs it with bash.
const bin = join(folder, 'node_modules', '.bin', 'stonekeep').replaceAll('\\', '/');
if (!existsSync(bin)) {
  process.stderr.write(`installed, but ${bin} does not exist\n`);
  process.exit(1);
}
process.stdout.write(`${bin}\n`);
if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `cli=${bin}\n`);

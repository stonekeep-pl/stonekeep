// Builds the site in a temporary folder for the tests. build.mjs always writes into its own dist/,
// which is shared with other roles, so the sources are copied first and built in the copy.
import { execFileSync } from 'node:child_process';
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

// Top-level entries that a build never needs (tests, tooling, generated output).
const NOT_COPIED = new Set([
  'dist',
  'artboard',
  'test',
  'node_modules',
  'brand',
  'demo-video',
  'form',
  'manifest.mjs',
  'package.json',
  'README.md',
]);

/**
 * Copies the site sources from `src` into a new temporary folder and runs build.mjs there.
 * Returns the paths and the loaded config; call `cleanup()` when done.
 */
export async function buildCopy(src) {
  const from = resolve(src);
  const work = mkdtempSync(join(tmpdir(), 'stonekeep-site-'));
  const cleanup = () => rmSync(work, { recursive: true, force: true });
  try {
    cpSync(from, work, {
      recursive: true,
      filter: (path) => {
        const rel = relative(from, path);
        if (!rel) return true;
        const top = rel.split(/[\\/]/)[0];
        return !NOT_COPIED.has(top) && (top === '.well-known' || !top.startsWith('.'));
      },
    });
    // The release check refuses an empty address and unknown log days. The copy gets stand-in values, so
    // that the tests build it as a release; the sources of the site keep their own values.
    const cfgFile = join(work, 'config.js');
    const own = readFileSync(cfgFile, 'utf8');
    writeFileSync(
      cfgFile,
      own
        .replace(/(address:\s*)''/, "$1'ul. Przykładowa 1, 00-001 Warszawa'")
        .replace(/hostingLogDays:\s*null/, 'hostingLogDays: 30'),
    );
    try {
      execFileSync(process.execPath, [join(work, 'build.mjs')], {
        cwd: work,
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'pipe'],
      });
    } catch (err) {
      throw new Error(`build.mjs failed on a copy of ${from}:\n${err.stderr || err.message}`);
    }
    const { loadConfig } = await import(pathToFileURL(join(work, 'render.mjs')).href);
    return { work, dist: join(work, 'dist'), cfg: loadConfig(work), cleanup };
  } catch (err) {
    cleanup();
    throw err;
  }
}

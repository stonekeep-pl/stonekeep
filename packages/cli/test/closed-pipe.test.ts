/**
 * `stonekeep … | head`: the reader goes away before the end. The exit code says what the command found, as if
 * somebody had read it all: CI must get neither a 1 from a crash nor a 0 instead of a 1.
 */
import { spawn, spawnSync } from 'node:child_process';
import { closeSync, existsSync, mkdtempSync, openSync, rmSync, writeFileSync } from 'node:fs';
import * as nodeModule from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';

const LOADER = new URL('./sources-loader.mjs', import.meta.url).href;
const CLI = new URL('../src/index.ts', import.meta.url).href;
/** What `bin/stonekeep.js` does, on the sources. It starts when the reader has gone. */
const RUN = `process.stdin.once('data', async () => {
  const { main } = await import(${JSON.stringify(CLI)});
  process.exitCode = await main(process.argv.slice(1));
  process.stdin.destroy();
});`;

const temps: string[] = [];
afterAll(() => temps.forEach((t) => rmSync(t, { recursive: true, force: true })));
/** More than a pipe holds, so that the end of the output meets a closed one on every system. */
function project(files: Record<string, string>): string {
  const dir = mkdtempSync(join(tmpdir(), 'stonekeep-pipe-'));
  temps.push(dir);
  for (const [name, text] of Object.entries(files)) writeFileSync(join(dir, name), text);
  return dir;
}
const columns = [...Array(3000).keys()].map((i) => `email_${i} text`).join(', ');
const SCHEMA = { 'a.sql': `CREATE TABLE klienci (id int, ${columns});\n` };
const EMPTY_MAP = { 'stonekeep-datamap.json': '{"version":1,"fields":[]}' };

async function piped(
  args: readonly string[],
  closed: readonly ('stdout' | 'stderr')[],
): Promise<{ code: number | null; stderr: string }> {
  const p = spawn(
    process.execPath,
    ['--import', LOADER, '--input-type=module', '-e', RUN, ...args],
    {
      stdio: ['pipe', 'pipe', 'pipe'],
    },
  );
  let stderr = '';
  p.stderr.on('data', (t: Buffer) => (stderr += t.toString()));
  if (!closed.includes('stdout')) p.stdout.resume();
  await Promise.all(
    closed.map((name) => {
      const gone = new Promise((ok) => p[name].once('close', ok));
      p[name].destroy();
      return gone;
    }),
  );
  p.stdin.end('go\n');
  return new Promise((ok) => p.once('exit', (code) => ok({ code, stderr })));
}

describe.skipIf(!('registerHooks' in nodeModule))('a reader that closes the pipe', () => {
  it.each([
    ['scan, which found fields', SCHEMA, ['scan', '--dry-run'], 0],
    ['scan as JSON', SCHEMA, ['scan', '--dry-run', '--json'], 0],
    ['check with fields that are not in the map', { ...SCHEMA, ...EMPTY_MAP }, ['check'], 1],
    ['check without a map', SCHEMA, ['check'], 2],
  ] as const)('%s: the exit code stays', async (_, files, [command, ...rest], code) => {
    const args = [command, project(files), ...rest];
    const r = await piped(args, ['stdout']);
    expect(r.stderr).not.toMatch(/EPIPE|EOF|Unhandled|Nieoczekiwany|\n\s+at /);
    expect(r.code).toBe(code);
    expect((await piped(args, ['stdout', 'stderr'])).code).toBe(code);
    expect((await piped(args, [])).code).toBe(code);
  });

  it.skipIf(!existsSync('/dev/full'))('a result that did not arrive is no result', () => {
    const full = openSync('/dev/full', 'w');
    const r = spawnSync(
      process.execPath,
      ['--import', LOADER, '--input-type=module', '-e', RUN, 'scan', project(SCHEMA), '--dry-run'],
      { input: 'go\n', stdio: ['pipe', full, 'pipe'] },
    );
    closeSync(full);
    expect(r.status).toBe(2);
    expect(r.stderr.toString()).toContain('(ENOSPC)');
    expect(r.stderr.toString()).not.toMatch(/\n\s+at /);
  });
});

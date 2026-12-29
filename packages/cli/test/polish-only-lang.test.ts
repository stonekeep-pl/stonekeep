/**
 * Commands whose documents are only in Polish. `--lang pl` is what they do anyway, so it is taken; another
 * language is refused with a plain sentence, never ignored; and a mistake in an option is said in Polish.
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { main } from '../src/index.js';

const cwd = mkdtempSync(join(tmpdir(), 'stonekeep-lang-'));
afterAll(() => rmSync(cwd, { recursive: true, force: true }));

async function run(...argv: string[]) {
  let stdout = '';
  let stderr = '';
  const code = await main(argv, {
    cwd,
    env: {},
    stdout: (t) => (stdout += t),
    stderr: (t) => (stderr += t),
  });
  return { code, stdout, stderr };
}

describe.each(['dpia', 'audyt', 'statystyki'])('stonekeep %s', (command) => {
  it('takes --lang pl beside --help', async () => {
    const r = await run(command, '--help', '--lang', 'pl');
    expect(r.code, r.stderr).toBe(0);
    expect(r.stdout).toMatch(new RegExp(`^stonekeep(?:\\.cmd)? ${command}: `));
    expect(r.stderr).toBe('');
  });

  it('refuses a language it does not write in', async () => {
    const en = await run(command, '--lang', 'en');
    expect(en.code).toBe(2);
    expect(en.stderr).toMatch(new RegExp(`stonekeep(?:\\.cmd)? ${command} writes only in Polish`));
    expect(en.stdout).toBe('');
    const de = await run(command, '--lang', 'de');
    expect(de.code).toBe(2);
    expect(de.stderr).toContain('--lang przyjmuje tu tylko pl');
  });

  it('says in Polish that an option is not known', async () => {
    const r = await run(command, '--nieznana');
    expect(r.code).toBe(2);
    expect(r.stderr).toContain('nieznana opcja --nieznana');
    expect(r.stderr).not.toMatch(/Unknown option|positional/);
  });
});

/**
 * `tools/mongo-proof/run.mjs`, the script for a run against a real MongoDB server. It ran on one on
 * 2026-12-27 (`packages/docs/mongodb.md`); no server is asked here, so what is shown is that the script itself works: it refuses an address that is not this
 * computer, and, with the official driver against the local imitation of the protocol, it goes through
 * every one of its checks and cleans up after itself. The imitation says of itself that it is one, and the
 * script then ends with 3: nothing about a server was shown.
 */
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { SKIPPED, realDriver } from '../../core/test/mongo-real.js';
import { READ_COMMANDS, wire } from '../../core/test/mongo-wire.js';

const root = fileURLToPath(new URL('../../../', import.meta.url));
const script = join(root, 'tools/mongo-proof/run.mjs');
const real = realDriver();
const built = existsSync(join(root, 'packages/cli/dist/mongo-commands.js'));
const PASSWORD = 'haslo-admina-Rr5';

function runScript(
  env: Record<string, string>,
  args: string[] = [],
): Promise<{ code: number | null; out: string; err: string }> {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [script, ...args], {
      cwd: root,
      env: { ...process.env, SERVER_URL: '', ...env },
    });
    const io = { out: '', err: '' };
    child.stdout.on('data', (chunk: Buffer) => (io.out += chunk.toString()));
    child.stderr.on('data', (chunk: Buffer) => (io.err += chunk.toString()));
    child.on('close', (code) => resolve({ code, ...io }));
  });
}

describe('the script for a run against a real server', () => {
  it('refuses an address that is not this computer before it loads anything, and does not repeat the address', async () => {
    for (const url of [
      `mongodb://root:${PASSWORD}@db.sklep.example.pl:27017/`,
      `mongodb://root:${PASSWORD}@127.0.0.1:27017,db.sklep.example.pl:27017/`,
      `mongodb://root:${PASSWORD}@127.0.0.1.example.pl/`,
    ]) {
      const r = await runScript({ SERVER_URL: url });
      expect(r.code).toBe(2);
      expect(r.out).toBe('');
      expect(r.err).toContain('is not on this computer');
      expect(r.err).toContain('--this-is-a-disposable-server');
      expect(r.err).not.toMatch(/example\.pl|haslo-admina/);
    }
    for (const url of ['', 'postgres://127.0.0.1/x', `mongodb+srv://root:${PASSWORD}@localhost/`]) {
      const r = await runScript({ SERVER_URL: url });
      expect(r.code).toBe(2);
      expect(r.err).toContain('SERVER_URL must be the address of a disposable MongoDB server');
      expect(r.err).not.toContain(PASSWORD);
    }
  }, 60_000);

  it.skipIf(!real || !built)(
    'with the official driver against the imitation: every check passes, it says that this is no server, and it leaves nothing behind',
    async () => {
      if (!real) return;
      const databases = {};
      const w = await wire({
        bson: real.bson,
        databases,
        users: { root: { password: PASSWORD, role: 'root' } },
        writable: true,
      });
      try {
        const r = await runScript({
          SERVER_URL: `mongodb://root:${PASSWORD}@127.0.0.1:${String(w.port)}/`,
        });
        expect(r.err).toBe('');
        expect(r.out).toContain('NOT A REAL SERVER');
        expect(r.out).not.toContain('FAILED');
        expect(r.out).toMatch(/\n34 of 34 checks passed, 0 failed, 1 not shown\.\n$/);
        // not 0: nothing about a server was shown, and the line for the documentation is not printed
        expect(r.code).toBe(3);
        expect(r.out).not.toContain('ALL 34 CHECKS PASSED');
        expect(r.out).not.toMatch(/haslo-admina|anna\.kowalska/);
        // Stonekeep itself, told from the script by the name it gives to the server: readings only
        const own = w.commands.filter((c) => c.app === 'stonekeep').map((c) => c.name);
        expect(own.length).toBeGreaterThan(100);
        expect(own.filter((name) => !READ_COMMANDS.some((allowed) => allowed === name))).toEqual(
          [],
        );
        // the script wrote, as it says it does, and removed what it made
        const byScript = w.commands.filter((c) => c.app === 'stonekeep-proof').map((c) => c.name);
        expect(byScript).toEqual(expect.arrayContaining(['insert', 'create', 'createUser']));
        expect(byScript.filter((name) => name.startsWith('drop'))).toEqual([
          'dropUser',
          'dropDatabase',
        ]);
        expect(databases).toEqual({});
      } finally {
        await w.close();
      }
    },
    120_000,
  );
});

// Counted as skipped in the summary of a run, with the reason in its name.
if (!real)
  it.skip(`the script was not run with the official driver: ${SKIPPED}`, () => {
    expect(real).toBeDefined();
  });

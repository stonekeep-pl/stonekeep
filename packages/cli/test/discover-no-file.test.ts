// `discover` in a project that has no connector file yet: which file, and how to make it.
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, expect, it } from 'vitest';
import { main } from '../src/index.js';

const dir = mkdtempSync(join(tmpdir(), 'stonekeep-no-connector-'));
afterAll(() => rmSync(dir, { recursive: true, force: true, maxRetries: 3 }));

it('says in Polish which file is missing and how to make it', async () => {
  let out = '';
  const code = await main(['discover'], {
    stdout: (t) => (out += t),
    stderr: (t) => (out += t),
    env: { STONEKEEP_DATABASE_URL: 'postgres://nikt@127.0.0.1:1/brak' },
    cwd: dir,
  });
  expect(code).toBe(2);
  expect(out).not.toMatch(/ENOENT|Cannot read|no such file/);
  expect(out).toContain(`Nie ma pliku ${join(dir, 'stonekeep.connector.yaml')}`);
  expect(out).toMatch(/stonekeep(\.cmd)? setup --offline/);
});

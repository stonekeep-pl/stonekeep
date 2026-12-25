// What `init` says about `pr` without rules of the client has to be what `pr` then does.
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterAll, expect, it } from 'vitest';
import { main } from '../src/index.js';

const temps: string[] = [];
afterAll(() => temps.forEach((t) => rmSync(t, { recursive: true, force: true, maxRetries: 3 })));

it('a column that is not in the map stops pr without rules, and init has said so', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'stonekeep-init-stops-'));
  temps.push(dir);
  const git = (...args: string[]) =>
    execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.test', ...args], {
      cwd: dir,
      stdio: 'pipe',
    });
  const write = (file: string, text: string) => {
    mkdirSync(dirname(join(dir, file)), { recursive: true });
    writeFileSync(join(dir, file), text);
  };
  const run = async (...args: string[]) => {
    let out = '';
    const io = { stdout: (t: string) => (out += t), stderr: (t: string) => (out += t) };
    const code = await main(args, { ...io, env: {}, cwd: dir });
    return { code, out: out.replace(/\s+/g, ' ') };
  };
  git('init', '-q', '-b', 'main');
  git('config', 'core.autocrlf', 'false');
  write('migrations/1.sql', 'CREATE TABLE klienci (id serial PRIMARY KEY, email text NOT NULL);\n');
  git('add', '-A');
  git('commit', '-q', '-m', 'sklep');
  const init = await run('init', '--ci', 'none');
  expect(init.code).toBe(0);
  git('add', '-A');
  git('commit', '-q', '-m', 'Stonekeep');
  git('switch', '-q', '-c', 'zmiana');
  write('migrations/2.sql', 'ALTER TABLE klienci ADD COLUMN pesel char(11);\n');
  git('add', '-A');
  git('commit', '-q', '-m', 'pesel');
  const pr = await run('pr', '--base', 'main');
  expect(pr.code).toBe(1);
  expect(pr.out).toContain('Zmianę zatrzymują pola, których nie ma w mapie danych');
  expect(init.out).not.toContain('niczego nie zatrzymuje');
  expect(init.out).toMatch(
    /Dopóki nie ma zasad klienta w pliku stonekeep\.change-policy\.yaml, „pr” zatrzymuje zmianę tylko wtedy, gdy [^.]*nie ma w mapie danych/,
  );
}, 240_000);

/**
 * A change that adds a call and, in the same commit, writes into `flows.targets` who that is. The code is
 * read under the settings of the base and under the new ones, so the call was listed twice: once under
 * the constant or the host, once under the new name. It is one line, and never a weaker one.
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { main, type Io } from '../src/index.js';

const temps: string[] = [];
afterAll(() => temps.forEach((t) => rmSync(t, { recursive: true, force: true, maxRetries: 5 })));

const FILES: Record<string, string> = {
  'package.json': JSON.stringify({ name: 'sklep-raty', dependencies: { pg: '8' } }),
  'db/001_init.sql':
    'CREATE TABLE klienci (\n  id SERIAL PRIMARY KEY,\n  email TEXT NOT NULL,\n  pesel TEXT\n);\n',
  'src/db.ts': `import { Pool } from 'pg';\nexport const pool = new Pool({ connectionString: process.env.DATABASE_URL });\n`,
};
const HOST = 'api.raty-probne.example';
const FROM_SERVER = "const RATY_URL = process.env.RATY_URL ?? '';";
const IN_CODE = `const RATY_URL = 'https://${HOST}/v1';`;
const code = (address: string, more = ''): string => `import { pool } from './db';
${address}
export async function wniosek(): Promise<void> {
  const { rows } = await pool.query('SELECT email, pesel FROM klienci');
  await fetch(RATY_URL, { method: 'POST', body: JSON.stringify({ pesel: rows[0].pesel }) });${more}
}
`;

async function review(
  files: Record<string, string>,
  targets: Record<string, { name: string; kind: string }>,
): Promise<{ code: number; lines: string[] }> {
  const dir = mkdtempSync(join(tmpdir(), 'stonekeep-named-'));
  temps.push(dir);
  const write = (path: string, text: string): void => {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), text);
  };
  const git = (...args: string[]): string =>
    execFileSync(
      'git',
      [
        '-c',
        'user.name=T',
        '-c',
        'user.email=t@example.test',
        '-c',
        'core.autocrlf=false',
        ...args,
      ],
      { cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] },
    );
  const run = async (...argv: string[]) => {
    let out = '';
    const io: Io = { stdout: (t) => (out += t), stderr: () => undefined, cwd: dir, env: {} };
    return { code: await main(argv, io), out };
  };
  git('init', '-q', '-b', 'main');
  for (const [path, text] of Object.entries(FILES)) write(path, text);
  await run('init', '--ci', 'none');
  await run('flows', '--init');
  git('add', '-A');
  git('commit', '-q', '-m', 'start');
  git('tag', 'start');
  for (const [path, text] of Object.entries(files)) write(path, text);
  const config = JSON.parse(readFileSync(join(dir, 'stonekeep.config.json'), 'utf8')) as {
    flows: { targets?: Record<string, unknown> };
  };
  config.flows.targets = { ...config.flows.targets, ...targets };
  write('stonekeep.config.json', JSON.stringify(config, null, 2));
  await run('scan');
  git('add', '-A');
  git('commit', '-q', '-m', 'raty');
  const { code: exit, out } = await run('pr', '--base', 'start');
  return { code: exit, lines: out.split('\n').filter((l) => l.includes('„klienci.pesel”')) };
}

describe('a call that the same change names in flows.targets', () => {
  it('an address from the server: one line under the new name, and it stops', async () => {
    const { code: exit, lines } = await review(
      { 'src/raty.ts': code(FROM_SERVER) },
      { RATY_URL: { name: 'Raty Odra', kind: 'external_service' } },
    );
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain('[zablokuj] Nowy odbiorca danych: „klienci.pesel”');
    expect(lines[0]).toContain('→ „Raty Odra” (w kodzie: „RATY_URL”)');
    expect(lines[0]).toContain('src/raty.ts:5');
    expect(exit).toBe(1);
  }, 120_000);

  it('a host in the code: one line under the new name, and it stops', async () => {
    const { code: exit, lines } = await review(
      { 'src/raty.ts': code(IN_CODE) },
      { [HOST]: { name: 'Raty Odra', kind: 'external_service' } },
    );
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain('[zablokuj]');
    // the name is new and nobody has accepted it: the host that the code holds stays in the line
    expect(lines[0]).toContain(`→ „Raty Odra” (w kodzie: „${HOST}”)`);
    expect(exit).toBe(1);
  }, 120_000);

  it('an address from the server called an own service: one question, as before', async () => {
    const { code: exit, lines } = await review(
      { 'src/raty.ts': code(FROM_SERVER) },
      { RATY_URL: { name: 'Raty Odra', kind: 'own_service' } },
    );
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain('[wymagaj przeglądu]');
    expect(lines[0]).toContain('→ „Raty Odra”');
    expect(exit).toBe(0);
  }, 120_000);

  it('an outside host called an own service still stops, and the line names the host', async () => {
    const { code: exit, lines } = await review(
      { 'src/raty.ts': code(IN_CODE) },
      { [HOST]: { name: 'Raty Odra', kind: 'own_service' } },
    );
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain('[zablokuj]');
    expect(lines[0]).toContain(`→ „${HOST}”`);
    expect(exit).toBe(1);
  }, 120_000);

  // the program told both hosts apart before: a name for the constant or for one of them hides no address
  const SECOND = 'api.odra-zapas.example';
  const TWO = `const RATY_URL = process.env.NODE_ENV === 'test' ? 'https://${HOST}/v1' : 'https://${SECOND}/v1';`;
  it.each([
    ['the constant', 'RATY_URL', 'external_service'],
    ['the constant, as an own service', 'RATY_URL', 'own_service'],
    ['the first host', HOST, 'external_service'],
    ['the second host', SECOND, 'external_service'],
  ])(
    'two hosts in a constant and a name for %s: both hosts are told, and it stops',
    async (_, key, kind) => {
      const { code: exit, lines } = await review(
        { 'src/raty.ts': code(TWO) },
        { [key]: { name: 'Raty Odra', kind } },
      );
      const stops = lines.filter((l) => l.includes('[zablokuj]')).join('\n');
      expect(stops).toContain(HOST);
      expect(stops).toContain(SECOND);
      expect(exit).toBe(1);
    },
    120_000,
  );

  const LINE = 'body: JSON.stringify({ pesel: rows[0].pesel }) });';
  it('two addresses at one line with the same name: both are told', async () => {
    const files = {
      'src/raty.ts': code(
        `${FROM_SERVER}\nconst ODRA_URL = 'https://${SECOND}/v1';\nconst WARTA_URL = process.env.WARTA_URL ?? '';`,
      ).replace(
        LINE,
        `${LINE} await fetch(ODRA_URL, { method: 'POST', ${LINE} await fetch(WARTA_URL, { method: 'POST', ${LINE}`,
      ),
    };
    const { code: exit, lines } = await review(files, {
      RATY_URL: { name: 'Partner', kind: 'external_service' },
      ODRA_URL: { name: 'Partner', kind: 'external_service' },
      WARTA_URL: { name: 'Partner', kind: 'external_service' },
    });
    for (const address of ['RATY_URL', SECOND, 'WARTA_URL'])
      expect(lines.join('\n')).toContain(address);
    expect(exit).toBe(1);
  }, 120_000);

  it.each(['external_service', 'ai_service'])(
    'a constant named like the AI service at the line of a call of that service (%s): two lines',
    async (kind) => {
      const files = {
        'src/raty.ts': `import OpenAI from 'openai';\nconst openai = new OpenAI();\n${code(
          FROM_SERVER,
        ).replace(
          LINE,
          `${LINE} await openai.chat.completions.create({ model: 'm', messages: [{ role: 'user', content: rows[0].pesel }] });`,
        )}`,
      };
      const { code: exit, lines } = await review(files, { RATY_URL: { name: 'openai', kind } });
      expect(lines.filter((l) => l.includes('usługi AI')).length).toBeGreaterThan(0);
      expect(lines.filter((l) => l.includes('Nowy odbiorca danych')).join()).toContain('RATY_URL');
      expect(exit).toBe(1);
    },
    120_000,
  );

  it('another recipient at the same line keeps its own line', async () => {
    const { lines } = await review(
      {
        'src/raty.ts': code(FROM_SERVER).replace(
          'body: JSON.stringify({ pesel: rows[0].pesel }) });',
          "body: JSON.stringify({ pesel: rows[0].pesel }) }); await fetch('https://api.inna-probna.example/x', { method: 'POST', body: JSON.stringify({ pesel: rows[0].pesel }) });",
        ),
      },
      { RATY_URL: { name: 'Raty Odra', kind: 'external_service' } },
    );
    expect(lines).toHaveLength(2);
    expect(lines.join('\n')).toContain('→ „Raty Odra”');
    expect(lines.join('\n')).toContain('→ „api.inna-probna.example”');
  }, 120_000);
});

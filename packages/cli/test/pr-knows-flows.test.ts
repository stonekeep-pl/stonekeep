/**
 * `pr` knows what `flows` knows: a call that a constant of another module closes is no new address, and a
 * recipient that the settings name is said once, also when a file gives its variable a host.
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import type { ChangeReview } from '@stonekeep/core';
import { main } from '../src/index.js';

const temps: string[] = [];
afterAll(() => temps.forEach((t) => rmSync(t, { recursive: true, force: true, maxRetries: 3 })));

const TYPE = 'export interface Klient { email: string; telefon: string; pesel: string }\n';
const FLOWS = { models: { Klient: 'klienci' } };

async function review(
  now: Record<string, string>,
  base: Record<string, string> = {},
): Promise<string[]> {
  const dir = mkdtempSync(join(tmpdir(), 'stonekeep-knows-'));
  temps.push(dir);
  const git = (...args: string[]) =>
    execFileSync('git', ['-c', 'user.name=A', '-c', 'user.email=a@example.com', ...args], {
      cwd: dir,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
  const commit = (files: Record<string, string>): void => {
    for (const [file, text] of Object.entries(files)) {
      mkdirSync(dirname(join(dir, file)), { recursive: true });
      writeFileSync(join(dir, file), text);
    }
    git('add', '-A');
    git('commit', '-q', '--no-verify', '-m', 'x');
  };
  const run = async (...args: string[]) => {
    let [out, err] = ['', ''];
    await main(args, { stdout: (t) => (out += t), stderr: (t) => (err += t), env: {}, cwd: dir });
    return { out, err };
  };
  git('init', '-q', '-b', 'main');
  git('config', 'core.autocrlf', 'false');
  commit({
    'db/1.sql': 'CREATE TABLE klienci (id int, email text, telefon text, pesel char(11));\n',
    'stonekeep.config.json': JSON.stringify({ flows: FLOWS }),
    'src/typy.ts': TYPE,
    ...base,
  });
  await run('scan');
  commit({ 'opis.md': 'mapa\n' });
  git('switch', '-q', '-c', 'zmiana');
  commit(now);
  const r = await run('pr', '--base', 'main', '--format', 'json');
  if (r.out === '') throw new Error(r.err);
  return (JSON.parse(r.out) as ChangeReview).items.map(
    (i) => `${i.decision} ${i.kind} ${i.fieldId} -> ${i.recipient ?? ''}`,
  );
}

const under = (condition: string, imports: string): string =>
  `import type { Klient } from './typy';\n${imports}export async function zapisz(k: Klient) {\n  ${condition}\n  await fetch('https://api.partner-jodla.pl/z', { method: 'POST', body: JSON.stringify({ x: k.pesel }) });\n}\n`;

describe('`pr` knows no less than `flows`', () => {
  it('a call that a constant of another module closes is no new address', async () => {
    const flag = "import { WLACZONE } from './flagi';\n";
    const off = { 'src/flagi.ts': 'export const WLACZONE = false;\n' };
    expect(await review({ ...off, 'src/a.ts': under('if (!WLACZONE) return;', flag) })).toEqual([]);
    expect(
      await review({
        'src/flagi.ts': 'export const FLAGI = { partner: false } as const;\n',
        'src/a.ts': under('if (!FLAGI.partner) return;', "import { FLAGI } from './flagi';\n"),
      }),
    ).toEqual([]);
    // a member of a plain object can be written to, and a constant that is `true` closes nothing
    expect(
      await review({
        'src/flagi.ts': 'export const FLAGI = { partner: false };\n',
        'src/a.ts': under('if (!FLAGI.partner) return;', "import { FLAGI } from './flagi';\n"),
      }),
    ).toEqual(['block new-recipient klienci.pesel -> api.partner-jodla.pl']);
    expect(
      await review({
        'src/flagi.ts': 'export const WLACZONE = true;\n',
        'src/a.ts': under('if (!WLACZONE) return;', flag),
      }),
    ).toEqual(['block new-recipient klienci.pesel -> api.partner-jodla.pl']);
  }, 240_000);

  it('a recipient that the settings name and a host that a pattern gives its variable are one line', async () => {
    const named = {
      'stonekeep.config.json': JSON.stringify({
        flows: {
          ...FLOWS,
          targets: { PARTNER_URL: { name: 'Partner Jodła', kind: 'external_service' } },
        },
      }),
    };
    const code = `import type { Klient } from './typy';\nexport async function zapisz(k: Klient) {\n  await fetch(process.env.PARTNER_URL ?? '', { method: 'POST', body: JSON.stringify({ x: k.email }) });\n}\n`;
    expect(
      await review(
        { '.env.example': 'PARTNER_URL=https://api.partner-jodla.pl/v2\n', 'src/a.ts': code },
        named,
      ),
    ).toEqual(['review new-recipient klienci.email -> Partner Jodła']);
    // the way was there, and only the address is new: that is asked about under the host
    expect(
      await review(
        { '.env.example': 'PARTNER_URL=https://api.partner-jodla.pl/v2\n' },
        { ...named, 'src/a.ts': code },
      ),
    ).toEqual(['review new-recipient klienci.email -> api.partner-jodla.pl']);
  }, 240_000);
});

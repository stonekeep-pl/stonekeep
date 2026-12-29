/**
 * A function that nothing in the project calls: `flows` lists what it sends apart, `pr` asks about it with
 * that reason and stops for the same code as soon as something calls it.
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import type { ChangeReview, PathReport } from '@stonekeep/core';
import { main } from '../src/index.js';

const temps: string[] = [];
afterAll(() => temps.forEach((t) => rmSync(t, { recursive: true, force: true, maxRetries: 3 })));

const RULES = `version: 1
revision: '1'
project: sklep
prohibitions:
  - id: bez-licznika
    categories: [contact]
    recipients: [licznik.example.net]
    reason: Klient nie zgadza się na tego odbiorcę.
`;
const TYPE = 'interface Klient { email: string; telefon: string }\n';
const SENDS = `async function doLicznika(k: Klient) {
  await fetch('https://licznik.example.net/zdarzenia', { method: 'POST', body: JSON.stringify({ email: k.email }) });
}
`;

async function shop(now: Record<string, string>) {
  const dir = mkdtempSync(join(tmpdir(), 'stonekeep-uncalled-'));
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
    const code = await main(args, {
      stdout: (t) => (out += t),
      stderr: (t) => (err += t),
      env: {},
      cwd: dir,
    });
    return { code, out, err };
  };
  git('init', '-q', '-b', 'main');
  git('config', 'core.autocrlf', 'false');
  commit({
    'db/1.sql': 'CREATE TABLE klienci (id int, email text, telefon text);\n',
    'stonekeep.config.json': JSON.stringify({ flows: { models: { Klient: 'klienci' } } }),
    'stonekeep.change-policy.yaml': RULES,
    'src/pusty.ts': 'export const a = 1;\n',
  });
  await run('scan');
  commit({ 'opis.md': 'mapa\n' });
  git('switch', '-q', '-c', 'zmiana');
  commit(now);
  const review = async (): Promise<ChangeReview> => {
    const r = await run('pr', '--base', 'main', '--format', 'json');
    if (r.out === '') throw new Error(r.err);
    return JSON.parse(r.out) as ChangeReview;
  };
  return { run, review };
}
const toCounter = (r: ChangeReview) =>
  r.items
    .filter((i) => i.recipient === 'licznik.example.net')
    .map((i) => `${i.decision} ${i.fieldId}${i.uncalled === true ? ' uncalled' : ''}`);

describe('a way out in a function that nothing calls', () => {
  it('is a question of `pr` with its reason, and a stop when the function is called', async () => {
    const unused = await shop({ 'src/a.ts': `${TYPE}${SENDS}export const b = 2;\n` });
    const first = await unused.review();
    expect(toCounter(first)).toEqual(['review klienci.email uncalled']);
    expect(first.decision).toBe('review');
    const { out } = await unused.run('pr', '--base', 'main');
    expect(out).toContain(
      'nic w projekcie nie wywołuje tej funkcji, więc program tylko pyta, a nie zatrzymuje',
    );

    const used = await shop({
      'src/a.ts': `${TYPE}${SENDS}export const zapisz = (k: Klient) => doLicznika(k);\n`,
    });
    const second = await used.review();
    expect(toCounter(second)).toEqual(['block klienci.email']);
    expect(second.decision).toBe('block');
  });

  it('is apart in `flows`: no finding, shown by its id, and nobody can accept it', async () => {
    const s = await shop({ 'src/a.ts': `${TYPE}${SENDS}export const b = 2;\n` });
    const report = JSON.parse((await s.run('flows', '--format', 'json')).out) as PathReport;
    expect(report.findings).toEqual([]);
    expect(report.uncalled?.map((f) => [f.source.field, f.sink.recipient.name, f.fixable])).toEqual(
      [['email', 'licznik.example.net', false]],
    );
    const text = (await s.run('flows')).out;
    expect(text).toContain('## W funkcjach, których nic w projekcie nie wywołuje: 1');
    expect(text).toContain('Usuń taką funkcję albo oceń ją tak jak pozostałe ścieżki.');
    expect((await s.run('flows', '--base', 'main', '--fail-on-new')).code).toBe(0);
    const id = report.uncalled?.[0]?.id ?? '';
    expect((await s.run('flows', '--pokaz', id)).out).toContain(
      'Nic w projekcie nie wywołuje tej funkcji',
    );
    const until = new Date(Date.now() + 86_400_000 * 30).toISOString().slice(0, 10);
    const accepted = await s.run(
      'flows',
      ...['--akceptuj', id, '--wlasciciel', 'Anna Testowa', '--uzasadnienie', 'bo tak'],
      ...['--do', until],
    );
    expect(accepted.code).toBe(2);
    expect(accepted.err).toContain('nic w projekcie nie wywołuje');
  });

  it('stops where running code reaches a private method without writing its name there', async () => {
    const cls = `${TYPE}export class Sklep {
  private doLicznika(k: Klient) {
    return fetch('https://licznik.example.net/zdarzenia', { method: 'POST', body: JSON.stringify({ email: k.email }) });
  }
}
`;
    const ways: Record<string, string>[] = [
      {
        'src/b.ts':
          "import { Sklep } from './a';\nexport const f = (n: string, k: unknown) => (new Sklep() as any)[n](k);\n",
      },
      { 'src/widok.html': '<button (click)="doLicznika(klient)">Zapisz</button>\n' },
      {
        'src/b.ts':
          "import { Sklep } from './a';\nexport function f(k: unknown) {\n  const s = new Sklep();\n  for (const n of Object.getOwnPropertyNames(Sklep.prototype)) Reflect.get(s, n).call(s, k);\n}\n",
      },
    ];
    for (const way of ways) {
      const s = await shop({ 'src/a.ts': cls, ...way });
      const r = await s.review();
      expect(toCounter(r)).toEqual(['block klienci.email']);
      expect(r.decision).toBe('block');
    }
    // and with nothing of the kind in the project the same method is only asked about
    const alone = await shop({ 'src/a.ts': cls });
    expect(toCounter(await alone.review())).toEqual(['review klienci.email uncalled']);
  }, 240_000);
});

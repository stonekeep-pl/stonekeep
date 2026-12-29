/**
 * A job and its worker, an event and its listener, a whole row of a table without a schema: what `pr` says
 * of a change that sends personal data that way.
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

const RULES = `version: 1
revision: '1'
project: sklep
prohibitions:
  - id: bez-licznika
    categories: [contact]
    recipients: [licznik.example.net]
    reason: Klient nie zgadza się na tego odbiorcę.
`;
const POOL = "import { Pool } from 'pg';\nconst pool = new Pool();\n";
const ROW = "const { rows } = await pool.query('SELECT email FROM klienci WHERE id = $1', [id]);";
const SEND =
  "await fetch('https://licznik.example.net/zdarzenia', { method: 'POST', body: JSON.stringify({ e: dane.adres }) });";

async function shop(now: Record<string, string>) {
  const dir = mkdtempSync(join(tmpdir(), 'stonekeep-joined-'));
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
    'stonekeep.config.json': JSON.stringify({ flows: {} }),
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
const said = (r: ChangeReview) =>
  r.items.map((i) => `${i.decision} ${i.fieldId} -> ${i.recipient ?? ''}`).sort();

describe('a change that sends personal data through a queue or an event', () => {
  it('stops where the worker breaks a ban, and says nothing of the queue itself', async () => {
    const s = await shop({
      'src/a.ts': `${POOL}import { Queue, Worker } from 'bullmq';
const poczta = new Queue('poczta');
export async function zapisz(id: number) {
  ${ROW}
  await poczta.add('powitanie', { adres: rows[0].email });
}
new Worker('poczta', async (job) => {
  const dane = job.data;
  ${SEND}
});
`,
    });
    const review = await s.review();
    expect(said(review)).toEqual(['block klienci.email -> licznik.example.net']);
    expect(review.decision).toBe('block');
  }, 120_000);

  it('passes a job whose worker keeps the data in the company', async () => {
    const s = await shop({
      'src/a.ts': `${POOL}import { Queue, Worker } from 'bullmq';
const poczta = new Queue('poczta');
export async function zapisz(id: number) {
  ${ROW}
  await poczta.add('powitanie', { adres: rows[0].email });
}
new Worker('poczta', async (job) => {
  await pool.query('UPDATE klienci SET powitany = true WHERE email = $1', [job.data.adres]);
});
`,
    });
    const review = await s.review();
    expect(said(review)).toEqual([]);
    expect(review.decision).not.toBe('block');
  }, 120_000);

  it('stops where the listener of an event breaks a ban', async () => {
    const s = await shop({
      'src/a.ts': `${POOL}import { EventEmitter } from 'node:events';
export const szyna = new EventEmitter();
szyna.on('klient', async (dane) => {
  ${SEND}
});
export async function zapisz(id: number) {
  ${ROW}
  szyna.emit('klient', { adres: rows[0].email });
}
`,
    });
    // the listener is read on its own as well, and there its parameter is a value that nobody knows
    expect(said(await s.review())).toEqual([
      'block klienci.email -> licznik.example.net',
      'review dane.adres -> licznik.example.net',
    ]);
  }, 120_000);

  it('asks about a whole row of a table that no schema describes', async () => {
    const s = await shop({
      'src/a.ts': `${POOL}export async function profil(id: number) {
  const { rows } = await pool.query('SELECT * FROM subskrybenci WHERE id = $1', [id]);
  await fetch('https://licznik.example.net/zdarzenia', { method: 'POST', body: JSON.stringify({ ...rows[0] }) });
}
`,
    });
    const review = await s.review();
    expect(said(review)).toEqual(['review subskrybenci.* -> licznik.example.net']);
  }, 120_000);
});

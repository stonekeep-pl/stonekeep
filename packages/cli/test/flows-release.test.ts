/**
 * The buyer's task, end to end: release B keeps the database schema of release A, but starts sending
 * the phone number of an order to a log and into an AI request (English and Polish names). `check`
 * still passes, because the schema and the data map did not change; `flows B --base A` has to name
 * the new paths, and only them. A path is a possibility in the code, never proof of a transfer.
 */
import { execFileSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { main, type Io } from '../src/index.js';

const fixtures = fileURLToPath(new URL('../../../fixtures/dwa-sklepy/', import.meta.url));
let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'stonekeep-release-'));
  cpSync(join(fixtures, 'wydanie-a'), join(dir, 'a'), { recursive: true });
  cpSync(join(fixtures, 'wydanie-b'), join(dir, 'b'), { recursive: true });
});
afterEach(() => {
  vi.unstubAllEnvs();
  rmSync(dir, { recursive: true, force: true });
});

async function run(...argv: string[]) {
  let out = '';
  let err = '';
  const io: Io = { stdout: (t) => (out += t), stderr: (t) => (err += t), cwd: dir, env: {} };
  return { code: await main(argv, io), out, err };
}

interface Finding {
  id: string;
  source: { entity: string; field: string; category: string };
  sink: { kind: string; api: string; recipient: { name: string; kind: string } };
}
interface Report {
  version: number;
  kind: string;
  findings: Finding[];
  comparison?: { new: string[]; removed: string[]; unchanged: string[] };
}

const summary = (f: Finding): string =>
  `${f.source.entity}.${f.source.field} -> ${f.sink.kind}:${f.sink.recipient.name}`;

describe('same schema, new recipient', () => {
  it('check passes on both releases: the old map still looks right', async () => {
    expect((await run('check', 'a')).code).toBe(0);
    expect((await run('check', 'b')).code).toBe(0);
  });

  it('release A sends no personal field anywhere', async () => {
    const r = await run('flows', 'a', '--format', 'json');
    expect(r.code).toBe(0);
    const report = JSON.parse(r.out) as Report;
    expect(report.version).toBe(2);
    expect(report.findings.map(summary)).toEqual([]);
  });

  it('flows B --base A reports the phone in the log and in both AI requests as new', async () => {
    const r = await run('flows', 'b', '--base', 'a', '--format', 'json');
    expect(r.code).toBe(0);
    const report = JSON.parse(r.out) as Report;
    expect(report.kind).toBe('possible_paths');
    const byId = new Map(report.findings.map((f) => [f.id, f]));
    const fresh = (report.comparison?.new ?? []).map((id) => summary(byId.get(id) as Finding));
    expect(fresh.sort()).toEqual(
      [
        'Order.phone -> ai:openai',
        'Order.phone -> log:pino',
        'Zamowienie.telefon -> ai:anthropic',
        'Zamowienie.telefon -> log:pino',
      ].sort(),
    );
    expect(report.comparison?.removed).toEqual([]);
    for (const f of report.findings) expect(f.source.category).toBe('contact');
  });

  it('says it in Polish, as a possible path and not as a transfer that happened', async () => {
    const r = await run('flows', 'b', '--base', 'a');
    expect(r.code).toBe(0);
    expect(r.out).toContain('Nowe od wersji bazowej: 4');
    expect(r.out).toMatch(/możliw\w+ ścieżk/i);
    expect(r.out).toContain('Order.phone');
    expect(r.out).toContain('Zamowienie.telefon');
    expect(r.out).not.toMatch(/wyciek|wyciekł|przesłano/i);
  });

  it('--fail-on-new ends with 1 when there is a new path, 0 when there is none', async () => {
    expect((await run('flows', 'b', '--base', 'a', '--fail-on-new')).code).toBe(1);
    expect((await run('flows', 'a', '--base', 'a', '--fail-on-new')).code).toBe(0);
  });

  it('the base can be a version in git, read without a checkout', async () => {
    const repo = join(dir, 'repo');
    const git = (...args: string[]) =>
      execFileSync(
        'git',
        [
          '-c',
          'user.name=Test',
          '-c',
          'user.email=test@example.test',
          '-c',
          'commit.gpgsign=false',
          ...args,
        ],
        { cwd: repo, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] },
      );
    cpSync(join(fixtures, 'wydanie-a'), repo, { recursive: true });
    git('init', '-q');
    git('add', '-A');
    git('commit', '-q', '-m', 'a');
    cpSync(join(fixtures, 'wydanie-b'), repo, { recursive: true });
    const before = git('status', '--porcelain');
    // its own folder for temporary files, so that other runs on the machine do not matter
    const temporary = join(dir, 'tmp');
    mkdirSync(temporary);
    for (const name of ['TMPDIR', 'TEMP', 'TMP']) vi.stubEnv(name, temporary);

    const r = await run('flows', 'repo', '--base', 'HEAD', '--format', 'json');
    expect(r.code).toBe(0);
    const report = JSON.parse(r.out) as Report;
    expect(report.comparison?.new).toHaveLength(4);
    expect(report.comparison?.removed).toEqual([]);
    expect(git('status', '--porcelain')).toBe(before);
    expect(tmpdir()).toBe(temporary);
    expect(readdirSync(temporary)).toEqual([]);

    expect((await run('flows', 'repo', '--base', 'nie-ma-takiej')).code).toBe(2);
    expect((await run('flows', 'repo', '--base', '--output=x')).code).toBe(2);
  });
});

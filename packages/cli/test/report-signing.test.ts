/** `report keygen|sign|verify --public-key`: exit codes, Polish messages, and no secrets in output. */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { main, type Io } from '../src/index.js';

let work: string;
let keys: string;
let report: string;
const output: string[] = [];

async function run(argv: string[], env: Record<string, string> = {}, cwd = work) {
  let out = '';
  let err = '';
  const io: Io = { stdout: (t) => (out += t), stderr: (t) => (err += t), cwd, env };
  const code = await main(argv, io);
  output.push(out, err);
  return { code, out, err };
}
const keygen = (name = 'moj') => run(['report', 'keygen', '-o', join(keys, name)]);
const sign = (name = 'moj') =>
  run(['report', 'sign', report, '--key', join(keys, name), '--project', 'sklep-wisla']);
const verify = (name = 'moj', dir = report) =>
  run(['report', 'verify', dir, '--public-key', join(keys, `${name}.pub`)]);

beforeEach(() => {
  work = mkdtempSync(join(tmpdir(), 'stonekeep-podpis-cli-'));
  keys = join(work, 'klucze');
  report = join(work, 'raport');
  mkdirSync(report);
  writeFileSync(join(report, 'raport-zmiany.html'), '<p>Raport</p>\n');
  writeFileSync(join(report, 'raport-zmiany.json'), '{"x":1}\n');
  output.length = 0;
});
afterEach(() => rmSync(work, { recursive: true, force: true }));

describe('keygen', () => {
  it('writes the private key where asked, shows the fingerprint, and the output has no secret', async () => {
    const r = await keygen();
    expect(r.code).toBe(0);
    expect(r.out).toMatch(/Odcisk klucza publicznego/);
    expect(r.out).toMatch(/([0-9A-F]{4} ){15}[0-9A-F]{4}/);
    const secret = readFileSync(join(keys, 'moj'), 'utf8');
    const body = secret.replace(/-----[^-]+-----/g, '').replace(/\s/g, '');
    expect(secret).toContain('PRIVATE KEY');
    expect(output.join('')).not.toContain(body);
    expect(output.join('')).not.toContain('PRIVATE KEY');
    expect(readFileSync(join(keys, 'moj.pub'), 'utf8')).not.toContain('PRIVATE');
  });

  it('refuses a place inside a git working tree, unless --force', async () => {
    const project = join(work, 'projekt');
    mkdirSync(join(project, '.git'), { recursive: true });
    const refused = await run(['report', 'keygen', '-o', join(project, 'klucz')]);
    expect(refused.code).toBe(2);
    expect(existsSync(join(project, 'klucz'))).toBe(false);
    // the default is never the project: -o is required
    const none = await run(['report', 'keygen'], {}, project);
    expect(none.code).toBe(2);
    expect(existsSync(join(project, 'klucz'))).toBe(false);
    const forced = await run(['report', 'keygen', '-o', join(project, 'klucz'), '--force']);
    expect(forced.code).toBe(0);
    expect(forced.out).toMatch(/\.gitignore/);
  });

  it('does not overwrite a key', async () => {
    await keygen();
    const before = readFileSync(join(keys, 'moj'), 'utf8');
    const again = await keygen();
    expect(again.code).toBe(2);
    expect(readFileSync(join(keys, 'moj'), 'utf8')).toBe(before);
  });

  it('an encrypted key needs its passphrase from the environment, and the passphrase is never printed', async () => {
    const env = { MOJE_HASLO: 'bardzo-tajne-haslo-123' };
    const made = await run(
      ['report', 'keygen', '-o', join(keys, 'moj'), '--passphrase-env', 'MOJE_HASLO'],
      env,
    );
    expect(made.code).toBe(0);
    const noPass = await run([
      'report',
      'sign',
      report,
      '--key',
      join(keys, 'moj'),
      '--project',
      'p',
    ]);
    expect(noPass.code).toBe(2);
    const wrong = await run(
      [
        'report',
        'sign',
        report,
        '--key',
        join(keys, 'moj'),
        '--passphrase-env',
        'MOJE_HASLO',
        '--project',
        'p',
      ],
      { MOJE_HASLO: 'zle-haslo' },
    );
    expect(wrong.code).toBe(2);
    const ok = await run(
      [
        'report',
        'sign',
        report,
        '--key',
        join(keys, 'moj'),
        '--passphrase-env',
        'MOJE_HASLO',
        '--project',
        'p',
      ],
      env,
    );
    expect(ok.code).toBe(0);
    expect(output.join('')).not.toContain('bardzo-tajne-haslo-123');
    expect(output.join('')).not.toContain('zle-haslo');
  });
});

describe('sign and verify', () => {
  beforeEach(async () => {
    await keygen();
    await keygen('obcy');
  });

  it('round trip: exit 0 and the scope statement', async () => {
    const s = await sign();
    expect(s.code).toBe(0);
    const v = await verify();
    expect(v.code).toBe(0);
    expect(v.out).toMatch(/Podpis prawidłowy/);
    expect(v.out).toMatch(/Zakres sprawdzenia/);
    expect(v.out).toMatch(/Podpis nie dowodzi/);
    expect(output.join('')).not.toContain('PRIVATE KEY');
  });

  it('verifies with a fingerprint as read aloud (groups, any case)', async () => {
    await sign();
    const pub = readFileSync(join(keys, 'moj.pub'), 'utf8');
    const made = (await run(['report', 'keygen', '-o', join(work, 'x', 'k')])).out;
    expect(made).toBeTruthy();
    const { createHash, createPublicKey } = await import('node:crypto');
    const raw = Buffer.from(createPublicKey(pub).export({ type: 'spki', format: 'der' })).subarray(
      -32,
    );
    const fp = createHash('sha256').update(raw).digest('hex');
    const grouped = (fp.toUpperCase().match(/.{4}/g) ?? []).join(' ');
    const ok = await run(['report', 'verify', report, '--fingerprint', grouped]);
    expect(ok.code).toBe(0);
    const bad = await run(['report', 'verify', report, '--fingerprint', 'ab'.repeat(32)]);
    expect(bad.code).toBe(14);
  });

  it('changed file: exit 10; deleted: 11; extra: 12', async () => {
    await sign();
    writeFileSync(join(report, 'raport-zmiany.json'), '{"x":2}\n');
    const changed = await verify();
    expect(changed.code).toBe(10);
    expect(changed.out).toMatch(/plik zmieniono po podpisaniu: raport-zmiany\.json/);
    writeFileSync(join(report, 'raport-zmiany.json'), '{"x":1}\n');
    rmSync(join(report, 'raport-zmiany.html'));
    expect((await verify()).code).toBe(11);
    writeFileSync(join(report, 'raport-zmiany.html'), '<p>Raport</p>\n');
    writeFileSync(join(report, 'dodatkowy.txt'), 'x');
    const extra = await verify();
    expect(extra.code).toBe(12);
    expect(extra.out).toMatch(/spoza manifestu: dodatkowy\.txt/);
  });

  it('manifest altered: 13; foreign key: 14; malformed or unsigned: 15', async () => {
    await sign();
    const file = join(report, 'podpis-manifest.json');
    writeFileSync(file, readFileSync(file, 'utf8').replace('sklep-wisla', 'sklep-wislb'));
    expect((await verify()).code).toBe(13);

    rmSync(join(report, 'podpis-manifest.json'));
    rmSync(join(report, 'podpis-manifest.sig'));
    await sign('obcy');
    const foreign = await verify('moj');
    expect(foreign.code).toBe(14);
    expect(foreign.out).toMatch(/inny klucz niż zaufany/);
    expect((await verify('obcy')).code).toBe(0);

    writeFileSync(join(report, 'podpis-manifest.sig'), 'to nie jest podpis');
    expect((await verify('obcy')).code).toBe(15);
    rmSync(join(report, 'podpis-manifest.sig'));
    expect((await verify('obcy')).code).toBe(15);
  });

  it('unsigned folder and nonexistent key file are not "valid"', async () => {
    expect((await verify()).code).toBe(15);
    const missing = await run([
      'report',
      'verify',
      report,
      '--public-key',
      join(keys, 'nie-ma.pub'),
    ]);
    expect(missing.code).toBe(2);
    // a private key given as the public one must not be accepted
    const priv = await run(['report', 'verify', report, '--public-key', join(keys, 'moj')]);
    expect(priv.code).toBe(2);
    expect(priv.out + priv.err).not.toContain('PRIVATE KEY');
  });

  it('a key file inside the report folder is refused (it would travel to the client)', async () => {
    const inside = join(report, 'klucz');
    mkdirSync(report, { recursive: true });
    writeFileSync(inside, readFileSync(join(keys, 'moj')));
    const r = await run(['report', 'sign', report, '--key', inside, '--project', 'p']);
    expect(r.code).toBe(2);
    expect(existsSync(join(report, 'podpis-manifest.json'))).toBe(false);
  });

  it('a broken key file is not echoed', async () => {
    const bad = join(keys, 'zepsuty');
    writeFileSync(bad, '-----BEGIN PRIVATE KEY-----\nTAJNYTAJNYTAJNY\n-----END PRIVATE KEY-----\n');
    const r = await run(['report', 'sign', report, '--key', bad, '--project', 'p']);
    expect(r.code).toBe(2);
    expect(r.out + r.err).not.toContain('TAJNY');
  });

  it('the unsigned `report verify` still accepts a signed folder: signature files are not "extra"', async () => {
    const { runReportCommand } = await import('../src/report-command.js');
    expect(runReportCommand).toBeTypeOf('function');
    await sign();
    // report folders made by `report create` carry manifest.json: emulate with the same API
    const { writeReportFolder } = await import('@stonekeep/connectors');
    const dir = join(work, 'pelny');
    writeReportFolder(dir, [{ path: 'raport.html', content: '<p>x</p>' }], {
      project: 'p',
      caseNumber: null,
      runId: null,
      simulation: false,
    });
    const s = await run(['report', 'sign', dir, '--key', join(keys, 'moj')]);
    expect(s.code).toBe(0);
    const plain = await run(['report', 'verify', dir]);
    expect(plain.code).toBe(0);
    expect((await run(['report', 'verify', dir, '--public-key', join(keys, 'moj.pub')])).code).toBe(
      0,
    );
  });
});

describe('report create --key', () => {
  it('signs a real change report with revisions of base and head, rules and scope', async () => {
    const repo = join(work, 'repo');
    mkdirSync(join(repo, 'migracje'), { recursive: true });
    const git = (...a: string[]) =>
      execFileSync('git', ['-C', repo, ...a], {
        stdio: ['ignore', 'pipe', 'pipe'],
        env: {
          ...process.env,
          GIT_AUTHOR_NAME: 'T',
          GIT_AUTHOR_EMAIL: 't@example.test',
          GIT_COMMITTER_NAME: 'T',
          GIT_COMMITTER_EMAIL: 't@example.test',
        },
      })
        .toString()
        .trim();
    git('init', '-q', '-b', 'main');
    git('config', 'core.autocrlf', 'false');
    writeFileSync(
      join(repo, 'migracje', '001.sql'),
      'CREATE TABLE klienci (\n  id int,\n  email text\n);\n',
    );
    writeFileSync(join(repo, '.gitignore'), 'raport*\n');
    await run(['scan'], {}, repo);
    git('add', '-A');
    git('commit', '-q', '-m', 'start');
    const base = git('rev-parse', 'HEAD');
    writeFileSync(
      join(repo, 'migracje', '002.sql'),
      'ALTER TABLE klienci ADD COLUMN pesel char(11);\n',
    );
    await run(['scan'], {}, repo);
    git('add', '-A');
    git('commit', '-q', '-m', 'pesel');
    const head = git('rev-parse', 'HEAD');

    await keygen();
    const bad = await run(
      [
        'report',
        'create',
        '--client',
        'Gabinet',
        '--base',
        base,
        '-o',
        'raport',
        '--key',
        join(keys, 'brak'),
      ],
      {},
      repo,
    );
    expect(bad.code).toBe(2);
    expect(existsSync(join(repo, 'raport'))).toBe(false); // refused before anything was written

    const made = await run(
      [
        'report',
        'create',
        '--client',
        'Gabinet',
        '--base',
        base,
        '-o',
        'raport',
        '--key',
        join(keys, 'moj'),
      ],
      {},
      repo,
    );
    expect(made.code).toBe(0);
    expect(made.out).toMatch(/Podpisano/);
    const manifest = JSON.parse(
      readFileSync(join(repo, 'raport', 'podpis-manifest.json'), 'utf8'),
    ) as {
      revisions: { base: string; head: string };
      rulesVersion: { source: string; version: number; sha256: string };
      scope: { filesRead: number };
      files: { path: string }[];
    };
    expect(manifest.revisions).toEqual({ base, head });
    expect(manifest.rulesVersion.source).toBe('default');
    expect(manifest.rulesVersion.sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(manifest.scope.filesRead).toBeGreaterThan(0);
    expect(manifest.files.map((f) => f.path)).toContain('manifest.json');
    expect(JSON.stringify(manifest)).not.toContain(repo.replace(/\\/g, '/'));

    const ok = await run(
      ['report', 'verify', 'raport', '--public-key', join(keys, 'moj.pub')],
      {},
      repo,
    );
    expect(ok.code).toBe(0);
    expect(ok.out).toContain(head);
    // the old check still works on the signed folder
    expect((await run(['report', 'verify', 'raport'], {}, repo)).code).toBe(0);
  }, 120_000);
});

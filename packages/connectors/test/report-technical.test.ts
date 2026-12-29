import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir, userInfo } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { VERSION } from '@stonekeep/core';
import { collectReportContext, commitLabel } from '../src/report/context.js';
import { renderTechnicalAppendixHtml } from '../src/report/technical-html.js';
import { REPORT_VERSION, type TechnicalAppendix } from '../src/report/types.js';

const base: TechnicalAppendix = {
  version: REPORT_VERSION,
  kind: 'technical',
  simulation: false,
  project: 'sklep',
  caseNumber: 'RODO/1',
  runId: 'run-1',
  tool: { name: '@stonekeep/core', version: '0.9.0' },
  commit: 'a'.repeat(40),
  dataMap: { version: 1, sha256: 'b'.repeat(64) },
  policy: { version: 1, sha256: 'c'.repeat(64) },
  connectors: [{ name: 'stripe', type: 'stripe', checkedAgainst: 'atrapa API' }],
  resources: [
    { connector: 'stripe', resource: 'customers', state: 'deleted', reason: 'ok', count: 3 },
    { connector: 'stripe', resource: 'cards', state: 'unknown', reason: 'brak', count: null },
    { connector: 'stripe', resource: 'zero', state: 'deleted', reason: 'ok', count: 0 },
  ],
  interim: null,
  changesCompared: true,
  reviewFindings: [{ rule: 'new-field', fieldId: 'User.email', blocking: true }],
  howToVerify: ['stonekeep report verify raport'],
};

describe('renderTechnicalAppendixHtml', () => {
  it('names the server of a database connector on MySQL and MariaDB; its id stays', () => {
    const html = renderTechnicalAppendixHtml({
      ...base,
      connectors: [
        { name: 'postgres', type: 'postgres', server: 'mysql', checkedAgainst: 'prawdziwa baza' },
        { name: 'stripe', type: 'stripe', checkedAgainst: 'atrapa API' },
      ],
    });
    expect(html).toContain('<th scope="col">Serwer</th>');
    expect(html).toContain('<td>MySQL</td>');
    expect(html).toContain('<code>postgres</code>');
    // Without a database of another kind the table is as it was.
    expect(renderTechnicalAppendixHtml(base)).not.toContain('>Serwer<');
  });

  it('is a safe self-contained Polish document', () => {
    const html = renderTechnicalAppendixHtml(base);
    expect(html).toContain('<html lang="pl">');
    expect(html).not.toMatch(/<script|<link|https?:\/\/|src=|@import/i);
    expect(html).toContain('stonekeep report verify');
    expect(html).toContain('Tylko atrapa API');
    expect(html).toContain('--manifest-sha256');
    expect(html).toContain('<th scope="col">');
    expect(html).toContain('<caption>');
    expect(html).not.toContain('SYMULACJA');
  });
  it('marks a simulation', () => {
    expect(renderTechnicalAppendixHtml({ ...base, simulation: true })).toContain('SYMULACJA');
  });
  it('never shows null as zero', () => {
    const html = renderTechnicalAppendixHtml(base);
    expect(html).toContain('nie policzono');
    expect(html).toContain('<td>0</td>');
    expect(html.match(/nie policzono/g)).toHaveLength(1);
  });
  it('handles missing facts', () => {
    const html = renderTechnicalAppendixHtml({
      ...base,
      commit: null,
      runId: null,
      dataMap: null,
      policy: null,
      connectors: [],
      resources: [],
      reviewFindings: [],
      howToVerify: [],
    });
    expect(html).toContain('brak danych');
    expect(html).not.toContain('null');
    expect(html).not.toContain('undefined');
  });
  it('escapes hostile text everywhere', () => {
    const evil = `<img src=x onerror=alert(1)>"'&`;
    const html = renderTechnicalAppendixHtml({
      ...base,
      project: evil,
      caseNumber: evil,
      runId: evil,
      commit: evil,
      tool: { name: evil, version: evil },
      connectors: [{ name: evil, type: evil, checkedAgainst: evil }],
      resources: [{ connector: evil, resource: evil, state: evil, reason: evil, count: 1 }],
      reviewFindings: [{ rule: evil, fieldId: evil, blocking: false }],
      howToVerify: [evil],
    });
    expect(html).not.toContain('<img');
    expect(html).not.toContain('onerror=alert(1)>');
    expect(html).toContain('&lt;img');
  });
});

describe('collectReportContext', () => {
  const dirs: string[] = [];
  const tmp = (): string => {
    const d = realpathSync(mkdtempSync(join(tmpdir(), 'sk-report-')));
    dirs.push(d);
    return d;
  };
  afterAll(() => dirs.forEach((d) => rmSync(d, { recursive: true, force: true })));
  const git = (cwd: string, ...args: string[]): void => {
    execFileSync(
      'git',
      [
        '-c',
        'user.name=t',
        '-c',
        'user.email=t@example.test',
        '-c',
        'commit.gpgsign=false',
        ...args,
      ],
      {
        cwd,
        stdio: 'ignore',
      },
    );
  };
  const sha = (text: string): string => createHash('sha256').update(text).digest('hex');
  const MAP = '{"version":1,"fields":[]}\n';
  const POLICY = '# policy\nversion: 1\nblocking: []\n';

  it('has no repository: commit is null, hashes still work', () => {
    const d = tmp();
    writeFileSync(join(d, 'stonekeep-datamap.json'), MAP);
    writeFileSync(join(d, 'stonekeep.policy.yaml'), POLICY);
    const c = collectReportContext(d);
    expect(c.commit).toBeNull();
    expect(c.dirty).toBe(false);
    expect(commitLabel(c)).toBeNull();
    expect(c.dataMap).toEqual({ version: 1, sha256: sha(MAP) });
    expect(c.policy).toEqual({ version: 1, sha256: sha(POLICY) });
    expect(c.tool.version).toBe(VERSION);
  });

  it('hashes bytes as stored and returns null for missing or unreadable files', () => {
    const d = tmp();
    expect(collectReportContext(d).dataMap).toBeNull();
    writeFileSync(join(d, 'stonekeep-datamap.json'), 'not json');
    expect(collectReportContext(d).dataMap).toBeNull();
    writeFileSync(join(d, 'stonekeep-datamap.json'), '{"version":1}\r\n');
    expect(collectReportContext(d).dataMap?.sha256).toBe(sha('{"version":1}\r\n'));
  });

  it('reads a commit, and marks a dirty tree', () => {
    const d = tmp();
    git(d, 'init', '-q');
    writeFileSync(join(d, 'stonekeep-datamap.json'), MAP);
    git(d, 'add', '.');
    git(d, 'commit', '-q', '-m', 'x');
    const clean = collectReportContext(d);
    expect(clean.commit).toMatch(/^[0-9a-f]{40}$/);
    expect(clean.dirty).toBe(false);
    // an earlier report of ours in the project is no change of it, and anything beside it is one
    mkdirSync(join(d, 'raport'));
    writeFileSync(join(d, 'raport', 'raport-wydania.html'), 'x');
    writeFileSync(join(d, 'raport', 'manifest.json'), '{}');
    expect(collectReportContext(d).dirty).toBe(false);
    writeFileSync(join(d, 'raport', '002.sql'), 'x');
    expect(collectReportContext(d).dirty).toBe(true);
    rmSync(join(d, 'raport', '002.sql'));
    writeFileSync(join(d, 'untracked.txt'), 'x');
    const dirty = collectReportContext(d);
    expect(dirty.dirty).toBe(true);
    expect(commitLabel(dirty)).toContain('niezatwierdzone');
  });

  it('a repository without commits has no commit', () => {
    const d = tmp();
    git(d, 'init', '-q');
    expect(collectReportContext(d).commit).toBeNull();
  });

  it('works in a subdirectory project and honours the configured map path', () => {
    const d = tmp();
    git(d, 'init', '-q');
    const sub = join(d, 'apps', 'shop');
    mkdirSync(sub, { recursive: true });
    writeFileSync(join(sub, 'stonekeep.config.json'), '{"datamap":"maps/m.json"}');
    mkdirSync(join(sub, 'maps'));
    writeFileSync(join(sub, 'maps', 'm.json'), MAP);
    git(d, 'add', '.');
    git(d, 'commit', '-q', '-m', 'x');
    const c = collectReportContext(sub);
    expect(c.commit).toMatch(/^[0-9a-f]{40}$/);
    expect(c.dataMap?.sha256).toBe(sha(MAP));
  });

  it('ignores a map path that leaves the project', () => {
    const d = tmp();
    const sub = join(d, 'p');
    mkdirSync(sub);
    writeFileSync(join(d, 'outside.json'), MAP);
    writeFileSync(join(sub, 'stonekeep.config.json'), '{"datamap":"../outside.json"}');
    expect(collectReportContext(sub).dataMap).toBeNull();
  });

  it('survives hostile directory and file names, and a missing directory', () => {
    const d = tmp();
    const hostile = join(d, "a b';$(x)&-n");
    mkdirSync(hostile);
    git(hostile, 'init', '-q');
    writeFileSync(join(hostile, '--help'), 'x');
    expect(() => collectReportContext(hostile)).not.toThrow();
    expect(collectReportContext(join(d, 'missing')).commit).toBeNull();
  });

  it('puts no absolute path, user name or file content in the result', () => {
    const d = tmp();
    git(d, 'init', '-q');
    writeFileSync(join(d, 'stonekeep-datamap.json'), MAP);
    writeFileSync(join(d, 'stonekeep.policy.yaml'), POLICY);
    git(d, 'add', '.');
    git(d, 'commit', '-q', '-m', 'x');
    const json = JSON.stringify(collectReportContext(d));
    const html = renderTechnicalAppendixHtml({
      ...base,
      ...collectReportContext(d),
      commit: commitLabel(collectReportContext(d)),
    });
    for (const out of [json, html]) {
      expect(out).not.toContain(d);
      expect(out).not.toContain(d.replace(/\\/g, '/'));
      expect(out).not.toContain(userInfo().username);
      expect(out).not.toContain('"fields"');
      expect(out).not.toMatch(/https?:\/\//);
    }
  });
});

describe('technical appendix wording', () => {
  it('says exactly what each connector declared', () => {
    const html = renderTechnicalAppendixHtml({
      ...base,
      connectors: [
        { name: 'a', type: 'stripe', checkedAgainst: 'atrapa API' },
        { name: 'b', type: 'postgres', checkedAgainst: 'brak deklaracji' },
      ],
    });
    expect(html).toContain('Nie zadeklarowano, z czym sprawdzono.');
    expect(html.match(/Tylko atrapa API: nie dowodzi/g)).toHaveLength(1);
  });
  it('repeats the simulation mark on every printed page and separates "not compared"', () => {
    const sim = renderTechnicalAppendixHtml({ ...base, simulation: true, reviewFindings: [] });
    expect(sim).toContain('@top-right{content:"SYMULACJA');
    expect(sim).toContain('Porównano z poprzednią wersją: przegląd niczego nie zgłosił.');
    const notCompared = { ...base, changesCompared: false, reviewFindings: [] };
    const html = renderTechnicalAppendixHtml(notCompared);
    expect(html).toContain('Nie porównano z poprzednią wersją');
    expect(html).not.toContain('niczego nie zgłosił');
    expect(renderTechnicalAppendixHtml(base)).not.toContain('@top-right');
  });
});

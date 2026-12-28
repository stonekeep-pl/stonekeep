// What GitHub and npm show first: true, the same in both places, and nothing that is no longer sold.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { main } from '../src/index.js';

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const read = (path: string): string =>
  readFileSync(join(ROOT, path), 'utf8').replace(/\r\n/g, '\n');
const PACKAGES = ['cli', 'core', 'connectors', 'ai', 'mcp', 'react'];
const README = read('README.md');
const NPM = read('packages/cli/README.md');

/** From the question to the links in Polish, with the links as npm needs them. */
const opening = (text: string): string =>
  text
    .slice(text.indexOf('**Somebody asks'), text.indexOf('In Polish:'))
    .replaceAll('https://github.com/stonekeep-pl/stonekeep/blob/main/', '')
    .trim();

describe('the first screen', () => {
  it('shows what the program really prints', async () => {
    let said = '';
    const code = await main(['scan', 'fixtures/sql-migrations', '--dry-run', '--lang', 'en'], {
      stdout: (t) => (said += t),
      stderr: (t) => (said += t),
      env: {},
      cwd: ROOT,
    });
    expect(code).toBe(0);
    const shown = /```text\n([\s\S]*?)```/.exec(README)?.[1] ?? '';
    expect(shown.split('\n').length).toBeGreaterThan(8);
    expect(said.startsWith(shown), `${shown}\n--- and it printed ---\n${said}`).toBe(true);
  });

  it('is the same on GitHub and on npm', () => {
    expect(opening(README).length).toBeGreaterThan(800);
    expect(opening(NPM)).toBe(opening(README));
  });

  it('warns about 0.9.0 before the first command that can delete', () => {
    for (const text of [README, NPM]) {
      const warning = text.indexOf('0.9.0 and earlier: do not run `stonekeep delete --apply`');
      const table = text.indexOf('| `stonekeep delete');
      expect(warning).toBeGreaterThan(0);
      expect(table).toBeGreaterThan(warning);
    }
  });
});

describe('what stands on GitHub and npm', () => {
  const texts = [
    ['README.md', README],
    ...PACKAGES.map((p) => [`packages/${p}/README.md`, read(`packages/${p}/README.md`)]),
  ] as [string, string][];

  it.each(texts)('%s names no plan that is no longer sold, and leads to the site', (_, text) => {
    expect(text).not.toMatch(/Zespół|Software house/i);
    expect(text).toContain('https://stonekeep.pl/');
  });

  it.each(texts.slice(1))('%s has no link that works only in the repository', (_, text) => {
    const links = [...text.matchAll(/\]\(([^)]+)\)/g)].map((m) => m[1] ?? '');
    expect(links.filter((l) => !l.startsWith('https://'))).toEqual([]);
  });

  it('names the services that delete as the table of services does', () => {
    const table =
      /^\| Usługa .*\n\| -.*\n((?:\|.*\n)+)/m.exec(read('packages/docs/integracje.md'))?.[1] ?? '';
    // service, what it finds, what it exports, what it deletes
    const rows = [...table.matchAll(/^\| (.+?) +\| (.+?) +\| (.+?) +\| (.+?) +\|/gm)];
    const deletes = rows.filter((r) => r[4] !== 'Nic').map((r) => r[1] ?? '');
    const findsOnly = rows.filter((r) => r[4] === 'Nic' && r[2] !== 'Nic');
    expect(deletes.length).toBeGreaterThan(3);
    for (const text of [README, read('packages/connectors/README.md')]) {
      const sentence = /Stripe, Auth0[\s\S]*?: finds/.exec(text)?.[0] ?? '';
      expect(deletes.filter((name) => !sentence.includes(name))).toEqual([]);
      expect(sentence.split(/, | and |,\n/).length).toBe(deletes.length);
      expect(text).toContain(`${findsOnly.length} more`);
    }
  });
});

describe('the pages of the packages', () => {
  const manifests = PACKAGES.map(
    (p) =>
      JSON.parse(read(`packages/${p}/package.json`)) as {
        name: string;
        description: string;
        keywords: string[];
        homepage: string;
        mcpName?: string;
      },
  );

  it.each(manifests.map((m) => [m.name, m] as const))('%s says what it does', (_, m) => {
    expect(m.description.length).toBeLessThanOrEqual(160);
    expect(m.description).not.toMatch(/complian|guarant|zgodno/i);
    expect(m.homepage).toBe('https://stonekeep.pl/');
    expect(m.keywords).toEqual([...new Set(m.keywords)]);
    expect(m.keywords.filter((k) => !/^[a-z0-9]+(-[a-z0-9]+)*$/.test(k))).toEqual([]);
    // no promise of compliance, and nobody looks for a tool by country
    expect(m.keywords).not.toContain('compliance');
    expect(m.keywords).not.toContain('poland');
    expect(m.keywords).toContain('gdpr');
  });

  it('the MCP server carries the name that the registry of MCP servers checks', () => {
    expect(
      manifests.filter((m) => m.mcpName !== undefined).map((m) => [m.name, m.mcpName]),
    ).toEqual([['@stonekeep/mcp', 'io.github.stonekeep-pl/stonekeep']]);
  });
});

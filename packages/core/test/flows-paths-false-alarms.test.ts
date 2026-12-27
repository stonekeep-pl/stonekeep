/**
 * What the report said and should not have: the domain of an address, a number under stars, code that never
 * runs, a function that nothing calls, a service of the company itself. And what it must keep saying beside
 * each of them.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { analysePaths, renderPaths, renderPathsForClient, resolveConfig } from '../src/index.js';

let root: string;
beforeEach(() => (root = mkdtempSync(join(tmpdir(), 'stonekeep-false-'))));
afterEach(() => rmSync(root, { recursive: true, force: true }));

async function read(files: Record<string, string>) {
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, name)), { recursive: true });
    writeFileSync(join(root, name), text);
  }
  const { ruleSet } = resolveConfig(root, {});
  const r = await analysePaths({ root, config: {}, map: { version: 1, fields: [] }, ruleSet });
  expect(r.coverage.unread).toEqual([]);
  const way = (f: (typeof r.findings)[number]): string =>
    `${f.sink.location.line}: ${f.source.field} -> ${f.sink.recipient.name}${f.transformations.map((t) => ` [${t.kind}]`).join('')}`;
  const lines = (list: typeof r.findings): string[] =>
    list
      .flatMap((f) =>
        [f.sink.location, ...f.alsoAt].map((at) =>
          way({ ...f, sink: { ...f.sink, location: at } }),
        ),
      )
      .sort((a, b) => parseInt(a, 10) - parseInt(b, 10) || a.localeCompare(b));
  return { report: r, ways: lines(r.findings), apart: lines(r.uncalled ?? []) };
}

const TS = (body: string): string =>
  `interface Klient { email: string; telefon: string; pesel: string; imie: string }\nexport function f(k: Klient) {\n${body}\n}\n`;
const PHP = (body: string): string =>
  `<?php\nfunction f() {\n  $e = $_POST['email'];\n  $t = $_POST['telefon'];\n${body}\n}\n`;


describe('a service of the company itself', () => {
  it('at an address inside is an own system and no other company', async () => {
    const { report } = await read({
      'a.ts':
        TS(`  void fetch('http://127.0.0.1:9200/klienci', { method: 'POST', body: JSON.stringify({ email: k.email }) });
  void fetch('http://localhost:3001/licz', { method: 'POST', body: k.telefon });
  void fetch('https://api.crm-przyklad.pl/kontakty', { method: 'POST', body: k.imie });`),
    });
    expect(
      report.findings.map(
        (f) => `${f.source.field} ${f.sink.recipient.name} ${f.sink.recipient.kind}`,
      ),
    ).toEqual([
      'email 127.0.0.1 own_service',
      'telefon localhost own_service',
      'imie api.crm-przyklad.pl external_service',
    ]);
    expect(renderPaths(report)).toContain('własny system pod adresem wewnętrznym `127.0.0.1`');
  });
});

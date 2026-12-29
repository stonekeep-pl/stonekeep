import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { collectSchemaFields, loadConfig, scan } from '../src/index.js';
// @ts-expect-error the eval helper is plain ESM without types (JSDoc only)
import * as formatsModule from '../eval/formats.mjs';

type Format = 'sql' | 'prisma' | 'typeorm' | 'json-schema' | 'openapi';
interface Case {
  entity: string;
  field: string;
  type: 'string' | 'number' | 'boolean' | 'date' | 'json';
}
interface Rendered {
  file: string;
  text: string;
}
interface Formats {
  FORMATS: readonly Format[];
  LITERALS: readonly string[];
  renderProject: (cases: readonly Case[], format: Format) => Rendered[];
  expectedId: (c: Case, format: Format) => string;
  parsedIds: (fields: readonly { entity: string; field: string }[]) => string[];
}
const { FORMATS, LITERALS, renderProject, expectedId, parsedIds } = formatsModule as Formats;

/** Element at `i`; fails the test instead of returning undefined. */
function at<T>(list: readonly T[], i: number): T {
  const item = i < 0 ? list[list.length + i] : list[i];
  if (item === undefined) throw new Error(`No element at ${i}`);
  return item;
}

// Synthetic cases: Polish letters, mixed case, snake_case, a name with a space.
const CASES: Case[] = [
  { entity: 'Klient', field: 'imię', type: 'string' },
  { entity: 'Klient', field: 'nazwisko', type: 'string' },
  { entity: 'Klient', field: 'dataUrodzenia', type: 'date' },
  { entity: 'Klient', field: 'nr_telefonu', type: 'string' },
  { entity: 'Klient', field: 'zgodaMarketingowa', type: 'boolean' },
  { entity: 'Klient', field: 'ulubiony kolor', type: 'string' },
  { entity: 'UserProfile', field: 'emailAddress', type: 'string' },
  { entity: 'UserProfile', field: 'PESEL', type: 'string' },
  { entity: 'UserProfile', field: 'liczbaLogowań', type: 'number' },
  { entity: 'UserProfile', field: 'ustawienia', type: 'json' },
  { entity: 'Zamówienie', field: 'adresDostawy', type: 'string' },
  { entity: 'Zamówienie', field: 'kwotaBrutto', type: 'number' },
  { entity: 'Zamówienie', field: 'łączna_wartość', type: 'number' },
  { entity: 'Zamówienie', field: 'Źródło', type: 'string' },
  { entity: 'Zamówienie', field: 'notatki', type: 'json' },
];

const dirs: string[] = [];
afterAll(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

function write(files: readonly Rendered[]): string {
  const root = mkdtempSync(join(tmpdir(), 'stonekeep-eval-formats-'));
  dirs.push(root);
  for (const f of files) {
    const abs = join(root, f.file);
    mkdirSync(dirname(abs), { recursive: true });
    writeFileSync(abs, f.text, 'utf8');
  }
  return root;
}

const lostIds = (cases: readonly Case[], format: Format, root: string): string[] => {
  const parsed = new Set(parsedIds(collectSchemaFields(loadConfig(root)).fields));
  return cases.map((c) => expectedId(c, format)).filter((id) => !parsed.has(id));
};

describe('eval formats: every field is parsed under its expected id', () => {
  it.each(FORMATS)('%s', (format) => {
    const root = write(renderProject(CASES, format));
    const collected = collectSchemaFields(loadConfig(root));
    expect(collected.incomplete).toEqual([]);
    expect(lostIds(CASES, format, root)).toEqual([]);
  });

  it('keeps original names where the ecosystem allows it, and maps them where it does not', () => {
    expect(expectedId(at(CASES, 0), 'sql')).toBe('Klient.imię');
    expect(expectedId(at(CASES, 0), 'prisma')).toBe('Klient.imie');
    expect(expectedId(at(CASES, 10), 'typeorm')).toBe('Zamowienie.adresDostawy');
    const prisma = at(renderProject(CASES, 'prisma'), 0).text;
    expect(prisma).toContain('@map("imię")');
    expect(at(renderProject(CASES, 'typeorm'), 0).text).toContain("name: 'imię'");
  });

  it('sets no JSON Schema format hints', () => {
    for (const format of ['json-schema', 'openapi'] as const)
      for (const f of renderProject(CASES, format)) expect(f.text).not.toMatch(/format/i);
  });

  it('refuses cases whose ids would collide', () => {
    const clash: Case[] = [
      { entity: 'A', field: 'imię', type: 'string' },
      { entity: 'A', field: 'imie', type: 'string' },
    ];
    expect(() => renderProject(clash, 'prisma')).toThrow(/collide/);
    expect(() => renderProject(clash, 'sql')).not.toThrow();
  });
});

describe('eval formats: parse loss is detectable', () => {
  // Break the file that holds the last entity; the others must stay readable.
  const breakers: Record<Format, (text: string) => string> = {
    sql: (t) => t.replace(/\);\s*$/m, ''), // drop the closing bracket of the first table
    prisma: (t) => t.slice(0, t.lastIndexOf('}')),
    typeorm: (t) => t.slice(0, t.lastIndexOf('}')),
    'json-schema': (t) => t.slice(0, Math.floor(t.length / 2)),
    openapi: (t) => t.replace('    "Zamówienie":', '  - [ "Zamówienie": {'),
  };
  it.each(FORMATS)('%s', (format) => {
    const files = renderProject(CASES, format);
    const last = at(files, -1);
    const broken = [...files.slice(0, -1), { ...last, text: breakers[format](last.text) }];
    const root = write(broken);
    const lost = lostIds(CASES, format, root);
    expect(lost.length).toBeGreaterThan(0);
    // a lost field is not a classification result: it is absent from the parsed ids as well
    const classified = scan(loadConfig(root)).fields.map((f) => f.id);
    for (const id of lost) expect(classified).not.toContain(id);
  });

  it('tells a parsed but unclassified field from a lost one', () => {
    const cases: Case[] = [{ entity: 'Klient', field: 'ulubiony kolor', type: 'string' }];
    const root = write(renderProject(cases, 'sql'));
    expect(lostIds(cases, 'sql', root)).toEqual([]);
    expect(scan(loadConfig(root)).fields.map((f) => f.id)).not.toContain('Klient.ulubiony kolor');
  });
});

describe('eval formats: SQL literals never reach any output', () => {
  const everything = (root: string): string => {
    const result = scan(loadConfig(root));
    const collected = collectSchemaFields(loadConfig(root));
    return JSON.stringify([result, collected]);
  };

  it('holds the literals in the INSERT and in a comment', () => {
    const sql = at(renderProject(CASES, 'sql'), 0).text;
    for (const literal of LITERALS) expect(sql).toContain(literal);
    expect(sql).toMatch(/INSERT INTO/);
    expect(sql).toMatch(/-- seed note: /);
  });

  it('does not leak them from a well-formed file', () => {
    const out = everything(write(renderProject(CASES, 'sql')));
    for (const literal of LITERALS) expect(out).not.toContain(literal);
  });

  it('does not leak them from malformed SQL', () => {
    const text = at(renderProject(CASES, 'sql'), 0).text;
    const variants = [
      // unbalanced bracket in a CREATE TABLE
      text.replace(/\);\n\nCREATE/, '\n\nCREATE'),
      // unterminated string literal after the INSERT
      text.replace(/\);\n-- seed/, `);\nINSERT INTO t VALUES ('${at(LITERALS, 0)}\n-- seed`),
      // truncated in the middle of the INSERT
      text.slice(0, text.indexOf('VALUES') + 20),
      // statement garbage that holds a literal
      `CREATE TABLE ( ${at(LITERALS, 1)} ((;\nALTER TABLE ${at(LITERALS, 2)} ADD`,
    ];
    for (const text of variants) {
      const root = write([{ file: 'db/broken.sql', text }]);
      const out = everything(root);
      for (const literal of LITERALS) expect(out).not.toContain(literal);
    }
  });
});

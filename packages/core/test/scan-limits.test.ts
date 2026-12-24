/** A scan of somebody else's project ends, with what it did not read by name. */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { check, createDataMap, loadConfig, scan } from '../src/index.js';
import { keysTo, followOrders, listsOfThings, shapeOf } from '../src/roles.js';
import type { SchemaField } from '../src/types.js';

const temps: string[] = [];
afterAll(() => temps.forEach((t) => rmSync(t, { recursive: true, force: true })));
function project(files: Record<string, string>): string {
  const dir = mkdtempSync(join(tmpdir(), 'stonekeep-limit-'));
  temps.push(dir);
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, name)), { recursive: true });
    writeFileSync(join(dir, name), text);
  }
  return dir;
}
const table = (name: string): string => `CREATE TABLE ${name} (id int PRIMARY KEY, email text);\n`;

describe('the limit for all schemas together', () => {
  const files = { 'a.sql': table('a'), 'b.sql': table('b'), 'c.sql': table('c') };

  it('reads up to it, names the rest and says that the result is not whole', () => {
    const config = loadConfig(project(files));
    const r = scan(config, { bytes: 2 * table('a').length });
    expect(r.fields.map((f) => f.id)).toEqual(['a.email', 'b.email']);
    expect(r.incomplete).toEqual([
      expect.stringMatching(
        /^Skipped c\.sql: the schemas of this project have more than .*"exclude"/,
      ),
    ]);
    expect(r.nothingRead).toBeUndefined();
    const whole = scan(config);
    expect(whole.incomplete).toEqual([]);
    const map = createDataMap(whole.fields, config);
    expect(check(config, map, { limits: { bytes: 100 } }).ok).toBe(false);
    expect(check(config, map, { limits: { bytes: 100 }, allowIncomplete: true }).ok).toBe(true);
  });

  it('does not count data in JSON and YAML, which is no schema', () => {
    const data = { 'a.json': JSON.stringify({ rows: 'x'.repeat(5000) }), 'b.sql': table('b') };
    const r = scan(loadConfig(project(data)), { bytes: 100 });
    expect(r.incomplete).toEqual([]);
    expect(r.fields.map((f) => f.id)).toEqual(['b.email']);
  });

  it('counts the files after the first hundred', () => {
    const many = Object.fromEntries(
      [...Array(130).keys()].map((i) => [`${i}.sql`, table(`t${i}`)]),
    );
    const r = scan(loadConfig(project(many)), { bytes: 10 });
    expect(r.incomplete).toHaveLength(101);
    expect(r.incomplete.at(-1)).toMatch(/^Skipped 30 more files: /);
  });
});

describe('the limit of time', () => {
  it('stops in the middle of a file and names that place and the files behind it', () => {
    const big = [...Array(20_000).keys()].map((i) => table('t' + String(i))).join('');
    const r = scan(loadConfig(project({ '1.sql': big, '2.sql': table('z') })), { ms: 60_000 });
    expect(r.incomplete).toEqual([]);
    const config = loadConfig(project({ '1.sql': big, '2.sql': table('z') }));
    const late = (): unknown => scan(config, { ms: 1 });
    // depending on the computer the time is up while reading, or while judging what was read
    let incomplete: string[] = [];
    try {
      incomplete = (late() as { incomplete: string[] }).incomplete;
    } catch (error) {
      expect(String(error)).toContain('została przerwana i nie ma wyniku');
      return;
    }
    expect(incomplete.join('\n')).toContain('the time for reading was up');
  });

  it('names a name that nobody wrote by hand', () => {
    const long = 'a'.repeat(5000);
    const r = scan(loadConfig(project({ 'a.sql': `CREATE TABLE a (email text, ${long} text);` })));
    expect(r.fields.map((f) => f.id)).toEqual(['a.email']);
    expect(r.incomplete).toEqual([
      expect.stringMatching(/^A name of 5000 characters in a\.sql near line 1/),
    ]);
  });
});

/** The comparison of every key with every table, as it was. The quick way has to give the same. */
describe('keys and the tables they lead to', () => {
  const field = (entity: string, name: string, references?: string): SchemaField => ({
    entity,
    field: name,
    rawType: 'integer',
    ...(references !== undefined ? { references } : {}),
    source: 'sql',
    location: { file: 'a.sql', line: 1 },
  });

  it.each([
    ['stawka_vat_id', 'stawki_vat', true],
    ['kategoria_id', 'kategorie', true],
    ['id_kategorii', 'kategorie', true],
    ['glowna_kategoria_id', 'kategorie', true],
    ['kat_id', 'kategorie', false],
    ['kategoria_id', 'kat', false],
    ['produkt_id', 'produktyyy', true],
    ['produkt_id', 'produktyyyy', false],
    ['vat_id', 'stawki_vat', false],
    ['klucz_id', 'klienci', false],
  ])('%s leads to %s: %s', (key, entity, leads) => {
    expect(keysTo(['inne', entity])(field('t', key))).toBe(leads);
  });

  it('follows orders two keys away, and lists goods that refer to each other', () => {
    const shapes = [
      shapeOf('pozycje', [field('pozycje', 'zamowienie_id'), field('pozycje', 'towar_id')], false),
      shapeOf('zamowienia', [field('zamowienia', 'klient_id')], true),
      shapeOf('zwroty', [field('zwroty', 'x', 'pozycje')], false),
      shapeOf('towary', [field('towary', 'kategoria_id')], false),
      shapeOf('kategorie', [], false),
    ];
    followOrders(shapes);
    expect(shapes.map((s) => s.about)).toEqual([true, true, true, false, false]);
    const things = listsOfThings(shapes.map((shape) => ({ shape, open: [field('x', 'nazwa')] })));
    expect([...things].map((s) => s.name.join())).toEqual(['towary', 'kategorie']);
  });

  it('does it for twenty thousand tables in seconds', () => {
    const names = [...Array(20_000).keys()].map((i) => `tabela_${i.toString(36)}x`);
    const leads = keysTo(names);
    const started = Date.now();
    for (const name of names) for (const n of [1, 2, 3]) leads(field('t', `${name}${n}_id`));
    expect(Date.now() - started).toBeLessThan(10_000);
  });
});

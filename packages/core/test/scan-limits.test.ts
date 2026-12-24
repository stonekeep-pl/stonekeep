/** A scan of somebody else's project ends, with what it did not read by name. */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { check, collectSchemaFields, createDataMap, loadConfig, scan } from '../src/index.js';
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
    // depending on the computer the time is up while reading, or while judging what was read
    let incomplete: string[] = [];
    try {
      incomplete = scan(config, { ms: 1 }).incomplete;
    } catch (error) {
      expect(String(error)).toContain('została przerwana i nie ma wyniku');
      return;
    }
    expect(incomplete.join('\n')).toMatch(/the time for (?:reading|judging) was up/);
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

describe('the limit for the columns that are judged', () => {
  const FILES = {
    '1_klienci.sql': 'CREATE TABLE klienci (id int PRIMARY KEY, email text, uwagi text);\n',
    '2_towary.sql':
      'CREATE TABLE produkty (id int PRIMARY KEY, nazwa varchar(50), cena numeric, kategoria_id int, ilosc int);\n',
    '3_spis.sql': 'CREATE TABLE spis (id int PRIMARY KEY, nazwa text, kod text);\n',
    '4_zamowienia.sql':
      'CREATE TABLE zamowienia (id int PRIMARY KEY, klient_id int, adres text, suma numeric);\n' +
      'CREATE TABLE pozycje (id int PRIMARY KEY, zamowienie_id int, produkt_id int, nazwa text, sztuk int);\n',
    // the one column that says whom the table of the third file is about
    '5_zmiana.sql': 'ALTER TABLE spis ADD COLUMN pesel char(11), ADD COLUMN opis text;\n',
    '6_wizyty.sql':
      'CREATE TABLE wizyty (id int PRIMARY KEY, klient_id int, wywiad text, data date);\n',
    // only keys: a table that says which goods are in which category
    '7_powiazania.sql': 'CREATE TABLE produkty_kategorie (produkt_id int, kategoria_id int);\n',
  };
  const config = loadConfig(project(FILES));
  const whole = scan(config);

  it('judges whole tables, names the files of the others and is incomplete', () => {
    const r = scan(config, { fields: 8 });
    expect(r.fields.map((f) => f.id)).toContain('klienci.email');
    expect(r.incomplete).toEqual([
      expect.stringMatching(/^Not judged 3_spis\.sql: the project has more than 8 columns/),
      expect.stringMatching(/^Not judged 4_zamowienia\.sql: /),
      expect.stringMatching(/^Not judged 5_zmiana\.sql: /),
      expect.stringMatching(/^Not judged 6_wizyty\.sql: /),
      expect.stringMatching(/^Not judged 7_powiazania\.sql: /),
    ]);
    const map = createDataMap(whole.fields, config);
    const checked = check(config, map, { limits: { fields: 8 } });
    expect(checked.ok).toBe(false);
    expect(checked.stale).toEqual([]);
    expect(check(config, map, { limits: { fields: 8 }, allowIncomplete: true }).ok).toBe(true);
  });

  /** Where a field stands in a result, as `table.column`. */
  const placesOf = (r: typeof whole): Map<string, string> =>
    new Map([
      ...r.passedOver.flatMap((p) => p.columns.map((c) => [`${p.table}.${c}`, p.as] as const)),
      ...r.notAssessed.flatMap((t) => t.columns.map((c) => [`${t.table}.${c}`, 'open'] as const)),
      ...r.toCheck.map((f) => [f.id, 'open'] as const),
      ...r.fields.map((f) => [f.id, 'found'] as const),
    ]);

  it('never shows a field as harmless that the whole judgement finds or asks about', () => {
    const real = placesOf(whole);
    expect(new Set(real.values())).toEqual(
      new Set(['keys', 'order', 'things', 'record', 'open', 'found']),
    );
    const fileOf = new Map(
      collectSchemaFields(config).fields.map((f) => [`${f.entity}.${f.field}`, f.location.file]),
    );
    for (let most = 3; most < whole.schemaFieldCount; most++) {
      const part = scan(config, { fields: most });
      const places = placesOf(part);
      const named = part.incomplete.join('\n');
      for (const [id, place] of real) {
        const now = places.get(id);
        const at = `${id} with ${most}`;
        if (now === undefined) expect(named, at).toContain(`Not judged ${fileOf.get(id)}: `);
        else if (place === 'open' || place === 'found')
          expect(['open', 'found'], at).toContain(now);
      }
      // a list of goods is told by what refers to it, so a part of the tables cannot tell it
      expect([...places.values()]).not.toContain('things');
      // what people settled stays known, so that the map does not forget it
      expect(part.identities).toEqual(whole.identities);
      expect(part.settled).toEqual(whole.settled);
    }
  });

  it('a table that is larger than the limit ends without a result, not with an empty one', () => {
    expect(() => scan(config, { fields: 1 })).toThrow(/nie ma wyniku/);
  });

  it('a table of sixty thousand columns is judged in seconds', () => {
    const columns = [...Array(60_000).keys()].map((i) => `kol_${i.toString(36)} text`).join(', ');
    const wide = loadConfig(project({ 'a.sql': `CREATE TABLE szeroka (id int, ${columns});\n` }));
    const started = Date.now();
    expect(scan(wide).incomplete).toEqual([]);
    expect(Date.now() - started).toBeLessThan(25_000);
  });
});

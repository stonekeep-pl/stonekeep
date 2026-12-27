/**
 * A megabyte inside one column definition: a long comment, a long run of blanks. The type of a column
 * was cut with a pattern that tried every blank of a run as a start; this file took minutes.
 */
import { describe, expect, it } from 'vitest';
import { parseSql } from '../src/parsers/sql.js';

const MEGA = 1_000_000;
const timed = (content: string): ReturnType<typeof parseSql> => {
  const start = Date.now();
  const fields = parseSql([{ path: 'schema.sql', content }]);
  expect(Date.now() - start).toBeLessThan(10_000);
  return fields;
};
const ids = (fields: ReturnType<typeof parseSql>): string[] =>
  fields.map((f) => `${f.entity}.${f.field} ${f.rawType ?? ''}`);

describe('a megabyte in one column definition is read in bounded time', () => {
  it('a comment of a megabyte', () => {
    const got = timed(
      `CREATE TABLE klienci (\n  id INT PRIMARY KEY,\n  pesel VARCHAR(11) NOT NULL COMMENT '${'PESEL '.repeat(MEGA / 6)}',\n  email VARCHAR(180)\n);\n`,
    );
    expect(ids(got)).toEqual([
      'klienci.id INT',
      'klienci.pesel VARCHAR(11)',
      'klienci.email VARCHAR(180)',
    ]);
  });

  it('a megabyte of blanks before the word that ends the type, and before nothing', () => {
    const blanks = ' '.repeat(MEGA);
    const got = timed(
      `CREATE TABLE klienci (\n  pesel VARCHAR(11)${blanks}NOT NULL,\n  uwagi TEXT${blanks},\n  nip CHAR(10)${blanks}zwykle${blanks}slowo${blanks}DEFAULT ''\n);\n`,
    );
    expect(got.map((f) => f.field)).toEqual(['pesel', 'uwagi', 'nip']);
    expect(got[0]?.rawType).toBe('VARCHAR(11)');
    expect(got[1]?.rawType).toBe('TEXT');
  });

  it('a megabyte of tabs and line breaks between many words that end nothing', () => {
    const got = timed(
      `CREATE TABLE klienci (\n  opis double${'\t\n precision'.repeat(MEGA / 20)} NOT NULL\n);\n`,
    );
    expect(got.map((f) => f.field)).toEqual(['opis']);
  });
});

describe('the cut of the type is where it was', () => {
  it.each([
    ['VARCHAR(11) NOT NULL', 'VARCHAR(11)'],
    ["varchar(11)\n   default 'x'", 'varchar(11)'],
    ['double precision', 'double precision'],
    ['timestamp with time zone NOT NULL', 'timestamp with time zone'],
    ['INT UNSIGNED AUTO_INCREMENT', 'INT UNSIGNED'],
    ['character varying(20) COLLATE "pl_PL"', 'character varying(20)'],
    ['numeric(10,2)  check (x > 0)', 'numeric(10,2)'],
    ['text\tREFERENCES inne(id)', 'text'],
    ['notatka_typ', 'notatka_typ'],
    ['int  nullable_typ', 'int  nullable_typ'],
  ])('%s', (written, type) => {
    const [field] = parseSql([
      { path: 'a.sql', content: `CREATE TABLE t (\n  kolumna ${written}\n);\n` },
    ]);
    expect(field?.rawType).toBe(type);
  });
});

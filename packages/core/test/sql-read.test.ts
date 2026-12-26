import { describe, expect, it } from 'vitest';
import { readSql, SQL_HOLE } from '../src/flows/paths/sql-read.js';

const cols = (sql: string) =>
  readSql(sql)?.columns.map(
    (c) => `${c.as}<-${c.from.map((f) => (f.table ? `${f.table}.` : '') + f.column).join('+')}`,
  );
const tables = (sql: string) => readSql(sql)?.tables.map((t) => `${t.name}:${t.alias}`);

describe('readSql', () => {
  it('reads columns and the table of a plain SELECT', () => {
    const sql = 'SELECT imie, telefon, adres FROM klienci WHERE id = $1';
    expect(cols(sql)).toEqual(['imie<-imie', 'telefon<-telefon', 'adres<-adres']);
    expect(tables(sql)).toEqual(['klienci:klienci']);
  });

  it('reads aliases of columns and tables, and joins', () => {
    const sql = `SELECT k.telefon AS tel, k.adres, z.kwota suma
                   FROM zamowienia z JOIN klienci AS k ON k.id = z.klient_id
                  WHERE z.id = ${SQL_HOLE} ORDER BY z.id DESC LIMIT 1`;
    expect(cols(sql)).toEqual(['tel<-k.telefon', 'adres<-k.adres', 'suma<-z.kwota']);
    expect(tables(sql)).toEqual(['zamowienia:z', 'klienci:k']);
  });

  it('reads * and k.*', () => {
    expect(readSql('select * from klienci')).toEqual({
      tables: [{ name: 'klienci', alias: 'klienci' }],
      columns: [],
      stars: [undefined],
    });
    expect(readSql('SELECT k.*, z.kwota FROM klienci k, zamowienia z')?.stars).toEqual(['k']);
  });

  it('an expression gives its columns to its alias; a function and a literal are no column', () => {
    expect(
      cols("SELECT CONCAT(imie, ' FROM ', nazwisko) AS kto, COUNT(*) AS ile FROM klienci"),
    ).toEqual(['kto<-imie+nazwisko', 'ile<-']);
    expect(cols('SELECT lower(email) FROM klienci')).toEqual(['lower<-email']);
    expect(cols('SELECT email || nazwisko FROM klienci')).toBeUndefined();
    expect(cols('SELECT created_at::date AS dzien, "E-mail" FROM klienci')).toBeUndefined();
    expect(cols('SELECT created_at::date AS dzien FROM klienci')).toEqual(['dzien<-created_at']);
  });

  it('quoted names, a schema, a prefix of WordPress, comments', () => {
    expect(tables('SELECT `email` FROM `wp_klienci` -- uwaga\n WHERE 1')).toEqual([
      'wp_klienci:wp_klienci',
    ]);
    expect(tables('SELECT email FROM auth.users u')).toEqual(['auth.users:u']);
    expect(tables(`SELECT email /* x */ FROM ${SQL_HOLE}klienci`)).toEqual(['klienci:klienci']);
  });

  it.each([
    ['no SELECT', 'UPDATE klienci SET email = $1'],
    ['a table that is a value', `SELECT email FROM ${SQL_HOLE}`],
    ['a query in brackets', 'SELECT x.email FROM (SELECT email FROM klienci) x'],
    ['a column that is a value', `SELECT ${SQL_HOLE} FROM klienci`],
    ['a WITH', 'WITH a AS (SELECT 1) SELECT email FROM klienci'],
    ['nothing after FROM', 'SELECT email FROM'],
    ['a UNION', 'SELECT email FROM klienci UNION SELECT email FROM newsletter'],
  ])('gives no answer for %s', (_name, sql) => {
    expect(readSql(sql)).toBeUndefined();
  });

  it('a value in WHERE or under an alias does not stop the reading', () => {
    expect(cols(`SELECT email, ${SQL_HOLE} AS partia FROM klienci WHERE id = ${SQL_HOLE}`)).toEqual(
      ['email<-email', 'partia<-'],
    );
  });
});

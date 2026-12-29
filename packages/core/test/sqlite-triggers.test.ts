/** The body of an SQLite trigger read as tokens: what it names, and which events end in a virtual table. */
import { describe, expect, it } from 'vitest';
import { eventsThatReach, triggerTouches } from '../src/engine/sqlite-triggers.js';

const body = (sql: string): string => `CREATE TRIGGER t AFTER DELETE ON klienci BEGIN ${sql} END`;
const names = (sql: string, name: string): boolean => triggerTouches(body(sql)).has(name);

describe('what the body of a trigger names', () => {
  // Catches: the name matched as text anywhere in the body.
  it.each([
    [`INSERT INTO log VALUES('touched szukaj here');`],
    [`INSERT INTO log VALUES('szukaj');`],
    [`INSERT INTO log (a, b) VALUES(1, 'szukaj');`],
    [`UPDATE log SET co = 'szukaj', kto = 'szukaj' WHERE id IN ('a', 'szukaj');`],
    [`SELECT 1, 'szukaj' FROM log ORDER BY 1, 'szukaj';`],
    [`INSERT INTO log VALUES('it''s szukaj'); -- szukaj\n /* DELETE FROM szukaj; */`],
    [`INSERT INTO log VALUES(old.id); -- then: DELETE FROM szukaj`],
    [`INSERT INTO szukaj_dziennik VALUES(1); DELETE FROM moje_szukaj;`],
  ])('a text or a comment names nothing: %s', (sql) => {
    expect(names(sql, 'szukaj')).toBe(false);
  });

  // Catches: a reading that misses a quoting SQLite accepts, and lets the run be planned.
  it.each([
    [`DELETE FROM szukaj WHERE rowid = old.id;`],
    [`DELETE FROM "Szukaj" WHERE rowid = old.id;`],
    [`DELETE FROM [SZUKAJ];`],
    ['DELETE FROM `szukaj`;'],
    [`DELETE FROM 'szukaj';`],
    [`DELETE FROM main.'szukaj';`],
    [`DELETE FROM main . szukaj;`],
    [`INSERT INTO 'szukaj'(rowid, email) VALUES (1, 'a');`],
    [`INSERT OR REPLACE INTO"szukaj"VALUES(1);`],
    [`UPDATE 'szukaj' SET email = '';`],
    [`UPDATE OR IGNORE 'szukaj' SET email = '';`],
    [`INSERT INTO log SELECT 1 FROM log, 'szukaj';`],
    [`INSERT INTO log SELECT 1 FROM log AS l, 'szukaj';`],
    [`INSERT INTO log SELECT 1 FROM log JOIN 'szukaj';`],
    [`INSERT INTO log SELECT 1 FROM ('szukaj');`],
    [`INSERT INTO log VALUES('x');DELETE/**/FROM/* */szukaj--\n;`],
    [`INSERT INTO log VALUES('a''');DELETE FROM szukaj;--'`],
    [`INSERT INTO log VALUES('--'); DELETE FROM szukaj;`],
    [`INSERT INTO log VALUES('/*'); DELETE FROM szukaj; SELECT '*/';`],
  ])('a name counts in every quoting: %s', (sql) => {
    expect(names(sql, 'szukaj')).toBe(true);
  });

  it('a name with the word BEGIN in it does not move the start of the body', () => {
    const sql = `CREATE TRIGGER "begin szukaj" AFTER DELETE ON klienci BEGIN DELETE FROM log; END`;
    expect(triggerTouches(sql).has('szukaj')).toBe(false);
    expect(triggerTouches(sql).get('log')).toEqual(new Set(['delete']));
  });

  it('says what is done to a table where that is sure, and every event otherwise', () => {
    const t = triggerTouches(
      body(`DELETE FROM a; UPDATE b SET x = 1; INSERT INTO c VALUES (1);
            INSERT INTO d VALUES (1) ON CONFLICT DO UPDATE SET x = 2; UPDATE OR IGNORE e SET x = 1;
            DELETE FROM main.f;`),
    );
    expect(t.get('a')).toEqual(new Set(['delete']));
    expect(t.get('b')).toEqual(new Set(['update']));
    expect(t.get('c')).toEqual(new Set(['insert', 'update', 'delete']));
    expect(t.get('d')).toEqual(new Set(['insert', 'update', 'delete']));
    expect(t.get('e')).toEqual(new Set(['insert', 'update', 'delete']));
    expect(t.get('f')).toEqual(new Set(['delete']));
  });
});

describe('the events that end in a virtual table', () => {
  const trigger = (table: string, event: 'insert' | 'update' | 'delete', sql: string) => ({
    table,
    sql: `CREATE TRIGGER x AFTER ${event} ON ${table} BEGIN ${sql} END`,
    onInsert: event === 'insert',
    onUpdate: event === 'update',
    onDelete: event === 'delete',
  });

  it('only the event of the trigger, also over a view and a table between', () => {
    const reach = eventsThatReach(
      [
        trigger('Klienci', 'update', 'UPDATE widok SET email = new.email;'),
        trigger('widok', 'update', 'UPDATE szukaj SET email = new.email;'),
        trigger('adresy', 'delete', 'INSERT INTO kolejka VALUES (old.id);'),
        trigger('kolejka', 'insert', 'DELETE FROM szukaj;'),
        // Deletes from the table between, whose trigger answers to an INSERT only.
        trigger('zamowienia', 'delete', 'DELETE FROM kolejka;'),
        trigger('faktury', 'delete', `INSERT INTO log VALUES ('szukaj');`),
      ],
      ['szukaj'],
    );
    expect(reach.get('klienci')).toEqual(new Set(['update']));
    expect(reach.get('widok')).toEqual(new Set(['update']));
    expect(reach.get('adresy')).toEqual(new Set(['delete']));
    expect(reach.get('kolejka')).toEqual(new Set(['insert']));
    expect(reach.has('zamowienia')).toBe(false);
    expect(reach.has('faktury')).toBe(false);
  });

  it('nothing where there is no virtual table', () => {
    expect(eventsThatReach([trigger('a', 'delete', 'DELETE FROM b;')], []).size).toBe(0);
  });
});

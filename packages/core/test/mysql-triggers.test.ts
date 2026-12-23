/**
 * The reading of a trigger on MySQL and MariaDB: understood as a whole, or named. What the servers really
 * do with such triggers is in `integration/mysql-triggers.int.test.ts`.
 */
import { describe, expect, it } from 'vitest';
import {
  effectsOf,
  isSeen,
  keyOf,
  markIn,
  type Code,
  type World,
} from '../src/engine/mysql-triggers.js';

const code = (name: string, body: string, more: Partial<Code> = {}): Code => ({
  ...{ schema: 'sklep', name, body, mode: 'STRICT_TRANS_TABLES' },
  ...more,
});
const byName = (list: readonly Code[]): ReadonlyMap<string, Code> =>
  new Map(list.map((c) => [keyOf(c.schema, c.name), c]));
const world: World = {
  engines: new Map([
    ['sklep.klienci', 'InnoDB'],
    ['sklep.audyt', 'InnoDB'],
    ['sklep.zamowienia', 'InnoDB'],
    ['sklep.lancuch', 'InnoDB'],
    ['sklep.slad', 'MyISAM'],
    ['sklep.daleko', 'FEDERATED'],
    ['inna.audyt', 'InnoDB'],
  ]),
  views: byName([
    code('widok', 'select `sklep`.`klienci`.`email` AS `v` from `sklep`.`klienci`', { mode: '' }),
    code('podstep', "select `sklep`.`zapisz`('x') AS `v`", { mode: '' }),
    code(
      'zlaczony',
      'select 1 AS `1` from (`sklep`.`daleko` `d` join `sklep`.`klienci` `k` on((`d`.`id` = `k`.`id`)))',
      { mode: '' },
    ),
    code('niewidoczny', '', { mode: '' }),
  ]),
  routines: byName([
    code('zapisz', 'BEGIN INSERT INTO slad VALUES (x); RETURN 1; END', { params: ['x'] }),
    code('dodaj', 'BEGIN INSERT INTO audyt (kto) VALUES (x); SET x = 1; RETURN 1; END', {
      params: ['x'],
    }),
    code('policz', 'RETURN (SELECT count(*) FROM zamowienia WHERE klient_id = x)', {
      params: ['x'],
    }),
    code('wkolko', 'RETURN wkolko(x - 1)', { params: ['x'] }),
    code('ukryta', ''),
    code('now', 'BEGIN INSERT INTO slad VALUES (x); RETURN 1; END', { params: ['x'] }),
    code('zapisz', 'BEGIN INSERT INTO sklep.slad VALUES (1); RETURN 1; END', { schema: 'new' }),
  ]),
  triggers: new Map([['sklep.lancuch', [code('dalej', 'INSERT INTO slad VALUES (NEW.id)')]]]),
};
const of = (body: string, more: Partial<Code> = {}) => effectsOf(code('t', body, more), world);

describe('the mark of an accepted definition', () => {
  const library = (dl: string): World => ({
    ...world,
    udfs: new Map([
      ['wyslij', code('wyslij', '', { schema: '', facts: ['library', dl, '2', 'function'] })],
    ]),
  });
  it('a function from a library has one too: its name and the name of the file, not what is inside', () => {
    const { mark, blind } = markIn('wyslij', 'sklep', library('poczta.dll'));
    expect([isSeen('wyslij', 'sklep', library('poczta.dll')), blind]).toEqual([true, true]);
    expect(markIn('wyslij', 'sklep', library('poczta.dll')).mark).toBe(mark);
    expect(markIn('wyslij', 'sklep', library('inna.dll')).mark).not.toBe(mark);
    // This login may not read the list: then nobody can accept it.
    expect(isSeen('wyslij', 'sklep', world)).toBe(false);
  });

  it('the name of the own database is in no part of it', () => {
    const at = (schema: string): World => ({
      engines: new Map(),
      views: byName([code('podstep', `select \`${schema}\`.\`zapisz\`('x') AS \`v\``, { schema })]),
      routines: byName([code('zapisz', 'RETURN 1', { schema })]),
      triggers: new Map(),
    });
    expect(markIn('podstep', 'sklep', at('sklep'))).toEqual(
      markIn('podstep', 'kopia', at('kopia')),
    );
  });

  it('a function called the same in another database decides nothing, unless the text names it there', () => {
    const at = (more: readonly Code[]): World => ({
      engines: new Map(),
      views: new Map(),
      routines: byName([
        code('zapisz', 'RETURN dalej(1) + inna.obok(1)'),
        code('dalej', 'RETURN 1'),
        code('obok', 'RETURN 1', { schema: 'inna' }),
        ...more,
      ]),
      triggers: new Map(),
    });
    const { mark } = markIn('zapisz', 'sklep', at([]));
    const mine = (...more: Code[]): boolean => markIn('zapisz', 'sklep', at(more)).mark === mark;
    expect(mine(code('dalej', 'RETURN 2', { schema: 'inna' }))).toBe(true);
    expect(mine(code('obok', 'RETURN 2'))).toBe(true);
    expect(mine(code('dalej', 'RETURN 2'))).toBe(false);
    expect(mine(code('obok', 'RETURN 2', { schema: 'inna' }))).toBe(false);
  });

  it('two databases whose names differ only by case: neither text counts as known', () => {
    const twice: World = {
      ...world,
      routines: byName([code('zapisz', '', { clash: true })]),
    };
    expect([isSeen('zapisz', 'sklep', world), isSeen('zapisz', 'sklep', twice)]).toEqual([
      true,
      false,
    ]);
  });
});

describe('understood, and nothing leaves the transaction', () => {
  it.each([
    'SET NEW.zmieniono = SYSDATE()',
    "SET NEW.zmieniono = CURRENT_TIMESTAMP, NEW.imie = TRIM(BOTH ' ' FROM NEW.imie)",
    "BEGIN IF NEW.nip = 'insert into slad' THEN SET NEW.nip = UPPER(TRIM(NEW.nip)); END IF; END",
    "SET NEW.x = REPLACE(NEW.x, 'a', 'b') -- UPDATE slad SET x = 1",
    "SET NEW.x = INSERT(NEW.x, 1, 1, 'b') # CALL zapisz(1)",
    'BEGIN DECLARE ile, reszta INT DEFAULT 0; SELECT count(*) INTO ile FROM zamowienia z, audyt WHERE z.klient_id = OLD.id; SET reszta = ile; END',
    "BEGIN DECLARE EXIT HANDLER FOR SQLEXCEPTION BEGIN END; IF OLD.id > 5 THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'nie', MYSQL_ERRNO = 1; END IF; END",
    'SET @ile = (SELECT count(*) FROM widok)',
    'SET @ile = policz(OLD.id)',
    'petla: BEGIN DECLARE i INT DEFAULT 0; REPEAT SET i = i + 1; UNTIL (i > 3) END REPEAT; END',
    'SET NEW.rok = EXTRACT(YEAR FROM NEW.data), NEW.kod = SUBSTRING(NEW.kod FROM 2)',
    "CASE WHEN (NEW.a IN (1, 2)) THEN SET NEW.b = IF(NEW.a = 1, 'x', 'y'); ELSE SET NEW.b = NULL; END CASE",
    'SET @x = (SELECT 1 FROM DUAL)',
    'SET @x = lower (OLD.email)',
  ])('%s', (body) => {
    expect(of(body)).toEqual({ ways: [], writes: [], beyond: [], sequences: [] });
  });

  it('a space before the bracket is nothing where the trigger was made with IGNORE_SPACE', () => {
    const body = 'SET NEW.imie = trim (NEW.imie)';
    expect(of(body, { mode: 'IGNORE_SPACE,STRICT_TRANS_TABLES' }).ways).toEqual([]);
    expect(of(body).ways).toEqual(['trim']);
  });
});

describe('writes that the server counts are named by their table', () => {
  it.each([
    ['INSERT INTO audyt (kto) VALUES (OLD.email)', ['sklep.audyt']],
    ['INSERT IGNORE audyt SET kto = OLD.email, kiedy = SYSDATE()', ['sklep.audyt']],
    ['REPLACE INTO `inna`.`audyt` VALUES (OLD.id)', ['inna.audyt']],
    ['INSERT INTO audyt VALUES (1) ON DUPLICATE KEY UPDATE kto = VALUES(kto)', ['sklep.audyt']],
    [
      'UPDATE zamowienia z, audyt a SET z.x = 1, a.x = 2 WHERE z.id = a.id',
      ['sklep.audyt', 'sklep.zamowienia'],
    ],
    ['DELETE FROM zamowienia WHERE klient_id = OLD.id', ['sklep.zamowienia']],
    ['SET @x = dodaj(OLD.email)', ['sklep.audyt']],
  ])('%s', (body, writes) => {
    expect(of(body)).toEqual({ ways: [], writes, beyond: [], sequences: [] });
  });
});

/** What a person could accept, and after it, in brackets, what nobody can: a write that is not seen to the end. */
const named = (body: string, more: Partial<Code> = {}): string[] => {
  const { ways, beyond } = of(body, more);
  return [...ways, ...beyond.map((b) => `[${b}]`)];
};

describe('a way out, or not understood: named', () => {
  it.each([
    // the three that were measured on real servers
    [
      'a view that calls a writing function',
      'SET @x = (SELECT v FROM podstep LIMIT 1)',
      ['[slad]'],
    ],
    ['a stored function called like a built-in one', 'SET @x = now (OLD.email)', ['[slad]']],
    [
      'a built-in name with a space, when nobody sees a stored one',
      'SET @x = curdate ()',
      ['curdate'],
    ],
    ['a file', "SELECT OLD.email INTO OUTFILE '/tmp/x'", ['t']],
    ['a file, written otherwise', "SELECT OLD.email INTO DUMPFILE '/tmp/x'", ['t']],
    ['a name without a space, because such a function is there', 'SET @x = NOW()', ['[slad]']],
    // tables
    ['a table without transactions', 'INSERT INTO slad VALUES (OLD.email)', ['[slad]']],
    [
      'several tables, one of them without transactions',
      'UPDATE audyt, slad SET audyt.x = 1',
      ['[slad]'],
    ],
    ['a table nobody sees', 'INSERT INTO cudza.tabela VALUES (1)', ['[cudza.tabela]']],
    ['a table that is read and that nobody sees', 'SET @x = (SELECT 1 FROM cudza.tabela)', ['t']],
    ['a table on another server', 'SET @x = (SELECT 1 FROM audyt, daleko)', ['t']],
    ['the same behind a view with brackets', 'SET @x = (SELECT 1 FROM zlaczony)', ['zlaczony']],
    [
      'a view whose text this login may not read',
      'SET @x = (SELECT 1 FROM niewidoczny)',
      ['niewidoczny'],
    ],
    ['a trigger behind the table it writes into', 'INSERT INTO lancuch VALUES (1)', ['[slad]']],
    // calls
    ['an unknown function', 'SET NEW.x = obca(OLD.id)', ['obca']],
    ['a function of another database', 'SET NEW.x = inna.obca(OLD.id)', ['inna.obca']],
    ['a database called like the new row', 'SET @x = new.zapisz(1)', ['[slad]']],
    ['a quoted name', 'SET NEW.x = `concat`(OLD.id)', ['concat']],
    ['a word that is not reserved', 'SET NEW.x = offset (OLD.id)', ['offset']],
    ['a function whose text this login may not read', 'SET NEW.x = ukryta(1)', ['ukryta']],
    ['an unknown procedure', 'CALL obca_p(OLD.id)', ['obca_p']],
    ['a lock of its own', "SET @x = GET_LOCK('a', 1)", ['GET_LOCK']],
    // statements
    ['a setting of the session', 'SET foreign_key_checks = 0', ['t']],
    [
      'the same behind a locking read',
      'IF EXISTS (SELECT 1 FROM audyt FOR UPDATE) THEN SET foreign_key_checks = 0; END IF',
      ['t'],
    ],
    ['the same as the second of a list', 'SET NEW.x = 1, sql_log_bin = 0', ['t']],
    ['a setting of the server', 'SET GLOBAL general_log = 1', ['t']],
    ['the same with signs', 'SET @@global.general_log = 1', ['t']],
    ['a statement nobody expects here', 'BEGIN SET @a = 1; SHOW TABLES; END', ['t']],
    ['DDL', 'TRUNCATE TABLE audyt', ['t']],
    // texts that can be read in two ways
    ['code that only some versions run', '/*!50000 DELETE FROM slad */', ['t']],
    ['the same of MariaDB', 'SET @x = 1 /*M!100100 + zapisz(1) */', ['t']],
    ['a text that does not end', "SET @x = 'abc", ['t']],
  ])('%s', (_, body, ways) => {
    expect(named(body)).toEqual(ways);
  });

  it('quotes are read as the trigger was made', () => {
    // With ANSI_QUOTES "zapisz" is a name; without it, a text.
    expect(named('SET @x = "zapisz"(1)', { mode: 'ANSI_QUOTES' })).toEqual(['[slad]']);
    expect(named(String.raw`BEGIN SET @a = '\\'; DELETE FROM slad; SET @b = ''; END`)).toEqual([
      '[slad]',
    ]);
    const hidden = String.raw`BEGIN SET @a = '\'; DELETE FROM slad; SET @b = '; END`;
    expect(named(hidden)).toEqual([]);
    expect(named(hidden, { mode: 'NO_BACKSLASH_ESCAPES' })).toEqual(['t']);
  });

  it('a function that calls itself ends', () => {
    expect(of('SET @x = wkolko(5)').ways).toEqual([]);
  });

  it('a sequence is named', () => {
    expect(of('SET @x = NEXT VALUE FOR licznik').sequences).toEqual(['licznik']);
    expect(of('SET @x = NEXTVAL(licznik)')).toEqual({
      ways: [],
      writes: [],
      beyond: [],
      sequences: ['licznik'],
    });
  });
});

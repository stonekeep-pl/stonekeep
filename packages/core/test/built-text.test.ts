/** Which functions build SQL at run time: the common audit trigger does not, a hook or a variable does. */
import { describe, expect, it } from 'vitest';
import { buildsText, copiesOut, readable } from '../src/engine/built-text.js';

const body = (line: string): string => `DECLARE x text; BEGIN ${line} RETURN NEW; END`;

describe('a constant text', () => {
  it.each([
    ["EXECUTE format('INSERT INTO %I VALUES ($1, %L)', TG_TABLE_NAME, TG_OP) USING OLD;"],
    ["EXECUTE format('INSERT INTO %I.%I (a, b) VALUES (%L, %L)', s, t, a, b);"],
    ["EXECUTE format('UPDATE %1$I SET n = n + 1 WHERE id = %2$L', t, id);"],
    ["EXECUTE format('DELETE FROM %I', t) INTO x;"],
    ["EXECUTE 'SELECT count(*) FROM zamowienia' INTO x;"],
    ["EXECUTE $q$UPDATE a SET b = 'c'$q$;"],
    ["FOR r IN EXECUTE format('SELECT * FROM %I', t) LOOP NULL; END LOOP;"],
    [
      "EXECUTE format('CREATE TABLE IF NOT EXISTS %I PARTITION OF logi FOR VALUES FROM (%L) TO (%L)', n, a, b);",
    ],
    ["EXECUTE format('SELECT %L LIKE ''%%a''', x);"],
    ["PERFORM query_to_xml('SELECT * FROM a', true, true, '');"],
    ['-- EXECUTE x;\n PERFORM 1;'],
    ["/* EXECUTE /* x */ y; */ PERFORM 'EXECUTE x';"],
  ])('%s', (line) => {
    expect(buildsText(body(line), false)).toBe(false);
  });
});

describe('a text nobody can read here', () => {
  it.each([
    ['EXECUTE x;'],
    ["EXECUTE 'SELECT ' || x;"],
    ["EXECUTE format('SELECT %s', x);"],
    ["EXECUTE format('SELECT %I($1)', hook) USING x;"],
    ["EXECUTE format('SELECT %I.%I (%L)', s, f, x);"],
    ["EXECUTE format('INSERT INTO a SELECT %I(%L)', f, x);"],
    ["EXECUTE format('SELECT 1') || x;"],
    ["EXECUTE format('SELECT 1' || x, 1);"],
    ["EXECUTE format(x, 'SELECT 1');"],
    ["EXECUTE format('SELECT 1; %I', x);"],
    ["EXECUTE 'DO $x$ BEGIN EXECUTE y; END $x$';"],
    ["EXECUTE format('COPY %I TO PROGRAM %L', t, x);"],
    ["EXECUTE format('CREATE FUNCTION %I() RETURNS int LANGUAGE sql AS %L', n, x);"],
    ["EXECUTE E'SEL\\x45CT 1';"],
    ["EXECUTE format('SELECT 1 OPERATOR(%I.##) 2', s);"],
    ['EXECUTE (x);'],
    ["RETURN QUERY EXECUTE 'SELECT 1' 'x';"],
    ['OPEN c FOR EXECUTE x;'],
    ["PERFORM query_to_xml(x, true, true, '');"],
    ["PERFORM query_to_xml('SELECT ' || x, true, true, '');"],
    ['PERFORM U&"\\0064blink"(x);'],
  ])('%s', (line) => {
    expect(buildsText(body(line), false)).toBe(true);
  });

  it('a name that may be a table of another server', () => {
    const line = "EXECUTE format('INSERT INTO %I VALUES (1)', t);";
    expect(buildsText(body(line), false)).toBe(false);
    expect(buildsText(body(line), true)).toBe(true);
    expect(buildsText(body("EXECUTE format('SELECT * FROM %I', t);"), true)).toBe(false);
  });
});

it('COPY to a program or a file, also inside a text; a sentence and COPY FROM are none', () => {
  for (const line of [
    "COPY a TO PROGRAM 'x';",
    "COPY (SELECT 1) TO '/tmp/x';",
    "EXECUTE 'COPY a TO PROGRAM ''x''';",
  ])
    expect([line, copiesOut(body(line))]).toEqual([line, true]);
  for (const line of [
    "COPY a FROM '/tmp/x';",
    'COPY a TO STDOUT;',
    "RAISE NOTICE 'copy the row to the archive';",
  ])
    expect([line, copiesOut(body(line))]).toEqual([line, false]);
});

it('what is only said in a comment calls nothing, a name in quotes does', () => {
  expect(readable('-- dblink_exec(x)\n PERFORM "dblink_exec"(x);')).toBe(
    'perform dblink_exec ( x ) ;',
  );
});

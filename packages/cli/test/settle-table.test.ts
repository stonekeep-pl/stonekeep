// One pasted line settles the open columns of one table. What it must never do: settle a column that
// nobody saw, happen without a person, or change what was found.
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { main } from '../src/index.js';

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'stonekeep-settle-'));
});
afterEach(() => rmSync(dir, { recursive: true, force: true, maxRetries: 3 }));
const write = (file: string, text: string) => writeFileSync(join(dir, file), text);
const settings = () => join(dir, 'stonekeep.config.json');
async function run(...args: string[]) {
  let out = '';
  let err = '';
  const io = {
    stdout: (t: string) => (out += t),
    stderr: (t: string) => (err += t),
    env: {},
    cwd: dir,
  };
  return { code: await main(args, io), out, err };
}
interface Json {
  fields: { id: string; category: string }[];
  toCheck: { id: string }[];
  notAssessed: { table: string; columns: string[] }[];
}
const json = async (): Promise<Json> =>
  JSON.parse((await run('scan', '--dry-run', '--json')).out) as Json;

/** The lines "no personal data" that the text offers, as a person would copy them. */
const offered = (text: string): string[] =>
  [...text.matchAll(/("[^"\n]+": \{ "ignore": true, "note": "[^"\n]*" \})/g)].map(
    (m) => m[1] ?? '',
  );
const columnsOf = (line: string): string[] => {
  const [, table = '', group, one] = /^"(?:([^"]+)\.\{([^}]+)\}|([^"]+))":/.exec(line) ?? [];
  return group !== undefined ? group.split(',').map((c) => `${table}.${c}`) : [one ?? ''];
};
/** Pastes the lines into the settings, with or without a reason. */
const paste = (lines: readonly string[], reason?: string) =>
  write(
    'stonekeep.config.json',
    `{ "overrides": { ${lines.map((l) => (reason === undefined ? l : l.replace('"powód: "', JSON.stringify(reason)))).join(', ')} } }\n`,
  );

/** A table about a customer with columns that no rule knows. */
const unknown = (n: number, from = 0): string =>
  [...Array(n).keys()].map((i) => `zmienna_qx${(from + i).toString(36)} text`).join(', ');
const table = (name: string, columns: string) =>
  `CREATE TABLE ${name} (id int, klient_id int, email text, ${columns});\n`;

describe('the list of the tables that wait', () => {
  const many = [...Array(14).keys()].map((i) => table(`wizyty_${i}`, unknown(3))).join('');

  it('is cut after twelve tables and says how to see all of them', async () => {
    write('a.sql', many);
    const { out } = await run('scan', '--dry-run');
    expect(offered(out)).toHaveLength(12);
    expect(out).toContain(
      '... i jeszcze tabele: 2 (wszystkie, z wierszami do wklejenia: stonekeep scan --pytania; pełna lista: --json)',
    );
  });
  it('is whole with --pytania, in scan and in check: one line for each table', async () => {
    write('a.sql', many);
    const scan = (await run('scan', '--pytania')).out;
    expect(offered(scan)).toHaveLength(14);
    expect(scan).not.toContain('i jeszcze tabele');
    expect(scan).toContain('Jeden wklejony wiersz rozstrzyga tylko kolumny, które wymienia.');
    const check = (await run('check', '--pytania')).out;
    expect(offered(check)).toEqual(offered(scan));
    expect(offered((await run('check')).out)).toHaveLength(12);
  });
  it('settles everything that waits when all the lines are pasted with a reason', async () => {
    write('a.sql', many);
    const lines = offered((await run('scan', '--dry-run', '--pytania')).out);
    paste(lines, 'powód: nazwy pól technicznych; kto: J. Kowalska');
    const after = await run('scan', '--dry-run', '--pytania');
    expect((await json()).toCheck).toEqual([]);
    expect(after.out).not.toContain('bez powodu');
  });
});

describe('a pasted line never settles a column that the person did not see', () => {
  it('names only the columns that stand above it, also where the table has more', async () => {
    write('a.sql', table('wizyty', unknown(20)));
    const { out } = await run('scan', '--dry-run');
    const [line = ''] = offered(out);
    expect(offered(out)).toHaveLength(1);
    expect(columnsOf(line)).toHaveLength(15);
    const above = out.slice(0, out.indexOf(line));
    for (const id of columnsOf(line))
      expect(above).toMatch(new RegExp(`\\b${id.split('.')[1] ?? ''}\\b`));
    expect(out).toContain('... i jeszcze 5');
    paste([line], 'powód: liczniki programu; kto: J. Kowalska');
    const left = (await json()).toCheck.map((f) => f.id);
    expect(left).toHaveLength(5);
    for (const id of left) expect(columnsOf(line)).not.toContain(id);
  });
  it('names all of them with --pytania, and each of them is shown', async () => {
    write('a.sql', table('wizyty', unknown(20)));
    const { out } = await run('scan', '--dry-run', '--pytania');
    const [line = ''] = offered(out);
    expect(columnsOf(line)).toHaveLength(20);
    expect(out).not.toContain('i jeszcze');
    const shown = out.slice(0, out.indexOf(line));
    for (const id of columnsOf(line)) expect(shown).toContain(id.split('.')[1] ?? '');
  });
  it('never offers to ignore a column whose name or type speaks for personal data', async () => {
    write('a.sql', table('wizyty', `${unknown(3)}, uwagi text, nip varchar(13), wywiad text`));
    for (const flag of [[], ['--pytania']]) {
      const { out } = await run('scan', '--dry-run', ...flag);
      const ignored = offered(out).flatMap(columnsOf);
      expect(ignored).toHaveLength(3);
      for (const column of ['uwagi', 'nip', 'wywiad']) {
        expect(out).toContain(column);
        expect(ignored).not.toContain(`wizyty.${column}`);
      }
    }
  });
  it('asks again about every column that comes later, in a table of people and in one that waited', async () => {
    write(
      'a.sql',
      table('wizyty', unknown(3)) + 'CREATE TABLE czujniki (id int, odczyt_qx int);\n',
    );
    const lines = offered((await run('scan', '--dry-run')).out);
    expect(lines).toHaveLength(2);
    paste(lines, 'powód: pomiary urządzeń; kto: J. Kowalska');
    const settled = await json();
    expect(settled.toCheck).toEqual([]);
    expect(settled.notAssessed).toEqual([]);
    write(
      'a.sql',
      table('wizyty', `${unknown(3)}, nowa_qy text`) +
        'CREATE TABLE czujniki (id int, odczyt_qx int, prog_qz int);\n',
    );
    const later = await json();
    expect(later.toCheck.map((f) => f.id)).toEqual(['wizyty.nowa_qy']);
    expect(later.notAssessed.map((t) => t.table)).toEqual(['czujniki']);
    expect(later.notAssessed.flatMap((t) => t.columns)).toContain('prog_qz');
  });
});

describe('nothing is settled without a person', () => {
  it('no command writes a decision: the settings stay as they were, and the questions stay', async () => {
    write('a.sql', table('wizyty', unknown(4)));
    const before = (await json()).toCheck.map((f) => f.id);
    expect(before).toHaveLength(4);
    for (const args of [['scan'], ['scan', '--pytania'], ['check'], ['check', '--pytania']])
      await run(...args);
    expect(existsSync(settings())).toBe(false);
    expect((await json()).toCheck.map((f) => f.id)).toEqual(before);

    const mine = '{ "overrides": {} }\n';
    write('stonekeep.config.json', mine);
    for (const args of [
      ['scan', '--pytania'],
      ['check', '--pytania'],
    ])
      await run(...args);
    expect(readFileSync(settings(), 'utf8')).toBe(mine);
    expect((await json()).toCheck.map((f) => f.id)).toEqual(before);
  });
  it('a line that was pasted with the empty reason holds, and is named until somebody writes why', async () => {
    write('a.sql', table('wizyty', unknown(3)));
    const lines = offered((await run('scan', '--dry-run')).out);
    expect(lines).toHaveLength(1);
    paste(lines);
    const empty = 'Kolumny uznane za wolne od danych osobowych bez podanego powodu: 3.';
    expect((await run('scan', '--dry-run')).out).toContain(empty);
    await run('scan');
    expect((await run('check')).out).toContain(empty);
    expect((await run('scan', '--dry-run', '--lang', 'en')).out).toContain(
      'Columns settled as "no personal data" without a reason: 3.',
    );
    paste(lines, 'powód: ustawienia widoku; kto: J. Kowalska');
    expect((await run('scan', '--dry-run')).out).not.toContain('bez powodu');
  });
  it('says nothing about settings that were written before and have no note at all', async () => {
    write('a.sql', table('wizyty', unknown(2)));
    write(
      'stonekeep.config.json',
      '{ "overrides": { "wizyty.{zmienna_qx0,zmienna_qx1}": { "ignore": true } } }\n',
    );
    const { out } = await run('scan', '--dry-run');
    expect(out).not.toContain('bez powodu');
    expect((await json()).toCheck).toEqual([]);
  });
});

describe('a pasted line never changes what was found', () => {
  it('does not name a found column, and the findings are the same after it', async () => {
    write(
      'a.sql',
      table('wizyty', `telefon text, nazwisko text, pesel char(11), ${unknown(3)}`) +
        'CREATE TABLE czujniki (id int, odczyt_qx int);\n',
    );
    const before = await json();
    expect(before.fields.map((f) => f.id)).toEqual(
      expect.arrayContaining(['wizyty.email', 'wizyty.telefon', 'wizyty.nazwisko', 'wizyty.pesel']),
    );
    const lines = offered((await run('scan', '--dry-run', '--pytania')).out);
    const named = lines.flatMap(columnsOf);
    for (const f of before.fields) expect(named).not.toContain(f.id);
    paste(lines, 'powód: pola techniczne; kto: J. Kowalska');
    const after = await json();
    expect(after.fields).toEqual(before.fields);
    expect(after.toCheck).toEqual([]);
  });
});

describe('every table that waits gets its entry', () => {
  /** The entries with a category, as they are printed. */
  const withCategory = (text: string): string[] =>
    [...text.matchAll(/dane osobowe: ("[^"\n]+": \{ "category": "[a-z_]+" \})/g)].map(
      (m) => m[1] ?? '',
    );

  it('also with one question, with two, and as a table that nobody assessed', async () => {
    write('a.sql', table('wizyty', unknown(1)));
    expect(offered((await run('scan', '--dry-run')).out).map(columnsOf)).toEqual([
      ['wizyty.zmienna_qx0'],
    ]);
    write(
      'a.sql',
      table('wizyty', unknown(1)) +
        table('zamowienia', unknown(2)) +
        table('zwroty', unknown(3)) +
        'CREATE TABLE czujniki (id int, odczyt_qx int);\n',
    );
    for (const flag of [[], ['--pytania']]) {
      const lines = offered((await run('scan', '--dry-run', ...flag)).out);
      expect(lines.map((l) => columnsOf(l).length).sort()).toEqual([1, 1, 2, 3]);
      paste(lines, 'powód: pola techniczne; kto: J. Kowalska');
      const after = await json();
      expect(after.toCheck).toEqual([]);
      expect(after.notAssessed).toEqual([]);
      rmSync(settings());
    }
  });
  it('for a column that speaks for personal data the entry has a category, never "ignore"', async () => {
    write('a.sql', table('wizyty', 'uwagi text') + table('zwroty', 'opis text, notatka text'));
    const { out } = await run('scan', '--dry-run');
    expect(offered(out)).toEqual([]);
    const entries = withCategory(out);
    expect(entries.join(' ')).toContain('"wizyty.uwagi": { "category": "other" }');
    expect(entries.join(' ')).toContain('zwroty.');
    write('stonekeep.config.json', `{ "overrides": { ${entries.join(', ')} } }\n`);
    expect((await json()).toCheck).toEqual([]);
  });
  it('names the codes of the categories once, with their Polish names', async () => {
    write('a.sql', table('wizyty', `${unknown(3)}, uwagi text`) + table('zwroty', unknown(1)));
    const { out } = await run('scan', '--dry-run');
    expect(out.split('Kody do wpisania w „category”')).toHaveLength(2);
    expect(out).toContain('contact (dane kontaktowe)');
    expect(out).toContain('health (dane o zdrowiu (art. 9 RODO))');
    write('a.sql', 'CREATE TABLE kategorie (id int, nazwa text, cena numeric);\n');
    expect((await run('scan', '--dry-run')).out).not.toContain('Kody do wpisania');
  });
});

describe('a Polish name where the code of a category belongs', () => {
  const wrong = (category: string) =>
    write('stonekeep.config.json', JSON.stringify({ overrides: { 'wizyty.uwagi': { category } } }));
  it('is refused in Polish, with the codes and the one that was meant', async () => {
    write('a.sql', table('wizyty', 'uwagi text'));
    wrong('dane kontaktowe');
    const { code, err } = await run('scan', '--dry-run');
    expect(code).not.toBe(0);
    expect(err).toContain('w „category” wpisuje się kod, a nie polską nazwę');
    expect(err).toContain('„wizyty.uwagi”: „dane kontaktowe” to nie kod kategorii.');
    expect(err).toContain('Najbliższy kod: "contact" (dane kontaktowe).');
    expect(err).toContain('Kody: contact (dane kontaktowe), ');
    expect(err).not.toContain('must be lowercase');
    for (const [typed, meant] of [
      ['Zdrowie', 'health'],
      ['Adres', 'location'],
      ['dane finansowe', 'financial'],
      ['Contact', 'contact'],
    ] as const) {
      wrong(typed);
      expect((await run('check')).err, typed).toContain(`Najbliższy kod: "${meant}"`);
    }
  });
  it('names no code when nothing is near, and stays English in an English project', async () => {
    write('a.sql', table('wizyty', 'uwagi text'));
    wrong('Coś Zupełnie Innego');
    const pl = (await run('scan', '--dry-run')).err;
    expect(pl).toContain('to nie kod kategorii.');
    expect(pl).not.toContain('Najbliższy kod');
    expect((await run('scan', '--dry-run', '--lang', 'en')).err).toContain('must be lowercase');
  });
  it('leaves another fault of the settings to the message that names it', async () => {
    write('a.sql', table('wizyty', 'uwagi text'));
    write(
      'stonekeep.config.json',
      '{ "overrides": { "wizyty.uwagi": { "category": "A b" } }, "x": 1 }',
    );
    const { err } = await run('scan', '--dry-run');
    expect(err).not.toContain('wpisuje się kod, a nie polską nazwę');
  });
});

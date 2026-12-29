// The four states of a field must be told apart on the screen and in JSON: probable, confirmed by a
// person, to be looked at, not checked.
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { main } from '../src/index.js';

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'stonekeep-text-'));
  const files: Record<string, string> = {
    'db/a.sql': `CREATE TABLE klienci (
  id int,
  pesel char(11),
  miasto text,
  uwagi text,
  nr_szafki_x text,
  ksywka_psa text
);`,
    // Rails: a migration of Django stood here until those were read
    'db/migrate/001_pacjenci.rb': 'create_table "pacjenci" do |t|\n  t.string "pesel"\nend\n',
    'stonekeep.config.json': JSON.stringify({
      overrides: { 'klienci.ksywka_psa': { category: 'other' } },
    }),
  };
  for (const [file, text] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, file)), { recursive: true });
    writeFileSync(join(dir, file), text);
  }
});
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

async function run(...argv: string[]) {
  let out = '';
  let err = '';
  const code = await main(argv, {
    stdout: (t) => (out += t),
    stderr: (t) => (err += t),
    cwd: dir,
    env: {},
  });
  return { code, out, err };
}

describe('scan', () => {
  it('says in Polish what is probable, confirmed, open and not checked', async () => {
    const { code, out } = await run('scan', '--lang', 'pl');
    expect(code).toBe(0);
    expect(out).toContain('w nazwie jest „pesel”');
    expect(out).toContain('w nazwie jest „miasto”, a tabela dotyczy ludzi');
    expect(out).toContain('numery urzędowe i dokumentów');
    expect(out).toContain('Prawdopodobne: 2.');
    expect(out).toContain('Potwierdzone przez człowieka: 1');
    expect(out).toMatch(/Sprawdź sam: 2 pola/);
    expect(out).toMatch(/klienci\.uwagi {2}db\/a\.sql:5 {2}wolny tekst/);
    expect(out).toMatch(/klienci\.nr_szafki_x {2}db\/a\.sql:6 {2}/);
    expect(out).toContain('Nie sprawdzono: 1.');
    expect(out).toContain(
      'db/migrate/001_pacjenci.rb  schemat Rails: tej postaci Stonekeep nie czyta',
    );
    // nothing on this screen is left in English
    expect(out).not.toMatch(/\b(the|field|schema|found|files|wrote)\b/i);
    expect(out).toContain('To nie dowód');
  });

  it('puts many questions about one table together, with one decision for them', async () => {
    writeFileSync(
      join(dir, 'db/b.sql'),
      'CREATE TABLE wizyty (id int, pacjent_id int, zmienna_qx text, uwagi text, kolor_qz text, updated_at timestamp);\n',
    );
    const { out } = await run('scan', '--lang', 'pl');
    expect(out).toMatch(/ {2}wizyty {2}db\/b\.sql:1 {2}3 pola do sprawdzenia:/);
    // a free text is offered as personal data; only names that nobody knows may be ignored, with a reason
    const offered = [...out.matchAll(/"(wizyty\.[^"]+)": (\{ .+ \})$/gm)].map((m) => [m[1], m[2]]);
    expect(offered).toEqual([
      ['wizyty.uwagi', '{ "category": "other" }'],
      ['wizyty.{kolor_qz,zmienna_qx}', '{ "ignore": true, "note": "powód: " }'],
    ]);

    // what the screen shows can be pasted, and it settles these columns and no other
    const pasted = offered.map(([name, what]) => `"${name}": ${what}`).join(', ');
    writeFileSync(join(dir, 'stonekeep.config.json'), `{ "overrides": { ${pasted} } }`);
    expect((await run('scan', '--lang', 'pl')).out).not.toMatch(/kolor_qz|zmienna_qx/);
    writeFileSync(
      join(dir, 'db/b.sql'),
      'CREATE TABLE wizyty (id int, pacjent_id int, zmienna_qx text, uwagi text, kolor_qz text, nowa_qy text);\n',
    );
    expect((await run('scan', '--lang', 'pl')).out).toContain('wizyty.nowa_qy');
  });

  it('names a table nobody has assessed, with the line that settles it', async () => {
    writeFileSync(
      join(dir, 'db/b.sql'),
      'CREATE TABLE czujniki (id int, odczyt_qx text, prog_qy int);\n',
    );
    const { out } = await run('scan', '--lang', 'pl');
    expect(out).toContain('Tabele nieocenione: 1.');
    const line = '"czujniki.{odczyt_qx,prog_qy}": { "ignore": true, "note": "powód: " }';
    expect(out).toContain(line);
    const check = await run('check', '--lang', 'pl');
    expect(check.out).toContain('Tabele nieocenione: 1.');
    const json = JSON.parse((await run('check', '--format', 'json')).out) as {
      decisionsLeft: number;
    };
    // klienci with its questions, and czujniki
    expect(json.decisionsLeft).toBe(2);
    writeFileSync(join(dir, 'stonekeep.config.json'), `{"overrides":{${line}}}`);
    expect((await run('scan', '--lang', 'pl')).out).not.toContain('czujniki');
  });

  it('says the same in English when asked', async () => {
    const { out } = await run('scan', '--lang', 'en');
    expect(out).toContain('its name says "pesel"');
    expect(out).toContain('Probable: 2.');
    expect(out).toContain('Confirmed by a person: 1');
    expect(out).toContain('Look yourself: 2 fields');
    expect(out).toContain('Not checked: 1 place');
  });

  it('keeps free text and unknown names out of the findings and out of the map', async () => {
    const { out } = await run('scan', '--json');
    const json = JSON.parse(out) as {
      fields: { id: string; rule: string }[];
      reasons: Record<string, { by: string; words: string[] }>;
      toCheck: { id: string; why: string }[];
      notChecked: { file: string }[];
    };
    expect(json.fields.map((f) => f.id)).toEqual([
      'klienci.ksywka_psa',
      'klienci.miasto',
      'klienci.pesel',
    ]);
    expect(json.reasons['klienci.pesel']).toMatchObject({ by: 'name', words: ['pesel'] });
    expect(json.toCheck.map((f) => [f.id, f.why])).toEqual([
      ['klienci.nr_szafki_x', 'unrecognised'],
      ['klienci.uwagi', 'free_text'],
    ]);
    expect(json.notChecked).toHaveLength(1);
    const map = readFileSync(join(dir, 'stonekeep-datamap.json'), 'utf8');
    expect(map).not.toMatch(/uwagi|szafki|reason/);
  });

  it('refuses an unknown language', async () => {
    expect((await run('scan', '--lang', 'de')).code).toBe(2);
  });
});

describe('check', () => {
  it('passes with open questions, and names them', async () => {
    await run('scan');
    const { code, out } = await run('check', '--lang', 'pl');
    expect(code).toBe(0);
    expect(out).toContain('OK    Stonekeep check');
    expect(out).toContain('Sprawdź sam: 2 pola');
    expect(out).toContain('Nie sprawdzono: 1.');
  });

  it('a decision of a person closes the question', async () => {
    writeFileSync(
      join(dir, 'stonekeep.config.json'),
      JSON.stringify({
        overrides: {
          'klienci.ksywka_psa': { ignore: true },
          'klienci.uwagi': { ignore: true },
          'klienci.nr_szafki_x': { category: 'other' },
        },
      }),
    );
    await run('scan');
    const json = JSON.parse((await run('check', '--format', 'json')).out) as {
      ok: boolean;
      toCheck: unknown[];
    };
    expect(json.ok).toBe(true);
    expect(json.toCheck).toEqual([]);
  });
});

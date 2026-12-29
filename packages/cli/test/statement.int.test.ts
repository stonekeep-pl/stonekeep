/**
 * Two sentences that sound alike. "It stays, because ..." says why something may stay. "There is nothing of
 * any person here" says something about the table. Where the program can never look, only the second one, or a
 * person who looked for this case, closes it. Every value here is made up.
 */
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { sql, startHarness, type PgHarness } from '../../core/test/integration/harness.js';
import type { Io } from '../src/index.js';
import { main } from './agreed.js';
import { notCarriedOut } from './carried-out.js';

let harness: PgHarness;
let url: string;
let seq = 0;
const dir = mkdtempSync(join(tmpdir(), 'stonekeep-statement-'));
const TODAY = new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Warsaw' });
beforeAll(async () => {
  harness = await startHarness();
}, 60_000);
afterAll(async () => {
  await harness.stop();
  rmSync(dir, { recursive: true, force: true });
});
beforeEach(async () => {
  url = await harness.newDatabase();
  await sql(
    url,
    `CREATE TABLE klienci (id int PRIMARY KEY, email text); INSERT INTO klienci VALUES (1, 'ola@sklep.pl'), (2, 'jan@sklep.pl');`,
  );
});

async function run(
  args: string[],
  yaml = '',
  subject = '1',
  answers: string[] = [],
): Promise<{ code: number; out: string; config: string }> {
  const file = join(dir, 'stonekeep.connector.yaml');
  if (args[0] !== 'request-status')
    writeFileSync(
      file,
      `version: 1\nconnector: postgres\nsubject: { table: klienci, key: id }\n${yaml}`,
    );
  let out = '';
  const io: Io = {
    stdout: (t) => (out += t),
    stderr: (t) => (out += t),
    cwd: dir,
    env: { STONEKEEP_DATABASE_URL: url, KTO: subject },
    ask: (q) => Promise.resolve(/^Zapisać je\?|Wykona/.test(q) ? 'tak' : (answers.shift() ?? '')),
  };
  const code = await main(args, io);
  expect(notCarriedOut(args, code, out)).toBeUndefined();
  return { code, out, config: readFileSync(file, 'utf8') };
}
const remove = (yaml = '', subject = '1', answers: string[] = []) => {
  const report = `r${++seq}.json`;
  return run(
    ['delete', '--subject-env', 'KTO', '--apply', '--require-closable', '-o', report],
    yaml,
    subject,
    answers,
  ).then((r) => ({ ...r, report }));
};
const approve = (table: string): string =>
  `retentionApprovals:\n  - { connector: postgres, resource: ${table}, reference: 'zostaje, bo tak', approvedBy: właściciel sklepu, approvedOn: '2026-01-01' }\n`;

// With a row: an empty table holds nothing, is named as empty and keeps no case open.
const FILES =
  "CREATE TABLE zalaczniki (id int PRIMARY KEY, plik bytea); INSERT INTO zalaczniki VALUES (1, '\\x00')";
const FAR =
  "CREATE FOREIGN DATA WRAPPER nic; CREATE SERVER daleko FOREIGN DATA WRAPPER nic OPTIONS (host 'a.example', password 'tajne-123', url 'x://jan:tajne-123@a.example'); CREATE FOREIGN TABLE zdalna (id int, tresc text) SERVER daleko OPTIONS (table_name 'klienci_eu')";

describe('a table outside of the plan that the program can never search', () => {
  it.each([
    ['files', FILES, 'zalaczniki'],
    ['a table on another server', FAR, 'zdalna'],
  ])('%s: an approval does not close the case, a statement does', async (_name, ddl, table) => {
    await sql(url, ddl);
    const approved = await remove(approve(table));
    expect(approved.code).toBe(4);
    const step = approved.out
      .split('\n')
      .filter((l) => l.startsWith('Następny krok') && l.includes(table));
    expect(new Set(step).size).toBe(1);
    expect(step[0]).toContain('nie rozstrzyga');

    await sql(url, "INSERT INTO klienci VALUES (1, 'ola@sklep.pl')");
    // "Checked: nothing of any person is there. Remember it."
    const said = await remove('', '1', ['2']);
    expect(said.code).toBe(0);
    expect(said.config).toContain(table);
    expect(said.config).toContain(TODAY);
    // Every later case shows who said it and when.
    const next = await remove(said.config.replace(/^[\s\S]*?subject: [^\n]*\n/, ''), '2');
    expect(next.code).toBe(0);
    expect(next.out).toContain(TODAY);
    expect(next.out).toContain('osoba przy terminalu');
  });

  it('the questions name both sentences, with lines to paste', async () => {
    await sql(url, FILES);
    const { out } = await run(['delete', '--subject-env', 'KTO', '--json']);
    const report = JSON.parse(out.slice(out.indexOf('{\n'))) as {
      request: { nextActions: { code: string; cause?: string }[] };
    };
    // In a dry run the plan comes first; the place is open with its own cause all the same.
    expect(JSON.stringify(report)).toContain('cannot_look');
  });

  it('an empty table of files is named as empty and holds nothing; with one row the case stays open', async () => {
    await sql(url, 'CREATE TABLE zalaczniki (id int PRIMARY KEY, plik bytea)');
    const empty = await remove();
    expect(empty.out).toContain('Puste: zalaczniki.');
    expect(empty.code).toBe(0);
    // The next person, with one file in the table.
    await sql(url, "INSERT INTO zalaczniki VALUES (1, '\\x00')");
    const filled = await remove('', '2');
    expect(filled.out).not.toContain('Puste: zalaczniki.');
    expect(filled.out).toContain('zalaczniki');
    expect(filled.code).toBe(4);
  });

  it.each([
    ['another table there', "ALTER FOREIGN TABLE zdalna OPTIONS (SET table_name 'pracownicy')"],
    ['another host', "ALTER SERVER daleko OPTIONS (SET host 'b.example')"],
  ])(
    'a statement about a table on another server ends when it leads elsewhere: %s',
    async (_name, change) => {
      await sql(url, FAR);
      const said = await remove('', '1', ['2']);
      expect(said.code).toBe(0);
      const kept = said.config.replace(/^[\s\S]*?subject: [^\n]*\n/, '');
      expect(kept).toMatch(/daleko#[0-9a-f]{16}/);
      expect(kept).not.toMatch(/tajne|a\.example/);
      await sql(url, change);
      expect((await remove(kept, '2')).code).toBe(4);
    },
  );

  it('the line for it says nothing that would help to try out a password', async () => {
    await sql(url, FAR);
    const kept = (await remove('', '1', ['2'])).config.replace(/^[\s\S]*?subject: [^\n]*\n/, '');
    // Another password or address with a password in it gives the same mark, so the mark cannot tell them apart.
    await sql(
      url,
      "ALTER SERVER daleko OPTIONS (SET password 'inne-456', SET url 'x://jan:inne-456@a.example')",
    );
    expect((await remove(kept, '2')).code).toBe(0);
  });
});

describe('a person who looked', () => {
  const decisions = (report: string, evidence: string): string => {
    const name = `d${++seq}.yaml`;
    writeFileSync(
      join(dir, name),
      `version: 1\nconfirmations:\n  - { report: '${report}', connector: postgres, resource: zalaczniki, confirmedBy: właściciel sklepu, confirmedOn: '${TODAY}', evidence: '${evidence}' }\n`,
    );
    return name;
  };
  const number = (file: string): string =>
    (JSON.parse(readFileSync(join(dir, file), 'utf8')) as { id: string }).id;
  const HOW = 'obejrzano wszystkie 12 plików w tabeli, sprawa RODO-2026-014';

  it('says how, in a sentence', async () => {
    await sql(url, FILES);
    const r = await remove();
    expect(r.code).toBe(4);
    const status = (file: string) => run(['request-status', r.report, '--decisions', file]);
    for (const little of ['x', 'ok', 'sprawdzone'])
      expect([little, (await status(decisions(number(r.report), little))).code]).toEqual([
        little,
        4,
      ]);
    expect((await status(decisions(number(r.report), HOW))).code).toBe(0);
  });

  it('her number in the report of somebody else closes nothing', async () => {
    await sql(url, FILES);
    const [hers, his] = [await remove('', '1'), await remove('', '2')];
    const file = decisions(number(hers.report), HOW);
    const [a, b] = [hers.report, his.report].map(
      (f) => JSON.parse(readFileSync(join(dir, f), 'utf8')) as { id: string },
    );
    writeFileSync(join(dir, 'zamiana.json'), JSON.stringify({ ...b, id: a?.id }));
    expect((await run(['request-status', 'zamiana.json', '--decisions', file])).code).toBe(4);
    expect((await run(['request-status', hers.report, '--decisions', file])).code).toBe(0);
  });
});

it('a table that reads a file or a program of the server is not called one on another server', async () => {
  await sql(
    url,
    "CREATE FOREIGN DATA WRAPPER file_fdw; CREATE SERVER pliki FOREIGN DATA WRAPPER file_fdw; CREATE FOREIGN TABLE zrzut (linia text) SERVER pliki OPTIONS (program 'true')",
  );
  const { out } = await run(['delete', '--subject-env', 'KTO']);
  const lines = out.split('\n').filter((l) => l.includes('zrzut') && !l.includes('{'));
  expect(lines.join('\n')).toContain('tabela czyta plik albo wynik programu na serwerze bazy');
  expect(lines.join('\n')).not.toContain('innym serwerze');
});

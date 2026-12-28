/**
 * What a contractor stumbled over on ten databases that the authors of the program had never seen: a warning
 * that was missing, a trigger described as less than it does, a count of rows that nobody changed.
 */
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';
import { sql, startHarness, type PgHarness } from '../../core/test/integration/harness.js';
import { main } from './agreed.js';

const dir = mkdtempSync(join(tmpdir(), 'stonekeep-foreign-'));
let harness: PgHarness;
let url: string;
beforeAll(async () => {
  harness = await startHarness();
}, 60_000);
afterAll(async () => {
  await harness.stop();
  rmSync(dir, { recursive: true, force: true });
});
beforeEach(async () => {
  url = await harness.newDatabase();
});
const config = (more: string): void =>
  writeFileSync(
    join(dir, 'stonekeep.connector.yaml'),
    `version: 1\nconnector: postgres\nsubject: { table: pacjenci, key: id }\n${more}`,
  );
async function run(...argv: string[]) {
  let out = '';
  const code = await main(['delete', '--subject', '21', ...argv], {
    stdout: (t) => (out += t),
    stderr: (t) => (out += t),
    cwd: dir,
    env: { STONEKEEP_DATABASE_URL: url },
  });
  return { code, out: out.replace(/\s+/g, ' ') };
}
/** The plan first, then exactly that plan. */
async function carryOut(...argv: string[]) {
  const [plan = 'no plan'] = /plan1-[\w-]+/.exec((await run(...argv)).out) ?? [];
  return run(...argv, '--apply', '--plan', plan);
}

const PATIENTS = `CREATE TABLE pacjenci (id int PRIMARY KEY, imie text, nazwisko text, email text);
  INSERT INTO pacjenci VALUES (21, 'Joanna', 'Piekut', 'joanna@example.test'), (22, 'Jan', 'Kos', 'jan@example.test');`;
const RECORDS = `CREATE TABLE dokumentacja (id int PRIMARY KEY, pacjent_id int NOT NULL REFERENCES pacjenci (id), tresc text);
  INSERT INTO dokumentacja VALUES (9, 21, 'ćwiczenia');`;
const KEEP = "dokumentacja: { retain: { reason: 'Dokumentacja medyczna' } }";
/** Somebody has decided that the name goes as well; without it a cleaning asks first. */
const CLEAR = 'pacjenci: { anonymize: [imie, nazwisko] }';

it('before the person of a kept record is cleared, the plan says that the record loses her', async () => {
  await sql(url, PATIENTS + RECORDS);
  config(`tables:\n  ${KEEP}\n`);
  const lost =
    /UWAGA: zostają zapisy, które trzeba zachować \(dokumentacja\), a ten plan czyści dane, które mówią, czyje one są \(pacjenci: [^)]*nazwisko[^)]*\)/;
  const plan = await run('--mode', 'anonymize');
  expect(plan.out).toMatch(lost);
  expect(plan.out).toContain('tables: { pacjenci: { keep: [{ column: nazwisko, reason: ');
  // The advice after a deletion that had to leave her row says the same.
  expect((await carryOut()).out).toMatch(
    /--mode anonymize[^.]*\. Uwaga: zachowany dokument przestanie wtedy mówić, czyj jest/,
  );
  // Without a kept record there is nothing to warn about.
  await sql(url, 'DELETE FROM dokumentacja');
  expect((await run('--mode', 'anonymize')).out).not.toMatch(/przestanie|czyje one są/);
});

it('a trigger may change other tables, and the plan names those its text names', async () => {
  await sql(
    url,
    `${PATIENTS} CREATE TABLE rezerwacje (id int PRIMARY KEY, pacjent_id int REFERENCES pacjenci (id), stan text);
     INSERT INTO rezerwacje VALUES (41, 21, 'potwierdzona'), (43, 22, 'czeka');
     CREATE FUNCTION zwolnij() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
       UPDATE public.rezerwacje SET stan = 'potwierdzona' WHERE stan = 'czeka'; RETURN NULL; END $$;
     CREATE TRIGGER zwolnij AFTER DELETE ON rezerwacje FOR EACH ROW EXECUTE FUNCTION zwolnij();`,
  );
  config('');
  const plan = await run();
  expect(plan.out).toContain(
    'rezerwacje.zwolnij: wyzwalacz albo reguła: może kopiować dane i zmieniać wiersze innych tabel. W jego treści są zapisy do: rezerwacje',
  );
  const stopped = await carryOut();
  expect(stopped.code).toBe(5);
  expect(stopped.out).not.toMatch(/The deletion also changed|Nothing was changed/);
  expect(await sql(url, 'SELECT stan FROM rezerwacje WHERE id = 43')).toEqual([{ stan: 'czeka' }]);
});

it('a copy that a trigger made in this very run is never "brak danych"', async () => {
  await sql(
    url,
    `${PATIENTS} ${RECORDS} CREATE TABLE historia_pacjentow (id serial PRIMARY KEY, pacjent_id int NOT NULL, kiedy timestamptz NOT NULL DEFAULT now(), poprzednio jsonb NOT NULL);
     CREATE FUNCTION zapisz() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
       INSERT INTO public.historia_pacjentow (pacjent_id, poprzednio) VALUES (OLD.id, to_jsonb(OLD)); RETURN NULL; END $$;
     CREATE TRIGGER zapisz AFTER UPDATE OR DELETE ON pacjenci FOR EACH ROW EXECUTE FUNCTION zapisz();`,
  );
  config(
    `tables:\n  ${KEEP}\n  ${CLEAR}\n  historia_pacjentow: { owner: pacjent_id, foreignKeys: [{ column: pacjent_id, references: pacjenci.id }] }\n` +
      "retentionApprovals: [{ connector: postgres, resource: 'trigger-table:historia_pacjentow', reference: proba, approvedBy: rola, approvedOn: '2026-12-01' }]\n",
  );
  const done = await carryOut('--mode', 'anonymize');
  expect(await sql(url, 'SELECT count(*)::int AS n FROM historia_pacjentow')).toEqual([{ n: 1 }]);
  expect(done.out).not.toMatch(/postgres historia_pacjentow sprawdzono, brak danych/);
  expect(done.out).toMatch(/trigger-table:historia_pacjentow/);
});

it('one column that is a link and is to be cleared as well: the plan can be carried out', async () => {
  await sql(
    url,
    `${PATIENTS} CREATE TABLE faktury (id int PRIMARY KEY, nabywca_email text, nabywca text);
     INSERT INTO faktury VALUES (1, 'joanna@example.test', 'Joanna Piekut'), (2, 'jan@example.test', 'Jan Kos');`,
  );
  config(
    'tables:\n  faktury:\n    foreignKeys: [{ column: nabywca_email, references: pacjenci.email }]\n' +
      "    owner: nabywca_email\n    retain: { reason: 'Dokumenty księgowe', anonymize: [nabywca_email, nabywca] }\n",
  );
  const done = await carryOut();
  expect(done.out).not.toContain('42601');
  expect(done.code).toBe(0);
  const [hers, his] = await sql(url, 'SELECT nabywca_email, nabywca FROM faktury ORDER BY id');
  expect(hers).toMatchObject({ nabywca_email: null });
  expect(JSON.stringify(hers)).not.toContain('Piekut');
  expect(his).toEqual({ nabywca_email: 'jan@example.test', nabywca: 'Jan Kos' });
});

it('only rows that were changed are counted, each once', async () => {
  await sql(
    url,
    `${PATIENTS} ${RECORDS} INSERT INTO dokumentacja VALUES (10, 21, 'x'), (11, 21, 'y');
     CREATE TABLE sms (id int PRIMARY KEY, pacjent_id int REFERENCES pacjenci (id)); INSERT INTO sms VALUES (1, 21);`,
  );
  config(`tables:\n  ${KEEP}\n  ${CLEAR}\n`);
  // Three records and her own row stay as they are; one SMS goes.
  expect((await carryOut()).out).toContain('Gotowe: w jednej transakcji zmieniono 1 wiersz.');
  // Now only her own row is cleared.
  const cleared = await carryOut('--mode', 'anonymize');
  expect(cleared.out).toContain('Gotowe: w jednej transakcji zmieniono 1 wiersz.');
});

it('a Polish output has no English sentence in it', async () => {
  await sql(url, PATIENTS + RECORDS);
  config(
    `tables:\n  ${KEEP}\n  pacjenci: { keep: [{ column: nazwisko, reason: 'czyja dokumentacja' }] }\n`,
  );
  const plan = await run('--mode', 'anonymize');
  expect(plan.out).not.toContain('personal data that the config keeps');
  expect(plan.out).toMatch(/pominięto pacjenci\.nazwisko: konfiguracja każe zostawić te dane/);
  config(
    'tables: { nie_ma: { exclude: true }, pacjenci: { keep: [{ column: brak, reason: x }] } }\n',
  );
  const wrong = await run().catch((error: unknown) => ({ out: String(error) }));
  expect(wrong.out).not.toMatch(/not found|does not match/);
  config('');
  const old = await run('--apply', '--plan', 'plan1-abc');
  expect(old.out).not.toMatch(/The run would not do|Nothing was changed/);
  expect(old.out).toContain('Niczego nie zmieniono');
});

/**
 * Answers that are not the safe one: what they take must be said before, and counted after. Each case
 * is a database of the random generator (praca/ATAK/moj, E01) on which an answer deleted rows of
 * somebody else that no question named, or a request was closed while rows of the person stayed.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  PostgresConnector,
  loadEngineContext,
  parseConnectorConfig,
  type DeleteResult,
} from '../../src/engine/index.js';
import { CONNECTOR_YAML, sql, startHarness, type PgHarness } from './harness.js';

const { pii } = loadEngineContext(CONNECTOR_YAML);
let harness: PgHarness;
let url: string;
beforeAll(async () => {
  harness = await startHarness();
}, 60_000);
afterAll(() => harness.stop());
beforeEach(async () => {
  url = await harness.newDatabase();
});

const engine = (yaml = '', subject = 'klienci'): PostgresConnector =>
  new PostgresConnector({
    config: parseConnectorConfig(
      `version: 1\nconnector: postgres\nsubject: { table: ${subject}, key: id }\n${yaml}`,
      CONNECTOR_YAML,
    ).config,
    url,
    pii: { ...pii, datamap: undefined },
  });
const plan = (yaml = '', subject = 'klienci'): Promise<DeleteResult> =>
  engine(yaml, subject).delete('1', 'delete', { dryRun: true });
const run = (
  yaml = '',
  subject = 'klienci',
  places: { table: string; column: string; answer: 'hers' | 'not_hers' }[] = [],
) => engine(yaml, subject).delete('1', 'delete', { dryRun: false, places });
const ids = async (table: string): Promise<number[]> =>
  (await sql<{ id: number }>(url, `SELECT id FROM ${table} ORDER BY id`)).map((r) => r.id);
const shared = (r: DeleteResult) => r.decisions?.find((d) => d.kind === 'shared');

const PEOPLE = `CREATE TABLE klienci (id int PRIMARY KEY, imie text, email text);
  INSERT INTO klienci VALUES (1, 'OWN1', 'a1@x.pl'), (2, 'OWN2', 'a2@x.pl'), (3, 'OWN3', 'a3@x.pl');`;

describe('rows below a shared row (seed -74874998, 751486487)', () => {
  // wpisy 3 is hers and names person 3; projekty 5 hangs on it and has to go with it.
  const DB = `${PEOPLE}
    CREATE TABLE wpisy (id int PRIMARY KEY, opis text, klient_id int REFERENCES klienci (id) ON DELETE SET NULL, polecony_id int REFERENCES klienci (id));
    INSERT INTO wpisy VALUES (3, 'OWN1+OWN3', 1, 3), (6, 'OWN1', 1, NULL), (4, 'OWN2', 2, NULL);
    CREATE TABLE projekty (id int PRIMARY KEY, opis text, wpisy_id int NOT NULL REFERENCES wpisy (id));
    INSERT INTO projekty VALUES (5, 'OWN1+OWN3', 3), (3, 'OWN1', 6), (1, 'OWN2', 4);`;

  it('the question names them before anybody answers', async () => {
    await sql(url, DB);
    const r = await plan('tables: { wpisy: { owner: [klient_id] } }\n');
    expect(shared(r)).toEqual({
      kind: 'shared',
      table: 'wpisy',
      rows: 1,
      keys: ['polecony_id'],
      below: [{ table: 'projekty', rows: 1 }],
    });
  });

  it('the warning after the answer counts them too (UWAGA)', async () => {
    await sql(url, DB);
    const yaml =
      "tables: { wpisy: { owner: [klient_id], sharedRows: { action: delete, reason: 'both know' } } }\n";
    expect((await plan(yaml)).alsoOthers).toEqual([
      { table: 'projekty', rows: 1 },
      { table: 'wpisy', rows: 1 },
    ]);
    const done = await run(yaml);
    expect(done.alsoOthers).toEqual([
      { table: 'projekty', rows: 1 },
      { table: 'wpisy', rows: 1 },
    ]);
    expect(await ids('projekty')).toEqual([1]);
    expect(await ids('wpisy')).toEqual([4]);
  });

  it('without an answer nothing of them goes and the question stays', async () => {
    await sql(url, DB);
    await expect(run('tables: { wpisy: { owner: [klient_id] } }\n')).rejects.toEqual(
      expect.objectContaining({ reason: 'decision_needed' }),
    );
    const kept = await run(
      "tables: { wpisy: { owner: [klient_id], sharedRows: { action: keep, reason: 'ask' } } }\n",
    );
    expect(kept.alsoOthers).toBeUndefined();
    expect(await ids('projekty')).toEqual([1, 5]);
    expect(await ids('wpisy')).toEqual([3, 4]);
  });
});

describe('answers that work together (seed 1476395196)', () => {
  // firmy 3 is hers with a partner; rzecz 5 hangs on it, wpisy 4 (partner) hangs on rzecz 5, and
  // rzecz2 2 (kept) needs firmy 3. Only "delete" for both firmy and wpisy takes rzecz 5. Nothing says
  // that rzecz is hers, so its rows stay and firmy 6 is asked about too (key rzecz.firmy_id): the
  // counts below are on the safe side, they name every row that the answers can take.
  const DB = `${PEOPLE}
    CREATE TABLE partnerzy (id int PRIMARY KEY, nazwisko text, email text); INSERT INTO partnerzy VALUES (1, 'P1', 'p1@x.pl');
    CREATE TABLE firmy (id int PRIMARY KEY, opis text, klient_id int NOT NULL REFERENCES klienci (id) ON DELETE CASCADE, partner_id int REFERENCES partnerzy (id));
    INSERT INTO firmy VALUES (3, 'OWN1+PARTNER', 1, 1), (6, 'OWN1', 1, NULL);
    CREATE TABLE rzecz (id int PRIMARY KEY, opis text, firmy_id int REFERENCES firmy (id));
    INSERT INTO rzecz VALUES (5, 'OWN1+PARTNER', 3), (7, 'OWN1', 6);
    CREATE TABLE wpisy (id int PRIMARY KEY, opis text, partner_id int REFERENCES partnerzy (id), rzecz_id int REFERENCES rzecz (id) ON DELETE CASCADE);
    INSERT INTO wpisy VALUES (4, 'OWN1+PARTNER', 1, 5);`;

  it('each question names what all answers "delete" together can take below it', async () => {
    await sql(url, DB);
    const r = await plan();
    expect(r.decisions?.find((d) => d.table === 'firmy')).toEqual(
      expect.objectContaining({
        kind: 'shared',
        rows: 2,
        keys: ['partner_id', 'rzecz.firmy_id'],
        below: [
          { table: 'rzecz', rows: 2 },
          { table: 'wpisy', rows: 1 },
        ],
      }),
    );
  });

  it('a decided row that has to stay still lets its rows below go, and the warning says so', async () => {
    await sql(
      url,
      `${DB} CREATE TABLE rzecz2 (id int PRIMARY KEY, opis text, klient_id int REFERENCES klienci (id) ON DELETE SET NULL, firmy_id int NOT NULL REFERENCES firmy (id));
       INSERT INTO rzecz2 VALUES (2, 'OWN1+OWN3', 3, 3);`,
    );
    const yaml = `tables:
  firmy: { sharedRows: { action: delete, reason: x } }
  wpisy: { sharedRows: { action: delete, reason: x } }
  rzecz2: { sharedRows: { action: keep, reason: x } }\n`;
    const r = await plan(yaml);
    expect(r.steps.find((s) => s.table === 'firmy' && s.action === 'delete')?.rows).toBe(1);
    expect(r.alsoOthers).toEqual([
      { table: 'firmy', rows: 1 },
      { table: 'rzecz', rows: 2 },
      { table: 'wpisy', rows: 1 },
    ]);
  });
});

describe('rows below a place judged "not hers" (seeds -31315985, -1470743610, 508878656)', () => {
  // wpisy1.user_id holds her number without a foreign key; wpisy2 hangs only on that row.
  const DB = `${PEOPLE}
    CREATE TABLE firmy (id int PRIMARY KEY, opis text, user_id int REFERENCES klienci (id) ON DELETE CASCADE);
    INSERT INTO firmy VALUES (3, 'OWN1', 1), (1, 'OWN2', 2);
    CREATE TABLE wpisy1 (id int PRIMARY KEY, opis text, user_id int NOT NULL, firmy_id int REFERENCES firmy (id) ON DELETE SET NULL);
    INSERT INTO wpisy1 VALUES (3, 'OWN1', 1, NULL), (6, 'OWN1', 1, 3), (1, 'OWN2', 2, 1);
    CREATE TABLE wpisy2 (id int PRIMARY KEY, opis text, wpisy1_id int NOT NULL REFERENCES wpisy1 (id));
    INSERT INTO wpisy2 VALUES (3, 'OWN1', 3), (1, 'OWN2', 1);`;

  it('the place names them, so the answer is about them too', async () => {
    await sql(url, DB);
    const r = await plan();
    expect(r.uncovered).toContainEqual(
      expect.objectContaining({
        table: 'wpisy1',
        reason: 'looks_linked',
        columns: ['user_id'],
        rows: 1,
        below: [{ table: 'wpisy2', rows: 1 }],
      }),
    );
  });

  it('until somebody answers, none of them goes', async () => {
    await sql(url, DB);
    await expect(run()).rejects.toEqual(expect.objectContaining({ reason: 'decision_needed' }));
    const yaml = "tables: { firmy: { sharedRows: { action: delete, reason: 'x' } } }\n";
    const r = await run(yaml);
    expect(r.uncovered?.map((u) => u.table)).toContain('wpisy1');
    // wpisy1 6 hangs under her firmy 3, so it is hers and goes; wpisy1 3 is the place, it stays.
    expect(await ids('wpisy1')).toEqual([1, 3]);
    expect(await ids('wpisy2')).toEqual([1, 3]);
  });
});

describe('an answer "nothing of these people here" that a key contradicts (seed 1041515845)', () => {
  const DB = `${PEOPLE}
    CREATE TABLE projekty (id int PRIMARY KEY, opis text, autor_id int REFERENCES klienci (id) ON DELETE CASCADE);
    CREATE TABLE wpisy (id int UNIQUE, opis text, projekty_id int NOT NULL REFERENCES projekty (id));
    INSERT INTO projekty VALUES (1, 'OWN1', 1); INSERT INTO wpisy VALUES (1, 'OWN1', 1);`;
  const UNRELATED = 'unrelatedTables: { wpisy: { reason: x, columns: [id, opis, projekty_id] } }\n';

  it('stands while no key leads there from the person', async () => {
    await sql(url, DB);
    const config = parseConnectorConfig(
      `version: 1\nconnector: postgres\nsubject: { table: klienci, key: id }\n${UNRELATED}`,
    ).config;
    expect(await engine().linkedUnrelated(config)).toEqual([]);
    expect((await plan(UNRELATED)).unrelated).toEqual(['wpisy']);
  });

  it('is found before it is saved, with the key, and every plan refuses it in Polish', async () => {
    await sql(url, DB);
    const yaml = `tables: { projekty: { owner: [autor_id] } }\n${UNRELATED}`;
    const config = parseConnectorConfig(
      `version: 1\nconnector: postgres\nsubject: { table: klienci, key: id }\n${yaml}`,
    ).config;
    expect(await engine().linkedUnrelated(config)).toEqual([
      { table: 'wpisy', key: 'projekty_id', parent: 'projekty' },
    ]);
    await expect(plan(yaml)).rejects.toThrow(/unrelatedTables\.wpisy: tabela wisi kluczem obcym/);
  });
});

describe('a separate table of employees (E03)', () => {
  const SHOP = `CREATE TABLE klienci (id int PRIMARY KEY, email text, imie text);
    CREATE TABLE pracownicy (id int PRIMARY KEY, imie text, nazwisko text, email text);
    CREATE TABLE zamowienia (id int PRIMARY KEY, klient_id int NOT NULL REFERENCES klienci (id), pracownik_id int REFERENCES pracownicy (id), uwagi text);
    CREATE TABLE pozycje (id int PRIMARY KEY, zamowienie_id int NOT NULL REFERENCES zamowienia (id), ilosc int);
    INSERT INTO klienci VALUES (1, 'anna@x.pl', 'Anna'), (2, 'b@x.pl', 'B');
    INSERT INTO pracownicy VALUES (1, 'Ewa', 'K', 'e@sklep.pl');
    INSERT INTO zamowienia VALUES (1, 1, 1, 'pod drzwi'), (2, 2, 1, 'x');
    INSERT INTO pozycje VALUES (1, 1, 1), (2, 2, 1);`;

  it('the employee who handled her order does not make the order somebody else’s', async () => {
    await sql(url, SHOP);
    const r = await plan();
    expect(r.decisions).toBeUndefined();
    await run();
    expect(await ids('zamowienia')).toEqual([2]);
    expect(await ids('pozycje')).toEqual([2]);
    expect(await ids('pracownicy')).toEqual([1]);
    expect(await ids('klienci')).toEqual([2]);
  });

  it('employees with a key to the customers are no separate table: asked as before', async () => {
    await sql(
      url,
      `${SHOP} ALTER TABLE pracownicy ADD COLUMN klient_id int REFERENCES klienci (id);`,
    );
    expect(shared(await plan())?.table).toBe('zamowienia');
  });

  it('when the person is an employee, the rows of customers stay (D01)', async () => {
    await sql(url, SHOP);
    const r = await engine('', 'pracownicy').delete('1', 'delete', { dryRun: true });
    expect(r.steps.find((s) => s.table === 'zamowienia' && s.action === 'delete')?.rows ?? 0).toBe(
      0,
    );
  });

  it('when the person is an employee, another employee in her row is somebody else', async () => {
    await sql(
      url,
      `${SHOP} CREATE TABLE kurierzy (id int PRIMARY KEY, nazwisko text, email text); INSERT INTO kurierzy VALUES (1, 'P', 'p@x.pl');
       CREATE TABLE grafik (id int PRIMARY KEY, pracownik_id int NOT NULL REFERENCES pracownicy (id), kurier_id int REFERENCES kurierzy (id));
       INSERT INTO grafik VALUES (1, 1, 1), (2, 1, NULL);`,
    );
    const r = await plan('tables: { grafik: { owner: [pracownik_id] } }\n', 'pracownicy');
    expect(r.decisions).toContainEqual(
      expect.objectContaining({ kind: 'shared', table: 'grafik', rows: 1, keys: ['kurier_id'] }),
    );
  });

  it('another table of people that are not employees still counts as somebody else', async () => {
    await sql(
      url,
      `${SHOP} CREATE TABLE partnerzy (id int PRIMARY KEY, nazwisko text, email text); INSERT INTO partnerzy VALUES (1, 'P', 'p@x.pl');
       ALTER TABLE zamowienia ADD COLUMN partner_id int REFERENCES partnerzy (id); UPDATE zamowienia SET partner_id = 1;`,
    );
    expect(shared(await plan())?.table).toBe('zamowienia');
  });
});

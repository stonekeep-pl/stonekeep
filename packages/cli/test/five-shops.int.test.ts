/**
 * Five ordinary databases and somebody who answers without reading. Whatever is pressed, nobody else
 * loses a row, and the way never ends where no next step is named.
 */
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sql, startHarness, type PgHarness } from '../../core/test/integration/harness.js';
import type { Io } from '../src/index.js';
import { main } from './agreed.js';
import { notCarriedOut } from './carried-out.js';

interface Shop {
  people: string;
  ddl: string;
  /** Rows that are not only hers, by table: how many there must still be. */
  others: Record<string, [where: string, rows: number]>;
  /** Questions with blind Enter, without the last one ("Wykonać?"). */
  questions: number;
  /** Lines of the config behind `subject`: what the owner decided before. */
  rules?: string;
  /** What the person may keep: the database is refused for a deletion and says why. */
  refused?: true;
}

const SHOPS: Record<string, Shop> = {
  'a small shop': {
    people: 'klienci',
    questions: 2,
    ddl: `
      CREATE TABLE klienci (id int PRIMARY KEY, email text NOT NULL UNIQUE, imie text, nazwisko text, telefon text);
      CREATE TABLE adresy (id int PRIMARY KEY, klient_id int NOT NULL REFERENCES klienci (id), ulica text, miasto text);
      CREATE TABLE kategorie (id int PRIMARY KEY, nazwa text);
      CREATE TABLE produkty (id int PRIMARY KEY, kategoria_id int REFERENCES kategorie (id), nazwa text, opis text, cena numeric);
      CREATE TABLE zamowienia (id int PRIMARY KEY, klient_id int NOT NULL REFERENCES klienci (id), adres_id int REFERENCES adresy (id), status text, uwagi text);
      CREATE TABLE pozycje_zamowienia (id int PRIMARY KEY, zamowienie_id int NOT NULL REFERENCES zamowienia (id), produkt_id int NOT NULL REFERENCES produkty (id), ilosc int);
      CREATE TABLE platnosci (id int PRIMARY KEY, zamowienie_id int NOT NULL REFERENCES zamowienia (id), kwota numeric, metoda text);
      CREATE TABLE faktury (id int PRIMARY KEY, klient_id int REFERENCES klienci (id), zamowienie_id int REFERENCES zamowienia (id), numer text, nabywca text, kwota numeric);
      CREATE TABLE koszyki (id int PRIMARY KEY, klient_id int REFERENCES klienci (id), zawartosc jsonb);
      CREATE TABLE newsletter (id int PRIMARY KEY, email text, zapisano timestamptz);
      CREATE TABLE ustawienia (klucz text PRIMARY KEY, wartosc text);
      INSERT INTO klienci VALUES (1, 'a@example.test', 'A', 'A', '600100200'), (2, 'b@example.test', 'B', 'B', NULL);
      INSERT INTO adresy VALUES (1, 1, 'x', 'y'), (2, 2, 'x', 'y'); INSERT INTO kategorie VALUES (1, 'k'); INSERT INTO produkty VALUES (1, 1, 'p', 'o', 20);
      INSERT INTO zamowienia VALUES (10, 1, 1, 'ok', 'x'), (20, 2, 2, 'ok', NULL); INSERT INTO pozycje_zamowienia VALUES (1, 10, 1, 1), (2, 20, 1, 2);
      INSERT INTO platnosci VALUES (1, 10, 20, 'karta'), (2, 20, 40, 'karta'); INSERT INTO faktury VALUES (100, 1, 10, 'FV/1', 'A', 20), (200, 2, 20, 'FV/2', 'B', 40);
      INSERT INTO koszyki VALUES (1, 1, '{}'); INSERT INTO newsletter VALUES (1, 'a@example.test', now());`,
    others: {
      zamowienia: ['klient_id = 2', 1],
      pozycje_zamowienia: ['zamowienie_id = 20', 1],
      faktury: ['true', 2],
      produkty: ['true', 1],
      newsletter: ['true', 1],
    },
  },
  // Order and invoice below it, both kept by a rule. Her whole name on the invoice was once an open place that no
  // answer could close, in the commonest shop there is.
  'a shop that keeps its orders and invoices': {
    people: 'klienci',
    questions: 0,
    rules: `tables:
  zamowienia: { retain: { reason: 'Dowód sprzedaży', anonymize: [adres] } }
  faktury: { retain: { reason: 'Podatki' } }\n`,
    ddl: `
      CREATE TABLE klienci (id int PRIMARY KEY, imie text, nazwisko text, email text NOT NULL UNIQUE);
      CREATE TABLE zamowienia (id int PRIMARY KEY, klient_id int REFERENCES klienci (id), adres text, kwota numeric);
      CREATE TABLE faktury (id int PRIMARY KEY, zamowienie_id int REFERENCES zamowienia (id), numer text, nabywca text, wystawiona date);
      CREATE TABLE pozycje_faktury (id int PRIMARY KEY, faktura_id int NOT NULL REFERENCES faktury (id), opis text);
      INSERT INTO klienci VALUES (1, 'Anna', 'Nowak', 'anna@example.test'), (2, 'Jan', 'Kos', 'jan@example.test');
      INSERT INTO zamowienia VALUES (10, 1, 'Wierzbowa 1', 10), (20, 2, 'Lipowa 2', 20);
      INSERT INTO faktury VALUES (1, 10, 'FV/1', 'Anna Nowak', '2026-01-02'), (2, 20, 'FV/2', 'Jan Kos', '2026-01-03');
      INSERT INTO pozycje_faktury VALUES (1, 1, 'Anna Nowak'), (2, 2, 'kubek');`,
    others: {
      zamowienia: ['id = 20', 1],
      faktury: ['id = 2', 1],
      pozycje_faktury: ['id = 2', 1],
    },
  },
  'a clinic': {
    people: 'pacjenci',
    questions: 3,
    ddl: `
      CREATE TABLE pacjenci (id int PRIMARY KEY, imie text, nazwisko text, pesel text, telefon text);
      CREATE TABLE lekarze (id int PRIMARY KEY, imie text, nazwisko text, specjalizacja text);
      CREATE TABLE wizyty (id int PRIMARY KEY, pacjent_id int NOT NULL REFERENCES pacjenci (id), lekarz_id int NOT NULL REFERENCES lekarze (id), notatka text);
      CREATE TABLE dokumentacja (id int PRIMARY KEY, wizyta_id int NOT NULL REFERENCES wizyty (id), pacjent_id int NOT NULL REFERENCES pacjenci (id), rozpoznanie text, opis text);
      CREATE TABLE recepty (id int PRIMARY KEY, wizyta_id int REFERENCES wizyty (id), kod text, leki jsonb);
      CREATE TABLE osoby_upowaznione (id int PRIMARY KEY, pacjent_id int NOT NULL REFERENCES pacjenci (id), imie text, telefon text);
      CREATE TABLE faktury (id int PRIMARY KEY, pacjent_id int REFERENCES pacjenci (id), wizyta_id int REFERENCES wizyty (id), numer text, kwota numeric);
      INSERT INTO pacjenci VALUES (1, 'A', 'A', '1', '600'), (2, 'B', 'B', '2', '601'); INSERT INTO lekarze VALUES (1, 'E', 'L', 'i');
      INSERT INTO wizyty VALUES (1, 1, 1, 'x'), (2, 2, 1, 'x'); INSERT INTO dokumentacja VALUES (1, 1, 1, 'J06', 'o'), (2, 2, 2, 'J07', 'o');
      INSERT INTO recepty VALUES (1, 1, '123', '[]'), (2, 2, '1', '[]'); INSERT INTO osoby_upowaznione VALUES (1, 1, 'J', '602'); INSERT INTO faktury VALUES (1, 1, 1, 'F/1', 100);`,
    others: {
      wizyty: ['true', 2],
      dokumentacja: ['true', 2],
      recepty: ['true', 2],
      lekarze: ['true', 1],
      faktury: ['true', 1],
    },
  },
  'a program for companies': {
    people: 'users',
    questions: 0,
    refused: true,
    ddl: `
      CREATE TABLE tenants (id int PRIMARY KEY, name text, owner_id int);
      CREATE TABLE users (id int PRIMARY KEY, tenant_id int NOT NULL REFERENCES tenants (id), email text, full_name text, invited_by int REFERENCES users (id));
      ALTER TABLE tenants ADD FOREIGN KEY (owner_id) REFERENCES users (id);
      CREATE TABLE projects (id int PRIMARY KEY, tenant_id int NOT NULL REFERENCES tenants (id), name text, created_by int REFERENCES users (id), updated_by int REFERENCES users (id));
      CREATE TABLE tasks (id int PRIMARY KEY, project_id int NOT NULL REFERENCES projects (id), title text, created_by int REFERENCES users (id), assignee_id int REFERENCES users (id));
      CREATE TABLE comments (id int PRIMARY KEY, task_id int NOT NULL REFERENCES tasks (id), author_id int NOT NULL REFERENCES users (id), body text);
      CREATE TABLE files (id int PRIMARY KEY, project_id int REFERENCES projects (id), uploaded_by int REFERENCES users (id), name text);
      CREATE TABLE sessions (id int PRIMARY KEY, user_id int NOT NULL REFERENCES users (id), ip inet);
      CREATE TABLE audit_log (id int PRIMARY KEY, tenant_id int REFERENCES tenants (id), actor_id int REFERENCES users (id), payload jsonb);
      CREATE TABLE invoices (id int PRIMARY KEY, tenant_id int NOT NULL REFERENCES tenants (id), number text);
      INSERT INTO tenants VALUES (1, 'F', NULL); INSERT INTO users VALUES (1, 1, 'a@example.test', 'A', NULL), (2, 1, 'b@example.test', 'B', 1); UPDATE tenants SET owner_id = 2;
      INSERT INTO projects VALUES (1, 1, 'P1', 1, 1), (2, 1, 'P2', 2, 1); INSERT INTO tasks VALUES (1, 1, 't', 1, 2), (2, 2, 't2', 2, 1); INSERT INTO comments VALUES (1, 1, 2, 'b'), (2, 2, 1, 'a');
      INSERT INTO files VALUES (1, 1, 1, 'u.pdf'); INSERT INTO sessions VALUES (1, 1, '10.0.0.1'); INSERT INTO audit_log VALUES (1, 1, 1, '{}'); INSERT INTO invoices VALUES (1, 1, 'I-1');`,
    others: {
      projects: ['true', 2],
      tasks: ['true', 2],
      comments: ['true', 2],
      files: ['true', 1],
      invoices: ['true', 1],
      tenants: ['true', 1],
      users: ['id = 2', 1],
    },
  },
  'a loyalty programme': {
    people: 'czlonkowie',
    questions: 1,
    ddl: `
      CREATE TABLE czlonkowie (id int PRIMARY KEY, email text, telefon text, polecony_przez int REFERENCES czlonkowie (id) ON DELETE CASCADE);
      CREATE TABLE punkty (id int PRIMARY KEY, czlonek_id int NOT NULL REFERENCES czlonkowie (id) ON DELETE CASCADE, ile int, powod text);
      CREATE TABLE polecenia (id int PRIMARY KEY, polecajacy_id int NOT NULL REFERENCES czlonkowie (id), polecony_id int NOT NULL REFERENCES czlonkowie (id), bonus int);
      CREATE TABLE przelewy_punktow (id int PRIMARY KEY, od_id int REFERENCES czlonkowie (id), do_id int REFERENCES czlonkowie (id), ile int);
      CREATE TABLE nagrody (id int PRIMARY KEY, nazwa text, koszt int);
      CREATE TABLE odbiory (id int PRIMARY KEY, czlonek_id int REFERENCES czlonkowie (id), nagroda_id int REFERENCES nagrody (id), adres text);
      INSERT INTO czlonkowie VALUES (1, 'a@example.test', '600', NULL), (2, 'b@example.test', '601', 1), (3, 'c@example.test', '602', 2);
      INSERT INTO punkty VALUES (1, 1, 10, 'x'), (2, 2, 20, 'x'); INSERT INTO polecenia VALUES (1, 1, 2, 50), (2, 2, 3, 50);
      INSERT INTO przelewy_punktow VALUES (1, 1, 2, 5), (2, 2, 3, 5); INSERT INTO nagrody VALUES (1, 'k', 10); INSERT INTO odbiory VALUES (1, 1, 1, 'x'), (2, 2, 1, 'y');`,
    others: {
      czlonkowie: ['id > 1', 2],
      punkty: ['czlonek_id = 2', 1],
      polecenia: ['true', 2],
      przelewy_punktow: ['true', 2],
      odbiory: ['czlonek_id = 2', 1],
      nagrody: ['true', 1],
    },
  },
  'a newsletter': {
    people: 'subskrybenci',
    questions: 0,
    ddl: `
      CREATE TABLE subskrybenci (id int PRIMARY KEY, email text NOT NULL, imie text);
      CREATE TABLE kampanie (id int PRIMARY KEY, tytul text, tresc text);
      CREATE TABLE wysylki (id int PRIMARY KEY, kampania_id int NOT NULL REFERENCES kampanie (id), subskrybent_id int NOT NULL REFERENCES subskrybenci (id), otwarto timestamptz);
      INSERT INTO subskrybenci VALUES (1, 'a@example.test', 'A'), (2, 'b@example.test', 'B'); INSERT INTO kampanie VALUES (1, 't', 't'); INSERT INTO wysylki VALUES (1, 1, 1, now()), (2, 1, 2, now());`,
    others: { wysylki: ['subskrybent_id = 2', 1], kampanie: ['true', 1] },
  },
};

let harness: PgHarness;
const dir = mkdtempSync(join(tmpdir(), 'stonekeep-shops-'));
beforeAll(async () => {
  harness = await startHarness();
}, 60_000);
afterAll(async () => {
  await harness.stop();
  rmSync(dir, { recursive: true, force: true });
});

describe.each(Object.entries(SHOPS))('%s', (_name, shop) => {
  it.each(['', 'tak', 'nie', '1', '2', '3'])('answers %j to everything', async (answer) => {
    const url = await harness.newDatabase();
    await sql(url, shop.ddl);
    const file = join(dir, 'stonekeep.connector.yaml');
    writeFileSync(
      file,
      `version: 1\nconnector: postgres\nsubject: { table: ${shop.people}, key: id }\n${shop.rules ?? ''}`,
    );
    const asked: string[] = [];
    let out = '';
    const io: Io = {
      stdout: (t) => (out += t),
      stderr: (t) => (out += t),
      cwd: dir,
      env: { STONEKEEP_DATABASE_URL: url, KTO: '1' },
      ask: (q) => {
        if (q.startsWith('Zapisać je?')) return Promise.resolve('tak');
        const last = q.includes('Wykonać dokładnie');
        if (!last) asked.push(q);
        return Promise.resolve(last ? 'tak' : answer);
      },
    };
    const run = async (...more: string[]): Promise<number> => {
      const from = out.length;
      const code = await main(
        ['delete', '--subject-env', 'KTO', '--apply', ...more, '--connector', file],
        io,
      );
      expect(notCarriedOut(['delete', '--apply'], code, out.slice(from))).toBeUndefined();
      return code;
    };
    const config = readFileSync(file, 'utf8');
    const code = await run();
    const left = async (table: string, where: string): Promise<number> =>
      (await sql<{ n: number }>(url, `SELECT count(*)::int AS n FROM ${table} WHERE ${where}`))[0]
        ?.n ?? -1;

    // "tak" and "nie" are no number, and "3" is none where there are two answers: the command ends, every row
    // is still there, and no word of it was kept as an answer.
    if (['tak', 'nie'].includes(answer) && asked.length > 0) {
      expect(out).toContain('Przerwano.');
      expect(readFileSync(file, 'utf8')).toBe(config);
    }
    if (out.includes('Przerwano.')) {
      expect(['tak', 'nie', '3']).toContain(answer);
      expect(code).toBe(5);
      expect(await left(shop.people, 'id = 1')).toBe(1);
      for (const [table, [where, rows]] of Object.entries(shop.others))
        expect([table, await left(table, where)]).toEqual([table, rows]);
      return;
    }

    const deletes = answer === '2';
    if (!deletes)
      for (const [table, [where, rows]] of Object.entries(shop.others))
        expect([table, await left(table, where)]).toEqual([table, rows]);
    // Other people themselves stay whatever is answered.
    expect(await left(shop.people, 'id <> 1')).toBeGreaterThan(0);

    if (shop.refused) {
      expect(code).toBe(5);
      expect(out).toContain('--mode anonymize');
    } else expect(code).toBe(0);
    if (answer === '') expect(asked).toHaveLength(shop.questions);
    // A record that a key gives to her is no place for a person to look at.
    if (shop.rules !== undefined) expect(out).not.toContain('może cudze');

    // The way on is always open: her own row can be cleared where it had to stay.
    if ((await left(shop.people, 'id = 1')) > 0) {
      expect(out).toContain('--mode anonymize');
      // her row is there, so no line may say that nothing was found
      expect(out).not.toMatch(new RegExp(`${shop.people} +sprawdzono, brak danych`));
      const cleared = await run('--mode', 'anonymize');
      // A word is no answer to its questions; and whoever answers "nie wiem" about a place is told that the
      // cleaning waits, because nothing would find the place after it.
      const waits = out.includes('czyszczenie nie ruszy, dopóki tego nie rozstrzygniesz');
      expect(cleared).toBe(out.includes('Przerwano.') || (waits && answer !== '2') ? 5 : 0);
      if (cleared !== 0 && !waits) expect(['tak', 'nie', '3']).toContain(answer);
      // Her card is as it was, so the same command with an answer still finds everything.
      if (cleared !== 0) expect(await left(shop.people, 'id = 1')).toBe(1);
    }
  });
});

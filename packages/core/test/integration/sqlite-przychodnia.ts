/**
 * A small clinic, invented, in SQL that PostgreSQL and SQLite both take. It is made of the cases in which a
 * careless deletion takes somebody else's row along: two people with one e-mail, one phone and one address, a
 * visit that belongs to two patients, a table without any key that holds her e-mail beside another person's,
 * free text that names her, and a number that is her phone by its digits.
 */
export const PRZYCHODNIA_SQL = `
CREATE TABLE pacjenci (
  id        INTEGER PRIMARY KEY,
  email     TEXT NOT NULL,
  imie      TEXT NOT NULL,
  nazwisko  TEXT NOT NULL,
  telefon   TEXT,
  ulica     TEXT,
  pesel     TEXT
);
CREATE TABLE wizyty (
  id          INTEGER PRIMARY KEY,
  pacjent_id  INTEGER NOT NULL REFERENCES pacjenci (id),
  termin      TEXT NOT NULL,
  rozpoznanie TEXT
);
CREATE TABLE opiekunowie_wizyt (
  wizyta_id  INTEGER NOT NULL REFERENCES wizyty (id),
  pacjent_id INTEGER NOT NULL REFERENCES pacjenci (id),
  PRIMARY KEY (wizyta_id, pacjent_id)
);
CREATE TABLE recepty (
  id        INTEGER PRIMARY KEY,
  wizyta_id INTEGER NOT NULL REFERENCES wizyty (id) ON DELETE CASCADE,
  lek       TEXT NOT NULL
);
CREATE TABLE rachunki (
  id          INTEGER PRIMARY KEY,
  pacjent_id  INTEGER REFERENCES pacjenci (id),
  nabywca     TEXT,
  kwota_gr    INTEGER NOT NULL
);
CREATE TABLE powiadomienia (
  email  TEXT,
  tresc  TEXT
);
CREATE TABLE dziennik (
  id    INTEGER PRIMARY KEY,
  wpis  TEXT NOT NULL
);
CREATE TABLE centrala (
  id          INTEGER PRIMARY KEY,
  numer       INTEGER NOT NULL,
  polaczenia  INTEGER NOT NULL
);

INSERT INTO pacjenci (id, email, imie, nazwisko, telefon, ulica, pesel) VALUES
  (1, 'halina.wrobel@poczta-wymyslona.example', 'Halina', 'Wróbel', '+48 601 202 303', 'ul. Lipowa 4/7, Rumia', '90010112345'),
  (2, 'halina.wrobel@poczta-wymyslona.example', 'Zenon', 'Wróbel', '+48 601 202 303', 'ul. Lipowa 4/7, Rumia', '88020254321'),
  (3, 'igor.sowa@poczta-wymyslona.example', 'Igor', 'Sowa', '+48 512 000 111', 'ul. Polna 2, Reda', '79030398765'),
  (4, 'ewa.czajka@poczta-wymyslona.example', 'Ewa', 'Czajka', NULL, NULL, NULL);
INSERT INTO wizyty (id, pacjent_id, termin, rozpoznanie) VALUES
  (10, 1, '2026-03-02 09:00', 'kontrola'),
  (11, 1, '2026-04-12 11:30', 'szczepienie'),
  (12, 2, '2026-04-12 12:00', 'kontrola'),
  (13, 3, '2026-05-20 08:15', 'porada');
INSERT INTO opiekunowie_wizyt (wizyta_id, pacjent_id) VALUES (11, 2), (13, 1), (12, 3);
INSERT INTO recepty (id, wizyta_id, lek) VALUES (20, 10, 'witamina D'), (21, 11, 'szczepionka'), (22, 13, 'syrop');
INSERT INTO rachunki (id, pacjent_id, nabywca, kwota_gr) VALUES
  (30, 1, 'Halina Wróbel', 15000), (31, 2, 'Zenon Wróbel', 9000), (32, NULL, 'Igor Sowa', 4000);
INSERT INTO powiadomienia (email, tresc) VALUES
  ('halina.wrobel@poczta-wymyslona.example', 'Przypomnienie o wizycie'),
  ('igor.sowa@poczta-wymyslona.example', 'Przypomnienie o wizycie'),
  ('IGOR.SOWA@poczta-wymyslona.example', 'Wyniki do odbioru');
INSERT INTO dziennik (id, wpis) VALUES
  (40, 'Dzwonił igor.sowa@poczta-wymyslona.example, prosi o zmianę terminu'),
  (41, 'Pacjentka z numerem 601202303 odwołała wizytę'),
  (42, 'Zamówiono rękawiczki');
INSERT INTO centrala (id, numer, polaczenia) VALUES (50, 512000111, 3), (51, 601202303, 9), (52, 585550000, 1);
`;

export const PRZYCHODNIA_YAML = (connector: string): string => `version: 1
connector: ${connector}
subject:
  table: pacjenci
  key: id
tables:
  rachunki:
    retain:
      reason: Rachunki przechowuje się pięć lat (wymyślona reguła testu)
      reference: null
      anonymize: [nabywca]
`;

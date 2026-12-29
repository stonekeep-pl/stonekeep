PRAGMA foreign_keys=OFF;
BEGIN TRANSACTION;
CREATE TABLE pacjenci (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  imie TEXT NOT NULL,
  nazwisko TEXT NOT NULL,
  pesel TEXT UNIQUE,
  telefon TEXT,
  email TEXT,
  uwagi
);
INSERT INTO pacjenci VALUES(1,'Ewa','Zmyślona','00000000000','500100200','ewa@example.test',NULL);
CREATE TABLE IF NOT EXISTS "wizyty" (
	"id"	INTEGER NOT NULL,
	"pacjent_id"	INTEGER NOT NULL,
	"termin"	TEXT NOT NULL,
	"rozpoznanie"	TEXT,
	"zalecenia"	TEXT,
	"koszt"	REAL DEFAULT 0.0,
	FOREIGN KEY("pacjent_id") REFERENCES "pacjenci"("id") ON DELETE CASCADE,
	PRIMARY KEY("id")
);
CREATE TABLE [lekarze] ([id] INTEGER PRIMARY KEY, [imie] TEXT, [nazwisko] TEXT, [numer_pwz] TEXT, [telefon sluzbowy] TEXT);
CREATE TABLE `recepty` (
  `id` INTEGER PRIMARY KEY,
  `wizyta_id` INTEGER REFERENCES wizyty(id),
  `lek` TEXT,
  `dawkowanie` TEXT,
  `kod_dostepu` INTEGER
);
CREATE TABLE dostep (
  login TEXT NOT NULL,
  haslo_hash TEXT NOT NULL,
  ostatnie_ip TEXT,
  PRIMARY KEY (login)
) WITHOUT ROWID;
CREATE TABLE pomiary (
  pacjent_id INT,
  kiedy TEXT,
  cisnienie_skurczowe INT,
  cisnienie_rozkurczowe INT,
  waga REAL,
  bmi REAL AS (waga / 3.0) VIRTUAL,
  key TEXT,
  "index" INT
) STRICT;
CREATE VIRTUAL TABLE notatki_fts USING fts5(tytul, tresc, tokenize = 'unicode61');
CREATE TABLE IF NOT EXISTS 'notatki_fts_data'(id INTEGER PRIMARY KEY, block BLOB);
CREATE TABLE IF NOT EXISTS 'notatki_fts_content'(id INTEGER PRIMARY KEY, c0, c1);
CREATE VIRTUAL TABLE miejsca USING rtree(id, min_x, max_x, min_y, max_y);
DELETE FROM sqlite_sequence;
INSERT INTO sqlite_sequence VALUES('pacjenci',1);
CREATE INDEX idx_wizyty_pacjent ON wizyty (pacjent_id);
ALTER TABLE lekarze ADD COLUMN email TEXT;
ALTER TABLE lekarze RENAME COLUMN email TO email_sluzbowy;
COMMIT;

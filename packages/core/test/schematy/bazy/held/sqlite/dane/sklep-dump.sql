PRAGMA foreign_keys=OFF;
BEGIN TRANSACTION;
CREATE TABLE IF NOT EXISTS "klienci" (
	"id"	INTEGER,
	"imie"	TEXT NOT NULL,
	"nazwisko"	TEXT NOT NULL,
	"email"	TEXT UNIQUE COLLATE NOCASE,
	"telefon"	TEXT,
	"data_urodzenia"	TEXT,
	"zgoda_marketing"	INTEGER NOT NULL DEFAULT 0 CHECK("zgoda_marketing" IN (0, 1)),
	"utworzono"	TEXT DEFAULT (datetime('now')),
	PRIMARY KEY("id" AUTOINCREMENT)
);
INSERT INTO klienci VALUES(1,'Anna','Zmyślona','anna@example.test','600100200','1980-01-02',1,'2026-01-01 10:00:00');
INSERT INTO klienci VALUES(2,'Jan','Wymyślony','jan@example.test',NULL,NULL,0,'2026-01-02 11:00:00');
CREATE TABLE adresy (
  id INTEGER PRIMARY KEY,
  klient_id INTEGER NOT NULL REFERENCES klienci(id) ON DELETE CASCADE,
  ulica, nr_domu, nr_lokalu,
  kod_pocztowy TEXT,
  miasto TEXT,
  kraj TEXT DEFAULT 'PL'
);
INSERT INTO adresy VALUES(1,1,'ul. Zmyślona','1','2','00-001','Warszawa','PL');
CREATE TABLE [zamowienia] (
  [id] INTEGER PRIMARY KEY AUTOINCREMENT,
  [klient_id] INTEGER NOT NULL,
  [numer] VARCHAR(20) NOT NULL,
  [kwota_brutto] NUMERIC(10,2),
  [status] TEXT CHECK([status] IN ('nowe','opłacone','wysłane')),
  [uwagi_klienta] CLOB,
  [zlozono] DATETIME,
  FOREIGN KEY([klient_id]) REFERENCES [klienci]([id])
);
CREATE TABLE `sesje` (
  `token` TEXT NOT NULL,
  `klient_id` INTEGER,
  `adres_ip` TEXT,
  `przegladarka` TEXT,
  `wygasa` INTEGER NOT NULL,
  PRIMARY KEY (`token`)
) WITHOUT ROWID;
CREATE TABLE ustawienia (
  klucz TEXT PRIMARY KEY,
  wartosc ANY,
  zmienil TEXT
) STRICT, WITHOUT ROWID;
CREATE TABLE faktury (
  id INTEGER PRIMARY KEY,
  zamowienie_id INTEGER REFERENCES zamowienia,
  nip TEXT,
  nazwa_nabywcy TEXT,
  netto REAL,
  vat REAL,
  brutto REAL GENERATED ALWAYS AS (netto + vat) STORED,
  plik BLOB
);
CREATE VIRTUAL TABLE opinie_szukaj USING fts5(tresc, autor, content='opinie', content_rowid='id');
CREATE TABLE IF NOT EXISTS 'opinie_szukaj_data'(id INTEGER PRIMARY KEY, block BLOB);
CREATE TABLE IF NOT EXISTS 'opinie_szukaj_idx'(segid, term, pgno, PRIMARY KEY(segid, term)) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS 'opinie_szukaj_docsize'(id INTEGER PRIMARY KEY, sz BLOB);
CREATE TABLE IF NOT EXISTS 'opinie_szukaj_config'(k PRIMARY KEY, v) WITHOUT ROWID;
CREATE TABLE opinie (
  id INTEGER PRIMARY KEY,
  klient_id INTEGER,
  autor TEXT,
  tresc TEXT,
  ocena INTEGER
);
DELETE FROM sqlite_sequence;
INSERT INTO sqlite_sequence VALUES('klienci',2);
INSERT INTO sqlite_sequence VALUES('zamowienia',0);
CREATE INDEX idx_zamowienia_klient ON zamowienia(klient_id);
CREATE UNIQUE INDEX "idx_klienci_email" ON "klienci" ("email");
CREATE TRIGGER klienci_zmiana AFTER UPDATE ON klienci
BEGIN
  UPDATE klienci SET utworzono = datetime('now') WHERE id = NEW.id;
END;
CREATE VIEW v_ostatnie AS SELECT numer, zlozono FROM zamowienia ORDER BY zlozono DESC;
COMMIT;

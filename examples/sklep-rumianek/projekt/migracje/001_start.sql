-- PRZYKŁAD (dane wymyślone): Sklep medyczny Rumianek. Sprzedaje wyroby medyczne, także na zlecenie
-- z refundacją NFZ. Zlecenie zawiera PESEL pacjenta i rozpoznanie, czyli dane o zdrowiu.
CREATE TABLE klienci (
  id            BIGSERIAL PRIMARY KEY,
  email         VARCHAR(255) NOT NULL UNIQUE,
  imie          VARCHAR(80)  NOT NULL,
  nazwisko      VARCHAR(120) NOT NULL,
  telefon       VARCHAR(20),
  haslo_hash    VARCHAR(255) NOT NULL
);

CREATE TABLE zamowienia (
  id             BIGSERIAL PRIMARY KEY,
  klient_id      BIGINT NOT NULL REFERENCES klienci (id),
  adres_dostawy  VARCHAR(255) NOT NULL,
  telefon_kontaktowy VARCHAR(20),
  kwota_grosze   INTEGER NOT NULL,
  zlozono        TIMESTAMPTZ NOT NULL
);

CREATE TABLE zlecenia_nfz (
  id               BIGSERIAL PRIMARY KEY,
  zamowienie_id    BIGINT NOT NULL REFERENCES zamowienia (id),
  pesel_pacjenta   CHAR(11) NOT NULL,
  imie_nazwisko_pacjenta VARCHAR(200) NOT NULL,
  rozpoznanie_choroby    VARCHAR(255) NOT NULL,
  numer_zlecenia   VARCHAR(40) NOT NULL
);

CREATE TABLE newsletter (
  id     BIGSERIAL PRIMARY KEY,
  email  VARCHAR(255) NOT NULL UNIQUE
);

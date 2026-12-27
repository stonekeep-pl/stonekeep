-- BigQuery: zbiór danych sklepu
CREATE SCHEMA IF NOT EXISTS `sklep-rumianek.sprzedaz` OPTIONS(location="EU");

CREATE TABLE `sklep-rumianek.sprzedaz.klienci`
(
  klient_id INT64 NOT NULL OPTIONS(description="identyfikator klienta"),
  imie STRING,
  nazwisko STRING,
  email STRING OPTIONS(description="adres e-mail do faktur"),
  telefon STRING(20),
  data_urodzenia DATE,
  adres STRUCT<
    ulica STRING,
    nr_domu STRING,
    kod_pocztowy STRING,
    miasto STRING,
    wspolrzedne STRUCT<szer FLOAT64, dlug FLOAT64>
  >,
  zgody ARRAY<STRUCT<rodzaj STRING, udzielona TIMESTAMP, adres_ip STRING>>,
  etykiety ARRAY<STRING>,
  utworzono TIMESTAMP DEFAULT CURRENT_TIMESTAMP(),
  PRIMARY KEY (klient_id) NOT ENFORCED
)
PARTITION BY DATE(utworzono)
CLUSTER BY nazwisko
OPTIONS(
  description="klienci sklepu, jeden wiersz na osobę",
  labels=[("dane", "osobowe")]
);

CREATE OR REPLACE TABLE sprzedaz.zamowienia (
  zamowienie_id STRING NOT NULL,
  klient_id INT64,
  zlozono DATETIME,
  kwota NUMERIC(10, 2),
  waluta STRING DEFAULT 'PLN',
  dostawa STRUCT<odbiorca STRING, telefon STRING, paczkomat STRING> OPTIONS(description="dane do wysyłki"),
  pozycje ARRAY<STRUCT<sku STRING, nazwa STRING, ilosc INT64, cena BIGNUMERIC>>,
  notatka_klienta STRING,
  dane_platnosci JSON,
  paragon BYTES
)
PARTITION BY DATE(zlozono)
OPTIONS(partition_expiration_days=730, require_partition_filter=TRUE);

CREATE TABLE IF NOT EXISTS `sprzedaz.newsletter` (
  email STRING NOT NULL,
  zapisano TIMESTAMP,
  zrodlo STRING,
  ip_zapisu STRING,
  wypisano BOOL
);

ALTER TABLE `sprzedaz.newsletter` ADD COLUMN IF NOT EXISTS imie STRING OPTIONS(description="imię z formularza");
ALTER TABLE sprzedaz.zamowienia DROP COLUMN paragon;
ALTER TABLE sprzedaz.zamowienia RENAME COLUMN notatka_klienta TO uwagi;

CREATE OR REPLACE VIEW sprzedaz.v_obroty AS
SELECT klient_id, SUM(kwota) AS obrot FROM sprzedaz.zamowienia GROUP BY klient_id;

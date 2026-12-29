CREATE TABLE `szkola-zmyslona.dziennik.uczniowie` (
  uczen_id INT64 NOT NULL,
  imie STRING(60),
  nazwisko STRING(80) OPTIONS(description="nazwisko ucznia"),
  pesel STRING,
  data_urodzenia DATE,
  adres STRUCT<ulica STRING, miasto STRING, kod STRING>,
  opiekunowie ARRAY<STRUCT<imie_i_nazwisko STRING, telefon STRING, email STRING>>,
  jezyki ARRAY<STRING>,
  zdrowie STRUCT<
    alergie ARRAY<STRING>,
    kontakt_awaryjny STRUCT<kto STRING, telefon STRING>
  > OPTIONS(description="karta zdrowia"),
  zdjecie BYTES,
  aktywny BOOL
)
OPTIONS(description="uczniowie");

CREATE OR REPLACE TABLE dziennik.oceny
(
  ocena_id STRING NOT NULL,
  uczen_id INT64 NOT NULL,
  przedmiot STRING,
  ocena NUMERIC(3, 1),
  uwaga STRING,
  wystawil STRUCT<login STRING, imie_i_nazwisko STRING>,
  wystawiono TIMESTAMP
)
PARTITION BY TIMESTAMP_TRUNC(wystawiono, MONTH)
CLUSTER BY uczen_id;

CREATE TABLE dziennik.frekwencja (
  uczen_id INT64,
  dzien DATE,
  obecny BOOL,
  powod STRING,
  lokalizacja GEOGRAPHY,
  metadane JSON
);

ALTER TABLE dziennik.frekwencja ADD COLUMN zwolnienie STRUCT<wystawil STRING, od DATE, do DATE>;
ALTER TABLE dziennik.oceny DROP COLUMN IF EXISTS uwaga;
ALTER TABLE dziennik.frekwencja ALTER COLUMN powod SET OPTIONS (description="powód nieobecności");
CREATE TABLE dziennik.uczniowie_kopia CLONE `szkola-zmyslona.dziennik.uczniowie`;
CREATE TABLE dziennik.absolwenci LIKE dziennik.oceny;

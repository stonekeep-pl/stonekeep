CREATE TABLE klienci (
    id              SERIAL PRIMARY KEY,
    imie            VARCHAR(80)  NOT NULL,
    nazwisko        VARCHAR(120) NOT NULL,
    email           VARCHAR(255) NOT NULL UNIQUE,
    telefon         VARCHAR(20),
    pesel           CHAR(11),
    data_urodzenia  DATE,
    utworzono       TIMESTAMP NOT NULL DEFAULT now()
);

CREATE TABLE adresy (
    id            SERIAL PRIMARY KEY,
    klient_id     INTEGER NOT NULL REFERENCES klienci (id) ON DELETE CASCADE,
    ulica         VARCHAR(160) NOT NULL,
    miasto        VARCHAR(80)  NOT NULL,
    kod_pocztowy  VARCHAR(6)   NOT NULL
);

CREATE TABLE zamowienia (
    id          SERIAL PRIMARY KEY,
    klient_id   INTEGER NOT NULL REFERENCES klienci (id),
    numer       VARCHAR(20) NOT NULL UNIQUE,
    status      VARCHAR(20) NOT NULL DEFAULT 'nowe',
    kwota       NUMERIC(10, 2) NOT NULL,
    utworzono   TIMESTAMP NOT NULL DEFAULT now()
);

CREATE TABLE zwroty (
    id             SERIAL PRIMARY KEY,
    zamowienie_id  INTEGER NOT NULL REFERENCES zamowienia (id),
    iban           VARCHAR(34) NOT NULL,
    kwota          NUMERIC(10, 2) NOT NULL,
    status         VARCHAR(20) NOT NULL DEFAULT 'oczekuje'
);

CREATE TABLE archiwum_klientow (
    id              SERIAL PRIMARY KEY,
    klient_id       INTEGER NOT NULL,
    email           VARCHAR(255) NOT NULL,
    zarchiwizowano  TIMESTAMP NOT NULL DEFAULT now()
);

CREATE INDEX zamowienia_status_idx ON zamowienia (status);

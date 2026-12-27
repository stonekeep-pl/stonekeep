CREATE TABLE dluznicy (
    id BIGSERIAL PRIMARY KEY,
    imie TEXT NOT NULL,
    nazwisko TEXT NOT NULL,
    pesel CHAR(11),
    email TEXT,
    telefon TEXT,
    adres TEXT,
    nr_konta VARCHAR(34)
);

CREATE TABLE naleznosci (
    id BIGSERIAL PRIMARY KEY,
    dluznik_id BIGINT NOT NULL REFERENCES dluznicy (id),
    numer VARCHAR(30) NOT NULL,
    kwota NUMERIC(12, 2) NOT NULL,
    waluta CHAR(3) NOT NULL DEFAULT 'PLN',
    status VARCHAR(20) NOT NULL DEFAULT 'otwarta',
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE wezwania (
    id BIGSERIAL PRIMARY KEY,
    naleznosc_id BIGINT NOT NULL REFERENCES naleznosci (id),
    status VARCHAR(20) NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

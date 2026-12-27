CREATE TABLE subskrybenci (
    id SERIAL PRIMARY KEY,
    email VARCHAR(255) NOT NULL UNIQUE,
    imie VARCHAR(80),
    status VARCHAR(20) NOT NULL DEFAULT 'oczekuje',
    adres_ip INET,
    created_at TIMESTAMP NOT NULL DEFAULT now()
);

CREATE TABLE kampanie (
    id SERIAL PRIMARY KEY,
    numer VARCHAR(20) NOT NULL,
    status VARCHAR(20) NOT NULL,
    liczba INTEGER NOT NULL DEFAULT 0,
    created_at TIMESTAMP NOT NULL DEFAULT now()
);

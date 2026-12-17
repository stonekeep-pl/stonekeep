-- Schemat sklepu (dane wymyślone). Tabele: klienci, zamówienia, faktury, newsletter.
-- Faktura ma własne dane nabywcy: dokument księgowy żyje własnym życiem.

CREATE TABLE users (
  id            integer PRIMARY KEY,
  email         text NOT NULL UNIQUE,
  imie_nazwisko text NOT NULL,
  telefon       varchar(32),
  created_at    timestamptz NOT NULL DEFAULT now()
);

-- user_id bez NOT NULL: po anonimizacji zamówienie zostaje bez powiązania z klientem.
CREATE TABLE orders (
  id           integer PRIMARY KEY,
  user_id      integer REFERENCES users (id),
  adres_dostawy text NOT NULL,
  kwota        integer NOT NULL, -- w groszach
  status       text NOT NULL,
  created_at   timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE invoices (
  id              integer PRIMARY KEY,
  order_id        integer REFERENCES orders (id),
  numer           text NOT NULL UNIQUE,
  nabywca_nazwa   text NOT NULL,
  nabywca_adres   text NOT NULL,
  nabywca_nip     varchar(10),
  wystawiona      date NOT NULL
);

-- Profil newsletteru znika razem z klientem.
CREATE TABLE newsletter (
  id       integer PRIMARY KEY,
  user_id  integer REFERENCES users (id) ON DELETE CASCADE,
  email    text NOT NULL,
  zgoda_od timestamptz NOT NULL
);

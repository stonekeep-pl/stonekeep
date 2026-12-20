-- Wydanie B. Trzy nowe kolumny: dwie widać po nazwie, trzecia może zawierać cokolwiek.
ALTER TABLE users ADD COLUMN pesel varchar(11);
ALTER TABLE orders ADD COLUMN telefon_odbiorcy varchar(32);
ALTER TABLE orders ADD COLUMN uwagi text;

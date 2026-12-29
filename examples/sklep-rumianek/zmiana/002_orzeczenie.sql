-- PRZYKŁAD zmiany w kodzie: programista dodaje do zlecenia stopień niepełnosprawności (potrzebny do
-- wyższego limitu refundacji) i numer rachunku do zwrotu nadpłaty. Żadna tabela nie zmienia nazwy.
ALTER TABLE zlecenia_nfz ADD COLUMN stopien_niepelnosprawnosci VARCHAR(40);
ALTER TABLE zlecenia_nfz ADD COLUMN numer_rachunku_bankowego VARCHAR(34);

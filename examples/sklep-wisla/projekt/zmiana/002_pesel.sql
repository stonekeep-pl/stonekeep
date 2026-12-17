-- Pull request: dodaje numer PESEL do klientów. Cel nie został podany.
ALTER TABLE users ADD COLUMN numer_pesel varchar(11);

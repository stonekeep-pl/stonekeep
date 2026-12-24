-- Dane wymyślone. Klient ma ten sam numer 1 co klient Sklepu Wisła, a to dwie różne osoby.
INSERT INTO users (id, email, imie_nazwisko, telefon, created_at) VALUES
  (1, 'bogumil.falinski@example.test', 'Bogumił Faliński', '+48 000 000 393', '2025-10-02T09:00:00Z');
INSERT INTO orders (id, user_id, adres_dostawy, kwota, status, created_at) VALUES
  (1, 1, 'ul. Zmyślona 8, 00-003 Falowo', 5200, 'zrealizowane', '2026-05-04T10:00:00Z');
INSERT INTO invoices (id, order_id, numer, nabywca_nazwa, nabywca_adres, nabywca_nip, wystawiona) VALUES
  (1, 1, 'FV/FALA/2026/0001', 'Bogumił Faliński', 'ul. Zmyślona 8, 00-003 Falowo', NULL, '2026-05-05');
INSERT INTO newsletter (id, user_id, email, zgoda_od) VALUES
  (1, 1, 'bogumil.falinski@example.test', '2026-01-11T10:00:00Z');

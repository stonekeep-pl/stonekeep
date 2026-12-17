-- Dane wymyślone. Adresy e-mail w domenie zarezerwowanej example.test, telefony i NIP nieprawdziwe.
-- Każda wartość osobowa jest unikalna, żeby test mógł ją wyszukać w plikach wyjściowych.

INSERT INTO users (id, email, imie_nazwisko, telefon, created_at) VALUES
  (1, 'teodozja.krzemieniecka@example.test', 'Teodozja Krzemieniecka', '+48 000 000 191', '2025-11-03T09:00:00Z'),
  (2, 'wiktoria.pietruszka@example.test', 'Wiktoria Pietruszka-Lasek', '+48 000 000 292', '2025-12-08T09:00:00Z');

INSERT INTO orders (id, user_id, adres_dostawy, kwota, status, created_at) VALUES
  (1, 1, 'ul. Fikcyjna 13/7, 00-001 Wymyślin', 18990, 'zrealizowane', '2026-03-12T10:00:00Z'),
  (2, 1, 'ul. Fikcyjna 13/7, 00-001 Wymyślin', 4500, 'zrealizowane', '2026-06-20T10:00:00Z'),
  (3, 2, 'ul. Nieistniejąca 4, 00-002 Nigdzieniec', 27900, 'zrealizowane', '2026-04-30T10:00:00Z');

INSERT INTO invoices (id, order_id, numer, nabywca_nazwa, nabywca_adres, nabywca_nip, wystawiona) VALUES
  (1, 1, 'FV/WISLA/2026/0001', 'Teodozja Krzemieniecka', 'ul. Fikcyjna 13/7, 00-001 Wymyślin', '6000000010', '2026-03-14'),
  (2, 3, 'FV/WISLA/2026/0002', 'Wiktoria Pietruszka-Lasek', 'ul. Nieistniejąca 4, 00-002 Nigdzieniec', '2000000002', '2026-05-02');

INSERT INTO newsletter (id, user_id, email, zgoda_od) VALUES
  (1, 1, 'teodozja.krzemieniecka@example.test', '2026-01-20T10:00:00Z'),
  (2, 2, 'wiktoria.pietruszka@example.test', '2026-02-11T12:30:00Z');

# Informacja o przetwarzaniu danych osobowych: Sklep Wisła

Przykład z danymi wymyślonymi. Administratorem jest Sklep Wisła (przykład).
Odwołania w nawiasach, w postaci tabela.kolumna, pokazują Stonekeepowi, o jakie pola chodzi. Są propozycją,
którą potwierdza człowiek.

## Cele przetwarzania

- Obsługa konta klienta i kontakt w sprawie zamówienia (`users.email`, `users.imie_nazwisko`).
- Dostawa zamówienia (`orders.adres_dostawy`, `users.telefon`).
- Wystawienie faktury (`invoices.nabywca_nazwa`, `invoices.nabywca_adres`, `invoices.nabywca_nip`).
- Wysyłka newslettera (`newsletter.email`).

## Odbiorcy danych

- Kurier DPD – dostawa zamówień (`orders.adres_dostawy`, `users.telefon`)
- Operator płatności PayU – obsługa płatności (`orders.adres_dostawy`, `users.telefon`)
- Biuro rachunkowe Nowak – prowadzenie ksiąg (`invoices.nabywca_nazwa`, `invoices.nabywca_adres`, `invoices.nabywca_nip`)
- Dane z listy wysyłkowej nie trafiają do innych odbiorców (`newsletter.email`).

## Okres przechowywania

- Dane zamówienia: 3 lata (`orders.adres_dostawy`).
- Faktury: do upływu terminu przedawnienia zobowiązania podatkowego, zwykle 5 lat od końca roku, w którym upłynął termin płatności podatku, przykład (`invoices.nabywca_nazwa`, `invoices.nabywca_adres`, `invoices.nabywca_nip`).
- Adres na liście wysyłkowej: 400 dni po ostatniej wysyłce (`newsletter.email`).

# Informacja o przetwarzaniu danych: Sklep Wisła

Przykład z danymi wymyślonymi.

## Cele przetwarzania

- Obsługa konta i kontakt w sprawie zamówienia (`users.email`).
- Umowa sprzedaży (`users.imie_nazwisko`).
- Dostawa zamówienia (`orders.adres_dostawy`, `users.telefon`).
- Wystawienie faktury (`invoices.nabywca_nazwa`, `invoices.nabywca_adres`, `invoices.nabywca_nip`).
- Wysyłka newslettera (`newsletter.email`).

## Odbiorcy danych

- Kurier Bałtyk – dostawa zamówień (`orders.adres_dostawy`, `users.telefon`)

## Okres przechowywania

- Dane zamówienia: 3 lata (`orders.adres_dostawy`).
- Faktury: 5 lat, licząc od końca roku wystawienia (`invoices.nabywca_nazwa`, `invoices.nabywca_adres`, `invoices.nabywca_nip`).
- Adres na liście wysyłkowej: 400 dni po ostatniej wysyłce (`newsletter.email`).

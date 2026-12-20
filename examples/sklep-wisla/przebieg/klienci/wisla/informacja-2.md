# Informacja o przetwarzaniu danych: Sklep Wisła

Przykład z danymi wymyślonymi.

## Cele przetwarzania

- Obsługa konta i kontakt w sprawie zamówienia (`users.email`).
- Umowa sprzedaży i zapłata (`users.imie_nazwisko`, `orders.kwota`).
- Dostawa zamówienia (`orders.adres_dostawy`, `users.telefon`).
- Telefon do osoby, która odbiera paczkę (`orders.telefon_odbiorcy`).
- Wystawienie faktury (`invoices.numer`, `invoices.wystawiona`, `invoices.nabywca_nazwa`, `invoices.nabywca_adres`, `invoices.nabywca_nip`).
- Wysyłka newslettera (`newsletter.email`).

## Odbiorcy danych

- Kurier Bałtyk – dostawa zamówień (`orders.adres_dostawy`, `users.telefon`, `orders.telefon_odbiorcy`)

## Okres przechowywania

- Dane zamówienia: 3 lata (`orders.adres_dostawy`, `orders.kwota`).
- Telefon odbiorcy paczki: 1 rok od dostawy (`orders.telefon_odbiorcy`).
- Faktury: do upływu terminu przedawnienia zobowiązania podatkowego, zwykle 5 lat od końca roku, w którym upłynął termin płatności podatku, przykład (`invoices.numer`, `invoices.wystawiona`, `invoices.nabywca_nazwa`, `invoices.nabywca_adres`, `invoices.nabywca_nip`).
- Adres na liście wysyłkowej: 400 dni po ostatniej wysyłce (`newsletter.email`).

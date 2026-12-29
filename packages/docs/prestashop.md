# PrestaShop: co sklep wie o jednej osobie

Stonekeep czyta bazę PrestaShop i pokazuje, gdzie są dane jednej osoby. Może zrobić ich kopię (art. 15).
**Niczego w sklepie nie usuwa**, także z `--apply`: PrestaShop trzyma dane również w plikach i pamięci
podręcznej, więc usuwa się je narzędziem sklepu. Stonekeep pokazuje, co to narzędzie zostawiło.

> Sprawdzone na prawdziwej instalacji **PrestaShop 8.2.9**, MariaDB 11.4.14 i PHP 8.3.37 w systemie Windows,
> ze zmyślonymi klientami, z modułami `psgdpr`, `ps_emailsubscription`, `productcomments` i `ps_emailalerts`
> oraz z dwoma sklepami w jednej instalacji (`tools/shop-proof/presta.mjs`). Innych wersji i żywego sklepu nie
> sprawdzono.

## Jak zacząć

Konto do bazy z prawem tylko do odczytu wystarczy: [mysql.md](mysql.md#pierwsze-uruchomienie).

```bash
npm install --save-dev mysql2@3 @faker-js/faker@10
export STONEKEEP_DATABASE_URL=mysql://stonekeep:…@127.0.0.1:3306/sklep

stonekeep shop config > stonekeep.connector.yaml   # sam znajduje przedrostek tabel
EMAIL=anna@example.pl stonekeep shop find --subject-env EMAIL
KTO=123 stonekeep delete --subject-env KTO          # sam podgląd
KTO=123 stonekeep export --subject-env KTO -o anna.zip
```

PrestaShop nie ma ani jednego klucza obcego, więc powiązania dopisuje `shop config`. Przejrzyj ten plik. Przy
zamówieniach wpisz w `retain` własną podstawę i okres przechowywania zamiast „DO UZUPEŁNIENIA”.

## Jeden adres, kilka wpisów

`shop find` wypisuje tylko numery i liczbę zamówień, bez adresu i nazwiska:

```text
Wpisy w sklepie z tym adresem: 3
  numer 2, konto, sklep 1, zamówień: 2
  numer 3, gość, sklep 1, zamówień: 1
  numer 4, konto, sklep 2, zamówień: 1
```

Każde zamówienie gościa to w PrestaShop nowy klient, a klienci drugiego sklepu są osobni. Podgląd, kopia i
usunięcie dotyczą jednego numeru. Ten sam adres nie dowodzi, że to ta sama osoba, więc o każdym numerze
decyduje człowiek.

## Co zostawia oficjalny moduł RODO

Zmierzone na 8.2.9. Moduł `psgdpr` usunął konto klientki, która miała zamówienia:

| Co                                                         | Wynik                                                          |
| ---------------------------------------------------------- | -------------------------------------------------------------- |
| Konto, wiadomości, newsletter, opinie                      | usunięte lub odłączone                                         |
| Jej adres: imię, nazwisko, ulica, telefon, NIP             | **zostaje**, bo sklep nie usuwa adresów klienta z zamówieniami |
| Dziennik samego modułu (`psgdpr_log.client_name`)          | **zapisuje jej pełne imię i nazwisko**                         |
| Wpis gościa i konto w drugim sklepie z tym samym adresem   | nietknięte                                                     |
| Tabela modułu, który nie bierze udziału w RODO, np. kurier | nietknięta                                                     |

Adres przy zamówieniu może być potrzebny tak długo, jak samo zamówienie. To decyzja sklepu, ale powinna być
świadoma: zrób podgląd **przed** usunięciem i **po** nim i zapisz, co i dlaczego zostaje.

## Czego podgląd nie powie sam

- Tabele modułów widzi po nazwach kolumn. Gdy moduł trzyma numer klienta w kolumnie o niezwykłej nazwie, dopisz
  powiązanie w `tables.<tabela>.foreignKeys`.
- `mail` (dziennik wysyłki), `log`, `order_payment` (posiadacz karty) i `emailsubscription` zostają na liście do
  sprawdzenia, bo nie mają numeru klienta. Newsletter jest przeszukiwany po adresie, o ile adres ma jedna osoba.
- Plików (faktury PDF, załączniki wiadomości), pamięci podręcznej i kopii zapasowych nie widać.
- Dane pracowników sklepu (`employee`) to osobna sprawa, nie klienta.

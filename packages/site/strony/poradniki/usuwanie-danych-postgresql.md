---
tytul: Jak usunąć dane osobowe z bazy PostgreSQL i to sprawdzić
h1: Jak usunąć dane jednej osoby z PostgreSQL i sprawdzić, że zniknęły?
opis: Zrzuty pg_dump przed usunięciem i po nim, porównane wiersz po wierszu. Przykład do powtórzenia i pomyłka, której samo liczenie wierszy nie wykryje.
okruch: Usuwanie danych z PostgreSQL
opublikowano: 2026-12-28
zmieniono: 2026-12-28
---

**Krótko:** proszę odtworzyć bazę z kopii, zrobić zrzut `pg_dump`, usunąć osobę, zrobić drugi zrzut i porównać oba wiersz po wierszu. Każda różnica musi dotyczyć tej osoby i być na liście spisanej przed usunięciem. Liczenie wierszy ani szukanie nazwiska nie wystarczą. Niżej są przykłady, w których jedno i drugie zawodzi.

Osoba, która prosi o usunięcie, korzysta z prawa do usunięcia danych, zwanego też „prawem do bycia zapomnianym” (art. 17 RODO).

**Nie jestem prawnikiem i to nie jest porada prawna**, tylko opis techniczny z 28.12.2026. Wystarczą `psql`, `pg_dump`, `pg_restore`, `awk`, `sort` i `diff`. Baza i osoby są wymyślone, a wyniki pochodzą z prawdziwego uruchomienia.

## Dlaczego na kopii, a nie na produkcji?

Z trzech powodów. Na produkcji inni w tym czasie zapisują, więc porównanie pokazałoby też ich zmiany. Pomyłka na kopii nic nie kosztuje. A przy okazji dowiedzą się Państwo, czy [kopia w ogóle się odtwarza](test-odtworzenia-kopii.html).

Dwie zasady: do odtworzonej bazy nie podłączamy aplikacji, bo mogłaby na przykład wysłać wiadomości do prawdziwych ludzi. Zrzuty zawierają dane wszystkich klientów, więc leżą na szyfrowanym dysku i znikają po próbie. Jeśli przetwarzają Państwo te dane dla swoich klientów, proszę przed próbą sprawdzić umowę powierzenia.

## Jak przygotować przykład?

To mała baza firmy szkoleniowej. Usuniemy Martę, użytkowniczkę numer 2. Plik `baza.sql`:

```sql
CREATE TABLE uzytkownicy (
  id serial PRIMARY KEY, email text NOT NULL UNIQUE, imie text NOT NULL,
  opiekun_id int REFERENCES uzytkownicy, utworzono timestamptz NOT NULL);
CREATE TABLE zapisy (
  id serial PRIMARY KEY, uzytkownik_id int NOT NULL REFERENCES uzytkownicy ON DELETE CASCADE, kurs text NOT NULL);
CREATE TABLE komentarze (
  id serial PRIMARY KEY, autor_id int NOT NULL REFERENCES uzytkownicy, tresc text NOT NULL);
CREATE TABLE faktury (
  id serial PRIMARY KEY, uzytkownik_id int REFERENCES uzytkownicy, nabywca text NOT NULL, email text, kwota numeric NOT NULL);
CREATE TABLE logowania (id serial PRIMARY KEY, email text NOT NULL, kiedy timestamptz NOT NULL);

INSERT INTO uzytkownicy (email, imie, opiekun_id, utworzono) VALUES
  ('ewa@firma.example',   'Ewa Klon',      NULL, '2026-01-05 09:00+00'),
  ('marta@firma.example', 'Marta Wierzba', NULL, '2026-02-10 09:00+00'),
  ('piotr@firma.example', 'Piotr Jesion',  2,    '2026-03-15 09:00+00');
INSERT INTO zapisy (uzytkownik_id, kurs) VALUES (1,'SQL'), (2,'SQL'), (2,'Excel'), (3,'Excel');
INSERT INTO komentarze (autor_id, tresc) VALUES
  (2,'Kiedy kolejny termin?'), (3,'Marta prosiła o zmianę sali'), (3,'Dziękuję');
INSERT INTO faktury (uzytkownik_id, nabywca, email, kwota) VALUES
  (2,'Marta Wierzba','marta@firma.example',400), (3,'Piotr Jesion','piotr@firma.example',250);
INSERT INTO logowania (email, kiedy) VALUES
  ('marta@firma.example','2026-04-01 08:00+00'), ('piotr@firma.example','2026-04-01 08:05+00'),
  ('Marta@firma.example','2026-04-02 08:00+00');
```

Zakładamy bazę, robimy kopię i odtwarzamy ją pod inną nazwą:

```bash
createdb -T template0 -E UTF8 mkt_szkolenia
psql -X -q -v ON_ERROR_STOP=1 -d mkt_szkolenia -f baza.sql
pg_dump -Fc -d mkt_szkolenia -f kopia.dump
createdb -T template0 -E UTF8 mkt_kopia
pg_restore --exit-on-error -d mkt_kopia kopia.dump
```

## Gdzie w bazie są dane tej osoby?

Najpierw pytamy samą bazę, które kolumny wskazują na tabelę użytkowników i co się stanie przy usunięciu:

```sql
SELECT conrelid::regclass AS tabela, a.attname AS kolumna,
       CASE confdeltype WHEN 'c' THEN 'KASUJE' WHEN 'n' THEN 'czyści'
            WHEN 'd' THEN 'wartość domyślna' ELSE 'blokuje' END AS przy_usunieciu
FROM pg_constraint c JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = ANY (c.conkey)
WHERE contype = 'f' AND confrelid = 'uzytkownicy'::regclass ORDER BY 1, 2;
```

```text
   tabela    |    kolumna    | przy_usunieciu 
-------------+---------------+----------------
 faktury     | uzytkownik_id | blokuje
 komentarze  | autor_id      | blokuje
 uzytkownicy | opiekun_id    | blokuje
 zapisy      | uzytkownik_id | KASUJE
(4 rows)
```

Tabeli `logowania` tu nie ma, choć jest w niej e-mail Marty. Baza nie zna tego powiązania, bo nikt go nie zadeklarował. Dlatego trzeba jeszcze przejrzeć nazwy kolumn i zapytać kogoś, kto zna aplikację.

Teraz, **przed usunięciem**, spisujemy, czego się spodziewamy:

| Tabela | Ma zniknąć | Ma się zmienić |
|---|---|---|
| uzytkownicy | 1: Marta | 1: u Piotra znika wskazanie opiekuna |
| zapisy | 2 | |
| komentarze | 1 | |
| logowania | 2, także zapisane przez „Marta@” | |
| faktury | | 1: zostaje, bez e-maila i powiązania |

Razem 6 usuniętych i 2 zmienione. Czy faktura zostaje i co musi na niej być, wynika z przepisów. Ustala to księgowość albo prawnik, nie programista.

## Jak zrobić zrzut, który da się porównać?

Zwykły `diff` dwóch zrzutów ma dwie wady. Nowe wersje `pg_dump` dopisują losowy znacznik `\restrict`, więc nawet dwa zrzuty tej samej bazy się różnią. Poza tym wiersz po `UPDATE` może trafić w inne miejsce pliku. Kiedy zmieniłem imię Ewy na takie samo, `diff` pokazał różnicę, choć dane były identyczne.

Ta krótka funkcja rozwiązuje oba problemy. Przed każdym wierszem dopisuje nazwę tabeli, sortuje całość i zostawia też stan liczników:

```bash
wiersze() {
  awk '{ sub(/\r$/, "") }
       t == "" && /^COPY .* FROM stdin;$/ { t = $2; next }
       t != "" && $0 == "\\." { t = ""; next }
       t != "" { print t "\t" $0; next }
       /setval/ { print "licznik\t" $0 }' "$1" | LC_ALL=C sort
}
pg_dump -a -E UTF8 -d mkt_kopia -f przed.sql
wiersze przed.sql > przed.txt
grep -c -i marta przed.sql
```

Ostatnie polecenie wypisuje `5`. To próba samego szukania: gdyby przed usunięciem było zero, zero po usunięciu niczego by nie znaczyło.

`pg_dump` może ostrzec o kluczach obcych tworzących pętlę, tutaj przez kolumnę `opiekun_id`. Ostrzeżenie dotyczy wczytywania takiego zrzutu, a my go tylko porównujemy.

## Jak usunąć i porównać?

Plik `usun.sql`, w jednej transakcji:

```sql
BEGIN;
UPDATE uzytkownicy SET opiekun_id = NULL WHERE opiekun_id = 2;
UPDATE faktury SET uzytkownik_id = NULL, email = NULL WHERE uzytkownik_id = 2;
DELETE FROM komentarze WHERE autor_id = 2;
DELETE FROM logowania WHERE lower(email) = 'marta@firma.example';
DELETE FROM uzytkownicy WHERE id = 2;
COMMIT;
```

```bash
psql -X -v ON_ERROR_STOP=1 -d mkt_kopia -f usun.sql
pg_dump -a -E UTF8 -d mkt_kopia -f po.sql
wiersze po.sql > po.txt
diff przed.txt po.txt
```

```text
BEGIN
UPDATE 1
UPDATE 1
DELETE 1
DELETE 2
DELETE 1
COMMIT
6c6
< public.faktury	1	2	Marta Wierzba	marta@firma.example	400
---
> public.faktury	1	\N	Marta Wierzba	\N	400
8d7
< public.komentarze	1	2	Kiedy kolejny termin?
11d9
< public.logowania	1	marta@firma.example	2026-04-01 10:00:00+02
13d10
< public.logowania	3	Marta@firma.example	2026-04-02 10:00:00+02
15,16c12
< public.uzytkownicy	2	marta@firma.example	Marta Wierzba	\N	2026-02-10 10:00:00+01
< public.uzytkownicy	3	piotr@firma.example	Piotr Jesion	2	2026-03-15 10:00:00+01
---
> public.uzytkownicy	3	piotr@firma.example	Piotr Jesion	\N	2026-03-15 10:00:00+01
18,19d13
< public.zapisy	2	2	SQL
< public.zapisy	3	2	Excel
```

Tak się to czyta: `<` bez pary to wiersz usunięty, `<` i `>` o tym samym numerze to wiersz zmieniony, samo `>` to wiersz nowy. Mamy 6 usuniętych i 2 zmienione, dokładnie jak na liście. `\N` oznacza pustą wartość.

Proszę zwrócić uwagę na liczniki z `psql`: `DELETE` pokazał razem 4 wiersze, a zniknęło 6. Dwa zapisy na kursy skasowała sama baza przez `ON DELETE CASCADE` i nic o tym nie powiedziała.

## Dlaczego nie wystarczy szukać nazwiska?

```bash
grep -i marta po.sql
```

```text
1	\N	Marta Wierzba	\N	400
2	3	Marta prosiła o zmianę sali
```

Pierwszy wiersz to faktura, która miała zostać. Drugi to komentarz Piotra, o którym nikt nie pomyślał. Czy trzeba go poprawić, decyduje człowiek. Z drugiej strony dwa zapisy i komentarz Marty nie zawierały jej imienia, więc `grep` nigdy by ich nie znalazł.

## Dlaczego nie wystarczy policzyć wierszy?

Powtórzyłem próbę z celową pomyłką: zamiast komentarza Marty zniknął komentarz Piotra. Na potrzeby testu zdjąłem klucz obcy z tej kolumny, bo inaczej baza by na to nie pozwoliła. Nie każda aplikacja ma jednak taki klucz. Liczba wierszy w każdej tabeli wyszła taka sama jak przy poprawnym usunięciu, a `grep` znalazł tyle samo trafień. Dopiero porównanie wierszy pokazało różnicę między dobrym a złym wynikiem:

```text
> public.komentarze	1	2	Kiedy kolejny termin?
< public.komentarze	3	3	Dziękuję
```

Warto zrobić taką próbę u siebie. Sprawdzenie, które nigdy nie wykryło podłożonego błędu, jeszcze niczego nie dowiodło.

## Co zmienić, żeby zrobić to na własnej bazie?

Kroki są te same, zmienia się skala. Kilka uwag:

- **Najpierw zestawienie, potem szczegóły.** Przy setkach różnic wygodnie jest policzyć je według tabel i porównać z listą:

```bash
diff przed.txt po.txt | grep '^[<>]' | cut -f1 | sort | uniq -c
```

```text
      1 < public.faktury
      1 < public.komentarze
      2 < public.logowania
      2 < public.uzytkownicy
      2 < public.zapisy
      1 > public.faktury
      1 > public.uzytkownicy
```

To tylko spis treści. Wiersze i tak ktoś musi przejrzeć, z powodu opisanego wyżej.

- **Tabela, której nie ma na liście, zatrzymuje próbę.** Trzeba wtedy sprawdzić wyzwalacze (`TRIGGER`) i kaskady. Wyzwalacz może na przykład przepisać usuwany wiersz do tabeli z historią zmian. Zobaczą to Państwo jako nowy wiersz z danymi, które miały zniknąć.
- **Konto do zrzutu musi widzieć wszystko.** Przy włączonych zasadach dostępu do wierszy (`row security`) `pg_dump` domyślnie kończy się błędem, jeśli konto nie może ich pominąć. Lepszy błąd niż niepełny zrzut. Dlatego proszę zawsze sprawdzić, czy polecenie skończyło się bez błędu.
- **Oba zrzuty robi to samo konto, tą samą wersją i z tymi samymi ustawieniami.** Inna strefa czasowa zmieniłaby zapis każdej daty z godziną i strefą.
- **Produkcja to osobny krok.** Udana próba na kopii pokazuje, że skrypt robi to, co trzeba. Na produkcji uruchamiają go Państwo ponownie, w transakcji, i przed `COMMIT` porównują liczby z tymi z próby. Dane mogły się od tego czasu zmienić.

## Czego to porównanie nie dowodzi?

- **Innych miejsc.** Zrzut obejmuje jedną bazę. Kopie zapasowe, repliki, pliki i usługi zewnętrzne to osobna sprawa. [O kopiach piszę tutaj](kopie-zapasowe-usuwanie-danych.html).
- **Dużych obiektów** (`large objects`). `pg_dump` je zapisuje, ale funkcja `wiersze` je pomija.
- **Śladów na dysku.** Usunięty wiersz fizycznie leży w pliku tabeli, dopóki miejsca nie zwolni `VACUUM` i nie zajmą go nowe dane.
- **Trafności listy.** Jeśli nikt nie wpisał tabeli `logowania`, porównanie pokaże, że nic się w niej nie zmieniło. Nie powie, że to błąd.

## Co zrobić na koniec?

Zapisać datę, wersje narzędzi, liczbę różnic i kto je przejrzał, najlepiej ktoś inny niż osoba, która usuwała. Miejsce na te zapisy jest we [wzorze protokołu usunięcia danych](protokol-usuniecia-danych.html). Potem skasować zrzuty i odtworzoną bazę:

```bash
rm przed.sql po.sql przed.txt po.txt kopia.dump
dropdb mkt_kopia
dropdb mkt_szkolenia
```

---

**Źródła** (przeczytane 28.12.2026)

- PostgreSQL: [pg_dump](https://www.postgresql.org/docs/current/app-pgdump.html) (zrzut spójny mimo pracy innych, jedna baza, duże obiekty, znacznik `\restrict`), [COPY](https://www.postgresql.org/docs/current/sql-copy.html) (znak nowego wiersza w danych jest zapisywany jako `\n`, więc jeden wiersz tabeli to jeden wiersz pliku), [ON DELETE](https://www.postgresql.org/docs/current/ddl-constraints.html), [VACUUM](https://www.postgresql.org/docs/current/routine-vacuuming.html)
- Własne uruchomienie: PostgreSQL 18.7. Godziny w wynikach zależą od ustawionej strefy czasowej.

*Prowadzę sam [Stonekeep](./), otwarty program, który takie usunięcie najpierw planuje, a potem wykonuje. Do opisanego sprawdzenia nie jest potrzebny. Do wydania wersji 0.10.0 proszę nie używać go do usuwania ani eksportu: w wersji 0.9.0 mogą objąć dane innych osób. [Tak wygląda protokół z podobnej próby](proba-krok-po-kroku.html#protokol), na wymyślonych danych.*

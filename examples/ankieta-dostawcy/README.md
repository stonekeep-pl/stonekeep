# Ankieta dostawcy: od arkusza klienta do pakietu z sumami SHA-256

**To symulacja.** Sklep Wisła, klient (Hurtownia Bałtyk) i wszystkie dokumenty są wymyślone. Przykład pokazuje, jak
`stonekeep ankieta` łączy fakty z projektu z decyzjami ludzi, a nie jak wygląda czyjakolwiek firma.

Przykład używa prawdziwych poleceń `stonekeep` i niczego nie wysyła poza ten komputer.

## Uruchomienie

```bash
pnpm install
pnpm build
node examples/ankieta-dostawcy/demo.mjs --out wynik-ankieta
```

Folder wyniku musi być nowy albo pusty. Powstają w nim: `projekt/` (kopia projektu z plikiem
`stonekeep.ankieta.json`, arkuszami i historią), `pakiet/` (to, co dostaje klient) i `pakiet.zip`.

Gotowy wynik z 2026-12-17 leży w [`wynik/`](wynik/): [`PODSUMOWANIE.md`](wynik/pakiet/PODSUMOWANIE.md),
`ankieta.csv`, `ankieta.xlsx`, `dowody.csv`, `dowody/` i `MANIFEST.json`. Test porównuje go bajt po bajcie z tym,
co daje opowieść dzisiaj, więc nie rozjedzie się z kodem.

## Co się dzieje

1. **Czerwiec.** Wczytanie 20 pytań z `projekt/ankieta/kwestionariusz-dostawcy.csv` (średnik, BOM, polskie litery).
   `zaproponuj` zapisuje pięć ustaleń narzędzia: mapa danych, kontrola kodu, cele i właściciele, reguły
   przechowywania i ustawienia usuwania. Człowiek dodaje dwa dokumenty z rolą, zakresem i terminem: procedurę kopii
   (ważną do 2027-06-30) i protokół odtworzenia (ważny do 2026-09-30). Potem 19 odpowiedzi z rolami.
2. **Zasada.** Próba ustawienia `potwierdzone` bez dowodu kończy się błędem.
3. **Arkusz wraca z poprawkami.** Eksport do CSV, edycja trzech wierszy, ponowne wczytanie. Zmiana w pytaniu 13
   i odpowiedź w pytaniu 5 przechodzą. Wiersz 8 z `potwierdzone` bez dowodu jest odrzucony z powodem, polecenie
   kończy się kodem 1.
4. **Grudzień.** `status` pokazuje, że narzędzie samo obniżyło osiem odpowiedzi do „wymaga przeglądu”: protokół
   odtworzenia wygasł 2026-09-30, ustalenia narzędzia 2026-11-28. `zaproponuj` ustala fakty od nowa (nowe numery
   dowodów ze wskazaniem poprzednich), a człowiek potwierdza na nowo cztery odpowiedzi.
5. **Pakiet.** `pakiet` zbiera ankietę (CSV i XLSX), podsumowanie z lukami, pliki dowodów i manifest. `weryfikuj` liczy
   sumy od nowa.

## Co zobaczysz w wyniku

W `PODSUMOWANIE.md` każde pytanie ma dwie części: **Ustalenia narzędzia (fakty)** i **Decyzja człowieka**. Na
2026-12-17 trzy pytania są potwierdzone (1, 2, 15), dwa częściowo, dziewięć bez dowodu i sześć wymaga przeglądu.
Pytanie 16 (odtworzenie z kopii) wraca do przeglądu z powodem „dowód E-007 wygasł 2026-09-30”.

## Czego przykład nie dowodzi

- Że odpowiedzi są zgodne z prawem. To dane wymyślone, a reguły przechowywania są przykładowe i niepotwierdzone.
- Że narzędzie widzi kopie zapasowe, logowanie czy szyfrowanie. Nie widzi: te dowody dodaje człowiek.
- Że projekt `projekt/` jest tym samym, co [sklep-wisla](../sklep-wisla/): to jego odchudzona kopia z odświeżoną
  mapą danych (kontrola w oryginale wykrywa dwa pola faktury, których mapa nie zna).

Test: `pnpm vitest run packages/cli/test/ankieta.test.ts`.

# Sklep Wisła: informacja o przetwarzaniu danych a mapa danych

**Dane wymyślone.** Dwie wersje informacji (`informacja-2026-03.md`, `informacja-2026-09.md`), polityka pól
z odbiorcami, rejestr czynności i dwie wersje reguł przechowywania (`reguly-v2.yaml` zmienia tylko okres
zamówień z 3 na 6 lat). Okresy są przykładowe, nie są przepisami. Instrukcja:
[packages/docs/przejrzystosc.md](../../../packages/docs/przejrzystosc.md).

Polecenia od katalogu głównego repozytorium po `pnpm install && pnpm build`. Zmienna `SK` skraca zapis,
a `--na-dzien` ustala dzień, żeby wynik był taki sam za każdym razem.

```bash
cd examples/sklep-wisla
SK="node ../../packages/cli/bin/stonekeep.js przejrzystosc --projekt projekt --stan /tmp/stan.json \
  --polityka przejrzystosc/stonekeep.policy.yaml --rejestr przejrzystosc/stonekeep.ropa.yaml \
  --reguly przejrzystosc/reguly-v1.yaml --na-dzien 2026-12-17"

$SK import przejrzystosc/informacja-2026-03.md --wersja 2026-03 --kto IOD   # propozycje, nic nie potwierdzono
$SK powiazania                                                             # wszystkie „do potwierdzenia"
$SK potwierdz <id z listy> --kto IOD                                       # po jednym powiązaniu
$SK rozbieznosci                                                           # kod 1: okres newslettera, odbiorca PayU
$SK import przejrzystosc/informacja-2026-09.md --wersja 2026-09 --kto IOD  # zmiana okresu i odbiorcy: przeglądy
$SK porownaj 2026-03 2026-09
$SK zalegle                                                                # newsletter.email: termin 2026-06-30 minął
$SK eksport --out /tmp/zmiany.md                                           # propozycje zmian po polsku
$SK po-przywroceniu --kopia 2026-12-10 --kto IOD --termin 2026-12-20       # przegląd po odtworzeniu kopii
$SK historia
# zmiana reguły bez zmiany schematu: te same polecenia z --reguly przejrzystosc/reguly-v2.yaml
```

Test całego przebiegu: `pnpm vitest run packages/cli/test/transparency.test.ts`.

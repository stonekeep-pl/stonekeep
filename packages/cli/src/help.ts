/**
 * What `--help` prints. The general text names every command in one line; `stonekeep <command> --help`
 * has the options of that command. `pr`, `wydanie`, `panel`, `statystyki`, `przejrzystosc`, `dpia`, `audyt` and
 * `mongo` parse their own arguments and keep their own text.
 */
import { VERSION } from '@stonekeep/core/scan';

const FILES = `  -c, --config <plik>    Plik ustawień (domyślnie: <folder>/stonekeep.config.json; nie musi istnieć)
  -d, --datamap <plik>   Mapa danych (domyślnie: <folder>/stonekeep-datamap.json). Mapa może leżeć poza
                         projektem tylko wtedy, gdy ktoś poda ją tutaj`;
const LANG = `      --lang <j>         pl | en (domyślnie: "language" z ustawień, a bez niego pl)`;

/** The text of one command, by the name people type first. */
const COMMANDS: Record<string, string> = {
  init: `stonekeep init [folder]: zacznij tutaj. Czyta schemat i zapisuje mapę danych, ustawienia, szablon rejestru i plik CI.

Opcje:
      --lang <j>         pl | en (domyślnie: pl)
      --ci <ci>          auto | github | gitlab | none (domyślnie: auto, czyli według tego, co jest w projekcie)
      --from <ustawienia> Weź reguły z innego projektu, np. dla drugiego klienta agencji. Jego decyzje,
                         notatki i nazwy folderów zostają tam
      --force            Zapisz od nowa pliki, które już istnieją
      --dry-run          Tylko pokaż, co zostałoby zapisane
`,
  scan: `stonekeep scan [folder]: znajduje pola z danymi osobowymi i zapisuje stonekeep-datamap.json.

Opcje:
${FILES}
  -o, --out <plik>       To samo co --datamap: gdzie zapisać mapę
      --dry-run          Pokaż wynik i nie zapisuj mapy
      --json             Wynik do odczytu przez program
      --pytania          Pokaż wszystkie tabele, które czekają na decyzję, każdą z wierszem do wklejenia
                         do „overrides”. Bez tej opcji widać pierwszych dwanaście
${LANG}
      --allow-incomplete Zakończ kodem 0, choć części plików schematu nie udało się przeczytać. Lista tych
                         plików jest wypisywana zawsze

Kod 4: części plików schematu nie przeczytano ("complete": false w --json).
`,
  check: `stonekeep check [folder]: kończy się kodem 1, gdy w kodzie jest pole z danymi osobowymi, którego nie ma w mapie.

Opcje:
${FILES}
      --format <f>       text | json | github | sarif | markdown (domyślnie: github w GitHub Actions, poza nim
                         text). markdown to podsumowanie dla pull requesta i wymaga --base
      --strict           Kod 1 także za wpisy mapy, których nie ma już w kodzie, i za zmienioną kategorię
      --pytania          Pokaż wszystkie tabele, które czekają na decyzję, każdą z wierszem do wklejenia
${LANG}
      --allow-incomplete Przejdź, choć części plików schematu nie udało się przeczytać
      --base <ref>       Zapytaj też właściciela o zmiany od tej wersji w git (lokalnej, np. origin/main):
                         nowe pola bez celu, zmienione znaczenie, nowi odbiorcy. To tylko pytania, chyba że
                         stonekeep.policy.yaml wymienia regułę w "blocking"
`,
  policy: `stonekeep policy [folder] --init: zaczyna zapis celów, właścicieli i odbiorców dla każdego pola.

Opcje:
      --init             Zapisz początkowy <folder>/stonekeep.policy.yaml. Wymienia pola i o niczym nie decyduje
      --dry-run          Wypisz go zamiast zapisywać
${FILES}
`,
  migracja: `stonekeep migracja [folder]: wpisuje pełne nazwy pól (schemat, źródło) do mapy i do decyzji. Bez --apply to podgląd.

Opcje:
      --apply            Zapisz nowe nazwy. Stare pliki trafiają do stonekeep-mapa-kopia.json
      --undo             Przywróć stare pliki, o ile nikt nie zmienił nowych
      --rename <a=b>     Tabela albo pole ma inną nazwę: Klient=Customer, Klient.telefon=Customer.phone
                         (można powtarzać). Decyzje, wyjątki, zakazy i nazwy dla klienta idą za nią
      --labels <plik>    Także nazwy do raportu dla klienta; podaj ten plik jeszcze raz przy --undo
      --zakazy-pelne     Pełne nazwy także w zakazach. Bez tego zakaz zachowuje krótką nazwę i obejmuje
                         także późniejsze tabele
${FILES}
`,
  odlacz: `stonekeep odlacz [folder]: usuwa to, co zapisał init i czego nikt od tego czasu nie zmienił (alias: detach).

Opcje:
      --dry-run          Tylko pokaż pliki. Tak jest domyślnie w CI i bez terminala
      --apply            Usuń bez pytania
`,
  flows: `stonekeep flows [folder]: możliwe drogi danych osobowych w kodzie TS, JS i PHP: logi, AI, analityka, HTTP, pliki.

Użycie:
  stonekeep flows [folder] [--base <folder|ref>] [--fail-on-new]
  stonekeep flows [folder] --init
  stonekeep flows [folder] --pokaz <id> | --popraw <id> [--zastosuj]
  stonekeep flows [folder] --akceptuj <id> --wlasciciel <kto> --uzasadnienie <dlaczego> --do <data>

Opcje:
      --base <ref>       Porównaj z folderem albo wersją w git i pokaż tylko to, co nowe
      --fail-on-new      Kod 1, gdy od --base przybyła droga
      --init             Zapisz w ustawieniach sekcję "flows" z odbiorcami znalezionymi w kodzie, jako
                         propozycję, i pokaż drogi
      --pokaz <id>       Jedna droga w całości
      --popraw <id>      Poprawka tej drogi jako diff; zapisuje ją dopiero --zastosuj
      --zastosuj         Zapisz poprawkę z --popraw
      --akceptuj <id>    Przyjmij jedną drogę, tylko w tym projekcie. Wymaga trzech następnych opcji
      --wlasciciel <kto> Kto za nią odpowiada
      --uzasadnienie <t> Dlaczego jest przyjęta
      --do <data>        Do kiedy, RRRR-MM-DD
      --format <f>       text | json | sarif | klient (domyślnie: text)
      --json             To samo co --format json
      --engine <n>       1: poprzedni sposób czytania kodu, z dawnym formatem wyniku (domyślnie: 2)
${FILES}
`,
  report: `stonekeep report: raport dla klienta, jego podpis i sprawdzenie (alias: raport).

Użycie, co przynosi zmiana:
  stonekeep report create --client <nazwa> --base <ref> -o <nowy folder>
      [--project <nazwa>] [--case <numer zmiany>] [--labels <plik.yaml>] [--demonstration]
Użycie, wniosek osoby:
  stonekeep report create --client <nazwa> --project <nazwa> --case <numer> -o <nowy folder>
      [--deletion <raport.json>] [--case-file <sprawa.json>] [--decisions <plik.yaml>]
      [--labels <plik.yaml>] [--base <ref>] [--demonstration]
Użycie, sprawdzenie i podpis (Ed25519, bez sieci):
  stonekeep report verify <folder> [--manifest-sha256 <suma>] [--client <nazwa>] [--case <numer>] [--release <wersja>]
  stonekeep report verify <folder> --public-key <plik.pub> | --fingerprint <odcisk>
  stonekeep report keygen -o <plik klucza prywatnego> [--passphrase-env ZMIENNA] [--force]
  stonekeep report sign <folder> --key <plik klucza prywatnego> [--passphrase-env ZMIENNA]

Opcje:
      --client <nazwa>   Klient, dla którego jest raport. W verify: kod 16, gdy raport jest dla innego
      --issuer <kto>     Kto przygotował raport: firma, rola, kontakt; stoi na początku raportu
      --project <nazwa>  Projekt albo sklep
      --case <numer>     Numer sprawy albo zmiany. W verify: kod 16, gdy to inna sprawa
      --release <wersja> Tylko verify: kod 16, gdy raport dotyczy innego wydania
      --base <ref>       Wersja w git, z którą porównać projekt
  -o, --out <folder>     Nowy folder raportu; w keygen plik klucza prywatnego
      --deletion <plik>  Raport z usuwania (JSON z delete -o), który raport dla klienta ma opisać
      --case-file <plik> Plik sprawy (JSON): kiedy przyszedł wniosek i co z nim zrobiono
      --decisions <plik> Zatwierdzone podstawy, potwierdzenia ręczne i kto co robi (YAML)
      --labels <plik>    Nazwy tabel ("tables") i pól ("fields") zrozumiałe dla klienta
      --demonstration    Oznacz raport jako SYMULACJĘ: nie potwierdza usunięcia żadnych danych
      --manifest-sha256 <suma>  Suma manifestu zapisana poza raportem. Inna suma: kod 1
      --key <plik>       Klucz prywatny: podpisz (sign) albo podpisz od razu nowy raport (create)
      --public-key <plik> Klucz publiczny, którym sprawdzić podpis
      --fingerprint <o>  Odcisk klucza publicznego, którym sprawdzić podpis
      --passphrase-env <Z>  Hasło klucza prywatnego z tej zmiennej środowiskowej
      --force            keygen: zapisz klucz także w drzewie roboczym gita

Kody verify: 1 inna suma manifestu, 10-15 podpis albo pliki się nie zgadzają, 16 to inny raport.
`,
  porady: `stonekeep porady [folder]: porady RODO dla tego projektu, z numerami artykułów (alias: advise).

Opcje:
${LANG}
      --format <f>       text | markdown | json (domyślnie: text)
  -o, --out <plik>       Zapisz do pliku
      --strict           Kod 1, gdy jest porada o wysokiej wadze
${FILES}
`,
  dokumenty: `stonekeep dokumenty [folder]: polskie dokumenty RODO w ./rodo: klauzula, procedury, pisma (alias: documents).

Opcje:
  -o, --out <folder>     Folder wyniku (domyślnie: <folder>/rodo)
      --date <data>      Data na dokumentach, RRRR-MM-DD (domyślnie: dzisiaj)
      --force            Zapisz od nowa pliki, które już istnieją
      --dry-run          Tylko pokaż, co zostałoby zapisane
${FILES}
`,
  ropa: `stonekeep ropa [folder]: rejestr czynności przetwarzania (art. 30 RODO) z stonekeep.ropa.yaml i mapy danych.

Opcje:
      --init             Zapisz początkowy stonekeep.ropa.yaml z każdą tabelą, która ma dane osobowe
      --ropa <plik>      Plik czynności (domyślnie: <folder>/stonekeep.ropa.yaml)
      --lang <j>         en | pl (domyślnie: "language" z tego pliku)
      --format <f>       markdown | json (domyślnie: markdown)
      --date <data>      Stan na dzień, RRRR-MM-DD (domyślnie: dzisiaj)
  -o, --out <plik>       Zapisz do pliku zamiast wypisywać
      --strict           Kod 1, gdy rejestr ma otwarte punkty (np. tabela z danymi bez czynności)
${FILES}
`,
  breach: `stonekeep breach --tables a,b: skutki naruszenia (rekordy, osoby, kategorie) i szkic zgłoszenia z art. 33 RODO.

Opcje:
      --tables <lista>   Tabele, których dotyczy naruszenie, po przecinku (można powtarzać)
      --aware <czas>     Kiedy administrator stwierdził naruszenie, a nie kiedy przyszedł alert, np.
                         2026-11-08T10:30 (czas polski) albo 2026-11-08T09:30:00Z. Od tej chwili biegną
                         72 godziny; bez niej nie są liczone
      --discovered <czas> Dawna nazwa --aware
${LANG}
      --ropa <plik>      Skąd wziąć kontakt do IOD (domyślnie: stonekeep.ropa.yaml obok pliku konektora)
      --connector <plik> Plik konektora (domyślnie: stonekeep.connector.yaml)
  -o, --out <plik>       Zapisz raport do pliku
      --json             Skutki do odczytu przez program zamiast Markdown

Adres bazy program czyta ze zmiennej środowiskowej, którą nazywa plik konektora.
`,
  'breach-card': `stonekeep breach-card: karta decyzji o naruszeniu: fakty, dwie oceny, decyzja człowieka, historia.
Działa tylko na plikach lokalnych i niczego nie wysyła.

Opcje:
      --template         Wypisz plik wpisu z komentarzami, do wypełnienia (z -o: zapisz go)
      --card <plik>      Plik karty (JSON). Pierwszy wpis go tworzy, następne trafiają do historii
      --entry <plik>     Wpis (YAML albo JSON) z nowymi faktami, decyzją człowieka albo jednym i drugim
      --confirm-deadline-change  Pozwól, by wpis przesunął albo usunął początek 72 godzin
      --dry-run          Pokaż wynik i nie zapisuj karty
      --json             Karta i ocena jako JSON zamiast polskiego Markdown
  -o, --out <plik>       Zapisz wynik do pliku
`,
  ankieta: `stonekeep ankieta: ankiety klientów i dostawców: dowody, luki, pakiet z sumami SHA-256 (alias: questionnaire).

Użycie:
  stonekeep ankieta import <plik.csv|plik.xlsx> [--client <firma>] [--project <tytuł>] [--nadpisz-nowsze]
  stonekeep ankieta status [--strict] [--json]
  stonekeep ankieta zaproponuj
  stonekeep ankieta dowod <plik> --role <rola> --valid-until <data> --scope <zakres> [--revision <wersja>] [--note <co pokazuje>]
  stonekeep ankieta odpowiedz <nr pytania> --status <status> --role <rola> [--evidence E-001]... [--answer <tekst>] [--note <uwagi>]
  stonekeep ankieta eksport [--format csv|xlsx] [-o <plik>]
  stonekeep ankieta pakiet -o <folder|plik.zip> [--zip] [--key <klucz> [--passphrase-env ZMIENNA]]
  stonekeep ankieta weryfikuj <folder|plik.zip> [--manifest-sha256 <suma>] [--public-key <plik.pub> | --fingerprint <odcisk>]

Opcje:
      --questionnaire <plik>  Plik ankiety (domyślnie: stonekeep.ankieta.json)
      --client <firma>   Kto przysłał ankietę
      --project <tytuł>  Tytuł ankiety
      --nadpisz-nowsze   Przyjmij arkusz, choć decyzję zmieniono po jego eksporcie; historia wiersza to zapisze
      --role <rola>      Rola osoby, która wskazuje dowód albo odpowiada
      --valid-until <data>  Do kiedy dowód jest aktualny
      --scope <zakres>   Czego dowód dotyczy
      --revision <wersja> Wersja dokumentu, który jest dowodem
      --note <tekst>     Co dowód pokazuje albo uwagi do odpowiedzi
      --status <status>  Status odpowiedzi; listę wypisuje samo "stonekeep ankieta"
      --evidence <id>    Dowód do odpowiedzi, np. E-001 (można powtarzać)
      --answer <tekst>   Treść odpowiedzi
      --format <f>       eksport: csv | xlsx
  -o, --out <plik>       Plik eksportu albo folder (plik ZIP) pakietu
      --zip              Pakiet jako plik ZIP
      --key <plik>       Klucz prywatny: podpisz pakiet (Ed25519, lokalnie)
      --passphrase-env <Z>  Hasło klucza z tej zmiennej środowiskowej
      --manifest-sha256 <suma>  Suma manifestu zapisana poza pakietem
      --public-key <plik> Klucz publiczny, którym sprawdzić podpis
      --fingerprint <o>  Odcisk klucza publicznego, którym sprawdzić podpis
      --date <data>      Data uruchomienia, RRRR-MM-DD (np. do testów)
      --strict           status: kod 1, gdy są luki
      --json             Wynik do odczytu przez program
      --dry-run          Niczego nie zapisuj
`,
  discover: `stonekeep discover: tabele, powiązania i kolumny z danymi osobowymi bazy z pliku konektora. Tylko czyta.

Opcje:
      --connector <plik> Plik konektora (domyślnie: stonekeep.connector.yaml)
      --json             Wynik do odczytu przez program

Adres bazy program czyta ze zmiennej środowiskowej, którą nazywa plik konektora ("connection: urlEnv").
Wynik nie zawiera wartości z bazy.
`,
  export: `stonekeep export: kopia danych jednej osoby jako ZIP (JSON, CSV i manifest SHA-256).

Opcje:
      --connector <plik> Plik konektora (domyślnie: stonekeep.connector.yaml)
      --subject <klucz>  Klucz osoby. Lepiej --subject-env: klucz nie zostaje w historii powłoki
      --subject-env <Z>  Klucz osoby ze zmiennej środowiskowej Z
      --saas-identity <k.p=w>  Identyfikator w usłudze zewnętrznej, np. stripe.customerId=cus_123 (można
                         powtarzać). Widać go w historii powłoki i na liście procesów
      --saas-identity-env <k.p=Z>  To samo, ze zmiennej środowiskowej Z
      --with-providers   Skopiuj też dane osoby z usług z sekcji "saas", do <nazwa>-uslugi.json obok ZIP
  -o, --out <plik>       Ścieżka pliku ZIP
      --dry-run          Tylko policz, nie zapisuj pliku
      --json             Wynik do odczytu przez program

Kod 4: kopia ma luki. Wynik nie zawiera wartości z bazy ani klucza osoby.
`,
  delete: `stonekeep delete: usuwa (albo z --mode anonymize zamienia) dane jednej osoby, z poszanowaniem reguł "retain".
Bez --apply to próba: pokazuje plan i niczego nie zmienia.

Opcje:
      --connector <plik> Plik konektora (domyślnie: stonekeep.connector.yaml)
      --subject <klucz>  Klucz osoby. Lepiej --subject-env: klucz nie zostaje w historii powłoki
      --subject-env <Z>  Klucz osoby ze zmiennej środowiskowej Z
      --mode <m>         delete | anonymize (domyślnie: delete)
      --apply            Naprawdę zmień dane. W terminalu delete pokazuje plan i pyta; poza nim wymaga --plan
      --plan <kod>       Wykonaj dokładnie plan tej próby albo się zatrzymaj; także plik z jej -o
      --database <nazwa> Nazwa bazy, którą zmienia --apply; wypisuje ją próba. W terminalu wpisujesz ją na
                         pytanie, poza nim ta opcja jest wymagana
      --services <lista> Zgoda na zmiany w usługach z sekcji "saas", np. stripe,payu: dokładnie te z konfiguracji
      --only-database    Usług o nic nie pytaj i niczego w nich nie zmieniaj, np. na odtworzonej kopii bazy.
                         Wniosek zostaje wtedy otwarty
  -o, --out <plik>       Raport przebiegu w JSON; istniejącego pliku nie nadpisuje
      --saas-identity <k.p=w>  Identyfikator w usłudze zewnętrznej, np. stripe.customerId=cus_123 (można
                         powtarzać). Widać go w historii powłoki i na liście procesów
      --saas-identity-env <k.p=Z>  To samo, ze zmiennej środowiskowej Z
      --accept-account <k=id>  To konto u dostawcy jest nasze; zostaje w stonekeep.accounts.json (można powtarzać)
      --place <t.kol=hers|not-hers>  O wierszach z e-mailem, telefonem albo kluczem osoby w tabeli bez
                         powiązania, tylko dla tego wniosku (można powtarzać). Także =leave, =side-hers
                         i =shared-not-hers, tak jak wypisuje je próba
      --retention-facts <plik>  Fakty o dokumentach tej osoby dla reguł przechowywania
      --override-retention <powód>  Jeden przebieg wbrew regułom przechowywania; powód zostaje w raporcie
      --finish-earlier-erasure <kod>  Zapisz w rejestrze zgód to, co wcześniejszy przebieg usunął, a czego
                         nie zdołał zapisać; kod wypisuje tamten przebieg
      --require-closable Tryb ścisły dla automatów: kod 4, gdy przebieg się udał, ale wniosku nie można
                         zamknąć. Przy próbie zawsze
      --json             Wynik do odczytu przez program

Kody: 3 część konektorów zawiodła (patrz raport), 4 patrz --require-closable, 5 zatrzymano celowo i niczego
nie zmieniono, także przy próbie; "Zatrzymano" mówi dlaczego.
Adres bazy program czyta ze zmiennej środowiskowej, którą nazywa plik konektora. Wynik nie zawiera wartości
z bazy ani klucza osoby.
`,
  mask: `stonekeep mask: kopiuje bazę produkcyjną do testowej i zamienia dane osobowe na zmyślone.
Bez --apply to próba.

Opcje:
      --connector <plik> Plik konektora (domyślnie: stonekeep.connector.yaml)
      --apply            Naprawdę zapisz dane w bazie docelowej
      --truncate         Zastąp wiersze, które już są w bazie docelowej
      --json             Wynik do odczytu przez program

Adresy baz i sekret maskowania program czyta ze zmiennych środowiskowych, które nazywa plik konektora.
`,
  'request-status': `stonekeep request-status <raport.json>: czy wniosek można zamknąć? Ocenia zapisany raport jeszcze raz.

Opcje:
      --decisions <plik> Zatwierdzone podstawy, potwierdzenia ręczne i kto co robi (YAML)
      --assign-to <rola> Daj kroki ręczne tej roli; trafia do pliku decyzji. Wymaga --received
      --received <data>  Dzień, w którym przyszedł wniosek; kroki mają termin w miesiącu na odpowiedź
      --due <data>       Inny termin kroków. Późniejszy niż miesiąc od wniosku tylko z --reason <powód>
                         i --told-on <dzień, w którym poinformowano osobę>
      --reason <powód>   Dlaczego termin jest dłuższy
      --told-on <data>   Kiedy osoba dowiedziała się o dłuższym terminie
      --step <s:z>       Tylko ten krok, np. przelewy24:transaction (można powtarzać)
      --confirm <s:z>    Ten krok jest zrobiony (można powtarzać); trafia do pliku decyzji. Wymaga --role
                         i --evidence
      --role <rola>      Kto potwierdza
      --evidence <znak>  Dowód, np. numer zgłoszenia, bez danych osobowych
      --json             Wynik do odczytu przez program

Kod 4: wniosku nie można jeszcze zamknąć.
`,
  retention: `stonekeep retention plan --rules <plik> --facts <plik>: co wolno usunąć, a co zostaje. Tylko liczy.

Opcje:
      --rules <plik>     Reguły przechowywania (YAML)
      --facts <plik>     Fakty o dokumentach (YAML)
      --request          Licz dla żądania usunięcia (art. 17 RODO), a nie dla przeglądu okresowego
      --json             Wynik do odczytu przez program
`,
  evidence: `stonekeep evidence: historia zgód, którą da się sprawdzić.

Użycie:
  stonekeep evidence export <osoba>    Historia zgód osoby (odcinek łańcucha, JSON)
  stonekeep evidence verify <plik>     Sprawdź wyeksportowany odcinek
  stonekeep evidence verify-ledger     Sprawdź cały rejestr zgód (łańcuch i podpisany koniec)

Opcje:
      --connector <plik> Plik konektora (domyślnie: stonekeep.connector.yaml)
      --subject <klucz>  Klucz osoby zamiast argumentu
      --subject-env <Z>  Klucz osoby ze zmiennej środowiskowej Z
  -o, --out <plik>       Zapisz do pliku
      --json             Wynik do odczytu przez program
`,
  zamowienia: `stonekeep zamowienia: kopie jednego zamówienia w sklepie, w Base i w Allegro (alias: orders). Bez sieci.

Użycie:
  stonekeep zamowienia plan <plik.json>
  stonekeep zamowienia karta <numer> [konto] --role <rola>

Opcje:
      --role <rola>      Kto wykona kroki z karty ręcznej
      --json             Plan do odczytu przez program
`,
  shop: `stonekeep shop plan <raport.json>: plan jednego wniosku z lokalnego raportu WooCommerce (alias: sklep). Bez sieci.

Użycie:
  stonekeep shop plan <raport.json>
  stonekeep shop config    Wypisz konektor dla bazy WooCommerce albo PrestaShop (alias: sklep konfiguracja)
  stonekeep shop find --subject-env <Z>  Konta i goście z jednym adresem: tylko numery i liczby (alias: sklep szukaj)

config i find czytają bazę z adresu w zmiennej STONEKEEP_DATABASE_URL.

Opcje:
      --subject-env <Z>  Tylko find: adres e-mail ze zmiennej środowiskowej Z
      --json             Tylko find: wynik do odczytu przez program
      --shop-rules <plik> Reguły sklepu (YAML)
      --request-date <data>  Dzień, w którym przyszedł wniosek
      --request-ref <id> Identyfikator wniosku, ten sam co w raporcie ze sklepu
      --identity-confirmed  Tożsamość osoby została potwierdzona
      --format <f>       text | json (domyślnie: text)
`,
  setup: `stonekeep setup: proponuje stonekeep.connector.yaml na podstawie nazw ze schematu; pokazuje diff i pyta o zapis.

Opcje:
      --offline          Tylko reguły lokalne; nic nie jest wysyłane
      --preview          Pokaż po polsku dokładnie to, co opuściłoby ten komputer. Niczego nie wysyła i nie zapisuje
      --send             Wyślij nazwy bez pytania. Bez terminala nic nie jest wysyłane, dopóki tego nie
                         podasz. O zapis program pyta zawsze
      --alias <nazwy>    Zastąp te nazwy tabel i kolumn pseudonimami przed wysłaniem (po przecinku, można
                         powtarzać) albo "suggested" dla nazw, które coś zdradzają. Słownik zostaje w pamięci
      --model <id>       Model AI
      --connector <plik> Plik konektora, do którego ma być propozycja (domyślnie: stonekeep.connector.yaml)
  -d, --datamap <plik>   Mapa danych (domyślnie: stonekeep-datamap.json)
`,
  skill: `stonekeep skill: zapisuje SKILL.md, czyli instrukcje dla agentów AI, którzy piszą kod.

Opcje:
  -o, --out <plik>       Gdzie zapisać (domyślnie: SKILL.md)
`,
};

const ALIASES: Record<string, string> = {
  advise: 'porady',
  documents: 'dokumenty',
  detach: 'odlacz',
  odłącz: 'odlacz',
  'migrate-map': 'migracja',
  raport: 'report',
  questionnaire: 'ankieta',
  orders: 'zamowienia',
  sklep: 'shop',
  przechowywanie: 'retention',
};

/** The general text: every command once, in the order in which a project meets them. */
export const generalHelp = (
  program = 'stonekeep',
): string => `stonekeep ${VERSION}: znajduje pola z danymi osobowymi w schematach i pilnuje, by były w mapie danych.

Opcje jednego polecenia: ${program} <polecenie> --help

Mapa danych
  init [folder]        Zacznij tutaj: mapa danych, ustawienia, szablon rejestru i plik CI
  scan [folder]        Znajdź pola z danymi osobowymi i zapisz stonekeep-datamap.json
  check [folder]       Kod 1, gdy w kodzie jest pole z danymi osobowymi, którego nie ma w mapie
  policy [folder] --init  Zacznij zapis celów, właścicieli i odbiorców dla każdego pola
  migracja [folder]    Wpisz pełne nazwy pól do mapy i decyzji; najpierw podgląd
  odlacz [folder]      Usuń to, co zapisał init i czego nikt nie zmienił; najpierw pyta

Zmiany i raporty dla klienta
  pr --base <ref>      Nowe pola, odbiorcy i przekazania do AI według reguł klienta
  wydanie --base <ref> Raport wydania dla klienta: co się zmieniło od <ref>
  flows [folder]       Możliwe drogi danych osobowych w kodzie: logi, AI, analityka, HTTP, pliki
  report create|verify|sign|keygen   Raport dla klienta, jego podpis i sprawdzenie
  przejrzystosc        Informacja o przetwarzaniu a mapa danych: powiązania, różnice, przeglądy
  panel <co>           Panel agencji: polacz, wyslij (tylko na Twoje polecenie) i pliki przenoszone ręcznie
  statystyki [foldery] Strona z liczbami: co zatrzymano, co czeka na ludzi, ile pól; z plików i historii git
  uslugi sprawdz|zatwierdz  Własny opis usługi: sprawdzenie pliku i zgoda na jej użycie na tym komputerze

Dokumenty
  porady [folder]      Porady RODO dla tego projektu, z numerami artykułów
  dokumenty [folder]   Polskie dokumenty RODO w ./rodo: klauzula, procedury, pisma
  ropa [folder]        Rejestr czynności (art. 30 RODO); ropa przetwarzajacy: rejestr przetwarzającego
  dpia [co]            Ocena skutków (art. 35 RODO): prowadzi przez pytania, ryzyka, co jest nieaktualne
  audyt [co]           Audyt ochrony danych: punkty kontrolne, fakty z projektu, ustalenia z terminem
  breach --tables a,b  Skutki naruszenia i szkic zgłoszenia z art. 33 RODO
  breach-card          Karta decyzji o naruszeniu: fakty, oceny, decyzja człowieka
  ankieta <co>         Ankiety klientów i dostawców: dowody, luki, pakiet z sumami

Wniosek osoby (te polecenia łączą się z bazą z pliku konektora)
  setup                Zaproponuj stonekeep.connector.yaml; z --offline nic nie jest wysyłane
  discover             Tabele, powiązania i kolumny z danymi osobowymi w bazie; tylko czyta
  delete               Usuń albo zanonimizuj dane jednej osoby; bez --apply pokazuje plan
  export               Kopia danych jednej osoby jako ZIP
  mask                 Kopia bazy do testów z danymi osobowymi zamienionymi na zmyślone
  request-status <raport.json>  Czy wniosek można zamknąć?
  retention plan       Co wolno usunąć, a co zostaje; tylko liczy
  evidence export|verify|verify-ledger   Historia zgód, którą da się sprawdzić
  zamowienia plan <plik>  Kopie jednego zamówienia w sklepie, Base i Allegro; bez sieci
  shop plan|config|find  Sklep WooCommerce albo PrestaShop: plan wniosku, konektor, szukanie osoby
  mongo schema|find|export  Baza MongoDB: nazwy pól, dokumenty osoby, kopia; tylko czyta

Inne
  skill                Zapisz SKILL.md, instrukcje dla agentów AI
  -h, --help           Ta pomoc; po nazwie polecenia: jego opcje
  -v, --version        Numer wersji

Kody wyjścia: 0 w porządku; 1 znaleziono coś, co wymaga uwagi (np. pole spoza mapy); 2 błąd użycia,
ustawień, bezpieczeństwa albo bazy; 3 część konektorów zawiodła; 4 wniosku nie można jeszcze zamknąć albo
wynik jest niepełny; 5 zatrzymano celowo i niczego nie zmieniono, także po Ctrl+D przy pytaniu.
Adresy baz i sekrety program czyta ze zmiennych środowiskowych, które nazywa plik konektora. Wyniki nie
zawierają wartości z bazy ani klucza osoby. Stonekeep działa na Twoim komputerze i nie wysyła telemetrii.
Z siecią łączą się tylko polecenia, które po to są: do Twojej bazy i usług, do modelu AI, a po
stonekeep panel polacz do panelu agencji.
`;

/** The names that have a text of their own here. */
export const commandsWithHelp = (): string[] => Object.keys(COMMANDS);

/**
 * The options of one command, or the general text when the command has none here. `program` is what
 * this person types to start it; the caller makes the usage lines typeable in the same way.
 */
export function helpFor(command: string | undefined, program = 'stonekeep'): string {
  const name = command === undefined ? undefined : (ALIASES[command] ?? command);
  const own = name === undefined ? undefined : COMMANDS[name];
  return own === undefined
    ? generalHelp(program)
    : `${own}\nWszystkie polecenia: ${program} --help\n`;
}

/** After a mistake: one line instead of the whole text. */
export const seeHelp = (program = 'stonekeep'): string =>
  `Lista poleceń: ${program} --help. Opcje polecenia: ${program} <polecenie> --help\n`;

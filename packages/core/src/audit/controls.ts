/**
 * The control points of `stonekeep audyt`: what a small Polish firm that runs a shop or writes software
 * for others is asked about its processing of personal data. Each point names the provision of the GDPR
 * it comes from. The provisions were read in the Polish text of the Official Journal (L 119 of 4.5.2016);
 * what was read and what was not is written in `packages/docs/audyt.md`.
 *
 * A point of the kind `dobra-praktyka` is no duty of the regulation: it is asked because the answer
 * helps with a duty, and the report says so.
 *
 * `facts` names what the program shows from the files of the project for this point. A fact never
 * answers the point: a person does, and that answer goes out of date when one of these facts changes.
 */

export const AREAS = [
  { id: 'podstawy', title: 'Podstawy prawne i zasady przetwarzania' },
  { id: 'informacja', title: 'Obowiązki informacyjne (art. 12 do 14)' },
  { id: 'rejestr', title: 'Rejestr czynności przetwarzania (art. 30)' },
  {
    id: 'powierzenie',
    title: 'Podmioty przetwarzające, współadministratorzy i umowy (art. 26, 28 i 29)',
  },
  { id: 'zadania', title: 'Żądania osób (art. 12, 15 do 22)' },
  { id: 'retencja', title: 'Okresy przechowywania' },
  { id: 'bezpieczenstwo', title: 'Bezpieczeństwo przetwarzania (art. 32)' },
  { id: 'naruszenia', title: 'Naruszenia ochrony danych (art. 33 i 34)' },
  { id: 'dpia', title: 'Ocena skutków dla ochrony danych (art. 35)' },
  { id: 'iod', title: 'Inspektor ochrony danych (art. 37 do 39)' },
  {
    id: 'przekazania',
    title: 'Państwa trzecie: przekazywanie danych (rozdział V) i przedstawiciel w Unii (art. 27)',
  },
  { id: 'projektowanie', title: 'Ochrona danych w fazie projektowania i domyślna (art. 25)' },
  {
    id: 'polskie',
    title:
      'Przepisy polskie: ustawa o ochronie danych, Prawo komunikacji elektronicznej, Kodeks pracy',
  },
  { id: 'wlasne', title: 'Punkty własne firmy' },
] as const;
export type AreaId = (typeof AREAS)[number]['id'];

export const EVIDENCE_KEYS = [
  'czynnosci',
  'podstawy',
  'szczegolne',
  'pola',
  'tabele',
  'kategorie',
  'odbiorcy',
  'przekazania',
  'okresy',
  'reguly',
  'srodki',
  'iod',
  'dpia',
  'luki',
  'przetwarzajacy',
  'drogi',
] as const;
export type EvidenceKey = (typeof EVIDENCE_KEYS)[number];

export type ControlKind = 'obowiazek' | 'obowiazek-pl' | 'dobra-praktyka' | 'wlasny';

export interface Control {
  id: string;
  area: AreaId;
  kind: ControlKind;
  /** The provision the question comes from. For a good practice: the provision it helps with. */
  legal: string;
  question: string;
  why: string;
  /** What a person can point to as evidence. */
  evidence: string;
  facts: readonly EvidenceKey[];
  /** When the point usually does not apply. Shown as a hint; a person still decides and says why. */
  notApplicable?: string;
  /**
   * The point is about the data protection officer. When the officer answers it, the officer judges
   * the officer's own position, and the report says so (Art. 38(6)).
   */
  aboutOfficer?: true;
}

export const KIND_PL: Readonly<Record<ControlKind, string>> = {
  obowiazek: 'obowiązek z RODO',
  'obowiazek-pl': 'obowiązek z ustawy polskiej',
  'dobra-praktyka': 'dobra praktyka, nie obowiązek z RODO',
  wlasny: 'punkt własny firmy, nie z listy programu',
};

export const CONTROLS: readonly Control[] = [
  // --- legal bases and principles -----------------------------------------------------------------
  {
    id: 'podstawa-prawna',
    area: 'podstawy',
    kind: 'obowiazek',
    legal: 'art. 6 ust. 1 RODO',
    question: 'Czy każda czynność przetwarzania ma wskazaną podstawę prawną?',
    why: 'Przetwarzanie jest zgodne z prawem wyłącznie wtedy, gdy zachodzi co najmniej jedna z podstaw z art. 6 ust. 1. Podstawę trzeba znać przed zebraniem danych, bo od niej zależą prawa osób i treść klauzuli.',
    evidence:
      'Rejestr czynności z podstawą przy każdej czynności; dla prawnie uzasadnionego interesu zapisane uzasadnienie, dlaczego ten interes przeważa.',
    facts: ['podstawy'],
  },
  {
    id: 'zgoda',
    area: 'podstawy',
    kind: 'obowiazek',
    legal: 'art. 7 ust. 1 i 3 RODO',
    question:
      'Czy tam, gdzie podstawą jest zgoda, umiecie wykazać, że osoba jej udzieliła, i czy zgodę można wycofać równie łatwo, jak się jej udziela?',
    why: 'Administrator musi być w stanie wykazać zgodę, a jej wycofanie musi być równie łatwe jak wyrażenie.',
    evidence:
      'Zapis chwili i treści zgody (na przykład pole z datą zgody i wersją treści), link do wypisania w każdej wiadomości, opis tego, co dzieje się z danymi po wycofaniu.',
    facts: ['podstawy'],
    notApplicable: 'gdy żadna czynność nie opiera się na zgodzie',
  },
  {
    id: 'zgoda-dziecka',
    area: 'podstawy',
    kind: 'obowiazek',
    legal: 'art. 8 ust. 1 i 2 RODO',
    question:
      'Czy tam, gdzie usługę internetową oferujecie bezpośrednio dziecku na podstawie zgody, zgodę za dziecko poniżej 16 lat wyraża albo aprobuje rodzic lub opiekun i czy staracie się to sprawdzić?',
    why: 'Przy usługach społeczeństwa informacyjnego oferowanych bezpośrednio dziecku zgoda dziecka, które ukończyło 16 lat, jest skuteczna. Poniżej tego wieku zgodę wyraża lub aprobuje osoba sprawująca władzę rodzicielską lub opiekę, a administrator, uwzględniając dostępną technologię, podejmuje rozsądne starania, by to zweryfikować. Państwo może przewidzieć niższą granicę, co najmniej 13 lat; w tekście jednolitym polskiej ustawy o ochronie danych osobowych (Dz. U. z 2019 r. poz. 1781) takiego przepisu nie ma.',
    evidence:
      'Opis tego, do kogo usługa jest kierowana, pytanie o wiek albo inny sposób ustalenia wieku przy zgodzie i sposób uzyskania zgody rodzica lub opiekuna.',
    facts: ['podstawy'],
    notApplicable:
      'gdy żadnej usługi nie oferujecie bezpośrednio dzieciom albo nie opieracie jej na zgodzie',
  },
  {
    id: 'dane-szczegolne',
    area: 'podstawy',
    kind: 'obowiazek',
    legal: 'art. 9 ust. 1 i 2 RODO',
    question:
      'Czy dla danych szczególnych kategorii (na przykład o zdrowiu) wskazano wyjątek z art. 9 ust. 2, który pozwala je przetwarzać?',
    why: 'Przetwarzanie takich danych jest co do zasady zabronione. Wolno je przetwarzać tylko w przypadkach wymienionych w art. 9 ust. 2, obok podstawy z art. 6.',
    evidence:
      'Rejestr czynności z wyjątkiem z art. 9 ust. 2 przy czynności, która obejmuje takie dane; przepis albo treść wyraźnej zgody, na której wyjątek się opiera.',
    facts: ['szczegolne'],
    notApplicable: 'gdy firma nie przetwarza danych szczególnych kategorii',
  },
  {
    id: 'minimalizacja',
    area: 'podstawy',
    kind: 'obowiazek',
    legal: 'art. 5 ust. 1 lit. c RODO',
    question:
      'Czy zbieracie tylko te dane, które są niezbędne do celów, w których je przetwarzacie?',
    why: 'Dane mają być adekwatne, stosowne i ograniczone do tego, co niezbędne do celów. Każda kolumna, której nikt nie potrzebuje, to ryzyko bez korzyści.',
    evidence:
      'Przegląd pól z mapy danych z zapisem, do czego każda grupa pól służy; decyzje o usunięciu pól zbędnych.',
    facts: ['pola'],
  },
  {
    id: 'polityki',
    area: 'podstawy',
    kind: 'obowiazek',
    legal: 'art. 24 ust. 1 i 2 RODO',
    question:
      'Czy macie spisane zasady ochrony danych w zakresie proporcjonalnym do tego, co przetwarzacie, i czy są one przeglądane?',
    why: 'Administrator wdraża odpowiednie środki techniczne i organizacyjne, żeby przetwarzanie odbywało się zgodnie z rozporządzeniem i żeby móc to wykazać; środki te są w razie potrzeby poddawane przeglądom i uaktualniane. Polityki ochrony danych są wymagane, jeżeli jest to proporcjonalne w stosunku do czynności przetwarzania.',
    evidence:
      'Dokument z zasadami (kto ma dostęp, jak nadaje się uprawnienia, co robić przy naruszeniu, jak odpowiadać na żądania) z dniem ostatniego przeglądu.',
    facts: ['kategorie'],
  },

  // --- information duties -------------------------------------------------------------------------
  {
    id: 'klauzula',
    area: 'informacja',
    kind: 'obowiazek',
    legal: 'art. 13 ust. 1 i 2, art. 12 ust. 1 RODO',
    question:
      'Czy osoba dostaje podczas zbierania danych pełną informację: kto jest administratorem, cele i podstawy, odbiorcy, przekazania do państw trzecich, okres przechowywania i swoje prawa, prostym językiem?',
    why: 'Informacje z art. 13 podaje się podczas pozyskiwania danych, w zwięzłej, przejrzystej, zrozumiałej i łatwo dostępnej formie. Klauzula, która nie zgadza się z rejestrem (inni odbiorcy, inne okresy), wprowadza osoby w błąd.',
    evidence:
      'Aktualna treść klauzuli przy każdym formularzu (rejestracja, zamówienie, newsletter, kontakt), porównana z rejestrem czynności; dzień ostatniej zmiany.',
    facts: ['podstawy', 'odbiorcy', 'przekazania', 'okresy', 'iod'],
  },
  {
    id: 'klauzula-inne-zrodlo',
    area: 'informacja',
    kind: 'obowiazek',
    legal: 'art. 14 ust. 1 do 3 RODO',
    question:
      'Czy osoby, których dane dostajecie od kogoś innego, są informowane w rozsądnym terminie, najpóźniej w ciągu miesiąca albo przy pierwszym kontakcie?',
    why: 'Gdy danych nie zebrano od osoby, której dotyczą, administrator podaje jej informacje z art. 14, w tym źródło danych, w terminach z ust. 3.',
    evidence:
      'Lista źródeł danych spoza formularzy (na przykład import od partnera, dane odbiorcy przesyłki podane przez kupującego) i sposób poinformowania tych osób albo zapisany powód, dla którego obowiązek nie ma zastosowania (art. 14 ust. 5).',
    facts: [],
    notApplicable: 'gdy wszystkie dane pochodzą bezpośrednio od osób, których dotyczą',
  },
  {
    id: 'sprzeciw-marketing',
    area: 'informacja',
    kind: 'obowiazek',
    legal: 'art. 21 ust. 2 do 4 RODO',
    question:
      'Czy osoba dowiaduje się najpóźniej przy pierwszym kontakcie, że może sprzeciwić się marketingowi bezpośredniemu, i czy po sprzeciwie marketing ustaje?',
    why: 'Po sprzeciwie wobec marketingu bezpośredniego danych nie wolno już przetwarzać do takich celów. O prawie do sprzeciwu informuje się najpóźniej przy okazji pierwszej komunikacji, jasno i odrębnie od wszelkich innych informacji.',
    evidence:
      'Treść pierwszej wiadomości marketingowej z informacją o sprzeciwie; opis tego, jak sprzeciw trafia na listę wykluczeń i kto to sprawdza.',
    facts: ['podstawy'],
    notApplicable: 'gdy firma nie prowadzi marketingu bezpośredniego',
  },

  // --- the record ---------------------------------------------------------------------------------
  {
    id: 'rejestr-czynnosci',
    area: 'rejestr',
    kind: 'obowiazek',
    legal: 'art. 30 ust. 1, 3 i 4 RODO',
    question:
      'Czy prowadzicie rejestr czynności przetwarzania ze wszystkimi elementami z art. 30 ust. 1 i czy jest on aktualny?',
    why: 'Rejestr zawiera między innymi cele, kategorie osób i danych, kategorie odbiorców, przekazania do państw trzecich oraz, jeżeli jest to możliwe, planowane terminy usunięcia i ogólny opis środków bezpieczeństwa. Ma formę pisemną, w tym elektroniczną, i jest udostępniany organowi nadzorczemu na żądanie.',
    evidence:
      'Plik rejestru bez pozycji „TODO”, z dniem ostatniego przeglądu; wydruk albo eksport, który można pokazać organowi.',
    facts: ['czynnosci', 'podstawy', 'odbiorcy', 'przekazania', 'okresy', 'srodki', 'luki'],
    notApplicable:
      'gdy firma korzysta ze zwolnienia z art. 30 ust. 5 (mniej niż 250 osób, przetwarzanie sporadyczne, bez ryzyka dla osób i bez danych z art. 9 i 10); sklep, który stale obsługuje klientów, zwykle z niego nie korzysta',
  },
  {
    id: 'rejestr-pokrycie',
    area: 'rejestr',
    kind: 'dobra-praktyka',
    legal: 'pomaga wykazać art. 30 ust. 1 lit. c RODO',
    question:
      'Czy każda tabela z danymi osobowymi, którą widać w projekcie, jest przypisana do czynności z rejestru?',
    why: 'Rejestr opisuje kategorie danych. Tabela, której nie ma w żadnej czynności, to dane, o których rejestr milczy: nikt nie wskazał dla nich celu, podstawy ani okresu.',
    evidence:
      'Lista tabel z mapy danych z czynnością przy każdej; dla tabeli bez czynności decyzja: dopisać do rejestru albo usunąć dane.',
    facts: ['tabele', 'luki'],
  },
  {
    id: 'rejestr-przetwarzajacego',
    area: 'rejestr',
    kind: 'obowiazek',
    legal: 'art. 30 ust. 2 RODO',
    question:
      'Czy jako podmiot przetwarzający prowadzicie rejestr kategorii czynności wykonywanych w imieniu każdego administratora?',
    why: 'Podmiot przetwarzający prowadzi własny rejestr: dla każdego administratora kategorie przetwarzań, przekazania do państw trzecich i, jeżeli jest to możliwe, ogólny opis środków bezpieczeństwa.',
    evidence:
      'Plik rejestru podmiotu przetwarzającego z każdym klientem, dla którego firma przetwarza dane (hosting, utrzymanie systemu, wsparcie z dostępem do danych).',
    facts: ['przetwarzajacy'],
    notApplicable:
      'gdy firma nie przetwarza danych w imieniu innych administratorów (na przykład sklep bez usług dla innych firm)',
  },

  // --- processors ---------------------------------------------------------------------------------
  {
    id: 'wybor-przetwarzajacych',
    area: 'powierzenie',
    kind: 'obowiazek',
    legal: 'art. 28 ust. 1 RODO',
    question:
      'Czy przed powierzeniem danych sprawdzacie, że dostawca daje wystarczające gwarancje ochrony danych?',
    why: 'Administrator korzysta wyłącznie z usług takich podmiotów przetwarzających, które zapewniają wystarczające gwarancje wdrożenia odpowiednich środków technicznych i organizacyjnych.',
    evidence:
      'Dla każdego dostawcy z listy odbiorców: zapis tego, co sprawdzono (ankieta dostawcy, certyfikat, dokumentacja zabezpieczeń) i kiedy.',
    facts: ['odbiorcy'],
  },
  {
    id: 'umowy-powierzenia',
    area: 'powierzenie',
    kind: 'obowiazek',
    legal: 'art. 28 ust. 3 i 9 RODO',
    question:
      'Czy z każdym podmiotem przetwarzającym macie umowę powierzenia z elementami z art. 28 ust. 3, zawartą na piśmie albo elektronicznie?',
    why: 'Przetwarzanie przez podmiot przetwarzający odbywa się na podstawie umowy albo innego instrumentu prawnego. Umowa określa między innymi przetwarzanie wyłącznie na udokumentowane polecenie, poufność, środki z art. 32, zasady dalszego powierzenia, pomoc przy żądaniach osób, usunięcie albo zwrot danych po zakończeniu usługi i prawo do audytu.',
    evidence:
      'Lista dostawców, którzy są podmiotami przetwarzającymi, z miejscem przechowywania umowy i dniem jej zawarcia przy każdym; dla odbiorcy, który jest odrębnym administratorem (na przykład operator płatności w części usług), zapisany powód.',
    facts: ['odbiorcy'],
  },
  {
    id: 'dalsze-powierzenie',
    area: 'powierzenie',
    kind: 'obowiazek',
    legal: 'art. 28 ust. 2 i 4 RODO',
    question:
      'Czy jako podmiot przetwarzający korzystacie z dalszych podwykonawców tylko za uprzednią pisemną zgodą administratora i nakładacie na nich te same obowiązki ochrony danych?',
    why: 'Podmiot przetwarzający nie korzysta z usług innego podmiotu przetwarzającego bez uprzedniej szczegółowej lub ogólnej pisemnej zgody administratora, a wobec administratora odpowiada w pełni za swojego podwykonawcę.',
    evidence:
      'Lista podwykonawców z dostępem do danych klientów, zgoda każdego klienta (szczegółowa albo ogólna z informowaniem o zmianach) i umowy z podwykonawcami.',
    facts: ['przetwarzajacy'],
    notApplicable: 'gdy firma nie przetwarza danych w imieniu innych administratorów',
  },
  {
    id: 'wspoladministratorzy',
    area: 'powierzenie',
    kind: 'obowiazek',
    legal: 'art. 26 ust. 1 i 2 RODO',
    question:
      'Czy tam, gdzie cele i sposoby przetwarzania ustalacie wspólnie z inną firmą, macie z nią uzgodnienia o podziale obowiązków i czy osoby znają ich zasadniczą treść?',
    why: 'Jeżeli co najmniej dwóch administratorów wspólnie ustala cele i sposoby przetwarzania, są oni współadministratorami. W drodze wspólnych uzgodnień określają w przejrzysty sposób, kto wypełnia które obowiązki, zwłaszcza wobec żądań osób i obowiązków informacyjnych. Zasadnicza treść uzgodnień jest udostępniana osobom, których dane dotyczą.',
    evidence:
      'Lista przypadków współadministrowania (na przykład wspólna akcja z partnerem, strona firmy w serwisie społecznościowym), uzgodnienia z każdym partnerem i miejsce, w którym osoba może przeczytać ich zasadniczą treść.',
    facts: ['odbiorcy'],
    notApplicable: 'gdy z nikim nie ustalacie wspólnie celów i sposobów przetwarzania',
  },
  {
    id: 'polecenie-administratora',
    area: 'powierzenie',
    kind: 'obowiazek',
    legal: 'art. 29 i art. 32 ust. 4 RODO',
    question:
      'Czy osoby, które mają dostęp do danych (pracownicy, współpracownicy), przetwarzają je wyłącznie na polecenie administratora?',
    why: 'Każda osoba działająca z upoważnienia administratora albo podmiotu przetwarzającego, która ma dostęp do danych, przetwarza je wyłącznie na polecenie administratora.',
    evidence:
      'Lista osób z dostępem do danych według ról, sposób nadawania i odbierania uprawnień, zobowiązanie do poufności; forma (na przykład pisemne upoważnienie) należy do firmy, rozporządzenie jej nie narzuca.',
    facts: [],
  },

  // --- requests of persons ------------------------------------------------------------------------
  {
    id: 'zadania-termin',
    area: 'zadania',
    kind: 'obowiazek',
    legal: 'art. 12 ust. 2 do 4 i 6 RODO',
    question:
      'Czy na żądanie osoby odpowiadacie bez zbędnej zwłoki, najpóźniej w ciągu miesiąca, a odmowę uzasadniacie?',
    why: 'Administrator ułatwia wykonanie praw i odpowiada w terminie miesiąca od otrzymania żądania; termin można przedłużyć o dwa miesiące, informując o tym osobę w pierwszym miesiącu. Gdy nie podejmuje działań, podaje powody i informuje o prawie do skargi. Dodatkowych informacji do potwierdzenia tożsamości wolno żądać przy uzasadnionych wątpliwościach.',
    evidence:
      'Opis tego, gdzie trafiają żądania i kto na nie odpowiada; rejestr żądań z dniem wpływu i dniem odpowiedzi; wzory odpowiedzi.',
    facts: [],
  },
  {
    id: 'dostep-kopia',
    area: 'zadania',
    kind: 'obowiazek',
    legal: 'art. 15 ust. 1 i 3 RODO',
    question:
      'Czy umiecie znaleźć wszystkie dane jednej osoby i wydać jej kopię razem z informacjami z art. 15 ust. 1?',
    why: 'Osoba ma prawo uzyskać potwierdzenie, czy jej dane są przetwarzane, dostęp do nich i kopię. Kopia jest niepełna, jeśli nikt nie wie, w których tabelach są dane tej osoby.',
    evidence:
      'Próba wykonana na koncie testowym: z których tabel i systemów zebrano dane, ile to trwało, kto sprawdził wynik.',
    facts: ['tabele'],
  },
  {
    id: 'sprostowanie-usuniecie',
    area: 'zadania',
    kind: 'obowiazek',
    legal: 'art. 16, art. 17 ust. 1 i 3 oraz art. 18 ust. 1 RODO',
    question:
      'Czy umiecie sprostować, usunąć albo ograniczyć przetwarzanie danych jednej osoby i wiecie, których danych usunąć jeszcze nie wolno?',
    why: 'Osoba ma prawo do niezwłocznego sprostowania i, w przypadkach z art. 17 ust. 1, usunięcia danych oraz do ograniczenia przetwarzania. Prawo do usunięcia nie ma zastosowania między innymi w zakresie, w jakim przetwarzanie jest niezbędne do wywiązania się z prawnego obowiązku albo do ustalenia, dochodzenia lub obrony roszczeń (art. 17 ust. 3); odpowiedź musi to rozróżniać.',
    evidence:
      'Opis procedury usunięcia z listą danych, które zostają, i podstawą ich zachowania; próba na koncie testowym; sposób oznaczenia danych o ograniczonym przetwarzaniu.',
    facts: ['tabele', 'okresy'],
  },
  {
    id: 'powiadomienie-odbiorcow',
    area: 'zadania',
    kind: 'obowiazek',
    legal: 'art. 19 RODO',
    question:
      'Czy po sprostowaniu, usunięciu albo ograniczeniu przetwarzania informujecie o tym odbiorców, którym dane ujawniono?',
    why: 'Administrator informuje każdego odbiorcę o sprostowaniu, usunięciu albo ograniczeniu, chyba że jest to niemożliwe albo wymaga niewspółmiernie dużego wysiłku.',
    evidence:
      'Lista odbiorców z opisem, jak każdy z nich dowiaduje się o usunięciu albo zmianie danych (wywołanie API, wiadomość, panel dostawcy).',
    facts: ['odbiorcy'],
    notApplicable: 'gdy danych nie ujawnia się żadnym odbiorcom',
  },
  {
    id: 'przenoszenie',
    area: 'zadania',
    kind: 'obowiazek',
    legal: 'art. 20 ust. 1 RODO',
    question:
      'Czy umiecie wydać osobie jej dane w ustrukturyzowanym, powszechnie używanym formacie nadającym się do odczytu maszynowego?',
    why: 'Prawo do przenoszenia dotyczy danych, które osoba dostarczyła, gdy przetwarzanie opiera się na zgodzie albo umowie i odbywa się w sposób zautomatyzowany.',
    evidence:
      'Przykładowy plik (na przykład JSON albo CSV) z konta testowego i opis, kto go przygotowuje.',
    facts: ['podstawy'],
  },
  {
    id: 'decyzje-automatyczne',
    area: 'zadania',
    kind: 'obowiazek',
    legal: 'art. 22 ust. 1 i 3 RODO',
    question:
      'Czy przy decyzjach opartych wyłącznie na zautomatyzowanym przetwarzaniu, które wywołują wobec osoby skutki prawne albo podobnie istotne, osoba może uzyskać interwencję człowieka?',
    why: 'Osoba ma prawo nie podlegać takiej decyzji. Gdy jest ona dopuszczalna na podstawie umowy albo wyraźnej zgody, administrator zapewnia co najmniej prawo do interwencji ludzkiej, do wyrażenia stanowiska i do zakwestionowania decyzji.',
    evidence:
      'Lista decyzji podejmowanych bez udziału człowieka (na przykład automatyczna odmowa płatności odroczonej) i opis, jak osoba może poprosić o ich sprawdzenie.',
    facts: [],
    notApplicable: 'gdy firma nie podejmuje takich decyzji',
  },

  // --- retention ----------------------------------------------------------------------------------
  {
    id: 'okresy',
    area: 'retencja',
    kind: 'obowiazek',
    legal: 'art. 5 ust. 1 lit. e RODO',
    question:
      'Czy dla każdej czynności ustalono, jak długo dane są przechowywane, i dlaczego tak długo?',
    why: 'Dane przechowuje się w formie pozwalającej zidentyfikować osobę przez okres nie dłuższy, niż jest to niezbędne do celów. Okres bez uzasadnienia trudno obronić.',
    evidence:
      'Okres przy każdej czynności w rejestrze, z przepisem albo powodem (na przykład przepisy o rachunkowości, termin przedawnienia roszczeń).',
    facts: ['okresy', 'reguly'],
  },
  {
    id: 'usuwanie-po-okresie',
    area: 'retencja',
    kind: 'obowiazek',
    legal: 'art. 5 ust. 1 lit. e i art. 17 ust. 1 lit. a RODO',
    question:
      'Czy po upływie okresu dane są faktycznie usuwane albo anonimizowane, także w kopiach zapasowych i u dostawców?',
    why: 'Okres zapisany w rejestrze niczego nie zmienia, dopóki nikt nie usuwa danych. Dane, które nie są już niezbędne do celów, podlegają usunięciu.',
    evidence:
      'Zadanie cykliczne albo procedura ręczna z dniem ostatniego wykonania i liczbą usuniętych rekordów; okres rotacji kopii zapasowych.',
    facts: ['okresy', 'reguly'],
  },

  // --- security -----------------------------------------------------------------------------------
  {
    id: 'srodki-bezpieczenstwa',
    area: 'bezpieczenstwo',
    kind: 'obowiazek',
    legal: 'art. 32 ust. 1 i 2 RODO',
    question:
      'Czy środki bezpieczeństwa dobrano do ryzyka: do rodzaju danych, ich ilości i tego, co grozi osobom przy utracie albo ujawnieniu?',
    why: 'Administrator i podmiot przetwarzający wdrażają środki odpowiadające ryzyku, w stosownym przypadku pseudonimizację i szyfrowanie oraz zdolność do ciągłego zapewnienia poufności, integralności i dostępności. Rozporządzenie nie podaje listy środków: wybór trzeba umieć uzasadnić.',
    evidence:
      'Opis środków (szyfrowanie, kontrola dostępu, logowanie dwuetapowe, aktualizacje) z powodem doboru; dla danych wrażliwych osobne środki.',
    facts: ['srodki', 'kategorie', 'drogi'],
  },
  {
    id: 'testowanie-srodkow',
    area: 'bezpieczenstwo',
    kind: 'obowiazek',
    legal: 'art. 32 ust. 1 lit. d RODO',
    question: 'Czy regularnie sprawdzacie, że środki bezpieczeństwa działają?',
    why: 'Wśród środków rozporządzenie wymienia regularne testowanie, mierzenie i ocenianie skuteczności środków technicznych i organizacyjnych.',
    evidence:
      'Zapis ostatniego przeglądu uprawnień, testu bezpieczeństwa albo skanu podatności z dniem i wynikiem; plan następnego.',
    facts: ['srodki'],
  },
  {
    id: 'odtwarzanie',
    area: 'bezpieczenstwo',
    kind: 'obowiazek',
    legal: 'art. 32 ust. 1 lit. c RODO',
    question: 'Czy umiecie szybko przywrócić dostęp do danych po awarii i czy to sprawdzono?',
    why: 'Wśród środków rozporządzenie wymienia zdolność do szybkiego przywrócenia dostępności danych i dostępu do nich w razie incydentu fizycznego lub technicznego. Kopia, której nikt nie próbował odtworzyć, nie jest dowodem.',
    evidence:
      'Zapis ostatniej próby odtworzenia z kopii zapasowej: dzień, czas trwania, kto wykonał, co odtworzono.',
    facts: [],
  },
  {
    id: 'szkolenia',
    area: 'bezpieczenstwo',
    kind: 'dobra-praktyka',
    legal: 'pomaga przy art. 32 ust. 4 i art. 39 ust. 1 lit. b RODO',
    question:
      'Czy osoby z dostępem do danych wiedzą, jak z nimi postępować i komu zgłosić incydent?',
    why: 'Rozporządzenie nie nakazuje administratorowi szkoleń wprost; wymienia je wśród działań, które monitoruje inspektor. W praktyce większość naruszeń zaczyna się od błędu człowieka, a zgłoszenie w 72 godziny wymaga, żeby pracownik wiedział, komu je przekazać.',
    evidence:
      'Lista osób z dniem wprowadzenia albo szkolenia; krótka instrukcja postępowania przy incydencie.',
    facts: [],
  },

  // --- breaches -----------------------------------------------------------------------------------
  {
    id: 'zgloszenie-naruszenia',
    area: 'naruszenia',
    kind: 'obowiazek',
    legal: 'art. 33 ust. 1 i 3 RODO',
    question:
      'Czy wiecie, kto i jak zgłasza naruszenie Prezesowi UODO w ciągu 72 godzin od jego stwierdzenia i kto ocenia, czy zgłoszenie jest potrzebne?',
    why: 'Naruszenie zgłasza się organowi nadzorczemu bez zbędnej zwłoki, w miarę możliwości nie później niż w terminie 72 godzin po stwierdzeniu, chyba że jest mało prawdopodobne, by skutkowało ryzykiem naruszenia praw lub wolności osób. Zgłoszenie po terminie wymaga wyjaśnienia opóźnienia.',
    evidence:
      'Procedura z rolami i kontaktami, wzór zgłoszenia z elementami z art. 33 ust. 3, zapis próby albo ostatniego zdarzenia.',
    facts: [],
  },
  {
    id: 'rejestr-naruszen',
    area: 'naruszenia',
    kind: 'obowiazek',
    legal: 'art. 33 ust. 5 RODO',
    question:
      'Czy dokumentujecie wszystkie naruszenia, także te, których nie zgłoszono organowi: okoliczności, skutki i podjęte działania?',
    why: 'Administrator dokumentuje wszelkie naruszenia ochrony danych osobowych. Dokumentacja ma pozwolić organowi nadzorczemu sprawdzić, czy przestrzegano art. 33.',
    evidence:
      'Rejestr naruszeń, także pusty, z zapisem oceny ryzyka przy każdym zdarzeniu i powodem niezgłoszenia.',
    facts: [],
  },
  {
    id: 'zawiadomienie-osob',
    area: 'naruszenia',
    kind: 'obowiazek',
    legal: 'art. 34 ust. 1 do 3 RODO',
    question:
      'Czy wiecie, kiedy i jak zawiadomić osoby, których dotyczy naruszenie z wysokim ryzykiem dla ich praw lub wolności?',
    why: 'Przy wysokim ryzyku administrator bez zbędnej zwłoki zawiadamia osoby jasnym i prostym językiem. Art. 34 ust. 3 wymienia przypadki, w których zawiadomienie nie jest wymagane, na przykład skuteczne szyfrowanie danych.',
    evidence: 'Wzór zawiadomienia, kanał kontaktu z klientami i kryteria oceny wysokiego ryzyka.',
    facts: ['kategorie'],
  },
  {
    id: 'naruszenie-u-przetwarzajacego',
    area: 'naruszenia',
    kind: 'obowiazek',
    legal: 'art. 33 ust. 2 RODO',
    question:
      'Czy naruszenie stwierdzone u podmiotu przetwarzającego trafia do administratora bez zbędnej zwłoki: od waszych dostawców do was, a od was do waszych klientów, gdy to wy przetwarzacie ich dane?',
    why: 'Podmiot przetwarzający po stwierdzeniu naruszenia bez zbędnej zwłoki zgłasza je administratorowi. Bez tej wiadomości administrator nie zgłosi naruszenia organowi na czas.',
    evidence:
      'Postanowienia umów o zgłaszaniu naruszeń z kontaktem po obu stronach; dla firmy, która przetwarza dane klientów, procedura zawiadomienia klienta.',
    facts: ['odbiorcy', 'przetwarzajacy'],
  },

  // --- impact assessment --------------------------------------------------------------------------
  {
    id: 'dpia-potrzeba',
    area: 'dpia',
    kind: 'obowiazek',
    legal: 'art. 35 ust. 1, 3 i 4 RODO',
    question:
      'Czy dla każdej czynności sprawdzono, czy wymaga oceny skutków dla ochrony danych, i zapisano decyzję z uzasadnieniem?',
    why: 'Ocena skutków jest wymagana przed rozpoczęciem przetwarzania, które z dużym prawdopodobieństwem może powodować wysokie ryzyko, w szczególności w przypadkach z art. 35 ust. 3 i z wykazu Prezesa UODO. Żeby to wiedzieć, każdą czynność trzeba przejrzeć.',
    evidence:
      'Zapis wstępnej oceny i decyzji dla każdej czynności (`stonekeep dpia wstepna`), z rolą osoby, która zdecydowała.',
    facts: ['dpia', 'szczegolne'],
  },
  {
    id: 'dpia-wykonanie',
    area: 'dpia',
    kind: 'obowiazek',
    legal: 'art. 35 ust. 2, 7 i 11 RODO',
    question:
      'Czy tam, gdzie ocena skutków jest wymagana, została przeprowadzona z elementami z art. 35 ust. 7 i jest przeglądana, gdy zmienia się ryzyko?',
    why: 'Ocena zawiera co najmniej opis operacji i celów, ocenę niezbędności i proporcjonalności, ocenę ryzyka dla osób i środki zaradcze. Przy jej dokonywaniu administrator konsultuje się z inspektorem, jeżeli go wyznaczono, i dokonuje przeglądu przynajmniej wtedy, gdy zmienia się ryzyko.',
    evidence:
      'Zakończona i aktualna ocena dla każdej czynności, dla której zdecydowano, że jest potrzebna.',
    facts: ['dpia'],
    notApplicable: 'gdy dla żadnej czynności ocena skutków nie jest wymagana',
  },

  // --- the officer --------------------------------------------------------------------------------
  {
    id: 'iod-wyznaczenie',
    area: 'iod',
    aboutOfficer: true,
    kind: 'obowiazek',
    legal: 'art. 37 ust. 1 RODO',
    question:
      'Czy sprawdzono, czy firma musi wyznaczyć inspektora ochrony danych, i zapisano wynik z uzasadnieniem?',
    why: 'Inspektora wyznacza się zawsze, gdy główna działalność polega na regularnym i systematycznym monitorowaniu osób na dużą skalę albo na przetwarzaniu na dużą skalę danych szczególnych kategorii lub danych o wyrokach (a także w organach i podmiotach publicznych). W innych przypadkach wyznaczenie jest dobrowolne.',
    evidence:
      'Notatka z analizy trzech przypadków z art. 37 ust. 1 z dniem i rolą osoby, która ją sporządziła; gdy inspektor jest, dokument wyznaczenia.',
    facts: ['iod', 'szczegolne'],
  },
  {
    id: 'iod-kontakt',
    area: 'iod',
    aboutOfficer: true,
    kind: 'obowiazek',
    legal: 'art. 37 ust. 7 RODO',
    question:
      'Czy dane kontaktowe inspektora są opublikowane i czy zawiadomiono o nich organ nadzorczy?',
    why: 'Administrator albo podmiot przetwarzający publikują dane kontaktowe inspektora ochrony danych i zawiadamiają o nich organ nadzorczy.',
    evidence:
      'Miejsce publikacji kontaktu (strona, klauzula) i potwierdzenie zawiadomienia Prezesa UODO.',
    facts: ['iod'],
    notApplicable: 'gdy inspektora nie wyznaczono',
  },
  {
    id: 'iod-pozycja',
    area: 'iod',
    aboutOfficer: true,
    kind: 'obowiazek',
    legal: 'art. 38 ust. 1 do 3 i 6 RODO',
    question:
      'Czy inspektor jest włączany we wszystkie sprawy ochrony danych, ma do tego zasoby, nie dostaje instrukcji co do wykonywania zadań i nie ma konfliktu interesów?',
    why: 'Inspektor ma być właściwie i niezwłocznie włączany we wszystkie sprawy dotyczące ochrony danych, dostawać niezbędne zasoby i podlegać bezpośrednio najwyższemu kierownictwu. Inne jego obowiązki nie mogą powodować konfliktu interesów.',
    evidence:
      'Opis tego, kiedy inspektor jest pytany o zdanie (nowe funkcje, nowi dostawcy, naruszenia), komu podlega i jakie inne funkcje pełni.',
    facts: ['iod'],
    notApplicable: 'gdy inspektora nie wyznaczono',
  },

  // --- transfers ----------------------------------------------------------------------------------
  {
    id: 'przekazania',
    area: 'przekazania',
    kind: 'obowiazek',
    legal: 'art. 44, art. 45 ust. 1, art. 46 i art. 49 RODO',
    question:
      'Czy wiecie, którzy dostawcy przetwarzają dane poza Europejskim Obszarem Gospodarczym, i czy każde takie przekazanie ma podstawę z rozdziału V?',
    why: 'Przekazanie do państwa trzeciego jest dopuszczalne tylko na warunkach rozdziału V: decyzja Komisji stwierdzająca odpowiedni stopień ochrony, odpowiednie zabezpieczenia (na przykład standardowe klauzule ochrony danych) albo wyjątek z art. 49. Wymóg obejmuje także dalsze przekazania przez dostawcę.',
    evidence:
      'Dla każdego dostawcy: państwo przetwarzania i podstawa przekazania (decyzja Komisji, standardowe klauzule z dniem zawarcia) albo zapis, że dane nie opuszczają EOG.',
    facts: ['przekazania', 'odbiorcy'],
  },

  {
    id: 'przedstawiciel-w-unii',
    area: 'przekazania',
    kind: 'obowiazek',
    legal: 'art. 27 ust. 1 i 2 RODO',
    question:
      'Jeżeli firma nie ma jednostki organizacyjnej w Unii, a oferuje towary lub usługi osobom w Unii albo monitoruje ich zachowanie: czy wyznaczyła na piśmie przedstawiciela w Unii?',
    why: 'Obowiązek dotyczy administratora i podmiotu przetwarzającego spoza Unii, do których rozporządzenie stosuje się na podstawie art. 3 ust. 2. Nie ma zastosowania między innymi do przetwarzania sporadycznego, które nie obejmuje na dużą skalę danych szczególnych kategorii i jest mało prawdopodobne, by powodowało ryzyko dla osób. Pytanie zadajemy, bo software house bywa częścią grupy albo pracuje dla klienta spoza Unii.',
    evidence:
      'Adres siedziby albo oddziału w Unii; dla firmy spoza Unii pisemne wyznaczenie przedstawiciela i miejsce, w którym podano jego dane.',
    facts: [],
    notApplicable: 'gdy firma ma siedzibę albo oddział w Polsce lub w innym państwie Unii',
  },

  // --- by design and by default -------------------------------------------------------------------
  {
    id: 'faza-projektowania',
    area: 'projektowanie',
    kind: 'obowiazek',
    legal: 'art. 25 ust. 1 RODO',
    question:
      'Czy przy każdej zmianie, która dotyka danych osobowych (nowa kolumna, nowy dostawca, nowa funkcja), ktoś ocenia ją pod kątem ochrony danych, zanim trafi do klientów?',
    why: 'Administrator uwzględnia ochronę danych zarówno przy określaniu sposobów przetwarzania, jak i w czasie samego przetwarzania, i wdraża środki, takie jak pseudonimizacja, które realizują zasady ochrony danych, na przykład minimalizację.',
    evidence:
      'Krok w procesie zmian (przegląd zmiany, kontrola w CI, pytanie do inspektora) z przykładem zmiany, przy której zadziałał.',
    facts: ['pola', 'odbiorcy'],
  },
  {
    id: 'domyslna-ochrona',
    area: 'projektowanie',
    kind: 'obowiazek',
    legal: 'art. 25 ust. 2 RODO',
    question:
      'Czy domyślnie przetwarzane są tylko dane niezbędne do danego celu i czy bez działania osoby jej dane nie są udostępniane nieokreślonej liczbie osób?',
    why: 'Obowiązek dotyczy ilości zbieranych danych, zakresu przetwarzania, okresu przechowywania i dostępności. Na przykład profil klienta albo recenzja z nazwiskiem nie powinny być publiczne bez decyzji osoby.',
    evidence:
      'Przegląd formularzy (które pola są obowiązkowe i dlaczego) i ustawień widoczności danych klienta.',
    facts: ['pola'],
  },

  // --- Polish acts ----------------------------------------------------------------------------------
  {
    id: 'iod-zawiadomienie-uodo',
    area: 'polskie',
    kind: 'obowiazek-pl',
    aboutOfficer: true,
    legal: 'art. 10 ust. 1, 4 i 6 ustawy z 10 maja 2018 r. o ochronie danych osobowych',
    question:
      'Czy o wyznaczeniu inspektora ochrony danych zawiadomiliście Prezesa UODO w ciągu 14 dni i czy tak samo zgłaszacie każdą zmianę jego danych oraz odwołanie?',
    why: 'Podmiot, który wyznaczył inspektora, zawiadamia Prezesa Urzędu w terminie 14 dni od dnia wyznaczenia i wskazuje imię, nazwisko oraz adres poczty elektronicznej lub numer telefonu inspektora. W tym samym terminie zgłasza każdą zmianę tych danych i odwołanie inspektora. Zawiadomienie ma postać elektroniczną z kwalifikowanym podpisem elektronicznym albo podpisem potwierdzonym profilem zaufanym.',
    evidence:
      'Potwierdzenie złożenia zawiadomienia z dniem wyznaczenia i dniem zgłoszenia; przy zmianie inspektora albo jego danych potwierdzenie zgłoszenia zmiany.',
    facts: ['iod'],
    notApplicable: 'gdy firma nie wyznaczyła inspektora ochrony danych',
  },
  {
    id: 'iod-dane-na-stronie',
    area: 'polskie',
    kind: 'obowiazek-pl',
    aboutOfficer: true,
    legal: 'art. 11 ustawy z 10 maja 2018 r. o ochronie danych osobowych',
    question:
      'Czy imię, nazwisko i adres e-mail lub numer telefonu inspektora są na waszej stronie internetowej, a jeżeli strony nie macie, w miejscu prowadzenia działalności?',
    why: 'Podmiot, który wyznaczył inspektora, udostępnia te dane niezwłocznie po wyznaczeniu na swojej stronie internetowej, a jeżeli nie prowadzi własnej strony, w sposób ogólnie dostępny w miejscu prowadzenia działalności. To więcej niż dane kontaktowe z art. 37 ust. 7 RODO: ustawa wymaga imienia i nazwiska.',
    evidence: 'Adres strony z danymi inspektora i dzień, w którym je tam umieszczono.',
    facts: ['iod'],
    notApplicable: 'gdy firma nie wyznaczyła inspektora ochrony danych',
  },
  {
    id: 'marketing-zgoda',
    area: 'polskie',
    kind: 'obowiazek-pl',
    legal: 'art. 398 ust. 1 i 2 oraz art. 400 Prawa komunikacji elektronicznej',
    question:
      'Czy informację handlową, w tym marketing bezpośredni, wysyłacie e-mailem, SMS-em albo przekazujecie telefonicznie tylko osobom, które wcześniej wyraziły na to zgodę?',
    why: 'Zakazane jest używanie automatycznych systemów wywołujących i telekomunikacyjnych urządzeń końcowych do przesyłania informacji handlowej, w tym marketingu bezpośredniego, chyba że abonent lub użytkownik końcowy uprzednio wyraził na to zgodę. Zgoda może być wyrażona przez udostępnienie adresu elektronicznego w celu przesyłania informacji handlowej. Do uzyskania zgody stosuje się odpowiednio przepisy o ochronie danych osobowych. To osobna zgoda, niezależna od podstawy z art. 6 RODO.',
    evidence:
      'Treść zgody przy zapisie na newsletter i przy numerze telefonu, zapis tego, kto i kiedy ją wyraził, oraz sposób, w jaki lista wysyłki pomija osoby bez zgody.',
    facts: ['podstawy'],
    notApplicable: 'gdy firma nie wysyła informacji handlowych i nie dzwoni z ofertą',
  },
  {
    id: 'cookies',
    area: 'polskie',
    kind: 'obowiazek-pl',
    legal: 'art. 399 ust. 1 do 3 oraz art. 400 Prawa komunikacji elektronicznej',
    question:
      'Czy pliki cookie i podobne technologie, które nie są konieczne do usługi żądanej przez użytkownika, zapisujecie i odczytujecie dopiero po poinformowaniu go i po jego zgodzie?',
    why: 'Przechowywanie informacji w urządzeniu końcowym użytkownika i dostęp do niej są dozwolone, gdy użytkownik został uprzednio poinformowany w sposób jednoznaczny, łatwy i zrozumiały o celu oraz o możliwości określenia warunków w ustawieniach, a potem wyraził zgodę. Warunków nie stosuje się, jeżeli jest to konieczne do transmisji komunikatu albo do dostarczenia usługi żądanej przez użytkownika. Zgodę można wyrazić za pomocą ustawień oprogramowania lub konfiguracji usługi.',
    evidence:
      'Lista plików cookie i skryptów zewnętrznych z celem każdego, podział na konieczne i pozostałe oraz sprawdzenie w przeglądarce, że pozostałe nie pojawiają się przed zgodą.',
    facts: [],
    notApplicable: 'gdy strona i aplikacja zapisują tylko to, co konieczne do żądanej usługi',
  },
  {
    id: 'dane-kandydatow-i-pracownikow',
    area: 'polskie',
    kind: 'obowiazek-pl',
    legal: 'art. 22(1) § 1 do 4, art. 22(1a) i art. 22(1b) Kodeksu pracy',
    question:
      'Czy od kandydatów do pracy i od pracowników żądacie tylko danych wymienionych w Kodeksie pracy, a inne dane przetwarzacie wyłącznie za zgodą, której brak niczym nie grozi?',
    why: 'Kodeks pracy wymienia dane, których pracodawca żąda od osoby ubiegającej się o zatrudnienie i od pracownika; innych żąda, gdy jest to niezbędne do zrealizowania uprawnienia lub spełnienia obowiązku z przepisu prawa. Zgoda może być podstawą przetwarzania innych danych, z wyjątkiem danych z art. 10 RODO; jej brak lub wycofanie nie może powodować negatywnych konsekwencji. Dane szczególnych kategorii za zgodą tylko wtedy, gdy osoba przekazuje je z własnej inicjatywy. Przepisy dotyczą umowy o pracę, nie współpracy między firmami.',
    evidence:
      'Formularz rekrutacyjny i kwestionariusz osobowy porównane z listą z Kodeksu pracy, treść zgody na inne dane (na przykład na przyszłe rekrutacje) i okres przechowywania zgłoszeń kandydatów.',
    facts: ['czynnosci', 'kategorie'],
    notApplicable: 'gdy firma nikogo nie zatrudnia na umowę o pracę i nie prowadzi rekrutacji',
  },
  {
    id: 'monitoring-pracownikow',
    area: 'polskie',
    kind: 'obowiazek-pl',
    legal: 'art. 22(2) § 1, 3 i 6 do 9 oraz art. 22(3) Kodeksu pracy',
    question:
      'Jeżeli stosujecie monitoring wizyjny, kontrolę służbowej poczty albo inny monitoring pracowników: czy jego cele, zakres i sposób są ustalone w regulaminie pracy albo w obwieszczeniu i czy pracownicy zostali o nim poinformowani?',
    why: 'Pracodawca może wprowadzić monitoring, jeżeli jest to niezbędne do celów wymienionych w Kodeksie pracy. Cele, zakres i sposób zastosowania ustala się w układzie zbiorowym, regulaminie pracy albo obwieszczeniu; pracowników informuje się nie później niż 2 tygodnie przed uruchomieniem, a nowego pracownika na piśmie przed dopuszczeniem do pracy. Nagrania obrazu przechowuje się nie dłużej niż 3 miesiące od dnia nagrania, chyba że są dowodem w postępowaniu. Monitorowane miejsca oznacza się w sposób widoczny. Kontrola poczty nie może naruszać tajemnicy korespondencji.',
    evidence:
      'Zapis w regulaminie pracy albo obwieszczenie, dzień poinformowania pracowników, oznaczenia monitorowanych miejsc i ustawiony okres przechowywania nagrań.',
    facts: [],
    notApplicable: 'gdy firma nie zatrudnia pracowników albo nie stosuje żadnego monitoringu',
  },
];

export const controlById = (id: string): Control | undefined => CONTROLS.find((c) => c.id === id);
export const areaTitle = (id: AreaId): string => AREAS.find((a) => a.id === id)?.title ?? id;

/** A point a firm added for itself. It has no facts of the project and is marked as its own. */
export const OWN_PREFIX = 'wlasny-';
export interface OwnPoint {
  question: string;
  why: string;
  source: string;
}
export const ownControl = (id: string, own: OwnPoint): Control => ({
  id,
  area: 'wlasne',
  kind: 'wlasny',
  legal: own.source,
  question: own.question,
  why: own.why,
  evidence: 'Wskazuje osoba, która ocenia punkt: dokument, zapis albo miejsce, w którym to widać.',
  facts: [],
});

/** Does this role name the data protection officer? Roles are typed by people, so this is a reading of words. */
export const isOfficerRole = (role: string): boolean =>
  /(^|[^\p{L}])(iod|dpo|abi)([^\p{L}]|$)|inspektor\p{L}* ochrony danych|inspektor\p{L}* danych/iu.test(
    role,
  );

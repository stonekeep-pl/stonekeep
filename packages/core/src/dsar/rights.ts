/**
 * Rights of a person under GDPR Art. 15-22 and 7(3), and the order of work when one request
 * covers several of them. The reasoning and the sources are in docs/stonekeep/dsar-rights.md.
 *
 * Nothing here decides a request. Conditions and exceptions are questions for a person, and
 * "nie wiadomo" is always a valid answer. The order of steps protects what cannot be undone:
 * a copy is handed over before the data is erased. Deadlines live in `calendar.ts`.
 *
 * Pure: no clock, no I/O, no personal data.
 */
import { StonekeepError } from '../errors.js';
import { art, type ArticleRef } from '../legal.js';

// ---------------------------------------------------------------------------
// Rights

/**
 * The marketing objection has its own id: Art. 21(2)-(3) leaves nothing to weigh, unlike
 * Art. 21(1). Art. 19 is a duty of the controller, see `RECIPIENT_NOTICE`.
 */
export const RIGHT_IDS = [
  'access',
  'rectification',
  'erasure',
  'restriction',
  'portability',
  'objection',
  'objection_marketing',
  'automated_decision',
  'consent_withdrawal',
] as const;
export type RightId = (typeof RIGHT_IDS)[number];

export function isRightId(value: unknown): value is RightId {
  return (RIGHT_IDS as readonly unknown[]).includes(value);
}

/** Who settles the questions. The DPO (IOD) advises and is not on the list on purpose. */
export type DecisionRole = 'controller' | 'authorised_person' | 'human_reviewer';

export const DECISION_ROLES_PL: Readonly<Record<DecisionRole, string>> = {
  controller: 'administrator (IOD doradza, ale nie decyduje za administratora)',
  authorised_person: 'osoba upoważniona przez administratora',
  human_reviewer: 'osoba, która ma uprawnienia i wiedzę, by zmienić decyzję systemu',
};

/**
 * How sure the controller must be who is asking. More information may be requested only when
 * there are reasonable doubts (Art. 12(6)); an ID document is never the default.
 */
export type IdentityNeed =
  /** Data leaves the company: a wrong recipient is a personal data breach. */
  | 'before_disclosure'
  /** Data is changed, locked or erased: acting for a wrong person would harm the right one. */
  | 'before_change'
  /** Finding the right record is enough: stopping is easy to reverse. */
  | 'match_only';

/** `absolute`: the processing in question stops without weighing interests. */
export type RightEffect = 'conditional' | 'absolute';

/** A question for a person. `code` is stable, so an answer can be recorded against it. */
export interface RightQuestion {
  readonly code: string;
  readonly article: ArticleRef;
  readonly questionPl: string;
}

export interface RightDefinition {
  readonly id: RightId;
  readonly article: ArticleRef;
  readonly labelPl: string;
  /** What the right is commonly mistaken for. */
  readonly notThisPl: readonly string[];
  readonly conditionsPl: readonly RightQuestion[];
  /** Possible grounds to refuse or limit. Each needs its own reason for the specific data. */
  readonly exceptionsPl: readonly RightQuestion[];
  readonly effect: RightEffect;
  readonly decisionBy: readonly DecisionRole[];
  readonly needsIdentity: IdentityNeed;
  /** Carrying it out starts the duty of Art. 19. */
  readonly triggersRecipientNotice: boolean;
  /** Art. 15(4) and 20(4): the copy must not harm other people. */
  readonly checkOthersRights: boolean;
  readonly systemCanPl: readonly string[];
  readonly personMustPl: readonly string[];
  /** Proof specific to this right, on top of `COMMON_PROOF_PL`. */
  readonly proofPl: readonly string[];
}

const q = (code: string, article: ArticleRef, questionPl: string): RightQuestion => ({
  code,
  article,
  questionPl,
});

export const RIGHTS: Readonly<Record<RightId, RightDefinition>> = {
  access: {
    id: 'access',
    article: art(15),
    labelPl: 'Prawo dostępu do danych',
    notThisPl: [
      'To nie jest przenoszenie danych (art. 20): dostęp obejmuje także dane wytworzone przez firmę i dane z innych źródeł, niezależnie od podstawy prawnej. Nie wymaga formatu do odczytu maszynowego.',
      'To nie jest żądanie usunięcia: wydanie kopii niczego nie kasuje.',
      'Sama kopia nie wystarczy: odpowiedź zawiera też informacje z art. 15 ust. 1 i 2.',
    ],
    conditionsPl: [
      q(
        'access.processed',
        art(15, 1),
        'Czy przetwarzasz dane tej osoby? Jeśli nie, odpowiedz, że ich nie przetwarzasz.',
      ),
      q(
        'access.scope',
        art(15, 1),
        'Czy osoba prosi o wszystkie dane, czy o wskazaną część? Nie musi podawać powodu.',
      ),
      q(
        'access.sources',
        art(15, 3),
        'Czy sprawdzono wszystkie miejsca: bazy, pocztę, pliki, papierowe zbiory i dostawców?',
      ),
      q(
        'access.information',
        art(15, 1),
        'Czy odpowiedź zawiera cele, kategorie, konkretnych odbiorców, okres przechowywania, prawa, źródło danych i informację o zautomatyzowanych decyzjach?',
      ),
    ],
    exceptionsPl: [
      q(
        'access.others_rights',
        art(15, 4),
        'Które fragmenty kopii konkretnie zaszkodziłyby prawom innych osób? Czy wystarczy je zasłonić?',
      ),
      q(
        'access.unfounded_or_excessive',
        art(12, 5),
        'Czy potrafisz wykazać, że żądanie jest ewidentnie nieuzasadnione lub nadmierne?',
      ),
      q(
        'access.not_identifiable',
        art(11, 2),
        'Czy potrafisz wykazać, że nie da się zidentyfikować osoby, także po podaniu przez nią dodatkowych informacji?',
      ),
    ],
    effect: 'conditional',
    decisionBy: ['controller', 'authorised_person'],
    needsIdentity: 'before_disclosure',
    triggersRecipientNotice: false,
    checkOthersRights: true,
    systemCanPl: [
      'Wyszukać dane w podłączonych systemach i przygotować kopię.',
      'Wskazać miejsca, których nie sprawdzono.',
      'Oznaczyć rekordy, które mogą dotyczyć też innych osób.',
    ],
    personMustPl: [
      'Sprawdzić kopię i zasłonić dane innych osób tam, gdzie to konieczne.',
      'Uzupełnić informacje z art. 15 ust. 1 i 2.',
      'Zatwierdzić i bezpiecznie przekazać odpowiedź.',
    ],
    proofPl: [
      'Lista sprawdzonych systemów i kategorii wydanych danych, bez wartości.',
      'Dzień, na który przygotowano kopię, oraz powód każdego pominięcia lub zasłonięcia.',
    ],
  },
  rectification: {
    id: 'rectification',
    article: art(16),
    labelPl: 'Prawo do sprostowania danych',
    notThisPl: [
      'To nie jest usunięcie: dane zostają, ale są prawidłowe i kompletne.',
      'To nie jest zmiana ocen lub opinii na życzenie. Osoba może jednak uzupełnić niekompletne dane własnym oświadczeniem.',
      'To nie jest dowolna zmiana wystawionych dokumentów, np. faktury. Dokument koryguje się według jego własnych przepisów.',
    ],
    conditionsPl: [
      q(
        'rectification.inaccurate',
        art(16),
        'Które dane są nieprawidłowe i na czym opiera się to ustalenie?',
      ),
      q(
        'rectification.incomplete',
        art(16),
        'Czy dane są niekompletne w świetle celu, w którym je przetwarzasz?',
      ),
      q(
        'rectification.copies',
        art(16),
        'Gdzie jeszcze są te same dane: kopie, integracje, dostawcy?',
      ),
    ],
    exceptionsPl: [
      q(
        'rectification.accurate',
        art(16),
        'Czy potrafisz wykazać, że obecne dane są prawidłowe dla celu przetwarzania?',
      ),
    ],
    effect: 'conditional',
    decisionBy: ['controller', 'authorised_person'],
    needsIdentity: 'before_change',
    triggersRecipientNotice: true,
    checkOthersRights: false,
    systemCanPl: [
      'Pokazać wszystkie znane miejsca, w których dane występują.',
      'Wprowadzić zatwierdzoną zmianę i zapisać, że ją wykonano.',
    ],
    personMustPl: [
      'Ocenić, czy dane są nieprawidłowe lub niekompletne.',
      'Zatwierdzić nową wartość.',
    ],
    proofPl: [
      'Nazwy zmienionych pól i systemów, bez starej i nowej wartości.',
      'Podstawa ustalenia, np. „oświadczenie osoby” albo „zgodność z umową”.',
    ],
  },
  erasure: {
    id: 'erasure',
    article: art(17),
    labelPl: 'Prawo do usunięcia danych („prawo do bycia zapomnianym”)',
    notThisPl: [
      'To nie jest ograniczenie przetwarzania (art. 18): przy ograniczeniu dane zostają, ale nie wolno z nich swobodnie korzystać.',
      'To nie jest samo zamknięcie konta: dane mogą pozostać w innych systemach.',
      'To nie jest prawo bezwarunkowe: musi zachodzić jedna z przesłanek z art. 17 ust. 1, a wyjątki z ust. 3 działają tylko dla danych, które są niezbędne.',
    ],
    conditionsPl: [
      q(
        'erasure.no_longer_needed',
        art(17, 1, 'a'),
        'Czy dane są jeszcze niezbędne do celu, w którym je zebrano?',
      ),
      q(
        'erasure.consent_withdrawn',
        art(17, 1, 'b'),
        'Czy osoba cofnęła zgodę i nie ma innej podstawy prawnej przetwarzania?',
      ),
      q(
        'erasure.objection',
        art(17, 1, 'c'),
        'Czy osoba wniosła sprzeciw wobec marketingu bezpośredniego albo inny sprzeciw, wobec którego nie ma nadrzędnych podstaw do przetwarzania?',
      ),
      q('erasure.unlawful', art(17, 1, 'd'), 'Czy dane przetwarzano niezgodnie z prawem?'),
      q(
        'erasure.legal_duty',
        art(17, 1, 'e'),
        'Czy konkretny przepis nakazuje usunięcie tych danych?',
      ),
      q(
        'erasure.child_online_service',
        art(17, 1, 'f'),
        'Czy dane zebrano w związku z usługą internetową oferowaną bezpośrednio dziecku?',
      ),
      q(
        'erasure.made_public',
        art(17, 2),
        'Czy dane upubliczniono? Jeśli tak, jakie rozsądne działania podejmiesz, by poinformować innych administratorów?',
      ),
    ],
    exceptionsPl: [
      q(
        'erasure.freedom_of_expression',
        art(17, 3, 'a'),
        'Czy te dane są niezbędne do korzystania z wolności wypowiedzi i informacji?',
      ),
      q(
        'erasure.legal_obligation',
        art(17, 3, 'b'),
        'Który konkretny przepis wymaga zachowania danych, których dokładnie i jak długo?',
      ),
      q(
        'erasure.public_health',
        art(17, 3, 'c'),
        'Czy dane są niezbędne ze względu na interes publiczny w dziedzinie zdrowia publicznego?',
      ),
      q(
        'erasure.archiving_research',
        art(17, 3, 'd'),
        'Czy dane służą archiwizacji w interesie publicznym, badaniom lub statystyce, a usunięcie uniemożliwi lub poważnie utrudni ten cel?',
      ),
      q(
        'erasure.claims',
        art(17, 3, 'e'),
        'Jakich konkretnie roszczeń dotyczy sprawa i które dane są niezbędne do ich ustalenia, dochodzenia lub obrony?',
      ),
    ],
    effect: 'conditional',
    decisionBy: ['controller'],
    needsIdentity: 'before_change',
    triggersRecipientNotice: true,
    checkOthersRights: false,
    systemCanPl: [
      'Pokazać plan: co zostanie usunięte, co zachowane i według jakiej reguły.',
      'Usunąć dane po zatwierdzeniu planu i sprawdzić wynik.',
      'Wskazać systemy, kopie zapasowe i dostawców, których nie objęto.',
    ],
    personMustPl: [
      'Ocenić przesłanki i wyjątki osobno dla każdego zestawu danych i celu.',
      'Podać przepis albo roszczenie, które uzasadnia zachowanie danych.',
      'Zatwierdzić nieodwracalne usunięcie.',
    ],
    proofPl: [
      'Kategorie i liczba usuniętych rekordów, systemy i wynik kontroli, bez usuniętych wartości.',
      'Kategorie zachowanych danych z podstawą prawną.',
      'Pseudonimowy identyfikator, jeśli jest potrzebny do ponownego usunięcia po odtworzeniu kopii zapasowej. To nadal dane osobowe.',
    ],
  },
  restriction: {
    id: 'restriction',
    article: art(18),
    labelPl: 'Prawo do ograniczenia przetwarzania',
    notThisPl: [
      'To nie jest usunięcie: dane zostają, ale co do zasady wolno je tylko przechowywać.',
      'To nie jest sprzeciw (art. 21): ograniczenie często działa tylko do czasu wyjaśnienia sprawy.',
      'To nie jest sama adnotacja: system ma faktycznie uniemożliwić zwykłe użycie danych.',
    ],
    conditionsPl: [
      q(
        'restriction.accuracy_contested',
        art(18, 1, 'a'),
        'Czy osoba kwestionuje prawidłowość danych i trzeba czasu na sprawdzenie?',
      ),
      q(
        'restriction.unlawful_no_erasure',
        art(18, 1, 'b'),
        'Czy przetwarzanie jest niezgodne z prawem, a osoba woli ograniczenie zamiast usunięcia?',
      ),
      q(
        'restriction.needed_for_claims',
        art(18, 1, 'c'),
        'Czy dane nie są już potrzebne firmie, ale osoba potrzebuje ich do roszczeń?',
      ),
      q(
        'restriction.objection_pending',
        art(18, 1, 'd'),
        'Czy trwa ocena sprzeciwu wniesionego na podstawie art. 21 ust. 1?',
      ),
    ],
    exceptionsPl: [
      q(
        'restriction.allowed_use',
        art(18, 2),
        'Czy planowane użycie ograniczonych danych opiera się na zgodzie osoby, roszczeniach, ochronie praw innej osoby lub ważnym interesie publicznym?',
      ),
    ],
    effect: 'conditional',
    decisionBy: ['controller', 'authorised_person'],
    needsIdentity: 'before_change',
    triggersRecipientNotice: true,
    checkOthersRights: false,
    systemCanPl: [
      'Oznaczyć dane i zablokować ich zwykłe użycie, zmianę oraz automatyczne usunięcie.',
      'Przypomnieć o poinformowaniu osoby przed zdjęciem ograniczenia.',
    ],
    personMustPl: [
      'Ustalić, która przesłanka zachodzi i jakich danych dotyczy.',
      'Zdecydować o zdjęciu ograniczenia i wcześniej poinformować osobę (art. 18 ust. 3).',
    ],
    proofPl: [
      'Zakres danych, przesłanka oraz początek i koniec ograniczenia.',
      'Data poinformowania osoby przed zdjęciem ograniczenia.',
    ],
  },
  portability: {
    id: 'portability',
    article: art(20),
    labelPl: 'Prawo do przenoszenia danych',
    notThisPl: [
      'To nie jest prawo dostępu (art. 15): obejmuje tylko dane dostarczone przez osobę, w tym powstałe z jej aktywności, bez ocen i wniosków firmy.',
      'To nie jest usunięcie: po przeniesieniu dane zostają, dopóki jest podstawa do ich przetwarzania.',
      'Plik PDF zwykle nie wystarczy: potrzebny jest format do odczytu maszynowego, np. CSV lub JSON.',
    ],
    conditionsPl: [
      q(
        'portability.basis',
        art(20, 1, 'a'),
        'Które dane przetwarzasz na podstawie zgody albo umowy z tą osobą?',
      ),
      q(
        'portability.automated',
        art(20, 1, 'b'),
        'Czy dane są przetwarzane w sposób zautomatyzowany, a nie tylko na papierze?',
      ),
      q(
        'portability.provided',
        art(20, 1),
        'Które dane dostarczyła osoba, także przez korzystanie z usługi, a które wytworzyła firma?',
      ),
      q(
        'portability.direct_transfer',
        art(20, 2),
        'Czy osoba chce przesłania danych wprost do innego administratora i czy jest to technicznie możliwe?',
      ),
    ],
    exceptionsPl: [
      q(
        'portability.public_task',
        art(20, 3),
        'Czy przetwarzanie jest niezbędne do zadania w interesie publicznym lub w ramach władzy publicznej?',
      ),
      q(
        'portability.others_rights',
        art(20, 4),
        'Czy przekazanie danych innych osób zaszkodziłoby ich prawom, np. przez użycie ich w nowym celu?',
      ),
      q(
        'portability.unfounded_or_excessive',
        art(12, 5),
        'Czy potrafisz wykazać, że żądanie jest ewidentnie nieuzasadnione lub nadmierne?',
      ),
    ],
    effect: 'conditional',
    decisionBy: ['controller', 'authorised_person'],
    needsIdentity: 'before_disclosure',
    triggersRecipientNotice: false,
    checkOthersRights: true,
    systemCanPl: [
      'Przygotować plik w formacie do odczytu maszynowego.',
      'Oddzielić dane dostarczone przez osobę od wytworzonych przez firmę, jeśli pola są tak opisane.',
    ],
    personMustPl: [
      'Ustalić podstawę prawną dla każdego celu.',
      'Sprawdzić dane innych osób i potwierdzić adresata przesłania.',
    ],
    proofPl: [
      'Kategorie danych, format, dzień przygotowania i odbiorca pliku, bez samego pliku.',
      'Powód, jeśli bezpośrednie przesłanie nie było możliwe.',
    ],
  },
  objection: {
    id: 'objection',
    article: art(21, 1),
    labelPl: 'Sprzeciw z przyczyn związanych ze szczególną sytuacją',
    notThisPl: [
      'To nie jest wycofanie zgody (art. 7 ust. 3): sprzeciw dotyczy przetwarzania opartego na art. 6 ust. 1 lit. e lub f, a nie na zgodzie.',
      'To nie jest sprzeciw wobec marketingu bezpośredniego, którego nie wolno ważyć z interesem firmy.',
      'To nie jest automatyczne usunięcie: najpierw przestaje się używać danych w spornym celu, a usunięcie ocenia się osobno.',
    ],
    conditionsPl: [
      q(
        'objection.basis',
        art(21, 1),
        'Czy przetwarzanie w tym celu opiera się na prawnie uzasadnionym interesie albo zadaniu publicznym?',
      ),
      q(
        'objection.situation',
        art(21, 1),
        'Jakie przyczyny związane ze swoją szczególną sytuacją podała osoba?',
      ),
      q(
        'objection.marketing_too',
        art(21, 2),
        'Czy sprzeciw dotyczy także marketingu bezpośredniego? Tę część wykonaj od razu.',
      ),
    ],
    exceptionsPl: [
      q(
        'objection.compelling_grounds',
        art(21, 1),
        'Czy potrafisz wykazać ważne, prawnie uzasadnione podstawy nadrzędne wobec interesów tej osoby? Wcześniejszy test równowagi nie wystarczy.',
      ),
      q(
        'objection.claims',
        art(21, 1),
        'Czy dane są potrzebne do ustalenia, dochodzenia lub obrony roszczeń i których danych to dotyczy?',
      ),
    ],
    effect: 'conditional',
    decisionBy: ['controller'],
    needsIdentity: 'before_change',
    triggersRecipientNotice: false,
    checkOthersRights: false,
    systemCanPl: [
      'Wstrzymać użycie danych w spornym celu na czas oceny.',
      'Pokazać cele i podstawy zapisane w rejestrze czynności przetwarzania.',
    ],
    personMustPl: [
      'Przeprowadzić nową ocenę dla tej konkretnej osoby. Ciężar wykazania spoczywa na administratorze.',
      'Zdecydować o zakończeniu przetwarzania albo uzasadnić jego kontynuację.',
    ],
    proofPl: ['Cel, którego dotyczy sprzeciw, początek wstrzymania i uzasadnienie wyniku oceny.'],
  },
  objection_marketing: {
    id: 'objection_marketing',
    article: art(21, 2),
    labelPl: 'Sprzeciw wobec marketingu bezpośredniego',
    notThisPl: [
      'To nie jest zwykły sprzeciw z art. 21 ust. 1: osoba nie podaje przyczyn, a firma nie waży interesów.',
      'To nie jest tylko wypisanie z newslettera: obejmuje też profilowanie związane z marketingiem i inne kanały.',
      'To nie jest żądanie usunięcia całego konta: dane potrzebne w innych celach, np. do umowy, ocenia się osobno.',
    ],
    conditionsPl: [
      q(
        'objection_marketing.scope',
        art(21, 3),
        'Które kanały, listy, dostawcy i profile służą marketingowi bezpośredniemu wobec tej osoby?',
      ),
    ],
    // Art. 21(3) has no exception: the processing for direct marketing ends.
    exceptionsPl: [],
    effect: 'absolute',
    decisionBy: ['authorised_person'],
    needsIdentity: 'match_only',
    triggersRecipientNotice: false,
    checkOthersRights: false,
    systemCanPl: [
      'Zatrzymać wysyłkę i profilowanie marketingowe w podłączonych systemach.',
      'Zapisać znacznik sprzeciwu, aby import listy nie przywrócił wysyłki.',
    ],
    personMustPl: [
      'Wskazać właściwy rekord, jeśli dopasowanie jest niepewne.',
      'Zatrzymać marketing w systemach, które nie są podłączone.',
    ],
    proofPl: [
      'Data sprzeciwu i data zatrzymania w każdym kanale.',
      'Najmniejszy znacznik potrzebny do respektowania sprzeciwu.',
    ],
  },
  automated_decision: {
    id: 'automated_decision',
    article: art(22),
    labelPl: 'Prawo, by nie podlegać decyzji opartej wyłącznie na zautomatyzowanym przetwarzaniu',
    notThisPl: [
      'To nie jest zakaz każdego automatu ani profilowania: chodzi o decyzję bez znaczącego udziału człowieka, która wywołuje skutki prawne lub podobnie istotnie wpływa na osobę.',
      'To nie jest sprzeciw (art. 21): według wytycznych ten zakaz działa także bez wniosku osoby.',
      'Samo zatwierdzenie wyniku kliknięciem nie jest znaczącym udziałem człowieka.',
    ],
    conditionsPl: [
      q(
        'automated_decision.solely_automated',
        art(22, 1),
        'Czy decyzję podjęto bez człowieka, który realnie mógł ją zmienić? Uwzględnij też ocenę otrzymaną od innej firmy, jeśli przesądza o wyniku.',
      ),
      q(
        'automated_decision.significant_effect',
        art(22, 1),
        'Czy decyzja wywołuje skutki prawne lub podobnie istotnie wpływa na osobę, np. odmowa zawarcia umowy?',
      ),
      q(
        'automated_decision.special_categories',
        art(22, 4),
        'Czy użyto danych szczególnej kategorii, np. o zdrowiu?',
      ),
    ],
    exceptionsPl: [
      q(
        'automated_decision.contract',
        art(22, 2, 'a'),
        'Czy taka decyzja jest niezbędna do zawarcia lub wykonania umowy z tą osobą?',
      ),
      q(
        'automated_decision.law',
        art(22, 2, 'b'),
        'Który przepis dopuszcza taką decyzję i jakie przewiduje zabezpieczenia?',
      ),
      q(
        'automated_decision.explicit_consent',
        art(22, 2, 'c'),
        'Czy osoba wyraziła na to wyraźną zgodę?',
      ),
    ],
    effect: 'conditional',
    decisionBy: ['controller', 'human_reviewer'],
    needsIdentity: 'before_change',
    triggersRecipientNotice: false,
    checkOthersRights: false,
    systemCanPl: [
      'Wstrzymać skutki decyzji i przekazać sprawę człowiekowi.',
      'Zebrać dane wejściowe, wynik i wersję reguły lub modelu.',
    ],
    personMustPl: [
      'Wysłuchać stanowiska osoby i ponownie rozpatrzyć sprawę, z możliwością zmiany decyzji.',
      'Wyjaśnić osobie, jak doszło do decyzji.',
    ],
    proofPl: [
      'Identyfikator decyzji, wersja reguły, kto ją ponownie rozpatrzył, wynik i powód, bez kopii danych wejściowych.',
    ],
  },
  consent_withdrawal: {
    id: 'consent_withdrawal',
    article: art(7, 3),
    labelPl: 'Wycofanie zgody',
    notThisPl: [
      'To nie jest sprzeciw (art. 21): dotyczy tylko przetwarzania opartego na zgodzie i nie wymaga przyczyn.',
      'To nie działa wstecz: wcześniejsze przetwarzanie na podstawie ważnej zgody pozostaje zgodne z prawem.',
      'To nie kasuje wszystkich danych: cele oparte na umowie lub przepisie ocenia się osobno.',
    ],
    conditionsPl: [
      q(
        'consent_withdrawal.which',
        art(7, 3),
        'Których zgód i celów dotyczy wycofanie? Jeśli to niejasne, wstrzymaj możliwe cele i dopytaj osobę.',
      ),
      q(
        'consent_withdrawal.other_purposes',
        art(17, 1, 'b'),
        'Czy te same dane służą innemu celowi z własną podstawą, o której osoba wiedziała wcześniej?',
      ),
    ],
    // Art. 7(3): at any time and without giving reasons.
    exceptionsPl: [],
    effect: 'absolute',
    decisionBy: ['authorised_person'],
    needsIdentity: 'match_only',
    triggersRecipientNotice: false,
    checkOthersRights: false,
    systemCanPl: [
      'Zapisać wycofanie i zatrzymać procesy oparte na tej zgodzie.',
      'Wskazać dane, które po wycofaniu nie mają innego zapisanego celu.',
    ],
    personMustPl: [
      'Sprawdzić, czy dane bez innej podstawy należy usunąć, także bez osobnego wniosku.',
      'Nie zamieniać po cichu zgody na inną podstawę prawną.',
    ],
    proofPl: [
      'Zapis zgody (wersja treści, data) oraz data i kanał wycofania.',
      'Data zatrzymania procesów opartych na tej zgodzie.',
    ],
  },
};

/** Proof for every request. It shows what was done, not what the data said. */
export const COMMON_PROOF_PL: readonly string[] = [
  'Data i kanał wpływu oraz zakres żądania.',
  'Sposób potwierdzenia tożsamości i wynik, np. „logowanie na konto: potwierdzono”.',
  'Kto, kiedy i na jakiej podstawie zdecydował, z odpowiedziami na pytania kontrolne.',
  'Data, kanał i treść wysłanej odpowiedzi, bez załączonej kopii danych.',
];

/** Must not stay in the case file once the request is answered. */
export const EXCESS_PROOF_PL: readonly string[] = [
  'Kopia wydanych lub usuniętych danych.',
  'Skan lub zdjęcie dokumentu tożsamości. Wystarczy notatka, że dokument sprawdzono.',
  'Zrzuty ekranu i dzienniki z wartościami danych.',
  'Dane innych osób znalezione przy okazji.',
];

// ---------------------------------------------------------------------------
// Duty to inform recipients (Art. 19) and data about other people

export interface RecipientNotice {
  readonly article: ArticleRef;
  readonly labelPl: string;
  readonly triggeredBy: readonly RightId[];
  readonly whoPl: readonly string[];
  readonly questionsPl: readonly RightQuestion[];
  readonly proofPl: readonly string[];
}

export const RECIPIENT_NOTICE: RecipientNotice = {
  article: art(19),
  labelPl: 'Obowiązek powiadomienia odbiorców o sprostowaniu, usunięciu lub ograniczeniu',
  triggeredBy: RIGHT_IDS.filter((id) => RIGHTS[id].triggersRecipientNotice),
  whoPl: [
    'Każdy odbiorca, któremu ujawniono te dane: także podmiot przetwarzający, np. hosting lub system mailingowy.',
    'Nie są odbiorcami organy publiczne, które dostają dane w konkretnym postępowaniu na podstawie prawa.',
  ],
  questionsPl: [
    q(
      'recipient_notice.who',
      art(19),
      'Komu faktycznie ujawniono te dane? Ustal to przed usunięciem, bo potem może nie być śladu.',
    ),
    q(
      'recipient_notice.impossible',
      art(19),
      'Czy powiadomienie tego konkretnego odbiorcy jest niemożliwe? Dlaczego?',
    ),
    q(
      'recipient_notice.disproportionate',
      art(19),
      'Czy wymaga niewspółmiernie dużego wysiłku? Podaj liczbę odbiorców, dostępny kanał i skutek dla osoby.',
    ),
    q('recipient_notice.list_requested', art(19), 'Czy osoba chce wiedzieć, kim są ci odbiorcy?'),
  ],
  proofPl: [
    'Nazwa odbiorcy, rodzaj zmiany, data i kanał powiadomienia oraz potwierdzenie, jeśli przyszło.',
    'Uzasadnienie dla każdego odbiorcy, którego nie powiadomiono.',
  ],
};

export type SharedDataSituation =
  'shared_record' | 'family_email' | 'messages_with_others' | 'staff_data' | 'identity_misuse';

/** Typical records about more than one person. They never justify refusing everything. */
export const SHARED_DATA_QUESTIONS_PL: Readonly<Record<SharedDataSituation, readonly string[]>> = {
  shared_record: [
    'Które pola dotyczą tylko tej osoby, które obu osób, a które wyłącznie kogoś innego?',
    'Czy usunięcie lub zmiana rekordu naruszy dane drugiej osoby? Jeśli tak, najpierw rozdziel rekord.',
  ],
  family_email: [
    'Czy z tej skrzynki korzysta kilka osób? Sam dostęp do wspólnego adresu nie dowodzi, kto pisze.',
    'Czy możesz potwierdzić tożsamość danymi, które już masz, np. numerem zamówienia?',
    'Czy odpowiedź wysłana na ten adres ujawni dane innemu domownikowi?',
  ],
  messages_with_others: [
    'Czy osoba znała już treść, bo sama ją wysłała lub otrzymała?',
    'Które zdania dotyczą wyłącznie kogoś innego i czy wystarczy je zasłonić?',
    'Jaka konkretna szkoda grozi innej osobie? Ogólna obawa nie wystarczy.',
  ],
  staff_data: [
    'Czy dane pracownika pokazują tylko jego służbową rolę w rozmowie z tą osobą?',
    'Czy ujawnienie nazwiska jest potrzebne, czy wystarczy funkcja?',
  ],
  identity_misuse: [
    'Czy ktoś użył danych tej osoby, np. złożył zamówienie na jej nazwisko?',
    'Które dane z tego zdarzenia dotyczą osoby składającej wniosek, a które wyłącznie kogoś innego?',
  ],
};

// ---------------------------------------------------------------------------
// Order of work

/** Listed in the order of work; a dependency only ever points to an earlier step. */
export const RIGHT_STEP_IDS = [
  'match_person',
  'stop_direct_marketing',
  'stop_consent_processing',
  'hold_contested_processing',
  'confirm_identity',
  'clarify_scope',
  'record_recipients',
  'decide_access',
  'prepare_copy',
  'decide_portability',
  'prepare_portable_set',
  'review_data_of_others',
  'deliver_access',
  'deliver_portable_set',
  'decide_restriction',
  'restrict',
  'decide_rectification',
  'rectify',
  'review_automated_decision',
  'decide_objection',
  'end_contested_processing',
  'decide_erasure',
  'erase',
  'notify_recipients',
  'name_recipients',
  'answer_person',
  'minimise_case_file',
] as const;
export type RightStepId = (typeof RIGHT_STEP_IDS)[number];

/**
 * `system`: no judgement involved. `system_after_approval`: carries out what a person approved.
 * `person`: a judgement or an outgoing message.
 */
export type StepActor = 'system' | 'system_after_approval' | 'person';

export interface RightStep {
  readonly id: RightStepId;
  readonly labelPl: string;
  readonly actor: StepActor;
  /** The requested rights this step serves. */
  readonly rights: readonly RightId[];
  /**
   * Steps that must be settled first: done, refused with a reason, or recorded as not needed.
   * A failed step is not settled.
   */
  readonly dependsOn: readonly RightStepId[];
}

interface WarningRule {
  /** All of these were requested. */
  all?: readonly RightId[];
  /** At least one of these was requested. */
  any?: readonly RightId[];
  /** None of these was requested. */
  none?: readonly RightId[];
  article: ArticleRef;
  textPl: string;
}

const WARNING_RULES = {
  copy_before_erasure: {
    all: ['access', 'erasure'],
    article: art(15),
    textPl:
      'Najpierw przekaż kopię, potem usuń dane. Nie wolno usuwać danych po to, by odpowiedzieć, że ich nie ma. W aktach zostaje dowód odpowiedzi, a nie wydana kopia.',
  },
  export_before_erasure: {
    all: ['portability', 'erasure'],
    article: art(20, 3),
    textPl:
      'Najpierw przekaż plik, potem usuń dane. Przeniesienie nie może jednak służyć do opóźnienia ani odmowy usunięcia.',
  },
  copy_before_rectification: {
    all: ['access', 'rectification'],
    article: art(15),
    textPl:
      'Kopia ma pokazać dane takie, jakie były, także błędne. Przygotuj ją przed poprawą i dopisz w odpowiedzi, co poprawiono.',
  },
  data_may_expire_before_answer: {
    any: ['access', 'portability'],
    article: art(15),
    textPl:
      'Sprawdź, czy automatyczne usuwanie nie skasuje danych przed odpowiedzią. Zachowaj tylko dane potrzebne do tej odpowiedzi i nie wydłużaj ogólnych okresów przechowywania.',
  },
  access_and_portability_differ: {
    all: ['access', 'portability'],
    article: art(20),
    textPl:
      'To dwa różne zestawy danych. Plik do przeniesienia nie zastępuje pełnej odpowiedzi z art. 15.',
  },
  rights_of_others: {
    any: ['access', 'portability'],
    article: art(15, 4),
    textPl:
      'Sprawdź wspólne rekordy, rodzinny e-mail i wiadomości z udziałem innych osób. Ochrona innych może uzasadnić zasłonięcie konkretnych fragmentów, ale nie odmowę wydania wszystkich danych.',
  },
  erasure_or_restriction: {
    all: ['erasure', 'restriction'],
    article: art(18, 1, 'b'),
    textPl:
      'Tych samych danych nie da się jednocześnie usunąć i zachować z ograniczeniem. Zapytaj osobę o zakres i do tego czasu nic nie usuwaj.',
  },
  rectification_or_erasure: {
    all: ['rectification', 'erasure'],
    article: art(16),
    textPl:
      'Ustal, które dane poprawić, a które usunąć. Poprawa ma sens dla danych, które zostaną, np. ze względu na obowiązek prawny.',
  },
  export_may_carry_disputed_data: {
    all: ['rectification', 'portability'],
    article: art(16),
    textPl:
      'Plik do przeniesienia może zawierać dane, których prawidłowość osoba kwestionuje. Uzgodnij, czy najpierw je poprawić, i nie opóźniaj przez to całości.',
  },
  objection_before_erasure: {
    all: ['objection', 'erasure'],
    article: art(17, 1, 'c'),
    textPl:
      'Wynik oceny sprzeciwu może przesądzić o usunięciu. Na czas oceny wstrzymaj sporne przetwarzanie. Inne przesłanki usunięcia sprawdź niezależnie od sprzeciwu.',
  },
  objection_may_cover_marketing: {
    all: ['objection'],
    none: ['objection_marketing'],
    article: art(21, 2),
    textPl:
      'Sprawdź, czy sprzeciw obejmuje też marketing bezpośredni. Tej części nie wolno ważyć z interesem firmy.',
  },
  marketing_marker_after_erasure: {
    all: ['objection_marketing', 'erasure'],
    article: art(21, 3),
    textPl:
      'Po usunięciu wszystkich danych kolejny import może przywrócić marketing. Zdecyduj, czy i na jakiej podstawie zachować najmniejszy znacznik sprzeciwu, i powiedz o tym osobie.',
  },
  other_basis_after_withdrawal: {
    all: ['consent_withdrawal', 'erasure'],
    article: art(17, 1, 'b'),
    textPl:
      'Wycofanie zgody zatrzymuje przetwarzanie oparte na zgodzie. Dane potrzebne do innego celu z własną podstawą oceń osobno i nie zamieniaj po cichu zgody na inną podstawę.',
  },
  erasure_duty_without_request: {
    all: ['consent_withdrawal'],
    none: ['erasure'],
    article: art(17, 1, 'b'),
    textPl:
      'Osoba nie poprosiła o usunięcie, ale dane bez innego celu i podstawy i tak mogą wymagać usunięcia. Oceń to po zatrzymaniu przetwarzania.',
  },
  portability_basis_before_withdrawal: {
    all: ['consent_withdrawal', 'portability'],
    article: art(20, 1, 'a'),
    textPl:
      'Ustal, na jakiej podstawie przetwarzano dane w chwili żądania. Samo wycofanie zgody w tym samym piśmie nie powinno pozbawić osoby pliku; w razie wątpliwości zapytaj prawnika.',
  },
  different_legal_bases: {
    all: ['objection'],
    any: ['consent_withdrawal', 'portability'],
    article: art(21, 1),
    textPl:
      'Te żądania dotyczą różnych podstaw prawnych: sprzeciw działa przy uzasadnionym interesie lub zadaniu publicznym, wycofanie przy zgodzie, a przenoszenie przy zgodzie lub umowie. Ustal podstawę osobno dla każdego celu.',
  },
  review_before_erasure: {
    all: ['automated_decision', 'erasure'],
    article: art(22, 3),
    textPl:
      'Usunięcie danych wejściowych może uniemożliwić ponowne rozpatrzenie decyzji. Najpierw je zakończ albo uzyskaj od osoby potwierdzenie, że z niego rezygnuje.',
  },
} as const satisfies Record<string, WarningRule>;

export type RightWarningCode = keyof typeof WARNING_RULES | 'recipient_list_without_notice';

/** Something a person must look at. A warning never blocks or refuses by itself. */
export interface RightWarning {
  readonly code: RightWarningCode;
  readonly rights: readonly RightId[];
  readonly article: ArticleRef;
  readonly textPl: string;
}

export interface RightsPlan {
  readonly steps: readonly RightStep[];
  readonly warnings: readonly RightWarning[];
}

export interface OrderRightsOptions {
  /** The person asked who the recipients are (Art. 19, second sentence). */
  readonly recipientListRequested?: boolean;
}

interface StepRule {
  labelPl: string;
  actor: StepActor;
  /** Any of these rights brings the step in. */
  rights: readonly RightId[];
  /** `all`: every right above was requested. `list`: the person also asked for the recipients. */
  only?: 'all' | 'list';
  /** Steps absent from the plan are skipped. */
  after: readonly RightStepId[];
}

const NEEDS_IDENTITY = RIGHT_IDS.filter((id) => RIGHTS[id].needsIdentity !== 'match_only');
const NOTICE_RIGHTS = RECIPIENT_NOTICE.triggeredBy;

const STEP_RULES: Readonly<Record<RightStepId, StepRule>> = {
  match_person: {
    labelPl: 'Znajdź rekordy osoby i potwierdź, że to właściwe dopasowanie',
    actor: 'person',
    rights: RIGHT_IDS,
    after: [],
  },
  stop_direct_marketing: {
    labelPl: 'Zatrzymaj marketing bezpośredni i związane z nim profilowanie',
    actor: 'system',
    rights: ['objection_marketing'],
    after: ['match_person'],
  },
  stop_consent_processing: {
    labelPl: 'Zapisz wycofanie zgody i zatrzymaj procesy, które się na niej opierają',
    actor: 'system',
    rights: ['consent_withdrawal'],
    after: ['match_person'],
  },
  hold_contested_processing: {
    labelPl: 'Wstrzymaj przetwarzanie, którego dotyczy sprzeciw, na czas oceny',
    actor: 'system_after_approval',
    rights: ['objection'],
    after: ['match_person'],
  },
  confirm_identity: {
    labelPl:
      'Potwierdź tożsamość; o dodatkowe informacje poproś tylko przy uzasadnionych wątpliwościach',
    actor: 'person',
    rights: NEEDS_IDENTITY,
    after: ['match_person'],
  },
  clarify_scope: {
    labelPl: 'Zapytaj osobę, które dane usunąć, a które tylko ograniczyć',
    actor: 'person',
    rights: ['erasure', 'restriction'],
    only: 'all',
    after: ['confirm_identity'],
  },
  record_recipients: {
    labelPl: 'Zapisz, komu ujawniono dane, zanim je zmienisz lub usuniesz',
    actor: 'person',
    rights: NOTICE_RIGHTS,
    after: ['confirm_identity'],
  },
  decide_access: {
    labelPl: 'Ustal zakres dostępu i sprawdź ewentualne wyjątki',
    actor: 'person',
    rights: ['access'],
    after: ['confirm_identity'],
  },
  prepare_copy: {
    labelPl: 'Przygotuj kopię danych według stanu z chwili żądania',
    actor: 'system_after_approval',
    rights: ['access'],
    after: ['decide_access'],
  },
  decide_portability: {
    labelPl: 'Ustal, które dane podlegają przeniesieniu',
    actor: 'person',
    rights: ['portability'],
    after: ['confirm_identity'],
  },
  prepare_portable_set: {
    labelPl: 'Przygotuj plik do odczytu maszynowego',
    actor: 'system_after_approval',
    rights: ['portability'],
    after: ['decide_portability'],
  },
  review_data_of_others: {
    labelPl: 'Sprawdź dane innych osób i zasłoń tylko to, co konieczne',
    actor: 'person',
    rights: RIGHT_IDS.filter((id) => RIGHTS[id].checkOthersRights),
    after: ['prepare_copy', 'prepare_portable_set'],
  },
  deliver_access: {
    labelPl: 'Przekaż kopię wraz z informacjami z art. 15 ust. 1 i 2',
    actor: 'person',
    rights: ['access'],
    after: ['prepare_copy', 'review_data_of_others'],
  },
  deliver_portable_set: {
    labelPl: 'Przekaż plik osobie albo wskazanemu administratorowi',
    actor: 'person',
    rights: ['portability'],
    after: ['prepare_portable_set', 'review_data_of_others'],
  },
  decide_restriction: {
    labelPl: 'Oceń przesłanki ograniczenia przetwarzania',
    actor: 'person',
    rights: ['restriction'],
    after: ['confirm_identity', 'clarify_scope'],
  },
  restrict: {
    labelPl: 'Oznacz dane i zablokuj ich zwykłe użycie',
    actor: 'system_after_approval',
    rights: ['restriction'],
    // Restriction may be urgent and loses nothing, so it does not wait for the recipient list.
    after: ['decide_restriction'],
  },
  decide_rectification: {
    labelPl: 'Oceń, czy dane są nieprawidłowe lub niekompletne',
    actor: 'person',
    rights: ['rectification'],
    after: ['confirm_identity'],
  },
  rectify: {
    labelPl: 'Popraw lub uzupełnij dane',
    actor: 'system_after_approval',
    rights: ['rectification'],
    // The copy must show what was held, errors included (EDPB 01/2022, par. 36 and 39).
    after: ['prepare_copy', 'decide_rectification'],
  },
  review_automated_decision: {
    labelPl: 'Rozpatrz ponownie decyzję podjętą przez system, z udziałem człowieka',
    actor: 'person',
    rights: ['automated_decision'],
    after: ['confirm_identity'],
  },
  decide_objection: {
    labelPl: 'Oceń sprzeciw: czy istnieją ważne podstawy nadrzędne wobec interesów osoby',
    actor: 'person',
    rights: ['objection'],
    after: ['hold_contested_processing', 'confirm_identity'],
  },
  end_contested_processing: {
    labelPl: 'Zakończ przetwarzanie, wobec którego uznano sprzeciw',
    actor: 'system_after_approval',
    rights: ['objection'],
    after: ['decide_objection'],
  },
  decide_erasure: {
    labelPl: 'Oceń przesłanki i wyjątki osobno dla każdego zestawu danych',
    actor: 'person',
    rights: ['erasure'],
    after: ['stop_consent_processing', 'confirm_identity', 'clarify_scope', 'decide_objection'],
  },
  erase: {
    labelPl: 'Usuń dane według zatwierdzonego planu i sprawdź wynik',
    actor: 'system_after_approval',
    rights: ['erasure'],
    after: [
      'stop_direct_marketing',
      'record_recipients',
      'deliver_access',
      'deliver_portable_set',
      'review_automated_decision',
      'decide_erasure',
    ],
  },
  notify_recipients: {
    labelPl: 'Powiadom odbiorców, chyba że to niemożliwe lub wymaga niewspółmiernie dużego wysiłku',
    actor: 'person',
    rights: NOTICE_RIGHTS,
    after: ['record_recipients', 'restrict', 'rectify', 'erase'],
  },
  name_recipients: {
    labelPl: 'Podaj osobie listę odbiorców, których dotyczyło powiadomienie',
    actor: 'person',
    rights: NOTICE_RIGHTS,
    only: 'list',
    after: ['record_recipients', 'notify_recipients'],
  },
  answer_person: {
    labelPl: 'Odpowiedz osobie: co zrobiono, czego odmówiono i dlaczego',
    actor: 'person',
    rights: RIGHT_IDS,
    after: [
      'stop_direct_marketing',
      'stop_consent_processing',
      'deliver_access',
      'deliver_portable_set',
      'restrict',
      'rectify',
      'review_automated_decision',
      'end_contested_processing',
      'erase',
      'notify_recipients',
      'name_recipients',
    ],
  },
  minimise_case_file: {
    labelPl: 'Zostaw w aktach sprawy dowód wykonania, a kopie danych usuń',
    actor: 'system_after_approval',
    rights: RIGHT_IDS,
    after: ['answer_person'],
  },
};

/**
 * Orders the work for one request. The result does not depend on the order or repetition of
 * `rights`. Erasure, the step that cannot be undone, waits for every step that needs the data.
 *
 * It is a plan, not a decision: each `decide_*` step may end with a refusal, and then the
 * steps that carry it out are recorded as not needed (see `allowedOutcomes`).
 */
export function orderRequestedRights(
  rights: readonly RightId[],
  options: OrderRightsOptions = {},
): RightsPlan {
  // A right dropped in silence would leave part of the request without an answer.
  if (!rights.every(isRightId)) {
    throw new StonekeepError('CONFIG', 'Unknown data subject right in the request.');
  }
  const asked = RIGHT_IDS.filter((id) => rights.includes(id));
  const has = (id: RightId): boolean => asked.includes(id);
  const listRequested = options.recipientListRequested === true;

  const included = RIGHT_STEP_IDS.filter((id) => {
    const rule = STEP_RULES[id];
    if (rule.only === 'all') return rule.rights.every(has);
    if (rule.only === 'list' && !listRequested) return false;
    return rule.rights.some(has);
  });
  const steps = included.map((id): RightStep => {
    const rule = STEP_RULES[id];
    return {
      id,
      labelPl: rule.labelPl,
      actor: rule.actor,
      rights: rule.rights.filter(has),
      dependsOn: rule.after.filter((dep) => included.includes(dep)),
    };
  });

  const warnings: RightWarning[] = [];
  for (const [code, rule] of Object.entries(WARNING_RULES) as [RightWarningCode, WarningRule][]) {
    const { all = [], any = [], none = [] } = rule;
    if (!all.every(has) || none.some(has) || (any.length > 0 && !any.some(has))) continue;
    warnings.push({
      code,
      rights: asked.filter((id) => all.includes(id) || any.includes(id)),
      article: rule.article,
      textPl: rule.textPl,
    });
  }
  if (listRequested && !NOTICE_RIGHTS.some(has)) {
    warnings.push({
      code: 'recipient_list_without_notice',
      rights: asked,
      article: art(15, 1, 'c'),
      textPl:
        'Osoba pyta o odbiorców, ale nie żąda sprostowania, usunięcia ani ograniczenia. Potraktuj to pytanie jako żądanie dostępu i podaj konkretnych odbiorców.',
    });
  }
  return { steps, warnings };
}

// ---------------------------------------------------------------------------
// From a decision to carrying it out

/**
 * `refused`: decided against. `not_needed`: nothing to do here. `not_carried_out`: approved, but it
 * did not happen; this is never a success and the person is told so.
 */
export type StepOutcome = 'done' | 'refused' | 'not_needed' | 'not_carried_out';

export const NOT_CARRIED_OUT_CAUSES = [
  'provider_refused',
  'no_effect',
  /** For `erase`: kept on purpose, because the copy the person asked for did not arrive. */
  'delivery_returned',
  'request_withdrawn',
] as const;
export type NotCarriedOutCause = (typeof NOT_CARRIED_OUT_CAUSES)[number];

export const NOT_CARRIED_OUT_PL: Readonly<Record<NotCarriedOutCause, string>> = {
  provider_refused: 'dostawca odmówił wykonania',
  no_effect: 'próba nie przyniosła skutku',
  delivery_returned: 'kopii nie udało się doręczyć',
  request_withdrawn: 'osoba wycofała żądanie',
};

interface OutcomeRule {
  /** What may be recorded while the step applies. */
  may: readonly StepOutcome[];
  /** The step applies only when all of these were done. */
  all?: readonly RightStepId[];
  /** The step applies only when at least one of these was done. */
  any?: readonly RightStepId[];
  /** What may be recorded when the step does not apply. Default: only `not_needed`. */
  otherwise?: readonly StepOutcome[];
}

const DECISION = {
  all: ['match_person', 'confirm_identity'],
  may: ['done', 'refused'],
  otherwise: ['refused'],
} as const satisfies OutcomeRule;

/** Work that can fail for reasons outside the company. */
const WORK = ['done', 'not_carried_out'] as const satisfies readonly StepOutcome[];

/**
 * Ties every step to the one that allows it. What was approved ends as done or, after a real
 * attempt, as not carried out. What was not approved cannot be carried out, and without a confirmed
 * identity nothing is changed or disclosed.
 */
const OUTCOME_RULES: Readonly<Record<RightStepId, OutcomeRule>> = {
  // Refused: no record of this person was found.
  match_person: { may: ['done', 'refused'] },
  stop_direct_marketing: { all: ['match_person'], may: WORK },
  stop_consent_processing: { all: ['match_person'], may: WORK },
  hold_contested_processing: { all: ['match_person'], may: [...WORK, 'not_needed'] },
  // Not needed is not an option: "no doubts" is a result of the check, recorded as done.
  confirm_identity: { all: ['match_person'], may: ['done', 'refused'] },
  clarify_scope: { all: ['confirm_identity'], may: ['done', 'not_needed'] },
  record_recipients: {
    all: ['confirm_identity'],
    any: ['decide_restriction', 'decide_rectification', 'decide_erasure'],
    may: ['done'],
    // The list may have been made before everything was refused.
    otherwise: ['done', 'not_needed'],
  },
  decide_access: DECISION,
  prepare_copy: { all: ['decide_access'], may: WORK },
  decide_portability: DECISION,
  prepare_portable_set: { all: ['decide_portability'], may: WORK },
  review_data_of_others: { any: ['prepare_copy', 'prepare_portable_set'], may: ['done'] },
  deliver_access: { all: ['decide_access', 'prepare_copy'], may: WORK },
  deliver_portable_set: { all: ['decide_portability', 'prepare_portable_set'], may: WORK },
  decide_restriction: DECISION,
  restrict: { all: ['decide_restriction'], may: WORK },
  decide_rectification: DECISION,
  rectify: { all: ['decide_rectification'], may: WORK },
  review_automated_decision: DECISION,
  decide_objection: DECISION,
  end_contested_processing: { all: ['decide_objection'], may: WORK },
  decide_erasure: DECISION,
  erase: { all: ['decide_erasure'], may: WORK },
  // Refused: impossible or disproportionate effort (Art. 19). Not needed: there are no recipients.
  notify_recipients: {
    any: ['restrict', 'rectify', 'erase'],
    may: ['done', 'refused', 'not_needed'],
  },
  name_recipients: { any: ['restrict', 'rectify', 'erase'], may: ['done'] },
  // Art. 12(3)-(4): the person gets an answer whatever was decided.
  answer_person: { may: ['done'] },
  minimise_case_file: { may: ['done', 'not_needed'] },
};

/** What happened besides the outcomes. Left out, nothing of it happened. */
export interface OutcomeContext {
  /** Steps with a real attempt, not a simulation. */
  readonly tried?: ReadonlySet<RightStepId>;
  /** Steps not carried out in full that changed something all the same. */
  readonly partly?: ReadonlySet<RightStepId>;
  /** Rights the person took back. */
  readonly withdrawn?: ReadonlySet<RightId>;
}

type Settled = ReadonlyMap<RightStepId, StepOutcome>;
const NONE: ReadonlySet<never> = new Set<never>();
const tookEffect = (
  id: RightStepId,
  settled: Settled,
  { partly = NONE }: OutcomeContext,
): boolean => settled.get(id) === 'done' || partly.has(id);

/**
 * Outcomes that may be recorded for a step, given what is settled so far. Steps that are not in
 * the plan do not count. While a governing step is still open, the step is treated as needed.
 */
export function allowedOutcomes(
  step: RightStepId,
  plan: readonly Pick<RightStep, 'id'>[],
  settled: Settled,
  context: OutcomeContext = {},
): readonly StepOutcome[] {
  const { tried = NONE, withdrawn = NONE } = context;
  const rule = OUTCOME_RULES[step];
  const planned = (ids: readonly RightStepId[] = []): RightStepId[] =>
    ids.filter((id) => plan.some((s) => s.id === id));
  const ruledOut = (id: RightStepId): boolean =>
    settled.has(id) && !tookEffect(id, settled, context);
  const any = planned(rule.any);
  const applies = !planned(rule.all).some(ruledOut) && !(any.length > 0 && any.every(ruledOut));
  if (!applies) return rule.otherwise ?? ['not_needed'];
  // Erasing now would destroy the only copy of what the person asked to see.
  const delivery = settled.get('deliver_access');
  const copyOwed =
    settled.get('decide_access') === 'done' &&
    delivery !== undefined &&
    delivery !== 'done' &&
    !withdrawn.has('access');
  if (step === 'erase' && copyOwed) return ['not_carried_out'];
  // Nobody can say that it failed before it was tried, or that it was not needed after.
  return rule.may.filter((o) =>
    o === 'not_carried_out' ? tried.has(step) : o !== 'not_needed' || !tried.has(step),
  );
}

/**
 * True when a withdrawal ends an open step. Work that was tried stays open, because it may have
 * changed something, and so do the steps that pass a change on to recipients. The person is
 * answered in every case.
 */
export function endsByWithdrawal(
  step: RightStep,
  settled: Settled,
  context: OutcomeContext,
): boolean {
  const { tried = NONE, withdrawn = NONE } = context;
  if (step.id === 'answer_person' || step.id === 'minimise_case_file') return false;
  const gone = (id: RightId): boolean => withdrawn.has(id);
  // Choosing between two rights makes no sense once one of them is gone.
  const over = step.id === 'clarify_scope' ? step.rights.some(gone) : step.rights.every(gone);
  if (!over) return false;
  if (OUTCOME_RULES[step.id].may.includes('not_carried_out') && tried.has(step.id)) return false;
  if (step.id !== 'record_recipients' && step.id !== 'notify_recipients') return true;
  return !(['restrict', 'rectify', 'erase'] as const).some(
    (id) => tookEffect(id, settled, context) || (tried.has(id) && !settled.has(id)),
  );
}

/** How a right ended. Only `carried_out` is a success. */
export type RightResult =
  'open' | 'carried_out' | 'partly_carried_out' | 'not_carried_out' | 'refused' | 'withdrawn';

export const RIGHT_RESULT_PL: Readonly<Record<RightResult, string>> = {
  open: 'w toku',
  carried_out: 'wykonano',
  partly_carried_out: 'wykonano częściowo',
  not_carried_out: 'nie wykonano',
  refused: 'odmówiono',
  withdrawn: 'osoba wycofała żądanie',
};

/** The work behind each right; the last step completes it. */
export const RIGHT_WORK: Readonly<Record<RightId, readonly RightStepId[]>> = {
  access: ['prepare_copy', 'deliver_access'],
  rectification: ['rectify'],
  erasure: ['erase'],
  restriction: ['restrict'],
  portability: ['prepare_portable_set', 'deliver_portable_set'],
  objection: ['end_contested_processing'],
  objection_marketing: ['stop_direct_marketing'],
  automated_decision: ['review_automated_decision'],
  consent_withdrawal: ['stop_consent_processing'],
};

/**
 * The step and every planned step that rests on it: by order of work or by its outcome. Reopening
 * exactly these leaves only entries that the rules would still allow.
 */
export function stepsResting(
  on: RightStepId,
  plan: readonly Pick<RightStep, 'id' | 'dependsOn'>[],
): ReadonlySet<RightStepId> {
  const found = new Set<RightStepId>([on]);
  for (let size = 0; size !== found.size;) {
    size = found.size;
    for (const { id, dependsOn } of plan) {
      const { all = [], any = [] } = OUTCOME_RULES[id];
      if ([...dependsOn, ...all, ...any].some((dep) => found.has(dep))) found.add(id);
    }
  }
  return found;
}

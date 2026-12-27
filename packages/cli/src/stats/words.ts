/** Polish forms of counted nouns, and days as people write them. No `Intl`: the page is the same everywhere. */

/** `1 zmiana`, `2 zmiany`, `5 zmian`, `12 zmian`, `22 zmiany`: the form alone. */
export function form(n: number, one: string, few: string, many: string): string {
  const a = Math.abs(n);
  if (a === 1) return one;
  const unit = a % 10;
  const tens = a % 100;
  return unit >= 2 && unit <= 4 && !(tens >= 12 && tens <= 14) ? few : many;
}

/** The number with its noun. */
export const counted = (n: number, one: string, few: string, many: string): string =>
  `${n} ${form(n, one, few, many)}`;

export const changesPl = (n: number): string => counted(n, 'zmiana', 'zmiany', 'zmian');
export const fieldsPl = (n: number): string => counted(n, 'pole', 'pola', 'pól');
export const daysPl = (n: number): string => counted(n, 'dzień', 'dni', 'dni');
export const thingsPl = (n: number): string => counted(n, 'rzecz', 'rzeczy', 'rzeczy');
/** `w 1 tabeli`, `w 3 tabelach`. */
export const inTablesPl = (n: number): string => `w ${n} ${n === 1 ? 'tabeli' : 'tabelach'}`;
/** `z 1 sprawdzonej zmiany`, `z 9 sprawdzonych zmian`. */
export const ofCheckedPl = (n: number): string =>
  `z ${n} ${n === 1 ? 'sprawdzonej zmiany' : 'sprawdzonych zmian'}`;

const MONTHS =
  'stycznia lutego marca kwietnia maja czerwca lipca sierpnia września października listopada grudnia'.split(
    ' ',
  );
const SHORT = 'sty lut mar kwi maj cze lip sie wrz paź lis gru'.split(' ');

/** `2026-12-14` -> `14 grudnia 2026`. */
export function dayPl(iso: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  const month = MONTHS[Number(m?.[2]) - 1];
  return m && month ? `${Number(m[3])} ${month} ${m[1] ?? ''}` : iso;
}
/** `2026-12` -> `gru`. */
export const monthShort = (month: string): string => SHORT[Number(month.slice(5, 7)) - 1] ?? month;

/**
 * Every label of the page that stands after a number, in its three forms: for 1, for 2 to 4 (not 12 to 14),
 * and for the rest with 0. The noun, its adjective and its verb change together, so they are written
 * together; a test goes through 0, 1, 2, 5, 12 and 22 for each of them.
 */
export const LABELS = {
  changesChecked: ['zmiana sprawdzona', 'zmiany sprawdzone', 'zmian sprawdzonych'],
  changesStopped: ['zmiana zatrzymana', 'zmiany zatrzymane', 'zmian zatrzymanych'],
  stopped: ['zatrzymana', 'zatrzymane', 'zatrzymanych'],
  checked: ['sprawdzona', 'sprawdzone', 'sprawdzonych'],
  changesAsked: [
    'zmiana do decyzji człowieka',
    'zmiany do decyzji człowieka',
    'zmian do decyzji człowieka',
  ],
  changesClean: ['zmiana bez uwag', 'zmiany bez uwag', 'zmian bez uwag'],
  incomplete: ['porównanie niepełne', 'porównania niepełne', 'porównań niepełnych'],
  fields: ['pole z danymi osobowymi', 'pola z danymi osobowymi', 'pól z danymi osobowymi'],
  inMap: ['pole w mapie danych', 'pola w mapie danych', 'pól w mapie danych'],
  outsideMap: ['pole poza mapą danych', 'pola poza mapą danych', 'pól poza mapą danych'],
  special: [
    'pole szczególnej kategorii (art. 9 RODO)',
    'pola szczególnych kategorii (art. 9 RODO)',
    'pól szczególnych kategorii (art. 9 RODO)',
  ],
  undecided: [
    'pole bez celu albo osoby odpowiedzialnej',
    'pola bez celu albo osoby odpowiedzialnej',
    'pól bez celu albo osoby odpowiedzialnej',
  ],
  openNames: [
    'kolumna albo tabela, której nazwa nie rozstrzyga',
    'kolumny albo tabele, których nazwa nie rozstrzyga',
    'kolumn albo tabel, których nazwa nie rozstrzyga',
  ],
  recipientsWritten: [
    'odbiorca wpisany w decyzjach',
    'odbiorcy wpisani w decyzjach',
    'odbiorców wpisanych w decyzjach',
  ],
  daysAfterDue: [
    'dzień po terminie odpowiedzi, najstarszy otwarty wniosek',
    'dni po terminie odpowiedzi, najstarszy otwarty wniosek',
    'dni po terminie odpowiedzi, najstarszy otwarty wniosek',
  ],
  againstRules: [
    'miejsce w dzisiejszym kodzie wbrew zakazowi albo regule, bez zapisanej decyzji',
    'miejsca w dzisiejszym kodzie wbrew zakazowi albo regule, bez zapisanej decyzji',
    'miejsc w dzisiejszym kodzie wbrew zakazowi albo regule, bez zapisanej decyzji',
  ],
  filesUnread: [
    'plik nieodczytany: tego, co w nim jest, nie ma w liczbach poniżej',
    'pliki nieodczytane: tego, co w nich jest, nie ma w liczbach poniżej',
    'plików nieodczytanych',
  ],
  recipientsCan: [
    'odbiorca może dostać dane',
    'odbiorcy mogą dostać dane',
    'odbiorców może dostać dane',
  ],
  recipientsNew: ['nowy w tym okresie', 'nowi w tym okresie', 'nowych w tym okresie'],
  waiting: ['sprawa czeka', 'sprawy czekają', 'spraw czeka'],
  otherKinds: ['inny rodzaj spraw', 'inne rodzaje spraw', 'innych rodzajów spraw'],
  stoppedThings: ['zatrzymanej rzeczy', 'zatrzymanych rzeczy', 'zatrzymanych rzeczy'],
  requestsOpen: ['wniosek otwarty', 'wnioski otwarte', 'wniosków otwartych'],
  casesInFiles: ['sprawa w plikach', 'sprawy w plikach', 'spraw w plikach'],
  casesRefused: [
    'sprawa policzona z dat, choć polecenia spraw odrzucą jej plik: w opisie jest adres albo długi numer',
    'sprawy policzone z dat, choć polecenia spraw odrzucą ich pliki: w opisie jest adres albo długi numer',
    'spraw policzonych z dat, choć polecenia spraw odrzucą ich pliki',
  ],
  casesUnread: [
    'plik sprawy nieodczytany: tego wniosku nie ma w liczbach poniżej',
    'pliki spraw nieodczytane: tych wniosków nie ma w liczbach poniżej',
    'plików spraw nieodczytanych',
  ],
  casesOpen: ['sprawa otwarta', 'sprawy otwarte', 'spraw otwartych'],
  casesOverdue: [
    'wniosek po terminie odpowiedzi',
    'wnioski po terminie odpowiedzi',
    'wniosków po terminie odpowiedzi',
  ],
  casesClosed: ['sprawa zamknięta', 'sprawy zamknięte', 'spraw zamkniętych'],
  casesClosedLate: [
    'sprawa zamknięta po terminie',
    'sprawy zamknięte po terminie',
    'spraw zamkniętych po terminie',
  ],
  daysMedian: [
    'dzień od wpływu do zamknięcia, mediana',
    'dni od wpływu do zamknięcia, mediana',
    'dni od wpływu do zamknięcia, mediana',
  ],
  daysLongest: [
    'dzień trwała najdłuższa sprawa',
    'dni trwała najdłuższa sprawa',
    'dni trwała najdłuższa sprawa',
  ],
  daysToDue: [
    'dzień do najbliższego terminu',
    'dni do najbliższego terminu',
    'dni do najbliższego terminu',
  ],
  runsReal: ['przebieg usuwania', 'przebiegi usuwania', 'przebiegów usuwania'],
  runsDry: ['próba bez zmian (dry run)', 'próby bez zmian (dry run)', 'prób bez zmian (dry run)'],
  stoppedDry: [
    'próba, którą program zatrzymał, zanim cokolwiek zmienił',
    'próby, które program zatrzymał, zanim cokolwiek zmienił',
    'prób, które program zatrzymał, zanim cokolwiek zmienił',
  ],
  stoppedReal: [
    'przebieg zatrzymany przed zmianą',
    'przebiegi zatrzymane przed zmianą',
    'przebiegów zatrzymanych przed zmianą',
  ],
  rowsDeleted: ['wiersz usunięty', 'wiersze usunięte', 'wierszy usuniętych'],
  rowsAnonymised: ['wiersz zanonimizowany', 'wiersze zanonimizowane', 'wierszy zanonimizowanych'],
  rowsDetached: [
    'wiersz odłączony od osoby',
    'wiersze odłączone od osoby',
    'wierszy odłączonych od osoby',
  ],
  rowsKept: ['wiersz zachowany', 'wiersze zachowane', 'wierszy zachowanych'],
  rowsGone: [
    'wiersz usunięty albo zanonimizowany',
    'wiersze usunięte albo zanonimizowane',
    'wierszy usuniętych albo zanonimizowanych',
  ],
  manualSteps: [
    'krok do wykonania ręcznie w systemach',
    'kroki do wykonania ręcznie w systemach',
    'kroków do wykonania ręcznie w systemach',
  ],
  closable: [
    'przebieg, po którym według raportu wniosek można zamknąć',
    'przebiegi, po których według raportu wniosek można zamknąć',
    'przebiegów, po których według raportu wniosek można zamknąć',
  ],
  recipientsNamed: [
    'odbiorca wpisany w rejestrze',
    'odbiorcy wpisani w rejestrze',
    'odbiorców wpisanych w rejestrze',
  ],
  transfers: [
    'przekazanie poza Europejski Obszar Gospodarczy',
    'przekazania poza Europejski Obszar Gospodarczy',
    'przekazań poza Europejski Obszar Gospodarczy',
  ],
  toFill: [
    'wpis do uzupełnienia (TODO)',
    'wpisy do uzupełnienia (TODO)',
    'wpisów do uzupełnienia (TODO)',
  ],
  recipientsAbsent: [
    'odbiorca z kodu, którego nazwy nie ma w rejestrze',
    'odbiorcy z kodu, których nazw nie ma w rejestrze',
    'odbiorców z kodu, których nazw nie ma w rejestrze',
  ],
  risksDescribed: ['opisane ryzyko', 'opisane ryzyka', 'opisanych ryzyk'],
  risksHighBefore: [
    'ryzyko z prawdopodobieństwem i wagą co najmniej 3 z 4, przed środkami',
    'ryzyka z prawdopodobieństwem i wagą co najmniej 3 z 4, przed środkami',
    'ryzyk z prawdopodobieństwem i wagą co najmniej 3 z 4, przed środkami',
  ],
  risksHighToday: [
    'ryzyko co najmniej 3 z 4 dziś, ze środkami, które już działają',
    'ryzyka co najmniej 3 z 4 dziś, ze środkami, które już działają',
    'ryzyk co najmniej 3 z 4 dziś, ze środkami, które już działają',
  ],
  risksHighAfter: [
    'ryzyko co najmniej 3 z 4 po wdrożeniu zaplanowanych środków',
    'ryzyka co najmniej 3 z 4 po wdrożeniu zaplanowanych środków',
    'ryzyk co najmniej 3 z 4 po wdrożeniu zaplanowanych środków',
  ],
  risksHighCell: [
    'ryzyko z oceną 3 lub 4 w obu skalach dziś',
    'ryzyka z oceną 3 lub 4 w obu skalach dziś',
    'ryzyk z oceną 3 lub 4 w obu skalach dziś',
  ],
  risksNotAssessed: [
    'ryzyko bez oceny prawdopodobieństwa albo wagi',
    'ryzyka bez oceny prawdopodobieństwa albo wagi',
    'ryzyk bez oceny prawdopodobieństwa albo wagi',
  ],
  measures: ['środek do wdrożenia', 'środki do wdrożenia', 'środków do wdrożenia'],
  measuresLate: [
    'środek z oceny skutków po terminie',
    'środki z oceny skutków po terminie',
    'środków z oceny skutków po terminie',
  ],
  stale: [
    'odpowiedź nieaktualna, bo pliki projektu się zmieniły',
    'odpowiedzi nieaktualne, bo pliki projektu się zmieniły',
    'odpowiedzi nieaktualnych, bo pliki projektu się zmieniły',
  ],
  toConfirm: [
    'odpowiedź do potwierdzenia',
    'odpowiedzi do potwierdzenia',
    'odpowiedzi do potwierdzenia',
  ],
  reviewPassed: ['ocena po dniu przeglądu', 'oceny po dniu przeglądu', 'ocen po dniu przeglądu'],
  actionsOpen: [
    'działanie po audycie otwarte, w terminie',
    'działania po audycie otwarte, w terminie',
    'działań po audycie otwartych, w terminie',
  ],
  actionsWaiting: [
    'działanie po audycie otwarte',
    'działania po audycie otwarte',
    'działań po audycie otwartych',
  ],
  actionsLate: [
    'działanie po audycie po terminie',
    'działania po audycie po terminie',
    'działań po audycie po terminie',
  ],
  actionsDone: [
    'działanie przyjęte jako wykonane',
    'działania przyjęte jako wykonane',
    'działań przyjętych jako wykonane',
  ],
  notDone: ['niewykonane', 'niewykonane', 'niewykonanych'],
  auditStale: [
    'odpowiedź w audycie do ponownego przejrzenia po zmianie w projekcie',
    'odpowiedzi w audycie do ponownego przejrzenia po zmianie w projekcie',
    'odpowiedzi w audycie do ponownego przejrzenia po zmianie w projekcie',
  ],
  auditToConfirm: [
    'odpowiedź w audycie do potwierdzenia po dniu przeglądu',
    'odpowiedzi w audycie do potwierdzenia po dniu przeglądu',
    'odpowiedzi w audycie do potwierdzenia po dniu przeglądu',
  ],
  auditUnanswered: [
    'punkt audytu bez odpowiedzi',
    'punkty audytu bez odpowiedzi',
    'punktów audytu bez odpowiedzi',
  ],
  questions: ['pytanie w ankiecie', 'pytania w ankiecie', 'pytań w ankiecie'],
  // the statuses of `stonekeep ankieta status`, word for word: a status is a name and takes no case
  withEvidence: ['potwierdzone', 'potwierdzone', 'potwierdzone'],
  partial: ['częściowo', 'częściowo', 'częściowo'],
  withoutEvidence: ['brak dowodu', 'brak dowodu', 'brak dowodu'],
  needsReview: ['wymaga przeglądu', 'wymaga przeglądu', 'wymaga przeglądu'],
  unanswered: ['bez oceny', 'bez oceny', 'bez oceny'],
  hasEvidence: ['ma dowód', 'mają dowód', 'ma dowód'],
  specialShort: [
    'szczególnej kategorii (art. 9)',
    'szczególnych kategorii (art. 9)',
    'szczególnych kategorii (art. 9)',
  ],
  openNamesShort: [
    'do sprawdzenia, czy to dane osobowe',
    'do sprawdzenia, czy to dane osobowe',
    'do sprawdzenia, czy to dane osobowe',
  ],
  daysToClose: [
    'dzień do zamknięcia (mediana)',
    'dni do zamknięcia (mediana)',
    'dni do zamknięcia (mediana)',
  ],
  files: ['plik', 'pliki', 'plików'],
  remaining: ['pozostałą', 'pozostałe', 'pozostałych'],
} as const satisfies Record<string, readonly [string, string, string]>;

export type Label = keyof typeof LABELS;
/** The form of a label for this number. */
export const lab = (n: number, key: Label): string => {
  const [one, few, many] = LABELS[key];
  return form(n, one, few, many);
};
/** The number with its label. */
export const num = (n: number, key: Label): string => `${n} ${lab(n, key)}`;

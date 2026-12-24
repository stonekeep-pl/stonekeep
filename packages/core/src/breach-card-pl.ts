/**
 * Polish Markdown for the breach decision card (`breach-decision.ts`), meant for
 * printing and for the internal breach record. It shows facts, suggestions and
 * a person's decision side by side and never words a suggestion as a duty.
 */
import {
  BREACH_DATA_CATEGORIES,
  BREACH_INSTANT_FACTS,
  describeInstant,
  type BreachAssessment,
  type BreachAssessmentPart,
  type BreachCard,
  type BreachDecision,
  type BreachFactKey,
  type BreachHistoryEntry,
  type BreachLabelKey,
} from './breach-decision.js';
import { formatArticle } from './legal.js';
import { dataCategoryLabel } from './ropa-render.js';

/** Typed by key, so a code without a Polish label does not compile. */
export const BREACH_LABELS_PL: Readonly<Record<BreachLabelKey, string>> = {
  'fact.role': 'Rola organizacji',
  'fact.occurredAt': 'Zdarzenie (kiedy się zaczęło)',
  'fact.detectedAt': 'Wykrycie zdarzenia',
  'fact.breachEstablishedAt':
    'Pierwsze potwierdzenie, że incydent objął dane osobowe (np. przez podmiot przetwarzający)',
  'fact.controllerAwareAt': 'Stwierdzenie naruszenia przez administratora',
  'fact.awarenessBasis': 'Podstawa stwierdzenia naruszenia',
  'fact.notifiedAt': 'Zgłoszenie do organu nadzorczego',
  'fact.peopleInformedAt': 'Zawiadomienie osób, których dane dotyczą',
  'fact.controllerInformedAt': 'Zawiadomienie administratora przez podmiot przetwarzający',
  'fact.delayReasons': 'Przyczyny opóźnienia zgłoszenia',
  'fact.confidentiality': 'Naruszenie poufności (dane zobaczył lub dostał ktoś nieuprawniony)',
  'fact.integrity': 'Naruszenie integralności (dane zmieniono bez uprawnienia)',
  'fact.availability': 'Naruszenie dostępności (dane utracono lub nie można z nich korzystać)',
  'fact.encrypted': 'Wszystkie dane były skutecznie zaszyfrowane',
  'fact.keyCompromised': 'Klucz szyfrujący wyciekł lub mógł zostać użyty',
  'fact.recipients': 'Kto uzyskał dostęp do danych',
  'fact.alreadyPublic': 'Wszystkie ujawnione dane były już legalnie publiczne (np. w CEIDG)',
  'fact.backupRestored': 'Poprawne i kompletne dane odtworzono',
  'fact.reversible': 'Skutki dla osób da się odwrócić',
  'fact.vulnerablePeople': 'Naruszenie dotyczy osób szczególnie narażonych (np. dzieci, pacjentów)',
  'fact.possibleHarm': 'Możliwe szkody dla osób',
  'fact.harmSeverity': 'Waga najpoważniejszej możliwej szkody',
  'fact.measures': 'Zastosowane środki',
  'fact.measuresRemoveHighRisk':
    'Zastosowane później środki eliminują prawdopodobieństwo wysokiego ryzyka',
  'fact.disproportionateEffort':
    'Zawiadomienie każdej osoby wymagałoby niewspółmiernie dużego wysiłku',
  'fact.dataCategories': 'Kategorie danych',
  'fact.records': 'Przybliżona liczba rekordów (wpisów)',
  'fact.people': 'Przybliżona liczba osób',
  'fact.establishedInPoland': 'Administrator ma jednostkę organizacyjną w Polsce',
  'fact.crossBorder': 'Przetwarzanie transgraniczne (kilka państw UE)',

  'answer.yes': 'tak',
  'answer.partly': 'częściowo',
  'answer.no': 'nie',
  'answer.unknown': 'nie wiadomo',

  'role.controller': 'administrator',
  'role.processor': 'podmiot przetwarzający',

  'recipients.nobody': 'nikt (ustalono, że nikt nie uzyskał danych)',
  'recipients.trusted': 'znany, zaufany odbiorca',
  'recipients.known_not_trusted': 'znany odbiorca, któremu nie można zaufać',
  'recipients.unidentified': 'nieustalona osoba (np. kradzież, zgubienie)',
  'recipients.public': 'każdy (dane opublikowano)',
  'recipients.unknown': 'nie wiadomo, czy ktokolwiek',

  'harm.loss_of_control': 'utrata kontroli nad danymi',
  'harm.limitation_of_rights': 'ograniczenie praw',
  'harm.discrimination': 'dyskryminacja',
  'harm.identity_theft_or_fraud': 'kradzież tożsamości lub oszustwo',
  'harm.financial_loss': 'strata finansowa',
  'harm.pseudonymisation_reversed': 'odwrócenie pseudonimizacji',
  'harm.reputation_damage': 'szkoda dla dobrego imienia',
  'harm.professional_secrecy_lost': 'ujawnienie tajemnicy zawodowej',
  'harm.health_or_safety': 'zagrożenie zdrowia lub bezpieczeństwa',
  'harm.other_disadvantage': 'inna szkoda gospodarcza lub społeczna',

  'severity.limited': 'ograniczona',
  'severity.serious': 'poważna',
  'severity.unknown': 'nie wiadomo',

  'measure.access_revoked': 'odebrano dostęp',
  'measure.credentials_reset': 'zmieniono hasła',
  'measure.keys_rotated': 'wymieniono klucze',
  'measure.vulnerability_closed': 'usunięto podatność',
  'measure.device_wiped': 'zdalnie wyczyszczono urządzenie',
  'measure.data_recovered': 'odzyskano dane lub nośnik',
  'measure.deletion_confirmed': 'odbiorca potwierdził usunięcie danych',
  'measure.backup_restored': 'odtworzono dane z kopii zapasowej',
  'measure.publication_removed': 'usunięto publikację',
  'measure.people_warned': 'ostrzeżono osoby',
  'measure.other': 'inne',

  'suggestion.notify': 'fakty wskazują na potrzebę zgłoszenia lub zawiadomienia',
  'suggestion.probably_not': 'fakty wskazują, że prawdopodobnie nie jest to wymagane',
  'suggestion.needs_decision': 'program nie podpowiada, potrzebna ocena człowieka',

  'reasonFor.not_encrypted': 'dane nie były zaszyfrowane',
  'reasonFor.partly_encrypted': 'część danych nie była zaszyfrowana',
  'reasonFor.key_compromised': 'klucz szyfrujący nie jest bezpieczny',
  'reasonFor.non_public_data_included': 'obok danych publicznych ujawniono dane niepubliczne',
  'reasonFor.data_published': 'dane opublikowano',
  'reasonFor.recipient_not_trusted': 'dane ma odbiorca, któremu nie można zaufać',
  'reasonFor.recipient_unidentified': 'dane ma nieustalona osoba',
  'reasonFor.data_not_restored': 'danych nie odtworzono',
  'reasonFor.data_partly_restored': 'danych nie odtworzono w całości',
  'reasonFor.effects_not_reversible': 'skutków dla osób nie da się odwrócić',
  'reasonFor.vulnerable_people': 'naruszenie dotyczy osób szczególnie narażonych',
  'reasonFor.harm_possible': 'wskazano możliwe szkody dla osób',
  'reasonFor.harm_serious': 'możliwa szkoda jest poważna',
  'reasonFor.limited_harm_to_confirm':
    'wskazana szkoda (np. kradzież tożsamości) często jest poważna, a oceniono ją jako ograniczoną: potwierdź tę ocenę',
  'reasonFor.category_often_high_risk':
    'ujawnienie danych tych kategorii (np. PESEL, dane finansowe lub o zdrowiu) często powoduje wysokie ryzyko',
  'reasonFor.category_not_classified':
    'część danych nie ma określonej kategorii: sprawdź, czy ich ujawnienie nie powoduje wysokiego ryzyka',
  'reasonFor.measures_not_sufficient':
    'nie zapisano środka, który eliminuje wysokie ryzyko przy tym rodzaju naruszenia',

  'reasonAgainst.data_unreadable': 'dane są nieczytelne bez klucza, a klucz jest bezpieczny',
  'reasonAgainst.data_already_public': 'te same dane były już legalnie publiczne',
  'reasonAgainst.recipient_trusted': 'dane dostał znany, zaufany odbiorca',
  'reasonAgainst.data_restored': 'poprawne dane odtworzono',
  'reasonAgainst.effects_reversible': 'skutki dla osób da się odwrócić',
  'reasonAgainst.no_harm_identified': 'osoba oceniająca nie znalazła możliwych szkód',
  'reasonAgainst.harm_limited': 'możliwa szkoda jest ograniczona',
  'reasonAgainst.high_risk_removed':
    'późniejsze środki eliminują prawdopodobieństwo wysokiego ryzyka',

  'limit.breach_not_established': 'nie stwierdzono jeszcze naruszenia ochrony danych osobowych',
  'limit.controller_decides': 'ocenia i decyduje administrator, nie podmiot przetwarzający',
  'limit.facts_conflict': 'wprowadzone fakty są sprzeczne (zobacz część 1)',
  'limit.facts_missing': 'brakuje faktów, które mogą zmienić ocenę',

  'review.facts_changed':
    'Po tej decyzji zmieniły się fakty. Sprawdź, czy decyzja jest nadal aktualna.',
  'review.facts_entered_with_decision':
    'Decyzję wpisano razem z faktami, ale ma ona wcześniejszą datę niż wpis. Nie wiadomo, czy uwzględnia te fakty: sprawdź to.',

  'subject.authority': 'zgłoszenie do organu nadzorczego',
  'subject.people': 'zawiadomienie osób',

  'outcome.notify': 'zgłosić / zawiadomić',
  'outcome.notify_preliminary': 'złożyć zgłoszenie wstępne i uzupełniać je',
  'outcome.do_not_notify': 'nie zgłaszać / nie zawiadamiać',

  'deadlineState.not_running': 'termin nie jest liczony',
  'deadlineState.running': 'termin biegnie',
  'deadlineState.passed': 'termin minął',
  'deadlineState.notified_in_time': 'zgłoszono w terminie',
  'deadlineState.notified_late': 'zgłoszono po terminie',

  'noDeadlineReason.awareness_not_set':
    'nie podano, kiedy administrator stwierdził naruszenie ochrony danych osobowych',
  'noDeadlineReason.role_is_processor': 'termin 72 godzin dotyczy administratora',

  'exception.a_data_unreadable':
    'lit. a: środki zastosowane przed naruszeniem (np. szyfrowanie) uniemożliwiają odczyt danych',
  'exception.b_high_risk_removed':
    'lit. b: środki zastosowane po naruszeniu eliminują prawdopodobieństwo wysokiego ryzyka',
  'exception.c_disproportionate_effort':
    'lit. c: niewspółmiernie duży wysiłek (wtedy wymagany jest publiczny komunikat lub podobny środek)',

  'exceptionState.applies': 'wprowadzone fakty wskazują, że zachodzi',
  'exceptionState.does_not_apply': 'wprowadzone fakty wskazują, że nie zachodzi',
  'exceptionState.unknown': 'nie wiadomo',

  'form.individual': 'zawiadomienie każdej osoby',
  'form.public_communication': 'publiczny komunikat lub podobny, równie skuteczny środek',

  'authority.uodo': 'Prezes Urzędu Ochrony Danych Osobowych (UODO)',
  'authority.to_be_confirmed': 'do ustalenia',

  'authorityReason.polish_establishment_only':
    'administrator ma jednostkę w Polsce, a przetwarzanie nie jest transgraniczne',
  'authorityReason.establishment_unknown': 'nie wiadomo, czy administrator ma jednostkę w Polsce',
  'authorityReason.not_established_in_poland': 'administrator nie ma jednostki w Polsce',
  'authorityReason.cross_border':
    'przetwarzanie jest transgraniczne: ustal organ wiodący według głównej jednostki organizacyjnej',
  'authorityReason.cross_border_unknown': 'nie wiadomo, czy przetwarzanie jest transgraniczne',

  'duty.document_breach':
    'Wpisz naruszenie do ewidencji: okoliczności, skutki i działania zaradcze. Zawsze, także gdy nie zgłaszasz go organowi',
  'duty.phased_information_possible':
    'Jeśli nie masz wszystkich informacji, złóż zgłoszenie wstępne i uzupełniaj je bez zbędnej zwłoki',
  'duty.give_reasons_for_delay':
    'Do zgłoszenia po upływie 72 godzin dołącz wyjaśnienie przyczyn opóźnienia',
  'duty.inform_controller_without_undue_delay':
    'Zawiadom bez zbędnej zwłoki każdego administratora, którego danych dotyczy naruszenie, i sprawdź termin w umowie powierzenia. Nie czekaj na ocenę ryzyka',

  'issue.awareness_not_recorded':
    'Potwierdzono naruszenie, ale nie podano, kiedy stwierdził je administrator. Termin może już biec.',
  'issue.awareness_after_establishment':
    'Administrator stwierdził naruszenie później, niż je pierwszy raz potwierdzono. Wyjaśnij tę różnicę.',
  'issue.awareness_after_processor_report':
    'Stwierdzenie naruszenia jest późniejsze niż informacja od podmiotu przetwarzającego. Ostrożniej jest liczyć termin od otrzymania tej informacji.',
  'issue.awareness_before_detection': 'Stwierdzenie naruszenia jest wcześniejsze niż wykrycie.',
  'issue.establishment_before_detection':
    'Potwierdzenie naruszenia jest wcześniejsze niż wykrycie zdarzenia.',
  'issue.event_after_detection': 'Zdarzenie jest późniejsze niż jego wykrycie.',
  'issue.notified_before_awareness': 'Zgłoszenie jest wcześniejsze niż stwierdzenie naruszenia.',
  'issue.time_in_future': 'Co najmniej jedna data jest z przyszłości.',
  'issue.no_breach_type':
    'Wykluczono wszystkie rodzaje naruszenia. Jeśli to prawda, zapisz, dlaczego uznano, że naruszenia nie było.',
  'issue.harm_facts_conflict':
    'Nie wskazano żadnej szkody, a jej wagę określono jako poważną. Popraw jedno z tych pól.',
  'issue.recipients_conflict':
    'Zaznaczono naruszenie poufności i jednocześnie to, że nikt nie uzyskał danych. Popraw jedno z tych pól: jeśli wykluczono dostęp do danych, poufności nie naruszono.',
};

type LabelGroup = BreachLabelKey extends infer K
  ? K extends `${infer G}.${string}`
    ? G
    : never
  : never;

/** Label of a code read from a card, which TypeScript sees as a plain string. */
function label(group: LabelGroup, code: string): string {
  return BREACH_LABELS_PL[`${group}.${code}` as BreachLabelKey];
}

/** Free text in Markdown: one line, no table breaks, no markup of its own. */
function inline(value: string): string {
  return value
    .replace(/\\/g, '\\\\')
    .replace(/([|*_`[\]<>#])/g, '\\$1')
    .replace(/\s*\r?\n\s*/g, ' ');
}

const NOT_GIVEN = 'nie podano';
const INSTANTS: ReadonlySet<string> = new Set(BREACH_INSTANT_FACTS);

/** `configured` marks columns the rules do not classify; the record of processing has no such group. */
const categoryLabel = (code: string): string =>
  code === 'configured'
    ? 'Inne dane osobowe (bez określonej kategorii)'
    : dataCategoryLabel('pl', code);

/** A fact value in words. Also used for history entries, whose values are not typed. */
function factValue(key: BreachFactKey, value: unknown, timeZone: string): string {
  if (value === null || value === undefined) return NOT_GIVEN;
  if (Array.isArray(value)) {
    const group = key === 'possibleHarm' ? 'harm' : 'measure';
    const items = value.map((v) =>
      key === 'dataCategories' ? inline(categoryLabel(String(v))) : label(group, String(v)),
    );
    if (items.length > 0) return items.join(', ');
    return key === 'possibleHarm' ? 'sprawdzono, nie znaleziono' : NOT_GIVEN;
  }
  if (key === 'people') {
    const p = value as { min: number; max: number; certain: boolean };
    const count = p.min === p.max ? String(p.min) : `od ${p.min} do ${p.max}`;
    return `${count} (${p.certain ? 'sprawdzone' : 'szacunek'})`;
  }
  if (typeof value === 'number') return String(value);
  const code = typeof value === 'string' ? value : '';
  if (INSTANTS.has(key)) return describeInstant(code, timeZone);
  if (key === 'role' || key === 'recipients') return label(key, code);
  if (key === 'harmSeverity') return label('severity', code);
  if (key === 'delayReasons' || key === 'awarenessBasis') return inline(code);
  return label('answer', code);
}

function duration(ms: number): string {
  const minutes = Math.floor(Math.abs(ms) / 60_000);
  return `${Math.floor(minutes / 60)} godz. ${minutes % 60} min`;
}

function deadlineText(card: BreachCard, a: BreachAssessment, timeZone: string): string[] {
  const { deadline } = a;
  if (deadline.noDeadlineReason === 'role_is_processor') {
    return [
      'Termin 72 godzin dotyczy administratora, nie podmiotu przetwarzającego. Podmiot przetwarzający zawiadamia administratora bez zbędnej zwłoki (art. 33 ust. 2 RODO).',
    ];
  }
  if (deadline.at === null) {
    const reason = `**Termin 72 godzin nie jest liczony:** ${label('noDeadlineReason', deadline.noDeadlineReason)}.`;
    // Somebody has confirmed the breach; the issues below ask for the awareness time.
    if (card.facts.breachEstablishedAt !== null) return [reason];
    const since = Date.parse(a.assessedAt) - Date.parse(card.facts.detectedAt);
    return [
      reason,
      `Trwa wstępne ustalanie. Od wykrycia zdarzenia minęło ${duration(Math.max(0, since))}. Sprawdź bez zwłoki, czy doszło do naruszenia. Jeśli już je stwierdzono, termin biegnie: uzupełnij datę.`,
    ];
  }
  const end = describeInstant(deadline.at, timeZone);
  const lines = [
    `**72 godziny od stwierdzenia naruszenia (jeśli zgłoszenie jest wymagane; art. 33 ust. 1 RODO):** ${end}.`,
  ];
  if (deadline.state === 'running') {
    lines.push(
      `Zostało ${duration(deadline.remainingMs ?? 0)}. To górna granica, a nie czas do wykorzystania: zgłoszenie składa się bez zbędnej zwłoki. Weekendy, święta i zmiana czasu nie wydłużają tego wyliczenia, odłożenie decyzji też nie. Program liczy ostrożnie, od minuty stwierdzenia.`,
    );
  } else if (deadline.state === 'passed' && !deadline.delayReasonsRequired) {
    lines.push(
      `Termin minął ${duration(deadline.remainingMs ?? 0)} temu. Zapisano decyzję, że zgłoszenie nie jest wymagane. Wróć do niej, jeśli zmienią się fakty.`,
    );
  } else if (deadline.state === 'passed') {
    lines.push(
      `Termin minął ${duration(deadline.remainingMs ?? 0)} temu. Jeśli zgłoszenie jest wymagane, złóż je bez dalszej zwłoki i dołącz wyjaśnienie przyczyn opóźnienia.`,
    );
  } else {
    lines.push(
      deadline.state === 'notified_late'
        ? 'Zgłoszenie wysłano po tym terminie: wymaga wyjaśnienia przyczyn opóźnienia.'
        : 'Zgłoszenie wysłano w tym terminie.',
    );
  }
  return lines;
}

function decisionLines(
  decision: BreachDecision | null,
  review: BreachAssessmentPart['reviewReason'],
  isProcessor: boolean,
  options: string,
  timeZone: string,
): string[] {
  if (decision === null && isProcessor) {
    return [
      '**Decyzja administratora:** nie przekazano. Podmiot przetwarzający jej nie podejmuje; można tu zapisać tylko decyzję otrzymaną od administratora.',
    ];
  }
  if (decision === null) {
    return [
      '**Decyzja administratora:** jeszcze nie zapisana.',
      '',
      `- Decyzja: ${options}`,
      '- Uzasadnienie: ________________________________________________',
      '- Funkcja osoby decydującej: ____________________  Data i godzina: ____________________',
      '- Podpis: ____________________',
    ];
  }
  return [
    `**Decyzja administratora${decision.relayedFromController ? ' (przekazana podmiotowi przetwarzającemu)' : ''}:** ${label('outcome', decision.outcome)}`,
    ...(isProcessor && !decision.relayedFromController
      ? ['', '**Nie potwierdzono, że tę decyzję podjął administrator.**']
      : []),
    '',
    `- Uzasadnienie: ${inline(decision.justification)}`,
    `- Funkcja osoby decydującej: ${inline(decision.role)}`,
    `- Data i godzina: ${describeInstant(decision.decidedAt, timeZone)}`,
    '- Podpis: ____________________',
    ...(review !== null
      ? [
          '',
          `**${label('review', review)}** Nową decyzję zapisz z aktualną datą i z uzasadnieniem, które uwzględnia te fakty.`,
        ]
      : []),
  ];
}

function partLines(
  part: BreachAssessmentPart,
  suggestion: Record<BreachAssessmentPart['suggestion'], string>,
): string[] {
  const list = (items: string[], none: string): string[] =>
    items.length > 0 ? items.map((i) => `- ${i}`) : [`- ${none}`];
  return [
    `**Podpowiedź programu:** ${suggestion[part.suggestion]}`,
    '',
    ...part.limits.map((l) => `- Zastrzeżenie: ${label('limit', l)}.`),
    ...(part.limits.length > 0 ? [''] : []),
    '**Za:**',
    '',
    ...list(
      part.reasonsFor.map((r) => label('reasonFor', r.code)),
      'brak we wprowadzonych faktach',
    ),
    '',
    '**Przeciw:**',
    '',
    ...list(
      part.reasonsAgainst.map((r) => label('reasonAgainst', r.code)),
      'brak we wprowadzonych faktach',
    ),
    '',
    '**Czego jeszcze nie wiemy:**',
    '',
    ...list(
      part.missingFacts.map((f) => `${label('fact', f)}. Kto i do kiedy sprawdzi: ______________`),
      'wszystkie potrzebne fakty są uzupełnione',
    ),
    '',
  ];
}

function historyRow(entry: BreachHistoryEntry, timeZone: string): string {
  let change = 'Utworzono kartę';
  if (entry.kind === 'fact') {
    change = `${label('fact', entry.field)}: ${factValue(entry.field, entry.oldValue, timeZone)} → ${factValue(entry.field, entry.newValue, timeZone)}`;
  } else if (entry.kind === 'decision') {
    const before = entry.oldValue === null ? 'brak' : label('outcome', entry.oldValue.outcome);
    change = `Decyzja, ${label('subject', entry.subject)}: ${before} → ${label('outcome', entry.newValue.outcome)}`;
  }
  return `| ${entry.revision} | ${describeInstant(entry.at, timeZone)} | ${inline(entry.role)} | ${change} | ${inline(entry.reason)} |`;
}

const TIMELINE: readonly BreachFactKey[] = [
  'occurredAt',
  'detectedAt',
  'breachEstablishedAt',
  'controllerInformedAt',
  'controllerAwareAt',
  'awarenessBasis',
  'notifiedAt',
  'delayReasons',
  'peopleInformedAt',
];
const CIRCUMSTANCES: readonly BreachFactKey[] = [
  'confidentiality',
  'integrity',
  'availability',
  'encrypted',
  'keyCompromised',
  'recipients',
  'alreadyPublic',
  'backupRestored',
  'reversible',
  'vulnerablePeople',
  'possibleHarm',
  'harmSeverity',
  'measures',
  'measuresRemoveHighRisk',
  'disproportionateEffort',
];
const SCOPE: readonly BreachFactKey[] = ['records', 'people', 'dataCategories'];
const JURISDICTION: readonly BreachFactKey[] = ['establishedInPoland', 'crossBorder'];

export interface BreachCardRenderOptions {
  /** Zone for local times; UTC is always printed next to them. */
  timeZone?: string;
}

/** The card and its assessment as printable Polish Markdown. Sends nothing anywhere. */
export function renderBreachCardPl(
  card: BreachCard,
  assessment: BreachAssessment,
  options: BreachCardRenderOptions = {},
): string {
  const timeZone = options.timeZone ?? 'Europe/Warsaw';
  const a = assessment;
  const isProcessor = card.facts.role === 'processor';
  // An empty field would read as a request for reasons that nobody needs.
  const timeline = TIMELINE.filter(
    (k) =>
      k !== 'delayReasons' || a.deadline.delayReasonsRequired || card.facts.delayReasons !== null,
  );
  const table = (keys: readonly BreachFactKey[]): string[] => [
    '| Fakt | Odpowiedź |',
    '| --- | --- |',
    ...keys.map((k) => `| ${label('fact', k)} | ${factValue(k, card.facts[k], timeZone)} |`),
    '',
  ];
  const out = [
    `# Karta decyzji w sprawie naruszenia ochrony danych osobowych: ${inline(card.id)}`,
    '',
    '> Dokument roboczy. Porządkuje fakty i podpowiada, co sprawdzić; nie jest oceną ani poradą prawną. O zgłoszeniu i o zawiadomieniu osób decyduje administrator, inspektor ochrony danych (jeśli został wyznaczony) doradza. Stonekeep niczego nie wysyła. Nie wpisuj tu danych osób, których dotyczy naruszenie.',
    '',
    `- **Stan na:** ${describeInstant(a.assessedAt, timeZone)}`,
    `- **${label('fact', 'role')}:** ${label('role', card.facts.role)}`,
    '',
    '## 1. Oś czasu i termin',
    '',
    ...table(timeline),
    ...deadlineText(card, a, timeZone).flatMap((line) => [line, '']),
    ...(a.issues.length > 0
      ? [
          '**Do wyjaśnienia we wprowadzonych faktach:**',
          '',
          ...a.issues.map((i) => `- ${label('issue', i)}`),
          '',
        ]
      : []),
    ...(a.awarenessChanges.length > 0
      ? [
          `Datę stwierdzenia naruszenia zmieniano po utworzeniu karty (liczba zmian: ${a.awarenessChanges.length}); szczegóły są w historii.`,
          '',
        ]
      : []),
    '## 2. Rodzaj naruszenia i okoliczności',
    '',
    ...table(CIRCUMSTANCES),
    '## 3. Rekordy i osoby',
    '',
    ...table(SCOPE),
    'Liczba rekordów nie jest liczbą osób: jedna osoba może mieć wiele rekordów. W zgłoszeniu podaje się obie liczby w przybliżeniu (art. 33 ust. 3 lit. a RODO).',
    '',
    '## 4. Ocena A: zgłoszenie do organu nadzorczego (art. 33 RODO)',
    '',
    'Pytanie: czy jest mało prawdopodobne, by naruszenie skutkowało ryzykiem naruszenia praw lub wolności osób fizycznych? Tylko wtedy zgłoszenie nie jest wymagane. Odpowiedź „nie wiadomo” nie zwalnia ze zgłoszenia.',
    '',
    ...partLines(a.authority, {
      notify:
        'fakty wskazują na możliwe ryzyko dla osób, więc nie widać podstaw do rezygnacji ze zgłoszenia. Potrzebna decyzja.',
      probably_not:
        'fakty mogą wskazywać, że ryzyko jest mało prawdopodobne. Wymaga to potwierdzenia i uzasadnienia.',
      needs_decision: 'fakty nie wystarczają do podpowiedzi. Potrzebna ocena człowieka.',
    }),
    ...decisionLines(
      a.authority.decision,
      a.authority.reviewReason,
      isProcessor,
      '[ ] zgłaszamy  [ ] zgłoszenie wstępne, potem uzupełnienia  [ ] nie zgłaszamy, bo ryzyko jest mało prawdopodobne',
      timeZone,
    ),
    '',
    '## 5. Ocena B: zawiadomienie osób (art. 34 RODO)',
    '',
    'Pytanie: czy naruszenie może powodować wysokie ryzyko naruszenia praw lub wolności osób fizycznych? To osobna ocena z innym progiem niż ocena A.',
    '',
    ...partLines(a.people, {
      notify:
        'fakty wskazują na możliwe wysokie ryzyko. Sprawdź wyjątki z art. 34 ust. 3 RODO. Potrzebna decyzja.',
      probably_not:
        'fakty mogą wskazywać, że zawiadomienie nie jest wymagane. Wymaga to potwierdzenia i uzasadnienia.',
      needs_decision: 'fakty nie wystarczają do podpowiedzi. Potrzebna ocena człowieka.',
    }),
    '**Wyjątki z art. 34 ust. 3 RODO** (dotyczą tylko zawiadomienia osób, nie zgłoszenia do organu):',
    '',
    ...Object.entries(a.people.exceptions).map(
      ([code, state]) => `- ${label('exception', code)}: ${label('exceptionState', state)}`,
    ),
    '',
    `Forma, jeśli zawiadomienie jest potrzebne: ${label('form', a.people.form)}. Organ nadzorczy może zażądać zawiadomienia osób (art. 34 ust. 4 RODO).`,
    '',
    ...decisionLines(
      a.people.decision,
      a.people.reviewReason,
      isProcessor,
      '[ ] zawiadamiamy  [ ] nie zawiadamiamy',
      timeZone,
    ),
    '',
    '## 6. Właściwy organ nadzorczy',
    '',
    ...table(JURISDICTION),
    `**Organ:** ${label('authority', a.competentAuthority.authority)} (${label('authorityReason', a.competentAuthority.reason)}).`,
    '',
    '## 7. Obowiązki i uzupełnienia',
    '',
    ...a.duties.map(
      (d) =>
        `- [ ] ${label('duty', d.code)} (${label('role', d.holder)}; ${formatArticle(d.article, 'pl')}).`,
    ),
    ...(a.deadline.delayReasonsMissing
      ? ['- [ ] Przyczyny opóźnienia nie są jeszcze zapisane w karcie.']
      : []),
    '',
    '| Etap | Data i godzina | Co przekazano | Kto (funkcja) |',
    '| --- | --- | --- | --- |',
    '| Zgłoszenie wstępne | | | |',
    '| Uzupełnienie | | | |',
    '| Zamknięcie | | | |',
    '',
  ];
  if (a.signals.length > 0) {
    out.push(
      '## 8. Co sprawdzić przy tych kategoriach danych',
      '',
      'Kategoria danych jest sygnałem do sprawdzenia i nie przesądza o ryzyku. Sama nigdy nie prowadzi do podpowiedzi „zgłosić” ani „zawiadomić”; w ocenie B może tylko wskazać, że potrzebna jest ocena człowieka.',
      '',
      ...a.signals.map((s) => {
        const harms = s.harmsToCheck.map((h) => label('harm', h)).join(', ');
        return `- ${inline(categoryLabel(s.category))}: ${harms || 'oceń możliwe szkody samodzielnie'}`;
      }),
      '',
    );
  }
  out.push(
    `## ${a.signals.length > 0 ? 9 : 8}. Historia karty`,
    '',
    '| Nr | Kiedy wpisano | Kto (funkcja) | Zmiana | Powód |',
    '| ---: | --- | --- | --- | --- |',
    ...card.history.map((e) => historyRow(e, timeZone)),
  );
  return `${out.join('\n')}\n`;
}

// ---------------------------------------------------------------------------
// Entry file template

const PARTIAL: ReadonlySet<BreachFactKey> = new Set([
  'encrypted',
  'alreadyPublic',
  'backupRestored',
]);

/** Codes a person can type, with their meaning; empty for free values. */
function allowedValues(key: BreachFactKey): string[] {
  const codes = (group: LabelGroup): string[] =>
    Object.entries(BREACH_LABELS_PL)
      .filter(([k]) => k.startsWith(`${group}.`))
      .map(([k, text]) => `${k.slice(group.length + 1)} = ${text}`);
  switch (key) {
    case 'role':
    case 'recipients':
      return codes(key);
    case 'harmSeverity':
      return codes('severity');
    case 'possibleHarm':
      return codes('harm');
    case 'measures':
      return codes('measure');
    case 'dataCategories':
      return BREACH_DATA_CATEGORIES.map((c) => `${c} = ${categoryLabel(c)}`);
    case 'awarenessBasis':
    case 'delayReasons':
    case 'records':
    case 'people':
      return [];
    default:
      if (INSTANTS.has(key)) return [];
      return codes('answer').filter((c) => PARTIAL.has(key) || !c.startsWith('partly'));
  }
}

function templateValue(key: BreachFactKey): string {
  if (key === 'role' || key === 'detectedAt') return '';
  if (key === 'dataCategories' || key === 'measures') return '[]';
  if (INSTANTS.has(key) || allowedValues(key).length === 0) return 'null';
  return 'unknown';
}

const HINTS: Partial<Record<BreachFactKey, string>> = {
  breachEstablishedAt:
    'Tylko jeśli ktoś potwierdził je wcześniej niż administrator. Nie rozpoczyna 72 godzin.',
  detectedAt: 'Wymagane, np. 2026-11-08T10:30. Wykrycie nie rozpoczyna 72 godzin.',
  controllerAwareAt:
    'Od tej chwili liczy się 72 godziny. Zostaw null, dopóki nie ma wystarczającej pewności.',
  possibleHarm: 'Lista, np. [financial_loss]. Pusta lista [] oznacza: sprawdzono, nie znaleziono.',
  measures: 'Lista, np. [access_revoked, keys_rotated].',
  dataCategories: 'Lista z raportu "stonekeep breach", np. [contact, government_id].',
  people: 'Np. { min: 10, max: 20, certain: false }. To liczba osób, nie rekordów.',
  records: 'Liczba, np. 1200.',
};

/** Commented YAML entry file for `stonekeep breach-card`, generated from the labels. */
export function breachEntryTemplatePl(): string {
  const fact = (key: BreachFactKey): string[] => {
    const hint = HINTS[key];
    const value = templateValue(key);
    return [
      `  # ${label('fact', key)}`,
      ...(hint === undefined ? [] : [`  # ${hint}`]),
      ...allowedValues(key).map((v) => `  #   ${v}`),
      `  ${key}:${value === '' ? '' : ` ${value}`}`,
    ];
  };
  return `${[
    '# Wpis do karty decyzji (stonekeep breach-card). Plik zostaje na tym komputerze.',
    '# Nie wpisuj danych osób, których dotyczy naruszenie. "unknown" to uczciwa odpowiedź.',
    '# W kolejnych wpisach podaj tylko pola, które się zmieniły.',
    '# Godziny bez strefy oznaczają czas w Polsce (Europe/Warsaw).',
    '',
    '# Numer incydentu.',
    'id:',
    '# Funkcja osoby, która robi wpis (nie nazwisko).',
    'role:',
    '# Powód wpisu, np. "pierwsze ustalenia" albo "odnaleziono klucz w logach".',
    'reason:',
    '',
    'facts:',
    ...['role' as const, ...TIMELINE, ...CIRCUMSTANCES, ...SCOPE, ...JURISDICTION].flatMap(fact),
    '',
    '# Decyzję podejmuje człowiek. Usuń znaki "#", gdy zapadnie.',
    '# subject: authority (organ) albo people (osoby)',
    '# outcome: notify, notify_preliminary (tylko organ) albo do_not_notify',
    '# decisions:',
    '#   - subject: authority',
    '#     outcome: notify_preliminary',
    '#     role: zarząd',
    '#     decidedAt: 2026-11-08T15:00',
    '#     justification: krótko, dlaczego',
    '#     relayedFromController: true   # tylko na karcie podmiotu przetwarzającego: decyzję przekazał administrator',
  ].join('\n')}\n`;
}

/**
 * Personal data breach impact (GDPR Art. 33/34): which categories of personal
 * data and roughly how many data subjects and records a breach of given tables
 * affects, plus a draft notification for the supervisory authority.
 *
 * Pure: the database part lives in `PostgresConnector.assessBreach`. Reports
 * contain identifiers and counts only, never data values or subject keys.
 */
import { HIGH_RISK_CATEGORIES, describeInstant } from './breach-decision.js';
import { compareStrings } from './text.js';

/**
 * GDPR Art. 33(1): notify the supervisory authority without undue delay and, where
 * feasible, within 72 hours of becoming aware of the breach, unless a risk to
 * people is unlikely.
 */
export const BREACH_NOTIFY_HOURS = 72;

export { HIGH_RISK_CATEGORIES };

/**
 * Signal from the data categories alone. `unknown`: no personal data columns were
 * found, which is not evidence of a low risk.
 */
export type BreachRisk = 'high' | 'elevated' | 'unknown';

export interface BreachColumn {
  column: string;
  category: string;
}

export interface BreachTableImpact {
  table: string;
  /** Rows in the affected table. */
  rows: number;
  /** True when rows link to the subject table through foreign keys. */
  linked: boolean;
  /** Distinct data subjects behind the rows, when `linked`. */
  subjects: number | null;
  /** Rows of a linked table that lead to no subject (empty or dangling link). Owner unknown. */
  orphanRows?: number;
  /** Columns holding personal data, from the datamap, rules and connector config. */
  columns: BreachColumn[];
  /** Columns that may hold personal data: a person has to look. */
  toCheck?: string[];
}

export interface BreachImpact {
  subjectTable: string;
  /** ISO timestamp the controller became aware of the breach; null when not given. */
  awareAt: string | null;
  /** Older name of `awareAt`, same value; kept for existing readers of the JSON. */
  discoveredAt: string | null;
  /** ISO timestamp 72 hours after `awareAt`, for a notification that is required; null without it. */
  notifyBy: string | null;
  tables: BreachTableImpact[];
  /** Total affected records (rows) across tables. */
  records: number;
  subjects: {
    /** Distinct subjects reached through foreign keys (deduplicated across tables). */
    linked: number;
    /** Rows with personal data that lead to no known subject: unlinked tables and orphan rows. */
    unlinkedRows: number;
    /** Approximate range for the notification: each unlinked row may be another person. */
    min: number;
    max: number;
  };
  categories: { category: string; columns: string[] }[];
  risk: BreachRisk;
  highRiskCategories: string[];
}

function awarenessFields(
  awareAt: Date | null,
): Pick<BreachImpact, 'awareAt' | 'discoveredAt' | 'notifyBy'> {
  const iso = awareAt === null ? null : awareAt.toISOString();
  return {
    awareAt: iso,
    discoveredAt: iso,
    notifyBy:
      awareAt === null
        ? null
        : new Date(awareAt.getTime() + BREACH_NOTIFY_HOURS * 3_600_000).toISOString(),
  };
}

/** The same impact with another awareness time, or with none when it is not known. */
export function withBreachAwareness(impact: BreachImpact, awareAt: Date | null): BreachImpact {
  return { ...impact, ...awarenessFields(awareAt) };
}

/** Combine per-table counts into an impact summary. */
export function summarizeBreach(input: {
  subjectTable: string;
  tables: BreachTableImpact[];
  linkedSubjects: number;
  /** When the controller became aware of the breach. Never defaults to the current time. */
  awareAt?: Date | null;
  /** Older name of `awareAt`. */
  discoveredAt?: Date | null;
}): BreachImpact {
  const byCategory = new Map<string, string[]>();
  for (const t of input.tables) {
    for (const c of t.columns) {
      const list = byCategory.get(c.category) ?? [];
      list.push(`${t.table}.${c.column}`);
      byCategory.set(c.category, list);
    }
  }
  const categories = [...byCategory.entries()]
    .map(([category, columns]) => ({ category, columns: columns.sort(compareStrings) }))
    .sort((a, b) => compareStrings(a.category, b.category));
  const highRiskCategories = categories
    .map((c) => c.category)
    .filter((c) => HIGH_RISK_CATEGORIES.has(c));
  const unlinkedRows = input.tables
    .filter((t) => t.columns.length > 0 || (t.toCheck?.length ?? 0) > 0)
    .reduce((n, t) => n + (t.linked ? (t.orphanRows ?? 0) : t.rows), 0);
  const risk: BreachRisk =
    highRiskCategories.length > 0 ? 'high' : categories.length > 0 ? 'elevated' : 'unknown';
  return {
    subjectTable: input.subjectTable,
    ...awarenessFields(input.awareAt ?? input.discoveredAt ?? null),
    tables: input.tables,
    records: input.tables.reduce((n, t) => n + t.rows, 0),
    subjects: {
      linked: input.linkedSubjects,
      unlinkedRows,
      min: input.linkedSubjects,
      max: input.linkedSubjects + unlinkedRows,
    },
    categories,
    risk,
    highRiskCategories,
  };
}

// ---------------------------------------------------------------------------
// Rendering

export type BreachLanguage = 'en' | 'pl';

export interface BreachRenderOptions {
  language?: BreachLanguage;
  controller?: { name: string; contact: string };
  dpo?: { name: string; contact: string };
  /** Zone for local times; UTC is printed next to them. Default: Europe/Warsaw. */
  timeZone?: string;
}

interface Labels {
  title: string;
  disclaimer: string;
  discovered: string;
  notAware: string;
  notifyBy: string;
  noDeadline: string;
  processorNote: string;
  summary: string;
  records: string;
  subjects: string;
  subjectsExact: (n: number) => string;
  subjectsRange: (min: number, max: number) => string;
  unlinkedRows: string;
  orphanRows: (n: number) => string;
  unclassified: (tables: string, rows: number) => string;
  toCheck: (columns: string) => string;
  categories: string;
  none: string;
  risk: string;
  riskText: Record<BreachRisk, string>;
  tables: string;
  table: string;
  rows: string;
  people: string;
  personalData: string;
  notLinked: string;
  draft: string;
  draftIntro: string;
  a: string;
  aText: (records: number, subjects: string, categories: string) => string;
  b: string;
  todo: string;
  c: string;
  d: string;
  dIntro: string;
  categoryNames: Record<string, string>;
  consequences: Record<string, string>;
  measures: Record<string, string>;
  genericMeasures: string[];
}

const EN: Labels = {
  title: 'Personal data breach: impact assessment',
  disclaimer:
    'Generated by Stonekeep from the database schema, the datamap and row counts. It contains no data values. Categories come from heuristic classification. A person must verify the scope. The controller decides on the notification and on informing people; the data protection officer, if appointed, advises.',
  discovered: 'Controller became aware of the breach',
  notAware: 'not given',
  notifyBy:
    '72 hours from becoming aware of the breach end at (if notification is required; Art. 33(1))',
  noDeadline:
    'not calculated, because the time the controller became aware of the breach was not given. If the breach has been established, the 72 hours are already running.',
  processorNote:
    'The 72 hours apply to the controller. A processor informs the controller without undue delay (Art. 33(2)).',
  summary: 'Summary',
  records: 'Affected records',
  subjects: 'Affected data subjects (approx.)',
  subjectsExact: (n) => `${n}`,
  subjectsRange: (min, max) => `${min} to ${max}`,
  unlinkedRows: 'Records with no known person (each may be another person)',
  orphanRows: (n) => `records with no known person: ${n}`,
  unclassified: (tables, rows) =>
    `**Check by hand:** no personal data columns were detected in ${tables} (records: ${rows}). If these tables hold personal data, the number of people may be too low.`,
  toCheck: (columns) =>
    `**Check by hand:** these columns may hold personal data and are not counted in the categories: ${columns}.`,
  categories: 'Categories of personal data',
  none: 'none detected',
  risk: 'Risk signal from the data categories (indicative)',
  riskText: {
    high: '**Signal of a possible high risk.** The named tables hold data whose disclosure often puts people at high risk. This is a hint, not an assessment: check the type of breach, encryption, who received the data, the number of people and the possible consequences. Notification to the competent authority is required unless a risk is unlikely (Art. 33(1)). If the breach is likely to result in a high risk, inform the people too, unless an Art. 34(3) exception applies. Record the decision and its reasons.',
    elevated:
      '**Possible risk to individuals.** Assess it for this event. Notify the breach without undue delay and, where feasible, within 72 hours of becoming aware of it, unless a risk is unlikely (Art. 33(1)). Check separately whether the risk is high (Art. 34): it can be, even without special categories of data.',
    unknown:
      '**No personal data columns detected. Risk level not established.** Check the tables by hand, free-text columns above all. If they held personal data, assess the risk and document the breach (Art. 33(5)). If not, record why it was concluded that there was no personal data breach.',
  },
  tables: 'Affected tables',
  table: 'Table',
  rows: 'Records',
  people: 'Data subjects',
  personalData: 'Personal data',
  notLinked: 'not linked',
  draft:
    'Draft notification to the supervisory authority (in Poland: the President of UODO; for cross-border processing check the lead authority; Art. 33(3))',
  draftIntro:
    'Fill in the TODO items before sending to the supervisory authority (UODO in Poland, ANSPDCP in Romania, NAIH in Hungary). If you do not have all the information, submit a preliminary notification and complete it without undue further delay (Art. 33(4)).',
  a: '(a) Nature of the breach',
  aText: (records, subjects, categories) =>
    `TODO: describe what happened and how. The named tables currently hold approximately ${records} records of approximately ${subjects} data subjects. TODO: confirm which of them the breach concerns. Categories of personal data concerned: ${categories}.`,
  b: '(b) Contact point for more information',
  todo: 'TODO',
  c: '(c) Likely consequences',
  d: '(d) Measures taken or proposed',
  dIntro: 'Suggested measures to consider:',
  categoryNames: {
    contact: 'contact details',
    identity: 'identification data',
    government_id: 'national ID and document numbers',
    financial: 'financial data',
    location: 'address and location data',
    online_identifier: 'online identifiers',
    demographic: 'demographic data',
    special_category: 'special categories of data (Art. 9)',
    health: 'data concerning health (Art. 9)',
    credential: 'authentication data',
    other: 'other personal data',
    configured: 'other personal data',
  },
  consequences: {
    contact: 'Phishing, spam and social-engineering attempts using the contact details.',
    identity: 'Impersonation and targeted fraud.',
    government_id: 'Identity theft, for example loans or accounts opened in the person’s name.',
    financial: 'Financial fraud and unauthorised payments.',
    location: 'Unwanted contact or physical security risks at the address.',
    online_identifier: 'Tracking and profiling of the person’s online activity.',
    demographic: 'Easier identity verification fraud using date of birth.',
    special_category: 'Discrimination, reputational and psychological harm.',
    health: 'Discrimination, reputational and psychological harm.',
    credential: 'Account takeover, including on other services if passwords are reused.',
  },
  measures: {
    credential: 'Force a password reset and revoke active sessions and tokens.',
    financial: 'Inform the payment provider or bank; monitor for fraudulent transactions.',
    government_id: 'Advise affected people to reserve their ID number or monitor credit activity.',
    contact: 'Warn affected people about phishing that may use the leaked details.',
    health: 'Offer a dedicated contact point and support for affected people.',
    special_category: 'Offer a dedicated contact point and support for affected people.',
  },
  genericMeasures: [
    'TODO: contain the breach (revoke access, rotate keys, close the vulnerability).',
    'TODO: preserve evidence and record the breach in the internal breach register (Art. 33(5)).',
  ],
};

const PL: Labels = {
  title: 'Naruszenie ochrony danych osobowych: ocena skutków',
  disclaimer:
    'Raport wygenerowany przez Stonekeep na podstawie schematu bazy danych, mapy danych i liczby rekordów. Nie zawiera wartości danych. Kategorie pochodzą z heurystycznej klasyfikacji. Zakres musi zweryfikować człowiek. O zgłoszeniu i o zawiadomieniu osób decyduje administrator; inspektor ochrony danych (jeśli został wyznaczony) doradza.',
  discovered: 'Stwierdzenie naruszenia',
  notAware: 'nie podano',
  notifyBy:
    '72 godziny od stwierdzenia naruszenia mijają (jeśli zgłoszenie jest wymagane; art. 33 ust. 1 RODO)',
  noDeadline:
    'nie wyliczono, bo nie podano, kiedy administrator stwierdził naruszenie. Jeśli naruszenie już stwierdzono, termin biegnie.',
  processorNote:
    'Termin 72 godzin dotyczy administratora. Podmiot przetwarzający zawiadamia administratora bez zbędnej zwłoki (art. 33 ust. 2 RODO).',
  summary: 'Podsumowanie',
  records: 'Liczba rekordów',
  subjects: 'Przybliżona liczba osób, których dane dotyczą',
  subjectsExact: (n) => `${n}`,
  subjectsRange: (min, max) => `od ${min} do ${max}`,
  unlinkedRows: 'Rekordy bez ustalonej osoby (każdy może dotyczyć kolejnej osoby)',
  orphanRows: (n) => `rekordy bez ustalonej osoby: ${n}`,
  unclassified: (tables, rows) =>
    `**Sprawdź ręcznie:** nie wykryto kolumn z danymi osobowymi w tabelach: ${tables} (liczba rekordów: ${rows}). Jeśli zawierają dane osobowe, liczba osób może być zaniżona.`,
  toCheck: (columns) =>
    `**Sprawdź ręcznie:** te kolumny mogą zawierać dane osobowe i nie są ujęte w kategoriach: ${columns}.`,
  categories: 'Kategorie danych osobowych',
  none: 'nie wykryto',
  risk: 'Sygnał ryzyka z kategorii danych (orientacyjny)',
  riskText: {
    high: '**Sygnał możliwego wysokiego ryzyka.** Wskazane tabele zawierają dane, których ujawnienie często powoduje wysokie ryzyko dla osób. To podpowiedź, a nie ocena: sprawdź rodzaj naruszenia, szyfrowanie, odbiorcę danych, liczbę osób i możliwe skutki. Zgłoszenie do właściwego organu jest wymagane, chyba że ryzyko jest mało prawdopodobne (art. 33 ust. 1 RODO). Jeśli naruszenie może powodować wysokie ryzyko, zawiadom też osoby, o ile nie zachodzi wyjątek z art. 34 ust. 3 RODO. Decyzję i uzasadnienie zapisz.',
    elevated:
      '**Możliwe ryzyko dla osób fizycznych.** Oceń je dla tego zdarzenia. Zgłoś naruszenie bez zbędnej zwłoki, w miarę możliwości w ciągu 72 godzin od jego stwierdzenia, chyba że ryzyko jest mało prawdopodobne (art. 33 ust. 1 RODO). Sprawdź osobno, czy ryzyko nie jest wysokie (art. 34 RODO): może takie być także bez danych szczególnych kategorii.',
    unknown:
      '**Nie wykryto kolumn z danymi osobowymi. Poziom ryzyka nieustalony.** Sprawdź tabele ręcznie, zwłaszcza pola tekstowe. Jeśli były w nich dane osobowe, oceń ryzyko i udokumentuj naruszenie (art. 33 ust. 5 RODO). Jeśli nie, zapisz, dlaczego uznano, że naruszenia ochrony danych osobowych nie było.',
  },
  tables: 'Objęte tabele',
  table: 'Tabela',
  rows: 'Rekordy',
  people: 'Osoby',
  personalData: 'Dane osobowe',
  notLinked: 'brak powiązania',
  draft:
    'Projekt zgłoszenia do organu nadzorczego (w Polsce: Prezes UODO; przy przetwarzaniu transgranicznym sprawdź organ wiodący; art. 33 ust. 3 RODO)',
  draftIntro:
    'Uzupełnij pozycje TODO przed wysłaniem zgłoszenia. Jeśli nie masz wszystkich informacji, złóż zgłoszenie wstępne i uzupełniaj je bez zbędnej zwłoki (art. 33 ust. 4 RODO).',
  a: '(a) Charakter naruszenia',
  aText: (records, subjects, categories) =>
    `TODO: opisz, co się stało i w jaki sposób. Wskazane tabele zawierają obecnie około ${records} rekordów dotyczących ${subjects.startsWith('od ') ? subjects : `około ${subjects}`} osób. TODO: potwierdź, których z nich dotyczy naruszenie. Kategorie danych osobowych: ${categories}.`,
  b: '(b) Punkt kontaktowy',
  todo: 'TODO',
  c: '(c) Możliwe konsekwencje',
  d: '(d) Zastosowane lub proponowane środki',
  dIntro: 'Środki do rozważenia:',
  categoryNames: {
    contact: 'dane kontaktowe',
    identity: 'dane identyfikacyjne',
    government_id: 'numery identyfikacyjne i dokumentów (np. PESEL)',
    financial: 'dane finansowe',
    location: 'dane adresowe i lokalizacyjne',
    online_identifier: 'identyfikatory internetowe',
    demographic: 'dane demograficzne',
    special_category: 'szczególne kategorie danych (art. 9 RODO)',
    health: 'dane dotyczące zdrowia (art. 9 RODO)',
    credential: 'dane uwierzytelniające',
    other: 'inne dane o osobie',
    configured: 'inne dane osobowe',
  },
  consequences: {
    contact: 'Phishing, spam i próby socjotechniczne z użyciem danych kontaktowych.',
    identity: 'Podszywanie się pod osobę i ukierunkowane oszustwa.',
    government_id:
      'Kradzież tożsamości, np. zaciągnięcie kredytu lub założenie konta na dane osoby.',
    financial: 'Oszustwa finansowe i nieautoryzowane płatności.',
    location: 'Niechciany kontakt lub zagrożenie bezpieczeństwa fizycznego pod adresem.',
    online_identifier: 'Śledzenie i profilowanie aktywności osoby w internecie.',
    demographic: 'Łatwiejsze oszustwa przy weryfikacji tożsamości z użyciem daty urodzenia.',
    special_category: 'Dyskryminacja, szkoda dla reputacji i krzywda psychiczna.',
    health: 'Dyskryminacja, szkoda dla reputacji i krzywda psychiczna.',
    credential: 'Przejęcie konta, także w innych serwisach, jeśli hasła były używane wielokrotnie.',
  },
  measures: {
    credential: 'Wymuszenie zmiany haseł i unieważnienie aktywnych sesji i tokenów.',
    financial:
      'Poinformowanie dostawcy płatności lub banku; monitorowanie podejrzanych transakcji.',
    government_id:
      'Zalecenie osobom zastrzeżenia numeru PESEL i monitorowania historii kredytowej (np. BIK).',
    contact: 'Ostrzeżenie osób przed phishingiem wykorzystującym ujawnione dane.',
    health: 'Uruchomienie dedykowanego punktu kontaktowego i wsparcia dla osób.',
    special_category: 'Uruchomienie dedykowanego punktu kontaktowego i wsparcia dla osób.',
  },
  genericMeasures: [
    'TODO: ograniczenie naruszenia (odebranie dostępu, rotacja kluczy, usunięcie podatności).',
    'TODO: zabezpieczenie dowodów i wpis do wewnętrznego rejestru naruszeń (art. 33 ust. 5 RODO).',
  ],
};

const LABELS: Record<BreachLanguage, Labels> = { en: EN, pl: PL };

/** Text for a Markdown table cell. The backslash is escaped first, or `\|` would become `\\|`. */
function cell(s: string): string {
  return s.replace(/\\/g, '\\\\').replace(/\|/g, '\\|').replace(/\r?\n/g, ' ');
}

/** Render the impact assessment and the Art. 33(3) draft as Markdown. */
export function renderBreachMarkdown(
  impact: BreachImpact,
  options: BreachRenderOptions = {},
): string {
  const l = LABELS[options.language ?? 'en'];
  const name = (c: string) => l.categoryNames[c] ?? c;
  const s = impact.subjects;
  // Impacts stored before `awareAt` existed have `discoveredAt` only.
  const awareAt = impact.awareAt ?? impact.discoveredAt;
  const timeZone = options.timeZone ?? 'Europe/Warsaw';
  const when = (iso: string): string => describeInstant(iso, timeZone);
  const people = (t: BreachTableImpact): string => {
    if (!t.linked) return `_${l.notLinked}_`;
    const orphans = t.orphanRows ?? 0;
    return `${t.subjects ?? 0}${orphans > 0 ? ` (${l.orphanRows(orphans)})` : ''}`;
  };
  const subjects = s.min === s.max ? l.subjectsExact(s.min) : l.subjectsRange(s.min, s.max);
  const toCheck = impact.tables.flatMap((t) => (t.toCheck ?? []).map((c) => `${t.table}.${c}`));
  const unclassified = impact.tables.filter(
    (t) => t.columns.length === 0 && (t.toCheck?.length ?? 0) === 0,
  );
  // Reports stored by older versions say `low` where nothing was detected.
  const riskTexts: Readonly<Record<string, string>> = l.riskText;
  const categories =
    impact.categories.length > 0
      ? impact.categories.map((c) => name(c.category)).join(', ')
      : l.none;

  const out: string[] = [
    `# ${l.title}`,
    '',
    `> ${l.disclaimer}`,
    '',
    `- **${l.discovered}:** ${awareAt === null ? l.notAware : when(awareAt)}`,
    `- **${l.notifyBy}:** ${impact.notifyBy === null ? l.noDeadline : when(impact.notifyBy)}`,
    `- ${l.processorNote}`,
    '',
    `## ${l.summary}`,
    '',
    `- **${l.records}:** ${impact.records}`,
    `- **${l.subjects}:** ${subjects}`,
    ...(s.unlinkedRows > 0 ? [`- **${l.unlinkedRows}:** ${s.unlinkedRows}`] : []),
    ...(unclassified.length > 0
      ? [
          `- ${l.unclassified(
            unclassified.map((t) => `\`${cell(t.table)}\``).join(', '),
            unclassified.reduce((n, t) => n + t.rows, 0),
          )}`,
        ]
      : []),
    ...(toCheck.length > 0
      ? [`- ${l.toCheck(toCheck.map((c) => `\`${cell(c)}\``).join(', '))}`]
      : []),
    `- **${l.categories}:** ${categories}`,
    '',
    `### ${l.risk}`,
    '',
    riskTexts[impact.risk] ?? l.riskText.unknown,
    '',
    `## ${l.tables}`,
    '',
    `| ${l.table} | ${l.rows} | ${l.people} | ${l.personalData} |`,
    '| --- | ---: | ---: | --- |',
    ...impact.tables.map(
      (t) =>
        `| \`${cell(t.table)}\` | ${t.rows} | ${people(t)} | ${
          t.columns.length > 0
            ? t.columns.map((c) => `\`${cell(c.column)}\` (${name(c.category)})`).join(', ')
            : `_${l.none}_`
        } |`,
    ),
    '',
    `## ${l.draft}`,
    '',
    l.draftIntro,
    '',
    `### ${l.a}`,
    '',
    l.aText(impact.records, subjects, categories),
    '',
    `### ${l.b}`,
    '',
  ];
  if (options.dpo) out.push(`- ${cell(options.dpo.name)}, ${cell(options.dpo.contact)}`);
  if (options.controller) {
    out.push(`- ${cell(options.controller.name)}, ${cell(options.controller.contact)}`);
  }
  if (!options.dpo && !options.controller) out.push(`- ${l.todo}`);
  out.push('', `### ${l.c}`, '');
  const consequences = impact.categories
    .map((c) => l.consequences[c.category])
    .filter((x): x is string => x !== undefined);
  out.push(...[...new Set(consequences)].map((x) => `- ${x}`), `- ${l.todo}`, '');
  out.push(`### ${l.d}`, '', ...l.genericMeasures.map((m) => `- ${m}`));
  const measures = [
    ...new Set(
      impact.categories
        .map((c) => l.measures[c.category])
        .filter((x): x is string => x !== undefined),
    ),
  ];
  if (measures.length > 0) out.push('', l.dIntro, '', ...measures.map((m) => `- ${m}`));
  return `${out.join('\n').trimEnd()}\n`;
}

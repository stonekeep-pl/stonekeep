/**
 * The impact assessment of one processing activity as a document: the parts Art. 35(7) GDPR asks for,
 * what is still open first, the facts of the project apart from what people judged. The model is built
 * here once; Markdown is written here and the printable page in `@stonekeep/connectors`.
 *
 * The word "zakończona" comes from the state of the assessment alone: a decision of a person that is
 * older than an answer, or stands over a missing one, does not count.
 */
import { formatArticle, art } from '../legal.js';
import { dataCategoryLabel } from '../ropa-render.js';
import { OUTCOME_PL, SOURCE_NAMES } from './criteria.js';
import {
  QUESTIONS,
  valuesToday,
  type ActivityStatus,
  type AssessmentState,
  type ItemState,
  type OpenMeasure,
} from './assess.js';
import { measureText } from './file.js';
import { UNNAMED_SAFEGUARD, type ProjectFacts } from './facts.js';
import {
  LEVEL_WORD_L,
  LEVEL_WORD_S,
  LIKELIHOOD_PL,
  SEVERITY_PL,
  pointsToHighResidual,
  severeResidual,
  type Level,
} from './risks.js';

export interface Signed {
  by?: string | undefined;
  on?: string | undefined;
  state: ItemState;
  why: string[];
}

export interface DocFact {
  label: string;
  values: string[];
  source: string;
}

export interface DocRisk extends Signed {
  id: string;
  title: string;
  harm: string;
  /** Suggested by the program from facts, or added by a person. */
  suggested: boolean;
  evidence: string[];
  notApplicable?: string | undefined;
  before?: string | undefined;
  /** With every measure in place, also the planned ones. */
  after?: string | undefined;
  /** Today, with the measures that work. Set only while a measure is planned. */
  today?: string | undefined;
  /** The two numbers alone, for the table of all risks: "3 / 3". */
  beforeShort?: string | undefined;
  afterShort?: string | undefined;
  todayShort?: string | undefined;
  measures: DocMeasure[];
  /** Both values of today are at least 3 on the scale of the document. */
  pointsHigh: boolean;
  /** The severity of today is 4, whatever the likelihood. */
  severe: boolean;
}

export interface DocMeasure {
  text: string;
  /** Not in place yet: who answers for it and until when. */
  owner?: string | undefined;
  due?: string | undefined;
  overdue: boolean;
  /** The measure as one sentence, with what is still to be done. */
  line: string;
}

/** One measure as a sentence: "szyfrowanie kopii (w toku: do 2027-03-01, odpowiada: IOD)". */
export const measureLine = (m: Omit<DocMeasure, 'line'>): string => {
  const plan = [
    ...(m.due !== undefined ? [`do ${m.due}${m.overdue ? ', termin minął' : ''}`] : []),
    ...(m.owner !== undefined ? [`odpowiada: ${m.owner}`] : []),
  ];
  return plan.length === 0 ? m.text : `${m.text} (w toku: ${plan.join(', ')})`;
};

/** What a reader has to know before reading on: one screen. */
export interface DocSummary {
  data: string[];
  subjects: string[];
  recipients: string[];
  risks: { total: number; assessed: number; notApplicable: number; waiting: number };
  /** Risks whose two values of today are both at least 3. */
  high: string[];
  /** Risks whose severity of today is 4. */
  severe: string[];
  /** Roles that answered and assessed. */
  assessors: string[];
  open: number;
  outdated: number;
  openMeasures: OpenMeasure[];
  /** "właściciel sklepu, 2026-12-21", when the assessment is closed and nothing changed since. */
  decided: string | undefined;
  reviewUntil: string | undefined;
  reviewPassed: boolean;
}

export interface DocLine {
  label: string;
  value: string;
}

export interface DpiaDocument {
  summary: DocSummary;
  /** The summary as lines, the same in Markdown and on the page. */
  summaryLines: DocLine[];
  activity: { id: string; name: string };
  controller: string;
  dpo: string | undefined;
  asOf: string;
  state: AssessmentState;
  stateWord: string;
  stateLead: string;
  /** Answers nobody gave yet. */
  open: string[];
  /** Answers older than the facts, each with the changes. */
  outdated: { label: string; why: string[] }[];
  notes: string[];
  screening: {
    outcome: string;
    reason: string;
    decision: (Signed & { answer: string; reason: string }) | undefined;
    /** Set when every answer of a person carries the same role and day: said once, not in every row. */
    answeredBy: { by: string; on: string } | undefined;
    questions: {
      text: string;
      state: string;
      /** Where the answer comes from, without the stamp when `answeredBy` says it. */
      basis: string;
      fromFacts: boolean;
      hint?: string | undefined;
    }[];
    criteria: { source: string; no: string; title: string; state: string; approximate: boolean }[];
  };
  facts: DocFact[];
  fields: { category: string; fields: string[] }[];
  answers: (Signed & {
    id: string;
    title: string;
    legal: string;
    ask: string;
    text?: string | undefined;
  })[];
  risks: DocRisk[];
  sharedMeasures: string[];
  dpoOpinion: (Signed & { text: string; none: boolean }) | undefined;
  /** Does the controller follow the advice. */
  dpoResponse: (Signed & { answer: string; reason?: string | undefined }) | undefined;
  /** Parts the role of the officer wrote itself. */
  dpoAlsoWrote: string[];
  /** What the officer did in this assessment, as the entries show it. */
  dpoLead: string;
  /** Own risks and tables that left the assessment, each with what a person said. */
  removed: (Signed & { what: string; reason: string })[];
  /** The closing stands, and a measure it counts on does not work yet: the last deadline. */
  conditionalUntil: string | undefined;
  priorConsultation: (Signed & { answer: string; reason: string }) | undefined;
  decision: Signed | undefined;
  movedFrom: string | undefined;
}

const STATE_WORD: Readonly<Record<AssessmentState, [string, string]>> = {
  'przed-decyzja': [
    'Wersja robocza: brak decyzji, czy ocena jest potrzebna',
    'Program pokazuje, na co wskazują fakty i odpowiedzi. O tym, czy przeprowadzić ocenę, decyduje człowiek.',
  ],
  niepotrzebna: [
    'Oceny nie przeprowadzono: decyzja z uzasadnieniem',
    'Człowiek zdecydował, że ocena skutków nie jest wymagana. Kryteria są dziś takie same jak w dniu decyzji.',
  ],
  robocza: [
    'Wersja robocza: brakuje odpowiedzi',
    'Tego dokumentu nie można jeszcze traktować jako oceny skutków. Lista braków jest niżej.',
  ],
  'do-przejrzenia': [
    'Do ponownego przejrzenia',
    'Część odpowiedzi nie dotyczy już obecnego stanu: projekt się zmienił, minął termin albo zmianę zgłoszono w przeglądzie. Niżej jest lista: co i dlaczego. Reszta pozostaje aktualna.',
  ],
  zakonczona: [
    'Ocena zakończona',
    'Na każde wymagane pytanie odpowiedział człowiek, a odpowiedzi dotyczą obecnego stanu projektu.',
  ],
  'bez-czynnosci': [
    'Ocena bez czynności w rejestrze',
    'Czynności, której dotyczy ta ocena, nie ma już w rejestrze czynności przetwarzania.',
  ],
};

const levels = (l: Level | undefined, s: Level | undefined): string | undefined =>
  l === undefined || s === undefined
    ? undefined
    : `prawdopodobieństwo ${l} (${LEVEL_WORD_L[l]}), waga ${s} (${LEVEL_WORD_S[s]})`;

const short = (l: Level | undefined, s: Level | undefined): string | undefined =>
  l === undefined || s === undefined ? undefined : `${l} / ${s}`;

const BASIS_PL: Readonly<Record<string, string>> = {
  consent: 'art. 6 ust. 1 lit. a (zgoda)',
  contract: 'art. 6 ust. 1 lit. b (umowa)',
  legal_obligation: 'art. 6 ust. 1 lit. c (obowiązek prawny)',
  vital_interests: 'art. 6 ust. 1 lit. d (żywotne interesy)',
  public_task: 'art. 6 ust. 1 lit. e (zadanie publiczne)',
  legitimate_interests: 'art. 6 ust. 1 lit. f (prawnie uzasadniony interes)',
  TODO: 'nie ustalono (TODO w rejestrze)',
};

const QUESTION_STATE = { tak: 'tak', nie: 'nie', brak: 'brak odpowiedzi' } as const;

const CONDITION_PL: Readonly<Record<string, string>> = {
  explicit_consent: 'art. 9 ust. 2 lit. a (wyraźna zgoda)',
  employment_social_security: 'art. 9 ust. 2 lit. b (prawo pracy, zabezpieczenie społeczne)',
  vital_interests: 'art. 9 ust. 2 lit. c (żywotne interesy)',
  non_profit_body: 'art. 9 ust. 2 lit. d (fundacja, stowarzyszenie i ich członkowie)',
  made_public: 'art. 9 ust. 2 lit. e (dane upublicznione przez osobę)',
  legal_claims: 'art. 9 ust. 2 lit. f (roszczenia, wymiar sprawiedliwości)',
  substantial_public_interest: 'art. 9 ust. 2 lit. g (ważny interes publiczny)',
  health_care:
    'art. 9 ust. 2 lit. h (profilaktyka zdrowotna, diagnoza, opieka zdrowotna); warunek z ust. 3: tajemnica zawodowa',
  public_health: 'art. 9 ust. 2 lit. i (zdrowie publiczne)',
  archiving_research: 'art. 9 ust. 2 lit. j (archiwizacja, badania, statystyka)',
};

export function buildDocument(
  project: ProjectFacts,
  status: ActivityStatus,
  asOf: string,
): DpiaDocument {
  const { facts, assessment: a } = status;
  const item = (key: string) => status.items.find((i) => i.key === key);
  const signed = (key: string): Signed => {
    const i = item(key);
    return { by: i?.by, on: i?.on, state: i?.state ?? 'brak', why: i?.why ?? [] };
  };
  const planned = status.openMeasures.length;
  const lastPlanned =
    status.openMeasures
      .map((m) => m.due)
      .sort()
      .pop() ?? '';
  // "closed" is said of today; a measure that does not work yet makes it a closing on a condition
  const [stateWord, stateLead] =
    status.state === 'zakonczona' && planned > 0
      ? [
          `Ocena zakończona warunkowo: ${planned === 1 ? 'jeden środek ma' : `środki (${planned}) mają`} zacząć działać do ${lastPlanned}`,
          'Na każde wymagane pytanie odpowiedział człowiek. Ryzyko ma dwie wartości: dziś, ze środkami, które działają, i po wdrożeniu środków w toku. Podsumowanie i pytanie o art. 36 dotyczą stanu na dziś.',
        ]
      : STATE_WORD[status.state];
  const ROPA = 'stonekeep.ropa.yaml';
  const docFacts: DocFact[] =
    facts === undefined
      ? []
      : [
          { label: 'Cele przetwarzania', values: facts.purposes, source: ROPA },
          {
            label: 'Podstawa prawna',
            values: facts.legalBasis.map((b) => BASIS_PL[b] ?? b),
            source: ROPA,
          },
          ...(facts.specialConditions.length > 0 ||
          facts.fields.some((f) => f.category === 'health' || f.category === 'special_category')
            ? [
                {
                  label: 'Przesłanka dla danych szczególnych kategorii',
                  values:
                    facts.specialConditions.length > 0
                      ? facts.specialConditions.map((c) => CONDITION_PL[c] ?? c)
                      : ['rejestr jej nie podaje (specialCategoryConditions)'],
                  source: ROPA,
                },
              ]
            : []),
          { label: 'Kategorie osób', values: facts.subjects, source: ROPA },
          {
            label: 'Kategorie danych',
            values: [
              ...[...new Set(facts.fields.map((f) => f.category))].map((c) =>
                dataCategoryLabel('pl', c),
              ),
              ...facts.extraCategories,
            ],
            source: 'stonekeep-datamap.json',
          },
          {
            label: 'Tabele',
            values: [...new Set(facts.fields.map((f) => f.table))],
            source: 'stonekeep-datamap.json',
          },
          {
            label: 'Odbiorcy',
            values: facts.recipients.map(
              (r) => r.name + (r.source === 'polityka' ? ` (dla pól: ${r.fields.join(', ')})` : ''),
            ),
            source: `${ROPA}, stonekeep.policy.yaml`,
          },
          {
            label: 'Przekazania poza EOG',
            values: facts.transfers.map((t) => `${t.country}: ${t.safeguard ?? UNNAMED_SAFEGUARD}`),
            source: ROPA,
          },
          { label: 'Okres przechowywania', values: [facts.retention], source: ROPA },
          {
            label: 'Możliwe drogi danych w kodzie',
            values: facts.pathsKnown
              ? facts.paths.map((p) => `${p.field} → ${p.name} (${p.where})`)
              : ['nie sprawdzono: nie podano raportu `stonekeep flows`'],
            source: 'raport stonekeep flows',
          },
          ...(facts.pathsKnown && facts.pathGaps.length > 0
            ? [
                {
                  label: 'Czego raport dróg nie przeczytał',
                  values: facts.pathGaps,
                  source: 'raport stonekeep flows',
                },
              ]
            : []),
        ];
  const byCategory = new Map<string, string[]>();
  for (const f of facts?.fields ?? [])
    byCategory.set(f.category, [...(byCategory.get(f.category) ?? []), `${f.id} (${f.where})`]);

  const screening = status.screening;
  const need = a?.screening.decision;
  const given = Object.values(a?.screening.answers ?? {});
  const [first] = given;
  const answeredBy =
    first !== undefined && given.every((g) => g.by === first.by && g.on === first.on)
      ? { by: first.by, on: first.on }
      : undefined;
  const basisOf = (q: NonNullable<typeof screening>['questions'][number]): string => {
    const g = a?.screening.answers[q.question.id];
    if (q.fromFacts || g === undefined || answeredBy === undefined) return q.basis;
    return g.note ?? '';
  };
  const assessedRisks = status.risks.filter(
    (r) => r.stored !== undefined && r.stored.notApplicable === undefined,
  );
  const closing = item('decyzja');
  const todayOf = (r: (typeof assessedRisks)[number]) =>
    r.stored === undefined ? undefined : valuesToday(r.stored);
  const lastDue = status.openMeasures
    .map((m) => m.due)
    .sort()
    .pop();
  const doc: Omit<DpiaDocument, 'summaryLines'> = {
    summary: {
      data: [
        ...[...new Set((facts?.fields ?? []).map((f) => f.category))].map((c) =>
          dataCategoryLabel('pl', c),
        ),
        ...(facts?.extraCategories ?? []),
      ],
      subjects: facts?.subjects ?? [],
      recipients: (facts?.recipients ?? []).map((r) => r.name),
      risks: {
        total: status.risks.length,
        assessed: assessedRisks.length,
        notApplicable: status.risks.filter((r) => r.stored?.notApplicable !== undefined).length,
        waiting: status.risks.filter((r) => r.stored === undefined).length,
      },
      high: assessedRisks
        .filter((r) => {
          const v = todayOf(r);
          return v !== undefined && pointsToHighResidual(v.likelihood, v.severity);
        })
        .map((r) => r.title),
      severe: assessedRisks
        .filter((r) => {
          const v = todayOf(r);
          return v !== undefined && severeResidual(v.severity);
        })
        .map((r) => r.title),
      assessors: status.assessors,
      open: status.items.filter((i) => i.state === 'brak').length,
      outdated: status.items.filter(
        (i) => i.state === 'nieaktualne' || i.state === 'do-potwierdzenia',
      ).length,
      openMeasures: status.openMeasures,
      decided:
        status.state === 'zakonczona' && closing?.by !== undefined
          ? `${closing.by}, ${closing.on ?? ''}`
          : undefined,
      reviewUntil: status.reviewUntil,
      reviewPassed: status.reviewUntil !== undefined && status.reviewUntil < asOf,
    },
    activity: { id: status.id, name: status.name },
    controller: project.controller.name,
    dpo: project.dpo?.name,
    asOf,
    state: status.state,
    stateWord,
    stateLead,
    open: status.items.filter((i) => i.state === 'brak').map((i) => i.label),
    outdated: status.items
      .filter((i) => i.state === 'nieaktualne' || i.state === 'do-potwierdzenia')
      .map((i) => ({ label: i.label, why: i.why })),
    notes: [
      ...status.notes,
      ...(status.outside.length > 0
        ? [
            `poza rejestrem czynności są tabele z danymi osobowymi: ${status.outside.join(', ')}. Ta ocena ich nie obejmuje`,
          ]
        : []),
    ],
    screening: {
      outcome: screening === undefined ? 'nie dotyczy' : OUTCOME_PL[screening.outcome],
      reason: screening?.reason ?? '',
      decision:
        need === undefined
          ? undefined
          : { ...signed('potrzeba'), answer: need.answer, reason: need.reason },
      answeredBy,
      questions: (screening?.questions ?? []).map((q) => ({
        text: q.question.text,
        state: QUESTION_STATE[q.state],
        basis: basisOf(q),
        fromFacts: q.fromFacts,
        hint: q.hint,
      })),
      criteria: (screening?.criteria ?? []).map((c) => ({
        source: SOURCE_NAMES[c.criterion.source],
        no: c.criterion.no,
        title: c.criterion.title,
        state: QUESTION_STATE[c.state],
        approximate: c.criterion.approximate === true,
      })),
    },
    facts: docFacts,
    fields: [...byCategory].map(([category, fields]) => ({
      category: dataCategoryLabel('pl', category),
      fields,
    })),
    answers: QUESTIONS.flatMap((q) => {
      const i = item(q.id);
      if (i === undefined) return [];
      return [
        {
          id: q.id,
          title: q.title,
          legal: q.legal,
          ask: q.ask,
          text: a?.answers[q.id]?.text,
          ...signed(q.id),
        },
      ];
    }),
    risks: status.risks.map((r): DocRisk => {
      const s = r.stored;
      const now = s === undefined ? undefined : valuesToday(s);
      const planned = s?.nowLikelihood !== undefined;
      return {
        id: r.id,
        title: r.title,
        harm: r.harm,
        suggested: s?.title === undefined,
        evidence: r.suggestion?.evidence ?? [],
        notApplicable: s?.notApplicable,
        before: levels(s?.likelihood, s?.severity),
        after: levels(s?.residualLikelihood, s?.residualSeverity),
        beforeShort: short(s?.likelihood, s?.severity),
        afterShort: short(s?.residualLikelihood, s?.residualSeverity),
        ...(planned
          ? {
              today: levels(s.nowLikelihood, s.nowSeverity),
              todayShort: short(s.nowLikelihood, s.nowSeverity),
            }
          : {}),
        measures: (s?.measures ?? []).map((m, i): DocMeasure => {
          const open = status.openMeasures.find((o) => o.risk === r.id && o.no === i + 1);
          const measure = {
            text: measureText(m),
            owner: open?.owner,
            due: open?.due,
            overdue: open?.overdue ?? false,
          };
          return { ...measure, line: measureLine(measure) };
        }),
        pointsHigh: now !== undefined && pointsToHighResidual(now.likelihood, now.severity),
        severe: now !== undefined && severeResidual(now.severity),
        by: r.item.by,
        on: r.item.on,
        state: r.item.state,
        why: r.item.why,
      };
    }),
    sharedMeasures: facts?.measures ?? [],
    dpoOpinion:
      a?.dpo === undefined
        ? undefined
        : {
            ...signed('iod'),
            none: a.dpo.none === true,
            text:
              a.dpo.none === true
                ? 'Nie wyznaczono inspektora ochrony danych.'
                : (a.dpo.opinion ?? ''),
          },
    dpoResponse:
      a?.dpo?.response === undefined
        ? undefined
        : {
            ...signed('stanowisko'),
            by: a.dpo.response.by,
            on: a.dpo.response.on,
            answer: RESPONSE_PL[a.dpo.response.answer],
            reason: a.dpo.response.reason,
          },
    dpoAlsoWrote: status.dpoAlsoWrote,
    dpoLead:
      status.dpoAlsoWrote.length === 0
        ? 'Inspektor doradzał (art. 39 ust. 1 lit. c RODO); nie oceniał ryzyka i nie podejmował decyzji.'
        : `Inspektor doradzał (art. 39 ust. 1 lit. c RODO), a rola, która wydała zalecenia, sama wpisała też: ${status.dpoAlsoWrote.join(', ')}. Decyzji nie podejmowała.`,
    removed: [
      ...(a?.removedRisks ?? []).map((r) => ({
        what: `Ryzyko „${r.title}” usunięto z analizy`,
        reason: r.reason,
        by: r.by,
        on: r.on,
        state: 'ok' as const,
        why: [],
      })),
      ...Object.entries(a?.removedTables ?? {}).map(([table, r]) => ({
        what: `Tabela ${table} nie należy już do tej czynności`,
        reason: r.reason,
        by: r.by,
        on: r.on,
        state: 'ok' as const,
        why: [],
      })),
    ],
    conditionalUntil: status.state === 'zakonczona' ? lastDue : undefined,
    priorConsultation:
      a?.priorConsultation === undefined
        ? undefined
        : {
            ...signed('konsultacje'),
            by: a.priorConsultation.by,
            on: a.priorConsultation.on,
            answer: a.priorConsultation.answer.replace('-', ' '),
            reason: a.priorConsultation.reason,
          },
    decision: a?.decision === undefined ? undefined : signed('decyzja'),
    movedFrom: a?.movedFrom,
  };
  return { ...doc, summaryLines: summaryLines(doc) };
}

export const SCALE_INTRO =
  'Skala ma cztery stopnie. Prawdopodobieństwo i wagę wybiera człowiek, osobno przed zastosowaniem środków i po nim. Program niczego nie mnoży i nie wylicza „poziomu ryzyka”: pokazuje obie wartości i to, kto je podał.';

export const HIGH_NOTE =
  'Dokument wyróżnia dwie rzeczy, żeby człowiek ich nie przeoczył przy pytaniu o art. 36 RODO: ryzyko, które dziś, ze środkami, które działają, ma prawdopodobieństwo i wagę co najmniej 3, oraz każde ryzyko o wadze 4, także gdy prawdopodobieństwo jest małe, bo skutku nie da się cofnąć. To umowa tego dokumentu, nie rozstrzygnięcie. Środek, który jeszcze nie działa, niczego dziś nie obniża: takie ryzyko ma osobno wartość na dziś i wartość po wdrożeniu.';

export const DISCLAIMER =
  'To projekt dokumentu dla człowieka. Fakty pochodzą z plików projektu i z heurystycznego rozpoznania nazw pól; oceny i decyzje wpisali ludzie w pliku stonekeep.dpia.yaml. Stonekeep nie ocenia, czy odpowiedzi są słuszne, i nie stwierdza zgodności z RODO.';

export const LEGAL_NOTES: readonly string[] = [
  'Rozporządzenie (UE) 2016/679 (RODO), art. 9, 22, 35, 36, 38 i 39, tekst polski z Dz. Urz. UE L 119 z 4.5.2016.',
  'Komunikat Prezesa UODO z 17 czerwca 2019 r. w sprawie wykazu rodzajów operacji przetwarzania wymagających oceny skutków (M.P. 2019 poz. 666).',
  'Wytyczne Grupy Roboczej Art. 29 dotyczące oceny skutków dla ochrony danych, WP 248 rev.01 z 4 października 2017 r., zatwierdzone przez EROD 25 maja 2018 r.',
];

const stamp = (s: Signed): string =>
  s.by === undefined ? '' : ` *(${s.by}, ${s.on ?? 'brak daty'})*`;
const STATE_MARK: Readonly<Record<ItemState, string>> = {
  ok: '',
  brak: ' **[BRAK ODPOWIEDZI]**',
  nieaktualne: ' **[DO PONOWNEGO PRZEJRZENIA]**',
  'do-potwierdzenia': ' **[DO POTWIERDZENIA]**',
};
const cell = (text: string): string => text.replace(/\|/g, '\\|').replace(/\s*\n\s*/g, ' ');
const bullets = (values: readonly string[], empty = 'brak'): string =>
  values.length === 0 ? `- ${empty}\n` : values.map((v) => `- ${v}\n`).join('');

function summaryLines(d: Omit<DpiaDocument, 'summaryLines'>): DocLine[] {
  const s = d.summary;
  const r = s.risks;
  const some = (values: readonly string[], none: string): string =>
    values.length > 0 ? values.join('; ') : none;
  const next = [...s.openMeasures].sort((x, y) => x.due.localeCompare(y.due))[0];
  return [
    { label: 'Jakie dane', value: some(s.data, 'rejestr i mapa danych nie wskazują żadnych') },
    { label: 'Czyje', value: some(s.subjects, 'nie wskazano w rejestrze') },
    { label: 'Kto je dostaje', value: some(s.recipients, 'rejestr nie wymienia odbiorców') },
    {
      label: 'Ryzyka dla osób',
      value:
        r.total === 0
          ? 'analizy ryzyka nie zaczęto'
          : `${r.total}: ocenione ${r.assessed}, nie występuje ${r.notApplicable}, bez oceny ${r.waiting}`,
    },
    {
      label: 'Dziś obie wartości co najmniej 3',
      value: r.assessed === 0 ? 'brak ocen' : some(s.high, 'żadne ryzyko'),
    },
    {
      label: 'Dziś waga 4 (skutek nieodwracalny)',
      value: r.assessed === 0 ? 'brak ocen' : some(s.severe, 'żadne ryzyko'),
    },
    {
      label: 'Środki w toku',
      value:
        s.openMeasures.length === 0
          ? 'żadne'
          : `${s.openMeasures.length}, jeszcze nie działają${next?.due !== undefined ? `; najbliższy termin ${next.due}` : ''}${s.openMeasures.some((m) => m.overdue) ? ', są po terminie' : ''}`,
    },
    {
      label: 'Co jest otwarte',
      value:
        s.open + s.outdated === 0
          ? 'nic'
          : `bez odpowiedzi ${s.open}, do ponownego przejrzenia ${s.outdated}`,
    },
    {
      label: 'Kto oceniał',
      value:
        s.assessors.length === 0
          ? 'nikt jeszcze nie odpowiadał'
          : `${s.assessors.join(', ')}${d.dpoOpinion !== undefined && !d.dpoOpinion.none ? `; doradzał inspektor ochrony danych (${d.dpoOpinion.by ?? ''})` : ''}${d.dpoAlsoWrote.length > 0 ? `. Uwaga: rola, która wydała zalecenia inspektora, sama wpisała też: ${d.dpoAlsoWrote.join(', ')} (art. 38 ust. 6 RODO)` : ''}`,
    },
    {
      label: 'Kto zdecydował i kiedy',
      value:
        (s.decided !== undefined && d.conditionalUntil !== undefined
          ? `${s.decided} (warunkowo, do ${d.conditionalUntil})`
          : s.decided) ??
        (d.state === 'niepotrzebna' && d.screening.decision?.by !== undefined
          ? `${d.screening.decision.by}, ${d.screening.decision.on ?? ''} (oceny nie przeprowadzamy)`
          : 'brak decyzji o zakończeniu'),
    },
    {
      label: 'Następny przegląd',
      value:
        s.reviewUntil === undefined
          ? 'nie ustawiono dnia (stonekeep dpia przeglad)'
          : `do ${s.reviewUntil}${s.reviewPassed ? ', termin minął' : ''}`,
    },
  ];
}

export const REMOVED_TITLE = 'Co usunięto z oceny';
const RESPONSE_PL = { tak: 'tak', czesciowo: 'częściowo', nie: 'nie' } as const;
export const ANNEX_TITLE = 'Załącznik: pytania i kryteria wstępnej oceny';
export const REVIEW_NOTE =
  'W razie potrzeby, a przynajmniej gdy zmienia się ryzyko, administrator sprawdza, czy przetwarzanie odbywa się zgodnie z oceną skutków (art. 35 ust. 11 RODO). Zmianę pól, odbiorców, celów i okresów pokazuje `stonekeep dpia sprawdz`. Tego, czy przetwarzanie odbiega od oceny, czy zmieniła się liczba osób, czy tych samych danych używa się inaczej i czy doszedł dostawca, program nie widzi: o to pyta człowieka przegląd.';

/** The document in Markdown. */
export function renderDpiaMarkdown(d: DpiaDocument): string {
  const out: string[] = [];
  const p = (...lines: string[]): void => void out.push(...lines, '');
  p(`# Ocena skutków dla ochrony danych: ${d.activity.name}`);
  p(
    `Czynność przetwarzania: \`${d.activity.id}\`. Administrator: ${d.controller}. Inspektor ochrony danych: ${d.dpo ?? 'nie wskazano w rejestrze'}. Stan na dzień ${d.asOf}.`,
  );
  p(`**${d.stateWord}.** ${d.stateLead}`);
  p(`> ${DISCLAIMER}`);
  if (d.movedFrom !== undefined)
    p(
      `Odpowiedzi przeniesiono z oceny czynności \`${d.movedFrom}\` po jej podziale. Każda wymaga sprawdzenia dla tej czynności.`,
    );

  p('## W skrócie');
  p(...d.summaryLines.map((l) => `- **${l.label}:** ${l.value}`));

  p('## Otwarte pytania');
  p(
    d.open.length === 0
      ? 'Żadne wymagane pytanie nie czeka na odpowiedź.'
      : `Bez odpowiedzi: ${d.open.length}.\n\n${bullets(d.open).trimEnd()}`,
  );
  if (d.outdated.length > 0) {
    p('## Do ponownego przejrzenia');
    for (const o of d.outdated) p(`- **${o.label}**\n${o.why.map((w) => `  - ${w}`).join('\n')}`);
  }
  if (d.notes.length > 0)
    p(`Zmiany, które nie podważają odpowiedzi:\n\n${bullets(d.notes).trimEnd()}`);

  if (d.risks.length > 0) {
    p('## Ryzyka w skrócie');
    p(
      'Prawdopodobieństwo / waga skutku dla osoby, każde w skali od 1 do 4, tak jak wybrał je człowiek. Gdy środek jeszcze nie działa, są dwie wartości: na dziś i po wdrożeniu. Skala i szczegóły są w punkcie 4.',
    );
    p(
      '| Ryzyko | Przed środkami | Po środkach | Środki | Kto ocenił |',
      '| --- | --- | --- | --- | --- |',
      ...d.risks.map(
        (r) =>
          `| ${cell(r.title)}${STATE_MARK[r.state]} | ${
            r.notApplicable !== undefined ? 'nie występuje' : (r.beforeShort ?? 'brak oceny')
          } | ${
            r.notApplicable !== undefined
              ? ''
              : `${
                  r.todayShort !== undefined
                    ? `dziś ${r.todayShort}; po wdrożeniu ${r.afterShort ?? ''}`
                    : (r.afterShort ?? 'brak oceny')
                }${r.pointsHigh ? ' **obie ≥ 3**' : r.severe ? ' **waga 4**' : ''}`
          } | ${cell(r.measures.map((m) => m.line).join('; '))} | ${
            r.by === undefined ? '' : `${cell(r.by)}, ${r.on ?? ''}`
          } |`,
      ),
    );
  }

  p('## 1. Czy ocena skutków jest potrzebna');
  p(
    `Wstępna ocena: **${d.screening.outcome}**${d.screening.reason ? ` (${d.screening.reason})` : ''}. To wskazanie, a nie rozstrzygnięcie prawne.`,
  );
  const met = d.screening.criteria.filter((c) => c.state === 'tak');
  if (d.screening.criteria.length > 0)
    p(
      met.length === 0
        ? 'Spełnione kryteria: żadne.'
        : `Spełnione kryteria:\n\n${met
            .map(
              (c) =>
                `- ${c.title} (${c.source}, ${c.no})${c.approximate ? '. Pytanie jest szersze niż kryterium: przeczytaj je w źródle' : ''}`,
            )
            .join('\n')}`,
    );
  p(
    d.screening.decision === undefined
      ? 'Decyzja człowieka: **brak**.'
      : `Decyzja człowieka, czy przeprowadzić ocenę: **${d.screening.decision.answer}**${stamp(d.screening.decision)}${STATE_MARK[d.screening.decision.state]}. Uzasadnienie: ${d.screening.decision.reason}`,
  );
  if (d.screening.questions.length > 0)
    p(`Wszystkie pytania i kryteria są na końcu dokumentu („${ANNEX_TITLE}”).`);

  p(`## 2. Opis przetwarzania (${formatArticle(art(35, 7, 'a'), 'pl')})`);
  p('### Fakty z projektu');
  p(
    '| Co | Wartość | Źródło |',
    '| --- | --- | --- |',
    ...d.facts.map(
      (f) =>
        `| ${f.label} | ${cell(f.values.length > 0 ? f.values.join('; ') : 'brak')} | ${f.source} |`,
    ),
  );
  if (d.fields.length > 0)
    p(
      'Pola według kategorii (plik i wiersz schematu):',
      '',
      ...d.fields.map((c) => `- ${c.category}: ${c.fields.map((f) => `\`${f}\``).join(', ')}`),
    );
  const answer = (id: string): void => {
    const a = d.answers.find((x) => x.id === id);
    if (a === undefined) return;
    p(`### ${a.title}${STATE_MARK[a.state]}`);
    p(`*${a.ask}* (${a.legal})`);
    p(a.text === undefined ? 'Brak odpowiedzi.' : `${a.text}${stamp(a)}`);
  };
  p('### Odpowiedzi ludzi');
  answer('opis');
  answer('skala');
  answer('interes');
  answer('tajemnica');
  answer('art22');
  answer('drogi');

  p(`## 3. Niezbędność i proporcjonalność (${formatArticle(art(35, 7, 'b'), 'pl')})`);
  answer('niezbednosc');
  answer('prawa');

  p(`## 4. Ryzyko naruszenia praw lub wolności osób (${formatArticle(art(35, 7, 'c'), 'pl')})`);
  p(SCALE_INTRO);
  p(
    '| Stopień | Prawdopodobieństwo | Waga skutku dla osoby |',
    '| --- | --- | --- |',
    ...([1, 2, 3, 4] as const).map((n) => `| ${n} | ${LIKELIHOOD_PL[n]} | ${SEVERITY_PL[n]} |`),
  );
  p(HIGH_NOTE);
  if (d.risks.length === 0) p('Analizy ryzyka jeszcze nie zaczęto.');
  const mark = (r: DocRisk): string =>
    r.pointsHigh
      ? '. **Obie wartości co najmniej 3** (patrz punkt 7)'
      : r.severe
        ? '. **Waga 4** (patrz punkt 7)'
        : '';
  for (const r of d.risks) {
    p(`### ${r.title}${STATE_MARK[r.state]}`);
    p(`Co może spotkać osobę: ${r.harm}`);
    p(
      r.suggested
        ? r.evidence.length > 0
          ? `Zaproponowane przez program na podstawie faktów:\n\n${bullets(r.evidence).trimEnd()}`
          : 'Zaproponowane przez program dla każdej oceny (nieuprawniony dostęp, niepożądana zmiana, utrata danych: WP 248 rev.01, załącznik 2).'
        : 'Dodane przez człowieka.',
    );
    if (r.notApplicable !== undefined)
      p(`Ocena człowieka: nie występuje. ${r.notApplicable}${stamp(r)}`);
    else if (r.before === undefined) p('Ocena człowieka: brak.');
    else
      p(
        `Ocena człowieka${stamp(r)}:`,
        '',
        `- przed zastosowaniem środków: ${r.before}`,
        `- środki: ${r.measures.length > 0 ? r.measures.map((m) => m.line).join('; ') : 'żadnych'}`,
        ...(r.today !== undefined
          ? [
              `- dziś, ze środkami, które już działają: ${r.today}${mark(r)}`,
              `- po wdrożeniu środków w toku: ${r.after ?? 'brak oceny'}`,
            ]
          : [`- po zastosowaniu środków: ${r.after ?? 'brak oceny'}${mark(r)}`]),
      );
  }

  if (d.removed.length > 0)
    p(
      `### ${REMOVED_TITLE}`,
      '',
      ...d.removed.map((r) => `- ${r.what}. Powód: ${r.reason}${stamp(r)}`),
    );

  p(`## 5. Środki planowane w celu zaradzenia ryzyku (${formatArticle(art(35, 7, 'd'), 'pl')})`);
  p(
    'Środki przypisane do ryzyk są w punkcie 4. Środki wspólne z rejestru czynności (fakt, stonekeep.ropa.yaml):',
  );
  p(bullets(d.sharedMeasures, 'rejestr nie opisuje środków').trimEnd());
  if (d.summary.openMeasures.length > 0)
    p(
      'Środki w toku: jeszcze nie działają. Ryzyka, których dotyczą, mają osobno wartość na dziś i wartość po wdrożeniu.',
      '',
      '| Środek | Ryzyko | Termin | Odpowiada |',
      '| --- | --- | --- | --- |',
      ...d.summary.openMeasures.map(
        (m) =>
          `| ${cell(m.text)} | ${cell(m.riskTitle)} | ${m.due}${m.overdue ? ' **minął**' : ''} | ${cell(m.owner)} |`,
      ),
    );

  p('## 6. Kto brał udział');
  p(
    d.summary.assessors.length === 0
      ? 'Nikt jeszcze nie odpowiadał na pytania tej oceny.'
      : `Ocenę przeprowadza administrator (art. 35 ust. 1 RODO). Na pytania odpowiadały i ryzyka oceniały role: ${d.summary.assessors.join(', ')}. Kto wpisał którą odpowiedź, stoi przy niej.`,
  );
  p(
    `### Inspektor ochrony danych (${formatArticle(art(35, 2), 'pl')})${d.dpoOpinion === undefined ? STATE_MARK.brak : STATE_MARK[d.dpoOpinion.state]}`,
  );
  p(
    d.dpoOpinion === undefined
      ? 'Brak zapisu konsultacji.'
      : d.dpoOpinion.none
        ? `${d.dpoOpinion.text}${stamp(d.dpoOpinion)}`
        : `${d.dpoLead} Zalecenia: ${d.dpoOpinion.text}${stamp(d.dpoOpinion)}`,
  );
  if (d.dpoAlsoWrote.length > 0)
    p(
      `**Uwaga:** rola, która wydała zalecenia inspektora, sama wpisała też: ${d.dpoAlsoWrote.join(', ')}. Inspektor nie powinien opiniować własnej pracy (art. 38 ust. 6 RODO: konflikt interesów); te części powinna wpisać albo potwierdzić osoba działająca za administratora.`,
    );
  if (d.dpoOpinion !== undefined && !d.dpoOpinion.none)
    p(
      d.dpoResponse === undefined
        ? `Czy administrator przyjmuje zalecenia: **brak odpowiedzi**.${STATE_MARK.brak}`
        : `Czy administrator przyjmuje zalecenia: **${d.dpoResponse.answer}**${stamp(d.dpoResponse)}${STATE_MARK[d.dpoResponse.state]}.${
            d.dpoResponse.reason !== undefined ? ` Uzasadnienie: ${d.dpoResponse.reason}` : ''
          }`,
    );
  answer('opinie-osob');

  p(`## 7. Uprzednie konsultacje z organem nadzorczym (${formatArticle(art(36, 1), 'pl')})`);
  const pc = d.priorConsultation;
  p(
    pc === undefined
      ? `Czy po zastosowaniu środków pozostaje wysokie ryzyko: **brak odpowiedzi**.`
      : `Czy po zastosowaniu środków pozostaje wysokie ryzyko: **${pc.answer}**${stamp(pc)}${STATE_MARK[pc.state]}. ${pc.reason}`,
  );
  const high = d.risks.filter((r) => r.pointsHigh);
  const severe = d.risks.filter((r) => r.severe && !r.pointsHigh);
  if (high.length + severe.length > 0)
    p(
      'Oceny ryzyka z punktu 4, które człowiek ma przed oczami przy tym pytaniu (stan na dziś; to zestawienie, nie rozstrzygnięcie):',
      '',
      ...high.map((r) => `- obie wartości co najmniej 3: ${r.title}`),
      ...severe.map(
        (r) => `- waga 4, skutek nieodwracalny, także przy małym prawdopodobieństwie: ${r.title}`,
      ),
    );
  if (pc?.answer === 'tak')
    p(
      '**Przed rozpoczęciem przetwarzania administrator konsultuje się z Prezesem UODO** (art. 36 ust. 1 RODO). Organ ma na pisemne zalecenie do ośmiu tygodni od wpłynięcia wniosku i może ten termin przedłużyć o sześć tygodni (art. 36 ust. 2).',
    );

  p('## 8. Decyzja i następny przegląd');
  p(
    d.state === 'zakonczona' && d.decision !== undefined
      ? d.conditionalUntil !== undefined
        ? `Ocena zakończona warunkowo${stamp(d.decision)}: środki w toku z punktu 5 mają zacząć działać do ${d.conditionalUntil}. Do tego dnia obowiązują wartości ryzyka „na dziś”. Po terminie \`stonekeep dpia sprawdz\` zgłosi każdy środek, którego nikt nie oznaczył jako działający.`
        : `Ocena zakończona${stamp(d.decision)}.`
      : d.decision !== undefined
        ? `Decyzję o zakończeniu zapisano${stamp(d.decision)}, ale od tego czasu ocena się zmieniła albo projekt się zmienił. **Decyzja wymaga potwierdzenia.**`
        : 'Brak decyzji. Ocena nie jest zakończona.',
  );
  p(
    d.summary.reviewUntil === undefined
      ? 'Dnia następnego przeglądu nie ustawiono.'
      : `Następny przegląd: do ${d.summary.reviewUntil}${d.summary.reviewPassed ? '. **Termin minął.**' : '.'}`,
  );
  p(REVIEW_NOTE);

  if (d.screening.questions.length > 0) {
    p(`## ${ANNEX_TITLE}`);
    if (d.screening.answeredBy !== undefined)
      p(
        `Wszystkie odpowiedzi ludzi w tej tabeli: ${d.screening.answeredBy.by}, ${d.screening.answeredBy.on}. Odpowiedź z projektu ma źródło w swoim wierszu.`,
      );
    p(
      '| Pytanie | Odpowiedź | Źródło albo uwaga |',
      '| --- | --- | --- |',
      ...d.screening.questions.map(
        (q) =>
          `| ${cell(q.text)} | ${q.state} | ${cell(q.basis)}${q.hint !== undefined ? `${q.basis ? '. ' : ''}Wskazówka: ${cell(q.hint)}` : ''} |`,
      ),
    );
    p(
      '| Kryterium | Źródło | Spełnione |',
      '| --- | --- | --- |',
      ...d.screening.criteria.map(
        (c) =>
          `| ${cell(c.title)}${c.approximate ? ' (pytanie jest szersze niż kryterium: przeczytaj je w źródle)' : ''} | ${c.source}, ${c.no} | ${c.state} |`,
      ),
    );
  }

  p('## Źródła');
  p(bullets(LEGAL_NOTES).trimEnd());
  return `${out.join('\n').trimEnd()}\n`;
}

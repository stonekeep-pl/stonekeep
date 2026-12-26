/**
 * The state of the assessment of each processing activity: what is answered, what is missing, and which
 * answer is older than the facts of the project. An answer is compared with the facts it was given on,
 * and only with the part of them it depends on: a new recipient does not make the answer about necessity
 * older, a new column does not touch the risk of a transfer.
 *
 * Nothing here judges an answer. The program knows that somebody answered, on which facts, and whether
 * those facts are still the facts.
 */
import { createHash } from 'node:crypto';
import { StonekeepError } from '../errors.js';
import { UNSAFE_TEXT } from '../policy.js';
import { dataCategoryLabel } from '../ropa-render.js';
import { compareStrings } from '../text.js';
import { screen, type ScreeningResult } from './criteria.js';
import {
  describeChange,
  diffFacts,
  snapshotOf,
  touches,
  type ActivityFacts,
  type FactChange,
  type Need,
  type ProjectFacts,
  type SnapshotContent,
} from './facts.js';
import {
  measurePlanned,
  measureText,
  omit,
  type Assessment,
  type DpiaFile,
  type ReviewTopic,
  type StoredRisk,
} from './file.js';
import {
  OWN_RISK_NEED,
  riskRule,
  suggestRisks,
  type RiskSuggestion,
  type Screened,
} from './risks.js';

export interface Question {
  id: string;
  title: string;
  ask: string;
  /** The provision that wants it. */
  legal: string;
  need: Need;
  /** Asked only when this holds. */
  when?: (facts: ActivityFacts, screened: Screened) => boolean;
}

/** The report of the code is missing or says itself that it left places out. */
export const pathsIncomplete = (facts: ActivityFacts): boolean =>
  !facts.pathsKnown || facts.pathGaps.length > 0;

export const QUESTIONS: readonly Question[] = [
  {
    id: 'opis',
    title: 'Opis przetwarzania',
    ask: 'Opisz własnymi słowami, jak przebiega przetwarzanie: skąd dane przychodzą, co się z nimi dzieje, kto ma do nich dostęp i kiedy są usuwane.',
    legal: 'art. 35 ust. 7 lit. a RODO',
    need: {
      fields: 'categories',
      tables: true,
      parts: ['purposes', 'legalBasis', 'subjects', 'recipient', 'transfer'],
    },
  },
  {
    id: 'skala',
    title: 'Skala i kontekst',
    ask: 'Ilu osób dotyczy przetwarzanie, kim one są wobec administratora, jak długo trwa przetwarzanie i na jakim obszarze?',
    legal: 'art. 35 ust. 1 i motyw 90 RODO (charakter, zakres, kontekst)',
    need: { fields: 'categories', tables: true, parts: ['subjects'] },
  },
  {
    id: 'interes',
    title: 'Prawnie uzasadniony interes administratora',
    ask: 'Jaki prawnie uzasadniony interes realizuje administrator i dlaczego nie przeważają nad nim interesy osób?',
    legal: 'art. 35 ust. 7 lit. a RODO',
    need: { parts: ['legalBasis', 'purposes'] },
    when: (facts) => facts.legalBasis.includes('legitimate_interests'),
  },
  {
    id: 'tajemnica',
    title: 'Tajemnica zawodowa (art. 9 ust. 3 RODO)',
    ask: 'Rejestr podaje przesłankę z art. 9 ust. 2 lit. h. Kto przetwarza te dane albo na czyją odpowiedzialność i z jakiego przepisu wynika jego obowiązek zachowania tajemnicy?',
    legal: 'art. 9 ust. 2 lit. h i ust. 3 RODO',
    need: { fields: ['health', 'special_category'], parts: ['specialConditions', 'recipient'] },
    when: (facts) => facts.specialConditions.includes('health_care'),
  },
  {
    id: 'art22',
    title: 'Decyzje zautomatyzowane (art. 22 RODO)',
    ask: 'Który wyjątek z art. 22 ust. 2 RODO pozwala na decyzję bez udziału człowieka: umowa (lit. a), przepis prawa (lit. b) czy wyraźna zgoda (lit. c)? Prawnie uzasadniony interes takim wyjątkiem nie jest. Jak osoba może uzyskać interwencję człowieka, przedstawić swoje stanowisko i zakwestionować decyzję (art. 22 ust. 3)?',
    legal: 'art. 22 ust. 1 do 4 RODO',
    need: { fields: 'categories', parts: ['legalBasis', 'purposes'] },
    when: (_facts, screened) => Object.hasOwn(screened.yes, 'decyzje-automatyczne'),
  },
  {
    id: 'drogi',
    title: 'Drogi danych w kodzie, których program nie sprawdził',
    ask: 'Program nie ma pełnego raportu dróg danych w kodzie. Dokąd kod wysyła te dane poza bazę (logi, e-mail, usługi zewnętrzne, AI) i skąd to wiadomo: kto to sprawdził i jak?',
    legal: 'art. 35 ust. 7 lit. a RODO',
    need: { fields: 'categories', tables: true, parts: ['path', 'pathGaps', 'recipient'] },
    when: (facts) => pathsIncomplete(facts),
  },
  {
    id: 'niezbednosc',
    title: 'Niezbędność i proporcjonalność',
    ask: 'Czy każda z tych danych jest potrzebna do celu? Czego nie dałoby się osiągnąć mniejszą ilością danych, krótszym przechowywaniem albo bez przekazywania ich dalej?',
    legal: 'art. 35 ust. 7 lit. b RODO',
    need: { fields: 'all', parts: ['purposes', 'retention', 'extraCategories'] },
  },
  {
    id: 'prawa',
    title: 'Prawa osób',
    ask: 'Jak osoby dowiadują się o przetwarzaniu i jak realizujecie ich prawa: dostęp, sprostowanie, usunięcie, sprzeciw?',
    legal:
      'art. 35 ust. 7 lit. b RODO; WP 248 rev.01, załącznik 2: środki służące prawom osób; art. 12 do 22 RODO',
    need: { tables: true, parts: ['recipient', 'legalBasis'] },
  },
  {
    id: 'opinie-osob',
    title: 'Opinie osób, których dane dotyczą',
    ask: 'Czy zasięgnięto opinii osób, których dane dotyczą, albo ich przedstawicieli? Jeśli nie, dlaczego nie było to stosowne?',
    legal: 'art. 35 ust. 9 RODO',
    need: { parts: ['subjects', 'purposes'] },
  },
];

export type ItemState = 'ok' | 'brak' | 'nieaktualne' | 'do-potwierdzenia';
export type ItemGroup =
  'rejestr' | 'wstepna' | 'opis' | 'ryzyko' | 'udzial' | 'decyzja' | 'srodek' | 'przeglad';

/**
 * What a review asks a person, because no file of the project shows it. A "yes" sends the named answers
 * back for another look; where the assessment was never started it is the decision not to carry one out.
 */
export const REVIEW_QUESTIONS: readonly {
  id: ReviewTopic;
  ask: string;
  said: string;
  keys: readonly string[];
}[] = [
  {
    id: 'skala',
    ask: 'Czy od ostatniego przeglądu zmieniła się liczba osób albo zakres danych, których dotyczy przetwarzanie?',
    said: 'zmieniła się liczba osób albo zakres danych; sprawdź też odpowiedź „duza-skala” we wstępnej ocenie',
    keys: ['skala'],
  },
  {
    id: 'uzycie',
    ask: 'Czy tych samych danych używacie w nowy sposób albo do nowego celu?',
    said: 'tych samych danych używa się w nowy sposób albo do nowego celu; dopisz cel do rejestru czynności',
    keys: ['opis', 'niezbednosc'],
  },
  {
    id: 'dostawca',
    ask: 'Czy doszedł nowy dostawca albo odbiorca danych, którego nie ma w rejestrze czynności?',
    said: 'doszedł dostawca albo odbiorca, którego nie ma w rejestrze; dopisz go do stonekeep.ropa.yaml',
    keys: ['opis', 'prawa'],
  },
  {
    id: 'odstepstwo',
    ask: 'Czy przetwarzanie odbiega od tego, co opisuje ocena (np. środek nie działa, dane trafiają gdzie indziej, są przechowywane dłużej)?',
    said: 'przetwarzanie odbiega od tego, co opisuje ocena (art. 35 ust. 11 RODO)',
    keys: ['opis', 'niezbednosc'],
  },
];

/** A planned measure: not in place yet. */
export interface OpenMeasure {
  risk: string;
  riskTitle: string;
  /** Its number in the list of the risk, from 1. */
  no: number;
  text: string;
  owner: string;
  due: string;
  overdue: boolean;
}

export interface StatusItem {
  /** What `stonekeep dpia potwierdz` takes: `opis`, `ryzyko:zdrowie`, `iod`. */
  key: string;
  group: ItemGroup;
  label: string;
  state: ItemState;
  /** For `nieaktualne` and `do-potwierdzenia`: the changes. For `brak`: what to do. */
  why: string[];
  by?: string | undefined;
  on?: string | undefined;
}

export type AssessmentState =
  /** No decision of a person yet whether an assessment is carried out. */
  | 'przed-decyzja'
  /** A person decided that none is needed, and the criteria are as they were. */
  | 'niepotrzebna'
  | 'robocza'
  /** An answer is older than the facts. */
  | 'do-przejrzenia'
  | 'zakonczona'
  /** The activity is no longer in the record. */
  | 'bez-czynnosci';

export interface RiskStatus {
  id: string;
  suggestion: RiskSuggestion | undefined;
  stored: StoredRisk | undefined;
  title: string;
  harm: string;
  item: StatusItem;
}

export interface ActivityStatus {
  id: string;
  name: string;
  state: AssessmentState;
  facts: ActivityFacts | undefined;
  assessment: Assessment | undefined;
  screening: ScreeningResult | undefined;
  items: StatusItem[];
  risks: RiskStatus[];
  /** Changes that make no answer older but that the reader should know: a renamed table. */
  notes: string[];
  /** Measures that carry a deadline and an owner: planned, not in place yet. */
  openMeasures: OpenMeasure[];
  /** Tables with personal data that no activity names and no foreign key joins to an assessed one. */
  outside: string[];
  /** Roles that wrote answers or assessed risks, oldest first. */
  assessors: string[];
  /** The role that gave the advice of the officer also wrote these parts. */
  dpoAlsoWrote: string[];
  /** The day of the next review a person set, when one is set. */
  reviewUntil: string | undefined;
  /** For an activity that left the record: where its fields are today. */
  movedTo: { activity: string; fields: number }[];
  fieldsNowhere: number;
}

const hash12 = (value: unknown): string =>
  createHash('sha256').update(JSON.stringify(value)).digest('hex').slice(0, 12);

const sortedEntries = <T>(record: Readonly<Record<string, T>>): [string, T][] =>
  Object.entries(record).sort(([a], [b]) => compareStrings(a, b));

/**
 * Fingerprints. Each entry of a person that rests on other entries carries the fingerprint of what it
 * was given on and of itself: the role, the day and the words. A change by hand of any of them shows up
 * as "to confirm again". A fingerprint is no signature: whoever edits the file can compute it anew. Who
 * wrote an entry and when is proven by the history of the repository and by nothing in this file.
 */
const stateless = (r: StoredRisk): unknown => {
  return { ...omit(r, 'nowLikelihood', 'nowSeverity'), measures: r.measures.map(measureText) };
};
/** What the advice of the officer is about: the answers and the risks, without who carries a measure out. */
export const coversContent = (a: Assessment): string =>
  hash12([
    sortedEntries(a.answers),
    sortedEntries(a.risks).map(([id, r]) => [id, stateless(r)]),
    a.otherRisks ?? null,
  ]);
/** The same with the state of every measure: in place, or planned by whom and until when. */
export const coversState = (a: Assessment): string =>
  hash12([sortedEntries(a.answers), sortedEntries(a.risks), a.otherRisks ?? null]);

type Stamp = { by: string; on: string };
export const sealNeed = (d: {
  answer: string;
  reason: string;
  by: string;
  on: string;
  indicated: readonly string[];
}): string => hash12(['need', d.answer, d.reason, d.by, d.on, [...d.indicated].sort()]);
export const sealDpo = (
  a: Assessment,
  d: Stamp & { opinion?: string | undefined; none?: true | undefined },
): string => hash12(['dpo', coversContent(a), d.opinion ?? null, d.none ?? null, d.by, d.on]);
export const sealResponse = (
  dpo: Stamp & { opinion?: string | undefined },
  r: Stamp & { answer: string; reason?: string | undefined },
): string =>
  hash12(['response', dpo.opinion ?? null, dpo.by, dpo.on, r.answer, r.reason ?? null, r.by, r.on]);
export const sealConsultation = (
  a: Assessment,
  d: Stamp & { answer: string; reason: string },
): string => hash12(['art36', coversState(a), d.answer, d.reason, d.by, d.on]);
export const sealDecision = (a: Assessment, d: Stamp): string =>
  hash12(['decision', coversState(a), a.dpo ?? null, a.priorConsultation ?? null, d.by, d.on]);

/**
 * A role that says "data protection officer". The officer advises on the assessment and monitors it
 * (Art. 39(1)(c)); the controller carries it out and decides (Art. 35(1) and (2)), and the other duties
 * of the officer must not lead to a conflict of interests (Art. 38(6)).
 */
const DPO_ROLE = /^(iod|dpo|abi)$|\binspektor(ka|a|em|ką)?\s+ochrony\s+danych\b|\biod\b/i;
const sameRole = (a: string, b: string): boolean =>
  a.trim().toLowerCase() === b.trim().toLowerCase();
/** The role of the officer in this assessment: the one that gave the advice, or any that is named so. */
export const actsAsDpo = (a: Assessment, role: string): boolean =>
  DPO_ROLE.test(role.trim()) || (a.dpo?.opinion !== undefined && sameRole(a.dpo.by, role));
export const DPO_DECIDES =
  'inspektor ochrony danych doradza i monitoruje (art. 39 ust. 1 lit. c RODO), a ocenę przeprowadza i decyzje podejmuje administrator (art. 35 ust. 1 i 2); zadania inspektora nie mogą powodować konfliktu interesów (art. 38 ust. 6)';

/** Today's values of a risk: with the measures that work. */
export const valuesToday = (
  r: StoredRisk,
): { likelihood: 1 | 2 | 3 | 4; severity: 1 | 2 | 3 | 4 } | undefined => {
  const likelihood = r.nowLikelihood ?? r.residualLikelihood;
  const severity = r.nowSeverity ?? r.residualSeverity;
  return likelihood === undefined || severity === undefined ? undefined : { likelihood, severity };
};

/** The questions of the pre-check answered "yes", each with where the answer comes from. */
export function screenedOf(screening: ScreeningResult, assessment: Assessment): Screened {
  return {
    yes: Object.fromEntries(
      screening.questions
        .filter((q) => q.state === 'tak')
        .map((q) => {
          const given = assessment.screening.answers[q.question.id];
          return [
            q.question.id,
            q.fromFacts || given === undefined ? 'z projektu' : `${given.by}, ${given.on}`,
          ];
        }),
    ),
  };
}

const ISSUE_PL: Readonly<Record<string, (subject: string) => string>> = {
  todo: (s) => `w rejestrze czynności zostało TODO: ${s}`,
  'unknown-entity': (s) => `rejestr wymienia tabelę ${s}, której nie ma w mapie danych`,
  'unknown-field': (s) => `rejestr wymienia pole ${s}, którego nie ma w mapie danych`,
  'no-personal-data': () => 'rejestr nie wymienia dla tej czynności żadnych danych osobowych',
  'missing-special-category-condition': () =>
    'są dane szczególnych kategorii, a rejestr nie podaje przesłanki z art. 9 ust. 2 RODO',
  'transfer-without-safeguard': (s) =>
    `przekazanie do ${s} na podstawie art. 49 ust. 1 akapit drugi RODO nie ma w rejestrze dokumentacji zabezpieczeń (art. 30 ust. 1 lit. e)`,
  'no-security-measures': () => 'rejestr nie opisuje środków bezpieczeństwa (art. 32 RODO)',
  'incomplete-map': () =>
    'mapa danych pochodzi z niepełnego skanu: pól może brakować. Uruchom `stonekeep scan`',
};

interface Compared {
  changes: FactChange[];
  lost: boolean;
}

function statusOf(
  facts: ActivityFacts,
  assessment: Assessment,
  project: ProjectFacts,
  holders: (field: string) => string[],
  today: string | undefined,
  inFile: boolean,
): Omit<ActivityStatus, 'id' | 'name' | 'facts' | 'assessment'> {
  const review = assessment.review;
  /** What a person reported in the last review about this answer. */
  const reported = (key: string): string[] =>
    review?.open.includes(key) === true
      ? REVIEW_QUESTIONS.filter(
          (q) => review.changes[q.id] === 'tak' && (q.keys.includes(key) || key === 'potrzeba'),
        ).map((q) => `w przeglądzie z ${review.on} (${review.by}): ${q.said}`)
      : [];
  const now = snapshotOf(facts);
  const compared = new Map<number, Compared>();
  const against = (ref: number): Compared => {
    let found = compared.get(ref);
    if (found === undefined) {
      const snapshot = assessment.facts.find((f) => f.id === ref);
      found =
        snapshot === undefined
          ? { changes: [], lost: true }
          : {
              changes: diffFacts(snapshot, now, {
                renamed: project.renamed,
                holders,
                self: facts.id,
              }),
              lost: false,
            };
      compared.set(ref, found);
    }
    return found;
  };
  const notes = new Set<string>();
  const older = (ref: number, need: Need): string[] => {
    const { changes, lost } = against(ref);
    if (lost) return ['w pliku nie ma stanu faktów, na którym oparto tę odpowiedź'];
    for (const c of changes)
      if (c.topic === 'rename' || c.topic === 'paths-unknown') notes.add(describeChange(c));
    return changes.filter((c) => touches(c, need)).map(describeChange);
  };

  const items: StatusItem[] = [];
  for (const issue of facts.issues)
    items.push({
      key: `rejestr:${issue.code}${issue.subject !== undefined ? `:${issue.subject}` : ''}`,
      group: 'rejestr',
      label: (ISSUE_PL[issue.code] ?? (() => issue.message))(issue.subject ?? ''),
      state: 'brak',
      why: ['uzupełnij stonekeep.ropa.yaml albo mapę danych; tego faktu program nie zgaduje'],
    });

  const screening = screen(facts, assessment.screening.answers);
  const screened = screenedOf(screening, assessment);
  const dpoDecides = (by: string | undefined): string[] =>
    by !== undefined && actsAsDpo(assessment, by)
      ? [`wpisała to rola „${by}”: ${DPO_DECIDES}. Zapisz to w roli administratora`]
      : [];
  const need = assessment.screening.decision;
  if (need === undefined)
    items.push({
      key: 'potrzeba',
      group: 'wstepna',
      label: 'Decyzja, czy przeprowadzić ocenę skutków',
      state: 'brak',
      why: [
        `wstępna ocena: ${screening.reason}. Decyduje człowiek: stonekeep dpia potrzeba ${facts.id} tak|nie --role <rola> --reason "…"`,
      ],
    });
  else {
    const came = screening.indicated.filter((c) => !need.indicated.includes(c));
    const went = need.indicated.filter((c) => !screening.indicated.includes(c));
    const edited =
      need.covers !== undefined && need.covers !== sealNeed(need)
        ? [
            'wpis zmieniono w pliku po zapisaniu (odcisk się nie zgadza); zapisz decyzję jeszcze raz',
          ]
        : [];
    const whyNeed = [...edited, ...dpoDecides(need.by)];
    items.push({
      key: 'potrzeba',
      group: 'wstepna',
      label: `Decyzja, czy przeprowadzić ocenę skutków: ${need.answer}`,
      state:
        came.length + went.length + reported('potrzeba').length + whyNeed.length > 0
          ? 'nieaktualne'
          : 'ok',
      why: [
        ...whyNeed,
        ...(came.length > 0
          ? [`od dnia decyzji doszły spełnione kryteria: ${came.join(', ')}`]
          : []),
        ...(went.length > 0 ? [`od dnia decyzji odpadły kryteria: ${went.join(', ')}`] : []),
        ...reported('potrzeba'),
      ],
      by: need.by,
      on: need.on,
    });
  }

  const risks: RiskStatus[] = [];
  const started =
    need?.answer === 'tak' ||
    Object.keys(assessment.answers).length + Object.keys(assessment.risks).length > 0;
  if (started) {
    for (const q of QUESTIONS) {
      const stored = Object.hasOwn(assessment.answers, q.id) ? assessment.answers[q.id] : undefined;
      if (q.when !== undefined && !q.when(facts, screened) && stored === undefined) continue;
      if (stored === undefined) {
        items.push({ key: q.id, group: 'opis', label: q.title, state: 'brak', why: [q.ask] });
        continue;
      }
      const why = [...older(stored.facts, q.need), ...reported(q.id)];
      items.push({
        key: q.id,
        group: 'opis',
        label: q.title,
        state: why.length > 0 ? 'nieaktualne' : 'ok',
        why,
        by: stored.by,
        on: stored.on,
      });
    }

    const suggested = suggestRisks(facts, screened);
    const ids = [
      ...suggested.map((s) => s.id),
      ...Object.keys(assessment.risks).filter((id) => !suggested.some((s) => s.id === id)),
    ];
    for (const id of ids) {
      const suggestion = suggested.find((s) => s.id === id);
      const stored = Object.hasOwn(assessment.risks, id) ? assessment.risks[id] : undefined;
      const rule = suggestion ?? riskRule(id);
      const title = stored?.title ?? rule?.title ?? id;
      const harm = stored?.harm ?? rule?.harm ?? '';
      let item: StatusItem;
      if (stored === undefined)
        item = {
          key: `ryzyko:${id}`,
          group: 'ryzyko',
          label: title,
          state: 'brak',
          why: [
            ...(suggestion?.evidence ?? []),
            'oceń prawdopodobieństwo i wagę albo zapisz, dlaczego ryzyko tu nie występuje',
          ],
        };
      else {
        const why = older(stored.facts, rule?.need ?? OWN_RISK_NEED);
        const whole =
          stored.notApplicable !== undefined ||
          (stored.likelihood !== undefined &&
            stored.severity !== undefined &&
            stored.residualLikelihood !== undefined &&
            stored.residualSeverity !== undefined);
        // "it does not occur here" was said of these facts: of other facts it has to be said anew
        if (stored.notApplicable !== undefined && why.length > 0)
          why.push(
            'odpowiedź „nie występuje” dotyczyła poprzedniego stanu: tej nie można potwierdzić, trzeba odpowiedzieć na nowo',
          );
        item = {
          key: `ryzyko:${id}`,
          group: 'ryzyko',
          label: title,
          state: why.length > 0 ? 'nieaktualne' : whole ? 'ok' : 'brak',
          why: why.length > 0 || whole ? why : ['brakuje oceny po zastosowaniu środków'],
          by: stored.by,
          on: stored.on,
        };
      }
      items.push(item);
      risks.push({ id, suggestion, stored, title, harm, item });
    }

    {
      const other = assessment.otherRisks;
      const why = other === undefined ? [] : older(other.facts, OWN_RISK_NEED);
      items.push({
        key: 'inne-ryzyka',
        group: 'ryzyko',
        label: 'Czy są inne ryzyka dla osób, których program nie zaproponował',
        state: other === undefined ? 'brak' : why.length > 0 ? 'nieaktualne' : 'ok',
        why:
          other === undefined
            ? [
                `dodaj własne ryzyko (stonekeep dpia ryzyko ${facts.id} --dodaj "…") albo zapisz, że innych nie ma: stonekeep dpia ryzyko ${facts.id} --innych-nie-ma --role <rola>`,
              ]
            : why,
        by: other?.by,
        on: other?.on,
      });
    }

    const base = items.filter((i) => i.group === 'opis' || i.group === 'ryzyko');
    const unsettled = base.filter((i) => i.state !== 'ok').map((i) => i.label);
    const dependent = (
      key: string,
      group: ItemGroup,
      label: string,
      stored: { by: string; on: string; covers: string } | undefined,
      covers: string,
      extra: string[],
      missing: string,
      decides = true,
    ): void => {
      if (stored === undefined) {
        items.push({ key, group, label, state: 'brak', why: [missing] });
        return;
      }
      const why = [
        ...(unsettled.length + extra.length > 0
          ? [`zależy od części, które nie są gotowe: ${[...unsettled, ...extra].join('; ')}`]
          : []),
        ...(stored.covers !== covers
          ? [
              'od tego dnia zmieniły się odpowiedzi, oceny ryzyka albo stan środków, których to dotyczy, albo sam wpis zmieniono w pliku',
            ]
          : []),
        ...(decides ? dpoDecides(stored.by) : []),
      ];
      items.push({
        key,
        group,
        label,
        state: why.length > 0 ? 'do-potwierdzenia' : 'ok',
        why,
        by: stored.by,
        on: stored.on,
      });
    };
    dependent(
      'iod',
      'udzial',
      'Konsultacja z inspektorem ochrony danych (art. 35 ust. 2 RODO)',
      assessment.dpo,
      assessment.dpo === undefined ? '' : sealDpo(assessment, assessment.dpo),
      [],
      project.dpo !== undefined && !project.dpo.name.trim().startsWith('TODO')
        ? `rejestr wymienia inspektora: zapisz jego zalecenia, stonekeep dpia iod ${facts.id} "…" --role IOD`
        : `zapisz zalecenia inspektora albo to, że go nie wyznaczono: stonekeep dpia iod ${facts.id} --brak-iod --role <rola>`,
      false,
    );
    if (assessment.dpo?.opinion !== undefined)
      dependent(
        'stanowisko',
        'udzial',
        'Czy administrator przyjmuje zalecenia inspektora',
        assessment.dpo.response,
        assessment.dpo.response === undefined
          ? ''
          : sealResponse(assessment.dpo, assessment.dpo.response),
        // an answer to advice that itself waits for the officer answers nothing yet
        items.some((i) => i.key === 'iod' && i.state !== 'ok')
          ? ['zalecenia inspektora czekają na potwierdzenie']
          : [],
        `odpowiada administrator, nie inspektor: stonekeep dpia stanowisko ${facts.id} tak|nie --role <rola> [--reason "dlaczego nie"]`,
      );
    dependent(
      'konsultacje',
      'udzial',
      'Czy po zastosowaniu środków pozostaje wysokie ryzyko (art. 36 ust. 1 RODO)',
      assessment.priorConsultation?.answer === 'nie-ustalono'
        ? undefined
        : assessment.priorConsultation,
      assessment.priorConsultation === undefined
        ? ''
        : sealConsultation(assessment, assessment.priorConsultation),
      [],
      assessment.priorConsultation?.answer === 'nie-ustalono'
        ? 'odpowiedź „nie ustalono” zostawia pytanie otwarte'
        : `odpowiada człowiek: stonekeep dpia konsultacje ${facts.id} tak|nie --role <rola> --reason "…"`,
    );
    const before = items
      .filter((i) => i.group !== 'decyzja' && i.state !== 'ok')
      .filter((i) => i.group !== 'opis' && i.group !== 'ryzyko')
      .map((i) => i.label);
    dependent(
      'decyzja',
      'decyzja',
      'Decyzja administratora o zakończeniu oceny',
      assessment.decision,
      assessment.decision === undefined ? '' : sealDecision(assessment, assessment.decision),
      before,
      `gdy wszystko wyżej jest gotowe: stonekeep dpia zakoncz ${facts.id} --role <rola>`,
    );
  }

  const openMeasures: OpenMeasure[] = risks.flatMap((r) =>
    (r.stored?.measures ?? []).flatMap((m, i): OpenMeasure[] =>
      !measurePlanned(m)
        ? []
        : [
            {
              risk: r.id,
              riskTitle: r.title,
              no: i + 1,
              text: m.text,
              owner: m.owner,
              due: m.due,
              overdue: today !== undefined && m.due < today,
            },
          ],
    ),
  );
  for (const m of openMeasures.filter((x) => x.overdue))
    items.push({
      key: `srodek:${m.risk}:${m.no}`,
      group: 'srodek',
      label: `Środek „${m.text}” (ryzyko: ${m.riskTitle})`,
      state: 'nieaktualne',
      why: [
        `termin ${m.due} minął, odpowiada: ${m.owner}. Gdy środek działa: stonekeep dpia ryzyko ${facts.id} ${m.risk} --wykonano ${m.no} --role <rola>. Gdy nie: oceń ryzyko ponownie z nowym terminem`,
      ],
    });
  if (review !== undefined) {
    const passed = today !== undefined && review.until < today;
    items.push({
      key: 'przeglad',
      group: 'przeglad',
      label: `Przegląd oceny do ${review.until} (art. 35 ust. 11 RODO)`,
      state: passed ? 'nieaktualne' : 'ok',
      why: passed
        ? [
            `termin przeglądu minął ${review.until}. Po przeglądzie: stonekeep dpia przeglad ${facts.id} --do <data> --skala tak|nie --uzycie tak|nie --dostawca tak|nie --odstepstwo tak|nie --role <rola>`,
          ]
        : [],
      by: review.by,
      on: review.on,
    });
  }

  // personal data beside the tables of this activity that the record does not name
  if (inFile)
    for (const out of project.outside.filter((o) => o.joined.some((j) => j.activity === facts.id)))
      items.push({
        key: `rejestr:poza:${out.table}`,
        group: 'rejestr',
        label: `Tabela ${out.table} z danymi osobowymi jest poza rejestrem`,
        state: 'nieaktualne',
        why: [
          `klucz obcy łączy ją z tabelą tej czynności (${out.joined
            .filter((j) => j.activity === facts.id)
            .map((j) => j.table)
            .join(', ')}), a żadna czynność jej nie wymienia: ${out.fields
            .slice(0, 6)
            .map((f) => `${f.id} („${dataCategoryLabel('pl', f.category)}”, ${f.where})`)
            .join(
              ', ',
            )}${out.fields.length > 6 ? ` i jeszcze ${out.fields.length - 6}` : ''}. Ocena tych danych nie obejmuje. Dopisz tabelę do czynności w stonekeep.ropa.yaml albo popraw mapę danych`,
        ],
      });

  const wrote = [
    ...Object.values(assessment.screening.answers).map(
      (x) => [x.on, x.by, 'wstępna ocena'] as const,
    ),
    ...sortedEntries(assessment.answers).map(([id, x]) => [x.on, x.by, id] as const),
    ...sortedEntries(assessment.risks).map(([id, x]) => [x.on, x.by, `ryzyko:${id}`] as const),
  ].sort(([a], [b]) => compareStrings(a, b));
  const assessors = [...new Set(wrote.map(([, by]) => by))];
  const dpo = assessment.dpo;
  const dpoAlsoWrote =
    dpo?.opinion === undefined
      ? []
      : [...new Set(wrote.filter(([, by]) => sameRole(by, dpo.by)).map(([, , what]) => what))];

  const decided = items.find((i) => i.key === 'potrzeba');
  const state: AssessmentState =
    need === undefined
      ? 'przed-decyzja'
      : items.some((i) => i.state === 'nieaktualne' || i.state === 'do-potwierdzenia')
        ? 'do-przejrzenia'
        : need.answer === 'nie' && !started
          ? decided?.state === 'ok'
            ? 'niepotrzebna'
            : 'do-przejrzenia'
          : items.every((i) => i.state === 'ok')
            ? 'zakonczona'
            : 'robocza';
  return {
    state,
    screening,
    items,
    risks,
    notes: [...notes],
    openMeasures,
    outside: project.outside.filter((o) => o.joined.length === 0).map((o) => o.table),
    assessors,
    dpoAlsoWrote,
    reviewUntil: review?.until,
    movedTo: [],
    fieldsNowhere: 0,
  };
}

/** The state of every activity of the record and of every assessment in the file. */
export function assess(project: ProjectFacts, file: DpiaFile, today?: string): ActivityStatus[] {
  const holding = new Map<string, string[]>();
  for (const a of project.activities)
    for (const f of a.fields) holding.set(f.id, [...(holding.get(f.id) ?? []), a.id]);
  const holders = (field: string): string[] => holding.get(project.renamed[field] ?? field) ?? [];

  const out: ActivityStatus[] = project.activities.map((facts) => {
    const assessment = Object.hasOwn(file.assessments, facts.id)
      ? file.assessments[facts.id]
      : undefined;
    return {
      id: facts.id,
      name: facts.name,
      facts,
      assessment,
      ...statusOf(
        facts,
        assessment ?? { screening: { answers: {} }, answers: {}, risks: {}, facts: [] },
        project,
        holders,
        today,
        assessment !== undefined,
      ),
    };
  });
  for (const [id, assessment] of sortedEntries(file.assessments)) {
    if (project.activities.some((a) => a.id === id)) continue;
    const last = assessment.facts[assessment.facts.length - 1];
    const counts = new Map<string, number>();
    let nowhere = 0;
    for (const field of Object.keys(last?.fields ?? {})) {
      const now = holders(field);
      if (now.length === 0) nowhere += 1;
      for (const activity of now) counts.set(activity, (counts.get(activity) ?? 0) + 1);
    }
    const movedTo = [...counts].map(([activity, fields]) => ({ activity, fields }));
    out.push({
      id,
      name: id,
      state: 'bez-czynnosci',
      facts: undefined,
      assessment,
      screening: undefined,
      items: [
        {
          key: 'czynnosc',
          group: 'rejestr',
          label: `Czynności ${id} nie ma już w rejestrze`,
          state: 'nieaktualne',
          why: [
            movedTo.length > 0
              ? `jej pola są teraz w czynnościach: ${movedTo.map((m) => `${m.activity} (${m.fields})`).join(', ')}${nowhere > 0 ? `; ${nowhere} pól nie ma w żadnej` : ''}. Każda z nich potrzebuje własnej oceny; odpowiedzi można przenieść: stonekeep dpia przenies ${id} <nowa> --role <rola>`
              : `jej pól nie ma w żadnej czynności rejestru. Jeśli przetwarzanie się skończyło, usuń ocenę: stonekeep dpia usun ${id} --role <rola>`,
          ],
        },
      ],
      risks: [],
      notes: [],
      openMeasures: [],
      outside: [],
      assessors: [],
      dpoAlsoWrote: [],
      reviewUntil: undefined,
      movedTo,
      fieldsNowhere: nowhere,
    });
  }
  return out;
}

// ---------------------------------------------------------------------------
// What a person may write

const EMAIL = /[^\s@]@[^\s@]/;

/** A text of a person for the file: not empty, no e-mail address, no control characters. */
export function checkProse(value: string | undefined, what: string, max = 4000): string {
  const text = (value ?? '').trim();
  if (text === '') throw new StonekeepError('CONFIG', `Podaj ${what}.`);
  if (text.length > max)
    throw new StonekeepError('CONFIG', `${what}: najwyżej ${max} znaków, jest ${text.length}.`);
  if (EMAIL.test(text))
    throw new StonekeepError(
      'CONFIG',
      `${what}: bez adresów e-mail. Plik trafia do repozytorium; wpisz rolę albo nazwę zespołu.`,
    );
  if (UNSAFE_TEXT.test(text.replace(/[\r\n\t]/g, ' ')))
    throw new StonekeepError('CONFIG', `${what}: tekst zawiera znaki sterujące.`);
  return text;
}

/** The facts of today as the content of a snapshot, for the caller that records an answer. */
export const factsNow = (facts: ActivityFacts): SnapshotContent => snapshotOf(facts);

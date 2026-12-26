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
  measureText,
  type Assessment,
  type DpiaFile,
  type ReviewTopic,
  type StoredRisk,
} from './file.js';
import { OWN_RISK_NEED, riskRule, suggestRisks, type RiskSuggestion } from './risks.js';

export interface Question {
  id: string;
  title: string;
  ask: string;
  /** The provision that wants it. */
  legal: string;
  need: Need;
  /** Asked only when this holds. */
  when?: (facts: ActivityFacts) => boolean;
}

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
    legal: 'art. 35 ust. 7 lit. d RODO, art. 12 do 22 RODO',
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
];

/** A planned measure: not in place yet. */
export interface OpenMeasure {
  risk: string;
  riskTitle: string;
  /** Its number in the list of the risk, from 1. */
  no: number;
  text: string;
  owner?: string | undefined;
  due?: string | undefined;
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
  /** Measures that carry a deadline or an owner: planned, not in place yet. */
  openMeasures: OpenMeasure[];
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

/** What the opinion of the officer and the question of Art. 36 were given on. */
export const coversAnswers = (a: Assessment): string =>
  hash12([
    sortedEntries(a.answers),
    // who carries out a measure and until when is not what the officer gave an opinion on
    sortedEntries(a.risks).map(([id, r]) => [id, { ...r, measures: r.measures.map(measureText) }]),
  ]);
/** What the closing decision was taken on. */
export const coversAll = (a: Assessment): string =>
  hash12([coversAnswers(a), a.dpo ?? null, a.priorConsultation ?? null]);

const ISSUE_PL: Readonly<Record<string, (subject: string) => string>> = {
  todo: (s) => `w rejestrze czynności zostało TODO: ${s}`,
  'unknown-entity': (s) => `rejestr wymienia tabelę ${s}, której nie ma w mapie danych`,
  'unknown-field': (s) => `rejestr wymienia pole ${s}, którego nie ma w mapie danych`,
  'no-personal-data': () => 'rejestr nie wymienia dla tej czynności żadnych danych osobowych',
  'missing-special-category-condition': () =>
    'są dane szczególnych kategorii, a rejestr nie podaje przesłanki z art. 9 ust. 2 RODO',
  'transfer-without-safeguard': (s) =>
    `przekazanie do ${s} nie ma w rejestrze zabezpieczenia (rozdział V RODO)`,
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
    items.push({
      key: 'potrzeba',
      group: 'wstepna',
      label: `Decyzja, czy przeprowadzić ocenę skutków: ${need.answer}`,
      state: came.length + went.length + reported('potrzeba').length > 0 ? 'nieaktualne' : 'ok',
      why: [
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
      if (q.when !== undefined && !q.when(facts) && stored === undefined) continue;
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

    const suggested = suggestRisks(facts);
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
          ? ['od tego dnia zmieniły się odpowiedzi albo oceny ryzyka, których to dotyczy']
          : []),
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
      coversAnswers(assessment),
      [],
      project.dpo !== undefined && !project.dpo.name.trim().startsWith('TODO')
        ? `rejestr wymienia inspektora: zapisz jego zalecenia, stonekeep dpia iod ${facts.id} "…" --role IOD`
        : `zapisz zalecenia inspektora albo to, że go nie wyznaczono: stonekeep dpia iod ${facts.id} --brak-iod --role <rola>`,
    );
    dependent(
      'konsultacje',
      'udzial',
      'Czy po zastosowaniu środków pozostaje wysokie ryzyko (art. 36 ust. 1 RODO)',
      assessment.priorConsultation?.answer === 'nie-ustalono'
        ? undefined
        : assessment.priorConsultation,
      coversAnswers(assessment),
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
      coversAll(assessment),
      before,
      `gdy wszystko wyżej jest gotowe: stonekeep dpia zakoncz ${facts.id} --role <rola>`,
    );
  }

  const openMeasures: OpenMeasure[] = risks.flatMap((r) =>
    (r.stored?.measures ?? []).flatMap((m, i): OpenMeasure[] =>
      typeof m === 'string' || (m.due === undefined && m.owner === undefined)
        ? []
        : [
            {
              risk: r.id,
              riskTitle: r.title,
              no: i + 1,
              text: m.text,
              owner: m.owner,
              due: m.due,
              overdue: today !== undefined && m.due !== undefined && m.due < today,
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
        `termin ${m.due ?? ''} minął${m.owner !== undefined ? `, odpowiada: ${m.owner}` : ''}. Gdy środek działa: stonekeep dpia ryzyko ${facts.id} ${m.risk} --wykonano ${m.no} --role <rola>. Gdy nie: oceń ryzyko ponownie z nowym terminem`,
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
            `termin przeglądu minął ${review.until}. Po przeglądzie: stonekeep dpia przeglad ${facts.id} --do <data> --skala tak|nie --uzycie tak|nie --dostawca tak|nie --role <rola>`,
          ]
        : [],
      by: review.by,
      on: review.on,
    });
  }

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

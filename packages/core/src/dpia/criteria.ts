/**
 * The pre-check "is a data protection impact assessment needed": the questions, and the criteria of the
 * three sources that the answers point to.
 *
 * Sources, read at the primary publication on 2026-12-26 (see packages/docs/dpia.md):
 * - GDPR Art. 35(3)(a)-(c), Polish text of OJ L 119, 4.5.2016;
 * - the list of the President of UODO of 17 June 2019, Monitor Polski 2019 item 666 (12 criteria; "as a
 *   rule" two of them call for an assessment, one can be enough when the controller says so);
 * - WP 248 rev.01 of the Article 29 Working Party (4 October 2017), endorsed by the EDPB on 25 May 2018
 *   (9 criteria, the same rule of two). Its criteria are named here in our own Polish words.
 *
 * The list of UODO says of itself that it "uzupełnia i konkretyzuje" the guidelines, and both speak of
 * "two criteria" without saying whose. So distinct criteria are counted over both sources, and a
 * criterion of the list that says the same as one of the guidelines counts once (`same`). Neither
 * source states this way of counting in so many words: it is the more careful reading.
 *
 * The program answers one question from the data map (special categories of data). Everything else is
 * asked of a person. The result is an indication, never a legal verdict.
 */
import type { ActivityFacts } from './facts.js';

export const SCREENING_ANSWERS = ['tak', 'nie', 'nie-ustalono'] as const;
export type ScreeningAnswer = (typeof SCREENING_ANSWERS)[number];

export interface ScreeningQuestion {
  id: string;
  /** What the person is asked. */
  text: string;
  /** A fact of the project that answers it. Only a "yes" can come from facts. */
  fact?: (facts: ActivityFacts) => string | undefined;
  /** A fact that is worth a look and answers nothing. */
  hint?: (facts: ActivityFacts) => string | undefined;
}

const fieldsOf = (facts: ActivityFacts, categories: readonly string[]): string[] =>
  facts.fields.filter((f) => categories.includes(f.category)).map((f) => f.id);

const some = (ids: readonly string[], more = 4): string =>
  ids.slice(0, more).join(', ') + (ids.length > more ? ` i jeszcze ${ids.length - more}` : '');

export const SCREENING_QUESTIONS: readonly ScreeningQuestion[] = [
  {
    id: 'ocena',
    text: 'Czy oceniacie lub punktujecie osoby, w tym przez profilowanie albo przewidywanie ich zachowania?',
  },
  {
    id: 'decyzje-automatyczne',
    text: 'Czy system sam podejmuje decyzje, które wywołują wobec osoby skutki prawne, finansowe albo podobnie istotne?',
  },
  {
    id: 'monitorowanie',
    text: 'Czy systematycznie obserwujecie, monitorujecie albo kontrolujecie osoby?',
  },
  {
    id: 'monitorowanie-miejsc-publicznych',
    text: 'Czy systematycznie i na dużą skalę monitorujecie miejsca dostępne publicznie?',
  },
  {
    id: 'dane-wrazliwe',
    text: 'Czy przetwarzacie dane szczególnych kategorii (np. o zdrowiu) albo dane o wyrokach skazujących i czynach zabronionych?',
    fact: (facts) => {
      const ids = fieldsOf(facts, ['health', 'special_category']);
      return ids.length > 0
        ? `mapa danych ma pola kategorii „zdrowie” albo „szczególne kategorie”: ${some(ids)}`
        : undefined;
    },
    hint: (facts) => {
      const ids = fieldsOf(facts, ['financial', 'location']);
      return ids.length > 0
        ? `WP 248 liczy tu także dane o wysoce osobistym charakterze, np. finansowe i lokalizacyjne. W mapie: ${some(ids)}`
        : undefined;
    },
  },
  {
    id: 'biometria',
    text: 'Czy przetwarzacie dane biometryczne wyłącznie po to, żeby zidentyfikować osobę albo kontrolować dostęp?',
  },
  { id: 'genetyka', text: 'Czy przetwarzacie dane genetyczne?' },
  {
    id: 'duza-skala',
    text: 'Czy przetwarzanie jest prowadzone na dużą skalę (liczba osób, zakres danych, czas przechowywania, zasięg geograficzny)?',
  },
  {
    id: 'laczenie-zbiorow',
    text: 'Czy porównujecie, łączycie albo wyciągacie wnioski z danych pozyskanych z różnych źródeł?',
  },
  {
    id: 'osoby-wymagajace-ochrony',
    text: 'Czy dane dotyczą osób wymagających szczególnej opieki, np. dzieci, pacjentów, osób starszych albo pracowników?',
  },
  {
    id: 'zaleznosc-od-oceniajacego',
    text: 'Czy dane dotyczą osób, których ocena i świadczone im usługi zależą od podmiotu, który ma wobec nich uprawnienia nadzorcze albo ocenne?',
    // the examples of the list for its criterion 9 (M.P. 2019 poz. 666)
    hint: () =>
      'wykaz Prezesa UODO podaje tu jako przykłady serwisy oferujące pracę, które dopasowują oferty do preferencji pracodawców, i systemy zgłaszania nieprawidłowości, zwłaszcza z danymi pracowników. Pomyśl o pracownikach i o kandydatach w rekrutacji',
  },
  {
    id: 'nowe-rozwiazania',
    text: 'Czy stosujecie rozwiązania technologiczne albo organizacyjne w nowy, innowacyjny sposób?',
    hint: (facts) => {
      const ai = facts.paths.filter((p) => p.kind === 'ai_service');
      return ai.length > 0
        ? `w kodzie jest możliwa droga danych do usługi AI: ${some([...new Set(ai.map((p) => `${p.field} → ${p.name}`))])}`
        : undefined;
    },
  },
  {
    id: 'blokada-prawa-lub-uslugi',
    text: 'Czy od wyniku przetwarzania zależy, czy osoba może skorzystać z prawa, usługi albo umowy?',
  },
  {
    id: 'lokalizacja',
    text: 'Czy przetwarzacie dane lokalizacyjne, np. położenie z GPS albo z sieci?',
    hint: (facts) => {
      const ids = fieldsOf(facts, ['location']);
      return ids.length > 0
        ? `mapa danych ma pola kategorii „adres i lokalizacja”: ${some(ids)}. Adres pocztowy to jeszcze nie dane lokalizacyjne`
        : undefined;
    },
  },
];

export type CriterionSource = 'art35' | 'uodo' | 'wp248';

export interface Criterion {
  source: CriterionSource;
  /** `a`, or the number in the list. */
  no: string;
  title: string;
  /** Every one of these questions has to be answered "yes". */
  needs: readonly string[];
  /** The questions are wider than the criterion: a "yes" is a reason to read the criterion itself. */
  approximate?: true;
  /** The criterion of the other source that says the same has the same word here: they count once. */
  same: string;
}

export const SOURCE_NAMES: Readonly<Record<CriterionSource, string>> = {
  art35: 'art. 35 ust. 3 RODO',
  uodo: 'wykaz Prezesa UODO (M.P. 2019 poz. 666)',
  wp248: 'wytyczne WP 248 rev.01',
};

export const CRITERIA: readonly Criterion[] = [
  {
    source: 'art35',
    no: 'a',
    same: 'art35-a',
    title:
      'Systematyczna, kompleksowa ocena czynników osobowych oparta na zautomatyzowanym przetwarzaniu, w tym profilowaniu, która jest podstawą decyzji wywołujących skutki prawne albo podobnie znacząco wpływających na osobę',
    needs: ['ocena', 'decyzje-automatyczne'],
    approximate: true,
  },
  {
    source: 'art35',
    no: 'b',
    same: 'art35-b',
    title:
      'Przetwarzanie na dużą skalę szczególnych kategorii danych osobowych albo danych o wyrokach skazujących i czynach zabronionych',
    needs: ['dane-wrazliwe', 'duza-skala'],
  },
  {
    source: 'art35',
    no: 'c',
    same: 'art35-c',
    title: 'Systematyczne monitorowanie na dużą skalę miejsc dostępnych publicznie',
    needs: ['monitorowanie-miejsc-publicznych'],
  },
  {
    source: 'uodo',
    no: '1',
    same: 'ocena',
    title:
      'Ewaluacja lub ocena, w tym profilowanie i przewidywanie (analiza behawioralna) w celach wywołujących negatywne skutki prawne, fizyczne, finansowe lub inne niedogodności dla osób fizycznych',
    needs: ['ocena'],
    approximate: true,
  },
  {
    source: 'uodo',
    no: '2',
    same: 'decyzje',
    title:
      'Zautomatyzowane podejmowanie decyzji wywołujących skutki prawne, finansowe lub podobne istotne skutki',
    needs: ['decyzje-automatyczne'],
  },
  {
    source: 'uodo',
    no: '3',
    same: 'monitorowanie',
    title:
      'Systematyczne monitorowanie na dużą skalę miejsc dostępnych publicznie wykorzystujące elementy rozpoznawania cech lub właściwości obiektów, które znajdą się w monitorowanej przestrzeni',
    needs: ['monitorowanie-miejsc-publicznych'],
    approximate: true,
  },
  {
    source: 'uodo',
    no: '4',
    same: 'wrazliwe',
    title:
      'Przetwarzanie szczególnych kategorii danych osobowych i dotyczących wyroków skazujących i czynów zabronionych',
    needs: ['dane-wrazliwe'],
  },
  {
    source: 'uodo',
    no: '5',
    same: 'biometria',
    title:
      'Przetwarzanie danych biometrycznych wyłącznie w celu identyfikacji osoby fizycznej bądź w celu kontroli dostępu',
    needs: ['biometria'],
  },
  {
    source: 'uodo',
    no: '6',
    same: 'genetyka',
    title: 'Przetwarzanie danych genetycznych',
    needs: ['genetyka'],
  },
  {
    source: 'uodo',
    no: '7',
    same: 'skala',
    title:
      'Dane przetwarzane na dużą skalę (liczba osób, zakres przetwarzania, okres przechowywania, geograficzny zakres przetwarzania)',
    needs: ['duza-skala'],
  },
  {
    source: 'uodo',
    no: '8',
    same: 'laczenie',
    title:
      'Przeprowadzanie porównań, ocena lub wnioskowanie na podstawie analizy danych pozyskanych z różnych źródeł',
    needs: ['laczenie-zbiorow'],
  },
  {
    source: 'uodo',
    no: '9',
    same: 'slabsi',
    title:
      'Przetwarzanie danych dotyczących osób, których ocena i świadczone im usługi są uzależnione od podmiotów lub osób, które dysponują uprawnieniami nadzorczymi i/lub ocennymi',
    needs: ['zaleznosc-od-oceniajacego'],
  },
  {
    source: 'uodo',
    no: '10',
    same: 'nowe',
    title:
      'Innowacyjne wykorzystanie lub zastosowanie rozwiązań technologicznych lub organizacyjnych',
    needs: ['nowe-rozwiazania'],
  },
  {
    source: 'uodo',
    no: '11',
    same: 'blokada',
    title:
      'Gdy przetwarzanie samo w sobie uniemożliwia osobom, których dane dotyczą, wykonywanie prawa lub korzystanie z usługi lub umowy',
    needs: ['blokada-prawa-lub-uslugi'],
  },
  {
    source: 'uodo',
    no: '12',
    same: 'lokalizacja',
    title: 'Przetwarzanie danych lokalizacyjnych',
    needs: ['lokalizacja'],
  },
  {
    source: 'wp248',
    no: '1',
    same: 'ocena',
    title: 'Ocena lub punktacja, w tym profilowanie i prognozowanie',
    needs: ['ocena'],
  },
  {
    source: 'wp248',
    no: '2',
    same: 'decyzje',
    title: 'Zautomatyzowane podejmowanie decyzji o skutku prawnym lub podobnie istotnym',
    needs: ['decyzje-automatyczne'],
  },
  {
    source: 'wp248',
    no: '3',
    same: 'monitorowanie',
    title: 'Systematyczne monitorowanie',
    needs: ['monitorowanie'],
  },
  {
    source: 'wp248',
    no: '4',
    same: 'wrazliwe',
    title: 'Dane wrażliwe lub dane o wysoce osobistym charakterze',
    needs: ['dane-wrazliwe'],
  },
  {
    source: 'wp248',
    no: '5',
    same: 'skala',
    title: 'Dane przetwarzane na dużą skalę',
    needs: ['duza-skala'],
  },
  {
    source: 'wp248',
    no: '6',
    same: 'laczenie',
    title: 'Dopasowywanie lub łączenie zbiorów danych',
    needs: ['laczenie-zbiorow'],
  },
  {
    source: 'wp248',
    no: '7',
    same: 'slabsi',
    title: 'Dane osób wymagających szczególnej opieki',
    needs: ['osoby-wymagajace-ochrony'],
  },
  {
    source: 'wp248',
    no: '8',
    same: 'nowe',
    title:
      'Innowacyjne wykorzystanie lub stosowanie nowych rozwiązań technologicznych lub organizacyjnych',
    needs: ['nowe-rozwiazania'],
  },
  {
    source: 'wp248',
    no: '9',
    same: 'blokada',
    title:
      'Przetwarzanie, które samo w sobie uniemożliwia osobom skorzystanie z prawa, usługi lub umowy',
    needs: ['blokada-prawa-lub-uslugi'],
  },
];

export const criterionId = (c: Criterion): string => `${c.source}-${c.no}`;

export type QuestionState = 'tak' | 'nie' | 'brak';

export interface QuestionResult {
  question: ScreeningQuestion;
  state: QuestionState;
  /** Where the answer comes from, in Polish. */
  basis: string;
  fromFacts: boolean;
  hint?: string | undefined;
  /** A person said "no" where the data map says "yes". The map counts until one of the two is changed. */
  conflict?: true | undefined;
}

export interface CriterionResult {
  criterion: Criterion;
  state: QuestionState;
}

export type ScreeningOutcome = 'wskazuje' | 'nie-wskazuje' | 'brak-odpowiedzi';

export const OUTCOME_PL: Readonly<Record<ScreeningOutcome, string>> = {
  wskazuje: 'wskazuje na potrzebę oceny skutków',
  'nie-wskazuje': 'nie wskazuje na potrzebę oceny skutków',
  'brak-odpowiedzi': 'brak odpowiedzi',
};

export interface ScreeningResult {
  outcome: ScreeningOutcome;
  /** Why, in one Polish sentence. */
  reason: string;
  questions: QuestionResult[];
  criteria: CriterionResult[];
  /** Ids of the criteria that are met, sorted: what a decision of a person was taken on. */
  indicated: string[];
  unanswered: string[];
  /** How many distinct criteria of the list and of the guidelines are met, equal ones once. */
  distinct: number;
}

export interface StoredScreeningAnswer {
  answer: ScreeningAnswer;
  by: string;
  on: string;
  note?: string | undefined;
}

/** What the answers and the facts point to. Counts criteria; decides nothing. */
export function screen(
  facts: ActivityFacts,
  answers: Readonly<Record<string, StoredScreeningAnswer>>,
): ScreeningResult {
  const questions = SCREENING_QUESTIONS.map((question): QuestionResult => {
    const fact = question.fact?.(facts);
    const given = Object.hasOwn(answers, question.id) ? answers[question.id] : undefined;
    const hint = question.hint?.(facts);
    const said =
      given === undefined
        ? undefined
        : `odpowiedź: ${given.answer.replace('-', ' ')} (${given.by}, ${given.on})${given.note !== undefined ? `, uwaga: ${given.note}` : ''}`;
    if (fact !== undefined) {
      const conflict = given?.answer === 'nie';
      return {
        question,
        state: 'tak',
        basis: `z projektu: ${fact}${conflict ? `. ${said ?? ''}: mapa danych mówi co innego, więc liczy się mapa, dopóki ktoś jej nie poprawi` : ''}`,
        fromFacts: true,
        hint,
        ...(conflict ? { conflict: true as const } : {}),
      };
    }
    if (given === undefined || given.answer === 'nie-ustalono')
      return {
        question,
        state: 'brak',
        basis: said ?? 'tego program nie wie: odpowiada człowiek',
        fromFacts: false,
        hint,
      };
    return { question, state: given.answer, basis: said ?? '', fromFacts: false, hint };
  });
  const state = new Map(questions.map((q) => [q.question.id, q.state]));
  const criteria = CRITERIA.map((criterion): CriterionResult => {
    const states = criterion.needs.map((id) => state.get(id) ?? 'brak');
    return {
      criterion,
      state: states.includes('nie') ? 'nie' : states.every((s) => s === 'tak') ? 'tak' : 'brak',
    };
  });
  const met = criteria.filter((c) => c.state === 'tak');
  /** Distinct criteria of the list and of the guidelines together; two that say the same count once. */
  const distinct = new Set(
    met.filter((c) => c.criterion.source !== 'art35').map((c) => c.criterion.same),
  ).size;
  const unanswered = questions.filter((q) => q.state === 'brak').map((q) => q.question.id);
  const article = met.find((c) => c.criterion.source === 'art35');
  let outcome: ScreeningOutcome;
  let reason: string;
  if (article !== undefined) {
    outcome = 'wskazuje';
    reason = `odpowiedzi pasują do przypadku z art. 35 ust. 3 lit. ${article.criterion.no} RODO`;
  } else if (distinct >= 2) {
    outcome = 'wskazuje';
    reason = `spełnione różne kryteria: ${distinct} (wykaz Prezesa UODO i wytyczne WP 248 liczone razem, odpowiadające sobie raz); co do zasady dwa wystarczają`;
  } else if (unanswered.length > 0) {
    outcome = 'brak-odpowiedzi';
    reason = `na ${unanswered.length} z ${questions.length} pytań nikt jeszcze nie odpowiedział`;
  } else {
    outcome = 'nie-wskazuje';
    reason =
      met.length === 0
        ? 'żadne kryterium nie jest spełnione'
        : 'spełnione jest jedno kryterium (to samo w wykazie i w wytycznych liczy się raz); wykaz mówi, że administrator może mimo to uznać ocenę za potrzebną';
  }
  return {
    outcome,
    reason,
    questions,
    criteria,
    indicated: met.map((c) => criterionId(c.criterion)).sort(),
    unanswered,
    distinct,
  };
}

/**
 * Risks to people that the facts of an activity suggest. A suggestion says what could happen to a
 * person and which fact it comes from. How likely and how severe it is, a person says: the program
 * computes no score.
 *
 * The first three are the events WP 248 rev.01 (Annex 2) names for every assessment: illegitimate
 * access, undesired modification and disappearance of data.
 */
import { dataCategoryLabel } from '../ropa-render.js';
import { UNNAMED_SAFEGUARD, type ActivityFacts, type Need } from './facts.js';

/** The scale of the document. The same four steps for likelihood and for severity. */
export const LEVELS = [1, 2, 3, 4] as const;
export type Level = (typeof LEVELS)[number];

export const LIKELIHOOD_PL: Readonly<Record<Level, string>> = {
  1: 'znikome: nie widać, jak miałoby do tego dojść',
  2: 'ograniczone: mogłoby się zdarzyć, ale wymaga zbiegu okoliczności albo dużego wysiłku',
  3: 'istotne: może się zdarzyć przy zwykłym błędzie albo znanym sposobie ataku',
  4: 'wysokie: zdarzy się prędzej czy później, jeśli nic się nie zmieni',
};

export const SEVERITY_PL: Readonly<Record<Level, string>> = {
  1: 'znikoma: osoba odczuje co najwyżej drobną niedogodność',
  2: 'ograniczona: osoba będzie miała kłopot, który pokona bez większych trudności',
  3: 'istotna: poważne skutki, które osoba pokona z dużym trudem (np. strata pieniędzy, dyskryminacja, pogorszenie zdrowia)',
  4: 'maksymalna: skutki nieodwracalne albo takie, których osoba może nie pokonać',
};

export const LEVEL_WORD_L: Readonly<Record<Level, string>> = {
  1: 'znikome',
  2: 'ograniczone',
  3: 'istotne',
  4: 'wysokie',
};
export const LEVEL_WORD_S: Readonly<Record<Level, string>> = {
  1: 'znikoma',
  2: 'ograniczona',
  3: 'istotna',
  4: 'maksymalna',
};

/**
 * The one convention of the document: a risk whose likelihood and severity are both at least 3 after
 * the measures is shown to the person who answers the question about Art. 36. It is a pointer for that
 * person and no verdict.
 */
export const pointsToHighResidual = (likelihood: Level, severity: Level): boolean =>
  likelihood >= 3 && severity >= 3;

/**
 * A harm that cannot be undone stays one however seldom it happens: every risk whose severity after the
 * measures is 4 is named beside the question about Art. 36 as well, also at likelihood 1 or 2.
 */
export const severeResidual = (severity: Level): boolean => severity === 4;

/** What a person said in the pre-check, for the risks that follow from an answer and from no file. */
export interface Screened {
  /** The questions answered "yes", each with where the answer comes from. */
  yes: Readonly<Record<string, string>>;
}

export interface RiskSuggestion {
  id: string;
  title: string;
  /** What may happen to a person. */
  harm: string;
  /** The facts it comes from, each with its source. Empty for the three that every assessment has. */
  evidence: string[];
  need: Need;
}

interface RiskRule {
  id: string;
  title: string;
  harm: string;
  need: Need;
  /** The evidence, or undefined when the facts do not suggest it. */
  when: (facts: ActivityFacts, screened: Screened) => string[] | undefined;
}

const shown = (ids: readonly string[], more = 5): string =>
  ids.slice(0, more).join(', ') + (ids.length > more ? ` i jeszcze ${ids.length - more}` : '');

function fieldsIn(facts: ActivityFacts, categories: readonly string[]): string[] | undefined {
  const found = facts.fields.filter((f) => categories.includes(f.category));
  if (found.length === 0) return undefined;
  return categories.flatMap((category) => {
    const ids = found.filter((f) => f.category === category).map((f) => `${f.id} (${f.where})`);
    return ids.length === 0
      ? []
      : [`mapa danych, ${dataCategoryLabel('pl', category)}: ${shown(ids)}`];
  });
}

const SENSITIVE = ['health', 'special_category', 'government_id', 'financial'];

const byCategory = (
  id: string,
  categories: readonly string[],
  title: string,
  harm: string,
  parts: Need['parts'] = [],
): RiskRule => ({
  id,
  title,
  harm,
  need: { fields: categories, parts },
  when: (facts) => fieldsIn(facts, categories),
});

function pathsOf(facts: ActivityFacts, kinds: readonly string[]): string[] | undefined {
  const found = facts.paths.filter((p) => kinds.includes(p.kind));
  if (found.length === 0) return undefined;
  return [
    `raport stonekeep flows, możliwa droga w kodzie: ${shown(
      [...new Set(found.map((p) => `${p.field} → ${p.name} (${p.where})`))],
      6,
    )}`,
  ];
}

const answered = (question: string, screened: Screened): string[] | undefined =>
  Object.hasOwn(screened.yes, question)
    ? [`wstępna ocena, pytanie „${question}”: tak (${screened.yes[question] ?? ''})`]
    : undefined;

const UNSET = /^\s*(todo\b|nie ustalono|brak\b|bezterminowo|nie dotyczy)/i;

const RULES: readonly RiskRule[] = [
  {
    id: 'nieuprawniony-dostep',
    title: 'Dane zobaczy albo dostanie ktoś nieuprawniony',
    harm: 'Osoba traci kontrolę nad tym, kto wie o niej to, co jest w tych danych.',
    need: { fields: 'categories', parts: ['recipient', 'transfer', 'measures', 'path'] },
    when: () => [],
  },
  {
    id: 'niepozadana-zmiana',
    title: 'Dane zostaną zmienione bez uprawnienia albo przez pomyłkę',
    harm: 'Decyzje wobec osoby zapadają na podstawie nieprawdziwych danych.',
    need: { fields: 'categories', parts: ['measures'] },
    when: () => [],
  },
  {
    id: 'utrata-danych',
    title: 'Dane zostaną utracone albo nie będzie do nich dostępu',
    harm: 'Osoba nie dostanie tego, do czego dane służyły, albo nie wykaże swoich praw.',
    need: { fields: 'categories', parts: ['measures'] },
    when: () => [],
  },
  byCategory(
    'zdrowie',
    ['health', 'special_category'],
    'Ujawnienie informacji o zdrowiu albo innych danych szczególnych kategorii',
    'Dyskryminacja, wstyd, utrata pracy albo pogorszenie relacji z bliskimi; tych skutków zwykle nie da się cofnąć.',
    ['recipient', 'transfer'],
  ),
  byCategory(
    'tozsamosc',
    ['government_id'],
    'Użycie numeru identyfikacyjnego (np. PESEL, numer dokumentu) przez kogoś innego',
    'Kradzież tożsamości: zobowiązanie zaciągnięte na dane osoby, której to nie dotyczy.',
    ['recipient', 'transfer'],
  ),
  byCategory(
    'finanse',
    ['financial'],
    'Użycie danych finansowych przez kogoś nieuprawnionego',
    'Strata pieniędzy albo oszustwo na szkodę osoby.',
    ['recipient', 'transfer'],
  ),
  byCategory(
    'konto',
    ['credential'],
    'Przejęcie konta przez kogoś innego',
    'Ktoś działa jako ta osoba, także w innych usługach, jeśli używa tam tego samego hasła.',
  ),
  byCategory(
    'kontakt',
    ['contact'],
    'Dane kontaktowe trafią do kogoś, kto ich nadużyje',
    'Niechciane wiadomości, wyłudzenia podszywające się pod administratora, nękanie.',
  ),
  byCategory(
    'adres',
    ['location'],
    'Ktoś nieuprawniony dowie się, gdzie osoba mieszka albo przebywa',
    'Zagrożenie bezpieczeństwa osoby i jej bliskich, nękanie.',
  ),
  {
    id: 'dane-wrazliwe-u-odbiorcy',
    title: 'Dane wrażliwe poza kontrolą administratora, u odbiorcy',
    harm: 'Osoba nie wie, kto jeszcze ma jej dane, a administrator nie panuje nad tym, co odbiorca z nimi robi.',
    need: { fields: SENSITIVE, parts: ['recipient', 'transfer'] },
    when: (facts) => {
      const fields = fieldsIn(facts, SENSITIVE);
      if (fields === undefined || facts.recipients.length === 0) return undefined;
      const from = (source: 'rejestr' | 'polityka'): string[] =>
        facts.recipients.filter((r) => r.source === source).map((r) => r.name);
      return [
        ...fields,
        ...(from('rejestr').length > 0
          ? [`rejestr czynności, odbiorcy: ${from('rejestr').join(', ')}`]
          : []),
        ...(from('polityka').length > 0
          ? [`polityka pól, odbiorcy: ${from('polityka').join(', ')}`]
          : []),
      ];
    },
  },
  {
    id: 'dane-w-logach',
    title: 'Dane osobowe w logach aplikacji',
    harm: 'Logi czyta więcej osób niż bazę i zwykle nikt ich nie usuwa: dane żyją dłużej i szerzej, niż osoba się spodziewa.',
    need: { parts: ['path'] },
    when: (facts) => pathsOf(facts, ['application_log', 'file']),
  },
  {
    id: 'usluga-ai',
    title: 'Dane osobowe w zapytaniach do usługi AI',
    harm: 'Dane trafiają do dostawcy, który może je przechowywać albo wykorzystać w sposób, którego osoba się nie spodziewa.',
    need: { parts: ['path'] },
    when: (facts) => pathsOf(facts, ['ai_service']),
  },
  {
    id: 'nieznany-odbiorca-w-kodzie',
    title: 'Kod wysyła dane do odbiorcy, którego nie ma w rejestrze albo nie da się nazwać',
    harm: 'Nikt nie odpowiada za to, co dzieje się z danymi po drugiej stronie.',
    need: { parts: ['path'] },
    when: (facts) => pathsOf(facts, ['analytics', 'external_service', 'unnamed', 'unknown']),
  },
  {
    id: 'bledna-ocena',
    title: 'Błędna albo dyskryminująca ocena osoby',
    harm: 'Osoba zostaje oceniona gorzej, niż na to zasługuje, albo gorzej z powodu cechy, która nie powinna mieć znaczenia (wiek, płeć, zdrowie, pochodzenie), i nie wie dlaczego.',
    need: { fields: 'categories', parts: ['purposes'] },
    when: (_facts, screened) => answered('ocena', screened),
  },
  {
    id: 'decyzja-bez-czlowieka',
    title: 'Decyzja wobec osoby zapada bez udziału człowieka (art. 22 RODO)',
    harm: 'Osoba traci umowę, usługę albo szansę przez decyzję, której nikt nie sprawdził, i nie ma komu przedstawić swojego stanowiska.',
    need: { fields: 'categories', parts: ['purposes', 'legalBasis'] },
    when: (_facts, screened) => answered('decyzje-automatyczne', screened),
  },
  {
    id: 'poza-eog',
    title: 'Dane w państwie spoza Europejskiego Obszaru Gospodarczego',
    harm: 'Osobie trudniej dochodzić swoich praw, a do danych mogą sięgać tamtejsze organy.',
    need: { parts: ['transfer'] },
    when: (facts) =>
      facts.transfers.length === 0
        ? undefined
        : [
            `rejestr czynności, przekazania: ${facts.transfers
              .map((t) => `${t.country} (${t.safeguard ?? UNNAMED_SAFEGUARD})`)
              .join(', ')}`,
          ],
  },
  {
    id: 'bez-okresu',
    title: 'Dane przechowywane bez określonego końca',
    harm: 'Im dłużej dane leżą, tym więcej osób obejmie każde naruszenie i tym mniej aktualne są dane.',
    need: { parts: ['retention'] },
    when: (facts) =>
      UNSET.test(facts.retention)
        ? [`rejestr czynności, okres przechowywania: „${facts.retention}”`]
        : undefined,
  },
];

/** The risks the facts of today suggest, the general three first. */
export function suggestRisks(
  facts: ActivityFacts,
  screened: Screened = { yes: {} },
): RiskSuggestion[] {
  return RULES.flatMap((rule) => {
    const evidence = rule.when(facts, screened);
    return evidence === undefined
      ? []
      : [{ id: rule.id, title: rule.title, harm: rule.harm, evidence, need: rule.need }];
  });
}

/** A rule by its id, also when the facts no longer suggest it. */
export const riskRule = (id: string): Omit<RiskSuggestion, 'evidence'> | undefined => {
  const rule = RULES.find((r) => r.id === id);
  return rule && { id: rule.id, title: rule.title, harm: rule.harm, need: rule.need };
};

/** What a risk that a person added depends on. */
export const OWN_RISK_NEED: Need = { fields: 'categories', parts: ['recipient', 'transfer'] };

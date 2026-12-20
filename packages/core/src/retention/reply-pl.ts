import { StonekeepError } from '../errors.js';
import { RODO_FACTS } from '../legal.js';
import { policyDigest } from './plan.js';
import type {
  ColumnRef,
  IsoDate,
  RetentionDecision,
  RetentionExplanation,
  RetentionOutcome,
  RetentionPlan,
  RetentionPolicy,
} from './types.js';

/**
 * Draft of the Polish reply to an erasure request (Art. 17 GDPR), built from a calculated plan.
 *
 * The plan proves neither a legal basis nor that anything was erased. So every basis stays a
 * `[PODSTAWA DO POTWIERDZENIA: …]` marker, the erased part asks for confirmation, and unresolved
 * parts are named as such. A date of an unconfirmed rule is not printed at all. The text carries names of fields and dates, never data values. A
 * responsible person completes it and sends it; nothing is sent here.
 */

export const RETENTION_OUTCOME_PL: Record<RetentionOutcome, string> = {
  blocked: 'wstrzymane',
  unknown: 'brak informacji, nic nie usuwaj',
  keep_until: 'zachowaj',
  person_decides: 'decyzja człowieka',
  may_erase: 'można usunąć',
};

export const RETENTION_EXPLANATION_PL: Record<RetentionExplanation, string> = {
  within_period: 'okres z reguły jeszcze trwa',
  period_not_started:
    'zdarzenie, od którego liczy się okres, jeszcze nie nastąpiło, więc nie ma daty końcowej',
  all_periods_ended: 'okres z reguły minął',
  other_basis_still_valid: 'jedna reguła wygasła, ale inna nadal wymaga tych kolumn',
  needed_by_linked_document:
    'powiązana faktura (pierwotna albo korekta) jest jeszcze potrzebna albo jej stan jest nierozstrzygnięty',
  ended_early_by_event: 'sprzeciw albo wycofanie zgody zakończyło podstawę',
  request_without_other_basis: 'reguła wyznacza tylko maksimum i nie wystarcza wobec żądania',
  hold_open: 'trwa spór, roszczenie albo postępowanie',
  hold_unknown: 'nie wiadomo, czy trwa spór, roszczenie albo postępowanie',
  start_date_unknown: 'brakuje daty, od której liczy się okres',
  flag_unknown: 'brakuje informacji, czy reguła dotyczy tego rekordu',
  record_has_unknown_fact: 'inna reguła tego rekordu ma nieznaną informację',
  event_in_future: 'data zdarzenia leży w przyszłości, sprawdź ją',
  linked_obligation_unclear:
    'nie jest jasne, czy obowiązek przechowywania skończył się dla wszystkich powiązanych faktur, np. jedna jest w KSeF, a druga nie',
  link_to_itself: 'faktura wskazuje samą siebie jako powiązaną (linkedDocuments)',
  linked_document_missing: 'fakty nie opisują powiązanej faktury, sprawdź tabelę i identyfikator',
  link_one_sided:
    'powiązanie jest tylko z jednej strony: obie faktury muszą wskazywać siebie nawzajem',
  links_contradict_schema:
    'baza łączy dwie tabele faktur, a fakty nie podają powiązania między ich wierszami',
  linked_documents_unknown: 'nie wiadomo, czy faktura ma korekty (linkedDocuments)',
  limitation_end_unknown:
    'bieg przedawnienia był zawieszony lub przerwany, a nikt nie wpisał nowej daty końca',
  group_not_named:
    'ta tabela ma reguły innej grupy, a fakty nie mówią, czy dotyczą tego rekordu (groups, groupsNotApplicable)',
  withdrawal_not_covered_by_rule:
    'osoba sprzeciwiła się marketingowi albo wycofała zgodę, a reguła nie mówi, co się wtedy kończy',
  withdrawal_unknown: 'data sprzeciwu albo wycofania zgody jest niejasna',
  no_rule_for_column: 'żadna reguła nie obejmuje tych kolumn',
  no_rule_applies: 'reguły dla tych kolumn nie mają tu zastosowania',
  request_during_contract: 'żądanie wpłynęło w trakcie umowy',
  document_becomes_partial:
    'po usunięciu zostanie tylko część dokumentu, to już nie jest pełna faktura',
  other_copies_remain: 'kopie poza tą bazą zostają bez zmian',
};

export interface ErasureReplyVariables {
  requestId?: string;
  requestDate?: string;
  replyDate?: string;
  salutation?: string;
  /** What each column means to the person, e.g. `invoices.buyer_name`: `nazwa nabywcy`. */
  fieldLabels?: Readonly<Record<ColumnRef, string>>;
  controllerName?: string;
  contact?: string;
  dpoContact?: string;
  privacyNoticeUrl?: string;
  signature?: string;
}

const CONFIRM = 'PODSTAWA DO POTWIERDZENIA';
/** Hints go into a marker, so they must not close it early. */
const marker = (hint: string): string => `[${CONFIRM}: ${hint.replace(/[[\]\r\n]+/g, ' ').trim()}]`;

const GROUP_PL = {
  invoice: 'dane faktury',
  order: 'dane zamówienia',
  marketing_profile: 'profil marketingowy',
} as const;

const datePl = (date: IsoDate): string => date.split('-').reverse().join('.');

/** Throws for a refused plan: there is no result to write about. */
export function renderErasureReplyPl(
  plan: RetentionPlan,
  policy: RetentionPolicy,
  variables: ErasureReplyVariables = {},
): string {
  if (plan.status !== 'calculated') {
    throw new StonekeepError(
      'CONFIG',
      'The retention plan was refused, so there is no reply to write',
    );
  }
  if (plan.mode !== 'erasure_request') {
    throw new StonekeepError('CONFIG', 'The plan was not calculated for an erasure request');
  }
  if (
    plan.inputs.policyVersion !== policy.policyVersion ||
    plan.inputs.policyDigest !== policyDigest(policy)
  ) {
    throw new StonekeepError('CONFIG', 'The plan was calculated with other rules');
  }
  const v = variables;
  const requestDate = v.requestDate ?? '[DATA_ŻĄDANIA]';
  const contact = v.contact ?? '[KONTAKT_DO_SPRAW_DANYCH]';

  const scope = (d: RetentionDecision): string => {
    const names = d.columns.map((c) => v.fieldLabels?.[c] ?? `[NAZWA_POLA: ${c}]`);
    return `${d.groups.map((g) => GROUP_PL[g]).join(', ')}: ${names.join(', ')}`;
  };
  const rulesOf = (d: RetentionDecision) => {
    const ids =
      d.outcome === 'keep_until'
        ? d.basis
        : d.bases.filter((b) => b.state !== 'not_applicable').map((b) => b.ruleId);
    return policy.rules.filter((r) => ids.includes(r.id));
  };
  /** A date goes out as a fact only when a person confirmed every rule behind it. */
  const endOf = (d: RetentionDecision): string | undefined => {
    if (d.outcome !== 'keep_until' || d.until === null) return undefined;
    const rules = rulesOf(d);
    if (rules.some((r) => r.confirmation.status !== 'confirmed')) {
      return '[USTAL DATĘ: reguła ma tylko wartości przykładowe, których nikt nie potwierdził]';
    }
    if (rules.some((r) => r.reviewBy < plan.inputs.calculatedFor)) {
      return `[POTWIERDŹ DATĘ ${datePl(d.until)}: minął termin przeglądu reguły]`;
    }
    return datePl(d.until);
  };
  const hint = (values: string[], empty: string): string =>
    values.length > 0 ? [...new Set(values)].join('; ') : empty;

  const erased = plan.decisions.filter((d) => d.outcome === 'may_erase');
  const kept = plan.decisions.filter((d) => d.outcome !== 'may_erase');

  const lines: string[] = [
    '# Odpowiedź na żądanie usunięcia danych',
    '',
    `Numer zgłoszenia: ${v.requestId ?? '[ID_ZGŁOSZENIA]'}`,
    `Data otrzymania żądania: ${requestDate}`,
    `Data odpowiedzi: ${v.replyDate ?? '[DATA_ODPOWIEDZI]'}`,
    '',
    v.salutation ?? 'Dzień dobry,',
    '',
    `dziękujemy za wiadomość z dnia ${requestDate}. Poniżej opisujemy, co zrobiliśmy z żądaniem usunięcia danych.`,
    '',
    '## 1. Co usunęliśmy',
    '',
  ];
  if (erased.length > 0) {
    lines.push(
      ...erased.map(
        (d) => `- ${scope(d)} [POTWIERDŹ WYKONANIE I WPISZ DATĘ USUNIĘCIA: plan niczego nie usuwa]`,
      ),
    );
  } else {
    lines.push('Na tym etapie niczego nie usunęliśmy. Powody podajemy w punkcie 2.');
  }

  lines.push('', '## 2. Co zostaje i dlaczego', '');
  if (kept.length === 0) lines.push('W zakresie objętym tym planem nie zostawiamy żadnych danych.');
  for (const d of kept) {
    const rules = rulesOf(d);
    lines.push(
      `- Zakres: ${scope(d)}`,
      `  - Powód zachowania: ${marker(
        hint(
          rules.map((r) => r.purpose),
          'nikt jeszcze nie ustalił, po co zachować te dane',
        ),
      )}`,
      `  - Źródło przepisu lub wewnętrznej reguły: ${marker(
        hint(
          rules.map((r) => `${r.source.title}, wersja ${r.source.version}`),
          'brak reguły dla tych danych',
        ),
      )}`,
      `  - ${STATE_PL[d.outcome](d, endOf(d))}`,
    );
    if (d.restrictUse?.includes('marketing')) {
      lines.push(
        '  - Ograniczenie wykorzystania: [POTWIERDŹ, ŻE TO PRAWDA: nie używamy tych danych do celów marketingowych.]',
      );
    }
  }

  lines.push('', '## 3. Do kiedy', '');
  const dated = kept.filter((d) => endOf(d) !== undefined);
  for (const d of dated) lines.push(`- ${scope(d)}: ostatni dzień przechowywania ${endOf(d)}`);
  if (dated.length > 0) {
    lines.push(
      '',
      `Po tej dacie sprawdzimy, czy nie ma innego powodu zachowania tych danych, i usuniemy je albo wyczyścimy z nich dane osobowe: ${marker('sposób usunięcia lub wyczyszczenia')}.`,
    );
  }
  if (dated.length < kept.length) {
    lines.push(
      ...(dated.length > 0 ? [''] : []),
      'Dla pozostałych zakresów z punktu 2 nie możemy dziś podać daty końcowej.',
    );
  }
  if (kept.length === 0) lines.push('Nie dotyczy.');

  const ids = [...new Set(plan.otherCopies.filter((c) => c.place === 'ksef').map((c) => c.exists))];
  if (ids.length > 0) {
    lines.push(
      '',
      ids.includes('yes')
        ? `Kopia faktury znajduje się także w Krajowym Systemie e-Faktur. Nie możemy jej stamtąd usunąć: ${marker('administrator danych w KSeF i okres przechowywania')}.`
        : '[SPRAWDŹ, CZY FAKTURA JEST W KSeF. Jeśli tak, dopisz, że nie można jej stamtąd usunąć.]',
    );
  }
  if (plan.otherCopies.some((c) => c.place !== 'ksef')) {
    lines.push(
      '',
      '[SPRAWDŹ KOPIE POZA BAZĄ: program do faktur, kopie zapasowe i inne systemy. Plan ich nie obejmuje.]',
    );
  }

  // The plan marks every kept part when the person objected or withdrew consent.
  const objected =
    plan.decisions.some((d) => d.restrictUse?.includes('marketing')) ||
    erased.some((d) => d.explanations.includes('ended_early_by_event'));
  let section = 4;
  if (objected) {
    lines.push(
      '',
      `## ${section++}. Sprzeciw wobec marketingu`,
      '',
      `[POTWIERDŹ: wysyłka marketingowa jest wyłączona.] Minimalny wpis, dzięki któremu respektujemy sprzeciw: ${marker('czy go zachowujemy, jakie dane i jak długo')}.`,
    );
  }

  lines.push(
    '',
    `## ${section++}. Twoje prawa`,
    '',
    // Art. 12(4) GDPR: both must be named when a request is not carried out in full.
    `- Możesz wnieść skargę do organu nadzorczego: ${RODO_FACTS.uodoAddress}.`,
    '- Możesz też dochodzić swoich praw przed sądem.',
    `- Pozostałe prawa opisuje nasza klauzula informacyjna: ${v.privacyNoticeUrl ?? '[LINK_DO_KLAUZULI]'}.`,
    `- Jeśli nie zgadzasz się z odmową usunięcia części danych, napisz do nas: ${contact}.`,
    '',
    `## ${section}. Kontakt`,
    '',
    `${v.controllerName ?? '[ADMINISTRATOR: nazwa]'}, ${contact}`,
    v.dpoContact ?? '[INSPEKTOR_OCHRONY_DANYCH: jeśli wyznaczony]',
    '',
    'Z poważaniem,',
    v.signature ?? '[PODPIS]',
  );
  return `${lines.join('\n')}\n`;
}

const STATE_PL: Record<
  Exclude<RetentionOutcome, 'may_erase'>,
  (d: RetentionDecision, end: string | undefined) => string
> = {
  keep_until: (_d, end) =>
    end !== undefined
      ? `Zachowujemy do: ${end} (ostatni dzień przechowywania, włącznie)`
      : 'Zachowujemy do: okres jeszcze się nie rozpoczął',
  // The letter must not describe the case, and the state may be only unknown.
  blocked: (d) =>
    d.explanations.includes('hold_open')
      ? 'Usunięcie jest wstrzymane do czasu zakończenia sprawy'
      : '[USTAL, CZY TRWA SPÓR ALBO ROSZCZENIE. Do tego czasu niczego z tego zakresu nie usuwamy.]',
  unknown: () =>
    '[UZUPEŁNIJ BRAKUJĄCE INFORMACJE. Do tego czasu niczego z tego zakresu nie usuwamy.]',
  person_decides: () => '[DECYZJA OSOBY ODPOWIEDZIALNEJ: usunąć czy zachować, z uzasadnieniem]',
};

/** Polish view of a WooCommerce plan. Prints codes turned into words, ids of files and counts. */
import type {
  WooAdditionalId,
  WooDecision,
  WooPlan,
  WooPlanReason,
  WooSectionId,
} from './woo-plan.js';
import type { WooLimit } from './woo-report-schema.js';

export const WOO_SECTION_PL: Readonly<Record<WooSectionId | WooAdditionalId, string>> = {
  account: 'Konto',
  orders: 'Zamówienia',
  refunds: 'Zwroty',
  shipping: 'Dostawa',
  notes: 'Notatki do zamówień',
  unknown_extensions: 'Nieznane rozszerzenia',
  restricted_records: 'Rekordy z ograniczeniami',
  tokens: 'Zapisane płatności',
  downloads: 'Pliki do pobrania',
  sessions: 'Sesje i koszyk',
  analytics: 'Analityka WooCommerce',
};

export const WOO_DECISION_PL: Readonly<Record<WooDecision, string>> = {
  nothing_found: 'nic nie znaleziono',
  erase_candidate: 'kandydat do usunięcia',
  retain_candidate: 'kandydat do zachowania',
  not_covered: 'poza zasięgiem raportu',
  person_decides: 'decyduje człowiek',
};

export const WOO_REASON_PL: Readonly<Record<WooPlanReason, string>> = {
  identity_not_confirmed: 'nie potwierdzono, kto składa wniosek',
  request_date_missing: 'nie podano daty wniosku, więc nie wiadomo, czy raport jest aktualny',
  report_predates_request: 'raport jest starszy niż wniosek; zrób nowy',
  request_not_linked: 'nie potwierdzono, że raport dotyczy tego wniosku',
  matched_by_account_id: 'powiązano z potwierdzonym kontem',
  linked_to_matched_orders: 'powiązano z odnalezionymi zamówieniami',
  account_not_confirmed: 'nie potwierdzono konta tej osoby',
  account_exists_not_confirmed:
    'istnieje konto z tym adresem; sprawdź, czy należy do tej osoby, i zrób nowy raport',
  account_shared_in_network: 'konto jest wspólne dla wszystkich witryn w sieci WordPress',
  zero_result_email_only: 'szukano tylko po e-mailu; brak wyników nie dowodzi braku danych',
  email_only_match: 'łączy je tylko e-mail, a to nie dowodzi, że chodzi o tę osobę',
  shared_email_possible: 'z tego adresu może korzystać kilka osób',
  shared_email_not_checked: 'nie sprawdzono, czy z adresu korzysta kilka osób',
  old_email_possible: 'na koncie mogły być inne adresy e-mail; zapytaj o nie i zrób nowy raport',
  guest_orders_email_only: 'są zamówienia bez konta, powiązane tylko adresem e-mail',
  measured_zero: 'sprawdzono, liczba rekordów wynosi zero',
  count_not_measured: 'nie policzono; to nie znaczy, że danych nie ma',
  count_has_limits: 'liczba może być niepełna',
  storage_unknown: 'nie rozpoznano miejsca przechowywania zamówień',
  second_copy_unknown: 'druga kopia zamówień w bazie może zawierać inne dane',
  refund_without_order: 'zwrot bez odnalezionego zamówienia tej osoby',
  records_without_order: 'rekordy bez odnalezionego zamówienia tej osoby',
  follows_orders_decision: 'zależy od decyzji o zamówieniach',
  closed_orders_retention:
    'zakończone zamówienia zwykle mają dokumenty księgowe; podstawę musi potwierdzić człowiek',
  partially_restricted_orders: 'część zamówień może podlegać zachowaniu, a część nie',
  claims_period_running: 'trwa okres na reklamacje lub zwroty ustalony przez sklep',
  claims_period_not_set: 'sklep nie podał okresu na reklamacje i zwroty',
  claims_period_differs: 'raport liczono dla innego okresu reklamacji niż w regułach sklepu',
  open_orders: 'są zamówienia w realizacji',
  open_orders_not_checked: 'nie wiadomo, czy są zamówienia w realizacji',
  extension_order_types: 'rozszerzenie ma własne zamówienia, na przykład trwającą subskrypcję',
  extension_names_omitted:
    'pominięto nietypowe nazwy rozszerzeń; któreś z nich może mieć własne zamówienia',
  trashed_orders: 'są zamówienia w koszu o nieznanym wcześniejszym statusie',
  unknown_order_status: 'są zamówienia ze statusem dodanym przez rozszerzenie',
  no_restriction_found: 'raport nie wskazał ograniczeń',
  third_party_risk: 'treść może dotyczyć innych osób; ktoś musi ją przeczytać',
  extension_exporter_available:
    'rozszerzenie zgłasza własne narzędzie prywatności; sprawdź je osobno',
  extension_without_exporter: 'rozszerzenie nie zgłasza eksportu danych; zapytaj jego dostawcę',
  extension_data_not_countable: 'rozszerzenie może trzymać dane i nigdzie tego nie zgłaszać',
};

/** Only limits of the whole report; limits of a group are explained by its reason. */
const LIMIT_PL: Partial<Record<WooLimit, string>> = {
  other_sites_not_checked: 'inne witryny w tej sieci WordPress',
  second_copy_not_checked: 'druga kopia zamówień w bazie sklepu',
  anonymised_orders_not_attributable:
    'zamówienia zanonimizowane wcześniej (nie da się ich już przypisać do osoby)',
  unregistered_statuses_not_checked: 'zamówienia ze statusem po wyłączonym rozszerzeniu',
  stock_notifications_not_counted: 'powiadomienia o dostępności produktu',
  shopper_lists_not_counted: 'zapisane listy zakupów na koncie',
  coupon_usage_not_counted: 'adresy e-mail zapisane przy użyciu kuponów',
  reviews_not_counted: 'opinie i komentarze',
  logs_not_checked: 'dzienniki zdarzeń',
  backups_not_checked: 'kopie zapasowe',
  recipients_not_checked: 'kurierzy, płatności, faktury, newsletter i inni odbiorcy danych',
};

/**
 * What the shop already has and what this plan adds. Facts about WordPress and WooCommerce come
 * from research/woocommerce (WooCommerce 11.3.2, WordPress 7.2).
 */
const COMPARISON = [
  'Co już potrafi WordPress z WooCommerce:',
  '  - przyjąć wniosek i potwierdzić go e-mailem,',
  '  - wyeksportować dane do pliku ZIP (menu Narzędzia),',
  '  - usunąć lub zanonimizować dane (menu Narzędzia). Nie pokazuje wcześniej, co zmieni,',
  '    a danych w zamówieniach domyślnie nie rusza.',
  'Co dodaje Stonekeep:',
  '  - podgląd przed usunięciem: liczby, bez wartości i bez zmian w sklepie,',
  '  - osobno konto, zamówienia gościa i cudze konto z tym samym adresem,',
  '  - konflikt usunięcia z zachowaniem danych oraz to, czego nie sprawdzono.',
].join('\n');

const recordCount = (n: number | null): string => (n === null ? 'nie policzono' : String(n));

export function renderWooPlanPl(plan: WooPlan): string {
  const lines = [
    'Plan dla wniosku o usunięcie danych: WooCommerce',
    `Sklep: ${plan.shopId}`,
    `Raport: ${plan.reportId} z ${plan.reportCreatedAt}`,
    `Wniosek: ${plan.requestRef ?? 'brak numeru w raporcie'}`,
  ];
  if (!plan.requestLinked)
    lines.push(
      'UWAGA: nie potwierdzono, że raport dotyczy tego wniosku. Sprawdź to, zanim użyjesz planu.',
    );
  lines.push(
    '',
    'To jest plan. Nic nie zostało zmienione ani usunięte.',
    'Wtyczka licząca dane: sprawdzona na sklepie z danymi testowymi, NIEPRZETESTOWANE na żywym sklepie. Porównaj liczby z panelem sklepu.',
  );

  const rows = [...plan.sections, ...plan.additional];
  const name = rows.reduce((w, r) => Math.max(w, WOO_SECTION_PL[r.id].length), -Infinity);
  const decision = rows.reduce(
    (w, r) => Math.max(w, WOO_DECISION_PL[r.decision].length),
    -Infinity,
  );
  const print = (list: readonly (typeof rows)[number][]): void => {
    for (const r of list) {
      lines.push(
        `  ${WOO_SECTION_PL[r.id].padEnd(name)}  ${WOO_DECISION_PL[r.decision].padEnd(decision)}  ${recordCount(r.count)}`,
      );
      for (const reason of [r.reason, ...r.otherReasons])
        lines.push(`  ${' '.repeat(name)}  - ${WOO_REASON_PL[reason]}`);
    }
  };
  lines.push('');
  print(plan.sections);
  lines.push('', 'Pozostałe dane z raportu:');
  print(plan.additional);

  const { exporters, erasers, orderTypes, omittedNames } = plan.unrecognised;
  const names = [...new Set([...exporters, ...erasers, ...orderTypes])];
  if (names.length > 0) lines.push('', `Rozszerzenia do sprawdzenia: ${names.join(', ')}`);
  const { fields = [], tables = [] } = plan.unrecognised;
  if (fields.length > 0)
    lines.push(
      '',
      `Pola dodane przez rozszerzenia, których nikt nie policzył: ${fields.join(', ')}`,
    );
  if (tables.length > 0)
    lines.push(
      `Tabele rozszerzeń, w których mogą być dane tej osoby (nie sprawdzono): ${tables.join(', ')}`,
    );
  if (omittedNames > 0)
    lines.push(
      `Nazwy rozszerzeń, których nie pokazano: ${omittedNames}. Sprawdź je w panelu sklepu.`,
    );
  if (plan.retentionBasis !== null)
    lines.push('', `Podstawa zachowania podana przez sklep: ${plan.retentionBasis}`);

  if (plan.notChecked.length > 0) {
    lines.push('', 'Do sprawdzenia poza raportem:');
    for (const l of plan.notChecked) lines.push(`  - ${LIMIT_PL[l] ?? l}`);
  }
  lines.push(
    '',
    'Wniosek pozostaje otwarty. Zamyka go człowiek po sprawdzeniu wszystkich punktów.',
    'Plan obejmuje jeden sklep. Dla każdego sklepu zrób osobny raport i osobny plan.',
    'Po usunięciu danych w WooCommerce zrób nowy raport: przy więcej niż 10 zamówieniach',
    'WooCommerce 11.3.2 może część pominąć (zgłoszenie #70568).',
    '',
    COMPARISON,
  );
  return `${lines.join('\n')}\n`;
}

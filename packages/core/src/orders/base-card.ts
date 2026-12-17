import type { ManualCard } from './types.js';

/**
 * Base.com is handled by a manual card, not an adapter: the official API documents an exact-id read
 * (`getOrders` with `order_id`), but whether a token can be limited to read-only is not proven
 * (research/orders/base.md). A card says where the check was made, who is responsible and what to
 * look at. It holds an order id and instructions, never customer data.
 */
export interface BaseCard {
  system: 'base';
  orderId: string;
  /** Seller account the card covers; one card per account when Base has several. */
  accountId?: string;
  /** Where the information comes from. */
  source: string;
  /** Role responsible for the check; a card without it is incomplete. */
  role: string;
  checks: string[];
  where: string[];
  limits: string[];
}

export const BASE_CARD_PL = {
  source: 'panel Base.com, widok zamówienia po numerze',
  checks: [
    'Czy zamówienie o tym numerze istnieje (numer sklepu, numer zewnętrzny, numer w Base).',
    'Czy to zamówienie techniczne lub scalone (pole „zamówienie techniczne”, scalenie zamówień).',
    'Czy zamówienie zostało podzielone na kilka zamówień w Base.',
    'OBOWIĄZKOWO: sprawdź też archiwum. Według polskiej pomocy Base zamówienia starsze niż 3 miesiące (w listopadzie i grudniu: 2 miesiące) trafiają tam automatycznie, a historia zamówienia, w tym wiadomości i karta transakcji, jest usuwana. Wyszukiwanie w archiwum wymaga pełnej frazy: imienia i nazwiska, pełnego e-maila, pełnego telefonu albo pełnego loginu. Numeru zamówienia artykuł nie wymienia jako kryterium, więc ustal na koncie, czy da się po nim szukać; jeśli nie, wpisz to na karcie.',
    'Czy numer to numer sklepu, numer zewnętrzny (według strony API: numer zamówienia w sklepie, np. numer transakcji eBay lub Allegro) czy numer w Base; to różne pola.',
    'Czy do zamówienia są wystawione faktury, paragony lub zwroty.',
    'Czy zamówienie jest powiązane z kartoteką klienta (CRM).',
  ],
  where: [
    'Panel Base.com: lista zamówień, wyszukiwanie po numerze, karta zamówienia.',
    'Zakładki faktur, zwrotów i klientów przy tym zamówieniu.',
  ],
  limits: [
    'Brak wyniku, także w archiwum, nie dowodzi, że kopii nie ma. Karta bez sprawdzonego archiwum jest niepełna.',
    'Źródła: polska pomoc Base, „Archiwum zamówień” (https://base.com/pl-PL/pomoc/wiedza/archiwum-zamowien/): 3 miesiące, usuwana historia, pełna fraza; FAQ Base (https://base.com/pl-PL/pomoc/faq/zamowienia/): archiwum jako osobna baza z osobną wyszukiwarką.',
    'Karta nie służy do usuwania ani zmiany zamówień; skutki usunięcia w Base nie są udokumentowane.',
    'Do karty wpisuj numery i liczby, nie dane klienta.',
  ],
} as const;

/** `role` is required: the person responsible for the check, as a role, not a name. */
export function baseManualCard(orderId: string, role: string, accountId?: string): BaseCard {
  return {
    system: 'base',
    orderId,
    ...(accountId !== undefined ? { accountId } : {}),
    source: BASE_CARD_PL.source,
    role,
    checks: [...BASE_CARD_PL.checks],
    where: [...BASE_CARD_PL.where],
    limits: [...BASE_CARD_PL.limits],
  };
}

export function toManualCard(card: BaseCard, at: string): ManualCard {
  return {
    system: 'base',
    ...(card.accountId !== undefined ? { accountId: card.accountId } : {}),
    source: card.source,
    role: card.role,
    at,
  };
}

export function renderBaseCardPl(card: BaseCard): string {
  const list = (items: readonly string[]): string => items.map((i) => `- ${i}`).join('\n');
  return [
    `# Karta ręcznego sprawdzenia: Base.com, zamówienie ${card.orderId}`,
    '',
    ...(card.accountId !== undefined ? [`Konto Base: ${card.accountId}`] : []),
    `Źródło: ${card.source}`,
    `Odpowiedzialna rola: ${card.role.length > 0 ? card.role : 'nie wskazano (karta niepełna)'}`,
    '',
    '## Co sprawdzić',
    list(card.checks),
    '',
    '## Gdzie',
    list(card.where),
    '',
    '## Ograniczenia',
    list(card.limits),
    '',
  ].join('\n');
}

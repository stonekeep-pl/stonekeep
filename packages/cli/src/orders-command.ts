import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  StonekeepError,
  baseManualCard,
  normaliseOrderId,
  planOrder,
  renderBaseCardPl,
  type CopyReason,
  type OrderPlan,
  type OrderStop,
  type OrderWarning,
} from '@stonekeep/core';
import type { Io } from './index.js';

export interface OrdersFlags {
  /** Role responsible for the manual Base card. */
  role?: string | undefined;
  json: boolean;
}

const STATE_PL: Record<string, string> = {
  to_check: 'do sprawdzenia',
  found: 'znaleziono',
  not_found: 'nie znaleziono',
  unavailable: 'niedostępne',
  manual: 'karta ręczna',
  needs_account: 'wymaga sprawdzenia przez człowieka (niczego nie uznano za udowodnioną kopię)',
};

const REASON_PL: Record<CopyReason, string> = {
  'no-account-declared': 'nie podano konta',
  'account-not-proven': 'odwołanie nie wskazuje udowodnionego konta: wybierz konto',
  'source-not-found': 'sprzeczność: źródło nie ma tego zamówienia, a inny system je wskazuje',
  'readings-differ': 'odczyty tego samego zamówienia się różnią, żaden nie jest dowodnie nowszy',
};

const WARNING_PL: Record<OrderWarning, string> = {
  'manual-card': 'Ten system sprawdza się ręcznie, według karty (źródło i odpowiedzialna rola).',
  'manual-card-incomplete': 'Karta ręczna jest niepełna: brakuje źródła lub odpowiedzialnej roli.',
  'absence-not-proof': 'Brak wyniku nie dowodzi, że kopii nie ma.',
  'history-unavailable': 'Historia tego zamówienia jest niedostępna u dostawcy (zbyt stare).',
  'duplicate-event': 'To samo zdarzenie przyszło dwa razy; policzono je raz.',
  'status-changed': 'Status zmienił się po odczycie; sprawdź aktualny stan przed działaniem.',
  'merged-order': 'Zamówienie powstało ze scalenia: wskazano inne zamówienie źródłowe.',
  'split-order': 'Zamówienie zostało podzielone na kilka zamówień.',
  'shared-shipment': 'Wspólna przesyłka z innym zamówieniem.',
  'related-order-not-read': 'Powiązanego zamówienia nie odczytano; to osobne zamówienie.',
  'unlinked-order-ignored': 'Pominięto zamówienie bez jawnego powiązania z podanym numerem.',
  'masked-email-no-link': 'Taki sam zamaskowany e-mail nie łączy zamówień.',
  'email-not-identity': 'Taki sam e-mail nie wystarcza do uznania zamówień za jedną sprawę.',
  'order-number-not-unique':
    'Numer występuje na kilku kontach albo odwołanie nie wskazuje konta: ustal, o które konto chodzi.',
  'order-id-normalised': 'Z numeru usunięto spacje na początku lub końcu.',
  'order-id-leading-zeros': 'Numer ma zera wiodące: 123 i 000123 to różne zamówienia.',
  'response-fields-ignored': 'Pominięto nieznane lub niepoprawne pola w odpowiedzi.',
  'response-invalid': 'Odpowiedź systemu była niepoprawna i nie została użyta.',
  'write-request-ignored': 'Prośbę o zapis zignorowano; narzędzie niczego nie zapisuje.',
  'order-version-newest':
    'Odczyty tego samego zamówienia się różniły; użyto najnowszego według daty wersji.',
  'order-readings-differ':
    'Odczyty tego samego zamówienia się różnią i nie da się wskazać nowszego: żadnej wersji nie uznano za udowodnioną, sprawdź ręcznie; jeśli dotyczy zamówień powiązanych z żądaniem, liczby nie podajemy.',
};

const STOP_PL: Record<OrderStop, string> = {
  'seller-account-mismatch': 'konto sprzedawcy spoza konfiguracji; niczego nie pokazano',
  'invalid-order-id': 'niepoprawny numer zamówienia; nic nie odczytano',
};

const NEXT_PL: Record<OrderStop, string> = {
  'seller-account-mismatch':
    'wskaż konto sprzedawcy z konfiguracji (scope) i uruchom ponownie; obcego konta nie sprawdzamy.',
  'invalid-order-id':
    'popraw numer zamówienia (bez znaków sterujących i ukośników) i uruchom ponownie.',
};

/** Identifiers, states and counts only; no order content is ever printed. Codes stay in JSON. */
export function renderPlanPl(plan: OrderPlan): string {
  const lines = [`Zamówienie: ${plan.orderId ?? 'niepoprawny numer'}`];
  if (plan.stop !== undefined && plan.copies.length === 0) {
    // Nothing was checked: say so and what to do, instead of counts that would read as results.
    lines.push(`STOP: ${STOP_PL[plan.stop]}`);
    lines.push('Żaden z systemów nie został sprawdzony; to nie jest wynik „brak zamówienia”.');
    lines.push(`Co dalej: ${NEXT_PL[plan.stop]}`);
    lines.push('Zapisy: 0 (narzędzie tylko planuje i raportuje)');
    return `${lines.join('\n')}\n`;
  }
  if (plan.stop === 'seller-account-mismatch') {
    // Part of the answer came from an account outside the configuration: that part is dropped.
    lines.push('STOP: odpowiedź z konta spoza konfiguracji pominięto; poniżej tylko Twoje konta');
  } else if (plan.stop !== undefined) lines.push(`STOP: ${STOP_PL[plan.stop]}`);
  for (const c of plan.copies) {
    const where = c.accountId !== undefined ? ` [${c.accountId}]` : '';
    const why = c.reason !== undefined ? `; ${REASON_PL[c.reason]}` : '';
    lines.push(
      `- ${c.system}${where}: ${STATE_PL[c.state]}${c.orderRef ? ` (${c.orderRef})` : ''}${why}`,
    );
  }
  lines.push(
    plan.distinctOrders === null
      ? 'Różne zamówienia: nie da się policzyć, bo odczyty są sprzeczne'
      : `Różne zamówienia (z dowodów): ${plan.distinctOrdersAtLeast === true ? 'co najmniej ' : ''}${plan.distinctOrders}`,
  );
  lines.push(`Osoby: ${plan.people ?? 'nie ustalono'}`);
  for (const w of plan.warnings) lines.push(`Uwaga: ${WARNING_PL[w]}`);
  lines.push('Zapisy: 0 (narzędzie tylko planuje i raportuje)');
  return `${lines.join('\n')}\n`;
}

/**
 * `stonekeep zamowienia plan <plik.json>` plans and reconciles from a file; `stonekeep zamowienia
 * karta <numer> --role <rola>` prints the manual Base card. Offline: no provider is called here.
 * Exit 1 when the plan stops.
 */
export function runOrdersCommand(args: readonly string[], flags: OrdersFlags, io: Io): number {
  const [sub, arg, ...extra] = args;
  if (arg === undefined || extra.length > (sub === 'karta' || sub === 'card' ? 1 : 0))
    throw new StonekeepError(
      'CONFIG',
      'usage: stonekeep zamowienia plan <plik.json> | karta <numer> [konto] --role <rola>',
    );
  if (sub === 'plan') {
    let value: unknown;
    try {
      value = JSON.parse(readFileSync(resolve(io.cwd, arg), 'utf8').replace(/^\uFEFF/, ''));
    } catch {
      // The parser message can quote the content.
      throw new StonekeepError('CONFIG', 'the order plan input is not valid JSON');
    }
    const plan = planOrder(value);
    io.stdout(flags.json ? `${JSON.stringify(plan, null, 2)}\n` : renderPlanPl(plan));
    return plan.stop === undefined ? 0 : 1;
  }
  if (sub === 'karta' || sub === 'card') {
    const id = normaliseOrderId(arg).id;
    if (id === null) throw new StonekeepError('CONFIG', 'invalid order id');
    io.stdout(renderBaseCardPl(baseManualCard(id, flags.role ?? '', extra[0])));
    return 0;
  }
  throw new StonekeepError('CONFIG', 'usage: stonekeep zamowienia plan|karta ...');
}

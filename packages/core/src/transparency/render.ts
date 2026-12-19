/** Polish text for people: the proposed changes, the links, the history, the overdue tasks. */
import {
  aspectName,
  statusPl,
  type OverdueItem,
  type QueueItem,
  type QueueKind,
} from './engine.js';
import type { NoticeRecord, TransparencyState } from './store.js';

const GROUP_PL: Readonly<Record<QueueKind, string>> = {
  review: 'Ponowny przegląd pól',
  'retention-differs': 'Okres przechowywania w informacji różni się od reguł',
  'retention-no-rule': 'Informacja podaje okres, a reguły go nie mają',
  'retention-unread': 'Okresu w zdaniu nie da się odczytać',
  'recipients-differ': 'Odbiorcy w informacji różnią się od polityki i rejestru',
  'recipients-unread': 'Odbiorców w zdaniu nie da się odczytać',
  unconfirmed: 'Powiązania czekające na potwierdzenie',
  undetermined: 'Odpowiedź „nie ustalono" (sprawa otwarta)',
  unlinked: 'Pola, o których informacja nie mówi',
  'field-gone': 'Powiązania ze znikniętymi polami',
};

/** The discrepancy queue, for the terminal. */
export function renderQueuePl(notice: NoticeRecord, items: readonly QueueItem[]): string {
  if (items.length === 0) {
    return `Kolejka rozbieżności dla informacji ${notice.id}: pusta. To znaczy tylko tyle, że potwierdzone powiązania zgadzają się z plikami projektu; nie oznacza, że informacja jest kompletna ani zgodna z prawem.\n`;
  }
  const out = [
    `Kolejka rozbieżności dla informacji ${notice.id}: ${items.length} do rozstrzygnięcia`,
  ];
  let group: QueueKind | undefined;
  for (const i of items) {
    if (i.kind !== group) {
      out.push('', `${GROUP_PL[i.kind]}:`);
      group = i.kind;
    }
    out.push(`  [${i.id}] ${i.message}`);
  }
  return `${out.join('\n')}\n`;
}

/**
 * Proposed changes of the notice, as a Markdown document to hand to whoever edits the notice. It
 * proposes; it does not decide, and it is not legal advice.
 */
export function renderProposalsMarkdown(
  notice: NoticeRecord,
  items: readonly QueueItem[],
  today: string,
): string {
  const out: string[] = [
    `# Propozycje zmian w informacji o przetwarzaniu danych (wersja ${notice.id})`,
    '',
    `Stan na dzień ${today}. Plik źródłowy: \`${notice.file}\`.`,
    '',
    '> To projekt do przeglądu, a nie gotowy tekst. Każdą pozycję rozstrzyga człowiek odpowiedzialny za informację. Stonekeep porównuje informację z plikami projektu i nie ocenia, czy okresy i odbiorcy są zgodni z prawem. To nie jest porada prawna.',
    '',
  ];
  if (items.length === 0) {
    out.push('Brak pozycji do rozstrzygnięcia.', '');
    return out.join('\n');
  }
  out.push(`Pozycji do rozstrzygnięcia: ${items.length}.`, '');
  let group: QueueKind | undefined;
  let n = 0;
  for (const i of items) {
    if (i.kind !== group) {
      out.push(`## ${GROUP_PL[i.kind]}`, '');
      group = i.kind;
    }
    n += 1;
    out.push(`### ${n}. ${i.field ?? i.link ?? i.id}`, '');
    out.push(`- Co się nie zgadza: ${i.message}`);
    if (i.section !== undefined && i.section !== '')
      out.push(`- Miejsce w informacji: „${i.section}"`);
    out.push(`- Propozycja: ${i.proposal}`);
    out.push(
      `- Decyzja: ☐ przyjęto  ☐ odrzucono  ☐ nie ustalono   Rola: ________  Data: ________`,
      '',
    );
  }
  return out.join('\n');
}

export function renderLinksPl(state: TransparencyState, only?: string): string {
  const links = state.links.filter((l) => only === undefined || l.notice === only);
  if (links.length === 0)
    return 'Brak powiązań. Zaimportuj informację z odwołaniami do pól (`tabela.kolumna`).\n';
  const out: string[] = [];
  for (const l of links) {
    const notice = state.notices.find((n) => n.id === l.notice);
    const s = notice?.statements.find((x) => x.id === l.statement);
    out.push(
      `[${l.id}] ${statusPl(l.status).toUpperCase()}  pole ${l.field}  (${aspectName(l.aspect)}, wersja ${l.notice}, zdanie ${l.statement}${l.origin === 'human' ? ', dodane przez człowieka' : ''})`,
    );
    if (s !== undefined)
      out.push(`    „${s.text.length > 140 ? `${s.text.slice(0, 137)}...` : s.text}"`);
    if (l.by !== undefined) out.push(`    decyzja: rola ${l.by}, ${l.on ?? ''}`);
    if (l.note !== undefined) out.push(`    uwaga: ${l.note}`);
  }
  const open = links.filter((l) => l.status === 'proposed' || l.status === 'undetermined').length;
  out.push('', `Razem: ${links.length}, otwartych (do potwierdzenia lub „nie ustalono"): ${open}`);
  return `${out.join('\n')}\n`;
}

export function renderHistoryPl(state: TransparencyState): string {
  if (state.history.length === 0) return 'Historia decyzji jest pusta.\n';
  return `${state.history
    .map(
      (h) =>
        `${String(h.seq).padStart(3, ' ')}. ${h.at}  ${h.role}  ${h.action}  ${h.target}: ${h.previous === null ? '(nowe)' : h.previous} -> ${h.next}${h.note !== undefined ? `  [${h.note}]` : ''}`,
    )
    .join('\n')}\n`;
}

export function renderOverduePl(items: readonly OverdueItem[], today: string): string {
  if (items.length === 0) {
    return `Zaległe zadania na dzień ${today}: brak. Sprawdzono tylko terminy zapisane w plikach projektu (reviewBy, expiresOn, terminy przeglądów).\n`;
  }
  return `${[`Zaległe zadania na dzień ${today}: ${items.length}`, ...items.map((i) => `  - ${i.message}`)].join('\n')}\n`;
}

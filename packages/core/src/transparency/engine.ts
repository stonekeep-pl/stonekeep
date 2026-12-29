/**
 * Operations on the transparency state. Each one takes the state, returns a new one and writes
 * nothing: the caller saves the file once the whole operation succeeded, so an error leaves the
 * old file untouched.
 *
 * Rules that hold everywhere here:
 *  - a link is proposed only from a reference the author of the notice wrote; never from the name
 *    of a field;
 *  - a link counts only after a person confirmed it (`confirmed`), and the person's role and the
 *    time are kept; the answer "nie ustalono" (`undetermined`) is allowed and stays open;
 *  - a decision is never overwritten silently: changing one needs a reason, and the old value stays
 *    in the history.
 */
import { createHash } from 'node:crypto';
import { StonekeepError } from '../errors.js';
import { dateInZone } from '../dsar/calendar.js';
import type { DataMap } from '../types.js';
import { diffNotices, valueAspect } from './diff.js';
import {
  fold,
  parseNotice,
  periodPl,
  sameRecipient,
  type Aspect,
  type NoticeFormat,
} from './notice-parse.js';
import {
  recipientsFingerprint,
  retentionFingerprint,
  type DatedItem,
  type FieldFacts,
} from './sources.js';
import {
  findNotice,
  latestNotice,
  record,
  type LinkStatus,
  type NoticeLink,
  type NoticeRecord,
  type StoredReview,
  type StoredReviewReason,
  type TransparencyState,
} from './store.js';

export const todayOf = (now: Date): string => dateInZone(now.toISOString());

const hash8 = (text: string): string => createHash('sha1').update(text).digest('hex').slice(0, 8);
export const linkId = (notice: string, statement: string, field: string, aspect: Aspect): string =>
  `L-${hash8(`${notice}|${statement}|${field}|${aspect}`)}`;

export type FactsByField = Readonly<Record<string, FieldFacts>>;

const STATUS_PL: Readonly<Record<LinkStatus, string>> = {
  proposed: 'do potwierdzenia',
  confirmed: 'potwierdzone',
  rejected: 'odrzucone',
  undetermined: 'nie ustalono',
};
export const statusPl = (s: LinkStatus): string => STATUS_PL[s];

const ASPECT_PL: Readonly<Record<Aspect, string>> = {
  purpose: 'cel',
  recipients: 'odbiorcy',
  retention: 'okres przechowywania',
  legalBasis: 'podstawa prawna',
  other: 'inne',
};
export const aspectName = (a: Aspect): string => ASPECT_PL[a];

const clone = (s: TransparencyState): TransparencyState => structuredClone(s);

function isCalendarDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const t = Date.parse(`${value}T00:00:00Z`);
  return !Number.isNaN(t) && new Date(t).toISOString().slice(0, 10) === value;
}

export function checkDate(value: string, flag: string): string {
  if (!isCalendarDate(value)) {
    throw new StonekeepError(
      'CONFIG',
      `${flag} musi być datą kalendarzową RRRR-MM-DD, a jest „${value}".`,
    );
  }
  return value;
}

// ---------------------------------------------------------------------------
// Import

export interface ImportInput {
  label: string;
  /** Path as the user wrote it; kept to say where the version came from. */
  file: string;
  format: NoticeFormat;
  text: string;
  map: DataMap;
  now: Date;
  role: string;
}

export interface ImportResult {
  state: TransparencyState;
  notice: NoticeRecord;
  proposals: number;
  /** References the author wrote that are not in the data map. */
  unknownRefs: { statement: string; ref: string }[];
  /** Fields that a change between this version and the previous one sends to review. */
  reviewed: string[];
  previous?: string;
}

function resolveRef(map: DataMap, ref: string): string[] {
  if (map.fields.some((f) => f.id === ref)) return [ref];
  if (!ref.includes('.')) {
    return map.fields.filter((f) => fold(f.entity) === fold(ref)).map((f) => f.id);
  }
  return [];
}

function openReview(
  state: TransparencyState,
  now: Date,
  role: string,
  field: string,
  reason: StoredReviewReason,
  detail: string,
  extra: { due?: string } = {},
): boolean {
  const open = state.reviews.find(
    (r) => r.field === field && r.reason === reason && r.closedOn === undefined,
  );
  if (open !== undefined) {
    if (!open.detail.includes(detail)) open.detail = `${open.detail} | ${detail}`;
    return false;
  }
  const review: StoredReview = {
    id: `R-${state.reviews.length + 1}`,
    field,
    reason,
    openedOn: todayOf(now),
    detail,
    ...(extra.due !== undefined ? { due: extra.due } : {}),
  };
  state.reviews.push(review);
  record(state, now, role, 'otwarto-przegląd', `${field} (${review.id})`, null, reason, detail);
  return true;
}

export function importNotice(base: TransparencyState, input: ImportInput): ImportResult {
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,39}$/.test(input.label)) {
    throw new StonekeepError(
      'CONFIG',
      'Oznaczenie wersji (--release) ma mieć do 40 znaków: litery, cyfry, kropkę, myślnik lub podkreślenie, np. 2026-03.',
    );
  }
  if (base.notices.some((n) => n.id === input.label)) {
    throw new StonekeepError(
      'CONFIG',
      `Wersja „${input.label}" jest już zaimportowana. Użyj nowego oznaczenia wersji; wcześniejsze wersje zostają w historii.`,
    );
  }
  if (input.map.fields.length === 0) {
    throw new StonekeepError(
      'DATAMAP',
      'Mapa danych nie ma żadnych pól, więc nie ma z czym powiązać informacji.',
    );
  }
  const statements = parseNotice(input.text, input.format);
  const state = clone(base);
  const previous = latestNotice(state);
  const notice: NoticeRecord = {
    id: input.label,
    file: input.file,
    format: input.format,
    sha256: createHash('sha256').update(input.text).digest('hex'),
    importedOn: todayOf(input.now),
    statements,
  };
  state.notices.push(notice);

  const unknownRefs: ImportResult['unknownRefs'] = [];
  const add = (statement: string, field: string, aspect: Aspect, note?: string): boolean => {
    const id = linkId(notice.id, statement, field, aspect);
    const existing = state.links.find((l) => l.id === id);
    if (existing !== undefined) {
      // proposed from the author's reference already: add what is known from the earlier version
      if (note !== undefined && existing.note === undefined) existing.note = note;
      return false;
    }
    state.links.push({
      id,
      notice: notice.id,
      statement,
      field,
      aspect,
      status: 'proposed',
      origin: 'tool',
      ...(note !== undefined ? { note } : {}),
    });
    return true;
  };
  let proposals = 0;
  for (const s of statements) {
    for (const ref of s.refs) {
      const fields = resolveRef(input.map, ref);
      if (fields.length === 0) unknownRefs.push({ statement: s.id, ref });
      for (const f of fields) if (add(s.id, f, s.kind)) proposals += 1;
    }
  }

  const reviewed = new Set<string>();
  if (previous !== undefined) {
    const diff = diffNotices(previous, notice);
    const newIds = new Set(statements.map((s) => s.id));
    for (const l of state.links.filter(
      (x) => x.notice === previous.id && x.status === 'confirmed',
    )) {
      const note = `w wersji ${previous.id} potwierdzone (rola ${l.by ?? '?'}); potwierdź jeszcze raz dla wersji ${notice.id}`;
      if (newIds.has(l.statement)) {
        if (add(l.statement, l.field, l.aspect, `${note}; treść zdania bez zmian`)) proposals += 1;
        continue;
      }
      const change = diff.changed.find((c) => c.from.id === l.statement);
      if (change !== undefined) {
        if (add(change.to.id, l.field, l.aspect, `${note}; zdanie zmienione`)) proposals += 1;
        const what = valueAspect(change);
        if (what !== undefined && what === l.aspect) {
          const detail =
            what === 'retention'
              ? `informacja ${notice.id}: okres ${change.from.periods.map(periodPl).join(', ') || 'brak'} -> ${change.to.periods.map(periodPl).join(', ') || 'brak'}`
              : `informacja ${notice.id}: odbiorcy ${[
                  change.recipientsAdded.length > 0
                    ? `dodani: ${change.recipientsAdded.join(', ')}`
                    : '',
                  change.recipientsRemoved.length > 0
                    ? `usunięci: ${change.recipientsRemoved.join(', ')}`
                    : '',
                ]
                  .filter((x) => x !== '')
                  .join('; ')}`;
          if (
            openReview(
              state,
              input.now,
              input.role,
              l.field,
              what === 'retention' ? 'notice-retention' : 'notice-recipients',
              detail,
            )
          )
            reviewed.add(l.field);
        }
      } else if (l.aspect === 'retention' || l.aspect === 'recipients') {
        const detail = `informacja ${notice.id}: zdanie o ${l.aspect === 'retention' ? 'okresie przechowywania' : 'odbiorcach'} zniknęło`;
        if (
          openReview(
            state,
            input.now,
            input.role,
            l.field,
            l.aspect === 'retention' ? 'notice-retention' : 'notice-recipients',
            detail,
          )
        )
          reviewed.add(l.field);
      }
    }
  }
  if (previous !== undefined) {
    // a new sentence about recipients or periods, for a field the earlier version already described
    const before = state.links.filter((x) => x.notice === previous.id && x.status === 'confirmed');
    for (const s of diffNotices(previous, notice).added) {
      const what =
        s.kind === 'recipients' && s.recipients.length > 0
          ? 'recipients'
          : s.kind === 'retention' && s.periods.length > 0
            ? 'retention'
            : undefined;
      if (what === undefined) continue;
      const fields = new Set(s.refs.flatMap((r) => resolveRef(input.map, r)));
      for (const field of fields) {
        if (!before.some((l) => l.field === field && l.aspect === what)) continue;
        const detail =
          what === 'retention'
            ? `informacja ${notice.id}: nowe zdanie o okresie ${s.periods.map(periodPl).join(', ')}`
            : `informacja ${notice.id}: nowi odbiorcy ${s.recipients.join(', ')}`;
        if (
          openReview(
            state,
            input.now,
            input.role,
            field,
            what === 'retention' ? 'notice-retention' : 'notice-recipients',
            detail,
          )
        )
          reviewed.add(field);
      }
    }
  }
  record(
    state,
    input.now,
    input.role,
    'import-informacji',
    notice.id,
    previous?.id ?? null,
    `${statements.length} zdań, ${proposals} propozycji powiązań do potwierdzenia`,
    input.file,
  );
  return {
    state,
    notice,
    proposals,
    unknownRefs,
    reviewed: [...reviewed].sort(),
    ...(previous !== undefined ? { previous: previous.id } : {}),
  };
}

// ---------------------------------------------------------------------------
// Decisions

export function findLink(state: TransparencyState, id: string): NoticeLink {
  const link = state.links.find((l) => l.id === id);
  if (link === undefined) {
    throw new StonekeepError(
      'CONFIG',
      `Nie ma powiązania „${id}". Lista: stonekeep przejrzystosc powiazania`,
    );
  }
  return link;
}

const describeLink = (l: NoticeLink): string =>
  `${l.id} (${l.field}, ${aspectName(l.aspect)}, wersja ${l.notice}, zdanie ${l.statement})`;

function snapshot(facts: FactsByField, field: string, today: string, by: string) {
  const f = facts[field];
  return {
    retention: retentionFingerprint(f),
    recipients: recipientsFingerprint(f),
    reviewedOn: today,
    by,
  };
}

export interface DecideInput {
  id: string;
  to: Exclude<LinkStatus, 'proposed'>;
  role: string;
  now: Date;
  note?: string | undefined;
  /** Replace an earlier decision. Needs a note. */
  change?: boolean | undefined;
  facts: FactsByField;
}

export interface DecideResult {
  state: TransparencyState;
  link: NoticeLink;
  unchanged: boolean;
}

export function decideLink(base: TransparencyState, input: DecideInput): DecideResult {
  const state = clone(base);
  const link = findLink(state, input.id);
  if (link.status === input.to) return { state: base, link, unchanged: true };
  if (link.status !== 'proposed') {
    if (input.change !== true || (input.note ?? '').trim() === '') {
      throw new StonekeepError(
        'CONFIG',
        `Powiązanie ${describeLink(link)} ma już decyzję „${statusPl(link.status)}" (rola ${link.by ?? '?'}, ${link.on ?? '?'}). Nowa decyzja „${statusPl(input.to)}" jest z nią sprzeczna. Aby ją zmienić, podaj --zmien i powód: --reason "...". Poprzednia decyzja zostanie w historii.`,
      );
    }
  }
  if (input.to === 'confirmed') {
    const notice = findNotice(state, link.notice);
    const mine = notice.statements.find((s) => s.id === link.statement);
    if (link.aspect === 'retention' && mine !== undefined && mine.periods.length > 0) {
      const clash = state.links.find((o) => {
        if (o.id === link.id || o.notice !== link.notice || o.field !== link.field) return false;
        if (o.aspect !== 'retention' || o.status !== 'confirmed') return false;
        const other = notice.statements.find((s) => s.id === o.statement);
        return (
          other !== undefined &&
          other.periods.length > 0 &&
          [...other.periods].sort().join() !== [...mine.periods].sort().join()
        );
      });
      if (clash !== undefined) {
        throw new StonekeepError(
          'CONFIG',
          `Sprzeczne decyzje: pole ${link.field} ma już potwierdzony inny okres przechowywania w tej wersji informacji (${describeLink(clash)}). Odrzuć jedno z powiązań (stonekeep przejrzystosc odrzuc <id>) albo wyjaśnij różnicę w informacji.`,
        );
      }
    }
  }
  const previous = link.status;
  link.status = input.to;
  link.by = input.role;
  link.on = todayOf(input.now);
  if (input.note !== undefined && input.note.trim() !== '') link.note = input.note.trim();
  record(
    state,
    input.now,
    input.role,
    'decyzja-powiązanie',
    describeLink(link),
    statusPl(previous),
    statusPl(input.to),
    input.note,
  );
  if (input.to === 'confirmed' && state.baselines[link.field] === undefined) {
    state.baselines[link.field] = snapshot(input.facts, link.field, todayOf(input.now), input.role);
    record(
      state,
      input.now,
      input.role,
      'stan-odniesienia',
      link.field,
      null,
      'zapisano okres przechowywania i odbiorców z plików projektu',
    );
  }
  return { state, link, unchanged: false };
}

export interface AddLinkInput {
  notice: string;
  statement: string;
  field: string;
  aspect?: Aspect | undefined;
  role: string;
  now: Date;
  map: DataMap;
  facts: FactsByField;
  note?: string | undefined;
}

/** A link a person adds by hand: the person is the one who confirms it. */
export function addLink(base: TransparencyState, input: AddLinkInput): DecideResult {
  const notice = findNotice(base, input.notice);
  const statement = notice.statements.find((s) => s.id === input.statement);
  if (statement === undefined) {
    throw new StonekeepError(
      'CONFIG',
      `Wersja ${notice.id} nie ma zdania „${input.statement}". Identyfikatory zdań: stonekeep przejrzystosc zdania ${notice.id}`,
    );
  }
  const ids = input.map.fields.map((f) => f.id);
  const fields = ids.includes(input.field) ? [input.field] : resolveRef(input.map, input.field);
  if (fields.length !== 1) {
    throw new StonekeepError(
      'CONFIG',
      `Nieznane pole „${input.field}": nie ma go w mapie danych. ${fields.length > 1 ? 'To nazwa tabeli, podaj pole w postaci tabela.kolumna.' : `Pola w mapie: ${ids.slice(0, 8).join(', ')}${ids.length > 8 ? ', ...' : ''}`}`,
    );
  }
  const field = fields[0] as string;
  if (input.aspect === undefined && statement.kind === 'other') {
    throw new StonekeepError(
      'CONFIG',
      'To zdanie nie jest w sekcji o celu, odbiorcach, okresie ani podstawie. Podaj, czego dotyczy: --rodzaj cel|odbiorcy|okres|podstawa|inne.',
    );
  }
  const aspect = input.aspect ?? statement.kind;
  const id = linkId(notice.id, statement.id, field, aspect);
  const state = clone(base);
  if (!state.links.some((l) => l.id === id)) {
    state.links.push({
      id,
      notice: notice.id,
      statement: statement.id,
      field,
      aspect,
      status: 'proposed',
      origin: 'human',
    });
  }
  return decideLink(state, {
    id,
    to: 'confirmed',
    role: input.role,
    now: input.now,
    note: input.note,
    facts: input.facts,
    change: false,
  });
}

// ---------------------------------------------------------------------------
// Reviews

export interface LiveChange {
  field: string;
  reason: 'source-retention' | 'source-recipients';
  detail: string;
}

const fingerprintPl = (f: string): string => {
  const [rule, norm] = f.split(':');
  return norm !== undefined ? `${periodPl(norm)} (${rule})` : f;
};

/** Fields whose retention rules or recipients differ from what a person last reviewed. */
export function liveChanges(state: TransparencyState, facts: FactsByField): LiveChange[] {
  const out: LiveChange[] = [];
  for (const [field, base] of Object.entries(state.baselines)) {
    const f = facts[field];
    if (f === undefined) continue; // the field is gone from the map: reported separately
    const nowR = retentionFingerprint(f);
    if (nowR.join('|') !== [...base.retention].join('|')) {
      out.push({
        field,
        reason: 'source-retention',
        detail: `okres przechowywania w regułach: ${base.retention.map(fingerprintPl).join(', ') || 'brak reguły'} -> ${nowR.map(fingerprintPl).join(', ') || 'brak reguły'}`,
      });
    }
    const nowC = recipientsFingerprint(f);
    if (nowC.join('|') !== [...base.recipients].join('|')) {
      const added = nowC.filter((x) => !base.recipients.includes(x));
      const removed = base.recipients.filter((x) => !nowC.includes(x));
      out.push({
        field,
        reason: 'source-recipients',
        detail: `odbiorcy w polityce i rejestrze: ${[
          added.length > 0 ? `dodani: ${added.join(', ')}` : '',
          removed.length > 0 ? `usunięci: ${removed.join(', ')}` : '',
        ]
          .filter((x) => x !== '')
          .join('; ')}`,
      });
    }
  }
  return out;
}

export const openReviews = (state: TransparencyState): StoredReview[] =>
  state.reviews.filter((r) => r.closedOn === undefined);

export interface CloseInput {
  field: string;
  role: string;
  now: Date;
  facts: FactsByField;
  map: DataMap;
  note?: string | undefined;
}

/** A person looked at the field again: close its reviews and take its present state as the new one. */
export function closeReview(base: TransparencyState, input: CloseInput): TransparencyState {
  if (!input.map.fields.some((f) => f.id === input.field)) {
    throw new StonekeepError('CONFIG', `Nieznane pole „${input.field}": nie ma go w mapie danych.`);
  }
  const state = clone(base);
  const stored = state.reviews.filter((r) => r.field === input.field && r.closedOn === undefined);
  const live = liveChanges(state, input.facts).filter((c) => c.field === input.field);
  if (stored.length === 0 && live.length === 0) {
    throw new StonekeepError('CONFIG', `Pole ${input.field} nie ma otwartego przeglądu.`);
  }
  const today = todayOf(input.now);
  for (const r of stored) {
    r.closedOn = today;
    r.closedBy = input.role;
    record(
      state,
      input.now,
      input.role,
      'zamknięto-przegląd',
      `${input.field} (${r.id})`,
      r.reason,
      'zamknięty',
      input.note,
    );
  }
  const previous = state.baselines[input.field];
  state.baselines[input.field] = snapshot(input.facts, input.field, today, input.role);
  if (live.length > 0) {
    record(
      state,
      input.now,
      input.role,
      'przegląd-zmian-w-plikach',
      input.field,
      previous !== undefined
        ? `${previous.retention.length} reguł, ${previous.recipients.length} odbiorców`
        : null,
      live.map((c) => c.detail).join('; '),
      input.note,
    );
  }
  return state;
}

export interface RestoreInput {
  backupDate: string;
  role: string;
  now: Date;
  map: DataMap;
  fields?: readonly string[] | undefined;
  due?: string | undefined;
}

/**
 * After a backup was restored, what was erased or expired since the backup can be back. Every
 * chosen field (default: all) goes to review. Nothing here knows which people were erased.
 */
export function registerRestore(
  base: TransparencyState,
  input: RestoreInput,
): { state: TransparencyState; fields: string[] } {
  const today = todayOf(input.now);
  checkDate(input.backupDate, '--kopia');
  if (input.backupDate > today) {
    throw new StonekeepError(
      'CONFIG',
      `Data kopii (${input.backupDate}) jest późniejsza niż dziś (${today}).`,
    );
  }
  if (input.due !== undefined) checkDate(input.due, '--due');
  if (input.map.fields.length === 0) {
    throw new StonekeepError(
      'DATAMAP',
      'Mapa danych nie ma żadnych pól, więc nie ma czego przeglądać.',
    );
  }
  const known = new Set(input.map.fields.map((f) => f.id));
  const fields =
    input.fields !== undefined && input.fields.length > 0 ? [...new Set(input.fields)] : [...known];
  for (const f of fields) {
    if (!known.has(f)) {
      throw new StonekeepError('CONFIG', `Nieznane pole „${f}": nie ma go w mapie danych.`);
    }
  }
  fields.sort();
  const state = clone(base);
  const detail = `przywrócono kopię zapasową z dnia ${input.backupDate}`;
  let opened = 0;
  for (const f of fields) {
    if (
      openReview(
        state,
        input.now,
        input.role,
        f,
        'restore',
        detail,
        input.due !== undefined ? { due: input.due } : {},
      )
    )
      opened += 1;
  }
  record(
    state,
    input.now,
    input.role,
    'przywrócenie-kopii',
    input.backupDate,
    null,
    `${fields.length} pól do ponownego przeglądu (nowych: ${opened})`,
  );
  return { state, fields };
}

// ---------------------------------------------------------------------------
// Queue of discrepancies

export const QUEUE_KINDS = [
  'review',
  'retention-differs',
  'retention-no-rule',
  'retention-unread',
  'recipients-differ',
  'recipients-unread',
  'unconfirmed',
  'undetermined',
  'unlinked',
  'field-gone',
] as const;
export type QueueKind = (typeof QUEUE_KINDS)[number];

export interface QueueItem {
  id: string;
  kind: QueueKind;
  field?: string;
  link?: string;
  /** What is wrong, in Polish. */
  message: string;
  /** What a person could change; the person decides. */
  proposal: string;
  section?: string;
}

export interface QueueContext {
  map: DataMap;
  facts: FactsByField;
  /** Notice the queue is about. Default: the latest one. */
  notice?: string;
}

const itemId = (kind: string, field: string | undefined, extra: string): string =>
  `Q-${hash8(`${kind}|${field ?? ''}|${extra}`)}`;

export function computeQueue(
  state: TransparencyState,
  ctx: QueueContext,
): { notice: NoticeRecord; items: QueueItem[] } {
  const notice = ctx.notice !== undefined ? findNotice(state, ctx.notice) : latestNotice(state);
  if (notice === undefined) {
    throw new StonekeepError(
      'CONFIG',
      'Nie zaimportowano jeszcze żadnej informacji. Zacznij od: stonekeep przejrzystosc import <plik> --release <oznaczenie> --role <rola>',
    );
  }
  const items: QueueItem[] = [];
  const ids = new Set(ctx.map.fields.map((f) => f.id));
  const stm = (id: string) => notice.statements.find((s) => s.id === id);
  const mine = state.links.filter((l) => l.notice === notice.id);

  for (const l of mine) {
    const s = stm(l.statement);
    if (!ids.has(l.field)) {
      items.push({
        id: itemId('field-gone', l.field, l.id),
        kind: 'field-gone',
        field: l.field,
        link: l.id,
        message: `Powiązanie ${l.id} wskazuje pole ${l.field}, którego nie ma już w mapie danych.`,
        proposal:
          'Sprawdź, czy pole zostało usunięte, czy przemianowane. Odrzuć powiązanie albo dodaj nowe do pola o nowej nazwie.',
      });
      continue;
    }
    if (l.status === 'proposed') {
      items.push({
        id: itemId('unconfirmed', l.field, l.id),
        kind: 'unconfirmed',
        field: l.field,
        link: l.id,
        message: `Powiązanie ${l.id}: zdanie ${l.statement} (${aspectName(l.aspect)}) ↔ pole ${l.field} czeka na potwierdzenie.${l.note !== undefined ? ` (${l.note})` : ''}`,
        proposal: `Potwierdź albo odrzuć: stonekeep przejrzystosc potwierdz ${l.id} --role <rola>`,
        ...(s !== undefined ? { section: s.section } : {}),
      });
    } else if (l.status === 'undetermined') {
      items.push({
        id: itemId('undetermined', l.field, l.id),
        kind: 'undetermined',
        field: l.field,
        link: l.id,
        message: `Powiązanie ${l.id}: pole ${l.field} i zdanie ${l.statement} (${aspectName(l.aspect)}) mają odpowiedź „nie ustalono". Sprawa jest otwarta.`,
        proposal: 'Ustal, czy zdanie opisuje to pole, i zapisz decyzję (potwierdz albo odrzuc).',
        ...(s !== undefined ? { section: s.section } : {}),
      });
    }
  }

  for (const f of ctx.map.fields) {
    const links = mine.filter((l) => l.field === f.id);
    const confirmed = links.filter((l) => l.status === 'confirmed');
    const facts = ctx.facts[f.id];
    if (
      confirmed.length === 0 &&
      !links.some((l) => l.status === 'undetermined' || l.status === 'proposed')
    ) {
      items.push({
        id: itemId('unlinked', f.id, notice.id),
        kind: 'unlinked',
        field: f.id,
        message: `Pole ${f.id} nie jest opisane w informacji ${notice.id} (brak potwierdzonego powiązania ze zdaniem).`,
        proposal: `Jeśli informacja powinna mówić o tym polu, dopisz zdanie z odwołaniem \`${f.id}\` albo powiąż istniejące: stonekeep przejrzystosc powiaz ${notice.id} <zdanie> ${f.id} --role <rola>. Jeśli nie powinna, zapisz odpowiedź „nie ustalono" przy powiązaniu i uzasadnij.`,
      });
    }
    const retention = confirmed.filter((l) => l.aspect === 'retention');
    if (retention.length > 0) {
      const sts = retention.map((l) => stm(l.statement)).filter((s) => s !== undefined);
      const noticeSet = [...new Set(sts.flatMap((s) => s.periods))].sort();
      const ruleSet = [...new Set((facts?.retention ?? []).map((r) => r.norm))].sort();
      const where = sts[0]?.section ?? '';
      const first = retention[0]?.id ?? '';
      if (noticeSet.length === 0) {
        items.push({
          id: itemId('retention-unread', f.id, retention.map((l) => l.id).join()),
          kind: 'retention-unread',
          field: f.id,
          link: first,
          message: `Pole ${f.id}: zdanie o okresie przechowywania nie zawiera okresu, który da się odczytać (np. „5 lat"). Porównania nie wykonano.`,
          proposal:
            'Podaj w informacji konkretny okres albo zapisz, że zależy od zdarzenia, i sprawdź to ręcznie.',
          section: where,
        });
      } else if (ruleSet.length === 0) {
        items.push({
          id: itemId('retention-no-rule', f.id, noticeSet.join()),
          kind: 'retention-no-rule',
          field: f.id,
          link: first,
          message: `Pole ${f.id}: informacja podaje okres ${noticeSet.map(periodPl).join(', ')}, a żadna reguła przechowywania nie obejmuje tego pola.`,
          proposal:
            'Dopisz regułę przechowywania z okresem, źródłem i właścicielem albo popraw informację. Okres ustala i potwierdza człowiek.',
          section: where,
        });
      } else if (noticeSet.join() !== ruleSet.join()) {
        const rules = (facts?.retention ?? []).map((r) => r.ruleId).join(', ');
        items.push({
          id: itemId('retention-differs', f.id, `${noticeSet.join()}|${ruleSet.join()}`),
          kind: 'retention-differs',
          field: f.id,
          link: first,
          message: `Pole ${f.id}: informacja podaje okres ${noticeSet.map(periodPl).join(', ')}, a reguły przechowywania (${rules}) ${ruleSet.map(periodPl).join(', ')}.`,
          proposal: `Zmień w informacji (sekcja „${where}") okres na ${ruleSet.map(periodPl).join(', ')} albo, jeśli poprawny jest okres z informacji, popraw regułę ${rules}. Decyzję podejmuje człowiek.`,
          section: where,
        });
      }
    }
    const recipients = confirmed.filter((l) => l.aspect === 'recipients');
    if (recipients.length > 0) {
      const sts = recipients.map((l) => stm(l.statement)).filter((s) => s !== undefined);
      const named = [...new Set(sts.flatMap((s) => s.recipients))];
      const none = sts.some((s) => s.noRecipients === true);
      const source = facts?.recipients ?? [];
      const where = sts[0]?.section ?? '';
      const first = recipients[0]?.id ?? '';
      if (named.length === 0 && !none) {
        items.push({
          id: itemId('recipients-unread', f.id, recipients.map((l) => l.id).join()),
          kind: 'recipients-unread',
          field: f.id,
          link: first,
          message: `Pole ${f.id}: z powiązanego zdania nie da się odczytać nazw odbiorców. Porównania nie wykonano.`,
          proposal: 'Wypisz odbiorców po przecinku albo w punktach i sprawdź to ręcznie.',
          section: where,
        });
      } else {
        const missing = source.filter((r) => !named.some((n) => sameRecipient(n, r)));
        const extra = named.filter((n) => !source.some((r) => sameRecipient(n, r)));
        if (missing.length > 0 || extra.length > 0) {
          items.push({
            id: itemId('recipients-differ', f.id, `${missing.join()}|${extra.join()}`),
            kind: 'recipients-differ',
            field: f.id,
            link: first,
            message: `Pole ${f.id}: ${[
              missing.length > 0
                ? `w polityce lub rejestrze są odbiorcy, których nie ma w informacji: ${missing.join(', ')}`
                : '',
              extra.length > 0
                ? `w informacji są odbiorcy, których nie ma w polityce ani rejestrze: ${extra.join(', ')}`
                : '',
            ]
              .filter((x) => x !== '')
              .join('; ')}.`,
            proposal: `${missing.length > 0 ? `Dopisz w informacji (sekcja „${where}"): ${missing.join(', ')}. ` : ''}${extra.length > 0 ? `Sprawdź, czy ${extra.join(', ')} naprawdę dostaje to pole; jeśli tak, dopisz do polityki (recipients) i rejestru, jeśli nie, usuń z informacji. ` : ''}Decyzję podejmuje człowiek.`,
            section: where,
          });
        }
      }
    }
  }

  const reviews = [
    ...openReviews(state).map((r) => ({
      field: r.field,
      reason: r.reason,
      detail: r.detail,
      id: r.id,
    })),
    ...liveChanges(state, ctx.facts).map((c) => ({
      field: c.field,
      reason: c.reason,
      detail: c.detail,
      id: c.reason,
    })),
  ];
  const REASON_PL: Record<string, string> = {
    restore: 'przywrócenie kopii zapasowej',
    'notice-retention': 'zmiana okresu w informacji',
    'notice-recipients': 'zmiana odbiorców w informacji',
    'source-retention': 'zmiana okresu przechowywania w regułach',
    'source-recipients': 'zmiana odbiorców w polityce lub rejestrze',
  };
  for (const r of reviews) {
    items.push({
      id: itemId('review', r.field, `${r.id}|${r.detail}`),
      kind: 'review',
      field: r.field,
      message: `Pole ${r.field} wymaga ponownego przeglądu: ${REASON_PL[r.reason] ?? r.reason}. ${r.detail}.`,
      proposal: `Sprawdź, czy informacja i opis pola są nadal zgodne, a potem zamknij przegląd: stonekeep przejrzystosc przeglad ${r.field} --role <rola>`,
    });
  }
  const order = new Map<string, number>(QUEUE_KINDS.map((k, i) => [k, i]));
  items.sort(
    (a, b) =>
      (order.get(a.kind) ?? 0) - (order.get(b.kind) ?? 0) ||
      (a.field ?? '').localeCompare(b.field ?? '') ||
      a.id.localeCompare(b.id),
  );
  return { notice, items };
}

// ---------------------------------------------------------------------------
// Overdue tasks

export interface OverdueItem {
  source: 'policy' | 'exception' | 'rule' | 'review';
  ref: string;
  field?: string;
  due: string;
  daysLate: number;
  owner?: string;
  message: string;
}

const SOURCE_PL = {
  policy: 'przegląd decyzji o polu (reviewBy w polityce)',
  exception: 'wyjątek od reguły wygasł (expiresOn w polityce)',
  rule: 'przegląd reguły przechowywania (reviewBy)',
  review: 'ponowny przegląd po zmianie',
} as const;

export function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
}

const daysPl = (n: number): string => `${n} ${n === 1 ? 'dzień' : 'dni'}`;

/** What is past its date on `today`. A task due on `today` is not late yet. */
export function computeOverdue(
  state: TransparencyState,
  dated: readonly DatedItem[],
  today: string,
): OverdueItem[] {
  const out: OverdueItem[] = [];
  for (const d of dated) {
    if (d.due >= today) continue;
    const late = daysBetween(d.due, today);
    out.push({
      source: d.source,
      ref: d.ref,
      ...(d.field !== undefined ? { field: d.field } : {}),
      due: d.due,
      daysLate: late,
      ...(d.owner !== undefined ? { owner: d.owner } : {}),
      message: `${SOURCE_PL[d.source]}: ${d.ref}, termin był ${d.due} (${daysPl(late)} temu)${d.owner !== undefined ? `, odpowiada: ${d.owner}` : ''}`,
    });
  }
  for (const r of openReviews(state)) {
    if (r.due === undefined || r.due >= today) continue;
    const late = daysBetween(r.due, today);
    out.push({
      source: 'review',
      ref: `${r.field} (${r.id})`,
      field: r.field,
      due: r.due,
      daysLate: late,
      message: `${SOURCE_PL.review}: ${r.field}, termin był ${r.due} (${daysPl(late)} temu); powód: ${r.detail}`,
    });
  }
  return out.sort((a, b) => a.due.localeCompare(b.due) || a.ref.localeCompare(b.ref));
}

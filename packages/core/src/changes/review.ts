/**
 * Compares two revisions and lets the rules of the client judge each change. Pure: no files, no
 * clock, no network.
 *
 * Whose rules. A pull request must not be able to silence the check it is judged by, so every change
 * is judged twice: by the rules accepted on the base branch and by the rules in the pull request. The
 * stricter verdict counts and both are in the result. An exception added in the pull request is
 * therefore no help before it is merged, and one that is withdrawn stops at once.
 *
 * What is old. A path or a recipient that the base already had is history: it is counted, a broken
 * rule is listed, and it does not block. One case does: an exception that was accepted until a day
 * and the day is over. Renewing it is possible in a pull request that changes nothing else.
 */
import type { FieldPolicy, ReviewFinding, ReviewResult, ReviewSnapshot } from '../review-types.js';
import { holdsMore, isList, openness, staysShort } from '../normalize.js';
import { saysNothing } from '../review-types.js';
import { fieldFinder, type FieldIdentity } from '../identity.js';
import { fieldsNamed, withNamesOf, renamesSince } from '../map-diff.js';
import { compareStrings } from '../text.js';
import type { DataMapField, Location } from '../types.js';
import { fileSubject } from './policy-file.js';
import type { NetworkCall } from './network.js';
import { unreadGaps, type UnreadFile } from './unread.js';
import { merge, placesInCode, recipientKey, transferId, unmerge, weakest } from './transfers.js';
import {
  DECISIONS,
  GRAVE_CATEGORIES,
  isGraveCategory,
  stricter,
  type ChangeItem,
  type ChangeKind,
  type ChangePolicy,
  type ChangeReview,
  type Decision,
  type PolicyRef,
  type Scope,
  type Transfer,
  type Unchecked,
  type Verdict,
} from './types.js';
import { verdictOf, type Subject } from './verdict.js';

/** How long one table or column of the retention rules is kept, as a digest by rule id. */
export interface RetentionState {
  /** Rule id -> what it says (a digest) and the columns it is about. */
  rules: Readonly<Record<string, { digest: string; columns: readonly string[] }>>;
  file: string;
}

export interface ChangeSide {
  snapshot: ReviewSnapshot;
  /** Declared recipients and paths in the code, all in one list. */
  transfers: readonly Transfer[];
  retention?: RetentionState | undefined;
  /** Fields whose way ends at a place that nobody can follow, in files of the change. */
  lost?: readonly Transfer[] | undefined;
}

export interface LoadedChangePolicy {
  policy: ChangePolicy;
  ref: PolicyRef;
}

export interface ReviewChangesInput {
  scope: Scope;
  comparedWith: ChangeReview['comparedWith'];
  base: ChangeSide;
  head: ChangeSide;
  /** Result of the older review of map and `stonekeep.policy.yaml`. Its blocking rules stay in force. */
  findings: ReviewResult;
  /** Fields in the schema that the committed map does not have. */
  unmapped?: readonly DataMapField[] | undefined;
  /** Rules on the base branch today. */
  accepted?: LoadedChangePolicy | undefined;
  /** Every field of the code, when all of it was read: an exception for another one decides nothing. */
  identities?: readonly FieldIdentity[] | undefined;
  /**
   * Types of the columns in the base and now. `earlier`: the name the field had in the base, when it is new
   * here. An answer about a type that can hold less is an earlier one.
   */
  types?:
    | {
        before: (id: string, earlier: string | undefined) => string | undefined;
        now: (id: string) => string | undefined;
      }
    | undefined;
  /** Rules after the merge of this change. */
  proposed?: LoadedChangePolicy | undefined;
  unchecked?: readonly Unchecked[] | undefined;
  /** Ids of new columns that are only stated with the record of a person. */
  record?: readonly string[] | undefined;
  /** Files of this change that nothing has read. */
  unread?: readonly UnreadFile[] | undefined;
  /** Schema files that are there in the new version and that its scan could not read. */
  notReadNow?: readonly string[] | undefined;
  /** New or changed calls to the network that the settings do not describe. */
  network?: readonly NetworkCall[] | undefined;
  /** Is this line of the new version one that the base did not have? Says which of several places is the new one. */
  isNewLine?: ((file: string, line: number) => boolean) | undefined;
  /** Field id -> why the scanner took it for personal data. */
  recognised?: Readonly<Record<string, string>> | undefined;
  /**
   * Names that this change itself writes into `flows.targets`: the constant or the host in the code ->
   * the name. The code is read under the settings of the base and under the new ones, so the same call
   * is found once under each; it is one line.
   */
  named?: Readonly<Record<string, string>> | undefined;
  /** Reasons why this comparison is not complete. */
  gaps?: readonly string[] | undefined;
  notes?: readonly string[] | undefined;
  today: string;
}

type Raw = Subject &
  Pick<
    ChangeItem,
    | 'origin'
    | 'location'
    | 'before'
    | 'after'
    | 'answer'
    | 'isNewAnswer'
    | 'elsewhere'
    | 'unread'
    | 'via'
    | 'isHost'
    | 'isName'
    | 'inCode'
    | 'uncalled'
  > & {
    /** The older check already blocks this. */
    blockedBy?: string | undefined;
    /** Judged already: a change of the rules themselves. */
    fixed?: Decision | undefined;
  };

/**
 * A call that this change both adds and names in the settings is found twice: as the settings of the base
 * see it (a constant, a host) and under its new name. One of the two lines stays: the named one, unless
 * the other is stricter. The named line keeps what the code itself holds (`w kodzie: …`), so a name
 * that nobody has accepted yet hides no address: a line can hold one of them, so a second address with
 * the same name keeps its own line, and so does a call of another kind (a constant that is named like the
 * AI service beside a call of that service). A host that the change calls the company's own service
 * still stops grave data, and that line says which host; the new name is in the line about the changed
 * settings.
 */
function oncePerCall(items: ChangeItem[], named: Readonly<Record<string, string>>): ChangeItem[] {
  const WAYS: ReadonlySet<ChangeKind> = new Set(['new-recipient', 'new-ai-transfer', 'new-path']);
  const nameOf = (key: string | undefined): string | undefined =>
    key !== undefined && Object.hasOwn(named, key) ? named[key] : undefined;
  const dropped = new Set<ChangeItem>();
  const held = new Map<ChangeItem, string>();
  for (const plain of items) {
    if (!WAYS.has(plain.kind) || plain.location === undefined) continue;
    if (plain.isHost !== true && plain.isName !== true) continue;
    const name = nameOf(plain.recipient) ?? nameOf(plain.inCode);
    if (name === undefined) continue;
    const twin = items.find(
      (i) =>
        i !== plain &&
        i.kind === plain.kind &&
        i.fieldId === plain.fieldId &&
        i.location?.file === plain.location?.file &&
        i.location?.line === plain.location?.line &&
        i.isHost !== true &&
        i.isName !== true &&
        recipientKey(i.recipient) === recipientKey(name),
    );
    if (twin === undefined || dropped.has(twin)) continue;
    const shown = held.get(twin) ?? twin.inCode;
    if (shown !== undefined && shown !== plain.recipient) continue;
    if (stricter(twin.decision, plain.decision) !== twin.decision) dropped.add(twin);
    else {
      dropped.add(plain);
      if (twin.inCode === undefined && plain.recipient !== undefined)
        held.set(twin, plain.recipient);
    }
  }
  return dropped.size === 0
    ? items
    : items
        .filter((i) => !dropped.has(i))
        .map((i) => (held.has(i) ? { ...i, inCode: held.get(i) } : i));
}

const EXPLAINED: ReadonlySet<ChangeKind> = new Set([
  'unmapped-field',
  'new-field',
  'new-field-decided',
]);

export const CHANGE_REVIEW_POLICY_FILE = 'stonekeep.change-policy.yaml';

/** Every field that a recipient or the log can get, also from code that this change does not touch. */
function receivers(all: readonly Transfer[]): ChangeReview['receives'] {
  type Told = Pick<Transfer, 'isHost' | 'isName'>;
  const out = new Map<string, { recipient: string | null; fields: Set<string>; told: Told }>();
  for (const t of all) {
    if (t.recipient === undefined && t.sink !== 'log') continue;
    const recipient = t.recipient ?? null;
    const key = recipient === null ? '' : recipientKey(recipient);
    const told = { ...(t.isHost && { isHost: t.isHost }), ...(t.isName && { isName: t.isName }) };
    const known = out.get(key) ?? { recipient, fields: new Set<string>(), told };
    known.fields.add(t.fieldId);
    out.set(key, known);
  }
  return [...out.values()].map(({ recipient, fields, told }) => ({
    recipient,
    fields: [...fields].sort(compareStrings),
    ...told,
  }));
}

const openIn = (
  all: readonly Unchecked[] | undefined,
  isPiece: boolean,
): { file: string; lines: number[] }[] =>
  (all ?? [])
    .filter((u) => u.kind === 'value' && (u.isPiece === true) === isPiece)
    .map(({ file = '', lines = [] }) => ({ file, lines: [...lines] }));

export function reviewRevisions(input: ReviewChangesInput): ChangeReview {
  const { head, today } = input;
  const inCode = input.identities && fieldFinder(input.identities);
  const isGone = (name: string): boolean =>
    inCode !== undefined &&
    !name.startsWith('file:') &&
    !name.endsWith('.*') &&
    inCode(name).length === 0;
  /** The rules without exceptions for fields that are gone. They would go on excusing a path of the old name. */
  const alive = (p: LoadedChangePolicy | undefined): LoadedChangePolicy | undefined =>
    p && {
      ...p,
      policy: { ...p.policy, exceptions: p.policy.exceptions.filter((e) => !isGone(e.field)) },
    };
  const proposed = alive(input.proposed);
  // The base may be from before the names had a schema. One name for one field, in all of it.
  const named = fieldsNamed(head.snapshot, input.base.snapshot);
  const since = renamesSince(head.snapshot, input.base.snapshot);
  const nameNow = (id: string): string => since.get(id)?.id ?? id;
  const base: ChangeSide =
    named || since.size > 0
      ? {
          ...input.base,
          snapshot: withNamesOf(head.snapshot, input.base.snapshot),
          transfers: merge(
            unmerge(input.base.transfers).flatMap((t) => {
              const [f, ...more] = named?.(t.fieldId) ?? [];
              return more.length > 0 ? [] : [{ ...t, fieldId: nameNow(f?.id ?? t.fieldId) }];
            }),
          ),
        }
      : input.base;
  // what the client accepted holds under the new name too: the bans as well as the exceptions
  const accepted = alive(
    input.accepted && {
      ...input.accepted,
      policy: {
        ...input.accepted.policy,
        prohibitions: input.accepted.policy.prohibitions.map((b) => ({
          ...b,
          fields: b.fields.map(nameNow),
        })),
        exceptions: input.accepted.policy.exceptions.map((e) => ({
          ...e,
          field: nameNow(e.field),
        })),
      },
    },
  );
  const dead = [input.accepted, input.proposed]
    .flatMap((p) => p?.policy.exceptions ?? [])
    .filter((e) => isGone(nameNow(e.field)));
  const ai = new Set(
    [accepted, proposed].flatMap((p) => p?.policy.aiRecipients ?? []).map(recipientKey),
  );
  const isAi = (t: Transfer): boolean =>
    t.ai === true || [t.recipient, ...(t.aliases ?? [])].some((x) => ai.has(recipientKey(x)));
  const fieldsBefore = byId(base.snapshot.map.fields);
  const fieldsNow = byId(head.snapshot.map.fields);
  /** `users.*` from the code names no schema: the fields of every table with that name. */
  const membersOf = (id: string): DataMapField[] | undefined =>
    id.endsWith('.*')
      ? [...fieldsNow.values()].filter(
          (f) => f.entity === id.slice(0, -2) || f.id.startsWith(id.slice(0, -1)),
        )
      : undefined;
  const find = fieldFinder([
    ...fieldsNow.values(),
    ...(head.snapshot.hidden ?? []).map((h) => h.field),
    ...(input.unmapped ?? []),
    ...fieldsBefore.values(),
  ]);
  const meantBy = (name: string): string[] => find(name).map((f) => f.id);

  /** A purpose that was agreed for one firm says nothing about the next one: the reader is told. */
  const sinceWhen = (raw: Raw, answered: string): ChangeItem['isNewAnswer'] => {
    const was = own(base.snapshot.policy?.fields ?? {}, raw.fieldId);
    if (answersFor(base.snapshot, raw.fieldId, raw.recipient) === answered) return undefined;
    return was && answerOf(was) === answered ? 'recipient' : true;
  };

  const judge = (raw: Raw): ChangeItem => {
    const members = membersOf(raw.fieldId);
    const categories = raw.categories ?? (members && [...new Set(members.map((f) => f.category))]);
    // the person who answers for the field has named this recipient in `stonekeep.policy.yaml`
    const answered = answersFor(head.snapshot, raw.fieldId, raw.recipient);
    const subject: Subject = {
      ...raw,
      ...(categories && { categories }),
      members: members?.map((f) => f.id),
      meantBy,
      ...(answered !== undefined && { answered: true as const }),
    };
    const one = (policy: ChangePolicy | undefined): Verdict => {
      if (raw.fixed !== undefined) return { decision: raw.fixed, because: raw.kind };
      const v = verdictOf(subject, policy, today);
      return raw.blockedBy === undefined || v.decision === 'block'
        ? v
        : { decision: 'block', because: raw.blockedBy };
    };
    const was = one(accepted?.policy);
    const will = one(proposed?.policy);
    const worse = stricter(was.decision, will.decision) === was.decision ? was : will;
    const letIn =
      answered !== undefined &&
      raw.origin === 'code' &&
      (raw.kind === 'new-recipient' || raw.kind === 'new-ai-transfer') &&
      GRAVE_CATEGORIES.has(raw.category ?? '');
    return {
      kind: raw.kind,
      origin: raw.origin,
      fieldId: raw.fieldId,
      maybe: raw.maybe,
      model: raw.model,
      likely: raw.likely,
      graveByName: raw.graveByName,
      untyped: raw.untyped,
      unassessed: raw.unassessed,
      category: raw.category,
      sink: raw.sink,
      ai: raw.ai,
      recipient: raw.recipient,
      location: raw.location,
      before: raw.before,
      after: raw.after,
      answer: raw.answer ?? (letIn ? answered : undefined),
      isNewAnswer: letIn ? sinceWhen(raw, answered) : undefined,
      certain: raw.certain,
      uncalled: raw.uncalled,
      unread: raw.unread,
      via: raw.via,
      isHost: raw.isHost,
      isName: raw.isName,
      inCode: raw.inCode,
      isPlain: raw.isPlain,
      elsewhere: raw.elsewhere,
      recognised: EXPLAINED.has(raw.kind) ? own(input.recognised ?? {}, raw.fieldId) : undefined,
      id: itemId(raw),
      decision: worse.decision,
      because: worse.because,
      accepted: was,
      proposed: will,
    };
  };

  // --- fields -------------------------------------------------------------------------------------
  const raws: Raw[] = [];
  const questions: Raw[] = [];
  const findings = input.findings.findings;
  const of = (rule: ReviewFinding['rule']): ReviewFinding[] =>
    findings.filter((f) => f.rule === rule);
  const blocking = (id: string, ...rules: ReviewFinding['rule'][]): string | undefined => {
    const f = findings.find((x) => x.blocking && x.fieldId === id && rules.includes(x.rule));
    return f && `stonekeep.policy.yaml:${f.rule}`;
  };
  const undecided = new Set(of('decision-missing').map((f) => f.fieldId));
  const keepsDecisions = head.snapshot.policy !== undefined || base.snapshot.policy !== undefined;
  const renamed = renames(of('possible-rename'));
  const unmapped = new Set(input.unmapped?.map((f) => f.id));
  for (const f of input.unmapped ?? [])
    raws.push({
      kind: 'unmapped-field',
      origin: 'schema',
      fieldId: f.id,
      category: f.category,
      location: f.location,
      fixed: 'block',
    });
  for (const f of of('field-added')) {
    if (unmapped.has(f.fieldId)) continue;
    const field =
      fieldsNow.get(f.fieldId) ??
      input.head.snapshot.hidden?.find((h) => h.field.id === f.fieldId)?.field;
    const from = renamed.get(f.fieldId);
    const decided = keepsDecisions && !undecided.has(f.fieldId);
    raws.push({
      kind: from !== undefined ? 'renamed' : decided ? 'new-field-decided' : 'new-field',
      origin: 'schema',
      fieldId: f.fieldId,
      category: field?.category,
      location: f.location,
      ...(from !== undefined && { before: from, after: f.fieldId }),
      blockedBy: blocking(f.fieldId, 'field-added', 'decision-missing', 'possible-rename'),
    });
  }
  const renamedFrom = new Set(renamed.values());
  // a field of a file that is there and was not read is not known to be gone: a gap, never "zniknęło"
  const notReadNow = new Set(input.notReadNow ?? []);
  const unknownNow = new Map<string, string[]>();
  for (const f of of('field-removed')) {
    const file = fieldsBefore.get(f.fieldId)?.location.file ?? f.location?.file;
    if (f.hiddenBy === undefined && file !== undefined && notReadNow.has(file)) {
      unknownNow.set(file, [...(unknownNow.get(file) ?? []), f.fieldId]);
      continue;
    }
    if (f.hiddenBy !== undefined)
      raws.push({
        kind: 'control-changed',
        origin: 'policy',
        fieldId: f.fieldId,
        location: f.location,
        after: `hidden:${f.hiddenBy}`,
        blockedBy: f.blocking ? 'stonekeep.policy.yaml:field-removed' : undefined,
      });
    else if (!renamedFrom.has(f.fieldId) || f.blocking)
      raws.push({
        kind: 'field-removed',
        origin: 'schema',
        fieldId: f.fieldId,
        category: fieldsBefore.get(f.fieldId)?.category,
        location: f.location,
        blockedBy: f.blocking ? 'stonekeep.policy.yaml:field-removed' : undefined,
      });
  }
  for (const [id, now] of fieldsNow) {
    const was = fieldsBefore.get(id);
    // only another file: a shifted line is noise
    if (was && was.location.file !== now.location.file)
      raws.push({
        kind: 'moved',
        origin: 'schema',
        fieldId: id,
        category: now.category,
        location: now.location,
        before: was.location.file,
        after: now.location.file,
      });
  }
  const answers = (s: ReviewSnapshot, id: string) =>
    s.policy && Object.hasOwn(s.policy.fields, id) ? s.policy.fields[id] : undefined;
  const flat = (x: string | undefined): string => (x ?? '').replace(/\s+/g, ' ').trim();
  for (const [id, now] of fieldsNow) {
    const [a, b] = [answers(base.snapshot, id)?.retention, answers(head.snapshot, id)?.retention];
    if (flat(a) !== '' && flat(a) !== flat(b))
      raws.push({
        kind: 'retention-changed',
        origin: 'policy',
        fieldId: id,
        category: now.category,
        location: now.location,
      });
  }
  // the answer was about a date, and the column is a text now: an answer of today has to say so
  for (const id of input.types ? fieldsNow.keys() : []) {
    // a new name in this change: the answer stands under the earlier one, in both versions
    const earlier = renamed.get(id);
    const [before, after] = [input.types?.before(id, earlier), input.types?.now(id)];
    if (before === undefined || after === undefined || !holdsMore(before, after)) continue;
    const was = fieldsBefore.get(earlier ?? id) ?? fieldsBefore.get(id);
    const is = fieldsNow.get(id);
    // a telephone or an e-mail has its form: more room alone changes nothing, a list or a structure does
    const category = (is ?? was)?.category;
    const many = isList(after) && !isList(before);
    if (category === 'contact' && openness(after) !== 'any' && !many) continue;
    // `imie varchar(20)` that became `varchar(60)`: still a name
    if ((category === 'identity' || category === 'location') && staysShort(before, after)) continue;
    const a =
      answers(base.snapshot, id) ??
      (earlier === undefined ? undefined : answers(base.snapshot, earlier));
    const b =
      answers(head.snapshot, id) ??
      (earlier === undefined ? undefined : answers(head.snapshot, earlier));
    const said = [
      ['cel', a?.purpose],
      ['odpowiada', a?.owner],
    ].flatMap(([name, v]) => (saysNothing(v) ? [] : [`${name}: ${flat(v)}`]));
    const setting = `overrides.${id}`;
    const [c, d] = [base.snapshot, head.snapshot].map(
      (s) => own(s.settings ?? {}, setting)?.digest,
    );
    const confirmed = was?.rule === 'override' && is?.rule === 'override' && c === d;
    const stands = said.length > 0 && JSON.stringify(a) === JSON.stringify(b);
    if (stands || (confirmed && said.length === 0))
      raws.push({
        kind: 'meaning-changed',
        origin: 'schema',
        fieldId: id,
        category: (is ?? was)?.category,
        location: is?.location,
        before,
        after,
        answer: stands ? said.join(', ') : 'kategoria potwierdzona w konfiguracji',
      });
  }
  const KIND: Partial<Record<ReviewFinding['rule'], ChangeKind>> = {
    'meaning-changed': 'meaning-changed',
    'policy-changed': 'control-changed',
    'review-overdue': 'open-question',
    'exception-expired': 'open-question',
    'policy-dangling': 'open-question',
  };
  for (const f of findings) {
    let kind = KIND[f.rule];
    if (f.rule === 'decision-changed') {
      const [a, b] = [answers(base.snapshot, f.fieldId), answers(head.snapshot, f.fieldId)];
      const other = (
        ['purpose', 'owner', 'activity', 'noticeReview', 'category', 'reviewBy'] as const
      ).some((k) => flat(a?.[k]) !== '' && flat(a?.[k]) !== flat(b?.[k]));
      if (other) kind = 'decision-changed';
    }
    // a pair that is not one to one: both fields are listed, and so is the guess
    if (f.rule === 'possible-rename' && !renamed.has(f.fieldId)) kind = 'renamed';
    if (kind === undefined) continue;
    // `meaning-changed` also says that another rule recognised the same data: that is no change
    const sameMeaning =
      f.rule === 'meaning-changed' &&
      fieldsBefore.get(f.fieldId)?.category === fieldsNow.get(f.fieldId)?.category;
    if (sameMeaning && !f.blocking) continue;
    (kind === 'open-question' && !f.blocking ? questions : raws).push({
      kind,
      origin: f.rule === 'meaning-changed' ? 'schema' : 'policy',
      fieldId: f.fieldId,
      category: fieldsNow.get(f.fieldId)?.category,
      location: f.location,
      before: f.before,
      after: f.after,
      ...(kind === 'open-question' && {
        fixed: f.blocking ? ('block' as const) : ('show' as const),
      }),
      blockedBy: f.blocking ? `stonekeep.policy.yaml:${f.rule}` : undefined,
    });
  }

  // --- retention rules --------------------------------------------------------------------------------
  const [rulesBefore, rulesNow] = [base.retention?.rules ?? {}, head.retention?.rules ?? {}];
  for (const rule of new Set([...Object.keys(rulesBefore), ...Object.keys(rulesNow)])) {
    const [was, now] = [own(rulesBefore, rule), own(rulesNow, rule)];
    if (was?.digest === now?.digest) continue;
    raws.push({
      kind: 'retention-changed',
      origin: 'retention',
      fieldId: (now ?? was)?.columns[0] ?? rule,
      location: { file: (head.retention ?? base.retention)?.file ?? '', line: 1 },
      ...(was && { before: rule }),
      ...(now && { after: rule }),
    });
  }

  // --- where data goes ------------------------------------------------------------------------------
  // A renamed field keeps its history: otherwise every old path would come back as a new one.
  const back = new Map([...renamed].map(([now, was]) => [was, now]));
  const before = new Map(
    merge(
      unmerge(base.transfers).map((t) => ({ ...t, fieldId: back.get(t.fieldId) ?? t.fieldId })),
    ).map((t) => [t.id, t]),
  );
  const now = new Map(head.transfers.map((t) => [t.id, t]));
  // `save(user)` was there, and the object has got one more field: that field has a new way out.
  for (const f of of('field-added')) {
    if (renamed.has(f.fieldId)) continue;
    const field = fieldsNow.get(f.fieldId);
    if (!field) continue;
    for (const t of head.transfers) {
      if (t.fieldId !== `${field.entity}.*` || !before.has(t.id)) continue;
      const id = transferId(t.scope, field.id, t.sink, t.recipient);
      if (!now.has(id))
        now.set(id, {
          ...t,
          id,
          fieldId: field.id,
          category: field.category,
          places: t.places.map((p) => ({ ...p, certain: false })),
        });
    }
  }
  /**
   * Did the earlier version have this path? A question is none: when a change makes a followed path of
   * it, the change has brought that path.
   */
  const isSure = (t: Transfer): boolean => placesInCode(t).some((p) => p.certain);
  /** A name that somebody only wrote down, without a purpose and an owner, is no history of grave data. */
  const isBareName = (b: Transfer, t: Transfer): boolean =>
    b.origin === 'schema' &&
    t.origin === 'code' &&
    GRAVE_CATEGORIES.has(t.category ?? fieldsNow.get(t.fieldId)?.category ?? '') &&
    answersFor(base.snapshot, t.fieldId, t.recipient) === undefined;
  const hadIt = (b: Transfer, t: Transfer): boolean =>
    (isSure(b) || !isSure(t)) && !isBareName(b, t);
  const agreed = (t: Transfer): boolean =>
    t.recipient !== undefined &&
    [...before.values()].some(
      (b) =>
        b.fieldId === t.fieldId &&
        recipientKey(b.recipient) === recipientKey(t.recipient) &&
        hadIt(b, t),
    );
  /** A file and a table of the application are places and no recipients. */
  const kindOfWay = (t: Transfer): ChangeKind =>
    isAi(t)
      ? 'new-ai-transfer'
      : t.recipient !== undefined && t.sink !== 'storage' && t.sink !== 'export'
        ? 'new-recipient'
        : 'new-path';
  const about = (t: Transfer): Omit<Raw, 'kind'> => {
    const place = weakest(t);
    return {
      origin: t.origin,
      fieldId: t.fieldId,
      maybe: t.maybe,
      model: t.model,
      likely: t.likely,
      graveByName: t.graveByName,
      untyped: t.untyped,
      unassessed: t.unassessed,
      category: t.category ?? fieldsNow.get(t.fieldId)?.category,
      sink: t.sink,
      recipient: t.recipient,
      aliases: t.aliases,
      isHost: t.isHost,
      isName: t.isName,
      inCode: t.inCode,
      ...(isAi(t) && { ai: true as const }),
      certain: placesInCode(t).some((p) => p.certain),
      ...(placesInCode(t).every((p) => p.uncalled === true) && { uncalled: true as const }),
      ...(place.file !== '' && { location: at(place) }),
    };
  };
  const gone = [...before.values()].filter((t) => !now.has(t.id) && !goneField(t));
  function goneField(t: Transfer): boolean {
    return (
      t.origin === 'schema' &&
      !t.fieldId.endsWith('.*') &&
      !fieldsNow.has(t.fieldId) &&
      fieldsBefore.has(t.fieldId)
    );
  }
  const kept: Transfer[] = [];
  /** The same new recipient, declared and found in the code: one question, at the place in the code. */
  const fresh = new Map<string, Raw>();
  for (const t of [...now.values()].sort((a, b) => order(a) - order(b))) {
    const earlier = before.get(t.id);
    const was = earlier && hadIt(earlier, t) ? earlier : undefined;
    const place = weakest(t);
    if (!was) {
      const key = JSON.stringify([
        t.fieldId,
        t.sink === 'own' ? 'own' : '',
        recipientKey(t.recipient),
      ]);
      const replaced = gone.find(
        (g) => g.fieldId === t.fieldId && g.sink === t.sink && g.recipient !== undefined,
      );
      const kind: ChangeKind = agreed(t) ? 'new-place' : kindOfWay(t);
      const raw: Raw = {
        kind,
        ...about(t),
        ...(kind === 'new-recipient' && replaced && { before: replaced.recipient }),
        ...(t.recipient !== undefined && { after: t.recipient }),
        blockedBy: blocksRecipient(findings, t)
          ? 'stonekeep.policy.yaml:recipient-added'
          : undefined,
      };
      if (t.recipient === undefined) raws.push(raw);
      else if (!fresh.has(key)) fresh.set(key, raw);
      else if (raw.blockedBy !== undefined) (fresh.get(key) as Raw).blockedBy = raw.blockedBy;
      continue;
    }
    kept.push(t);
    const count = (x: Transfer, open: boolean): number =>
      placesInCode(x).filter((p) => (p.protection === 'none') === open).length;
    const lost = count(t, true) > count(was, true) && count(t, false) < count(was, false);
    // every masked place is still there, and the open one is in a file that had none
    const isElsewhere =
      place.protection === 'none' &&
      weakest(was).protection !== 'none' &&
      !was.places.some((p) => p.file === place.file) &&
      was.places.every((p) => t.places.some((q) => q.file === p.file));
    // both are true: there is a new place, and the field goes there without the mask it had so far
    if (isElsewhere) raws.push({ kind: kindOfWay(t), ...about(t) });
    if (lost || (weakest(was).protection !== 'none' && place.protection === 'none')) {
      raws.push({
        kind: 'masking-removed',
        ...about(t),
        before: weakestHidden(was),
        after: place.protection,
        // the words are about a new place then: nobody took a mask away
        ...(isElsewhere && !lost && { elsewhere: true as const }),
      });
    } else if (
      placesInCode(t).length > placesInCode(was).length ||
      (t.origin === 'code' && was.origin === 'schema')
    ) {
      const old = new Set(placesInCode(was).map((p) => p.file));
      const added = placesInCode(t).find((p) => !old.has(p.file));
      // A log that already holds the patient is no permission to write the PESEL there once more: it asks, as
      // the first place does. A place that hides the value is a line without a question.
      const isOpenInLog =
        t.sink === 'log' &&
        isGraveCategory(t.category ?? fieldsNow.get(t.fieldId)?.category) &&
        count(t, true) > count(was, true);
      const open = placesInCode(t).filter((p) => p.protection === 'none');
      const spot = isOpenInLog
        ? (open.find((p) => input.isNewLine?.(p.file, p.line) === true) ??
          open.find((p) => !old.has(p.file)))
        : added;
      raws.push({
        kind: isOpenInLog ? 'new-path' : 'new-place',
        ...about(t),
        ...(spot && { location: at(spot) }),
      });
    } else if (t.origin === 'code' && files(t) !== files(was)) {
      raws.push({ kind: 'moved', ...about(t), before: files(was), after: files(t) });
    }
  }
  for (const one of fresh.values()) raws.push(one);
  for (const t of gone) {
    const next = [...now.values()].some(
      (n) =>
        n.fieldId === t.fieldId &&
        recipientKey(n.recipient) === recipientKey(t.recipient) &&
        t.recipient !== undefined,
    );
    if (next) continue;
    raws.push({
      kind: t.recipient === undefined || t.origin === 'code' ? 'path-removed' : 'recipient-removed',
      ...about(t),
      before: t.recipient,
    });
  }

  // --- what nobody has read ------------------------------------------------------------------------
  for (const { file, reason, name } of input.unread ?? [])
    raws.push({
      kind: 'unread-file',
      origin: 'code',
      fieldId: fileSubject(file),
      location: { file, line: 1 },
      unread: { reason, ...(name !== undefined && { name }) },
    });
  // a field on its way out is named already, with its recipient or without, at the same place
  const asked = new Set(
    head.transfers
      // a log on the same line is another place than the call
      .filter((t) => t.origin === 'code' && t.sink !== 'log' && t.sink !== 'storage')
      .flatMap((t) => t.places.map((p) => `${p.file}:${p.line}`)),
  );
  for (const call of input.network ?? []) {
    if (asked.has(`${call.file}:${call.line}`)) continue;
    raws.push({
      kind: 'unknown-recipient',
      origin: 'code',
      fieldId: fileSubject(call.file),
      recipient: call.recipient,
      location: { file: call.file, line: call.line },
      via: call.via,
      isHost: call.isHost,
      isName:
        call.recipient !== undefined && !call.isHost && call.recipient !== call.via
          ? true
          : undefined,
      inCode: call.inCode,
      isPlain: call.isPlain,
    });
  }

  // --- the rules themselves ------------------------------------------------------------------------
  const ruleChanges = policyChanges(accepted?.policy, proposed?.policy);
  for (const c of ruleChanges)
    raws.push({
      kind: 'control-changed',
      origin: 'policy',
      fieldId: c.what,
      before: c.before,
      after: c.after,
      location: { file: CHANGE_REVIEW_POLICY_FILE, line: 1 },
      ...(c.foreign && { fixed: 'block' as const }),
    });

  // A way of a field under a ban that ends where nobody can follow it. Only a ban asks here: without one
  // the gap in the list of what was not checked says enough.
  const lostBefore = new Set(
    (input.base.lost ?? []).flatMap((t) => t.places.map((p) => `${t.fieldId}|${p.file}`)),
  );
  const known = new Set(raws.filter((x) => x.sink !== undefined).map((x) => x.fieldId));
  for (const t of input.head.lost ?? []) {
    const places = t.places.filter((p) => !lostBefore.has(`${t.fieldId}|${p.file}`));
    if (places.length === 0 || known.has(t.fieldId)) continue;
    const raw: Raw = { kind: 'new-path', ...about({ ...t, places }) };
    const { accepted: was, proposed: will } = judge(raw);
    if (was.mayBreak || will.mayBreak) raws.push(raw);
  }

  const items = oncePerCall(raws.map(judge), input.named ?? {});

  // --- what was there before -------------------------------------------------------------------------
  const onlyRules = items.every((i) => ['control-changed', 'open-question'].includes(i.kind));
  const problems: ChangeItem[] = [];
  const undecidedGrave: ChangeItem[] = [];
  const oldSubjects: Raw[] = [
    ...kept
      .filter(
        (t) =>
          !items.some(
            (i) =>
              i.fieldId === t.fieldId &&
              i.kind === 'masking-removed' &&
              i.sink === t.sink &&
              recipientKey(i.recipient) === recipientKey(t.recipient),
          ),
      )
      .map((t): Raw => ({
        kind: kindOfWay(t),
        ...about(t),
      })),
    ...[...fieldsNow.values()]
      .filter((f) => fieldsBefore.has(f.id))
      .map((f): Raw => ({
        kind: 'new-field',
        origin: 'schema',
        fieldId: f.id,
        category: f.category,
        location: f.location,
      })),
  ];
  for (const raw of oldSubjects) {
    const item = judge(raw);
    const ended = [item.accepted, item.proposed].filter((v) => v.exception?.state === 'ended');
    const renewed = onlyRules && item.proposed.decision !== 'block';
    if (ended.some((v) => v.decision !== 'show') && !renewed) {
      items.push({
        ...item,
        kind: 'exception-ended',
        id: itemId({ ...raw, kind: 'exception-ended' }),
        before: ended[0]?.exception?.expiresOn,
      });
      continue;
    }
    const broken = [item.accepted, item.proposed].some(
      (v) => v.decision === 'block' && v.because !== raw.kind && !v.because.includes(':'),
    );
    // it stood behind an exception whose field is gone: that is no old problem, it stops now
    const excusedBefore = dead.some(
      (e) => e.field === raw.fieldId && recipientKey(e.recipient) === recipientKey(raw.recipient),
    );
    if (broken && excusedBefore)
      items.push({
        ...item,
        kind: 'exception-ended',
        id: itemId({ ...raw, kind: 'exception-ended' }),
      });
    else if (broken) problems.push(item);
    else if ([item.accepted, item.proposed].some((v) => v.decision === 'block' && v.grave === true))
      undecidedGrave.push(item);
  }

  // An exception of the client settles one named file, when the rules of both versions have it.
  const excused = new Set(
    items
      .filter((i) =>
        [i.accepted, i.proposed].every(
          (v) => v.because === 'unread-file' && v.exception?.state === 'valid',
        ),
      )
      .map((i) => i.fieldId),
  );
  const gaps = [
    // what may be broken comes before what could not be read
    ...unsettledGaps(items),
    ...(input.gaps ?? []),
    ...[...unknownNow].map(
      ([file, ids]) =>
        `Nie odczytano pliku ${file}, choć jest w tej wersji, więc nie wiadomo, czy są w nim nadal pola: ${ids
          .slice(0, 5)
          .map((id) => `„${id}”`)
          .join(', ')}${ids.length > 5 ? ` i jeszcze ${ids.length - 5}` : ''}`,
    ),
    ...unreadGaps((input.unread ?? []).filter((u) => u.meant && !excused.has(fileSubject(u.file)))),
  ];
  const sorted = unique(items).sort(
    (a, b) =>
      Number(isGraveWay(b)) - Number(isGraveWay(a)) ||
      DECISIONS.indexOf(b.decision) - DECISIONS.indexOf(a.decision) ||
      compareStrings(a.fieldId, b.fieldId) ||
      compareStrings(a.id, b.id),
  );
  const decision = sorted.reduce<Decision>((d, i) => stricter(d, i.decision), 'show');
  const notes = [
    ...(input.notes ?? []),
    ...[...new Set(dead.map((e) => e.field))].map(
      (name) =>
        `Wyjątek „${name}” nie działa: w kodzie nie ma takiego pola. Jeśli ma nową nazwę, przenieś decyzje: stonekeep migracja --rename ${name}=<nowa nazwa>. Jeśli pole usunięto, usuń wyjątek.`,
    ),
  ];
  for (const name of new Set(
    [accepted, proposed].flatMap((p) => p?.policy.exceptions ?? []).map((e) => e.field),
  )) {
    const ids = meantBy(name);
    if (ids.length > 1)
      notes.push(
        `Wyjątek „${name}” pasuje do kilku pól: ${ids.join(', ')}. Nie działa dla żadnego z nich, dopóki nie wpiszesz pełnej nazwy.`,
      );
  }
  if (
    accepted &&
    proposed &&
    accepted.ref.sha256 !== proposed.ref.sha256 &&
    ruleChanges.length > 0 &&
    accepted.ref.revision === proposed.ref.revision
  )
    notes.push(
      `Zasady zmieniono, a ich oznaczenie wersji (revision) zostało takie samo: ${accepted.ref.revision}. Nadaj nowe, żeby było wiadomo, których zasad dotyczy wynik.`,
    );
  return {
    version: 1,
    kind: 'change-review',
    ok: decision !== 'block' && gaps.length === 0,
    decision,
    complete: gaps.length === 0,
    gaps,
    comparedWith: input.comparedWith,
    scope: input.scope,
    items: sorted,
    history: {
      transfers: kept.length,
      problems: unique(problems),
      questions: unique(questions.map(judge)),
      ...(undecidedGrave.length > 0 && { undecidedGrave: unique(undecidedGrave) }),
    },
    unchecked: [...(input.unchecked ?? [])],
    ...(input.record?.length && { record: [...input.record] }),
    unread: [...(input.unread ?? [])],
    openValues: openIn(input.unchecked, false),
    otherOpenValues: openIn(input.unchecked, true),
    receives: receivers(input.head.transfers),
    policy: {
      accepted: accepted?.ref ?? null,
      proposed: proposed?.ref ?? null,
      changed: accepted?.ref.sha256 !== proposed?.ref.sha256,
    },
    notes,
  };
}

/**
 * A ban on one of several tables that the code may mean. Nobody knows whether it is broken, so it is
 * neither a violation nor a green result; one line of the settings or an exception settles it. The client
 * reads only what stands before the colon.
 */
function unsettledGaps(items: readonly ChangeItem[]): string[] {
  const out = new Set<string>();
  for (const i of items) {
    const open = [...new Set([i.accepted, i.proposed].flatMap((v) => v.unsettled ?? []))];
    const [first] = open;
    if (first === undefined) continue;
    const where = i.location ? ` (${i.location.file}:${i.location.line})` : '';
    const type = i.model ?? i.fieldId.split('.').slice(-2)[0] ?? '';
    const table = first.slice(0, first.lastIndexOf('.'));
    const ban = [i.accepted, i.proposed].find((v) => v.unsettled)?.because ?? '';
    const to = i.recipient === undefined ? '' : `, a dostaje je ${i.recipient}`;
    out.add(
      `Ta zmiana może łamać zakaz klienta: zakaz „${ban}” dotyczy ${open.join(', ')}${to}${where}. ` +
        (i.likely
          ? `Nie jest to pewne, bo wartość o tej nazwie nie ma w kodzie typu. Nadaj jej typ i wskaż go w flows.models albo dopisz wyjątek.`
          : i.untyped
            ? `Nie jest to pewne, bo „${type}” nie ma w kodzie typu. Jeśli to ta tabela, wpisz w flows.models: "${type}": "${table}". Możesz też nadać typ, np. w PHP: function f(User $${type}).`
            : `Nie jest to pewne, bo kod nie mówi, czy to ta tabela. Wskaż tabelę w flows.models: ${type}: ${table}.`),
    );
  }
  return [...out];
}

/** Purpose and owner in one line, when both say something. */
function answerOf(a: Pick<FieldPolicy, 'purpose' | 'owner'> | undefined): string | undefined {
  if (saysNothing(a?.purpose) || saysNothing(a?.owner)) return undefined;
  const short = (x = ''): string => {
    const flat = x.replace(/\s+/g, ' ').trim();
    return flat.length > 50 ? `${flat.slice(0, 49)}…` : flat;
  };
  return `cel: ${short(a?.purpose)}, odpowiada: ${short(a?.owner)}`;
}

/** Purpose and owner of the field, when somebody wrote both and named this recipient with them. */
function answersFor(
  snapshot: ReviewSnapshot,
  id: string,
  recipient: string | undefined,
): string | undefined {
  const a = own(snapshot.policy?.fields ?? {}, id);
  return recipient !== undefined &&
    a?.recipients?.some((r) => recipientKey(r) === recipientKey(recipient))
    ? answerOf(a)
    : undefined;
}

const at = ({
  file,
  line,
  ...more
}: Location & { step?: string | undefined }): Location & { step?: string } => ({
  file,
  line,
  ...(more.step !== undefined && { step: more.step }),
});
/** Grave data that leaves for a log or a recipient and waits for somebody: the reader has to meet it first. */
const isGraveWay = (i: ChangeItem): boolean =>
  i.decision !== 'show' && i.sink !== undefined && isGraveCategory(i.category);

const files = (t: Transfer): string => [...new Set(placesInCode(t).map((p) => p.file))].join(', ');
/** Paths in the code come first: they say where to look. */
const order = (t: Transfer): number => (t.origin === 'code' ? 0 : 1);
const weakestHidden = (t: Transfer): string =>
  t.places.find((p) => p.protection !== 'none')?.protection ?? 'unclear';
const byId = (fields: readonly DataMapField[]): Map<string, DataMapField> =>
  new Map(fields.map((f) => [f.id, f]));

function own<T>(record: Readonly<Record<string, T>>, key: string): T | undefined {
  return Object.hasOwn(record, key) ? record[key] : undefined;
}

const blocksRecipient = (findings: readonly ReviewFinding[], t: Transfer): boolean =>
  findings.some(
    (f) =>
      f.rule === 'recipient-added' &&
      f.blocking &&
      f.fieldId === t.fieldId &&
      recipientKey(f.after) === recipientKey(t.recipient),
  );

/** New id -> old id, only where one field went and one came. Anything else stays two changes. */
function renames(findings: readonly ReviewFinding[]): Map<string, string> {
  const from = new Map<string, Set<string>>();
  const to = new Map<string, Set<string>>();
  for (const { before, after } of findings) {
    if (before === undefined || after === undefined) continue;
    from.set(after, (from.get(after) ?? new Set()).add(before));
    to.set(before, (to.get(before) ?? new Set()).add(after));
  }
  const out = new Map<string, string>();
  for (const [now, was] of from) {
    const [only] = was;
    if (was.size === 1 && only !== undefined && to.get(only)?.size === 1) out.set(now, only);
  }
  return out;
}

const itemId = (r: Raw): string =>
  JSON.stringify([
    r.kind,
    r.origin === 'code' && r.recipient !== undefined
      ? 'transfer'
      : r.sink !== undefined
        ? 'transfer'
        : r.origin,
    r.fieldId,
    r.sink ?? '',
    recipientKey(r.recipient),
    ...(r.via === undefined ? [] : [r.via]),
    r.kind === 'moved' ? '' : (r.before ?? ''),
    r.kind === 'moved' ? '' : (r.after ?? ''),
  ]);

function unique(items: readonly ChangeItem[]): ChangeItem[] {
  const out = new Map<string, ChangeItem>();
  for (const i of items) {
    const known = out.get(i.id);
    if (!known || stricter(known.decision, i.decision) !== known.decision) out.set(i.id, i);
  }
  return [...out.values()];
}

/** Each edit of the rules on its own, in identifiers. */
function policyChanges(
  was: ChangePolicy | undefined,
  now: ChangePolicy | undefined,
): { what: string; before?: string; after?: string; foreign?: true }[] {
  const out: { what: string; before?: string; after?: string; foreign?: true }[] = [];
  const diff = (what: string, before: string | undefined, after: string | undefined): void => {
    if (before !== after)
      out.push({
        what,
        ...(before !== undefined && { before }),
        ...(after !== undefined && { after }),
      });
  };
  if (was && !now) out.push({ what: 'rules:file', before: was.revision });
  if (!was && now) out.push({ what: 'rules:file', after: now.revision });
  if (was && now) {
    // rules copied from another client carry that client's exceptions
    for (const key of ['organization', 'project'] as const)
      if (was[key] !== undefined && was[key] !== now[key])
        out.push({ what: `rules:${key}`, before: was[key], after: now[key] ?? '', foreign: true });
  }
  if (!was && !now) return out;
  const kinds = new Set([
    ...Object.keys(was?.decisions ?? {}),
    ...Object.keys(now?.decisions ?? {}),
  ]);
  for (const k of kinds as Set<keyof ChangePolicy['decisions']>)
    diff(`decision:${k}`, was?.decisions[k], now?.decisions[k]);
  const bans = (p: ChangePolicy | undefined) =>
    new Map(
      (p?.prohibitions ?? []).map((b) => [b.id, JSON.stringify(sortedBan({ ...b, reason: '' }))]),
    );
  const [b0, b1] = [bans(was), bans(now)];
  for (const id of new Set([...b0.keys(), ...b1.keys()]))
    if (b0.get(id) !== b1.get(id))
      diff(
        `prohibition:${id}`,
        b0.has(id) ? 'set' : undefined,
        b1.has(id) ? (b0.has(id) ? 'edited' : 'set') : undefined,
      );
  const exceptions = (p: ChangePolicy | undefined) => {
    const all = new Map<string, string>();
    for (const e of p?.exceptions ?? []) {
      const key = `exception:${e.rule}:${e.field}${e.recipient ? `:${recipientKey(e.recipient)}` : ''}`;
      const known = all.get(key);
      if (known === undefined || known < e.expiresOn) all.set(key, e.expiresOn);
    }
    return all;
  };
  const [e0, e1] = [exceptions(was), exceptions(now)];
  for (const key of new Set([...e0.keys(), ...e1.keys()])) diff(key, e0.get(key), e1.get(key));
  const names = (p: ChangePolicy | undefined) => new Set(p?.aiRecipients.map(recipientKey));
  const [n0, n1] = [names(was), names(now)];
  for (const n of new Set([...n0, ...n1]))
    if (n0.has(n) !== n1.has(n))
      diff(`ai-recipient:${n}`, n0.has(n) ? 'set' : undefined, n1.has(n) ? 'set' : undefined);
  return out;
}

const sortedBan = (b: object): object =>
  Object.fromEntries(
    Object.entries(b)
      .sort(([x], [y]) => compareStrings(x, y))
      .map(([k, v]) => [k, Array.isArray(v) ? [...(v as string[])].sort(compareStrings) : v]),
  );

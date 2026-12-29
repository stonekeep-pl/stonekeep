/**
 * Compares two versions of the data map and its policy and lists what the owner has to answer.
 * Pure: no files, no clock, no network. Identifiers only, never the text of a decision.
 *
 * Which policy decides. A pull request must not be able to switch off the check it is judged by:
 *  - a rule blocks when the base OR the head policy lists it. A rule added in the pull request works
 *    at once. A rule removed in it still blocks this time.
 *  - for a rule that the base lists, an exception counts only when both versions have it: one added
 *    or extended in the pull request starts to work after the merge, one withdrawn stops at once.
 *    So an exception is agreed first, in its own small change. For a rule that the head introduces,
 *    the exceptions introduced with it count.
 *  - every such edit is a `policy-changed` finding, because the merge puts it into force. No
 *    exception silences it.
 *  - the scan settings belong to the rules: their edits are `policy-changed` too, and a field that
 *    they hide is asked about as a new field.
 *  - without a policy on either side nothing blocks: there are only questions.
 */
import { letsInMore } from './datamap.js';
import { fieldFinder } from './identity.js';
import { normalizeName } from './normalize.js';
import { expiredExceptions, isExcepted, policyGaps } from './policy.js';
import {
  REVIEW_RULES,
  saysNothing,
  type DataPolicy,
  type FieldPolicy,
  type PolicyException,
  type ReviewFinding,
  type ReviewOptions,
  type ReviewResult,
  type ReviewRule,
  type ReviewSnapshot,
} from './review-types.js';
import { compareStrings } from './text.js';
import type { DataMap, DataMapField } from './types.js';

/** At most this many questions "is it the same field?" per new field. */
const MAX_RENAME_CANDIDATES = 3;

type Draft = Omit<ReviewFinding, 'blocking'>;

/** Compare two snapshots. The same input gives the same findings in the same order. */
export function reviewChanges(
  earlier: ReviewSnapshot,
  head: ReviewSnapshot,
  options: ReviewOptions,
): ReviewResult {
  const base = withNamesOf(head, earlier);
  const before = indexFields(base.map);
  const after = indexFields(head.map);
  // A field that a new setting or marker hides is asked about like any other new field. Otherwise
  // one line of configuration would let it in without a word.
  const hidden = new Map(
    (head.hidden ?? []).filter((h) => !after.has(h.field.id)).map((h) => [h.field.id, h]),
  );
  const added = [
    ...[...after.values()].filter((f) => !before.has(f.id)),
    ...[...hidden.values()].map((h) => h.field).filter((f) => !before.has(f.id)),
  ];
  const missing = [...before.values()].filter((f) => !after.has(f.id));
  const removed = missing.filter((f) => !hidden.has(f.id));
  const about = (f: DataMapField): Omit<Draft, 'rule'> => {
    const h = hidden.get(f.id);
    return { fieldId: f.id, location: (h?.field ?? f).location, ...(h && { hiddenBy: h.by }) };
  };

  // Without a policy nobody records decisions here yet, and `field-added` is the whole question.
  const adopted = base.adoptedBlocking ?? [];
  const keepsDecisions =
    head.policy !== undefined || base.policy !== undefined || adopted.length > 0;

  const findings: Draft[] = [
    ...added.map((f): Draft => ({ rule: 'field-added', ...about(f) })),
    ...missing.map((f): Draft => ({ rule: 'field-removed', ...about(f) })),
    ...added
      .filter((f) => keepsDecisions && !isDecided(fieldPolicy(head.policy, f.id)))
      .map((f): Draft => ({ rule: 'decision-missing', ...about(f) })),
    ...possibleRenames(removed, added),
    ...recipientChanges(base, head, before, after),
    ...policyState(base, head, after, options.today),
  ];
  const meaningsBefore = meanings(base.map);
  const meaningsAfter = meanings(head.map);
  for (const now of after.values()) {
    if (!before.has(now.id)) continue;
    const meaning = meaningChange(meaningsBefore.get(now.id), meaningsAfter.get(now.id));
    if (meaning) {
      findings.push({
        rule: 'meaning-changed',
        fieldId: now.id,
        location: now.location,
        ...meaning,
      });
    }
    for (const change of decisionChanges(
      fieldPolicy(base.policy, now.id),
      fieldPolicy(head.policy, now.id),
    )) {
      findings.push({
        rule: 'decision-changed',
        fieldId: now.id,
        location: now.location,
        ...change,
      });
    }
  }

  const inBase = new Set([...(base.policy?.blocking ?? []), ...adopted]);
  const inHead = new Set(head.policy?.blocking);
  const blocks = (rule: ReviewRule): boolean => inBase.has(rule) || inHead.has(rule);
  const excused = ({ fieldId, rule }: Draft): boolean =>
    isExcepted(head.policy, fieldId, rule, options.today) &&
    (!inBase.has(rule) || isExcepted(base.policy, fieldId, rule, options.today));

  const result = [
    ...findings.map((f) => ({ ...f, blocking: blocks(f.rule) && !excused(f) })),
    ...[
      ...policyChanges(base.policy, head.policy, options.today),
      ...settingChanges(base, head),
    ].map((f) => ({
      ...f,
      // Rules were accepted somewhere and nobody can say that they are not the rules of this project.
      blocking: blocks(f.rule) || (f.fieldId.startsWith('unmatched:') && inBase.size > 0),
    })),
  ];
  const ordered = uniqueSorted(result.map((f) => withFile(f, head.files ?? base.files)));
  const notes = [...(base.notes ?? []), ...(head.notes ?? [])];
  return {
    version: 1,
    findings: ordered,
    ok: !ordered.some((f) => f.blocking),
    ...(notes.length > 0 && { notes }),
  };
}

// ---------------------------------------------------------------------------
// Map

/** The fields of the head that a name of the base can mean. Undefined: the names cannot differ. */
export function fieldsNamed(
  head: ReviewSnapshot,
  base: ReviewSnapshot,
): ((id: string) => DataMapField[]) | undefined {
  if (base.map.version !== 1 || head.map.version !== 2) return undefined;
  return fieldFinder([...head.map.fields, ...(head.hidden ?? []).map((h) => h.field)]);
}

/**
 * `users.email` in an old map and `auth.users.email` in the new one are the same field, as long as
 * the old name fits no other field. Otherwise a migration would look like a new field.
 *
 * An old entry that fits several fields says nothing about any of them, so it is left out and noted:
 * all of them are new. Kept, it would be one more field, with its own paths and its own "removed".
 */
export function withNamesOf<T extends ReviewSnapshot>(head: ReviewSnapshot, base: T): T {
  return withRenames(head, withSchemas(head, base));
}

/**
 * Earlier names of the base and what a person called them since. The record stands in the map of the change
 * itself, so it counts only where the change did nothing else: the old field is gone, the new one was not
 * there, and both hold the same kind of data. Otherwise one line could carry an approval to another field.
 */
export function renamesSince(
  head: ReviewSnapshot,
  base: ReviewSnapshot,
): ReadonlyMap<string, DataMapField> {
  // read under the new names already: the old ones are gone from it, and the rules still need them
  if (base.renames) return base.renames;
  const now = new Map(head.map.fields.map((f) => [f.id, f]));
  const before = new Map(base.map.fields.map((f) => [f.id, f]));
  return new Map(
    Object.entries(head.map.renamed ?? {}).flatMap(([id, { from }]) => {
      const [was, is] = [before.get(from), now.get(id)];
      return was && is && !now.has(from) && !before.has(id) && was.category === is.category
        ? [[from, is] as const]
        : [];
    }),
  );
}

/**
 * The same for decisions in the config, which the map does not list: "not personal" goes with the field when
 * it can hold no more than before. Only the note beside it differs then.
 */
function settingsRenamed(head: ReviewSnapshot, base: ReviewSnapshot): ReviewSnapshot['settings'] {
  const { settings } = base;
  if (!settings || !head.settings) return settings;
  const out = { ...settings };
  for (const [id, { from }] of Object.entries(head.map.renamed ?? {})) {
    const [was, is] = [`overrides.${from}`, `overrides.${id}`];
    const [before, now] = [own(settings, was), own(head.settings, is)];
    if (!before || !now || own(head.settings, was) || own(settings, is)) continue;
    const [held, holds] = [own(base.map.settled, from), own(head.map.settled, id)];
    if (before.shown !== now.shown || (held && holds && letsInMore(held, holds))) continue;
    Reflect.deleteProperty(out, was);
    out[is] = now;
  }
  return out;
}

function withRenames<T extends ReviewSnapshot>(head: ReviewSnapshot, base: T): T {
  if (base.renames) return base;
  const now = renamesSince(head, base);
  const settings = settingsRenamed(head, base);
  if (now.size === 0) return settings === base.settings ? base : { ...base, settings };
  const named = (id: string): string => now.get(id)?.id ?? id;
  const keys = <T>(of: Readonly<Record<string, T>>): Record<string, T> =>
    Object.fromEntries(Object.entries(of).map(([id, value]) => [named(id), value]));
  const { map, policy, connectorRecipients } = base;
  return {
    ...base,
    settings,
    renames: now,
    map: {
      ...map,
      fields: map.fields.map((f) => {
        const is = now.get(f.id);
        if (!is) return f;
        const { id, entity, field, schema, dataSource } = is;
        return { ...f, id, entity, field, schema, dataSource };
      }),
    },
    ...(policy && {
      policy: {
        ...policy,
        fields: keys(policy.fields),
        exceptions: policy.exceptions.map((e) => ({ ...e, field: named(e.field) })),
      },
    }),
    ...(connectorRecipients && { connectorRecipients: keys(connectorRecipients) }),
  };
}

function withSchemas<T extends ReviewSnapshot>(head: ReviewSnapshot, base: T): T {
  const find = fieldsNamed(head, base);
  if (!find) return base;
  const unclear = (id: string): boolean => find(id).length > 1;
  const renamed = (id: string): string => (unclear(id) ? id : (find(id)[0]?.id ?? id));
  const keys = <T>(of: Readonly<Record<string, T>>): Record<string, T> =>
    Object.fromEntries(Object.entries(of).map(([id, value]) => [renamed(id), value]));
  const { map, policy, connectorRecipients, notes = [] } = base;
  const left = map.fields.map((f) => f.id).filter(unclear);
  return {
    ...base,
    map: {
      ...map,
      fields: map.fields
        .filter((f) => !unclear(f.id))
        .map((f) => {
          const now = find(f.id)[0];
          if (!now) return f;
          const { id, schema, dataSource } = now;
          // the whole identity: with the id alone it would count as a second field of that name
          return {
            ...f,
            id,
            ...(schema !== undefined && { schema }),
            ...(dataSource !== undefined && { dataSource }),
          };
        }),
    },
    ...(policy && {
      policy: {
        ...policy,
        fields: keys(policy.fields),
        exceptions: policy.exceptions.map((e) => ({ ...e, field: renamed(e.field) })),
      },
    }),
    ...(connectorRecipients && {
      connectorRecipients: keys(
        Object.fromEntries(Object.entries(connectorRecipients).filter(([id]) => !unclear(id))),
      ),
    }),
    ...(left.length > 0 && { notes: [...notes, { code: 'base-name-unclear', items: left }] }),
  };
}

/**
 * A damaged or hand-edited map can hold an id twice. The loader refuses that in the head version.
 * Here the first one, in an order that does not depend on the file, gives the location, and
 * `meanings` compares all of them.
 */
function indexFields(map: DataMap): Map<string, DataMapField> {
  const sorted = [...map.fields].sort(
    (a, b) =>
      compareStrings(a.id, b.id) ||
      compareStrings(a.category, b.category) ||
      compareStrings(a.rule, b.rule) ||
      compareStrings(a.source, b.source) ||
      compareStrings(a.location.file, b.location.file) ||
      a.location.line - b.location.line,
  );
  const byId = new Map<string, DataMapField>();
  for (const f of sorted) if (!byId.has(f.id)) byId.set(f.id, f);
  return byId;
}

function meanings(map: DataMap): Map<string, DataMapField[]> {
  const byId = new Map<string, DataMapField[]>();
  for (const f of map.fields) push(byId, f.id, f);
  return byId;
}

/**
 * The most telling difference only: a new category nearly always comes with a new rule. Confidence
 * and location are not part of the meaning, so moving a file or reordering columns gives nothing.
 * An id that is listed twice with two categories shows both.
 */
function meaningChange(
  was: readonly DataMapField[] = [],
  now: readonly DataMapField[] = [],
): { before: string; after: string } | undefined {
  for (const key of ['category', 'rule', 'source'] as const) {
    const values = (list: readonly DataMapField[]): string =>
      [...new Set(list.map((f) => f[key]))].sort(compareStrings).join(' + ');
    if (values(was) !== values(now)) return { before: values(was), after: values(now) };
  }
  return undefined;
}

/**
 * Questions about pairs "gone + new" with the same category. The same field name in another entity
 * is stronger evidence than another name in the same entity, so weaker pairs are asked about only
 * when there is no stronger one. `field-added` and `field-removed` are always reported as well.
 */
function possibleRenames(
  removed: readonly DataMapField[],
  added: readonly DataMapField[],
): Draft[] {
  const byName = new Map<string, DataMapField[]>();
  const byEntity = new Map<string, DataMapField[]>();
  for (const f of removed) {
    push(byName, `${f.category}\n${nameKey(f.field)}`, f);
    push(byEntity, `${f.category}\n${nameKey(f.entity)}`, f);
  }
  return added.flatMap((now) => {
    const candidates =
      byName.get(`${now.category}\n${nameKey(now.field)}`) ??
      byEntity.get(`${now.category}\n${nameKey(now.entity)}`) ??
      [];
    return candidates
      .map((was) => ({ was, score: commonWords(was.id, now.id) }))
      .sort((a, b) => b.score - a.score || compareStrings(a.was.id, b.was.id))
      .slice(0, MAX_RENAME_CANDIDATES)
      .map(({ was }): Draft => ({
        rule: 'possible-rename',
        fieldId: now.id,
        location: now.location,
        before: was.id,
        after: now.id,
      }));
  });
}

/** `phoneNumber` and `phone_number` are one name. A name without Latin letters is kept as it is. */
function nameKey(name: string): string {
  return normalizeName(name) || name;
}

function commonWords(a: string, b: string): number {
  const words = new Set(nameKey(a).split('_'));
  return new Set(
    nameKey(b)
      .split('_')
      .filter((w) => words.has(w)),
  ).size;
}

// ---------------------------------------------------------------------------
// Decisions

/** Own properties only: a field can be called `constructor`. */
function own<T>(record: Readonly<Record<string, T>> | undefined, key: string): T | undefined {
  return record !== undefined && Object.hasOwn(record, key) ? record[key] : undefined;
}

function fieldPolicy(policy: DataPolicy | undefined, id: string): FieldPolicy | undefined {
  return own(policy?.fields, id);
}

/** Line breaks and indentation of YAML text are not a change of the decision. */
function flat(text: string | undefined): string {
  return (text ?? '').replace(/\s+/g, ' ').trim();
}

/** An answer that settles something: neither empty nor `nie ustalono` nor a sign in its place. */
function settled(text: string | undefined): string {
  return saysNothing(text) ? '' : flat(text);
}

function isDecided(policy: FieldPolicy | undefined): boolean {
  return settled(policy?.purpose) !== '' && settled(policy?.owner) !== '';
}

/**
 * Rewriting or deleting an answer counts. Filling in an empty one is what we ask people to do.
 * Purpose, owner, activity, retention and notice give one finding without their text. The agreed category and the
 * review date are identifiers, so each gives its own finding with the values.
 */
function decisionChanges(
  was: FieldPolicy | undefined,
  now: FieldPolicy | undefined,
): Pick<ReviewFinding, 'before' | 'after'>[] {
  const changed = (key: Exclude<keyof FieldPolicy, 'recipients'>): boolean =>
    settled(was?.[key]) !== '' && settled(was?.[key]) !== settled(now?.[key]);
  const out: Pick<ReviewFinding, 'before' | 'after'>[] = [];
  if ((['purpose', 'owner', 'activity', 'retention', 'noticeReview'] as const).some(changed))
    out.push({});
  for (const key of ['category', 'reviewBy'] as const) {
    if (!changed(key)) continue;
    const value = flat(now?.[key]);
    out.push({ before: flat(was?.[key]), ...(value !== '' && { after: value }) });
  }
  return out;
}

/** Overdue reviews, expired exceptions and entries about things that do not exist. */
function policyState(
  base: ReviewSnapshot,
  head: ReviewSnapshot,
  after: ReadonlyMap<string, DataMapField>,
  today: string,
): Draft[] {
  const at = (id: string) => ({ fieldId: id, ...locationOf(after.get(id)) });
  const out = expiredExceptions(head.policy, today).map((e): Draft => ({
    rule: 'exception-expired',
    ...at(e.field),
    before: e.expiresOn,
  }));
  for (const [id, policy] of Object.entries(head.policy?.fields ?? {})) {
    // An entry about a missing field is dangling. Its review date says nothing more.
    if (after.has(id) && policy.reviewBy !== undefined && policy.reviewBy < today) {
      out.push({ rule: 'review-overdue', ...at(id), before: policy.reviewBy });
    }
  }
  // Without a ROPA file in either version there is nothing to check an activity against.
  const activities = head.activities ?? (base.activities ? [] : undefined);
  const gaps = policyGaps({ ...head, activities });
  for (const id of gaps.dangling) {
    // An exception can name a column that a connector sends and the map does not list.
    const sent = own(head.connectorRecipients, id) !== undefined;
    if (sent && !fieldPolicy(head.policy, id)) continue;
    out.push({ rule: 'policy-dangling', ...at(id) });
  }
  for (const { fieldId, activity } of activities ? gaps.unknownActivities : []) {
    if (after.has(fieldId)) out.push({ rule: 'policy-dangling', ...at(fieldId), before: activity });
  }
  return out;
}

/** What the pull request does to the check itself: the `blocking` list and the exceptions. */
function policyChanges(
  was: DataPolicy | undefined,
  now: DataPolicy | undefined,
  today: string,
): Draft[] {
  const out: Draft[] = [];
  for (const rule of was?.blocking ?? []) {
    if (!now?.blocking.includes(rule)) {
      out.push({ rule: 'policy-changed', fieldId: `blocking:${rule}`, before: rule });
    }
  }
  // Also for a first policy: from now on these rules can stop everybody's work.
  for (const rule of now?.blocking ?? []) {
    if (!was?.blocking.includes(rule)) {
      out.push({ rule: 'policy-changed', fieldId: `blocking:${rule}`, after: rule });
    }
  }
  const about = (e: PolicyException) => ({
    rule: 'policy-changed' as const,
    fieldId: `exception:${e.field}:${e.rule}`,
  });
  const key = (e: PolicyException): string => JSON.stringify([e.field, e.rule]);
  const full = (e: PolicyException): string =>
    JSON.stringify([e.field, e.rule, e.expiresOn, flat(e.reason), flat(e.approvedBy)]);
  const latest = (list: readonly PolicyException[]): Map<string, PolicyException> => {
    const byKey = new Map<string, PolicyException>();
    for (const e of list) {
      const other = byKey.get(key(e));
      if (!other || other.expiresOn < e.expiresOn) byKey.set(key(e), e);
    }
    return byKey;
  };
  const oldExceptions = latest(was?.exceptions ?? []);
  const newExceptions = latest(now?.exceptions ?? []);
  const oldFull = new Set((was?.exceptions ?? []).map(full));
  for (const e of now?.exceptions ?? []) {
    if (oldFull.has(full(e))) continue;
    const old = oldExceptions.get(key(e));
    out.push({
      ...about(e),
      ...(old ? { before: old.expiresOn } : {}),
      after: e.expiresOn,
    });
  }
  for (const [k, e] of oldExceptions) {
    // Clearing out an expired exception changes nothing.
    if (!newExceptions.has(k) && e.expiresOn >= today) {
      out.push({ ...about(e), before: e.expiresOn });
    }
  }
  return out;
}

/**
 * Settings decide what the scanner can see, so a change of them is a change of the rules. Only the
 * name of the setting is shown, and a value when it is a category, `ignore` or a number.
 */
function settingChanges(base: ReviewSnapshot, head: ReviewSnapshot): Draft[] {
  const out = (base.unreadable ?? []).map((file): Draft => ({
    rule: 'policy-changed',
    fieldId: `unreadable:${file}`,
    location: { file, line: 1 },
  }));
  if (base.unmatched !== undefined) {
    out.push({ rule: 'policy-changed', fieldId: `unmatched:${base.unmatched}` });
  }
  if (!base.settings || !head.settings) return out;
  for (const name of new Set([...Object.keys(base.settings), ...Object.keys(head.settings)])) {
    const was = own(base.settings, name);
    const now = own(head.settings, name);
    if (was?.digest === now?.digest) continue;
    out.push({
      rule: 'policy-changed',
      fieldId: `config:${name}`,
      ...(was?.shown !== undefined && { before: was.shown }),
      ...(now?.shown !== undefined && { after: now.shown }),
    });
  }
  return out;
}

// ---------------------------------------------------------------------------
// Recipients

/**
 * Recipients written in the policy and those that follow from the connectors are one list: moving
 * `stripe` from one to the other is not a change. A connector with its own name or address is
 * another recipient than `stripe`: the policy entry must not cover it. New fields are included, because a field that
 * leaves the company at once is the question that matters most. For a removed field `field-removed`
 * already asks about the data.
 */
function recipientChanges(
  base: ReviewSnapshot,
  head: ReviewSnapshot,
  before: ReadonlyMap<string, DataMapField>,
  after: ReadonlyMap<string, DataMapField>,
): Draft[] {
  const ids = new Set([
    ...after.keys(),
    ...before.keys(),
    // A connector can send a column that the map does not list.
    ...Object.keys(head.connectorRecipients ?? {}),
    ...Object.keys(base.connectorRecipients ?? {}),
  ]);
  const out: Draft[] = [];
  for (const id of ids) {
    const gone = before.has(id) && !after.has(id);
    const at = { fieldId: id, ...locationOf(after.get(id)) };
    const was = recipientsOf(base, id, true);
    // A policy entry left behind by a removed field sends nothing: that is `policy-dangling`.
    const now = recipientsOf(head, id, after.has(id));
    const missingFrom = (list: readonly string[]) => {
      const keys = new Set(list.map(recipientKey));
      return (r: string): boolean => !keys.has(recipientKey(r));
    };
    for (const r of now.filter(missingFrom(was))) {
      out.push({ rule: 'recipient-added', ...at, after: r });
    }
    if (gone) continue;
    for (const r of was.filter(missingFrom(now))) {
      out.push({ rule: 'recipient-removed', ...at, before: r });
    }
  }
  return out;
}

function recipientsOf(snapshot: ReviewSnapshot, id: string, withPolicy: boolean): string[] {
  const listed = withPolicy ? (fieldPolicy(snapshot.policy, id)?.recipients ?? []) : [];
  const connectors = own(snapshot.connectorRecipients, id) ?? [];
  const out = new Map<string, string>();
  for (const r of [...[...listed].sort(compareStrings), ...[...connectors].sort(compareStrings)]) {
    if (flat(r) !== '' && !out.has(recipientKey(r))) out.set(recipientKey(r), flat(r));
  }
  return [...out.values()];
}

function recipientKey(name: string): string {
  return flat(name).toLowerCase();
}

// ---------------------------------------------------------------------------
// Output

function locationOf(field: DataMapField | undefined): Pick<ReviewFinding, 'location'> {
  return field ? { location: field.location } : {};
}

function push<T>(map: Map<string, T[]>, key: string, value: T): void {
  const list = map.get(key);
  if (list) list.push(value);
  else map.set(key, [value]);
}

/** A finding that is not about one field points to the file where the change was made. */
function withFile(f: ReviewFinding, files: ReviewSnapshot['files']): ReviewFinding {
  if (f.location || !files) return f;
  const file = f.fieldId.startsWith('config:')
    ? files.config
    : f.rule.startsWith('recipient-')
      ? files.connector
      : files.policy;
  return { ...f, location: { file, line: 1 } };
}

/** By field, then in the order of REVIEW_RULES, so one field's questions stay together. */
function uniqueSorted(findings: readonly ReviewFinding[]): ReviewFinding[] {
  const sorted = [...findings].sort(
    (a, b) =>
      compareStrings(a.fieldId, b.fieldId) ||
      REVIEW_RULES.indexOf(a.rule) - REVIEW_RULES.indexOf(b.rule) ||
      compareStrings(a.before ?? '', b.before ?? '') ||
      compareStrings(a.after ?? '', b.after ?? '') ||
      // Two equal findings differ at most in `blocking`: the stricter one is kept.
      Number(b.blocking) - Number(a.blocking),
  );
  const seen = new Set<string>();
  return sorted.filter((f) => {
    const key = JSON.stringify([f.fieldId, f.rule, f.before, f.after]);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

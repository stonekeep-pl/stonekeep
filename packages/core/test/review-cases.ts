/**
 * Fixtures for the data-map review. Expectations come from the requirement and from
 * `review-types.ts`, not from the implementation. Synthetic identifiers only.
 *
 * Decisions taken where the contract is silent (each one is repeated in the test report):
 *  - (coordinator decision) a rule blocks when the base OR the head policy lists it, so a rule
 *    dropped in the pull request keeps blocking. An exception counts only when it exists in
 *    both versions. Any edit of `blocking` or of the exceptions is reported as `policy-changed`
 *    (fieldId `blocking:<rule>` or `exception:<field>:<rule>`), which no exception can silence.
 *  - an exception is valid through `expiresOn` inclusive; it is expired when today is later.
 *  - `reviewBy` is overdue only when it is earlier than today.
 *  - (coordinator decision) `possible-rename` comes together with field-added and field-removed:
 *    the contract says a rename is never treated silently, so the owner sees the pair and the question.
 *  - decision-changed covers purpose, owner, activity, agreed category and reviewBy, but only when
 *    a value existed in base and differs in head (first-time values are not rewrites).
 *  - without a head policy there is nothing to ask against: no `decision-missing`.
 *  - (coordinator decision) without a base map the loader passes an empty map, so every head
 *    field is field-added; the summary is the renderer's job.
 *  - recipients are the union of policy and connector declarations, compared as sets.
 */
import { expect } from 'vitest';
import type {
  DataPolicy,
  FieldPolicy,
  PolicyException,
  ReviewRule,
  ReviewSnapshot,
} from '../src/review-types.js';
import type { DataMapField } from '../src/types.js';

export const TODAY = '2026-06-15';

export interface Expected {
  rule: ReviewRule;
  fieldId: string;
  blocking: boolean;
}

export interface ReviewCase {
  name: string;
  base: ReviewSnapshot;
  head: ReviewSnapshot;
  expected: Expected[];
  ok: boolean;
  /** Extra assertions on the findings, for locations and before/after. */
  extra?: (findings: readonly Finding[]) => void;
}

export interface Finding {
  rule: string;
  fieldId: string;
  blocking: boolean;
  location?: { file: string; line: number } | undefined;
  before?: string | undefined;
  after?: string | undefined;
}

export function field(
  id: string,
  category: string,
  o: {
    rule?: string;
    source?: DataMapField['source'];
    file?: string;
    line?: number;
    confidence?: number;
  } = {},
): DataMapField {
  const dot = id.indexOf('.');
  return {
    id,
    entity: id.slice(0, dot),
    field: id.slice(dot + 1),
    source: o.source ?? 'sql',
    location: { file: o.file ?? 'db/schema.sql', line: o.line ?? 1 },
    category,
    rule: o.rule ?? `rule-${category}`,
    confidence: o.confidence ?? 0.9,
  };
}

export function snap(
  fields: DataMapField[],
  extra: Omit<ReviewSnapshot, 'map'> = {},
): ReviewSnapshot {
  return { map: { version: 1, fields }, ...extra };
}

export function policy(p: {
  blocking?: ReviewRule[];
  fields?: Record<string, FieldPolicy>;
  exceptions?: PolicyException[];
}): DataPolicy {
  return {
    version: 1,
    blocking: p.blocking ?? [],
    fields: p.fields ?? {},
    exceptions: p.exceptions ?? [],
  };
}

const DECIDED: FieldPolicy = { purpose: 'obsługa konta', owner: 'zespół konta' };
const ORDER_DECIDED: FieldPolicy = { purpose: 'realizacja zamówień', owner: 'zespół zamówień' };

const EMAIL = field('users.email', 'email');
const PHONE = field('users.phone', 'phone');
const ADDRESS = field('orders.address', 'address');
const PESEL = field('users.numer_pesel', 'government_id', { line: 7 });

const baseFields = (): DataMapField[] => [EMAIL, ADDRESS];
const basePolicy = (blocking: ReviewRule[] = []): DataPolicy =>
  policy({
    blocking,
    fields: {
      'users.email': DECIDED,
      'orders.address': { ...ORDER_DECIDED, recipients: [] },
    },
  });
const headPolicy = (blocking: ReviewRule[], pesel?: FieldPolicy): DataPolicy =>
  policy({
    blocking,
    fields: {
      'users.email': DECIDED,
      'orders.address': { ...ORDER_DECIDED, recipients: ['kurier'] },
      ...(pesel ? { 'users.numer_pesel': pesel } : {}),
    },
  });

const exc = (
  fieldId: string,
  rule: PolicyException['rule'],
  expiresOn: string,
): PolicyException => ({
  field: fieldId,
  rule,
  reason: 'wyjątek na czas migracji',
  approvedBy: 'inspektor ochrony danych',
  expiresOn,
});

/** Base and head for the exception cases: the accepted policy lists decision-missing. */
function excCase(name: string, e: PolicyException, expected: Expected[], ok: boolean): ReviewCase {
  const pol = policy({
    blocking: ['decision-missing'],
    fields: { 'users.email': DECIDED },
    exceptions: [e],
  });
  return {
    name,
    base: snap([EMAIL], { policy: pol }),
    head: snap([EMAIL, PESEL], { policy: pol }),
    expected: [{ rule: 'field-added', fieldId: 'users.numer_pesel', blocking: false }, ...expected],
    ok,
  };
}

const PESEL_ADDED: Expected = {
  rule: 'field-added',
  fieldId: 'users.numer_pesel',
  blocking: false,
};
const PESEL_UNDECIDED = (blocking: boolean): Expected => ({
  rule: 'decision-missing',
  fieldId: 'users.numer_pesel',
  blocking,
});
const KURIER = (blocking: boolean): Expected => ({
  rule: 'recipient-added',
  fieldId: 'orders.address',
  blocking,
});

const addressWith = (recipients: string[]): ReviewSnapshot =>
  snap([EMAIL, ADDRESS], {
    policy: policy({
      fields: { 'users.email': DECIDED, 'orders.address': { ...ORDER_DECIDED, recipients } },
    }),
  });

const FULL = { 'users.email': DECIDED, 'orders.address': ORDER_DECIDED };

export const CASES: ReviewCase[] = [
  {
    name: 'main scenario: PESEL without purpose and a new recipient are questions, not failures',
    base: snap(baseFields(), { policy: basePolicy() }),
    head: snap([...baseFields(), PESEL], { policy: headPolicy([]) }),
    expected: [PESEL_ADDED, PESEL_UNDECIDED(false), KURIER(false)],
    ok: true,
  },
  {
    name: 'same, with decision-missing and recipient-added in the accepted blocking list',
    base: snap(baseFields(), { policy: basePolicy(['decision-missing', 'recipient-added']) }),
    head: snap([...baseFields(), PESEL], {
      policy: headPolicy(['decision-missing', 'recipient-added']),
    }),
    expected: [PESEL_ADDED, PESEL_UNDECIDED(true), KURIER(true)],
    ok: false,
  },
  {
    name: 'same, with a complete decision for the new field in the pull request',
    base: snap(baseFields(), { policy: basePolicy(['decision-missing']) }),
    head: snap([...baseFields(), PESEL], {
      policy: headPolicy(['decision-missing'], {
        purpose: 'weryfikacja tożsamości',
        owner: 'zespół HR',
      }),
    }),
    expected: [PESEL_ADDED, KURIER(false)],
    ok: true,
  },
  {
    name: 'purpose without an owner is still an open decision',
    base: snap(baseFields(), { policy: basePolicy() }),
    head: snap([...baseFields(), PESEL], {
      policy: { ...headPolicy([], { purpose: 'weryfikacja tożsamości' }) },
    }),
    expected: [PESEL_ADDED, PESEL_UNDECIDED(false), KURIER(false)],
    ok: true,
  },
  {
    name: 'a field named constructor is not mistaken for an existing decision',
    base: snap([EMAIL], { policy: policy({ fields: { 'users.email': DECIDED } }) }),
    head: snap([EMAIL, field('users.constructor', 'name')], {
      policy: policy({ fields: { 'users.email': DECIDED } }),
    }),
    expected: [
      { rule: 'field-added', fieldId: 'users.constructor', blocking: false },
      { rule: 'decision-missing', fieldId: 'users.constructor', blocking: false },
    ],
    ok: true,
  },
  {
    name: 'pure reordering of fields',
    base: snap([EMAIL, PHONE, ADDRESS], {
      policy: policy({ fields: { ...FULL, 'users.phone': DECIDED } }),
    }),
    head: snap([ADDRESS, PHONE, EMAIL], {
      policy: policy({ fields: { ...FULL, 'users.phone': DECIDED } }),
    }),
    expected: [],
    ok: true,
  },
  {
    name: 'moved file and line only',
    base: snap([EMAIL, ADDRESS]),
    head: snap([
      field('users.email', 'email', { file: 'db/moved.sql', line: 99 }),
      field('orders.address', 'address', { file: 'db/other.sql', line: 3 }),
    ]),
    expected: [],
    ok: true,
  },
  {
    name: 'confidence change only',
    base: snap([EMAIL]),
    head: snap([field('users.email', 'email', { confidence: 0.55 })]),
    expected: [],
    ok: true,
  },
  {
    name: 'same name, other category: meaning changed',
    base: snap([field('users.contact', 'email')]),
    head: snap([field('users.contact', 'phone', { rule: 'rule-email' })]),
    expected: [{ rule: 'meaning-changed', fieldId: 'users.contact', blocking: false }],
    ok: true,
    extra: (f) => {
      expect(f[0]?.before).toBe('email');
      expect(f[0]?.after).toBe('phone');
    },
  },
  {
    name: 'same name and category, other detection rule: meaning changed',
    base: snap([field('users.contact', 'email', { rule: 'rule-a' })]),
    head: snap([field('users.contact', 'email', { rule: 'rule-b' })]),
    expected: [{ rule: 'meaning-changed', fieldId: 'users.contact', blocking: false }],
    ok: true,
  },
  {
    name: 'same name, other source kind: meaning changed',
    base: snap([field('users.email', 'email', { source: 'sql' })]),
    head: snap([field('users.email', 'email', { source: 'prisma' })]),
    expected: [{ rule: 'meaning-changed', fieldId: 'users.email', blocking: false }],
    ok: true,
  },
  {
    name: 'recipient swapped: one added, one removed',
    base: addressWith(['kurier']),
    head: addressWith(['inpost']),
    expected: [
      { rule: 'recipient-added', fieldId: 'orders.address', blocking: false },
      { rule: 'recipient-removed', fieldId: 'orders.address', blocking: false },
    ],
    ok: true,
    extra: (f) => {
      const added = f.find((x) => x.rule === 'recipient-added');
      const removed = f.find((x) => x.rule === 'recipient-removed');
      expect(added?.after).toBe('inpost');
      expect(removed?.before).toBe('kurier');
    },
  },
  {
    name: 'recipient removed',
    base: addressWith(['kurier', 'inpost']),
    head: addressWith(['inpost']),
    expected: [{ rule: 'recipient-removed', fieldId: 'orders.address', blocking: false }],
    ok: true,
  },
  {
    name: 'recipient in the policy and through a connector is reported once',
    base: snap(baseFields(), { policy: basePolicy() }),
    head: snap(baseFields(), {
      policy: policy({
        fields: {
          'users.email': DECIDED,
          'orders.address': { ...ORDER_DECIDED, recipients: ['stripe'] },
        },
      }),
      connectorRecipients: { 'orders.address': ['stripe'] },
    }),
    expected: [{ rule: 'recipient-added', fieldId: 'orders.address', blocking: false }],
    ok: true,
  },
  {
    name: 'recipient moved from the policy to a connector is no change',
    base: addressWith(['stripe']),
    head: snap(baseFields(), {
      policy: policy({ fields: FULL }),
      connectorRecipients: { 'orders.address': ['stripe'] },
    }),
    expected: [],
    ok: true,
  },
  {
    name: 'recipient only from a connector is detected',
    base: snap(baseFields(), { policy: policy({ fields: FULL }) }),
    head: snap(baseFields(), {
      policy: policy({ fields: FULL }),
      connectorRecipients: { 'orders.address': ['mailchimp'] },
    }),
    expected: [{ rule: 'recipient-added', fieldId: 'orders.address', blocking: false }],
    ok: true,
  },
  {
    name: 'possible rename: phone to phone_number in the same table',
    base: snap([EMAIL, PHONE]),
    head: snap([EMAIL, field('users.phone_number', 'phone')]),
    // Coordinator decision: the pair and the question are all shown, nothing is hidden.
    expected: [
      { rule: 'possible-rename', fieldId: 'users.phone_number', blocking: false },
      { rule: 'field-added', fieldId: 'users.phone_number', blocking: false },
      { rule: 'field-removed', fieldId: 'users.phone', blocking: false },
    ],
    ok: true,
    extra: (f) => {
      const r = f.find((x) => x.rule === 'possible-rename');
      expect(r?.before).toBe('users.phone');
      expect(r?.after).toBe('users.phone_number');
    },
  },
  {
    name: 'look-alike that is not a rename: other table, other category',
    base: snap([EMAIL, PHONE]),
    head: snap([EMAIL, field('orders.billing_address', 'address')]),
    expected: [
      { rule: 'field-removed', fieldId: 'users.phone', blocking: false },
      { rule: 'field-added', fieldId: 'orders.billing_address', blocking: false },
    ],
    ok: true,
    extra: (f) => {
      expect(f.find((x) => x.rule === 'field-removed')?.location).toEqual({
        file: 'db/schema.sql',
        line: 1,
      });
    },
  },
  {
    name: 'first introduction: empty base map, every head field is field-added',
    base: snap([]),
    head: snap([EMAIL, ADDRESS, PESEL], { policy: policy({ fields: FULL }) }),
    expected: [
      { rule: 'field-added', fieldId: 'users.email', blocking: false },
      { rule: 'field-added', fieldId: 'orders.address', blocking: false },
      PESEL_ADDED,
      PESEL_UNDECIDED(false),
    ],
    ok: true,
  },
  {
    name: 'base map without policy, head introduces one that decides everything',
    base: snap(baseFields()),
    head: snap(baseFields(), { policy: policy({ blocking: ['decision-missing'], fields: FULL }) }),
    // Listing a blocking rule is itself a policy edit and must be visible.
    expected: [{ rule: 'policy-changed', fieldId: 'blocking:decision-missing', blocking: false }],
    ok: true,
  },
  {
    name: 'policy introduced together with a new recipient: the recipient is a question',
    base: snap(baseFields()),
    head: snap(baseFields(), { policy: headPolicy([]) }),
    expected: [KURIER(false)],
    ok: true,
  },
  {
    name: 'old map v1 without policy on both sides, nothing changed',
    base: snap(baseFields()),
    head: snap(baseFields()),
    expected: [],
    ok: true,
  },
  {
    name: 'old map v1 without policy: a new field is a question, no decision-missing',
    base: snap(baseFields()),
    head: snap([...baseFields(), PESEL]),
    expected: [PESEL_ADDED],
    ok: true,
  },
  {
    name: 'a decision written for the first time is not a rewrite',
    base: snap(baseFields(), { policy: policy({ fields: { 'users.email': DECIDED } }) }),
    head: snap(baseFields(), { policy: policy({ fields: FULL }) }),
    expected: [],
    ok: true,
  },
  {
    name: 'purpose rewritten',
    base: snap(baseFields(), { policy: policy({ fields: FULL }) }),
    head: snap(baseFields(), {
      policy: policy({
        fields: { ...FULL, 'users.email': { ...DECIDED, purpose: 'marketing własny' } },
      }),
    }),
    expected: [{ rule: 'decision-changed', fieldId: 'users.email', blocking: false }],
    ok: true,
  },
  {
    name: 'owner rewritten, blocking when accepted',
    base: snap(baseFields(), { policy: policy({ blocking: ['decision-changed'], fields: FULL }) }),
    head: snap(baseFields(), {
      policy: policy({
        blocking: ['decision-changed'],
        fields: { ...FULL, 'users.email': { ...DECIDED, owner: 'zespół sprzedaży' } },
      }),
    }),
    expected: [{ rule: 'decision-changed', fieldId: 'users.email', blocking: true }],
    ok: false,
  },
  excCase(
    'exception valid until a later day',
    exc('users.numer_pesel', 'decision-missing', '2026-07-01'),
    [PESEL_UNDECIDED(false)],
    true,
  ),
  excCase(
    'exception expiring today is still valid',
    exc('users.numer_pesel', 'decision-missing', TODAY),
    [PESEL_UNDECIDED(false)],
    true,
  ),
  excCase(
    'exception expired yesterday: the rule applies again and the expiry is reported',
    exc('users.numer_pesel', 'decision-missing', '2026-06-14'),
    [
      PESEL_UNDECIDED(true),
      { rule: 'exception-expired', fieldId: 'users.numer_pesel', blocking: false },
    ],
    false,
  ),
  excCase(
    'exception for another field does not help',
    exc('users.email', 'decision-missing', '2026-07-01'),
    [PESEL_UNDECIDED(true)],
    false,
  ),
  excCase(
    'exception for another rule does not help',
    exc('users.numer_pesel', 'field-added', '2026-07-01'),
    [PESEL_UNDECIDED(true)],
    false,
  ),
  {
    name: 'review date in the past is overdue',
    // reviewBy is unchanged between versions, so only the overdue rule fires.
    base: snap(baseFields(), {
      policy: policy({
        fields: { ...FULL, 'users.email': { ...DECIDED, reviewBy: '2026-06-14' } },
      }),
    }),
    head: snap(baseFields(), {
      policy: policy({
        fields: { ...FULL, 'users.email': { ...DECIDED, reviewBy: '2026-06-14' } },
      }),
    }),
    expected: [{ rule: 'review-overdue', fieldId: 'users.email', blocking: false }],
    ok: true,
  },
  {
    name: 'review date exactly today is not overdue',
    base: snap(baseFields(), {
      policy: policy({ fields: { ...FULL, 'users.email': { ...DECIDED, reviewBy: TODAY } } }),
    }),
    head: snap(baseFields(), {
      policy: policy({ fields: { ...FULL, 'users.email': { ...DECIDED, reviewBy: TODAY } } }),
    }),
    expected: [],
    ok: true,
  },
  {
    name: 'policy names a field that does not exist',
    base: snap(baseFields(), { policy: policy({ fields: FULL }) }),
    head: snap(baseFields(), {
      policy: policy({ fields: { ...FULL, 'users.ghost': DECIDED } }),
    }),
    expected: [{ rule: 'policy-dangling', fieldId: 'users.ghost', blocking: false }],
    ok: true,
  },
  {
    name: 'policy names an activity missing from the ROPA file',
    base: snap(baseFields(), { policy: policy({ fields: FULL }), activities: ['zamowienia'] }),
    head: snap(baseFields(), {
      policy: policy({
        fields: { ...FULL, 'users.email': { ...DECIDED, activity: 'newsletter' } },
      }),
      activities: ['zamowienia'],
    }),
    expected: [{ rule: 'policy-dangling', fieldId: 'users.email', blocking: false }],
    ok: true,
  },
  {
    name: 'activity cannot be checked without a ROPA file',
    base: snap(baseFields(), { policy: policy({ fields: FULL }) }),
    head: snap(baseFields(), {
      policy: policy({
        fields: { ...FULL, 'users.email': { ...DECIDED, activity: 'newsletter' } },
      }),
    }),
    expected: [],
    ok: true,
  },
  {
    name: 'a pull request that drops a rule from blocking: it keeps blocking and the edit is shown',
    base: snap([EMAIL], {
      policy: policy({ blocking: ['decision-missing'], fields: { 'users.email': DECIDED } }),
    }),
    head: snap([EMAIL, PESEL], {
      policy: policy({ blocking: [], fields: { 'users.email': DECIDED } }),
    }),
    expected: [
      PESEL_ADDED,
      PESEL_UNDECIDED(true),
      { rule: 'policy-changed', fieldId: 'blocking:decision-missing', blocking: false },
    ],
    ok: false,
  },
  {
    name: 'a pull request that adds a rule to blocking: head blocks too, edit is shown',
    base: snap([EMAIL], { policy: policy({ fields: { 'users.email': DECIDED } }) }),
    head: snap([EMAIL, PESEL], {
      policy: policy({ blocking: ['decision-missing'], fields: { 'users.email': DECIDED } }),
    }),
    expected: [
      PESEL_ADDED,
      PESEL_UNDECIDED(true),
      { rule: 'policy-changed', fieldId: 'blocking:decision-missing', blocking: false },
    ],
    ok: false,
  },
  {
    name: 'a pull request that adds its own exception does not excuse itself',
    base: snap([EMAIL], {
      policy: policy({ blocking: ['decision-missing'], fields: { 'users.email': DECIDED } }),
    }),
    head: snap([EMAIL, PESEL], {
      policy: policy({
        blocking: ['decision-missing'],
        fields: { 'users.email': DECIDED },
        exceptions: [exc('users.numer_pesel', 'decision-missing', '2027-01-01')],
      }),
    }),
    expected: [
      PESEL_ADDED,
      PESEL_UNDECIDED(true),
      {
        rule: 'policy-changed',
        fieldId: 'exception:users.numer_pesel:decision-missing',
        blocking: false,
      },
    ],
    ok: false,
  },
  {
    name: 'an exception from base that the pull request removes no longer applies',
    base: snap([EMAIL], {
      policy: policy({
        blocking: ['decision-missing'],
        fields: { 'users.email': DECIDED },
        exceptions: [exc('users.numer_pesel', 'decision-missing', '2027-01-01')],
      }),
    }),
    head: snap([EMAIL, PESEL], {
      policy: policy({ blocking: ['decision-missing'], fields: { 'users.email': DECIDED } }),
    }),
    expected: [
      PESEL_ADDED,
      PESEL_UNDECIDED(true),
      {
        rule: 'policy-changed',
        fieldId: 'exception:users.numer_pesel:decision-missing',
        blocking: false,
      },
    ],
    ok: false,
  },
  {
    name: 'agreed category rewritten',
    base: snap(baseFields(), {
      policy: policy({ fields: { ...FULL, 'users.email': { ...DECIDED, category: 'email' } } }),
    }),
    head: snap(baseFields(), {
      policy: policy({ fields: { ...FULL, 'users.email': { ...DECIDED, category: 'name' } } }),
    }),
    // Coordinator decision 4: category is part of the decision.
    expected: [{ rule: 'decision-changed', fieldId: 'users.email', blocking: false }],
    ok: true,
  },
  {
    name: 'review date moved: the decision changed',
    base: snap(baseFields(), {
      policy: policy({
        fields: { ...FULL, 'users.email': { ...DECIDED, reviewBy: '2026-12-31' } },
      }),
    }),
    head: snap(baseFields(), {
      policy: policy({
        fields: { ...FULL, 'users.email': { ...DECIDED, reviewBy: '2027-12-31' } },
      }),
    }),
    expected: [{ rule: 'decision-changed', fieldId: 'users.email', blocking: false }],
    ok: true,
  },
  {
    name: 'field id with spaces, quotes, dots and non-ASCII letters',
    base: snap([EMAIL]),
    head: snap([EMAIL, field('użytkownicy.numer "pesel" [0] ąę.x y', 'government_id')]),
    expected: [
      { rule: 'field-added', fieldId: 'użytkownicy.numer "pesel" [0] ąę.x y', blocking: false },
    ],
    ok: true,
  },
];

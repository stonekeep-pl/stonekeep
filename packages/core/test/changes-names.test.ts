// Full field names in the rules of a pull request: two schemas with one table, and a base from the time
// before the names had a schema. A ban must not get lost, an exception must not spread.
import { describe, expect, it } from 'vitest';
import {
  mergeTransfers,
  parseChangePolicy,
  policyRef,
  reviewChanges,
  reviewRevisions,
  transfersFromFlows,
  transfersFromSchema,
  withNamesOf,
  type ChangeReview,
  type DataMapField,
  type FlowFinding,
  type ReviewSnapshot,
  type Transfer,
} from '../src/index.js';

const today = '2026-12-20';
const scope = { project: 'sklep' };
const field = (id: string, category = 'contact', file = 'db/1.sql'): DataMapField => {
  const [name = '', entity = '', schema] = id.split('.').reverse();
  return {
    id,
    entity,
    field: name,
    ...(schema !== undefined && { schema }),
    category,
    rule: 'r',
    confidence: 0.9,
    source: 'sql',
    location: { file, line: 1 },
  };
};
interface Side {
  fields: DataMapField[];
  answers?: Record<string, object>;
  transfers?: Transfer[];
  hidden?: DataMapField[];
}
const snap = ({ fields, answers, hidden }: Side): ReviewSnapshot => ({
  map: { version: fields.some((f) => f.schema !== undefined) ? 2 : 1, fields },
  ...(answers && { policy: { version: 1, blocking: [], fields: answers, exceptions: [] } }),
  ...(hidden && { hidden: hidden.map((f) => ({ field: f, by: 'settings' as const })) }),
});
const path = (fieldId: string, recipient = 'kurier', file = 'src/a.ts'): Transfer[] =>
  mergeTransfers([
    {
      origin: 'code',
      scope,
      fieldId,
      category: undefined,
      sink: 'external',
      recipient,
      place: { file, line: 5, protection: 'none', certain: true },
    },
  ]);
const MILD = `decisions:
  new-field: pokaż
  new-recipient: pokaż
  new-path: pokaż
  new-place: pokaż
`;
const rules = (body: string) => {
  const text = `version: 1\nrevision: '1'\nproject: sklep\n${MILD}${body}`;
  return { policy: parseChangePolicy(text), ref: policyRef(parseChangePolicy(text), text) };
};
const ban = (what: string) => `prohibitions:
  - id: zakaz
    ${what}
    recipients: [kurier]
    reason: umowa tego zabrania
`;
const exempt = (name: string) => `exceptions:
  - rule: zakaz
    field: ${name}
    recipient: kurier
    owner: IOD
    reason: zgoda na czas próby
    expiresOn: 2027-01-31
`;
function compare(base: Side, head: Side, policy = rules('')): ChangeReview {
  const [a, b] = [snap(base), snap(head)];
  return reviewRevisions({
    scope,
    comparedWith: { label: 'main' },
    base: { snapshot: a, transfers: [...transfersFromSchema(a, scope), ...(base.transfers ?? [])] },
    head: { snapshot: b, transfers: [...transfersFromSchema(b, scope), ...(head.transfers ?? [])] },
    findings: reviewChanges(a, b, { today }),
    accepted: policy,
    proposed: policy,
    today,
  });
}
const brief = (r: ChangeReview) =>
  r.items.map((i) => `${i.decision} ${i.kind} ${i.fieldId} (${i.because})`);

const AUTH = field('auth.users.email');
const APP = field('app.users.email');
const both = { fields: [AUTH, APP] };

describe('a ban written with a short name', () => {
  const short = rules(ban('fields: [users.email]'));
  it('still stops the field after it got a schema', () => {
    const r = compare(
      { fields: [AUTH] },
      { fields: [AUTH], transfers: path('auth.users.email') },
      short,
    );
    expect(brief(r)).toEqual(['block new-recipient auth.users.email (zakaz)']);
  });
  it('covers both fields it can mean', () => {
    const transfers = [...path('auth.users.email'), ...path('app.users.email')];
    expect(brief(compare(both, { ...both, transfers }, short))).toEqual([
      'block new-recipient app.users.email (zakaz)',
      'block new-recipient auth.users.email (zakaz)',
    ]);
  });
  it('a full name covers its own field only', () => {
    const transfers = [...path('auth.users.email'), ...path('app.users.email')];
    const full = rules(ban('fields: [auth.users.email]'));
    expect(brief(compare(both, { ...both, transfers }, full))).toEqual([
      'block new-recipient auth.users.email (zakaz)',
      'show new-recipient app.users.email (new-recipient)',
    ]);
  });
});

describe('a ban and a whole object, which the code names without a schema', () => {
  const whole = { ...both, transfers: path('users.*') };
  it.each([
    ['by category', 'categories: [contact]'],
    ['by a short name', 'fields: [users.email]'],
    ['by a full name', 'fields: [app.users.email]'],
  ])('%s: a person looks at it', (_, what) => {
    expect(brief(compare(both, whole, rules(ban(what))))).toEqual([
      'review new-recipient users.* (zakaz)',
    ]);
  });
  it('a ban on another category says nothing', () => {
    expect(brief(compare(both, whole, rules(ban('categories: [health]'))))).toEqual([
      'show new-recipient users.* (new-recipient)',
    ]);
  });
});

describe('an exception written with a short name', () => {
  const policy = rules(ban('categories: [contact]') + exempt('users.email'));
  it('counts for the one field it can mean', () => {
    const one = { fields: [AUTH] };
    const r = compare(one, { ...one, transfers: path('auth.users.email') }, policy);
    expect(brief(r)).toEqual(['show new-recipient auth.users.email (zakaz)']);
    expect(r.notes).toEqual([]);
  });
  it('exempts none of two, and says so', () => {
    const r = compare(both, { ...both, transfers: path('auth.users.email') }, policy);
    expect(brief(r)).toEqual(['block new-recipient auth.users.email (zakaz)']);
    expect(r.notes.join()).toContain(
      'Wyjątek „users.email” pasuje do kilku pól: auth.users.email, app.users.email',
    );
  });
  it('a field that the settings hide still counts as the second one', () => {
    const one = { fields: [AUTH] };
    const head = { ...one, hidden: [APP], transfers: path('auth.users.email') };
    expect(brief(compare(one, head, policy))).toContain(
      'block new-recipient auth.users.email (zakaz)',
    );
  });
});

describe('a base from before the full names', () => {
  const before = field('users.email');
  const answers = (id: string, more: object = {}) => ({
    [id]: { purpose: 'kontakt', owner: 'biuro', recipients: ['poczta'], ...more },
  });
  it('old paths, recipients and answers do not come back as new ones', () => {
    const r = compare(
      { fields: [before], answers: answers('users.email'), transfers: path('users.email') },
      { fields: [AUTH], answers: answers('auth.users.email'), transfers: path('auth.users.email') },
    );
    expect(brief(r)).toEqual([]);
    expect(r.history.transfers).toBe(2);
  });
  it('sees a moved definition and a changed period across the new name', () => {
    const r = compare(
      { fields: [before], answers: answers('users.email', { retention: 'rok' }) },
      {
        fields: [field('auth.users.email', 'contact', 'db/2.sql')],
        answers: answers('auth.users.email', { retention: '5 lat' }),
      },
    );
    expect(r.items.map((i) => i.kind).sort()).toEqual(['moved', 'retention-changed']);
  });
  it('a new recipient is one finding, and a field of the second schema is new', () => {
    const r = compare(
      { fields: [before], transfers: path('users.email') },
      {
        fields: [AUTH],
        transfers: [...path('auth.users.email'), ...path('auth.users.email', 'sms')],
      },
    );
    expect(brief(r)).toEqual(['show new-recipient auth.users.email (new-recipient)']);
  });
  it('takes over the whole identity, so an old exception still means one field', () => {
    const r = compare(
      { fields: [before] },
      { fields: [AUTH], transfers: path('auth.users.email') },
      rules(ban('fields: [users.email]') + exempt('users.email')),
    );
    expect(brief(r)).toEqual(['show new-recipient auth.users.email (zakaz)']);
    expect(r.notes).toEqual([]);
  });
  it('an old name that fits two fields decides about none, and nothing of it was removed', () => {
    const [a, b] = [snap({ fields: [before], answers: answers('users.email') }), snap(both)];
    const named = withNamesOf(b, { ...a, connectorRecipients: { 'users.email': ['sms'] } });
    expect([named.map.fields, named.connectorRecipients]).toEqual([[], {}]);
    expect(named.notes).toEqual([{ code: 'base-name-unclear', items: ['users.email'] }]);
    // saying it twice would not make it truer
    expect(withNamesOf(b, named)).toEqual(named);
    const r = compare(
      { fields: [before], answers: answers('users.email'), transfers: path('users.email') },
      { ...both, transfers: [...path('auth.users.email'), ...path('app.users.email')] },
    );
    expect(r.items.map((i) => `${i.kind} ${i.fieldId}`).sort()).toEqual([
      'new-field app.users.email',
      'new-field auth.users.email',
      'new-recipient app.users.email',
      'new-recipient auth.users.email',
    ]);
  });
});

describe('the code names a table without its schema', () => {
  it('a finding counts for every field it can mean', () => {
    const finding: FlowFinding = {
      source: {
        fieldId: 'auth.users.email',
        category: 'contact',
        basis: 'configuration',
        location: { file: 'src/a.ts', line: 3 },
      },
      sink: {
        recipient: 'external_service',
        recipientName: 'kurier',
        location: { file: 'src/a.ts', line: 5 },
      },
      certainty: 'followed',
      limits: [],
    } as unknown as FlowFinding;
    const ids = (fields: DataMapField[]) =>
      transfersFromFlows([finding], scope, { version: 2, fields }).map((t) => t.fieldId);
    expect(ids([AUTH, APP, field('app.klienci.email')])).toEqual([
      'app.users.email',
      'auth.users.email',
    ]);
    expect(ids([AUTH])).toEqual(['auth.users.email']);
  });
});

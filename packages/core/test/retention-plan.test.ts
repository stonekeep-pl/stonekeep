import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Catalog } from '../src/engine/catalog.js';
import { parseConnectorConfig } from '../src/engine/config.js';
import { RODO_FACTS } from '../src/legal.js';
import {
  calculateRetentionPlan,
  executionNow,
  parseRetentionFacts,
  parseRetentionPolicy,
  planInputs,
  planValidity,
  renderErasureReplyPl,
  type ColumnRef,
  type LinkedDocument,
  type RecordGroup,
  type RetentionDecision,
  type RetentionEngineSupport,
  type RetentionFacts,
  type RetentionPlan,
  type RetentionPolicy,
  type RetentionRule,
  type RuleKind,
} from '../src/retention/index.js';
import {
  CASES,
  CHECKED_REFUSALS,
  FACTS,
  POLICY,
  RULES_YAML_PATH,
  SCHEMA,
} from './retention-cases.js';

// The cases inject the result of the engine check; the real check has its own tests below.
const injected = vi.hoisted((): { support: RetentionEngineSupport | undefined } => ({
  support: undefined,
}));
vi.mock('../src/retention/plan-support.js', async (original) => {
  const real = await original<typeof import('../src/retention/plan-support.js')>();
  return {
    ...real,
    planEngineSupport: (...args: Parameters<typeof real.planEngineSupport>) =>
      injected.support !== undefined &&
      args[0].some((d: RetentionDecision) => d.outcome === 'may_erase')
        ? injected.support
        : real.planEngineSupport(...args),
  };
});
afterEach(() => {
  injected.support = undefined;
});

/** Catalog of the fixture schema. `onDelete` and `notNull` change single keys and columns. */
function catalogOf(
  options: { onDelete?: Record<string, string>; notNull?: string[] } = {},
): Catalog {
  const schema = SCHEMA();
  return {
    schema: 'public',
    tables: new Map(
      Object.entries(schema.tables).map(([name, columns]) => [
        name,
        {
          name,
          primaryKey: ['id'],
          columns: columns.map((c) => ({
            name: c,
            dataType: 'text',
            udtName: 'text',
            nullable: c !== 'id' && !options.notNull?.includes(`${name}.${c}`),
            maxLength: null,
            identity: null,
            generated: false,
          })),
        },
      ]),
    ),
    foreignKeys: schema.links.map(({ from, to }) => {
      const [table = '', column = ''] = from.split('.');
      const [refTable = '', refColumn = ''] = to.split('.');
      return {
        name: `${table}_${column}_fkey`,
        table,
        columns: [column],
        refTable,
        refColumns: [refColumn],
        onDelete: options.onDelete?.[from] ?? 'a',
        onUpdate: 'a',
        source: 'database',
      };
    }),
  };
}

const pick = (all: Record<string, RetentionFacts>, ids: string[]): RetentionFacts[] =>
  ids.map((id) => {
    const facts = all[id];
    if (!facts) throw new Error(`fixture ${id} missing`);
    return facts;
  });

const decisionsOf = (plan: RetentionPlan): readonly RetentionDecision[] => {
  if (plan.status !== 'calculated') throw new Error(JSON.stringify(plan.issues));
  return plan.decisions;
};
const at = (plan: RetentionPlan, recordId: string, column: string): RetentionDecision => {
  const found = decisionsOf(plan).filter(
    (d) => d.recordId === recordId && d.columns.includes(column as ColumnRef),
  );
  expect(found, `${recordId} ${column}`).toHaveLength(1);
  return found[0] as RetentionDecision;
};
const refusalsOf = (plan: RetentionPlan): readonly string[] =>
  plan.execution.allowed ? [] : plan.execution.refusals;

/** Lets the runner answer between long stretches of work; without it vitest reports a timeout. */
const breathe = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));

describe('retention cases', () => {
  it.each(CASES.map((c) => [c.name, c] as const))('%s', (_name, c) => {
    injected.support = c.engine ?? { state: 'supported' };
    const policy = c.mutatePolicy ? c.mutatePolicy(POLICY()) : POLICY();
    const allFacts = c.mutateFacts ? c.mutateFacts(FACTS()) : FACTS();
    const facts = pick(allFacts, c.records);
    const plan = calculateRetentionPlan({
      policy,
      facts,
      day: c.today,
      mode: c.mode,
      database: { catalog: catalogOf() },
    });

    expect(plan.status).toBe(c.expected.status);
    for (const issue of c.expected.issues ?? []) {
      expect(plan.status === 'refused' ? plan.issues : []).toContainEqual(
        expect.objectContaining(issue),
      );
    }
    for (const e of c.expected.decisions ?? []) {
      const d = at(plan, e.recordId, e.column);
      const where = `${e.recordId} ${e.column}`;
      expect(d.outcome, where).toBe(e.outcome);
      expect(d.explanations, where).toEqual(expect.arrayContaining(e.explanations ?? []));
      if (e.until !== undefined) expect(d, where).toHaveProperty('until', e.until);
      if (e.basis) {
        expect([...(d.outcome === 'keep_until' ? d.basis : [])].sort(), where).toEqual(
          [...e.basis].sort(),
        );
      }
      if (e.holds) expect(d, where).toHaveProperty('holds', e.holds);
      if (e.missing) expect(d, where).toHaveProperty('missing', e.missing);
      if (e.restrictUse) expect(d.restrictUse, where).toEqual(e.restrictUse);
    }
    // `not_needed` is inferred from the listed columns only; an unlisted one may still be erasable.
    const listed = new Set((c.expected.decisions ?? []).map((e) => `${e.recordId} ${e.column}`));
    const unlisted =
      plan.status === 'calculated' &&
      plan.decisions.some(
        (d) =>
          d.outcome === 'may_erase' && d.columns.some((col) => !listed.has(`${d.recordId} ${col}`)),
      );
    if (c.expected.engineSupport && !(unlisted && c.expected.engineSupport === 'not_needed')) {
      expect(plan).toHaveProperty('engineSupport.state', c.expected.engineSupport);
    }
    if (c.expected.otherCopies && plan.status === 'calculated') {
      expect(plan.otherCopies).toEqual(expect.arrayContaining(c.expected.otherCopies));
    }

    let execution = plan.execution;
    if (c.then) {
      const nextPolicy = c.then.mutatePolicy ? c.then.mutatePolicy(policy) : policy;
      const nextFacts = c.then.mutateFacts ? c.then.mutateFacts(allFacts) : allFacts;
      const now = planInputs({
        policy: nextPolicy,
        facts: pick(nextFacts, c.records),
        day: c.then.today ?? c.today,
        database: { catalog: catalogOf() },
      });
      const validity = planValidity(plan.inputs, now);
      expect(validity.state === 'recalculate' ? validity.changed : []).toEqual(c.expected.changed);
      execution = executionNow(plan, now);
    }
    const refusals = execution.allowed ? [] : execution.refusals;
    expect(refusals.filter((r) => CHECKED_REFUSALS.includes(r)).sort()).toEqual(
      [...c.expected.refusals].sort(),
    );
    if (c.expected.explanation) {
      expect(execution.allowed ? '' : execution.explanations.join('\n')).toMatch(
        c.expected.explanation,
      );
    }
  });
});

// ---------------------------------------------------------------------------

const DAY = '2026-06-15';
const edit = (id: string, change: Partial<RetentionRule>, policy = POLICY()): RetentionPolicy =>
  ({
    ...policy,
    rules: policy.rules.map((r) => (r.id === id ? { ...r, ...change } : r)),
  }) as unknown as RetentionPolicy;

describe('planner', () => {
  const plan = (
    ids: string[],
    policy = POLICY(),
    mode: 'scheduled' | 'erasure_request' = 'scheduled',
    facts = FACTS(),
  ): RetentionPlan => calculateRetentionPlan({ policy, facts: pick(facts, ids), day: DAY, mode });

  it('keeps the full mandatory set of a corrected invoice when the rule lists it', () => {
    const acc = POLICY().rules.find((r) => r.id === 'RET-INV-ACC');
    const full = plan(
      ['inv-corr-original', 'inv-corr-doc'],
      edit('RET-INV-ACC', { keepForLinkedDocument: acc?.scope.columns ?? [] }),
    );
    for (const c of acc?.scope.columns ?? []) {
      expect(at(full, 'inv-corr-original', `invoices.${c}`)).toMatchObject({
        outcome: 'keep_until',
        until: '2031-12-31',
      });
    }
    // Not on the list, and its own basis has ended.
    expect(at(full, 'inv-corr-original', 'invoices.buyer_email').outcome).toBe('person_decides');
  });

  it('erases no mandatory column of a corrected invoice without such a list', () => {
    const bare = { ...POLICY().rules[0] };
    delete bare.keepForLinkedDocument;
    const policy = { ...POLICY(), rules: [bare, ...POLICY().rules.slice(1)] } as RetentionPolicy;
    const result = plan(['inv-corr-original', 'inv-corr-doc'], policy);
    for (const c of bare.scope.columns) {
      expect(at(result, 'inv-corr-original', `invoices.${c}`)).toMatchObject({
        outcome: 'person_decides',
        explanations: ['needed_by_linked_document', 'document_becomes_partial'],
      });
    }
  });

  it('counts the link when only the correction names the original', () => {
    const facts = FACTS();
    const original = facts['inv-corr-original'];
    const doc = facts['inv-corr-doc'];
    if (!original || !doc) throw new Error('fixture missing');
    original.linkedDocuments = [];
    doc.linkedDocuments = [
      { table: 'invoices', recordId: 'inv-corr-original', relation: 'corrects' },
    ];
    const result = plan(['inv-corr-original', 'inv-corr-doc'], POLICY(), 'scheduled', facts);
    expect(at(result, 'inv-corr-original', 'invoices.buyer_name').outcome).toBe('person_decides');
  });

  it('leaves the original to a person when the facts of the correction are missing', () => {
    const result = plan(['inv-corr-original']);
    expect(at(result, 'inv-corr-original', 'invoices.buyer_name')).toMatchObject({
      outcome: 'person_decides',
      explanations: ['linked_document_missing'],
    });
    expect(decisionsOf(result).some((d) => d.outcome === 'may_erase')).toBe(false);
  });

  it('freezes the original while its correction is in dispute', () => {
    const facts = FACTS();
    const doc = facts['inv-corr-doc'];
    if (!doc) throw new Error('fixture missing');
    doc.holds.claim = { state: 'open' };
    const result = plan(['inv-corr-original', 'inv-corr-doc'], POLICY(), 'scheduled', facts);
    expect(at(result, 'inv-corr-original', 'invoices.buyer_name')).toMatchObject({
      outcome: 'blocked',
      holds: ['claim'],
    });
  });

  it('an obligation outside KSeF does not keep a copy KSeF already stores', () => {
    const policy = edit('RET-INV-ACC', { appliesWhen: [{ flag: 'invoice_in_ksef', is: false }] });
    const withFlag = (answer: 'yes' | 'no'): Record<string, RetentionFacts> => {
      const facts = FACTS();
      const f = facts['inv-normal'];
      if (f) f.flags.invoice_in_ksef = answer;
      return facts;
    };
    const address = 'invoices.buyer_address';
    const inKsef = plan(['inv-normal'], policy, 'scheduled', withFlag('yes'));
    expect(at(inKsef, 'inv-normal', address)).toMatchObject({
      outcome: 'person_decides',
      explanations: ['no_rule_applies'],
    });
    const outside = plan(['inv-normal'], policy, 'scheduled', withFlag('no'));
    expect(at(outside, 'inv-normal', address).outcome).toBe('keep_until');
    expect(at(plan(['inv-normal'], policy), 'inv-normal', address).outcome).toBe('unknown');
  });

  it('does not flag a tax deadline that still lies ahead', () => {
    const policy = edit('RET-INV-ACC', {
      start: {
        pick: 'latest',
        events: [
          {
            event: 'tax_year_end_of_payment_deadline',
            column: 'invoices.issued_on',
            required: true,
          },
        ],
      },
    });
    const facts = FACTS();
    const f = facts['inv-normal'];
    if (!f) throw new Error('fixture missing');
    f.dates.tax_year_end_of_payment_deadline = { state: 'known', date: '2027-01-25' };
    const result = plan(['inv-normal'], policy, 'scheduled', facts);
    expect(at(result, 'inv-normal', 'invoices.buyer_address')).toMatchObject({
      until: '2031-12-31',
      explanations: ['within_period'],
    });
  });

  it('leaves a request during the contract to a person', () => {
    const policy = edit('RET-ORD-CLAIM', { kind: 'contract' });
    const request = plan(['ord-not-delivered'], policy, 'erasure_request');
    expect(at(request, 'ord-not-delivered', 'orders.status')).toMatchObject({
      outcome: 'person_decides',
      explanations: ['request_during_contract'],
    });
    expect(
      at(plan(['ord-not-delivered'], policy), 'ord-not-delivered', 'orders.status').outcome,
    ).toBe('keep_until');
  });

  it('does not let an unknown activity date keep marketing data against a request', () => {
    const facts = FACTS();
    const f = facts['mkt-active'];
    if (!f) throw new Error('fixture missing');
    f.dates = {};
    const ids = ['mkt-active'];
    expect(
      at(plan(ids, POLICY(), 'erasure_request', facts), 'mkt-active', 'marketing_profiles.email')
        .outcome,
    ).toBe('may_erase');
    expect(
      at(plan(ids, POLICY(), 'scheduled', facts), 'mkt-active', 'marketing_profiles.email').outcome,
    ).toBe('unknown');
  });

  it('refuses facts about a table without rules and two sets of facts for one record', () => {
    const facts = FACTS();
    const f = facts['inv-normal'];
    if (!f) throw new Error('fixture missing');
    f.table = 'invoice_archive';
    expect(plan(['inv-normal'], POLICY(), 'scheduled', facts)).toMatchObject({
      status: 'refused',
      issues: [{ code: 'table_without_rules', table: 'invoice_archive' }],
    });
    expect(() => plan(['inv-normal', 'inv-normal'])).toThrow(/Two sets of facts/);
  });

  const changed = (
    id: string,
    change: (f: RetentionFacts) => void,
  ): Record<string, RetentionFacts> => {
    const facts = FACTS();
    const f = facts[id];
    if (!f) throw new Error(`fixture ${id} missing`);
    change(f);
    return facts;
  };
  const outcomes = (result: RetentionPlan): string[] => [
    ...new Set(decisionsOf(result).map((d) => d.outcome)),
  ];

  it('leaves the end to a person after the limitation period changed', () => {
    const id = 'inv-both-expired';
    const closed = (periodEnds?: Record<string, string>) =>
      changed(id, (f) => {
        f.holds.limitation_changed = {
          state: 'closed',
          closedOn: '2026-06-01',
          ...(periodEnds && { periodEnds }),
        };
      });
    const open = plan([id], POLICY(), 'scheduled', closed());
    expect(outcomes(open)).toEqual(['person_decides']);
    expect(at(open, id, 'invoices.buyer_name').explanations).toEqual(['limitation_end_unknown']);
    // One rule corrected, the other not: only the columns of both corrected rules get a date.
    const partly = plan([id], POLICY(), 'scheduled', closed({ 'RET-INV-ACC': '2031-12-31' }));
    expect(at(partly, id, 'invoices.buyer_address')).toMatchObject({
      outcome: 'keep_until',
      until: '2031-12-31',
    });
    expect(at(partly, id, 'invoices.buyer_name').outcome).toBe('person_decides');
    const over = closed({ 'RET-INV-ACC': '2026-06-14', 'RET-INV-CLAIM': '2026-06-14' });
    expect(outcomes(plan([id], POLICY(), 'scheduled', over))).toEqual(['may_erase']);
    const garbage = closed({ 'RET-INV-ACC': 'x', 'RET-INV-CLAIM': 'x' });
    expect(outcomes(plan([id], POLICY(), 'scheduled', garbage))).toEqual(['person_decides']);
  });

  it('erases no invoice until somebody says whether it has corrections', () => {
    const id = 'inv-both-expired';
    const facts = changed(id, (f) => delete f.linkedDocuments);
    const result = plan([id], POLICY(), 'scheduled', facts);
    expect(outcomes(result)).toEqual(['unknown']);
    expect(at(result, id, 'invoices.buyer_name')).toMatchObject({
      missing: [{ fact: 'linked_documents' }],
      explanations: ['linked_documents_unknown'],
    });
    expect(outcomes(plan([id]))).toEqual(['may_erase']);
    // A known period is not put in doubt by the missing list.
    const kept = changed('inv-normal', (f) => delete f.linkedDocuments);
    expect(outcomes(plan(['inv-normal'], POLICY(), 'scheduled', kept))).toEqual(['keep_until']);
  });

  it('blocks on every open hold unless the rule says with a reason that it does not matter', () => {
    const id = 'inv-both-expired';
    const facts = changed(id, (f) => (f.holds.restriction_requested = { state: 'open' }));
    const result = plan([id], POLICY(), 'scheduled', facts);
    expect(outcomes(result)).toEqual(['blocked']);
    expect(at(result, id, 'invoices.number')).toMatchObject({ holds: ['restriction_requested'] });

    const mkt = changed('mkt-expired', (f) => (f.holds.claim = { state: 'open' }));
    expect(outcomes(plan(['mkt-expired'], POLICY(), 'scheduled', mkt))).toEqual(['blocked']);
    const waived = edit('RET-MKT-PROFILE', {
      holdsNotApplicable: [{ hold: 'claim', why: 'przykład' }],
    });
    expect(outcomes(plan(['mkt-expired'], waived, 'scheduled', mkt))).toEqual(['may_erase']);
    const bad = edit('RET-MKT-PROFILE', { holdsNotApplicable: [{ hold: 'claim' } as never] });
    expect(plan(['mkt-expired'], bad).status).toBe('refused');
  });

  it('ends all marketing of the person on an objection or a withdrawn consent', () => {
    const withdrawn = changed(
      'mkt-active',
      (f) => (f.dates.consent_withdrawn = { state: 'known', date: '2026-05-01' }),
    );
    const email = 'marketing_profiles.email';
    expect(
      at(plan(['mkt-active'], POLICY(), 'scheduled', withdrawn), 'mkt-active', email),
    ).toMatchObject({ outcome: 'may_erase', explanations: ['ended_early_by_event'] });
    // Recorded in another profile, and in an invoice of the same person.
    for (const other of ['mkt-objection', 'inv-objection']) {
      expect(at(plan([other, 'mkt-active']), 'mkt-active', email).outcome, other).toBe('may_erase');
    }
    const silent = edit('RET-MKT-PROFILE', {});
    for (const rule of silent.rules) delete (rule as { endsEarlyOn?: unknown }).endsEarlyOn;
    expect(at(plan(['mkt-objection'], silent), 'mkt-objection', email)).toMatchObject({
      outcome: 'person_decides',
      explanations: ['withdrawal_not_covered_by_rule'],
    });
    const future = changed(
      'inv-normal',
      (f) => (f.dates.marketing_objection = { state: 'known', date: '2062-06-10' }),
    );
    expect(
      at(plan(['inv-normal', 'mkt-active'], POLICY(), 'scheduled', future), 'mkt-active', email),
    ).toMatchObject({
      outcome: 'unknown',
      missing: [
        {
          fact: 'withdrawal',
          event: 'marketing_objection',
          table: 'invoices',
          recordId: 'inv-normal',
        },
      ],
    });
  });

  it('freezes an expired correction while the original is in proceedings', () => {
    const facts = changed('inv-both-expired', (f) => (f.holds.proceedings = { state: 'open' }));
    const original = facts['inv-both-expired'];
    if (!original) throw new Error('fixture missing');
    facts.correction = {
      ...structuredClone(original),
      recordId: 'correction',
      holds: structuredClone(FACTS()['inv-normal']?.holds ?? {}),
      linkedDocuments: [{ table: 'invoices', recordId: 'inv-both-expired', relation: 'corrects' }],
    };
    expect(
      outcomes(plan(['inv-both-expired', 'correction'], POLICY(), 'scheduled', facts)),
    ).toEqual(['blocked']);
    // The correction alone: nobody described the original.
    expect(outcomes(plan(['correction'], POLICY(), 'scheduled', facts))).toEqual([
      'person_decides',
    ]);
  });

  it('forbids running the engine when nothing is to be erased', () => {
    expect(refusalsOf(plan(['inv-normal']))).toEqual(['nothing_to_erase']);
  });

  it('never repeats a value that is not a date', () => {
    const facts = FACTS();
    const f = facts['inv-normal'];
    if (!f) throw new Error('fixture missing');
    f.dates.invoice_paid = { state: 'known', date: 'anna@example.test' };
    const result = plan(['inv-normal'], POLICY(), 'scheduled', facts);
    expect(JSON.stringify(result)).not.toContain('anna@');
    expect(at(result, 'inv-normal', 'invoices.buyer_email').outcome).toBe('unknown');
  });
});

/** One table `t` that several groups use. Days stay below 29, so adding years needs no calendar. */
const DAY_ONE = '2020-03-10';
const sharedRule = (
  id: string,
  group: RecordGroup,
  kind: RuleKind,
  columns: string[],
  years: number,
  extra: Partial<RetentionRule> = {},
): RetentionRule => ({
  id,
  group,
  kind,
  purpose: 'przykład',
  scope: { table: 't', columns: columns as [string, ...string[]] },
  start: { pick: 'latest', events: [{ event: 'order_placed', column: 't.d', required: true }] },
  period: { years, endsAt: 'exact' },
  source: { title: 'x', url: 'https://example.invalid', version: '1', readOn: '2026-01-01' },
  confirmation: { status: 'confirmed', by: 'rola', on: '2026-01-01' },
  reviewBy: '2027-01-01',
  owner: 'rola',
  ...extra,
});
const sharedPlan = (
  rules: RetentionRule[],
  groups: RecordGroup[],
  more: Partial<RetentionFacts> = {},
  mode: 'scheduled' | 'erasure_request' = 'scheduled',
): RetentionPlan =>
  calculateRetentionPlan({
    policy: { version: 1, policyVersion: '1', rules: rules as [RetentionRule, ...RetentionRule[]] },
    facts: [
      {
        recordId: '1',
        groups: groups as [RecordGroup, ...RecordGroup[]],
        table: 't',
        dates: { order_placed: { state: 'known', date: DAY_ONE } },
        holds: FACTS()['inv-normal']?.holds ?? {},
        flags: {},
        linkedDocuments: [],
        ...more,
      } as RetentionFacts,
    ],
    day: DAY,
    mode,
  });

describe('one table, several groups', () => {
  const rules = [
    sharedRule('M', 'marketing_profile', 'maximum', ['email', 'd'], 1),
    sharedRule('O', 'order', 'defense', ['email'], 20),
  ];

  it('applies the rules of every named group', () => {
    const plan = sharedPlan(rules, ['marketing_profile', 'order'], {}, 'erasure_request');
    expect(at(plan, '1', 't.email')).toMatchObject({
      outcome: 'keep_until',
      until: '2040-03-10',
      basis: ['O'],
      groups: ['marketing_profile', 'order'],
    });
    expect(at(plan, '1', 't.d').outcome).toBe('may_erase');
  });

  it('leaves the record to a person while a group with rules is not mentioned', () => {
    const plan = sharedPlan(rules, ['marketing_profile'], {}, 'erasure_request');
    for (const column of ['t.email', 't.d']) {
      expect(at(plan, '1', column)).toMatchObject({
        outcome: 'person_decides',
        explanations: ['group_not_named'],
        unnamedGroups: ['order'],
      });
    }
    // The rule is shown, not dropped.
    expect(at(plan, '1', 't.email').bases.map((b) => [b.ruleId, b.state])).toEqual([
      ['M', 'ended'],
      ['O', 'unknown'],
    ]);
  });

  it('goes on when the group is excluded with a reason', () => {
    const plan = sharedPlan(
      rules,
      ['marketing_profile'],
      { groupsNotApplicable: [{ group: 'order', why: 'przykład' }] },
      'erasure_request',
    );
    expect(decisionsOf(plan).map((d) => d.outcome)).toEqual(['may_erase', 'may_erase']);
    expect(at(plan, '1', 't.email').bases.map((b) => b.state)).toEqual(['ended', 'not_applicable']);
  });

  it('lets priority decide only within one group', () => {
    const short = sharedRule('S', 'marketing_profile', 'maximum', ['email'], 1, { priority: 10 });
    const long = (group: RecordGroup): RetentionRule =>
      sharedRule('L', group, 'maximum', ['email'], 20, { priority: 0 });
    const email = (rules: RetentionRule[], groups: RecordGroup[]): RetentionDecision =>
      at(sharedPlan(rules, groups), '1', 't.email');
    expect(email([short, long('marketing_profile')], ['marketing_profile']).outcome).toBe(
      'may_erase',
    );
    expect(email([short, long('order')], ['marketing_profile', 'order'])).toMatchObject({
      outcome: 'keep_until',
      until: '2040-03-10',
      basis: ['L'],
    });
    const equal = [sharedRule('X', 'order', 'maximum', ['email'], 5), long('order')];
    expect(sharedPlan(equal, ['order'])).toMatchObject({
      status: 'refused',
      issues: [{ code: 'rules_conflict', column: 't.email' }],
    });
  });

  it('a withdrawal ends marketing and consent, not every maximum', () => {
    const withdrawn: Partial<RetentionFacts> = {
      dates: {
        order_placed: { state: 'known', date: DAY_ONE },
        consent_withdrawn: { state: 'known', date: '2026-05-01' },
      },
    };
    const phone = (extra: Partial<RetentionRule>, group: RecordGroup = 'invoice'): string =>
      at(
        sharedPlan([sharedRule('P', group, 'maximum', ['phone'], 20, extra)], [group], withdrawn),
        '1',
        't.phone',
      ).outcome;
    expect(phone({})).toBe('keep_until');
    expect(phone({ consentBased: true })).toBe('person_decides');
    expect(phone({}, 'marketing_profile')).toBe('person_decides');
    const ends = { event: 'consent_withdrawn' as const, column: 't.w' as const, required: false };
    expect(phone({ endsEarlyOn: [ends] })).toBe('may_erase');
  });

  /** Small repeatable generator: a failure prints the case and comes back on every run. */
  const random = (start: number) => {
    let seed = start;
    const int = (n: number): number => {
      seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff;
      return (seed >>> 8) % n;
    };
    const one = <T>(list: readonly T[]): T => list[int(list.length)] as T;
    return { int, one };
  };
  const GROUPS: RecordGroup[] = ['invoice', 'order', 'marketing_profile'];
  const KINDS: RuleKind[] = ['obligation', 'defense', 'contract', 'maximum'];

  it('never erases what some rule of the row or of a linked invoice needs (2500 random cases)', async () => {
    const { int, one } = random(20260615);
    const violations: string[] = [];
    const seen = {
      erased: 0,
      kept: 0,
      linkedKept: 0,
      held: 0,
      unnamed: 0,
      mixedKsef: 0,
      outranked: 0,
      faulty: 0,
      twoTables: 0,
    };
    for (let n = 0; n < 2500; n++) {
      if (n % 50 === 0) await breathe();
      const rules = Array.from({ length: 1 + int(5) }, (_, i) => {
        const kind = one(KINDS);
        const columns = ['a', 'b', 'c'].filter(() => int(2) === 0);
        return sharedRule(
          `R${i}`,
          one(GROUPS),
          kind,
          columns.length > 0 ? columns : ['a'],
          1 + int(9),
          {
            ...(kind === 'maximum' && { priority: int(2) * 100 + i }),
            ...(kind !== 'maximum' &&
              int(3) === 0 && {
                appliesWhen: [{ flag: 'invoice_in_ksef' as const, is: int(2) === 0 }],
              }),
            ...(kind === 'obligation' && int(3) === 0 && { keepForLinkedDocument: ['a'] }),
            ...(int(5) === 0 && { holdsNotApplicable: [{ hold: 'claim' as const, why: 'x' }] }),
          },
        );
      }).map((r) =>
        r.keepForLinkedDocument && !r.scope.columns.includes('a')
          ? { ...r, keepForLinkedDocument: r.scope.columns }
          : r,
      );
      const named = GROUPS.filter((g) => rules.some((r) => r.group === g) && int(5) > 0);
      if (named.length === 0) continue;
      const excluded = GROUPS.filter((g) => !named.includes(g) && int(2) === 0);
      const mode = int(2) === 0 ? ('scheduled' as const) : ('erasure_request' as const);
      const size = 1 + int(4);
      const sameKsef = int(3) > 0;
      const base = one(['yes', 'no'] as const);
      // A chain of corrections, in one table or in two where the same numbers repeat, and one
      // document that has nothing to do with it.
      const tables = int(2) === 0 ? ['t'] : ['t', 'k'];
      const used = new Map<string, number>();
      const rows = Array.from({ length: size + 1 }, (_, i) => ({
        ...((table: string) => {
          const id = used.get(table) ?? 0;
          used.set(table, id + 1);
          return { table, recordId: `${id}` };
        })(one(tables)),
        chain: i < size,
        year: 2012 + int(13),
        ksef: sameKsef ? base : one(['yes', 'no'] as const),
        claim: int(8) === 0,
      }));
      const fault = one(['none', 'none', 'none', 'child', 'parent'] as const);
      const faultAt = 1 + int(Math.max(1, size - 1));
      const wrong = (): LinkedDocument[] =>
        int(3) === 0
          ? []
          : [
              {
                table: one(tables),
                recordId: `${int(6)}`,
                relation: one(['corrects', 'corrected_by']),
              },
            ];
      const linksOf = (i: number, broken = fault): LinkedDocument[] => {
        if (i >= size) return [];
        const link = (to: number, relation: LinkedDocument['relation']): LinkedDocument[] => {
          const target = rows[to];
          return target ? [{ table: target.table, recordId: target.recordId, relation }] : [];
        };
        // At least one side of every link tells the truth, otherwise nobody could know.
        const up =
          broken === 'child' && i === faultAt ? wrong() : i > 0 ? link(i - 1, 'corrects') : [];
        const down =
          broken === 'parent' && i === faultAt - 1
            ? wrong()
            : i < size - 1
              ? link(i + 1, 'corrected_by')
              : [];
        return [...up, ...down];
      };
      const given = rows.map((_, i) => linksOf(i));
      // A random wrong link can turn out to be the right one.
      const faulty = given.some((l, i) => JSON.stringify(l) !== JSON.stringify(linksOf(i, 'none')));
      const facts = rows.map(
        (row, i) =>
          ({
            recordId: row.recordId,
            groups: named,
            groupsNotApplicable: excluded.map((group) => ({ group, why: 'x' })),
            table: row.table,
            dates: { order_placed: { state: 'known', date: `${row.year}-03-10` } },
            holds: {
              ...FACTS()['inv-normal']?.holds,
              claim: { state: row.claim ? 'open' : 'none' },
            },
            flags: { invoice_in_ksef: row.ksef },
            linkedDocuments: given[i],
          }) as unknown as RetentionFacts,
      );
      const plan = calculateRetentionPlan({
        policy: {
          version: 1,
          policyVersion: '1',
          // The same rules for every table in use.
          rules: [...used.keys()].flatMap((table) =>
            rules.map((r) => ({
              ...r,
              id: `${r.id}-${table}`,
              scope: { ...r.scope, table },
              start: {
                ...r.start,
                events: r.start.events.map((e) => ({ ...e, column: `${table}.d` })),
              },
            })),
          ) as unknown as RetentionPolicy['rules'],
        },
        facts,
        day: DAY,
        mode,
      });

      // The oracle is written without the planner. Days are equal, so dates compare as text.
      type Row = (typeof rows)[number];
      const applies = (r: RetentionRule, row: Row): boolean =>
        named.includes(r.group) &&
        (r.appliesWhen ?? []).every((w) => (row.ksef === 'yes') === w.is);
      const running = (r: RetentionRule, row: Row): boolean =>
        applies(r, row) && `${row.year + (r.period.years ?? 0)}-03-10` >= DAY;
      const keeps = (r: RetentionRule, row: Row, column: string): boolean => {
        if (!r.scope.columns.includes(column) || !running(r, row)) return false;
        if (r.kind !== 'maximum') return true;
        // Only a higher number of the same group may end a maximum, and never against a request.
        const outranked = rules.some(
          (o) =>
            o.kind === 'maximum' &&
            o.group === r.group &&
            o.scope.columns.includes(column) &&
            (o.priority ?? 0) > (r.priority ?? 0),
        );
        return mode === 'scheduled' && !outranked;
      };
      const held = (row: Row, column: string): boolean =>
        row.claim &&
        rules.some(
          (r) =>
            named.includes(r.group) && r.scope.columns.includes(column) && !r.holdsNotApplicable,
        );
      const open = rules.some((r) => !named.includes(r.group) && !excluded.includes(r.group));
      const chain = rows.filter((r) => r.chain);
      const ksefMixed = new Set(chain.map((r) => r.ksef)).size > 1;
      const columns = [...new Set(rules.flatMap((r) => r.scope.columns))];
      const busy = (row: Row): boolean =>
        columns.some((c) => held(row, c) || rules.some((r) => keeps(r, row, c)));

      for (const row of rows) {
        const own = decisionsOf(plan).filter(
          (d) => d.recordId === row.recordId && d.columns[0].startsWith(`${row.table}.`),
        );
        const answered = own.flatMap((d) => d.columns).sort();
        if (
          answered.join() !==
          columns
            .map((c) => `${row.table}.${c}`)
            .sort()
            .join()
        ) {
          violations.push(`case ${n}: a column is missing or answered twice`);
        }
        const linkedBusy = row.chain && chain.some((other) => other !== row && busy(other));
        for (const d of own) {
          for (const ref of d.columns) {
            const column = ref.slice(2);
            const kept = rules.some((r) => keeps(r, row, column));
            const inFamily =
              row.chain && size > 1 && (busy(row) || linkedBusy || ksefMixed || faulty);
            const needed = kept || held(row, column) || open || inFamily;
            if (needed && d.outcome === 'may_erase') {
              violations.push(
                JSON.stringify({
                  n,
                  ref,
                  fault,
                  faultAt,
                  rows,
                  facts,
                  named,
                  excluded,
                  mode,
                  rules,
                }),
              );
            }
            if (d.outcome === 'may_erase') seen.erased++;
            if (kept) seen.kept++;
            if (!busy(row) && linkedBusy) seen.linkedKept++;
            if (held(row, column)) seen.held++;
            if (open) seen.unnamed++;
            if (row.chain && faulty && !busy(row) && !linkedBusy && !ksefMixed) seen.faulty++;
            if (row.chain && size > 1 && tables.length > 1 && d.outcome === 'may_erase')
              seen.twoTables++;
            if (row.chain && size > 1 && ksefMixed && !busy(row) && !linkedBusy) seen.mixedKsef++;
            if (kept && mode === 'scheduled' && rules.some((r) => r.kind === 'maximum'))
              seen.outranked++;
          }
        }
      }
    }
    expect(violations.slice(0, 3)).toEqual([]);
    // Each situation must have come up often, or the loop proves nothing.
    expect(Math.min(...Object.values(seen)), JSON.stringify(seen)).toBeGreaterThan(50);
  });
});

describe('linked invoices', () => {
  const invoice = (
    recordId: string,
    date: string,
    paid: string,
    ksef: 'yes' | 'no',
    links: RetentionFacts['linkedDocuments'],
  ): RetentionFacts => ({
    recordId,
    group: 'invoice',
    table: 't',
    dates: {
      order_placed: { state: 'known', date },
      invoice_paid: { state: 'known', date: paid },
    },
    holds: FACTS()['inv-normal']?.holds ?? {},
    flags: { invoice_in_ksef: ksef },
    linkedDocuments: links ?? [],
  });
  const tax = sharedRule('I', 'invoice', 'obligation', ['d', 'buyer'], 5, {
    appliesWhen: [{ flag: 'invoice_in_ksef', is: false }],
  });
  const claim = sharedRule('D', 'invoice', 'defense', ['d', 'buyer'], 3, {
    start: {
      pick: 'latest',
      events: [{ event: 'invoice_paid', column: 't.paid', required: true }],
    },
  });
  const pair = (
    ksef: ['yes' | 'no', 'yes' | 'no'],
    paid: string,
    corrected = '2020-01-01',
    rules: [RetentionRule, ...RetentionRule[]] = [tax, claim],
  ): RetentionDecision[] => [
    ...decisionsOf(
      calculateRetentionPlan({
        policy: { version: 1, policyVersion: '1', rules },
        facts: [
          invoice('1', '2019-12-01', '2019-12-01', ksef[0], [
            { table: 't', recordId: '2', relation: 'corrected_by' },
          ]),
          invoice('2', corrected, paid, ksef[1], [
            { table: 't', recordId: '1', relation: 'corrects' },
          ]),
        ],
        day: DAY,
        mode: 'erasure_request',
      }),
    ),
  ];
  const outcomesOf = (list: RetentionDecision[]): string[] =>
    list.map((d) => `${d.recordId}:${d.outcome}`);

  it('leaves the original to a person when the correction is in KSeF and it is not', () => {
    const list = pair(['no', 'yes'], '2019-12-01', '2026-05-01');
    expect(outcomesOf(list)).toEqual(['1:person_decides', '2:person_decides']);
    expect(list[0]?.explanations).toEqual(['linked_obligation_unclear']);
  });

  it('passes a claim on one of them to the other, in both directions', () => {
    expect(outcomesOf(pair(['yes', 'yes'], '2026-05-01'))).toEqual([
      '1:person_decides',
      '2:keep_until',
    ]);
    const original = {
      ...claim,
      start: tax.start,
      period: { years: 10, endsAt: 'exact' as const },
    };
    expect(outcomesOf(pair(['no', 'no'], '2019-12-01', '2010-01-01', [tax, original]))).toEqual([
      '1:keep_until',
      '2:person_decides',
    ]);
  });

  it('allows both to go when the duty ended for both in the same way', () => {
    expect(outcomesOf(pair(['no', 'no'], '2019-12-01'))).toEqual(['1:may_erase', '2:may_erase']);
    expect(outcomesOf(pair(['yes', 'yes'], '2019-12-01'))).toEqual(['1:may_erase', '2:may_erase']);
  });

  const other = (rule: RetentionRule, table: string): RetentionRule => ({
    ...rule,
    id: `${rule.id}-${table}`,
    scope: { ...rule.scope, table },
  });
  const at2 = (
    original: LinkedDocument[],
    correction: LinkedDocument[],
    correctionDate = '2019-12-01',
    extra: Partial<Parameters<typeof calculateRetentionPlan>[0]> = {},
  ): RetentionDecision[] => [
    ...decisionsOf(
      calculateRetentionPlan({
        policy: { version: 1, policyVersion: '1', rules: [tax, claim, other(tax, 'k')] },
        facts: [
          invoice('1', '2019-12-01', '2019-12-01', 'no', original),
          { ...invoice('1', correctionDate, '2019-12-01', 'no', correction), table: 'k' },
        ],
        day: DAY,
        mode: 'erasure_request',
        ...extra,
      }),
    ),
  ];
  const link = (
    table: string,
    recordId: string,
    relation: LinkedDocument['relation'],
  ): LinkedDocument => ({ table, recordId, relation });
  const down = link('k', '1', 'corrected_by');
  const up = link('t', '1', 'corrects');

  it('follows links into another table where the same number repeats', () => {
    expect(at2([down], [up], '2026-01-01').map((d) => [d.columns[0], d.outcome])).toEqual([
      ['t.d', 'person_decides'],
      ['k.d', 'keep_until'],
    ]);
    expect(outcomesOf(at2([down], [up]))).toEqual(['1:may_erase', '1:may_erase']);
  });

  it.each([
    ['a link to itself', [link('t', '1', 'corrected_by')], [up], 'link_to_itself'],
    [
      'a document nobody described',
      [link('k', '9', 'corrected_by')],
      [],
      'linked_document_missing',
    ],
    ['only the original names the link', [down], [], 'link_one_sided'],
    ['only the correction names the link', [], [up], 'link_one_sided'],
    ['both claim to be the correction', [link('k', '1', 'corrects')], [up], 'link_one_sided'],
  ] as const)('leaves the family to a person: %s', (_name, original, correction, code) => {
    const list = at2([...original], [...correction]);
    expect(list[0]).toMatchObject({ outcome: 'person_decides' });
    expect(list[0]?.explanations).toContain(code);
  });

  it('does not believe empty lists when a foreign key links the two invoice tables', () => {
    const column = (name: string) => ({
      name,
      dataType: 'text',
      udtName: 'text',
      nullable: true,
      maxLength: null,
      identity: null,
      generated: false,
    });
    const table = (name: string) => ({
      name,
      primaryKey: ['id'],
      columns: ['d', 'buyer', 'paid', 'inv'].map(column),
    });
    const catalog: Catalog = {
      schema: 'public',
      tables: new Map(['t', 'k'].map((n) => [n, table(n)])),
      foreignKeys: [
        {
          name: 'k_inv',
          table: 'k',
          columns: ['inv'],
          refTable: 't',
          refColumns: ['id'],
          onDelete: 'a',
          onUpdate: 'a',
          source: 'database',
        },
      ],
    };
    const buyer = (list: RetentionDecision[]): string[][] =>
      list
        .filter((d) => d.columns.some((c) => c.endsWith('.buyer')))
        .map((d) => [d.outcome, d.explanations[0]]);
    const unsure = ['person_decides', 'links_contradict_schema'];
    expect(buyer(at2([], [], '2019-12-01', { database: { catalog } }))).toEqual([unsure, unsure]);
    // Without facts about the corrections the count must say that there are none.
    const facts = [invoice('1', '2019-12-01', '2019-12-01', 'no', [])];
    expect(buyer(at2([], [], '', { database: { catalog }, facts }))).toEqual([unsure]);
    const none = { database: { catalog }, facts, rowCounts: { k: 0 } };
    expect(buyer(at2([], [], '', none))[0]?.[0]).toBe('may_erase');
  });

  it('needs a rule that says when the duty to store ends', () => {
    expect(outcomesOf(pair(['no', 'no'], '2019-12-01', '2020-01-01', [claim]))).toEqual([
      '1:person_decides',
      '2:person_decides',
    ]);
  });
});

describe('engine support of a plan (pure check, no database)', () => {
  const declared = (policy = POLICY()): RetentionPolicy => ({
    ...policy,
    noRuleNeeded: [
      { table: 'customers', columns: ['id', 'created_on'], why: 'przykład' },
      { table: 'invoices', columns: ['id', 'customer_id'], why: 'przykład' },
      { table: 'marketing_profiles', columns: ['id', 'customer_id'], why: 'przykład' },
    ],
  });
  const config = (tables: string) =>
    parseConnectorConfig(
      `version: 1\nconnector: postgres\nsubject: { table: customers, key: id }\ntables:\n${tables}`,
    ).config;
  const RETAIN = '  invoices: { retain: { reason: przyklad } }\n';
  const run = (
    ids: string[],
    policy: RetentionPolicy,
    tables = RETAIN,
    catalog = catalogOf(),
    rowCounts: Record<string, number> = countsOf(ids),
  ): RetentionPlan => calculateRetentionPlan({ ...input(ids, policy, tables, catalog), rowCounts });
  const input = (
    ids: string[],
    policy: RetentionPolicy,
    tables = RETAIN,
    catalog = catalogOf(),
  ) => ({
    policy,
    facts: pick(FACTS(), ids),
    day: DAY,
    mode: 'erasure_request' as const,
    rowCounts: countsOf(ids),
    database: { catalog, config: config(tables) },
  });
  /** As many rows in the database as the facts describe. */
  const countsOf = (ids: string[]): Record<string, number> => {
    const counts: Record<string, number> = { invoices: 0, orders: 0, marketing_profiles: 0 };
    for (const f of pick(FACTS(), ids)) counts[f.table] = (counts[f.table] ?? 0) + 1;
    return counts;
  };
  const codes = (plan: RetentionPlan): string[] =>
    plan.status === 'calculated' && plan.engineSupport.state === 'unsupported'
      ? plan.engineSupport.problems.map((p) => `${p.code}:${p.table}`)
      : [];
  const noLink = (): RetentionPolicy => edit('RET-INV-ACC', { requiredLinks: [] });

  it('allows a plan the config carries out exactly', () => {
    const plan = run(['inv-normal', 'mkt-active'], declared(noLink()));
    expect(codes(plan)).toEqual([]);
    expect(plan.execution).toEqual({ allowed: true });
  });

  it('forbids it when the invoice must keep its link to the deleted person', () => {
    const plan = run(['inv-normal', 'mkt-active'], declared());
    expect(codes(plan)).toEqual(['mandatory_link_cut:invoices']);
    expect(refusalsOf(plan)).toEqual(['engine_unsupported']);
    expect(plan.execution).toHaveProperty('explanations.0', expect.stringContaining('customer_id'));
  });

  it('forbids it without a retain rule, or when retain anonymizes a kept column', () => {
    expect(codes(run(['inv-normal', 'mkt-active'], declared(noLink()), '  {}'))).toContain(
      'mandatory_table_deleted:invoices',
    );
    const tables = '  invoices: { retain: { reason: przyklad, anonymize: [buyer_name] } }\n';
    expect(codes(run(['inv-normal', 'mkt-active'], declared(noLink()), tables))).toEqual([
      'mandatory_column_anonymized:invoices',
    ]);
  });

  it('forbids it when rows of one table have different outcomes', () => {
    const plan = run(['inv-normal', 'inv-both-expired', 'mkt-active'], declared(noLink()));
    expect(codes(plan)).toContain('mixed_outcomes_in_table:invoices');
  });

  it('forbids a false value in a kept invoice and an erasure the config leaves out', () => {
    const ids = ['inv-first-expired', 'mkt-active'];
    const list = '[issued_on, buyer_address, correction_of]';
    const tables = `  invoices: { retain: { reason: przyklad, anonymize: ${list} } }\n`;
    expect(codes(run(ids, declared(noLink()), tables))).toEqual([]);
    const notNull = catalogOf({ notNull: ['invoices.buyer_address'] });
    expect(codes(run(ids, declared(noLink()), tables, notNull))).toEqual([
      'placeholder_in_document:invoices',
    ]);
    expect(codes(run(ids, declared(noLink())))).toEqual(
      Array(3).fill('config_differs_from_plan:invoices'),
    );
  });

  it('forbids it unless the facts cover every row the engine would change', () => {
    const policy = declared(noLink());
    const ids = ['inv-both-expired'];
    const delAll = '  {}';
    const with_ = (rowCounts: Record<string, number>): RetentionPlan =>
      run(ids, policy, delAll, catalogOf(), rowCounts);
    expect(with_({ invoices: 1, marketing_profiles: 0 }).execution).toEqual({ allowed: true });
    for (const rowCounts of [
      { invoices: 2, marketing_profiles: 0 },
      { marketing_profiles: 0 },
      { invoices: 1 },
      { invoices: 1, marketing_profiles: 1 },
    ]) {
      const plan = with_(rowCounts);
      expect(refusalsOf(plan), JSON.stringify(rowCounts)).toEqual(['records_incomplete']);
    }
    expect(with_({ invoices: 2, marketing_profiles: 0 }).execution).toHaveProperty(
      'explanations.0',
      expect.stringContaining('invoices: w bazie wierszy osoby: 2, w faktach: 1'),
    );
  });

  it.each([
    ['c', 'keep', 'RET-INV-ACC'],
    ['c', 'person', undefined],
    ['n', 'person', undefined],
  ])(
    'sees what the database does to an excluded table (ON DELETE %s, %s)',
    (onDelete, _k, rule) => {
      const tables = '  invoices: { exclude: true }\n';
      const catalog = catalogOf({ onDelete: { 'invoices.customer_id': onDelete } });
      // The second policy leaves the link column of the invoice to a person.
      const policy =
        rule === undefined
          ? {
              ...noLink(),
              noRuleNeeded: declared().noRuleNeeded?.filter((n) => n.table !== 'invoices') ?? [],
            }
          : declared(noLink());
      const plan = run(['inv-normal', 'mkt-active'], policy, tables, catalog);
      expect(refusalsOf(plan)).toContain('engine_unsupported');
      expect(codes(plan).every((c) => c.endsWith(':invoices'))).toBe(true);
    },
  );

  it('needs the rows below a kept invoice and its data in other tables to survive', () => {
    const catalog = catalogOf();
    const lines = structuredClone(catalog.tables.get('orders'));
    if (!lines) throw new Error('fixture missing');
    catalog.tables.set('invoice_lines', { ...lines, name: 'invoice_lines' });
    const fk = (column: string, refTable: string) => ({
      name: `lines_${column}`,
      table: 'invoice_lines',
      columns: [column],
      refTable,
      refColumns: ['id'],
      onDelete: 'a',
      onUpdate: 'a',
      source: 'database' as const,
    });
    catalog.foreignKeys.push(fk('status', 'invoices'), fk('customer_email', 'customers'));
    const policy = declared(noLink());
    const withLines: RetentionPolicy = {
      ...policy,
      noRuleNeeded: [
        ...(policy.noRuleNeeded ?? []),
        {
          table: 'invoice_lines',
          columns: lines.columns.map((c) => c.name) as [string, ...string[]],
          why: 'przykład',
        },
      ],
    };
    const ids = ['inv-normal', 'mkt-active'];
    expect(codes(run(ids, withLines, RETAIN, catalog))).toEqual([
      'mandatory_table_deleted:invoice_lines',
    ]);

    const held = edit(
      'RET-INV-ACC',
      { requiredLinks: [], dataHeldIn: [{ table: 'customers', columns: ['created_on'] }] },
      policy,
    );
    expect(codes(run(ids, held))).toEqual(['mandatory_data_in_subject_table:customers']);
  });

  it('is out of date when the config, the schema, the rules or the counts change', () => {
    const ids = ['inv-normal', 'mkt-active'];
    const policy = declared(noLink());
    const made = input(ids, policy);
    const plan = calculateRetentionPlan(made);
    expect(executionNow(plan, planInputs(made))).toEqual({ allowed: true });
    const changed = (now: Parameters<typeof planInputs>[0]): unknown => {
      const validity = planValidity(plan.inputs, planInputs(now));
      expect(executionNow(plan, planInputs(now)).allowed).toBe(validity.state === 'current');
      return validity.state === 'current' ? [] : validity.changed;
    };
    expect(changed(input(ids, policy, '  {}'))).toEqual(['config']);
    const cascade = catalogOf({ onDelete: { 'invoices.customer_id': 'c' } });
    expect(changed(input(ids, policy, RETAIN, cascade))).toEqual(['schema']);
    expect(changed(input(ids, declared()))).toEqual(['policy_content']);
    expect(changed({ ...made, rowCounts: { ...made.rowCounts, invoices: 2 } })).toEqual([
      'row_counts',
    ]);
    const withoutDatabase: Parameters<typeof planInputs>[0] = { ...made };
    delete withoutDatabase.database;
    expect(changed(withoutDatabase)).toEqual(['schema', 'config']);
    // The order in which a database lists its keys is no change.
    const reordered = catalogOf();
    reordered.foreignKeys.reverse();
    expect(changed(input(ids, policy, RETAIN, reordered))).toEqual([]);
  });

  it('forbids it while a disputed invoice would lose its link', () => {
    const plan = run(['inv-claim-open', 'mkt-active'], declared(noLink()));
    expect(refusalsOf(plan)).toContain('decisions_open');
  });

  it('forbids it without the config', () => {
    const plan = calculateRetentionPlan({
      policy: declared(),
      facts: pick(FACTS(), ['mkt-active']),
      day: DAY,
      mode: 'erasure_request',
    });
    expect(refusalsOf(plan)).toEqual(['engine_not_checked']);
  });
});

describe('rules and facts files', () => {
  const yaml = readFileSync(RULES_YAML_PATH, 'utf8');

  it('reads the YAML rules as the same object as the JSON twin', () => {
    expect(parseRetentionPolicy(yaml, catalogOf())).toEqual({ ok: true, policy: POLICY() });
  });

  it('refuses unknown keys, a missing version and columns the database does not have', () => {
    expect(parseRetentionPolicy(`${yaml}\nextra: 1\n`)).toMatchObject({ ok: false });
    expect(parseRetentionPolicy(yaml.replace(/^policyVersion.*$/m, ''))).toMatchObject({
      issues: [{ code: 'policy_version_missing' }],
    });
    const typo = yaml.replaceAll('- buyer_address', '- buyer_adress');
    expect(parseRetentionPolicy(typo)).toMatchObject({ ok: true });
    expect(parseRetentionPolicy(typo, catalogOf())).toMatchObject({
      issues: [{ code: 'scope_column_unknown', column: 'invoices.buyer_adress' }],
    });
  });

  it('reads facts and refuses an id that could be personal data without repeating it', () => {
    const file = (recordId: string): string =>
      JSON.stringify({
        version: 1,
        records: [{ ...FACTS()['inv-normal'], recordId }],
        rowCounts: { orders: 0 },
      });
    expect(parseRetentionFacts(file('inv-normal'))).toEqual({
      records: [FACTS()['inv-normal']],
      rowCounts: { orders: 0 },
    });
    let message = '';
    try {
      parseRetentionFacts(file('anna@example.test'));
    } catch (error) {
      message = String(error);
    }
    expect(message).toContain('records.0.recordId');
    expect(message).not.toContain('anna');
    expect(() => parseRetentionFacts('{ a: [')).toThrow(/not valid YAML or JSON/);
  });

  it('needs exactly one of group and groups, and no group both named and excluded', () => {
    const base = { ...FACTS()['inv-normal'], group: undefined };
    const read = (change: object): unknown =>
      parseRetentionFacts(JSON.stringify({ version: 1, records: [{ ...base, ...change }] }))
        .records[0];
    expect(read({ groups: ['order', 'invoice'] })).toMatchObject({ groups: ['order', 'invoice'] });
    expect(() => read({})).toThrow(/records\.0\.groups/);
    const noTable = [{ recordId: '1', relation: 'corrects' }];
    expect(() => read({ group: 'invoice', linkedDocuments: noTable })).toThrow(
      /records\.0\.linkedDocuments\.0\.table/,
    );
    expect(() => read({ group: 'order', groups: ['order'] })).toThrow(/records\.0\.groups/);
    const excluded = [{ group: 'order', why: 'x' }];
    expect(() => read({ group: 'order', groupsNotApplicable: excluded })).toThrow(
      /groupsNotApplicable/,
    );
  });
});

describe('Polish reply to an erasure request', () => {
  const reply = (
    ids: string[],
    mode: 'scheduled' | 'erasure_request' = 'erasure_request',
    policy = POLICY(),
    letterPolicy = policy,
  ): string =>
    renderErasureReplyPl(
      calculateRetentionPlan({ policy, facts: pick(FACTS(), ids), day: DAY, mode }),
      letterPolicy,
      { fieldLabels: { 'invoices.buyer_name': 'nazwa nabywcy' } },
    );
  const headings = (text: string): string[] =>
    text
      .split('\n')
      .filter((l) => l.startsWith('## '))
      .map((l) => l.slice(3));

  it('follows the agreed structure and claims neither a basis nor an erasure', () => {
    const text = reply(['inv-normal', 'mkt-active']);
    expect(headings(text)).toEqual([
      '1. Co usunęliśmy',
      '2. Co zostaje i dlaczego',
      '3. Do kiedy',
      '4. Twoje prawa',
      '5. Kontakt',
    ]);
    const kept = text.split('## 2.')[1]?.split('## 3.')[0] ?? '';
    for (const part of kept.split('- Zakres:').slice(1)) {
      expect(part.match(/\[PODSTAWA DO POTWIERDZENIA: [^\]]+\]/g)?.length).toBeGreaterThanOrEqual(
        2,
      );
    }
    expect(text).toContain('[POTWIERDŹ WYKONANIE');
    expect(text).toContain('nazwa nabywcy');
    expect(text).toContain('[NAZWA_POLA: invoices.buyer_address]');
    expect(text).toContain('31.12.2032');
    // a real anonymisation is not promised: the data are erased or cleaned of personal data, by a way to be named
    expect(text).toContain('usuniemy je albo wyczyścimy z nich dane osobowe');
    expect(text).toContain('[PODSTAWA DO POTWIERDZENIA: sposób usunięcia lub wyczyszczenia]');
    expect(text).not.toMatch(/anonimiz/i);
    const plain = text.replace(/\[[^\]]*\]/g, '');
    // Art. 12(4) GDPR: both remedies in plain text.
    expect(plain).toContain(RODO_FACTS.uodoAddress);
    expect(plain).toContain('dochodzić swoich praw przed sądem');
    expect(plain).not.toMatch(
      /art\.|ustaw[ay]|na pewno|gwarant|zgodnie z prawem|obowiązek prawny/i,
    );
  });

  it('adds the marketing part only after an objection', () => {
    const text = reply(['inv-objection', 'mkt-objection']);
    expect(headings(text).slice(3)).toEqual([
      '4. Sprzeciw wobec marketingu',
      '5. Twoje prawa',
      '6. Kontakt',
    ]);
    expect(text).toContain('[POTWIERDŹ, ŻE TO PRAWDA: nie używamy tych danych');
    expect(text.replace(/\[[^\]]*\]/g, '')).not.toContain('nie używamy');
  });

  it('does not state a date that comes from an example or an overdue rule', () => {
    const example = reply(
      ['inv-normal'],
      'erasure_request',
      edit('RET-INV-ACC', { confirmation: { status: 'example' } }),
    );
    expect(example).toContain('[USTAL DATĘ: reguła ma tylko wartości przykładowe');
    expect(example).not.toContain('31.12.2029');
    const overdue = reply(
      ['inv-normal'],
      'erasure_request',
      edit('RET-INV-ACC', { reviewBy: '2026-06-14' }),
    );
    expect(overdue.replace(/\[[^\]]*\]/g, '')).not.toContain('31.12.2029');
  });

  it('refuses rules that differ from those of the plan under the same version', () => {
    expect(() =>
      reply(
        ['inv-normal'],
        'erasure_request',
        POLICY(),
        edit('RET-INV-ACC', { purpose: 'Inny cel' }),
      ),
    ).toThrow(/other rules/);
  });

  it('names open questions instead of a date and says when nothing was erased', () => {
    const text = reply(['inv-paid-unknown']);
    expect(text).toContain('Na tym etapie niczego nie usunęliśmy');
    expect(text).toContain('[UZUPEŁNIJ BRAKUJĄCE INFORMACJE.');
    expect(text).toContain('nie możemy dziś podać daty końcowej');
  });

  it('is refused for a plan that was not made for a request', () => {
    expect(() => reply(['inv-normal'], 'scheduled')).toThrow(/not calculated for an erasure/);
  });
});

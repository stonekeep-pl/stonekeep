import { describe, expect, it } from 'vitest';
import {
  RECIPIENT_NOTICE,
  RIGHTS,
  RIGHT_IDS,
  RIGHT_STEP_IDS,
  SHARED_DATA_QUESTIONS_PL,
  allowedOutcomes,
  isRightId,
  orderRequestedRights,
  type RightId,
  type RightStepId,
  type RightsPlan,
  type StepOutcome,
} from '../src/dsar/rights.js';

const ids = (plan: RightsPlan): RightStepId[] => plan.steps.map((s) => s.id);
const codes = (plan: RightsPlan): string[] => plan.warnings.map((w) => w.code);

/** True when `later` cannot start before `earlier` is settled, also through other steps. */
function waitsFor(plan: RightsPlan, later: RightStepId, earlier: RightStepId): boolean {
  const deps = plan.steps.find((s) => s.id === later)?.dependsOn ?? [];
  return deps.some((d) => d === earlier || waitsFor(plan, d, earlier));
}

/** Every combination of the nine rights, the empty one included. */
const COMBINATIONS: RightId[][] = Array.from({ length: 2 ** RIGHT_IDS.length }, (_, mask) =>
  RIGHT_IDS.filter((_id, bit) => (mask >> bit) & 1),
);

describe('RIGHTS', () => {
  it('names the article of every right', () => {
    const articles = RIGHT_IDS.map((id) => {
      const { article, paragraph } = RIGHTS[id].article;
      return [id, article, paragraph];
    });
    expect(articles).toEqual([
      ['access', 15, undefined],
      ['rectification', 16, undefined],
      ['erasure', 17, undefined],
      ['restriction', 18, undefined],
      ['portability', 20, undefined],
      ['objection', 21, 1],
      ['objection_marketing', 21, 2],
      ['automated_decision', 22, undefined],
      ['consent_withdrawal', 7, 3],
    ]);
  });

  it('is complete, and puts conditions and exceptions as questions', () => {
    const seen = new Set<string>();
    for (const id of RIGHT_IDS) {
      const right = RIGHTS[id];
      expect(right.id).toBe(id);
      for (const list of [right.notThisPl, right.systemCanPl, right.personMustPl, right.proofPl]) {
        expect(list.length, id).toBeGreaterThan(0);
      }
      expect(right.conditionsPl.length, id).toBeGreaterThan(0);
      expect(right.decisionBy.length, id).toBeGreaterThan(0);
      for (const item of [...right.conditionsPl, ...right.exceptionsPl]) {
        expect(item.questionPl, item.code).toContain('?');
        expect(item.code.startsWith(`${id}.`), item.code).toBe(true);
        expect(seen.has(item.code), item.code).toBe(false);
        seen.add(item.code);
      }
    }
    for (const questions of Object.values(SHARED_DATA_QUESTIONS_PL)) {
      expect(questions.every((text) => text.includes('?'))).toBe(true);
    }
  });

  it('treats only the marketing objection and consent withdrawal as absolute', () => {
    const absolute = RIGHT_IDS.filter((id) => RIGHTS[id].effect === 'absolute');
    expect(absolute).toEqual(['objection_marketing', 'consent_withdrawal']);
    for (const id of absolute) expect(RIGHTS[id].exceptionsPl).toEqual([]);
  });

  it('lists all five exceptions of Art. 17(3)', () => {
    expect(RIGHTS.erasure.exceptionsPl.map((e) => e.article)).toEqual(
      ['a', 'b', 'c', 'd', 'e'].map((point) => ({ article: 17, paragraph: 3, point })),
    );
  });

  it('keeps Art. 19 as a duty, started by Art. 16, 17 and 18 only', () => {
    expect(RECIPIENT_NOTICE.triggeredBy).toEqual(['rectification', 'erasure', 'restriction']);
    expect(isRightId('notify_recipients')).toBe(false);
  });
});

describe('orderRequestedRights', () => {
  it('orders every combination so that dependencies come first', () => {
    expect(COMBINATIONS).toHaveLength(512);
    for (const rights of COMBINATIONS) {
      for (const recipientListRequested of [false, true]) {
        const plan = orderRequestedRights(rights, { recipientListRequested });
        const done = new Set<RightStepId>();
        for (const step of plan.steps) {
          for (const dep of step.dependsOn)
            expect(done.has(dep), `${step.id} <- ${dep}`).toBe(true);
          done.add(step.id);
          expect(step.rights.length).toBeGreaterThan(0);
        }
        // Every requested right is served by a step of its own, besides the shared ones.
        const shared = ['match_person', 'confirm_identity', 'answer_person', 'minimise_case_file'];
        for (const id of rights) {
          expect(plan.steps.some((s) => s.rights.includes(id) && !shared.includes(s.id))).toBe(
            true,
          );
        }
        // Nothing is left running when the answer goes out.
        for (const step of plan.steps.slice(0, -2)) {
          expect(waitsFor(plan, 'answer_person', step.id), step.id).toBe(true);
        }
      }
    }
  });

  it('never erases before the steps that still need the data', () => {
    const needsData: RightStepId[] = [
      'stop_direct_marketing',
      'clarify_scope',
      'record_recipients',
      'deliver_access',
      'deliver_portable_set',
      'review_automated_decision',
      'decide_objection',
      'decide_erasure',
    ];
    for (const rights of COMBINATIONS.filter((c) => c.includes('erasure'))) {
      const plan = orderRequestedRights(rights);
      for (const id of needsData.filter((s) => ids(plan).includes(s))) {
        expect(waitsFor(plan, 'erase', id), `${rights.join('+')}: ${id}`).toBe(true);
      }
    }
  });

  it('gives every irreversible or outgoing step to a person or behind an approval', () => {
    const plan = orderRequestedRights(RIGHT_IDS, { recipientListRequested: true });
    expect(ids(plan)).toEqual([...RIGHT_STEP_IDS]);
    expect(plan.steps.filter((s) => s.actor === 'system').map((s) => s.id)).toEqual([
      'stop_direct_marketing',
      'stop_consent_processing',
    ]);
    for (const step of plan.steps) {
      if (/^(decide|deliver|review|notify|answer|clarify)_/.test(step.id)) {
        expect(step.actor, step.id).toBe('person');
      }
    }
  });

  it('access + erasure: copy first, then erase, then keep only the proof', () => {
    const plan = orderRequestedRights(['erasure', 'access']);
    expect(ids(plan)).toEqual([
      'match_person',
      'confirm_identity',
      'record_recipients',
      'decide_access',
      'prepare_copy',
      'review_data_of_others',
      'deliver_access',
      'decide_erasure',
      'erase',
      'notify_recipients',
      'answer_person',
      'minimise_case_file',
    ]);
    expect(codes(plan)).toContain('copy_before_erasure');
  });

  it('portability + erasure: hands the file over first but warns against using it as a delay', () => {
    const plan = orderRequestedRights(['portability', 'erasure']);
    expect(waitsFor(plan, 'erase', 'deliver_portable_set')).toBe(true);
    const warning = plan.warnings.find((w) => w.code === 'export_before_erasure');
    expect(warning?.textPl).toContain('nie może jednak służyć do opóźnienia');
  });

  it('erasure + restriction: asks the person before either is carried out', () => {
    const plan = orderRequestedRights(['erasure', 'restriction']);
    expect(waitsFor(plan, 'erase', 'clarify_scope')).toBe(true);
    expect(waitsFor(plan, 'restrict', 'clarify_scope')).toBe(true);
    expect(codes(plan)).toContain('erasure_or_restriction');
    expect(ids(orderRequestedRights(['erasure']))).not.toContain('clarify_scope');
  });

  it('objection + erasure: holds the processing, settles the objection, then erases', () => {
    const plan = orderRequestedRights(['objection', 'erasure']);
    expect(waitsFor(plan, 'decide_objection', 'hold_contested_processing')).toBe(true);
    expect(waitsFor(plan, 'decide_erasure', 'decide_objection')).toBe(true);
    expect(codes(plan)).toEqual(['objection_before_erasure', 'objection_may_cover_marketing']);
  });

  it('withdrawal + erasure: stops first, and checks other purposes', () => {
    const plan = orderRequestedRights(['consent_withdrawal', 'erasure']);
    expect(waitsFor(plan, 'decide_erasure', 'stop_consent_processing')).toBe(true);
    expect(codes(plan)).toEqual(['other_basis_after_withdrawal']);
    expect(codes(orderRequestedRights(['consent_withdrawal']))).toEqual([
      'erasure_duty_without_request',
    ]);
  });

  it('stops marketing without waiting for identity or any assessment', () => {
    for (const rights of COMBINATIONS.filter((c) => c.includes('objection_marketing'))) {
      const step = orderRequestedRights(rights).steps.find((s) => s.id === 'stop_direct_marketing');
      expect(step?.dependsOn).toEqual(['match_person']);
    }
    expect(ids(orderRequestedRights(['objection_marketing']))).not.toContain('confirm_identity');
  });

  it('access + rectification: the copy shows the data as it was', () => {
    const plan = orderRequestedRights(['access', 'rectification']);
    expect(waitsFor(plan, 'rectify', 'prepare_copy')).toBe(true);
    expect(codes(plan)).toContain('copy_before_rectification');
  });

  it('names recipients on request, and points to access when Art. 19 does not apply', () => {
    const erasure = orderRequestedRights(['erasure'], { recipientListRequested: true });
    expect(waitsFor(erasure, 'name_recipients', 'notify_recipients')).toBe(true);
    expect(ids(orderRequestedRights(['erasure']))).not.toContain('name_recipients');

    const other = orderRequestedRights(['objection_marketing'], { recipientListRequested: true });
    expect(ids(other)).not.toContain('name_recipients');
    expect(codes(other)).toEqual(['recipient_list_without_notice']);
  });

  it('ignores the order and repetition of the input', () => {
    const plan = orderRequestedRights(['access', 'erasure', 'objection']);
    expect(orderRequestedRights(['objection', 'erasure', 'access', 'erasure'])).toEqual(plan);
  });

  it('returns an empty plan for no rights and refuses an unknown one', () => {
    expect(orderRequestedRights([])).toEqual({ steps: [], warnings: [] });
    expect(() => orderRequestedRights(['access', 'oblivion' as RightId])).toThrow(/Unknown/);
  });
});

/** What a person can settle freely; every other step follows from these. */
const DECIDED: readonly RightStepId[] = [
  'match_person',
  'confirm_identity',
  'decide_access',
  'decide_portability',
  'decide_restriction',
  'decide_rectification',
  'review_automated_decision',
  'decide_objection',
  'decide_erasure',
];
/** Steps that change data or hand it over, with the decision behind each. */
const CARRIED_OUT: readonly (readonly [RightStepId, RightStepId])[] = [
  ['prepare_copy', 'decide_access'],
  ['deliver_access', 'decide_access'],
  ['prepare_portable_set', 'decide_portability'],
  ['deliver_portable_set', 'decide_portability'],
  ['restrict', 'decide_restriction'],
  ['rectify', 'decide_rectification'],
  ['end_contested_processing', 'decide_objection'],
  ['erase', 'decide_erasure'],
];

/**
 * Settle the plan from first to last. Bit `n` of `refusals` refuses the n-th free step; where the
 * rules leave a choice otherwise, the outcome furthest from "done" is taken.
 */
function walk(plan: RightsPlan, refusals: number): Map<RightStepId, StepOutcome> {
  const settled = new Map<RightStepId, StepOutcome>();
  let free = 0;
  for (const { id } of plan.steps) {
    const allowed = allowedOutcomes(id, plan.steps, settled);
    if (allowed.length === 0) throw new Error(`${id} can never be settled`);
    const refuse = DECIDED.includes(id) && (refusals >> free++) & 1;
    const wanted: StepOutcome =
      DECIDED.includes(id) && !refuse ? 'done' : (allowed.at(-1) ?? 'done');
    settled.set(id, allowed.includes(wanted) ? wanted : (allowed.at(-1) ?? 'done'));
  }
  return settled;
}

describe('allowedOutcomes', () => {
  it('ties decision and execution in every combination of rights and refusals', () => {
    let walks = 0;
    for (const rights of COMBINATIONS) {
      const plan = orderRequestedRights(rights, { recipientListRequested: true });
      const planned = ids(plan);
      const freeSteps = planned.filter((id) => DECIDED.includes(id)).length;
      for (let refusals = 0; refusals < 2 ** freeSteps; refusals++) {
        const got = walk(plan, refusals);
        walks++;
        const bad: string[] = [];
        for (const [step, decision] of CARRIED_OUT) {
          if (!planned.includes(step)) continue;
          const expected = got.get(decision) === 'done' ? 'done' : 'not_needed';
          if (got.get(step) !== expected) bad.push(`${step} after ${decision}`);
        }
        if (got.get('confirm_identity') === 'refused' || got.get('match_person') === 'refused')
          for (const [step] of CARRIED_OUT)
            if (got.get(step) === 'done') bad.push(`${step} without identity`);
        if (got.get('erase') === 'done' && got.get('prepare_copy') === 'done')
          if (got.get('deliver_access') !== 'done') bad.push('erased an undelivered copy');
        if (got.get('erase') === 'done' && got.get('record_recipients') !== 'done')
          bad.push('erased without the recipients');
        if (planned.length > 0 && got.get('answer_person') !== 'done') bad.push('no answer');
        if (bad.length > 0) expect.fail(`${rights.join('+')} / ${refusals}: ${bad.join('; ')}`);
      }
    }
    expect(walks).toBeGreaterThan(10_000);
  });

  it('offers only what fits the decision', () => {
    const plan = orderRequestedRights(['access', 'erasure']).steps;
    const after = (step: RightStepId, entries: [RightStepId, StepOutcome][]) =>
      allowedOutcomes(step, plan, new Map(entries));
    expect(after('erase', [['decide_erasure', 'done']])).toEqual(['done']);
    expect(after('erase', [['decide_erasure', 'refused']])).toEqual(['not_needed']);
    expect(after('decide_erasure', [['confirm_identity', 'refused']])).not.toContain('done');
    expect(after('deliver_access', [['decide_access', 'done']])).toEqual(['done']);
    expect(after('confirm_identity', [['match_person', 'done']])).not.toContain('not_needed');
    expect(after('answer_person', [['match_person', 'refused']])).toEqual(['done']);
    // Nobody decided yet, so it cannot be waved away in advance.
    expect(after('record_recipients', [['confirm_identity', 'done']])).toEqual(['done']);
  });
});

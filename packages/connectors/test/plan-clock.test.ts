/**
 * Between the plan and the run there are hours, a night, the end of summer time, and sometimes another
 * computer. The report names the approved plan all the same, and a changed world still stops the run.
 */
import { describe, expect, it } from 'vitest';
import { asAgreed, comparePlan, makePlan, type PlanInput, type PlanRecord } from '../src/plan.js';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const world = (rows: Record<string, number> = { 'orders delete': 2 }): PlanInput => ({
  facts: {
    database: 'd',
    schema: 's',
    config: 'c',
    rules: 'r',
    keys: 'k',
    rows,
  },
  accounts: [{ connector: 'payu', state: 'accepted', mark: '0123456789abcdef' }],
  records: [],
  person: 'p',
  mode: ['delete', false, false],
});
/** What the orchestrator does with the plan a person agreed to. */
const run = (agreed: PlanRecord, at: Date, now = world()): PlanRecord | string[] => {
  const found = makePlan(now, at);
  const differences = comparePlan(agreed.code, found, at);
  return differences.length > 0 ? differences : asAgreed(agreed.code, found);
};

describe('the plan covers the records at the services', () => {
  const at = new Date('2026-12-20T07:13:00Z');
  const withRecords = (...records: [string, string][]): PlanInput => ({
    ...world(),
    records: [records],
  });
  it.each<[string, PlanInput]>([
    ['another record in its place', withRecords(['m2', 'delete'])],
    ['one more', withRecords(['m1', 'delete'], ['m2', 'delete'])],
    ['deleted instead of emptied', withRecords(['m1', 'anonymize'])],
    ['gone', withRecords()],
  ])('%s is another plan, and it says so', (_, now) => {
    const agreed = makePlan(withRecords(['m1', 'delete']), at);
    expect(run(agreed, at, now)).toEqual([
      'wpisy tej osoby u dostawcy, konto dostawcy albo lista systemów',
    ]);
    expect(run(agreed, at, withRecords(['m1', 'delete']))).toMatchObject({ code: agreed.code });
  });
});

describe('the report names the approved plan', () => {
  it.each([
    ['five hours', '2026-12-20T07:13:00Z', 5 * HOUR],
    ['past midnight', '2026-12-20T22:58:00Z', 7 * MINUTE],
    // In Warsaw both are 02:30: one in summer time, one an hour later in winter time.
    ['over the end of summer time', '2026-10-25T00:30:00Z', HOUR],
    ['over the start of summer time', '2026-03-29T00:59:00Z', 2 * MINUTE],
    ['on a computer two minutes behind', '2026-12-20T07:13:00Z', -2 * MINUTE],
    ['one second before the next minute', '2026-12-20T07:13:59Z', 1000],
    ['exactly 72 hours', '2026-12-20T07:13:00Z', 72 * HOUR],
  ])('%s', (_, made, later) => {
    const agreed = makePlan(world(), new Date(made));
    const reported = run(agreed, new Date(Date.parse(made) + later));
    expect(reported).toMatchObject({
      code: agreed.code,
      issuedAt: agreed.issuedAt,
      expiresAt: agreed.expiresAt,
      rows: { 'orders delete': 2 },
    });
  });

  it.each([
    ['a minute after the limit of 72 hours', 72 * HOUR + MINUTE, '72'],
    ['a plan from a computer six minutes ahead', -6 * MINUTE, 'z przyszłości'],
  ])('%s: the run does not start', (_, later, why) => {
    const made = Date.parse('2026-12-20T07:13:00Z');
    expect(run(makePlan(world(), new Date(made)), new Date(made + later))).toEqual([
      expect.stringContaining(why) as string,
    ]);
  });

  it.each([0, 5 * HOUR])('another world stops the run, %i ms later', (later) => {
    const made = Date.parse('2026-12-20T07:13:00Z');
    const agreed = makePlan(world(), new Date(made));
    const at = new Date(made + later);
    expect(run(agreed, at, world({ 'orders delete': 3 }))).toEqual([
      expect.stringContaining('wierszy') as string,
    ]);
    expect(run(agreed, at, { ...world(), person: 'somebody else' })).toHaveLength(1);
    expect(run(agreed, at, { ...world(), mode: ['anonymize', false, false] })).toHaveLength(1);
    expect(run(agreed, at, { ...world(), accounts: [] })).toHaveLength(1);
  });

  it('a resumed run has a plan of its own: each report keeps the code approved for it', () => {
    const first = makePlan(world(), new Date('2026-12-20T07:13:00Z'));
    const second = makePlan(world({}), new Date('2026-12-20T12:40:00Z'));
    const one = run(first, new Date('2026-12-20T11:00:00Z')) as PlanRecord;
    const two = run(second, new Date('2026-12-20T18:00:00Z'), world({})) as PlanRecord;
    expect([one.code, two.code]).toEqual([first.code, second.code]);
    expect(one.code).not.toBe(two.code);
    expect(run(first, new Date('2026-12-20T18:00:00Z'), world({}))).toHaveLength(1);
  });
});

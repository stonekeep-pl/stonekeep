import { describe, expect, it } from 'vitest';
import {
  RIGHT_IDS,
  addCaseEvent,
  looksPersonal,
  openCase,
  parseCase,
  viewCase,
  type DsarCase,
  type DsarEventInput,
} from '../src/index.js';
import {
  NOT_CARRIED_OUT_CAUSES,
  RIGHT_WORK,
  allowedOutcomes,
  endsByWithdrawal,
  orderRequestedRights,
  type RightId,
  type RightStepId,
  type StepOutcome,
} from '../src/dsar/rights.js';

const by = 'osoba upoważniona';
const start = (over: object = {}): DsarCase =>
  openCase('DSR-2026-014', {
    at: '2026-03-10T10:00:00+01:00',
    receivedAt: '2026-03-10T09:12:00+01:00',
    by,
    reason: 'wniosek z formularza',
    rights: ['access', 'erasure'],
    ...over,
  });
const settle = (step: string, at: string, over: object = {}): DsarEventInput =>
  ({
    type: 'step_settled',
    at,
    by,
    reason: 'zgodnie z planem',
    evidence: `notatka ${step}`,
    step,
    outcome: 'done',
    ...over,
  }) as DsarEventInput;
const day = (n: number) => `2026-03-${String(n).padStart(2, '0')}T12:00:00+01:00`;
const REPORT = '0b9f4c9e-3f0a-4f5c-9a55-3d1c2e7a8b10';
const CLOSABLE = { reportId: REPORT, decision: 'closable', canConfirm: true } as const;

/** Settle every step in dependency order up to (not including) `until`. */
function advance(
  c: DsarCase,
  until?: string,
  at = day(11),
  over: Partial<Record<string, object>> = {},
): DsarCase {
  for (;;) {
    const view = viewCase(c, '2026-03-11');
    const next = view.steps.find((s) => s.status === 'ready' && s.id !== until);
    if (!next) return c;
    const outcome = next.allowed.includes('done') ? 'done' : next.allowed[0];
    const closure = next.id === 'erase' && outcome === 'done' ? { closure: CLOSABLE } : {};
    const remedies =
      next.id === 'answer_person' && view.needsRemedies ? { statesRemedies: true } : {};
    c = addCaseEvent(
      c,
      settle(next.id, at, { outcome, ...closure, ...remedies, ...over[next.id] }),
    );
  }
}

const attempt = (step: string, at: string, over: object = {}): DsarEventInput =>
  ({
    type: 'step_attempted',
    at,
    by,
    reason: 'dostawca nie odpowiedział',
    step,
    ...(step === 'erase'
      ? { closure: { reportId: REPORT, decision: 'open', canConfirm: false } }
      : {}),
    ...over,
  }) as DsarEventInput;
const notCarriedOut = (
  step: string,
  at: string,
  cause: string,
  partly = false,
  over: object = {},
): DsarEventInput =>
  settle(step, at, {
    outcome: 'not_carried_out',
    reason: 'dostawca odmówił na piśmie',
    cause,
    partly,
    ...over,
  });
const withdraw = (rights: string[], at: string, over: object = {}): DsarEventInput =>
  ({
    type: 'request_withdrawn',
    at,
    by,
    reason: 'osoba napisała, że rezygnuje',
    evidence: 'wiadomość DSR-2026-014/7',
    rights,
    withdrawnAt: at,
    ...over,
  }) as DsarEventInput;
const interim = (at: string, over: object = {}): DsarEventInput => ({
  type: 'interim_answer',
  at,
  by,
  reason: 'czekamy na dostawcę płatności',
  evidence: 'pismo DSR-2026-014/6',
  sentAt: at,
  promised: '2026-05-15',
  waitingFor: 'potwierdzenie usunięcia u dostawcy',
  ...over,
});
const closeAt = (at: string): DsarEventInput => ({ type: 'closed', at, by, reason: 'gotowe' });
/** Every way to record this outcome that the case accepts. */
function entriesFor(c: DsarCase, step: string, outcome: string | undefined): DsarCase[] {
  const variants: object[] =
    outcome === 'not_carried_out'
      ? NOT_CARRIED_OUT_CAUSES.flatMap((cause) =>
          [false, true].map((partly) => ({ cause, partly, reason: 'dostawca odmówił na piśmie' })),
        )
      : [
          {
            ...(step === 'erase' && outcome === 'done' ? { closure: CLOSABLE } : {}),
            ...(step === 'answer_person' && viewCase(c, '2026-03-11').needsRemedies
              ? { statesRemedies: true }
              : {}),
          },
        ];
  return variants.flatMap((over) => {
    try {
      return [addCaseEvent(c, settle(step, day(11), { outcome, ...over }))];
    } catch {
      return [];
    }
  });
}
const outcomesOf = (c: DsarCase) =>
  Object.fromEntries(viewCase(c, '2026-03-12').steps.map((s) => [s.id, s.outcome]));

/** Lets the runner answer between long stretches of work; without it vitest reports a timeout. */
const breathe = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));

describe('a combined request', () => {
  it('waits with the erasure until the copy was delivered', () => {
    const c = start();
    const erase = viewCase(c, '2026-03-10').steps.find((s) => s.id === 'erase');
    expect(erase?.status).toBe('waiting');
    expect(() => addCaseEvent(c, settle('erase', day(11), { closure: CLOSABLE }))).toThrow(
      /waits for/,
    );
    const ready = viewCase(advance(c, 'deliver_access'), '2026-03-11');
    expect(ready.steps.find((s) => s.id === 'erase')?.status).toBe('waiting');
  });

  it('an erasure is settled only by a closable assessment', () => {
    const c = advance(start(), 'erase');
    for (const closure of [
      undefined,
      { reportId: REPORT, decision: 'open', canConfirm: false },
      { reportId: REPORT, decision: 'simulation', canConfirm: false },
      { reportId: REPORT, decision: 'open', canConfirm: true }, // contradictory input
    ])
      expect(() => addCaseEvent(c, settle('erase', day(12), { closure }))).toThrow(/closable/);
    // An assessment that names no run proves nothing about this one.
    for (const reportId of [undefined, '', 'raport 7'])
      expect(() =>
        addCaseEvent(c, settle('erase', day(12), { closure: { ...CLOSABLE, reportId } })),
      ).toThrow(/reportId/);
    const tried = addCaseEvent(c, {
      type: 'step_attempted',
      at: day(12),
      by,
      reason: 'Przelewy24 wymaga kroku ręcznego',
      step: 'erase',
      closure: { reportId: REPORT, decision: 'open', canConfirm: false },
    });
    expect(viewCase(tried, '2026-03-12').steps.find((s) => s.id === 'erase')?.status).toBe(
      'attempted',
    );
    // Another run counts only once it is recorded as well.
    const other = { ...CLOSABLE, reportId: '7d1f2f0e-4b6a-4d0c-8e11-5a2b3c4d5e6f' };
    expect(() => addCaseEvent(tried, settle('erase', day(13), { closure: other }))).toThrow(
      /another run/,
    );
    const again = addCaseEvent(tried, {
      type: 'step_attempted',
      at: day(13),
      by,
      reason: 'ponowione po błędzie dostawcy',
      step: 'erase',
      closure: { ...other, decision: 'open', canConfirm: false },
    });
    expect(() => addCaseEvent(again, settle('erase', day(13), { closure: other }))).not.toThrow();
    expect(() => addCaseEvent(again, settle('erase', day(13), { closure: CLOSABLE }))).toThrow(
      /another run/,
    );
    const done = addCaseEvent(tried, settle('erase', day(13), { closure: CLOSABLE }));
    expect(viewCase(done, '2026-03-13').steps.find((s) => s.id === 'erase')?.outcome).toBe('done');
    expect(done.events.at(-1)).toMatchObject({ closure: { reportId: REPORT } });
  });

  it('closes only when nothing is open, and then accepts nothing more', () => {
    const close: DsarEventInput = {
      type: 'closed',
      at: day(20),
      by: 'administrator',
      reason: 'gotowe',
    };
    expect(() => addCaseEvent(start(), close)).toThrow(/open steps/);
    const closed = addCaseEvent(advance(start()), close);
    expect(viewCase(closed, '2026-06-01')).toMatchObject({
      closed: true,
      overdue: false,
      openSteps: [],
    });
    expect(() => addCaseEvent(closed, settle('erase', day(21)))).toThrow(/closed/);
  });

  it('a finished step needs a proof, a refusal a reason', () => {
    const c = start();
    const step = viewCase(c, '2026-03-10').steps.find((s) => s.status === 'ready')?.id ?? '';
    expect(() => addCaseEvent(c, settle(step, day(11), { evidence: undefined }))).toThrow(/proof/);
    expect(() =>
      addCaseEvent(
        c,
        settle(step, day(11), { outcome: 'refused', evidence: undefined, reason: ' ' }),
      ),
    ).toThrow(/Invalid case entry/);
  });

  it('cannot be closed by waving every step away', () => {
    for (const outcome of ['not_needed', 'refused'] as const) {
      let c = start();
      expect(() => {
        for (const s of viewCase(c, '2026-03-11').steps)
          c = addCaseEvent(c, settle(s.id, day(11), { outcome }));
      }).toThrow(/cannot end as/);
      expect(viewCase(c, '2026-03-11').openSteps).toContain('answer_person');
    }
  });

  it('a refusal or "not needed" takes a proof and a reason in words', () => {
    const c = advance(start(), 'decide_erasure');
    const refuse = (over: object) =>
      addCaseEvent(c, settle('decide_erasure', day(12), { outcome: 'refused', ...over }));
    expect(() => refuse({ evidence: undefined })).toThrow(/proof/);
    for (const reason of ['x', 'nie', 'bo 12'])
      expect(() => refuse({ reason }), reason).toThrow(/reason in words/);
    for (const reason of ['.', '--']) expect(() => refuse({ reason })).toThrow(/letter or a digit/);
    const refused = refuse({ reason: 'faktury: art. 17 ust. 3 lit. b' });
    for (const over of [{ evidence: undefined }, { reason: 'x' }])
      expect(() =>
        addCaseEvent(refused, settle('erase', day(12), { outcome: 'not_needed', ...over })),
      ).toThrow(/proof|reason/);
    // Nothing may be erased after a refusal, not even tried; the rest still has to be done.
    expect(() => addCaseEvent(refused, settle('erase', day(12), { closure: CLOSABLE }))).toThrow(
      /cannot end as "done"/,
    );
    expect(() =>
      addCaseEvent(refused, {
        type: 'step_attempted',
        at: day(12),
        by,
        reason: 'próba',
        step: 'erase',
      }),
    ).toThrow(/not approved/);
    const close: DsarEventInput = { type: 'closed', at: day(13), by, reason: 'gotowe' };
    const view = viewCase(addCaseEvent(advance(refused, undefined, day(12)), close), '2026-03-13');
    expect(view).toMatchObject({ closed: true, closedLate: false, answeredOn: '2026-03-12' });
    expect(view.steps.find((s) => s.id === 'erase')?.outcome).toBe('not_needed');
  });

  it('what was approved has to be carried out', () => {
    const tried = addCaseEvent(advance(start(), 'erase'), {
      type: 'step_attempted',
      at: day(12),
      by,
      reason: 'dostawca nie odpowiedział',
      step: 'erase',
      closure: { reportId: REPORT, decision: 'open', canConfirm: false },
    });
    for (const outcome of ['not_needed', 'refused'])
      expect(() => addCaseEvent(tried, settle('erase', day(13), { outcome }))).toThrow(
        /cannot end as/,
      );
    const made = advance(start(), 'deliver_access');
    expect(() =>
      addCaseEvent(made, settle('deliver_access', day(12), { outcome: 'not_needed' })),
    ).toThrow(/cannot end as "not_needed"/);
  });

  it('changes and discloses nothing when the identity was not confirmed', () => {
    const c = advance(start(), undefined, day(11), {
      confirm_identity: { outcome: 'refused', reason: 'brak odpowiedzi na pytanie' },
    });
    const outcome = Object.fromEntries(
      viewCase(c, '2026-03-11').steps.map((s) => [s.id, s.outcome]),
    );
    expect(outcome).toMatchObject({
      decide_access: 'refused',
      prepare_copy: 'not_needed',
      deliver_access: 'not_needed',
      decide_erasure: 'refused',
      erase: 'not_needed',
      notify_recipients: 'not_needed',
      answer_person: 'done',
    });
  });

  it('is closed only with an answer, also when the object skipped parseCase', () => {
    const forged = {
      ...start(),
      events: [...start().events, { type: 'closed', at: day(11), by, reason: 'gotowe' }],
    } as DsarCase;
    expect(viewCase(forged, '2026-03-11').closed).toBe(false);
    expect(viewCase(forged, '2026-03-11').openSteps).toContain('answer_person');
    expect(() => parseCase(forged)).toThrow(/open steps/);
  });

  it('shows that the answer was late, before and after closing', () => {
    const late = '2026-04-13T12:00:00+02:00';
    const close: DsarEventInput = { type: 'closed', at: late, by, reason: 'gotowe' };
    const ready = advance(start(), 'answer_person');
    const answered = advance(ready, undefined, late);
    expect(viewCase(answered, '2026-04-13')).toMatchObject({ overdue: true, closedLate: false });
    expect(viewCase(addCaseEvent(answered, close), '2026-06-01')).toMatchObject({
      closed: true,
      closedLate: true,
      overdue: false,
      answeredOn: '2026-04-13',
    });
    // Sent in time and recorded later is in time.
    const inTime = advance(ready, undefined, late, {
      answer_person: { sentAt: '2026-04-10T23:30:00+02:00' },
    });
    expect(viewCase(addCaseEvent(inTime, close), '2026-06-01').closedLate).toBe(false);
    // An answer cannot report what was not decided or done yet.
    expect(() => addCaseEvent(ready, settle('answer_person', late, { sentAt: day(10) }))).toThrow(
      /older than the steps/,
    );
    for (const sentAt of [day(9), '2026-04-14T12:00:00+02:00'])
      expect(() => addCaseEvent(ready, settle('answer_person', late, { sentAt }))).toThrow(
        /answer/,
      );
    expect(() =>
      addCaseEvent(start(), settle('match_person', day(11), { sentAt: day(11) })),
    ).toThrow(/sentAt/);
  });
});

const reopen = (step: string, at: string, over: object = {}): DsarEventInput =>
  ({
    type: 'step_reopened',
    at,
    by: 'administrator',
    reason: 'nowa opinia prawna',
    evidence: 'notatka DSR-2026-014/5',
    step,
    ...over,
  }) as DsarEventInput;

describe('looking at a decision again', () => {
  const outcomes = (c: DsarCase) =>
    Object.fromEntries(viewCase(c, '2026-03-12').steps.map((s) => [s.id, s.outcome]));

  it('turns an approved erasure into a refusal before anything was erased', () => {
    const approved = advance(start(), 'erase');
    const open = addCaseEvent(approved, reopen('decide_erasure', day(12)));
    expect(outcomes(open)).toMatchObject({
      deliver_access: 'done', // does not rest on the decision about erasure
      decide_erasure: undefined,
      record_recipients: undefined,
      erase: undefined,
    });
    // The approval no longer counts.
    expect(() => addCaseEvent(open, settle('erase', day(12), { closure: CLOSABLE }))).toThrow(
      /waits for/,
    );
    expect(open.events.slice(0, -1)).toEqual(approved.events);
    const a = viewCase(approved, '2026-03-12');
    const b = viewCase(open, '2026-03-12');
    expect([b.deadline, b.dueDate]).toEqual([a.deadline, a.dueDate]);

    const refused = advance(open, undefined, day(13), {
      decide_erasure: { outcome: 'refused', reason: 'obowiązek przechowania faktur' },
    });
    const closed = addCaseEvent(refused, { type: 'closed', at: day(14), by, reason: 'gotowe' });
    expect(outcomes(closed)).toMatchObject({ decide_erasure: 'refused', erase: 'not_needed' });
    expect(parseCase(JSON.parse(JSON.stringify(closed)))).toEqual(closed);
    expect(() => addCaseEvent(closed, reopen('decide_erasure', day(15)))).toThrow(/closed/);
  });

  it('takes a proof, a reason, and a step that was settled', () => {
    const c = advance(start(), 'erase');
    const again = (step: string, over: object = {}) => addCaseEvent(c, reopen(step, day(12), over));
    expect(() => again('decide_erasure', { evidence: undefined })).toThrow(/proof/);
    expect(() => again('decide_erasure', { reason: 'x' })).toThrow(/reason in words/);
    const undecided = advance(start(), 'decide_erasure');
    expect(() => addCaseEvent(undecided, reopen('decide_erasure', day(12)))).toThrow(
      /not settled yet/,
    );
    expect(() => again('restrict')).toThrow(/does not belong/);
    // The work itself is never reopened, only the decision behind it.
    for (const step of ['record_recipients', 'prepare_copy', 'deliver_access'])
      expect(() => again(step), step).toThrow(/Only a decision/);
  });

  it('is refused once something was carried out or handed over', () => {
    const ready = advance(start(), 'erase');
    const erased = addCaseEvent(ready, settle('erase', day(12), { closure: CLOSABLE }));
    expect(() => addCaseEvent(erased, reopen('decide_erasure', day(13)))).toThrow(
      /"erase" was already done/,
    );
    // The copy has left the company.
    for (const step of ['decide_access', 'confirm_identity', 'match_person'])
      expect(() => addCaseEvent(ready, reopen(step, day(12))), step).toThrow(
        /"deliver_access" was already done/,
      );
    const answered = advance(start());
    for (const step of ['decide_erasure', 'decide_access', 'match_person'])
      expect(() => addCaseEvent(answered, reopen(step, day(13))), step).toThrow(/already answered/);
  });

  it('is refused after a real run, also an unfinished one, but not after a simulation', () => {
    const after = (closure?: object) =>
      addCaseEvent(advance(start(), 'erase'), {
        type: 'step_attempted',
        at: day(12),
        by,
        reason: 'przebieg w systemach',
        step: 'erase',
        ...(closure ? { closure } : {}),
      } as DsarEventInput);
    const real = after({ reportId: REPORT, decision: 'open', canConfirm: false });
    for (const c of [real, after()])
      expect(() => addCaseEvent(c, reopen('decide_erasure', day(13)))).toThrow(
        /"erase" was already done or attempted/,
      );
    const simulated = after({ reportId: REPORT, decision: 'simulation', canConfirm: false });
    expect(() => addCaseEvent(simulated, reopen('decide_erasure', day(13)))).not.toThrow();
  });

  it('is refused after an attempted delivery: the copy may have left', () => {
    const c = addCaseEvent(advance(start(), 'deliver_access'), {
      type: 'step_attempted',
      at: day(12),
      by,
      reason: 'przesyłka wróciła',
      step: 'deliver_access',
    });
    for (const step of ['decide_access', 'confirm_identity'])
      expect(() => addCaseEvent(c, reopen(step, day(13))), step).toThrow(/"deliver_access"/);
  });

  it('never makes a copy from data that was already corrected', () => {
    const rights = ['access', 'rectification'];
    const c = advance(start({ rights }), 'deliver_access');
    expect(outcomes(c)).toMatchObject({ prepare_copy: 'done', rectify: 'done' });
    expect(() => addCaseEvent(c, reopen('prepare_copy', day(12)))).toThrow(/Only a decision/);
    expect(() => addCaseEvent(c, reopen('decide_access', day(12)))).toThrow(/"rectify"/);
    // Also when access was refused first and the correction came before the change of mind.
    const refused = advance(start({ rights }), 'answer_person', day(11), {
      decide_access: { outcome: 'refused', reason: 'wniosek ewidentnie nadmierny' },
      notify_recipients: { outcome: 'not_needed', reason: 'nie było odbiorców' },
    });
    expect(() => addCaseEvent(refused, reopen('decide_access', day(12)))).toThrow(/"rectify"/);
  });

  it('does not call a step unneeded after it was tried', () => {
    const c = advance(start({ rights: ['rectification'] }), 'notify_recipients');
    const tried = addCaseEvent(c, {
      type: 'step_attempted',
      at: day(12),
      by,
      reason: 'odbiorca nie odpowiedział',
      step: 'notify_recipients',
    });
    const allowed = viewCase(tried, '2026-03-12').steps.find((s) => s.id === 'notify_recipients');
    expect(allowed?.allowed).toEqual(['done', 'refused']);
    expect(() =>
      addCaseEvent(tried, settle('notify_recipients', day(13), { outcome: 'not_needed' })),
    ).toThrow(/cannot end as/);
  });

  it('never lets a change that was made end as "not needed"', () => {
    for (const [right, decision, effect] of [
      ['rectification', 'decide_rectification', 'rectify'],
      ['restriction', 'decide_restriction', 'restrict'],
      ['objection', 'decide_objection', 'end_contested_processing'],
      ['automated_decision', 'review_automated_decision', 'review_automated_decision'],
    ] as const) {
      const c = advance(start({ rights: [right] }), 'answer_person');
      for (const step of [decision, 'confirm_identity', 'match_person'])
        expect(() => addCaseEvent(c, reopen(step, day(12))), `${step} of ${right}`).toThrow(
          /already done or attempted/,
        );
      expect(outcomes(c)[effect]).toBe('done');
    }
  });

  it('holds in random histories of every combination of rights', async () => {
    // The lists are written out here on purpose, so that the test does not repeat the code.
    const EFFECTS =
      /^(stop_|hold_|restrict$|rectify$|review_automated|end_contested|erase$|deliver_|notify_|name_|answer_)/;
    const DECISIONS = /^(match_|confirm_|clarify_|decide_|review_automated)/;
    let seed = 20_261_215;
    const random = (n: number): number => {
      seed = (seed * 1_103_515_245 + 12_345) % 2 ** 31;
      return Math.floor((seed / 2 ** 31) * n);
    };
    const count = { closed: 0, reopened: 0, refused: 0, withdrawn: 0, interim: 0, failed: 0 };
    for (let mask = 1; mask < 2 ** RIGHT_IDS.length; mask++) {
      await breathe();
      const recipientListRequested = random(2) === 1;
      const rights = RIGHT_IDS.filter((_id, bit) => (mask >> bit) & 1);
      let c = start({ rights, recipientListRequested });
      const bad: string[] = [];
      /** Effects in the order in which they happened, attempts included. */
      const happened: string[] = [];
      for (let guard = 0; guard < 120; guard++) {
        const view = viewCase(c, '2026-03-11');
        if (view.openSteps.length === 0) break;
        const settled = view.steps.filter((s) => s.status === 'settled');
        if (guard < 40 && settled.length > 0 && random(3) === 0) {
          const id = settled[random(settled.length)]?.id ?? '';
          try {
            c = addCaseEvent(c, reopen(id, day(11)));
          } catch (error) {
            expect(String(error)).toMatch(/already (done|answered)|Only a decision|took this/);
            count.refused++;
            continue;
          }
          count.reopened++;
          if (!DECISIONS.test(id)) bad.push(`${id} reopened`);
          const after = viewCase(c, '2026-03-11').steps;
          const now = new Map<RightStepId, StepOutcome>(
            after.flatMap((s) => (s.outcome ? [[s.id, s.outcome] as const] : [])),
          );
          const context = {
            tried: new Set(after.filter((s) => s.tried).map((s) => s.id)),
            partly: new Set(after.filter((s) => s.partly).map((s) => s.id)),
            withdrawn: new Set(view.withdrawn),
          };
          for (const s of after) {
            // What the person took back does not wait for anything.
            if (!s.outcome || s.cause === 'request_withdrawn') continue;
            if (s.waitsFor.length > 0) bad.push(`${s.id} settled before what it waits for`);
            if (!allowedOutcomes(s.id, after, now, context).includes(s.outcome))
              bad.push(`${s.id} is ${s.outcome}`);
          }
          for (const s of settled)
            if (s.outcome === 'done' && EFFECTS.test(s.id) && !now.has(s.id))
              bad.push(`${s.id} undone`);
          continue;
        }
        if (guard < 40 && random(25) === 0) {
          const rest = rights.filter((id) => !view.withdrawn.includes(id));
          const right = rest[random(rest.length)];
          if (right && view.openSteps.includes('answer_person')) {
            c = addCaseEvent(c, withdraw([right], day(11)));
            count.withdrawn++;
            const now = viewCase(c, '2026-03-11').steps;
            for (const s of settled)
              if (now.find((n) => n.id === s.id)?.outcome !== s.outcome)
                bad.push(`${s.id} changed by the withdrawal`);
            continue;
          }
        }
        const letter = view.needsRemedies ? { statesRemedies: true } : {};
        if (view.steps.some((s) => s.tried && !s.outcome) && random(3) === 0) {
          try {
            const resultsGiven = rights.filter((id) => view.results[id] !== 'open');
            c = addCaseEvent(c, interim(day(11), { ...letter, resultsGiven }));
            const told = viewCase(c, '2026-03-11');
            for (const id of resultsGiven)
              if (told.rightAnswers[id]?.result !== view.results[id] && !view.interim)
                bad.push(`${id} was told as ${told.rightAnswers[id]?.result}`);
            if (told.answeredOn || !viewCase(c, '2027-01-01').overdue)
              bad.push('interim answer stopped the deadline');
            count.interim++;
            if (!viewCase(c, '2026-03-11').steps.some((s) => s.tried && !s.outcome))
              bad.push('interim answer with nothing pending');
          } catch (error) {
            expect(String(error)).toMatch(/No work waits|Settle first|already sent/);
          }
          continue;
        }
        const open = view.steps.filter((s) => ['ready', 'attempted'].includes(s.status));
        // Work that failed is often left for last: that is when an interim answer makes sense.
        const untried = open.filter((s) => !s.tried);
        const ready = untried.length > 0 && random(3) > 0 ? untried : open;
        const next = ready[random(ready.length)];
        if (!next) break;
        if (guard < 40 && next.allowed.includes('done') && random(12) === 0) {
          c = addCaseEvent(c, attempt(next.id, day(11)));
          happened.push(next.id);
          continue;
        }
        const outcome =
          next.allowed.includes('done') && random(3) > 0
            ? 'done'
            : next.allowed[random(next.allowed.length)];
        const entry = entriesFor(c, next.id, outcome)[0];
        if (!entry) {
          bad.push(`${next.id} cannot be recorded as ${outcome}`);
          break;
        }
        c = entry;
        if (outcome === 'done') happened.push(next.id);
        if (outcome === 'not_carried_out') count.failed++;
      }
      const end = new Map(viewCase(c, '2026-03-11').steps.map((s) => [s.id as string, s.outcome]));
      if (![...end.values()].includes(undefined)) {
        c = addCaseEvent(c, { type: 'closed', at: day(11), by, reason: 'gotowe' });
        count.closed++;
        // Replaying every history would double the time of the test; a sample is enough.
        if (mask % 5 === 0) expect(parseCase(JSON.parse(JSON.stringify(c)))).toEqual(c);
        // Whatever took effect is what the closed case says.
        for (const id of happened)
          if (EFFECTS.test(id) && end.get(id) === 'not_needed')
            bad.push(`${id} happened, closed as ${end.get(id)}`);
        if (end.get('prepare_copy') === 'done' && happened.includes('rectify'))
          if (happened.indexOf('rectify') < happened.lastIndexOf('prepare_copy'))
            bad.push('copy made after the correction');
        const closed = viewCase(c, '2026-03-11');
        for (const right of rights) {
          const done = end.get(RIGHT_WORK[right].at(-1) ?? '') === 'done';
          if (done !== (closed.results[right] === 'carried_out'))
            bad.push(`${right} is shown as ${closed.results[right]}`);
        }
        if (end.get('erase') === 'done' && end.get('prepare_copy') === 'done')
          if (end.get('deliver_access') !== 'done' && !closed.withdrawn.includes('access'))
            bad.push('erased while the copy was owed');
        if (end.get('deliver_access') === 'done' && happened.includes('erase'))
          if (happened.indexOf('erase') < happened.lastIndexOf('deliver_access'))
            bad.push('erased before the copy was delivered');
      }
      if (bad.length > 0) expect.fail(`${rights.join('+')}: ${bad.join('; ')}`);
    }
    expect(count.closed).toBe(2 ** RIGHT_IDS.length - 1); // no history ends in a dead end
    expect(count.reopened).toBeGreaterThan(500);
    expect(count.refused).toBeGreaterThan(1_000);
    expect(Math.min(count.withdrawn, count.interim, count.failed)).toBeGreaterThan(20);
  });
});

describe('work that did not happen', () => {
  const pendingErasure = (over: object = {}) =>
    addCaseEvent(advance(start(over), 'erase'), attempt('erase', day(12)));

  it('closes as "not carried out", after an attempt, with a cause and an answer', () => {
    const ready = advance(start({ rights: ['erasure'] }), 'erase');
    expect(() => addCaseEvent(ready, notCarriedOut('erase', day(12), 'provider_refused'))).toThrow(
      /Record the attempt first/,
    );
    const tried = addCaseEvent(ready, attempt('erase', day(12)));
    const end = (over: object) => () =>
      addCaseEvent(tried, notCarriedOut('erase', day(13), 'provider_refused', false, over));
    expect(end({ evidence: undefined })).toThrow(/proof/);
    expect(end({ reason: 'nie' })).toThrow(/reason in words/);
    expect(end({ cause: undefined })).toThrow(/needs a "cause"/);
    expect(end({ cause: 'inna przyczyna' })).toThrow(/Invalid case entry/);
    expect(end({ partly: undefined })).toThrow(/needs "partly"/);
    expect(end({ cause: 'no_effect', partly: true })).toThrow(/without an attempt/);
    expect(end({ cause: 'delivery_returned' })).toThrow(/does not fit/);
    expect(end({ cause: 'request_withdrawn' })).toThrow(/does not fit/);
    expect(
      end({ closure: { ...CLOSABLE, reportId: '7d1f2f0e-4b6a-4d0c-8e11-5a2b3c4d5e6f' } }),
    ).toThrow(/another run/);
    expect(() =>
      addCaseEvent(tried, settle('erase', day(13), { closure: CLOSABLE, cause: 'no_effect' })),
    ).toThrow(/belong to "not_carried_out"/);

    const ended = advance(end({})(), 'answer_person', day(13));
    expect(outcomesOf(ended)).toMatchObject({ notify_recipients: 'not_needed' });
    expect(() => addCaseEvent(ended, settle('answer_person', day(14)))).toThrow(
      /name the complaint and the court/,
    );
    const closed = addCaseEvent(advance(ended, undefined, day(14)), closeAt(day(15)));
    const view = viewCase(closed, '2026-03-15');
    expect(view).toMatchObject({
      closed: true,
      result: 'not_carried_out',
      results: { erasure: 'not_carried_out' },
    });
    expect(view.completedOn).toBeUndefined();
    expect(view.steps.find((s) => s.id === 'erase')).toMatchObject({
      outcome: 'not_carried_out',
      cause: 'provider_refused',
      partly: false,
    });
    expect(parseCase(JSON.parse(JSON.stringify(closed)))).toEqual(closed);
  });

  it('a part that was erased still goes to the recipients and into the result', () => {
    const c = addCaseEvent(
      pendingErasure({ rights: ['erasure'] }),
      notCarriedOut('erase', day(13), 'provider_refused', true),
    );
    const notify = viewCase(c, '2026-03-13').steps.find((s) => s.id === 'notify_recipients');
    expect(notify?.allowed).toContain('done');
    const closed = addCaseEvent(advance(c, undefined, day(13)), closeAt(day(14)));
    expect(viewCase(closed, '2026-03-14')).toMatchObject({
      result: 'partly_carried_out',
      completedOn: '2026-03-13',
      needsRemedies: true,
    });
  });

  it('keeps the data while a copy that came back is still owed', () => {
    const bounced = addCaseEvent(
      addCaseEvent(advance(start(), 'deliver_access'), attempt('deliver_access', day(12))),
      notCarriedOut('deliver_access', day(13), 'delivery_returned'),
    );
    const ready = advance(bounced, 'erase', day(13));
    const erase = (c: DsarCase) => viewCase(c, '2026-03-13').steps.find((s) => s.id === 'erase');
    expect(erase(ready)?.allowed).toEqual(['not_carried_out']);
    expect(() => addCaseEvent(ready, settle('erase', day(13), { closure: CLOSABLE }))).toThrow(
      /cannot end as "done"/,
    );
    expect(() => addCaseEvent(ready, attempt('erase', day(13)))).toThrow(/not approved/);
    const kept = addCaseEvent(ready, notCarriedOut('erase', day(13), 'delivery_returned'));
    expect(viewCase(advance(kept, undefined, day(14)), '2026-03-14').results).toEqual({
      access: 'not_carried_out',
      erasure: 'not_carried_out',
    });
    // The person no longer wants the copy: now the data may go.
    const freed = addCaseEvent(ready, withdraw(['access'], day(14)));
    expect(erase(freed)?.allowed).toEqual(['done']);
    expect(() =>
      addCaseEvent(freed, settle('erase', day(14), { closure: CLOSABLE })),
    ).not.toThrow();
  });

  it('a file for another company that came back does not hold up the erasure', () => {
    const c = addCaseEvent(
      addCaseEvent(
        advance(start({ rights: ['portability', 'erasure'] }), 'deliver_portable_set'),
        attempt('deliver_portable_set', day(12)),
      ),
      notCarriedOut('deliver_portable_set', day(13), 'delivery_returned'),
    );
    const view = viewCase(advance(c, undefined, day(13)), '2026-03-13');
    expect(view.results).toEqual({ portability: 'not_carried_out', erasure: 'carried_out' });
    expect(view.result).toBe('not_carried_out');
  });

  it('a withdrawal ends what is open, keeps what was done, and is answered', () => {
    const all = addCaseEvent(
      advance(start(), 'decide_access'),
      withdraw(['access', 'erasure'], day(12)),
    );
    const view = viewCase(all, '2026-03-12');
    expect(view.openSteps).toEqual(['answer_person', 'minimise_case_file']);
    expect(view).toMatchObject({ result: 'withdrawn', needsRemedies: false });
    expect(view.steps.find((s) => s.id === 'match_person')?.outcome).toBe('done');
    expect(view.steps.find((s) => s.id === 'erase')).toMatchObject({
      outcome: 'not_carried_out',
      cause: 'request_withdrawn',
      performedAt: day(12),
    });
    expect(all.events).toHaveLength(advance(start(), 'decide_access').events.length + 1);
    expect(() => addCaseEvent(all, closeAt(day(13)))).toThrow(/answer_person/);
    expect(() => addCaseEvent(all, reopen('decide_erasure', day(13)))).toThrow(/took this right/);
    const closed = addCaseEvent(advance(all, undefined, day(13)), closeAt(day(13)));
    expect(parseCase(JSON.parse(JSON.stringify(closed)))).toEqual(closed);

    const part = addCaseEvent(advance(start(), 'decide_erasure'), withdraw(['erasure'], day(12)));
    expect(viewCase(part, '2026-03-12').results).toEqual({
      access: 'carried_out',
      erasure: 'withdrawn',
    });
    const refused =
      (over: object, rights = ['erasure']) =>
      () =>
        addCaseEvent(start(), withdraw(rights, day(12), over));
    expect(refused({}, ['restriction'])).toThrow(/was requested/);
    expect(refused({ evidence: undefined })).toThrow(/message of the person/);
    expect(refused({ withdrawnAt: day(13) })).toThrow(/after it arrived/);
    expect(refused({ withdrawnAt: day(9) })).toThrow(/older than the request/);
    expect(() => addCaseEvent(part, withdraw(['erasure'], day(13)))).toThrow(/already taken back/);
    expect(() => addCaseEvent(advance(start()), withdraw(['access'], day(13)))).toThrow(
      /final answer was already sent/,
    );
  });

  it('a withdrawal does not hide a run that may have erased something', () => {
    const c = addCaseEvent(pendingErasure(), withdraw(['access', 'erasure'], day(13)));
    expect(viewCase(c, '2026-03-13').openSteps).toEqual([
      'erase',
      'notify_recipients',
      'answer_person',
      'minimise_case_file',
    ]);
    const clean = addCaseEvent(c, notCarriedOut('erase', day(13), 'request_withdrawn'));
    expect(viewCase(clean, '2026-03-13').openSteps).not.toContain('notify_recipients');
    const partly = addCaseEvent(c, notCarriedOut('erase', day(13), 'request_withdrawn', true));
    expect(viewCase(partly, '2026-03-13')).toMatchObject({ result: 'partly_carried_out' });
    expect(viewCase(partly, '2026-03-13').openSteps).toContain('notify_recipients');
    // What was corrected is passed on even when the person gives up the rest.
    const rights = ['rectification', 'erasure'];
    const rectified = advance(start({ rights }), 'notify_recipients', day(11), {
      decide_erasure: { outcome: 'refused', reason: 'obowiązek przechowania faktur' },
    });
    const gone = viewCase(addCaseEvent(rectified, withdraw(rights, day(12))), '2026-03-12');
    expect(gone.openSteps).toContain('notify_recipients');
    expect(gone.results).toEqual({ rectification: 'carried_out', erasure: 'withdrawn' });
  });
});

describe('an interim answer while a provider is silent', () => {
  const waiting = () => addCaseEvent(advance(start(), 'erase'), attempt('erase', day(12)));
  const april = '2026-04-09T12:00:00+02:00';
  const june = '2026-06-01T12:00:00+02:00';

  it('never meets the deadline: an unfinished case stays overdue', () => {
    const c = addCaseEvent(waiting(), interim(april));
    expect(viewCase(c, '2026-04-10')).toMatchObject({ overdue: false, awaitsFinalAnswer: true });
    const view = viewCase(c, '2026-04-11');
    expect(view).toMatchObject({ overdue: true, daysLeft: -1, dueDate: '2026-04-10' });
    expect(view.answeredOn).toBeUndefined();
    expect(view.deadline).toEqual(viewCase(waiting(), '2026-04-11').deadline);
    expect(viewCase(c, '2027-03-01').overdue).toBe(true);

    expect(() => addCaseEvent(c, closeAt(june))).toThrow(/open steps: erase/);
    const erased = addCaseEvent(c, settle('erase', june, { closure: CLOSABLE }));
    const closed = addCaseEvent(advance(erased, undefined, june), closeAt(june));
    expect(viewCase(closed, '2026-06-02')).toMatchObject({
      closed: true,
      closedLate: true,
      answeredOn: '2026-06-01',
      completedOn: '2026-06-01',
      awaitsFinalAnswer: false,
      result: 'carried_out',
    });
    expect(parseCase(JSON.parse(JSON.stringify(closed)))).toEqual(closed);
  });

  it('is shown as a question for a lawyer, with a source', () => {
    expect(viewCase(waiting(), '2026-04-11').interim).toBeUndefined();
    const { interim: shown } = viewCase(addCaseEvent(waiting(), interim(april)), '2026-04-11');
    expect(shown).toEqual({
      sentOn: '2026-04-09',
      beforeDueDate: true,
      promised: '2026-05-15',
      promisePassed: false,
      contested: true,
      textPl:
        'Odpowiedź tymczasowa z 2026-04-09. O tym, czy liczy się ona do terminu z art. 12 ust. 3 RODO, rozstrzyga prawnik.',
      sourceUrl: expect.stringContaining('32016R0679') as string,
    });
    const late = addCaseEvent(waiting(), interim('2026-04-13T12:00:00+02:00'));
    expect(viewCase(late, '2026-04-13').interim?.beforeDueDate).toBe(false);
  });

  it('promises a date, and shows when it passed', () => {
    const c = addCaseEvent(waiting(), interim(april));
    expect(viewCase(c, '2026-05-15').interim?.promisePassed).toBe(false);
    expect(viewCase(c, '2026-05-16').interim?.promisePassed).toBe(true);
    const again = addCaseEvent(c, interim('2026-05-14T12:00:00+02:00', { promised: '2026-06-05' }));
    expect(viewCase(again, '2026-05-16').interim).toMatchObject({
      sentOn: '2026-04-09',
      promised: '2026-06-05',
      promisePassed: false,
    });
    const answered = advance(
      addCaseEvent(again, settle('erase', june, { closure: CLOSABLE })),
      undefined,
      june,
    );
    expect(viewCase(answered, '2026-12-01').interim?.promisePassed).toBe(false);
    for (const promised of ['odpowiedź końcowa', '2026-02-30', undefined])
      expect(() => addCaseEvent(waiting(), interim(april, { promised }))).toThrow(/promised/);
    expect(() => addCaseEvent(waiting(), interim(april, { promised: '2026-04-08' }))).toThrow(
      /older than the letter/,
    );
  });

  it('shows each right whose result was given in time', () => {
    const c = addCaseEvent(waiting(), interim(april, { resultsGiven: ['access'] }));
    const told = { result: 'carried_out', answeredOn: '2026-04-09', inTime: true };
    expect(viewCase(c, '2026-05-20')).toMatchObject({ overdue: true });
    expect(viewCase(c, '2026-05-20').rightAnswers).toEqual({ access: told });
    const silent = addCaseEvent(waiting(), interim(april));
    expect(viewCase(silent, '2026-05-20').rightAnswers).toEqual({});
    const erased = addCaseEvent(c, settle('erase', june, { closure: CLOSABLE }));
    expect(viewCase(advance(erased, undefined, june), '2026-06-02').rightAnswers).toEqual({
      access: told,
      erasure: { result: 'carried_out', answeredOn: '2026-06-01', inTime: false },
    });
    expect(() =>
      addCaseEvent(waiting(), interim(april, { resultsGiven: ['access', 'erasure'] })),
    ).toThrow(/"erasure" has no result yet/);
    expect(() =>
      addCaseEvent(waiting(), interim(april, { resultsGiven: ['restriction'] })),
    ).toThrow(/"restriction" has no result yet/);
  });

  it('is accepted only when everything else is settled', () => {
    expect(() => addCaseEvent(start(), interim(day(11)))).toThrow(/No work waits/);
    expect(() => addCaseEvent(advance(start(), 'erase'), interim(day(12)))).toThrow(
      /No work waits/,
    );
    const rights = ['restriction', 'erasure'];
    const all = advance(start({ rights }), 'erase');
    const events = all.events.filter(
      (e) => !('step' in e && ['decide_restriction', 'restrict'].includes(e.step)),
    );
    const lazy = addCaseEvent({ ...all, events }, attempt('erase', day(12)));
    expect(() => addCaseEvent(lazy, interim(day(12)))).toThrow(/Settle first.*decide_restriction/);
    expect(() => addCaseEvent(waiting(), interim(day(13), { evidence: undefined }))).toThrow(
      /letter/,
    );
    expect(() => addCaseEvent(waiting(), interim(day(13), { sentAt: day(11) }))).toThrow(
      /older than the steps/,
    );
    expect(() => addCaseEvent(waiting(), interim(day(13), { waitingFor: undefined }))).toThrow(
      /waitingFor/,
    );
    const refused = addCaseEvent(
      advance(start(), 'erase', day(11), {
        decide_access: { outcome: 'refused', reason: 'wniosek ewidentnie nadmierny' },
      }),
      attempt('erase', day(12)),
    );
    expect(() => addCaseEvent(refused, interim(day(13)))).toThrow(/complaint and the court/);
    expect(() => addCaseEvent(refused, interim(day(13), { statesRemedies: true }))).not.toThrow();
  });
});

describe('the day of an action and the day of its entry', () => {
  it('lets a backlog be entered later and shows it', () => {
    const entry = '2026-04-13T12:00:00+02:00';
    const done = { performedAt: day(12) };
    const c = advance(start({ rights: ['objection_marketing'] }), undefined, entry, {
      match_person: done,
      stop_direct_marketing: done,
      answer_person: { sentAt: day(13) },
    });
    const view = viewCase(c, '2026-04-13');
    expect(view).toMatchObject({
      overdue: false,
      answeredOn: '2026-03-13',
      completedOn: '2026-03-12',
    });
    expect(view.recordedLater).toEqual(['match_person', 'stop_direct_marketing', 'answer_person']);
    expect(view.steps[0]).toMatchObject({ performedAt: day(12), recordedAt: entry });
    // Without the day of the action the entry counts, so the same letter is refused.
    expect(() =>
      advance(start({ rights: ['objection_marketing'] }), undefined, entry, {
        answer_person: { sentAt: day(13) },
      }),
    ).toThrow(/older than the steps/);
  });

  it('lies between the request and the entry, in the order of the work', () => {
    const c = advance(start(), 'erase', day(14));
    const at =
      (performedAt: string, step = 'erase') =>
      () =>
        addCaseEvent(c, settle(step, day(15), { closure: CLOSABLE, performedAt }));
    expect(at(day(16))).toThrow(/later than the entry/);
    expect(at(day(9))).toThrow(/older than the request/);
    expect(at(day(13))).toThrow(/cannot have been done before/);
    expect(at(day(14))).not.toThrow();
    expect(at('2026-02-30T10:00:00+01:00')).toThrow(/performedAt/);
    const tried = addCaseEvent(c, attempt('erase', day(15)));
    expect(() =>
      addCaseEvent(tried, settle('erase', day(16), { closure: CLOSABLE, performedAt: day(14) })),
    ).toThrow(/last attempt/);
    expect(() =>
      addCaseEvent(
        advance(start(), 'answer_person'),
        settle('answer_person', day(15), { performedAt: day(14) }),
      ),
    ).toThrow(/sentAt/);
  });
});

describe('there is always a next step', () => {
  /** Work that depends on somebody else. The rest is in the hands of the company. */
  const WORK = new Set<RightStepId>([
    'stop_direct_marketing',
    'stop_consent_processing',
    'hold_contested_processing',
    'prepare_copy',
    'deliver_access',
    'prepare_portable_set',
    'deliver_portable_set',
    'restrict',
    'rectify',
    'end_contested_processing',
    'erase',
  ]);
  const OUTCOMES: (StepOutcome | undefined | 'partly')[] = [
    undefined,
    'done',
    'refused',
    'not_needed',
    'not_carried_out',
    'partly',
  ];

  it('for every step, whatever the steps before it ended with, in all 511 combinations', async () => {
    // A step depends only on the steps that `allowedOutcomes` reads. Their outcomes are combined
    // freely, which covers every reachable state and many that cannot be reached.
    const READS: Partial<Record<RightStepId, RightStepId[]>> = {
      record_recipients: [
        'confirm_identity',
        'decide_restriction',
        'decide_rectification',
        'decide_erasure',
      ],
      review_data_of_others: ['prepare_copy', 'prepare_portable_set'],
      deliver_access: ['decide_access', 'prepare_copy'],
      deliver_portable_set: ['decide_portability', 'prepare_portable_set'],
      prepare_copy: ['decide_access'],
      prepare_portable_set: ['decide_portability'],
      restrict: ['decide_restriction'],
      rectify: ['decide_rectification'],
      end_contested_processing: ['decide_objection'],
      erase: ['decide_erasure', 'decide_access', 'deliver_access'],
      notify_recipients: ['restrict', 'rectify', 'erase'],
      name_recipients: ['restrict', 'rectify', 'erase'],
    };
    const seen = new Map<string, boolean>();
    let states = 0;
    for (let mask = 1; mask < 2 ** RIGHT_IDS.length; mask++) {
      await breathe();
      const rights = RIGHT_IDS.filter((_id, bit) => (mask >> bit) & 1);
      const plan = orderRequestedRights(rights, { recipientListRequested: true }).steps;
      for (const step of plan) {
        const reads = (READS[step.id] ?? ['match_person', 'confirm_identity']).filter((id) =>
          plan.some((s) => s.id === id),
        );
        for (const gone of [[], step.rights, ['access'] as RightId[]])
          for (const tried of [false, true])
            for (let n = 0; n < OUTCOMES.length ** reads.length; n++) {
              const settled = new Map<RightStepId, StepOutcome>();
              const partly = new Set<RightStepId>();
              reads.forEach((id, i) => {
                const o = OUTCOMES[Math.floor(n / OUTCOMES.length ** i) % OUTCOMES.length];
                if (o === 'partly') partly.add(id);
                if (o) settled.set(id, o === 'partly' ? 'not_carried_out' : o);
              });
              const context = {
                tried: new Set(tried ? [step.id] : []),
                partly,
                withdrawn: new Set<RightId>(gone),
              };
              const key = [step.id, step.rights.length, reads, gone, tried, n].join('|');
              states++;
              if (seen.has(key)) continue;
              seen.set(key, true);
              if (endsByWithdrawal(step, settled, context)) continue;
              const allowed = allowedOutcomes(step.id, plan, settled, context);
              const alone = allowed.some((o) => o !== 'done') || !WORK.has(step.id);
              // Untried work can be tried, and then it may end as not carried out.
              const exit = allowed.length > 0 && (alone || !tried);
              if (!exit) expect.fail(`${rights.join('+')}: ${key} -> ${allowed.join(',')}`);
            }
      }
    }
    expect(states).toBeGreaterThan(1_000_000);
  }, 120_000);

  it('through the case itself, in every order of work for rights that meet', async () => {
    const keyOf = (c: DsarCase): string => {
      const v = viewCase(c, '2026-03-11');
      const steps = v.steps.map((s) =>
        [s.outcome, s.partly, s.cause === 'request_withdrawn', s.tried].join(','),
      );
      return [steps.join(';'), v.withdrawn.join(), String(v.answeredOn)].join('#');
    };
    // Each right alone, and the pairs whose steps depend on each other.
    const groups: RightId[][] = [
      ...RIGHT_IDS.map((id) => [id]),
      ['access', 'rectification'],
      ['access', 'erasure'],
      ['portability', 'erasure'],
      ['restriction', 'erasure'],
      ['rectification', 'erasure'],
      ['objection', 'erasure'],
      ['automated_decision', 'erasure'],
    ];
    let states = 0;
    for (const rights of groups) {
      const name = rights.join('+');
      const first = start({ rights });
      const seen = new Set([keyOf(first)]);
      const queue = [first];
      for (let c = queue.pop(); c; c = queue.pop()) {
        states++;
        if (states % 200 === 0) await breathe();
        const view = viewCase(c, '2026-03-11');
        if (view.openSteps.length === 0) {
          const closed = viewCase(addCaseEvent(c, closeAt(day(11))), '2026-03-11');
          expect(closed.closed).toBe(true);
          const success = rights.every(
            (id) => closed.steps.find((s) => s.id === RIGHT_WORK[id].at(-1))?.outcome === 'done',
          );
          if (success !== (closed.result === 'carried_out')) expect.fail(`${name}: ${keyOf(c)}`);
          continue;
        }
        const ready = view.steps.filter((s) => s.status === 'ready' || s.status === 'attempted');
        const next: DsarCase[] = [];
        let exits = 0;
        for (const s of ready) {
          for (const outcome of s.allowed) {
            const found = entriesFor(c, s.id, outcome);
            if (found.length === 0) expect.fail(`${name}: ${s.id} ${outcome} is offered in vain`);
            next.push(...found);
            if (outcome !== 'done' || !WORK.has(s.id)) exits++;
          }
          if (WORK.has(s.id) && !s.tried && s.allowed.includes('done')) {
            next.push(addCaseEvent(c, attempt(s.id, day(11))));
            exits++;
          }
        }
        if (exits === 0) expect.fail(`${name}: no way on from ${keyOf(c)}`);
        for (const n of next) {
          const key = keyOf(n);
          if (seen.has(key)) continue;
          seen.add(key);
          queue.push(n);
        }
      }
    }
    expect(states).toBeGreaterThan(3_000);
  }, 120_000);
});

describe('deadline of a case', () => {
  const question: DsarEventInput = {
    type: 'identity_question',
    at: day(12),
    askedAt: day(12),
    by,
    reason: 'uzasadnione wątpliwości',
    doubt: 'wniosek z innego adresu niż konto',
    requested: 'zalogowanie na konto',
    whyNotLess: 'numer zamówienia znają też inni domownicy',
  };

  it('a question about identity does not move it', () => {
    const before = viewCase(start(), '2026-03-12').deadline;
    expect(before.deadline).toBe('2026-04-10');
    const view = viewCase(addCaseEvent(start(), question), '2026-03-12');
    expect(view.deadline).toEqual(before);
    expect(view.suspended).toBeUndefined();
  });

  it('a recorded suspension is shown beside the deadline, never instead of it', () => {
    const c = addCaseEvent(addCaseEvent(start(), question), {
      type: 'suspension_decided',
      at: day(20),
      by: 'administrator',
      reason: 'wytyczne EROD 01/2022, pkt 157',
      askedAt: day(12),
      answeredAt: day(19),
    });
    const view = viewCase(c, '2026-04-11');
    expect(view.deadline.deadline).toBe('2026-04-10');
    expect(view.suspended).toEqual({ date: '2026-04-17', days: 7, contested: true });
    expect(view.overdue).toBe(true); // the person must see it, whatever was decided
    const extended = addCaseEvent(c, {
      type: 'extended',
      at: day(21),
      by: 'administrator',
      reason: 'złożony wniosek, cztery systemy',
      evidence: 'pismo DSR-2026-014/2',
      personToldAt: day(21),
      promisedUntil: '2026-04-20',
    });
    // Seven days after the date given to the person, not after the longest one.
    expect(viewCase(extended, '2026-04-11').suspended).toMatchObject({
      date: '2026-04-27',
      days: 7,
    });
  });

  it('a suspension without its question, or twice, is refused', () => {
    const decide = {
      type: 'suspension_decided',
      at: day(20),
      by,
      reason: 'x',
      askedAt: day(12),
      answeredAt: day(19),
    } as const;
    expect(() => addCaseEvent(start(), decide)).toThrow(/Record the question first/);
    const once = addCaseEvent(addCaseEvent(start(), question), decide);
    expect(() => addCaseEvent(once, { ...decide, at: day(21) })).toThrow(/already has a decision/);
  });

  it('extends once, with reasons, and only if the person was told in time', () => {
    const extend = (personToldAt: string, over: object = {}): DsarEventInput => ({
      type: 'extended',
      at: personToldAt,
      personToldAt,
      promisedUntil: '2026-05-15',
      by: 'administrator',
      reason: 'złożony wniosek, cztery systemy',
      evidence: 'pismo DSR-2026-014/2',
      ...over,
    });
    const c = addCaseEvent(start(), extend('2026-04-10T23:59:00+02:00'));
    expect(viewCase(c, '2026-04-11')).toMatchObject({
      extended: true,
      overdue: false,
      deadline: { months: 3, safeDate: '2026-06-10' },
      promisedUntil: '2026-05-15',
      dueDate: '2026-05-15',
      daysLeft: 34,
    });
    // The person was given a date; missing it is late even though the law would allow more.
    expect(viewCase(c, '2026-05-16')).toMatchObject({ overdue: true, daysLeft: -1 });
    expect(() => addCaseEvent(c, extend('2026-04-11T10:00:00+02:00'))).toThrow(/only once/);
    expect(() => addCaseEvent(start(), extend('2026-04-11T00:01:00+02:00'))).toThrow(
      /first deadline/,
    );
    const refused = (over: object) => () => addCaseEvent(start(), extend(day(12), over));
    expect(refused({ reason: '' })).toThrow(/reason/);
    expect(refused({ reason: 'x' })).toThrow(/reason in words/);
    expect(refused({ evidence: undefined })).toThrow(/reference to the notice/);
    expect(refused({ promisedUntil: undefined })).toThrow(/promisedUntil/);
    expect(refused({ promisedUntil: '2026-05-32' })).toThrow(/YYYY-MM-DD/);
    expect(refused({ promisedUntil: '2026-06-11' })).toThrow(/later than the law allows/);
    expect(refused({ promisedUntil: '2026-04-10' })).toThrow(/no extension is needed/);
    expect(refused({ promisedUntil: '2026-06-10' })).not.toThrow();
  });

  it('counts overlapping suspensions once, and the same moment as one question', () => {
    const ask = (askedAt: string, at = askedAt): DsarEventInput => ({ ...question, at, askedAt });
    const decide = (askedAt: string, answeredAt: string): DsarEventInput => ({
      type: 'suspension_decided',
      at: day(25),
      by,
      reason: 'uzasadnione wątpliwości',
      askedAt,
      answeredAt,
    });
    const days = (...events: DsarEventInput[]) =>
      viewCase(events.reduce(addCaseEvent, start()), '2026-03-25').suspended?.days;
    const two = [ask(day(12)), ask(day(13))];
    expect(days(...two, decide(day(12), day(19)), decide(day(13), day(19)))).toBe(7);
    expect(days(...two, decide(day(13), day(15)), decide(day(12), day(19)))).toBe(7);
    expect(days(...two, decide(day(12), day(15)), decide(day(13), day(19)))).toBe(7);
    const apart = [ask(day(12)), ask(day(16))];
    expect(days(...apart, decide(day(16), day(19)), decide(day(12), day(14)))).toBe(5);
    const utc = '2026-03-12T11:00:00Z'; // day(12) in another notation
    expect(() =>
      days(ask(day(12)), ask(utc), decide(day(12), day(19)), decide(utc, day(19))),
    ).toThrow(/already has a decision/);
    expect(days(ask(day(12)), decide(utc, day(19)))).toBe(7);
  });

  it('refuses a question after the deadline, after the check, or before it was asked', () => {
    const ask = (askedAt: string, at = askedAt): DsarEventInput => ({ ...question, at, askedAt });
    expect(() => addCaseEvent(start(), ask('2026-04-11T00:30:00+02:00'))).toThrow(/too late/);
    expect(() => addCaseEvent(start(), ask('2026-04-10T23:30:00+02:00'))).not.toThrow();
    expect(() => addCaseEvent(start(), ask(day(14), day(12)))).toThrow(/after it was asked/);
    expect(() => addCaseEvent(advance(start()), ask(day(12)))).toThrow(/already settled/);
  });

  it('recommends a working day before a deadline that a holiday moved', () => {
    // 31 January 2026 -> 28 February (Saturday) -> Monday 2 March
    const c = start({ receivedAt: '2026-01-31T12:00:00+01:00' });
    expect(viewCase(c, '2026-03-10').deadline).toMatchObject({
      recommendedDate: '2026-02-27',
      safeDate: '2026-02-28',
      deadline: '2026-03-02',
    });
  });
});

describe('the case file', () => {
  it('is replayed on reading, so an edit cannot skip a rule', () => {
    const closed = addCaseEvent(advance(start()), {
      type: 'closed',
      at: day(20),
      by,
      reason: 'gotowe',
    });
    const json = JSON.parse(JSON.stringify(closed)) as { events: object[] };
    expect(parseCase(json)).toEqual(closed);
    const without = (i: number) => ({ ...json, events: json.events.filter((_, k) => k !== i) });
    expect(() => parseCase(without(3))).toThrow();
    expect(() => parseCase(without(0))).toThrow(/receipt/);
    expect(() => parseCase({ ...json, extra: 1 })).toThrow(/Invalid case file/);
    for (const timeZone of ['Pacific/Kiritimati', 'Europe/Berlin', 'Nope/X'])
      expect(() => parseCase({ ...json, timeZone })).toThrow(/timeZone/);
    const swapped = { ...json, events: [json.events[0], json.events[4], json.events[1]] };
    expect(() => parseCase(swapped)).toThrow();
  });

  it('refuses personal data where a reference belongs', () => {
    for (const reason of [
      'jan.kowalski@example.test',
      'PESEL 44051401359',
      'konto 12 3456 7890 1234',
      'PESEL 440514\u00a001359',
      'PESEL 44/05/14/01359',
      'PESEL 4405-14-01359',
      'tel. 601\u00a0234\u00a0567',
      'tel. 601\u202f234\u202f567',
      'tel. 601.234.567',
      'tel. 601  234  567',
      'tel. 601–234–567',
      'tel. 601\u200b234\u200b567',
      'tel. (22) 123-45-67',
      'zamówienie 601 234 567',
      'zamówienie 44051401359',
      'kopia sha256 44051401359',
      'kopia sha256: 601234567',
      'kopia sha256 1234567890123456',
      'TEL-2026-601234-567',
      '2026-03-10 601234567',
      'jan.kowalski(at)example.test',
      'jan.kowalski@localhost',
    ])
      expect(() => start({ reason }), reason).toThrow(/e-mail address or a long number/);
    for (const reason of [
      'sprawa DSR-2026-014, zamówienie 10234',
      'rozmowa 2026-03-10 10:30, zamówienie 10234',
      'DSR-2026-00014',
      'faktura FV/2026/03/000123',
      'zamówienie 100234567',
      'zamówienie nr 100234567, kopia wysłana',
      `raport ${REPORT}`,
      'raport 12345678-1234-4234-8234-123456789012',
      'kopia sha256 12345678',
      'kopia sha256 0123456789abcdef',
      `kopia sha256 ${'1234567890'.repeat(6)}1234`,
      '10.03.2026 10:30',
      'okres 2026-03-10 - 2026-03-12',
      'Dz.U. 2025 poz. 296, art. 12 ust. 3',
      '@zespół: sprawa',
    ])
      expect(() => start({ reason }), reason).not.toThrow();
    expect(() =>
      openCase('a@b.pl', { at: day(10), receivedAt: day(10), by, reason: 'x', rights: ['access'] }),
    ).toThrow(/Invalid case number/);
  });

  it('does not change the case it was given', () => {
    const c = start();
    const copy = structuredClone(c);
    advance(c);
    expect(c).toEqual(copy);
  });

  it('refuses entries out of order and steps that were not requested', () => {
    const c = advance(start(), 'erase', day(15));
    expect(() => addCaseEvent(c, settle('erase', day(14), { closure: CLOSABLE }))).toThrow(
      /order of time/,
    );
    expect(() => addCaseEvent(start(), settle('restrict', day(11)))).toThrow(/does not belong/);
    expect(() => start({ receivedAt: day(11) })).toThrow(/before it was received/);
  });
});

describe('looksPersonal: addresses in linear time', () => {
  it('still sees an address, with or without "@"', () => {
    expect(looksPersonal('write to anna.k+tag@example.com')).toBe(true);
    expect(looksPersonal('anna (at) example')).toBe(true);
    expect(looksPersonal('a+b+c is not an address')).toBe(false);
  });

  it.each([
    ['plus signs', `${'+'.repeat(80_000)}!`],
    ['dots', `${'.'.repeat(80_000)}!`],
    ['letters, then spaces', `a${' '.repeat(80_000)}x`],
  ])('does not slow down on %s', (_, text) => {
    const started = performance.now();
    expect(looksPersonal(text)).toBe(false);
    expect(performance.now() - started).toBeLessThan(500);
  });
});

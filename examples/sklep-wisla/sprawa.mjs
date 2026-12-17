// The data-subject case of the demo. Uses the case model of @stonekeep/core as it is: it refuses a
// wrong order of steps, so the story cannot show an erasure that was never decided.
import { addCaseEvent, dateInZone, openCase, viewCase } from '../../packages/core/dist/index.js';

const DAY_MS = 24 * 60 * 60 * 1000;
const MINUTE_MS = 60 * 1000;

/**
 * @param {{ id: string, request: { decision: string, canConfirm: boolean } }} run the deletion report
 * @param {Date} now
 */
export function otworzSprawe(run, now) {
  const start = now.getTime() - DAY_MS;
  let minute = 0;
  const at = () => new Date(start + minute++ * MINUTE_MS).toISOString();
  const entry = { by: 'osoba prowadząca sprawę', reason: 'symulacja: zgodnie z planem' };

  let sprawa = openCase('WISLA-DEMO-1', {
    ...entry,
    receivedAt: new Date(start - MINUTE_MS).toISOString(),
    at: at(),
    rights: ['erasure'],
  });
  const today = dateInZone(now.toISOString());
  // Decisions before the erasure: identity, grounds, what has to stay.
  for (;;) {
    const step = viewCase(sprawa, today).steps.find((s) => s.status === 'ready');
    if (!step || step.id === 'erase') break;
    sprawa = addCaseEvent(sprawa, {
      type: 'step_settled',
      ...entry,
      at: at(),
      step: step.id,
      outcome: 'done',
      evidence: `symulacja: notatka ${step.id}`,
    });
  }
  // The run is recorded as an attempt: the manual step in Przelewy24 keeps the request open.
  return addCaseEvent(sprawa, {
    type: 'step_attempted',
    ...entry,
    at: now.toISOString(),
    step: 'erase',
    evidence: 'symulacja: raport z wykonania',
    closure: {
      reportId: run.id,
      decision: run.request.decision,
      canConfirm: run.request.canConfirm,
    },
  });
}

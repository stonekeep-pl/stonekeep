/** The heading of a system in the output of `stonekeep delete` may not say more than the run knows. */
import type { DeletionReport } from '@stonekeep/connectors';
import { expect, it } from 'vitest';
import { printDeletionReport } from '../src/engine-commands.js';
import type { Io } from '../src/index.js';

function printed(coverage: object[]): string {
  let out = '';
  const io: Io = { stdout: (t) => (out += t), stderr: () => undefined, cwd: '.', env: {} };
  const report = {
    id: 'x',
    operation: 'delete',
    mode: 'delete',
    dryRun: false,
    status: 'partial',
    durationMs: 1,
    planned: ['getresponse'],
    hints: [],
    connectors: [
      {
        connector: 'getresponse',
        type: 'getresponse',
        status: 'succeeded',
        durationMs: 1,
        coverage,
      },
    ],
    request: { version: 1, decision: 'open', canConfirm: false, resources: [], nextActions: [] },
  } as unknown as DeletionReport;
  printDeletionReport(report, io);
  return out;
}

it('a record that can still be read at the service is not "gotowe"', () => {
  const left = printed([
    {
      resource: 'contact',
      state: 'unknown',
      reason: 'not_measured',
      cause: 'still_there',
      count: 1,
    },
  ]);
  expect(left).toContain('[getresponse] NIE USUNIĘTO, wpis nadal jest u dostawcy');
  expect(left).not.toContain('gotowe');
  const done = printed([
    { resource: 'contact', state: 'executed', reason: 'acknowledged_by_system', count: 1 },
  ]);
  expect(done).toContain('[getresponse] gotowe');
});

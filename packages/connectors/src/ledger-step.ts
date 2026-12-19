import { StonekeepError } from '@stonekeep/core';
import type { ConsentLedger } from '@stonekeep/core/consent';
import { coverageOfFound, type ResourceCoverage } from './coverage.js';
import { open } from './plugins/shared.js';
import type { SaasOutcome } from './types.js';

/** A step that runs after the database erasure succeeded (e.g. proof-of-erasure logging). */
export interface PostErasureStep {
  readonly name: string;
  readonly type: string;
  /** `earlier`: when an earlier run, proved by its code, erased the person without this record. */
  run(subject: string, options: { dryRun: boolean; earlier?: Date }): Promise<SaasOutcome>;
  /** Keyed code that ties this subject to one run on one database. */
  finishCode?: (subject: string, context: string) => string;
}

/**
 * Entries are found by the exact HMAC of the subject id, so 0 is a real answer about this key.
 * `similar`: entries under a key that differs only in its spelling. Whose they are is not decided here.
 */
function ledgerCoverage(entries: number, similar: number, dryRun: boolean): ResourceCoverage[] {
  return [
    coverageOfFound('consent_entry', entries, dryRun),
    ...(similar > 0 ? [open('consent_entry_similar_key', 'similar_key', similar)] : []),
    { resource: 'subject_hmac', state: 'retained', reason: 'kept_by_rule', count: 1 },
  ];
}

/**
 * Erasure hook for the consent ledger: records an `erased` event and redacts
 * the subject's earlier consent entries, so the ledger keeps only the hashed
 * id and the proof that erasure happened.
 */
export function consentLedgerStep(ledger: ConsentLedger): PostErasureStep {
  return {
    name: 'consent-ledger',
    type: 'ledger',
    finishCode: (subject, context) => ledger.finishCode(subject, context),
    run(subject, { dryRun, earlier }) {
      if (earlier && ledger.hasEntriesAfter(subject, earlier)) {
        return Promise.reject(
          new StonekeepError(
            'SAFETY',
            'The consent ledger has newer entries for this subject key, so it is in use again',
          ),
        );
      }
      const similar = ledger.similarEntryCount(subject);
      if (dryRun) {
        const entries = ledger.liveEntryCount(subject);
        return Promise.resolve({
          status: 'succeeded',
          steps: [
            { action: 'record', resource: 'erasure_event', count: 1 },
            { action: 'redact', resource: 'consent_entry', count: entries },
          ],
          retained: [
            {
              resource: 'subject_hmac',
              count: 1,
              reason: 'Hashed id and erasure event are kept as proof of erasure',
            },
          ],
          coverage: ledgerCoverage(entries, similar, dryRun),
        });
      }
      const r = ledger.recordErasure(
        subject,
        earlier ? { source: 'stonekeep-delete-recorded-later' } : {},
      );
      return Promise.resolve({
        status: 'succeeded',
        steps: [
          { action: 'record', resource: 'erasure_event', count: r.alreadyErased ? 0 : 1 },
          { action: 'redact', resource: 'consent_entry', count: r.redacted },
        ],
        retained: [
          {
            resource: 'subject_hmac',
            count: 1,
            reason: 'Hashed id and erasure event are kept as proof of erasure',
          },
        ],
        coverage: ledgerCoverage(r.redacted, similar, dryRun),
        ...(r.alreadyErased ? { note: 'usunięcie jest już zapisane' } : {}),
      });
    },
  };
}

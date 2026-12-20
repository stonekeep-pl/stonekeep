/**
 * The person's data at the providers, for her copy (Art. 15 and 20). Reads only. Each connector looks
 * her up with the same identifiers as a deletion would. When records may belong to somebody else,
 * none of them gets into the copy.
 */
import { describeError, identityFromRow, type DatabaseConnector } from './orchestrator.js';
import type { ConnectorError } from './orchestrator.js';
import type { ProviderCopy, SaasConnector, SubjectIdentity } from './types.js';

export interface ProviderCopyResult extends ProviderCopy {
  connector: string;
  type: string;
  state:
    | 'copied'
    | 'nothing_found'
    /** Several records fit: a person has to name hers (`--saas-identity-env`). */
    | 'several_records'
    /** Another person in the database has the same identifier. The provider was not asked. */
    | 'shared_identifier'
    | 'missing_identifier'
    /** The connector cannot copy: a person gets the data from the panel of the provider. */
    | 'by_hand'
    | 'failed';
  error?: ConnectorError;
}

/** Nothing of hers may be left at this service: it was read in full, and the connector names no gap. */
export const isWholeCopy = (r: ProviderCopyResult): boolean =>
  (r.state === 'copied' || r.state === 'nothing_found') && r.missingPl.length === 0;

export async function copyFromProviders(o: {
  database: Pick<DatabaseConnector, 'lookupSubject' | 'sharedWithOthers'>;
  saas: readonly SaasConnector[];
  subject: string;
  identityOverrides?: Readonly<Record<string, SubjectIdentity>>;
}): Promise<ProviderCopyResult[]> {
  const columns = [...new Set(o.saas.flatMap((c) => Object.values(c.identityColumns)))];
  const row = columns.length > 0 ? await o.database.lookupSubject(o.subject, columns) : null;
  return Promise.all(
    o.saas.map(async (c): Promise<ProviderCopyResult> => {
      const none = { connector: c.name, type: c.type, records: [], undecided: 0, missingPl: [] };
      if (!c.export) return { ...none, state: 'by_hand' };
      const identity = { ...identityFromRow(c, row), ...o.identityOverrides?.[c.name] };
      if (Object.keys(identity).length === 0) return { ...none, state: 'missing_identifier' };
      try {
        const used = Object.entries(c.identityColumns).flatMap(([field, column]) => {
          const value = identity[field];
          return value === undefined ? [] : [{ column, value }];
        });
        const shared = await o.database.sharedWithOthers?.(o.subject, used);
        if (shared !== undefined && shared.length > 0)
          return { ...none, state: 'shared_identifier' };
        const copy = await c.export(identity);
        const state =
          copy.undecided > 0
            ? 'several_records'
            : copy.records.length > 0
              ? 'copied'
              : 'nothing_found';
        return { ...none, ...copy, state };
      } catch (error) {
        return { ...none, state: 'failed', error: describeError(error) };
      }
    }),
  );
}

/**
 * A run of the program's own connector on a real test account, as the contract check records it
 * (`contract-check.ts`, the part asked for with `..._CONNECTOR=yes`). `verified` in a capability
 * declaration answers "against what was the implementation run", so it may rise for an operation
 * only when such a run saw the connector do it on a record that was there. That follows from the
 * result file of the run: `scripts/record-connector-run.mjs` writes `capabilities/connector-runs.ts`
 * from it, and nobody edits a `verified` by hand.
 */
import type { OperationSupport, PluginCapabilities } from './capabilities.js';

export interface ConnectorRun {
  /** The day of the run, YYYY-MM-DD. */
  on: string;
  /** The host that was called. */
  host: string;
  /** `resource.operation`: done by the connector on a record that was there, and read back by the check. */
  record: string[];
  /** `resource.operation`: run where there was no record, and the connector said that there was none. */
  nothing: string[];
}

/** The name by which an account says that it exists for tests. */
export const TEST_LABEL = /(^|[-.])(dev|test|staging|sandbox|stonekeep-contract)([-.]|$)/;

interface Place {
  /** What a run there is, in the words of `verified`. A trial account lives on the provider's production API. */
  level: Extract<OperationSupport['verified'], 'sandbox' | 'production'>;
  /** Where, as the end of "sam program działał …". */
  wherePl: string;
  /** What no run there shows. No semicolon. */
  limitPl: string;
  isTestHost(host: string): boolean;
}

const PLACES: Readonly<Record<string, Place>> = {
  fakturownia: {
    level: 'production',
    wherePl: 'na koncie próbnym Fakturowni',
    limitPl: 'faktury tylko proforma, bez zwykłej faktury VAT, bez KSeF i bez wysyłki e-mailem',
    isTestHost: (host) => {
      const name = /^([a-z0-9-]+)\.fakturownia\.pl$/.exec(host)?.[1];
      return name !== undefined && TEST_LABEL.test(name);
    },
  },
  payu: {
    level: 'sandbox',
    wherePl: 'w sandboksie PayU',
    limitPl: 'bez zapisanej karty, więc bez usunięcia tokenu',
    isTestHost: (host) => host === 'secure.snd.payu.com',
  },
  baselinker: {
    level: 'production',
    wherePl: 'na koncie testowym BaseLinkera',
    limitPl: 'bez żadnego zamówienia tej osoby',
    isTestHost: (host) => host === 'api.baselinker.com',
  },
};

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);
const rowsOf = (v: unknown): Record<string, unknown>[] =>
  Array.isArray(v) ? v.filter(isObject) : [];

/**
 * What a result file of the contract check proves about the connector. Throws, with the reason, for
 * anything but a clean run on a test account: a difference, a record left behind, a stand-in.
 */
export function connectorRunFrom(result: unknown): { provider: string; run: ConnectorRun } {
  const refuse = (why: string): never => {
    throw new Error(`not a result that can be recorded: ${why}`);
  };
  if (!isObject(result) || result.version !== 1)
    return refuse('not a result of the contract check');
  const { provider, date, host } = result;
  const place = typeof provider === 'string' ? PLACES[provider] : undefined;
  if (typeof provider !== 'string' || place === undefined)
    return refuse('no connector of this provider runs in the contract check');
  if (result.checked !== true) return refuse('nothing was checked');
  if (typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return refuse('no day');
  if (typeof host !== 'string' || !place.isTestHost(host))
    return refuse('the host is not a test account of the provider');
  if (result.cleanedUp === false || (Array.isArray(result.leftPl) && result.leftPl.length > 0))
    return refuse('a record of the run may have stayed at the provider');
  if (rowsOf(result.assumptions).some((a) => a.result === 'differs'))
    return refuse('an assumption differs');
  if (!Array.isArray(result.connector)) return refuse('the part with the connector was not run');
  const operations = rowsOf(result.connector);
  if (operations.some((o) => o.result === 'differs'))
    return refuse('the connector did something else than expected');
  const names = (on: string): string[] =>
    operations
      .filter((o) => o.result === 'seen' && o.on === on)
      .map((o) => `${String(o.resource)}.${String(o.operation)}`)
      .sort();
  const run = { on: date, host, record: names('record'), nothing: names('nothing') };
  if (run.record.length + run.nothing.length === 0)
    return refuse('the connector was seen to do nothing');
  return { provider, run };
}

/** How much a run covered, for the sentence about how a connection was checked. */
function scopePl(run: ConnectorRun, place: Place): string {
  const counts = [
    ...(run.record.length > 0
      ? [`operacji wykonanych na wymyślonych wpisach: ${run.record.length}`]
      : []),
    ...(run.nothing.length > 0 ? [`operacji bez wpisu do znalezienia: ${run.nothing.length}`] : []),
  ];
  return `${counts.join(', ')}, ${place.limitPl}`;
}

/**
 * The declaration with what a recorded run showed: `verified` rises for the operations done on a
 * record, and for no other. Without a run the declaration is returned as it is.
 */
export function withConnectorRun(
  declared: PluginCapabilities,
  provider: string,
  run: ConnectorRun | undefined,
): PluginCapabilities {
  if (run === undefined) return declared;
  const place = PLACES[provider];
  if (place === undefined || !place.isTestHost(run.host))
    throw new Error(`${provider}: the recorded run is not from a test account`);
  const known = new Set<string>();
  const resources = declared.resources.map((r) => ({
    ...r,
    operations: Object.fromEntries(
      Object.entries(r.operations).map(([operation, support]) => {
        const name = `${r.resource}.${operation}`;
        if (support.implemented) known.add(name);
        return [
          operation,
          run.record.includes(name) && support.verified === 'mock'
            ? { ...support, verified: place.level }
            : support,
        ];
      }),
    ),
  }));
  const stale = [...run.record, ...run.nothing].filter((name) => !known.has(name));
  if (stale.length > 0)
    throw new Error(
      `${provider}: the recorded run names what is not implemented: ${stale.join(', ')}`,
    );
  return {
    ...declared,
    resources,
    connectorRan: [{ on: run.on, wherePl: place.wherePl, scopePl: scopePl(run, place) }],
  };
}

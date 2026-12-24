/**
 * Can the request of one person be closed? Asked of a saved run and of the decisions people made
 * after it. Pure: no files, no clock besides the default of `today`, no network.
 */
import {
  assessRequest,
  type AssessableConnector,
  type AssessableReport,
  type ManualConfirmation,
  type RequestAssessment,
  type ResourceCoverage,
  type RetentionApproval,
} from '../coverage.js';
import type { Operation, PluginCapabilities } from '../capabilities.js';

/** One key for a system and what lies in it. */
export const pair = (a: string, b: string): string => JSON.stringify([a, b]);

/** The assessment that the run itself saved. Read for what it names, never for its verdict. */
export function savedResources(
  report: AssessableReport | undefined,
): { connector?: unknown; resource?: unknown; approval?: RetentionApproval }[] {
  const saved = (report as { request?: { resources?: unknown } | null } | undefined)?.request
    ?.resources;
  return (Array.isArray(saved) ? (saved as unknown[]) : []).filter(
    (r) => typeof r === 'object' && r !== null,
  );
}

/** Approvals from the connector config are kept in the deletion report. */
export const recordedApprovals = (report: AssessableReport | undefined): RetentionApproval[] =>
  savedResources(report).flatMap((r) => (r.approval ? [r.approval] : []));

/** `-`, `...`, `brak` or a single character is not a role or a proof. */
const says = (value: unknown): boolean =>
  typeof value === 'string' &&
  (value.normalize('NFKC').match(/[\p{L}\p{N}]/gu) ?? []).length >= 2 &&
  !/^\P{L}*(?:brak|nie ma|nie dotyczy|nd|n\/d|n\/a|none|null|todo|tbd|xx+|test)\P{L}*$/iu.test(
    value,
  );

export interface JudgeInput {
  /** Added to the approvals already recorded in the report. */
  approvals?: readonly RetentionApproval[] | undefined;
  confirmations?: readonly ManualConfirmation[] | undefined;
  today?: string | undefined;
  /** The unchanged file of `stonekeep delete`: then a part that was cut out of it is noticed. */
  savedFile?: boolean | undefined;
  /** `ConnectorRegistry.listCapabilities()`. */
  capabilities?:
    readonly { type: string; capabilities: PluginCapabilities | undefined }[] | undefined;
}

/**
 * The one judgement of a saved run together with what people decided later. `request-status`, the
 * report for the client and the package for the console all ask here, so none of them can call a
 * request finished that another one calls open.
 */
export function judgeRun(report: AssessableReport, input: JudgeInput = {}): RequestAssessment {
  // The report keeps approvals only as they were on the day of the run; dates are checked again.
  const approvals = [...(input.approvals ?? []), ...recordedApprovals(report)];
  const connectors = report.connectors.map((c) => complete(c, report, input.capabilities));
  // A confirmation answers what the run left open. It cannot stand in for a damaged report.
  const silent = new Set(
    connectors.flatMap((c: AssessableConnector | null) =>
      (Array.isArray(c?.coverage) ? (c.coverage as ResourceCoverage[]) : [])
        .filter((r: ResourceCoverage | null) => r?.reason === 'no_report')
        .map((r) => pair(String(c?.connector), r.resource)),
    ),
  );
  return assessRequest(
    { ...report, connectors },
    {
      approvals: approvals.filter((a) => says(a.approvedBy) && says(a.reference)),
      confirmations: (input.confirmations ?? []).filter(
        (c) =>
          says(c.confirmedBy) && says(c.evidence) && !silent.has(pair(c.connector, c.resource)),
      ),
      ...(input.today !== undefined ? { today: input.today } : {}),
      savedFile: input.savedFile === true,
    },
  );
}

/** Operations that end in an entry of the run. `confirm` only reads back another one. */
const ACTING: readonly Operation[] = [
  'search',
  'export',
  'restrict',
  'unsubscribe',
  'erase',
  'manual',
];

const MANUAL: readonly Operation[] = ['manual'];

/**
 * The connector as it can be trusted: contradictions count as unknown, and every step the plugin
 * declares is there, so that a step missing from the file keeps the report open.
 */
function complete(
  c: AssessableConnector,
  report: AssessableReport,
  capabilities: JudgeInput['capabilities'],
): AssessableConnector {
  // A file may hold anything here; `assessRequest` says so.
  if (typeof c !== 'object' || (c as unknown) === null) return c;
  // The database part has its own flag. A run that was not real cannot have changed anything.
  const real = (report as { dryRun: unknown }).dryRun === false;
  const database = !real && c.database ? { database: { ...c.database, dryRun: true } } : {};
  if (!Array.isArray(c.coverage) || c.coverage.length === 0) return { ...c, ...database };

  const unknown = (resource: string): ResourceCoverage => ({
    resource,
    state: 'unknown',
    reason: 'no_report',
    count: null,
  });
  const coverage = c.coverage.map((r: ResourceCoverage | null) =>
    // Nothing is executed by a connector that did not run, nor on zero records.
    r?.state === 'executed' && (c.status === 'skipped' || r.count === 0) ? unknown(r.resource) : r,
  ) as ResourceCoverage[];
  const reported = new Set(coverage.map((r) => (r as ResourceCoverage | null)?.resource));
  // Nobody found in the system: what hangs on the person's record was rightly not looked at.
  const nobody = coverage.every((r) =>
    ['no_match', 'unknown', 'missing_identifier'].includes(
      (r as ResourceCoverage | null)?.state ?? '',
    ),
  );
  const declared = capabilities?.find((x) => x.type === c.type)?.capabilities;
  const missing = reported.has('*')
    ? []
    : (declared?.resources ?? []).filter(
        ({ resource, operations }) =>
          !reported.has(resource) &&
          (nobody ? MANUAL : ACTING).some((o) => operations[o]?.implemented),
      );
  return { ...c, ...database, coverage: [...coverage, ...missing.map((m) => unknown(m.resource))] };
}

import { definedPlugins } from './defined/index.js';
import {
  OWN_DEFINITIONS_FOLDER,
  readOwnDefinitions,
  readOwnFiles,
  registerOwnDefinitions,
} from './defined/own.js';
import type { ServiceDefinition } from './defined/schema.js';
import { auth0Plugin } from './plugins/auth0.js';
import { baselinkerPlugin } from './plugins/baselinker.js';
import { fakturowniaPlugin } from './plugins/fakturownia.js';
import { getresponsePlugin } from './plugins/getresponse.js';
import { mailchimpPlugin } from './plugins/mailchimp.js';
import { payuPlugin } from './plugins/payu.js';
import { przelewy24Plugin } from './plugins/przelewy24.js';
import { stripePlugin } from './plugins/stripe.js';
import { ConnectorRegistry } from './registry.js';
import { defaultSecretResolver } from './secrets.js';
import { assertOwnApproved } from './defined/approval.js';

export {
  approvalCardPl,
  approvalFile,
  approvalNeeds,
  approveCommand,
  oneLine,
  ownSecretPrefix,
  recordApproval,
  unapproved,
  type ApprovalNeed,
} from './defined/approval.js';
import { refuseForeignHosts } from './trusted-hosts.js';
import type { PluginContext, SaasConnector } from './types.js';

export * from './types.js';
export * from './coverage.js';
export * from './capabilities.js';
export {
  renderCapabilityHtml,
  renderCapabilityMarkdown,
  type CapabilityInput,
} from './capability-table.js';
export * from './secrets.js';
export {
  DEFAULT_RETRY,
  HttpClient,
  HttpError,
  backoffMs,
  retryAfterMs,
  safeCode,
  type HttpClientOptions,
  type HttpEvent,
  type HttpLogger,
  type HttpRequest,
  type HttpResponse,
  type RetryPolicy,
} from './http.js';
export { PLAN_HOURS, type AccountState, type PlanAccount, type PlanRecord } from './plan.js';
export { ConnectorRegistry } from './registry.js';
export { withAnswers, type KnownRecord, type PickedRecords, type RecordAnswer } from './records.js';
export { PROVIDER_CONTACTS } from './capabilities/contacts.js';
export { decidedPl } from './plugins/shared.js';
export { manualRoute, manualTaskSchema, type ManualStep, type ManualTask } from './manual-route.js';
export { copyFromProviders, isWholeCopy, type ProviderCopyResult } from './provider-copy.js';
export { consentLedgerStep, type PostErasureStep } from './ledger-step.js';
export { stripePlugin, stripeConfigSchema, type StripeConfig } from './plugins/stripe.js';
export { payuPlugin, payuConfigSchema, type PayuConfig } from './plugins/payu.js';
export {
  przelewy24Plugin,
  przelewy24ConfigSchema,
  type Przelewy24Config,
} from './plugins/przelewy24.js';
export {
  mailchimpPlugin,
  mailchimpConfigSchema,
  type MailchimpConfig,
} from './plugins/mailchimp.js';
export { auth0Plugin, auth0ConfigSchema, type Auth0Config } from './plugins/auth0.js';
export {
  BASELINKER_READ_METHODS,
  baselinkerPlugin,
  baselinkerConfigSchema,
  type BaselinkerConfig,
} from './plugins/baselinker.js';
export {
  getresponsePlugin,
  getresponseConfigSchema,
  type GetresponseConfig,
} from './plugins/getresponse.js';
export {
  fakturowniaPlugin,
  fakturowniaConfigSchema,
  type FakturowniaConfig,
} from './plugins/fakturownia.js';
export {
  describeError,
  runDeletion,
  type ConnectorError,
  type ConnectorReport,
  type ConnectorStatus,
  type DatabaseConnector,
  type DeletionOptions,
  type DeletionReport,
  type OrchestratorEvent,
  type ShownAccount,
  type StoppedRun,
} from './orchestrator.js';

export { TRUSTED_HOSTS_VARIABLE } from './trusted-hosts.js';
export * from './defined/index.js';
export * from './defined/propose.js';
export * from './defined/explain.js';
export {
  OWN_DEFINITIONS_FOLDER,
  readOwnDefinitions,
  readOwnFiles,
  registerOwnDefinitions,
  type OwnFile,
} from './defined/own.js';

/** A registry with the built-in plugins: the hand-written ones, then the described ones. */
export function createDefaultRegistry(): ConnectorRegistry {
  const registry = new ConnectorRegistry()
    .register(stripePlugin)
    .register(auth0Plugin)
    .register(payuPlugin)
    .register(przelewy24Plugin)
    .register(mailchimpPlugin)
    .register(getresponsePlugin)
    .register(fakturowniaPlugin)
    .register(baselinkerPlugin);
  for (const plugin of definedPlugins()) registry.register(plugin);
  return registry;
}

/**
 * The built-in plugins and the services this project describes itself (`stonekeep.uslugi/*.json`).
 * Throws when one of those files is refused.
 */
export function createProjectRegistry(
  projectDir: string,
  /** The descriptions when the caller has read them already. */
  own: readonly ServiceDefinition[] = readOwnDefinitions(projectDir),
): ConnectorRegistry {
  const registry = createDefaultRegistry();
  registerOwnDefinitions(registry, own);
  return registry;
}

/** For the person who runs a request: which of these connectors come from the project's own files. */
export function ownServiceNoticePl(
  projectDir: string,
  connectors: readonly Pick<SaasConnector, 'name' | 'type'>[],
): string[] {
  const own = new Set(readOwnDefinitions(projectDir).map((d) => d.id));
  return connectors
    .filter((c) => own.has(c.type))
    .map(
      (c) =>
        `Usługa ${c.name} działa według własnej definicji z folderu ${OWN_DEFINITIONS_FOLDER}. Nikt poza jej autorem jej nie sprawdził; Stonekeep niczego w niej nie usuwa.`,
    );
}

/** Instantiate the `saas:` entries of a connector config with env/file secrets. */
export async function createSaasConnectors(
  entries: readonly unknown[],
  env: Readonly<Record<string, string | undefined>>,
  options: Partial<PluginContext> & {
    registry?: ConnectorRegistry;
    /** The folder of the project: its own descriptions of services are added (`stonekeep.uslugi`). */
    projectDir?: string;
  } = {},
): Promise<SaasConnector[]> {
  const { projectDir, registry: given, ...ctx } = options;
  // One read of the project's descriptions: the approval is checked against the very bytes that
  // become the connector.
  const files =
    projectDir === undefined || given !== undefined ? undefined : readOwnFiles(projectDir);
  const registry =
    given ??
    (projectDir === undefined
      ? createDefaultRegistry()
      : createProjectRegistry(
          projectDir,
          files?.map((f) => f.definition),
        ));
  refuseForeignHosts(entries, env);
  // an own service of the project runs only in the form a person on this computer has approved
  if (projectDir !== undefined) assertOwnApproved(entries, env, projectDir, files);
  return await registry.createAll(entries, {
    secrets: ctx.secrets ?? defaultSecretResolver(env),
    ...ctx,
  });
}
export * from './report/types.js';
export {
  buildReports,
  type BuiltReports,
  type ReportInput,
  type ReportLabels,
} from './report/build.js';
export { judgeRun, type JudgeInput } from './report/judge.js';
export {
  verifyReportFolder,
  writeReportFolder,
  type ReportFile,
  type ReportMeta,
  type ReportVerification,
  type WrittenReport,
} from './report/manifest.js';
export { renderClientReportHtml } from './report/client-html.js';
export { buildChangeReport, type ChangeReportInput } from './report/change.js';
export { changeStateWord, renderChangeReportHtml } from './report/change-html.js';
export {
  buildReleaseReport,
  parseReleaseReport,
  type ReleaseEntry,
  type ReleaseReport,
  type ReleaseReportInput,
} from './report/release.js';
export { releaseStateWord, renderReleaseReportHtml } from './report/release-html.js';
export { renderTechnicalAppendixHtml } from './report/technical-html.js';
export { renderDpiaHtml, type DpiaPageTexts } from './report/dpia-html.js';
export { renderAuditHtml, type AuditPageTexts } from './report/audit-html.js';
export { collectReportContext, type ReportContext } from './report/context.js';

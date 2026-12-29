export * from './types.js';
export * from './errors.js';
export {
  MissingPackageError,
  OPTIONAL_PACKAGES,
  loadOptional,
  missingPackage,
  otherVersion,
  packageSpecs,
  type OptionalPackage,
} from './optional.js';
export { writeFileAtomic } from './atomic.js';
export {
  OWN_FILE_LIMITS,
  megabytes,
  parseJsonText,
  readOwnBytes,
  refuseLargeFile,
  refuseLongLists,
} from './json-text.js';
export { parseYamlText } from './yaml-text.js';
export { insideProject, ownFile } from './project-path.js';
export { FREE_TEXT, normalizeName, coarseType, holdsMore } from './normalize.js';
export { classify, type ClassifyInput } from './classifier.js';
export {
  DEFAULT_RULES_URL,
  compileRuleSet,
  loadDefaultRules,
  parseRulesFile,
  readRulesFile,
  ruleSchema,
  rulesFileSchema,
  type CompiledRule,
  type RuleDefinition,
  type RuleSet,
  type RulesFile,
} from './rules.js';
export {
  CONFIG_FILENAME,
  DEFAULT_DATAMAP_FILENAME,
  MIGRATION_BACKUP_FILENAME,
  configSchema,
  loadConfig,
  resolveConfig,
  type FieldOverride,
  type StonekeepConfigInput,
  type LoadConfigOptions,
  type ResolvedConfig,
} from './config.js';
export { listFiles, globToRegExp, DEFAULT_EXCLUDED_DIRS } from './files.js';
export { parseSql, type SourceFile } from './parsers/sql.js';
export { parsePrisma } from './parsers/prisma.js';
export { parseTypeOrm, looksLikeTypeOrm } from './parsers/typeorm.js';
export { parseSchemaDocument } from './parsers/schema.js';
export {
  scan,
  classifyFields,
  judgeFields,
  judgeTable,
  collectSchemaFields,
  fieldId,
  MAX_FILE_BYTES,
  type Judging,
  type ScanResult,
  decodeSource,
} from './scanner.js';
export {
  createDataMap,
  reopened,
  settledTypes,
  parseDataMap,
  readDataMap,
  refuseForeignMap,
  serializeDataMap,
  writeDataMap,
  type MapOwner,
  letsInMore,
} from './datamap.js';
export {
  ambiguousText,
  fieldFinder,
  identityKey,
  matchMap,
  type AmbiguousId,
  type FieldIdentity,
} from './identity.js';
export {
  planMigration,
  type MigratedFile,
  type Renames,
  type MigrationInput,
  type MigrationItem,
  type MigrationPlan,
} from './map-migration.js';
export {
  check,
  oldNames,
  type CheckOptions,
  type CheckResult,
  type CategoryChange,
} from './check.js';
export { toSarif, type SarifLog, type SarifReviewOptions } from './sarif.js';
export * from './review-types.js';
export { reviewChanges, withNamesOf } from './map-diff.js';
export {
  commitDate,
  changedFiles,
  ignoredPaths,
  copyBaseFiles,
  type ChangedFile,
  readFileAt,
  decisionDates,
  loadBaseSnapshot,
  loadSnapshot,
  resolveMergeBase,
  type BaseSnapshot,
  type BaseSource,
  type SnapshotPaths,
  mapWithName,
} from './review-base.js';
export {
  failed as gitFailed,
  git,
  openGitRun,
  gitStarts,
  openPastTree,
  pathInRepository,
  type GitFailure,
  type PastTree,
} from './git.js';
export { makeTemporary, removeTemporary } from './temp-folders.js';
export { renderReviewMarkdown, reviewMessage, type ReviewRenderOptions } from './review-render.js';
export {
  POLICY_FILENAME,
  draftPolicy,
  policyFieldLines,
  parsePolicy,
  policyGaps,
  readPolicy,
  serializePolicy,
  withFieldPolicies,
  type PolicyGaps,
} from './policy.js';
export {
  LEGAL_BASES,
  ROPA_FILENAME,
  ROPA_LANGUAGES,
  SPECIAL_CATEGORIES,
  SPECIAL_CATEGORY_CONDITIONS,
  buildRopa,
  parseRopa,
  readRopaFile,
  ropaSchema,
  ropaTemplate,
  type BuildRopaOptions,
  type LegalBasis,
  type Ropa,
  type RopaActivity,
  type RopaConfig,
  type RopaDataCategory,
  type RopaInput,
  type RopaIssue,
  type RopaIssueCode,
  type RopaLanguage,
  type SpecialCategoryCondition,
} from './ropa.js';
export {
  dataCategoryLabel,
  legalBasisLabel,
  renderRopaMarkdown,
  ropaIssueText,
  specialConditionLabel,
} from './ropa-render.js';
export {
  LEGAL_SOURCES,
  RODO_FACTS,
  art,
  formatArticle,
  formatRecital,
  type ArticleRef,
  type LegalLanguage,
  type LegalSource,
} from './legal.js';
export {
  adviseProject,
  renderAdviceMarkdown,
  renderAdviceText,
  type Advice,
  type AdviceInput,
  type AdviceSeverity,
} from './advice.js';
export { generateDocumentPack, type DocumentFile, type DocumentPackInput } from './documents.js';
export {
  ACTIVITY_PRESETS,
  SECURITY_PRESETS,
  SERVICE_PRESETS,
  assessCompliance,
  companyProfileSchema,
  complianceCatalog,
  parseCompanyProfile,
  profileToRopa,
  type ChecklistItem,
  type CompanyProfile,
  type CompanyProfileInput,
  type ComplianceOverview,
} from './compliance.js';
export {
  BREACH_NOTIFY_HOURS,
  HIGH_RISK_CATEGORIES,
  renderBreachMarkdown,
  summarizeBreach,
  withBreachAwareness,
  type BreachColumn,
  type BreachImpact,
  type BreachLanguage,
  type BreachRenderOptions,
  type BreachRisk,
  type BreachTableImpact,
} from './breach.js';
export {
  BREACH_CODES,
  BREACH_INSTANT_FACTS,
  BREACH_LABEL_KEYS,
  BreachCardError,
  applyBreachEntry,
  assessBreachCard,
  createBreachCard,
  describeInstant,
  instantInTimeZone,
  localTimeToInstants,
  parseBreachCard,
  parseBreachEntryFile,
  recordBreachDecision,
  resolveInstant,
  updateBreachFacts,
  type BreachAssessment,
  type BreachAssessmentPart,
  type BreachCard,
  type BreachCardProblem,
  type BreachDecision,
  type BreachDecisionInput,
  type BreachEntryFile,
  type BreachEntryMeta,
  type BreachFactKey,
  type BreachFacts,
  type BreachFactsInput,
  type BreachHistoryEntry,
  type BreachLabelKey,
  type BreachPeopleAssessment,
  type BreachSuggestion,
} from './breach-decision.js';
export {
  BREACH_LABELS_PL,
  breachEntryTemplatePl,
  renderBreachCardPl,
  type BreachCardRenderOptions,
} from './breach-card-pl.js';
export {
  addCaseEvent,
  looksPersonal,
  openCase,
  parseCase,
  viewCase,
  type CaseStep,
  type CaseView,
  type DsarCase,
  type DsarEvent,
  type DsarEventInput,
  type StepStatus,
  type SuspendedDeadline,
} from './dsar/case.js';
export {
  COMMON_PROOF_PL,
  DECISION_ROLES_PL,
  EXCESS_PROOF_PL,
  NOT_CARRIED_OUT_PL,
  RECIPIENT_NOTICE,
  RIGHTS,
  RIGHT_IDS,
  RIGHT_RESULT_PL,
  RIGHT_STEP_IDS,
  allowedOutcomes,
  SHARED_DATA_QUESTIONS_PL,
  isRightId,
  orderRequestedRights,
  type RightDefinition,
  type RightId,
  type RightResult,
  type RightStep,
  type RightStepId,
  type RightWarning,
  type RightsPlan,
  type StepOutcome,
} from './dsar/rights.js';
export {
  DSAR_TEMPLATES,
  DsarTemplateError,
  renderDsarTemplate,
  type DsarTemplateId,
  type DsarVariables,
  type RenderedDsarLetter,
} from './dsar/templates-pl.js';
export {
  DSAR_TIME_ZONE,
  addDays,
  addMonths,
  dateInZone,
  daysUntil,
  nextWorkingDay,
  nonWorkingReason,
  polishHolidays,
  responseDeadline,
  type DeadlineReview,
  type NonWorkingReason,
  type ResponseDeadline,
  type SkippedDay,
} from './dsar/calendar.js';
export * from './orders/index.js';
export * from './shop/index.js';
// The plan itself is in `@stonekeep/core/retention`: it follows the rules of the engine.
export * from './retention/types.js';
export {
  POLICY_ISSUE_PL,
  checkRetentionPolicy,
  describePolicyIssuePl,
  parseRetentionFacts,
  parseRetentionPolicy,
  type PolicyCatalog,
  type RetentionFactsFile,
  type RetentionPolicyFile,
} from './retention/rules-file.js';
export * from './flows/index.js';
export {
  parseReportLabels,
  parseRequestDecisions,
  unknownDecisionFields,
  withRequestDecisions,
  type ReportLabelsFile,
  type RequestDecisions,
} from './decisions.js';
export * as transparency from './transparency/index.js';
export * as processorRecord from './ropa-processor.js';
export * as dpia from './dpia/index.js';
export * as audit from './audit/index.js';
/** Roles and days of entries a person signs: shared by `dpia` and `audyt`. */
export * as stamps from './stamps.js';
export { SIGNATURE_FILES } from './signing/names.js';
export { PILOT, VERSION } from './version.js';
export * from './changes/index.js';
export * as questionnaire from './questionnaire/index.js';
/** MongoDB beside the relational engine: reads only. Run against one real server, MongoDB 8.3.18. */
export * as mongo from './mongo/index.js';

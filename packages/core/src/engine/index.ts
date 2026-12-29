/**
 * Stonekeep data engine: subject export, deletion/anonymization with retention
 * rules, and masked production -> staging clones. Import from
 * `@stonekeep/core/engine` (kept separate so `stonekeep scan` does not load
 * database drivers).
 */
export * from './types.js';
export {
  CONNECTOR_CONFIG_FILENAME,
  MASK_STRATEGIES,
  connectorConfigSchema,
  loadConnectorConfig,
  parseConnectorConfig,
  withDecisions,
  type ConfigDecision,
  type ConnectorConfig,
  type ConnectorConfigInput,
  type LoadedConnectorConfig,
  type MaskStrategy,
  type RetainConfig,
  type TableConfig,
} from './config.js';
export {
  introspect,
  applyConfig,
  type Catalog,
  type ColumnInfo,
  type ForeignKeyInfo,
  type TableInfo,
} from './catalog.js';
export { buildScopes, childrenFirst, parentsFirst, type Scope } from './graph.js';
export { resolvePiiColumns, type PiiColumn, type PiiContext, type PiiResolution } from './pii.js';
export { anonymizeExpression } from './anonymize.js';
export { Masker, defaultStrategy } from './strategies.js';
export {
  buildExportZip,
  csvCell,
  toCsv,
  sha256Hex,
  type ExportManifest,
  type ExportTable,
} from './bundle.js';
export { PostgresConnector, type PostgresConnectorOptions } from './postgres.js';
export { MysqlConnector, TESTED_SERVERS, type TestedServer } from './mysql.js';
export { sqliteDrivers } from '../optional.js';
export {
  SqliteConnector,
  sqliteFilesBeside,
  sqlitePath,
  WRITES_REFUSED as SQLITE_WRITES_REFUSED,
  sqliteWritesHere,
  SQLITE_WRITES_PROVEN_ON,
  type SqliteWritesHere,
} from './sqlite.js';
export { shopConfig, shopOf, type Shop, type ShopConfig, type ShopPerson } from './shop-config.js';
export type { RetentionInput } from './plan-facts.js';
export { EngineStop, TRIGGER_TABLE_PREFIX, type EngineStopReason } from './scope.js';
export {
  MIN_MASK_SECRET_LENGTH,
  planMask,
  runMask,
  type MaskColumnReport,
  type MaskOptions,
  type MaskResult,
  type MaskTableReport,
} from './mask.js';
export { sanitizeDbError, q as quoteIdent } from './sql.js';
export {
  createPostgresConnector,
  loadEngineContext,
  requireEnv,
  type EngineContext,
} from './context.js';
export type { OwnCode } from './own-code.js';

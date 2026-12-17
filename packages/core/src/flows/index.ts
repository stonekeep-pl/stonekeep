export { analyseFlows, type AnalyseFlowsOptions } from './analyse.js';
export { flowsConfigSchema, toFlowConfig, type FlowsConfigInput } from './config.js';
export { FLOW_LIMITS } from './types.js';
export type {
  BindingBasis,
  FlowAnalysis,
  FlowCertainty,
  FlowConfig,
  FlowConfigWarning,
  FlowFinding,
  FlowLimit,
  FlowSink,
  FlowSource,
  FlowStep,
  RecipientCategory,
  SinkKind,
} from './types.js';
export { flowMessage, renderFlowsMarkdown } from './render.js';
export { flowsToSarif, type FlowSarifLog } from './sarif.js';

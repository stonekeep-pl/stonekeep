import { VERSION } from '../version.js';
import {
  FLOW_SARIF_RULE,
  configWarningText,
  flowSarifResults,
  sarifLocation,
  type FlowSarifResult,
  type SarifLocation,
} from './render.js';
import type { FlowAnalysis } from './types.js';

export interface FlowSarifLog {
  $schema: string;
  version: '2.1.0';
  runs: {
    tool: {
      driver: {
        name: string;
        version: string;
        informationUri: string;
        rules: (typeof FLOW_SARIF_RULE)[];
      };
    };
    /** Lets GitHub keep these alerts apart from those of `stonekeep check`. */
    automationDetails: { id: string };
    /** Only when the configuration does not fit the code, so the results are not complete. */
    invocations?: {
      executionSuccessful: true;
      toolConfigurationNotifications: {
        level: 'warning';
        message: { text: string };
        locations?: SarifLocation[];
      }[];
    }[];
    results: FlowSarifResult[];
  }[];
}

/** A SARIF log of its own, so the output of `check` stays as it is. Every result is a note. */
export function flowsToSarif(analysis: FlowAnalysis): FlowSarifLog {
  const notifications = (analysis.warnings ?? []).map((w) => ({
    level: 'warning' as const,
    message: { text: configWarningText(w) },
    ...(w.code === 'import_not_matched' ? { locations: [sarifLocation(w.location)] } : {}),
  }));
  return {
    $schema: 'https://json.schemastore.org/sarif-2.1.0.json',
    version: '2.1.0',
    runs: [
      {
        tool: {
          driver: {
            name: 'Stonekeep',
            version: VERSION,
            informationUri: 'https://github.com/stonekeep-pl/stonekeep',
            rules: [FLOW_SARIF_RULE],
          },
        },
        automationDetails: { id: 'stonekeep/flows/' },
        ...(notifications.length > 0
          ? {
              invocations: [
                { executionSuccessful: true, toolConfigurationNotifications: notifications },
              ],
            }
          : {}),
        results: flowSarifResults(analysis),
      },
    ],
  };
}

import { VERSION } from '../../version.js';
import { configWarningText, sarifLocation, type SarifLocation } from '../render.js';
import { NOT_SETTLED, nothingRead } from './analyse.js';
import { COVERAGE_TEXT, NOTHING_READ, pathMessage } from './render.js';
import type { PathReport } from './report.js';

const RULE = {
  id: 'stonekeep/data-path',
  name: 'PossiblePersonalDataPath',
  shortDescription: {
    text: 'Dane osobowe mogą trafić do dziennika, usługi AI, analityki, innego systemu albo pliku',
  },
  help: {
    text: 'Możliwa ścieżka wynika z kodu i nie jest dowodem przekazania danych. Pełny opis: stonekeep flows --pokaz <numer>.',
  },
  defaultConfiguration: { level: 'note' },
} as const;

export interface PathSarifLog {
  $schema: string;
  version: '2.1.0';
  runs: {
    tool: {
      driver: { name: string; version: string; informationUri: string; rules: (typeof RULE)[] };
    };
    automationDetails: { id: string };
    invocations: {
      executionSuccessful: true;
      toolConfigurationNotifications: {
        level: 'warning';
        message: { text: string };
        locations?: SarifLocation[];
      }[];
    }[];
    results: {
      ruleId: string;
      level: 'note';
      message: { text: string };
      locations: SarifLocation[];
      /** The same path keeps its alert when the code moves. */
      partialFingerprints: Record<string, string>;
      codeFlows: { threadFlows: { locations: { location: SarifLocation }[] }[] }[];
    }[];
  }[];
}

export function pathsToSarif(report: PathReport): PathSarifLog {
  const { unread } = report.coverage;
  const isEmpty = nothingRead(report.coverage);
  const isCutShort = report.coverage.gaps.some((g) => g.code === NOT_SETTLED);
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
            rules: [RULE],
          },
        },
        automationDetails: { id: 'stonekeep/flows/' },
        invocations: [
          {
            executionSuccessful: true,
            toolConfigurationNotifications: [
              ...(report.warnings ?? []).map((w) => ({
                level: 'warning' as const,
                message: { text: configWarningText(w) },
                ...(w.code === 'import_not_matched'
                  ? { locations: [sarifLocation(w.location)] }
                  : {}),
              })),
              ...(isEmpty ? [{ level: 'warning' as const, message: { text: NOTHING_READ } }] : []),
              ...(isCutShort
                ? [
                    {
                      level: 'warning' as const,
                      message: { text: `${COVERAGE_TEXT[NOT_SETTLED]}.` },
                    },
                  ]
                : []),
              ...(unread.length > 0
                ? [
                    {
                      level: 'warning' as const,
                      message: {
                        text: `Nieprzeczytane pliki: ${unread.length}. Ścieżki w nich są nieznane.`,
                      },
                    },
                  ]
                : []),
            ],
          },
        ],
        results: [...report.findings, ...(report.questions ?? []), ...(report.uncalled ?? [])].map(
          (f) => ({
            ruleId: RULE.id,
            level: 'note',
            message: { text: pathMessage(f) },
            locations: [sarifLocation(f.sink.location)],
            partialFingerprints: { 'stonekeepPath/v2': f.variant },
            codeFlows: [
              {
                threadFlows: [
                  {
                    locations: [
                      ...f.path.map((s) => ({
                        location: sarifLocation(s.location, s.name ?? s.step),
                      })),
                      { location: sarifLocation(f.sink.location, f.sink.api) },
                    ],
                  },
                ],
              },
            ],
          }),
        ),
      },
    ],
  };
}

import { posix } from 'node:path';
import type { CheckResult } from './check.js';
import { reviewMessage, REVIEW_PHRASES } from './review-render.js';
import { REVIEW_RULES, type ReviewFinding, type ReviewResult } from './review-types.js';
import type { DataMapField } from './types.js';
import { VERSION } from './version.js';

/** Minimal SARIF 2.1.0 log for GitHub Code Scanning. Contains identifiers and locations only. */
export interface SarifLog {
  $schema: string;
  version: '2.1.0';
  runs: unknown[];
}

const RULES = [
  {
    id: 'stonekeep/unmapped-pii',
    name: 'UnmappedPersonalData',
    shortDescription: { text: 'Personal data field is not in the committed datamap' },
    help: {
      text: 'Run `stonekeep scan` and commit stonekeep-datamap.json, or add an override in stonekeep.config.json. Classification is heuristic and needs human review.',
    },
    defaultConfiguration: { level: 'error' },
  },
  {
    id: 'stonekeep/category-changed',
    name: 'PersonalDataCategoryChanged',
    shortDescription: { text: 'Detected category differs from the datamap' },
    defaultConfiguration: { level: 'warning' },
  },
];

function result(
  ruleId: string,
  level: 'error' | 'warning',
  text: string,
  f: DataMapField,
  uri: string,
) {
  return {
    ruleId,
    level,
    message: { text },
    locations: [
      {
        physicalLocation: {
          artifactLocation: { uri },
          region: { startLine: Math.max(1, f.location.line) },
        },
      },
    ],
    partialFingerprints: { 'stonekeepFieldId/v1': f.id },
  };
}

export interface SarifReviewOptions {
  /** Where a finding without a location points to. Default `stonekeep.policy.yaml`. */
  fallbackFile?: string | undefined;
  /**
   * Project directory inside the repository, e.g. `apps/shop`. GitHub resolves paths from the top
   * of the repository, so without it the alerts of a project in a subdirectory point nowhere.
   */
  pathPrefix?: string | undefined;
}

const REVIEW_SARIF_RULES = REVIEW_RULES.map((rule) => ({
  id: `stonekeep/${rule}`,
  name: rule,
  shortDescription: { text: REVIEW_PHRASES[rule].title },
  defaultConfiguration: { level: 'note' },
}));

function reviewResult(f: ReviewFinding, uri: string) {
  return {
    ruleId: `stonekeep/${f.rule}`,
    level: f.blocking ? 'error' : 'note',
    message: { text: reviewMessage(f) },
    locations: [
      {
        physicalLocation: {
          artifactLocation: { uri },
          region: { startLine: Math.max(1, f.location?.line ?? 1) },
        },
      },
    ],
    // Stable across runs: no line number, so moving code does not open a new alert.
    partialFingerprints: {
      'stonekeepReview/v1': [f.rule, f.fieldId, f.before ?? '', f.after ?? ''].join('|'),
    },
  };
}

/**
 * Convert a check result into a SARIF log. `strict` upgrades category changes to errors.
 * `review` adds the data-map review findings; without it the output is unchanged.
 */
export function toSarif(
  check: CheckResult,
  strict = false,
  review?: ReviewResult,
  reviewOptions: SarifReviewOptions = {},
): SarifLog {
  const fallbackFile = reviewOptions.fallbackFile ?? 'stonekeep.policy.yaml';
  const prefix = reviewOptions.pathPrefix;
  const uri = (file: string): string => (prefix ? posix.join(prefix, file) : file);
  const results = [
    ...check.unmapped.map((f) =>
      result(
        'stonekeep/unmapped-pii',
        'error',
        `Unmapped personal data field "${f.id}" (category: ${f.category}, confidence ${f.confidence.toFixed(2)}).`,
        f,
        uri(f.location.file),
      ),
    ),
    ...check.changed.map((c) =>
      result(
        'stonekeep/category-changed',
        strict ? 'error' : 'warning',
        `"${c.id}" is mapped as ${c.mapped} but now detected as ${c.detected}.`,
        c.field,
        uri(c.field.location.file),
      ),
    ),
    ...(review
      ? review.findings.map((f) => reviewResult(f, uri(f.location?.file ?? fallbackFile)))
      : []),
  ];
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
            rules: review ? [...RULES, ...REVIEW_SARIF_RULES] : RULES,
          },
        },
        results,
      },
    ],
  };
}

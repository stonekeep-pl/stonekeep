/**
 * Expected data-flow findings per fixture file in fixtures/flows/app/src.
 *
 * Requirement they come from: v1 follows reads of a known model object to console/logger and one
 * HTTP client within a function; a dynamic target or an opaque call shows uncertainty; a found path
 * is not a proven leak. Everything else (other types, other scopes, other functions) is not claimed.
 *
 * `required`: a finding that must exist. `allowed`: a finding that may exist (honest uncertainty) and
 * is not counted as a false positive. Any other finding in the file is a false positive; a missing
 * required one is a miss. `fieldId: 'users.*'` matches any field of the entity.
 */
import type { FlowLimit, RecipientCategory, SinkKind } from '../src/flows/types.js';

export interface ExpectedFlow {
  fieldId: string;
  sinkKind: SinkKind;
  recipient: RecipientCategory;
  recipientName?: string;
  certainty: 'followed' | 'uncertain';
  /** Exact set, or `any` / one-of for places where the requirement does not fix the code. */
  limits: readonly FlowLimit[] | 'any' | { anyOf: readonly FlowLimit[] };
}

export interface FlowCase {
  id: string;
  file: string;
  /** Why this outcome follows from the requirement. */
  reason: string;
  required: readonly ExpectedFlow[];
  allowed?: readonly ExpectedFlow[];
}

const log = (
  fieldId: string,
  sinkKind: SinkKind = 'console',
  certainty: 'followed' | 'uncertain' = 'followed',
  limits: ExpectedFlow['limits'] = [],
): ExpectedFlow => ({ fieldId, sinkKind, recipient: 'application_log', certainty, limits });

const anyUncertain = (sinkKind: SinkKind = 'console'): ExpectedFlow =>
  log('users.*', sinkKind, 'uncertain', 'any');

export const FLOW_CASES: readonly FlowCase[] = [
  {
    id: 'c01',
    file: 'c01-direct-console.ts',
    reason: 'direct read of a mapped property into console',
    required: [log('users.email')],
  },
  {
    id: 'c02',
    file: 'c02-logger-object.ts',
    reason: 'property inside an object literal given to the configured logger',
    required: [log('users.email', 'logger')],
  },
  {
    id: 'c03',
    file: 'c03-alias.ts',
    reason: 'two aliases are followed in the syntax tree',
    required: [log('users.email')],
  },
  {
    id: 'c04',
    file: 'c04-destructure-rename.ts',
    reason: 'destructuring with rename of a typed parameter',
    required: [log('users.email')],
  },
  {
    id: 'c05',
    file: 'c05-nested.ts',
    reason: 'nested object literals are object_property steps',
    required: [log('users.email', 'logger')],
  },
  {
    id: 'c06',
    file: 'c06-template.ts',
    reason: 'template string interpolation is a followed step',
    required: [log('users.phone')],
  },
  {
    id: 'c07',
    file: 'c07-http-external.ts',
    reason: 'configured client + configured target constant: named external recipient',
    required: [
      {
        fieldId: 'users.email',
        sinkKind: 'http',
        recipient: 'external_service',
        recipientName: 'kurier',
        certainty: 'followed',
        limits: [],
      },
    ],
  },
  {
    id: 'c08',
    file: 'c08-http-own.ts',
    reason: 'configured target marked as own system',
    required: [
      {
        fieldId: 'users.phone',
        sinkKind: 'http',
        recipient: 'own_service',
        recipientName: 'crm',
        certainty: 'followed',
        limits: [],
      },
    ],
  },
  {
    id: 'c09',
    file: 'c09-spread.ts',
    reason: 'spread of an object that holds the value',
    required: [log('users.email', 'logger')],
  },
  {
    id: 'c10',
    file: 'c10-whole-object.ts',
    reason: 'the whole model object is logged: which fields is not known',
    required: [log('users.*', 'console', 'uncertain', ['whole_object'])],
  },
  {
    id: 'c11',
    file: 'c11-optional-chaining.ts',
    reason: 'optional chaining does not hide the read',
    required: [log('users.email')],
  },
  {
    id: 'c12',
    file: 'c12-array-callback-typed.ts',
    reason: 'callback parameter is annotated with the model type',
    required: [log('users.email')],
  },
  {
    id: 'c13',
    file: 'c13-array-callback-untyped.ts',
    reason: 'parameter typed any: no basis to believe it is a User; nothing, or honest uncertainty',
    required: [],
    allowed: [anyUncertain()],
  },
  {
    id: 'c14',
    file: 'c14-pino-child.ts',
    reason:
      'child logger of a configured logger is not required in v1; if reported it must be a logger sink',
    required: [],
    allowed: [log('users.email', 'logger'), anyUncertain('logger')],
  },
  {
    id: 'c15',
    file: 'c15-masked-by-function.ts',
    reason: 'opaque call between source and sink: visible uncertainty, never followed',
    required: [
      log('users.email', 'console', 'uncertain', { anyOf: ['opaque_call', 'possibly_masked'] }),
    ],
  },
  {
    id: 'c16',
    file: 'c16-dynamic-target.ts',
    reason: 'target computed at run time: unknown recipient, uncertain',
    required: [
      {
        fieldId: 'users.email',
        sinkKind: 'http',
        recipient: 'unknown',
        certainty: 'uncertain',
        limits: ['dynamic_target'],
      },
    ],
  },
  {
    id: 'c18',
    file: 'c18-dynamic-key.ts',
    reason: 'computed property key: which field is unknown',
    required: [log('users.*', 'console', 'uncertain', { anyOf: ['dynamic_key'] })],
  },
  {
    id: 'c19',
    file: 'c19-cross-function.ts',
    reason: 'flow through another function is out of v1: must not be claimed as followed',
    required: [],
    allowed: [anyUncertain()],
  },
  {
    id: 'c20',
    file: 'c20-cross-file.ts',
    reason: 'flow into a helper in another file is out of v1: must not be claimed as followed',
    required: [],
    allowed: [anyUncertain()],
  },
  {
    id: 'c20h',
    file: 'c20-helper.ts',
    reason: 'the helper only sees a string parameter, not a model object',
    required: [],
  },
  {
    id: 'c21',
    file: 'c21-product-name.ts',
    reason: 'same field name on an unmapped type (Product.name)',
    required: [],
  },
  {
    id: 'c22',
    file: 'c22-supplier-email.ts',
    reason: 'Supplier.email is not in the data map',
    required: [],
  },
  {
    id: 'c23',
    file: 'c23-shadowed-variable.ts',
    reason: 'inner parameter shadows the User parameter with a Supplier',
    required: [],
  },
  {
    id: 'c24',
    file: 'c24-inner-block.ts',
    reason: 'block-scoped Supplier shadows nothing mapped',
    required: [],
  },
  {
    id: 'c25',
    file: 'c25-reassigned.ts',
    reason: 'variable reassigned to a literal before the sink: the read value does not reach it',
    required: [],
  },
  {
    id: 'c26',
    file: 'c26-redaction-config.ts',
    reason:
      'logger with a redact option may mask the value: if reported, never followed from the redacting logger',
    required: [],
    allowed: [
      log('users.email', 'logger'),
      log('users.email', 'logger', 'uncertain', { anyOf: ['possibly_masked'] }),
    ],
  },
  {
    id: 'c29',
    file: 'c29-literal-url-canary.ts',
    reason:
      'literal URL is not a configured target: recipient unknown; the URL itself must not appear anywhere',
    required: [],
    allowed: [
      {
        fieldId: 'users.email',
        sinkKind: 'http',
        recipient: 'unknown',
        certainty: 'uncertain',
        limits: 'any',
      },
    ],
  },
  {
    id: 'c30',
    file: 'c30-canary-literals.ts',
    reason:
      'known own target; literals, comment and query params exist only as text and must not leak into output',
    required: [
      {
        fieldId: 'users.phone',
        sinkKind: 'http',
        recipient: 'own_service',
        recipientName: 'crm',
        certainty: 'followed',
        limits: [],
      },
    ],
  },
  {
    id: 'c31',
    file: 'c31-syntax-error.ts',
    reason: 'incomplete code: listed as incomplete, no claim about its flows',
    required: [],
  },
  {
    id: 'c32',
    file: 'c32-side-effect.ts',
    reason: 'file is read as text only; its flow is still found',
    required: [log('users.email')],
  },
  {
    id: 'c33',
    file: 'c33-generated.ts',
    reason: 'file marked as generated is skipped (documented absence)',
    required: [],
  },
];

/** Files created at test time (too large to commit). */
export const BIG_FILE = 'big-vendored.ts';

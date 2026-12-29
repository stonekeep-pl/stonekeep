import { z } from 'zod';
import type { FlowConfig } from './types.js';

/** Text that cannot be an address with parameters: these values are shown in messages. */
export const PLAIN = /^(?!.*:\/\/)[^\p{Cc}?=]+$/u;

const NAME = String.raw`[\p{L}_$][\p{L}\p{N}_$]*`;
const IDENTIFIER = new RegExp(`^${NAME}$`, 'u');
/** `logger`, `this.logger`, `URLS.courier`. */
const DOTTED = new RegExp(String.raw`^${NAME}(?:\.${NAME})*$`, 'u');

/**
 * The name of a constant, a bare host (`api.crm-sklep.example`) or a package (`@firma/crm`). A whole address
 * stays refused: it can hold a token.
 */
const RECIPIENT = new RegExp(
  String.raw`^(?:${NAME}(?:\.${NAME})*|(?:@[a-z0-9][\w.-]*\/)?[a-z0-9][a-z0-9._-]*)$`,
  'u',
);

/**
 * A record whose keys are identifiers. A wrong key is reported by its position, not by its text:
 * someone may have pasted a URL with a token in it.
 */
function identifierRecord<T extends z.ZodTypeAny>(
  value: T,
  pattern: RegExp,
  what: string,
): z.ZodEffects<z.ZodUnknown, Record<string, z.output<T>>, unknown> {
  return z.unknown().transform((raw, ctx): Record<string, z.output<T>> => {
    const out: Record<string, z.output<T>> = {};
    if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'expected an object' });
      return out;
    }
    Object.entries(raw).forEach(([key, entry], index) => {
      // `__proto__` would set the prototype of the result instead of a key
      if (!pattern.test(key) || key === '__proto__') {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `key no. ${index + 1} is not ${what}`,
        });
        return;
      }
      const parsed = value.safeParse(entry);
      if (parsed.success) out[key] = parsed.data as z.output<T>;
      else
        for (const issue of parsed.error.issues)
          ctx.addIssue({ ...issue, path: [key, ...issue.path] });
    });
    return out;
  });
}

const targetSchema = z
  .object({
    /** Shown in findings, e.g. `kurier`. */
    name: z.string().min(1).max(80).regex(PLAIN, 'use a plain name, not an address'),
    kind: z.enum(['own_service', 'external_service']),
  })
  .strict('only "name" and "kind" are allowed');

const recipientSchema = z
  .object({
    name: z.string().min(1).max(80).regex(PLAIN, 'use a plain name, not an address'),
    kind: z.enum(['own_service', 'external_service', 'ai_service', 'analytics']),
  })
  .strict('only "name" and "kind" are allowed');

const scopeName = z.string().min(1).max(120).regex(PLAIN, 'use a plain name, not an address');

const sectionSchema = z
  .object({
    /** Whose project it is. Decisions about paths count only for this organisation and project. */
    organization: scopeName.optional(),
    project: scopeName.optional(),
    /**
     * Constant or environment variable that holds an address -> who receives the data, e.g.
     * `{ "KURIER_URL": { "name": "kurier", "kind": "external_service" } }`. A host that is written in the code
     * and a package that gets the data are named the same way.
     */
    targets: identifierRecord(
      recipientSchema,
      RECIPIENT,
      'a constant name, a host or a package; write the name used in the code, not an address',
    ).default({}),
    /** Type name in the code -> entity in the data map, e.g. `{ "Customer": "customers" }`. */
    models: identifierRecord(z.string().min(1), IDENTIFIER, 'a type name').default({}),
    /**
     * Type name -> files, directories (relative to the root) or import specifiers it comes from,
     * e.g. `{ "Customer": ["src/models/customer.ts", "@app/models"] }`. Needed for imported types.
     * `!discord.js` says that the type of this name from there is another one.
     */
    modelModules: identifierRecord(
      z.array(z.string().min(1).max(300).regex(PLAIN, 'must be a path or a module name')).min(1),
      IDENTIFIER,
      'a type name',
    ).default({}),
    /** Logger objects besides `console`, e.g. `["logger", "this.logger"]`. */
    loggers: z
      .array(z.string().regex(DOTTED, 'must be a name such as logger or this.logger'))
      .default([]),
    /** The one HTTP client and the targets that are known by name. */
    http: z
      .object({
        client: z.string().regex(DOTTED, 'must be a name such as axios or fetch'),
        targets: identifierRecord(
          targetSchema,
          DOTTED,
          'a constant name; write the name used in the code, not an address',
        ).default({}),
      })
      .strict('only "client" and "targets" are allowed')
      .optional(),
  })
  .strict(
    'only "organization", "project", "targets", "models", "modelModules", "loggers" and "http" are allowed',
  );

export type FlowsConfigInput = z.input<typeof sectionSchema>;
export type FlowsConfig = z.output<typeof sectionSchema>;

/**
 * Section `flows` of `stonekeep.config.json`. Nothing here is code and nothing is evaluated.
 *
 * Zod puts what it received into some messages and issues. Whatever was pasted into the wrong place
 * may be an address with a token, so each issue is made anew: the path and what is expected there.
 * Every command reads the configuration, so this also holds for `scan` and `check`.
 */
export const flowsConfigSchema: z.ZodType<FlowsConfig, z.ZodTypeDef, unknown> = z
  .unknown()
  .transform((raw, ctx): FlowsConfig => {
    const parsed = sectionSchema.safeParse(raw);
    if (parsed.success) return parsed.data;
    for (const issue of parsed.error.issues)
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: issue.path,
        message: expectation(issue),
      });
    return z.NEVER;
  });

function expectation(issue: z.ZodIssue): string {
  if (issue.code === 'invalid_type') return `expected ${issue.expected}`;
  if (issue.code === 'invalid_enum_value')
    return `expected one of: ${issue.options.map(String).join(', ')}`;
  // the other messages are our own, or speak of a length
  return issue.message;
}

/** The schema already yields a {@link FlowConfig}; this only pins the two types together. */
export function toFlowConfig(parsed: FlowsConfig): FlowConfig {
  return parsed;
}

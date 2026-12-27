/**
 * What a connector can do, per kind of record and per operation.
 *
 * Three separate questions, never merged into one "supported" flag:
 *  - `api`: does the provider document a way to do it?
 *  - `implemented`: does this repository call it?
 *  - `verified`: against what was the implementation run?
 *
 * The Polish table on the site and in the docs is generated from these declarations
 * (see `capability-table.ts`), so the marketing text cannot promise more than the code declares.
 */
import { z } from 'zod';

export const OPERATIONS = [
  /** Find the person's records. */
  'search',
  /** Copy the person's data out (Art. 15 and 20). */
  'export',
  /** Stop using the data without erasing it (Art. 18). */
  'restrict',
  /** Stop messages. This is NOT erasure: the record stays. */
  'unsubscribe',
  /** Delete or irreversibly overwrite the data (Art. 17). */
  'erase',
  /** Read back that the change happened. A credential check does not count. */
  'confirm',
  /** Stonekeep names the step, a person does it. */
  'manual',
] as const;
export type Operation = (typeof OPERATIONS)[number];

const operationSupportSchema = z
  .object({
    api: z.enum(['documented', 'not_documented', 'unknown']),
    implemented: z.boolean(),
    /** `mock`: only against a local fake. It says nothing about the real provider. */
    verified: z.enum(['none', 'mock', 'sandbox', 'production']),
    /** Short Polish remark for the table. */
    notePl: z.string().min(1).optional(),
    /** Only for `manual`: what the person in charge has to do, step by step. */
    stepsPl: z.array(z.string().min(1)).min(1).optional(),
  })
  .strict()
  .refine((s) => s.implemented || s.verified === 'none', {
    message: 'an operation that is not implemented cannot be verified',
  });
export type OperationSupport = z.output<typeof operationSupportSchema>;

const resourceSchema = z
  .object({
    /** The same identifier the connector uses in `steps`, `retained` and `coverage`. */
    resource: z.string().regex(/^[a-z][a-z0-9_]*$/),
    labelPl: z.string().min(1),
    /** Operations left out are unknown, not "impossible". */
    operations: z.record(z.enum(OPERATIONS), operationSupportSchema),
  })
  .strict();

export const pluginCapabilitiesSchema = z
  .object({
    version: z.literal(1),
    labelPl: z.string().min(1),
    resources: z.array(resourceSchema).min(1),
    /** How sure a match is for each identity field. `exact` needs a provider id or an exact key. */
    matching: z
      .array(
        z
          .object({
            field: z.string().min(1),
            trust: z.enum(['exact', 'probable', 'none']),
            notePl: z.string().min(1),
          })
          .strict(),
      )
      .min(1),
    /** Provider permissions the configured credentials need. */
    permissions: z.array(z.string().min(1)),
    /** `reads_only`: a dry run calls the provider but writes nothing. `no_calls`: it calls nothing. */
    dryRun: z.enum(['reads_only', 'no_calls']),
    /** Provider documentation the declaration is based on. */
    docs: z
      .array(
        z
          .object({ url: z.string().url(), checkedOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/) })
          .strict(),
      )
      .min(1),
    limitsPl: z.array(z.string().min(1)).min(1),
    /**
     * What the contract check (`contract-check.ts`) saw on a real account of the provider: calls and
     * answers the plugin relies on, sent by the check and not by the plugin. It raises no `verified`,
     * which stays the answer to "against what was the implementation run".
     */
    contractSeen: z
      .array(
        z
          .object({
            on: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
            /** Where, as the end of "założenia sprawdzono …". */
            wherePl: z.string().min(1),
            /** What was seen and what was not, in the smallest true words. No semicolon. */
            scopePl: z
              .string()
              .min(1)
              .regex(/^[^;]+$/),
          })
          .strict(),
      )
      .min(1)
      .optional(),
    /**
     * A run of the plugin itself on a real test account, recorded from the result file of the
     * contract check (`connector-runs.ts`). Never written by hand in a declaration.
     */
    connectorRan: z
      .array(
        z
          .object({
            on: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
            /** Where, as the end of "sam program działał …". */
            wherePl: z.string().min(1),
            /** How much the run covered and what it could not. No semicolon. */
            scopePl: z
              .string()
              .min(1)
              .regex(/^[^;]+$/),
          })
          .strict(),
      )
      .min(1)
      .optional(),
    /**
     * Whether the provider is a processor or a separate controller depends on the contract and the
     * service. Stonekeep never decides it, so this is the only allowed value.
     */
    gdprRole: z.literal('to_be_assessed'),
  })
  .strict()
  .superRefine((c, ctx) => {
    const seen = new Set<string>();
    for (const [i, r] of c.resources.entries()) {
      if (seen.has(r.resource))
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['resources', i, 'resource'],
          message: `duplicate resource "${r.resource}"`,
        });
      seen.add(r.resource);
    }
  });
export type PluginCapabilities = z.output<typeof pluginCapabilitiesSchema>;

const UNKNOWN: OperationSupport = { api: 'unknown', implemented: false, verified: 'none' };

/** Support for one operation; anything not declared is unknown. */
export function supportOf(
  capabilities: PluginCapabilities,
  resource: string,
  operation: Operation,
): OperationSupport {
  return (
    capabilities.resources.find((r) => r.resource === resource)?.operations[operation] ?? UNKNOWN
  );
}

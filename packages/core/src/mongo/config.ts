/**
 * `stonekeep.mongo.yaml`: where the MongoDB database is, which collection holds the people, and by which
 * fields a document of another collection belongs to one of them. A file of its own: the config of the
 * relational engine (`stonekeep.connector.yaml`) is not touched by MongoDB.
 */
import { resolve } from 'node:path';
import { z } from 'zod';
import { StonekeepError, errorMessage } from '../errors.js';
import { readOwnFile, refuseLongLists } from '../json-text.js';
import { formatZodError } from '../rules.js';
import { parseYamlText } from '../yaml-text.js';

export const MONGO_CONFIG_FILENAME = 'stonekeep.mongo.yaml';

const envName = z
  .string()
  .regex(/^[A-Za-z_][A-Za-z0-9_]*$/, 'must be the NAME of an environment variable, not an address');
/** As MongoDB allows them, without `$` and control characters. A name may hold dots. */
const collectionName = z
  .string()
  .min(1)
  .max(120)
  .regex(/^[^\p{Cc}$]+$/u, 'must be the name of a collection')
  .refine((name) => !name.startsWith('system.'), 'must not be a collection of the server itself');
/** A dotted path to a field. Arrays on the way are entered without a sign: `pozycje.odbiorca.email`. */
const fieldPath = z
  .string()
  .min(1)
  .max(200)
  .regex(
    /^[^\p{Cc}$.\s][^\p{Cc}$.]*(?:\.[^\p{Cc}$.\s][^\p{Cc}$.]*)*$/u,
    'must be a path to a field: names with dots between them, no "$" and no "[]"',
  );
const reason = z.string().trim().min(10, 'must say the reason in a sentence').max(500);
/** The type in which a key is stored. A key of one type never equals the same digits in another. */
const KEY_TYPES = ['string', 'objectId', 'number'] as const;
export type KeyType = (typeof KEY_TYPES)[number];
const keyType = z.enum(KEY_TYPES);

const end = z.object({ collection: collectionName, path: fieldPath }).strict();

export const mongoConfigSchema = z
  .object({
    version: z.literal(1),
    connection: z
      .object({
        /** The NAME of the variable that holds `mongodb://…` or `mongodb+srv://…`. Never the address. */
        urlEnv: envName.default('STONEKEEP_MONGO_URL'),
        database: z
          .string()
          .min(1)
          .max(63)
          .regex(/^[^\p{Cc}/\\. "$*<>:|?]+$/u, 'must be the name of a database'),
        /** Each operation is ended by the server after this time. */
        timeoutMs: z.number().int().min(100).max(600_000).default(30_000),
        /**
         * `primaryPreferred`: what was written a moment ago is seen. A secondary can be behind, and then a
         * document of the person that exists is not found.
         */
        readPreference: z
          .enum(['primary', 'primaryPreferred', 'secondary', 'secondaryPreferred', 'nearest'])
          .default('primaryPreferred'),
      })
      .strict(),
    subject: z
      .object({
        collection: collectionName,
        /** The first is used unless the command names another. */
        keys: z
          .array(z.object({ field: fieldPath, type: keyType.default('string') }).strict())
          .min(1)
          .max(10),
      })
      .strict(),
    collections: z
      .record(
        collectionName,
        z
          .object({
            /** A document belongs to the person when one of these fields holds a value of hers. */
            person: z
              .array(
                z
                  .object({
                    path: fieldPath,
                    /** The field of the people collection whose value stands here. */
                    equals: fieldPath.default('_id'),
                    /** The type it is stored in here, when that is another one than in the people collection. */
                    as: keyType.optional(),
                  })
                  .strict(),
              )
              .min(1)
              .max(20),
            /** Documents that also name somebody else: left out of a copy (default) or put in and marked. */
            shared: z.enum(['leave-out', 'include']).default('leave-out'),
            /** Why its documents stay after a request for erasure. Deletion is refused anyway. */
            retain: z.object({ reason }).strict().optional(),
          })
          .strict(),
      )
      .default({}),
    /**
     * `from` names a document of `to`. The documents of `from` belong to whoever the named document belongs
     * to. With `owned: true` the named document belongs to the owner of the one that names it (an address
     * of a customer), unless a document of somebody else names it too.
     */
    references: z
      .array(z.object({ from: end, to: end, owned: z.boolean().default(false) }).strict())
      .max(200)
      .default([]),
    /** Collections without data of people, each with the reason somebody wrote down. */
    notPersonal: z.record(collectionName, reason).default({}),
    /** How many documents of a collection are looked at for the names of its fields. */
    sample: z.number().int().min(1).max(5000).default(200),
    /** How many references in a row are followed from a document of the person. */
    depth: z.number().int().min(1).max(10).default(4),
    /** More documents than this in one collection for one person: said, and the answer is not whole. */
    maxDocuments: z.number().int().min(1).max(1_000_000).default(10_000),
  })
  .strict()
  .superRefine((config, ctx) => {
    const said = new Set([config.subject.collection, ...Object.keys(config.collections)]);
    for (const name of Object.keys(config.notPersonal))
      if (
        said.has(name) ||
        config.references.some((r) => [r.from, r.to].some((e) => e.collection === name))
      )
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['notPersonal', name],
          message:
            'is searched for a person elsewhere in this file, so it cannot be "not personal"',
        });
    if (Object.hasOwn(config.collections, config.subject.collection))
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['collections', config.subject.collection],
        message: 'is the collection of people itself: its documents are found by subject.keys',
      });
  });

export type MongoConfig = z.infer<typeof mongoConfigSchema>;
export type MongoConfigInput = z.input<typeof mongoConfigSchema>;

export function parseMongoConfig(yamlText: string, file?: string): MongoConfig {
  const source = file ?? 'MongoDB config';
  let raw: unknown;
  try {
    raw = parseYamlText(yamlText);
    refuseLongLists(raw);
  } catch (error) {
    throw new StonekeepError('CONFIG', `Cannot parse ${source}: ${errorMessage(error)}`);
  }
  const parsed = mongoConfigSchema.safeParse(raw);
  if (!parsed.success)
    throw new StonekeepError('CONFIG', `Invalid ${source}:\n${formatZodError(parsed.error)}`);
  return parsed.data;
}

export function loadMongoConfig(path: string): MongoConfig {
  const file = resolve(path);
  let text: string;
  try {
    text = readOwnFile(file);
  } catch (error) {
    throw new StonekeepError(
      'CONFIG',
      `Cannot read MongoDB config ${file}: ${errorMessage(error)}`,
    );
  }
  return parseMongoConfig(text, file);
}

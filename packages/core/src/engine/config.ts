import { dirname, isAbsolute, resolve } from 'node:path';
import { isMap, isSeq, parseDocument } from 'yaml';
import { z } from 'zod';
import { StonekeepError, errorMessage } from '../errors.js';
import { readOwnFile, refuseLongLists } from '../json-text.js';
import { formatZodError } from '../rules.js';
import { parseYamlText } from '../yaml-text.js';

export const CONNECTOR_CONFIG_FILENAME = 'stonekeep.connector.yaml';

/** SQL identifiers accepted in config. They are always quoted when used in SQL. */
// PostgreSQL allows any character in a quoted name. A dot and a plus have a meaning of their own here.
const NAME = String.raw`[^\p{Cc}\p{Z}.+](?:[^\p{Cc}.+]*[^\p{Cc}\p{Z}.+])?`;
const ident = z
  .string()
  .max(63)
  .regex(
    new RegExp(`^${NAME}$`, 'u'),
    'must be the name of a table or column (no dot, plus or control character)',
  );
/** A whole key: `user_id`, or `tenant_id+user_id` for a key of two columns. */
/** The name of a whole table may hold a dot too: `"sklep.zam"` in one schema. */
const tableName = z
  .string()
  .min(1)
  .max(63)
  .regex(/^[^\p{Cc}]+$/u, 'must be the name of a table (no control characters)');
const keyRef = z
  .string()
  .regex(
    new RegExp(`^${NAME}(?:\\+${NAME})*$`, 'u'),
    'must be a key column, or "a+b" for a composite key',
  );
const columnRef = z
  .string()
  .regex(new RegExp(`^${NAME}\\.${NAME}$`, 'u'), 'must be "table.column"');
const envName = z
  .string()
  .regex(/^[A-Z_][A-Z0-9_]*$/, 'must be an environment variable name (UPPER_SNAKE_CASE)');
const isoDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'must be YYYY-MM-DD')
  .refine((d) => {
    const t = new Date(`${d}T00:00:00Z`);
    return !Number.isNaN(t.getTime()) && t.toISOString().startsWith(d);
  }, 'must be a real date');
const literal = z.union([z.string(), z.number(), z.null()]);

export const MASK_STRATEGIES = [
  'email',
  'phone',
  'first-name',
  'last-name',
  'full-name',
  'username',
  'ip',
  'street',
  'city',
  'zip',
  'geo',
  'date',
  'number',
  'uuid',
  'token',
  'json-empty',
  'null',
  'keep',
] as const;
export type MaskStrategy = (typeof MASK_STRATEGIES)[number];

const foreignKeySchema = z
  .object({
    /** Column(s) in this table that reference the parent. */
    column: z.union([ident, z.array(ident).min(1)]),
    /** `parent_table.column` (for composite keys list them in the same order). */
    references: z.union([columnRef, z.array(columnRef).min(1)]),
  })
  .strict();

const retainSchema = z
  .object({
    /** Why the rows must be kept (shown in plans and reports). */
    reason: z.string().min(1),
    /**
     * Value written into the columns that link these rows to the subject:
     * `null` (default), a literal (e.g. the id of an "anonymous user" row),
     * or a per-column map.
     */
    reference: z.union([literal, z.record(ident, literal)]).default(null),
    /** Columns holding the subject's personal data that are anonymized in retained rows. */
    anonymize: z.array(ident).default([]),
  })
  .strict();

/** A decision that a column stays although the scanner is not sure that it holds no personal data. */
const keepSchema = z
  .object({
    column: ident,
    /** Why it may stay, for the next person who reads this. No personal data. */
    reason: z.string().trim().min(1),
    /** Day of the statement, and the role that made it. */
    on: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/, 'must be a day, YYYY-MM-DD')
      .optional(),
    by: z.string().trim().min(1).optional(),
  })
  .strict();

const tableSchema = z
  .object({
    /** Override/declare the primary key when the database has none. */
    primaryKey: z.array(ident).min(1).optional(),
    /** Relations not enforced by the database (soft references). */
    foreignKeys: z.array(foreignKeySchema).default([]),
    /** Legal retention: rows are kept and detached from the subject instead of deleted. */
    retain: retainSchema.optional(),
    /** Extra personal-data columns (in addition to the datamap and rules). */
    anonymize: z.array(ident).default([]),
    /** Columns that an anonymization leaves as they are. The report names them. */
    keep: z.array(keepSchema).default([]),
    /**
     * The key(s) that make a row the person's; a composite key is written `a+b`. Rows found through
     * another key are somebody else's: they stay and only that link is cleared. `[]`: no key does.
     */
    owner: z.union([keyRef.transform((c) => [c]), z.array(keyRef)]).optional(),
    /**
     * Her rows that also point at another person. `delete` removes them for both; `keep` leaves them
     * and clears her link. Nobody has to decide while there are none.
     */
    sharedRows: z
      .object({ action: z.enum(['delete', 'keep']), reason: z.string().trim().min(1) })
      .strict()
      .optional(),
    /**
     * Columns that point to rows of another table although nobody declared a key, and whose rows stay
     * when those go. To have them go as well, declare the key in `foreignKeys`.
     */
    keepRows: z.array(keepSchema).default([]),
    /**
     * A copy for the person: what happens to the rows this column makes doubtful. They point at
     * somebody else too, or the column of the person is empty in them. A decision of the controller.
     */
    copyRows: z
      .array(
        z
          .object({
            column: keyRef,
            action: z.enum(['keep', 'leave_out']),
            reason: z.string().trim().min(1),
          })
          .strict(),
      )
      .default([]),
    /**
     * Columns that never hold the number of a person, although the engine cannot tell that from the
     * name. Without it her number found there keeps every request open. Her e-mail, phone and other
     * values that point at her alone are looked for there all the same.
     */
    notPerson: z.array(keepSchema).default([]),
    /**
     * Columns whose e-mails and phones, in rows a key gives to her, are her own (`zamowienia.email_kontaktowy`).
     * Without it they may be anybody's: a parcel to a friend, an address book.
     */
    personContact: z.array(ident).default([]),
    /** Columns of files or of an index for searching that a person looked into: nobody's data there. */
    notSearched: z.array(keepSchema).default([]),
    /** Value for a link that has to be cleared and may not be NULL, e.g. the id of "nobody". */
    placeholder: z.record(ident, z.union([z.string(), z.number()])).default({}),
    /** Looks like accounting or medical records and may be deleted all the same: why. */
    erase: z.string().trim().min(1).optional(),
    /**
     * For how many rows somebody gave an answer that deletes, written by the terminal. With many more
     * rows the question comes back. Without it an answer counts for any number.
     */
    decided: z
      .object({
        on: z.string(),
        owner: z.number().int().optional(),
        sharedRows: z.number().int().optional(),
        erase: z.number().int().optional(),
      })
      .strict()
      .optional(),
    /** Stonekeep never reads or modifies this table for subject operations. */
    exclude: z.boolean().default(false),
  })
  .strict();

export const connectorConfigSchema = z
  .object({
    version: z.literal(1),
    /**
     * `mysql` and `mariadb` are one connector: the server says itself what it is. `sqlite` is one file, whose
     * path is in the variable of `connection.urlEnv`.
     */
    connector: z.enum(['postgres', 'mysql', 'mariadb', 'sqlite']),
    connection: z
      .object({
        /** Env var holding the connection URL. URLs are never stored in config. */
        urlEnv: envName.default('STONEKEEP_DATABASE_URL'),
        schema: ident.default('public'),
        statementTimeoutMs: z.number().int().positive().default(60_000),
        lockTimeoutMs: z.number().int().positive().default(10_000),
        /** For the search of her values outside the plan, all tables together. */
        searchTimeoutMs: z.number().int().positive().default(30_000),
      })
      .strict()
      .default({}),
    subject: z.object({ table: ident, key: ident }).strict(),
    /** Datamap path, relative to this config file. */
    datamap: z.string().min(1).default('stonekeep-datamap.json'),
    /** Merge foreign keys discovered in the database catalog with configured ones. */
    useDatabaseForeignKeys: z.boolean().default(true),
    tables: z.record(tableName, tableSchema).default({}),
    /**
     * Tables that a person looked at: they hold nothing about the people of `subject`. The name
     * (`schema.table` for another schema), why, and the columns the table had then. When the columns
     * change, the decision no longer counts and the table is asked about again.
     */
    unrelatedTables: z
      .record(
        z
          .string()
          .regex(new RegExp(`^${NAME}(?:\\.${NAME})?$`, 'u'), 'must be "table" or "schema.table"'),
        z
          .object({
            reason: z.string().trim().min(1),
            columns: z.array(z.string()).min(1),
            /** Day of the statement, and the role that made it. The report of every case shows both. */
            on: z
              .string()
              .regex(/^\d{4}-\d{2}-\d{2}$/, 'must be a day, YYYY-MM-DD')
              .optional(),
            by: z.string().trim().min(1).optional(),
            /** For a table on another server: where it led then. Elsewhere it says nothing any more. */
            source: z.string().min(1).optional(),
          })
          .strict(),
      )
      .default({}),
    /**
     * External SaaS connectors (Stage 3). Each entry is validated by the
     * plugin named in `type` (see @stonekeep/connectors), not here.
     */
    saas: z
      .array(
        z
          .object({
            type: z.string().regex(/^[a-z][a-z0-9-]*$/, 'plugin type must be lowercase kebab-case'),
            name: z
              .string()
              .regex(/^[a-z][a-z0-9_-]*$/)
              .optional(),
          })
          .passthrough(),
      )
      .default([]),
    /**
     * Approved reasons to keep records after an erasure request. Without one, retained records keep
     * the request open. Stonekeep checks that an approval exists, not whether it is legally right.
     */
    retentionApprovals: z
      .array(
        z
          .object({
            /** `postgres` or the connector name. */
            connector: z.string().regex(/^[a-z][a-z0-9_-]*$/),
            /**
             * Table name or the connector's resource, e.g. `invoices` or `order`.
             * `trigger-table:<schema.table>` also lets a trigger write into that one table during a
             * deletion; without it such a deletion is rolled back.
             */
            resource: z.string().trim().min(1),
            /** Where the basis is documented. No personal data. */
            reference: z.string().trim().min(1),
            /** Role that approved it, e.g. `właściciel sklepu`: the controller decides, the IOD advises. Not a person's name. */
            approvedBy: z.string().trim().min(1),
            approvedOn: isoDate,
            reviewBy: isoDate.optional(),
          })
          .strict(),
      )
      .default([]),
    /**
     * Retention rules of the customer (the file of `stonekeep retention plan`), relative to this
     * config. When set, `delete` refuses what a rule does not allow yet.
     */
    retention: z
      .object({ rules: z.string().min(1) })
      .strict()
      .optional(),
    /** Consent ledger (Stage 4). When set, deletions record an erasure event. */
    consent: z
      .object({
        /** SQLite ledger path, relative to this config file. */
        ledger: z.string().min(1).default('stonekeep-consent.db'),
        /** Env var holding the ledger HMAC secret (>= 32 chars). */
        secretEnv: envName.default('STONEKEEP_LEDGER_SECRET'),
      })
      .strict()
      .optional(),
    mask: z
      .object({
        sourceUrlEnv: envName.default('STONEKEEP_SOURCE_DATABASE_URL'),
        targetUrlEnv: envName.default('STONEKEEP_TARGET_DATABASE_URL'),
        /** Env var with the HMAC secret that seeds deterministic fake data. */
        secretEnv: envName.default('STONEKEEP_MASK_SECRET'),
        batchSize: z.number().int().min(1).max(10_000).default(500),
        /** Explicit strategy per column; `keep` opts a column out of masking. */
        columns: z.record(columnRef, z.enum(MASK_STRATEGIES)).default({}),
        /** Tables that are not copied to the target at all. */
        skipTables: z.array(ident).default([]),
      })
      .strict()
      .default({}),
  })
  .strict()
  .superRefine((cfg, ctx) => {
    for (const [name, t] of Object.entries(cfg.tables)) {
      if (t.retain && t.erase !== undefined)
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['tables', name, 'erase'],
          message: 'a table is either retained or erased',
        });
      const cleared = new Set([...t.anonymize, ...(t.retain?.anonymize ?? [])]);
      for (const { column } of t.keep)
        if (cleared.has(column))
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ['tables', name, 'keep'],
            message: `"${column}" is also listed under anonymize`,
          });
    }
    const subjectTable = cfg.tables[cfg.subject.table];
    if (subjectTable?.retain) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['tables', cfg.subject.table, 'retain'],
        message: 'the subject table itself cannot be retained',
      });
    }
    if (subjectTable?.exclude === true) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['tables', cfg.subject.table, 'exclude'],
        message: 'the subject table cannot be excluded',
      });
    }
  });

export type ConnectorConfigInput = z.input<typeof connectorConfigSchema>;
export type ConnectorConfig = z.output<typeof connectorConfigSchema>;
export type TableConfig = z.output<typeof tableSchema>;
/** Settings of a table nothing was written about. */
export const emptyTable = (): TableConfig => tableSchema.parse({});
export type RetainConfig = z.output<typeof retainSchema>;

export interface LoadedConnectorConfig {
  config: ConnectorConfig;
  /** Absolute path of the YAML file (or undefined when parsed from a string). */
  file: string | undefined;
  /** Absolute datamap path resolved relative to the config file. */
  datamapPath: string;
  /** Absolute consent ledger path, when `consent` is configured. */
  ledgerPath: string | undefined;
  /** Absolute path of the retention rules, when `retention` is configured. */
  retentionRulesPath?: string;
}

/**
 * A config of another format version is not a damaged one: say which version this program reads and
 * what to do, in Polish too, instead of schema messages about a literal and keys it does not know.
 */
function otherVersion(raw: unknown, source: string): StonekeepError | undefined {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return undefined;
  const version = (raw as { version?: unknown }).version;
  if (version === 1) return undefined;
  const found =
    version === undefined
      ? 'has no version'
      : `has version ${JSON.stringify(version).slice(0, 40)}`;
  return new StonekeepError(
    'CONFIG',
    `Invalid connector config ${source}: it ${found}; this Stonekeep reads only version 1. ` +
      'Update Stonekeep if the file comes from a newer one; otherwise set `version: 1` and run ' +
      '`stonekeep delete` without --apply to see the plan and the questions. ' +
      `(Konfiguracja konektora ${version === undefined ? 'nie ma wersji' : 'ma inną wersję'}, a ten program czyta tylko wersję 1. ` +
      'Jeśli plik pochodzi z nowszej wersji Stonekeep, zaktualizuj program; w innym razie wpisz „version: 1” ' +
      'i uruchom „stonekeep delete” bez --apply, żeby zobaczyć plan i pytania.)',
  );
}

export function parseConnectorConfig(yamlText: string, file?: string): LoadedConnectorConfig {
  let raw: unknown;
  try {
    raw = parseYamlText(yamlText);
    refuseLongLists(raw);
  } catch (error) {
    throw new StonekeepError(
      'CONFIG',
      `Cannot parse ${file ?? 'connector config'}: ${errorMessage(error)}`,
    );
  }
  const other = otherVersion(raw, file ?? 'connector config');
  if (other) throw other;
  const parsed = connectorConfigSchema.safeParse(raw);
  if (!parsed.success) {
    throw new StonekeepError(
      'CONFIG',
      `Invalid connector config${file !== undefined ? ` ${file}` : ''}:\n${formatZodError(parsed.error)}`,
    );
  }
  const base = file !== undefined ? dirname(file) : process.cwd();
  const rel = (p: string): string => (isAbsolute(p) ? p : resolve(base, p));
  const ledgerPath = parsed.data.consent ? rel(parsed.data.consent.ledger) : undefined;
  const rules = parsed.data.retention?.rules;
  return {
    config: parsed.data,
    file,
    datamapPath: rel(parsed.data.datamap),
    ledgerPath,
    ...(rules !== undefined ? { retentionRulesPath: rel(rules) } : {}),
  };
}

export interface DecidedFor {
  rows: number;
  on: string;
}

/** An answer of a person to a question of the dry run, as it is kept in the config. */
export type ConfigDecision =
  /** The key column(s) that say whose a row is; `[]`: none does. */
  | { table: string; owner: readonly string[]; decided?: DecidedFor }
  | {
      table: string;
      sharedRows: { action: 'delete' | 'keep'; reason: string };
      decided?: DecidedFor;
    }
  /** `null`: an answer given before other answers made more rows hers. It is asked again. */
  | { table: string; sharedRows: null }
  | { table: string; retain: string }
  | { table: string; erase: string; decided?: DecidedFor }
  /** `null`: an earlier answer that does not hold any more is taken out. */
  | {
      table: string;
      unrelated: {
        reason: string;
        columns: readonly string[];
        on?: string;
        by?: string;
        source?: string;
      } | null;
    }
  | { table: string; link: { column: string; references: string } }
  /** Put the rows of this column into a copy or leave them out. */
  | {
      table: string;
      copyRows: { column: string; action: 'keep' | 'leave_out'; reason: string };
    }
  /** Rows that point to rows of hers through this column stay. */
  | { table: string; keepRows: { column: string; reason: string } }
  /** Nobody can look into this column, and a person says that it holds nobody's data. */
  | { table: string; notSearched: { column: string; reason: string; on?: string; by?: string } }
  /** This column never holds the number of a person. */
  | { table: string; notPerson: { column: string; reason: string } }
  /** What an anonymization leaves of the person, because kept records need it, or clears all the same. */
  | { table: string; keep: readonly { column: string; reason: string }[] }
  | { table: string; anonymize: readonly string[] };

/** The text of a config with the answers written in. Comments and the order of keys stay. */
export function withDecisions(yamlText: string, decisions: readonly ConfigDecision[]): string {
  const doc = parseDocument(yamlText);
  const map = (path: string[]): void => {
    if (!isMap(doc.getIn(path, true))) doc.setIn(path, doc.createNode({}));
  };
  for (const d of decisions) {
    if ('unrelated' in d) {
      const { unrelated } = d;
      if (unrelated === null) {
        doc.deleteIn(['unrelatedTables', d.table]);
        const left = doc.getIn(['unrelatedTables'], true);
        if (isMap(left) && left.items.length === 0) doc.deleteIn(['unrelatedTables']);
        continue;
      }
      map(['unrelatedTables']);
      doc.setIn(
        ['unrelatedTables', d.table],
        doc.createNode({
          reason: unrelated.reason,
          ...(unrelated.on !== undefined ? { on: unrelated.on } : {}),
          ...(unrelated.by !== undefined ? { by: unrelated.by } : {}),
          ...(unrelated.source !== undefined ? { source: unrelated.source } : {}),
          columns: [...unrelated.columns],
        }),
      );
      continue;
    }
    if ('sharedRows' in d && d.sharedRows === null) {
      doc.deleteIn(['tables', d.table, 'sharedRows']);
      doc.deleteIn(['tables', d.table, 'decided', 'sharedRows']);
      continue;
    }
    map(['tables']);
    map(['tables', d.table]);
    const at = (key: string): string[] => ['tables', d.table, key];
    const answer =
      'owner' in d
        ? 'owner'
        : 'sharedRows' in d
          ? 'sharedRows'
          : 'erase' in d
            ? 'erase'
            : undefined;
    if (answer !== undefined && 'decided' in d) {
      map(at('decided'));
      doc.setIn([...at('decided'), 'on'], d.decided.on);
      doc.setIn([...at('decided'), answer], d.decided.rows);
    }
    if ('owner' in d) doc.setIn(at('owner'), doc.createNode([...d.owner], { flow: true }));
    else if ('sharedRows' in d) doc.setIn(at('sharedRows'), doc.createNode(d.sharedRows));
    else if ('retain' in d) doc.setIn(at('retain'), doc.createNode({ reason: d.retain }));
    else if ('erase' in d) doc.setIn(at('erase'), d.erase);
    else if ('copyRows' in d) {
      const list = doc.getIn(at('copyRows'), true);
      const same = isSeq(list)
        ? list.items.findIndex((x) => isMap(x) && x.get('column') === d.copyRows.column)
        : -1;
      if (same >= 0) doc.setIn([...at('copyRows'), same], doc.createNode(d.copyRows));
      else if (isSeq(list)) doc.addIn(at('copyRows'), doc.createNode(d.copyRows));
      else doc.setIn(at('copyRows'), doc.createNode([d.copyRows]));
    } else if ('keepRows' in d) {
      if (doc.hasIn(at('keepRows'))) doc.addIn(at('keepRows'), doc.createNode(d.keepRows));
      else doc.setIn(at('keepRows'), doc.createNode([d.keepRows]));
    } else if ('notSearched' in d) {
      if (doc.hasIn(at('notSearched'))) doc.addIn(at('notSearched'), doc.createNode(d.notSearched));
      else doc.setIn(at('notSearched'), doc.createNode([d.notSearched]));
    } else if ('notPerson' in d) {
      if (doc.hasIn(at('notPerson'))) doc.addIn(at('notPerson'), doc.createNode(d.notPerson));
      else doc.setIn(at('notPerson'), doc.createNode([d.notPerson]));
    } else if ('keep' in d) {
      if (!isSeq(doc.getIn(at('keep'), true))) doc.setIn(at('keep'), doc.createNode([]));
      for (const one of d.keep) doc.addIn(at('keep'), doc.createNode(one));
    } else if ('anonymize' in d) {
      if (!isSeq(doc.getIn(at('anonymize'), true)))
        doc.setIn(at('anonymize'), doc.createNode([], { flow: true }));
      for (const one of d.anonymize) doc.addIn(at('anonymize'), one);
    } else if (doc.hasIn(at('foreignKeys'))) doc.addIn(at('foreignKeys'), doc.createNode(d.link));
    else doc.setIn(at('foreignKeys'), doc.createNode([d.link]));
  }
  const text = doc.toString({ lineWidth: 0 });
  parseConnectorConfig(text);
  return text;
}

/**
 * What it names (the map, the rules, the ledger) may lie anywhere. The owner of the database writes this
 * file and runs `delete` with it, often outside of the project. Nothing that looks at a foreign project
 * follows it: `scan`, `check`, `pr` and `wydanie` read its text only, and the MCP server checks each path.
 */
export function loadConnectorConfig(path: string): LoadedConnectorConfig {
  const file = resolve(path);
  let text: string;
  try {
    text = readOwnFile(file);
  } catch (error) {
    throw new StonekeepError(
      'CONFIG',
      `Cannot read connector config ${file}: ${errorMessage(error)}`,
    );
  }
  return parseConnectorConfig(text, file);
}

/** Normalized foreign key from config: `{ columns, refTable, refColumns }`. */
export function configForeignKeys(
  config: ConnectorConfig,
): { table: string; columns: string[]; refTable: string; refColumns: string[] }[] {
  const out: { table: string; columns: string[]; refTable: string; refColumns: string[] }[] = [];
  for (const [table, t] of Object.entries(config.tables)) {
    for (const fk of t.foreignKeys) {
      const columns = Array.isArray(fk.column) ? fk.column : [fk.column];
      const refs = Array.isArray(fk.references) ? fk.references : [fk.references];
      const refTables = new Set(refs.map((r) => r.split('.')[0] ?? ''));
      if (refTables.size !== 1 || refs.length !== columns.length) {
        throw new StonekeepError(
          'CONFIG',
          `tables.${table}.foreignKeys: "references" must name one parent table with one column per local column`,
        );
      }
      out.push({
        table,
        columns,
        refTable: [...refTables][0] ?? '',
        refColumns: refs.map((r) => r.split('.')[1] ?? ''),
      });
    }
  }
  return out;
}

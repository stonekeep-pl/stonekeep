import { existsSync, readFileSync } from 'node:fs';
import { isAbsolute, resolve } from 'node:path';
import { z } from 'zod';
import { StonekeepError, errorMessage } from './errors.js';
import { flowsConfigSchema, type FlowsConfigInput } from './flows/config.js';
import {
  categorySchema,
  compileRuleSet,
  formatZodError,
  loadDefaultRules,
  readRulesFile,
  type RuleSet,
} from './rules.js';

export const CONFIG_FILENAME = 'stonekeep.config.json';
/** What `stonekeep migracja --apply` keeps of the files it changes. */
export const MIGRATION_BACKUP_FILENAME = 'stonekeep-mapa-kopia.json';
export const DEFAULT_DATAMAP_FILENAME = 'stonekeep-datamap.json';

const overrideSchema = z
  .object({
    /** Force a category for this field (it is then treated as mapped). */
    category: categorySchema.optional(),
    /** Reviewed and confirmed NOT personal data: drop it from the datamap. */
    ignore: z.boolean().optional(),
    /** Free-text justification for reviewers. Must not contain personal data. */
    note: z.string().optional(),
  })
  .strict()
  .refine((o) => o.category !== undefined || o.ignore === true, {
    message: 'an override needs either "category" or "ignore": true',
  });

/** The map is committed and shown in reports: one line, and no mailbox of a person. */
const nameSchema = z.string().regex(/^[^\p{Cc}@]{1,120}$/u);

/** `wizyty.{wywiad, uwagi}` -> `wizyty.wywiad`, `wizyty.uwagi`. Any other id is itself. */
export function idsOfKey(key: string): string[] {
  const [, table, columns] = /^(.+)\{([^{}]+)\}$/.exec(key) ?? [];
  if (table === undefined || columns === undefined) return [key];
  return columns.split(',').map((c) => table + c.trim());
}

/** A decision about one column is stronger than one about several. */
function expandKeys<T>(overrides: Record<string, T>): Record<string, T> {
  const all = Object.entries(overrides).map(([key, o]) => [idsOfKey(key), o, key] as const);
  return Object.fromEntries([
    ...all.filter(([ids, , key]) => ids[0] !== key).flatMap(([ids, o]) => ids.map((id) => [id, o])),
    ...all.filter(([ids, , key]) => ids[0] === key).map(([, o, key]) => [key, o]),
  ]) as Record<string, T>;
}

export const configSchema = z
  .object({
    $schema: z.string().optional(),
    /** Path of the datamap, relative to the scan root. */
    datamap: z.string().min(1).default(DEFAULT_DATAMAP_FILENAME),
    /** Replace the built-in rules with this rules file (relative to the scan root). */
    rulesFile: z.string().min(1).optional(),
    /** Extra rules appended to (or replacing, by id) the active rules. */
    extraRules: z.array(z.unknown()).default([]),
    /** Fields scoring below this confidence are not reported. */
    minConfidence: z.number().min(0).max(1).default(0.5),
    /** Glob patterns (relative to the scan root) to skip. */
    exclude: z.array(z.string().min(1)).default([]),
    /** Per-field decisions keyed by datamap id (`Entity.field`). */
    /** `users.handle`, or several columns of a table: `wizyty.{wywiad,uwagi}`. */
    overrides: z.record(z.string().min(1), overrideSchema).default({}).transform(expandKeys),
    /** Whose project this is. Written into the data map; a map with another name is refused. */
    organization: nameSchema.optional(),
    project: nameSchema.optional(),
    /** Of what `scan` and `check` say; `--lang` is stronger. Polish without it. */
    language: z.enum(['pl', 'en']).optional(),
    /**
     * Several databases or projects in one repository: a name and the files of each. Fields of
     * `panel` get ids such as `panel/users.email`. The first match counts.
     */
    sources: z
      .record(z.string().regex(/^[a-z0-9_-]+$/), z.array(z.string().min(1)).min(1))
      .default({}),
    /** Optional data-flow analysis (`stonekeep flows`). Not used by `scan` and `check`. */
    flows: flowsConfigSchema.optional(),
    /**
     * `allow`: data of the company itself that may stand in a file for the agency panel, e.g. its tax
     * number, and why. Exactly these values, and never one of the person the file is about.
     */
    panel: z
      .object({
        allow: z.record(z.string().trim().min(5).max(200), z.string().trim().min(3).max(200)),
      })
      .strict()
      .optional(),
  })
  .strict();

export type StonekeepConfigInput = z.input<typeof configSchema>;
export type FieldOverride = z.output<typeof overrideSchema>;

export interface ResolvedConfig {
  /** Absolute scan root. */
  root: string;
  /** Absolute path of the config file, if one was loaded. */
  configFile: string | undefined;
  /** Absolute datamap path. */
  datamapPath: string;
  minConfidence: number;
  exclude: string[];
  overrides: Record<string, FieldOverride>;
  ruleSet: RuleSet;
  organization?: string | undefined;
  project?: string | undefined;
  language?: 'pl' | 'en' | undefined;
  /** Name of a data source -> globs of its files. */
  sources: Record<string, string[]>;
  /** Section `flows`, when the project has one. */
  flows?: FlowsConfigInput;
  /** Own data of the company that may go to the agency panel -> why. */
  panelAllow: Record<string, string>;
}

export interface LoadConfigOptions {
  /** Explicit config path (absolute or relative to cwd). Must exist if given. */
  configPath?: string | undefined;
  /** Explicit datamap path (absolute or relative to cwd); overrides the config value. */
  datamapPath?: string | undefined;
}

export function resolveConfig(root: string, raw: unknown, configFile?: string): ResolvedConfig {
  const parsed = configSchema.safeParse(raw);
  if (!parsed.success) {
    throw new StonekeepError(
      'CONFIG',
      `Invalid config ${configFile ?? '(inline)'}:\n${formatZodError(parsed.error)}`,
    );
  }
  const cfg = parsed.data;
  const absRoot = resolve(root);
  const rulesFile =
    cfg.rulesFile === undefined
      ? loadDefaultRules()
      : readRulesFile(resolve(absRoot, cfg.rulesFile));
  return {
    root: absRoot,
    configFile,
    datamapPath: isAbsolute(cfg.datamap) ? cfg.datamap : resolve(absRoot, cfg.datamap),
    minConfidence: cfg.minConfidence,
    exclude: cfg.exclude,
    overrides: cfg.overrides,
    ruleSet: compileRuleSet(rulesFile, cfg.extraRules),
    organization: cfg.organization,
    project: cfg.project,
    language: cfg.language,
    sources: cfg.sources,
    ...(cfg.flows !== undefined ? { flows: cfg.flows } : {}),
    panelAllow: cfg.panel?.allow ?? {},
  };
}

/** Load `stonekeep.config.json` from `root` (optional) or an explicit path (required). */
/** The parser's own message quotes the file, which may hold a pasted address or key. */
function jsonErrorPlace(error: unknown): string {
  const at = /position (\d+)/.exec(errorMessage(error))?.[1];
  return `not valid JSON${at !== undefined ? ` (near character ${at})` : ''}`;
}

export function loadConfig(root: string, options: LoadConfigOptions = {}): ResolvedConfig {
  const absRoot = resolve(root);
  const configFile =
    options.configPath !== undefined
      ? resolve(options.configPath)
      : resolve(absRoot, CONFIG_FILENAME);

  let raw: unknown = {};
  let loadedFrom: string | undefined;
  if (existsSync(configFile)) {
    try {
      raw = JSON.parse(readFileSync(configFile, 'utf8'));
    } catch (error) {
      throw new StonekeepError('CONFIG', `Cannot parse ${configFile}: ${jsonErrorPlace(error)}`);
    }
    loadedFrom = configFile;
  } else if (options.configPath !== undefined) {
    throw new StonekeepError('CONFIG', `Config file not found: ${configFile}`);
  }

  const resolved = resolveConfig(absRoot, raw, loadedFrom);
  if (options.datamapPath !== undefined) {
    return { ...resolved, datamapPath: resolve(options.datamapPath) };
  }
  return resolved;
}

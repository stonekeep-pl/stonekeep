import { existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { z } from 'zod';
import { StonekeepError } from './errors.js';
import { flowsConfigSchema, type FlowsConfigInput } from './flows/config.js';
import { readJson } from './json-text.js';
import { insideProject, leavesByLink } from './project-path.js';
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

/** What to do instead, for the two files that the config may name. */
const ELSEWHERE = {
  datamap: {
    pl: 'Jeśli mapa ma leżeć obok projektu, podaj ją w poleceniu, np. „stonekeep scan --datamap <plik>” (tak samo check, flows, pr, wydanie, ropa, porady, dokumenty, policy, migracja i przejrzystosc)',
    en: 'To keep the map next to the project, name it in the command, e.g. `stonekeep scan --datamap <file>` (also check, flows, pr, wydanie, ropa, porady, dokumenty, policy, migracja and przejrzystosc)',
  },
  rulesFile: {
    pl: 'Skopiuj reguły do projektu. Jeśli wspólne ustawienia leżą obok projektu, podaj je przez „--config <plik>”: taki plik może wskazywać też pliki ze swojego folderu',
    en: 'Copy the rules into the project. When shared settings lie next to the project, name them with `--config <file>`: such a file may also name files of its own folder',
  },
} as const;

/** Whoever wrote the project must not choose which other files of this computer are read or written. */
function fileOfConfig(
  key: keyof typeof ELSEWHERE,
  written: string,
  folders: readonly string[],
  language: 'pl' | 'en' = 'pl',
): string {
  const file = insideProject(folders, written);
  if (file !== undefined) return file;
  // by its name it is in the project: a link leads it out, and the settings may not even name it
  if (leavesByLink(folders, written))
    throw new StonekeepError(
      'CONFIG',
      language === 'en'
        ? `${written} (${key}) is a link in the project that leads outside of it, to another folder or a device. A file of the project may not lead out of its folder through a link: put a regular file in its place. ${ELSEWHERE[key].en}.`
        : `${written} (${key}) jest w projekcie dowiązaniem, które prowadzi poza projekt: do innego folderu albo do urządzenia. Plik projektu nie może prowadzić przez dowiązanie poza swój folder: postaw w tym miejscu zwykły plik. ${ELSEWHERE[key].pl}.`,
    );
  throw new StonekeepError(
    'CONFIG',
    language === 'en'
      ? `"${key}" in ${CONFIG_FILENAME} names a file outside the project: ${written}. A file of the project may only name files in its own folder, also behind links. ${ELSEWHERE[key].en}.`
      : `„${key}” w ${CONFIG_FILENAME} wskazuje plik poza projektem: ${written}. Plik projektu może wskazywać tylko pliki w jego folderze, także po rozwinięciu dowiązań. ${ELSEWHERE[key].pl}.`,
  );
}

export function resolveConfig(
  root: string,
  raw: unknown,
  configFile?: string,
  options: LoadConfigOptions = {},
): ResolvedConfig {
  const parsed = configSchema.safeParse(raw);
  if (!parsed.success) {
    throw new StonekeepError(
      'CONFIG',
      `Invalid config ${configFile ?? '(inline)'}:\n${formatZodError(parsed.error)}`,
    );
  }
  const cfg = parsed.data;
  const absRoot = resolve(root);
  // settings that a person named, next to the project, are a folder of the person's too
  const own = options.configPath === undefined ? [] : [dirname(resolve(options.configPath))];
  const folders = [absRoot, ...own];
  const rulesFile =
    cfg.rulesFile === undefined
      ? loadDefaultRules()
      : readRulesFile(fileOfConfig('rulesFile', cfg.rulesFile, folders, cfg.language));
  return {
    root: absRoot,
    configFile,
    datamapPath:
      options.datamapPath !== undefined
        ? resolve(options.datamapPath)
        : fileOfConfig('datamap', cfg.datamap, folders, cfg.language),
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
export function loadConfig(root: string, options: LoadConfigOptions = {}): ResolvedConfig {
  const absRoot = resolve(root);
  const configFile =
    options.configPath !== undefined
      ? resolve(options.configPath)
      : resolve(absRoot, CONFIG_FILENAME);

  let raw: unknown = {};
  let loadedFrom: string | undefined;
  if (existsSync(configFile)) {
    raw = readJson(configFile, 'CONFIG', 'Cannot parse');
    loadedFrom = configFile;
  } else if (options.configPath !== undefined) {
    throw new StonekeepError('CONFIG', `Config file not found: ${configFile}`);
  }

  return resolveConfig(absRoot, raw, loadedFrom, options);
}

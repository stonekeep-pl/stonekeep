import { existsSync, lstatSync, readFileSync, realpathSync, statSync } from 'node:fs';
import {
  basename,
  dirname,
  extname,
  isAbsolute,
  join,
  parse,
  relative,
  resolve,
  sep,
} from 'node:path';
import {
  CONFIG_FILENAME,
  StonekeepError,
  configSchema,
  errorMessage,
  loadConfig,
  parseDataMap,
  refuseLargeFile,
  refuseLongLists,
  ruleSchema,
  rulesFileSchema,
  type ResolvedConfig,
} from '@stonekeep/core';
import {
  connectorConfigSchema,
  loadEngineContext,
  parseConnectorConfig,
  type ConnectorConfig,
  type EngineContext,
} from '@stonekeep/core/engine';
import { YAMLParseError, parse as parseYaml } from 'yaml';
import { assertValid } from './issues.js';

function within(root: string, path: string): boolean {
  const rel = relative(root, path);
  return rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel);
}

function errorCode(error: unknown): string | undefined {
  const code = error instanceof Error && 'code' in error ? error.code : undefined;
  return typeof code === 'string' && /^[A-Z0-9_]{1,40}$/.test(code) ? code : undefined;
}

/** Physical location of a path: links are followed, missing trailing parts are kept as written. */
function realOf(path: string): string {
  const missing: string[] = [];
  for (let p = path; ; p = dirname(p)) {
    try {
      return join(realpathSync(p), ...missing);
    } catch (error) {
      const code = errorCode(error);
      // A link to nowhere exists itself, so its target cannot be checked: refuse it.
      const absent =
        (code === 'ENOENT' || code === 'ENOTDIR') &&
        lstatSync(p, { throwIfNoEntry: false }) === undefined;
      if (!absent || dirname(p) === p)
        throw new StonekeepError('SAFETY', 'Path cannot be resolved inside the workspace');
      missing.unshift(basename(p));
    }
  }
}

/**
 * The directory the server may read. Every path goes through `resolve`, including those that come
 * from config files: a cloned repository controls them as much as the model controls arguments.
 */
export class Workspace {
  private readonly root: string;
  private readonly realRoot: string;

  constructor(cwd: string) {
    this.root = resolve(cwd);
    this.realRoot = realpathSync(this.root);
  }

  /** Absolute path, refused when it is outside the workspace by name or through a link. */
  resolve(path: string, base = this.root): string {
    const abs = resolve(base, path);
    // By name first: merely looking at a UNC path contacts another machine.
    if (!within(this.root, abs) && !within(this.realRoot, abs)) this.refuse();
    if (!within(this.realRoot, realOf(abs))) this.refuse();
    return abs;
  }

  private refuse(): never {
    throw new StonekeepError(
      'SAFETY',
      'Path is outside the workspace (given directly, through a link or in a config file). ' +
        'The workspace is the directory the server was started in.',
    );
  }

  /** Path for messages and results: relative to the workspace. */
  relative(abs: string): string {
    return relative(within(this.root, abs) ? this.root : this.realRoot, abs) || '.';
  }

  isSameFile(a: string, b: string): boolean {
    try {
      return relative(realOf(resolve(this.root, a)), realOf(resolve(this.root, b))) === '';
    } catch {
      return false;
    }
  }

  /** Remove the location of the workspace (it usually contains a user name) from a message. */
  redact(text: string): string {
    let out = text;
    for (const root of new Set([this.root, this.realRoot])) {
      if (root === parse(root).root) continue;
      out = out.replaceAll(root, '.').replaceAll(root.split(sep).join('/'), '.');
    }
    return out;
  }

  directory(path: string | undefined): string {
    const abs = this.resolve(path ?? '.');
    if (statSync(abs, { throwIfNoEntry: false })?.isDirectory() !== true)
      throw new StonekeepError('IO', `Not a directory: ${this.relative(abs)}`);
    return abs;
  }

  private read(file: string): string {
    this.within(file, () => refuseLargeFile(file));
    try {
      return readFileSync(file, 'utf8');
    } catch (error) {
      throw new StonekeepError(
        'IO',
        `Cannot read ${this.relative(file)} (${errorCode(error) ?? 'error'})`,
      );
    }
  }

  /** The limits of the command line, whose words for them hold nothing of the file. */
  private within(file: string, check: () => void): void {
    try {
      check();
    } catch (error) {
      if (errorCode(error) !== undefined) return; // whoever reads it says what is wrong with the place
      throw new StonekeepError('CONFIG', `${this.relative(file)} is ${errorMessage(error)}`);
    }
  }

  /**
   * Parse a JSON file the core is about to read. `JSON.parse` quotes the text it fails on, so a
   * config that points `datamap` at `.env` would otherwise show the start of that file.
   */
  private checkedJson(file: string): unknown {
    if (!existsSync(file)) return undefined;
    const text = this.read(file);
    let value: unknown;
    try {
      value = JSON.parse(text);
    } catch {
      throw new StonekeepError('CONFIG', `${this.relative(file)} is not valid JSON`);
    }
    this.within(file, () => refuseLongLists(value));
    return value;
  }

  /** `loadConfig` for a directory, after checking every file it names. */
  loadScanConfig(dir: string): ResolvedConfig {
    const file = this.resolve(CONFIG_FILENAME, dir);
    const raw = this.checkedJson(file) ?? {};
    assertValid(configSchema, raw, this.relative(file));
    const { rulesFile, extraRules, datamap } = configSchema.parse(raw);
    this.resolve(datamap, dir);
    extraRules.forEach((rule, i) => {
      assertValid(ruleSchema, rule, `${this.relative(file)}: extraRules[${i}]`);
    });
    if (rulesFile !== undefined) {
      const rules = this.resolve(rulesFile, dir);
      assertValid(rulesFileSchema, this.checkedJson(rules), this.relative(rules));
    }
    let config: ResolvedConfig;
    try {
      config = loadConfig(dir);
    } catch (error) {
      // a file inside of the workspace and outside of this project: the core names it and how to go on
      if (error instanceof StonekeepError && error.code === 'CONFIG') throw error;
      // Everything else was checked above, and the core's message quotes the pattern.
      throw new StonekeepError(
        'RULES',
        `A rule used by ${this.relative(file)} has an invalid regular expression`,
      );
    }
    this.checkDataMap(this.resolve(config.datamapPath));
    return config;
  }

  private checkDataMap(file: string): void {
    const json = this.checkedJson(file);
    if (json === undefined) return;
    try {
      parseDataMap(json, '');
    } catch {
      throw new StonekeepError(
        'DATAMAP',
        `${this.relative(file)} is not a valid datamap. Run \`stonekeep check\` locally for details.`,
      );
    }
  }

  /** Whether a path written in a file of `dir` stays in the workspace. */
  contains(path: string, dir: string): boolean {
    try {
      this.resolve(path, dir);
      return true;
    } catch {
      return false;
    }
  }

  /** Path of a connector config. Only YAML files: the tools are not a way to read other files. */
  connectorFile(path: string): string {
    const file = this.resolve(path);
    if (!['.yaml', '.yml'].includes(extname(file).toLowerCase()))
      throw new StonekeepError('CONFIG', 'The connector config must be a .yaml or .yml file');
    return file;
  }

  /**
   * Read and validate a connector config. `undefined` when it is empty or does not exist. Any
   * other YAML file (compose files, Kubernetes secrets) fails validation and is never returned.
   */
  readConnector(
    file: string,
  ): { text: string; raw: Record<string, unknown>; config: ConnectorConfig } | undefined {
    if (!existsSync(file)) return undefined;
    const text = this.read(file);
    let raw: unknown;
    try {
      raw = parseYaml(text);
    } catch (error) {
      // The parser's own message contains the offending source lines.
      const line = error instanceof YAMLParseError ? error.linePos?.[0].line : undefined;
      throw new StonekeepError(
        'CONFIG',
        `${this.relative(file)} is not valid YAML${line !== undefined ? ` (line ${line})` : ''}`,
      );
    }
    if (raw === null || raw === undefined) return undefined;
    this.within(file, () => refuseLongLists(raw));
    assertValid(connectorConfigSchema, raw, this.relative(file));
    const { config } = parseConnectorConfig(text, file);
    return { text, raw: raw as Record<string, unknown>, config };
  }

  /** `loadEngineContext`, after checking every file it reads. */
  loadEngine(file: string): EngineContext {
    const connector = this.readConnector(file);
    if (!connector)
      throw new StonekeepError('CONFIG', `Connector config not found: ${this.relative(file)}`);
    this.loadScanConfig(dirname(file));
    this.checkDataMap(this.resolve(connector.config.datamap, dirname(file)));
    return loadEngineContext(file);
  }
}

/**
 * Error text for the client. Files are validated here before the core reads them (see `issues.ts`).
 * The core puts details that quote a file on further lines, so only the first line is passed on.
 * Any other error is reduced to its type: its message may hold anything.
 */
export function safeMessage(error: unknown, workspace: Workspace): string {
  if (
    error instanceof StonekeepError ||
    (error instanceof Error && error.name === 'PrivacyGuardError')
  )
    return workspace.redact(error.message.split('\n', 1)[0] ?? '');
  const code = errorCode(error);
  return `Unexpected ${error instanceof Error ? error.name : 'error'}${code ? ` (${code})` : ''}`;
}

/**
 * TypeScript and JavaScript front end: lowers syntax trees into the intermediate language.
 *
 * The compiler API of the optional `typescript` package parses the files and says which declaration a
 * name belongs to. Types are not checked, no library or package is opened and nothing is executed.
 * Imports between files of the project are resolved here, with the aliases of `tsconfig.json` and the
 * names of workspace packages.
 */
import { isComponentFile } from '../../changes/component.js';
import { holdsCode } from '../analyse.js';
import { foreignForms, addresses, addressPieces, hostOf } from './address.js';
import { serviceOfPackage } from './services.js';
import { isSelect, readSql, SQL_HOLE } from './sql-read.js';
import { DECLARATIONS } from './files.js';
import { ADDRESS_PROPS, OPENED } from './exits.js';
import { own } from './own.js';
import type ts from 'typescript';
import { eventKey, queueKey } from './channels.js';
import { regexSays } from './cuts.js';
import { NO_ASIDE, unusedInProject, type Aside } from './unused.js';
import { FlowBudgetError } from '../internal.js';
import type { TypeScript } from '../internal.js';
import type { FlowConfigWarning } from '../types.js';
import type {
  Arg,
  Cls,
  Expr,
  Fn,
  Lang,
  ObjProp,
  Param,
  ParamHint,
  Pattern,
  Pos,
  Program,
  Stmt,
} from './ir.js';

/** Names of calls that hand a query to a database: only there a query kept under a name is looked up. */
const ASKS_DATABASE =
  /quer|sql|exec|select|fetch|raw|prepare|^(run|all|get|one|many|any|oneOrNone|manyOrNone|none|unsafe|db)$/i;

export interface SourceText {
  file: string;
  text: string;
}

export interface TsFrontOptions {
  /** See `withTemplate` of `analyse.ts`. */
  sentBy?: ReadonlyMap<string, ReadonlyMap<number, string>> | undefined;
  /** Components whose text holds more than their script: the script alone. */
  scriptOf?: ReadonlyMap<string, string> | undefined;
  ts: TypeScript;
  /** What the files that are not followed say: see `unused.ts`. */
  aside?: (() => Aside) | undefined;
  files: readonly SourceText[];
  /** All paths of the project, for resolving imports. */
  known: ReadonlySet<string>;
  /** `compilerOptions.paths` and `baseUrl` by folder of the `tsconfig.json`. */
  aliases: readonly PathAliases[];
  /** Name of a workspace package → its folder. */
  packages: ReadonlyMap<string, string>;
  /** Is there an entity of this name in the data map? */
  entityOf(name: string): string | undefined;
  /** `flows.models`: type name → entity. */
  models: Readonly<Record<string, string>>;
  modelModules: Readonly<Record<string, readonly string[]>>;
  program: Program;
  /** Throws when the time for this stage is up. */
  tick(): void;
  /** Has this share of the time for this stage passed? */
  isLate(share: number): boolean;
}

export interface PathAliases {
  folder: string;
  baseUrl: string | undefined;
  paths: Readonly<Record<string, readonly string[]>>;
}

const EXTENSIONS = ['.ts', '.tsx', '.mts', '.cts', '.js', '.jsx', '.mjs', '.cjs'];
const ROUTE_FILE = /(?:^|\/)app\/(?:.*\/)?route\.[cm]?[jt]sx?$/;
const API_FILE = /(?:^|\/)pages\/api\//;
const ROUTE_NAMES = new Set(['GET', 'POST', 'PUT', 'PATCH', 'DELETE']);
const REQUEST_TYPES = new Set([
  'Request',
  'NextRequest',
  'NextApiRequest',
  'FastifyRequest',
  'IncomingMessage',
]);
const WRAPPER_TYPES = new Set([
  'Promise',
  'Readonly',
  'Partial',
  'Required',
  'Awaited',
  'NonNullable',
  'Loaded',
  'HydratedDocument',
]);
const MAX_TYPE_DEPTH = 6;
const LIST_TYPES = new Set(['Array', 'ReadonlyArray', 'Set', 'Iterable']);

export const IDENTIFIER_LIKE = /^[\p{L}_$][\p{L}\p{N}_$.:-]{0,79}$/u;
/** The only text of numbers that is kept: it can be the host of an address. */
const IPV4 = /^(?:\d{1,3}\.){3}\d{1,3}(?::\d{1,5})?$/;
const MASK_TEXT =
  /^(?=.*[*•xX#])[*•xX#.\s-]+$|\*{2,}|•{2,}|^\[?(?:redacted|masked|hidden|ukryt[eoy])\]?$/i;

/** The browser opens it by itself: see `ADDRESS_PROPS`. */
const toAddress = (e: Expr, pos: Pos): Expr => ({
  k: 'call',
  pos,
  callee: { k: 'global', pos, name: OPENED },
  args: [{ e, pos }],
});

interface LiteralFacts {
  str?: string;
  host?: string;
  /** See `hostOf`. */
  open?: string;
  mask?: boolean;
}
export function literalFacts(text: string): LiteralFacts {
  const address = hostOf([text]);
  if (address) return address;
  const out: LiteralFacts = {};
  if (text === '' || text === '0' || IDENTIFIER_LIKE.test(text) || IPV4.test(text)) out.str = text;
  if (MASK_TEXT.test(text)) out.mask = true;
  return out;
}

type ExportTarget =
  | { cls: string }
  | { file: string; name: string }
  /** An interface or a type alias declared in `owner`. */
  | { type: string; owner: string };

interface FileInfo {
  file: string;
  source: ts.SourceFile;
  exports: Map<string, ExportTarget>;
  stars: string[];
  /** Local name → where it was imported from. */
  imports: Map<string, { module: string; target: string | undefined; name: string }>;
}

export function lowerTypeScript(options: TsFrontOptions): {
  syntaxErrors: string[];
  tooDeep: string[];
  /** Files that the time was too short for. */
  late: string[];
  warnings: FlowConfigWarning[];
} {
  const { ts, files } = options;
  const syntaxErrors: string[] = [];
  const tooDeep: string[] = [];
  const late: string[] = [];
  const sources = new Map<string, ts.SourceFile>();
  for (const { file, text } of files) {
    // what is read has to be followed as well
    if (options.isLate(0.5)) {
      late.push(file);
      continue;
    }
    // the parser calls itself for each level: one file must not take the others with it
    const source = unlessTooDeep(() =>
      ts.createSourceFile(compiled(file), text, ts.ScriptTarget.Latest, true),
    );
    // a declaration file that only declares has nothing to follow
    if (source && DECLARATIONS.test(file) && !holdsCode(ts, source)) continue;
    if (source) sources.set(file, source);
    else tooDeep.push(file);
  }
  let checked = unlessTooDeep(() => check(ts, sources));
  while (!checked) {
    // a later stage gave up and does not say where: leave the deepest file out and try again
    const worst = deepest(ts, sources);
    sources.delete(worst);
    tooDeep.push(worst);
    checked = unlessTooDeep(() => check(ts, sources));
  }
  // one odd expression in a template may not take the script with it
  const odd = [...checked.faulty].filter((x) => options.scriptOf?.has(x));
  if (odd.length > 0) {
    for (const x of odd)
      sources.set(
        x,
        ts.createSourceFile(
          compiled(x),
          options.scriptOf?.get(x) ?? '',
          ts.ScriptTarget.Latest,
          true,
        ),
      );
    checked = unlessTooDeep(() => check(ts, sources)) ?? checked;
  }
  const { checker, faulty } = checked;
  for (const one of faulty) syntaxErrors.push(one);
  const good = new Map<string, FileInfo>();
  for (const [file, source] of sources)
    if (!faulty.has(file))
      good.set(file, { file, source, exports: new Map(), stars: [], imports: new Map() });
  const resolver = new ImportResolver(options);
  for (const info of [...good.values()])
    if (!unlessTooDeep(() => (collectImports(ts, info, resolver), true))) {
      good.delete(info.file);
      tooDeep.push(info.file);
    }
  const modules = new ModelModules(options);
  // a file that was not read may name anything: then nothing counts as unreached
  const isWhole = syntaxErrors.length + tooDeep.length + late.length === 0;
  const unused = isWhole
    ? unusedInProject(ts, [...good.values()], checker, options.aside ?? NO_ASIDE)
    : new Set<ts.Node>();
  const lowered = new Map<string, FileLowering>();
  for (const info of inOrder(good)) {
    if (options.isLate(1)) {
      late.push(info.file);
      continue;
    }
    const lowering = new FileLowering(options, checker, info, resolver, good, modules, unused);
    try {
      lowering.run();
      lowered.set(info.file, lowering);
    } catch (error) {
      // nested too deeply for the stack: one file must not take the others with it
      if (error instanceof RangeError) tooDeep.push(info.file);
      else if (error instanceof FlowBudgetError) late.push(info.file);
      else throw error;
    }
  }
  // names of classes and types can be resolved only when every file has been read
  for (const l of lowered.values())
    l.finishBases((file, name) => {
      const t = resolveExport(good, file, name);
      return t && 'cls' in t ? t.cls : undefined;
    });
  const queue = [...lowered.values()].flatMap((l) => l.takeHints());
  // a type may be made of types of further files; the bound is for types that refer to each other
  for (let i = 0; i < queue.length && i < 200_000; i++) {
    const p = queue[i];
    const t = p && resolveExport(good, p.file, p.name);
    if (!p || !t) continue;
    if ('cls' in t) p.set(classHint(options.program, t.cls));
    else if ('type' in t) {
      const owner = lowered.get(t.owner);
      owner?.declaredType(t.type, p.set, p.depth + 1);
      for (const one of owner?.takeHints() ?? []) queue.push(one);
    }
  }
  return { syntaxErrors, tooDeep, late, warnings: modules.warnings() };
}

/** `undefined` when the code is nested too deeply for the stack. */
function unlessTooDeep<T>(run: () => T): T | undefined {
  try {
    return run();
  } catch (error) {
    if (error instanceof RangeError) return undefined;
    throw error;
  }
}

/** The compiler knows no `.vue`. Only it gets this name: places keep the one of the file. */
const compiled = (file: string): string => (isComponentFile(file) ? `${file}.ts` : file);

function check(
  ts: TypeScript,
  sources: ReadonlyMap<string, ts.SourceFile>,
): { checker: ts.TypeChecker; faulty: Set<string> } {
  const byName = new Map([...sources].map(([file, source]) => [compiled(file), source]));
  const program = ts.createProgram({
    rootNames: [...byName.keys()],
    options: {
      noLib: true,
      noResolve: true,
      allowJs: true,
      types: [],
      target: ts.ScriptTarget.Latest,
      moduleDetection: ts.ModuleDetectionKind.Force,
      jsx: ts.JsxEmit.Preserve,
    },
    host: {
      getSourceFile: (name) => byName.get(name),
      getDefaultLibFileName: () => '',
      writeFile: () => undefined,
      getCurrentDirectory: () => '',
      getCanonicalFileName: (name) => name,
      useCaseSensitiveFileNames: () => true,
      getNewLine: () => '\n',
      fileExists: (name) => byName.has(name),
      readFile: () => undefined,
    },
  });
  const checker = program.getTypeChecker();
  const faulty = new Set<string>();
  for (const [file, source] of sources)
    if (program.getSyntacticDiagnostics(source).length > 0) faulty.add(file);
  return { checker, faulty };
}

/** The file with the deepest tree. Walks with its own list, not with the stack. */
function deepest(ts: TypeScript, sources: ReadonlyMap<string, ts.SourceFile>): string {
  let worst = '';
  let most = -1;
  for (const [file, source] of sources) {
    const todo: [ts.Node, number][] = [[source, 0]];
    for (let next = todo.pop(); next; next = todo.pop()) {
      const [node, depth] = next;
      if (depth > most) [worst, most] = [file, depth];
      ts.forEachChild(node, (child) => {
        todo.push([child, depth + 1]);
      });
    }
  }
  return worst;
}

/** What an object of a class of the project is: an ORM record, plain data (a DTO) or a service. */
function classHint(program: Program, id: string): ParamHint {
  const cls = program.classes.get(id);
  if (cls?.entity !== undefined)
    return { k: 'entity', entity: cls.entity, basis: 'type_annotation' };
  const isData =
    cls !== undefined &&
    cls.methods.size === 0 &&
    cls.getters === undefined &&
    cls.setters === undefined &&
    cls.ctor === undefined &&
    cls.libBases.length === 0 &&
    cls.fields.some((f) => !f.isStatic);
  if (!isData) return { k: 'inst', cls: id };
  const fields = cls.fields.filter((f) => !f.isStatic);
  const props: Record<string, ParamHint> = {};
  for (const f of fields) if (f.hint) props[f.name] = f.hint;
  return { k: 'shape', name: cls.name, fields: fields.map((f) => f.name), props };
}

interface PendingHint {
  file: string;
  name: string;
  set: (hint: ParamHint) => void;
  depth: number;
}

/** Imported files first, so that one pass over the module bodies is usually enough. */
function inOrder(files: ReadonlyMap<string, FileInfo>): FileInfo[] {
  const out: FileInfo[] = [];
  const seen = new Set<string>();
  for (const start of files.values()) {
    const stack: { info: FileInfo; todo: string[] }[] = [];
    const push = (info: FileInfo): void => {
      seen.add(info.file);
      const todo = [...info.imports.values()].flatMap((i) => i.target ?? []);
      stack.push({ info, todo: [...todo, ...info.stars] });
    };
    if (!seen.has(start.file)) push(start);
    for (let top = stack[stack.length - 1]; top; top = stack[stack.length - 1]) {
      const next = top.todo.pop();
      if (next === undefined) {
        out.push(top.info);
        stack.pop();
        continue;
      }
      const info = files.get(next);
      if (info && !seen.has(next)) push(info);
    }
  }
  return out;
}

function resolveExport(
  files: ReadonlyMap<string, FileInfo>,
  file: string,
  name: string,
  seen = new Set<string>(),
): ExportTarget | undefined {
  const key = `${file}#${name}`;
  if (seen.has(key)) return undefined;
  seen.add(key);
  const info = files.get(file);
  const own = info?.exports.get(name);
  if (own) return 'file' in own ? (resolveExport(files, own.file, own.name, seen) ?? own) : own;
  for (const star of info?.stars ?? []) {
    const found = resolveExport(files, star, name, seen);
    if (found) return found;
  }
  return undefined;
}

// -------------------------------------------------------------------- imports

class ImportResolver {
  constructor(private readonly options: TsFrontOptions) {}

  resolve(from: string, spec: string): string | undefined {
    if (spec.startsWith('.')) return this.file(join(dirname(from), spec));
    const alias = this.options.aliases
      .filter((a) => a.folder === '' || from.startsWith(`${a.folder}/`))
      .sort((a, b) => b.folder.length - a.folder.length);
    for (const a of alias) {
      const base = a.baseUrl !== undefined ? join(a.folder, a.baseUrl) : a.folder;
      for (const [pattern, targets] of Object.entries(a.paths)) {
        const star = pattern.indexOf('*');
        const head = star < 0 ? pattern : pattern.slice(0, star);
        const tail = star < 0 ? '' : pattern.slice(star + 1);
        const fits = star < 0 ? spec === pattern : spec.startsWith(head) && spec.endsWith(tail);
        if (!fits) continue;
        const rest = star < 0 ? '' : spec.slice(head.length, spec.length - tail.length);
        for (const target of targets) {
          const found = this.file(join(base, target.split('*').join(rest)));
          if (found !== undefined) return found;
        }
      }
      if (a.baseUrl !== undefined) {
        const found = this.file(join(base, spec));
        if (found !== undefined) return found;
      }
    }
    // `@/lib/db` without a readable tsconfig: the folder of the project or its `src`, as Next.js and
    // Vite set it up
    const own = /^[@~]\/(.+)$/.exec(spec)?.[1];
    if (own !== undefined)
      for (let folder = dirname(from); ; folder = dirname(folder)) {
        const found = this.file(join(folder, own)) ?? this.file(join(folder, `src/${own}`));
        if (found !== undefined || folder === '' || folder === '.' || folder === '/') return found;
      }
    const parts = spec.split('/');
    const name = spec.startsWith('@') ? parts.slice(0, 2).join('/') : (parts[0] ?? '');
    const folder = this.options.packages.get(name);
    if (folder === undefined) return undefined;
    const sub = spec.slice(name.length + 1);
    return (
      this.file(join(folder, `src/${sub === '' ? 'index' : sub}`)) ??
      this.file(join(folder, sub === '' ? 'index' : sub))
    );
  }

  private file(path: string): string | undefined {
    const { known } = this.options;
    if (/\.[cm]?[jt]sx?$/.test(compiled(path)) && known.has(path)) return path;
    const ts = path.replace(/\.([cm]?)js(x?)$/, '.$1ts$2');
    if (ts !== path) {
      if (known.has(ts)) return ts;
      if (known.has(`${ts}x`)) return `${ts}x`;
    }
    for (const ext of EXTENSIONS) if (known.has(path + ext)) return path + ext;
    for (const ext of EXTENSIONS)
      if (known.has(`${path}/index${ext}`)) return `${path}/index${ext}`;
    return undefined;
  }
}

const dirname = (path: string): string => path.slice(0, Math.max(0, path.lastIndexOf('/')));

function join(a: string, b: string): string {
  const out: string[] = [];
  for (const part of `${a}/${b}`.split('/')) {
    if (part === '' || part === '.') continue;
    if (part === '..') out.pop();
    else out.push(part);
  }
  return out.join('/');
}

function collectImports(ts: TypeScript, info: FileInfo, resolver: ImportResolver): void {
  const { source, file } = info;
  for (const s of source.statements) {
    if (ts.isInterfaceDeclaration(s) || ts.isTypeAliasDeclaration(s)) {
      const isDefault = ts.getModifiers(s)?.some((m) => m.kind === ts.SyntaxKind.DefaultKeyword);
      info.exports.set(isDefault === true ? 'default' : s.name.text, {
        type: s.name.text,
        owner: file,
      });
    }
    if (ts.isImportDeclaration(s) && ts.isStringLiteral(s.moduleSpecifier)) {
      const module = s.moduleSpecifier.text;
      const target = resolver.resolve(file, module);
      const clause = s.importClause;
      const add = (local: string, name: string): void => {
        info.imports.set(local, { module, target, name });
      };
      if (clause?.name) add(clause.name.text, 'default');
      const named = clause?.namedBindings;
      if (named && ts.isNamespaceImport(named)) add(named.name.text, '*');
      else if (named)
        for (const x of named.elements) add(x.name.text, (x.propertyName ?? x.name).text);
      if (!clause && target !== undefined)
        info.imports.set(`\u0000${module}`, { module, target, name: '*' });
    }
    if (ts.isImportEqualsDeclaration(s) && ts.isExternalModuleReference(s.moduleReference)) {
      const x = s.moduleReference.expression;
      if (ts.isStringLiteral(x))
        info.imports.set(s.name.text, {
          module: x.text,
          target: resolver.resolve(file, x.text),
          name: '*',
        });
    }
    if (ts.isExportDeclaration(s)) {
      const module =
        s.moduleSpecifier && ts.isStringLiteral(s.moduleSpecifier)
          ? s.moduleSpecifier.text
          : undefined;
      const target = module === undefined ? undefined : resolver.resolve(file, module);
      if (target !== undefined)
        info.imports.set(`\u0000${module}`, { module: module ?? '', target, name: '*' });
      if (!s.exportClause) {
        if (target !== undefined) info.stars.push(target);
      } else if (ts.isNamedExports(s.exportClause))
        for (const x of s.exportClause.elements) {
          const name = (x.propertyName ?? x.name).text;
          if (target !== undefined) info.exports.set(x.name.text, { file: target, name });
          else {
            const imported = info.imports.get(name);
            if (imported?.target !== undefined)
              info.exports.set(x.name.text, { file: imported.target, name: imported.name });
            else if (name !== x.name.text) info.exports.set(x.name.text, { file, name });
          }
        }
    }
  }
  // `const x = require('./x')` at any depth decides only the order of the files
  const visit = (node: ts.Node): void => {
    if (
      ts.isCallExpression(node) &&
      ts.isIdentifier(node.expression) &&
      node.expression.text === 'require'
    ) {
      const arg = node.arguments[0];
      if (arg && ts.isStringLiteralLike(arg)) {
        const target = resolver.resolve(file, arg.text);
        if (target !== undefined)
          info.imports.set(`\u0000${arg.text}`, { module: arg.text, target, name: '*' });
      }
    }
    ts.forEachChild(node, visit);
  };
  if (/\brequire\s*\(/.test(source.text)) visit(source);
}

// -------------------------------------------------------------------- flows.modelModules

/** Whether a type name stands for the entity, by the module it comes from (`flows.modelModules`). */
class ModelModules {
  private readonly used = new Map<string, Set<string>>();
  private readonly misses: FlowConfigWarning[] = [];

  constructor(private readonly options: TsFrontOptions) {}

  /** `undefined`: the configuration says nothing about this type. */
  allows(
    type: string,
    module: string,
    target: string | undefined,
    /** The file that declares it, when `target` only passes it on. */
    owner: string | undefined,
    pos: Pos,
  ): boolean | undefined {
    const entries = this.options.modelModules[type];
    if (!entries) return undefined;
    for (const raw of entries) {
      const no = raw.startsWith('!');
      const entry = (no ? raw.slice(1) : raw).replace(/^\.\//, '').replace(/\/$/, '');
      const fits =
        module === entry ||
        [target, owner].some(
          (file) =>
            file !== undefined &&
            (file === entry ||
              file.startsWith(`${entry}/`) ||
              file.replace(/\.[cm]?[jt]sx?$/, '') === entry),
        );
      if (!fits) continue;
      const used = this.used.get(type) ?? new Set();
      this.used.set(type, used.add(raw));
      return !no;
    }
    const known = this.misses.some(
      (m) => m.type === type && m.code === 'import_not_matched' && m.location.file === pos.file,
    );
    if (!known)
      this.misses.push({
        code: 'import_not_matched',
        type,
        location: { file: pos.file, line: pos.line },
        suggestions: [target ?? module],
      });
    return false;
  }

  /** The file that declares the type. */
  declared(type: string, file: string): void {
    for (const raw of this.options.modelModules[type] ?? []) {
      const entry = raw.replace(/^!/, '').replace(/^\.\//, '').replace(/\/$/, '');
      if (
        file === entry ||
        file.startsWith(`${entry}/`) ||
        file.replace(/\.[cm]?[jt]sx?$/, '') === entry
      )
        this.used.set(type, (this.used.get(type) ?? new Set()).add(raw));
    }
  }

  warnings(): FlowConfigWarning[] {
    const out = [...this.misses];
    for (const [type, entries] of Object.entries(this.options.modelModules))
      for (const entry of entries)
        if (this.used.get(type)?.has(entry) !== true && !entry.startsWith('!'))
          out.push({ code: 'module_entry_unused', type, entry, suggestions: [] });
    return out;
  }
}

// -------------------------------------------------------------------- one file

class FileLowering {
  private readonly ts: TypeScript;
  private readonly file: string;
  private readonly source: ts.SourceFile;
  private readonly lang: Lang;
  private readonly starts: readonly number[];
  private readonly stack: Fn[] = [];
  private readonly classes: string[] = [];
  private readonly pendingBases: { cls: Cls; file: string; name: string }[] = [];
  private pendingHints: PendingHint[] = [];
  private readonly exportsSym: string;
  /** Functions and private methods of this file that nothing names. */
  private readonly unused: ReadonlySet<ts.Node>;
  private counter = 0;

  constructor(
    private readonly options: TsFrontOptions,
    private readonly checker: ts.TypeChecker,
    private readonly info: FileInfo,
    private readonly resolver: ImportResolver,
    private readonly all: ReadonlyMap<string, FileInfo>,
    private readonly modules: ModelModules,
    unused: ReadonlySet<ts.Node>,
  ) {
    this.ts = options.ts;
    this.file = info.file;
    this.source = info.source;
    this.lang = /\.[cm]?tsx?$/.test(compiled(info.file)) ? 'ts' : 'js';
    this.starts = info.source.getLineStarts();
    this.exportsSym = `exports:${info.file}`;
    this.unused = unused;
  }

  run(): void {
    const { ts, source } = this;
    const pos = this.pos(source);
    const fn: Fn = {
      id: `${this.file}#module`,
      name: '(moduł)',
      file: this.file,
      lang: this.lang,
      pos: { ...pos, end: pos.start },
      params: [],
      body: [],
      locals: new Set([this.exportsSym]),
      module: true,
    };
    this.options.program.fns.set(fn.id, fn);
    this.options.program.modules.push(fn.id);
    this.stack.push(fn);
    // a fresh object: what the file exports is built by its statements
    fn.body.push({
      k: 'let',
      pos,
      pattern: { k: 'bind', sym: this.exportsSym, name: 'exports', pos },
      value: { k: 'obj', pos, props: [] },
    });
    for (const star of this.info.stars)
      fn.body.push(
        this.assignExports(
          {
            k: 'obj',
            pos,
            props: [
              {
                pos,
                key: null,
                spread: true,
                value: { k: 'var', pos, sym: this.exportsSym, name: 'exports' },
              },
              { pos, key: null, spread: true, value: { k: 'ns', pos, file: star } },
            ],
          },
          pos,
        ),
      );
    for (const s of source.statements)
      if (ts.isInterfaceDeclaration(s) || ts.isTypeAliasDeclaration(s) || ts.isClassDeclaration(s))
        if (s.name) this.modules.declared(s.name.text, this.file);
    for (const one of this.block(source.statements)) fn.body.push(one);
    this.stack.pop();
  }

  finishBases(classOf: (file: string, name: string) => string | undefined): void {
    for (const p of this.pendingBases) {
      const id = classOf(p.file, p.name);
      if (id !== undefined) p.cls.bases.push(id);
    }
  }

  takeHints(): PendingHint[] {
    const out = this.pendingHints;
    this.pendingHints = [];
    return out;
  }

  /** An interface or type alias of this file, asked for from another one. */
  declaredType(name: string, set: (hint: ParamHint) => void, depth: number): void {
    const { ts } = this;
    if (depth > MAX_TYPE_DEPTH) return;
    for (const s of this.source.statements)
      if (ts.isInterfaceDeclaration(s) && s.name.text === name)
        this.objectHint(name, s.members, set, depth);
      else if (ts.isTypeAliasDeclaration(s) && s.name.text === name)
        this.typeHint(s.type, set, depth, name);
  }

  private assignExports(value: Expr, pos: Pos): Stmt {
    return {
      k: 'let',
      pos,
      pattern: { k: 'bind', sym: this.exportsSym, name: 'exports', pos },
      value,
    };
  }

  private export(name: string, value: Expr, pos: Pos): Stmt {
    const target: Expr = {
      k: 'prop',
      pos,
      obj: { k: 'var', pos, sym: this.exportsSym, name: 'exports' },
      name,
    };
    return { k: 'expr', pos, e: { k: 'assign', pos, target, value, op: '=' } };
  }

  // ---------------------------------------------------------------- positions and names

  private pos(node: ts.Node): Pos {
    return this.span(node.getStart(this.source), node.end);
  }

  private span(start: number, end: number): Pos {
    let lo = 0;
    let hi = this.starts.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if ((this.starts[mid] ?? 0) <= start) lo = mid;
      else hi = mid - 1;
    }
    return {
      file: this.file,
      line: lo + 1,
      column: start - (this.starts[lo] ?? 0) + 1,
      start,
      end,
    };
  }

  private get fn(): Fn {
    return this.stack[this.stack.length - 1] as Fn;
  }

  private symbolOf(id: ts.Identifier): ts.Symbol | undefined {
    const { ts } = this;
    const parent = id.parent;
    if (ts.isShorthandPropertyAssignment(parent) && parent.name === id)
      return this.checker.getShorthandAssignmentValueSymbol(parent);
    return this.checker.getSymbolAtLocation(id);
  }

  private declare(id: ts.Identifier): Pattern {
    const pos = this.pos(id);
    const decl = this.checker.getSymbolAtLocation(id)?.declarations?.[0];
    const sym = decl ? this.symId(decl) : `${this.file}#${pos.start}`;
    this.fn.locals.add(sym);
    return { k: 'bind', sym, name: id.text, pos };
  }

  private symId(decl: ts.Declaration): string {
    const name = (decl as ts.NamedDeclaration).name;
    return `${this.file}#${(name ?? decl).getStart(this.source)}`;
  }

  private identifier(id: ts.Identifier): Expr {
    const { ts } = this;
    const pos = this.pos(id);
    if (id.text === 'undefined') return { k: 'lit', pos, nullish: true };
    const decl = this.symbolOf(id)?.declarations?.find((d) => d.getSourceFile() === this.source);
    // for the compiler `exports` of a CommonJS file is declared by its own assignments
    const isFile = id.text === 'exports' && decl && ts.isPropertyAccessExpression(decl);
    if (!decl || isFile === true) {
      if (id.text === 'exports') return { k: 'var', pos, sym: this.exportsSym, name: 'exports' };
      return { k: 'global', pos, name: id.text };
    }
    if (
      ts.isImportSpecifier(decl) ||
      ts.isImportClause(decl) ||
      ts.isNamespaceImport(decl) ||
      ts.isImportEqualsDeclaration(decl)
    ) {
      const from = this.info.imports.get(id.text);
      if (from) return { ...this.imported(from, pos), local: id.text };
    }
    if (ts.isClassDeclaration(decl) && decl.name)
      return { k: 'class', pos, cls: this.classId(decl) };
    if (ts.isEnumDeclaration(decl) || ts.isModuleDeclaration(decl)) return { k: 'lit', pos };
    return { k: 'var', pos, sym: this.symId(decl), name: id.text };
  }

  private imported(
    from: { module: string; target: string | undefined; name: string },
    pos: Pos,
  ): Extract<Expr, { k: 'ns' | 'import' }> {
    if (from.target !== undefined)
      return from.name === '*'
        ? { k: 'ns', pos, file: from.target }
        : { k: 'ns', pos, file: from.target, name: from.name };
    return { k: 'import', pos, module: from.module, path: from.name === '*' ? [] : [from.name] };
  }

  private classId(node: ts.ClassLikeDeclaration): string {
    return `${this.file}#class${node.getStart(this.source)}`;
  }

  // ---------------------------------------------------------------- types

  /** What a declared type says about a value. */
  private typeHint(
    type: ts.TypeNode | undefined,
    set: (hint: ParamHint) => void,
    depth = 0,
    alias?: string,
  ): void {
    const { ts } = this;
    if (!type || depth > MAX_TYPE_DEPTH) return;
    if (ts.isUnionTypeNode(type) || ts.isIntersectionTypeNode(type)) {
      for (const t of type.types) this.typeHint(t, set, depth + 1, alias);
      return;
    }
    if (ts.isParenthesizedTypeNode(type)) {
      this.typeHint(type.type, set, depth);
      return;
    }
    if (ts.isTypeOperatorNode(type)) {
      this.typeHint(type.type, set, depth);
      return;
    }
    const list = (hint: ParamHint): void =>
      set(hint.k === 'entity' || hint.k === 'shape' ? { ...hint, list: true } : hint);
    if (ts.isArrayTypeNode(type)) {
      this.typeHint(type.elementType, list, depth + 1);
      return;
    }
    if (ts.isTypeLiteralNode(type)) {
      // `req: { body: unknown }`: a request, written down without its framework
      if (
        alias === 'request' &&
        type.members.some((m) => m.name && propertyName(ts, m.name) === 'body')
      ) {
        set({ k: 'request', framework: 'express' });
        return;
      }
      this.objectHint(alias, type.members, set, depth);
      return;
    }
    if (ts.isImportTypeNode(type)) {
      const q = type.qualifier;
      const last = q && (ts.isIdentifier(q) ? q.text : q.right.text);
      if (last !== undefined && REQUEST_TYPES.has(last)) set({ k: 'request', framework: last });
      return;
    }
    if (!ts.isTypeReferenceNode(type)) return;
    const name = ts.isIdentifier(type.typeName) ? type.typeName.text : type.typeName.right.text;
    const first = type.typeArguments?.[0];
    if (WRAPPER_TYPES.has(name)) {
      this.typeHint(first, set, depth + 1);
      return;
    }
    if (LIST_TYPES.has(name)) {
      this.typeHint(first, list, depth + 1);
      return;
    }
    if (name === 'Repository' || name === 'EntityRepository') {
      this.typeHint(
        first,
        (h) => {
          if (h.k === 'entity') set({ k: 'repository', entity: h.entity });
        },
        depth + 1,
      );
      return;
    }
    if (REQUEST_TYPES.has(name)) {
      set({ k: 'request', framework: name });
      return;
    }
    if (name === 'FormData') {
      set({ k: 'request_body' });
      return;
    }
    if ((name === 'Pick' || name === 'Omit') && first) return; // the fields left are a question
    if (!ts.isIdentifier(type.typeName)) return;
    this.namedType(type.typeName, name, set, depth);
  }

  private namedType(
    id: ts.Identifier,
    name: string,
    set: (hint: ParamHint) => void,
    depth: number,
  ): void {
    const { ts } = this;
    const pos = this.pos(id);
    const from = this.info.imports.get(name);
    const entity = own(this.options.models, name) ?? this.options.entityOf(name);
    const typeName = from && from.name !== 'default' && from.name !== '*' ? from.name : name;
    if (from) {
      // `export type { User } from './guest'`: the settings speak about the file that declares the type
      const passed =
        from.target === undefined ? undefined : resolveExport(this.all, from.target, from.name);
      const owner =
        passed && ('owner' in passed ? passed.owner : 'file' in passed ? passed.file : undefined);
      const allowed = this.modules.allows(name, from.module, from.target, owner, pos);
      const usual =
        from.target !== undefined ||
        from.module === '@prisma/client' ||
        from.module.startsWith('@prisma/client/') ||
        from.module.includes('generated');
      if (entity !== undefined && (allowed ?? usual)) {
        set({ k: 'entity', entity, model: typeName, basis: 'type_annotation' });
        return;
      }
      if (allowed === false) return;
      if (from.target !== undefined) {
        this.pendingHints.push({ file: from.target, name: typeName, set, depth });
        return;
      }
      if (from.module === '@nestjs/common' && name === 'Logger')
        set({ k: 'lib', pkg: 'pino', path: ['nest'] });
      // `HttpService` of NestJS and `AxiosInstance` are axios: the same calls with the same arguments
      else if (
        (from.module === '@nestjs/axios' && from.name === 'HttpService') ||
        (from.module === 'axios' && /^Axios(?:Instance|Static)?$/.test(from.name))
      )
        set({ k: 'lib', pkg: 'axios', path: ['default'] });
      // an object of a company on the list, handed over by its type: `private stripe: Stripe`
      else if (serviceOfPackage(from.module) !== undefined)
        set({ k: 'lib', pkg: from.module, path: [from.name, 'new'] });
      else if (
        from.module === 'openai' ||
        from.module === '@anthropic-ai/sdk' ||
        from.module === 'winston' ||
        from.module === 'pino' ||
        from.module === '@prisma/client' ||
        from.module === 'posthog-node'
      )
        set({ k: 'lib', pkg: from.module, path: [from.name, 'new'] });
      return;
    }
    if (entity !== undefined) {
      set({ k: 'entity', entity, model: typeName, basis: 'type_annotation' });
      return;
    }
    const decl = this.checker.getSymbolAtLocation(id)?.declarations?.[0];
    if (!decl) return;
    if (ts.isClassDeclaration(decl)) {
      const id = this.classId(decl);
      this.pendingHints.push({ file: this.file, name: `\u0000${id}`, set, depth });
      this.info.exports.set(`\u0000${id}`, { cls: id });
    } else if (ts.isInterfaceDeclaration(decl)) this.objectHint(name, decl.members, set, depth + 1);
    else if (ts.isTypeAliasDeclaration(decl)) this.typeHint(decl.type, set, depth + 1, name);
  }

  private objectHint(
    name: string | undefined,
    members: ts.NodeArray<ts.TypeElement>,
    set: (hint: ParamHint) => void,
    depth: number,
  ): void {
    const { ts } = this;
    const fields: string[] = [];
    const plain: string[] = [];
    const props: Record<string, ParamHint> = {};
    for (const m of members) {
      if (!ts.isPropertySignature(m)) continue;
      const key = propertyName(ts, m.name);
      if (key === undefined) continue;
      fields.push(key);
      if (m.type && this.isPlainType(m.type)) plain.push(key);
      this.typeHint(
        m.type,
        (h) => {
          // `__proto__` would not become a key of the table
          if (key !== '__proto__') props[key] = h;
        },
        depth + 1,
      );
    }
    if (fields.length === 0) return;
    set({
      k: 'shape',
      name: name ?? 'obiekt',
      ...(name === undefined && { unnamed: true as const }),
      fields,
      ...(plain.length > 0 && { plain }),
      props,
    });
  }

  private withType(e: Expr, type: ts.TypeNode | undefined): Expr {
    if (!type) return e;
    const typed: Extract<Expr, { k: 'typed' }> = {
      k: 'typed',
      pos: e.pos,
      e,
      hint: { k: 'shape', name: '', fields: [], props: {} },
    };
    const unresolved = this.pendingHints.length;
    const found: ParamHint[] = [];
    this.typeHint(type, (hint) => {
      typed.hint = hint;
      found.push(hint);
    });
    return found.length > 0 || this.pendingHints.length > unresolved ? typed : e;
  }

  // ---------------------------------------------------------------- functions

  private lowerFunction(
    node: ts.FunctionLikeDeclaration,
    name: string,
    extra: { cls?: string; isStatic?: boolean; entry?: boolean; exportName?: string } = {},
  ): string {
    const { ts } = this;
    const pos = this.pos(node);
    const id = `${this.file}#${pos.start}:${this.counter++}`;
    const parent = this.fn;
    const owner = this.classes[this.classes.length - 1];
    const fn: Fn = {
      id,
      name:
        extra.cls !== undefined
          ? `${this.options.program.classes.get(extra.cls)?.name ?? ''}.${name}`
          : name,
      file: this.file,
      lang: this.lang,
      pos,
      params: [],
      body: [],
      locals: new Set(),
      parent: parent.id,
      cls: extra.cls ?? (ts.isArrowFunction(node) ? undefined : owner),
      isStatic: extra.isStatic,
      arrow: ts.isArrowFunction(node) ? true : undefined,
      entry: extra.entry ?? (parent.module === true && extra.cls === undefined ? true : undefined),
    };
    if (extra.cls === undefined) fn.cls = undefined;
    if (this.unused.has(node)) fn.unused = true;
    const listens = ts.isMethodDeclaration(node) ? listensTo(ts, node) : [];
    if (listens.length > 0) fn.listens = listens;
    this.options.program.fns.set(id, fn);
    this.stack.push(fn);
    const route =
      (extra.exportName !== undefined &&
        ROUTE_NAMES.has(extra.exportName) &&
        ROUTE_FILE.test(this.file)) ||
      (extra.exportName === 'default' && API_FILE.test(this.file));
    node.parameters.forEach((p, i) => {
      const param: Param = { pattern: this.pattern(p.name) };
      if (p.dotDotDotToken) param.rest = true;
      if (p.initializer) param.default = this.expr(p.initializer);
      if (p.type && ts.isTypeReferenceNode(p.type) && ts.isIdentifier(p.type.typeName))
        param.typeName = p.type.typeName.text;
      const kind = p.type?.kind;
      if (
        kind === ts.SyntaxKind.NumberKeyword ||
        kind === ts.SyntaxKind.BooleanKeyword ||
        param.typeName === 'Date'
      )
        param.isPlain = true;
      if (p.type && this.isScalar(p.type)) param.isScalar = true;
      const decorator = decoratorName(ts, p);
      if (decorator === 'Body' || decorator === 'Query' || decorator === 'Param') {
        param.hint = { k: 'request_body' };
        this.typeHint(p.type, (hint) => {
          if (hint.k === 'shape') param.hint = { k: 'request_body', shape: hint };
        });
      } else if (decorator === 'Req') param.hint = { k: 'request', framework: 'nest' };
      else if (decorator === 'InjectQueue')
        param.hint = {
          k: 'lib',
          pkg: 'bullmq',
          path: ['Queue', 'new'],
          channel: decoratorText(ts, p, 'InjectQueue') ?? '\0',
        };
      else if (isHandler(ts, node, i)) param.hint = { k: 'request', framework: 'express' };
      else if (route && i === 0) param.hint = { k: 'request', framework: 'next' };
      else
        this.typeHint(
          p.type ?? ts.getJSDocType(p),
          (hint) => {
            param.hint = hint;
          },
          0,
          ts.isIdentifier(p.name) && /^req(?:uest)?$/.test(p.name.text) ? 'request' : undefined,
        );
      fn.params.push(param);
      const modifiers = ts.canHaveModifiers(p) ? ts.getModifiers(p) : undefined;
      if (modifiers?.length && ts.isIdentifier(p.name) && param.pattern.k === 'bind') {
        const at = this.pos(p.name);
        fn.body.push({
          k: 'expr',
          pos: at,
          e: {
            k: 'assign',
            pos: at,
            op: '=',
            target: { k: 'prop', pos: at, obj: { k: 'this', pos: at }, name: p.name.text },
            value: { k: 'var', pos: at, sym: param.pattern.sym, name: p.name.text },
          },
        });
      }
    });
    if (!ts.isConstructorDeclaration(node))
      this.typeHint(node.type, (hint) => {
        if (hint.k === 'entity') fn.returns = hint;
      });
    if (node.body) {
      if (ts.isBlock(node.body))
        for (const one of this.block(node.body.statements)) fn.body.push(one);
      else fn.body.push({ k: 'ret', pos: this.pos(node.body), e: this.expr(node.body) });
    }
    this.stack.pop();
    return id;
  }

  /** `Model` of `const { Model } = require('sequelize')` as `sequelize:Model`. */
  private required(id: ts.Identifier): string | undefined {
    const { ts } = this;
    const decl = this.symbolOf(id)?.declarations?.[0];
    if (!decl || !ts.isBindingElement(decl)) return undefined;
    const from = decl.parent.parent;
    const call = ts.isVariableDeclaration(from) ? from.initializer : undefined;
    const arg = call && ts.isCallExpression(call) ? call.arguments[0] : undefined;
    const name = decl.propertyName ? propertyName(ts, decl.propertyName) : id.text;
    return arg && ts.isStringLiteralLike(arg) && name !== undefined
      ? `${arg.text}:${name}`
      : undefined;
  }

  private lowerClass(node: ts.ClassLikeDeclaration): string {
    const { ts } = this;
    const id = this.classId(node);
    const { classes } = this.options.program;
    if (classes.has(id)) return id;
    const name = node.name?.text ?? '(klasa)';
    const cls: Cls = {
      id,
      name,
      file: this.file,
      bases: [],
      libBases: [],
      methods: new Map(),
      staticMethods: new Map(),
      fields: [],
    };
    classes.set(id, cls);
    if (decoratorName(ts, node) === 'Entity') cls.entity = name;
    for (const h of node.heritageClauses ?? []) {
      if (h.token !== ts.SyntaxKind.ExtendsKeyword) continue;
      const x = h.types[0]?.expression;
      if (!x) continue;
      if (ts.isIdentifier(x)) {
        const from = this.info.imports.get(x.text);
        if (from?.target !== undefined)
          this.pendingBases.push({ cls, file: from.target, name: from.name });
        else if (from) cls.libBases.push(`${from.module}:${from.name}`);
        else {
          const e = this.identifier(x);
          if (e.k === 'class') cls.bases.push(e.cls);
          else {
            const base = this.required(x);
            if (base !== undefined) cls.libBases.push(base);
          }
        }
      } else if (ts.isPropertyAccessExpression(x)) cls.libBases.push(`sequelize:${x.name.text}`);
    }
    this.classes.push(id);
    for (const m of node.members) {
      const isStatic =
        ts.canHaveModifiers(m) &&
        ts.getModifiers(m)?.some((x) => x.kind === ts.SyntaxKind.StaticKeyword) === true;
      if (ts.isConstructorDeclaration(m)) {
        if (m.body) cls.ctor = this.lowerFunction(m, 'constructor', { cls: id, entry: false });
      } else if (ts.isMethodDeclaration(m) || ts.isGetAccessor(m) || ts.isSetAccessor(m)) {
        const key = propertyName(ts, m.name);
        if (key === undefined || !m.body) continue;
        const fn = this.lowerFunction(m, key, { cls: id, isStatic, entry: true });
        if (ts.isGetAccessor(m) || ts.isSetAccessor(m)) {
          const kind = ts.isGetAccessor(m) ? 'getters' : 'setters';
          (cls[kind] ??= new Map()).set(isStatic ? `::${key}` : key, fn);
        } else (isStatic ? cls.staticMethods : cls.methods).set(key, fn);
      } else if (ts.isPropertyDeclaration(m)) {
        const key = propertyName(ts, m.name);
        if (key === undefined) continue;
        const field: Cls['fields'][number] = { name: key, isStatic };
        const isReadonly =
          ts.getModifiers(m)?.some((x) => x.kind === ts.SyntaxKind.ReadonlyKeyword) === true;
        if (isStatic && isReadonly) field.isConst = true;
        if (m.initializer) field.value = this.expr(m.initializer, key);
        else
          this.typeHint(m.type, (hint) => {
            field.hint = hint;
          });
        cls.fields.push(field);
      }
    }
    this.classes.pop();
    return id;
  }

  // ---------------------------------------------------------------- patterns

  private pattern(node: ts.BindingName): Pattern {
    const { ts } = this;
    if (ts.isIdentifier(node)) return this.declare(node);
    const pos = this.pos(node);
    if (ts.isArrayBindingPattern(node)) {
      const out: Extract<Pattern, { k: 'arr' }> = { k: 'arr', pos, items: [] };
      for (const x of node.elements) {
        if (ts.isOmittedExpression(x)) out.items.push(null);
        else if (x.dotDotDotToken) out.rest = this.pattern(x.name);
        else out.items.push(this.defaulted(x));
      }
      return out;
    }
    const out: Extract<Pattern, { k: 'obj' }> = { k: 'obj', pos, props: [] };
    for (const x of node.elements) {
      if (x.dotDotDotToken) out.rest = this.pattern(x.name);
      else {
        const key = x.propertyName
          ? propertyName(ts, x.propertyName)
          : ts.isIdentifier(x.name)
            ? x.name.text
            : undefined;
        out.props.push({ key: key ?? null, pattern: this.defaulted(x), pos: this.pos(x) });
      }
    }
    return out;
  }

  private defaulted(x: ts.BindingElement): Pattern {
    const pattern = this.pattern(x.name);
    return x.initializer
      ? { k: 'default', pattern, value: this.expr(x.initializer), pos: pattern.pos }
      : pattern;
  }

  /** The left side of an assignment. */
  private target(node: ts.Expression): Pattern {
    const { ts } = this;
    const pos = this.pos(node);
    if (ts.isParenthesizedExpression(node)) return this.target(node.expression);
    if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.EqualsToken)
      return { k: 'default', pos, pattern: this.target(node.left), value: this.expr(node.right) };
    if (ts.isArrayLiteralExpression(node)) {
      const out: Extract<Pattern, { k: 'arr' }> = { k: 'arr', pos, items: [] };
      for (const x of node.elements) {
        if (ts.isOmittedExpression(x)) out.items.push(null);
        else if (ts.isSpreadElement(x)) out.rest = this.target(x.expression);
        else out.items.push(this.target(x));
      }
      return out;
    }
    if (ts.isObjectLiteralExpression(node)) {
      const out: Extract<Pattern, { k: 'obj' }> = { k: 'obj', pos, props: [] };
      for (const x of node.properties) {
        if (ts.isSpreadAssignment(x)) out.rest = this.target(x.expression);
        else if (ts.isShorthandPropertyAssignment(x))
          out.props.push({
            key: x.name.text,
            pos: this.pos(x),
            pattern: { k: 'target', e: this.identifier(x.name), pos: this.pos(x) },
          });
        else if (ts.isPropertyAssignment(x))
          out.props.push({
            key: propertyName(ts, x.name) ?? null,
            pos: this.pos(x),
            pattern: this.target(x.initializer),
          });
      }
      return out;
    }
    return { k: 'target', e: this.expr(node), pos };
  }

  // ---------------------------------------------------------------- statements

  private block(statements: ts.NodeArray<ts.Statement>): Stmt[] {
    const { ts } = this;
    const out: Stmt[] = [];
    // functions are known before the statements run
    for (const s of statements)
      if (ts.isFunctionDeclaration(s) && s.body) {
        const pos = this.pos(s);
        const isDefault = this.hasModifier(s, ts.SyntaxKind.DefaultKeyword);
        const name = s.name?.text ?? 'default';
        const pattern: Pattern = s.name
          ? this.declare(s.name)
          : { k: 'bind', sym: `${this.file}#default`, name, pos };
        const exportName = this.hasModifier(s, ts.SyntaxKind.ExportKeyword)
          ? isDefault
            ? 'default'
            : name
          : undefined;
        const fn: Expr = {
          k: 'fn',
          pos,
          fn: this.lowerFunction(s, name, exportName !== undefined ? { exportName } : {}),
        };
        out.push({ k: 'let', pos, pattern, value: fn });
        if (exportName !== undefined) out.push(this.export(exportName, fn, pos));
      }
    for (const s of statements) this.statement(s, out);
    return out;
  }

  private hasModifier(node: ts.Node, kind: ts.SyntaxKind): boolean {
    const { ts } = this;
    return (
      ts.canHaveModifiers(node) && ts.getModifiers(node)?.some((m) => m.kind === kind) === true
    );
  }

  private one(s: ts.Statement | undefined): Stmt[] {
    if (!s) return [];
    if (this.ts.isBlock(s)) return this.block(s.statements);
    const out: Stmt[] = [];
    this.statement(s, out);
    return out;
  }

  private statement(s: ts.Statement, out: Stmt[]): void {
    const { ts } = this;
    const pos = this.pos(s);
    if (ts.isVariableStatement(s)) {
      const exported = this.hasModifier(s, ts.SyntaxKind.ExportKeyword);
      for (const d of s.declarationList.declarations) {
        this.variable(d, out, exported);
        if (exported && this.stack.length === 1) this.exportNames(d.name, out);
      }
    } else if (ts.isExpressionStatement(s)) {
      let x = s.expression;
      while (ts.isParenthesizedExpression(x)) x = x.expression;
      if (ts.isDeleteExpression(x)) out.push({ k: 'del', pos, target: this.expr(x.expression) });
      else if (
        ts.isBinaryExpression(x) &&
        x.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
        (ts.isObjectLiteralExpression(x.left) || ts.isArrayLiteralExpression(x.left))
      )
        out.push({ k: 'let', pos, pattern: this.target(x.left), value: this.expr(x.right) });
      else out.push({ k: 'expr', pos, e: this.expr(x) });
    } else if (ts.isReturnStatement(s))
      out.push({ k: 'ret', pos, e: s.expression ? this.expr(s.expression) : undefined });
    else if (ts.isIfStatement(s))
      out.push({
        k: 'if',
        pos,
        test: this.expr(s.expression),
        then: this.one(s.thenStatement),
        else: this.one(s.elseStatement),
      });
    else if (ts.isBlock(s)) out.push({ k: 'block', pos, body: this.block(s.statements) });
    else if (ts.isForOfStatement(s) || ts.isForInStatement(s)) this.forEach(s, pos, out);
    else if (ts.isForStatement(s)) {
      if (s.initializer) {
        if (ts.isVariableDeclarationList(s.initializer))
          for (const d of s.initializer.declarations) this.variable(d, out, false);
        else out.push({ k: 'expr', pos, e: this.expr(s.initializer) });
      }
      const head = [s.condition, s.incrementor].flatMap((x) => (x ? [this.expr(x)] : []));
      out.push({ k: 'loop', pos, head, body: this.one(s.statement) });
    } else if (ts.isWhileStatement(s) || ts.isDoStatement(s))
      out.push({
        k: 'loop',
        pos,
        head: [this.expr(s.expression)],
        body: this.one(s.statement),
        ...(ts.isDoStatement(s) && { once: true as const }),
      });
    // with a label it may leave more than one list: nobody follows that
    else if ((ts.isBreakStatement(s) || ts.isContinueStatement(s)) && s.label === undefined)
      out.push({ k: 'jump', pos });
    else if (ts.isTryStatement(s)) {
      const c = s.catchClause;
      out.push({
        k: 'try',
        pos,
        body: this.block(s.tryBlock.statements),
        catchParam: c?.variableDeclaration ? this.pattern(c.variableDeclaration.name) : undefined,
        handler: c ? this.block(c.block.statements) : undefined,
        fin: s.finallyBlock ? this.block(s.finallyBlock.statements) : [],
      });
    } else if (ts.isThrowStatement(s)) {
      out.push({ k: 'expr', pos, e: this.expr(s.expression) }, { k: 'ret', pos });
    } else if (ts.isSwitchStatement(s)) {
      out.push({ k: 'expr', pos, e: this.expr(s.expression) });
      for (const clause of s.caseBlock.clauses) {
        const at = this.pos(clause);
        const test: Expr = ts.isCaseClause(clause)
          ? this.expr(clause.expression)
          : { k: 'lit', pos: at };
        out.push({
          k: 'if',
          pos: at,
          test,
          then: this.block(clause.statements),
          else: [],
          isCase: true,
        });
      }
    } else if (ts.isClassDeclaration(s)) {
      const cls: Expr = { k: 'class', pos, cls: this.lowerClass(s) };
      if (s.name) out.push({ k: 'let', pos, pattern: this.declare(s.name), value: cls });
      if (this.hasModifier(s, ts.SyntaxKind.ExportKeyword) && this.stack.length === 1) {
        const name = this.hasModifier(s, ts.SyntaxKind.DefaultKeyword)
          ? 'default'
          : (s.name?.text ?? 'default');
        this.info.exports.set(name, { cls: cls.cls });
        out.push(this.export(name, cls, pos));
      } else if (s.name)
        this.info.exports.set(s.name.text, this.info.exports.get(s.name.text) ?? { cls: cls.cls });
    } else if (ts.isLabeledStatement(s)) this.statement(s.statement, out);
    else if (ts.isExportAssignment(s)) {
      const value = this.expr(s.expression, 'default', 'default');
      if (value.k === 'class') this.info.exports.set('default', { cls: value.cls });
      if (s.isExportEquals === true) out.push(this.assignExports(value, pos));
      else out.push(this.export('default', value, pos));
    } else if (ts.isExportDeclaration(s)) this.exportDeclaration(s, pos, out);
  }

  private exportDeclaration(s: ts.ExportDeclaration, pos: Pos, out: Stmt[]): void {
    const { ts } = this;
    if (!s.exportClause || s.isTypeOnly) return;
    const module =
      s.moduleSpecifier && ts.isStringLiteral(s.moduleSpecifier)
        ? s.moduleSpecifier.text
        : undefined;
    const target = module === undefined ? undefined : this.resolver.resolve(this.file, module);
    if (ts.isNamespaceExport(s.exportClause)) {
      if (target !== undefined)
        out.push(this.export(s.exportClause.name.text, { k: 'ns', pos, file: target }, pos));
      return;
    }
    for (const x of s.exportClause.elements) {
      if (x.isTypeOnly) continue;
      const name = x.propertyName ?? x.name;
      if (module !== undefined)
        out.push(
          this.export(x.name.text, this.imported({ module, target, name: name.text }, pos), pos),
        );
      else {
        const symbol = this.checker.getExportSpecifierLocalTargetSymbol(x);
        const decl = symbol?.declarations?.[0];
        const imported = this.info.imports.get(name.text);
        if (imported) out.push(this.export(x.name.text, this.imported(imported, pos), pos));
        else if (decl && ts.isClassDeclaration(decl))
          out.push(this.export(x.name.text, { k: 'class', pos, cls: this.classId(decl) }, pos));
        else if (decl)
          out.push(
            this.export(
              x.name.text,
              { k: 'var', pos, sym: this.symId(decl), name: name.text },
              pos,
            ),
          );
      }
    }
  }

  private exportNames(name: ts.BindingName, out: Stmt[]): void {
    const { ts } = this;
    if (ts.isIdentifier(name)) {
      out.push(this.export(name.text, this.identifier(name), this.pos(name)));
      return;
    }
    for (const x of name.elements) if (!ts.isOmittedExpression(x)) this.exportNames(x.name, out);
  }

  private variable(d: ts.VariableDeclaration, out: Stmt[], exported: boolean): void {
    const { ts } = this;
    const name = ts.isIdentifier(d.name) ? d.name.text : undefined;
    const pattern = this.pattern(d.name);
    const exportName = exported && this.stack.length === 1 ? name : undefined;
    // `declare const order: Order` is filled somewhere else
    const ambient = this.hasModifier(d.parent.parent, ts.SyntaxKind.DeclareKeyword);
    const value = d.initializer
      ? this.withType(this.expr(d.initializer, name, exportName), d.type)
      : ambient
        ? this.withType({ k: 'lit', pos: this.pos(d), ambient: true }, d.type)
        : undefined;
    if (value?.k === 'class' && name !== undefined) this.info.exports.set(name, { cls: value.cls });
    const isConst =
      ts.isVariableDeclarationList(d.parent) && (d.parent.flags & ts.NodeFlags.Const) !== 0;
    out.push({ k: 'let', pos: this.pos(d), pattern, value, ...(isConst && { isConst }) });
  }

  private forEach(s: ts.ForOfStatement | ts.ForInStatement, pos: Pos, out: Stmt[]): void {
    const { ts } = this;
    const list = s.initializer;
    const value = ts.isVariableDeclarationList(list)
      ? list.declarations[0]
        ? this.pattern(list.declarations[0].name)
        : undefined
      : this.target(list);
    if (!value) return;
    const of = this.expr(s.expression);
    if (ts.isForOfStatement(s))
      out.push({ k: 'loop', pos, head: [], each: { value, of }, body: this.one(s.statement) });
    else {
      // the key of `for (const k in o)` is a name, not a value
      out.push({ k: 'let', pos, pattern: value });
      out.push({ k: 'loop', pos, head: [of], body: this.one(s.statement) });
    }
  }

  // ---------------------------------------------------------------- expressions

  private argument(a: ts.Expression): Arg {
    const { ts } = this;
    return ts.isSpreadElement(a)
      ? { e: this.expr(a.expression), spread: true, pos: this.pos(a) }
      : { e: this.expr(a), pos: this.pos(a) };
  }

  private expr(node: ts.Expression, name?: string, exportName?: string): Expr {
    const form = this.options.sentBy?.get(this.file)?.get(node.getStart(this.source));
    if (form !== undefined && this.ts.isParenthesizedExpression(node)) {
      const pos = this.pos(node.expression);
      const e = this.expr(node.expression);
      return { k: 'tmpl', pos, parts: [e], partPos: [pos], concat: true, into: [form] };
    }
    const { ts } = this;
    this.options.tick();
    const pos = this.pos(node);
    if (ts.isIdentifier(node)) return this.identifier(node);
    if (node.kind === ts.SyntaxKind.TrueKeyword || node.kind === ts.SyntaxKind.FalseKeyword)
      return { k: 'lit', pos, truth: node.kind === ts.SyntaxKind.TrueKeyword };
    if (ts.isStringLiteralLike(node))
      return {
        k: 'lit',
        pos,
        ...literalFacts(node.text),
        ...(node.text.length <= 60 && { value: node.text }),
        ...(node.text === '@' && { says: 'at' as const }),
        ...(/^\.{0,2}\//.test(node.text) && { start: node.text.slice(0, 4) }),
      };
    if (ts.isNumericLiteral(node)) {
      const n = Number(node.text);
      return Number.isInteger(n) && Math.abs(n) <= 5000
        ? { k: 'lit', pos, num: n, value: n }
        : { k: 'lit', pos };
    }
    if (ts.isPropertyAccessExpression(node)) {
      // `module.exports`
      if (
        ts.isIdentifier(node.expression) &&
        node.expression.text === 'module' &&
        node.name.text === 'exports'
      )
        return { k: 'var', pos, sym: this.exportsSym, name: 'exports' };
      // `Tryb.Pelny` of an enum: the compiler knows the text or the number behind it
      const declared = this.checker.getSymbolAtLocation(node.name)?.valueDeclaration;
      const member =
        declared && ts.isEnumMember(declared) ? this.checker.getConstantValue(declared) : undefined;
      return {
        k: 'prop',
        pos,
        obj: this.expr(node.expression),
        name: node.name.text,
        ...(member !== undefined && { value: member }),
      };
    }
    if (ts.isCallExpression(node)) return this.callExpr(node, pos);
    if (ts.isArrowFunction(node) || ts.isFunctionExpression(node)) {
      const isArgument = ts.isCallExpression(node.parent) || ts.isNewExpression(node.parent);
      const extra: { entry?: boolean; exportName?: string } = {};
      if (isArgument) extra.entry = false;
      if (exportName !== undefined) extra.exportName = exportName;
      return {
        k: 'fn',
        pos,
        fn: this.lowerFunction(node, name ?? node.name?.text ?? '(funkcja)', extra),
      };
    }
    if (ts.isObjectLiteralExpression(node))
      return { k: 'obj', pos, props: node.properties.flatMap((p) => this.property(p)) };
    if (ts.isArrayLiteralExpression(node))
      return { k: 'arr', pos, items: node.elements.map((x) => this.argument(x)) };
    if (ts.isTemplateExpression(node)) {
      const partPos = node.templateSpans.map((s, i) => {
        const before = i === 0 ? node.head : node.templateSpans[i - 1]?.literal;
        return this.span(
          (before?.end ?? s.expression.pos) - 2,
          s.literal.getStart(this.source) + 1,
        );
      });
      return {
        k: 'tmpl',
        pos,
        parts: node.templateSpans.map((s) => this.expr(s.expression)),
        partPos,
        concat: false,
        mask:
          [node.head, ...node.templateSpans.map((s) => s.literal)].some(
            (x) => literalFacts(x.text).mask === true,
          ) || undefined,
        ...addressPieces(
          [node.head.text, ...node.templateSpans.flatMap((s) => [undefined, s.literal.text])],
          false,
        ),
        start: node.head.text.slice(0, 4),
        into: addresses(
          node.templateSpans.map((_, i) =>
            i === 0 ? node.head.text : (node.templateSpans[i - 1]?.literal.text ?? ''),
          ),
        ),
      };
    }
    if (ts.isBinaryExpression(node)) return this.binary(node, pos);
    if (ts.isConditionalExpression(node))
      return {
        k: 'alt',
        pos,
        evaluated: [this.expr(node.condition)],
        options: [this.expr(node.whenTrue), this.expr(node.whenFalse)],
      };
    if (ts.isAwaitExpression(node)) return { k: 'await', pos, e: this.expr(node.expression) };
    if (
      ts.isParenthesizedExpression(node) ||
      ts.isNonNullExpression(node) ||
      ts.isSatisfiesExpression(node)
    )
      return this.expr(node.expression, name, exportName);
    if (ts.isAsExpression(node) && ts.isConstTypeReference(node.type)) {
      const inner = this.expr(node.expression, name);
      return inner.k === 'obj' ? { ...inner, frozen: true } : inner;
    }
    if (ts.isAsExpression(node) || ts.isTypeAssertionExpression(node))
      return this.ofQueriedTable(
        this.withType(this.expr(node.expression, name), node.type),
        node.expression,
      );
    if (ts.isNewExpression(node)) {
      const callee = this.expr(node.expression);
      const args = (node.arguments ?? []).map((a) => this.argument(a));
      return callee.k === 'class'
        ? { k: 'new', pos, callee, args, cls: callee.cls }
        : { k: 'new', pos, callee, args };
    }
    if (ts.isElementAccessExpression(node)) {
      const obj = this.expr(node.expression);
      const key = node.argumentExpression;
      if (ts.isStringLiteralLike(key)) return { k: 'prop', pos, obj, name: key.text, index: true };
      if (ts.isNumericLiteral(key)) return { k: 'prop', pos, obj, name: key.text, index: true };
      return { k: 'prop', pos, obj, name: null, key: this.expr(key), index: true };
    }
    if (ts.isPrefixUnaryExpression(node)) {
      const x = this.expr(node.operand);
      if (node.operator === ts.SyntaxKind.ExclamationToken)
        return { k: 'bool', pos, parts: [x], not: true };
      if (node.operator === ts.SyntaxKind.MinusToken && x.k === 'lit' && x.num !== undefined)
        return { k: 'lit', pos, num: -x.num };
      return { k: 'arith', pos, parts: [x] };
    }
    if (ts.isPostfixUnaryExpression(node))
      return { k: 'arith', pos, parts: [this.expr(node.operand)] };
    if (node.kind === ts.SyntaxKind.ThisKeyword)
      return { k: 'this', pos, cls: this.classes[this.classes.length - 1] };
    if (node.kind === ts.SyntaxKind.NullKeyword) return { k: 'lit', pos, nullish: true };
    if (ts.isRegularExpressionLiteral(node))
      return { k: 'lit', pos, regex: true, says: regexSays(node.text) };
    if (ts.isTypeOfExpression(node) || ts.isVoidExpression(node) || ts.isDeleteExpression(node))
      return { k: 'bool', pos, parts: [this.expr(node.expression)] };
    if (ts.isClassExpression(node)) return { k: 'class', pos, cls: this.lowerClass(node) };
    if (ts.isTaggedTemplateExpression(node)) {
      const spans = ts.isTemplateExpression(node.template) ? node.template.templateSpans : [];
      const call: Expr = {
        k: 'call',
        pos,
        callee: this.expr(node.tag),
        args: spans.map((s) => ({ e: this.expr(s.expression), pos: this.pos(s.expression) })),
      };
      return this.queryResult(this.withSql(call, node.template, node.tag), node);
    }
    if (ts.isYieldExpression(node))
      return node.expression
        ? {
            k: 'yield',
            pos,
            e: this.expr(node.expression),
            all: node.asteriskToken !== undefined || undefined,
          }
        : { k: 'lit', pos };
    if (ts.isSpreadElement(node)) return this.expr(node.expression);
    if (ts.isJsxElement(node) || ts.isJsxSelfClosingElement(node) || ts.isJsxFragment(node))
      return { k: 'bool', pos, parts: this.jsx(node) };
    if (ts.isMetaProperty(node)) return { k: 'global', pos, name: 'process' };
    return { k: 'lit', pos };
  }

  /** `string`, `'a' | 'b'`, `keyof X`. */
  /** A value of this type is no text that somebody writes and no object: there is nothing to ask about. */
  private isPlainType(type: ts.TypeNode): boolean {
    const { ts } = this;
    if (ts.isUnionTypeNode(type)) return type.types.every((x) => this.isPlainType(x));
    if (ts.isParenthesizedTypeNode(type)) return this.isPlainType(type.type);
    if (ts.isArrayTypeNode(type)) return this.isPlainType(type.elementType);
    if (ts.isTypeReferenceNode(type))
      return ts.isIdentifier(type.typeName) && type.typeName.text === 'Date';
    return (
      type.kind === ts.SyntaxKind.NumberKeyword ||
      type.kind === ts.SyntaxKind.BooleanKeyword ||
      type.kind === ts.SyntaxKind.BigIntKeyword ||
      type.kind === ts.SyntaxKind.UndefinedKeyword ||
      ts.isLiteralTypeNode(type) ||
      ts.isFunctionTypeNode(type)
    );
  }

  private isScalar(type: ts.TypeNode): boolean {
    const { ts } = this;
    if (ts.isUnionTypeNode(type)) return type.types.every((x) => this.isScalar(x));
    if (ts.isTypeOperatorNode(type)) return type.operator === ts.SyntaxKind.KeyOfKeyword;
    return (
      type.kind === ts.SyntaxKind.StringKeyword ||
      type.kind === ts.SyntaxKind.UndefinedKeyword ||
      ts.isLiteralTypeNode(type) ||
      ts.isTemplateLiteralTypeNode(type)
    );
  }

  private jsx(node: ts.Node): Expr[] {
    const { ts } = this;
    const out: Expr[] = [];
    const all = foreignForms(node.getText(this.source));
    const start = node.getStart(this.source);
    const visit = (n: ts.Node): void => {
      if (ts.isJsxExpression(n)) {
        if (n.expression) {
          const pos = this.pos(n.expression);
          const name = ts.isJsxAttribute(n.parent) ? n.parent.name.getText(this.source) : '';
          const e = this.expr(n.expression);
          const form = /^(?:value|defaultValue)$/.test(name)
            ? all.find((x) => n.pos > start + x.from && n.pos < start + x.to)
            : undefined;
          if (form)
            out.push({
              k: 'tmpl',
              pos,
              parts: [e],
              partPos: [pos],
              concat: true,
              into: [form.host],
            });
          else if (ADDRESS_PROPS.has(name)) out.push(toAddress(e, pos));
          else out.push(e);
        }
      } else if (ts.isJsxSpreadAttribute(n)) out.push(this.expr(n.expression));
      else ts.forEachChild(n, visit);
    };
    ts.forEachChild(node, visit);
    return out;
  }

  private callExpr(node: ts.CallExpression, pos: Pos): Expr {
    const { ts } = this;
    const { expression: callee } = node;
    if (
      (ts.isIdentifier(callee) && callee.text === 'require') ||
      callee.kind === ts.SyntaxKind.ImportKeyword
    ) {
      const arg = node.arguments[0];
      if (arg && ts.isStringLiteralLike(arg)) {
        const target = this.resolver.resolve(this.file, arg.text);
        if (target !== undefined) return { k: 'ns', pos, file: target };
        // `const x = require('pkg')` is used both as the default export and as the namespace
        return { k: 'import', pos, module: arg.text, path: ['\u0000require'] };
      }
    }
    const args = node.arguments.map((a) => this.argument(a));
    if (callee.kind === ts.SyntaxKind.SuperKeyword) {
      const cls = this.options.program.classes.get(this.classes[this.classes.length - 1] ?? '');
      return { k: 'call', pos, callee: { k: 'super', pos, cls: cls?.id ?? '' }, args };
    }
    return this.queryResult(
      this.withSql({ k: 'call', pos, callee: this.expr(callee), args }, node.arguments[0], callee),
      node,
    );
  }

  /** `pool.query('SELECT imie FROM klienci')`: the text says which columns of which table come back. */
  private withSql(
    call: Extract<Expr, { k: 'call' }>,
    text: ts.Node | undefined,
    callee: ts.Node,
  ): Expr {
    if (text === undefined) return call;
    const { ts } = this;
    // A text written at the call costs nothing to look at. A name is looked up only where the call
    // is one that asks a database: the lookup of every first argument of every call is not free.
    const name = ts.isPropertyAccessExpression(callee)
      ? callee.name.text
      : ts.isIdentifier(callee)
        ? callee.text
        : '';
    const sql = this.sqlText(text, 0, ASKS_DATABASE.test(name));
    if (sql !== undefined && isSelect(sql)) call.sql = readSql(sql) ?? 'unread';
    return call;
  }

  /** The text of a query as far as the code writes it; a value put into it is a hole. */
  private sqlText(node: ts.Node, depth: number, byName: boolean): string | undefined {
    const { ts } = this;
    if (depth > 6) return undefined;
    if (ts.isStringLiteralLike(node)) return node.text;
    if (ts.isTemplateExpression(node))
      return node.head.text + node.templateSpans.map((s) => SQL_HOLE + s.literal.text).join('');
    if (ts.isParenthesizedExpression(node) || ts.isAsExpression(node))
      return this.sqlText(node.expression, depth + 1, byName);
    // sql`SELECT … WHERE id = ${id}` given to the call
    if (ts.isTaggedTemplateExpression(node)) return this.sqlText(node.template, depth + 1, byName);
    if (
      ts.isCallExpression(node) &&
      ts.isPropertyAccessExpression(node.expression) &&
      /^(?:trim|trimStart|trimEnd|join)$/.test(node.expression.name.text)
    ) {
      const { expression: of, name } = node.expression;
      if (name.text !== 'join') return this.sqlText(of, depth + 1, byName);
      // ['SELECT …', 'FROM …'].join(' ')
      const [by] = node.arguments;
      if (!ts.isArrayLiteralExpression(of) || (by !== undefined && !ts.isStringLiteralLike(by)))
        return undefined;
      const pieces = of.elements.map((e) => this.sqlText(e, depth + 1, byName));
      if (pieces[0] === undefined) return undefined;
      return pieces.map((s) => s ?? SQL_HOLE).join(by?.text ?? ',');
    }
    if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.PlusToken) {
      const left = this.sqlText(node.left, depth + 1, byName);
      // the text has to begin with what is written, or nobody knows whether it is a query
      if (left === undefined) return undefined;
      return left + (this.sqlText(node.right, depth + 1, byName) ?? SQL_HOLE);
    }
    // `{ text: 'SELECT …', values: [...] }` of pg
    if (ts.isObjectLiteralExpression(node)) {
      const text = node.properties.find(
        (p): p is ts.PropertyAssignment =>
          ts.isPropertyAssignment(p) &&
          ts.isIdentifier(p.name) &&
          (p.name.text === 'text' || p.name.text === 'sql'),
      );
      return text ? this.sqlText(text.initializer, depth + 1, byName) : undefined;
    }
    if (byName && ts.isIdentifier(node)) {
      const decl = this.checker.getSymbolAtLocation(node)?.declarations?.[0];
      const isConst =
        decl !== undefined &&
        ts.isVariableDeclaration(decl) &&
        ts.isVariableDeclarationList(decl.parent) &&
        (decl.parent.flags & ts.NodeFlags.Const) !== 0;
      return isConst && decl.initializer
        ? this.sqlText(decl.initializer, depth + 1, byName)
        : undefined;
    }
    return undefined;
  }

  /** `db.$queryRaw<Order[]>`…``: the SQL is not read, but the code says what comes back. */
  private queryResult(call: Expr, node: ts.CallExpression | ts.TaggedTemplateExpression): Expr {
    if (call.k !== 'call' || node.typeArguments?.length !== 1) return call;
    const name = call.callee.k === 'prop' ? (call.callee.name ?? '') : '';
    return /^\$?(?:queryRaw(?:Unsafe)?|query|any|one|many|oneOrNone|manyOrNone|all|get|first)$/.test(
      name,
    )
      ? this.withType(call, node.typeArguments[0])
      : call;
  }

  /**
   * `r.rows as { email: string }[]` where `r` is the answer of a query whose text names one table: the
   * fields are fields of that table. A type written in place has no name of its own, and without this
   * every table of the map with such a field would be meant.
   */
  private ofQueriedTable(e: Expr, from: ts.Expression): Expr {
    if (e.k !== 'typed' || e.hint.k !== 'shape' || e.hint.unnamed !== true) return e;
    const table = this.queriedTable(from, 0);
    if (table !== undefined) e.hint = { ...e.hint, name: table, queried: true };
    return e;
  }

  private queriedTable(node: ts.Expression, depth: number): string | undefined {
    const { ts } = this;
    if (depth > 6) return undefined;
    if (
      ts.isParenthesizedExpression(node) ||
      ts.isAwaitExpression(node) ||
      ts.isNonNullExpression(node) ||
      ts.isPropertyAccessExpression(node) ||
      ts.isElementAccessExpression(node)
    )
      return this.queriedTable(node.expression, depth + 1);
    if (ts.isIdentifier(node)) {
      const decl = this.checker.getSymbolAtLocation(node)?.declarations?.[0];
      const isConst =
        decl !== undefined &&
        ts.isVariableDeclaration(decl) &&
        ts.isVariableDeclarationList(decl.parent) &&
        (decl.parent.flags & ts.NodeFlags.Const) !== 0;
      return isConst && decl.initializer && ts.isIdentifier(decl.name)
        ? this.queriedTable(decl.initializer, depth + 1)
        : undefined;
    }
    if (!ts.isCallExpression(node) || !ts.isPropertyAccessExpression(node.expression))
      return undefined;
    if (!/^\$?(?:queryRaw(?:Unsafe)?|query|execute)$/.test(node.expression.name.text))
      return undefined;
    const [text] = node.arguments;
    return text !== undefined && ts.isStringLiteralLike(text) ? tableOfSql(text.text) : undefined;
  }

  private property(p: ts.ObjectLiteralElementLike): ObjProp[] {
    const { ts } = this;
    const pos = this.pos(p);
    if (ts.isSpreadAssignment(p))
      return [{ pos, key: null, spread: true, value: this.expr(p.expression) }];
    if (ts.isShorthandPropertyAssignment(p))
      return [{ pos, key: p.name.text, shorthand: true, value: this.identifier(p.name) }];
    const key = propertyName(ts, p.name);
    if (ts.isPropertyAssignment(p)) {
      const value = this.expr(p.initializer, key);
      if (key !== undefined) return [{ pos, key, value }];
      const keyExpr = ts.isComputedPropertyName(p.name) ? this.expr(p.name.expression) : undefined;
      return [{ pos, key: null, keyExpr, value }];
    }
    if (ts.isMethodDeclaration(p) && key !== undefined)
      return [{ pos, key, value: { k: 'fn', pos, fn: this.lowerFunction(p, key) } }];
    if (ts.isGetAccessor(p) && p.body && key !== undefined) {
      const callee: Expr = { k: 'fn', pos, fn: this.lowerFunction(p, key) };
      return [{ pos, key, value: { k: 'call', pos, callee, args: [] } }];
    }
    return [];
  }

  private binary(node: ts.BinaryExpression, pos: Pos): Expr {
    const { ts } = this;
    const K = ts.SyntaxKind;
    const op = node.operatorToken.kind;
    switch (op) {
      case K.PlusToken: {
        // `a + b + c + …` is a long chain to the left
        const parts: ts.Expression[] = [];
        let left: ts.Expression = node;
        while (ts.isBinaryExpression(left) && left.operatorToken.kind === K.PlusToken) {
          parts.unshift(left.right);
          left = left.left;
        }
        parts.unshift(left);
        const first = this.expr(left);
        return {
          k: 'tmpl',
          pos,
          parts: parts.map((x, i) => (i === 0 ? first : this.expr(x))),
          partPos: parts.map((x) => this.pos(x)),
          concat: true,
          ...addressPieces(
            parts.map((x) => (ts.isStringLiteralLike(x) ? x.text : undefined)),
            true,
          ),
          start: first.k === 'lit' ? first.start : undefined,
          into: addresses(
            parts.map((_, i) => {
              const before = parts[i - 1];
              return before && ts.isStringLiteralLike(before) ? before.text : '';
            }),
            (i) => {
              const x = parts[i];
              return x !== undefined && ts.isStringLiteralLike(x);
            },
          ),
        };
      }
      case K.AmpersandAmpersandToken:
        return {
          k: 'alt',
          pos,
          evaluated: [this.expr(node.left)],
          options: [this.expr(node.right)],
        };
      case K.BarBarToken:
      case K.QuestionQuestionToken:
        return { k: 'alt', pos, options: [this.expr(node.left), this.expr(node.right)] };
      case K.CommaToken:
        return { k: 'seq', pos, exprs: [this.expr(node.left), this.expr(node.right)] };
      case K.EqualsToken: {
        const name = ts.isPropertyAccessExpression(node.left) ? node.left.name.text : undefined;
        return {
          k: 'assign',
          pos,
          op: '=',
          target: this.expr(node.left),
          value: this.expr(node.right, name),
        };
      }
      case K.PlusEqualsToken:
        return {
          k: 'assign',
          pos,
          op: '+=',
          target: this.expr(node.left),
          value: this.expr(node.right),
          address: addressPieces(
            [undefined, ts.isStringLiteralLike(node.right) ? node.right.text : undefined],
            true,
          ).address,
        };
      case K.QuestionQuestionEqualsToken:
      case K.BarBarEqualsToken:
      case K.AmpersandAmpersandEqualsToken:
        return {
          k: 'assign',
          pos,
          op: '??=',
          target: this.expr(node.left),
          value: this.expr(node.right),
        };
    }
    const parts = [this.expr(node.left), this.expr(node.right)];
    const carries =
      op === K.MinusToken ||
      op === K.AsteriskToken ||
      op === K.SlashToken ||
      op === K.PercentToken ||
      op === K.AsteriskAsteriskToken ||
      op === K.AmpersandToken ||
      op === K.BarToken ||
      op === K.CaretToken;
    if (carries) return { k: 'arith', pos, parts };
    const isSame = op === K.EqualsEqualsEqualsToken || op === K.EqualsEqualsToken;
    const isOther = op === K.ExclamationEqualsEqualsToken || op === K.ExclamationEqualsToken;
    return { k: 'bool', pos, parts, ...(isSame ? { op: 'eq' } : isOther ? { op: 'ne' } : {}) };
  }
}

function propertyName(ts: TypeScript, name: ts.PropertyName): string | undefined {
  if (
    ts.isIdentifier(name) ||
    ts.isStringLiteralLike(name) ||
    ts.isNumericLiteral(name) ||
    ts.isPrivateIdentifier(name)
  )
    return name.text;
  if (ts.isComputedPropertyName(name) && ts.isStringLiteralLike(name.expression))
    return name.expression.text;
  return undefined;
}

/** The written text that a decorator of this name is called with: `@OnEvent('konto.nowe')`. */
function decoratorText(ts: TypeScript, node: ts.Node, name: string): string | null | undefined {
  if (!ts.canHaveDecorators(node)) return undefined;
  for (const d of ts.getDecorators(node) ?? []) {
    const x = d.expression;
    if (!ts.isCallExpression(x) || !ts.isIdentifier(x.expression) || x.expression.text !== name)
      continue;
    const [first] = x.arguments;
    if (first === undefined) return null;
    if (ts.isStringLiteralLike(first)) return first.text;
    // `@Processor({ name: 'poczta' })`
    if (ts.isObjectLiteralExpression(first))
      for (const p of first.properties)
        if (
          ts.isPropertyAssignment(p) &&
          ts.isIdentifier(p.name) &&
          p.name.text === 'name' &&
          ts.isStringLiteralLike(p.initializer)
        )
          return p.initializer.text;
    return null;
  }
  return undefined;
}

/** NestJS: `@OnEvent('x')` on a method, `@Process('x')` or `process()` in a `@Processor('queue')` class. */
function listensTo(ts: TypeScript, node: ts.MethodDeclaration): string[] {
  const out: string[] = [];
  const event = decoratorText(ts, node, 'OnEvent');
  if (typeof event === 'string') out.push(eventKey(event));
  const queue = decoratorText(ts, node.parent, 'Processor');
  if (typeof queue === 'string') {
    const job = decoratorText(ts, node, 'Process');
    const isWorker = ts.isIdentifier(node.name) && node.name.text === 'process';
    if (typeof job === 'string') out.push(queueKey(queue, job));
    else if (job === null || isWorker) out.push(queueKey(queue));
  }
  return out;
}

function decoratorName(ts: TypeScript, node: ts.Node): string | undefined {
  if (!ts.canHaveDecorators(node)) return undefined;
  for (const d of ts.getDecorators(node) ?? []) {
    const x = ts.isCallExpression(d.expression) ? d.expression.expression : d.expression;
    if (ts.isIdentifier(x)) return x.text;
  }
  return undefined;
}

/** `(req, res)`, `(err, req, res, next)`: a handler of Express by the usual names. */
function isHandler(ts: TypeScript, node: ts.FunctionLikeDeclaration, i: number): boolean {
  const name = (n: number): string => {
    const p = node.parameters[n]?.name;
    return p && ts.isIdentifier(p) ? p.text : '';
  };
  return /^_?(?:req|request)$/.test(name(i)) && /^_?(?:res|response|reply)$/.test(name(i + 1));
}

/**
 * The table a query reads, where its text names exactly one. Anything else (a join, a union, a second
 * table after a comma, a word after FROM that may be a column, as in `EXTRACT(YEAR FROM born)`) is no
 * answer: a table that is left out here would be a recipient that the report does not name.
 */
export function tableOfSql(sql: string): string | undefined {
  if (!/^\s*select\b/i.test(sql) || /--|\/\*/.test(sql)) return undefined;
  const sources = sql.match(/\b(?:from|join|into|update|union|intersect|except|apply)\b/gi) ?? [];
  const read = /\bfrom\s+([A-Za-z_][\w.]*)(?![\w."`[(])(.*)$/is.exec(sql);
  if (sources.length !== 1 || !read) return undefined;
  const [, table, rest = ''] = read;
  const others = rest.split(
    /\b(?:where|group|order|having|limit|offset|fetch|for|window)\b/i,
    1,
  )[0];
  return others?.includes(',') === true ? undefined : table;
}

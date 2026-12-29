/**
 * Python front end: lowers the tree of `py/parser.ts` into the intermediate language. Names are settled
 * from the text of the imports (`py/project.ts`); a package is known by the name it is imported under, with
 * `py:` before it. Nothing is executed and no installed package is read.
 */
import { addresses, addressPieces } from './address.js';
import { FlowBudgetError } from '../internal.js';
import type {
  Arg,
  Cls,
  Expr,
  Fn,
  ObjProp,
  Param,
  ParamHint,
  Pattern,
  Pos,
  Program,
  PyModel,
  Stmt,
} from './ir.js';
import {
  PySyntaxError,
  type PyArg,
  type PyCall,
  type PyClass,
  type PyComp,
  type PyDef,
  type PyExpr,
  type PyFile,
  type PyParam,
  type PyPattern,
  type PyStmt,
  type Span,
} from './py/ast.js';
import {
  classAssignments,
  djangoTable,
  dottedName,
  lastName,
  metaOf,
  modelColumns,
  snake,
  textOf,
  unescape,
  type PyOrm,
} from './py/models.js';
import { patternSays } from './cuts.js';
import { parsePython } from './py/parser.js';
import { unusedPython } from './py/unused.js';
import type { Aside } from './unused.js';
import { PY, PyProject, topNames, type ModuleNames, type Ref } from './py/project.js';
import { isSelect, readSql, SQL_HOLE } from './sql-read.js';
import { literalFacts, type SourceText } from './ts-front.js';

export interface PyFrontOptions {
  /** What the files that are not followed say: see `unused.ts`. */
  aside?: (() => Aside) | undefined;
  files: readonly SourceText[];
  /** Every Python file of the project, also one that is left out or cannot be read. */
  all?: readonly string[] | undefined;
  program: Program;
  /** The entity of the data map that a name of the code means. */
  entityOf(name: string): string | undefined;
  /** Throws when the time for this stage is up. */
  tick(): void;
  /** Has this share of the time for this stage passed? */
  isLate(share: number): boolean;
}

/** The module of names that Python brings along. */
export const PY_BUILTINS = `${PY}builtins`;
/** Values that this front end makes itself: a model, a form, a piece of a text. */
export const PY_MODEL = `${PY}@model`;
export const PY_FORM = `${PY}@form`;
/** Marks in the path of a form: the fields it shows, or those it leaves out. */
export const PY_FORM_ONLY = '@fields:';
export const PY_FORM_OMIT = '@exclude:';

const BUILTINS = new Set(
  [
    'print open len str int float bool bytes bytearray list dict set frozenset tuple range enumerate zip',
    'map filter sorted reversed sum min max any all abs round repr format getattr setattr hasattr',
    'delattr isinstance issubclass type id hash iter next input vars dir callable super object property',
    'staticmethod classmethod divmod pow ord chr hex oct bin ascii slice memoryview exec eval compile',
    'globals locals breakpoint Exception BaseException ValueError TypeError KeyError IndexError',
    'RuntimeError AttributeError NotImplementedError OSError IOError LookupError StopIteration',
    'PermissionError FileNotFoundError TimeoutError ConnectionError ZeroDivisionError AssertionError',
    'ImportError ModuleNotFoundError UnicodeDecodeError UnicodeEncodeError ArithmeticError',
    'NotImplemented __name__ __file__ __doc__ __package__ __debug__ aiter anext',
  ]
    .join(' ')
    .split(' '),
);

/** Calls whose first argument is a query. */
const ASKS = new Set(
  [
    'execute executemany executescript exec_driver_sql fetch fetchrow fetchval fetch_all fetch_one',
    'fetch_val read_sql read_sql_query raw scalar scalars exec query mogrify',
  ]
    .join(' ')
    .split(' '),
);
/** Wrappers of a query text: `text("SELECT …")`. */
const SQL_WRAPPERS = /^(?:text|SQL|sql|TextClause|RawSQL)$/;

const REQUEST_TYPE =
  /^(?:django\.http(?:\.request)?\.HttpRequest|rest_framework\.request\.Request|flask(?:\.wrappers)?\.Request|fastapi(?:\.requests)?\.Request|starlette\.requests\.Request|aiohttp\.web(?:_request)?\.(?:Base)?Request|werkzeug(?:\.wrappers)?\.Request)$/;
/** `from flask import request`: the request of this call, wherever it is read. */
const REQUEST_OBJECT = /^(?:flask|flask\.globals|quart)\.request$/;
const ENVIRON = /^os\.environ$/;
/** What FastAPI reads from the request for a parameter: `email: str = Form(...)`. */
const FROM_REQUEST = /^fastapi(?:\.\w+)*\.(?:Form|Query|Body|Header|Cookie|File|UploadFile)$/;
const ROUTE_DECORATOR =
  /^(?:route|get|post|put|patch|delete|head|options|api_view|websocket|api_route|action)$/;
const PLAIN_TYPE =
  /^(?:int|float|bool|complex|date|datetime|time|timedelta|Decimal|UUID|PositiveInt|NonNegativeInt)$/;
const HOLDER_TYPE =
  /^(?:Optional|Annotated|Union|Final|ClassVar|Required|NotRequired|Awaitable|Coroutine|Type|type)$/;
const LIST_TYPE =
  /^(?:list|List|Sequence|Iterable|Iterator|Collection|tuple|Tuple|set|Set|FrozenSet|frozenset|QuerySet|Generator|AsyncIterator|AsyncGenerator|MutableSequence|deque)$/;
const TYPING =
  /^(?:typing|typing_extensions|collections|collections\.abc|builtins|types|abc|enum|decimal|datetime|uuid|pathlib|pydantic|pydantic\.\w+)(?:\.|$)/;

const DATA_DECORATOR =
  /^(?:dataclass|define|frozen|mutable|attrs|s|attributes|pydantic_dataclass)$/;
const DATA_BASE =
  /^(?:pydantic(?:\.main|\.v1)?\.BaseModel|typing(?:_extensions)?\.(?:NamedTuple|TypedDict)|pydantic\.dataclasses\.dataclass|msgspec\.Struct)$/;
const FORM_BASE =
  /(?:^|\.)(?:Form|ModelForm|BaseForm|FlaskForm|Serializer|ModelSerializer|HyperlinkedModelSerializer|ListSerializer|Schema|SQLAlchemyAutoSchema|SQLAlchemySchema)$/;
const DJANGO_MODEL =
  /^django\.(?:db\.models(?:\.base)?\.Model|contrib\.auth\.(?:models|base_user)\.(?:AbstractUser|AbstractBaseUser|PermissionsMixin))$/;
const DECLARATIVE =
  /^sqlalchemy(?:\.\w+)*\.(?:DeclarativeBase|DeclarativeBaseNoMeta|MappedAsDataclass|declarative_base)$/;

interface ClassInfo {
  kind: 'model' | 'data' | 'form' | 'plain';
  /** A base that maps no table itself: `class Base(DeclarativeBase)`, an abstract Django model. */
  isBase?: boolean;
  orm?: PyOrm;
  model?: PyModel;
  /** Fields of a class of data, in the order of its arguments. */
  fields: string[];
  /** Names that hold a manager of Django. */
  managers: Set<string>;
  hasMethods: boolean;
  /** Bases from packages, with all those of the bases in the project. */
  ext: string[];
}

interface Shared {
  /** Private functions and methods that nothing names: known when every file is parsed. */
  unused: ReadonlySet<PyDef>;
  project: PyProject;
  owners: Map<string, { owner: FileLowering; node: PyClass }>;
  infos: Map<string, ClassInfo>;
}

export function lowerPython(options: PyFrontOptions): {
  syntaxErrors: string[];
  tooDeep: string[];
  /** Files that the time was too short for. */
  late: string[];
} {
  const syntaxErrors: string[] = [];
  const tooDeep: string[] = [];
  const late: string[] = [];
  const parsed: FileLowering[] = [];
  const shared: Shared = {
    project: new PyProject(new Set([...(options.all ?? []), ...options.files.map((f) => f.file)])),
    owners: new Map(),
    infos: new Map(),
    unused: new Set(),
  };
  const trees: Parameters<typeof unusedPython>[0][number][] = [];
  for (const { file, text } of options.files) {
    // what is read has to be followed as well
    if (options.isLate(0.5)) {
      late.push(file);
      continue;
    }
    try {
      const tree = parsePython(text);
      trees.push({ file, text, tree });
      const lowering = new FileLowering(options, shared, file, text, tree);
      // names first: a function may be used before its file is read
      lowering.declare();
      parsed.push(lowering);
    } catch (error) {
      if (error instanceof PySyntaxError)
        (error.reason === 'too_deep' ? tooDeep : syntaxErrors).push(file);
      else if (error instanceof RangeError) tooDeep.push(file);
      else throw error;
    }
  }
  // a file that was not read may name anything: then nothing counts as unreached
  if (syntaxErrors.length + tooDeep.length + late.length === 0)
    shared.unused = unusedPython(trees, options.aside);
  for (const l of parsed) {
    if (options.isLate(1)) {
      late.push(l.file);
      continue;
    }
    try {
      l.run();
    } catch (error) {
      if (error instanceof RangeError) tooDeep.push(l.file);
      else if (error instanceof FlowBudgetError) late.push(l.file);
      else throw error;
    }
  }
  return { syntaxErrors, tooDeep, late };
}

/** Where an installation says what it is: read as one case of many, never as a constant. */
const SETTINGS_FILE =
  /(?:^|\/)(?:settings|local_settings|config|conf|configuration|ustawienia|konfiguracja|env|local)\w*\.py$|(?:^|\/)(?:settings|config|conf)\/[^/]+\.py$/i;
const OF_THE_SERVER = /^(?:DEBUG|TESTING|TEST|ENV|ENVIRONMENT|DEVELOPMENT|PRODUCTION|STAGING)$/;
/** Functions of `re` whose first argument is the pattern. */
const RE_CALL = /^re\.(?:sub|subn|search|match|fullmatch|findall|finditer|split|compile)$/;

interface KeptText {
  first: PyExpr;
  more: PyExpr[];
  again: number;
}

interface Scope {
  fn: Fn;
  outer?: Scope | undefined;
  isModule?: boolean;
  locals: Set<string>;
  /** Imports made inside the function. */
  refs: Map<string, Ref>;
  globals: Set<string>;
  /** `self` or `cls` of a method. */
  self?: { name: string; make: (pos: Pos) => Expr } | undefined;
  texts: Map<string, KeptText>;
  /** Parameters that hold the body of a request, with the class of data that their type names. */
  bodies?: Map<string, string>;
}

const EXPR_CHILDREN = (e: PyExpr): (PyExpr | null | undefined)[] => {
  switch (e.kind) {
    case 'fstring':
      return e.parts.map((p) => ('expr' in p ? p.expr : null));
    case 'tuple':
    case 'list':
    case 'set':
      return e.items;
    case 'dict':
      return e.items.flatMap((i) => [i.key, i.value]);
    case 'attr':
      return [e.obj];
    case 'sub':
      return [e.obj, e.index];
    case 'slice':
      return [e.lower, e.upper, e.step];
    case 'call':
      return [e.callee, ...e.args.map((a) => a.value)];
    case 'unary':
    case 'await':
    case 'starred':
      return [e.expr];
    case 'binary':
      return [e.left, e.right];
    case 'bool':
      return e.values;
    case 'compare':
      return e.parts;
    case 'ifexp':
      return [e.test, e.then, e.else];
    case 'yield':
      return [e.expr];
    case 'named':
      return [e.value];
    default:
      return [];
  }
};

/** Names bound by `:=` in an expression. A comprehension binds them in the function around it. */
function walrusNames(e: PyExpr | null | undefined, into: Set<string>, depth = 0): void {
  if (!e || depth > 200) return;
  if (e.kind === 'named') into.add(e.target.name);
  if (e.kind === 'comp') {
    walrusNames(e.elt, into, depth + 1);
    walrusNames(e.value, into, depth + 1);
    for (const c of e.clauses) {
      walrusNames(c.iter, into, depth + 1);
      for (const x of c.ifs) walrusNames(x, into, depth + 1);
    }
    return;
  }
  for (const x of EXPR_CHILDREN(e)) walrusNames(x, into, depth + 1);
}

function targetNames(e: PyExpr, into: Set<string>): void {
  if (e.kind === 'name') into.add(e.name);
  else if (e.kind === 'tuple' || e.kind === 'list') for (const x of e.items) targetNames(x, into);
  else if (e.kind === 'starred') targetNames(e.expr, into);
}

function patternNames(p: PyPattern, into: Set<string>): void {
  switch (p.kind) {
    case 'capture':
      into.add(p.name);
      break;
    case 'star':
      if (p.name !== null) into.add(p.name);
      break;
    case 'seq':
      for (const x of p.items) patternNames(x, into);
      break;
    case 'map':
      for (const x of p.items) patternNames(x.pattern, into);
      if (p.rest !== null) into.add(p.rest);
      break;
    case 'class':
      for (const x of p.positional) patternNames(x, into);
      for (const x of p.keywords) patternNames(x.pattern, into);
      break;
    case 'or':
      for (const x of p.options) patternNames(x, into);
      break;
    case 'as':
      patternNames(p.pattern, into);
      into.add(p.name);
      break;
    default:
      break;
  }
}

class FileLowering {
  private readonly program: Program;
  private readonly names: ModuleNames;
  private scope: Scope;
  private cls: { id: string; info: ClassInfo } | undefined;
  private readonly moduleScope: Scope;

  constructor(
    private readonly options: PyFrontOptions,
    private readonly shared: Shared,
    readonly file: string,
    private readonly text: string,
    private readonly tree: PyFile,
  ) {
    this.program = options.program;
    this.names = topNames(file, tree.body);
    const pos: Pos = { file, line: 1, column: 1, start: 0, end: 0 };
    const fn = this.newFn(`${file}#module`, '(plik)', pos);
    fn.module = true;
    this.moduleScope = {
      fn,
      isModule: true,
      locals: new Set(),
      refs: new Map(),
      globals: new Set(),
      texts: new Map(),
    };
    this.scope = this.moduleScope;
  }

  declare(): void {
    this.shared.project.add(this.names);
    const visit = (body: readonly PyStmt[], depth: number): void => {
      if (depth > 60) return;
      for (const s of body) {
        if (s.kind === 'class') {
          this.shared.owners.set(`${this.file}#class${s.start}`, { owner: this, node: s });
          visit(s.body, depth + 1);
        } else if (s.kind === 'def') visit(s.body, depth + 1);
        else if (s.kind === 'if' || s.kind === 'while' || s.kind === 'for') {
          visit(s.body, depth + 1);
          visit(s.orelse, depth + 1);
        } else if (s.kind === 'with') visit(s.body, depth + 1);
        else if (s.kind === 'try') {
          visit(s.body, depth + 1);
          for (const h of s.handlers) visit(h.body, depth + 1);
          visit(s.orelse, depth + 1);
          visit(s.finalbody, depth + 1);
        }
      }
    };
    visit(this.tree.body, 0);
  }

  run(): void {
    const { fn } = this.moduleScope;
    this.program.fns.set(fn.id, fn);
    this.program.modules.push(fn.id);
    this.scope = this.moduleScope;
    for (const [name, top] of this.names.top)
      if (top.k === 'var' && top.value && top.count === 1)
        this.scope.texts.set(name, { first: top.value, more: [], again: 0 });
    for (const one of this.block(this.tree.body)) fn.body.push(one);
    for (const s of this.tree.skipped)
      this.program.gaps.push({
        code: 'py_unsupported',
        pos: { file: this.file, line: s.line, column: s.column, start: 0, end: 0 },
      });
  }

  // ---------------------------------------------------------------- names

  private pos(s: Span): Pos {
    return { file: this.file, line: s.line, column: s.column, start: s.start, end: s.end };
  }

  private newFn(id: string, name: string, pos: Pos): Fn {
    return { id, name, file: this.file, lang: 'py', pos, params: [], body: [], locals: new Set() };
  }

  private moduleSym(file: string, name: string): string {
    return `${PY}${file}:${name}`;
  }

  /** What a name means where it stands, when the text of the file settles it. */
  private nameRef(name: string): Ref | 'local' | 'self' | undefined {
    for (let s: Scope | undefined = this.scope; s; s = s.outer) {
      if (s.isModule === true) break;
      if (s.self?.name === name) return 'self';
      if (s.globals.has(name)) break;
      const ref = s.refs.get(name);
      if (ref) return ref;
      if (s.locals.has(name)) return 'local';
    }
    return this.shared.project.top(this.file, name);
  }

  private ident(name: string, pos: Pos): Expr {
    for (let s: Scope | undefined = this.scope; s; s = s.outer) {
      if (s.isModule === true) break;
      if (s.self?.name === name) return s.self.make(pos);
      if (s.globals.has(name)) break;
      const ref = s.refs.get(name);
      if (ref) return this.refExpr(ref, name, pos);
      if (s.locals.has(name)) {
        const sym = `${s.fn.id}$${name}`;
        s.fn.locals.add(sym);
        return { k: 'var', pos, sym, name };
      }
    }
    const top = this.shared.project.top(this.file, name);
    if (top) return this.refExpr(top, name, pos);
    if (this.names.top.has(name)) return this.ownVar(name, pos);
    if (BUILTINS.has(name))
      return { k: 'import', pos, module: PY_BUILTINS, path: [name], local: name };
    const star = this.shared.project.starPackage(this.file);
    if (star !== undefined) return { k: 'import', pos, module: star, path: [name], local: name };
    return { k: 'var', pos, sym: `pyglobal:${name}`, name };
  }

  private ownVar(name: string, pos: Pos): Expr {
    const sym = this.moduleSym(this.file, name);
    this.moduleScope.fn.locals.add(sym);
    return { k: 'var', pos, sym, name };
  }

  private refExpr(ref: Ref, local: string, pos: Pos): Expr {
    switch (ref.k) {
      case 'sym':
        if (ref.file === this.file) return this.ownVar(ref.name, pos);
        return { k: 'var', pos, sym: this.moduleSym(ref.file, ref.name), name: local };
      case 'cls':
        return { k: 'class', pos, cls: ref.id };
      case 'ext': {
        const dotted = extName(ref);
        if (REQUEST_OBJECT.test(dotted))
          return { k: 'typed', pos, e: { k: 'lit', pos }, hint: { k: 'request', framework: 'py' } };
        if (ENVIRON.test(dotted))
          return { k: 'import', pos, module: 'js', path: ['process', 'env'] };
        return { k: 'import', pos, module: ref.module, path: ref.path, local };
      }
      default:
        return { k: 'lit', pos };
    }
  }

  /** `a.b.c` when every step of it is settled by the text: a module, a class, a name of a package. */
  private staticRef(e: PyExpr): Ref | undefined {
    if (e.kind === 'name') {
      const found = this.nameRef(e.name);
      return found === 'local' || found === 'self' ? undefined : found;
    }
    if (e.kind !== 'attr') return undefined;
    const of = this.staticRef(e.obj);
    if (!of || of.k === 'sym' || of.k === 'cls') return undefined;
    if (of.k === 'ext' && (REQUEST_OBJECT.test(extName(of)) || ENVIRON.test(extName(of))))
      return undefined;
    return this.shared.project.member(of, e.name);
  }

  // ---------------------------------------------------------------- classes

  info(id: string): ClassInfo {
    const known = this.shared.infos.get(id);
    if (known) return known;
    const plain: ClassInfo = {
      kind: 'plain',
      fields: [],
      managers: new Set(),
      hasMethods: false,
      ext: [],
    };
    // a class that is its own base ends here
    this.shared.infos.set(id, plain);
    const found = this.shared.owners.get(id);
    if (!found) return plain;
    const made = found.owner.classify(found.node, id);
    this.shared.infos.set(id, made);
    return made;
  }

  private classify(node: PyClass, id: string): ClassInfo {
    const before = this.scope;
    // the bases are names of the top of the file
    this.scope = this.moduleScope;
    try {
      return this.classified(node, id);
    } finally {
      this.scope = before;
    }
  }

  private classified(node: PyClass, id: string): ClassInfo {
    const bases = node.bases.filter((b) => b.name === undefined && b.star === undefined);
    const refs = bases.map((b) => this.staticRef(b.value));
    const parents = refs.flatMap((r) => (r?.k === 'cls' && r.id !== id ? [this.info(r.id)] : []));
    const ext = [
      ...refs.flatMap((r) => (r?.k === 'ext' ? [extName(r)] : [])),
      ...parents.flatMap((p) => p.ext),
    ];
    const written = bases.map((b) => dottedName(b.value) ?? '');
    const assigned = classAssignments(node.body);
    const decorators = node.decorators.map((d) => lastName(d) ?? '');
    const hasMethods = node.body.some((s) => s.kind === 'def');
    const info: ClassInfo = { kind: 'plain', fields: [], managers: new Set(), hasMethods, ext };
    const calls = [...assigned.values()].flatMap((v) => (v?.kind === 'call' ? [v] : []));
    const model = (orm: PyOrm, table: string): ClassInfo => {
      const own = modelColumns(this.text, node, orm);
      const inherited = parents.flatMap((p) => (p.orm === orm ? (p.model?.columns ?? []) : []));
      const entity =
        this.options.entityOf(table) !== undefined
          ? table
          : this.options.entityOf(node.name) !== undefined
            ? node.name
            : table;
      return {
        ...info,
        kind: 'model',
        orm,
        model: {
          orm,
          table,
          entity,
          name: node.name,
          columns: [...new Set([...inherited, ...own.columns])],
          relations: own.relations,
          links: own.links,
        },
      };
    };
    for (const [name, value] of assigned)
      if (value?.kind === 'call' && /Manager$|^as_manager$/.test(lastName(value.callee) ?? ''))
        info.managers.add(name);

    const isDjango =
      ext.some((x) => DJANGO_MODEL.test(x)) ||
      parents.some((p) => p.orm === 'django') ||
      (written.some((w) => /(?:^|\.)\w*Model$/.test(w)) &&
        calls.some((c) => /^models\.\w+$/.test(dottedName(c.callee) ?? '')));
    if (isDjango) {
      const meta = metaOf(this.text, node);
      const made = model('django', meta.table ?? djangoTable(this.file, node.name));
      return meta.isAbstract ? { ...made, isBase: true } : made;
    }
    const isSqlModel = ext.includes('sqlmodel.SQLModel') || ext.includes('sqlmodel.main.SQLModel');
    const table = textOf(this.text, assigned.get('__tablename__'));
    if (isSqlModel) {
      const isTable = node.bases.some(
        (b) => b.name === 'table' && b.value.kind === 'const' && b.value.value === 'True',
      );
      if (isTable) return model('sqlmodel', table ?? node.name.toLowerCase());
      const fields = [
        ...parents.flatMap((p) => p.fields),
        ...modelColumns(this.text, node, 'sqlmodel').columns,
      ];
      return { ...info, kind: 'data', orm: 'sqlmodel', fields: [...new Set(fields)] };
    }
    const isDeclared =
      ext.some((x) => DECLARATIVE.test(x)) || parents.some((p) => p.orm === 'sqlalchemy');
    const hasColumns = calls.some((c) =>
      /^(?:Column|mapped_column)$/.test(lastName(c.callee) ?? ''),
    );
    if (table !== undefined || assigned.has('__table__'))
      return model('sqlalchemy', table ?? snake(node.name));
    if (hasColumns && (isDeclared || written.some((w) => /(?:^|\.)(?:Base|Model)$/.test(w))))
      return model('sqlalchemy', snake(node.name));
    if (isDeclared) return { ...info, isBase: true, orm: 'sqlalchemy' };
    // `Base = declarative_base()`; `class Klient(Base)` without columns of its own is still a base
    if (
      ext.some((x) => DATA_BASE.test(x)) ||
      decorators.some((d) => DATA_DECORATOR.test(d)) ||
      parents.some((p) => p.kind === 'data')
    ) {
      const own = node.body.flatMap((s) =>
        s.kind === 'assign' &&
        s.annotation !== undefined &&
        s.targets[0]?.kind === 'name' &&
        lastName(s.annotation) !== 'ClassVar'
          ? [s.targets[0].name]
          : [],
      );
      return {
        ...info,
        kind: 'data',
        fields: [...new Set([...parents.flatMap((p) => p.fields), ...own])],
      };
    }
    if (ext.some((x) => FORM_BASE.test(x)) || parents.some((p) => p.kind === 'form'))
      return { ...info, kind: 'form' };
    return info;
  }

  private lowerClass(node: PyClass): Expr {
    const id = `${this.file}#class${node.start}`;
    const pos = this.pos(node);
    const info = this.info(id);
    const cls: Cls = {
      id,
      name: node.name,
      file: this.file,
      bases: [],
      libBases: [],
      methods: new Map(),
      staticMethods: new Map(),
      fields: [],
    };
    for (const b of node.bases) {
      if (b.name !== undefined || b.star !== undefined) continue;
      const ref = this.staticRef(b.value);
      if (ref?.k === 'cls') cls.bases.push(ref.id);
      else if (ref?.k === 'ext') cls.libBases.push(`${ref.module}:${ref.path.join('.')}`);
      else cls.bases.push(dottedName(b.value) ?? '(baza)');
    }
    if (info.model && info.isBase !== true) {
      cls.entity = info.model.entity;
      this.program.pyModels.set(id, info.model);
    }
    this.program.classes.set(id, cls);
    const before = this.cls;
    this.cls = { id, info };
    const outer = this.scope;
    const synthetic: string[] = [];
    for (const s of node.body) {
      if (s.kind === 'def') {
        const marks = s.decorators.map((d) => dottedName(d.kind === 'call' ? d.callee : d) ?? '');
        const isStatic = marks.some((m) => /(?:^|\.)staticmethod$/.test(m));
        const isClass = marks.some((m) => /(?:^|\.)classmethod$/.test(m));
        const isGetter = marks.some((m) =>
          /(?:^|\.)(?:cached_)?property$|^hybrid_property$/.test(m),
        );
        const isSetter = marks.some((m) => /\.setter$/.test(m));
        const isCtor = s.name === '__init__';
        const fnId = this.lowerDef(s, {
          name: `${node.name}.${s.name}`,
          outer: outer.isModule === true ? undefined : outer,
          method: isStatic ? 'static' : isClass ? 'class' : 'instance',
          entry: !isCtor,
          suffix: isSetter ? 'set' : '',
        });
        if (isCtor) cls.ctor = fnId;
        else if (isSetter) (cls.setters ??= new Map()).set(s.name, fnId);
        else if (isGetter) (cls.getters ??= new Map()).set(s.name, fnId);
        else if (isStatic || isClass) cls.staticMethods.set(s.name, fnId);
        else cls.methods.set(s.name, fnId);
        continue;
      }
      if (s.kind !== 'assign' || info.kind === 'model') continue;
      const [target] = s.targets;
      if (s.targets.length !== 1 || target?.kind !== 'name') continue;
      if (info.kind === 'data') {
        if (s.annotation !== undefined) synthetic.push(target.name);
        continue;
      }
      if (s.value === null) continue;
      const value = this.expr(s.value, target.name);
      cls.fields.push({ name: target.name, value, isStatic: false });
      cls.fields.push({ name: target.name, value, isStatic: true });
    }
    // a class of data with methods of its own: its fields are set as its constructor would set them
    if (info.kind === 'data' && info.hasMethods && cls.ctor === undefined)
      cls.ctor = this.dataConstructor(node, id, info.fields);
    this.cls = before;
    return { k: 'class', pos, cls: id };
  }

  private dataConstructor(node: PyClass, cls: string, fields: readonly string[]): string {
    const pos = this.pos(node);
    const fn = this.newFn(`${this.file}#init${node.start}`, `${node.name}.__init__`, pos);
    fn.cls = cls;
    this.program.fns.set(fn.id, fn);
    for (const name of fields) {
      const sym = `${fn.id}$${name}`;
      fn.locals.add(sym);
      fn.params.push({ pattern: { k: 'bind', sym, name, pos } });
      fn.body.push({
        k: 'expr',
        pos,
        e: {
          k: 'assign',
          pos,
          op: '=',
          target: { k: 'prop', pos, obj: { k: 'this', pos, cls }, name },
          value: { k: 'var', pos, sym, name },
        },
      });
    }
    return fn.id;
  }

  /**
   * `class Meta: fields = ["imie", "email"]` of a serializer or a form of a model: these fields and no
   * others; `exclude`: all but these; `"__all__"` or nothing said: all. A class that computes fields
   * itself (`get_…`, `to_representation`) can read any field, so all stay.
   */
  private shown(id: string): string[] {
    const { owner, node } = this.shared.owners.get(id) ?? {};
    if (!owner || !node) return [];
    const meta = node.body.find((s): s is PyClass => s.kind === 'class' && s.name === 'Meta');
    // a class without its own `Meta` may take that of a parent, with fields of its own: all stay
    if (!meta) return [];
    const computes = node.body.some(
      (s) => s.kind === 'def' && /^(?:get_\w+|to_representation|to_internal_value)$/.test(s.name),
    );
    if (computes) return [];
    const names = (key: string): string[] | undefined => {
      const said = meta.body.flatMap((s) =>
        s.kind === 'assign' && s.targets[0]?.kind === 'name' && s.targets[0].name === key
          ? [s.value]
          : [],
      )[0];
      if (said?.kind !== 'list' && said?.kind !== 'tuple') return undefined;
      const out = said.items.map((x) => textOf(owner.text, x));
      return out.every((x): x is string => x !== undefined) ? out : undefined;
    };
    const only = names('fields');
    if (only) {
      // `kontakt = CharField(source="email")`: the field of the answer is filled from another one
      const sources = node.body.flatMap((s) =>
        s.kind === 'assign' && s.value?.kind === 'call'
          ? s.value.args.flatMap((x) =>
              x.name === 'source' ? [textOf(owner.text, x.value)?.split('.')[0] ?? '*'] : [],
            )
          : [],
      );
      if (sources.includes('*')) return [];
      return [`${PY_FORM_ONLY}${[...new Set([...only, ...sources])].join(',')}`];
    }
    const omit = names('exclude');
    return omit ? [`${PY_FORM_OMIT}${omit.join(',')}`] : [];
  }

  /** `Klient(imie=…)`: a record of a model, an object of data, a form, or an object of a class. */
  private construct(id: string, e: PyCall, pos: Pos): Expr {
    const info = this.info(id);
    const node = this.shared.owners.get(id)?.node;
    const callee: Expr = { k: 'class', pos: this.pos(e.callee), cls: id };
    if (info.model && info.isBase !== true)
      return {
        k: 'call',
        pos,
        callee: this.modelExpr(info.model, ['new'], pos),
        args: e.args.map((a) => this.arg(a)),
      };
    if (info.kind === 'form')
      return {
        k: 'call',
        pos,
        callee: {
          k: 'import',
          pos,
          module: PY_FORM,
          path: [node?.name ?? 'form', ...this.shown(id)],
        },
        args: e.args.map((a) => this.arg(a)),
      };
    const hasInit = node?.body.some((s) => s.kind === 'def' && s.name === '__init__') === true;
    if (info.kind === 'data' && !hasInit) {
      let at = 0;
      const props: ObjProp[] = e.args.map((a): ObjProp => {
        const value = this.expr(a.value, a.name);
        const p = this.pos(a);
        if (a.star !== undefined) return { pos: p, key: null, value, spread: true };
        return { pos: p, key: a.name ?? info.fields[at++] ?? null, value };
      });
      const made: Expr = { k: 'obj', pos, props };
      if (!info.hasMethods) return made;
      // each object keeps its own fields and takes them into its methods: what one label holds is not
      // what every label holds
      return {
        k: 'call',
        pos,
        callee: { k: 'import', pos, module: PY_BUILTINS, path: ['@data'] },
        args: [
          { e: callee, pos },
          { e: made, pos },
        ],
      };
    }
    return { k: 'new', pos, callee, args: e.args.map((a) => this.arg(a)), cls: id };
  }

  private modelExpr(model: PyModel, rest: string[], pos: Pos): Expr {
    return {
      k: 'import',
      pos,
      module: PY_MODEL,
      path: [model.orm, model.entity, model.name, ...rest],
      local: model.name,
    };
  }

  // ---------------------------------------------------------------- functions

  /**
   * `klient: KlientIn` inside a model of a request: the fields of `KlientIn` stand for `klient`, as deep
   * as the models go. A field of any other type stays itself.
   */
  private leaves(id: string, seen: Set<string>): string[] {
    const info = this.info(id);
    const { owner, node } = this.shared.owners.get(id) ?? {};
    if (!owner || !node || seen.has(id) || seen.size > 8) return info.fields;
    seen.add(id);
    const types = new Map(
      node.body.flatMap((s): [string, PyExpr][] =>
        s.kind === 'assign' && s.annotation !== undefined && s.targets[0]?.kind === 'name'
          ? [[s.targets[0].name, s.annotation]]
          : [],
      ),
    );
    const out = info.fields.flatMap((field) => {
      const inner = owner.dataClass(types.get(field));
      return inner === undefined || seen.has(inner) ? [field] : owner.leaves(inner, seen);
    });
    seen.delete(id);
    return [...new Set(out)];
  }

  /** The class of data that a type names, through `Optional[…]`, `list[…]` and `… | None`. */
  private dataClass(a: PyExpr | undefined, depth = 0): string | undefined {
    if (!a || depth > 6) return undefined;
    if (a.kind === 'string') {
      const name = textOf(this.text, a) ?? '';
      return /^[\p{L}_][\p{L}\p{N}_]*$/u.test(name)
        ? this.dataClass({ kind: 'name', name, ...spanOf(a) }, depth + 1)
        : undefined;
    }
    if (a.kind === 'binary' && a.op === '|')
      return this.dataClass(a.left, depth + 1) ?? this.dataClass(a.right, depth + 1);
    if (a.kind === 'sub') {
      const holder = lastName(a.obj) ?? '';
      if (!HOLDER_TYPE.test(holder) && !LIST_TYPE.test(holder)) return undefined;
      const inner = a.index.kind === 'tuple' ? a.index.items : [a.index];
      for (const x of inner) {
        const found = this.dataClass(x, depth + 1);
        if (found !== undefined) return found;
      }
      return undefined;
    }
    const ref = this.staticRef(a);
    return ref?.k === 'cls' && this.info(ref.id).kind === 'data' ? ref.id : undefined;
  }

  private hint(
    a: PyExpr | undefined,
    isRoute: boolean,
    isList = false,
    depth = 0,
  ): Pick<Param, 'hint' | 'isPlain' | 'isScalar'> {
    if (!a || depth > 6) return {};
    if (a.kind === 'string') {
      const name = textOf(this.text, a) ?? '';
      return /^[\p{L}_][\p{L}\p{N}_]*$/u.test(name)
        ? this.hint({ kind: 'name', name, ...spanOf(a) }, isRoute, isList, depth + 1)
        : {};
    }
    if (a.kind === 'binary' && a.op === '|') {
      const isNone = (x: PyExpr): boolean => x.kind === 'const' && x.value === 'None';
      return this.hint(isNone(a.left) ? a.right : a.left, isRoute, isList, depth + 1);
    }
    if (a.kind === 'sub') {
      const holder = lastName(a.obj) ?? '';
      const inner = a.index.kind === 'tuple' ? a.index.items : [a.index];
      const first = inner.find((x) => !(x.kind === 'const' && x.value === 'None'));
      if (HOLDER_TYPE.test(holder)) return this.hint(first, isRoute, isList, depth + 1);
      if (LIST_TYPE.test(holder)) return this.hint(first, isRoute, true, depth + 1);
      return this.hint(a.obj, isRoute, isList, depth + 1);
    }
    const ref = this.staticRef(a);
    if (ref?.k === 'cls') {
      const info = this.info(ref.id);
      const name = this.shared.owners.get(ref.id)?.node.name ?? '';
      if (info.model && info.isBase !== true)
        return {
          hint: {
            k: 'entity',
            entity: info.model.entity,
            model: name,
            basis: 'type_annotation',
            ...(isList && { list: true }),
          },
        };
      if (info.kind === 'data') {
        const shape: Extract<ParamHint, { k: 'shape' }> = {
          k: 'shape',
          name,
          fields: info.fields,
          props: {},
          ...(isList && { list: true }),
        };
        if (info.hasMethods && !isRoute) return { hint: { k: 'inst', cls: ref.id } };
        // the body of a request is flat for the engine: a model inside it gives its fields
        if (isRoute && !isList)
          return {
            hint: {
              k: 'request_body',
              shape: { ...shape, fields: this.leaves(ref.id, new Set()) },
            },
          };
        return { hint: shape };
      }
      return isList ? {} : { hint: { k: 'inst', cls: ref.id } };
    }
    if (ref?.k === 'ext') {
      const dotted = extName(ref);
      if (REQUEST_TYPE.test(dotted)) return { hint: { k: 'request', framework: 'py' } };
      const last = ref.path[ref.path.length - 1] ?? '';
      if (PLAIN_TYPE.test(last)) return { isPlain: true };
      if (TYPING.test(dotted) || isList) return {};
      return { hint: { k: 'lib', pkg: ref.module, path: [...ref.path, '()'] } };
    }
    if (a.kind === 'name') {
      if (PLAIN_TYPE.test(a.name)) return { isPlain: true };
      if (a.name === 'str' || a.name === 'bytes') return { isScalar: true };
    }
    return {};
  }

  private lowerDef(
    node: PyDef,
    how: {
      name: string;
      outer: Scope | undefined;
      method?: 'instance' | 'static' | 'class';
      entry: boolean;
      suffix?: string;
    },
  ): string {
    const id = `${this.file}#fn${node.start}${how.suffix ?? ''}`;
    const fn = this.newFn(id, how.name, this.pos(node.nameSpan));
    if (how.entry) fn.entry = true;
    if (this.shared.unused.has(node)) fn.unused = true;
    fn.parent = how.outer?.fn.id;
    if (how.method !== undefined && this.cls) {
      fn.cls = this.cls.id;
      if (how.method !== 'instance') fn.isStatic = true;
    }
    this.program.fns.set(id, fn);
    const cls = how.method !== undefined ? this.cls : undefined;
    const params = [...node.params];
    let self: Scope['self'];
    if (cls && how.method !== 'static' && params[0]?.mode === 'pos') {
      const first = params.shift();
      const model = cls.info.isBase === true ? undefined : cls.info.model;
      const name = this.shared.owners.get(cls.id)?.node.name ?? '';
      if (first)
        self = {
          name: first.name,
          make: (pos): Expr => {
            if (how.method === 'class') return { k: 'class', pos, cls: cls.id };
            const me: Expr = { k: 'this', pos, cls: cls.id };
            if (!model) return me;
            // the object of a model is a record of its table, whoever made it
            const hint: ParamHint = {
              k: 'entity',
              entity: model.entity,
              model: name,
              basis: 'type_annotation',
            };
            return {
              k: 'alt',
              pos,
              evaluated: [],
              options: [me, { k: 'typed', pos, e: { k: 'lit', pos }, hint }],
            };
          },
        };
    }
    const before = this.scope;
    const beforeCls = this.cls;
    this.scope = this.newScope(fn, how.outer, params, node.body, self);
    const isRoute = node.decorators.some((d) =>
      ROUTE_DECORATOR.test(lastName(d.kind === 'call' ? d.callee : d) ?? ''),
    );
    fn.params = this.params(params, isRoute, cls !== undefined || isRoute);
    // `def validate_email(self, value)` of a serializer: the framework gives it that field of the request
    const checked = cls?.info.kind === 'form' ? /^validate_(\w+)$/.exec(node.name)?.[1] : undefined;
    const [value] = fn.params;
    if (checked !== undefined && value && fn.params.length === 1) {
      const at = value.pattern.pos;
      value.default = {
        k: 'prop',
        pos: at,
        obj: { k: 'typed', pos: at, e: { k: 'lit', pos: at }, hint: { k: 'request_body' } },
        name: checked,
      };
    }
    const { hint } = this.hint(node.returns ?? undefined, false);
    if (hint && (hint.k === 'entity' || hint.k === 'shape')) fn.returns = hint;
    fn.body = this.block(node.body);
    this.scope = before;
    this.cls = beforeCls;
    return id;
  }

  private params(params: readonly PyParam[], isRoute: boolean, isHandler: boolean): Param[] {
    return params.map((p, i): Param => {
      const pos = this.pos(p);
      const sym = `${this.scope.fn.id}$${p.name}`;
      this.scope.fn.locals.add(sym);
      const out: Param = { pattern: { k: 'bind', sym, name: p.name, pos } };
      if (p.mode === 'star') out.rest = true;
      if (p.mode === 'dstar') out.named = true;
      if (p.annotation)
        out.typeName = this.text.slice(p.annotation.start, p.annotation.end).slice(0, 80);
      const said = this.hint(p.annotation, isRoute);
      if (said.hint) out.hint = said.hint;
      const body = said.hint?.k === 'request_body' ? this.dataClass(p.annotation) : undefined;
      if (body !== undefined) (this.scope.bodies ??= new Map()).set(p.name, body);
      if (said.isPlain) out.isPlain = true;
      if (said.isScalar) out.isScalar = true;
      const fromRequest =
        p.default?.kind === 'call' && FROM_REQUEST.test(extName(this.staticRef(p.default.callee)));
      if (fromRequest)
        out.default = {
          k: 'prop',
          pos,
          obj: { k: 'typed', pos, e: { k: 'lit', pos }, hint: { k: 'request_body' } },
          name: p.name,
        };
      else if (p.default) out.default = this.expr(p.default);
      // `def widok(request, pk)`: a view of Django, a handler of aiohttp
      if (
        out.hint === undefined &&
        p.annotation === undefined &&
        p.mode === 'pos' &&
        i === 0 &&
        /^(?:request|req)$/.test(p.name) &&
        (isHandler || this.scope.outer === this.moduleScope)
      )
        out.hint = { k: 'request', framework: 'py' };
      return out;
    });
  }

  private newScope(
    fn: Fn,
    outer: Scope | undefined,
    params: readonly { name: string }[],
    body: readonly PyStmt[],
    self?: Scope['self'],
  ): Scope {
    const scope: Scope = {
      fn,
      outer: outer ?? this.moduleScope,
      locals: new Set(params.map((p) => p.name)),
      refs: new Map(),
      globals: new Set(),
      self,
      texts: new Map(),
    };
    this.declared(body, scope, 0);
    for (const name of scope.globals) scope.locals.delete(name);
    return scope;
  }

  /** The names that a body binds, without what its inner functions bind. */
  private declared(body: readonly PyStmt[], scope: Scope, depth: number): void {
    if (depth > 100) return;
    const { locals } = scope;
    const text = (name: string, value: PyExpr | null, isMore: boolean): void => {
      const old = scope.texts.get(name);
      if (!value) return;
      if (isMore) old?.more.push(value);
      else if (old) old.again++;
      else scope.texts.set(name, { first: value, more: [], again: 0 });
    };
    for (const s of body)
      switch (s.kind) {
        case 'expr':
          walrusNames(s.expr, locals);
          break;
        case 'assign':
          for (const t of s.targets) {
            targetNames(t, locals);
            if (t.kind === 'name') text(t.name, s.value, false);
          }
          walrusNames(s.value, locals);
          break;
        case 'augassign':
          targetNames(s.target, locals);
          if (s.target.kind === 'name') text(s.target.name, s.value, s.op === '+=');
          break;
        case 'return':
          walrusNames(s.expr, locals);
          break;
        case 'global':
        case 'nonlocal':
          for (const n of s.names) scope.globals.add(n);
          break;
        case 'import':
          for (const n of s.names) {
            const bound = n.alias ?? n.module.split('.')[0] ?? n.module;
            const found = this.shared.project.imported(this.file, {
              k: 'import',
              level: 0,
              module: n.alias === null ? bound : n.module,
            });
            if (found) scope.refs.set(bound, found);
            else locals.add(bound);
          }
          break;
        case 'from':
          if (s.names === '*') break;
          for (const n of s.names) {
            const found = this.shared.project.imported(this.file, {
              k: 'import',
              level: s.level,
              module: s.module,
              name: n.name,
            });
            if (found) scope.refs.set(n.alias ?? n.name, found);
            else locals.add(n.alias ?? n.name);
          }
          break;
        case 'if':
        case 'while':
          walrusNames(s.test, locals);
          this.declared(s.body, scope, depth + 1);
          this.declared(s.orelse, scope, depth + 1);
          break;
        case 'for':
          targetNames(s.target, locals);
          this.declared(s.body, scope, depth + 1);
          this.declared(s.orelse, scope, depth + 1);
          break;
        case 'try':
          this.declared(s.body, scope, depth + 1);
          for (const h of s.handlers) {
            if (h.name !== null) locals.add(h.name);
            this.declared(h.body, scope, depth + 1);
          }
          this.declared(s.orelse, scope, depth + 1);
          this.declared(s.finalbody, scope, depth + 1);
          break;
        case 'with':
          for (const item of s.items) if (item.target) targetNames(item.target, locals);
          this.declared(s.body, scope, depth + 1);
          break;
        case 'def':
        case 'class':
          locals.add(s.name);
          break;
        case 'match':
          for (const c of s.cases) {
            patternNames(c.pattern, locals);
            this.declared(c.body, scope, depth + 1);
          }
          break;
        default:
          break;
      }
  }

  // ---------------------------------------------------------------- statements

  private block(body: readonly PyStmt[]): Stmt[] {
    const out: Stmt[] = [];
    for (const s of body) this.statement(s, out);
    return out;
  }

  private bindName(name: string, pos: Pos): Pattern {
    const e = this.ident(name, pos);
    return e.k === 'var' ? { k: 'bind', sym: e.sym, name, pos } : { k: 'target', e, pos };
  }

  private target(e: PyExpr): Pattern {
    const pos = this.pos(e);
    if (e.kind === 'name') return this.bindName(e.name, pos);
    if (e.kind === 'tuple' || e.kind === 'list') {
      const items: (Pattern | null)[] = [];
      let rest: Pattern | undefined;
      for (const x of e.items) {
        if (x.kind === 'starred') rest = this.target(x.expr);
        else items.push(this.target(x));
      }
      return { k: 'arr', pos, items, rest };
    }
    if (e.kind === 'starred') return this.target(e.expr);
    return { k: 'target', e: this.expr(e), pos };
  }

  private statement(s: PyStmt, out: Stmt[]): void {
    this.options.tick();
    const pos = this.pos(s);
    switch (s.kind) {
      case 'expr': {
        // a text that stands alone says something to the reader, and does nothing
        if (s.expr.kind === 'string' || (s.expr.kind === 'const' && s.expr.value === '...')) return;
        const e = this.expr(s.expr);
        let call = e;
        while (call.k === 'await') call = call.e;
        // `cur.execute("SELECT …")`: from here on the cursor holds the rows
        if (
          call.k === 'call' &&
          call.sql !== undefined &&
          call.callee.k === 'prop' &&
          call.callee.obj.k === 'var'
        ) {
          const holder = call.callee.obj;
          out.push({
            k: 'expr',
            pos,
            e: {
              k: 'assign',
              pos,
              op: '=',
              target: holder,
              value: { k: 'alt', pos, evaluated: [], options: [e, holder] },
            },
          });
          return;
        }
        out.push({ k: 'expr', pos, e });
        return;
      }
      case 'assign': {
        if (s.value === null) return;
        const [first] = s.targets;
        const value = this.expr(s.value, first?.kind === 'name' ? first.name : undefined);
        for (const t of s.targets) {
          if (t.kind === 'attr' || t.kind === 'sub')
            out.push({
              k: 'expr',
              pos,
              e: { k: 'assign', pos, op: '=', target: this.expr(t), value },
            });
          else
            out.push({
              k: 'let',
              pos,
              pattern: this.target(t),
              value,
              ...(this.isConstant(s, t) && { isConst: true as const }),
            });
        }
        return;
      }
      case 'augassign': {
        const value = this.expr(s.value);
        const literal = s.value.kind === 'string' ? textOf(this.text, s.value) : undefined;
        out.push({
          k: 'expr',
          pos,
          e: {
            k: 'assign',
            pos,
            op: s.op === '+=' ? '+=' : '??=',
            target: this.expr(s.target),
            value,
            ...(s.op === '+=' && { address: addressPieces([undefined, literal], true).address }),
          },
        });
        return;
      }
      case 'return':
        out.push(s.expr ? { k: 'ret', pos, e: this.expr(s.expr) } : { k: 'ret', pos });
        return;
      case 'del':
        for (const t of s.targets) out.push({ k: 'del', pos, target: this.expr(t) });
        return;
      case 'raise':
        if (s.exc) out.push({ k: 'expr', pos, e: this.expr(s.exc) });
        return;
      case 'assert':
        out.push({ k: 'expr', pos, e: { k: 'bool', pos, parts: [this.expr(s.test)] } });
        return;
      case 'if':
        out.push({
          k: 'if',
          pos,
          test: this.expr(s.test),
          then: this.block(s.body),
          else: this.block(s.orelse),
        });
        return;
      case 'while':
        out.push({ k: 'loop', pos, head: [this.expr(s.test)], body: this.block(s.body) });
        for (const one of this.block(s.orelse)) out.push(one);
        return;
      case 'for':
        out.push({
          k: 'loop',
          pos,
          head: [],
          each: { value: this.target(s.target), of: this.expr(s.iter) },
          body: this.block(s.body),
        });
        this.droppedInLoop(s, pos, out);
        for (const one of this.block(s.orelse)) out.push(one);
        return;
      case 'try': {
        const handler = s.handlers.reduceRight<Stmt[] | undefined>((rest, h) => {
          const body = this.block(h.body);
          if (rest === undefined) return body;
          return [
            {
              k: 'if',
              pos: this.pos(h),
              test: { k: 'lit', pos: this.pos(h) },
              then: body,
              else: rest,
            },
          ];
        }, undefined);
        out.push({
          k: 'try',
          pos,
          body: [...this.block(s.body), ...this.block(s.orelse)],
          handler,
          fin: this.block(s.finalbody),
        });
        return;
      }
      case 'with':
        for (const item of s.items) {
          const value = this.expr(item.context);
          const at = this.pos(item.context);
          if (item.target === null) out.push({ k: 'expr', pos: at, e: value });
          else if (item.target.kind === 'attr' || item.target.kind === 'sub')
            out.push({
              k: 'expr',
              pos: at,
              e: { k: 'assign', pos: at, op: '=', target: this.expr(item.target), value },
            });
          else out.push({ k: 'let', pos: at, pattern: this.target(item.target), value });
        }
        for (const one of this.block(s.body)) out.push(one);
        return;
      case 'def': {
        const isTop = this.scope.isModule === true;
        const id = this.lowerDef(s, {
          name: s.name,
          outer: isTop ? undefined : this.scope,
          entry: isTop,
        });
        const at = this.pos(s.nameSpan);
        out.push({
          k: 'let',
          pos: at,
          pattern: this.bindName(s.name, at),
          value: { k: 'fn', pos: at, fn: id },
        });
        return;
      }
      case 'class': {
        const made = this.lowerClass(s);
        // a class inside a function is reached by its name there
        if (this.scope.isModule !== true)
          out.push({ k: 'let', pos, pattern: this.bindName(s.name, pos), value: made });
        return;
      }
      case 'match': {
        const subject = this.expr(s.subject);
        let rest: Stmt[] = [];
        for (const c of [...s.cases].reverse()) {
          const at = this.pos(c);
          const then: Stmt[] = [];
          const pattern = this.matched(c.pattern);
          if (pattern) then.push({ k: 'let', pos: at, pattern, value: subject });
          if (c.guard)
            then.push({
              k: 'expr',
              pos: at,
              e: { k: 'bool', pos: at, parts: [this.expr(c.guard)] },
            });
          for (const one of this.block(c.body)) then.push(one);
          rest = [{ k: 'if', pos: at, test: { k: 'lit', pos: at }, then, else: rest }];
        }
        out.push({ k: 'expr', pos, e: { k: 'bool', pos, parts: [subject] } });
        for (const one of rest) out.push(one);
        return;
      }
      case 'unknown_stmt':
      case 'pass':
      case 'break':
      case 'continue':
      case 'global':
      case 'nonlocal':
      case 'import':
      case 'from':
        return;
    }
  }

  /** What a pattern of `match` binds, as a pattern of an assignment. Nothing when it binds no name. */
  private matched(p: PyPattern): Pattern | undefined {
    const pos = this.pos(p);
    switch (p.kind) {
      case 'capture':
        return this.bindName(p.name, pos);
      case 'star':
        return p.name === null ? undefined : this.bindName(p.name, pos);
      case 'seq': {
        const items: (Pattern | null)[] = [];
        let rest: Pattern | undefined;
        for (const x of p.items) {
          if (x.kind === 'star') rest = this.matched(x);
          else items.push(this.matched(x) ?? null);
        }
        return { k: 'arr', pos, items, rest };
      }
      case 'map':
        return {
          k: 'obj',
          pos,
          props: p.items.flatMap((x) => {
            const pattern = this.matched(x.pattern);
            const key = textOf(this.text, x.key);
            return pattern && key !== undefined ? [{ key, pattern, pos: this.pos(x.pattern) }] : [];
          }),
          rest: p.rest === null ? undefined : this.bindName(p.rest, pos),
        };
      case 'class':
        return {
          k: 'obj',
          pos,
          props: p.keywords.flatMap((x) => {
            const pattern = this.matched(x.pattern);
            return pattern ? [{ key: x.name, pattern, pos: this.pos(x.pattern) }] : [];
          }),
        };
      case 'or':
        return p.options[0] ? this.matched(p.options[0]) : undefined;
      case 'as': {
        const inner = this.matched(p.pattern);
        const name = this.bindName(p.name, pos);
        // both names get the value: the pattern of an array with one rest binds the whole
        return inner ? { k: 'arr', pos, items: [], rest: name } : name;
      }
      default:
        return undefined;
    }
  }

  // ---------------------------------------------------------------- expressions

  private arg(a: PyArg): Arg {
    const pos = this.pos(a);
    const e = this.expr(a.value, a.name);
    if (a.star === 2) return { e, spread: true, name: '**', pos };
    if (a.star === 1) return { e, spread: true, pos };
    return a.name !== undefined ? { e, name: a.name, pos } : { e, pos };
  }

  /**
   * A constant, as far as Python has one: a name in capitals that the top of the file sets once and no
   * function declares `global`. A file of settings says what one installation has, not what every one has.
   */
  private isConstant(s: Extract<PyStmt, { kind: 'assign' }>, target: PyExpr): boolean {
    if (target.kind !== 'name' || !/^[A-Z][A-Z0-9_]*$/.test(target.name)) return false;
    if (!this.tree.body.includes(s) || this.scope.isModule !== true) return false;
    const top = this.names.top.get(target.name);
    if (top?.k !== 'var' || top.count !== 1) return false;
    if (SETTINGS_FILE.test(this.file) || OF_THE_SERVER.test(target.name)) return false;
    return !new RegExp(`\\bglobal\\b[^\\n]*\\b${target.name}\\b`).test(this.text);
  }

  private literal(text: string, pos: Pos): Expr {
    return {
      k: 'lit',
      pos,
      ...literalFacts(text),
      ...(text === '@' && { says: 'at' as const }),
      ...(/^\.{0,2}\//.test(text) && { start: text.slice(0, 4) }),
    };
  }

  /** A text with values in it: an f-string, `'…'.format(…)`, `'…' % (…)`. */
  private template(texts: readonly string[], parts: Expr[], partPos: Pos[], pos: Pos): Expr {
    const [head = ''] = texts;
    return {
      k: 'tmpl',
      pos,
      parts,
      partPos,
      concat: false,
      mask: texts.some((x) => literalFacts(x).mask === true) || undefined,
      ...addressPieces([head, ...parts.flatMap((_, i) => [undefined, texts[i + 1] ?? ''])], false),
      start: head.slice(0, 4),
      into: addresses(parts.map((_, i) => texts[i] ?? '')),
    };
  }

  /** The place of `{value}` in an f-string, with its brackets. */
  private braces(code: Span): Pos {
    let start = code.start;
    while (start > 0 && this.text[start - 1] !== '{' && code.start - start < 8) start--;
    if (this.text[start - 1] === '{') start--;
    else start = code.start;
    let end = code.end;
    let depth = 0;
    for (; end < this.text.length && end - code.end < 200; end++) {
      const c = this.text[end];
      if (c === '{') depth++;
      else if (c === '}') {
        if (depth === 0) break;
        depth--;
      } else if (c === '\n') break;
    }
    const closed = this.text[end] === '}' && start < code.start;
    return {
      file: this.file,
      line: code.line,
      column: closed ? code.column - (code.start - start) : code.column,
      start: closed ? start : code.start,
      end: closed ? end + 1 : code.end,
    };
  }

  private formatted(literal: PyExpr, e: PyCall, pos: Pos): Expr | undefined {
    const text = textOf(this.text, literal);
    if (text === undefined) return undefined;
    if (e.args.some((a) => a.star !== undefined)) return undefined;
    const positional = e.args.filter((a) => a.name === undefined);
    const named = new Map(
      e.args.flatMap((a) => (a.name !== undefined ? [[a.name, a] as const] : [])),
    );
    const texts: string[] = [];
    const used: PyArg[] = [];
    let at = 0;
    let auto = 0;
    const field = /\{\{|\}\}|\{([^{}!:]*)(?:![rsa])?(?::[^{}]*)?\}/g;
    let piece = '';
    for (let m = field.exec(text); m; m = field.exec(text)) {
      piece += text.slice(at, m.index);
      at = m.index + m[0].length;
      if (m[0] === '{{' || m[0] === '}}') {
        piece += m[0].charAt(0);
        continue;
      }
      const key = (m[1] ?? '').trim().split(/[.[]/)[0] ?? '';
      const arg =
        key === ''
          ? positional[auto++]
          : /^\d+$/.test(key)
            ? positional[Number(key)]
            : named.get(key);
      if (!arg) return undefined;
      texts.push(piece);
      piece = '';
      used.push(arg);
    }
    texts.push(piece + text.slice(at));
    return this.template(
      texts,
      used.map((a) => this.expr(a.value)),
      used.map((a) => this.pos(a)),
      pos,
    );
  }

  private percent(left: PyExpr, right: PyExpr, pos: Pos): Expr | undefined {
    const text = textOf(this.text, left);
    if (text === undefined) return undefined;
    const values = right.kind === 'tuple' ? right.items : [right];
    const named =
      right.kind === 'dict'
        ? new Map(
            right.items.flatMap((i) => {
              const key = textOf(this.text, i.key);
              return key !== undefined ? [[key, i.value] as const] : [];
            }),
          )
        : undefined;
    const texts: string[] = [];
    const used: PyExpr[] = [];
    let at = 0;
    let next = 0;
    let piece = '';
    const holder = /%%|%(?:\((\w+)\))?[-+ 0#]*(?:\d+|\*)?(?:\.\d+)?[sdrfixXeEgGcoa]/g;
    for (let m = holder.exec(text); m; m = holder.exec(text)) {
      piece += text.slice(at, m.index);
      at = m.index + m[0].length;
      if (m[0] === '%%') {
        piece += '%';
        continue;
      }
      const value = m[1] !== undefined ? named?.get(m[1]) : values[next++];
      if (!value) return undefined;
      texts.push(piece);
      piece = '';
      used.push(value);
    }
    if (used.length === 0) return undefined;
    texts.push(piece + text.slice(at));
    return this.template(
      texts,
      used.map((x) => this.expr(x)),
      used.map((x) => this.pos(x)),
      pos,
    );
  }

  /** The text of a query, with a mark where a value is put in. Nothing when it is no written text. */
  private sqlText(e: PyExpr | undefined, depth = 0): string | undefined {
    if (!e || depth > 12) return undefined;
    switch (e.kind) {
      case 'string':
        return textOf(this.text, e);
      case 'fstring':
        return e.parts
          .map((p) => ('lit' in p ? unescape(this.text.slice(p.lit.start, p.lit.end)) : SQL_HOLE))
          .join('');
      case 'binary': {
        if (e.op === '%') return this.sqlText(e.left, depth + 1);
        if (e.op !== '+') return undefined;
        const left = this.sqlText(e.left, depth + 1);
        const right = this.sqlText(e.right, depth + 1);
        if (left === undefined && right === undefined) return undefined;
        return `${left ?? SQL_HOLE}${right ?? SQL_HOLE}`;
      }
      case 'call': {
        const name = lastName(e.callee) ?? '';
        if (e.callee.kind === 'attr' && /^(?:format|strip|format_map)$/.test(name))
          return this.sqlText(e.callee.obj, depth + 1)?.replace(/\{[^{}]*\}/g, SQL_HOLE);
        if (SQL_WRAPPERS.test(name)) return this.sqlText(e.args[0]?.value, depth + 1);
        return undefined;
      }
      case 'name': {
        for (let s: Scope | undefined = this.scope; s; s = s.outer) {
          const kept = s.texts.get(e.name);
          if (kept) {
            if (kept.again > 0) return undefined;
            const before = this.scope;
            // the text was written where the name was bound
            this.scope = s;
            const parts = [kept.first, ...kept.more].map((x) => this.sqlText(x, depth + 1));
            this.scope = before;
            const [first] = parts;
            if (first === undefined) return undefined;
            return parts.map((p) => p ?? SQL_HOLE).join(' ');
          }
          if (s.locals.has(e.name)) return undefined;
        }
        const ref = this.shared.project.top(this.file, e.name);
        if (ref?.k !== 'sym' || ref.file === this.file) return undefined;
        const top = this.shared.project.names(ref.file)?.top.get(ref.name);
        return top?.k === 'var' && top.count === 1
          ? textOf(this.otherText(ref.file) ?? '', top.value)
          : undefined;
      }
      default:
        return undefined;
    }
  }

  /**
   * `for w in wiersze: w.pop("pesel")` and `del w["pesel"]`: after the loop no element of the list has the
   * key. The loop works on a copy of each element here, so the list is told afterwards.
   */
  private droppedInLoop(s: Extract<PyStmt, { kind: 'for' }>, pos: Pos, out: Stmt[]): void {
    if (s.target.kind !== 'name' || s.iter.kind !== 'name') return;
    const each = s.target.name;
    const keys: string[] = [];
    for (const b of s.body) {
      if (b.kind === 'del')
        for (const t of b.targets) {
          const key =
            t.kind === 'sub' && t.obj.kind === 'name' && t.obj.name === each
              ? textOf(this.text, t.index)
              : undefined;
          if (key !== undefined) keys.push(key);
        }
      if (
        b.kind === 'expr' &&
        b.expr.kind === 'call' &&
        b.expr.callee.kind === 'attr' &&
        b.expr.callee.name === 'pop' &&
        b.expr.callee.obj.kind === 'name' &&
        b.expr.callee.obj.name === each
      ) {
        const key = textOf(this.text, b.expr.args[0]?.value);
        if (key !== undefined) keys.push(key);
      }
    }
    if (keys.length === 0) return;
    const list = this.expr(s.iter);
    out.push({
      k: 'expr',
      pos,
      e: {
        k: 'assign',
        pos,
        op: '=',
        target: list,
        value: {
          k: 'call',
          pos,
          callee: { k: 'import', pos, module: PY_BUILTINS, path: ['@omit_each'] },
          args: [{ e: list, pos }, ...keys.map((key) => ({ e: this.literal(key, pos), pos }))],
        },
      },
    });
  }

  /**
   * A generic view of Django REST framework says where its rows and its serializer come from in the class:
   * `self.get_object()` is a row of `queryset`, `self.get_serializer(…)` an object of `serializer_class`.
   */
  private generic(name: string, e: PyCall): PyExpr | undefined {
    const node = this.cls ? this.shared.owners.get(this.cls.id)?.node : undefined;
    if (!node || node.body.some((s) => s.kind === 'def' && s.name === name)) return undefined;
    const assigned = classAssignments(node.body);
    const span = spanOf(e);
    const attr = (obj: PyExpr, attribute: string): PyExpr => ({
      kind: 'attr',
      obj,
      name: attribute,
      nameSpan: span,
      ...span,
    });
    const called = (callee: PyExpr, args: PyCall['args'] = []): PyExpr => ({
      kind: 'call',
      callee,
      args,
      ...span,
    });
    const model = assigned.get('model');
    const rows =
      assigned.get('queryset') ?? (model ? called(attr(attr(model, 'objects'), 'all')) : undefined);
    if (name === 'get_queryset' || name === 'filter_queryset') return rows ?? undefined;
    if (name === 'get_object') return rows ? called(attr(rows, 'get')) : undefined;
    const serializer = assigned.get('serializer_class') ?? assigned.get('form_class');
    if ((name === 'get_serializer' || name === 'get_form') && serializer)
      return called(serializer, e.args);
    return undefined;
  }

  private otherText(file: string): string | undefined {
    return this.options.files.find((f) => f.file === file)?.text;
  }

  private withSql(call: Extract<Expr, { k: 'call' }>, e: PyCall): Expr {
    const name = lastName(e.callee) ?? '';
    if (!ASKS.has(name)) return call;
    const first = e.args.find(
      (a) => a.name === undefined || /^(?:sql|query|statement)$/.test(a.name),
    );
    const text = this.sqlText(first?.value);
    const written =
      text === undefined || !/^execute(?:many)?$/.test(name)
        ? undefined
        : /^\s*(?:INSERT(?:\s+OR\s+\w+)?\s+INTO|REPLACE\s+INTO|UPDATE)\s+[`"[]?([\w.]+)/i.exec(
            text,
          );
    // `cur.execute("INSERT INTO klienci …", (email,))`: the values go to the database of the program
    if (written)
      return {
        k: 'call',
        pos: call.pos,
        callee: { k: 'import', pos: call.pos, module: PY_BUILTINS, path: ['@sqlwrite'] },
        args: [{ e: this.literal(written[1] ?? '', call.pos), pos: call.pos }, ...call.args],
      };
    if (text === undefined || !isSelect(text)) return call;
    call.sql = readSql(text) ?? 'unread';
    return call;
  }

  /**
   * `{k: v for k, v in d.items() if k in DOZWOLONE}` and the same with `not in`: the dictionary with some of
   * its keys. Which keys, the list says; a list that nobody can read leaves the dictionary as it was.
   */
  private filtered(e: PyComp, pos: Pos): Expr | undefined {
    const [c] = e.clauses;
    if (e.form !== 'dict' || e.clauses.length !== 1 || !c || c.ifs.length !== 1 || !e.value)
      return undefined;
    const { target, iter } = c;
    if (target.kind !== 'tuple' || target.items.length !== 2) return undefined;
    const [key, value] = target.items;
    if (key?.kind !== 'name' || value?.kind !== 'name') return undefined;
    if (e.elt.kind !== 'name' || e.elt.name !== key.name) return undefined;
    if (e.value.kind !== 'name' || e.value.name !== value.name) return undefined;
    if (iter.kind !== 'call' || iter.callee.kind !== 'attr' || iter.callee.name !== 'items')
      return undefined;
    const [test] = c.ifs;
    if (test?.kind !== 'compare' || test.ops.length !== 1) return undefined;
    const [op] = test.ops;
    const [left, list] = test.parts;
    if (left?.kind !== 'name' || left.name !== key.name || !list) return undefined;
    if (op !== 'in' && op !== 'not in') return undefined;
    return {
      k: 'call',
      pos,
      callee: { k: 'import', pos, module: PY_BUILTINS, path: [op === 'in' ? '@pick' : '@omit'] },
      args: [
        { e: this.expr(iter.callee.obj), pos: this.pos(iter.callee.obj) },
        { e: this.expr(list), pos: this.pos(list) },
      ],
    };
  }

  private comprehension(e: PyComp, pos: Pos): Expr {
    const picked = this.filtered(e, pos);
    if (picked) return picked;
    const id = `${this.file}#comp${e.start}`;
    const fn = this.newFn(id, '{wyrażenie}', pos);
    fn.arrow = true;
    fn.parent = this.scope.fn.id;
    this.program.fns.set(id, fn);
    const [first] = e.clauses;
    // the first list is read where the expression stands
    const source = first ? this.expr(first.iter) : undefined;
    const names = new Set<string>();
    for (const c of e.clauses) targetNames(c.target, names);
    const before = this.scope;
    this.scope = {
      fn,
      outer: before,
      locals: names,
      refs: new Map(),
      globals: new Set(),
      texts: new Map(),
    };
    const sym = `${id}$\u0000of`;
    fn.locals.add(sym);
    fn.params.push({ pattern: { k: 'bind', sym, name: 'of', pos } });
    const given: Expr = { k: 'var', pos, sym, name: 'of' };
    const inner = (i: number): Stmt[] => {
      const c = e.clauses[i];
      if (!c) {
        const value = e.value ? this.expr(e.value) : this.expr(e.elt);
        const out: Stmt[] = [];
        if (e.value) out.push({ k: 'expr', pos, e: { k: 'bool', pos, parts: [this.expr(e.elt)] } });
        out.push({ k: 'expr', pos, e: { k: 'yield', pos, e: value } });
        return out;
      }
      const at = this.pos(c.iter);
      const body: Stmt[] = [];
      for (const test of c.ifs)
        body.push({ k: 'expr', pos: at, e: { k: 'bool', pos: at, parts: [this.expr(test)] } });
      for (const one of inner(i + 1)) body.push(one);
      return [
        {
          k: 'loop',
          pos: at,
          head: [],
          each: { value: this.target(c.target), of: i === 0 ? given : this.expr(c.iter) },
          body,
        },
      ];
    };
    fn.body = inner(0);
    this.scope = before;
    return {
      k: 'call',
      pos,
      callee: { k: 'fn', pos, fn: id },
      args: source ? [{ e: source, pos: source.pos }] : [],
    };
  }

  private call(e: PyCall, pos: Pos): Expr {
    const { callee } = e;
    const ref = this.staticRef(callee);
    if (ref?.k === 'cls') return this.construct(ref.id, e, pos);
    const dotted = ref?.k === 'ext' ? extName(ref) : undefined;
    const [first, second] = e.args;
    const key = textOf(this.text, first?.value);
    // a variable of the server, with what stands for it when it is not set
    if (
      dotted !== undefined &&
      /^(?:os\.getenv|decouple\.config|environ\.get)$/.test(dotted) &&
      key !== undefined
    )
      return this.env(key, second?.value, pos);
    if (dotted !== undefined && /^typing(?:_extensions)?\.cast$/.test(dotted) && second)
      return this.expr(second.value);
    if (callee.kind === 'attr') {
      const of = callee.obj;
      if (of.kind === 'name' && of.name === this.scope.self?.name && this.cls) {
        const known = this.generic(callee.name, e);
        if (known) return this.expr(known);
      }
      if (callee.name === 'get' && key !== undefined) {
        const holder = this.staticRef(of);
        if (holder?.k === 'ext' && ENVIRON.test(extName(holder)))
          return this.env(key, second?.value, pos);
      }
      if (callee.name === 'format' && of.kind === 'string') {
        const made = this.formatted(of, e, pos);
        if (made) return made;
      }
      // `super().__init__(…)`, `super().save(…)`
      if (
        of.kind === 'call' &&
        of.callee.kind === 'name' &&
        of.callee.name === 'super' &&
        this.cls
      ) {
        const base: Expr = { k: 'super', pos: this.pos(of), cls: this.cls.id };
        const args = e.args.map((a) => this.arg(a));
        return callee.name === '__init__'
          ? { k: 'call', pos, callee: base, args }
          : {
              k: 'call',
              pos,
              callee: { k: 'prop', pos: this.pos(callee), obj: base, name: callee.name },
              args,
            };
      }
    }
    if (
      callee.kind === 'name' &&
      this.nameRef(callee.name) === undefined &&
      BUILTINS.has(callee.name)
    ) {
      const name = textOf(this.text, second?.value);
      if (callee.name === 'getattr' && first && name !== undefined) {
        const read: Expr = { k: 'prop', pos, obj: this.expr(first.value), name };
        const other = e.args[2];
        return other ? { k: 'alt', pos, options: [read, this.expr(other.value)] } : read;
      }
      const value = e.args[2];
      if (callee.name === 'setattr' && first && name !== undefined && value)
        return {
          k: 'assign',
          pos,
          op: '=',
          target: { k: 'prop', pos, obj: this.expr(first.value), name },
          value: this.expr(value.value),
        };
    }
    const out: Extract<Expr, { k: 'call' }> = {
      k: 'call',
      pos,
      callee: this.expr(callee),
      args: e.args.map((a) => this.arg(a)),
    };
    return this.withSql(out, e);
  }

  private env(name: string, other: PyExpr | undefined, pos: Pos): Expr {
    const read: Expr = {
      k: 'prop',
      pos,
      obj: { k: 'import', pos, module: 'js', path: ['process', 'env'] },
      name,
      index: true,
    };
    return other ? { k: 'alt', pos, options: [read, this.expr(other)] } : read;
  }

  /** `zam.klient` where `zam` is the body of a request and `klient` a model inside it: its class. */
  private bodyPart(e: PyExpr, depth = 0): string | undefined {
    if (e.kind === 'name') {
      for (let s: Scope | undefined = this.scope; s; s = s.outer) {
        if (s.isModule === true || s.globals.has(e.name)) return undefined;
        const found = s.bodies?.get(e.name);
        if (found !== undefined) return found;
        if (s.locals.has(e.name) || s.refs.has(e.name)) return undefined;
      }
      return undefined;
    }
    if (e.kind !== 'attr' || depth > 6) return undefined;
    const of = this.bodyPart(e.obj, depth + 1);
    const { owner, node } = (of === undefined ? undefined : this.shared.owners.get(of)) ?? {};
    if (!owner || !node) return undefined;
    for (const st of node.body)
      if (
        st.kind === 'assign' &&
        st.annotation !== undefined &&
        st.targets[0]?.kind === 'name' &&
        st.targets[0].name === e.name
      )
        return owner.dataClass(st.annotation);
    return undefined;
  }

  private attribute(e: Extract<PyExpr, { kind: 'attr' }>, pos: Pos): Expr {
    const ref = this.staticRef(e);
    if (ref) return this.refExpr(ref, this.text.slice(e.start, e.end).slice(0, 120), pos);
    // a model inside the body of a request is a part of that body, with its own fields
    const part = this.bodyPart(e);
    if (part !== undefined)
      return {
        k: 'typed',
        pos,
        e: { k: 'lit', pos },
        hint: {
          k: 'request_body',
          shape: {
            k: 'shape',
            name: this.shared.owners.get(part)?.node.name ?? '',
            fields: this.leaves(part, new Set()),
            props: {},
          },
        },
      };
    const of = this.staticRef(e.obj);
    if (of?.k === 'cls') {
      const info = this.info(of.id);
      const { model } = info;
      if (model && info.isBase !== true) {
        if (
          model.orm === 'django' &&
          (info.managers.has(e.name) || /^(?:objects|_default_manager|_base_manager)$/.test(e.name))
        )
          return this.modelExpr(model, ['objects'], pos);
        if (model.orm !== 'django' && e.name === 'query')
          return this.modelExpr(model, ['query'], pos);
        if (model.columns.includes(e.name) || model.relations.includes(e.name))
          return this.modelExpr(model, ['col', e.name], pos);
      }
    }
    const obj = this.expr(e.obj);
    // `self.request` of a view class: the framework puts the request there
    if (
      e.name === 'request' &&
      e.obj.kind === 'name' &&
      this.nameRef(e.obj.name) === 'self' &&
      this.cls !== undefined &&
      this.cls.info.ext.length > 0
    )
      return {
        k: 'alt',
        pos,
        evaluated: [],
        options: [
          { k: 'prop', pos, obj, name: e.name },
          { k: 'typed', pos, e: { k: 'lit', pos }, hint: { k: 'request', framework: 'py' } },
        ],
      };
    return { k: 'prop', pos, obj, name: e.name };
  }

  private lambda(e: Extract<PyExpr, { kind: 'lambda' }>, pos: Pos, name: string | undefined): Expr {
    const id = `${this.file}#fn${e.start}`;
    const fn = this.newFn(id, name ?? '(lambda)', pos);
    fn.arrow = true;
    fn.parent = this.scope.fn.id;
    this.program.fns.set(id, fn);
    const before = this.scope;
    this.scope = {
      fn,
      outer: before,
      locals: new Set(e.params.map((p) => p.name)),
      refs: new Map(),
      globals: new Set(),
      texts: new Map(),
    };
    walrusNames(e.body, this.scope.locals);
    fn.params = this.params(e.params, false, false);
    fn.body = [{ k: 'ret', pos, e: this.expr(e.body) }];
    this.scope = before;
    return { k: 'fn', pos, fn: id };
  }

  private expr(e: PyExpr, name?: string): Expr {
    this.options.tick();
    const pos = this.pos(e);
    switch (e.kind) {
      case 'name':
        return this.ident(e.name, pos);
      case 'number': {
        const n = Number(this.text.slice(e.start, e.end).replace(/_/g, ''));
        return Number.isInteger(n) && Math.abs(n) <= 5000
          ? { k: 'lit', pos, num: n }
          : { k: 'lit', pos };
      }
      case 'string':
        return this.literal(textOf(this.text, e) ?? '', pos);
      case 'fstring': {
        const texts: string[] = [''];
        const parts: Expr[] = [];
        const partPos: Pos[] = [];
        for (const p of e.parts) {
          if ('lit' in p) {
            const raw = unescape(this.text.slice(p.lit.start, p.lit.end));
            const last = texts.pop() ?? '';
            texts.push(last + raw.replace(/\{\{/g, '{').replace(/\}\}/g, '}'));
            continue;
          }
          parts.push(this.expr(p.expr));
          partPos.push(this.braces(p.span));
          texts.push('');
        }
        if (parts.length === 0) return this.literal(texts.join(''), pos);
        return this.template(texts, parts, partPos, pos);
      }
      case 'const':
        if (e.value === 'None') return { k: 'lit', pos, nullish: true };
        return e.value === 'True' || e.value === 'False'
          ? { k: 'lit', pos, truth: e.value === 'True' }
          : { k: 'lit', pos };
      case 'tuple':
      case 'list':
      case 'set':
        return {
          k: 'arr',
          pos,
          items: e.items.map((x): Arg =>
            x.kind === 'starred'
              ? { e: this.expr(x.expr), spread: true, pos: this.pos(x) }
              : { e: this.expr(x), pos: this.pos(x) },
          ),
        };
      case 'dict':
        return {
          k: 'obj',
          pos,
          props: e.items.map((i): ObjProp => {
            const at = this.pos(i);
            if (i.key === null)
              return { pos: at, key: null, value: this.expr(i.value), spread: true };
            const key = textOf(this.text, i.key);
            if (key !== undefined) return { pos: at, key, value: this.expr(i.value, key) };
            return { pos: at, key: null, keyExpr: this.expr(i.key), value: this.expr(i.value) };
          }),
        };
      case 'attr':
        return this.attribute(e, pos);
      case 'sub': {
        const obj = this.expr(e.obj);
        const { index } = e;
        const key = textOf(this.text, index);
        if (key !== undefined) return { k: 'prop', pos, obj, name: key, index: true };
        if (index.kind === 'number') {
          const n = this.text.slice(index.start, index.end);
          if (/^\d+$/.test(n)) return { k: 'prop', pos, obj, name: n, index: true };
        }
        // `czesci[-1]`: the last one
        if (
          index.kind === 'unary' &&
          index.op === '-' &&
          index.expr.kind === 'number' &&
          this.text.slice(index.expr.start, index.expr.end) === '1'
        )
          return {
            k: 'call',
            pos,
            callee: { k: 'import', pos, module: PY_BUILTINS, path: ['@last'] },
            args: [
              { e: obj, pos: obj.pos },
              {
                e: {
                  k: 'prop',
                  pos,
                  obj,
                  name: null,
                  key: { k: 'arith', pos, parts: [this.expr(index.expr)] },
                  index: true,
                },
                pos,
              },
            ],
          };
        if (index.kind === 'slice') {
          // `email[:3]` is a piece of the text, `rows[:10]` are some of the rows
          const args: Arg[] = [{ e: obj, pos: obj.pos }];
          for (const x of [index.lower, index.upper, index.step])
            args.push({ e: x ? this.expr(x) : { k: 'lit', pos, nullish: true }, pos });
          return {
            k: 'call',
            pos,
            callee: { k: 'import', pos, module: PY_BUILTINS, path: ['@slice'] },
            args,
          };
        }
        return { k: 'prop', pos, obj, name: null, key: this.expr(index), index: true };
      }
      case 'slice':
        return { k: 'lit', pos };
      case 'call': {
        const made = this.call(e, pos);
        // a pattern says what it finds: `re.sub(r"\d", "*", telefon)` covers every digit
        const [pattern] = e.args;
        const lowered = made.k === 'call' ? made.args[0]?.e : undefined;
        if (
          pattern?.value.kind === 'string' &&
          lowered?.k === 'lit' &&
          RE_CALL.test(dottedName(e.callee) ?? '')
        )
          lowered.says = patternSays(textOf(this.text, pattern.value) ?? '', true);
        return made;
      }
      case 'lambda':
        return this.lambda(e, pos, name);
      case 'unary':
        if (e.op === 'not') return { k: 'bool', pos, parts: [this.expr(e.expr)], not: true };
        if (e.op === '-' && e.expr.kind === 'number') {
          const inner = this.expr(e.expr);
          if (inner.k === 'lit' && inner.num !== undefined)
            return { k: 'lit', pos, num: -inner.num };
        }
        return { k: 'arith', pos, parts: [this.expr(e.expr)] };
      case 'binary':
        return this.binary(e, pos);
      case 'bool': {
        const values = e.values.map((x) => this.expr(x));
        if (e.op === 'or') return { k: 'alt', pos, options: values };
        // `a and b and c` is `a and (b and c)`: each part is a condition of what follows it
        let made = values.pop() ?? { k: 'lit', pos };
        while (values.length > 0) {
          const test = values.pop();
          if (test) made = { k: 'alt', pos, evaluated: [test], options: [made] };
        }
        return made;
      }
      case 'compare':
        return { k: 'bool', pos, parts: e.parts.map((x) => this.expr(x)) };
      case 'ifexp':
        return {
          k: 'alt',
          pos,
          evaluated: [this.expr(e.test)],
          options: [this.expr(e.then), this.expr(e.else)],
        };
      case 'comp':
        return this.comprehension(e, pos);
      case 'await':
        return { k: 'await', pos, e: this.expr(e.expr) };
      case 'yield':
        return {
          k: 'yield',
          pos,
          e: e.expr ? this.expr(e.expr) : { k: 'lit', pos },
          ...(e.isFrom && { all: true }),
        };
      case 'named':
        return {
          k: 'let_expr',
          pos,
          pattern: this.bindName(e.target.name, this.pos(e.target)),
          value: this.expr(e.value, e.target.name),
        };
      case 'starred':
        return this.expr(e.expr);
    }
  }

  private binary(e: Extract<PyExpr, { kind: 'binary' }>, pos: Pos): Expr {
    if (e.op === '%') {
      const made = this.percent(e.left, e.right, pos);
      if (made) return made;
    }
    if (e.op !== '+') return { k: 'arith', pos, parts: [this.expr(e.left), this.expr(e.right)] };
    // `a + b + c + …` is a long chain to the left
    const parts: PyExpr[] = [];
    let left: PyExpr = e;
    while (left.kind === 'binary' && left.op === '+') {
      parts.unshift(left.right);
      left = left.left;
    }
    parts.unshift(left);
    const text = (x: PyExpr | undefined): string | undefined => textOf(this.text, x);
    const lowered = parts.map((x) => this.expr(x));
    const [first] = lowered;
    return {
      k: 'tmpl',
      pos,
      parts: lowered,
      partPos: parts.map((x) => this.pos(x)),
      concat: true,
      ...addressPieces(
        parts.map((x) => text(x)),
        true,
      ),
      start: first?.k === 'lit' ? first.start : undefined,
      into: addresses(
        parts.map((_, i) => text(parts[i - 1]) ?? ''),
        (i) => text(parts[i]) !== undefined,
      ),
    };
  }
}

const spanOf = (s: Span): Span => ({
  start: s.start,
  end: s.end,
  line: s.line,
  column: s.column,
});

/** `requests.post` of `{ module: 'py:requests', path: ['post'] }`. Empty for anything else. */
function extName(ref: Ref | undefined): string {
  if (ref?.k !== 'ext') return '';
  return [ref.module.slice(PY.length), ...ref.path].filter((x) => x !== '').join('.');
}

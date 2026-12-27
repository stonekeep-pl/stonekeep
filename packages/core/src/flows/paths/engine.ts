/**
 * Follows values through the intermediate language: an abstract run of every function, in the order of
 * its statements, with both branches of a condition taken and loops taken twice. Calls of functions of
 * the project are entered with the values they get, so a path may cross functions and files.
 *
 * Nothing of the analysed project is executed. Where the engine cannot follow, it records a gap.
 */
import { own } from './own.js';
import {
  PHP_CLEAN,
  ENCRYPT_NAME,
  HASH_NAME,
  KNOWN_ENTITY_FIELDS,
  LOGGER_NAME,
  LOG_LEVELS,
  MASK_NAME,
  PRESTA_PARAM_CLASSES,
  knownEndpoint,
  ormStatic,
  prestaObjectClass,
  type PathSinkKind,
} from './apis.js';
import { callGlobal, callLib, callPhp, construct } from './calls.js';
import type { Arg, Cls, Expr, Fn, Param, ParamHint, Pattern, Pos, Program, Stmt } from './ir.js';
import { Consts } from './consts.js';
import { NAMES_ADDRESS, OWN_ADDRESS, hostOf, isOwnHost, nameWithHost } from './address.js';
import { ADDRESS_PROPS, INSIDE, SOCKETS } from './exits.js';
import { isContainer } from './fix.js';
import type { PathRecipient } from './report.js';
import { serviceOfClass, type Service } from './services.js';
import {
  type Openness,
  opennessOf,
  lastKey,
  isUnsaid,
  EMPTY,
  TEXT,
  collect,
  compact,
  flatten,
  hasData,
  isEmpty,
  BUILT_IN_MODULE,
  isForeign,
  QUERY_RESULT,
  isKnown,
  isOpen,
  mapTaints,
  merge,
  mergeAll,
  nameKey,
  signature,
  asHolder,
  calledFrom,
  keptInObject,
  oneOfMany,
  hostsIn,
  writtenHosts,
  retaint,
  taintKey,
  withoutFar,
  withStep,
  withSteps,
  type FieldBasis,
  type FieldRef,
  type FnRef,
  type Lib,
  type SrcObj,
  type Step,
  type StepKind,
  type Taint,
  type TargetName,
  type TransformKind,
  type Val,
} from './values.js';

export interface FieldJudgement {
  category: string;
  basis: FieldBasis;
  rule?: string | undefined;
  schemaFile?: string | undefined;
  /** A column of the schema that nobody has assessed: only a person knows what is in it. */
  unassessed?: 'field' | 'table' | undefined;
  /** No personal field. Judged only when a fix is checked, to see whatever else it takes away. */
  plain?: boolean | undefined;
  /** The name alone is telling, whoever the owner is: `phone`, not `user` or `city`. */
  strong?: boolean | undefined;
}

export interface Target {
  name: string;
  kind: 'own_service' | 'external_service' | 'ai_service' | 'analytics';
}

export interface EngineOptions {
  program: Program;
  /** Is a field of this name personal? Asks the data map first, then the rules for names. */
  classify(entity: string | undefined, field: string): FieldJudgement | undefined;
  /** Personal fields of an entity of the data map. */
  fieldsOf(entity: string): readonly string[];
  /** Does a schema that was read describe this table? Not given: nobody can say. */
  isDescribed?: ((table: string) => boolean) | undefined;
  /** Entity of the data map for a name from the code (`order`, `orders`, `Order`). */
  entityOf(name: string, origin?: string): string | undefined;
  loggers: ReadonlySet<string>;
  /** Extra HTTP client named in the configuration. */
  httpClient?: string | undefined;
  targets: ReadonlyMap<string, Target>;
  /** `false`: every pass starts from nothing. For the test that both ways find the same. */
  reuse?: boolean | undefined;
  /**
   * Files of a change: there a value that nobody knows is asked about when it goes somewhere. In a whole
   * project that would be a question at every second log.
   */
  askIn?: ReadonlySet<string> | undefined;
  /**
   * Names with the hosts behind them (`nameWithHost`) in the earlier version. When it is there, `targets`
   * says who a constant is only while its host is unknown, the same as before or named in `targets` itself.
   */
  hostsBefore?: ReadonlySet<string> | undefined;
  /** `"user": "users"` in `flows.models`: the name of a variable, exactly as it is written. */
  isNamed?: ((name: string) => boolean) | undefined;
  /** The project gives its client of HTTP a base address: a path alone then says nothing. */
  hasBaseAddress?: boolean | undefined;
  /** Remember whose values end at a gap. Only for `pr`: it has to open each value there. */
  wantsLost?: boolean | undefined;
  /** Called often; throws when the time is up. */
  tick(): void;
}

export interface SinkTarget {
  kind: PathSinkKind;
  api: string;
  recipient: PathRecipient;
}

export interface RawFinding {
  taint: Taint;
  sink: SinkTarget & { fn: string; pos: Pos };
  /** The argument the value arrived in. */
  arg: Pos;
  /** Where the field sits in that argument: keys from outside in, `[]` for an element of a list. */
  within: readonly string[];
  /** Function the abstract run started from. */
  entry: string;
  /** Every run that came here started in a function that nothing in the project calls. */
  uncalled?: true | undefined;
}

interface CallSite {
  pos: Pos;
  args: readonly Val[];
}

/** A place where a field leaves what can be followed: an unknown function, an answer, the page. */
export interface Escape {
  taint: Taint;
  pos: Pos;
}

export interface Frame {
  fn: Fn;
  env: Map<string, Val>;
  parent?: Frame | undefined;
  self: Val;
  rets: Val[];
  depth: number;
  /** Variables whose object was changed in place. */
  mutated: Set<string>;
}

type CallExpr = Extract<Expr, { k: 'call' }>;

/** What a function of the project gave for certain arguments. */
interface Known {
  fn: string;
  ret: Val;
  out: (Val | undefined)[] | undefined;
  /** State of the shared values when it was followed, and the shared values it read. */
  at: number;
  reads: ReadonlySet<string>;
  /** The result with the places of the arguments of other calls. */
  from: Map<string, Val>;
  /** Last pass in which this was found to be still true. */
  pass: number;
  /** Depth of the call, when something inside was too deep to follow. */
  cut: number | undefined;
  /** It got a function made elsewhere, which may hold other values in the next pass. */
  closures: boolean;
}

const MAX_DEPTH = 14;
const MAX_PASSES = 8;
/** A result that read more places of shared state than this counts as reading all of it. */
const MAX_READS = 400;
const ALL = '*';
/** Different arguments a function is followed with in one pass. */
const MAX_CONTEXTS = 48;
/** Objects a value is followed through. From the second one on, the path is a question. */
const MAX_OBJECTS = 3;
const CLEAN_PROPS = new Set(['length', 'size', 'constructor', 'prototype']);
const REQUEST_PARTS = new Set([
  'body',
  'query',
  'params',
  'cookies',
  'headers',
  'files',
  'data',
  'payload',
  'session',
  'user',
  'nextUrl',
  'searchParams',
  'request',
  'post',
]);
/** The same of Flask, Django, Django REST framework, FastAPI and aiohttp. */
const PY_REQUEST_PARTS = new Set(
  [
    'form args json values POST GET FILES COOKIES META query_params path_params match_info view_args',
    'validated_data cleaned_data',
  ]
    .join(' ')
    .split(' '),
);
/** Names of parts that are objects about a person. */
const PERSON_PARTS =
  /^(?:customer|client|klient|user|contact|kontakt|buyer|kupujacy|billing|shipping|address|adres|recipient|odbiorca|person|osoba|profile|profil|dane|data|form|formData|payload|customers|clients|klienci|users|contacts|kontakty|addresses|adresy|recipients|people|persons|osoby)$/i;
/** What an unknown call gives back may be read further by these names. */
const CARRIER_PROPS = new Set([
  'data',
  'value',
  'result',
  'body',
  'text',
  'content',
  'payload',
  'html',
  'output',
]);
const QUESTION_NAME =
  /^(?:is|has|can|should|validate|valid|check|verify|exists|count|equals|compare|assert|expect|sprawdz|czy)(?=$|[A-Z_])/;
const ACTION_NAME =
  /^(?:send|notify|save|insert|delete|remove|destroy|publish|emit|dispatch|enqueue|post|put|create|update|register|subscribe|schedule|set|add|log|write|track|wyslij|zapisz|usun|powiadom|dodaj)(?=$|[A-Z_])/;
/** Path of a whole CommonJS module. */
export const REQUIRED = '\u0000require';
/** A logger known only by its name in the code; the name is the first part of the path. */
export const LOGGER_OBJECT = '\u0000logger';
const LOGGER_LIBS = new Set([
  LOGGER_OBJECT,
  'pino',
  'pino-http',
  'winston',
  'bunyan',
  'log4js',
  'loglevel',
  'consola',
  'signale',
  'tslog',
  '@nestjs/common',
]);
/** A path on the own server, and not `//cdn.example.net`. */
const OWN_PATH = /^\.{0,2}\/(?!\/)/;
const ADDRESS_NAME = /url|uri|endpoint|host|api|adres|base|^[A-Z][A-Z0-9_]*$/i;

export class Engine {
  readonly program: Program;
  /** `nameWithHost` of every constant whose host is written in the code. */
  readonly hosts = new Set<string>();
  /** Calls to a constant with another host than before, by their place: see `hostsBefore`. */
  readonly moved = new Map<string, { api: string; host: string; name: string; pos: Pos }>();
  /** Addresses of curl handles, filled as they are set. */
  private readonly handles = new Map<string, TargetName[]>();
  /** Columns of tables defined in code (Drizzle, Sequelize). */
  private readonly tables = new Map<string, readonly string[]>();
  /** Callbacks of WordPress hooks by name, for `do_action`. */
  private readonly hooks = new Map<string, Val>();
  private readonly findings = new Map<string, RawFinding>();
  /** Findings that a run from a function in use came to. */
  private readonly live = new Set<string>();
  private readonly apart = new Map<string, boolean>();
  private readonly contexts = new Map<string, number>();
  private readonly deferred = new Map<string, { raw: RawFinding; handle: string }>();
  private readonly gaps = new Map<string, { code: string; pos: Pos }>();
  /** Conditions, lengths and counts that a value decides: a text in its place could turn them round. */
  private readonly tests = new Map<string, Escape>();
  /** The last arguments of each call of a function of the project. */
  private readonly callers = new Map<string, Map<string, CallSite>>();
  /** Fields whose way ends at a gap. */
  private readonly lost = new Map<string, Escape>();
  /** What each file exports, while its top level runs. */
  private readonly exported = new Map<string, { props: Map<string, Val>; removed: Set<string> }>();
  /** Calls whose result nobody uses: they are made for what they do. */
  private readonly bare = new Set<string>();
  /** Calls that are named already, as a package or a way out. */
  readonly said = new Set<string>();
  /** Not reported: a fix must not change what goes there. */
  private readonly escapes = new Map<string, Escape>();
  /** Module variables and exports as the top level of their file leaves them. */
  private readonly globals = new Map<string, Val>();
  /** What functions wrote into them: `let last = null` runs again in each pass and must not lose it. */
  private readonly written = new Map<string, Val>();
  private readonly fields = new Map<string, Map<string, Val>>();
  private readonly modules = new Map<string, Frame>();
  private readonly memo = new Map<string, Known>();
  /** Shared values (class fields, module variables, hooks) and the version they last changed in. */
  private readonly changed = new Map<string, number>();
  private reads: Set<string> | undefined;
  private cuts = 0;
  /** Module variables set by the module that runs now, with their value before. */
  private setNow: Map<string, Val | undefined> | undefined;
  private readonly baseLists = new Map<string, Cls[]>();
  private readonly active = new Set<string>();
  private readonly invoked = new Set<string>();
  /** Functions made inside others, with the frame they were last made in. */
  private readonly closures = new Map<string, Frame>();
  /** Files with code too deep for the stack. */
  private readonly tooDeep = new Set<string>();
  private version = 0;
  private pass = 0;
  /** Functions entered from the top in this pass. */
  private readonly followed = new Set<string>();
  private isDone = false;
  private isSettled = false;
  private entry = '';

  /** Conditions that the code itself settles. */
  private readonly consts: Consts;

  constructor(readonly options: EngineOptions) {
    this.program = options.program;
    this.consts = new Consts(options.program);
  }

  run(): ReturnType<Engine['result']> {
    // values kept in module variables and class fields may be read before they are written
    for (this.pass = 0; this.pass < MAX_PASSES; this.pass++) {
      const before = this.version;
      this.followed.clear();
      if (this.options.reuse === false) this.memo.clear();
      this.contexts.clear();
      // `@OnEvent('x')`, `@Process('x')`: the framework calls the method, by this name
      if (this.pass === 0)
        for (const fn of this.program.fns.values())
          for (const key of fn.listens ?? [])
            this.addHook(key, {
              fns: [{ fn: fn.id, self: fn.cls === undefined ? undefined : { inst: [fn.cls] } }],
            });
      for (const id of this.program.modules)
        this.shielded(this.program.fns.get(id)?.file, () => this.runModule(id));
      for (const cls of this.program.classes.values())
        this.shielded(cls.file, () => this.runFields(cls));
      for (const fn of this.program.fns.values()) this.shielded(fn.file, () => this.runEntry(fn));
      for (const [id, env] of [...this.closures])
        this.shielded(env.fn.file, () => this.runClosure(id, env));
      this.isSettled = this.version === before;
      if (this.isSettled) break;
    }
    this.isDone = true;
    return this.result();
  }

  /** What is known so far, also when the time ran out half-way. */
  result(): {
    findings: RawFinding[];
    gaps: { code: string; pos: Pos }[];
    escapes: Escape[];
    tests: Escape[];
    lost: Escape[];
    tooDeep: string[];
  } {
    const marked = (key: string, raw: RawFinding): RawFinding =>
      this.live.has(key) ? raw : { ...raw, uncalled: true };
    const deferred = [...this.deferred].map(([key, { raw, handle }]): RawFinding => {
      const target = this.httpSink(raw.sink.api, this.handles.get(handle) ?? [], []);
      return marked(key, { ...raw, sink: { ...raw.sink, ...target } });
    });
    // What a parameter may hold by its type or name is dropped when the project itself calls the
    // function: then the real values were followed.
    const isReal = ({ taint }: { taint: Taint }): boolean =>
      taint.given === undefined || !this.invoked.has(taint.given);
    const found = [...this.findings].map(([key, raw]) => marked(key, raw));
    const all = [...found, ...deferred].filter(isReal);
    // a call with the address written in its argument is reported itself, with this field in it
    // a function nobody knows says less than the address: the rules of a client name the host
    const isInside = (inner: RawFinding, outer: RawFinding): boolean =>
      outer.arg.file === inner.arg.file &&
      outer.arg.start <= inner.arg.start &&
      outer.arg.end >= inner.arg.end &&
      fieldKey(outer.taint) === fieldKey(inner.taint);
    const isExit = (f: RawFinding): boolean => f.sink.recipient.basis === 'exit';
    const written = all.filter((f) => f.sink.api === ADDRESS);
    const calls = all.filter((f) => f.sink.kind !== 'log' && f.sink.api !== ADDRESS && !isExit(f));
    const findings = all.filter(
      (f) =>
        (f.sink.api !== ADDRESS || !calls.some((c) => isInside(f, c))) &&
        (!isExit(f) || !written.some((w) => isInside(w, f))),
    );
    return {
      findings,
      gaps: [...this.gaps.values()],
      escapes: [...this.escapes.values()].filter(isReal),
      tests: [...this.tests.values()].filter(isReal),
      lost: [...this.lost.values()].filter(isReal),
      tooDeep: [...this.tooDeep],
    };
  }

  /** `isWhole`: what is asked about is a list or a text with the value in it. */
  tested(v: Val, pos: Pos, isWhole = false): void {
    const t = isWhole && hasData(v) ? this.scalar(v, pos).t : v.t;
    for (const taint of t ?? [])
      this.tests.set(`${pos.file}|${pos.start}|${taintKey(taint)}`, { taint, pos });
  }

  /** The calls of a function, and whether each of them gives this field as this parameter. */
  callsOf(fn: string, param?: number, field?: string): { pos: Pos; gives: boolean }[] {
    return [...(this.callers.get(fn)?.values() ?? [])].map(({ pos, args }) => ({
      pos,
      gives:
        param === undefined ||
        (this.scalar(args[param] ?? EMPTY, pos).t ?? []).some((t) => fieldKey(t) === field),
    }));
  }

  /** A way out that the language brings along: to whom the address says, or else by its own name. */
  exitSink(api: string, names: readonly TargetName[], written: readonly string[] = []): SinkTarget {
    const what = this.httpSink(api, names, written);
    if (what.recipient.kind !== 'unknown') return what;
    const t = this.options.targets.get(api);
    const recipient: PathRecipient = t
      ? { name: t.name, kind: t.kind, basis: 'configuration' }
      : { name: api, kind: 'unnamed', basis: 'exit' };
    return { kind: 'http', api, recipient };
  }

  /** A package that is on no list, unless the config says who is behind it. */
  packageSink(pkg: string): SinkTarget {
    const t = this.options.targets.get(pkg);
    const recipient: PathRecipient = t
      ? { name: t.name, kind: t.kind, basis: 'configuration' }
      : { name: `pakiet ${pkg}`, kind: 'unnamed', basis: 'package' };
    return { kind: 'http', api: 'package', recipient };
  }

  /** Do the settings say who is behind this name? */
  isTarget(name: string): boolean {
    return this.options.targets.has(name);
  }

  /** A path without a server, and nobody has told the client of HTTP another one. */
  isOwnPath(e: Expr | undefined, url: Val): boolean {
    if (this.options.hasBaseAddress === true) return false;
    const start = e?.k === 'tmpl' || e?.k === 'lit' ? (e.start ?? url.str) : url.str;
    return url.isPath === true || (start !== undefined && OWN_PATH.test(start));
  }

  /** Is the call made for what it does, and not for what it gives back? */
  isForEffect(e: Expr, method: string): boolean {
    return this.bare.has(posKey(e.pos)) || ACTION_NAME.test(method);
  }

  escape(v: Val, end: Pos, isReturn = false): void {
    for (const taint of this.scalar(v, end).t ?? []) {
      // the line that gives the value back says more than the head of the function
      const last = isReturn ? taint.steps.filter((s) => s.kind === 'return').pop() : undefined;
      const pos = last?.pos ?? end;
      const key = `${pos.file}|${pos.start}|${taintKey(taint)}`;
      if (!this.escapes.has(key)) this.escapes.set(key, { taint, pos });
    }
  }

  // ---------------------------------------------------------------- shared state

  private touch(key: string): void {
    this.reads?.add(key);
  }

  private bump(key: string): void {
    this.changed.set(key, ++this.version);
  }

  /** Nothing that the result was made from has changed since. */
  private fresh(k: Known): boolean {
    if (k.pass === this.pass) return true;
    // a function made elsewhere may hold other values now
    if (k.closures || !this.isTrue(k)) return false;
    k.pass = this.pass;
    return true;
  }

  private isTrue(k: Known): boolean {
    if (k.reads.has(ALL)) return this.version === k.at;
    for (const key of k.reads) if ((this.changed.get(key) ?? 0) > k.at) return false;
    return true;
  }

  private alsoRead(reads: ReadonlySet<string>): void {
    const mine = this.reads;
    if (!mine || mine.has(ALL)) return;
    if (mine.size + reads.size > MAX_READS * 2) mine.add(ALL);
    else for (const key of reads) mine.add(key);
  }

  private table(name: string): readonly string[] {
    this.touch(`t ${name}`);
    return this.tables.get(name) ?? [];
  }

  addTable(name: string, columns: readonly string[]): void {
    if (this.tables.get(name)?.join() === columns.join()) return;
    this.tables.set(name, columns);
    this.bump(`t ${name}`);
  }

  /** An object of a class of the project that is an emitter of events by one of its bases. */
  isEmitter(v: Val): boolean {
    return [...(v.inst ?? []), ...(v.cls ?? [])].some((id) =>
      this.bases(id).some((c) =>
        [...c.libBases, ...c.bases].some((b) => /(?:^|:)EventEmitter\d?$/.test(b)),
      ),
    );
  }

  hook(name: string): Val | undefined {
    this.touch(`h ${name}`);
    return this.hooks.get(name);
  }

  addHook(name: string, callback: Val): void {
    const old = this.hooks.get(name);
    const next = merge(old, callback);
    if (old && signature(old) === signature(next)) return;
    this.hooks.set(name, next);
    this.bump(`h ${name}`);
  }

  /** `values`: what would have gone on from here. */
  gap(code: string, pos: Pos, values: readonly Val[] = []): void {
    this.gaps.set(`${code}|${pos.file}|${pos.start}`, { code, pos });
    if (this.options.wantsLost !== true) return;
    for (const v of values)
      for (const taint of this.scalar(v, pos).t ?? [])
        this.lost.set(`${pos.file}|${pos.start}|${fieldKey(taint)}`, { taint, pos });
  }

  /**
   * What was still to do when the time ran out. In the first pass: functions nobody came to. Later
   * every function was followed once, and these read class fields or module variables that have
   * changed since.
   */
  unfinished(): { isFirst: boolean; fns: Fn[] } {
    if (this.isDone && this.isSettled) return { isFirst: false, fns: [] };
    const all = [...this.program.fns.values()];
    if (!this.isDone && this.pass === 0)
      return {
        isFirst: true,
        fns: all.filter(
          (fn) => (fn.module === true || this.isEntry(fn)) && !this.followed.has(fn.id),
        ),
      };
    const stale = new Set<string>();
    for (const k of this.memo.values()) if (!this.isTrue(k)) stale.add(k.fn);
    return { isFirst: false, fns: all.filter((fn) => stale.has(fn.id)) };
  }

  private isEntry(fn: Fn): boolean {
    if (fn.module === true || fn.entry !== true) return false;
    const isHinted = fn.params.some((p) => p.hint !== undefined && !isGiven(p.hint));
    return isHinted || !this.invoked.has(fn.id);
  }

  /** This run began in a function that nothing in the project calls, or in one made inside of it. */
  private startsApart(): boolean {
    let known = this.apart.get(this.entry);
    if (known === undefined) {
      known = false;
      for (let fn = this.program.fns.get(this.entry); fn;) {
        if (fn.unused === true) known = true;
        fn = fn.parent === undefined ? undefined : this.program.fns.get(fn.parent);
      }
      this.apart.set(this.entry, known);
    }
    return known;
  }

  /** Code nested too deeply for the stack costs this entry, not the whole run. */
  private shielded(file: string | undefined, run: () => void): void {
    try {
      run();
    } catch (error) {
      if (!(error instanceof RangeError)) throw error;
      if (file !== undefined) this.tooDeep.add(file);
    }
  }

  // ---------------------------------------------------------------- entries

  private runModule(id: string): void {
    const fn = this.program.fns.get(id);
    if (!fn) return;
    this.entry = id;
    const frame = newFrame(fn, undefined, EMPTY, 0);
    this.modules.set(fn.file, frame);
    const before = new Map<string, Val | undefined>();
    this.setNow = before;
    try {
      this.exec(fn.body, frame);
    } finally {
      this.setNow = undefined;
    }
    // `let x = a; x = b`: only the value at the end counts as a change
    for (const [sym, old] of before) {
      const now = this.globals.get(sym) ?? EMPTY;
      if (!old || signature(old) !== signature(now)) this.bump(`g ${sym}`);
    }
    this.followed.add(id);
  }

  private runFields(cls: Cls): void {
    const module = this.modules.get(cls.file);
    if (!module) return;
    const self: Val = { inst: [cls.id] };
    this.entry = cls.ctor ?? cls.id;
    const frame: Frame = { ...module, self, rets: [] };
    for (const f of cls.fields) {
      const value = f.value
        ? this.eval(f.value, frame)
        : f.hint
          ? this.fromHint(f.hint, module.fn.pos)
          : EMPTY;
      this.know(f.name, value.names);
      if (!isEmpty(value)) this.setField(cls.id, f.isStatic ? `::${f.name}` : f.name, value);
    }
    const ctor = cls.ctor === undefined ? undefined : this.program.fns.get(cls.ctor);
    if (ctor) {
      const args = ctor.params.map((p) => this.hinted(p));
      this.invoke({ fn: ctor.id }, args, [], self, ctor.pos, undefined);
    }
  }

  private runEntry(fn: Fn): void {
    if (!this.isEntry(fn)) return;
    this.entry = fn.id;
    const self: Val = fn.cls !== undefined ? { inst: [fn.cls] } : EMPTY;
    const args = fn.params.map((p) => this.given(p, fn.id));
    // nobody in the project takes the result: it goes to whoever calls from outside
    this.escape(this.invoke({ fn: fn.id }, args, [], self, fn.pos, undefined), fn.pos, true);
    this.followed.add(fn.id);
  }

  /** A closure nobody was seen to call: it may be returned or kept for later. */
  private runClosure(id: string, env: Frame): void {
    const fn = this.program.fns.get(id);
    if (!fn || fn.entry === true || this.invoked.has(id)) return;
    this.entry = id;
    const args = fn.params.map((p) => this.given(p, id));
    this.invoke({ fn: id, env }, args, [], EMPTY, fn.pos, undefined);
  }

  /** What a parameter may hold when the function is entered from nowhere. */
  private given(p: Param, fn: string): Val {
    if (p.hint && !isGiven(p.hint)) return this.hinted(p);
    return markGiven(p.hint ? this.hinted(p) : this.guessed(p), fn);
  }

  private hinted(p: Param): Val {
    return p.hint ? this.fromHint(p.hint, p.pattern.pos) : EMPTY;
  }

  private fromHint(hint: ParamHint, pos: Pos): Val {
    switch (hint.k) {
      case 'entity': {
        const src = this.record(hint.entity, 'model', pos, hint.list === true);
        return { src: [{ ...src, model: hint.model ?? src.model }] };
      }
      case 'request':
        return {
          src: [
            {
              kind: 'request',
              entity: 'request',
              origin: 'request',
              basis: 'known_api',
              pos,
              ...(hint.framework === 'py' && { py: true as const }),
            },
          ],
        };
      case 'request_body':
        return {
          src: [
            {
              kind: 'formdata',
              entity: 'request',
              origin: 'request',
              basis: 'known_api',
              fields: hint.shape?.fields,
              pos,
            },
          ],
        };
      case 'repository':
        return { lib: [{ pkg: 'typeorm', path: ['Repository'], entity: hint.entity }] };
      case 'presta_params':
        return {
          src: [
            {
              kind: 'presta_params',
              entity: hint.hook,
              origin: 'prestashop',
              basis: 'known_api',
              pos,
            },
          ],
        };
      case 'shape': {
        const props = Object.entries(hint.props).map(
          ([k, h]) => [k, this.fromHint(h, pos)] as const,
        );
        // no name settles the field: as unknown as in an object without a type, and never quieter
        // in a file that the change leaves alone only what is asked about by its name: it was sent before
        const { askIn } = this.options;
        const asked = askIn
          ? hint.fields.filter((f) => askIn.has(pos.file) || isTold(opennessOf(f)))
          : [];
        for (const f of asked) {
          if (own(hint.props, f) !== undefined || f === '__proto__') continue;
          if (this.options.classify(hint.unnamed ? undefined : hint.name, f)) continue;
          props.push([f, hint.plain?.includes(f) === true ? TEXT : this.typedField(hint, f, pos)]);
        }
        const inProps = new Set(props.map(([k]) => k));
        const src: SrcObj = {
          kind: 'record',
          entity: hint.name,
          origin: 'type',
          basis: 'name_rule',
          fields: hint.fields.filter((f) => !inProps.has(f)),
          ...(hint.unnamed && { unnamed: true as const }),
          pos,
        };
        const one: Val = { src: [src], props: new Map(props) };
        return hint.list === true ? { elem: one } : one;
      }
      case 'inst':
        return { inst: [hint.cls] };
      case 'lib':
        return { lib: [{ pkg: hint.pkg, path: hint.path, channel: hint.channel }] };
    }
  }

  /** A field of a written type that may hold anything of its kind. */
  private typedField(hint: Extract<ParamHint, { k: 'shape' }>, field: string, pos: Pos): Val {
    return {
      src: [
        {
          kind: 'nested',
          open: opennessOf(field) ?? 'piece',
          ...(isTold(opennessOf(field)) && { asks: { entity: hint.name, field } }),
          ...(opennessOf(field) === 'free' &&
            !ERROR_LIKE.test(hint.name) && { written: 'type' as const }),
          entity: `${hint.name}.${field}`,
          model: `${hint.name}.${field}`,
          origin: 'parameter',
          basis: 'name_rule',
          pos,
        },
      ],
    };
  }

  /** A parameter nobody in the project fills: what it may hold is judged by its name, for review. */

  private foreign(pos: Pos, frame: Frame): Val {
    return this.options.askIn?.has(frame.fn.file) === true ? this.unknownAt(pos) : EMPTY;
  }

  /** A variable whose value no code here gives. Elsewhere than in a change it stays without a word. */
  private unknown(name: string, pos: Pos, frame: Frame): Val {
    if (this.options.askIn?.has(frame.fn.file) !== true) return EMPTY;
    const plain = name.replace(/^\$/, '');
    return this.guessed({ pattern: { k: 'bind', sym: plain, name: plain, pos } });
  }

  private guessed(p: Param): Val {
    const { pos } = p.pattern;
    if (
      this.options.askIn?.has(pos.file) &&
      (p.isPlain || /^(?:int|float|bool)$/.test(p.typeName ?? ''))
    )
      return TEXT;
    const name = p.pattern.k === 'bind' ? p.pattern.name : '';
    const kept = p.typeName === undefined ? undefined : typedClient(p.typeName);
    if (kept) return { lib: [kept] };
    const sdk = own(SDK_NAMES, name);
    if (sdk !== undefined) return { lib: [{ pkg: sdk, path: ['new'] }] };
    // `Record<string, string>` says nothing about what it is: the name of the variable does
    const typeName = p.typeName !== undefined && GENERIC.has(p.typeName) ? undefined : p.typeName;
    const entity = this.options.entityOf(typeName ?? name) ?? this.options.entityOf(name);
    const said = entity === undefined ? opennessOf(name) : 'object';
    const src: SrcObj = {
      kind: 'nested',
      open: p.isScalar || p.typeName === 'string' ? (said === 'free' ? said : 'piece') : said,
      model: typeName ?? (name === '' ? undefined : name),
      entity: entity ?? typeName ?? (name === '' ? 'parameter' : name),
      origin: 'parameter',
      basis: 'name_rule',
      // a person wrote in `flows.models` what this name is
      review: this.options.isNamed?.(name) === true && entity !== undefined ? undefined : true,
      pos,
    };
    // `user` is the person and no field of one: the question is about the object
    const isObject = entity !== undefined && this.options.askIn?.has(pos.file) === true;
    const judged = name === '' || isObject ? undefined : this.options.classify(undefined, name);
    return judged
      ? { src: [src], t: [this.taint(judged, name, name, 'parameter', pos, src)] }
      : { src: [src] };
  }

  // ---------------------------------------------------------------- records

  record(entity: string, origin: string, pos: Pos, list = false): SrcObj {
    const mapped = this.options.entityOf(entity, origin);
    return {
      kind: 'record',
      entity: mapped ?? entity,
      model: entity,
      origin,
      basis: mapped !== undefined ? 'data_map' : 'known_api',
      mapEntity: mapped,
      list: list ? true : undefined,
      pos,
    };
  }

  private taint(
    j: FieldJudgement,
    entity: string,
    field: string,
    origin: string,
    pos: Pos,
    s?: Pick<SrcObj, 'review' | 'given' | 'vague' | 'objects' | 'model'>,
  ): Taint {
    const ref: FieldRef = {
      entity,
      field,
      model: s?.model,
      category: j.category,
      basis: j.basis,
      origin,
      rule: j.rule,
      schemaFile: j.schemaFile,
      ...(j.unassessed !== undefined && { unassessed: true as const }),
    };
    const steps: Step[] = [{ kind: 'read', pos, name: field }];
    if (j.unassessed !== undefined)
      return {
        field: ref,
        steps,
        tf: [],
        limits: s?.review === true ? ['origin_guessed'] : [],
        review: true,
        given: s?.given,
        objects: s?.objects,
        // a table in which nothing speaks of people: only what leaves the company is worth a question
        onlyOut: j.unassessed === 'table' ? true : undefined,
      };
    const given = s?.given;
    const objects = s?.objects;
    // nobody in the project calls the function, but a name like `phone` still says what it is
    if (s?.review === true && j.strong === true && s.vague !== true)
      return { field: ref, steps, tf: [], limits: ['origin_guessed'], given, objects };
    return s?.review === true
      ? { field: ref, steps, tf: [], limits: ['origin_guessed'], review: true, given, objects }
      : { field: ref, steps, tf: [], limits: [], given, objects };
  }

  private personal(entity: string | undefined, field: string): FieldJudgement | undefined {
    const j = this.options.classify(entity, field);
    return j?.plain === true ? undefined : j;
  }

  private pyLinks: Map<string, Map<string, { to: string; list: boolean }>> | undefined;

  /** Python: the rows of another model that a name of this one leads to, from either side of the relation. */
  private pyRelation(model: string | undefined, name: string, pos: Pos): Val | undefined {
    if (model === undefined) return undefined;
    if (!this.pyLinks) {
      const links = new Map<string, Map<string, { to: string; list: boolean }>>();
      const put = (of: string, attr: string, to: string, list: boolean): void => {
        const own = links.get(of) ?? new Map<string, { to: string; list: boolean }>();
        if (!own.has(attr)) own.set(attr, { to, list });
        links.set(of, own);
      };
      const models = [...this.program.pyModels.values()];
      for (const m of models)
        for (const l of m.links ?? []) if (l.to !== undefined) put(m.name, l.name, l.to, l.list);
      // the other side: `related_name`, or `<model>_set` of Django
      for (const m of models)
        for (const l of m.links ?? []) {
          if (l.to === undefined) continue;
          const back = l.back ?? (m.orm === 'django' ? `${m.name.toLowerCase()}_set` : undefined);
          if (back !== undefined && back !== '+') put(l.to, back, m.name, true);
        }
      this.pyLinks = links;
    }
    const to = this.pyLinks.get(model)?.get(name);
    const target =
      to === undefined
        ? undefined
        : [...this.program.pyModels.values()].find((m) => m.name === to.to);
    if (!to || !target) return undefined;
    const src: SrcObj = {
      ...this.record(target.entity, target.orm, pos, to.list),
      model: target.name,
    };
    // many rows of Django are a manager: `klient.zamowienia.filter(…)`
    return to.list && target.orm === 'django'
      ? {
          src: [src],
          lib: [
            { pkg: 'py:@model', path: [target.orm, target.entity, target.name, 'objects', '()'] },
          ],
        }
      : { src: [src] };
  }

  /** Read a named field of a source record. */
  readSrc(s: SrcObj, rawName: string, pos: Pos): Val {
    const name = rawName.replace(/^_+/, '');
    if (s.removed?.has(name) === true || s.removed?.has(rawName) === true) return EMPTY;
    if (s.only !== undefined && !s.only.has(name) && !s.only.has(rawName)) return EMPTY;
    if (/^\d+$/.test(name)) return { src: [{ ...s, list: undefined }] };
    // `{ rows }`, `[rows]`, `rows[0]`: still the answer of the query
    if (s.queried === true && /^(?:rows|recordset|recordsets)$/.test(name)) return { src: [s] };
    if (s.kind === 'presta_params') {
      const cls = name === 'object' ? prestaObjectClass(s.entity) : own(PRESTA_PARAM_CLASSES, name);
      return cls === undefined ? EMPTY : { src: [this.record(cls, 'prestashop', pos)] };
    }
    if (s.kind === 'request' && name !== 'ip') {
      const isPart = REQUEST_PARTS.has(name) || (s.py === true && PY_REQUEST_PARTS.has(name));
      return isPart ? { src: [{ ...s, kind: 'formdata', pos }] } : EMPTY;
    }
    const isRequest = s.entity === 'request';
    if (s.kind === 'record' && this.program.pyModels.size > 0) {
      const rows = this.pyRelation(s.model, name, pos);
      if (rows) return rows;
    }
    const last = s.entity.split('.').pop() ?? s.entity;
    const judged = this.options.classify(isRequest || s.unnamed === true ? undefined : last, name);
    const related = isRequest ? undefined : this.options.entityOf(name);
    const person = PERSON_PARTS.test(name);
    // `req.body.uwagi`, `reklamacja.komentarz`: nothing says what is in it, and a person wrote it
    const isWritten =
      !judged &&
      related === undefined &&
      opennessOf(name) === 'free' &&
      !isUnknown(s) &&
      s.vague !== true &&
      (s.kind === 'formdata' || s.kind === 'record') &&
      !ERROR_LIKE.test(last);
    const part: SrcObj =
      related !== undefined
        ? {
            ...this.record(related, s.origin, pos),
            model: name,
            review: s.review,
            vague: s.vague,
            given: s.given,
            objects: s.objects,
          }
        : s.kind === 'formdata' && person
          ? { ...s, pos, removed: undefined, only: undefined, fields: undefined }
          : {
              kind: 'nested',
              open: opennessOf(name) ?? 'piece',
              ...((isUnknown(s) || isWritten) &&
                opennessOf(name) === 'free' && {
                  asks: { entity: isRequest ? 'request' : s.entity, field: name },
                }),
              ...(isWritten && { written: 'form' as const }),
              entity: isRequest ? 'request' : `${s.entity}.${name}`,
              model: isRequest ? 'request' : `${s.model ?? s.entity}.${name}`,
              origin: s.origin,
              basis: 'name_rule',
              pos,
              review: s.review,
              vague: s.vague,
              given: s.given,
              objects: s.objects,
            };
    // `visit.patient` is the record behind the relation, whatever its name suggests
    if (!judged || (related !== undefined && judged.basis === 'name_rule')) return { src: [part] };
    const t = [this.taint(judged, s.entity, name, s.origin, pos, s)];
    if (judged.plain === true) return { t, src: [part] };
    // an address can be an object with fields of its own
    return person && related === undefined ? { t, src: [{ ...part, kind: 'nested' }] } : { t };
  }

  /** Fields a record is known to have. */
  private namesOf(s: SrcObj): readonly string[] {
    if (s.mapEntity !== undefined) return this.options.fieldsOf(s.mapEntity);
    return s.fields ?? own(KNOWN_ENTITY_FIELDS, s.entity) ?? this.table(s.entity);
  }

  /** Is this name given by the record, whatever the object had under it before? */
  private gives(src: readonly SrcObj[] | undefined, name: string): boolean {
    return (src ?? []).some(
      (s) =>
        s.removed?.has(name) !== true &&
        (s.only === undefined || s.only.has(name)) &&
        this.namesOf(s).includes(name),
    );
  }

  /** The personal fields of a record that is passed on whole. */
  /** The value that is taken apart now goes to somebody outside of the company. */
  private goesOutside = false;

  /** A row of a table that no schema here describes: nobody can say which of its columns are a person. */
  private isUnknownRow(s: SrcObj): boolean {
    return (
      s.kind === 'record' &&
      s.origin === 'sql' &&
      s.fields === undefined &&
      this.options.isDescribed?.(s.entity) === false
    );
  }

  private readonly expand = (s: SrcObj, at: Pos | undefined): Taint[] => {
    // the whole object goes there, and its name says that it is a person or an order
    const isGuess =
      isUnknown(s) &&
      this.options.askIn?.has(s.pos.file) === true &&
      this.options.entityOf(s.entity) !== undefined;
    if (!isGuess && (s.kind === 'nested' || s.kind === 'presta_params')) return [];
    const steps: Step[] = [{ kind: 'read', pos: s.pos, name: s.entity, list: s.list }];
    if (s.spread) steps.push({ kind: 'spread', pos: s.spread });
    else if (at) steps.push({ kind: 'serialise', pos: at });
    if (isGuess || ((s.kind === 'formdata' || s.kind === 'request') && s.fields === undefined))
      return [
        {
          field: {
            entity: s.entity,
            model: s.model,
            field: '*',
            category: 'unknown',
            basis: isGuess ? 'name_rule' : 'known_api',
            origin: s.origin,
          },
          steps,
          tf: [],
          limits: ['whole_object', 'unknown_fields'],
          review: true,
          given: s.given,
          objects: s.objects,
        },
      ];
    const names = this.namesOf(s);
    // `SELECT *` from a table that no schema here describes, sent whole to somebody outside: one question
    // about the row, since nobody can say which of its columns are a person
    if (names.length === 0 && this.goesOutside && this.isUnknownRow(s))
      return [
        {
          field: {
            entity: s.entity,
            model: s.model,
            field: '*',
            category: 'unknown',
            basis: 'known_api',
            origin: s.origin,
          },
          steps,
          tf: [],
          limits: ['whole_object', 'unknown_fields'],
          review: true,
          given: s.given,
          objects: s.objects,
        },
      ];
    const out: Taint[] = [];
    for (const name of names) {
      if (s.removed?.has(name) === true || (s.only !== undefined && !s.only.has(name))) continue;
      const judged = this.options.classify(
        s.entity === 'request' || s.unnamed === true ? undefined : s.entity,
        name,
      );
      if (!judged) continue;
      const t = this.taint(judged, s.entity, name, s.origin, s.pos, s);
      out.push({ ...t, steps, limits: [...t.limits, 'whole_object'] });
    }
    return out;
  };

  // ---------------------------------------------------------------- properties

  readProp(v: Val, name: string, pos: Pos, lang: 'js' | 'php', frame?: Frame): Val {
    if (v === EMPTY) return v;
    const parts: Val[] = [];
    const own = v.props?.get(name);
    if (!own && CLEAN_PROPS.has(name)) {
      if (name === 'length' || name === 'size') this.tested(v, pos, true);
      return this.options.askIn ? TEXT : EMPTY;
    }
    if (own) parts.push(own);
    else if (v.elem) parts.push(v.elem);
    if (!own) for (const s of v.src ?? []) parts.push(this.readSrc(s, name, pos));
    for (const l of v.lib ?? []) parts.push(this.libProp(l, name, pos));
    const isPicked = v.steps?.some((s) => s.isPicked === true) === true;
    for (const c of v.inst ?? []) {
      const field = this.getField(c, name);
      if (field) parts.push(isPicked ? oneOfMany(field) : field);
      const getter = this.accessor(c, 'getters', name);
      if (getter !== undefined && frame)
        parts.push(this.invoke({ fn: getter }, [], [], { inst: [c] }, pos, frame));
      if (!field && getter === undefined && lang === 'php' && name === 'context')
        parts.push({ lib: [{ pkg: 'php', path: ['Context'] }] });
    }
    for (const c of v.cls ?? []) {
      const field = this.getField(c, `::${name}`);
      if (field) parts.push(field);
      const getter = this.accessor(c, 'getters', `::${name}`);
      if (getter !== undefined && frame)
        parts.push(this.invoke({ fn: getter }, [], [], { cls: [c] }, pos, frame));
    }
    if (v.t?.length && !v.src?.length && !own) {
      const t = v.t.filter(
        (x) =>
          !x.limits.includes('opaque_call') ||
          CARRIER_PROPS.has(name) ||
          this.personal(undefined, name) !== undefined,
      );
      if (t.length) parts.push(this.within({ t }, name));
    }
    return withSteps(mergeAll(parts), asHolder(v.steps));
  }

  /**
   * `owner.pesel` of `const { owner } = req.body`: the word `owner` was only a guess about a person, the
   * field inside says more. A word that is sure in itself (`address`) also speaks for what is in it.
   */
  private within(v: Val, name: string): Val {
    const named = (field: string) => this.personal(undefined, field);
    const inner = named(name);
    const t = (v.t ?? []).flatMap((x): Taint[] => {
      const { field } = x;
      if (field.basis !== 'name_rule' || CARRIER_PROPS.has(name)) return [x];
      if (named(field.field)?.strong === true) return [x];
      return inner
        ? [
            retaint(x, {
              field: { ...field, field: name, category: inner.category, rule: inner.rule },
            }),
          ]
        : [];
    });
    return { t };
  }

  /** The addresses that the code itself writes to a variable of the server. */
  writtenEnv(name: string): TargetName[] {
    return this.shared(`env:${name}`)?.names ?? [];
  }

  /** `process.env`, `$_ENV`, and `$_SERVER` under a name that is no part of the request. */
  isEnv(holder: Val, key?: string): boolean {
    return (
      holder.lib?.some((l) => isServerEnv(l) || (key !== undefined && isServerVar(l, key))) === true
    );
  }

  /** The code writes an address to a variable of the server: from here on that is one host it can have. */
  writeEnv(key: string, v: Val): void {
    const written = v.names?.filter((n) => n.k === 'endpoint');
    this.know(key, written);
    if (written?.length) this.setGlobal(`env:${key}`, { names: written }, false);
  }

  private libProp(l: Lib, name: string, pos: Pos): Val {
    // Python: an object of a model made in the code has what was put into it, and its relations
    if (l.pkg === 'py:@model' && l.path[3] === '@inst')
      return this.pyRelation(l.path[2], name, pos) ?? EMPTY;
    if (l.pkg === 'php' && l.path[0] === 'Context') {
      if (name === 'customer') return { src: [this.record('Customer', 'prestashop', pos)] };
      if (name === 'cart') return { src: [this.record('Cart', 'prestashop', pos)] };
      return EMPTY;
    }
    // `WC()->customer` is the customer of this visit, as `WC()->customer()` is
    if (l.pkg === 'php' && l.path[0] === 'WC' && name === 'customer')
      return { src: [this.record('WC_Customer', 'woocommerce', pos)] };
    // `$_SERVER['REMOTE_ADDR']`: what the web server says of the visitor
    const ofVisitor = isServerVars(l) ? own(VISITOR_VARS, name) : undefined;
    if (ofVisitor !== undefined)
      return this.readSrc(
        { kind: 'formdata', entity: 'request', origin: 'request', basis: 'known_api', pos },
        ofVisitor,
        pos,
      );
    // what the code writes there itself is one address that the variable can have
    if (isServerEnv(l) || isServerVar(l, name))
      return { names: [{ k: 'env', name }, ...this.writtenEnv(name)] };
    if (l.path.length > 12) return EMPTY;
    // `const x = require('pkg')` is the default export until a name of it is read
    const path = l.path[0] === REQUIRED && l.path.length === 1 ? [name] : [...l.path, name];
    const next: Lib = { ...l, path };
    // a table reached by name: `db.query.orders`
    if (l.pkg.startsWith('drizzle-orm') && l.path[l.path.length - 1] === 'query')
      next.entity = name;
    return { lib: [next] };
  }

  element(v: Val): Val {
    const parts: Val[] = [...(v.props?.values() ?? [])];
    if (v.elem) parts.push(v.elem);
    if (v.src?.length) parts.push({ src: v.src.map((s) => ({ ...s, list: undefined })) });
    if (v.t?.length) parts.push({ t: v.t });
    if (v.lib?.length) parts.push({ lib: v.lib });
    return withSteps(mergeAll(parts), asHolder(v.steps));
  }

  setProp(v: Val, name: string, value: Val): Val {
    return this.setProps(v, [[name, value]]);
  }

  /** All at once: a copy of the object for each of its names would cost the square of them. */
  private setProps(v: Val, all: readonly (readonly [string, Val])[]): Val {
    if (all.length === 0) return v;
    const props = new Map(v.props ?? []);
    for (const [name, value] of all) props.set(name, value);
    const names = all.map(([name]) => name);
    return compact({ ...v, props, src: without(v.src, names) });
  }

  /**
   * `Object.assign(a, b)`, `array_merge($a, $b)`: what `b` names replaces what `a` had under that name,
   * also in a record. `appends`: entries with a number are added and not replaced.
   */
  override(a: Val, b: Val, appends = false): Val {
    const entries = [...(b.props ?? [])];
    const isAdded = ([k]: readonly [string, Val]): boolean => appends && /^\d+$/.test(k);
    let out = this.setProps(
      this.replacedBy(a, b),
      entries.filter((x) => !isAdded(x)).map(([k, x]) => [k, withSteps(x, b.steps)]),
    );
    const added = mergeAll(entries.filter(isAdded).map(([, x]) => x));
    if (!isEmpty(added)) out = compact({ ...out, elem: merge(out.elem, added) });
    return compact({
      ...out,
      src: [...(out.src ?? []), ...(b.src ?? [])],
      elem: merge(out.elem, b.elem),
      t: merge({ t: out.t }, { t: b.t }).t,
      inst: [...(out.inst ?? []), ...(b.inst ?? [])],
    });
  }

  /** `{ phone: masked, ...order }`: the phone of the order comes later, so it is the one that stays. */
  private replacedBy(base: Val, over: Val): Val {
    if (!base.props || !over.src?.length) return base;
    const props = new Map([...base.props].filter(([k]) => !this.gives(over.src, k)));
    return props.size === base.props.size ? base : compact({ ...base, props });
  }

  removeProp(v: Val, name: string): Val {
    const props = v.props ? new Map(v.props) : undefined;
    props?.delete(name);
    return compact({ ...v, props, src: without(v.src, [name]) });
  }

  keepOnly(v: Val, names: readonly string[]): Val {
    const only = new Set(names);
    const props = v.props ? new Map([...v.props].filter(([k]) => only.has(k))) : undefined;
    return compact({ ...v, props, src: v.src?.map((s) => ({ ...s, only })) });
  }

  // ---------------------------------------------------------------- classes

  private bases(id: string): Cls[] {
    let list = this.baseLists.get(id);
    if (!list) this.baseLists.set(id, (list = this.basesOf(id, new Set())));
    return list;
  }

  private basesOf(id: string, seen: Set<string>): Cls[] {
    const cls = this.program.classes.get(id);
    if (!cls || seen.has(id)) return [];
    seen.add(id);
    return [cls, ...cls.bases.flatMap((b) => this.basesOf(b, seen))];
  }

  private accessor(id: string, kind: 'getters' | 'setters', name: string): string | undefined {
    for (const c of this.bases(id)) {
      const fn = c[kind]?.get(name);
      if (fn !== undefined) return fn;
    }
    return undefined;
  }

  private getField(id: string, name: string): Val | undefined {
    let out: Val | undefined;
    for (const c of this.bases(id)) {
      this.touch(`f ${c.id} ${name}`);
      const v = this.fields.get(c.id)?.get(name);
      if (v) out = merge(out, v);
    }
    return out;
  }

  private readonly fieldsOf = (id: string): Val[] =>
    this.bases(id).flatMap((c) => {
      this.touch(`F ${c.id}`);
      return [...(this.fields.get(c.id) ?? [])]
        .filter(([k]) => !k.startsWith('::'))
        .map(([, v]) => v);
    });

  private setField(id: string, name: string, value: Val): void {
    let store = this.fields.get(id);
    if (!store) this.fields.set(id, (store = new Map<string, Val>()));
    const old = store.get(name);
    const next = old ? merge(old, value) : value;
    if (old && signature(old) === signature(next)) return;
    store.set(name, next);
    this.bump(`f ${id} ${name}`);
    this.bump(`F ${id}`);
  }

  methods(v: Val, name: string): FnRef[] {
    const out: FnRef[] = [];
    const find = (id: string, isStatic: boolean): string | undefined => {
      for (const c of this.bases(id)) {
        const [first, second] = isStatic
          ? [c.staticMethods, c.methods]
          : [c.methods, c.staticMethods];
        const fn = first.get(name) ?? second.get(name);
        if (fn !== undefined && (this.program.fns.get(fn)?.body.length ?? 0) > 0) return fn;
      }
      return undefined;
    };
    for (const id of v.inst ?? []) {
      const fn = find(id, false);
      // Python: an object of data carries its own fields into its method
      const own = v.props !== undefined && this.program.fns.get(fn ?? '')?.lang === 'py';
      if (fn !== undefined)
        out.push({ fn, self: own ? { inst: [id], props: v.props } : { inst: [id] } });
    }
    for (const id of v.cls ?? []) {
      const fn = find(id, true);
      if (fn !== undefined) out.push({ fn, self: { inst: [id] } });
    }
    return out;
  }

  // ---------------------------------------------------------------- variables

  private getVar(sym: string, frame: Frame): Val {
    for (let f: Frame | undefined = frame; f; f = f.parent) {
      const v = f.env.get(sym);
      if (f.fn.module === true) {
        this.touch(`g ${sym}`);
        const later = this.written.get(sym);
        if (v ?? later) return merge(v, later);
      }
      if (v) return v;
      if (f.fn.locals.has(sym)) break;
    }
    return this.shared(sym) ?? EMPTY;
  }

  private setVar(sym: string, v: Val, frame: Frame): void {
    for (let f: Frame | undefined = frame; f; f = f.parent) {
      if (!f.fn.locals.has(sym)) continue;
      const own = f === frame;
      f.env.set(sym, own ? v : merge(f.env.get(sym), v));
      if (f.fn.module === true) this.setGlobal(sym, v, own);
      return;
    }
    this.setGlobal(sym, v, false);
  }

  private shared(sym: string): Val | undefined {
    this.touch(`g ${sym}`);
    const own = this.globals.get(sym);
    const later = this.written.get(sym);
    return own && later ? merge(own, later) : (own ?? later);
  }

  /** `strong`: set at the top level of the file, so it replaces what was there. */
  setGlobal(sym: string, v: Val, strong: boolean): void {
    const store = strong ? this.globals : this.written;
    const old = store.get(sym);
    const next = strong || !old ? v : merge(old, v);
    if (old && signature(old) === signature(next)) return;
    store.set(sym, next);
    if (strong && this.setNow) {
      if (!this.setNow.has(sym)) this.setNow.set(sym, old);
    } else this.bump(`g ${sym}`);
  }

  /** `from`: the place of the value in `list[] = value`, `object.name = value`. */
  /** `isBack`: a container is put back where it lay, with one thing changed in it. */
  assignTo(target: Expr, v: Val, frame: Frame, from?: Pos, isBack = false): void {
    if (target.k === 'var') {
      this.know(target.name, v.names);
      this.setVar(target.sym, named(v, target.name), frame);
      return;
    }
    if (target.k === 'global') {
      if (frame.fn.lang === 'php') this.setGlobal(`php:${target.name}`, v, false);
      return;
    }
    if (target.k !== 'prop') return;
    const holder = this.eval(target.obj, frame);
    const key = target.name ?? (target.key ? this.eval(target.key, frame).str : undefined);
    // `img.src = `${LICZNIK_URL}?e=${email}``; an address written in the code is seen in the text itself
    if (key !== undefined && ADDRESS_PROPS.has(key) && frame.fn.lang !== 'php') {
      const sent = this.addressWithData(undefined, v, target.pos);
      if (sent)
        this.sink(
          this.exitSink(key, v.names ?? []),
          [{ v: sent, pos: target.pos }],
          target.pos,
          frame,
        );
    }
    // `$mail->Body = …`: a mail is made by its fields
    if (key !== undefined && /^(?:Body|AltBody|Subject)$/.test(key) && hasData(v))
      for (const l of holder.lib ?? []) {
        const service = l.pkg === 'php' ? serviceOfClass(l.path[0] ?? '') : undefined;
        if (service) this.sink(serviceSink(service), [{ v, pos: target.pos }], target.pos, frame);
      }
    if (key !== undefined && (holder.inst?.length || holder.cls?.length)) {
      // a class has one set of fields here, whatever number of objects there are: each stop in one makes
      // it less sure that the value that comes out is the one that went in
      // (what lies in a container that is put back was counted when it came in)
      const kept = withoutFar(isBack ? v : keptInObject(v), MAX_OBJECTS);
      if (kept.isCut) this.gap('many_objects', target.pos, [v]);
      const value = withStep(kept.v, step('field', target.pos, frame, key));
      for (const c of holder.inst ?? []) {
        const setter = this.accessor(c, 'setters', key);
        if (setter !== undefined)
          this.invoke({ fn: setter }, [v], [], { inst: [c] }, target.pos, frame);
      }
      for (const c of holder.inst ?? []) this.setField(c, key, value);
      for (const c of holder.cls ?? []) this.setField(c, `::${key}`, value);
      return;
    }
    if (key !== undefined && this.isEnv(holder, key)) {
      this.writeEnv(key, v);
      return;
    }
    if (target.obj.k === 'this' || target.obj.k === 'global') return;
    const isField = this.isInField(target.obj, frame);
    const now = isField && !isBack ? keptInObject(v) : v;
    const put = from ? withStep(now, { ...step('element', from, frame, key), isPut: true }) : now;
    if (key !== undefined && this.addExport(target.obj, holder, key, put, frame)) return;
    const next =
      key !== undefined
        ? this.setProp(holder, key, put)
        : compact({ ...holder, elem: merge(holder.elem, put) });
    if (target.obj.k === 'var') frame.mutated.add(target.obj.sym);
    this.assignTo(target.obj, next, frame, undefined, isField);
  }

  /**
   * `exports.f = f`, `SKLEP.f = f` at the top level of a file: one more name in a map that only grows. A copy
   * and a new signature of all of it for each function would cost the square of the file. Not for PHP, where
   * a copy of an array is another array.
   */
  private addExport(obj: Expr, holder: Val, key: string, v: Val, frame: Frame): boolean {
    if (obj.k !== 'var' || frame.fn.module !== true || frame.fn.lang === 'php') return false;
    const { props } = holder;
    // in a change `const SKLEP = {}` also stands for a value that nobody knows
    const [src, ...more] = holder.src ?? [];
    if (!props || more.length > 0 || holder.elem || props.has(key)) return false;
    if (src && (!isUnknown(src) || src.only)) return false;
    let own = this.exported.get(obj.sym);
    if (own?.props !== props || (src && own.removed !== src.removed)) {
      // the first one of this run: from here on the map belongs to this file alone
      own = { props: new Map(props), removed: new Set(src?.removed) };
      this.exported.set(obj.sym, own);
    }
    own.props.set(key, v);
    own.removed.add(key);
    // a new value for the same map: what was computed from the old one is not kept
    const next: Val = {
      ...holder,
      props: own.props,
      ...(src && { src: [{ ...src, removed: own.removed }] }),
    };
    frame.mutated.add(obj.sym);
    frame.env.set(obj.sym, next);
    const before = this.globals.get(obj.sym);
    this.globals.set(obj.sym, next);
    if (this.setNow && !this.setNow.has(obj.sym)) this.setNow.set(obj.sym, before);
    return true;
  }

  /** `this.kept` and `this.kept.byId`: a container that a field of an object holds. */
  private isInField(e: Expr, frame: Frame): boolean {
    if (e.k !== 'prop') return false;
    const holder = this.eval(e.obj, frame);
    return Boolean(holder.inst?.length || holder.cls?.length) || this.isInField(e.obj, frame);
  }

  private bind(p: Pattern, v: Val, frame: Frame, kind: StepKind = 'alias'): void {
    switch (p.k) {
      case 'bind':
        this.know(p.name, v.names);
        this.setVar(p.sym, named(withStep(v, step(kind, p.pos, frame, p.name)), p.name), frame);
        return;
      case 'target':
        this.assignTo(p.e, v, frame);
        return;
      case 'default':
        this.bind(p.pattern, merge(v, this.eval(p.value, frame)), frame, kind);
        return;
      case 'arr':
        p.items.forEach((item, i) => {
          if (!item) return;
          const own = v.props?.get(String(i));
          const closed = v.props !== undefined && !v.elem && !v.src && !v.t;
          const value = own ? withSteps(own, v.steps) : closed ? EMPTY : this.element(v);
          this.bind(item, value, frame, 'destructuring');
        });
        if (p.rest) this.bind(p.rest, v, frame, 'destructuring');
        return;
      case 'obj': {
        let rest = v;
        for (const prop of p.props) {
          if (prop.key === null) {
            if (hasData(v)) this.gap('dynamic_property', prop.pos);
            continue;
          }
          const value = this.readProp(v, prop.key, prop.pos, lang(frame), frame);
          this.bind(prop.pattern, value, frame, 'destructuring');
          rest = this.removeProp(rest, prop.key);
        }
        if (p.rest) this.bind(p.rest, rest, frame, 'destructuring');
      }
    }
  }

  // ---------------------------------------------------------------- statements

  /** Returns false when the end of the list is never reached. */
  private exec(body: readonly Stmt[], frame: Frame): boolean {
    for (const s of body) if (!this.stmt(s, frame)) return false;
    return true;
  }

  private stmt(s: Stmt, frame: Frame): boolean {
    this.options.tick();
    switch (s.k) {
      case 'let':
        this.bind(s.pattern, s.value ? this.eval(s.value, frame) : EMPTY, frame);
        return true;
      case 'expr': {
        let bare = s.e;
        while (bare.k === 'await') bare = bare.e;
        this.bare.add(posKey(bare.pos));
        this.eval(s.e, frame);
        return !(
          s.e.k === 'call' &&
          s.e.callee.k === 'global' &&
          (s.e.callee.name === 'exit' || s.e.callee.name === 'die')
        );
      }
      case 'ret':
        if (s.e) frame.rets.push(withStep(this.eval(s.e, frame), step('return', s.pos, frame)));
        return false;
      case 'del':
        this.remove(s.target, frame);
        return true;
      case 'gap':
        this.gap(s.reason, s.pos);
        return true;
      case 'block':
        return this.exec(s.body, frame);
      case 'jump':
        return false;
      case 'if': {
        this.tested(this.eval(s.test, frame), s.test.pos);
        // a constant settles it: the other branch never runs
        const settled = s.isCase === true ? undefined : this.consts.truth(s.test);
        if (settled !== undefined) return this.exec(settled ? s.then : s.else, frame);
        const before = frame.env;
        frame.env = new Map(before);
        const a = this.exec(s.then, frame);
        const thenEnv = frame.env;
        frame.env = new Map(before);
        const b = this.exec(s.else, frame);
        if (a) frame.env = b ? joinEnv(thenEnv, frame.env) : thenEnv;
        return a || b;
      }
      case 'loop': {
        // `while (false)`: the body never runs
        const [test] = s.head;
        if (test && !s.each && s.once !== true && this.consts.truth(test) === false) {
          this.tested(this.eval(test, frame), test.pos);
          return true;
        }
        const before = new Map(frame.env);
        for (let i = 0; i < 2; i++) {
          for (const h of s.head) this.tested(this.eval(h, frame), h.pos);
          if (s.each) {
            const value = this.element(this.eval(s.each.of, frame));
            if (s.each.key) this.bind(s.each.key, EMPTY, frame);
            this.bind(s.each.value, value, frame, 'element');
          }
          this.exec(s.body, frame);
          frame.env = joinEnv(before, frame.env);
        }
        return true;
      }
      case 'try': {
        const before = new Map(frame.env);
        const a = this.exec(s.body, frame);
        const done = frame.env;
        let b = false;
        if (s.handler) {
          frame.env = joinEnv(before, done);
          if (s.catchParam) this.bind(s.catchParam, EMPTY, frame);
          b = this.exec(s.handler, frame);
          if (a) frame.env = b ? joinEnv(done, frame.env) : done;
        }
        const c = this.exec(s.fin, frame);
        return (a || b) && c;
      }
    }
  }

  private remove(target: Expr, frame: Frame): void {
    if (target.k === 'var') {
      this.setVar(target.sym, EMPTY, frame);
      return;
    }
    if (target.k !== 'prop') return;
    const holder = this.eval(target.obj, frame);
    const key = target.name ?? (target.key ? this.eval(target.key, frame).str : undefined);
    if (key === undefined) {
      if (hasData(holder)) this.gap('dynamic_property', target.pos);
      return;
    }
    if (holder.inst?.length) return;
    if (target.obj.k === 'var') frame.mutated.add(target.obj.sym);
    this.assignTo(target.obj, this.removeProp(holder, key), frame);
  }

  // ---------------------------------------------------------------- expressions

  eval(e: Expr, frame: Frame): Val {
    this.options.tick();
    switch (e.k) {
      case 'lit': {
        const v = compact({
          str: e.str,
          names: e.host !== undefined ? [{ k: 'endpoint', host: e.host, open: e.open }] : undefined,
          mask: e.mask,
          regex: e.regex,
          nullish: e.nullish,
        });
        const open = this.options.askIn && isOpen(v) && e.ambient !== true ? TEXT : v;
        const text = e.says === undefined ? open : { ...open, says: e.says };
        return OWN_PATH.test(e.start ?? '') ? { ...text, isPath: true } : text;
      }
      case 'tmpl':
        return this.template(e, frame);
      case 'var': {
        const v = this.getVar(e.sym, frame);
        if (isOpen(v) || isForeign(v)) return merge(v, this.unknown(e.name, e.pos, frame));
        // `const telefon = dane['x']`: the name of the variable says which field it probably is
        const t =
          this.options.askIn?.has(frame.fn.file) === true &&
          isUnsaid(v) &&
          !this.isRecord(v, e.name)
            ? this.askedBy(e.name.replace(/^\$/, ''), e.pos)
            : undefined;
        return t ? merge(v, { t: [t] }) : v;
      }
      case 'global':
        return this.global(e.name, e.pos, frame);
      case 'import':
        return { lib: [{ pkg: e.module, path: e.path }] };
      case 'this':
        return outerSelf(frame) ?? (e.cls !== undefined ? { inst: [e.cls] } : EMPTY);
      case 'class':
        return { cls: [e.cls] };
      case 'super': {
        const bases = this.program.classes.get(e.cls)?.bases ?? [];
        return bases.length > 0 ? { cls: bases } : EMPTY;
      }
      case 'let_expr': {
        const v = this.eval(e.value, frame);
        this.bind(e.pattern, v, frame);
        return v;
      }
      case 'prop':
        return this.property(e, frame);
      case 'call': {
        const v = this.queried(e, this.call(e, frame), frame.fn.lang === 'py');
        if (!this.options.askIn || !isOpen(v)) return v;
        // `LIST.join(', ')` of written texts is a written text
        const isOwn = e.callee.k === 'prop' && isKnown(this.eval(e.callee.obj, frame));
        return isOwn || isBuiltIn(e.callee) ? TEXT : v;
      }
      case 'new': {
        const args = this.args(e.args, frame);
        const callee = e.cls !== undefined ? { cls: [e.cls] } : this.eval(e.callee, frame);
        if (callee.cls?.length)
          return mergeAll(callee.cls.map((c) => this.instantiate(c, args, e.args, e.pos, frame)));
        const made = construct(this, callee, e, args, frame);
        if (!this.options.askIn || !(isOpen(made) || isForeign(made))) return made;
        // a date says nothing about a person, whatever it was made of
        const isDate = e.callee.k === 'global' && e.callee.name === 'Date';
        return isDate || args.every((x) => isKnown(x)) ? { ...made, isText: true } : made;
      }
      case 'obj': {
        // the map is ours until a spread or a key that nobody knows makes another value of it
        let mine: Map<string, Val> | undefined = new Map<string, Val>();
        let out: Val = { props: mine };
        for (const p of e.props) {
          const value = this.eval(p.value, frame);
          if (p.spread === true) {
            out = this.overlay(out, value, p.pos, frame);
            mine = undefined;
            continue;
          }
          const key = p.key ?? (p.keyExpr ? this.eval(p.keyExpr, frame).str : undefined);
          if (key !== undefined) this.know(key, value.names);
          const v = withStep(value, step('property', p.pos, frame, key));
          if (key !== undefined && mine !== undefined && out.props === mine && !out.src?.length) {
            mine.set(key, v);
            continue;
          }
          out =
            key !== undefined
              ? this.setProp(out, key, v)
              : compact({ ...out, elem: merge(out.elem, v) });
          mine = undefined;
        }
        return out;
      }
      case 'arr': {
        const props = new Map<string, Val>();
        let elem: Val | undefined;
        e.items.forEach((item, i) => {
          const v = this.eval(item.e, frame);
          if (item.spread === true) elem = merge(elem, this.element(v));
          else if (i < 64)
            props.set(
              item.name ?? String(i),
              withStep(v, { ...step('element', item.pos, frame), isPut: true }),
            );
          else elem = merge(elem, v);
        });
        return compact({ props, elem });
      }
      case 'fn':
        this.closures.set(e.fn, frame);
        return { fns: [{ fn: e.fn, env: frame }] };
      case 'alt': {
        for (const x of e.evaluated ?? []) this.tested(this.eval(x, frame), x.pos);
        const live = this.liveOptions(e);
        const options = live.map((o, i) => {
          const v = this.eval(o, frame);
          // `a ?? b`, `a || b`: a decides which one it is
          if (!e.evaluated && i < live.length - 1) this.tested(v, o.pos);
          return v;
        });
        const chosen = mergeAll(options);
        // one of two written texts is a written text
        return this.options.askIn && isOpen(chosen) && options.every((v) => isKnown(v))
          ? TEXT
          : chosen;
      }
      case 'bool':
        for (const x of e.parts) this.tested(this.eval(x, frame), x.pos, true);
        return this.options.askIn ? TEXT : EMPTY;
      case 'arith': {
        const v = this.mixed(
          this.scalar(mergeAll(e.parts.map((x) => this.eval(x, frame))), e.pos),
          e.parts.map((x) => ({ e: x, pos: x.pos, v: this.eval(x, frame) })),
          '',
        );
        return this.options.askIn && isOpen(v) ? TEXT : v;
      }
      case 'assign': {
        let v = this.eval(e.value, frame);
        if (e.op !== '=') {
          const old = this.eval(e.target, frame);
          v =
            e.op === '+=' || e.op === '.='
              ? compact({
                  ...this.scalar(
                    merge(old, withStep(v, step('concat', e.value.pos, frame))),
                    e.pos,
                  ),
                  names: (e.address && this.addressNames(e.address, [old, v], true)) ?? old.names,
                })
              : merge(old, v);
        }
        if (e.target.k === 'var')
          v = withStep(v, step('alias', e.target.pos, frame, e.target.name));
        this.assignTo(e.target, v, frame, e.op === '=' ? e.value.pos : undefined);
        return v;
      }
      case 'seq': {
        let v: Val = EMPTY;
        for (const x of e.exprs) v = this.eval(x, frame);
        return v;
      }
      case 'await':
        return this.eval(e.e, frame);
      case 'yield': {
        const v = this.eval(e.e, frame);
        if (!isEmpty(v)) frame.rets.push(e.all === true ? v : { elem: v });
        return EMPTY;
      }
      case 'ns': {
        const all = this.shared(`exports:${e.file}`) ?? EMPTY;
        if (e.name === undefined) return all;
        // `import x from './commonjs'` is the whole of `module.exports`
        if (e.name === 'default' && all.props?.has('default') !== true) return all;
        return this.readProp(all, e.name, e.pos, 'js');
      }
      case 'typed': {
        const v = this.eval(e.e, frame);
        if (isEmpty(v) && v.nullish !== true && v.str === undefined)
          return this.fromHint(e.hint, e.pos);
        const { hint } = e;
        // the answer of a query is a value nobody knows, and its text has said which table it reads
        if (hint.k === 'shape' && hint.queried && v.src?.every(isUnknown) === true && !v.t?.length)
          return this.fromHint(hint, e.pos);
        // `(await request.json()) as LeadInput`: now the fields are known
        if (hint.k === 'shape' && v.src?.some((s) => s.kind === 'formdata') === true)
          return { ...v, src: v.src.map((s) => ({ ...s, fields: hint.fields })) };
        return v;
      }
      case 'unknown': {
        this.gap(e.reason, e.pos);
        return this.opaque(mergeAll(e.parts.map((x) => this.eval(x, frame))), e.pos, frame);
      }
    }
  }

  /** `A && f()`, `A ? f() : g()`, `A || f()`: what can run when a constant settles A. */
  private liveOptions(e: Extract<Expr, { k: 'alt' }>): readonly Expr[] {
    const [test] = e.evaluated ?? [];
    const [a, b] = e.options;
    if (e.isMatch === true || e.options.length > 2) return e.options;
    if (test) {
      const settled = this.consts.truth(test);
      if (settled === undefined) return e.options;
      if (e.options.length === 1) return settled ? e.options : [];
      return settled ? (a ? [a] : []) : b ? [b] : [];
    }
    return a && b && this.consts.truth(a) === true ? [a] : e.options;
  }

  private template(e: Extract<Expr, { k: 'tmpl' }>, frame: Frame): Val {
    const kind = e.concat ? 'concat' : 'template';
    let isText = this.options.askIn !== undefined;
    const unknown: SrcObj[] = [];
    const t: Taint[] = [];
    let mask = e.mask === true;
    let names: TargetName[] | undefined =
      e.host !== undefined ? [{ k: 'endpoint', host: e.host, open: e.open }] : undefined;
    const values: Val[] = [];
    e.parts.forEach((p, i) => {
      const at = e.partPos[i] ?? p.pos;
      const v = this.eval(p, frame);
      values.push(v);
      // an unknown piece makes the whole text unknown
      const open = v.src?.filter(isUnknown) ?? [];
      if (isOpen(v) || open.length > 0) isText = false;
      // a piece of a text is no object; a text that somebody writes stays one
      if (this.options.askIn) {
        const isJson = p.k === 'call';
        unknown.push(
          ...open.map((s) => ({
            ...s,
            open:
              s.open === 'free' || s.asks || (isJson && s.open === 'object')
                ? s.open
                : ('piece' as const),
          })),
        );
        if (isForeign(v)) {
          isText = false;
          for (const one of this.unknownAt(at, 'piece').src ?? []) unknown.push(one);
        }
      }
      if (p.k === 'lit' && v.mask === true) mask = true;
      // only the beginning of an address says where it leads
      // … or the value that the address of a command begins with: `curl -d … ${PARTNER_URL}/v1`
      if (i === 0 || i === e.address?.[0]) names ??= v.names;
      for (const one of this.scalar(withStep(this.scalar(v, at), step(kind, at, frame)), at).t ??
        [])
        t.push(one);
      this.putInto(e.into?.[i], i, e.parts, values, at, frame);
    });
    // `user[0] + '***@' + host`: the pieces of one value around the mask are its masked form
    const masked = new Map(
      t.flatMap((x) => {
        const how = mask ? x.tf.find((y) => y.kind === 'mask') : undefined;
        return how ? [[fieldKey(x), how] as const] : [];
      }),
    );
    const whole = t.map((x) => {
      const how = masked.get(fieldKey(x));
      return how && !x.tf.includes(how) && !x.tf.some((y) => y.kind === 'mask')
        ? retaint(x, { tf: [...x.tf, how] })
        : x;
    });
    const count = new Map<string, number>();
    for (const x of whole) count.set(fieldKey(x), (count.get(fieldKey(x)) ?? 0) + 1);
    const marked = whole.map((x) =>
      (count.get(fieldKey(x)) ?? 0) > 1 ? { ...x, isTwice: true } : x,
    );
    if (e.address) {
      const [first] = e.address;
      // `'https://api' + x`: the written beginning alone is no host
      const rest = typeof first === 'string' ? names?.filter((n) => n.k !== 'endpoint') : names;
      names = this.addressNames(e.address, values, e.concat) ?? rest;
    }
    return compact({
      t: merge({}, { t: marked }).t,
      names,
      isText: (isText && marked.length === 0) || undefined,
      isPath: values[0]?.isPath,
      src: unknown,
    });
  }

  /** The host that the pieces of an address make, with the names of the value that it begins with. */
  addressNames(
    address: readonly (string | number)[],
    values: readonly Val[],
    isSum: boolean,
  ): TargetName[] | undefined {
    const [first, second] = address;
    const texts = address.map((p) => (typeof p === 'number' ? values[p]?.str : p));
    if (typeof first !== 'number') {
      const found = hostOf(texts, isSum);
      const isValue = typeof second === 'number' && /^(?:https?|wss?):\/\/$/i.test(first ?? '');
      const own = isValue ? values[second]?.names : undefined;
      return found && [{ k: 'endpoint', ...found }, ...(own ?? [])];
    }
    // `const BASE = 'https://api'; BASE + '.partner.example/v1'`
    const names = values[first]?.names;
    if (!names?.some((n) => n.k === 'endpoint' && n.open !== undefined)) return undefined;
    return names.map((n): TargetName =>
      n.k === 'endpoint' && n.open !== undefined
        ? {
            k: 'endpoint',
            ...(hostOf([`https://${n.open}`, ...texts.slice(1)], true) ?? { host: '' }),
          }
        : n,
    );
  }

  /** The piece `i` of a text stands in an address: `into` is its host, or the number of the piece with it. */
  putInto(
    into: string | number | undefined,
    i: number,
    parts: readonly (Expr | undefined)[],
    values: readonly Val[],
    at: Pos,
    frame: Frame,
  ): void {
    const v = values[i] ?? EMPTY;
    const what =
      typeof into === 'number'
        ? this.namedAddress(parts[into], values[into] ?? EMPTY, into !== i)
        : into !== undefined
          ? this.addressSink(into)
          : undefined;
    // the address itself is asked about only when it has got a value inside
    if (what && (into !== i || v.t?.length))
      this.sink(what, [{ v: this.scalar(v, at), pos: at }], at, frame);
  }

  private property(e: Extract<Expr, { k: 'prop' }>, frame: Frame): Val {
    const obj = this.eval(e.obj, frame);
    const name = e.name ?? (e.key ? this.eval(e.key, frame).str : undefined);
    // `firstName[0]`: one character of a text
    if (
      e.index === true &&
      /^\d$/.test(name ?? '') &&
      obj.t?.length &&
      !obj.props &&
      !obj.elem &&
      !obj.src
    )
      return this.transform(obj, 'mask', 'index', e.pos);
    // `const a = new URL(X_URL); a.searchParams.set('e', email); a.href`: the address as a text
    if (name === 'href' && obj.names?.length && !obj.src?.length)
      return compact({ ...this.scalar(obj, e.pos), names: obj.names });
    if (name !== undefined) {
      // what an unknown call gives back: `api.get(id).phone`
      const isResult = isOpen(obj) && (e.obj.k === 'call' || e.obj.k === 'await');
      if (isResult || (this.options.askIn && isForeign(obj))) {
        const asked = this.readProp(this.foreign(e.pos, frame), name, e.pos, lang(frame));
        if (isResult || asked.t?.length)
          return merge(this.readProp(obj, name, e.pos, lang(frame), frame), asked);
      }
      return this.readProp(obj, name, e.pos, lang(frame), frame);
    }
    if (obj.src?.some((s) => s.list !== true) === true) {
      this.gap('dynamic_property', e.pos);
      return EMPTY;
    }
    // `seller[field]`: one of the known fields, nobody knows which
    if ([...(obj.props?.keys() ?? [])].some((k) => !/^\d+$/.test(k)) && hasData(obj)) {
      this.gap('dynamic_property', e.pos);
      return mapTaints(this.element(obj), (t) => retaint(t, { review: true }));
    }
    return withStep(oneOfMany(this.element(obj)), {
      ...step('element', e.pos, frame),
      isPicked: true,
    });
  }

  private overlay(base: Val, over: Val, pos: Pos, frame: Frame): Val {
    const out = this.setProps(
      this.replacedBy(base, over),
      [...(over.props ?? [])].map(([k, v]) => [
        k,
        withStep(withSteps(v, over.steps), step('spread', pos, frame, k)),
      ]),
    );
    const loose = merge(
      over.elem,
      over.t ? withStep({ t: over.t }, step('spread', pos, frame)) : undefined,
    );
    return compact({
      ...out,
      src: over.src
        ? [...(out.src ?? []), ...over.src.map((s) => ({ ...s, spread: pos }))]
        : out.src,
      elem: isEmpty(loose) ? out.elem : merge(out.elem, loose),
      inst: over.inst ? [...(out.inst ?? []), ...over.inst] : out.inst,
    });
  }

  private global(name: string, pos: Pos, frame: Frame): Val {
    if (frame.fn.lang !== 'php')
      return {
        lib: [{ pkg: 'js', path: [name] }],
        ...(!JS_GLOBALS.has(name) && !(name in globalThis) && this.unknown(name, pos, frame)),
      };
    if (name === '$_POST' || name === '$_GET' || name === '$_REQUEST' || name === '$_COOKIE')
      return {
        src: [{ kind: 'formdata', entity: 'request', origin: 'request', basis: 'known_api', pos }],
      };
    if (name === '$_ENV') return { lib: [{ pkg: 'js', path: ['process', 'env'] }] };
    const stored = this.shared(`php:${name}`);
    if (stored) return named(stored, name);
    const known: Val = {
      lib: [{ pkg: 'php', path: [name] }],
      ...(name.startsWith('$') && !PHP_GLOBALS.has(name) && this.unknown(name, pos, frame)),
    };
    return named(known, name);
  }

  /** An object deep inside another one was not opened. What it holds is not followed, so it is named. */
  private closed(cls: string, pos: Pos): void {
    if (this.gaps.has(`many_objects|${pos.file}|${pos.start}`)) return;
    if (this.holdsData({ inst: [cls] })) this.gap('many_objects', pos, [{ inst: [cls] }]);
  }

  /** The value as one text: everything it holds, records with all their personal fields. */
  /** `whole`: the text holds all of an object, as JSON does. Otherwise an unknown value is a piece of it. */
  scalar(v: Val, at: Pos, whole = false): Val {
    const asks = this.options.askIn?.has(at.file) === true;
    const asked: Taint[] = [];
    const open = new Set<Openness>();
    const fields: SrcObj[] = [];
    const flat = flatten(v, {
      // a row that nobody can read stays a row in the text made of it: where it goes decides
      expand: (s, where) => {
        if (this.isUnknownRow(s) && this.namesOf(s).length === 0) fields.push(s);
        return this.expand(s, where);
      },
      at,
      fieldsOf: this.fieldsOf,
      onClosed: (c) => this.closed(c, at),
      // the field that somebody writes into is known by its name in a helper of another file too
      onOpen: this.options.askIn
        ? (x, within) => {
            const t = asks ? this.askedBy(lastKey(within), at) : undefined;
            const told = t ? undefined : x.src?.filter((s) => s.asks && isTold(s.open));
            if (t) asked.push(t);
            else if (told?.length) for (const one of told) fields.push(one);
            else if (asks) open.add(this.openness(x, within));
          }
        : undefined,
    });
    const made = flat.names ? compact({ t: flat.t }) : flat;
    if (!asks && fields.length === 0) return made;
    if (asked.length === 0 && open.size === 0 && fields.length === 0)
      return isOpen(made) ? TEXT : made;
    const kind = whole && open.has('object') ? 'object' : open.has('free') ? 'free' : 'piece';
    return merge(
      made,
      compact({
        t: asked,
        src:
          open.size + fields.length > 0
            ? [...fields, ...(open.size > 0 ? (this.unknownAt(at, kind).src ?? []) : [])]
            : undefined,
      }),
    );
  }

  /** `{ telefon: x }`, and nobody knows what x is: the key says which field it probably is. */
  private isRecord(v: Val, name: string): boolean {
    return (
      this.options.entityOf(name) !== undefined ||
      v.src?.some((s) => this.options.entityOf(s.entity) !== undefined) === true
    );
  }

  /** What an unknown value can be where it stands: see {@link Openness}. */
  private openness(x: Val, within: readonly string[]): Openness {
    const key = lastKey(within);
    const byKey =
      key === undefined
        ? undefined
        : this.options.entityOf(key) !== undefined
          ? 'object'
          : opennessOf(key);
    const own: (Openness | undefined)[] = isOpen(x)
      ? ['piece']
      : x.src?.length
        ? x.src.map((s) => s.open)
        : (x.lib ?? []).map((l) => {
            const name = l.path[l.path.length - 1] ?? '';
            return name === '()' ? undefined : (opennessOf(name) ?? 'piece');
          });
    if (own.includes('object')) return 'object';
    if (own.includes('free')) return 'free';
    if (!own.includes(undefined)) return 'piece';
    return key === undefined ? 'object' : (byKey ?? 'piece');
  }

  private askedBy(key: string | undefined, pos: Pos): Taint | undefined {
    const judged = key === undefined ? undefined : this.personal(undefined, key);
    if (key === undefined || !judged) return undefined;
    return this.taint(judged, UNNAMED, key, 'parameter', pos, { review: true });
  }

  /** The question about the field that the value was read from. */
  private toldBy(s: SrcObj): Taint {
    const { entity, field } = s.asks ?? { entity: s.entity, field: '*' };
    const judged = { category: 'unknown', basis: 'name_rule', unassessed: 'field' } as const;
    return this.taint(judged, entity, field, 'parameter', s.pos, { given: s.given });
  }

  private unknownAt(pos: Pos, open?: Openness): Val {
    return {
      src: [
        {
          kind: 'nested',
          entity: UNNAMED,
          origin: 'parameter',
          basis: 'name_rule',
          review: true,
          open,
          pos,
        },
      ],
    };
  }

  transform(v: Val, kind: TransformKind, via: string, pos: Pos): Val {
    return mapTaints(this.scalar(v, pos), (t) =>
      retaint(t, {
        steps: [...t.steps, { kind: 'transform', pos, name: via }],
        tf: t.tf.some((x) => x.kind === kind) ? t.tf : [...t.tf, { kind, via, pos }],
      }),
    );
  }

  private opaque(v: Val, pos: Pos, frame: Frame, name?: string): Val {
    return mapTaints(this.scalar(v, pos), (t) => ({
      ...t,
      steps: [...t.steps, step('call', pos, frame, name)],
      limits: t.limits.includes('opaque_call') ? t.limits : [...t.limits, 'opaque_call'],
    }));
  }

  /**
   * A text or a number made of several inputs (`sprintf('%s %s', number, phone)`): each field keeps the
   * place of the input it came in by. A step named `text` is an input of a fixed pattern and can be
   * replaced by a text; any other function may need a number or a list there, so nothing is cut.
   */
  private mixed(result: Val, from: readonly Input[], name: string): Val {
    if (TESTS.test(shortName(name))) for (const x of from) this.tested(x.v, x.pos, true);
    if (!result.t?.length || result.props || result.elem || result.src) return result;
    const others = from.filter((x) => !isConstant(x.e));
    const isText =
      /^(?:s?printf|format|__|_e|_x|esc_html__)$/.test(shortName(name)) &&
      from.length > 1 &&
      from.find((x) => x.v.lib === undefined)?.e.k === 'lit';
    if (others.length < 2 && !isText) return result;
    const keys = others.map((x) => new Set((this.scalar(x.v, x.pos).t ?? []).map(fieldKey)));
    return mapTaints(result, (t) => {
      const i = keys.findIndex((k) => k.has(fieldKey(t)));
      const at = others[i];
      const name = isText ? 'text' : undefined;
      return at ? { ...t, steps: [...t.steps, { kind: 'mix', pos: at.pos, name }] } : t;
    });
  }

  private args(args: readonly Arg[], frame: Frame): Val[] {
    return args.map((a) => this.eval(a.e, frame));
  }

  // ---------------------------------------------------------------- sinks

  private recipientOf(names: readonly TargetName[], written: readonly string[]): PathRecipient {
    const first = this.firstRecipient(names, written);
    const { targets } = this.options;
    const isEnv = names.some((n) => n.k === 'env');
    const own = [...names.flatMap((n) => (n.k === 'endpoint' ? [] : [n.name])), ...written];
    // what stood behind a name that the configuration gives, or behind a variable, was judged with it
    const judged = own.filter(
      (n) => isEnv || targets.has(n) || targets.has(n.split('.').pop() ?? n),
    );
    const hosts = hostsIn(names).filter((h) => !isOwnHost(h));
    if (hosts.length < 2) return first;
    const told = new Set([first.name, first.host, ...(first.hosts ?? [])]);
    const others = new Map<string, PathRecipient>();
    for (const host of hosts) {
      if (judged.some((name) => this.wasBehind(name, host))) continue;
      const known = targets.get(host) ?? knownEndpoint(host);
      const name = known?.name ?? host;
      if (told.has(host) || told.has(name)) continue;
      others.set(name, {
        name,
        kind: known?.kind ?? 'external_service',
        basis: targets.has(host) ? 'configuration' : known ? 'known_endpoint' : 'written_address',
      });
    }
    return others.size > 0 ? { ...first, others: [...others.values()] } : first;
  }

  private firstRecipient(names: readonly TargetName[], written: readonly string[]): PathRecipient {
    const { targets } = this.options;
    const own = [...names.flatMap((n) => (n.k === 'endpoint' ? [] : [n.name])), ...written];
    const hosts = writtenHosts(names);
    for (const name of own) this.know(name, names);
    // `process.env.CRM_URL ?? 'https://…'`: a new default leads there until the server says otherwise
    const defaults =
      hosts.length > 0
        ? []
        : hostsIn(names).filter(
            (h) => !isOwnHost(h) && !targets.has(h) && !own.some((name) => this.wasBehind(name, h)),
          );
    let declared: { by: string; name: string } | undefined;
    for (const name of own) {
      const t = targets.get(name) ?? targets.get(name.split('.').pop() ?? name);
      if (!t) continue;
      if (defaults.length === 0 && hosts.every((h) => this.wasBehind(name, h)))
        return { name: t.name, kind: t.kind, basis: 'configuration' };
      declared ??= { by: name, name: t.name };
    }
    // with several addresses the one that nobody has named is asked about
    const { by } = declared ?? {};
    const left =
      by === undefined || defaults.length > 0
        ? defaults
        : hosts.filter((h) => !targets.has(h) && !this.wasBehind(by, h));
    for (const n of names) {
      if (left.length > 0 && !(n.k === 'endpoint' && left.includes(n.host))) continue;
      const t = n.k === 'endpoint' ? targets.get(n.host) : undefined;
      if (t) return { name: t.name, kind: t.kind, basis: 'configuration' };
      const known = n.k === 'endpoint' ? knownEndpoint(n.host) : undefined;
      if (known)
        return {
          name: known.name,
          kind: known.kind,
          basis: 'known_endpoint',
          ...(declared && { constant: declared.by, declared: declared.name }),
        };
    }
    const constant =
      declared?.by ??
      own.find((n) => /^[\p{L}_$][\p{L}\p{N}_$.]*$/u.test(n) && ADDRESS_NAME.test(n));
    const outside = [...new Set(hosts.filter((h) => !isOwnHost(h)))];
    const host =
      left[0] ?? (hosts.length === 1 ? hosts[0] : outside.length === 1 ? outside[0] : undefined);
    // every address behind the name is written in the code and lies inside: a service of the firm itself
    const isInside = declared === undefined && hosts.length > 0 && outside.length === 0;
    return constant !== undefined
      ? {
          name: constant,
          ...(host && { host }),
          ...(host === undefined && outside.length > 1 && { hosts: outside }),
          ...(declared && { declared: declared.name }),
          kind: isInside ? 'own_service' : 'unnamed',
          basis: 'constant_name',
        }
      : (this.writtenHost(names) ?? { name: 'nieustalony', kind: 'unknown', basis: 'none' });
  }

  /** Remembers what a name holds, also when nothing is sent there yet. */
  private know(name: string, names: readonly TargetName[] | undefined): void {
    for (const host of hostsIn(names ?? [])) this.hosts.add(nameWithHost(name, host));
  }

  private wasBehind(name: string, host: string): boolean {
    return this.options.hostsBefore?.has(nameWithHost(name, host)) ?? true;
  }

  /** `fetch('https://api.crm.example/contacts')`: nobody has said who that is, but the code has the address. */
  private writtenHost(names: readonly TargetName[]): PathRecipient | undefined {
    const host = names
      .flatMap((n) => (n.k === 'endpoint' && n.host !== '' ? [n.host] : []))
      .sort((x, y) => Number(isOwnHost(x)) - Number(isOwnHost(y)))[0];
    if (host === undefined) return undefined;
    // an address inside (loopback, a private range, a name of one word) is a machine of the firm itself:
    // data still move there, but to no other recipient
    const kind = isOwnHost(host) ? 'own_service' : 'external_service';
    return { name: host, kind, basis: 'written_address' };
  }

  /** The address of another company, written in a page or a text. */
  private addressSink(host: string): SinkTarget {
    const { targets } = this.options;
    const known = targets.get(host) ?? knownEndpoint(host);
    const recipient: PathRecipient = known
      ? {
          name: known.name,
          kind: known.kind,
          basis: targets.has(host) ? 'configuration' : 'known_endpoint',
        }
      : { name: host, kind: 'external_service', basis: 'written_address' };
    return { kind: 'http', api: ADDRESS, recipient };
  }

  /** `url(${LICZNIK_URL}?e=…)`: the settings hold the address, and the code has a name for it. */
  /**
   * An address of somebody else with data in it, for a place that opens it. When the host is written in the
   * code, a value beside it is seen in the text itself: here only what was put in by `searchParams.set`.
   */
  addressWithData(e: Expr | undefined, v: Val, at: Pos): Val | undefined {
    if (!hasData(v)) return undefined;
    if (v.names?.some((n) => n.k === 'endpoint') !== true)
      return v.t?.length && this.namedAddress(e, v) ? v : undefined;
    const t = this.scalar(v, at).t?.filter(
      ({ steps }) => !steps.some((s) => /^(?:concat|template|mix)$/.test(s.kind)),
    );
    return t?.length ? { t, names: v.names } : undefined;
  }

  /** `byName`: the code has no value for it, only a name, `$this->url`. */
  namedAddress(e: Expr | undefined, v: Val, byName = false): SinkTarget | undefined {
    const written = byName && e ? dotted(e) : undefined;
    const names: readonly TargetName[] = v.names?.length
      ? v.names
      : written !== undefined && NAMES_ADDRESS.test(written.split('.').pop() ?? '')
        ? [{ k: 'const', name: written }]
        : [];
    // an address written in the code is seen in the text itself
    if (names.length === 0 || writtenHosts(names).length > 0) return undefined;
    const isKnown = names.some((n) => n.k !== 'endpoint' && this.options.targets.has(n.name));
    const isOwn =
      this.isOwnPath(e, v) || names.some((n) => n.k !== 'endpoint' && OWN_ADDRESS.test(n.name));
    return isOwn && !isKnown ? undefined : this.httpSink(ADDRESS, names, []);
  }

  httpSink(api: string, names: readonly TargetName[], written: readonly string[]): SinkTarget {
    const recipient = this.recipientOf(names, written);
    const kind =
      recipient.kind === 'ai_service'
        ? 'ai'
        : recipient.kind === 'analytics'
          ? 'analytics'
          : 'http';
    return { kind, api, recipient };
  }

  /** Report every personal field that arrives in `payload`. `handle`: a curl handle, named later. */
  sink(
    what: SinkTarget,
    payload: readonly { v: Val; pos: Pos }[],
    pos: Pos,
    frame: Frame,
    handle?: string,
  ): void {
    const { host, name } = what.recipient;
    if (
      this.options.hostsBefore &&
      what.api !== ADDRESS &&
      host !== undefined &&
      !this.wasBehind(name, host)
    )
      this.moved.set(`${pos.file}|${pos.start}`, { api: what.api, host, name, pos });
    for (const { v, pos: arg } of payload) {
      const done = new Set<string>();
      const isOutside =
        /^(?:ai|analytics|http)$/.test(what.kind) && what.recipient.kind !== 'own_service';
      const asks = this.options.askIn?.has(arg.file) === true;
      const state = { isNamed: false, isWritten: false, isForm: false };
      const open = new Set<Openness>();
      const emit = (taint: Taint, within: readonly string[]): void => {
        if (taint.onlyOut === true && !['http', 'ai', 'analytics'].includes(what.kind)) return;
        state.isNamed = true;
        const found = asQuestion(taint);
        const { field, tf, review } = found;
        // two ways into one call, `${o.phone} ${dane.tel}`, are two places for a fix
        const put = found.steps.find(isContainer)?.pos;
        const way = put ? `${put.file}:${put.start}` : '';
        const key = [field.entity, field.field, tf.map((x) => x.kind).join(), review === true, way];
        if (done.has(key.join('|'))) return;
        done.add(key.join('|'));
        const raw: RawFinding = {
          taint: found,
          sink: { ...what, fn: frame.fn.name, pos },
          arg,
          within,
          entry: this.entry,
        };
        const isLive = !this.startsApart();
        if (handle !== undefined) {
          const id = `${handle}|${pos.file}|${pos.start}|${taintKey(found)}`;
          this.deferred.set(id, { raw, handle });
          if (isLive) this.live.add(id);
        } else {
          const id = `${pos.file}|${pos.start}|${what.kind}|${what.api}|${what.recipient.name}|${way}|${taintKey(found)}`;
          const old = this.findings.get(id);
          if (old === undefined || old.taint.steps.length > found.steps.length)
            this.findings.set(id, raw);
          if (isLive) this.live.add(id);
        }
      };
      this.goesOutside = isOutside;
      try {
        collect(v, {
          emit,
          expand: this.expand,
          at: arg,
          fieldsOf: this.fieldsOf,
          onClosed: (c) => this.closed(c, pos),
          onOpen: this.options.askIn
            ? (x, within) => {
                const t = asks ? this.askedBy(lastKey(within), arg) : undefined;
                const told =
                  t || !isOutside ? undefined : x.src?.filter((s) => s.asks && isTold(s.open));
                if (t) emit(t, within);
                else if (told?.length) for (const s of told) emit(this.toldBy(s), within);
                else if (asks) {
                  const said = this.openness(x, within);
                  const from = said === 'free' && x.src?.length ? x.src.map((s) => s.written) : [];
                  // a field of a form, and no value without an origin: it counts apart
                  if (from.length > 0 && from.every((w) => w === 'form')) state.isForm = true;
                  else open.add(said);
                  if (from.length > 0 && !from.includes(undefined)) state.isWritten = true;
                }
              }
            : undefined,
        });
      } finally {
        this.goesOutside = false;
      }
      // something goes there, and nobody knows what: is it perhaps data of a person?
      if (!state.isNamed && (open.size > 0 || state.isForm)) {
        // what a person wrote into a form says of whom it pleases, also in a log of the shop; in a table
        // of its own it is where it belongs
        const speaks =
          open.has('object') ||
          (open.has('free') && what.kind !== 'log') ||
          (state.isForm && !/^(?:log|storage)$/.test(what.kind));
        const isText = state.isWritten && what.kind === 'log';
        this.gap(speaks ? 'unknown_value' : isText ? 'free_text' : 'unknown_piece', arg);
      }
    }
  }

  log(api: string, args: readonly Arg[], vals: readonly Val[], pos: Pos, frame: Frame): Val {
    const recipient: PathRecipient = { name: api, kind: 'application_log', basis: 'api' };
    this.sink({ kind: 'log', api, recipient }, payload(args, vals), pos, frame);
    return EMPTY;
  }

  // ---------------------------------------------------------------- calls

  /**
   * `pool.query('SELECT imie, telefon FROM klienci')`: the text of the query says what the answer holds,
   * so the answer is rows of that table and no value that nobody knows. A query that could not be read is
   * said as such, also where a function of the project stands between the text and the database.
   */
  private queried(e: CallExpr, given: Val, byIndex = false): Val {
    const { sql } = e;
    if (sql === undefined) return given;
    // the code already said what comes back, or the call is no query at all
    if (given.t?.length || given.fns?.length || given.cls?.length) return given;
    if (given.src?.some((s) => !isUnknown(s)) === true) return given;
    if (sql === 'unread') {
      this.gap('raw_query', e.pos);
      return given.src?.length ? given : this.unreadRows(e.pos);
    }
    const tables = sql.tables.map((t) => ({
      alias: t.alias,
      rec: this.record(
        this.options.entityOf(t.name, 'sql') ?? t.name.split('.').pop() ?? t.name,
        'sql',
        e.pos,
        true,
      ),
    }));
    // a column that two of the tables have, or that stands under an alias nobody declared: no table is said
    const [open] = this.unreadRows(e.pos).src ?? [];
    const unsaid = open ? [open] : [];
    const of = (alias: string | undefined, column?: string): SrcObj[] => {
      const all = tables.map((t) => t.rec);
      if (alias !== undefined) {
        const named = tables.filter((t) => t.alias === alias).map((t) => t.rec);
        return named.length > 0 ? named : unsaid;
      }
      if (column === undefined || all.length === 1) return all;
      const having = all.filter((s) => this.namesOf(s).includes(column));
      return having.length === 1 ? having : unsaid;
    };
    const props = new Map<string, Val>();
    for (const c of sql.columns)
      props.set(
        c.as,
        mergeAll(
          c.from.flatMap((f) =>
            of(f.table, f.column).map((s) =>
              this.readSrc({ ...s, list: undefined }, f.column, e.pos),
            ),
          ),
        ),
      );
    // a row of Python is a tuple: without a star the place of a column is its number
    if (byIndex && sql.stars.length === 0)
      [...props.values()].forEach((v, i) => {
        if (!props.has(String(i))) props.set(String(i), v);
      });
    const src = sql.stars.flatMap((alias) => of(alias));
    const row: Val = {
      ...(props.size > 0 && { props }),
      ...(src.length > 0 && { src }),
    };
    // Python: the cursor is a list of rows and nothing else, `fetchone()` reads the one kept beside it
    if (byIndex) {
      const one: Val = { ...row, src: row.src?.map((s) => ({ ...s, list: undefined })) };
      return { elem: compact(one), props: new Map([['recordset', compact(one)]]) };
    }
    // pg gives `{ rows }`, mysql2 `[rows, fields]`, others the rows themselves: each of them reads rows
    const rows: Val = { ...row, elem: row };
    return {
      ...rows,
      elem: rows,
      props: new Map([...props, ['rows', rows], ['recordset', rows]]),
    };
  }

  /**
   * The answer of a query that nobody could read. A field read from it by a name that speaks (`pesel`) is a
   * question; the whole of it is a value that no code gives.
   */
  unreadRows(pos: Pos): Val {
    return {
      src: [
        {
          kind: 'nested',
          open: 'object',
          entity: QUERY_RESULT,
          unnamed: true,
          queried: true,
          // sent whole to a recipient outside, it is a question about that recipient
          asks: { entity: QUERY_RESULT, field: ALL },
          origin: 'parameter',
          basis: 'name_rule',
          review: true,
          pos,
        },
      ],
    };
  }

  /** A raw query: its rows when the text was read (see `queried`), otherwise an answer nobody knows. */
  rawQuery(e: CallExpr): Val {
    if (typeof e.sql === 'object') return EMPTY;
    this.gap('raw_query', e.pos);
    return this.unreadRows(e.pos);
  }

  private call(e: CallExpr, frame: Frame): Val {
    const { callee } = e;
    if (callee.k === 'prop') return this.methodCall(e, callee, frame);
    const args = this.args(e.args, frame);
    if (callee.k === 'super') {
      const ctor = this.bases(callee.cls)
        .slice(1)
        .find((c) => c.ctor !== undefined)?.ctor;
      if (ctor !== undefined)
        this.invoke({ fn: ctor }, args, e.args, outerSelf(frame) ?? EMPTY, e.pos, frame);
      return EMPTY;
    }
    const fn = this.eval(callee, frame);
    const name = dotted(callee);
    if (name !== undefined && this.options.loggers.has(name))
      return this.log(name, e.args, args, e.pos, frame);
    if (fn.fns?.length)
      return mergeAll(fn.fns.map((f) => this.invoke(f, args, e.args, EMPTY, e.pos, frame)));
    if (name !== undefined && this.options.httpClient === name && !isKnownClient(fn))
      return this.request(name, e, args, frame);
    if (callee.k === 'global' && frame.fn.lang === 'php') {
      const own = this.program.phpFunctions.get(shortName(callee.name));
      if (own !== undefined) return this.invoke({ fn: own }, args, e.args, EMPTY, e.pos, frame);
      return this.mixed(
        callPhp(this, callee.name, e, args, frame),
        inputs(e.args, args),
        callee.name,
      );
    }
    if (!fn.lib?.length && (hasData(fn) || callee.k !== 'var') && frame.fn.lang === 'php') {
      if (args.some((a) => hasData(a))) this.gap('dynamic_call', e.pos, args);
      return EMPTY;
    }
    return this.mixed(callGlobal(this, fn, e, args, frame), inputs(e.args, args), name ?? '');
  }

  private request(api: string, e: CallExpr, args: readonly Val[], frame: Frame): Val {
    const target = this.httpSink(api, args[0]?.names ?? [], writtenNames(e.args[0]?.e));
    this.sink(target, payload(e.args, args), e.pos, frame);
    return EMPTY;
  }

  private methodCall(e: CallExpr, callee: Extract<Expr, { k: 'prop' }>, frame: Frame): Val {
    const receiver = this.eval(callee.obj, frame);
    const args = this.args(e.args, frame);
    const method = callee.name ?? (callee.key ? this.eval(callee.key, frame).str : undefined);
    if (method === undefined) {
      this.gap('dynamic_call', e.pos, args);
      return EMPTY;
    }
    const { loggers, httpClient } = this.options;
    const written = dotted(callee.obj);
    const last = written?.split('.').pop();
    if (
      (method === 'child' || method === 'withContext') &&
      last !== undefined &&
      !receiver.lib?.length &&
      !receiver.inst?.length &&
      (loggers.has(written ?? last) || loggers.has(last) || LOGGER_NAME.test(last))
    ) {
      // what is bound to the child is written with each of its entries
      this.log(last, e.args, args, e.pos, frame);
      return { lib: [{ pkg: LOGGER_OBJECT, path: [last] }] };
    }
    const isLogger = receiver.lib?.some((l) => LOGGER_LIBS.has(l.pkg)) === true;
    if (
      last !== undefined &&
      !isLogger &&
      LOG_LEVELS.has(method) &&
      (loggers.has(written ?? last) || loggers.has(last))
    )
      return this.log(last, e.args, args, e.pos, frame);
    if (httpClient !== undefined && written === httpClient && !isKnownClient(receiver))
      return this.request(httpClient, e, args, frame);

    const own = this.methods(receiver, method);
    if (own.length > 0)
      return mergeAll(own.map((m) => this.invoke(m, args, e.args, m.self ?? EMPTY, e.pos, frame)));
    const orm = this.modelCall(receiver, method, e, args, frame);
    if (orm) return orm;
    const value =
      receiver.props?.get(method) ??
      (receiver.inst?.length || receiver.cls?.length
        ? this.readProp(receiver, method, callee.pos, lang(frame))
        : undefined);
    if (value?.fns?.length)
      return mergeAll(value.fns.map((f) => this.invoke(f, args, e.args, receiver, e.pos, frame)));
    if (
      last !== undefined &&
      LOG_LEVELS.has(method) &&
      LOGGER_NAME.test(last) &&
      !isLogger &&
      !receiver.inst?.length &&
      !receiver.lib?.some((l) => l.path.length > 1 || l.pkg === 'php')
    )
      return this.log(last, e.args, args, e.pos, frame);
    return this.mixed(
      callLib(this, receiver, method, e, args, frame),
      [{ e: callee.obj, pos: callee.obj.pos, v: receiver }, ...inputs(e.args, args)],
      method,
    );
  }

  /** `Order.findByPk(…)`, `Order.create(…)` on a class of the project that is an ORM model. */
  private modelCall(
    receiver: Val,
    method: string,
    e: CallExpr,
    args: readonly Val[],
    frame: Frame,
  ): Val | undefined {
    for (const id of [...(receiver.cls ?? []), ...(receiver.inst ?? [])])
      for (const base of this.bases(id).flatMap((c) => c.libBases)) {
        const op = ormStatic(base, method);
        if (op === undefined) continue;
        const cls = this.program.classes.get(id);
        const entity = cls?.entity ?? cls?.name ?? id;
        return this.orm(base.split(':')[0] ?? base, op, entity, e, args, frame);
      }
    return undefined;
  }

  /** A read or a write of an ORM. A write gives the record back. */
  orm(
    orm: string,
    op: 'read' | 'list' | 'write',
    entity: string,
    e: CallExpr,
    args: readonly Val[],
    frame: Frame,
  ): Val {
    if (op === 'write') {
      const name = this.options.entityOf(entity) ?? entity;
      const data: { v: Val; pos: Pos }[] = [];
      args.forEach((a, i) => {
        const pos = e.args[i]?.pos ?? e.pos;
        if (orm === 'prisma')
          for (const part of ['data', 'create', 'update']) {
            const v = a.props?.get(part);
            if (v) data.push({ v: withSteps(v, a.steps), pos });
          }
        else if (i === 0 || orm !== 'sequelize') data.push({ v: withoutWhere(a), pos });
      });
      const recipient: PathRecipient = { name, kind: 'own_storage', basis: 'api' };
      this.sink({ kind: 'storage', api: orm, recipient }, data, e.pos, frame);
    }
    let src = this.record(entity, orm, e.pos, op === 'list');
    const chosen = args
      .map((a) => a.props?.get('select') ?? a.props?.get('attributes'))
      .find((v) => v?.props !== undefined && v.elem === undefined);
    if (chosen?.props) {
      const names = [...chosen.props].flatMap(([k, v]) =>
        /^\d+$/.test(k) ? (v.str !== undefined ? [v.str] : []) : [k],
      );
      if (names.length > 0) src = { ...src, only: new Set(names) };
    }
    const omitted = args.find((a) => a.props?.has('omit') === true)?.props?.get('omit')?.props;
    if (omitted) src = { ...src, removed: new Set(omitted.keys()) };
    return { src: [src] };
  }

  /** An object of a class of the project, made by a framework with these values. */
  make(id: string, args: readonly Val[], exprs: readonly Arg[], pos: Pos, frame: Frame): Val {
    return this.instantiate(id, args, exprs, pos, frame);
  }

  private instantiate(
    id: string,
    args: readonly Val[],
    exprs: readonly Arg[],
    pos: Pos,
    frame: Frame,
  ): Val {
    const cls = this.program.classes.get(id);
    // plain data has no code that could reach it through `this`: each object is followed on its own
    if (
      cls?.methods.size === 0 &&
      cls.getters === undefined &&
      cls.setters === undefined &&
      cls.ctor === undefined &&
      cls.bases.length + cls.libBases.length === 0
    )
      return {
        props: new Map(
          cls.fields
            .filter((f) => !f.isStatic)
            .map((f) => [f.name, f.value ? this.eval(f.value, frame) : EMPTY] as const),
        ),
      };
    const self: Val = { inst: [id] };
    const ctor = this.bases(id).find((c) => c.ctor !== undefined)?.ctor;
    if (ctor !== undefined) this.invoke({ fn: ctor }, args, exprs, self, pos, frame);
    return self;
  }

  /** Enter a function of the project with these values. */
  invoke(
    ref: FnRef,
    args: readonly Val[],
    exprs: readonly Arg[],
    self: Val,
    pos: Pos,
    caller: Frame | undefined,
  ): Val {
    const fn = this.program.fns.get(ref.fn);
    if (!fn) return EMPTY;
    this.options.tick();
    const placed = fn.lang === 'py' ? this.byName(fn, args, exprs) : undefined;
    if (placed) ({ args, exprs } = placed);
    if (caller && caller.fn.id !== fn.id) this.invoked.add(fn.id);
    if (caller) {
      const sites = this.callers.get(fn.id) ?? new Map<string, CallSite>();
      sites.set(`${pos.file}|${pos.start}`, { pos, args });
      this.callers.set(fn.id, sites);
    }
    const depth = (caller?.depth ?? 0) + 1;
    // the top level of a file is run anew in each pass; a stored function belongs to the last run
    const made = ref.env as Frame | undefined;
    const env = made?.fn.module === true ? (this.modules.get(made.fn.file) ?? made) : made;
    const me = fn.arrow === true ? EMPTY : (ref.self ?? self);
    const bound = fn.params.map((p, i): Val => {
      if (placed && (p.rest === true || p.named === true)) return args[i] ?? EMPTY;
      if (p.rest === true) return compact({ elem: mergeAll(args.slice(i)) });
      if (p.named === true) return EMPTY;
      const a = args[i];
      if (a !== undefined && !(p.hint && isEmpty(a) && a.str === undefined && a.nullish !== true))
        return a;
      return p.hint && (caller !== undefined || exprs.length > 0) ? this.hinted(p) : (a ?? EMPTY);
    });
    const key = `${fn.id}|${bound.map((b) => signature(b)).join('#')}|${signature(me)}`;
    const isClosure = env !== undefined && env.fn.module !== true;
    const known = isClosure ? undefined : this.memo.get(key);
    if (known && (known.cut === undefined || depth >= known.cut) && this.fresh(known)) {
      this.alsoRead(known.reads);
      this.giveBack(fn, known.out, exprs, caller);
      return this.returned(this.givenTo(known, fn, args, exprs), pos, caller, fn);
    }
    if (this.active.has(key)) return EMPTY;
    if (depth > MAX_DEPTH) {
      this.cuts++;
      if (bound.some((b) => hasData(b)) || caught(env) || this.holdsData(me))
        this.gap('depth_limit', pos, bound);
      return EMPTY;
    }
    const contexts = (this.contexts.get(fn.id) ?? 0) + 1;
    this.contexts.set(fn.id, contexts);
    if (contexts > MAX_CONTEXTS) {
      if (bound.some((b) => hasData(b)) || caught(env) || this.holdsData(me))
        this.gap('depth_limit', pos, bound);
      return EMPTY;
    }
    this.active.add(key);
    const module = this.modules.get(fn.file);
    const frame = newFrame(fn, env ?? module, me, depth);
    const outer = this.reads;
    const reads = new Set<string>();
    this.reads = reads;
    const at = this.version;
    const cuts = this.cuts;
    try {
      fn.params.forEach((p, i) => {
        // a callback is called by code that is not here: the place is the parameter, not an argument
        const at = exprs[i]?.pos ?? p.pattern.pos;
        const kind = exprs[i] ? 'argument' : 'callback';
        const name = p.pattern.k === 'bind' ? p.pattern.name : undefined;
        let v = withStep(bound[i] ?? EMPTY, {
          ...step(kind, at, caller ?? frame, name),
          to: fn.id,
          param: i,
        });
        // whoever calls from outside the project may leave the argument out
        if (p.default && (caller === undefined || (isEmpty(v) && v.str === undefined)))
          v = merge(v, this.eval(p.default, frame));
        // the variable is the parameter itself, not another step
        if (p.pattern.k === 'bind') frame.env.set(p.pattern.sym, named(v, p.pattern.name));
        else this.bind(p.pattern, v, frame);
      });
      this.exec(fn.body, frame);
    } finally {
      this.active.delete(key);
      this.reads = outer;
      this.alsoRead(reads);
    }
    const out = fn.params.map((p) =>
      p.pattern.k === 'bind' &&
      frame.mutated.has(p.pattern.sym) &&
      (fn.lang !== 'php' || p.byRef === true)
        ? frame.env.get(p.pattern.sym)
        : undefined,
    );
    const ret = mergeAll(frame.rets);
    const result: Known = {
      from: new Map(),
      fn: fn.id,
      ret: fn.returns && isEmpty(ret) ? this.fromHint(fn.returns, fn.pos) : ret,
      out: out.some((o) => o !== undefined) ? out : undefined,
      at,
      reads: reads.size > MAX_READS ? new Set([ALL]) : reads,
      pass: this.pass,
      cut: this.cuts > cuts ? depth : undefined,
      closures: bound.some((b) => holdsClosure(b)),
    };
    if (!isClosure) this.memo.set(key, result);
    this.giveBack(fn, result.out, exprs, caller);
    return this.returned(result.ret, pos, caller, fn);
  }

  /**
   * Python: arguments given by name, `*list` and `**dict`, each at the place of its parameter. Nothing when
   * the call has none of them.
   */
  private byName(
    fn: Fn,
    args: readonly Val[],
    exprs: readonly Arg[],
  ): { args: Val[]; exprs: Arg[] } | undefined {
    if (!exprs.some((x) => x.name !== undefined || x.spread === true)) return undefined;
    const params = fn.params;
    const nameOf = (p: Param): string => (p.pattern.k === 'bind' ? p.pattern.name : '');
    const isOpen = (p: Param | undefined): boolean => p?.rest === true || p?.named === true;
    const index = new Map(params.flatMap((p, i) => (isOpen(p) ? [] : [[nameOf(p), i] as const])));
    const restAt = params.findIndex((p) => p.rest === true);
    const namedAt = params.findIndex((p) => p.named === true);
    const limit = restAt >= 0 ? restAt : namedAt >= 0 ? namedAt : params.length;
    const outArgs: Val[] = [];
    const outExprs: Arg[] = [];
    let next = 0;
    let rest: Val | undefined;
    let extra: Val | undefined;
    const put = (i: number, v: Val, x: Arg | undefined): void => {
      if (outArgs[i] !== undefined) return;
      outArgs[i] = v;
      if (x) outExprs[i] = x;
    };
    exprs.forEach((x, n) => {
      const v = args[n] ?? EMPTY;
      if (x.name === '**') {
        for (const [key, value] of v.props ?? []) {
          const at = index.get(key);
          if (at !== undefined) put(at, withSteps(value, v.steps), undefined);
        }
        // a record given whole: each parameter takes the field of its name
        if (v.src?.length || v.elem)
          for (const [key, at] of index) {
            if (outArgs[at] !== undefined || v.props?.has(key) === true) continue;
            const read = this.readProp(v, key, x.pos, 'js');
            if (!isEmpty(read)) put(at, read, undefined);
          }
        extra = extra ? this.override(extra, v) : v;
      } else if (x.name !== undefined) {
        const at = index.get(x.name);
        if (at !== undefined) put(at, v, x);
        else extra = this.setProp(extra ?? { props: new Map() }, x.name, v);
      } else if (x.spread === true) {
        const each = this.element(v);
        for (; next < limit; next++) put(next, v.props?.get(String(next)) ?? each, undefined);
        rest = merge(rest, each);
      } else if (next < limit) put(next++, v, x);
      else rest = merge(rest, v);
    });
    if (restAt >= 0) outArgs[restAt] = compact({ elem: rest });
    if (namedAt >= 0) outArgs[namedAt] = extra ?? EMPTY;
    for (let i = 0; i < params.length; i++) outArgs[i] ??= EMPTY;
    return { args: outArgs, exprs: outExprs };
  }

  /** An object of the project keeps data in its fields. */
  private holdsData(self: Val): boolean {
    return (self.inst ?? []).some((c) => this.fieldsOf(c).some((v) => hasData(v)));
  }

  /** A kept result shows the way through the call it was made for; this is another call. */
  private givenTo(known: Known, fn: Fn, args: readonly Val[], exprs: readonly Arg[]): Val {
    if (exprs.length === 0 || !hasData(known.ret)) return known.ret;
    const key = exprs.map((x) => `${x.pos.file}:${x.pos.start}`).join('|');
    const old = known.from.get(key);
    if (old) return old;
    const made = calledFrom(known.ret, {
      fn: fn.id,
      places: fn.params.map((_, i) => exprs[i]?.pos),
      args,
      wayOf: (param, t) =>
        this.scalar(args[param] ?? EMPTY, fn.pos).t?.find((x) => fieldKey(x) === fieldKey(t))
          ?.steps,
    });
    known.from.set(key, made);
    return made;
  }

  private returned(v: Val, pos: Pos, caller: Frame | undefined, fn: Fn): Val {
    return caller ? withStep(v, step('return', pos, caller, fn.name)) : v;
  }

  /** The caller sees what the function did to an object it got. */
  private giveBack(
    fn: Fn,
    out: (Val | undefined)[] | undefined,
    exprs: readonly Arg[],
    caller: Frame | undefined,
  ): void {
    if (!out || !caller) return;
    out.forEach((v, i) => {
      const target = exprs[i]?.e;
      if (!v || target?.k !== 'var') return;
      this.assignTo(target, v, caller);
      caller.mutated.add(target.sym);
    });
  }

  /** Call a function value (a callback) with these values. */
  callback(v: Val | undefined, args: readonly Val[], pos: Pos, frame: Frame): Val {
    if (!v?.fns?.length) return EMPTY;
    return mergeAll(v.fns.map((f) => this.invoke(f, args, [], f.self ?? EMPTY, pos, frame)));
  }

  /** A call of something the engine knows nothing about. */
  /** In a changed file: a function nobody knows is called for its effect, with a field of a person. */
  private askAbout(name: string | undefined, v: Val, pos: Pos, frame: Frame): void {
    if (this.options.askIn?.has(pos.file) !== true || name === undefined) return;
    const last = name.split('.').pop() ?? name;
    if (!this.bare.has(posKey(pos)) || INSIDE.test(last) || this.said.has(posKey(pos))) return;
    const what = this.exitSink(name, []);
    this.sink(
      what,
      [{ v: mapTaints({ t: v.t }, (t) => retaint(t, { review: true })), pos }],
      pos,
      frame,
    );
  }

  unknownCall(
    name: string | undefined,
    pos: Pos,
    receiver: Val,
    args: readonly Val[],
    frame: Frame,
  ): Val {
    // an event handler or the like: its own sinks count, what it gets is not known
    for (const a of args) if (a.fns?.length) this.callback(a, [], pos, frame);
    // `asyncHandler(async (req, res) => …)` gives the same function back
    const fns = args.flatMap((a) => a.fns ?? []);
    if (fns.length > 0 && !args.some((a) => hasData(a))) return { fns };
    if (name !== undefined && QUESTION_NAME.test(name)) return EMPTY;
    const data = mergeAll([{ ...receiver, lib: undefined, fns: undefined }, ...args]);
    if (name !== undefined) {
      const kind = HASH_NAME.test(name)
        ? 'hash'
        : ENCRYPT_NAME.test(name)
          ? 'encrypt'
          : MASK_NAME.test(name)
            ? 'mask'
            : undefined;
      if (kind !== undefined) return this.transform(data, kind, name, pos);
    }
    const flat = this.scalar(data, pos);
    if (!flat.t?.length) return EMPTY;
    this.gap('unknown_call', pos);
    this.escape(flat, pos);
    this.askAbout(name, flat, pos, frame);
    if (name !== undefined && ACTION_NAME.test(name)) return EMPTY;
    // what comes out of a whole record is a question, unless the function only writes it out
    if (data.src?.length && !(name !== undefined && SERIALISE_NAME.test(name)))
      return { src: data.src.map((s) => ({ ...s, review: true, vague: true })) };
    return this.opaque(flat, pos, frame, name);
  }

  addHandleNames(handle: string, names: readonly TargetName[]): void {
    const old = this.handles.get(handle) ?? [];
    const seen = new Set(old.map(nameKey));
    this.handles.set(handle, [...old, ...names.filter((n) => !seen.has(nameKey(n)))]);
  }
}

const posKey = (p: Pos): string => `${p.file}:${p.start}`;

/** `(ws: WebSocket)`, `HttpClientInterface $http`: the type says what it is. */
function typedClient(type: string): Lib | undefined {
  if (own(SOCKETS, type) !== undefined) return { pkg: 'js', path: [type, 'new'] };
  if (/^\\?(?:GuzzleHttp\\)?ClientInterface$|^\\?GuzzleHttp\\Client$/.test(type))
    return { pkg: 'php', path: ['GuzzleHttp\\Client', 'new'] };
  if (/(?:^|\\)HttpClientInterface$/.test(type)) return { pkg: 'php', path: ['HttpClient', 'new'] };
  if (/(?:^|\\)SoapClient$/.test(type)) return { pkg: 'php', path: ['SoapClient', 'new'] };
  return undefined;
}

/** A client handed over as a parameter without a type, under the name of its SDK. */
const SDK_NAMES: Readonly<Record<string, string | undefined>> = {
  posthog: 'posthog-node',
  mixpanel: 'mixpanel',
  openai: 'openai',
  anthropic: '@anthropic-ai/sdk',
  prisma: '@prisma/client',
};
const SERIALISE_NAME =
  /stringify|serializ|serialis|inspect|format|dump|encode|toJson|toText|print/i;

/** A hint that says what the caller should give, as opposed to what a framework gives. */
const isGiven = (hint: ParamHint): boolean => hint.k === 'entity' || hint.k === 'shape';

function markGiven(v: Val, fn: string): Val {
  const props = v.props && new Map([...v.props].map(([k, x]) => [k, markGiven(x, fn)] as const));
  return compact({
    ...v,
    props,
    elem: v.elem && markGiven(v.elem, fn),
    src: v.src?.map((s) => ({ ...s, given: fn })),
    t: v.t?.map((t) => retaint(t, { given: fn })),
  });
}

function holdsClosure(v: Val, depth = 0): boolean {
  if (
    v.fns?.some((f) => {
      const env = f.env as Frame | undefined;
      return (env !== undefined && env.fn.module !== true) || f.self !== undefined;
    })
  )
    return true;
  if (depth > 3) return false;
  for (const p of v.props?.values() ?? []) if (holdsClosure(p, depth + 1)) return true;
  return v.elem !== undefined && holdsClosure(v.elem, depth + 1);
}

/**
 * Followed through a function nobody knows, through more than one object, or over a way so long that its
 * middle is not kept: it may be this value and it may be another one. That is a question for a person
 * and no finding.
 */
function asQuestion(t: Taint): Taint {
  // an object kept in another one: the value lies in the inner one and is read through both
  const kept = new Set(
    t.steps.flatMap((s) => (s.kind === 'field' ? [`${s.pos.file}|${s.pos.start}`] : [])),
  );
  const why = [
    ...((t.objects ?? 0) > 1 || kept.size > 1 ? ['many_objects'] : []),
    ...(t.steps.some((s) => s.isCut === true) ? ['long_way'] : []),
  ];
  if (why.length === 0 && !t.limits.includes('opaque_call')) return t;
  return retaint(t, { limits: [...new Set([...t.limits, ...why])], review: true });
}

/** Functions whose answer depends on whether a value is there, how long it is or how many there are. */
const TESTS =
  /^(?:filter|some|every|find\w*|includes|indexof|lastindexof|startswith|endswith|match|test|search|localecompare|boolean|isnan|count|sizeof|empty|isset|strlen|mb_strlen|is_\w+|in_array|array_filter|array_unique|array_search|filter_var|preg_match|strpos|stripos|str_contains|str_starts_with|str_ends_with|strcmp)$/;

/** What goes to a company of the list. */
export const serviceSink = ({ name, kind }: Service): SinkTarget => ({
  kind: kind === 'analytics' ? 'analytics' : 'http',
  api: name,
  recipient: { name, kind, basis: 'sdk' },
});

const ADDRESS = 'address';
/** Nothing in the code has a name for the object that the field is in. */
export const UNNAMED = '';
/** Types that only hold others. */
const GENERIC = new Set(
  [
    'Record Map WeakMap Set Array ReadonlyArray Iterable Object Partial Required Readonly Pick Omit',
    'Promise Awaited NonNullable object array mixed stdClass iterable',
  ]
    .join(' ')
    .split(' '),
);
/** Names of a browser and of module loaders: no value of the program. */
const JS_GLOBALS = new Set(
  [
    'window document navigator location history screen localStorage sessionStorage XMLHttpRequest',
    'Image alert confirm prompt $ jQuery angular require module exports define self top parent',
    '__dirname __filename dataLayer gtag ga fbq chrome browser Vue React arguments $el $emit $props',
  ]
    .join(' ')
    .split(' '),
);
const PHP_GLOBALS = new Set(
  [
    '$wpdb $post $wp_query $wp $product $woocommerce $argv $argc $_SERVER $_FILES $_SESSION $GLOBALS',
    '$this $errors $loop $slot $attributes $app',
  ]
    .join(' ')
    .split(' '),
);
/** `Date.now()`, `crypto.randomUUID()`, `count($x)`, `'a'.padEnd(3)`: counted or made, and given by nobody. */
function isBuiltIn(callee: Expr): boolean {
  let root = callee;
  while (root.k === 'prop' || root.k === 'call' || root.k === 'new')
    root = root.k === 'prop' ? root.obj : root.callee;
  if (root.k === 'lit' || root.k === 'tmpl') return true;
  if (root.k === 'import') return BUILT_IN_MODULE.test(root.module);
  return root.k === 'global' && (root.name in globalThis || PHP_CLEAN.has(root.name.toLowerCase()));
}

/** More than a piece: a text that somebody writes, or a whole object. */
const isTold = (x: Openness | undefined): boolean => x === 'free' || x === 'object';
/** Only its name is known: a parameter, or a variable that no code here gives a value. */
const isUnknown = (s: SrcObj): boolean =>
  s.kind === 'nested' && (s.origin === 'parameter' || s.written !== undefined);
/** The holder of `message` is an error, and what stands in it wrote a program. */
const ERROR_LIKE = /(?:^e|^ex|err|error|exception|fault|blad|wyjatek)$/i;

interface Input {
  e: Expr;
  pos: Pos;
  v: Val;
}

const inputs = (args: readonly Arg[], vals: readonly Val[]): Input[] =>
  args.map((a, i) => ({ e: a.e, pos: a.pos, v: vals[i] ?? EMPTY }));

/** Written in the code, or a library itself: nothing is lost with it. */
const isConstant = (e: Expr): boolean =>
  e.k === 'lit' || e.k === 'fn' || e.k === 'import' || e.k === 'global' || e.k === 'class';

const fieldKey = (t: Taint): string => `${t.field.entity}\u0000${t.field.field}`;

/** Data in the variables of the functions around a closure. */
function caught(env: Frame | undefined): boolean {
  for (let f = env; f && f.fn.module !== true; f = f.parent)
    for (const v of f.env.values()) if (hasData(v)) return true;
  return false;
}

function newFrame(fn: Fn, parent: Frame | undefined, self: Val, depth: number): Frame {
  return { fn, env: new Map(), parent, self, rets: [], depth, mutated: new Set() };
}

export const lang = (frame: Frame): 'js' | 'php' => (frame.fn.lang === 'php' ? 'php' : 'js');

export const shortName = (name: string): string => (name.split('\\').pop() ?? name).toLowerCase();

export function step(kind: StepKind, pos: Pos, frame: Frame, name?: string): Step {
  return name === undefined
    ? { kind, pos, fn: frame.fn.name }
    : { kind, pos, name, fn: frame.fn.name };
}

/** A constant gives its name to the address it holds. */
export function named(v: Val, name: string): Val {
  if (!v.names?.length && !/^[A-Z][A-Z0-9_]*$/.test(name)) return v;
  if (v.names?.some((n) => n.k === 'const' && n.name === name) === true) return v;
  return { ...v, names: [...(v.names ?? []), { k: 'const', name }] };
}

/** `process.env`, and `$_ENV` in PHP. */
const isServerEnv = (l: Lib): boolean =>
  l.pkg === 'js' && l.path[0] === 'process' && l.path[1] === 'env' && l.path.length === 2;

/** What the web server says of one request and of itself (RFC 3875, and the manual of PHP on `$_SERVER`). */
const OF_REQUEST =
  /^(?:HTTP|REQUEST|REMOTE|SERVER|SCRIPT|PHP|CONTENT|REDIRECT|PATH|ORIG|GATEWAY|AUTH|SSL|FCGI)_|^(?:HTTPS|QUERY_STRING|DOCUMENT_ROOT|DOCUMENT_URI|PATH|argv|argc|UNIQUE_ID)$/;
/**
 * `$_SERVER['CRM_URL']`: PHP puts the variables of the server there as well, and Symfony and Laravel read
 * their settings from it.
 */
const isServerVars = (l: Lib): boolean =>
  l.pkg === 'php' && l.path.length === 1 && l.path[0] === '$_SERVER';
const isServerVar = (l: Lib, key: string): boolean => isServerVars(l) && !OF_REQUEST.test(key);
/**
 * The keys of `$_SERVER` that say who the visitor is, under the name that a request object of a framework
 * gives the same thing (`$request->ip()`). The headers are the ones that proxies and Cloudflare set.
 */
const VISITOR_VARS: Readonly<Record<string, string | undefined>> = {
  REMOTE_ADDR: 'ip',
  HTTP_X_FORWARDED_FOR: 'ip',
  HTTP_X_REAL_IP: 'ip',
  HTTP_CLIENT_IP: 'ip',
  HTTP_CF_CONNECTING_IP: 'ip',
  HTTP_USER_AGENT: 'userAgent',
};

/** `KURIER_URL`, `URLS.courier`, `this.logger`: a chain of names as written. */
export function dotted(e: Expr): string | undefined {
  if (e.k === 'var' || e.k === 'global') return e.name.replace(/^\$/, '');
  if (e.k === 'ns' || e.k === 'import') return e.local;
  if (e.k === 'this') return 'this';
  if (e.k === 'await') return dotted(e.e);
  if (e.k === 'tmpl' && e.parts[0] && e.host === undefined) return dotted(e.parts[0]);
  if (e.k === 'prop' && e.name !== null) {
    const left = dotted(e.obj);
    return left === undefined ? e.name : `${left}.${e.name}`;
  }
  return undefined;
}

export function writtenNames(e: Expr | undefined): string[] {
  const name = e ? dotted(e) : undefined;
  return name === undefined ? [] : [name];
}

export function payload(args: readonly Arg[], vals: readonly Val[]): { v: Val; pos: Pos }[] {
  return vals.flatMap((v, i) => {
    const pos = args[i]?.pos;
    return pos ? [{ v, pos }] : [];
  });
}

function outerSelf(frame: Frame): Val | undefined {
  for (let f: Frame | undefined = frame; f; f = f.parent) if (f.self !== EMPTY) return f.self;
  return undefined;
}

const isKnownClient = (v: Val): boolean =>
  v.lib?.some((l) => l.pkg === 'axios' || l.pkg === 'got' || l.path[0] === 'fetch') === true;

/** Conditions of an update are no data that is written. */
function withoutWhere(v: Val): Val {
  if (v.props?.has('where') !== true) return v;
  const props = new Map(v.props);
  props.delete('where');
  return { ...v, props };
}

function without(src: SrcObj[] | undefined, names: readonly string[]): SrcObj[] | undefined {
  return src?.map((s) => ({ ...s, removed: new Set([...(s.removed ?? []), ...names]) }));
}

function joinEnv(a: Map<string, Val>, b: Map<string, Val>): Map<string, Val> {
  if (a === b) return a;
  const out = new Map(a);
  for (const [k, v] of b) {
    const old = out.get(k);
    if (old !== v) out.set(k, old ? merge(old, v) : v);
  }
  return out;
}

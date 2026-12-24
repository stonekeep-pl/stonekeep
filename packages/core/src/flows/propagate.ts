/**
 * Follows mapped fields through one function, in the order the code runs, and reports the ones that
 * reach a sink. The code is only read: branches are joined, loops are repeated until nothing new
 * appears, and a call that cannot be read leaves a limit on the value instead of dropping it.
 *
 * A value is `followed` only when its place is known. A part of a list, an object that may have been
 * changed through another name or inside a call, a key known at run time: each leaves a limit.
 *
 * What is known of an object survives only reading it, a sink and the operations in `known.ts`. Any
 * other call that gets the object, something that holds it or something made from it may have changed
 * it, and so may a closure that writes to it.
 *
 * Not followed: values that go through another function or file (marked when visible).
 */
import type ts from 'typescript';
import {
  Environment,
  type Binding,
  type BoundModel,
  type FileContext,
  type FlowUnit,
  type FlowValue,
  type TraceUnit,
} from './internal.js';
import {
  KNOWN_CLASSES,
  KNOWN_FUNCTIONS,
  KNOWN_METHODS,
  MODULES,
  type Form,
  type Kind,
} from './known.js';
import {
  MASK_NAME,
  constantInitializer,
  dottedName,
  elementKey,
  localFunction,
  memberOf,
  propertyKey,
  sinkOf,
  unwrap,
  walk,
  type Member,
  type SinkCall,
} from './sinks.js';
import {
  FLOW_LIMITS,
  type FlowFinding,
  type FlowLimit,
  type FlowSource,
  type FlowStep,
} from './types.js';

/**
 * A limit, or `call:` and the name of a function that got the object. A finding shows the second one
 * as `changed_in_place` and names the function, so a reader can look it up.
 */
type Mark = FlowLimit | `call:${string}`;

/** A field value on its way to a sink. */
interface Trail {
  readonly source: FlowSource;
  readonly steps: readonly FlowStep[];
  readonly limits: readonly Mark[];
}

/** A `FlowValue` and what this file adds to it. `Environment` stores it as it is. */
interface Value {
  /** The value itself, or values in it whose place is not known. */
  readonly tracked: readonly Trail[];
  readonly model?: BoundModel | undefined;

  /** Properties by name, entries of a list by index, entries of a map by key: places known exactly. */
  readonly members?: ReadonlyMap<string, Value> | undefined;
  /** How the model object itself travelled. Its fields inherit this when they are read. */
  readonly via?: readonly FlowStep[] | undefined;
  readonly viaLimits?: readonly Mark[] | undefined;
  /** Written out in the code (`'***'`, `null`): certainly not a field of a model. */
  readonly clean?: boolean | undefined;
  /** A list or set, or a map-like object such as `FormData`. */
  readonly box?: 'list' | 'keyed' | undefined;
  /** With `box`: the entries whose place is not known, joined. */
  readonly element?: Value | undefined;
  /** The joined entries differ, so one of them alone may not hold the value. */
  readonly mixed?: boolean | undefined;
  /** Keys of a map that are not written out. */
  readonly keys?: Value | undefined;
  /** Number of entries of a list, while every one is in `members`. */
  readonly length?: number | undefined;
  /** `toString` gives the content: `URL`, `URLSearchParams`. */
  readonly prints?: boolean | undefined;
  /**
   * Content that `JSON.stringify` and `String` leave out: of a `Map`, a `Set` or an iterator, of an
   * object for a request such as `FormData`, or of an `Error`.
   */
  readonly sealed?: 'collection' | 'wire' | 'error' | undefined;
  /** What `JSON.parse` gives back for this text. */
  readonly json?: Value | undefined;
  /** Identity of the object. Two variables with a common one may hold the same object. */
  readonly refs?: Refs | undefined;
  /** Lists this object was taken from: a change of it is a change of their content. */
  readonly within?: Refs | undefined;
  /** Of an object without known content: what may have happened to it. */
  readonly doubt?: readonly Mark[] | undefined;
  /** A `Promise` of such an object, inside a list for `Promise.all`. */
  readonly promised?: BoundModel | undefined;
  readonly depth?: number | undefined;
}

type Refs = ReadonlySet<object>;
type State = readonly ReadonlyMap<Binding, FlowValue>[];
type Members = Map<string, Value>;
type Writable<T> = { -readonly [K in keyof T]: T[K] };

interface Scope {
  readonly env: Environment;
  /** Runs at an unknown time after the code around it. */
  readonly deferred: boolean;
  /** Runs right where it is written, like a callback of `forEach`. */
  readonly sync: boolean;
}

interface Jump {
  readonly label: string | undefined;
  readonly loop: boolean;
  readonly breaks: State[];
  readonly continues: State[];
}

interface CalleeSink {
  readonly parameter: number;
  /** Property of the argument that reaches the sink; `undefined` is the argument itself. */
  readonly property: string | undefined;
  readonly limits: readonly FlowLimit[];
  readonly sink: SinkCall;
  readonly call: ts.CallExpression;
}

const EMPTY: Value = { tracked: [] };
const CLEAN: Value = { tracked: [], clean: true };
const NONE: readonly never[] = [];

const MAX_STEPS = 12;
const MAX_DEPTH = 5;
/** Longer lists are read as a mixture. */
const MAX_LENGTH = 64;
const MAX_PASSES = 4;
const MAX_REPEATED_LOOPS = 3;

const words = (text: string): ReadonlySet<string> => new Set(text.split(' '));

const UNMASK_NAME = /unmask|unredact|unhash|deanonymi/i;

/** Names of calls kept for one value. */
const MAX_CALLS = 3;
const MAX_NAME = 60;

/** A part or a changed copy: it can be a mask (`phone.slice(-3)`), nobody can tell from here. */
const CUTS = words('slice substring substr charAt at match matchAll');
/** The result is a position or a yes/no answer, not the value. */
const ANSWERS = words(
  'includes startsWith endsWith indexOf lastIndexOf localeCompare test some every findIndex ' +
    'findLastIndex has forEach charCodeAt codePointAt',
);
const SAME_LIST = words(
  'filter sort slice reverse toSorted toReversed flat splice copyWithin fill',
);
const ONE_OF_LIST = words('find findLast at pop shift');
const ITERATES = words(
  'forEach map flatMap filter find findLast some every sort toSorted findIndex findLastIndex ' +
    'reduce reduceRight',
);
const ADDS = words('push unshift append set add');
/** An object with one of these writes its text itself. */
const OWN_TEXT = words('toJSON toString valueOf toLocaleString __proto__');
/** Properties of an `Error` that a copy or JSON leaves out. */
const HIDDEN = words('message stack cause errors');
/** Parts of a `URL` that hold no path, query or fragment. */
const URL_HOST = words('host hostname port protocol origin');
const KEYED = words('Map URLSearchParams FormData Headers');
const WRAPPERS = words('Date String Number');
/** Global functions that return the argument in another notation. */
const SAME_VALUE = words(
  'String Number parseInt parseFloat encodeURIComponent encodeURI decodeURIComponent btoa ' +
    'Buffer.from util.inspect util.format',
);
const SAME_OBJECT = words('Object.freeze Object.seal');
const NO_VALUES = words('Object.keys Object.getOwnPropertyNames Boolean Array.isArray');
const PROMISES = words('Promise.resolve Promise.all Promise.allSettled Promise.race Promise.any');

function kindOf(v: Value): Kind | 'object' {
  if (isList(v)) return 'list';
  if (v.box === 'keyed') return 'map';
  if (v.prints) return 'url';
  if (isObject(v)) return 'object';
  return v.tracked.length > 0 || v.clean ? 'text' : 'unknown';
}

function formOf(table: Readonly<Record<string, Form>>, name: string | undefined): Form | undefined {
  return name !== undefined && Object.hasOwn(table, name) ? table[name] : undefined;
}

/** The letter for one argument. `undefined`: the form has no place for it. */
function letterOf(form: Form, index: number): string | undefined {
  const letters = form.replaceAll('*', '');
  return letters[index] ?? (form.endsWith('*') ? letters.at(-1) : undefined);
}

function isChange(mark: Mark): boolean {
  return mark === 'changed_in_place' || mark.startsWith('call:');
}

function isObject(v: Value): boolean {
  return v.model !== undefined || v.members !== undefined || v.box !== undefined;
}

function isBlank(v: Value): boolean {
  return !isObject(v) && v.tracked.length === 0;
}

function isList(v: Value): boolean {
  return v.box === 'list' || v.model?.list === true;
}

function meet(a: Refs | undefined, b: Refs | undefined): boolean {
  return a !== undefined && b !== undefined && [...a].some((ref) => b.has(ref));
}

function bothRefs(a: Refs | undefined, b: Refs | undefined): Refs | undefined {
  return a && b ? new Set([...a, ...b]) : (a ?? b);
}

/** The same content as another object: a change of one does not reach the other. */
function asNew(v: Value): Value {
  return isObject(v) ? { ...v, refs: new Set([{}]), within: undefined } : v;
}

/** A new list of the same entries: a change of an entry still reaches the first list. */
function sameEntries(v: Value): Value {
  return { ...asNew(v), within: bothRefs(v.refs, v.within) };
}

/** A list that is read once, entry by entry. */
function iterator(v: Value): Value {
  return { ...v, sealed: 'collection' };
}

/** Identities of everything that can be reached and changed through the value. */
function reachable(v: Value): Set<object> {
  const found = new Set([...(v.refs ?? []), ...(v.within ?? [])]);
  for (const part of [...(v.members?.values() ?? []), v.element, v.keys])
    if (part) for (const ref of reachable(part)) found.add(ref);
  return found;
}

function marksOf(...lists: readonly (readonly Mark[] | undefined)[]): readonly Mark[] {
  const filled = lists.filter((l) => l !== undefined && l.length > 0);
  const all = new Set(filled.flatMap((l) => l ?? []));
  if (filled.length <= 1 && all.size === (filled[0]?.length ?? 0)) return filled[0] ?? [];
  const calls = [...all].filter((mark) => mark.startsWith('call:'));
  return [...FLOW_LIMITS.filter((limit) => all.has(limit)), ...calls.slice(0, MAX_CALLS)];
}

/** The fewer, the surer. Two calls that got the object are one reason. */
function weight(marks: readonly Mark[]): number {
  return marks.filter((mark) => !isChange(mark)).length + (marks.some(isChange) ? 1 : 0);
}

function trail(source: FlowSource, steps: readonly FlowStep[], limits: readonly Mark[]): Trail {
  return { source, steps, limits };
}

function plusStep(steps: readonly FlowStep[], step: FlowStep | undefined): readonly FlowStep[] {
  return step === undefined || steps.length >= MAX_STEPS ? steps : [...steps, step];
}

/**
 * One entry per field and place where it is read. Of two ways to the same result the one that
 * is surest and shortest stays, so the set cannot grow without end in a loop.
 */
function union(...lists: readonly (readonly Trail[])[]): readonly Trail[] {
  const filled = lists.filter((l) => l.length > 0);
  if (filled.length <= 1) return filled[0] ?? [];
  const byKey = new Map<string, Trail>();
  for (const value of filled.flat()) {
    const key = `${value.source.fieldId}@${value.source.location.line}`;
    const known = byKey.get(key);
    if (known === undefined) {
      byKey.set(key, value);
      continue;
    }
    const [a, b] = [weight(value.limits), weight(known.limits)];
    const better = a < b || (a === b && value.steps.length < known.steps.length) ? value : known;
    // The change happened to the same object, so the way around it is not a separate one.
    const changes = [...value.limits, ...known.limits].filter(isChange);
    byKey.set(
      key,
      changes.length > 0 ? { ...better, limits: marksOf(better.limits, changes) } : better,
    );
  }
  return [...byKey.values()];
}

interface Memo {
  readonly models: Map<ts.Node, BoundModel | undefined>;
  readonly sinks: Map<ts.Node, SinkCall | undefined>;
}

class Tracer {
  private readonly ts: FileContext['ts'];
  private scopes: readonly Scope[];
  private readonly findings = new Map<string, FlowFinding>();
  /** Everything a variable ever held: what a function that runs later may find in it. */
  private readonly ever = new Map<Binding, Value>();
  private readonly later: { fn: ts.FunctionLikeDeclaration; scopes: readonly Scope[] }[] = [];
  private readonly queued = new Set<ts.Node>();
  /** Variables that a function running later assigns. */
  private readonly assignedLater = new Set<Binding>();
  /** Variables whose object was changed in place: a function running later sees some state of it. */
  private readonly changed = new Set<Binding>();
  /** Names whose object a call may have changed, by the variable they start from. */
  private readonly touched = new Map<Binding | undefined, Map<string, readonly Mark[]>>();
  /** Objects that code outside of this function has seen and can change in any later call. */
  private readonly escaped = new Map<object, Mark>();
  /** Counts writes, so that objects out of reach are marked again only after something changed. */
  private written = 0;
  private marked = -1;
  /** Variables written since the start of each callback that is being read. */
  private readonly writes: Set<Binding>[] = [];
  /** `this` and typed paths such as `order.user` are kept like variables of their own. */
  private readonly paths = new Map<Binding | undefined, Map<string, Binding>>();
  private readonly pathOf = new WeakMap<ts.Node, Binding>();
  /** The model behind a source such as `users.*`. */
  private readonly wholes = new WeakMap<FlowSource, BoundModel>();
  private readonly calleeCache = new Map<ts.Node, readonly CalleeSink[]>();
  private readonly changedCache = new Map<ts.Node, ReadonlySet<number>>();
  private readonly hasClosures: boolean;
  private jumps: Jump[] = [];
  private returned: Value[] = [];
  /** Open `try` blocks: each value assigned inside may be the one that `catch` sees. */
  private readonly attempts: { values: Map<Binding, Value>; thrown: Value[] }[] = [];
  private loopDepth = 0;

  constructor(
    private readonly ctx: FileContext,
    private readonly unit: FlowUnit,
    private readonly memo: Memo,
    /** Only asks if anything reaches a sink, so it leaves out what can only add doubt. */
    private readonly scout = false,
  ) {
    this.ts = ctx.ts;
    this.scopes = [{ env: new Environment(unit), deferred: false, sync: true }];
    let closures = false;
    if (!ctx.ts.isSourceFile(unit) && unit.body)
      walk(ctx.ts, unit.body, (node) => {
        closures ||= ctx.ts.isFunctionLike(node);
        return !closures;
      });
    this.hasClosures = closures;
  }

  run(): FlowFinding[] {
    const { ts, unit } = this;
    if (ts.isSourceFile(unit)) this.block(unit.statements);
    else this.body(unit, []);
    // The list grows while it is read: a nested function can hold another one.
    for (const { fn, scopes } of this.later) {
      this.scopes = [...scopes, { env: childOf(scopes, fn), deferred: true, sync: false }];
      this.jumps = [];
      this.body(fn, []);
    }
    return [...this.findings.values()];
  }

  // Both answers depend on the syntax alone, and the same places are asked about again and again.

  private modelOf(e: ts.Expression): BoundModel | undefined {
    const { models } = this.memo;
    if (!models.has(e)) models.set(e, this.ctx.modelOf(e));
    return models.get(e);
  }

  private sinkOf(call: ts.CallExpression): SinkCall | undefined {
    const { sinks } = this.memo;
    if (!sinks.has(call)) sinks.set(call, sinkOf(this.ctx, call));
    return sinks.get(call);
  }

  // --- values ---

  private withStep(v: Value, step: FlowStep | undefined, ...limits: readonly Mark[]): Value {
    if (isBlank(v) || (step === undefined && limits.length === 0)) return v;
    this.ctx.tick();
    // A long way is cut, so after some steps nothing changes and the value itself can stay.
    const changes: unknown[] = [];
    const pass = <T>(before: T, after: T): T => {
      if (after !== before) changes.push(after);
      return after;
    };
    const steps = (old: readonly FlowStep[]): readonly FlowStep[] => pass(old, plusStep(old, step));
    const marks = (old: readonly Mark[]): readonly Mark[] =>
      limits.every((limit) => old.includes(limit)) ? old : pass(old, marksOf(old, limits));
    const inner = (part: Value | undefined): Value | undefined =>
      part && pass(part, this.withStep(part, step, ...limits));
    const next: Value = {
      ...v,
      tracked: v.tracked.map((t) => trail(t.source, steps(t.steps), marks(t.limits))),
      via: v.model && steps(v.via ?? NONE),
      viaLimits: v.model && marks(v.viaLimits ?? NONE),
      members: v.members && new Map([...v.members].map(([key, m]) => [key, inner(m) ?? EMPTY])),
      element: inner(v.element),
      keys: inner(v.keys),
      json: inner(v.json),
    };
    return changes.length === 0 ? v : next;
  }

  /** Every mapped field inside the value. A whole model is one entry, not one per field. */
  private flatten(v: Value, node: ts.Node): readonly Trail[] {
    if (!isObject(v)) return v.tracked;
    this.ctx.tick();
    const parts = [v.tracked];
    for (const part of [...(v.members?.values() ?? []), v.element, v.keys])
      if (part) parts.push(this.flatten(part, node));
    if (v.model) parts.push(this.wholeModel(v, v.model, node, 'whole_object'));
    return union(...parts);
  }

  private wholeModel(
    v: Value,
    model: BoundModel,
    node: ts.Node,
    limit: FlowLimit,
  ): readonly Trail[] {
    const one = { ...model, list: false };
    const all = this.ctx.readAll(model, node);
    const replaced = new Set<string | undefined>();
    for (const key of v.members?.keys() ?? [])
      replaced.add(this.ctx.readField(one, key, node)?.fieldId);
    const rest = all.filter((s) => !replaced.has(s.fieldId));
    const [first] = rest;
    if (first === undefined) return [];
    const limits: FlowLimit[] = [limit];
    let source = first;
    if (rest.length > 1) {
      source = {
        fieldId: `${model.entity}.*`,
        category: [...new Set(rest.map((s) => s.category))].sort().join(', '),
        basis: model.basis,
        location: first.location,
      };
      this.wholes.set(source, one);
      // `users.*` cannot say which fields were taken out, so the reader is told to look.
      if (rest.length < all.length) limits.push('possibly_masked');
    }
    return [trail(source, v.via ?? [], marksOf(v.viaLimits, limits))];
  }

  private scalar(v: Value, node: ts.Node, step?: FlowStep, ...limits: readonly Mark[]): Value {
    const tracked = this.flatten(v, node);
    return tracked.length === 0 ? EMPTY : this.withStep({ tracked }, step, ...limits);
  }

  /** Deep structures are cut: what lies deeper is in there somewhere. */
  private nested(v: Value, node: ts.Node): Value {
    if ((v.depth ?? 0) < MAX_DEPTH) return v;
    // its identity is lost here, so from now on any call may change it
    this.escape(reachable(v), 'changed_in_place');
    return this.scalar(v, node, undefined, 'container_element');
  }

  private object(members: ReadonlyMap<string, Value>, rest: Value, node: ts.Node): Value {
    const kept = new Map([...members].map(([key, m]) => [key, this.nested(m, node)]));
    const element = rest.element && this.nested(rest.element, node);
    const parts = element ? [...kept.values(), element] : [...kept.values()];
    const depth = parts.reduce((most, m) => Math.max(most, (m.depth ?? 0) + 1), 0);
    return { ...rest, clean: false, members: kept, element, depth };
  }

  private list(entries: readonly Value[], node: ts.Node): Value {
    if (entries.length > MAX_LENGTH) return this.listOf(this.joinAll(entries, node), true, node);
    const members = new Map(entries.map((v, i) => [String(i), v]));
    const box: Value = { tracked: [], box: 'list', length: entries.length };
    return asNew(this.object(members, box, node));
  }

  private listOf(element: Value, mixed: boolean, node: ts.Node): Value {
    return asNew(this.object(new Map(), { tracked: [], box: 'list', element, mixed }, node));
  }

  private entriesOf(v: Value): readonly Value[] {
    const entries = [...(v.members?.values() ?? [])];
    if (v.element) entries.push(v.element);
    // entries of a typed list: `users[0]`
    if (v.model?.list)
      entries.push({
        tracked: [],
        model: { ...v.model, list: false },
        via: v.via,
        viaLimits: v.viaLimits,
        within: bothRefs(v.refs, v.within),
      });
    return entries;
  }

  private isMixed(v: Value): boolean {
    return v.mixed === true || new Set(this.entriesOf(v).map(shape)).size > 1;
  }

  /** The same list when the order or number of entries is not known any more. */
  private shuffled(v: Value, node: ts.Node): Value {
    if (v.model?.list) {
      // an entry replaced by index is one among the others from here on
      return v.members
        ? this.withStep({ ...v, members: undefined }, undefined, 'changed_in_place')
        : v;
    }
    if (!v.box || !v.members?.size) return { ...v, length: undefined };
    const element = this.joinAll(this.entriesOf(v), node);
    const rest: Value = { ...v, length: undefined, element, mixed: this.isMixed(v) };
    return this.object(new Map(), rest, node);
  }

  /** An entry for code that runs for every entry: `for…of`, `map`. */
  private each(v: Value, node: ts.Node): Value {
    if (v.box === 'keyed') return this.list([v.keys ?? EMPTY, this.valuesOf(v, node)], node);
    if (!isList(v)) return isObject(v) ? EMPTY : v;
    const entries = this.entriesOf(v);
    const [only] = entries;
    if (entries.length === 1 && only && v.length === 1) return only;
    const joined = this.joinAll(entries, node);
    return isObject(joined)
      ? { ...asNew(joined), within: bothRefs(sameEntries(v).within, sameEntries(joined).within) }
      : joined;
  }

  /** One entry, nobody knows which: `list[i]`, `find`, `pop`. */
  private one(v: Value, node: ts.Node): Value {
    const entry = this.each(v, node);
    const sure = isList(v) && !this.isMixed(v);
    return sure ? entry : this.withStep(entry, undefined, 'container_element');
  }

  private entryAt(v: Value, index: number, node: ts.Node): Value {
    if (!isList(v)) return this.one(v, node);
    const known = v.members?.get(String(index));
    if (known) return known;
    return v.length === undefined ? this.one(v, node) : EMPTY;
  }

  private valuesOf(v: Value, node: ts.Node): Value {
    return this.joinAll(this.entriesOf(v), node);
  }

  /** `map.get(key)`. */
  private entryFor(v: Value, key: string | undefined, node: ts.Node): Value {
    const known = key === undefined ? undefined : v.members?.get(key);
    if (known) return known;
    const entries = key === undefined ? this.entriesOf(v) : v.element ? [v.element] : [];
    const joined = this.joinAll(entries, node);
    const sure = v.mixed !== true && new Set(entries.map(shape)).size <= 1;
    return sure ? joined : this.withStep(joined, undefined, 'container_element');
  }

  /** The list with one more entry. */
  private added(v: Value, entry: Value, node: ts.Node): Value {
    if (v.length !== undefined && v.length < MAX_LENGTH)
      return this.object(
        new Map(v.members).set(String(v.length), entry),
        { ...v, length: v.length + 1 },
        node,
      );
    const list = this.shuffled(v, node);
    const element = list.element ? this.join(list.element, entry, node) : entry;
    const mixed =
      list.mixed === true || (list.element !== undefined && shape(list.element) !== shape(entry));
    return this.object(list.members ?? new Map(), { ...list, element, mixed }, node);
  }

  private escape(refs: Iterable<object>, mark: Mark): void {
    for (const ref of refs) if (!this.escaped.has(ref)) this.escaped.set(ref, mark);
  }

  private doubtful(v: Value): Value {
    return this.withStep(v, undefined, 'changed_in_place');
  }

  /** Before `value` is written to an unknown place: any entry may be the one that is lost. */
  private overwritten(v: Value, value: Value): Value {
    return this.entriesOf(v).every((entry) => shape(entry) === shape(value)) ? v : this.doubtful(v);
  }

  /** A `URL` writes its parts anew when one of them changes. */
  private withPart(v: Value, name: string, value: Value, node: ts.Node): Value {
    const rest = this.doubtful(v);
    return this.object(new Map(rest.members).set(name, value), rest, node);
  }

  /** The value of one of two branches. */
  private join(a: Value, b: Value, node: ts.Node): Value {
    if (a === b) return a;
    const clean = a.clean === true && b.clean === true;
    if (isBlank(a) && isBlank(b))
      return a.refs || b.refs
        ? {
            tracked: [],
            refs: bothRefs(a.refs, b.refs),
            within: bothRefs(a.within, b.within),
            doubt: marksOf(a.doubt, b.doubt),
          }
        : clean
          ? CLEAN
          : EMPTY;
    if (a.box === 'list' && b.box === 'list' && a.length !== b.length)
      return this.join(
        this.shuffled({ ...a, length: undefined }, node),
        this.shuffled({ ...b, length: undefined }, node),
        node,
      );
    if (isObject(a) && isObject(b) && a.sealed !== b.sealed)
      return {
        tracked: union(
          this.scalar(a, node, undefined, 'container_element').tracked,
          this.scalar(b, node, undefined, 'container_element').tracked,
        ),
      };
    const extra: (readonly Trail[])[] = [a.tracked, b.tracked];
    const model = a.model ?? b.model;
    const from = a.model ? a : b;
    if (a.model && b.model && a.model.entity !== b.model.entity)
      extra.push(this.wholeModel(b, b.model, node, 'whole_object'));

    const members: Members = new Map();
    for (const key of new Set([...(a.members?.keys() ?? []), ...(b.members?.keys() ?? [])])) {
      const left = a.members?.get(key);
      const right = b.members?.get(key);
      if (left && right) members.set(key, this.join(left, right, node));
      else {
        const only = left ?? right ?? EMPTY;
        // On the other branch the model still has its own property under this key.
        if (model) extra.push(this.flatten(only, node));
        else members.set(key, only);
      }
    }
    const changes = [...(a.viaLimits ?? []), ...(b.viaLimits ?? [])].filter(isChange);
    const rest: Writable<Value> = {
      tracked: union(...extra),
      model: model && { ...model, list: a.model?.list === true || b.model?.list === true },
      via: from.via,
      viaLimits: marksOf(from.viaLimits, changes),
      box: a.box ?? b.box,
      prints: a.prints === true || b.prints === true,
      sealed: a.sealed ?? b.sealed,
      refs: bothRefs(a.refs, b.refs),
      within: bothRefs(a.within, b.within),
    };
    if (rest.box || model?.list) {
      const [left, right] = [a.element, b.element];
      rest.element = left && right ? this.join(left, right, node) : (left ?? right);
      rest.mixed =
        a.mixed === true ||
        b.mixed === true ||
        (left !== undefined && right !== undefined && shape(left) !== shape(right));
      rest.keys = a.keys && b.keys ? this.join(a.keys, b.keys, node) : (a.keys ?? b.keys);
      rest.length = a.length;
    }
    const hasMembers = a.members !== undefined || b.members !== undefined;
    return hasMembers ? this.object(members, rest, node) : rest;
  }

  private joinAll(values: readonly Value[], node: ts.Node): Value {
    const [first, ...others] = values;
    return first ? others.reduce((sum, v) => this.join(sum, v, node), first) : EMPTY;
  }

  /** What the declared type adds to a value that was not followed to its origin. */
  private withDeclared(v: Value, model: BoundModel | undefined): Value {
    if (model === undefined) return v;
    const declared: Value = { tracked: [], model, refs: v.refs, viaLimits: v.doubt };
    if (v.model) return v;
    if (v.box) {
      const typed = model.list && v.length !== 0 && this.entriesOf(v).every((e) => isBlank(e));
      return typed ? declared : v;
    }
    if (v.members) {
      if (model.list) return declared;
      // `{ email: input.email }` typed as a model is a model; `{ email: '***' }` has no e-mail.
      const members = new Map([...v.members].filter(([, m]) => m.clean === true || !isBlank(m)));
      return { ...v, model, members };
    }
    const masked =
      v.tracked.length > 0 && v.tracked.every((t) => t.limits.includes('possibly_masked'));
    if (masked) return v;
    // `const safe: User = strip(user)`: such an object, but the call may have emptied a field
    const same = v.tracked.some(
      (t) => t.limits.includes('whole_object') && t.source.fieldId.startsWith(`${model.entity}.`),
    );
    return same ? { ...declared, viaLimits: ['opaque_call'] } : declared;
  }

  private property(v: Value, name: string, node: ts.Node, declared?: BoundModel): Value {
    if (v.box || isList(v)) {
      if (name === 'length' || name === 'size') return CLEAN;
      return isList(v) && /^\d+$/.test(name) ? this.entryAt(v, Number(name), node) : EMPTY;
    }
    if (v.prints && name === 'href') return this.scalar(v, node);
    const member = v.members?.get(name);
    if (member) return member;
    if (v.prints)
      return URL_HOST.has(name) ? EMPTY : this.scalar(v, node, undefined, 'container_element');
    const found: Trail[] = [];
    if (v.model) {
      const source = this.ctx.readField(v.model, name, node);
      if (source) found.push(trail(source, v.via ?? [], marksOf(v.viaLimits)));
    }
    if (name !== 'length')
      for (const t of v.tracked) {
        const model = this.wholes.get(t.source) ?? declared;
        if (model) {
          const source = this.ctx.readField({ ...model, list: false }, name, node);
          const limits = t.limits.filter((l) => l !== 'whole_object');
          if (source) found.push(trail(source, t.steps, limits));
        } else if (!t.limits.includes('opaque_call') || sameName(t.source.fieldId, name)) {
          // `sent.messageId` after `const sent = send(user.email)` is not the address
          const place = isObject(v) ? 'dynamic_key' : 'container_element';
          found.push(trail(t.source, t.steps, marksOf(t.limits, [place])));
        }
      }
    return found.length > 0 ? { tracked: union(found) } : EMPTY;
  }

  /** `user[key]`: some property, the syntax does not say which. */
  private dynamicProperty(v: Value, node: ts.Node): Value {
    if (isList(v)) return this.one(v, node);
    if (v.box) return EMPTY;
    if (!isObject(v)) return this.withStep(v, undefined, 'container_element');
    const parts = [v.tracked];
    for (const member of v.members?.values() ?? []) parts.push(this.flatten(member, node));
    if (v.model) parts.push(this.wholeModel(v, v.model, node, 'dynamic_key'));
    return this.withStep({ tracked: union(...parts) }, undefined, 'dynamic_key');
  }

  /** `Object.entries`: pairs of a name, which is no value, and a property. */
  private pairsOf(v: Value, node: ts.Node): Value {
    if (v.sealed && v.box !== 'list') return this.pairsOf(this.listed(v, node), node);
    if (v.box === 'list')
      return this.listOf(this.list([CLEAN, this.each(v, node)], node), true, node);
    const values = this.propertiesOf(v, node);
    const pairs = this.entriesOf(values).map((value) => this.list([CLEAN, value], node));
    return v.model || v.tracked.length > 0
      ? this.listOf(this.joinAll(pairs, node), true, node)
      : this.list(pairs, node);
  }

  /** `Object.values`. */
  private propertiesOf(v: Value, node: ts.Node): Value {
    if (v.sealed) return this.propertiesOf(this.listed(v, node), node);
    if (isList(v)) return sameEntries(v);
    if (!isObject(v))
      return isBlank(v) ? this.listOf(EMPTY, false, node) : this.listOf(v, true, node);
    const known = [...(v.members?.values() ?? [])];
    if (!v.model && v.tracked.length === 0) return this.list(known, node);
    // The order of the fields is not known, so every value stands for the whole object.
    return this.listOf(this.scalar(v, node), true, node);
  }

  // --- variables and state ---

  private top(): Environment {
    const scope = this.scopes[this.scopes.length - 1];
    return scope ? scope.env : new Environment(this.unit);
  }

  private read(identifier: ts.Identifier): Value {
    const binding = this.ctx.resolve(identifier);
    if (binding === undefined) {
      if (identifier.text === 'arguments') this.touchParameters();
      return ['undefined', 'NaN', 'Infinity'].includes(identifier.text) ? CLEAN : EMPTY;
    }
    return this.readBinding(binding, this.modelOf(identifier));
  }

  private readBinding(binding: Binding, declared: BoundModel | undefined): Value {
    const owner = this.scopes.findIndex((s) => s.env.unit === binding.owner);
    const inner = owner === -1 ? [] : this.scopes.slice(owner + 1);
    const late = inner.some((s) => s.deferred);
    let stored = (late ? this.ever.get(binding) : this.now(binding)) ?? EMPTY;
    if (owner === -1 && isBlank(stored)) {
      // a constant of the module: `const PATTERN = /…/`
      const initializer = constantInitializer(this.ctx, binding);
      if (initializer && this.ts.isLiteralExpression(unwrap(this.ts, initializer))) stored = CLEAN;
    }
    let value = this.withDeclared(stored, declared);
    // also an object of which nothing is known: `order` may hold a user
    const isThing = isObject(value) || (isBlank(value) && !value.clean);
    if (isThing && (value !== stored || !value.refs)) {
      // From now on it is one object: another name for it must share its identity.
      value = { ...value, refs: value.refs ?? new Set([{}]) };
      this.store(binding, value);
    }
    const limits: Mark[] = [];
    if (late && this.changed.has(binding)) limits.push('changed_in_place');
    // a parameter with a type stays such an object, whatever is assigned to it
    const typed = declared !== undefined && value.model !== undefined && !value.members;
    const steady = typed || (binding.constant && !value.members && !value.box);
    // text in a constant cannot change, whatever a closure does with it
    const later = this.assignedLater.has(binding) && (!binding.constant || isObject(value));
    if ((!steady && inner.some((s) => !s.sync)) || later) limits.push('crosses_function');
    return this.withStep(value, undefined, ...limits);
  }

  /** `arguments[0].email = …` writes to a parameter without its name. */
  private touchParameters(): void {
    const { ts } = this;
    const scope = this.scopes.findLast((s) => !ts.isArrowFunction(s.env.unit));
    const unit = scope?.env.unit;
    if (!unit || ts.isSourceFile(unit)) return;
    for (const { name } of unit.parameters)
      if (ts.isIdentifier(name)) this.touch([[name, this.read(name)]], undefined);
  }

  private now(binding: Binding): Value | undefined {
    return this.top().get(binding)?.value;
  }

  private scopeOf(binding: Binding): Scope | undefined {
    return this.scopes.find((s) => s.env.unit === binding.owner) ?? this.scopes[0];
  }

  private set(binding: Binding, value: Value): void {
    this.scopeOf(binding)?.env.set(binding, value as FlowValue);
  }

  /** Learned about the value, nothing happened to it. */
  private store(binding: Binding, value: Value): void {
    this.set(binding, value);
    if (this.hasClosures && isBlank(this.ever.get(binding) ?? EMPTY)) this.ever.set(binding, value);
  }

  private write(binding: Binding, value: Value): void {
    const kept = isObject(value) && !value.refs ? asNew(value) : value;
    this.set(binding, kept);
    this.written++;
    for (const written of this.writes) written.add(binding);
    if (this.hasClosures) this.remember(this.ever, binding, kept);
    for (const { values } of this.attempts) this.remember(values, binding, kept);
  }

  private remember(values: Map<Binding, Value>, binding: Binding, value: Value): void {
    const known = values.get(binding);
    values.set(binding, known ? this.join(known, value, binding.identifier) : value);
  }

  /** Another object is in the variable now: what was known of `order.user` is void. */
  private forgetPaths(root: Binding | undefined, name: string): void {
    for (const [path, place] of this.paths.get(root) ?? [])
      if (path === name || path.startsWith(`${name}.`)) this.set(place, EMPTY);
  }

  private path(root: Binding | undefined, name: string, node: ts.Node): Binding {
    const places = this.paths.get(root) ?? new Map<string, Binding>();
    this.paths.set(root, places);
    const place: Binding = places.get(name) ?? {
      name,
      kind: 'variable',
      // only a place in the code, never resolved
      identifier: node as ts.Identifier,
      owner: root?.owner ?? this.unit,
      constant: false,
    };
    places.set(name, place);
    return place;
  }

  /** The variable, or the path kept like one, that an expression stands for. */
  private placeOf(expression: ts.Expression): Binding | undefined {
    const e = unwrap(this.ts, expression);
    if (this.ts.isIdentifier(e)) return this.ctx.resolve(e);
    if (e.kind === this.ts.SyntaxKind.ThisKeyword) return this.path(undefined, 'this', e);
    return this.pathOf.get(e);
  }

  // --- changes in place ---

  /** `target` now holds `next` in place of `base`: the same object, with other content. */
  private commit(target: ts.Expression, base: Value, next: Value): void {
    const place = this.placeOf(target);
    if (place) {
      this.write(place, next);
      this.changed.add(place);
    } else if (memberOf(this.ctx, unwrap(this.ts, target))) this.assignMember(target, next);
    else this.escape(reachable(next), 'changed_in_place');
    this.changeAll(base, next, ['changed_in_place'], target);
  }

  /** Carries a change of one object to every other name of it. */
  private changeAll(
    { refs, within }: Pick<Value, 'refs' | 'within'>,
    next: Value | undefined,
    marks: readonly Mark[],
    node: ts.Node,
  ): void {
    if (!refs?.size && !within?.size) return;
    if (this.scout && next && this.flatten(next, node).length === 0) return;
    const mark = (v: Value): Value =>
      isBlank(v) ? { ...v, doubt: marksOf(v.doubt, marks) } : this.withStep(v, undefined, ...marks);
    const visit = (v: Value, oneOfMany: boolean): Value => {
      this.ctx.tick();
      // already written through this very name
      if (v === next) return v;
      if (meet(v.refs, refs)) {
        // Certainly the same object, so its new content is known.
        if (next && !oneOfMany && refs?.size === 1 && v.refs?.size === 1) return next;
        const marked = mark(v);
        return next ? this.join(marked, next, node) : marked;
      }
      // an entry of a changed list, or another list with the same entries
      if (meet(v.within, refs) || meet(v.within, within)) return mark(v);
      if (meet(v.refs, within)) {
        const marked = mark(v);
        return next && v.box === 'list' && this.flatten(next, node).length > 0
          ? this.added(this.shuffled(marked, node), next, node)
          : marked;
      }
      const members =
        v.members && new Map([...v.members].map(([k, m]) => [k, visit(m, oneOfMany)]));
      const element = v.element && visit(v.element, true);
      const same = [...(v.members ?? [])].every(([k, m]) => members?.get(k) === m);
      if (same && element === v.element) return v;
      if (!v.prints || v.box) return { ...v, members, element };
      // `const query = url.searchParams; query.delete('email')` changes the URL
      let url = this.doubtful(v);
      for (const [k, m] of members ?? [])
        if (v.members?.get(k) !== m) url = this.object(new Map(url.members).set(k, m), url, node);
      return url;
    };
    for (const { env } of this.scopes)
      for (const [binding, value] of env.snapshot()) {
        const changed = visit(value, false);
        if (changed === value) continue;
        env.set(binding, changed as FlowValue);
        this.changed.add(binding);
        for (const written of this.writes) written.add(binding);
        if (changed.doubt) this.touchPaths(binding, '', marks);
        for (const { values } of this.attempts) this.remember(values, binding, changed);
      }
  }

  /** `redact(input)` reaches `input.user` too, although nothing is known of it. */
  private touchedLimits(expression: ts.Expression): readonly Mark[] {
    const dotted = dottedName(this.ctx, expression);
    if (!dotted) return [];
    const root = dotted.root && this.ctx.resolve(dotted.root);
    const limits = [...(this.touched.get(root) ?? [])]
      .filter(([name]) => dotted.name === name || dotted.name.startsWith(`${name}.`))
      .flatMap(([, found]) => found);
    if (root === undefined) return limits;
    const later = this.assignedLater.has(root) ? (['crosses_function'] as const) : [];
    return [...limits, ...(this.now(root)?.doubt ?? []), ...later];
  }

  /**
   * A call got these objects and nobody knows what it did to them. The same holds for objects that
   * an earlier call got: `new Masker(user)` keeps the user until `masker.run()`.
   */
  private touch(
    passed: readonly (readonly [ts.Expression, Value])[],
    name: string | undefined,
    ...limits: FlowLimit[]
  ): void {
    if (this.scout) return;
    const change: Mark = name === undefined ? 'changed_in_place' : `call:${name}`;
    const marks = marksOf([change], limits);
    const refs = new Set<object>();
    const [first] = passed;
    for (const [expression, value] of passed) {
      // text and numbers are copied, so a call cannot change them
      if (!isObject(value) && !isBlank(value)) continue;
      for (const ref of reachable(value)) refs.add(ref);
      if (!value.clean) for (const ref of this.touchNames(expression, marks)) refs.add(ref);
    }
    const node = first?.[0] ?? this.ctx.sourceFile;
    this.changeAll({ refs }, undefined, marks, node);
    if (this.marked !== this.written && this.escaped.size > 0) {
      const byMark = new Map<Mark, Set<object>>();
      for (const [ref, mark] of this.escaped)
        byMark.set(mark, (byMark.get(mark) ?? new Set()).add(ref));
      for (const [mark, old] of byMark) this.changeAll({ refs: old }, undefined, [mark], node);
      this.marked = this.written;
    }
    this.escape(refs, change);
  }

  /** `cache.set` for `this.cache.set(…)`. Only names: a key in brackets can be any text. */
  private calledName(expression: ts.Expression): string | undefined {
    const { ts } = this;
    const parts: string[] = [];
    let e = unwrap(ts, expression);
    while (ts.isPropertyAccessExpression(e)) {
      parts.unshift(e.name.text);
      e = unwrap(ts, e.expression);
    }
    if (ts.isIdentifier(e)) parts.unshift(e.text);
    else if (e.kind !== ts.SyntaxKind.ThisKeyword && parts.length > 1)
      parts.splice(0, parts.length - 1);
    const name = parts.join('.');
    return name === '' || name.length > MAX_NAME ? undefined : name;
  }

  /** `order` was handed over, and with it `order.user`. `this` stands for all its properties. */
  private touchNames(expression: ts.Expression, marks: readonly Mark[]): Set<object> {
    const { ctx } = this;
    const refs = new Set<object>();
    let e: ts.Expression | undefined = unwrap(this.ts, expression);
    for (let i = 0; e && i < MAX_DEPTH; i++) {
      const dotted = dottedName(ctx, e);
      const root = dotted?.root && ctx.resolve(dotted.root);
      if (!dotted || (dotted.root && !root)) break;
      const names = this.touched.get(root) ?? new Map<string, readonly Mark[]>();
      this.touched.set(root, names);
      names.set(dotted.name, marksOf(names.get(dotted.name), marks));
      for (const ref of this.touchPaths(root, dotted.name, marks)) refs.add(ref);
      // `const same = order`
      e = this.ts.isIdentifier(e) ? constantInitializer(ctx, root) : undefined;
      if (e) e = unwrap(this.ts, e);
      if (e && !this.ts.isIdentifier(e) && !memberOf(ctx, e)) break;
    }
    return refs;
  }

  /** The places kept for `order.user` and the like, when `order` may have changed. */
  private touchPaths(
    root: Binding | undefined,
    start: string,
    marks: readonly Mark[],
  ): Set<object> {
    const refs = new Set<object>();
    for (const [name, place] of this.paths.get(root) ?? []) {
      if (start !== '' && name !== start && !name.startsWith(`${start}.`)) continue;
      const known = this.now(place);
      if (!known || isBlank(known)) continue;
      for (const ref of reachable(known)) refs.add(ref);
      this.write(place, this.withStep(known, undefined, ...marks));
      this.changed.add(place);
    }
    return refs;
  }

  private save(): State {
    return this.scopes.map((s) => s.env.snapshot());
  }

  private restore(state: State): void {
    this.scopes.forEach((s, i) => {
      s.env.restore(state[i] ?? new Map());
    });
  }

  private joinStates(states: readonly State[], node: ts.Node): State {
    const [first, ...others] = states;
    if (!first) return this.save();
    if (others.length === 0) return first;
    return first.map((base, i) => {
      const out = new Map(base);
      for (const other of others)
        for (const [binding, value] of other[i] ?? []) {
          const known = out.get(binding);
          out.set(binding, known ? (this.join(known, value, node) as FlowValue) : value);
        }
      return out;
    });
  }

  /** Code that may or may not run: what was known before stays possible. */
  private maybe<T>(node: ts.Node, run: () => T): T {
    const before = this.save();
    const result = run();
    this.restore(this.joinStates([before, this.save()], node));
    return result;
  }

  // --- statements ---

  /** True when the code after the statements can be reached. */
  private block(statements: readonly ts.Statement[]): boolean {
    for (const s of statements) if (this.ts.isFunctionDeclaration(s)) this.defer(s);
    return statements.every((s) => this.statement(s));
  }

  private statement(s: ts.Statement): boolean {
    const { ts } = this;
    this.ctx.tick();
    if (this.scout && this.findings.size > 0) return false;
    if (ts.isVariableStatement(s)) this.declarations(s.declarationList);
    else if (ts.isExpressionStatement(s)) this.eval(s.expression);
    else if (ts.isBlock(s)) return this.block(s.statements);
    else if (ts.isIfStatement(s)) return this.ifStatement(s);
    else if (ts.isReturnStatement(s)) {
      if (s.expression) this.returned.push(this.eval(s.expression));
      return false;
    } else if (ts.isThrowStatement(s)) {
      const thrown = this.eval(s.expression);
      this.attempts[this.attempts.length - 1]?.thrown.push(thrown);
      return false;
    } else if (ts.isBreakStatement(s)) {
      this.jumps
        .findLast((j) => (s.label ? j.label === s.label.text : j.loop || !j.label))
        ?.breaks.push(this.save());
      return false;
    } else if (ts.isContinueStatement(s)) {
      this.jumps
        .findLast((j) => (s.label ? j.label === s.label.text : j.loop))
        ?.continues.push(this.save());
      return false;
    } else if (ts.isIterationStatement(s, false)) this.loop(s, undefined);
    else if (ts.isSwitchStatement(s)) return this.switchStatement(s);
    else if (ts.isTryStatement(s)) return this.tryStatement(s);
    else if (ts.isLabeledStatement(s)) return this.labeled(s);
    else if (ts.isClassDeclaration(s)) this.classBody(s);
    else if (ts.isExportAssignment(s)) this.eval(s.expression);
    else if (ts.isModuleDeclaration(s)) {
      if (s.body && ts.isModuleBlock(s.body)) this.block(s.body.statements);
    }
    return true;
  }

  private declarations(list: ts.VariableDeclarationList): void {
    const { ts } = this;
    for (const d of list.declarations) {
      if (d.initializer) {
        const value = this.eval(d.initializer);
        const step = ts.isIdentifier(d.name) ? 'alias' : undefined;
        this.bind(d.name, this.withStep(value, step), this.ctx.modelOfDeclaration(d));
      } else if (ts.isIdentifier(d.name) && (list.flags & ts.NodeFlags.BlockScoped) !== 0) {
        // `var x;` is left out: said twice, it does not change `x`
        this.bind(d.name, EMPTY);
      }
    }
  }

  private ifStatement(s: ts.IfStatement): boolean {
    this.eval(s.expression);
    const before = this.save();
    const exits: State[] = [];
    if (this.statement(s.thenStatement)) exits.push(this.save());
    this.restore(before);
    if (!s.elseStatement || this.statement(s.elseStatement)) exits.push(this.save());
    return this.leave(exits, s);
  }

  /** Goes on from the ways out of a statement. False when there are none. */
  private leave(exits: readonly State[], node: ts.Node): boolean {
    if (exits.length > 0) this.restore(this.joinStates(exits, node));
    return exits.length > 0;
  }

  private loop(s: ts.IterationStatement, label: string | undefined): void {
    const { ts } = this;
    if (ts.isForStatement(s) && s.initializer) {
      if (ts.isVariableDeclarationList(s.initializer)) this.declarations(s.initializer);
      else this.eval(s.initializer);
    }
    const items =
      ts.isForOfStatement(s) || ts.isForInStatement(s) ? this.eval(s.expression) : EMPTY;

    const jump: Jump = { label, loop: true, breaks: [], continues: [] };
    this.jumps.push(jump);
    this.loopDepth++;
    let entry = this.save();
    let tail: State = entry;
    // Nested loops multiply the passes, so deep ones are read once.
    const passes = this.loopDepth > MAX_REPEATED_LOOPS ? 1 : MAX_PASSES;
    for (let i = 0; i < passes; i++) {
      jump.continues.length = 0;
      this.loopHead(s, items);
      const ends = this.statement(s.statement) ? [this.save()] : [];
      for (const one of jump.continues) ends.push(one);
      if (this.leave(ends, s)) {
        if (ts.isForStatement(s) && s.incrementor) this.eval(s.incrementor);
        if (ts.isDoStatement(s)) this.eval(s.expression);
        tail = this.save();
      } else tail = entry;
      const head = this.joinStates([entry, tail], s);
      const changed = !sameState(entry, head);
      this.restore(head);
      entry = head;
      if (!changed) break;
    }
    this.loopDepth--;
    this.jumps.pop();
    // A body that certainly runs leaves nothing of the state before it.
    const runs = ts.isDoStatement(s) || (ts.isForOfStatement(s) && (items.length ?? 0) > 0);
    this.restore(this.joinStates([runs ? tail : entry, ...jump.breaks], s));
  }

  private loopHead(s: ts.IterationStatement, items: Value): void {
    const { ts } = this;
    if (ts.isForStatement(s)) {
      if (s.condition) this.eval(s.condition);
    } else if (ts.isWhileStatement(s)) this.eval(s.expression);
    else if (ts.isForOfStatement(s) || ts.isForInStatement(s)) {
      // `for (key in user)` gives names, not values
      const item = ts.isForOfStatement(s) ? this.each(items, s) : CLEAN;
      const { initializer } = s;
      if (!ts.isVariableDeclarationList(initializer)) {
        this.assign(initializer, item);
        return;
      }
      for (const d of initializer.declarations) {
        const step = ts.isIdentifier(d.name) ? 'alias' : undefined;
        const declared = ts.isForOfStatement(s) ? this.ctx.modelOfDeclaration(d) : undefined;
        this.bind(d.name, this.withStep(item, step), declared);
      }
    }
  }

  private switchStatement(s: ts.SwitchStatement): boolean {
    const { ts } = this;
    this.eval(s.expression);
    const before = this.save();
    const jump: Jump = { label: undefined, loop: false, breaks: [], continues: [] };
    this.jumps.push(jump);
    let falls: State | undefined;
    for (const clause of s.caseBlock.clauses) {
      this.restore(falls ? this.joinStates([before, falls], clause) : before);
      if (ts.isCaseClause(clause)) this.eval(clause.expression);
      falls = this.block(clause.statements) ? this.save() : undefined;
    }
    this.jumps.pop();
    const exits = [...jump.breaks];
    if (falls) exits.push(falls);
    if (!s.caseBlock.clauses.some((c) => ts.isDefaultClause(c))) exits.push(before);
    return this.leave(exits, s);
  }

  private tryStatement(s: ts.TryStatement): boolean {
    const before = this.save();
    const attempt = { values: new Map<Binding, Value>(), thrown: [] as Value[] };
    const exits: State[] = [];
    this.attempts.push(attempt);
    if (this.block(s.tryBlock.statements)) exits.push(this.save());
    this.attempts.pop();
    const all = [this.save()];
    if (s.catchClause) {
      const { variableDeclaration, block } = s.catchClause;
      this.restore(before);
      for (const [binding, value] of attempt.values) {
        const known = this.now(binding);
        this.write(binding, known ? this.join(known, value, s) : value);
      }
      if (variableDeclaration) this.bind(variableDeclaration.name, this.joinAll(attempt.thrown, s));
      if (this.block(block.statements)) exits.push(this.save());
      all.push(this.save());
    }
    const completes = exits.length > 0;
    this.restore(this.joinStates(completes ? exits : all, s));
    if (!s.finallyBlock) return completes;
    return this.block(s.finallyBlock.statements) && completes;
  }

  private labeled(s: ts.LabeledStatement): boolean {
    if (this.ts.isIterationStatement(s.statement, false)) {
      this.loop(s.statement, s.label.text);
      return true;
    }
    const jump: Jump = { label: s.label.text, loop: false, breaks: [], continues: [] };
    this.jumps.push(jump);
    const exits = this.statement(s.statement) ? [this.save()] : [];
    this.jumps.pop();
    return this.leave([...exits, ...jump.breaks], s);
  }

  private classBody(c: ts.ClassLikeDeclaration): void {
    const { ts } = this;
    for (const member of c.members) {
      if (member.name && ts.isComputedPropertyName(member.name)) this.eval(member.name.expression);
      if (ts.isPropertyDeclaration(member)) {
        if (member.initializer) this.eval(member.initializer);
      } else if (ts.isClassStaticBlockDeclaration(member)) this.block(member.body.statements);
      else if (
        ts.isMethodDeclaration(member) ||
        ts.isConstructorDeclaration(member) ||
        ts.isGetAccessorDeclaration(member) ||
        ts.isSetAccessorDeclaration(member)
      )
        this.defer(member);
    }
  }

  // --- functions ---

  /** Functions of a module are units of their own; `analyse.ts` visits them. */
  private defer(fn: ts.FunctionLikeDeclaration): void {
    if (this.ts.isSourceFile(this.unit) || this.queued.has(fn)) return;
    this.queued.add(fn);
    this.later.push({ fn, scopes: this.scopes });
    this.noteWrites(fn);
  }

  /** `const reset = () => { value = '' }`: from here on nobody knows when `value` changes. */
  private noteWrites(fn: ts.Node): void {
    const { ts, ctx } = this;
    if (this.scout) return;
    walk(ts, fn, (node) => {
      ctx.tick();
      if (ts.isTypeNode(node)) return false;
      if (ts.isIdentifier(node) && ts.isExpression(node)) {
        const binding = ctx.resolve(node);
        const outside = binding && this.scopes.some((s) => s.env.unit === binding.owner);
        const isVariable = binding?.kind === 'variable' || binding?.kind === 'parameter';
        if (outside && isVariable && !this.onlyRead(node, true)) this.assignedLater.add(binding);
      } else if (node.kind === ts.SyntaxKind.ThisKeyword && !this.onlyRead(node, true))
        this.touch([[node as ts.Expression, EMPTY]], undefined);
      return undefined;
    });
  }

  /**
   * True when a name stands in one of the few places that certainly change nothing: a chain such as
   * `user.address.city` that is at once compared, counted with, tested or put into a template. In
   * any other place it may get another name or go further, and nobody looks at what happens there.
   *
   * `sinks`: what is sent or logged is also only read.
   */
  private onlyRead(name: ts.Node, sinks: boolean): boolean {
    const { ts } = this;
    const { SyntaxKind } = ts;
    const isName = (p: ts.Node): boolean =>
      !ts.isShorthandPropertyAssignment(p) &&
      ((p as { name?: ts.Node }).name === name ||
        (p as { propertyName?: ts.Node }).propertyName === name ||
        (p as { label?: ts.Node }).label === name);
    if (isName(name.parent)) return true;

    let e = name;
    const isSame = (p: ts.Node): boolean =>
      ts.isParenthesizedExpression(p) ||
      ts.isAsExpression(p) ||
      ts.isTypeAssertionExpression(p) ||
      ts.isNonNullExpression(p) ||
      ts.isSatisfiesExpression(p);
    const isPart = (p: ts.Node): boolean =>
      (ts.isPropertyAccessExpression(p) || ts.isElementAccessExpression(p)) && p.expression === e;
    while (isSame(e.parent) || isPart(e.parent)) e = e.parent;

    for (;;) {
      const p = e.parent;
      if (ts.isCallExpression(p)) {
        if (!sinks) return false;
        // `run()` does not change the variable `run`
        return (p.expression === e && e === name) || this.sinkOf(p) !== undefined;
      }
      if (ts.isBinaryExpression(p)) {
        const { kind } = p.operatorToken;
        if (readingOperators(ts).has(kind)) return true;
        // the left side of `&&` is the result only when it is empty
        if (kind === SyntaxKind.AmpersandAmpersandToken && p.left === e) return true;
        const passes =
          kind === SyntaxKind.AmpersandAmpersandToken ||
          kind === SyntaxKind.BarBarToken ||
          kind === SyntaxKind.QuestionQuestionToken;
        if (!passes) return false;
      } else if (ts.isConditionalExpression(p)) {
        if (p.condition === e) return true;
      } else if (ts.isPrefixUnaryExpression(p))
        return p.operator !== SyntaxKind.PlusPlusToken && p.operator !== SyntaxKind.MinusMinusToken;
      else if (ts.isTypeOfExpression(p)) return true;
      else if (ts.isIfStatement(p) || ts.isWhileStatement(p) || ts.isDoStatement(p)) return true;
      else if (ts.isForStatement(p)) return p.condition === e;
      else if (ts.isTemplateSpan(p)) return !ts.isTaggedTemplateExpression(p.parent.parent);
      else {
        // `logger.info({ user })`
        const holds =
          ts.isObjectLiteralExpression(p) ||
          ts.isArrayLiteralExpression(p) ||
          ts.isPropertyAssignment(p) ||
          ts.isShorthandPropertyAssignment(p) ||
          ts.isSpreadAssignment(p) ||
          ts.isSpreadElement(p);
        if (!isSame(p) && !(sinks && holds)) return false;
      }
      e = p;
    }
  }

  private body(fn: ts.FunctionLikeDeclaration, values: readonly Value[]): Value {
    const outer = this.returned;
    this.returned = [];
    fn.parameters.forEach((p, i) => {
      const { initializer } = p;
      let value = p.dotDotDotToken ? this.list(values.slice(i), p) : (values[i] ?? EMPTY);
      if (initializer)
        value = this.join(
          value,
          this.maybe(p, () => this.eval(initializer)),
          p,
        );
      this.bind(p.name, value, this.ctx.modelOfDeclaration(p));
    });
    if (fn.body) {
      if (this.ts.isBlock(fn.body)) this.block(fn.body.statements);
      else this.returned.push(this.eval(fn.body));
    }
    const result = this.joinAll(this.returned, fn);
    this.returned = outer;
    return result;
  }

  /** A callback read where it is written. `undefined`: it is a unit of its own. */
  private inline(
    fn: ts.FunctionLikeDeclaration,
    values: readonly Value[],
    sync: boolean,
  ): Value | undefined {
    if (this.ts.isSourceFile(this.unit)) return undefined;
    const before = this.save();
    const written = new Set<Binding>();
    const { scopes, jumps } = this;
    this.writes.push(written);
    this.scopes = [...scopes, { env: childOf(scopes, fn), deferred: false, sync }];
    this.jumps = [];
    const result = this.body(fn, values);
    this.scopes = scopes;
    this.jumps = jumps;
    this.writes.pop();

    const after = this.save();
    this.restore(before);
    for (const binding of written) {
      if (!scopes.some((s) => s.env.unit === binding.owner)) continue;
      // How often the callback runs is not known, but what it wrote to is not as it was.
      const model = this.modelOf(binding.identifier);
      const known = this.withDeclared(this.now(binding) ?? EMPTY, model);
      if (isObject(known)) this.set(binding, this.doubtful(known));
      if (!sync) this.assignedLater.add(binding);
    }
    this.restore(this.joinStates([this.save(), after], fn));
    return result;
  }

  // --- assignment ---

  private bind(name: ts.BindingName, value: Value, declared?: BoundModel): void {
    const { ts, ctx } = this;
    if (ts.isIdentifier(name)) {
      const binding = ctx.resolve(name);
      if (binding) this.write(binding, value);
      return;
    }
    const whole = this.withDeclared(value, declared);
    const taken: string[] = [];
    for (const [i, element] of name.elements.entries()) {
      if (!ts.isBindingElement(element)) continue;
      let part: Value;
      if (ts.isArrayBindingPattern(name))
        part = element.dotDotDotToken
          ? this.entriesFrom(whole, i, element)
          : this.entryAt(whole, i, element);
      else if (element.dotDotDotToken) part = this.without(whole, taken, element);
      else {
        const key = ts.isIdentifier(element.name)
          ? (element.propertyName ?? element.name)
          : element.propertyName;
        if (key && ts.isComputedPropertyName(key)) this.eval(key.expression);
        const text = key && propertyKey(ctx, key);
        if (text === undefined) part = this.dynamicProperty(whole, element);
        else {
          taken.push(text);
          part = this.property(whole, text, element, declared);
        }
      }
      part = this.withStep(part, 'destructuring');
      const { initializer } = element;
      if (initializer) {
        const fallback = this.maybe(element, () => this.eval(initializer));
        part = this.join(part, this.withStep(fallback, 'alias'), element);
      }
      this.bind(element.name, part);
    }
  }

  private entriesFrom(v: Value, start: number, node: ts.Node): Value {
    return v.length === undefined
      ? this.shuffled(v, node)
      : this.list([...(v.members?.values() ?? [])].slice(start), node);
  }

  /** The rest of an object after some properties were taken out. */
  private without(v: Value, taken: readonly string[], node: ts.Node): Value {
    if (!isObject(v)) return v;
    const members: Members = new Map(v.members);
    for (const key of taken)
      if (v.model) members.set(key, CLEAN);
      else members.delete(key);
    return asNew(this.object(members, v, node));
  }

  /** The left side of `=`, also a destructuring pattern. */
  private assign(target: ts.Expression, value: Value): void {
    const { ts, ctx } = this;
    const e = unwrap(ts, target);
    if (ts.isIdentifier(e)) {
      const binding = ctx.resolve(e);
      if (binding) {
        this.forgetPaths(binding, e.text);
        this.write(binding, this.withStep(value, 'alias'));
      }
    } else if (ts.isObjectLiteralExpression(e)) this.assignObjectPattern(e, value);
    else if (ts.isArrayLiteralExpression(e)) {
      for (const [i, item] of e.elements.entries())
        if (ts.isSpreadElement(item))
          this.assignPart(item.expression, this.entriesFrom(value, i, item));
        else if (!ts.isOmittedExpression(item)) this.assignPart(item, this.entryAt(value, i, item));
    } else this.assignMember(e, this.withStep(value, 'object_property'));
  }

  private assignObjectPattern(pattern: ts.ObjectLiteralExpression, value: Value): void {
    const { ts } = this;
    const taken: string[] = [];
    for (const p of pattern.properties) {
      if (ts.isSpreadAssignment(p)) this.assignPart(p.expression, this.without(value, taken, p));
      else if (ts.isShorthandPropertyAssignment(p)) {
        taken.push(p.name.text);
        let part = this.property(value, p.name.text, p);
        const { objectAssignmentInitializer: initializer } = p;
        if (initializer)
          part = this.join(
            part,
            this.maybe(p, () => this.eval(initializer)),
            p,
          );
        this.assignPart(p.name, part);
      } else if (ts.isPropertyAssignment(p)) {
        const key = propertyKey(this.ctx, p.name);
        if (key !== undefined) taken.push(key);
        this.assignPart(
          p.initializer,
          key === undefined ? this.dynamicProperty(value, p) : this.property(value, key, p),
        );
      }
    }
  }

  private assignPart(target: ts.Expression, value: Value): void {
    const { ts } = this;
    if (ts.isBinaryExpression(target) && target.operatorToken.kind === ts.SyntaxKind.EqualsToken) {
      const fallback = this.maybe(target, () => this.eval(target.right));
      this.assignPart(target.left, this.join(value, fallback, target));
      return;
    }
    const e = unwrap(ts, target);
    const binding = ts.isIdentifier(e) ? this.ctx.resolve(e) : undefined;
    if (binding) this.write(binding, this.withStep(value, 'destructuring'));
    else this.assign(target, value);
  }

  /** `request.body.email = value`: rebuilds the known value of `request`. */
  private assignMember(target: ts.Expression, value: Value): void {
    const { ctx } = this;
    const member = memberOf(ctx, unwrap(this.ts, target));
    if (!member) return;
    const base = this.eval(member.object);
    const written = unwrap(this.ts, target);
    if (this.ts.isElementAccessExpression(written)) this.eval(written.argumentExpression);
    const dotted = dottedName(ctx, target);
    if (dotted) this.forgetPaths(dotted.root && ctx.resolve(dotted.root), dotted.name);
    else if (member.name === undefined) this.touchNames(member.object, ['changed_in_place']);
    this.commit(member.object, base, this.withMember(base, member.name, value, target));
  }

  private withMember(v: Value, name: string | undefined, value: Value, node: ts.Node): Value {
    if (isList(v)) {
      const index = name !== undefined && /^\d+$/.test(name) ? Number(name) : undefined;
      if (index !== undefined && index === v.length) return this.added(v, value, node);
      // `list.length = 0`
      if (name !== undefined && index === undefined)
        return { ...this.doubtful(v), tracked: union(v.tracked, this.flatten(value, node)) };
      if (index === undefined || (v.length !== undefined && index > v.length))
        return this.added(this.shuffled(this.overwritten(v, value), node), value, node);
      return this.object(new Map(v.members).set(String(index), value), v, node);
    }
    if (v.box) return { ...this.doubtful(v), tracked: union(v.tracked, this.flatten(value, node)) };
    if (v.prints) return this.withPart(v, name ?? 'search', value, node);
    if (name !== undefined) {
      // `user.email = other()` keeps the field, but nobody knows if it is still the same value.
      const source =
        v.model && isBlank(value) && !value.clean
          ? this.ctx.readField(v.model, name, node)
          : undefined;
      const limits = marksOf(v.viaLimits, ['changed_in_place']);
      const kept = source ? { tracked: [trail(source, v.via ?? [], limits)] } : value;
      // a value written under an unknown key may have been under this one
      const loose =
        v.tracked.length > 0
          ? this.withStep({ tracked: v.tracked }, undefined, 'changed_in_place')
          : v;
      return this.object(
        new Map(v.members).set(name, kept),
        { ...v, tracked: loose.tracked },
        node,
      );
    }
    // any property may be the one that is written
    const guess = this.withStep(value, undefined, 'dynamic_key');
    const members = [...(v.members ?? [])].map(([key, m]): [string, Value] => {
      const kept = this.withStep(m, undefined, 'dynamic_key');
      return [key, isBlank(guess) ? kept : this.join(kept, guess, node)];
    });
    const rest: Value = {
      ...v,
      tracked: union(v.tracked, this.flatten(value, node)),
      viaLimits: v.model && marksOf(v.viaLimits, ['changed_in_place']),
      doubt: marksOf(v.doubt, ['changed_in_place']),
    };
    return this.object(new Map(members), rest, node);
  }

  // --- expressions ---

  private eval(e: ts.Expression): Value {
    const { ts } = this;
    if (ts.isIdentifier(e)) return this.read(e);
    if (ts.isParenthesizedExpression(e) || ts.isNonNullExpression(e) || ts.isSatisfiesExpression(e))
      return this.eval(e.expression);
    if (ts.isAwaitExpression(e)) return this.withDeclared(this.eval(e.expression), this.modelOf(e));
    if (ts.isAsExpression(e) || ts.isTypeAssertionExpression(e)) {
      const value = this.eval(e.expression);
      const declared = this.modelOf(e);
      // a cast to another model wins over the alias; a cast to anything else changes no value
      return declared && value.model && value.model.entity !== declared.entity
        ? { tracked: [], model: declared }
        : this.withStep(
            this.withDeclared(value, declared),
            undefined,
            ...(isBlank(value) ? this.touchedLimits(e.expression) : []),
          );
    }
    if (
      ts.isLiteralExpression(e) ||
      e.kind === ts.SyntaxKind.NullKeyword ||
      e.kind === ts.SyntaxKind.TrueKeyword ||
      e.kind === ts.SyntaxKind.FalseKeyword
    )
      return CLEAN;
    if (e.kind === ts.SyntaxKind.ThisKeyword)
      return this.readBinding(this.path(undefined, 'this', e), this.modelOf(e));
    if (ts.isPropertyAccessExpression(e) || ts.isElementAccessExpression(e)) return this.access(e);
    if (ts.isCallExpression(e)) return this.call(e);
    if (ts.isNewExpression(e)) return this.construct(e);
    if (ts.isObjectLiteralExpression(e)) return this.objectLiteral(e);
    if (ts.isArrayLiteralExpression(e)) return this.arrayLiteral(e);
    if (ts.isTemplateExpression(e)) return this.text(e.templateSpans.map((s) => s.expression));
    if (ts.isTaggedTemplateExpression(e)) {
      if (!ts.isTemplateExpression(e.template)) return EMPTY;
      const passed = e.template.templateSpans.map(
        ({ expression }) => [expression, this.eval(expression)] as const,
      );
      const result = passed.map(([, v]) => this.scalar(v, e, 'template', 'opaque_call').tracked);
      this.touch(passed, this.calledName(e.tag));
      return { tracked: union(...result) };
    }
    if (ts.isBinaryExpression(e)) return this.binary(e);
    if (ts.isConditionalExpression(e)) {
      this.eval(e.condition);
      const before = this.save();
      const yes = this.eval(e.whenTrue);
      const after = this.save();
      this.restore(before);
      const no = this.eval(e.whenFalse);
      this.restore(this.joinStates([after, this.save()], e));
      return this.join(yes, no, e);
    }
    if (this.isFunction(e)) {
      this.defer(e);
      return EMPTY;
    }
    if (ts.isClassExpression(e)) {
      this.classBody(e);
      return EMPTY;
    }
    if (ts.isDeleteExpression(e)) {
      this.assignMember(unwrap(ts, e.expression), CLEAN);
      return CLEAN;
    }
    if (ts.isPrefixUnaryExpression(e)) {
      const value = this.eval(e.operand);
      if (e.operator === ts.SyntaxKind.ExclamationToken) return CLEAN;
      return e.operator === ts.SyntaxKind.TildeToken ? this.partOf(value, e) : value;
    }
    if (ts.isTypeOfExpression(e) || ts.isVoidExpression(e)) {
      this.eval(e.expression);
      return CLEAN;
    }
    this.children(e);
    return EMPTY;
  }

  /** JSX and other syntax that no value is followed through: only the calls inside matter. */
  private children(node: ts.Node): void {
    this.ctx.tick();
    this.ts.forEachChild(node, (child) => {
      if (this.ts.isTypeNode(child)) return;
      if (this.ts.isExpression(child)) this.eval(child);
      else this.children(child);
    });
  }

  private access(e: ts.PropertyAccessExpression | ts.ElementAccessExpression): Value {
    const { ts, ctx } = this;
    const value = this.eval(e.expression);
    const name = memberOf(ctx, e)?.name;
    if (ts.isElementAccessExpression(e)) this.eval(e.argumentExpression);
    const result =
      name === undefined
        ? this.dynamicProperty(value, e)
        : this.property(value, name, e, this.modelOf(e.expression));
    const declared = this.modelOf(e);
    if (!declared || !isBlank(result) || result.clean) return result;
    // `order.user` with a declared type: kept like a variable, so a change of it is not lost
    const dotted = dottedName(ctx, e);
    const root = dotted?.root && ctx.resolve(dotted.root);
    if (!dotted || (dotted.root && !root)) return this.withDeclared(result, declared);
    const place = this.path(root, dotted.name, e);
    this.pathOf.set(e, place);
    const limits = this.touchedLimits(e);
    if (limits.length > 0 && isBlank(this.now(place) ?? EMPTY)) {
      const model = asNew({ tracked: [], model: declared });
      this.store(place, this.withStep(model, undefined, ...limits));
    }
    const later = root && this.assignedLater.has(root) ? (['crosses_function'] as const) : [];
    return this.withStep(this.readBinding(place, declared), undefined, ...later);
  }

  private arrayLiteral(e: ts.ArrayLiteralExpression): Value {
    const entries: Value[] = [];
    let exact = true;
    for (const item of e.elements) {
      const v = this.ts.isSpreadElement(item)
        ? this.eval(item.expression)
        : this.promiseOr(this.eval(item), item);
      if (!this.ts.isSpreadElement(item)) entries.push(v);
      else if (isList(v)) {
        for (const one of this.entriesOf(v)) entries.push(one);
        exact &&= v.length !== undefined;
      } else {
        entries.push(this.each(v, item));
        exact = false;
      }
    }
    const list = this.list(entries, e);
    return exact ? list : this.shuffled(list, e);
  }

  /** A promise of a model is no model yet. It is remembered for `Promise.all`. */
  private promiseOr(v: Value, e: ts.Expression): Value {
    if (!isBlank(v) || v.clean || this.isFunction(e)) return v;
    const promised = this.modelOf(this.ts.factory.createAwaitExpression(e));
    return promised ? { ...v, promised } : v;
  }

  /** What `await` gives for a promise or a list of them. */
  private settled(v: Value, node: ts.Node): Value {
    if (v.promised) return asNew({ tracked: [], model: v.promised });
    if (v.box !== 'list') return v;
    const members = new Map([...(v.members ?? [])].map(([k, m]) => [k, this.settled(m, node)]));
    const element = v.element && this.settled(v.element, node);
    return this.object(members, { ...sameEntries(v), element, sealed: undefined }, node);
  }

  private objectLiteral(e: ts.ObjectLiteralExpression): Value {
    const { ts, ctx } = this;
    let members: Members = new Map();
    let rest: Value = EMPTY;
    for (const p of e.properties) {
      if (p.name && ts.isComputedPropertyName(p.name)) this.eval(p.name.expression);
      if (ts.isSpreadAssignment(p)) {
        const v = this.listed(this.withStep(this.eval(p.expression), 'spread'), p);
        const { model } = v;
        if (isBlank(v) && !v.clean) {
          // `{ email: user.email, ...changes }`: the unknown part may bring its own e-mail
          rest = this.withStep(rest, undefined, 'possibly_masked');
          for (const [key, m] of members)
            members.set(key, this.withStep(m, undefined, 'possibly_masked'));
        }
        if (model && !isList(v)) {
          // a property written before the spread is replaced when the model has one of that name
          for (const key of [...members.keys()])
            if (ctx.readField(model, key, p)) members.delete(key);
          if (rest.model) {
            rest = { tracked: this.flatten({ ...rest, members }, p) };
            members = new Map();
          }
          rest = { ...rest, model, via: v.via, viaLimits: v.viaLimits };
        }
        if (isList(v) || v.box || v.prints)
          rest = { ...rest, tracked: union(rest.tracked, this.flatten(v, p)) };
        else {
          rest = { ...rest, tracked: union(rest.tracked, v.tracked) };
          for (const [key, member] of v.members ?? []) members.set(key, member);
        }
      } else if (ts.isPropertyAssignment(p) || ts.isShorthandPropertyAssignment(p)) {
        const shorthand = ts.isShorthandPropertyAssignment(p);
        const value = this.withStep(
          this.eval(shorthand ? p.name : p.initializer),
          'object_property',
        );
        const key = propertyKey(ctx, p.name);
        if (key !== undefined) {
          members.set(key, value);
          if (rest.tracked.length > 0)
            rest = { ...rest, tracked: this.doubtful({ tracked: rest.tracked }).tracked };
        } else {
          rest = this.withMember({ ...rest, members }, undefined, value, p);
          members = new Map(rest.members);
        }
      } else {
        this.defer(p);
        // a method under a computed key can be `[Symbol.toPrimitive]`
        members.set(propertyKey(ctx, p.name) ?? 'toString', EMPTY);
      }
    }
    return asNew(this.object(members, rest, e));
  }

  /** Text built from parts. */
  private text(parts: readonly ts.Expression[]): Value {
    const values = parts.map((part) => this.inText(this.eval(part), part));
    return { tracked: union(...values.map((v) => this.withStep(v, 'template').tracked)) };
  }

  private binary(e: ts.BinaryExpression): Value {
    const { SyntaxKind } = this.ts;
    const operator = e.operatorToken.kind;
    if (operator === SyntaxKind.PlusToken) {
      // Long concatenations are deep trees: walk the left side in a loop.
      const parts: ts.Expression[] = [];
      let left: ts.Expression = e;
      while (this.ts.isBinaryExpression(left) && left.operatorToken.kind === operator) {
        parts.push(left.right);
        left = left.left;
      }
      parts.push(left);
      return this.text(parts.reverse());
    }
    if (operator === SyntaxKind.EqualsToken) {
      const value = this.eval(e.right);
      this.assign(e.left, value);
      return value;
    }
    const right = (): Value => this.maybe(e, () => this.eval(e.right));
    if (operator >= SyntaxKind.FirstAssignment && operator <= SyntaxKind.LastAssignment) {
      const value = this.compound(e, operator, right);
      this.assign(e.left, value);
      return value;
    }
    const left = this.eval(e.left);
    switch (operator) {
      case SyntaxKind.CommaToken:
        return this.eval(e.right);
      case SyntaxKind.AmpersandAmpersandToken:
        // the left side is the result only when it is empty
        return right();
      case SyntaxKind.BarBarToken:
      case SyntaxKind.QuestionQuestionToken:
        return this.join(left, right(), e);
      case SyntaxKind.MinusToken:
      case SyntaxKind.AsteriskToken:
      case SyntaxKind.AsteriskAsteriskToken:
      case SyntaxKind.SlashToken:
      case SyntaxKind.PercentToken:
      case SyntaxKind.AmpersandToken:
      case SyntaxKind.BarToken:
      case SyntaxKind.CaretToken:
      case SyntaxKind.LessThanLessThanToken:
      case SyntaxKind.GreaterThanGreaterThanToken:
      case SyntaxKind.GreaterThanGreaterThanGreaterThanToken:
        return this.partOf(this.join(left, this.eval(e.right), e), e);
      default:
        this.eval(e.right);
        return CLEAN;
    }
  }

  /** `Number(phone) % 100`: something of the value is left, nobody knows how much. */
  private partOf(v: Value, node: ts.Node): Value {
    return this.scalar(v, node, undefined, 'container_element');
  }

  private compound(e: ts.BinaryExpression, operator: ts.SyntaxKind, right: () => Value): Value {
    const { SyntaxKind } = this.ts;
    if (operator === SyntaxKind.PlusEqualsToken) return this.text([e.left, e.right]);
    const left = this.eval(e.left);
    const added = right();
    const isAnd = operator === SyntaxKind.AmpersandAmpersandEqualsToken;
    if (
      !isAnd &&
      operator !== SyntaxKind.BarBarEqualsToken &&
      operator !== SyntaxKind.QuestionQuestionEqualsToken
    )
      return this.partOf(this.join(left, added, e), e);
    // Both values stay possible. `email &&= '***'` is a way to mask, so the old one is in doubt.
    const masks = isAnd || this.flatten(added, e).length === 0;
    return this.join(masks ? this.withStep(left, undefined, 'possibly_masked') : left, added, e);
  }

  // --- calls ---

  private isFunction(e: ts.Node): e is ts.ArrowFunction | ts.FunctionExpression {
    return this.ts.isArrowFunction(e) || this.ts.isFunctionExpression(e);
  }

  private argument(e: ts.Expression): Value {
    return this.ts.isSpreadElement(e) ? this.each(this.eval(e.expression), e) : this.eval(e);
  }

  private functionOf(e: ts.Expression): ts.ArrowFunction | ts.FunctionExpression | undefined {
    const value = unwrap(this.ts, e);
    return this.isFunction(value) ? value : undefined;
  }

  /** Arguments of a call. Functions among them are read by `callbacks`, not here. */
  private arguments(args: readonly ts.Expression[]): readonly Value[] {
    const values = args.map((a) => (this.functionOf(a) ? EMPTY : this.argument(a)));
    // `log(payload, redact(payload))`: the later argument may have changed the earlier one
    return args.length < 2 ? values : values.map((v, i) => this.refreshed(args[i], v));
  }

  /** The value of a variable after something else ran. */
  private refreshed(e: ts.Expression | undefined, known: Value): Value {
    if (!e || !isObject(known) || !this.ts.isIdentifier(unwrap(this.ts, e))) return known;
    const now = this.eval(e);
    return isObject(now) ? now : known;
  }

  /**
   * The name in `KNOWN_FUNCTIONS` that a called expression certainly stands for: a global that the
   * file does not declare, or an import from the right module of Node.js.
   */
  private knownName(callee: ts.Expression): string | undefined {
    const { ts, ctx } = this;
    const dotted = dottedName(ctx, callee);
    if (!dotted?.root) return undefined;
    const binding = ctx.resolve(dotted.root);
    const rest = dotted.name.slice(dotted.root.text.length);
    let name: string | undefined;
    if (binding === undefined) name = dotted.name.startsWith('util.') ? undefined : dotted.name;
    else if (binding.kind === 'import') {
      const { parent } = binding.identifier;
      let node: ts.Node = parent;
      while (!ts.isImportDeclaration(node) && !ts.isSourceFile(node)) node = node.parent;
      if (!ts.isImportDeclaration(node) || !ts.isStringLiteral(node.moduleSpecifier))
        return undefined;
      const module = node.moduleSpecifier.text;
      const exported = ts.isImportSpecifier(parent)
        ? (parent.propertyName ?? parent.name).text
        : 'default';
      const whole = exported === 'default' ? rest : `.${exported}${rest}`;
      for (const [space, modules] of Object.entries(MODULES))
        // `import util from 'util'` is the space itself, `import { Buffer } from 'buffer'` is in it
        if (modules.includes(module)) name = space === 'util' ? `util${whole}` : whole.slice(1);
    }
    return name !== undefined && Object.hasOwn(KNOWN_FUNCTIONS, name) ? name : undefined;
  }

  /** True when every argument has the shape that the known operation was described for. */
  private fits(form: Form, args: readonly ts.Expression[], values: readonly Value[]): boolean {
    return args.every((arg, i) => {
      const letter = letterOf(form, i);
      const value = values[i] ?? EMPTY;
      if (this.ts.isSpreadElement(arg)) return form.endsWith('*') && i >= form.length - 2;
      const isFunction = localFunction(this.ctx, arg) !== undefined;
      switch (letter) {
        case 'd':
          return !isFunction;
        case 'e':
          return true;
        case 'c':
          return isFunction || isBlank(value);
        case 'n':
          return !isFunction && (value.clean === true || this.isPlain(arg));
        default:
          return false;
      }
    });
  }

  /** `{ depth: 2 }`: an object written out without anything that could run. */
  private isPlain(e: ts.Expression): boolean {
    const { ts } = this;
    const value = unwrap(ts, e);
    return (
      ts.isObjectLiteralExpression(value) &&
      value.properties.every(
        (p) =>
          ts.isPropertyAssignment(p) &&
          (ts.isLiteralExpression(p.initializer) ||
            p.initializer.kind === ts.SyntaxKind.TrueKeyword ||
            p.initializer.kind === ts.SyntaxKind.FalseKeyword ||
            p.initializer.kind === ts.SyntaxKind.NullKeyword),
      )
    );
  }

  private call(e: ts.CallExpression): Value {
    const { ts, ctx } = this;
    ctx.tick();
    const callee = unwrap(ts, e.expression);
    const args = e.arguments;
    if (this.isFunction(callee)) {
      const result = this.inline(callee, this.arguments(args), true);
      if (result === undefined) this.noteWrites(callee);
      return result ?? EMPTY;
    }

    const sink = this.sinkOf(e);
    const member = memberOf(ctx, callee);
    let receiver = EMPTY;
    if (member) receiver = this.eval(member.object);
    else if (!ts.isIdentifier(callee)) this.eval(callee);
    if (ts.isElementAccessExpression(callee)) this.eval(callee.argumentExpression);
    const values = this.arguments(args);

    if (sink) {
      const skipped = args.length - sink.payload.length;
      sink.payload.forEach((arg, i) => {
        this.report(sink, values[i + skipped] ?? EMPTY, arg, e);
        // `logger.debug(() => text)`
        const fn = this.functionOf(arg);
        const returned = fn && this.inline(fn, [], false);
        if (returned) this.report(sink, returned, arg, e, 'crosses_function');
      });
      return EMPTY;
    }

    // `user.then()` is a method of the user, `load().then(…)` is one of a promise
    const isPromise =
      member !== undefined &&
      ['then', 'catch', 'finally'].includes(member.name ?? '') &&
      (isBlank(receiver) || ts.isCallExpression(unwrap(ts, member.object)));
    if (isPromise) receiver = this.settled(this.promiseOr(receiver, member.object), e);
    const known = this.knownName(callee);
    const isThis = member && unwrap(ts, member.object).kind === ts.SyntaxKind.ThisKeyword;
    const kind = isPromise ? 'unknown' : kindOf(receiver);
    let form = formOf(KNOWN_FUNCTIONS, known);
    if (!form && member && !isThis && kind !== 'object')
      form = formOf(KNOWN_METHODS[kind], member.name);

    let result: Value | undefined;
    if (form !== undefined && this.fits(form, args, values)) {
      const callback = this.callbacks(e, form, known, member, receiver, values);
      // `users.sort((a, b) => …)` can write to the users it compares
      if (callback ?? form.includes('c')) receiver = this.refreshed(member?.object, receiver);
      if (known !== undefined) result = this.knownFunction(e, known, values, callback);
      else if (member?.name !== undefined)
        result = this.method(e, member.object, member.name, receiver, values, callback);
      // `queue.push(user)`: whatever the object is, it has the user now
      if (known === undefined && kind === 'unknown')
        this.touch(this.pairs(args, values), this.calledName(callee));
    }
    result ??= this.unknownCall(e, callee, member, receiver, values);
    return this.withDeclared(result, this.modelOf(e));
  }

  private pairs(
    args: readonly ts.Expression[],
    values: readonly Value[],
  ): (readonly [ts.Expression, Value])[] {
    return args
      .map((arg, i) => [arg, values[i] ?? EMPTY] as const)
      .filter(([arg]) => localFunction(this.ctx, arg) === undefined);
  }

  /** Reads the callbacks of a known operation; the value is what they return. */
  private callbacks(
    call: ts.CallExpression,
    form: Form,
    known: string | undefined,
    member: Member | undefined,
    receiver: Value,
    values: readonly Value[],
  ): Value | undefined {
    const method = known === undefined ? (member?.name ?? '') : '';
    const [first = EMPTY] = values;
    let passed = EMPTY;
    let params: readonly Value[] = [];
    if (known === 'Array.from') passed = this.each(first, call);
    else if (known !== undefined) params = [CLEAN, (passed = first)];
    else if (ITERATES.has(method))
      passed = receiver.box === 'keyed' ? this.valuesOf(receiver, call) : this.each(receiver, call);
    else if (method === 'then') passed = receiver;
    else if (form.includes('e')) passed = this.withStep(receiver, undefined, 'possibly_masked');
    const item = this.withStep(passed, 'argument');
    // the list itself is the last thing a callback gets
    if (method.startsWith('reduce')) params = [values[1] ?? item, item, CLEAN, receiver];
    else if (/sort/i.test(method)) params = [item, item];
    else if (receiver.box === 'keyed') params = [item, receiver.keys ?? EMPTY, receiver];
    else if (params.length === 0) params = [item, CLEAN, ITERATES.has(method) ? receiver : CLEAN];

    const holder = known === undefined ? member?.object : call.arguments[0];
    const holding = known === undefined ? receiver : first;
    let result: Value | undefined;
    for (const [i, arg] of call.arguments.entries()) {
      const letter = letterOf(form, i);
      const value = values[i] ?? EMPTY;
      if (letter !== 'c' && letter !== 'e') continue;
      const fn = this.functionOf(arg);
      const returned = fn && this.inline(fn, params, method !== 'then' && method !== 'catch');
      if (returned) result = result ? this.join(result, returned, arg) : returned;
      else if (value.clean || (letter === 'e' && !isBlank(value))) continue;
      else if (holder) this.handOver(arg, [holder, holding], passed);
    }
    return result;
  }

  /** `users.forEach(maskUser)`, or a callback of module code, which is a unit of its own. */
  private handOver(
    arg: ts.Expression,
    holder: readonly [ts.Expression, Value],
    passed: Value,
  ): void {
    if (this.knownName(arg) !== undefined) return;
    const name = this.calledName(arg);
    const masks = name !== undefined && isMask(name);
    const fn = localFunction(this.ctx, arg);
    const all = [holder, [arg, passed]] as const;
    if (!fn) {
      this.touch(all, name, ...(masks ? (['possibly_masked'] as const) : []));
      return;
    }
    if (this.functionOf(arg)) this.noteWrites(fn);
    else this.reportCallee(fn, [passed]);
    if (this.changedParameters(fn).size > 0)
      this.touch(all, name, ...(masks ? (['possibly_masked'] as const) : []));
  }

  /** A call that says nothing about itself: everything it got may have changed. */
  private unknownCall(
    e: ts.CallExpression,
    callee: ts.Expression,
    member: Member | undefined,
    receiver: Value,
    values: readonly Value[],
  ): Value {
    const args = e.arguments;
    const name = this.calledName(callee);
    const passed = this.pairs(args, values);
    // what a callback returns is in the hands of the call too: `mask(() => user)`
    const returned = this.unknownCallbacks(args);
    if (returned) passed.push([callee, returned]);
    const given = returned ? [...values, returned] : values;
    if (member) passed.push([member.object, receiver]);
    const own = member ? member.name : name;
    if (own !== undefined && isMask(own)) {
      const masked = this.opaque(e, receiver, given, 'possibly_masked');
      // `maskUser(user)` and `user.mask()` may work on the object itself
      this.touch(passed, name, 'possibly_masked');
      return masked;
    }
    const fn = localFunction(this.ctx, callee);
    if (fn) {
      this.reportCallee(fn, values);
      const result = this.opaque(e, receiver, given, 'crosses_function');
      const changed = this.changedParameters(fn);
      const shifted = args.some((arg) => this.ts.isSpreadElement(arg));
      const written = args
        .map((arg, i) => [arg, values[i] ?? EMPTY] as const)
        .filter((_, i) => changed.has(i) || (shifted && changed.size > 0));
      if (written.length > 0) this.touch(written, name);
      return result;
    }
    const result = this.opaque(e, receiver, given, 'opaque_call');
    this.touch(passed, name);
    return result;
  }

  /** Functions given to a call that may run them at any time, with anything. */
  private unknownCallbacks(args: readonly ts.Expression[]): Value | undefined {
    let result: Value | undefined;
    for (const arg of args) {
      const fn = this.functionOf(arg);
      if (!fn) continue;
      const returned = this.inline(fn, [], false);
      if (returned) result = result ? this.join(result, returned, arg) : returned;
      else this.noteWrites(fn);
    }
    return result;
  }

  /** What a callback makes of `item`, when only its name is known. */
  private mapped(
    e: ts.CallExpression,
    by: ts.Expression | undefined,
    item: Value,
    callback: Value | undefined,
  ): Value {
    if (callback) return callback;
    if (!by) return item;
    const known = this.knownName(by);
    if (known !== undefined && NO_VALUES.has(known)) return CLEAN;
    if (known !== undefined && SAME_VALUE.has(known)) return this.scalar(item, e, 'argument');
    const name = this.calledName(by);
    const limit =
      name !== undefined && isMask(name)
        ? 'possibly_masked'
        : localFunction(this.ctx, by)
          ? 'crosses_function'
          : 'opaque_call';
    return this.scalar(item, e, 'argument', limit);
  }

  /** The result of a function in `KNOWN_FUNCTIONS`. */
  private knownFunction(
    e: ts.CallExpression,
    name: string,
    values: readonly Value[],
    callback: Value | undefined,
  ): Value | undefined {
    const [first = EMPTY, second] = values;
    // a replacer or a reviver can leave fields out
    const changes = e.arguments[1] !== undefined && second?.clean !== true;
    if (name === 'JSON.stringify') {
      const kept = changes ? first : this.inJson(first, e.arguments[0] ?? e);
      const text = this.scalar(kept, e.arguments[0] ?? e, 'argument');
      return changes
        ? this.withStep(text, undefined, 'possibly_masked')
        : { ...text, json: this.withStep(kept, 'argument') };
    }
    if (name === 'JSON.parse') {
      const value = first.json
        ? this.copyOf(first.json)
        : this.scalar(first, e, 'argument', 'opaque_call');
      return changes ? this.withStep(value, undefined, 'possibly_masked') : value;
    }
    if (name === 'structuredClone') return this.withStep(this.copyOf(first), 'argument');
    if (name === 'Object.assign') return this.objectAssign(e, values);
    if (NO_VALUES.has(name)) return CLEAN;
    if (name === 'Object.values' || name === 'Object.entries')
      return this.withStep(
        name === 'Object.values'
          ? this.propertiesOf(first, e)
          : this.pairsOf(this.listed(first, e), e),
        'argument',
      );
    if (name === 'Object.fromEntries')
      return asNew(this.object(new Map(), this.scalar(first, e, 'argument'), e));
    if (name === 'Array.from') {
      if (changes)
        return this.listOf(this.mapped(e, e.arguments[1], this.each(first, e), callback), false, e);
      const list = isList(first) ? first : this.listOf(this.each(first, e), false, e);
      return this.withStep({ ...sameEntries(list), sealed: undefined }, 'argument');
    }
    if (PROMISES.has(name)) {
      const [promise] = e.arguments;
      const value = this.settled(promise ? this.promiseOr(first, promise) : first, e);
      const entry = name.endsWith('race') || name.endsWith('any') ? this.one(value, e) : value;
      if (!name.endsWith('allSettled') || !isList(value)) return this.withStep(entry, 'argument');
      const wrap = (v: Value): Value => asNew(this.object(new Map([['value', v]]), EMPTY, e));
      const members = new Map([...(value.members ?? [])].map(([k, m]) => [k, wrap(m)]));
      const rest = { ...value, element: value.element && wrap(value.element) };
      return this.withStep(this.object(members, rest, e), 'argument');
    }
    if (SAME_OBJECT.has(name)) return this.withStep(first, 'argument');
    if (SAME_VALUE.has(name))
      return {
        tracked: union(
          ...values.map((v) => {
            const shown = name.startsWith('util.')
              ? this.scalar(
                  v,
                  e,
                  undefined,
                  ...(this.writesItself(v) ? (['container_element'] as const) : []),
                )
              : this.inText(v, e);
            return this.scalar(shown, e, 'argument').tracked;
          }),
        ),
      };
    return undefined;
  }

  // --- values as text ---

  /** A `toJSON` or `toString` of its own can write anything. */
  private writesItself(v: Value): boolean {
    return [...(v.members?.keys() ?? [])].some((key) => OWN_TEXT.has(key));
  }

  /** The part of a closed object that can be listed: properties somebody added to it. */
  private listed(v: Value, node: ts.Node): Value {
    if (!v.sealed) return v;
    const added = [...(v.members ?? [])].filter(
      ([key]) => v.sealed === 'error' && !HIDDEN.has(key),
    );
    const loose = this.scalar({ tracked: v.tracked }, node, undefined, 'container_element');
    return asNew(this.object(new Map(added), loose, node));
  }

  /** What `JSON.stringify` keeps of a value. */
  private inJson(v: Value, node: ts.Node): Value {
    if (!isObject(v)) return v;
    this.ctx.tick();
    if (v.sealed) return this.inJson(this.listed(v, node), node);
    if (v.prints) return this.scalar(v, node);
    if (this.writesItself(v)) return this.scalar(v, node, undefined, 'container_element');
    const members = v.members && new Map([...v.members].map(([k, m]) => [k, this.inJson(m, node)]));
    return { ...v, members, element: v.element && this.inJson(v.element, node) };
  }

  /** What `String` and a template keep of a value: an object without its own text is only a label. */
  private inText(v: Value, node: ts.Node): Value {
    if (!isObject(v)) return v;
    this.ctx.tick();
    if (v.prints) return this.scalar(v, node);
    if (v.sealed === 'error') return v.members?.get('message') ?? EMPTY;
    if (v.sealed) return this.scalar(this.listed(v, node), node, undefined, 'container_element');
    if (isList(v) && !this.writesItself(v)) {
      const entries = this.entriesOf(v).map((entry) => this.inText(entry, node).tracked);
      return { tracked: union(v.tracked, ...entries) };
    }
    return this.scalar(v, node, undefined, 'opaque_call');
  }

  /** What leaves with a request or a log entry. How a library writes a `Map` is not known. */
  private sent(v: Value, kind: SinkCall['kind'], node: ts.Node): Value {
    if (kind === 'console' || !isObject(v)) return v;
    this.ctx.tick();
    const unclear = kind === 'http' ? 'error' : 'wire';
    if (v.sealed === 'collection' || v.sealed === unclear || this.writesItself(v))
      return this.scalar(v, node, undefined, 'container_element');
    if (v.sealed || v.prints) return v;
    const members =
      v.members && new Map([...v.members].map(([k, m]) => [k, this.sent(m, kind, node)]));
    return { ...v, members, element: v.element && this.sent(v.element, kind, node) };
  }

  private copyOf(v: Value): Value {
    const members = v.members && new Map([...v.members].map(([k, m]) => [k, this.copyOf(m)]));
    return { ...asNew(v), members, element: v.element && this.copyOf(v.element) };
  }

  /** A call whose body was not read: the result may hold anything that went in. */
  private opaque(
    e: ts.Expression,
    receiver: Value,
    values: readonly Value[],
    limit: FlowLimit,
  ): Value {
    const parts = values.map((v) => this.scalar(v, e, 'argument', limit).tracked);
    return { tracked: union(this.scalar(receiver, e, undefined, limit).tracked, ...parts) };
  }

  /** Methods of strings, arrays and containers. `undefined`: the name says nothing. */
  private method(
    e: ts.CallExpression,
    object: ts.Expression,
    name: string,
    receiver: Value,
    values: readonly Value[],
    callback: Value | undefined,
  ): Value | undefined {
    const [argument] = e.arguments;
    const key = argument && elementKey(this.ctx, argument);
    if (ADDS.has(name)) return this.addTo(e, object, name, key, receiver, values);
    if (ANSWERS.has(name)) return CLEAN;
    if (name === 'map' || name === 'flatMap') {
      const item = this.each(receiver, e);
      const entry = this.mapped(e, argument, item, callback);
      const list = this.listOf(name === 'flatMap' ? this.each(entry, e) : entry, false, e);
      return receiver.sealed ? iterator(list) : list;
    }
    if (name === 'then') return this.mapped(e, argument, receiver, callback);
    // `finally` passes the value on, whatever its callback returns
    if (name === 'finally') return receiver;
    if (name === 'catch') return callback ? this.join(receiver, callback, e) : receiver;
    if (name.startsWith('reduce') && callback) return this.join(callback, values[1] ?? EMPTY, e);
    if (receiver.box === 'keyed') {
      const known = this.mapMethod(e, object, name, key, receiver);
      if (known) return known;
    }
    if (isList(receiver)) {
      const known = this.listMethod(e, object, name, key, receiver, values);
      if (known) return known;
    }
    if (name === 'toString' && receiver.prints) return this.scalar(receiver, e);
    if (isObject(receiver)) return undefined;
    if (name === 'replace' || name === 'replaceAll') {
      // `template.replace('{email}', user.email)`
      const inserted = this.withStep(this.inText(values[1] ?? EMPTY, e), 'template');
      const cut = this.withStep(receiver, undefined, 'possibly_masked');
      return { tracked: union(cut.tracked, inserted.tracked) };
    }
    if (isBlank(receiver)) return receiver.clean || ITERATES.has(name) ? EMPTY : undefined;
    if (CUTS.has(name)) return this.withStep(receiver, undefined, 'possibly_masked');
    if (name === 'concat')
      return { tracked: union(receiver.tracked, ...values.map((v) => this.inText(v, e).tracked)) };
    // `email.split('@')[1]` is a part, and nobody knows which
    if (name === 'split')
      return this.listOf(this.withStep(receiver, undefined, 'container_element'), true, e);
    // the rest of the methods of a text write it in another way
    return { tracked: receiver.tracked };
  }

  private mapMethod(
    e: ts.CallExpression,
    object: ts.Expression,
    name: string,
    key: string | undefined,
    receiver: Value,
  ): Value | undefined {
    switch (name) {
      case 'get':
        return this.entryFor(receiver, key, e);
      case 'getAll':
        return this.listOf(this.entryFor(receiver, key, e), false, e);
      case 'values':
        return iterator(this.listOf(this.valuesOf(receiver, e), this.isMixed(receiver), e));
      case 'keys':
        return iterator(this.listOf(receiver.keys ?? EMPTY, false, e));
      case 'entries':
        return iterator(this.listOf(this.each(receiver, e), true, e));
      case 'delete': {
        const members = new Map(receiver.members);
        const known = key !== undefined && members.delete(key);
        // without the key in sight any entry may be the deleted one
        const rest = known ? receiver : this.doubtful(receiver);
        const element = receiver.element && this.doubtful(receiver.element);
        const left = known ? members : (rest.members ?? members);
        this.commit(object, receiver, this.object(left, { ...rest, element }, e));
        return CLEAN;
      }
      case 'clear':
        this.commit(object, receiver, {
          ...receiver,
          members: new Map(),
          element: undefined,
          keys: undefined,
        });
        return CLEAN;
      case 'toString':
        return receiver.prints ? this.scalar(receiver, e) : CLEAN;
      default:
        return undefined;
    }
  }

  private listMethod(
    e: ts.CallExpression,
    object: ts.Expression,
    name: string,
    key: string | undefined,
    receiver: Value,
    values: readonly Value[],
  ): Value | undefined {
    if (name === 'keys')
      return iterator(this.listOf(receiver.sealed ? this.each(receiver, e) : CLEAN, false, e));
    if (name === 'values') return iterator(sameEntries(receiver));
    if (name === 'entries') return iterator(this.pairsOf(receiver, e));
    // of a set
    if (name === 'delete' || name === 'clear') {
      const empty = this.object(new Map(), { tracked: [], box: 'list', refs: receiver.refs }, e);
      this.commit(object, receiver, name === 'clear' ? empty : this.doubtful(receiver));
      return CLEAN;
    }
    if (name === 'join' || name === 'toString') return this.inText(receiver, e);
    if (name === 'concat') {
      const added = values.flatMap((v) => (isList(v) && !v.sealed ? this.entriesOf(v) : [v]));
      return this.shuffled(this.list([...this.entriesOf(receiver), ...added], e), e);
    }
    if (name === 'at' && key !== undefined) return this.entryAt(receiver, Number(key), e);
    if (ONE_OF_LIST.has(name)) {
      const entry = this.one(receiver, e);
      if (name === 'pop' || name === 'shift')
        this.commit(object, receiver, this.doubtful(this.shuffled(receiver, e)));
      return entry;
    }
    if (!SAME_LIST.has(name)) return undefined;

    let list = this.shuffled(receiver, e);
    // a part of the list: the value may be in the other part
    const [argument] = e.arguments;
    const all = !argument || this.knownName(argument) === 'Boolean';
    const some =
      all || !this.isMixed(receiver) ? list : this.withStep(list, undefined, 'container_element');
    if (name === 'filter')
      // entries of an object: the filter may have dropped the sensitive ones
      return !receiver.model && this.flatten(receiver, e).some((t) => this.wholes.has(t.source))
        ? sameEntries(this.withStep(list, undefined, 'possibly_masked'))
        : sameEntries(some);
    if (name === 'flat') {
      const entries = this.entriesOf(list).map((entry) => this.each(entry, e));
      return this.listOf(this.joinAll(entries, e), true, e);
    }
    if (name === 'slice') return sameEntries(some);
    if (name.startsWith('to')) return sameEntries(list);
    const taken = sameEntries(some);
    if (name !== 'sort' && name !== 'reverse') list = this.doubtful(list);
    const extra = name === 'splice' ? values.slice(2) : name === 'fill' ? values.slice(0, 1) : [];
    for (const v of extra) list = this.added(list, v, e);
    this.commit(object, receiver, list);
    return name === 'splice' ? taken : list;
  }

  /** `list.push(value)`, `params.append('email', value)`: the value is now in the receiver. */
  private addTo(
    e: ts.CallExpression,
    object: ts.Expression,
    name: string,
    key: string | undefined,
    receiver: Value,
    values: readonly Value[],
  ): Value {
    const known = isObject(receiver);
    const keyed = known ? receiver.box === 'keyed' : name === 'set' || name === 'append';
    const entries = values.map((v) =>
      this.withStep(v, 'object_property', ...(known ? [] : (['opaque_call'] as const))),
    );
    if (!known && entries.every((v) => this.flatten(v, e).length === 0)) return receiver;
    let next: Value = known
      ? receiver
      : {
          ...asNew({ tracked: receiver.tracked, box: keyed ? 'keyed' : 'list', mixed: true }),
          ...(receiver.refs ? { refs: receiver.refs } : {}),
        };
    if (keyed) {
      const [first = EMPTY, given = EMPTY] = entries;
      // a request object keeps text: `params.set('e', list)`
      const value =
        receiver.sealed === 'wire' && given.sealed !== 'wire' ? this.inText(given, e) : given;
      if (name === 'set') {
        // the new entry may take the place of one whose key is not known
        if (key === undefined) next = this.overwritten(next, value);
        else if (next.element && shape(next.element) !== shape(value))
          next = { ...next, element: this.doubtful(next.element) };
      }
      const before = key === undefined ? next.element : next.members?.get(key);
      const joins = before && (name === 'append' || key === undefined);
      const entry = joins ? this.join(before, value, e) : value;
      const members = new Map(next.members);
      if (key !== undefined) members.set(key, entry);
      else {
        const mixed =
          next.mixed === true || (before !== undefined && shape(before) !== shape(value));
        const keys = next.keys ? this.join(next.keys, first, e) : first;
        next = { ...next, element: entry, keys, mixed };
      }
      next = this.object(members, next, e);
    } else {
      if (name === 'unshift') next = this.shuffled(next, e);
      for (const entry of entries) next = this.added(next, entry, e);
    }
    this.commit(object, receiver, next);
    return name === 'push' || name === 'unshift' ? CLEAN : next;
  }

  private objectAssign(e: ts.CallExpression, values: readonly Value[]): Value {
    let next = values[0] ?? EMPTY;
    for (const v of values.slice(1)) {
      const spread = this.listed(this.withStep(v, 'spread'), e);
      // `Object.assign(user, changes)`
      if (isBlank(v) && !v.clean) next = this.withStep(next, undefined, 'possibly_masked');
      const from = spread.model ? spread : next;
      const tracked = [next.tracked, spread.tracked];
      const members: Members = new Map(next.members);
      if (spread.model) {
        if (next.model) tracked.push(this.wholeModel(next, next.model, e, 'whole_object'));
        for (const key of [...members.keys()])
          if (this.ctx.readField(spread.model, key, e)) members.delete(key);
      }
      if (spread.box) tracked.push(this.flatten(spread, e));
      else for (const [key, member] of spread.members ?? []) members.set(key, member);
      const { model, via, viaLimits } = from;
      const { refs, within } = next;
      const rest = { tracked: union(...tracked), model, via, viaLimits, refs, within };
      next = this.object(members, rest, e);
    }
    const [target] = e.arguments;
    if (target) this.commit(target, values[0] ?? EMPTY, next);
    return next;
  }

  private construct(e: ts.NewExpression): Value {
    const { ts, ctx } = this;
    ctx.tick();
    const args = e.arguments ?? [];
    const values = this.arguments(args);
    const callee = unwrap(ts, e.expression);
    if (ts.isClassExpression(callee)) this.classBody(callee);
    const isGlobal = ts.isIdentifier(callee) && ctx.resolve(callee) === undefined;
    const form = isGlobal ? formOf(KNOWN_CLASSES, callee.text) : undefined;
    const known =
      isGlobal && form !== undefined && this.fits(form, args, values)
        ? this.builtIn(callee.text, e, values)
        : undefined;
    if (known) return known;
    const returned = this.unknownCallbacks(args);
    const result = this.opaque(e, EMPTY, returned ? [...values, returned] : values, 'opaque_call');
    const passed = this.pairs(args, values);
    if (returned) passed.push([callee, returned]);
    this.touch(passed, this.calledName(callee));
    const declared = this.modelOf(e);
    if (declared) return asNew({ tracked: [], model: declared });
    if (!ts.isIdentifier(callee)) return result;
    if (!/(?:Error|Exception)$/.test(callee.text)) return result;
    // `class AppError extends Error`: the text usually goes on to `message`
    const members = new Map([
      ['message', result],
      ['stack', result],
    ]);
    return asNew(this.object(members, result, e));
  }

  /** Objects of the language, with the places where they keep what they were given. */
  private builtIn(name: string, e: ts.NewExpression, values: readonly Value[]): Value | undefined {
    const [first = EMPTY, second = EMPTY] = values;
    const given = this.withStep(first, 'argument');
    const all = union(...values.map((v) => this.withStep(this.inText(v, e), 'argument').tracked));
    if (WRAPPERS.has(name)) return { tracked: all };
    if (/^(?:|Type|Range|Aggregate)Error$/.test(name)) {
      const message = this.withStep(
        this.inText(name === 'AggregateError' ? second : first, e),
        'argument',
      );
      const members: Members = new Map([
        ['message', message],
        ['stack', message],
      ]);
      const cause = second.members?.get('cause');
      if (cause) members.set('cause', this.withStep(cause, 'argument'));
      if (name === 'AggregateError') members.set('errors', given);
      return asNew(this.object(members, { tracked: [], sealed: 'error' }, e));
    }
    if (name === 'URL') {
      const part = this.withStep({ tracked: all }, undefined, 'container_element');
      const query: Value = {
        tracked: [],
        box: 'keyed',
        prints: true,
        sealed: 'wire',
        element: part,
        mixed: true,
      };
      const members: Members = new Map([
        ['href', { tracked: all }],
        ['searchParams', asNew(query)],
      ]);
      return asNew(this.object(members, { tracked: [], prints: true }, e));
    }
    if (name === 'Request') {
      const init = this.withStep(second, 'argument');
      const address = this.withStep(this.inText(first, e), 'argument');
      const members = new Map(init.members).set('url', address);
      return asNew(this.object(members, { tracked: init.tracked, sealed: 'wire' }, e));
    }
    if (name === 'Set' || name === 'Blob' || name === 'Array') {
      const list = isList(given) ? given : this.listOf({ tracked: all }, false, e);
      const sealed = name === 'Set' ? 'collection' : name === 'Blob' ? 'wire' : undefined;
      return { ...sameEntries(this.shuffled(list, e)), sealed };
    }
    return KEYED.has(name) ? this.keyedFrom(name, e, given) : undefined;
  }

  /** `new Map(pairs)`, `new URLSearchParams({ … })`, `new Headers(…)`. */
  private keyedFrom(name: string, e: ts.NewExpression, given: Value): Value {
    const prints = name === 'URLSearchParams';
    const sealed = name === 'Map' ? 'collection' : 'wire';
    const empty: Value = { tracked: [], box: 'keyed', prints, sealed };
    // everything but a `Map` turns its values into text
    const kept = (members: ReadonlyMap<string, Value>): Value =>
      asNew(
        this.object(
          sealed === 'wire'
            ? new Map([...members].map(([k, m]) => [k, this.inText(m, e)]))
            : members,
          empty,
          e,
        ),
      );
    if (given.box === 'keyed') return asNew({ ...given, prints, sealed });
    if (given.members && !given.box && !given.model && given.tracked.length === 0)
      return kept(given.members);
    const pairs = e.arguments?.[0] && this.writtenPairs(e.arguments[0], given);
    if (pairs) return kept(pairs);
    if (isBlank(given)) return asNew(empty);
    const entry = given.box === 'list' ? this.each(given, e) : EMPTY;
    const isPair = entry.box === 'list';
    const element = isPair
      ? this.entryAt(entry, 1, e)
      : this.scalar(given, e, undefined, 'container_element');
    const keys = isPair ? this.entryAt(entry, 0, e) : undefined;
    const mixed = !isPair || this.isMixed(given);
    return asNew(this.object(new Map(), { ...empty, element, keys, mixed }, e));
  }

  /** `new Map([['email', value], …])` with every key written out. */
  private writtenPairs(e: ts.Expression, given: Value): Members | undefined {
    const { ts } = this;
    const list = unwrap(ts, e);
    if (!ts.isArrayLiteralExpression(list)) return undefined;
    const members: Members = new Map();
    for (const [i, item] of list.elements.entries()) {
      const pair = unwrap(ts, item);
      const [first] = ts.isArrayLiteralExpression(pair) ? pair.elements : [];
      const key = first && elementKey(this.ctx, first);
      const value = given.members?.get(String(i))?.members?.get('1');
      if (key === undefined || value === undefined) return undefined;
      members.set(key, value);
    }
    return members;
  }

  // --- findings ---

  private report(
    sink: SinkCall,
    value: Value,
    argument: ts.Node,
    call: ts.CallExpression,
    ...extra: FlowLimit[]
  ): void {
    if (sink.masks === 'all' || (sink.masks === 'objects' && isObject(value)))
      extra.push('possibly_masked');
    const location = this.ctx.location(call);
    for (const t of this.flatten(this.sent(value, sink.kind, argument), argument)) {
      const marks = marksOf(t.limits, sink.limits, extra);
      const limits = FLOW_LIMITS.filter(
        (limit) => marks.includes(limit) || (limit === 'changed_in_place' && marks.some(isChange)),
      );
      // Named only when a call is all there is: a change seen in the code says more.
      const changedBy = marks.includes('changed_in_place')
        ? []
        : marks.filter((mark) => mark.startsWith('call:')).map((mark) => mark.slice(5));
      const finding: FlowFinding = {
        source: t.source,
        steps: [...t.steps, 'argument'],
        sink: {
          kind: sink.kind,
          recipient: sink.recipient,
          ...(sink.recipientName === undefined ? {} : { recipientName: sink.recipientName }),
          location,
        },
        certainty: limits.length === 0 ? 'followed' : 'uncertain',
        limits,
        ...(changedBy.length > 0 ? { changedBy } : {}),
      };
      // A loop is read more than once: one place gives one finding, the surest of them.
      const key = `${t.source.fieldId}@${t.source.location.line}:${call.end}:${call.pos}`;
      const known = this.findings.get(key);
      if (!known || limits.length < known.limits.length) this.findings.set(key, finding);
    }
  }

  /**
   * A value handed to a function of this file that passes the same parameter to a sink. Only this
   * one visible step is looked at, and the finding says that it crossed a function.
   */
  private reportCallee(fn: ts.FunctionLikeDeclaration, values: readonly Value[]): void {
    if (values.every(isBlank)) return;
    for (const { parameter, property, limits, sink, call } of this.calleeSinks(fn)) {
      const value = this.withStep(values[parameter] ?? EMPTY, 'argument');
      const part = property === undefined ? value : this.property(value, property, call);
      this.report(sink, part, call, call, 'crosses_function', ...limits);
    }
  }

  /** Parameters whose object the function does more with than read it. */
  private changedParameters(fn: ts.FunctionLikeDeclaration): ReadonlySet<number> {
    const known = this.changedCache.get(fn);
    if (known) return known;
    const { ts, ctx } = this;
    const found = new Set<number>();
    this.changedCache.set(fn, found);
    const onlyRead = (node: ts.Node): boolean => this.onlyRead(node, false);
    const all = (): void => {
      for (const i of fn.parameters.keys()) found.add(i);
    };
    const look = (root: ts.Node, nested: boolean): void => {
      walk(ts, root, (node) => {
        ctx.tick();
        if (ts.isTypeNode(node)) return false;
        if (!nested && (ts.isFunctionLike(node) || ts.isClassLike(node))) {
          look(node, true);
          return false;
        }
        if (!ts.isIdentifier(node) || !ts.isExpression(node)) return undefined;
        const binding = ctx.resolve(node);
        if (binding?.kind === 'parameter' && binding.owner === fn) {
          let declaration: ts.Node = binding.identifier;
          while (!ts.isParameter(declaration)) declaration = declaration.parent;
          if (nested || !onlyRead(node)) found.add(fn.parameters.indexOf(declaration));
        } else if (binding === undefined && ['arguments', 'eval'].includes(node.text)) all();
        return undefined;
      });
    };
    for (const [i, p] of fn.parameters.entries()) {
      // a pattern or a default value gives the argument, or a part of it, another name
      if (!ts.isIdentifier(p.name) || p.initializer || p.dotDotDotToken) found.add(i);
      if (p.initializer) look(p.initializer, true);
    }
    if (fn.body) look(fn.body, false);
    return found;
  }

  private calleeSinks(fn: ts.FunctionLikeDeclaration): readonly CalleeSink[] {
    const known = this.calleeCache.get(fn);
    if (known) return known;
    const { ts, ctx } = this;
    const found: CalleeSink[] = [];
    this.calleeCache.set(fn, found);

    const mentions = (
      node: ts.Node,
      sink: SinkCall,
      call: ts.CallExpression,
      limits: readonly FlowLimit[],
    ): void => {
      ctx.tick();
      if (ts.isIdentifier(node)) {
        const binding = ctx.resolve(node);
        if (binding?.kind !== 'parameter' || binding.owner !== fn) return;
        const place = parameterPlace(ts, fn, binding.identifier);
        const declaration = place && fn.parameters[place.parameter];
        // A parameter with a known type is a source in its own function already.
        if (!place || !declaration || ctx.modelOfDeclaration(declaration)) return;
        const access = node.parent;
        const read = ts.isPropertyAccessExpression(access) ? access.name.text : undefined;
        found.push({ ...place, property: place.property ?? read, limits, sink, call });
      } else if (ts.isPropertyAccessExpression(node)) {
        if (node.name.text !== 'length') mentions(node.expression, sink, call, limits);
      } else if (ts.isPropertyAssignment(node)) mentions(node.initializer, sink, call, limits);
      else if (!this.isFunction(node)) {
        let next = limits;
        if (ts.isCallExpression(node)) {
          const name = this.calledName(node.expression) ?? '';
          if (this.knownName(node.expression) !== 'JSON.stringify' || node.arguments.length > 1)
            next = [...limits, isMask(name) ? 'possibly_masked' : 'opaque_call'];
        }
        ts.forEachChild(node, (child) => {
          mentions(child, sink, call, next);
        });
      }
    };
    const visit = (node: ts.Node): void => {
      ctx.tick();
      const sink = ts.isCallExpression(node) ? this.sinkOf(node) : undefined;
      if (sink && ts.isCallExpression(node))
        for (const arg of sink.payload)
          mentions(arg, sink, node, sink.masks ? ['possibly_masked'] : []);
      ts.forEachChild(node, visit);
    };
    if (fn.body) visit(fn.body);
    return found;
  }
}

let readOperators: ReadonlySet<ts.SyntaxKind> | undefined;

/** Operators whose result is a number, a text or a yes/no answer. */
function readingOperators(ts: FileContext['ts']): ReadonlySet<ts.SyntaxKind> {
  const { SyntaxKind } = ts;
  readOperators ??= new Set([
    SyntaxKind.EqualsEqualsToken,
    SyntaxKind.EqualsEqualsEqualsToken,
    SyntaxKind.ExclamationEqualsToken,
    SyntaxKind.ExclamationEqualsEqualsToken,
    SyntaxKind.LessThanToken,
    SyntaxKind.LessThanEqualsToken,
    SyntaxKind.GreaterThanToken,
    SyntaxKind.GreaterThanEqualsToken,
    SyntaxKind.PlusToken,
    SyntaxKind.MinusToken,
    SyntaxKind.AsteriskToken,
    SyntaxKind.AsteriskAsteriskToken,
    SyntaxKind.SlashToken,
    SyntaxKind.PercentToken,
  ]);
  return readOperators;
}

function isMask(name: string): boolean {
  return MASK_NAME.test(name) && !UNMASK_NAME.test(name);
}

function childOf(scopes: readonly Scope[], fn: ts.FunctionLikeDeclaration): Environment {
  return scopes[scopes.length - 1]?.env.child(fn) ?? new Environment(fn);
}

/** Which argument, and which property of it, a declared parameter name stands for. */
function parameterPlace(
  ts: FileContext['ts'],
  fn: ts.FunctionLikeDeclaration,
  identifier: ts.Identifier,
): { parameter: number; property: string | undefined } | undefined {
  for (const [parameter, { name }] of fn.parameters.entries()) {
    if (name === identifier) return { parameter, property: undefined };
    if (!ts.isObjectBindingPattern(name)) continue;
    for (const element of name.elements) {
      if (element.name !== identifier || element.dotDotDotToken) continue;
      const key = element.propertyName ?? element.name;
      if (ts.isIdentifier(key) || ts.isStringLiteral(key)) return { parameter, property: key.text };
    }
  }
  return undefined;
}

/** `users.phone_number` and `phoneNumber` are one name. */
function sameName(fieldId: string, name: string): boolean {
  const plain = (text: string): string => text.replace(/[^\p{L}\p{N}]/gu, '').toLowerCase();
  return plain(fieldId.slice(fieldId.lastIndexOf('.') + 1)) === plain(name);
}

/** Variables first seen inside the loop do not count: each turn declares them again. */
function sameState(a: State, b: State): boolean {
  return a.every((values, i) =>
    [...values].every(([binding, value]) => {
      const other = b[i]?.get(binding);
      return other === value || (other !== undefined && shape(other) === shape(value));
    }),
  );
}

/** Equal for two values that lead to the same findings. */
function shape(v: Value): string {
  return JSON.stringify([
    v.tracked.map((t) => `${t.source.fieldId}@${t.source.location.line}:${t.limits.join()}`).sort(),
    v.model ? [v.model.entity, v.model.list, v.viaLimits ?? []] : null,
    [...(v.members ?? [])]
      .map(([key, m]): [string, string] => [key, shape(m)])
      .sort(([x], [y]) => (x < y ? -1 : 1)),
    v.clean === true,
    [v.box ?? null, v.mixed === true, v.length ?? null, v.sealed ?? null],
    v.element ? shape(v.element) : null,
    v.keys ? shape(v.keys) : null,
  ]);
}

/** Most functions hand nothing over. A quick look tells, and only the others are read with care. */
export const traceUnit: TraceUnit = (ctx, unit) => {
  const memo: Memo = { models: new Map(), sinks: new Map() };
  return new Tracer(ctx, unit, memo, true).run().length === 0
    ? []
    : new Tracer(ctx, unit, memo).run();
};

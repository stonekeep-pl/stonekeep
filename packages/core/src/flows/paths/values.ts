/**
 * Abstract values of the data-path engine. A value says which personal fields it may carry (taints),
 * what it may hold (properties, elements), whether it is a record from a source (reading a property
 * of it gives a field), a known library object, a function or an object of a class of the project,
 * and which named targets (constants, environment variables, known endpoints) it stands for.
 *
 * Values are treated as immutable: every operation builds a new one.
 */
import type { Pos } from './ir.js';

export type TransformKind = 'mask' | 'hash' | 'encrypt';

export interface Transform {
  kind: TransformKind;
  /** What did it: `slice`, `replace`, `createHash`, `name:maskPhone`, `hash()`, ... */
  via: string;
  pos: Pos;
}

export type StepKind =
  | 'read'
  | 'alias'
  | 'destructuring'
  | 'property'
  | 'element'
  | 'spread'
  | 'template'
  | 'concat'
  | 'argument'
  | 'return'
  | 'field'
  | 'callback'
  | 'call'
  | 'serialise'
  | 'transform';

export interface Step {
  /** `mix`: one of several inputs of a call or a sum. Only for fixes, not in the report. */
  kind: StepKind | 'mix';
  /** The step was made by the object that the value was then read from: there it is the whole object. */
  isHolder?: boolean | undefined;
  /** `argument`: the function it went into, and as which parameter. */
  to?: string | undefined;
  param?: number | undefined;
  /** The steps that came before this one were too many and are not kept. */
  isCut?: boolean | undefined;
  /** `element`: the value was put into a list or an object here, as opposed to read out of one. */
  isPut?: boolean | undefined;
  /** `element`: taken out by a key that the code does not say, so nobody knows which one it is. */
  isPicked?: boolean | undefined;
  /** The record that was read is a list of records. */
  list?: boolean | undefined;
  pos: Pos;
  /** Variable, property, parameter or function name; identifiers only. */
  name?: string | undefined;
  /** Function the step is in. */
  fn?: string | undefined;
}

export type FieldBasis = 'data_map' | 'name_rule' | 'known_api';

export interface FieldRef {
  /** Entity of the data map, or a known object (`WC_Order`, `request`). */
  entity: string;
  field: string;
  /** The model as the code names it. The id of a path is made of it, so a new table changes no id. */
  model?: string | undefined;
  category: string;
  basis: FieldBasis;
  /** Where the record came from: `prisma`, `typeorm`, `request`, `woocommerce`, `prestashop`, ... */
  origin: string;
  rule?: string | undefined;
  /** File of the schema the data map entry was read from. */
  schemaFile?: string | undefined;
  /** A column of the schema that nobody has assessed. */
  unassessed?: true | undefined;
}

export interface Taint {
  field: FieldRef;
  steps: Step[];
  tf: Transform[];
  limits: string[];
  /** The origin of the object is a guess (a parameter name): a person has to look. */
  review?: boolean | undefined;
  /** See {@link SrcObj.given}. */
  given?: string | undefined;
  /** The same field stands in another part of the same text too, and only one way is kept. */
  isTwice?: boolean | undefined;
  /** How many objects of the project it was kept in on its way: their fields are shared by a class. */
  objects?: number | undefined;
  /** It counts only where it leaves the company, not in a log or a table of its own. */
  onlyOut?: true | undefined;
  /** Kept by {@link taintKey}. */
  key?: string | undefined;
}

/** A record (or a list of them) from a source: reading a property of it gives a field. */
export interface SrcObj {
  kind: 'record' | 'request' | 'nested' | 'presta_params' | 'formdata';
  entity: string;
  origin: string;
  /** Data map entity, when there is one: whole-object expansion uses its fields. */
  mapEntity?: string | undefined;
  basis: FieldBasis;
  list?: boolean | undefined;
  removed?: ReadonlySet<string> | undefined;
  only?: ReadonlySet<string> | undefined;
  review?: boolean | undefined;
  /** Fields by the declared type, when no data map entity stands behind it. */
  fields?: readonly string[] | undefined;
  /** `entity` is a word of ours for a type without a name: it says nothing about the fields. */
  unnamed?: true | undefined;
  /** It came out of a function nobody knows: whatever is read from it stays a question. */
  vague?: boolean | undefined;
  /** Function whose parameter it stands for. It counts only while nobody calls that function. */
  given?: string | undefined;
  /** See {@link FieldRef.model}. */
  model?: string | undefined;
  /** See {@link Taint.objects}. */
  objects?: number | undefined;
  /** It came in by `...x`: the place, for an edit. */
  spread?: Pos | undefined;
  /** For a value that no code gives: what its name says about it. See {@link Openness}. */
  open?: Openness | undefined;
  /**
   * It was read from a field that by its name holds a text somebody writes, or data in a type that somebody
   * wrote. When it goes to a recipient outside, the question is about this field.
   */
  asks?: { entity: string; field: string } | undefined;
  /**
   * Such a field of a form or of a record (`form`), or of a declared type (`type`): a person wrote what
   * stands in it, and nothing else is known of it. It counts like a value that no code gives.
   */
  written?: 'form' | 'type' | undefined;
  /** The answer of a query whose text was not read: its rows and their fields are all that is known. */
  queried?: true | undefined;
  /** A request of a Python framework: its parts have other names (`form`, `args`, `POST`). */
  py?: true | undefined;
  pos: Pos;
}

/** The entity of a field read from the answer of a query that was not read: no table is known. */
export const QUERY_RESULT = 'wynik zapytania';

/**
 * A value that no code gives can be data of a person when it is a whole `object` (`dane`, `body`) or a text
 * that somebody writes (`free`: `pytanie`). A `piece` is a state, a number, a part of a text. Without a word
 * of it the place decides: alone it may be an object, under a key it is what the key says.
 */
export type Openness = 'object' | 'free' | 'piece';
export const HOLDER =
  /^\$?(?:dane|data|body|payload|formularz|form|formData|input|req|request|zadanie|rekord|records?|rows?|wiersz|entry|wpis|object|obj|obiekt|values|fields|pola|osoba|person)$/i;
const FREE =
  /^\$?(?:pytanie|question|prompt|tresc|wiadomosc|message|uwagi|notatka|komentarz|comment|zapytanie)$/i;
const SMALL =
  /(?:^|[a-z_])(?:id|Id|ID|uuid|sku|status|state|stan|code|kod|type|typ|kind|rodzaj|count|total|ile|ilosc|liczba|razem|suma|index|indeks|page|strona|limit|offset|port|url|uri|path|sciezka|plik|file|folder|dir|katalog|time|czas|date|day|dzien|now|duration|err|error|exception|blad|wyjatek|reason|msg|komunikat|label|nazwa|version|wersja|env|flag|flaga|key|klucz|cena|price|kwota|amount|level|poziom|method|metoda|event|zdarzenie|action|akcja|channel|kanal|category|kategoria|lang|locale|waluta|currency|proba|attempt)$|^\$?(?:[a-z]|ms|od|do|ex|ok)$/;
export const opennessOf = (name: string): Openness | undefined =>
  HOLDER.test(name)
    ? 'object'
    : FREE.test(name)
      ? 'free'
      : SMALL.test(
            name.replace(
              /(?:Id|Status|Count|Url|Path|Date|Code|Type|Error|Key|Price)s?$/,
              (x) => `_${x.toLowerCase().replace(/s$/, '')}`,
            ),
          )
        ? 'piece'
        : undefined;

/** The last key a value stands under; a list adds none. */
export const lastKey = (within: readonly string[]): string | undefined =>
  within.filter((k) => k !== '[]').pop();

/** An object of a package or a global API, by the way it was reached: `openai` `default.new.chat`. */
export interface Lib {
  pkg: string;
  path: string[];
  /** Targets given when the object was made (`axios.create({ baseURL })`, `curl_init($url)`). */
  names?: TargetName[] | undefined;
  /** A curl handle: its address may be set after its data. */
  handle?: string | undefined;
  /** Entity of an ORM object reached this way (`prisma.order`, `getRepository(Order)`). */
  entity?: string | undefined;
  /** Provider of an AI model object (`openai('gpt-4o')` of `@ai-sdk/openai`). */
  provider?: string | undefined;
  /**
   * PHP: what a method gave back that nothing here knows, `WPCF7_Submission::get_instance()->get_posted_data()`.
   * It is a value that no code gives, like the result of a function that nobody declared.
   */
  foreign?: true | undefined;
  /** The name of the queue this object puts jobs on or takes them from; `\0` when the code computes it. */
  channel?: string | undefined;
  /** The host of that queue, when the code writes one outside of the company. */
  hosted?: string | undefined;
}

export type TargetName =
  | { k: 'const'; name: string }
  | { k: 'env'; name: string }
  /** `open`: the text ends with this host, see `hostOf`. The host is empty when nobody knows it. */
  | { k: 'endpoint'; host: string; open?: string | undefined };

/** Every host that stands in the code for these names, also as the default of a variable of the server. */
export const hostsIn = (names: readonly TargetName[]): string[] => [
  ...new Set(names.flatMap((n) => (n.k === 'endpoint' && n.host !== '' ? [n.host] : []))),
];
/** The hosts behind these names. None when a variable of the server may hold another one. */
export const writtenHosts = (names: readonly TargetName[]): string[] =>
  names.some((n) => n.k === 'env') ? [] : hostsIn(names);

export interface FnRef {
  fn: string;
  /** Frame the closure was made in. */
  env?: unknown;
  /** Bound receiver (`[$this, 'method']`, `obj.method.bind(obj)`). */
  self?: Val | undefined;
}

export interface Val {
  t?: Taint[] | undefined;
  props?: ReadonlyMap<string, Val> | undefined;
  elem?: Val | undefined;
  src?: SrcObj[] | undefined;
  lib?: Lib[] | undefined;
  fns?: FnRef[] | undefined;
  inst?: string[] | undefined;
  /** A class of the project as a value. */
  cls?: string[] | undefined;
  names?: TargetName[] | undefined;
  /** Steps that apply to everything inside, after the steps of the parts. */
  steps?: Step[] | undefined;
  /** Written as `undefined`/`null` in the code. */
  nullish?: boolean | undefined;
  /** Identifier-like text of a literal, for keys and hook names. */
  str?: string | undefined;
  /** The literal is made of mask characters only. */
  mask?: boolean | undefined;
  regex?: boolean | undefined;
  /** A literal: what it cuts or covers, see `Says`. `pieces`: an address of a mailbox cut at its `@`. */
  says?: string | undefined;
  /** Written in the code or calculated there: nothing is known about it and nothing has to be asked. */
  isText?: boolean | undefined;
  /** A text that begins with a path of the own server: `const KONTO = '/konto'`. */
  isPath?: boolean | undefined;
}

export const TEXT: Val = Object.freeze({ isText: true });
export const EMPTY: Val = Object.freeze({});

const MAX_TAINTS = 48;
const MAX_STEPS = 24;
const MAX_LIST = 16;

/** No code here says what it is. */
export const isOpen = (v: Val): boolean =>
  isEmpty(v) &&
  v.isText !== true &&
  v.str === undefined &&
  v.mask !== true &&
  v.regex !== true &&
  v.nullish !== true;

/** What a call into a package, or of a function that nobody declared, gave back. */
export const isForeign = (v: Val): boolean =>
  v.isText !== true &&
  !v.t?.length &&
  !v.src?.length &&
  !v.props?.size &&
  v.elem === undefined &&
  v.lib !== undefined &&
  v.lib.length > 0 &&
  v.lib.every(
    (l) =>
      (l.pkg !== 'php' || l.foreign === true) &&
      l.path.includes('()') &&
      !BUILT_IN_MODULE.test(l.pkg) &&
      !(l.pkg === 'js' && (l.path[0] ?? '') in globalThis),
  );
export const BUILT_IN_MODULE =
  /^(?:node:|(?:crypto|path|os|util|url|fs)$|py:(?:builtins|os|sys|re|json|datetime|time|math|uuid|random|secrets|decimal|pathlib|string|textwrap|hashlib|hmac|base64|itertools|functools|collections|operator|copy|typing|enum|dataclasses|locale|calendar|zoneinfo|html|urllib\.parse)(?:\.|$))/;

/** Made of nothing but written texts and numbers. */
export const isKnown = (v: Val, depth = 0): boolean => {
  if (v.isText === true || v.str !== undefined || v.nullish === true) return true;
  if (depth > 4 || (!v.props?.size && v.elem === undefined)) return false;
  if (v.t?.length || v.src?.length || v.lib?.length || v.inst?.length) return false;
  const inside = [...(v.props?.values() ?? []), ...(v.elem ? [v.elem] : [])];
  return inside.every((x) => isKnown(x, depth + 1));
};

/** Nothing but a name: a parameter, or a variable that no code here gives a value. */
export const isUnsaid = (v: Val): boolean =>
  isOpen(v) ||
  isForeign(v) ||
  (!v.t?.length &&
    !v.props?.size &&
    v.elem === undefined &&
    !v.inst?.length &&
    v.src !== undefined &&
    v.src.length > 0 &&
    v.src.every(
      (s) => s.kind === 'nested' && (s.origin === 'parameter' || s.written !== undefined),
    ));

export function isEmpty(v: Val): boolean {
  return (
    !v.t?.length &&
    !v.props?.size &&
    v.elem === undefined &&
    !v.src?.length &&
    !v.lib?.length &&
    !v.fns?.length &&
    !v.inst?.length &&
    !v.cls?.length &&
    !v.names?.length
  );
}

/** Values never change after they are made, so what is computed from one can be kept with it. */
function kept<K extends object>(make: (x: K) => string): (x: K) => string {
  const known = new WeakMap<K, string>();
  return (x) => {
    let s = known.get(x);
    if (s === undefined) known.set(x, (s = make(x)));
    return s;
  };
}

/** Copies that only got more steps keep their key; whoever changes what it is made of uses `retaint`. */
export const taintKey = (t: Taint): string =>
  (t.key ??= `${t.field.entity}\u0000${t.field.field}\u0000${t.tf.map((x) => x.kind).join(',')}\u0000${t.review === true ? 1 : 0}\u0000${t.given ?? ''}`);

export const retaint = (t: Taint, change: Partial<Omit<Taint, 'key'>>): Taint => ({
  ...t,
  ...change,
  key: undefined,
});

function unionBy<T>(
  a: T[] | undefined,
  b: T[] | undefined,
  key: (x: T) => string,
  max: number,
): T[] | undefined {
  if (!a?.length) return b?.length ? b : undefined;
  if (!b?.length) return a;
  const seen = new Set(a.map(key));
  let out: T[] | undefined;
  for (const x of b) {
    const k = key(x);
    if (seen.has(k)) continue;
    seen.add(k);
    (out ??= [...a]).push(x);
    if (out.length >= max) break;
  }
  return out ?? a;
}

const srcKey = kept(
  (s: SrcObj): string =>
    `${s.kind}|${s.entity}|${s.origin}|${s.list === true ? 1 : 0}|${[...(s.removed ?? [])].sort().join(',')}|${s.only ? [...s.only].sort().join(',') : '*'}|${s.review === true ? 1 : 0}|${s.vague === true ? 1 : 0}|${s.given ?? ''}|${s.fields?.join(',') ?? ''}|${s.open ?? ''}|${s.unnamed ? 1 : 0}|${s.asks ? `${s.asks.entity}.${s.asks.field}` : ''}|${s.written ?? ''}|${s.py ? 1 : 0}`,
);
const libKey = (l: Lib): string =>
  `${l.pkg}|${l.path.join('.')}|${l.entity ?? ''}|${l.provider ?? ''}|${l.foreign ? 1 : 0}|${(l.names ?? []).map(nameKey).join(',')}`;
export const nameKey = (n: TargetName): string =>
  n.k === 'endpoint'
    ? `e:${n.host}${n.open === undefined ? '' : `|${n.open}`}`
    : `${n.k}:${n.name}`;
const fnKey = (f: FnRef): string => f.fn;
const id = (s: string): string => s;

export function merge(a: Val | undefined, b: Val | undefined, depth = 0): Val {
  if (a === undefined || a === EMPTY) return b ?? EMPTY;
  if (b === undefined || b === EMPTY || a === b) return a;
  let props: Map<string, Val> | undefined;
  if (a.props?.size || b.props?.size) {
    props = new Map(a.props ?? []);
    if (depth < 6)
      for (const [k, v] of b.props ?? []) props.set(k, merge(props.get(k), v, depth + 1));
    else for (const [k, v] of b.props ?? []) if (!props.has(k)) props.set(k, v);
  }
  const out: Val = {
    t: unionBy(a.t, b.t, taintKey, MAX_TAINTS),
    props,
    elem:
      a.elem || b.elem
        ? depth < 6
          ? merge(a.elem, b.elem, depth + 1)
          : (a.elem ?? b.elem)
        : undefined,
    src: unionBy(a.src, b.src, srcKey, MAX_LIST),
    lib: unionBy(a.lib, b.lib, libKey, MAX_LIST),
    fns: unionBy(a.fns, b.fns, fnKey, MAX_LIST),
    inst: unionBy(a.inst, b.inst, id, MAX_LIST),
    cls: unionBy(a.cls, b.cls, id, MAX_LIST),
    names: unionBy(a.names, b.names, nameKey, MAX_LIST),
    steps: a.steps ?? b.steps,
    nullish: a.nullish === true && b.nullish === true ? true : undefined,
    str: a.str === b.str ? a.str : undefined,
    isText: a.isText === true && b.isText === true ? true : undefined,
    isPath: a.isPath === true && b.isPath === true ? true : undefined,
  };
  return compact(out);
}

export function mergeAll(vals: readonly Val[]): Val {
  let out: Val = EMPTY;
  for (const v of vals) out = merge(out, v);
  return out;
}

/** Drop undefined keys, so that `isEmpty` and equality stay cheap. */
export function compact(v: Val): Val {
  const out: Record<string, unknown> = {};
  for (const [k, x] of Object.entries(v))
    if (x !== undefined && !(Array.isArray(x) && x.length === 0)) out[k] = x;
  return out;
}

/** Leaves out the middle of a long way, and says so at the place. */
function shorten(steps: Step[], head: number, max: number): void {
  if (steps.length <= max) return;
  steps.splice(head, steps.length - max);
  const next = steps[head];
  if (next) steps[head] = { ...next, isCut: true };
}

/** A step for the whole value. */
export function withStep(v: Val, step: Step): Val {
  if (isEmpty(v)) return v;
  const steps = v.steps ? [...v.steps, step] : [step];
  shorten(steps, 8, MAX_STEPS);
  return { ...v, steps };
}

const HOLDERS = new WeakMap<Step[], Step[]>();

/** The way of an object, for a value that is read out of it. */
export function asHolder(steps: Step[] | undefined): Step[] | undefined {
  if (!steps) return undefined;
  const old = HOLDERS.get(steps);
  if (old) return old;
  const made = steps.map((s) => ({ ...s, isHolder: true }));
  HOLDERS.set(steps, made);
  return made;
}

/** A call that a kept result is used for again. */
export interface OtherCall {
  fn: string;
  places: readonly (Pos | undefined)[];
  args: readonly Val[];
  /** The way on which the same field comes into this call as this parameter. */
  wayOf(param: number, t: Taint): Step[] | undefined;
}

/**
 * The same result for another call of the function. What happened before the call is another way: the
 * kept one leads through the arguments of the call that was followed first.
 */
export function calledFrom(v: Val, call: OtherCall, depth = 0): Val {
  if (depth > 4 || (!v.t && !v.props && !v.elem && !v.steps)) return v;
  const move = (steps: Step[], t?: Taint): Step[] => {
    const k = steps.findLastIndex((s) => s.to === call.fn && s.kind === 'argument');
    const at = steps[k];
    const param = at?.param ?? -1;
    const pos = call.places[param];
    if (!at || !pos) return steps;
    const rest = [{ ...at, pos }, ...steps.slice(k + 1)];
    if (at.isHolder === true) {
      // the object came in and the field was read from it here
      let from = k;
      while (from > 0 && steps[from - 1]?.isHolder === true) from--;
      return [...steps.slice(0, from), ...(asHolder(call.args[param]?.steps) ?? []), ...rest];
    }
    const before = t ? call.wayOf(param, t) : (call.args[param]?.steps ?? []);
    return [...(before ?? steps.slice(0, k)), ...rest];
  };
  const t = v.t?.map((x) => {
    const steps = move(x.steps, x);
    return steps === x.steps ? x : { ...x, steps };
  });
  return compact({
    ...v,
    t,
    steps: v.steps && move(v.steps),
    props: v.props && new Map([...v.props].map(([k, x]) => [k, calledFrom(x, call, depth + 1)])),
    elem: v.elem && calledFrom(v.elem, call, depth + 1),
  });
}

/** Steps of an enclosing value given to a value taken out of it. */
export function withSteps(v: Val, steps: Step[] | undefined): Val {
  if (!steps?.length || isEmpty(v)) return v;
  const all = v.steps ? [...v.steps, ...steps] : [...steps];
  shorten(all, 8, MAX_STEPS);
  return { ...v, steps: all };
}

export function mapTaints(v: Val, f: (t: Taint) => Taint): Val {
  if (!v.t?.length) return v;
  return { ...v, t: v.t.map(f) };
}

/** How {@link collect} looks into a value. */
export interface Inside {
  /** `within`: the keys the field sits under, from outside in; `[]` for an element of a list. */
  emit(t: Taint, within: readonly string[]): void;
  /** The taints of the personal fields of a source record that is passed whole. */
  expand(s: SrcObj, at: Pos | undefined): Taint[];
  at?: Pos | undefined;
  /** Fields of an object of a class of the project. */
  fieldsOf(cls: string): Iterable<Val>;
  /** A value inside that no code gives, with the key it stands under. */
  onOpen?: ((x: Val, within: readonly string[]) => void) | undefined;
  /** An object was not opened, because it sits too deep in others. */
  onClosed?(cls: string): void;
}

/** An object that is passed whole, and the objects in its fields. What these hold is not opened. */
const MAX_OPENED = 2;
/** Steps kept of a long way: its beginning and its end. */
const MAX_WAY = 40;

/** Everything a value carries as one scalar: what `JSON.stringify` or a string join produces. */
export function flatten(v: Val, into: Omit<Inside, 'emit'>): Val {
  const t = new Map<string, Taint>();
  collect(v, {
    ...into,
    emit: (taint) => {
      const key = taintKey(taint);
      if (t.size < MAX_TAINTS && !t.has(key)) t.set(key, taint);
    },
  });
  return compact({ t: [...t.values()], names: v.names });
}

/** Every taint inside a value, with the steps of the containers it sits in. */
export function collect(v: Val, into: Inside): void {
  const seen = new Set<Val>();
  const open = (
    x: Val,
    outer: Step[],
    depth: number,
    opened: number,
    within: readonly string[],
  ): void => {
    if (seen.has(x) || depth > 8) return;
    // the one empty value stands under many keys
    if (!isOpen(x)) seen.add(x);
    const steps = x.steps?.length ? [...x.steps, ...outer] : outer;
    const whole = (t: Taint): Taint => {
      if (steps.length === 0 && opened < 2) return t;
      const way = [...t.steps, ...steps];
      shorten(way, MAX_WAY / 2, MAX_WAY);
      // an object inside an object: one more on the way
      return opened < 2
        ? { ...t, steps: way }
        : { ...t, steps: way, objects: (t.objects ?? 0) + opened - 1 };
    };
    for (const t of x.t ?? []) into.emit(whole(t), within);
    if (into.onOpen && isUnsaid(x)) into.onOpen(x, within);
    for (const [k, p] of x.props ?? []) open(p, steps, depth + 1, opened, [...within, k]);
    if (x.elem) open(x.elem, steps, depth + 1, opened, [...within, '[]']);
    for (const c of x.inst ?? [])
      if (opened < MAX_OPENED)
        for (const f of into.fieldsOf(c)) open(f, steps, depth + 1, opened + 1, [...within, '[]']);
      else into.onClosed?.(c);
    for (const s of x.src ?? [])
      for (const t of into.expand(s, into.at))
        into.emit(whole(t), [...within, ...(s.list === true ? ['[]'] : []), t.field.field]);
  };
  open(v, [], 0, 0, []);
}

/** The same value after it was kept in a field of an object. */
export function keptInObject(v: Val, depth = 0): Val {
  if (depth > 6 || (!v.t && !v.src && !v.props && !v.elem)) return v;
  return compact({
    ...v,
    t: v.t?.map((t) => ({ ...t, objects: (t.objects ?? 0) + 1 })),
    src: v.src?.map((s) => ({ ...s, objects: (s.objects ?? 0) + 1 })),
    props: v.props && new Map([...v.props].map(([k, x]) => [k, keptInObject(x, depth + 1)])),
    elem: v.elem && keptInObject(v.elem, depth + 1),
  });
}

/**
 * One of the things in a box, and nobody knows which: `meta[key].value`. Where all of them are the same
 * kind of thing, `sessions[id].phone`, that does not matter. Where they differ, it makes the value as
 * unsure as one more object on its way does.
 */
export function oneOfMany(v: Val): Val {
  // the stand-in for a parameter that nobody has given a value to says nothing about what is in there
  const real = (v.src ?? []).filter((s) => s.given === undefined || s.origin !== 'parameter');
  const kinds = new Set([
    ...(v.t ?? []).map((t) => t.field.field),
    ...real.map((s) => `src ${s.entity}`),
    ...(v.props?.size ? ['object'] : []),
    ...(v.elem ? ['list'] : []),
  ]);
  return kinds.size > 1 ? keptInObject(v) : v;
}

/** The value without what has gone through more than `max` objects, and whether something is gone. */
export function withoutFar(v: Val, max: number, depth = 0): { v: Val; isCut: boolean } {
  if (depth > 6 || (!v.t && !v.src && !v.props && !v.elem)) return { v, isCut: false };
  const near = (x: { objects?: number | undefined }): boolean => (x.objects ?? 0) <= max;
  const t = v.t?.filter(near);
  const src = v.src?.filter(near);
  let isCut = t?.length !== v.t?.length || src?.length !== v.src?.length;
  const inner = (x: Val): Val => {
    const y = withoutFar(x, max, depth + 1);
    isCut ||= y.isCut;
    return y.v;
  };
  const props = v.props && new Map([...v.props].map(([k, x]) => [k, inner(x)]));
  const elem = v.elem && inner(v.elem);
  return { v: isCut ? compact({ ...v, t, src, props, elem }) : v, isCut };
}

export function hasData(v: Val, depth = 0): boolean {
  if (depth > 6) return false;
  if (v.t?.length || v.src?.length) return true;
  for (const p of v.props?.values() ?? []) if (hasData(p, depth + 1)) return true;
  return v.elem !== undefined && hasData(v.elem, depth + 1);
}

/** A short, stable text of what a value is, for memoising calls. Never holds steps or positions. */
export function signature(v: Val, depth = 0): string {
  const known = SIGNATURES[Math.min(depth, 3)];
  const old = known?.get(v);
  if (old !== undefined) return old;
  const made = sign(v, depth);
  known?.set(v, made);
  return made;
}

const SIGNATURES = [0, 1, 2, 3].map(() => new WeakMap<Val, string>());

function sign(v: Val, depth: number): string {
  if (v === EMPTY || isEmpty(v))
    return v.nullish === true
      ? 'n'
      : v.str !== undefined
        ? `s${v.str}`
        : `${v.isText ? 'x' : '0'}${v.isPath ? '/' : ''}`;
  const parts: string[] = [];
  if (v.t?.length) parts.push(`t${v.t.map(taintKey).sort().join(';')}`);
  if (v.src?.length) parts.push(`s${v.src.map(srcKey).sort().join(';')}`);
  if (v.lib?.length) parts.push(`l${v.lib.map(libKey).sort().join(';')}`);
  if (v.fns?.length) parts.push(`f${v.fns.map(fnKey).sort().join(';')}`);
  if (v.inst?.length) parts.push(`i${[...v.inst].sort().join(';')}`);
  if (v.cls?.length) parts.push(`c${[...v.cls].sort().join(';')}`);
  if (v.names?.length) parts.push(`n${v.names.map(nameKey).sort().join(';')}`);
  if (v.str !== undefined) parts.push(`s${v.str}`);
  if (v.isPath) parts.push('/');
  if (depth < 3) {
    if (v.props?.size)
      parts.push(
        `p{${[...v.props.entries()]
          .map(([k, x]) => `${k}:${signature(x, depth + 1)}`)
          .sort()
          .join(',')}}`,
      );
    if (v.elem) parts.push(`e[${signature(v.elem, depth + 1)}]`);
  } else if (v.props?.size || v.elem) parts.push('deep');
  return parts.join('|');
}

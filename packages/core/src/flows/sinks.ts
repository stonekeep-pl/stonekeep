/**
 * Recognises the calls where a value leaves the function: `console`, a configured logger and the
 * one configured HTTP client. Names decide here, values are followed in `propagate.ts`.
 *
 * A URL in the code is never kept or returned: a target is known only by its configured name.
 */
import type ts from 'typescript';
import type { Binding, FileContext, TypeScript } from './internal.js';
import type { FlowLimit, RecipientCategory, SinkKind } from './types.js';

export type LoggerMask = 'objects' | 'all' | undefined;

export interface SinkCall {
  kind: SinkKind;
  recipient: RecipientCategory;
  recipientName?: string | undefined;
  /** Arguments that leave the function. */
  payload: readonly ts.Expression[];
  limits: readonly FlowLimit[];
  /**
   * The logger is created in this file with masking rules. `redact` paths apply to objects and not
   * to message text; a format of one's own can change everything.
   */
  masks?: LoggerMask;
}

export const MASK_NAME =
  /mask|redact|anonymi[sz]|pseudonymi[sz]|obfuscat|scrub|saniti[sz]|censor|hash|hmac|digest|encrypt|tokeni[sz]e/i;

/** A chain of constants longer than this is not a simple alias any more. */
const MAX_DEPTH = 8;

const NOT_LOGGING = new Set([
  'isLevelEnabled',
  'flush',
  'on',
  'once',
  'off',
  'end',
  'close',
  'removeListener',
  'setLevel',
]);
const URL_FIRST = new Set([
  'get',
  'delete',
  'head',
  'options',
  'post',
  'put',
  'patch',
  'postForm',
  'putForm',
  'patchForm',
]);
const WITH_BODY = new Set(['post', 'put', 'patch', 'postForm', 'putForm', 'patchForm']);
const NOT_SENDING = new Set([
  'create',
  'extend',
  'isAxiosError',
  'isCancel',
  'getUri',
  'toFormData',
  'formToJSON',
]);
const URL_KEYS = ['url', 'uri', 'path', 'pathname'];
const BASE_KEYS = ['baseURL', 'baseUrl', 'prefixUrl', 'origin', 'hostname', 'host'];
const MASK_OPTIONS = ['redact', 'serializers', 'mixin', 'maskValuesOfKeys', 'maskPaths'];
/** Code of one's own that sees every log entry. */
const HOOK_OPTIONS = ['format', 'transports', 'hooks'];

/**
 * Visits every node below `root`. Without recursion: a sum of thousands of parts is a tree as deep.
 * `visit` returns false to leave out what is below a node.
 */
export function walk(
  ts: TypeScript,
  root: ts.Node,
  visit: (node: ts.Node) => boolean | undefined,
): void {
  const waiting = [root];
  for (let node = waiting.pop(); node; node = waiting.pop())
    if (visit(node) !== false)
      ts.forEachChild(node, (child) => {
        waiting.push(child);
      });
}

/** The expression without parentheses, type assertions, `!` and `await`. */
export function unwrap(ts: TypeScript, expression: ts.Expression): ts.Expression {
  let e = expression;
  while (
    ts.isParenthesizedExpression(e) ||
    ts.isAsExpression(e) ||
    ts.isSatisfiesExpression(e) ||
    ts.isTypeAssertionExpression(e) ||
    ts.isNonNullExpression(e) ||
    ts.isAwaitExpression(e)
  )
    e = e.expression;
  return e;
}

/** The initializer of `const x = …`. A variable that can be assigned again has none. */
export function constantInitializer(
  ctx: FileContext,
  binding: Binding | undefined,
): ts.Expression | undefined {
  if (binding?.kind !== 'variable' || !binding.constant) return undefined;
  const { parent } = binding.identifier;
  return ctx.ts.isVariableDeclaration(parent) && parent.name === binding.identifier
    ? parent.initializer
    : undefined;
}

/** The text of `'a'`, or of a constant that holds it. */
export function elementKey(ctx: FileContext, key: ts.Expression): string | undefined {
  const { ts } = ctx;
  const e = unwrap(ts, key);
  if (!ts.isIdentifier(e)) return ctx.staticKey(e);
  const value = constantInitializer(ctx, ctx.resolve(e));
  const text = value && unwrap(ts, value);
  return text && ts.isStringLiteralLike(text) ? text.text : undefined;
}

/** The name in `{ a: … }`, `{ 'a': … }` and `{ [KEY]: … }`. */
export function propertyKey(ctx: FileContext, key: ts.PropertyName): string | undefined {
  return ctx.ts.isComputedPropertyName(key) ? elementKey(ctx, key.expression) : ctx.staticKey(key);
}

export interface Member {
  object: ts.Expression;
  /** `undefined`: the key is computed. */
  name: string | undefined;
}

/** `a.b`, `a?.b` and `a['b']`. */
export function memberOf(ctx: FileContext, expression: ts.Expression): Member | undefined {
  const { ts } = ctx;
  if (ts.isPropertyAccessExpression(expression))
    return { object: expression.expression, name: expression.name.text };
  if (ts.isElementAccessExpression(expression))
    return {
      object: expression.expression,
      name: elementKey(ctx, expression.argumentExpression),
    };
  return undefined;
}

/** The function of this file that a called name stands for. */
export function localFunction(
  ctx: FileContext,
  callee: ts.Expression,
): ts.FunctionLikeDeclaration | undefined {
  const { ts } = ctx;
  const e = unwrap(ts, callee);
  if (ts.isArrowFunction(e) || ts.isFunctionExpression(e)) return e;
  if (!ts.isIdentifier(e)) return undefined;
  const binding = ctx.resolve(e);
  if (binding?.kind === 'function') {
    const { parent } = binding.identifier;
    return ts.isFunctionDeclaration(parent) || ts.isFunctionExpression(parent) ? parent : undefined;
  }
  const initializer = constantInitializer(ctx, binding);
  if (initializer === undefined) return undefined;
  const value = unwrap(ts, initializer);
  return ts.isArrowFunction(value) || ts.isFunctionExpression(value) ? value : undefined;
}

/** `logger`, `this.logger`, `process.env.COURIER_URL`, with the identifier it starts from. */
export function dottedName(
  ctx: FileContext,
  expression: ts.Expression,
): { name: string; root: ts.Identifier | undefined } | undefined {
  const { ts } = ctx;
  const parts: string[] = [];
  let e = unwrap(ts, expression);
  for (;;) {
    if (ts.isIdentifier(e)) return { name: [e.text, ...parts].join('.'), root: e };
    if (e.kind === ts.SyntaxKind.ThisKeyword)
      return { name: ['this', ...parts].join('.'), root: undefined };
    const member = memberOf(ctx, e);
    if (member?.name === undefined) return undefined;
    parts.unshift(member.name);
    e = unwrap(ts, member.object);
  }
}

/** A value written out in this file is not the object the user meant in the configuration. */
function isLocalLiteral(ts: TypeScript, initializer: ts.Expression): boolean {
  const e = unwrap(ts, initializer);
  return (
    ts.isArrowFunction(e) ||
    ts.isFunctionExpression(e) ||
    ts.isClassExpression(e) ||
    ts.isObjectLiteralExpression(e) ||
    ts.isArrayLiteralExpression(e) ||
    ts.isLiteralExpression(e)
  );
}

/** True when the name in the code can be the configured object, and not a local namesake. */
function canBeConfigured(ctx: FileContext, root: ts.Identifier | undefined): boolean {
  const binding = root && ctx.resolve(root);
  if (binding === undefined || binding.kind === 'import' || binding.kind === 'parameter')
    return true;
  if (binding.kind !== 'variable') return false;
  const initializer = constantInitializer(ctx, binding);
  return initializer === undefined || !isLocalLiteral(ctx.ts, initializer);
}

function isGlobal(ctx: FileContext, identifier: ts.Identifier, name: string): boolean {
  return identifier.text === name && ctx.resolve(identifier) === undefined;
}

/** `console`, `fetch`, also as `globalThis.console`. */
function isGlobalObject(ctx: FileContext, expression: ts.Expression, name: string): boolean {
  const e = unwrap(ctx.ts, expression);
  if (ctx.ts.isIdentifier(e)) return isGlobal(ctx, e, name);
  const member = memberOf(ctx, e);
  if (member?.name !== name) return false;
  const object = unwrap(ctx.ts, member.object);
  return (
    ctx.ts.isIdentifier(object) &&
    ['globalThis', 'window', 'self', 'global'].some((g) => isGlobal(ctx, object, g))
  );
}

interface Lookup {
  value: ts.Expression | undefined;
  /** The syntax does not settle it: a spread, a computed key or a later assignment can change it. */
  open: boolean;
}

/** One of the options `names` in an object literal, or in a constant that holds one. */
function lookup(
  ctx: FileContext,
  expression: ts.Expression | undefined,
  names: readonly string[],
  depth = 0,
): Lookup {
  if (expression === undefined) return { value: undefined, open: false };
  if (depth > MAX_DEPTH) return { value: undefined, open: true };
  const { ts } = ctx;
  const e = unwrap(ts, expression);
  if (ts.isIdentifier(e)) {
    const binding = ctx.resolve(e);
    const initializer = constantInitializer(ctx, binding);
    if (!binding || !initializer) return { value: undefined, open: true };
    const found = lookup(ctx, initializer, names, depth + 1);
    const changed = assignedKeys(ctx).get(binding);
    return changed && (changed.has('*') || names.some((name) => changed.has(name)))
      ? { ...found, open: true }
      : found;
  }
  if (!ts.isObjectLiteralExpression(e)) return { value: undefined, open: true };
  for (const name of names) {
    let value: ts.Expression | undefined;
    let open = false;
    for (const property of e.properties) {
      if (ts.isShorthandPropertyAssignment(property) && property.name.text === name)
        [value, open] = [property.name, false];
      else if (ts.isPropertyAssignment(property)) {
        const key = propertyKey(ctx, property.name);
        if (key === name) [value, open] = [property.initializer, false];
        else if (key === undefined) open = true;
      } else if (ts.isMethodDeclaration(property)) {
        // the caller asks only if it is there
        if (propertyKey(ctx, property.name) === name) [value, open] = [e, false];
      } else if (ts.isSpreadAssignment(property)) {
        const spread = lookup(ctx, property.expression, [name], depth + 1);
        if (spread.value) ({ value, open } = spread);
        else open ||= spread.open;
      }
    }
    if (value || (open && name === names.at(-1))) return { value, open };
  }
  return { value: undefined, open: false };
}

function option(
  ctx: FileContext,
  expression: ts.Expression | undefined,
  names: readonly string[],
): ts.Expression | undefined {
  return lookup(ctx, expression, names).value;
}

const assigned = new WeakMap<ts.SourceFile, ReadonlyMap<Binding, ReadonlySet<string>>>();

/** Properties written after an object was made: `request.url = …`, `api.defaults.baseURL = …`. */
function assignedKeys(ctx: FileContext): ReadonlyMap<Binding, ReadonlySet<string>> {
  const known = assigned.get(ctx.sourceFile);
  if (known) return known;
  const { ts } = ctx;
  const found = new Map<Binding, Set<string>>();
  walk(ts, ctx.sourceFile, (node) => {
    ctx.tick();
    if (
      ts.isBinaryExpression(node) &&
      node.operatorToken.kind >= ts.SyntaxKind.FirstAssignment &&
      node.operatorToken.kind <= ts.SyntaxKind.LastAssignment
    ) {
      let target = unwrap(ts, node.left);
      let key: string | undefined;
      for (let m = memberOf(ctx, target); m; m = memberOf(ctx, target)) {
        key = m.name ?? '*';
        target = unwrap(ts, m.object);
      }
      const binding = key !== undefined && ts.isIdentifier(target) && ctx.resolve(target);
      if (binding && key !== undefined)
        found.set(binding, (found.get(binding) ?? new Set()).add(key));
    }
    return undefined;
  });
  assigned.set(ctx.sourceFile, found);
  return found;
}

interface LoggerRef {
  kind: 'console' | 'logger';
  masks: LoggerMask;
}

/** What the options of a logger made in this file do to its entries. */
function maskOf(ctx: FileContext, args: readonly ts.Expression[] | undefined): LoggerMask {
  let mask: LoggerMask;
  for (const arg of args ?? []) {
    for (const name of HOOK_OPTIONS) {
      const value = option(ctx, arg, [name]);
      if (value && hasOwnCode(ctx, value)) return 'all';
    }
    // of the formatters of pino only `log` gets the entry
    const formatters = lookup(ctx, arg, ['formatters']).value;
    const formatter = formatters && lookup(ctx, formatters, ['log']);
    if (option(ctx, arg, MASK_OPTIONS) ?? formatter?.value ?? (formatter?.open ? arg : undefined))
      mask = 'objects';
  }
  return mask;
}

/** A function of this file, or a name that speaks of masking, in the format of a logger. */
function hasOwnCode(ctx: FileContext, node: ts.Node, depth = 0): boolean {
  const { ts } = ctx;
  if (depth > MAX_DEPTH * 2) return true;
  if (ts.isArrowFunction(node) || ts.isFunctionExpression(node) || ts.isMethodDeclaration(node))
    return true;
  if (ts.isIdentifier(node)) {
    if (MASK_NAME.test(node.text)) return true;
    const binding = ctx.resolve(node);
    if (binding?.kind === 'function') return true;
    const initializer = constantInitializer(ctx, binding);
    return initializer !== undefined && hasOwnCode(ctx, initializer, depth + 1);
  }
  if (ts.isCallExpression(node)) {
    // `printf((entry) => …)` is the usual way to lay out a line
    const name = memberOf(ctx, unwrap(ts, node.expression))?.name;
    if (name === 'printf') return node.arguments.some((arg) => MASK_NAME.test(arg.getText()));
  }
  return ts.forEachChild(node, (child) => hasOwnCode(ctx, child, depth + 1) || undefined) ?? false;
}

/** `console`, a configured logger, an alias of one, or `logger.child(…)`. */
function loggerOf(
  ctx: FileContext,
  expression: ts.Expression | undefined,
  depth = 0,
): LoggerRef | undefined {
  if (expression === undefined || depth > MAX_DEPTH) return undefined;
  const { ts, config } = ctx;
  const e = unwrap(ts, expression);
  if (isGlobalObject(ctx, e, 'console')) return { kind: 'console', masks: undefined };

  if (ts.isCallExpression(e)) {
    const member = memberOf(ctx, unwrap(ts, e.expression));
    if (member?.name !== 'child') return undefined;
    const parent = loggerOf(ctx, member.object, depth + 1);
    return (
      parent && {
        ...parent,
        masks: parent.masks ?? maskOf(ctx, e.arguments.slice(1)),
      }
    );
  }

  const dotted = dottedName(ctx, e);
  if (dotted === undefined) return undefined;
  const initializer = ts.isIdentifier(e) ? constantInitializer(ctx, ctx.resolve(e)) : undefined;
  const configured =
    config.loggers.includes(dotted.name) ||
    // an injected logger: `logger` in the configuration also means `this.logger`
    (dotted.name.startsWith('this.') && config.loggers.includes(dotted.name.slice(5)));
  if (configured && dotted.name !== 'console' && canBeConfigured(ctx, dotted.root)) {
    const created = initializer && unwrap(ts, initializer);
    const inherited = loggerOf(ctx, created, depth + 1);
    return {
      kind: 'logger',
      masks:
        inherited?.masks ??
        (created && (ts.isCallExpression(created) || ts.isNewExpression(created))
          ? maskOf(ctx, created.arguments)
          : undefined),
    };
  }
  return loggerOf(ctx, initializer, depth + 1);
}

/** A method taken off the logger: `const { info } = logger`, `const log = console.log`. */
function detachedMethod(ctx: FileContext, callee: ts.Identifier): LoggerRef | undefined {
  const { ts } = ctx;
  const binding = ctx.resolve(callee);
  if (binding?.kind !== 'variable' || !binding.constant) return undefined;
  const initializer = constantInitializer(ctx, binding);
  if (initializer !== undefined) {
    let method = unwrap(ts, initializer);
    if (ts.isCallExpression(method)) {
      // `logger.info.bind(logger)`
      const bound = memberOf(ctx, unwrap(ts, method.expression));
      if (bound?.name === 'bind') method = unwrap(ts, bound.object);
    }
    const member = memberOf(ctx, method);
    return member?.name === undefined || NOT_LOGGING.has(member.name)
      ? undefined
      : loggerOf(ctx, member.object);
  }
  const element = binding.identifier.parent;
  if (!ts.isBindingElement(element) || element.dotDotDotToken) return undefined;
  const declaration = element.parent.parent;
  return ts.isVariableDeclaration(declaration) ? loggerOf(ctx, declaration.initializer) : undefined;
}

function loggerCall(ctx: FileContext, callee: ts.Expression): LoggerRef | undefined {
  const { ts } = ctx;
  const member = memberOf(ctx, callee);
  if (member !== undefined) {
    const direct =
      member.name !== undefined && NOT_LOGGING.has(member.name)
        ? undefined
        : loggerOf(ctx, member.object);
    if (direct) return direct;
  }
  if (ts.isIdentifier(callee)) {
    const detached = detachedMethod(ctx, callee);
    if (detached) return detached;
  }
  // `debug('…')`: a logger that is called itself, when the user named it
  const self = loggerOf(ctx, callee);
  return self?.kind === 'logger' ? self : undefined;
}

interface Target {
  name: string;
  kind: 'own_service' | 'external_service';
  /** Something after the name or in the request can still change the host. */
  open?: boolean;
}
/** `relative`: a path without a host, so the base address of the client decides. */
type TargetRef = Target | 'relative' | undefined;

function configuredTarget(ctx: FileContext, name: string): Target | undefined {
  const targets = ctx.config.http?.targets ?? {};
  return Object.hasOwn(targets, name) ? targets[name] : undefined;
}

function isRelative(text: string, whole: boolean): boolean {
  if (text.startsWith('//') || /^[a-z][a-z\d+.-]*:/i.test(text)) return false;
  return whole || text.startsWith('/') || text.startsWith('?') || text.includes('/');
}

function opened(target: TargetRef, open: boolean): TargetRef {
  return open && typeof target === 'object' ? { ...target, open } : target;
}

/** `${URL}${suffix}` and `URL + '.example'` can name another host; `URL + '/path'` cannot. */
function canExtendHost(next: string | undefined): boolean {
  return next === undefined || /^[.:@-]/.test(next);
}

/** Who a URL expression points to, judged by the part that holds the host. */
function targetOf(ctx: FileContext, expression: ts.Expression | undefined, depth = 0): TargetRef {
  if (expression === undefined || depth > MAX_DEPTH) return undefined;
  const { ts } = ctx;
  let e = unwrap(ts, expression);
  let next: ts.Expression | undefined;
  while (ts.isBinaryExpression(e) && e.operatorToken.kind === ts.SyntaxKind.PlusToken) {
    next = unwrap(ts, e.right);
    e = unwrap(ts, e.left);
  }
  if (next) {
    if (ts.isStringLiteralLike(e)) return isRelative(e.text, false) ? 'relative' : undefined;
    const text = ts.isStringLiteralLike(next)
      ? next.text
      : ts.isTemplateExpression(next) && next.head.text !== ''
        ? next.head.text
        : undefined;
    return opened(targetOf(ctx, e, depth + 1), canExtendHost(text));
  }
  if (ts.isStringLiteralLike(e)) return isRelative(e.text, true) ? 'relative' : undefined;
  if (ts.isTemplateExpression(e)) {
    if (e.head.text !== '') return isRelative(e.head.text, false) ? 'relative' : undefined;
    const [span, more] = e.templateSpans;
    const text = span?.literal.text ?? '';
    return opened(
      targetOf(ctx, span?.expression, depth + 1),
      text === '' ? more !== undefined : canExtendHost(text),
    );
  }

  if (ts.isNewExpression(e) && ts.isIdentifier(e.expression)) {
    const [first, base] = e.arguments ?? [];
    if (isGlobal(ctx, e.expression, 'Request')) return targetOf(ctx, first, depth + 1);
    if (!isGlobal(ctx, e.expression, 'URL')) return undefined;
    const target = targetOf(ctx, first, depth + 1);
    return target === 'relative' && base ? targetOf(ctx, base, depth + 1) : target;
  }
  if (ts.isCallExpression(e)) {
    const member = memberOf(ctx, unwrap(ts, e.expression));
    return member?.name === 'toString' ? targetOf(ctx, member.object, depth + 1) : undefined;
  }

  const dotted = dottedName(ctx, e);
  if (dotted === undefined) return undefined;
  const binding = dotted.root && ctx.resolve(dotted.root);
  const initializer = ts.isIdentifier(e) ? constantInitializer(ctx, binding) : undefined;
  const target = configuredTarget(ctx, dotted.name);
  // A parameter, a `let` or a constant of an inner function can be a namesake with another value.
  const trusted =
    binding === undefined ||
    binding.kind === 'import' ||
    (binding.constant && binding.owner === ctx.sourceFile);
  if (target && trusted) return target;
  const environment = /^process\.env\.([^.]+)$/.exec(dotted.name)?.[1];
  if (environment !== undefined && binding === undefined) return configuredTarget(ctx, environment);
  const member = memberOf(ctx, e);
  if (member?.name === 'href') return targetOf(ctx, member.object, depth + 1);
  // `url.host = other` on a URL object
  const changed = binding !== undefined && assignedKeys(ctx).has(binding);
  return opened(targetOf(ctx, initializer, depth + 1), changed);
}

interface ClientRef {
  /** Address given to `create({ baseURL })`. */
  base: Lookup;
}

const NO_BASE: Lookup = { value: undefined, open: false };

/** The configured HTTP client, an alias of it, or `client.create({ … })`. */
function clientOf(
  ctx: FileContext,
  expression: ts.Expression | undefined,
  depth = 0,
): ClientRef | undefined {
  const client = ctx.config.http?.client;
  if (client === undefined || expression === undefined || depth > MAX_DEPTH) return undefined;
  const { ts } = ctx;
  const e = unwrap(ts, expression);
  if (ts.isCallExpression(e)) {
    const member = memberOf(ctx, unwrap(ts, e.expression));
    if (member?.name !== 'create' && member?.name !== 'extend') return undefined;
    const parent = clientOf(ctx, member.object, depth + 1);
    const own = lookup(ctx, e.arguments[0], BASE_KEYS);
    return parent && { base: own.value || own.open ? own : parent.base };
  }
  if (isGlobalObject(ctx, e, client)) return { base: NO_BASE };
  const dotted = dottedName(ctx, e);
  if (dotted === undefined) return undefined;
  const binding = ts.isIdentifier(e) ? ctx.resolve(e) : undefined;
  const initializer = constantInitializer(ctx, binding);
  // `api.defaults.baseURL = …`
  const changed = binding !== undefined && assignedKeys(ctx).get(binding)?.has('defaults') === true;
  const withChange = (base: Lookup): ClientRef => ({
    base: changed ? { ...base, open: true } : base,
  });
  if (
    (dotted.name === client || dotted.name === `this.${client}`) &&
    canBeConfigured(ctx, dotted.root)
  ) {
    const created = initializer && unwrap(ts, initializer);
    return withChange(
      created && ts.isCallExpression(created)
        ? lookup(ctx, created.arguments[0], BASE_KEYS)
        : NO_BASE,
    );
  }
  const found = clientOf(ctx, initializer, depth + 1);
  return found && withChange(found.base);
}

function httpCall(
  ctx: FileContext,
  callee: ts.Expression,
  args: readonly ts.Expression[],
): Target | 'unknown' | undefined {
  const { ts } = ctx;
  let client = clientOf(ctx, callee);
  let method: string | undefined = 'request';
  if (client === undefined) {
    const member = memberOf(ctx, callee);
    client = member && clientOf(ctx, member.object);
    method = member?.name;
    if (client === undefined || (method !== undefined && NOT_SENDING.has(method))) return undefined;
  }
  const [first] = args;
  if (first === undefined) return undefined;

  // Only the request settings may name a host. A body with a field `host` is data.
  let url: Lookup = { value: first, open: false };
  let settings: ts.Expression | undefined;
  if (method === 'request') {
    const object = lookup(ctx, first, URL_KEYS);
    const value = unwrap(ts, first);
    const initializer = ts.isIdentifier(value)
      ? constantInitializer(ctx, ctx.resolve(value))
      : undefined;
    if (ts.isObjectLiteralExpression(unwrap(ts, initializer ?? value))) {
      url = object;
      settings = first;
    } else settings = args[1];
  } else if (method !== undefined && URL_FIRST.has(method))
    settings = args[WITH_BODY.has(method) ? 2 : 1];
  else return 'unknown';

  const own = lookup(ctx, settings, BASE_KEYS);
  const direct = url.value && targetOf(ctx, url.value);
  if (typeof direct === 'object') return url.open ? { ...direct, open: true } : direct;
  // an address that cannot be read; a request without one can still have a host
  if (url.value ? direct === undefined : url.open || !own.value) return 'unknown';

  const base = own.value ? own : client.base;
  // No base in sight: the client itself may be named as the target.
  const target = base.value
    ? targetOf(ctx, base.value)
    : configuredTarget(ctx, ctx.config.http?.client ?? '');
  if (typeof target !== 'object') return 'unknown';
  return own.open || base.open || url.open ? { ...target, open: true } : target;
}

/** What a call sends out of the function, or `undefined` when it is not a known sink. */
export function sinkOf(ctx: FileContext, call: ts.CallExpression): SinkCall | undefined {
  const { ts } = ctx;
  let callee = unwrap(ts, call.expression);
  let args: readonly ts.Expression[] = call.arguments;
  const member = memberOf(ctx, callee);
  if (member?.name === 'call' || member?.name === 'apply') {
    // `console.log.call(console, value)`
    callee = unwrap(ts, member.object);
    args = args.slice(1);
  }

  const logger = loggerCall(ctx, callee);
  if (logger)
    return {
      kind: logger.kind,
      recipient: 'application_log',
      payload: args,
      limits: [],
      masks: logger.masks,
    };

  const target = httpCall(ctx, callee, args);
  if (target === undefined) return undefined;
  if (target === 'unknown')
    return { kind: 'http', recipient: 'unknown', payload: args, limits: ['dynamic_target'] };
  return {
    kind: 'http',
    recipient: target.kind,
    recipientName: target.name,
    payload: args,
    limits: target.open ? ['dynamic_target'] : [],
  };
}

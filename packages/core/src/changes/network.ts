/**
 * Calls in TypeScript that reach the network and that the settings do not describe: `fetch`,
 * `XMLHttpRequest`, the modules of Node.js, other HTTP libraries and clients of known services. The
 * flow analysis follows one configured client, so it says nothing about these.
 *
 * Found is a call, not data: what the request carries is not known here and nothing claims it.
 */
import { createHash } from 'node:crypto';
import type ts from 'typescript';
import { StonekeepError } from '../errors.js';
import { isComponentFile } from './component.js';
import type { DataMap } from '../types.js';
import { flowsConfigSchema, type FlowsConfig, type FlowsConfigInput } from '../flows/config.js';
import { loadTypeScript, type FileContext, type TypeScript } from '../flows/internal.js';
import { isFunctionWithBody } from '../flows/scopes.js';
import {
  constantInitializer,
  dottedName,
  memberOf,
  propertyKey,
  sinkOf,
  unwrap,
  walk,
} from '../flows/sinks.js';
import { isOwnHost, nameWithHost, normalHost } from '../flows/paths/address.js';
import { buildModelIndex, createFileContext, resolveModule } from '../flows/sources.js';

export interface NetworkCall {
  file: string;
  line: number;
  /** `fetch`, `XMLHttpRequest`, or the name of the module. */
  via: string;
  /** A name from the code, a host or a package. Missing: the address is made at run time. */
  recipient?: string | undefined;
  /** The recipient is a host, written in the code. */
  isHost?: true | undefined;
  /** The constant that holds the address of `recipient`. */
  inCode?: string | undefined;
  /** First and last line of the function around the call: what it sends is made there. */
  within?: readonly [number, number] | undefined;
  /** The file was read to its end, and nothing in that function goes out that is, or can be, data of a person. */
  isPlain?: true | undefined;
}

export interface SourceText {
  path: string;
  text: string;
}

/** The project of one version, read only for the constants that a changed file imports. */
export interface ProjectSources {
  has(path: string): boolean;
  read(path: string): string | undefined;
}

const GLOBAL_FUNCTIONS = new Set(['fetch', 'importScripts']);
const GLOBAL_CLASSES = new Set(['XMLHttpRequest', 'WebSocket', 'EventSource', 'WebTransport']);
const GLOBAL_OBJECTS = ['globalThis', 'window', 'self', 'global'];

/** Modules of Node.js also listen, so only what opens a connection counts. */
const NODE_MODULES: Readonly<Record<string, readonly string[]>> = {
  http: ['request', 'get'],
  https: ['request', 'get'],
  http2: ['connect'],
  net: ['connect', 'createConnection'],
  tls: ['connect'],
  dgram: ['createSocket'],
};
const HTTP_LIBRARIES = new Set(
  'axios got ky node-fetch cross-fetch isomorphic-fetch whatwg-fetch undici superagent needle request request-promise phin wretch ofetch redaxios bent ws socket.io-client graphql-request @apollo/client'.split(
    ' ',
  ),
);
/** The package is the recipient: its client has one address of its own. */
const SERVICES =
  /^(?:openai|@anthropic-ai\/sdk|@google\/genai|@google\/generative-ai|@mistralai\/mistralai|cohere-ai|groq-sdk|ollama|replicate|@huggingface\/inference|@aws-sdk\/client-.+|@azure\/.+|@google-cloud\/.+|nodemailer|@sendgrid\/mail|mailgun\.js|postmark|resend|twilio|@slack\/.+|stripe|@sentry\/.+|posthog-(?:node|js)|mixpanel(?:-browser)?|@amplitude\/.+|firebase(?:-admin)?(?:\/.+)?|@supabase\/supabase-js|algoliasearch|@hubspot\/api-client)$/;

/** These prepare a client and send nothing. */
const NOT_SENDING =
  /^(?:create|extend|init|configure|setApiKey|createTransport|createClient|getClient|isAxiosError|isCancel|defaults|initializeApp)$/;

const MAX_DEPTH = 8;

/**
 * New or changed calls in the files of a change. A call is the same when the function around it
 * reads the same without spaces and comments, so moved and reformatted code asks nothing again. Nor
 * does a function that only became a method or an arrow function, or that calls a parameter by
 * another name.
 */
export async function changedNetworkCalls(
  before: readonly SourceText[],
  now: readonly SourceText[],
  settings: readonly FlowsConfigInput[],
  map: DataMap,
  isLate: () => boolean = () => false,
  project?: { before: ProjectSources; now: ProjectSources },
  /** See `hostsBefore` of `analysePaths`. */
  hostsBefore?: ReadonlySet<string>,
): Promise<{
  calls: NetworkCall[];
  /** Files of `now` with syntax errors. */
  unreadable: string[];
  /** Nested too deeply for the stack, or not reached before `isLate`, in either version. */
  unfinished: { before: string[]; now: string[] };
}> {
  const unfinished = { before: [] as string[], now: [] as string[] };
  if (now.length === 0 || settings.length === 0) return { calls: [], unreadable: [], unfinished };
  const ts = await loadTypeScript();
  const configs = settings.map((s) => flowsConfigSchema.parse(s));
  let ticks = 0;
  const tick = (): void => {
    if ((++ticks & 255) === 0 && isLate()) throw new OutOfTime();
  };
  const opened = new Map<string, NetworkContext | undefined>();
  type Settings = Map<string, { ctx: NetworkContext; value: ts.Expression }[]>;
  const known = new Map<string, Settings>();
  /** `process.env.CRM_URL = 'https://…'` in the files of the change. */
  const settingsOf = (side: 'before' | 'now', config: FlowsConfig): Settings => {
    const key = `${side} ${configs.indexOf(config)}`;
    const old = known.get(key);
    if (old) return old;
    const found: Settings = new Map();
    known.set(key, found);
    for (const source of side === 'before' ? before : now) {
      if (!SETS_ENV.test(source.text)) continue;
      const ctx = opening(side, config, source.path, source.text);
      if (ctx)
        walk(ts, ctx.sourceFile, (node) => {
          tick();
          for (const set of envSettings(ctx, node))
            found.set(set.name, [...(found.get(set.name) ?? []), { ctx, value: set.value }]);
          return undefined;
        });
    }
    return found;
  };
  const contextIn = (
    side: 'before' | 'now',
    config: FlowsConfig,
    file: string,
    sourceFile: ts.SourceFile,
  ): NetworkContext => {
    const ctx = createFileContext({
      ts,
      file,
      sourceFile,
      config,
      models: buildModelIndex(map, { ...config, models: {}, modelModules: {} }),
      project: { paths: new Set<string>(), parse: () => undefined },
      tick,
    });
    return {
      ...ctx,
      open: (specifier) => {
        const files = project?.[side];
        const path = files && resolveModule(specifier, file, files);
        if (path === undefined) return undefined;
        const key = JSON.stringify([side, configs.indexOf(config), path]);
        if (!opened.has(key)) {
          if (isLate()) throw new OutOfTime();
          opened.set(key, opening(side, config, path));
        }
        return opened.get(key);
      },
      written: (name) => settingsOf(side, config).get(name) ?? [],
    };
  };
  /** A file next to the changed one, only for a constant: when it cannot be read, the name is left. */
  const opening = (
    side: 'before' | 'now',
    config: FlowsConfig,
    path: string,
    given?: string,
  ): NetworkContext | undefined => {
    try {
      const text = given ?? project?.[side].read(path);
      const sourceFile = text === undefined ? undefined : parse(ts, { path, text });
      return sourceFile && contextIn(side, config, path, sourceFile);
    } catch (error) {
      if (error instanceof OutOfTime || error instanceof StonekeepError) throw error;
      return undefined;
    }
  };
  const read = (source: SourceText, side: 'before' | 'now'): Found[] | undefined => {
    if (isLate()) throw new OutOfTime();
    const sourceFile = parse(ts, source);
    if (sourceFile === undefined) return undefined;
    // unknown under any of the settings: an address that the same change adds to them is new
    const all = configs.flatMap((config) => {
      const ctx = contextIn(side, config, source.path, sourceFile);
      return callsOf(ctx, config.targets, hostsBefore, tick);
    });
    return [...new Map(all.map((c) => [`${c.at} ${c.call.via}`, c])).values()];
  };
  /** One file must not end the whole comparison. The error is dropped: it could quote the source. */
  const guarded = (source: SourceText, side: 'before' | 'now'): Found[] | undefined => {
    try {
      return read(source, side);
    } catch (error) {
      if (error instanceof StonekeepError) throw error;
      unfinished[side].push(source.path);
      return [];
    }
  };
  const old = before.flatMap((source) => guarded(source, 'before') ?? []);
  const found: Found[] = [];
  const unreadable: string[] = [];
  for (const source of now) {
    const calls = guarded(source, 'now');
    if (calls === undefined) unreadable.push(source.path);
    else found.push(...calls);
  }
  // what reads the same is matched first, so the looser look can only make fewer calls new
  const changed = withoutPairs(old, found, (f) => f.key);
  const fresh = withoutPairs(changed.old, changed.now, (f) => {
    try {
      return f.meaning();
    } catch (error) {
      if (error instanceof OutOfTime) return undefined;
      throw error;
    }
  });
  return { calls: fresh.now.map((f) => f.call), unreadable, unfinished };
}

/** Leaves out one old call for every new one with the same key. Without a key a call has no pair. */
function withoutPairs(
  old: readonly Found[],
  now: readonly Found[],
  keyOf: (found: Found) => string | undefined,
): { old: Found[]; now: Found[] } {
  if (old.length === 0 || now.length === 0) return { old: [...old], now: [...now] };
  const waiting = new Map<string, Found[]>();
  const left = new Set(old);
  for (const f of old) {
    const key = keyOf(f);
    if (key === undefined) continue;
    const same = waiting.get(key);
    if (same) same.push(f);
    else waiting.set(key, [f]);
  }
  const alone = now.filter((f) => {
    const key = keyOf(f);
    const pair = key === undefined ? undefined : waiting.get(key)?.pop();
    if (pair) left.delete(pair);
    return pair === undefined;
  });
  return { old: [...left], now: alone };
}

class OutOfTime extends Error {}

interface NetworkContext extends FileContext {
  /** The file that an import of this one means, when it is in the project and can be read. */
  open(specifier: string): NetworkContext | undefined;
  /** What the changed files of this version write to a variable of the server. */
  written(name: string): readonly { ctx: NetworkContext; value: ts.Expression }[];
}

interface Found {
  call: NetworkCall;
  key: string;
  /** Like `key`, for the function by what it does. Worked out only for a call without a pair. */
  meaning: () => string;
  at: number;
}

/** Undefined for a file with syntax errors: a repaired tree may mislead. */
function parse(ts: TypeScript, { path, text }: SourceText): ts.SourceFile | undefined {
  const { diagnostics = [] } = ts.transpileModule(text, {
    // code in a declaration file runs like any other, and the compiler would not even look at it
    fileName: isComponentFile(path)
      ? `${path}.ts`
      : path.replace(/\.d\.((?:[^/]+\.)?[cm]?ts)$/i, '.$1'),
    reportDiagnostics: true,
    compilerOptions: { target: ts.ScriptTarget.Latest, jsx: ts.JsxEmit.Preserve },
  });
  if (diagnostics.some((d) => d.category === ts.DiagnosticCategory.Error && d.code < 2000))
    return undefined;
  return ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true);
}

function callsOf(
  ctx: NetworkContext,
  settled: FlowsConfig['targets'],
  hostsBefore: ReadonlySet<string> | undefined,
  tick: () => void,
): Found[] {
  const { ts } = ctx;
  const out: Found[] = [];
  const meanings = new Map<ts.Node, string>();
  const meaningOf = (around: ts.Node): string => {
    const known = meanings.get(around) ?? shapeOfFunction(ctx, around, tick);
    meanings.set(around, known);
    return known;
  };
  walk(ts, ctx.sourceFile, (node) => {
    tick();
    if (!ts.isCallExpression(node) && !ts.isNewExpression(node)) return undefined;
    // a call under a constant that is `false` never runs: `flows` follows no path through it either
    const way = neverRuns(ctx, node) ? undefined : networkCall(ctx, node);
    const found = way && undescribed(ctx, way, node, settled, hostsBefore);
    if (found) {
      const around = surroundings(ts, node);
      const lines = ts.getLineAndCharacterOfPosition;
      out.push({
        at: node.getStart(),
        key: JSON.stringify([found.via, found.recipient ?? '', shapeOf(ts, around)]),
        meaning: () => JSON.stringify([found.via, found.recipient ?? '', meaningOf(around)]),
        call: {
          file: ctx.file,
          line: ctx.location(node).line,
          ...found,
          within: [
            lines(ctx.sourceFile, around.getStart()).line + 1,
            lines(ctx.sourceFile, around.end).line + 1,
          ],
        },
      });
    }
    return undefined;
  });
  return out.sort((a, b) => a.at - b.at);
}

/**
 * What a condition is, when a constant of the code settles it: `false`, `true`, a `const` that holds one in
 * this file or an imported one, a member of `{…} as const` or `Object.freeze({…})`, and `!`, `&&`, `||` of
 * these. Never a variable of the server, a `let` or a member of a plain object: those can change.
 */
function truthOf(ctx: NetworkContext, expression: ts.Expression, depth = 0): boolean | undefined {
  const { ts } = ctx;
  if (depth > 8) return undefined;
  const e = unwrap(ts, expression);
  if (e.kind === ts.SyntaxKind.TrueKeyword) return true;
  if (e.kind === ts.SyntaxKind.FalseKeyword) return false;
  if (ts.isPrefixUnaryExpression(e) && e.operator === ts.SyntaxKind.ExclamationToken) {
    const inner = truthOf(ctx, e.operand, depth + 1);
    return inner === undefined ? undefined : !inner;
  }
  if (ts.isBinaryExpression(e)) {
    const and = e.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken;
    if (!and && e.operatorToken.kind !== ts.SyntaxKind.BarBarToken) return undefined;
    const [l, r] = [truthOf(ctx, e.left, depth + 1), truthOf(ctx, e.right, depth + 1)];
    if (and)
      return l === false || r === false ? false : l === true && r === true ? true : undefined;
    return l === true || r === true ? true : l === false && r === false ? false : undefined;
  }
  const valueOf = (
    id: ts.Identifier,
  ): { ctx: NetworkContext; value: ts.Expression | undefined } | undefined => {
    const binding = ctx.resolve(id);
    if (binding?.kind === 'import') return importedValue(ctx, binding.identifier);
    return { ctx, value: constantInitializer(ctx, binding) };
  };
  if (ts.isIdentifier(e)) {
    const at = valueOf(e);
    return at?.value ? truthOf(at.ctx, at.value, depth + 1) : undefined;
  }
  if (ts.isPropertyAccessExpression(e) && ts.isIdentifier(e.expression)) {
    const at = valueOf(e.expression);
    if (!at?.value) return undefined;
    // only an object that nothing can write to
    let whole: ts.Expression = at.value;
    while (ts.isParenthesizedExpression(whole)) whole = whole.expression;
    let object: ts.Expression | undefined;
    if (ts.isAsExpression(whole) && whole.type.getText() === 'const') object = whole.expression;
    else if (
      ts.isCallExpression(whole) &&
      whole.expression.getText() === 'Object.freeze' &&
      whole.arguments[0]
    )
      object = whole.arguments[0];
    if (!object || !ts.isObjectLiteralExpression(object)) return undefined;
    for (const p of object.properties)
      if (ts.isPropertyAssignment(p) && propertyKey(at.ctx, p.name) === e.name.text)
        return truthOf(at.ctx, p.initializer, depth + 1);
  }
  return undefined;
}

/** Is this node in a branch that a constant closes, or after a `return` or `throw` that always comes? */
function neverRuns(ctx: NetworkContext, node: ts.Node): boolean {
  const { ts } = ctx;
  const leaves = (s: ts.Statement): boolean =>
    ts.isReturnStatement(s) ||
    ts.isThrowStatement(s) ||
    (ts.isBlock(s) && s.statements.some(leaves)) ||
    (ts.isIfStatement(s) &&
      ((truthOf(ctx, s.expression) === true && leaves(s.thenStatement)) ||
        (truthOf(ctx, s.expression) === false &&
          s.elseStatement !== undefined &&
          leaves(s.elseStatement))));
  for (let at = node; !ts.isSourceFile(at); at = at.parent) {
    const up = at.parent;
    if (ts.isIfStatement(up) && at !== up.expression) {
      const truth = truthOf(ctx, up.expression);
      if (truth !== undefined && (at === up.thenStatement) !== truth) return true;
    }
    if (ts.isConditionalExpression(up) && at !== up.condition) {
      const truth = truthOf(ctx, up.condition);
      if (truth !== undefined && (at === up.whenTrue) !== truth) return true;
    }
    if (ts.isBinaryExpression(up) && at === up.right) {
      const left = truthOf(ctx, up.left);
      if (up.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken && left === false)
        return true;
      if (up.operatorToken.kind === ts.SyntaxKind.BarBarToken && left === true) return true;
    }
    if ((ts.isBlock(up) || ts.isSourceFile(up)) && ts.isStatement(at)) {
      for (const s of up.statements) {
        if (s === at) break;
        // a function that is declared after a `return` is still declared
        if (leaves(s) && !ts.isFunctionDeclaration(at)) return true;
      }
    }
  }
  return false;
}

/** The nearest function around the call, or the statement when there is none. */
function surroundings(ts: TypeScript, node: ts.Node): ts.Node {
  let statement: ts.Node = node;
  for (let n = node.parent; !ts.isSourceFile(n); n = n.parent) {
    if (isFunctionWithBody(ts, n)) return n;
    statement = n;
  }
  return statement;
}

/** The syntax without spaces, comments and the kind of quotes. */
function shapeOf(ts: TypeScript, root: ts.Node): string {
  const hash = createHash('sha256');
  walk(ts, root, (node) => {
    const text = ts.isIdentifier(node) || ts.isLiteralExpression(node) ? node.text : '';
    const part =
      ts.isTemplateHead(node) || ts.isTemplateMiddleOrTemplateTail(node) ? node.text : '';
    hash.update(`${node.kind}:${JSON.stringify(text + part)};`);
    return undefined;
  });
  return hash.digest('hex');
}

/**
 * The shape of what a function does: its parameters and its body, without its name, its form and the
 * type of its result. A parameter counts by its position, so it can have any name. The name of a
 * property stays: `{ tresc }` and `{ telefon }` send something else.
 */
function shapeOfFunction(ctx: FileContext, root: ts.Node, tick: () => void): string {
  const { ts } = ctx;
  if (!isFunctionWithBody(ts, root)) return shapeOf(ts, root);
  const hash = createHash('sha256');
  const add = (kind: ts.SyntaxKind, text: string): void => {
    hash.update(`${kind}:${JSON.stringify(text)};`);
  };
  const { Identifier, PropertyAssignment } = ts.SyntaxKind;
  const look = (part: ts.Node): void => {
    walk(ts, part, (node) => {
      tick();
      if (ts.isIdentifier(node)) {
        const { parent } = node;
        const place = isNameOnly(ts, node) ? undefined : parameterPlace(ctx, node);
        add(Identifier, place ?? node.text);
        // `{ tresc }` is `{ tresc: tresc }`, in a parameter too
        if (
          (ts.isShorthandPropertyAssignment(parent) && parent.name === node) ||
          (ts.isBindingElement(parent) &&
            ts.isObjectBindingPattern(parent.parent) &&
            parent.name === node &&
            !parent.propertyName &&
            !parent.dotDotDotToken)
        )
          add(Identifier, node.text);
        return undefined;
      }
      const isPiece = ts.isTemplateHead(node) || ts.isTemplateMiddleOrTemplateTail(node);
      add(
        ts.isShorthandPropertyAssignment(node) ? PropertyAssignment : node.kind,
        ts.isLiteralExpression(node) || isPiece ? node.text : '',
      );
      return undefined;
    });
    hash.update('|');
  };
  const isPlainFunction = !(
    ts.isConstructorDeclaration(root) ||
    ts.isGetAccessorDeclaration(root) ||
    ts.isSetAccessorDeclaration(root)
  );
  if (!isPlainFunction) add(root.kind, '');
  for (const parameter of [...(root.typeParameters ?? []), ...root.parameters]) look(parameter);
  hash.update('body|');
  const { body } = root;
  const [only, ...more] = body && ts.isBlock(body) ? body.statements : [];
  const result =
    only && more.length === 0 && ts.isReturnStatement(only) ? only.expression : undefined;
  if (result) look(unwrap(ts, result));
  else if (body) look(ts.isBlock(body) ? body : unwrap(ts, body));
  return hash.digest('hex');
}

/** The name of a property, a type or a label, and not a value: `x` in `a.x`, `{ x: 1 }`. */
function isNameOnly(ts: TypeScript, node: ts.Identifier): boolean {
  const { parent } = node;
  if (ts.isBindingElement(parent)) return parent.propertyName === node;
  if (
    ts.isParameter(parent) ||
    ts.isVariableDeclaration(parent) ||
    ts.isShorthandPropertyAssignment(parent)
  )
    return false;
  return (
    ts.isTypeReferenceNode(parent) ||
    ts.isQualifiedName(parent) ||
    ts.isBreakOrContinueStatement(parent) ||
    ts.isLabeledStatement(parent) ||
    ('name' in parent && parent.name === node)
  );
}

/** Which parameter a name stands for: `@0`, `@1.email`, `^@0` for one of the next function around. */
function parameterPlace(ctx: FileContext, node: ts.Identifier): string | undefined {
  const { ts } = ctx;
  const binding = ctx.resolve(node);
  if (binding?.kind !== 'parameter') return undefined;
  let path = '';
  let at: ts.Node = binding.identifier.parent;
  for (; ts.isBindingElement(at); at = at.parent.parent) {
    const { propertyName, name, dotDotDotToken, parent } = at;
    const isNamed = ts.isObjectBindingPattern(parent) && !dotDotDotToken;
    path = `.${isNamed ? (propertyName ?? name).getText() : [...parent.elements].indexOf(at)}${path}`;
  }
  if (!ts.isParameter(at)) return undefined;
  const owner = at.parent;
  // counted from the name outwards, so a parameter of a callback is not taken for one around it
  let level = '';
  for (let n = node.parent; n !== owner && !ts.isSourceFile(n); n = n.parent)
    if (isFunctionWithBody(ts, n)) level += '^';
  return `${level}@${owner.parameters.indexOf(at)}${path}`;
}

type Call = ts.CallExpression | ts.NewExpression;
type Address = Required<Pick<NetworkCall, 'recipient'>> & Pick<NetworkCall, 'isHost' | 'inCode'>;
interface Way extends Pick<NetworkCall, 'via'>, Partial<Address> {
  /** The settings of the client say who that is, by a name in the code. */
  isNamed?: true;
}

function networkCall(ctx: NetworkContext, node: Call): Way | undefined {
  const { ts } = ctx;
  const callee = unwrap(ts, node.expression);
  const [first] = node.arguments ?? [];
  if (ts.isCallExpression(node)) {
    // the configured client: only an address that the settings do not name
    const sink = sinkOf(ctx, node);
    if (sink?.kind === 'http') {
      const via = ctx.config.http?.client ?? 'http';
      if (sink.recipientName !== undefined) return { via, isNamed: true };
      return isOwnPath(ctx, first) ? undefined : named(via, addressOf(ctx, first));
    }
    if (sink) return undefined;
  }
  const global = globalName(ctx, callee);
  if (global !== undefined) {
    if (ts.isNewExpression(node) ? !GLOBAL_CLASSES.has(global) : !GLOBAL_FUNCTIONS.has(global))
      return undefined;
    if (global === 'XMLHttpRequest') return { via: global };
    return isOwnPath(ctx, first) ? undefined : named(global, addressOf(ctx, first));
  }
  const member = memberOf(ctx, callee);
  if (member?.name === 'sendBeacon' && globalName(ctx, member.object) === 'navigator')
    return isOwnPath(ctx, first) ? undefined : named('sendBeacon', addressOf(ctx, first));

  const from = moduleOf(ctx, callee);
  if (from === undefined) return undefined;
  const module = from.module.replace(/^node:/, '');
  const method = from.path.at(-1);
  if (Object.hasOwn(NODE_MODULES, module))
    return from.direct && method !== undefined && NODE_MODULES[module]?.includes(method) === true
      ? named(module, addressOf(ctx, first))
      : undefined;
  if (ts.isNewExpression(node)) return undefined; // a client that has sent nothing yet
  if (from.direct && method !== undefined && NOT_SENDING.test(method)) return undefined;
  if (SERVICES.test(module)) return { via: module, recipient: module };
  if (!HTTP_LIBRARIES.has(module)) return undefined;
  return isOwnPath(ctx, first) ? undefined : named(module, addressOf(ctx, first));
}

/**
 * The call as it is asked about. Undefined when a person has written in the settings who that is, by any
 * name that the address has in the code. A name says it only while nobody knows the host behind it, or
 * the host is the same as before or is named itself: `CRM_URL` can be filled with any address.
 */
function undescribed(
  ctx: NetworkContext,
  { isNamed, ...way }: Way,
  node: Call,
  settled: FlowsConfig['targets'],
  hostsBefore: ReadonlySet<string> | undefined,
): Way | undefined {
  const { via, recipient, isHost } = way;
  const targets = { ...(isNamed && ctx.config.http?.targets), ...settled };
  const has = (name: string): boolean => Object.hasOwn(targets, name);
  // the package itself: what goes to a service is asked, unless the service is the company's own
  if (recipient !== undefined && recipient === via)
    return has(via) && targets[via]?.kind === 'own_service' ? undefined : way;
  if (isHost && recipient !== undefined && has(recipient)) return undefined;
  const address = node.arguments?.[0];
  const all = [...(recipient === undefined || isHost ? [] : [recipient]), ...namesOf(ctx, address)];
  const names = all.filter((n) => has(n) || has(n.split('.').pop() ?? n));
  const [name] = names;
  const hosts = hostsBefore ? hostsOf(ctx, address) : [];
  // `process.env.CRM_URL ?? 'https://…'`: a new default leads there until the server says otherwise
  const isDefault = hosts.includes(undefined);
  const other = hosts.find(
    (h) =>
      h !== undefined &&
      !has(h) &&
      !(isDefault && isOwnHost(h)) &&
      !(isDefault ? all : names).some((n) => hostsBefore?.has(nameWithHost(n, h))),
  );
  if (name === undefined) {
    if (!isDefault || other === undefined) return isNamed ? undefined : way;
    const [inCode] = all;
    return { via, recipient: other, isHost: true, ...(inCode !== undefined && { inCode }) };
  }
  return other === undefined ? undefined : { via, recipient: other, isHost: true, inCode: name };
}

/** `CRM_URL`, and what stands behind it: `process.env.CRM_URL`. */
function namesOf(ctx: FileContext, address: ts.Expression | undefined, depth = 0): string[] {
  const e = depth > MAX_DEPTH ? undefined : holderOf(ctx, address);
  const name = e && dottedName(ctx, e);
  if (!name) return [];
  const binding = name.root && ctx.resolve(name.root);
  return [name.name, ...namesOf(ctx, constantInitializer(ctx, binding), depth + 1)];
}

/** The part of an address that holds its host: `HOST` in `https://${HOST}/v1`. */
function holderOf(ctx: FileContext, address: ts.Expression | undefined): ts.Expression | undefined {
  const { ts } = ctx;
  const scheme = /^(?:https?|wss?):\/\/$/i;
  let e = address && unwrap(ts, address);
  let next: ts.Expression | undefined;
  while (e && ts.isBinaryExpression(e)) {
    next = e.right;
    e = unwrap(ts, e.left);
  }
  if (e && next && ts.isStringLiteralLike(e) && scheme.test(e.text)) return head(ctx, next);
  const first = head(ctx, address);
  return first && ts.isTemplateExpression(first) && scheme.test(first.head.text)
    ? head(ctx, first.templateSpans[0]?.expression)
    : first;
}

const named = (via: string, address: Address | undefined): Way => ({ via, ...address });

/** A global that the file does not hide: `fetch`, `window.fetch`. */
function globalName(ctx: FileContext, expression: ts.Expression): string | undefined {
  const { ts } = ctx;
  const e = unwrap(ts, expression);
  if (ts.isIdentifier(e)) return ctx.resolve(e) === undefined ? e.text : undefined;
  const member = memberOf(ctx, e);
  const object = member && unwrap(ts, member.object);
  return object &&
    ts.isIdentifier(object) &&
    GLOBAL_OBJECTS.includes(object.text) &&
    ctx.resolve(object) === undefined
    ? member.name
    : undefined;
}

interface Origin {
  module: string;
  path: string[];
  /** Taken from the module itself and not from an object that it made. */
  direct: boolean;
}

/** The module that a called name comes from, also through `const client = new OpenAI()`. */
function moduleOf(ctx: FileContext, expression: ts.Expression, depth = 0): Origin | undefined {
  if (depth > MAX_DEPTH) return undefined;
  const { ts } = ctx;
  const e = unwrap(ts, expression);
  const member = memberOf(ctx, e);
  if (member) {
    const object = moduleOf(ctx, member.object, depth + 1);
    return object && { ...object, path: [...object.path, member.name ?? ''] };
  }
  if (ts.isCallExpression(e) || ts.isNewExpression(e)) {
    const [first] = e.arguments ?? [];
    const loads =
      e.expression.kind === ts.SyntaxKind.ImportKeyword ||
      (ts.isIdentifier(e.expression) &&
        e.expression.text === 'require' &&
        ctx.resolve(e.expression) === undefined);
    if (loads)
      return first && ts.isStringLiteralLike(first)
        ? { module: first.text, path: [], direct: true }
        : undefined;
    const made = moduleOf(ctx, e.expression, depth + 1);
    return made && { ...made, path: [], direct: false };
  }
  if (!ts.isIdentifier(e)) return undefined;
  const binding = ctx.resolve(e);
  if (binding?.kind === 'import') {
    let node: ts.Node = binding.identifier;
    while (
      !ts.isImportDeclaration(node) &&
      !ts.isImportEqualsDeclaration(node) &&
      !ts.isSourceFile(node)
    )
      node = node.parent;
    const specifier = binding.identifier.parent;
    const own = ts.isImportSpecifier(specifier)
      ? [(specifier.propertyName ?? specifier.name).text]
      : [];
    const source = ts.isImportDeclaration(node)
      ? node.moduleSpecifier
      : ts.isImportEqualsDeclaration(node) && ts.isExternalModuleReference(node.moduleReference)
        ? node.moduleReference.expression
        : undefined;
    return source && ts.isStringLiteralLike(source)
      ? { module: source.text, path: own.filter((n) => n !== 'default'), direct: true }
      : undefined;
  }
  const initializer = constantInitializer(ctx, binding);
  if (initializer) return moduleOf(ctx, initializer, depth + 1);
  // `const { request } = require('https')`
  const element = binding?.identifier.parent;
  if (element && ts.isBindingElement(element) && ts.isVariableDeclaration(element.parent.parent)) {
    const whole = element.parent.parent.initializer;
    const key = element.propertyName ?? element.name;
    const object = whole && moduleOf(ctx, whole, depth + 1);
    return object && ts.isIdentifier(key)
      ? { ...object, path: [...object.path, key.text] }
      : undefined;
  }
  return undefined;
}

/** The first part of an address: what decides the host. */
function head(
  ctx: FileContext,
  expression: ts.Expression | undefined,
  depth = 0,
): ts.Expression | undefined {
  if (expression === undefined || depth > MAX_DEPTH) return undefined;
  const { ts } = ctx;
  const e = unwrap(ts, expression);
  // `process.env.URL ?? ''`, `BASE + '/path'`
  if (ts.isBinaryExpression(e)) return head(ctx, e.left, depth + 1);
  if (ts.isTemplateExpression(e) && e.head.text === '')
    return head(ctx, e.templateSpans[0]?.expression, depth + 1);
  if (ts.isNewExpression(e) && ['URL', 'Request'].includes(globalName(ctx, e.expression) ?? '')) {
    const [path, base] = e.arguments ?? [];
    return head(ctx, base ?? path, depth + 1);
  }
  return e;
}

const textOf = (ts: TypeScript, e: ts.Expression | undefined): string | undefined =>
  e && (ts.isStringLiteralLike(e) ? e.text : ts.isTemplateExpression(e) ? e.head.text : undefined);

/** `/api/cart` in a browser is the application itself, not another recipient. */
function isOwnPath(ctx: FileContext, address: ts.Expression | undefined): boolean {
  const text = textOf(ctx.ts, head(ctx, address));
  return text !== undefined && /^(?:\/(?!\/)|\.{1,2}\/|\?)/.test(text);
}

/** A name or a host. The rest of an address can carry a key, so it is never kept. */
function addressOf(
  ctx: NetworkContext,
  address: ts.Expression | undefined,
  depth = 0,
): Address | undefined {
  const { ts } = ctx;
  const e = head(ctx, address);
  if (e === undefined) return undefined;
  const host = hostOf(ctx, address);
  if (textOf(ts, e) !== undefined) {
    if (host === undefined) return undefined;
    const [inCode] = namesOf(ctx, address);
    return { recipient: host, isHost: true, ...(inCode !== undefined && { inCode }) };
  }
  const name = dottedName(ctx, e);
  if (name === undefined || name.name.length > 80) return undefined;
  const binding = name.root && ctx.resolve(name.root);
  // a parameter or a variable of the function says nothing about where it goes
  const outside =
    binding === undefined ||
    binding.kind === 'import' ||
    (binding.constant && binding.owner === ctx.sourceFile);
  if (!outside) return undefined;
  if (host !== undefined) return { recipient: host, isHost: true, inCode: name.name };
  const initializer = constantInitializer(ctx, binding);
  const inner =
    initializer && depth < MAX_DEPTH && !ts.isIdentifier(unwrap(ts, initializer))
      ? addressOf(ctx, initializer, depth + 1)
      : undefined;
  return inner ?? { recipient: name.name };
}

/** The host that stands in the code, here or behind constants: `ADRESY.partner`, also from another file. */
function hostOf(ctx: NetworkContext, address: ts.Expression | undefined): string | undefined {
  const [host, ...more] = new Set(hostsOf(ctx, address));
  return more.length === 0 ? host : undefined;
}

/** One for each value that the address can have. Undefined for one that the code does not say. */
const hostsOf = (ctx: NetworkContext, address: ts.Expression | undefined): (string | undefined)[] =>
  textsOf(ctx, address, { left: MAX_LOOKS }).map(({ text, isWhole }) => {
    // `https://api.` ends where something was cut off
    if (!HAS_HOST.test(text) && (!isWhole || text.endsWith('.'))) return undefined;
    try {
      return normalHost(new URL(text).hostname) || undefined;
    } catch {
      return undefined;
    }
  });

/** The host is written to its end, whatever comes after it. */
const HAS_HOST = /^[a-z]+:\/\/[^/?#]+[/?#]/i;
/** Expressions that are looked at for one address, and values that it may have. */
const MAX_LOOKS = 200;
const MAX_VALUES = 8;

interface KnownText {
  text: string;
  /** Otherwise only its beginning is known. */
  isWhole: boolean;
}
const NOT_KNOWN: KnownText = { text: '', isWhole: false };

/** The text of an address as far as the code says it, from its beginning to the end of the host. */
function textsOf(
  ctx: NetworkContext,
  expression: ts.Expression | undefined,
  looks: { left: number },
  depth = 0,
): KnownText[] {
  if (expression === undefined || depth > MAX_DEPTH || --looks.left < 0) return [NOT_KNOWN];
  const { ts } = ctx;
  const e = unwrap(ts, expression);
  const next = (x: ts.Expression | undefined, from = ctx): KnownText[] =>
    textsOf(from, x, looks, depth + 1);
  const joined = (left: KnownText[], right: () => KnownText[]): KnownText[] => {
    if (!left.some((l) => l.isWhole && !HAS_HOST.test(l.text))) return left;
    const all = right();
    return left
      .flatMap((l) =>
        l.isWhole && !HAS_HOST.test(l.text)
          ? all.map((r) => ({ text: (l.text + r.text).slice(0, 2000), isWhole: r.isWhole }))
          : [l],
      )
      .slice(0, MAX_VALUES);
  };
  const written = (text: string): KnownText[] => [{ text, isWhole: true }];
  if (ts.isStringLiteralLike(e)) return written(e.text);
  if (ts.isTemplateExpression(e))
    return e.templateSpans.reduce(
      (all, span) =>
        joined(
          joined(all, () => next(span.expression)),
          () => written(span.literal.text),
        ),
      written(e.head.text),
    );
  if (ts.isConditionalExpression(e))
    return [...next(e.whenTrue), ...next(e.whenFalse)].slice(0, MAX_VALUES);
  if (ts.isBinaryExpression(e)) {
    const { PlusToken, QuestionQuestionToken, BarBarToken } = ts.SyntaxKind;
    const op = e.operatorToken.kind;
    if (op !== PlusToken) {
      const left = next(e.left);
      return (op === QuestionQuestionToken || op === BarBarToken) && left.some((l) => !l.isWhole)
        ? [...left, ...next(e.right)].slice(0, MAX_VALUES)
        : left;
    }
    // a long sum leans to the left, and only its beginning matters
    const parts: ts.Expression[] = [];
    let left: ts.Expression = e;
    while (ts.isBinaryExpression(left) && left.operatorToken.kind === ts.SyntaxKind.PlusToken) {
      parts.push(left.right);
      left = unwrap(ts, left.left);
    }
    return parts.reduceRight((all, part) => joined(all, () => next(part)), next(left));
  }
  if (ts.isNewExpression(e) && ['URL', 'Request'].includes(globalName(ctx, e.expression) ?? '')) {
    const [path, base] = e.arguments ?? [];
    return next(base ?? path);
  }
  /** The server knows the variable; the code can write an address to it too. */
  const ofServer = (key: string | undefined): KnownText[] => [
    NOT_KNOWN,
    ...(key === undefined ? [] : ctx.written(key)).flatMap((x) => next(x.value, x.ctx)),
  ];
  const name = dottedName(ctx, e);
  const binding = name?.root && ctx.resolve(name.root);
  if (!binding) return ofServer(envName(name?.name)).slice(0, MAX_VALUES);
  // `const { CRM_URL = 'https://…' } = process.env`
  const { parent } = binding.identifier;
  if (binding.kind === 'variable' && ts.isBindingElement(parent) && name.name === name.root?.text)
    return [
      ...ofServer(envName(destructured(ctx, parent))),
      ...(parent.initializer ? next(parent.initializer) : []),
    ].slice(0, MAX_VALUES);
  let at: { ctx: NetworkContext; value: ts.Expression | undefined } | undefined =
    binding.kind === 'import'
      ? importedValue(ctx, binding.identifier)
      : { ctx, value: constantInitializer(ctx, binding) };
  for (const key of name.name.split('.').slice(1)) {
    const object = at?.value && unwrap(ts, at.value);
    if (!at || !object || !ts.isObjectLiteralExpression(object)) return [NOT_KNOWN];
    const from = at.ctx;
    const property = object.properties.find(
      (p) => p.name !== undefined && propertyKey(from, p.name) === key,
    );
    at = {
      ctx: from,
      value: property && ts.isPropertyAssignment(property) ? property.initializer : undefined,
    };
  }
  return at ? next(at.value, at.ctx) : [NOT_KNOWN];
}

const SETS_ENV =
  /\benv\s*(?:\.\s*\w+|\[[^\]]+\])\s*(?:\?\?|\|\|)?=(?!=)|\bassign\s*\(\s*process\s*\.\s*env\b/;
/** `CRM_URL` of `process.env.CRM_URL`. */
const envName = (name: string | undefined): string | undefined =>
  /^process\.env\.([^.]+)$/.exec(name ?? '')?.[1];

/** The same for `Object.assign(process.env, { CRM_URL: value })`, one for each name that is written there. */
function envSettings(ctx: NetworkContext, node: ts.Node): { name: string; value: ts.Expression }[] {
  const { ts } = ctx;
  const one = setting(ctx, node);
  if (one) return [one];
  if (!ts.isCallExpression(node)) return [];
  const [target, ...given] = node.arguments;
  const callee = dottedName(ctx, node.expression);
  const to = target && dottedName(ctx, target);
  if (callee?.name !== 'Object.assign' || to?.name !== 'process.env') return [];
  if ([callee, to].some((x) => x.root && ctx.resolve(x.root))) return [];
  return given.flatMap((g) => {
    let object: ts.Expression | undefined = unwrap(ts, g);
    // `const ustawienia = { … }` in the same file
    const named = ts.isIdentifier(object) ? ctx.resolve(object) : undefined;
    if (named) object = constantInitializer(ctx, named);
    object = object && unwrap(ts, object);
    if (!object || !ts.isObjectLiteralExpression(object)) return [];
    return object.properties.flatMap((p) => {
      const name = ts.isPropertyAssignment(p) ? propertyKey(ctx, p.name) : undefined;
      return name !== undefined && ts.isPropertyAssignment(p)
        ? [{ name, value: p.initializer }]
        : [];
    });
  });
}

/** `process.env.CRM_URL = value`, also with `??=` and `||=`. */
function setting(
  ctx: NetworkContext,
  node: ts.Node,
): { name: string; value: ts.Expression } | undefined {
  const { ts } = ctx;
  const { EqualsToken, QuestionQuestionEqualsToken, BarBarEqualsToken } = ts.SyntaxKind;
  if (!ts.isBinaryExpression(node)) return undefined;
  const { kind } = node.operatorToken;
  if (![EqualsToken, QuestionQuestionEqualsToken, BarBarEqualsToken].some((k) => k === kind))
    return undefined;
  const target = dottedName(ctx, node.left);
  const name = target?.root && !ctx.resolve(target.root) ? envName(target.name) : undefined;
  return name === undefined ? undefined : { name, value: node.right };
}

/** `process.env.CRM_URL` of `const { CRM_URL } = process.env`. */
function destructured(ctx: NetworkContext, element: ts.BindingElement): string | undefined {
  const { ts } = ctx;
  const whole = element.parent.parent;
  const key = element.propertyName ?? element.name;
  const from =
    ts.isVariableDeclaration(whole) && whole.initializer && dottedName(ctx, whole.initializer);
  return from && ts.isIdentifier(key) ? `${from.name}.${key.text}` : undefined;
}

/** What `export const X = …` in the imported file holds. */
function importedValue(
  ctx: NetworkContext,
  identifier: ts.Identifier,
): { ctx: NetworkContext; value: ts.Expression | undefined } | undefined {
  const { ts } = ctx;
  const specifier = identifier.parent;
  if (!ts.isImportSpecifier(specifier)) return undefined;
  const from = specifier.parent.parent.parent.moduleSpecifier;
  const other = ts.isStringLiteralLike(from) ? ctx.open(from.text) : undefined;
  const wanted = (specifier.propertyName ?? specifier.name).text;
  for (const statement of other?.sourceFile.statements ?? [])
    if (
      ts.isVariableStatement(statement) &&
      (statement.declarationList.flags & ts.NodeFlags.Const) !== 0 &&
      statement.modifiers?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword)
    )
      for (const { name, initializer } of statement.declarationList.declarations)
        if (other && ts.isIdentifier(name) && name.text === wanted)
          return { ctx: other, value: initializer };
  return undefined;
}

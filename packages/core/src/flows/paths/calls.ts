/**
 * Calls that leave the code of the project: functions of the language, packages, PHP functions and
 * the objects of WordPress, WooCommerce and PrestaShop. Each is a sink, a source, a transformation,
 * a function that passes its arguments on, or unknown.
 */
import { NAMES_ADDRESS, TAKES_VALUE, hostOf } from './address.js';
import {
  ADDRESS_PROPS,
  BROWSER_CALLS,
  NODE_EXITS,
  OPENED,
  PHP_MAILS,
  PHP_OPENING_CLASSES,
  PHP_OPENING_METHODS,
  PHP_OPENS,
  PHP_REDIRECTS,
  PHP_SENDS,
  PACKAGE_SOCKETS,
  PHP_SOCKETS,
  SAYS_ADDRESS,
  SOCKETS,
  SOCKET_PACKAGES,
  STREAM_WRITES,
  WINDOWS,
} from './exits.js';
import { own } from './own.js';
import {
  AI_SDK_PROVIDERS,
  LOGGER_PKGS,
  LOG_LEVELS,
  PHP_CLEAN,
  PHP_ENCRYPT,
  PHP_HASH,
  PHP_ESCAPE,
  PHP_PASS,
  PHP_RECORD_CLASSES,
  WOO_HOOKS,
  aiCall,
  analyticsCall,
  httpCall,
  ormCalls,
} from './apis.js';
import {
  serviceSink,
  LOGGER_OBJECT,
  REQUIRED,
  dotted,
  lang,
  payload,
  shortName,
  step,
  writtenNames,
  type Engine,
  type Frame,
  type SinkTarget,
} from './engine.js';
import { channelCall, openQueue } from './channels.js';
import { PIECES, isEmail, isNumber, piecesAt, without } from './cuts.js';
import type { Expr, Pos } from './ir.js';
import { pyLibCall, pyMethod, pyPackage, type PyHelpers } from './py-calls.js';
import type { PathRecipient } from './report.js';
import {
  isHelper,
  isPhpHelper,
  serviceOfClass,
  serviceOfPackage,
  type Service,
} from './services.js';
import {
  TEXT,
  retaint,
  mapTaints,
  EMPTY,
  compact,
  hasData,
  merge,
  mergeAll,
  withStep,
  withSteps,
  type Lib,
  type TargetName,
  type Val,
} from './values.js';

type CallExpr = Extract<Expr, { k: 'call' }>;
type NewExpr = Extract<Expr, { k: 'new' }>;

const ROUTE_METHODS = new Set([
  'get',
  'post',
  'put',
  'patch',
  'delete',
  'all',
  'use',
  'options',
  'head',
]);
const ROUTER_PKGS = new Set(['express', 'fastify', 'express-promise-router', 'restify', 'polka']);
const ROUTER_NAME = /^(?:app|api|server|fastify|express|[a-zA-Z]*[rR]outer|routes?)$/;
const RESPONSE_NAME = /^(?:res|response|reply|NextResponse|Response|ctx|h)$/;
const FS_PKGS = new Set([
  'fs',
  'node:fs',
  'fs/promises',
  'node:fs/promises',
  'fs-extra',
  'graceful-fs',
]);
const FS_WRITES = new Set([
  'writeFile',
  'writeFileSync',
  'appendFile',
  'appendFileSync',
  'outputFile',
  'outputFileSync',
  'writeJson',
  'writeJSON',
  'outputJson',
]);
const CRYPTO_PKGS = new Set(['crypto', 'node:crypto']);
const HASH_PKGS = new Set([
  'bcrypt',
  'bcryptjs',
  'argon2',
  'md5',
  'sha1',
  'sha.js',
  'object-hash',
  'js-sha256',
  'hash.js',
]);
const LODASH = /^(?:lodash|lodash-es|lodash[./][a-zA-Z]+|underscore|ramda|remeda|es-toolkit)$/;

/** Methods of texts and lists that keep what the value holds. */
const PASS_METHODS = new Set([
  'trim',
  'trimStart',
  'trimEnd',
  'toLowerCase',
  'toUpperCase',
  'toLocaleLowerCase',
  'toLocaleUpperCase',
  'toLocaleString',
  'normalize',
  'padStart',
  'padEnd',
  'toString',
  'valueOf',
  'toJSON',
  'toISOString',
  'toFixed',
  'repeat',
  'join',
]);
const SAME_METHODS = new Set([
  'filter',
  'sort',
  'reverse',
  'toSorted',
  'toReversed',
  'flat',
  'values',
  'lean',
  'exec',
  'unwrap',
  'clone',
  'finally',
  'catch',
]);
const CLEAN_METHODS = new Set([
  'includes',
  'startsWith',
  'endsWith',
  'indexOf',
  'lastIndexOf',
  'search',
  'test',
  'localeCompare',
  'some',
  'every',
  'findIndex',
  'keys',
  'has',
  'hasOwnProperty',
]);

const sdk = (name: string, kind: PathRecipient['kind']): PathRecipient => ({
  name,
  kind,
  basis: 'sdk',
});

/** Addresses given in the options of a client: `{ baseURL }`, `['base_uri' => …]`. */
function optionNames(args: readonly Val[]): TargetName[] | undefined {
  for (const a of args)
    for (const key of ['baseURL', 'baseUrl', 'prefixUrl', 'base_uri', 'basePath', 'url']) {
      const names = a.props?.get(key)?.names;
      if (names?.length) return names;
    }
  return undefined;
}

/** The same, or the address that a client is made with: `new Client('https://…')`, `io(process.env.X_URL)`. */
function clientNames(args: readonly Val[]): TargetName[] | undefined {
  const first = args[0]?.names;
  const isAddress = first?.some((n) => n.k === 'env' || (n.k === 'endpoint' && n.host !== ''));
  return optionNames(args) ?? (isAddress === true ? first : undefined);
}

/** `new WebSocket(url)` of the package `ws`, `io(url)`: the object of `SOCKETS` that the package gives. */
function socketOf(l: Lib): string | undefined {
  const made = own(SOCKET_PACKAGES, l.pkg);
  return made?.makes.test(l.path[l.path.length - 1] ?? '') === true ? made.as : undefined;
}

/** A connection is opened. What stands in its address leaves with it. */
function openSocket(
  eng: Engine,
  name: string,
  e: CallExpr | NewExpr,
  args: readonly Val[],
  frame: Frame,
): Val {
  const names = args[0]?.names ?? [];
  if (hasData(mergeAll(args)) && !names.some((n) => n.k === 'endpoint'))
    eng.sink(eng.exitSink(name, names), payload(e.args, args), e.pos, frame);
  return { lib: [{ pkg: 'js', path: [name, 'new'], names }] };
}

// -------------------------------------------------------------------- JavaScript

/** A direct call of something that is no function of the project: `fetch(…)`, `pino()`, `hash(x)`. */
export function callGlobal(
  eng: Engine,
  fn: Val,
  e: CallExpr,
  args: readonly Val[],
  frame: Frame,
): Val {
  const out: Val[] = [];
  for (const raw of fn.lib ?? []) {
    const l = asDefault(raw);
    const socket = socketOf(l);
    const known =
      socket === undefined
        ? libCall(eng, l, EMPTY, e, args, frame)
        : openSocket(eng, socket, e, args, frame);
    if (known) out.push(known);
    else {
      const name = l.path[l.path.length - 1] === 'default' ? l.pkg : l.path[l.path.length - 1];
      unlisted(eng, l, name ?? '', e, args, frame);
      // a client that is made with an address keeps it: `createClient('https://…')`
      const made: Lib = { ...called(l), names: l.names ?? clientNames(args) };
      out.push({ lib: [made] }, eng.unknownCall(name, e.pos, EMPTY, args, frame));
    }
  }
  if (out.length > 0) return mergeAll(out);
  return eng.unknownCall(dotted(e.callee), e.pos, EMPTY, args, frame);
}

/** Programs that send what they are given to the address among their words. */
const SENDING_TOOL = /^(?:curl|wget|https?|xh)$/;

/** The address among the words of such a program: the first word with one that is no value of an option. */
const wordNames = (words: Val | undefined): TargetName[] => {
  for (let i = 0; i < 64; i++) {
    const word = words?.props?.get(String(i));
    if (word === undefined) break;
    const before = i > 0 ? words?.props?.get(String(i - 1))?.str : undefined;
    if (word.names?.length && !(before !== undefined && TAKES_VALUE.test(before)))
      return word.names;
  }
  return [];
};

/** A way out that was opened before: `http.request(…)`, `fsockopen(…)`. Its path is the name of the way. */
const EXIT = '\u0000exit';

function leave(
  eng: Engine,
  api: string,
  names: readonly TargetName[],
  data: readonly { v: Val; pos: Pos }[],
  e: CallExpr,
  frame: Frame,
): void {
  eng.said.add(`${e.pos.file}:${e.pos.start}`);
  eng.sink(eng.exitSink(api, names), data, e.pos, frame);
}

const isLocation = (header: string | undefined): boolean => header?.toLowerCase() === 'location';

/** A person, or a program, is sent to an address that the settings hold, with a value in it. */
function sendTo(
  eng: Engine,
  api: string,
  e: CallExpr | NewExpr,
  args: readonly Val[],
  frame: Frame,
): void {
  args.forEach((v, i) => {
    const arg = e.args[i];
    const sent = arg && eng.addressWithData(arg.e, v, arg.pos);
    if (!sent) return;
    eng.said.add(`${e.pos.file}:${e.pos.start}`);
    eng.sink(eng.exitSink(api, v.names ?? []), [{ v: sent, pos: arg.pos }], e.pos, frame);
  });
}

/** `{ hostname: 'api.example.com' }` of Node. */
const hostNames = (v: Val): TargetName[] =>
  ['hostname', 'host'].flatMap((k) => {
    const x = v.props?.get(k);
    return x?.str !== undefined && x.str.includes('.')
      ? [{ k: 'endpoint' as const, host: hostOf([`http://${x.str}`])?.host ?? '' }]
      : (x?.names ?? []);
  });

/** A call into a package of the list: what it is given goes to that company. */
function toService(
  eng: Engine,
  service: Service,
  method: string,
  e: CallExpr,
  args: readonly Val[],
  frame: Frame,
): void {
  // a message of the company is checked there, nothing is sent
  if (/^(?:constructEvent|verify|validate|webhook|parse)/i.test(method)) return;
  eng.sink(serviceSink(service), payload(e.args, args), e.pos, frame);
}

/**
 * A package that is on no list gets personal data. Nobody knows what it does with it, so it is a question
 * that names the package. What only gives something back (`normalise(email)`) is followed further instead.
 */
function unlisted(
  eng: Engine,
  { pkg: written, names }: Pick<Lib, 'pkg' | 'names'>,
  method: string,
  e: CallExpr,
  args: readonly Val[],
  frame: Frame,
): void {
  // a package of Python is asked about by the name it is imported under
  const pkg = written.startsWith('py:') ? pyPackage(written) : written;
  if (written.startsWith('py:@')) return;
  if (pkg === 'js' || pkg === 'php' || /^[.@~]\//.test(pkg) || isHelper(pkg)) return;
  // a client that was made with an address sends there, whatever is done with its answer
  if (!eng.isForEffect(e, method) && !names?.length) return;
  const asked = payload(e.args, args).flatMap(({ v, pos }) => {
    const flat = eng.scalar(v, pos);
    return flat.t?.length ? [{ v: mapTaints(flat, (t) => retaint(t, { review: true })), pos }] : [];
  });
  if (asked.length === 0) return;
  eng.said.add(`${e.pos.file}:${e.pos.start}`);
  // the client was made with an address: that says more than the name of the package
  const to = names?.length && !eng.isTarget(pkg) ? eng.httpSink('package', names, []) : undefined;
  const what = to === undefined || to.recipient.kind === 'unknown' ? eng.packageSink(pkg) : to;
  eng.sink(what, asked, e.pos, frame);
}

/** A module called or constructed as a whole is its default export. */
const asDefault = (l: Lib): Lib =>
  l.pkg !== 'js' && l.pkg !== 'php' && (l.path.length === 0 || l.path[0] === REQUIRED)
    ? { ...l, path: ['default', ...l.path.slice(1)] }
    : l;

const called = (l: Lib): Lib => ({ ...l, path: [...l.path, '()'] });

/** A method call on anything that is no object of a class of the project. */
export function callLib(
  eng: Engine,
  receiver: Val,
  method: string,
  e: CallExpr,
  args: readonly Val[],
  frame: Frame,
): Val {
  const php = lang(frame) === 'php';
  const from = e.callee.k === 'prop' ? dotted(e.callee.obj) : undefined;
  if (php ? /^(?:away|to|redirect|redirectTo)$/.test(method) : /^(?:redirect|load)$/.test(method))
    sendTo(eng, method, e, args, frame);
  if (!php && /^(?:setHeader|header|set|append)$/.test(method) && isLocation(first0(args).str))
    sendTo(eng, 'Location', e, args, frame);
  if (!php && method === 'writeHead')
    for (const [k, v] of args[args.length - 1]?.props ?? []) {
      const sent = isLocation(k) ? eng.addressWithData(undefined, v, e.pos) : undefined;
      if (sent)
        eng.sink(eng.exitSink('Location', v.names ?? []), [{ v: sent, pos: e.pos }], e.pos, frame);
    }
  if (!php && method === 'postMessage' && from !== undefined && WINDOWS.test(from)) {
    leave(eng, 'postMessage', args[1]?.names ?? [], payload(e.args, args).slice(0, 1), e, frame);
    return EMPTY;
  }
  if (!php) {
    const joined = channelCall(eng, receiver, method, e, args, frame);
    if (joined) return joined;
  }
  // Laravel: `Job::dispatch($email)` makes the job; its `handle()` runs later with what it was made of
  const queued = php ? /^dispatch(?:Sync|Now|AfterResponse|(If|Unless))?$/.exec(method) : null;
  if (queued && receiver.cls?.length) {
    const from = queued[1] === undefined ? 0 : 1;
    for (const c of receiver.cls) eng.make(c, args.slice(from), e.args.slice(from), e.pos, frame);
    return EMPTY;
  }
  // `$bus->dispatch(new Message(…))`, `Queue::push(new Job(…))`: the object waits in the queue of the
  // company for its handler, which reads the fields it was made with
  const isBus = receiver.lib?.some(
    (l) => l.pkg === 'php' && /^(?:queue|bus|event)$/.test(shortName(l.path[0] ?? '')),
  );
  if (php && (/^dispatch/.test(method) || isBus === true) && areJobs(args)) return EMPTY;
  if (receiver.lib?.length) {
    const out: Val[] = [];
    for (const l of receiver.lib) {
      const callee: Lib = {
        ...l,
        path: l.path[0] === REQUIRED ? [...l.path.slice(1), method] : [...l.path, method],
      };
      const known =
        l.pkg === 'php'
          ? phpMethod(eng, l, method, e, args, frame)
          : libCall(eng, callee, receiver, e, args, frame);
      if (known) out.push(known);
      else {
        const root = l.path[0] ?? '';
        const pkg =
          l.pkg !== 'php'
            ? l.pkg
            : /.\\/.test(root) && !isPhpHelper(root)
              ? root.replace(/^\\/, '').split('\\')[0]
              : undefined;
        if (pkg !== undefined) unlisted(eng, { pkg, names: l.names }, method, e, args, frame);
        const rest = eng.unknownCall(method, e.pos, { ...receiver, lib: undefined }, args, frame);
        // no list has this method of PHP: what it gives back, no code here says
        const made: Lib = { ...called(callee), ...(l.pkg === 'php' && { foreign: true as const }) };
        out.push({ lib: l.path.length > 12 ? undefined : [made] }, rest);
      }
    }
    return compact(mergeAll(out));
  }
  if (frame.fn.lang === 'py') return pyMethod(eng, receiver, method, e, args, frame, PY_HELPERS);
  const written = e.callee.k === 'prop' ? dotted(e.callee.obj) : undefined;
  const last = written?.split('.').pop() ?? '';
  if (!php) {
    if (receiver.fns?.length) {
      if (method === 'bind') return receiver;
      if (method === 'call') return eng.callback(receiver, args.slice(1), e.pos, frame);
      if (method === 'apply')
        return eng.callback(receiver, args[1] ? [eng.element(args[1])] : [], e.pos, frame);
    }
    if (isRoute(method, last) && args.some(holdsFunction)) return route(eng, args, e.pos, frame);
    if (RESPONSE_NAME.test(last) && !receiver.src?.some((s) => s.kind !== 'nested')) {
      eng.escape(mergeAll(args), e.pos);
      return EMPTY;
    }
  }
  if (receiver.src?.length) {
    const known = sourceMethod(eng, receiver, method, e, args, frame);
    if (known) return known;
  }
  if (method === 'postMessage' && written !== undefined && WINDOWS.test(written)) {
    leave(eng, 'postMessage', args[1]?.names ?? [], payload(e.args, args).slice(0, 1), e, frame);
    return EMPTY;
  }
  if (
    !php &&
    /^(?:setAttribute|attr|prop)$/.test(method) &&
    ADDRESS_PROPS.has(first0(args).str ?? '')
  ) {
    const sent = eng.addressWithData(e.args[1]?.e, args[1] ?? EMPTY, e.pos);
    const pos = e.args[1]?.pos;
    if (sent && pos)
      leave(eng, first0(args).str ?? '', sent.names ?? [], [{ v: sent, pos }], e, frame);
    return EMPTY;
  }
  const builtin = php ? undefined : valueMethod(eng, receiver, method, e, args, frame);
  if (builtin) return builtin;
  // `$stmt->fetch()` on the answer of a query that was read: still its rows
  if (php && receiver.props?.has('recordset') === true && /^(?:fetch|get|execute)/i.test(method))
    return { ...receiver, lib: undefined };
  if (
    php &&
    /^(?:(?:get|fetch)_?(?:row|results|var|col|All|Assoc|assoc|array|object)|fetch|fetchObject|fetchColumn)$/.test(
      method,
    )
  ) {
    return eng.rawQuery(e);
  }
  return eng.unknownCall(method, e.pos, receiver, args, frame);
}

const isRoute = (method: string, name: string): boolean =>
  (ROUTE_METHODS.has(method) || method === 'route') && ROUTER_NAME.test(name);

const holdsFunction = (v: Val): boolean =>
  v.fns !== undefined || [...(v.props?.values() ?? [])].some((p) => p.fns !== undefined);

/** Handlers of a web framework get a request. */
function route(eng: Engine, args: readonly Val[], pos: Pos, frame: Frame): Val {
  const request: Val = {
    src: [{ kind: 'request', entity: 'request', origin: 'request', basis: 'known_api', pos }],
  };
  for (const a of args) {
    eng.callback(a, [request], pos, frame);
    for (const p of a.props?.values() ?? []) eng.callback(p, [request], pos, frame);
  }
  return EMPTY;
}

/** A call on a path from an import or a global, e.g. `openai.chat.completions.create`. */
function libCall(
  eng: Engine,
  l: Lib,
  receiver: Val,
  e: CallExpr,
  args: readonly Val[],
  frame: Frame,
): Val | undefined {
  const { pkg, path } = l;
  const last = path[path.length - 1] ?? '';
  const first = args[0] ?? EMPTY;
  if (/^(?:permanentR|r)edirect$/.test(last)) sendTo(eng, last, e, args, frame);
  if (pkg.startsWith('py:')) return pyLibCall(eng, l, receiver, e, args, frame, PY_HELPERS);
  if (pkg === EXIT) {
    const api = path[0] ?? '';
    if (STREAM_WRITES.test(last)) leave(eng, api, l.names ?? [], payload(e.args, args), e, frame);
    return { lib: [{ ...l, path: [api] }] };
  }
  const opened = own(NODE_EXITS, pkg.replace(/^node:/, ''));
  if (opened?.opens.test(last) === true) {
    const api = `${pkg.replace(/^node:/, '')}.${last}`;
    const names = [
      ...addressNames(first, e.args[0]?.e),
      ...hostNames(first),
      // `execFile('curl', ['-d', x, 'https://…'])`: the address is one of the words
      ...(SENDING_TOOL.test(first.str ?? '') ? wordNames(args[1]) : []),
    ];
    if (opened.isNow?.test(last) === true || hasData(mergeAll(args)))
      leave(eng, api, names, payload(e.args, args), e, frame);
    for (const a of args) if (a.fns?.length) eng.callback(a, [], e.pos, frame);
    return { lib: [{ pkg: EXIT, path: [api], names }] };
  }
  if (pkg === 'js') return jsGlobal(eng, path, e, args, frame, l);

  if (pkg === 'fastify' && path[path.length - 2] === 'log' && LOG_LEVELS.has(last))
    return eng.log('fastify', e.args, args, e.pos, frame);
  const logger = pkg === LOGGER_OBJECT ? path[0] : own(LOGGER_PKGS, pkg);
  if (
    logger !== undefined &&
    LOG_LEVELS.has(last) &&
    (pkg !== '@nestjs/common' || path[0] === 'Logger')
  )
    return eng.log(logger, e.args, args, e.pos, frame);
  if (pkg === 'debug' && last === '()') return eng.log('debug', e.args, args, e.pos, frame);

  const ai = aiCall(l);
  if (ai !== undefined) {
    const model = first.props?.get('model')?.lib?.[0]?.pkg ?? '';
    const provider = ai === 'vercel' ? (own(AI_SDK_PROVIDERS, model) ?? 'ai-sdk') : ai.provider;
    const named = eng.httpSink(provider, l.names ?? [], []).recipient;
    const recipient = named.basis === 'configuration' ? named : sdk(provider, 'ai_service');
    eng.sink({ kind: 'ai', api: provider, recipient }, payload(e.args, args), e.pos, frame);
    return EMPTY;
  }
  if (own(AI_SDK_PROVIDERS, pkg) !== undefined) return { lib: [called(l)] };

  const analytics = analyticsCall(l);
  if (analytics !== undefined) {
    const what: SinkTarget = {
      kind: 'analytics',
      api: analytics,
      recipient: sdk(analytics, 'analytics'),
    };
    eng.sink(what, payload(e.args, args), e.pos, frame);
    return EMPTY;
  }

  const http = httpCall(l);
  if (http) return httpRequest(eng, http.api, l.names, e, args, frame);
  if ((pkg === 'axios' && last === 'create') || (pkg === 'got' && last === 'extend'))
    return { lib: [{ ...called(l), names: optionNames(args) }] };

  if (
    pkg.startsWith('drizzle-orm') &&
    (last === 'from' || /^(?:left|right|inner|full)Join$/.test(last))
  ) {
    const table = first.lib?.find((x) => x.entity !== undefined)?.entity;
    if (last === 'from') l = { ...l, entity: table };
    else if (table !== undefined && l.entity !== undefined) {
      // a join gives `{ orders: {…}, customers: {…} }`
      const record = (entity: string): [string, Val] => [
        entity,
        { src: [eng.record(entity, 'drizzle', e.pos)] },
      ];
      const row: Val = { props: new Map([record(l.entity), record(table)]) };
      return receiver.props?.has('\u0000select') === true
        ? { ...receiver, lib: [called(l)] }
        : { elem: row, lib: [{ ...called(l), entity: undefined }] };
    }
  }
  const orm = ormCalls(l);
  if (orm.length > 0) {
    const write = orm.find((o) => o.op === 'write');
    const read = orm.find((o) => o.op !== 'write');
    const entity = l.entity ?? orm[0]?.entity ?? '';
    const out: Val[] = [];
    if (write) out.push(eng.orm(write.orm, 'write', entity, e, args, frame));
    if (read) out.push(eng.orm(read.orm, read.op, entity, e, args, frame));
    // Drizzle queries are built by a chain of calls; the record is what the chain gives
    if (pkg.startsWith('drizzle-orm')) {
      const chosen = receiver.props?.get('\u0000select');
      const record = out[out.length - 1] ?? EMPTY;
      return { ...(chosen ? { elem: chosen } : record), lib: [called(l)] };
    }
    return out[out.length - 1];
  }
  if (pkg.startsWith('drizzle-orm')) return drizzle(eng, l, last, e, args);
  if (pkg === 'typeorm') {
    if (last === 'getRepository') {
      const id = first.cls?.[0];
      const cls = id === undefined ? undefined : eng.program.classes.get(id);
      const entity = cls?.entity ?? cls?.name ?? first.str;
      return entity === undefined ? EMPTY : { lib: [{ pkg, path: ['Repository'], entity }] };
    }
    const op =
      last === 'save' || last === 'insert' ? 'write' : /^find/.test(last) ? 'read' : undefined;
    const entity = eng.program.classes.get(first.cls?.[0] ?? '');
    if (op !== undefined && entity)
      return eng.orm(
        'typeorm',
        op,
        entity.entity ?? entity.name,
        e,
        args.slice(op === 'write' ? 1 : 0),
        frame,
      );
  }
  if (pkg === 'sequelize' && last === 'define' && first.str !== undefined) {
    const columns = args[1]?.props;
    if (columns) eng.addTable(first.str, [...columns.keys()]);
    return { lib: [{ pkg, path: ['Model'], entity: first.str }] };
  }
  if (pkg === '@prisma/client' && last === '$transaction') {
    if (first.fns)
      return eng.callback(first, [{ lib: [{ ...l, path: path.slice(0, -1) }] }], e.pos, frame);
    return first;
  }
  if (/^\$?(?:queryRaw|executeRaw|queryRawUnsafe|executeRawUnsafe|query)$/.test(last)) {
    // a SELECT whose text was read: the engine makes its rows
    return /^\$?execute/.test(last) ? (eng.gap('raw_query', e.pos), EMPTY) : eng.rawQuery(e);
  }

  const service = serviceOfPackage(pkg);
  if (service) {
    toService(eng, service, last, e, args, frame);
    return { lib: [called(l)] };
  }

  if (ROUTER_PKGS.has(pkg) && (ROUTE_METHODS.has(last) || last === 'route')) {
    if (args.some(holdsFunction)) route(eng, args, e.pos, frame);
    return { lib: [called(l)] };
  }
  if (FS_PKGS.has(pkg)) {
    const stream = path.includes('createWriteStream') && (last === 'write' || last === 'end');
    if (!FS_WRITES.has(last) && !stream)
      return last === 'createWriteStream' ? { lib: [called(l)] } : EMPTY;
    return fileWrite(eng, 'fs', payload(e.args, args), e.pos, frame);
  }
  if (CRYPTO_PKGS.has(pkg)) return cryptoCall(eng, l, last, receiver, e, args);
  if (HASH_PKGS.has(pkg)) {
    if (/compare|verify/i.test(last)) return EMPTY;
    return eng.transform(merge(first, receiver.t ? { t: receiver.t } : EMPTY), 'hash', pkg, e.pos);
  }
  if (LODASH.test(pkg)) return lodash(eng, l, last, e, args, frame);
  if (pkg === 'util' || pkg === 'node:util') {
    if (last === 'promisify') return first;
    return eng.scalar(mergeAll(args), e.pos);
  }
  if (
    /^(?:csv-stringify|papaparse|json2csv|@json2csv|fast-csv|@fast-csv|csv-writer|xlsx|exceljs)/.test(
      pkg,
    )
  ) {
    if (last === 'writeRecords' || last === 'writeFile')
      return fileWrite(eng, pkg, payload(e.args, args), e.pos, frame);
    return hasData(mergeAll(args)) ? eng.scalar(mergeAll(args), e.pos) : { lib: [called(l)] };
  }
  if (/^(?:path|node:path|uuid|nanoid|date-fns|dayjs|zod|dotenv|url|node:url)$/.test(pkg)) {
    if (pkg === 'zod' && /^(?:parse|safeParse|parseAsync)$/.test(last)) return first;
    return { lib: [called(l)] };
  }
  return undefined;
}

/** What the calls of Python share with those of the other languages. */
const PY_HELPERS: PyHelpers = {
  httpRequest: (eng, api, base, e, args, frame) => httpRequest(eng, api, base, e, args, frame),
  fileWrite: (eng, api, data, pos, frame) => fileWrite(eng, api, data, pos, frame),
  sourceMethod: (eng, receiver, method, e, args, frame) =>
    sourceMethod(eng, receiver, method, e, args, frame),
};

function fileWrite(
  eng: Engine,
  api: string,
  data: { v: Val; pos: Pos }[],
  pos: Pos,
  frame: Frame,
): Val {
  eng.sink(
    { kind: 'export', api, recipient: { name: 'plik', kind: 'file', basis: 'api' } },
    data,
    pos,
    frame,
  );
  return EMPTY;
}

/**
 * The address of a request when it is one name and no text: `(adres: string) => fetch(adres)` opens a page and
 * tells of no street. Only what is put into it can be of a person.
 */
function wholeAddress(e: Expr | undefined, v: Val): Val {
  if (e?.k !== 'var' && e?.k !== 'global' && e?.k !== 'prop') return v;
  if (!NAMES_ADDRESS.test(dotted(e)?.split('.').pop() ?? '')) return v;
  // a setting that no file of the project declares
  if (e.k === 'global') return { names: v.names ?? [{ k: 'const', name: e.name }] };
  const t = v.t?.filter(
    ({ field, steps }) =>
      field.category !== 'location' ||
      field.basis !== 'name_rule' ||
      steps.some((s) => s.kind === 'concat' || s.kind === 'template' || s.kind === 'mix'),
  );
  const src = v.src?.map((s) => (s.open === undefined ? s : { ...s, open: 'piece' as const }));
  return compact({ ...v, t: t?.length ? t : undefined, src });
}

function httpRequest(
  eng: Engine,
  api: string,
  base: TargetName[] | undefined,
  e: CallExpr,
  args: readonly Val[],
  frame: Frame,
): Val {
  const url = args[0]?.props?.get('url') ?? args[0] ?? EMPTY;
  const names = [
    ...(base ?? []),
    ...(args[0]?.props?.get('baseURL')?.names ?? []),
    ...(url.names ?? []),
  ];
  // `/api/koszyk` is the server that the page itself came from
  if (
    base === undefined &&
    (names.length === 0 ||
      (url.isPath === true && !names.some((n) => n.k !== 'endpoint' && eng.isTarget(n.name)))) &&
    !args.some((a) => a.props?.has('baseURL')) &&
    eng.isOwnPath(e.args[0]?.e, url)
  )
    return EMPTY;
  eng.sink(
    eng.httpSink(api, names, writtenNames(e.args[0]?.e)),
    payload(
      e.args,
      args.map((a, i) => (i === 0 ? wholeAddress(e.args[0]?.e, a) : a)),
    ),
    e.pos,
    frame,
  );
  return EMPTY;
}

function cryptoCall(
  eng: Engine,
  l: Lib,
  last: string,
  receiver: Val,
  e: CallExpr,
  args: readonly Val[],
): Val | undefined {
  const { path } = l;
  const cipher = path.some((p) => /^createCipher/.test(p) || /[eE]ncrypt$/.test(p));
  const hash = path.some((p) => /^(?:createHash|createHmac|hash|pbkdf2|scrypt|digest)/.test(p));
  if (!cipher && !hash) return EMPTY;
  const kind = cipher ? 'encrypt' : 'hash';
  if (/^create/.test(last)) return { lib: [called(l)] };
  if (last === 'digest' || last === 'final') {
    const own = args.filter((a) => hasData(a));
    const subtle = own.length > 0 ? eng.transform(mergeAll(own), kind, 'digest', e.pos) : EMPTY;
    return merge(receiver.t ? compact({ t: receiver.t, steps: receiver.steps }) : EMPTY, subtle);
  }
  const via = path.find((p) => /^create/.test(p)) ?? last;
  const done = eng.transform(mergeAll(args), kind, via, e.pos);
  if (last !== 'update') return done;
  return merge({ lib: [called(l)], t: receiver.t }, done);
}

function drizzle(eng: Engine, l: Lib, last: string, e: CallExpr, args: readonly Val[]): Val {
  const first = args[0] ?? EMPTY;
  if (/Table$/.test(l.path[0] ?? '') && first.str !== undefined) {
    const columns = args[1]?.props;
    if (columns) eng.addTable(first.str, [...columns.keys()]);
    return { lib: [{ pkg: l.pkg, path: ['table'], entity: first.str }] };
  }
  if (last === 'insert' || last === 'update' || last === 'delete') {
    const entity = first.lib?.find((x) => x.entity !== undefined)?.entity;
    return { lib: [{ ...called(l), entity }] };
  }
  if (last === 'select') {
    if (!first.props) return { lib: [called(l)] };
    // `select({ tel: orders.phone })`: each column under the name it is given
    const props = new Map<string, Val>();
    for (const [k, v] of first.props) {
      const column = v.lib?.find((x) => x.entity !== undefined);
      const field = column?.path[column.path.length - 1];
      if (column?.entity !== undefined && field !== undefined)
        props.set(k, eng.readSrc(eng.record(column.entity, 'drizzle', e.pos), field, e.pos));
    }
    return { lib: [called(l)], props: new Map([['\u0000select', { props }]]) };
  }
  return { lib: [called(l)] };
}

const first0 = (args: readonly Val[]): Val => args[0] ?? EMPTY;

/** Values put into a list one by one, each with its own place in the code. */
const put = (
  vals: readonly Val[],
  args: CallExpr['args'],
  frame: Frame,
  /** A set keeps equal values once: with a text in the place of each its size would change. */
  isSet = false,
): Val =>
  mergeAll(
    vals.map((v, i) => {
      const pos = args[i]?.pos;
      if (!pos) return v;
      return withStep(
        v,
        isSet ? { kind: 'mix', pos } : { ...step('element', pos, frame), isPut: true },
      );
    }),
  );

function lodash(
  eng: Engine,
  l: Lib,
  last: string,
  e: CallExpr,
  args: readonly Val[],
  frame: Frame,
): Val | undefined {
  const name = last === 'default' ? (/[./]([a-zA-Z]+)$/.exec(l.pkg)?.[1] ?? '') : last;
  if (/^omit(?:By)?$/.test(name) || name === 'pick') {
    // ramda takes the keys first
    const [object, ...keys] = l.pkg === 'ramda' ? [...args].reverse() : args;
    const names = keys.flatMap((k) =>
      k.str !== undefined ? [k.str] : [...(k.props?.values() ?? [])].flatMap((x) => x.str ?? []),
    );
    if (!object) return EMPTY;
    if (names.length === 0) {
      if (hasData(object)) eng.gap('dynamic_property', e.pos);
      return object;
    }
    if (name === 'pick') return eng.keepOnly(object, names);
    return names.reduce((v, n) => eng.removeProp(v, n), object);
  }
  if (name === 'get' && args[1]?.str !== undefined)
    return args[1].str
      .split('.')
      .reduce((v, p) => eng.readProp(v, p, e.pos, 'js'), args[0] ?? EMPTY);
  if (name === 'assign' || name === 'assignIn' || name === 'extend')
    return args.slice(1).reduce((v, a) => eng.override(v, a), args[0] ?? EMPTY);
  if (name === 'merge' || name === 'cloneDeep' || name === 'clone') return mergeAll(args);
  if (args[1]?.fns && args[0]) return valueMethod(eng, args[0], name, e, args.slice(1), frame);
  return args.length > 0 ? eng.scalar(mergeAll(args), e.pos) : EMPTY;
}

function jsGlobal(
  eng: Engine,
  path: readonly string[],
  e: CallExpr,
  args: readonly Val[],
  frame: Frame,
  l: Lib,
): Val | undefined {
  // `window.fetch(…)`, `globalThis.open(…)`
  if (
    path.length > 1 &&
    /^(?:window|globalThis|self|global)$/.test(path[0] ?? '') &&
    path[1] !== 'postMessage'
  )
    return jsGlobal(eng, path.slice(1), e, args, frame, l);
  const [root = '', second = ''] = path;
  const last = path[path.length - 1] ?? '';
  const first = args[0] ?? EMPTY;
  const all = (): Val => eng.scalar(mergeAll(args), e.pos);
  const socket = own(SOCKETS, root) ?? own(PACKAGE_SOCKETS, root);
  if (socket && path.includes('new')) {
    if (socket.test(last)) {
      const names = [...(l.names ?? []), ...(last === 'open' ? (args[1]?.names ?? []) : [])];
      leave(eng, `${root}.${last}`, names, payload(e.args, args), e, frame);
    }
    return EMPTY;
  }
  const call = path.join('.').replace(/^jQuery\./, '$.');
  const at = own(BROWSER_CALLS, call);
  if (at !== undefined) {
    const config = args[0]?.props?.get('url') ?? args[at] ?? EMPTY;
    for (const a of args) if (a.fns?.length) eng.callback(a, [], e.pos, frame);
    if (at >= 0 && eng.isOwnPath(e.args[at]?.e, config)) return EMPTY;
    // an address written in the code is seen in the text itself
    if (
      args.length > 1 ||
      at < 0 ||
      args[0]?.props !== undefined ||
      !config.names?.some((n) => n.k === 'endpoint')
    )
      leave(eng, call, config.names ?? [], payload(e.args, args), e, frame);
    return EMPTY;
  }
  switch (root) {
    case 'console':
      if (LOG_LEVELS.has(last) || last === 'dir' || last === 'table' || last === 'group')
        return eng.log('console', e.args, args, e.pos, frame);
      return EMPTY;
    case 'process':
      if ((second === 'stdout' || second === 'stderr') && last === 'write')
        return eng.log(second, e.args, args, e.pos, frame);
      return EMPTY;
    case OPENED: {
      const sent = eng.addressWithData(e.args[0]?.e, args[0] ?? EMPTY, e.pos);
      if (sent) leave(eng, 'adres', sent.names ?? [], [{ v: sent, pos: e.pos }], e, frame);
      return EMPTY;
    }
    case 'axios':
    case 'ky':
    case 'got':
      return libCall(
        eng,
        { ...l, pkg: root, path: ['default', ...path.slice(1)] },
        EMPTY,
        e,
        args,
        frame,
      );
    case 'fbq':
      eng.sink(
        { kind: 'analytics', api: 'fbq', recipient: sdk('meta', 'analytics') },
        payload(e.args, args),
        e.pos,
        frame,
      );
      return EMPTY;
    case 'fetch':
      return httpRequest(eng, 'fetch', undefined, e, args, frame);
    case 'navigator':
      if (last === 'sendBeacon') return httpRequest(eng, 'sendBeacon', undefined, e, args, frame);
      if (last !== 'share') return EMPTY;
      break;
    case 'gtag':
    case 'ga':
      eng.sink(
        { kind: 'analytics', api: 'gtag', recipient: sdk('google-analytics', 'analytics') },
        payload(e.args, args),
        e.pos,
        frame,
      );
      return EMPTY;
    case 'JSON':
      return last === 'parse'
        ? first
        : withStep(eng.scalar(mergeAll(args), e.pos, true), step('serialise', e.pos, frame));
    case 'Object':
      if (last === 'assign') {
        const target = e.args[0]?.e;
        // `Object.assign(process.env, { CRM_URL: 'https://…' })` writes each of them to the server
        if (eng.isEnv(first)) {
          for (const a of args.slice(1)) for (const [key, v] of a.props ?? []) eng.writeEnv(key, v);
          return first;
        }
        const out = args.slice(1).reduce((v, a) => eng.override(v, a), first);
        if (target?.k === 'var') eng.assignTo(target, out, frame);
        return out;
      }
      if (last === 'keys' || last === 'getOwnPropertyNames') return EMPTY;
      if (last === 'values') return eng.scalar(first, e.pos);
      if (last === 'entries') {
        const value = eng.scalar(first, e.pos);
        return {
          elem: {
            props: new Map([
              ['0', EMPTY],
              ['1', value],
            ]),
          },
        };
      }
      return first;
    case 'Array':
      if (last === 'isArray') return EMPTY;
      if (last === 'from' && args[1]?.fns)
        return compact({ elem: eng.callback(args[1], [eng.element(first)], e.pos, frame) });
      return last === 'of' ? { elem: mergeAll(args) } : first;
    case 'Promise':
      return first;
    case 'String':
    case 'Number':
    case 'BigInt':
    case 'Buffer':
    case 'parseInt':
    case 'parseFloat':
    case 'encodeURIComponent':
    case 'encodeURI':
    case 'decodeURIComponent':
    case 'escape':
    case 'btoa':
    case 'atob':
      if (/^is/.test(last)) return EMPTY;
      return all();
    case 'structuredClone':
      return first;
    case 'Boolean':
    case 'isNaN':
    case 'isFinite':
    case 'Math':
    case 'Symbol':
    case 'Date':
    case 'clearTimeout':
    case 'clearInterval':
    case 'NextResponse':
    case 'Response':
      return EMPTY;
    case 'setTimeout':
    case 'setInterval':
    case 'setImmediate':
    case 'queueMicrotask':
      eng.callback(first, args.slice(2), e.pos, frame);
      return EMPTY;
    case 'crypto':
      return cryptoCall(eng, { ...l, path: path.slice(1) }, last, EMPTY, e, args);
    case 'eval':
    case 'Function':
      eng.gap('eval', e.pos, args);
      return EMPTY;
    case 'Reflect':
      eng.gap('reflection', e.pos);
      return EMPTY;
    case 'require':
    case 'import':
      eng.gap('dynamic_import', e.pos);
      return EMPTY;
  }
  return undefined;
}

/** How many characters `slice`/`substr` keeps, when it is written in the code. */
function kept(method: string, e: CallExpr): number | undefined {
  const num = (i: number): number | undefined => {
    const x = e.args[i]?.e;
    return x?.k === 'lit' ? x.num : undefined;
  };
  const [a, b] = [num(0), num(1)];
  if (a === undefined) return undefined;
  if (a < 0) return -a;
  // `slice(2)`, `slice(0, -2)`: all but a few characters at one end
  if (b === undefined) return e.args.length === 1 && a <= FEW ? Infinity : undefined;
  if (method === 'substr') return b;
  if (b < 0) return method === 'slice' && a === 0 && -b <= FEW ? Infinity : undefined;
  return b - a;
}

/** `email.indexOf('@') + 1`, `strpos($email, '@') + 1`: the place where the domain begins. */
function isAtPlace(x: Expr | undefined): boolean {
  // only a sum goes further into the domain: `indexOf('@') - 3` keeps the end of the name
  if ((x?.k === 'arith' && x.plus === true) || (x?.k === 'tmpl' && x.concat))
    return (
      x.parts.some(isAtPlace) &&
      x.parts.every((p) => isAtPlace(p) || (p.k === 'lit' && p.num !== undefined && p.num >= 0))
    );
  if (x?.k !== 'call') return false;
  const name =
    x.callee.k === 'prop' ? x.callee.name : x.callee.k === 'global' ? x.callee.name : undefined;
  return (
    /^(?:indexOf|lastIndexOf|(?:mb_)?str(?:r|i|ri)?pos)$/.test(name ?? '') &&
    x.args.some((a) => a.e.k === 'lit' && a.e.says === 'at')
  );
}

/** Functions of PHP that take the first or the last piece of `explode('@', $email)`. */
const PICKS_A_PIECE = /^(?:array_(?:shift|pop)|reset|end|current)$/;

/** The pieces of an address in an order that nobody knows: each of them may be the part with the person. */
function everyPiece(pieces: Val): Val {
  const whole = pieces.props?.get('0') ?? EMPTY;
  return {
    elem: whole,
    props: new Map([
      ['0', whole],
      ['1', whole],
    ]),
  };
}

/**
 * A text with places of it covered by a mask, when the pattern is written and says how much that is. A
 * number with every digit covered is no value any more; an address or a name with its digits covered is
 * still what it was, and so is any text with one small place covered. Undefined: a mask of a part.
 */
function coveredBy(eng: Engine, text: Val, says: string | undefined, pos: Pos): Val | undefined {
  const flat = eng.scalar(text, pos);
  if (says === 'all') return without(flat, () => true);
  if (says === 'digits') return without(flat, isNumber);
  // `/\D/`: of a number every digit is left, which is the number
  if (says === 'not_digits') return flat.t?.every(isNumber) === true ? flat : undefined;
  return says === 'narrow' ? flat : undefined;
}

/** A longer piece is a limit on the length of a text and hides nothing. */
const SHORT_PIECE = 12;
/** So few characters cut off one end leave the value what it was. */
const FEW = 3;

/** Methods of texts, lists, maps and promises. */
function valueMethod(
  eng: Engine,
  receiver: Val,
  method: string,
  e: CallExpr,
  args: readonly Val[],
  frame: Frame,
): Val | undefined {
  const first = args[0] ?? EMPTY;
  const { pos } = e;
  const callee = e.callee.k === 'prop' ? e.callee.obj : undefined;
  const change = (v: Val): void => {
    if (callee) eng.assignTo(callee, v, frame);
  };
  if (receiver.says === PIECES && /^(?:at|pop|shift)$/.test(method)) {
    const at = e.args[0]?.e;
    const n = method === 'at' && at?.k === 'lit' ? at.num : undefined;
    const isLast = method === 'pop' || n === -1 || n === 1;
    const isFirst = method === 'shift' || n === 0;
    if (isLast || isFirst) return receiver.props?.get(isLast ? '1' : '0') ?? EMPTY;
  }
  // `.reverse()`, `.sort()`, `.slice(1)`: which piece is where, nobody follows; each may be the person
  if (receiver.says === PIECES) {
    const all = everyPiece(receiver);
    change(all);
    return valueMethod(eng, all, method, e, args, frame);
  }
  switch (method) {
    case 'map':
    case 'flatMap': {
      const each = withStep(eng.element(receiver), step('callback', pos, frame));
      const ret = eng.callback(first, [each], pos, frame);
      return compact({ elem: method === 'map' ? ret : eng.element(ret) });
    }
    case 'forEach':
    case 'some':
    case 'every':
    case 'findIndex':
    case 'filter':
    case 'find':
    case 'findLast':
    case 'sort': {
      const each = withStep(eng.element(receiver), step('callback', pos, frame));
      eng.callback(first, method === 'sort' ? [each, each] : [each], pos, frame);
      if (method === 'find' || method === 'findLast') return eng.element(receiver);
      return method === 'filter' || method === 'sort' ? receiver : EMPTY;
    }
    case 'reduce': {
      const each = withStep(eng.element(receiver), step('callback', pos, frame));
      let acc = args[1] ?? EMPTY;
      for (let i = 0; i < 2; i++) acc = merge(acc, eng.callback(first, [acc, each], pos, frame));
      return acc;
    }
    case 'then':
      eng.callback(args[1], [], pos, frame);
      return eng.callback(first, [receiver], pos, frame);
    case 'push':
    case 'unshift':
    case 'add':
      if (!callee || (method === 'add' && !receiver.elem && !receiver.props && receiver !== EMPTY))
        return undefined;
      change(
        compact({
          ...receiver,
          elem: merge(receiver.elem, put(args, e.args, frame, method === 'add')),
        }),
      );
      return EMPTY;
    case 'set':
    case 'append':
      if (args.length < 2) return undefined;
      change(
        first.str !== undefined
          ? eng.setProp(receiver, first.str, args[1] ?? EMPTY)
          : compact({
              ...receiver,
              elem: merge(receiver.elem, put(args.slice(1, 2), e.args.slice(1, 2), frame)),
            }),
      );
      return EMPTY;
    case 'delete':
      if (first.str === undefined || (!receiver.props && !receiver.src)) return undefined;
      change(eng.removeProp(receiver, first.str));
      return EMPTY;
    case 'get':
      if (first.str !== undefined) return eng.readProp(receiver, first.str, pos, 'js');
      return receiver.props || receiver.elem ? eng.element(receiver) : undefined;
    case 'concat': {
      const all = mergeAll([receiver, ...args]);
      const names = eng.addressNames([0, ...args.map((_, i) => i + 1)], [receiver, ...args], true);
      return { ...(receiver.t ? eng.scalar(all, pos) : all), ...(names && { names }) };
    }
    case 'at':
    case 'pop':
    case 'shift':
      return receiver.props || receiver.elem || receiver.src ? eng.element(receiver) : receiver;
    case 'entries':
      return {
        elem: {
          props: new Map([
            ['0', EMPTY],
            ['1', eng.element(receiver)],
          ]),
        },
      };
    case 'slice':
    case 'substring':
    case 'substr':
    case 'charAt': {
      if (!receiver.t?.length) return receiver;
      // `email.slice(email.indexOf('@') + 1)`: the domain
      if (e.args.length === 1 && isAtPlace(e.args[0]?.e)) return without(receiver, isEmail);
      const n = method === 'charAt' ? 1 : kept(method, e);
      return n !== undefined && n > SHORT_PIECE
        ? receiver
        : eng.transform(receiver, 'mask', method, pos);
    }
    case 'replace':
    case 'replaceAll': {
      // `email.replace(/^.*@/, '')`: the domain
      if (first.says === 'to_at' && args[1]?.str === '')
        return without(eng.scalar(receiver, pos), isEmail);
      if (args[1]?.mask === true || args[1]?.str === '0') {
        const says = method === 'replaceAll' && first.says === 'narrow' ? 'wide' : first.says;
        // a written text is looked for as it stands: `replace('\\d', '*')` covers no digit
        const literal = e.args[0]?.e.k === 'lit' ? 'narrow' : undefined;
        const covered = coveredBy(eng, receiver, first.regex === true ? says : literal, pos);
        return covered ?? eng.transform(receiver, 'mask', method, pos);
      }
      return replacedHost(
        merge(eng.scalar(receiver, pos), args[1] ? eng.scalar(args[1], pos) : EMPTY),
        first.str,
      );
    }
  }
  if (method === 'split' || method === 'match' || method === 'matchAll') {
    const text = eng.scalar(receiver, pos);
    if (method === 'split' && first.says === 'at' && text.t?.length) return piecesAt(text);
    // `email.match(/@(.+)$/)`: what the pattern finds begins at the `@`
    if (method !== 'split' && first.says === 'at_on') return { elem: without(text, isEmail) };
    // `split('')` gives single characters: a piece of them is a piece of the text
    return first.str === '' || !text.t?.length ? text : { elem: text };
  }
  if (CLEAN_METHODS.has(method)) return EMPTY;
  if (SAME_METHODS.has(method)) return receiver;
  // `new URL(X_URL).toString()` is still that address
  if (PASS_METHODS.has(method))
    return compact({ ...eng.scalar(receiver, pos), names: receiver.names });
  return undefined;
}

/** Methods of a record from a source: getters, `toJSON`, `request.json()`, `formData.get('x')`. */
function sourceMethod(
  eng: Engine,
  receiver: Val,
  method: string,
  e: CallExpr,
  args: readonly Val[],
  frame: Frame,
): Val | undefined {
  // `k.uwagi.trim()`: a text that somebody writes has the methods of a text
  if (receiver.src?.every((s) => s.asks !== undefined && s.open === 'free')) return undefined;
  const { pos } = e;
  const first = args[0] ?? EMPTY;
  const list = receiver.src?.every((s) => s.list === true) === true;
  const web = receiver.src?.some((s) => s.entity === 'request') === true;
  const origin = receiver.src?.[0]?.origin ?? '';
  if (web) {
    if (
      /^(?:json|formData|text|all|validated|getParsedBody|toArray|getContent|post|query)$/.test(
        method,
      ) &&
      args.length === 0
    )
      return { src: receiver.src?.map((s) => ({ ...s, kind: 'formdata', pos })) };
    if (
      /^(?:get|getAll|input|query|post|string|cookie|cookies|header|param|request)$/.test(method)
    ) {
      if (first.str === undefined) {
        eng.gap('dynamic_property', pos);
        return EMPTY;
      }
      const name = first.str;
      return mergeAll(
        (receiver.src ?? []).map((s) =>
          withSteps(eng.readSrc({ ...s, kind: 'formdata' }, name, pos), receiver.steps),
        ),
      );
    }
  }
  if (list) return undefined;
  if (/^(?:get_data|toArray|toJSON|toObject|getFields|getAttributes|lean)$/.test(method))
    return receiver;
  if (
    (method === 'get' ||
      method === 'get_meta' ||
      method === 'getData' ||
      method === 'getDataValue') &&
    args.length > 0
  ) {
    if (first.str !== undefined) return eng.readProp(receiver, first.str, pos, lang(frame));
    if (first.props) return receiver;
    eng.gap('dynamic_property', pos);
    return EMPTY;
  }
  if (method === 'get' && args.length === 0) return receiver;
  if (
    /^(?:update_meta_data|add_meta_data|add_order_note|update|save|setDataValue|set_customer_note)$/.test(
      method,
    ) &&
    args.some((a) => hasData(a)) &&
    origin !== 'parameter'
  ) {
    const name = receiver.src?.[0]?.entity ?? 'rekord';
    const what: SinkTarget = {
      kind: 'storage',
      api: origin,
      recipient: { name, kind: 'own_storage', basis: 'api' },
    };
    eng.sink(what, payload(e.args, args), pos, frame);
    return EMPTY;
  }
  const getter = /^get_?([A-Za-z].*)$/.exec(method)?.[1];
  if (getter !== undefined) {
    const name = getter.charAt(0).toLowerCase() + getter.slice(1);
    return eng.readProp(receiver, name, pos, lang(frame));
  }
  if (receiver.src?.some((s) => s.review !== true) && args.length === 0 && !receiver.t)
    return eng.readProp(receiver, method, pos, lang(frame));
  return undefined;
}

// -------------------------------------------------------------------- new

export function construct(
  eng: Engine,
  callee: Val,
  e: NewExpr,
  args: readonly Val[],
  frame: Frame,
): Val {
  const l = callee.lib?.[0] && asDefault(callee.lib[0]);
  const data = mergeAll(args);
  if (!l) return hasData(data) ? { elem: data } : EMPTY;
  const name = l.path[l.path.length - 1] ?? '';
  if (l.pkg === 'php') {
    if (PHP_OPENING_CLASSES.has(shortName(name))) sendTo(eng, name, e, args, frame);
    const record = PHP_RECORD_CLASSES[shortName(name)];
    if (record) return { src: [eng.record(record.entity, record.origin, e.pos)] };
    return compact({
      lib: [
        {
          ...l,
          path: [...l.path, 'new'],
          names: shortName(name) === 'soapclient' ? args[0]?.names : optionNames(args),
        },
      ],
      elem: hasData(data) ? data : undefined,
    });
  }
  const socket = socketOf(l);
  if (socket !== undefined) return openSocket(eng, socket, e, args, frame);
  const queue = openQueue(eng, l, e, args);
  if (queue) return queue;
  if (l.pkg === 'js') {
    if (own(SOCKETS, name)) return openSocket(eng, name, e, args, frame);
    if (/^(?:Audio|(?:Shared)?Worker)$/.test(name)) sendTo(eng, name, e, args, frame);
    if (name === 'Function') eng.gap('eval', e.pos);
    if (name === 'Promise') {
      eng.callback(args[0], [], e.pos, frame);
      return EMPTY;
    }
    if (name === 'URL')
      return compact({ t: eng.scalar(data, e.pos).t, names: args[1]?.names ?? args[0]?.names });
    if (name === 'Map' || name === 'Set' || name === 'Date')
      return hasData(data) ? { elem: eng.element(data) } : { props: new Map() };
    if (name === 'Request') return compact({ elem: data, names: args[0]?.names });
    if (name === 'URLSearchParams' || name === 'Headers' || name === 'FormData')
      return args[0] ?? { props: new Map() };
    return hasData(data) ? { elem: data } : EMPTY;
  }
  return compact({
    lib: [{ ...l, path: [...l.path, 'new'], names: clientNames(args) }],
    elem: hasData(data) ? data : undefined,
  });
}

// -------------------------------------------------------------------- PHP

/** The first argument decides what the text is an address of. */
const KEEPS_ADDRESS = new Set([
  'sprintf',
  'trailingslashit',
  'untrailingslashit',
  'rtrim',
  'esc_url',
  'esc_url_raw',
  'trim',
  'add_query_arg',
]);
const WP_HTTP = /^wp_(?:safe_)?remote_(?:post|get|request|head)$/;

function phpCallback(eng: Engine, v: Val): Val {
  if (v.fns) return v;
  const find = (name: string): Val => {
    const [cls, method] = name.split('::');
    if (method !== undefined) return methodOf(eng, { cls: classNamed(eng, cls ?? '') }, method);
    const fn = eng.program.phpFunctions.get(shortName(name));
    return fn === undefined ? EMPTY : { fns: [{ fn }] };
  };
  if (v.str !== undefined) return find(v.str);
  const [object, method] = [v.props?.get('0'), v.props?.get('1')?.str];
  if (object && method !== undefined) {
    const holder = object.str !== undefined ? { cls: classNamed(eng, object.str) } : object;
    return methodOf(eng, holder, method);
  }
  return EMPTY;
}

function classNamed(eng: Engine, name: string): string[] | undefined {
  const id = eng.program.phpClasses.get(shortName(name));
  return id === undefined ? undefined : [id];
}

function methodOf(eng: Engine, holder: Val, method: string): Val {
  const fns = eng.methods(holder, method);
  return fns.length > 0 ? { fns } : EMPTY;
}

function hookValues(eng: Engine, hook: string, pos: Pos): Val[] | undefined {
  const known = WOO_HOOKS.find((h) => h.match.test(hook));
  return known?.args.map((role): Val => {
    if (role === 'order') return { src: [eng.record('WC_Order', 'woocommerce', pos)] };
    if (role === 'posted')
      return {
        src: [{ kind: 'formdata', entity: 'request', origin: 'request', basis: 'known_api', pos }],
      };
    return EMPTY;
  });
}

/** Objects of classes of the project, and nothing else that carries data: jobs, messages, events. */
const areJobs = (args: readonly Val[]): boolean =>
  args.some((a) => a.inst?.length) &&
  args.every((a) => !a.t?.length && !a.src?.length && !a.props && !a.elem);

export function callPhp(
  eng: Engine,
  fullName: string,
  e: CallExpr,
  given: readonly Val[],
  frame: Frame,
): Val {
  const name = shortName(fullName);
  // `array_reverse($czesci)`, `rsort($czesci)`: which piece is where, nobody follows; each may be the person
  const args = PICKS_A_PIECE.test(name)
    ? given
    : given.map((v, i) => {
        if (v.says !== PIECES) return v;
        const all = everyPiece(v);
        const target = e.args[i]?.e;
        if (target?.k === 'var') eng.assignTo(target, all, frame);
        return all;
      });
  const { pos } = e;
  const first = args[0] ?? EMPTY;
  const second = args[1] ?? EMPTY;
  const sent = (from = 0): { v: Val; pos: Pos }[] => payload(e.args, args).slice(from);
  const all = (): Val => eng.scalar(mergeAll(args), pos);

  // Laravel: `dispatch(new Job(…))`, `event(new Event(…))` hand the object to its handler
  if (/^(?:dispatch|dispatch_sync|dispatch_now|event)$/.test(name) && areJobs(args)) return EMPTY;
  const service = fullName.includes('\\') ? serviceOfClass(fullName) : undefined;
  if (service) {
    toService(eng, service, name, e, args, frame);
    return EMPTY;
  }
  if (e.format) {
    const parts = e.args.map((a) => a.e);
    e.format.into?.forEach((into, i) => {
      if (e.args[i]) eng.putInto(into, i, parts, args, e.args[i].pos, frame);
    });
  }
  if (name === 'echo') {
    eng.escape(mergeAll(args), pos);
    return EMPTY;
  }
  // the subject, the text and the headers; the first argument is whom the mail is for
  if (PHP_MAILS.has(name)) {
    const recipient = { name: 'poczta e-mail', kind: 'external_service', basis: 'api' } as const;
    eng.sink({ kind: 'http', api: name, recipient }, sent(1), pos, frame);
    return EMPTY;
  }
  if (name === 'error_log' || name === 'syslog' || name === 'trigger_error')
    return eng.log(name, e.args, args, pos, frame);
  if (name === 'add_action' || name === 'add_filter') {
    const callback = phpCallback(eng, second);
    if (first.str === undefined || !callback.fns) {
      if (first.str === undefined || !(second.str !== undefined || second.props))
        eng.gap('dynamic_hook', pos);
      return EMPTY;
    }
    eng.addHook(first.str, callback);
    const values = hookValues(eng, first.str, pos);
    // what an unknown hook gives is not known: the function is then read on its own
    if (values) eng.callback(callback, values, pos, frame);
    else if (second.fns) eng.callback(callback, [], pos, frame);
    return EMPTY;
  }
  // Action Scheduler: the hook runs later, with the values of the list
  const later =
    /^as_(?:enqueue_async|schedule_single|schedule_recurring|schedule_cron)_action$/.exec(name);
  if (later) {
    const at =
      name === 'as_enqueue_async_action' ? 0 : name === 'as_schedule_single_action' ? 1 : 2;
    const hook = args[at];
    const list = args[at + 1];
    const values = [...(list?.props ?? [])].filter(([k]) => /^\d+$/.test(k)).map(([, v]) => v);
    if (hook?.str === undefined) eng.gap('dynamic_hook', pos, list ? [list] : []);
    else eng.callback(eng.hook(hook.str), list?.elem ? [list.elem] : values, pos, frame);
    return EMPTY;
  }
  if (name === 'do_action' || name === 'apply_filters') {
    const ret =
      first.str === undefined
        ? EMPTY
        : eng.callback(eng.hook(first.str), args.slice(1), pos, frame);
    return name === 'do_action' ? EMPTY : merge(second, ret);
  }
  if (
    (name === 'wc_get_orders' && first.props?.get('return')?.str === 'ids') ||
    ((name === 'get_users' || name === 'get_posts') &&
      first.props?.get('fields')?.str?.toLowerCase() === 'ids')
  )
    return EMPTY;
  if (name === 'wc_get_order' || name === 'wc_get_orders')
    return { src: [eng.record('WC_Order', 'woocommerce', pos, name === 'wc_get_orders')] };
  if (name === 'wp_get_current_user' || name === 'get_userdata' || name === 'get_user_by')
    return { src: [eng.record('WP_User', 'wordpress', pos)] };
  if (name === 'wc') return { lib: [{ pkg: 'php', path: ['WC'] }] };
  if (name === 'filter_input' || name === 'get_query_var') {
    const key = name === 'filter_input' ? second.str : first.str;
    if (key === undefined) return EMPTY;
    return eng.readSrc(
      { kind: 'formdata', entity: 'request', origin: 'request', basis: 'known_api', pos },
      key,
      pos,
    );
  }
  if (
    (name === 'get_post_meta' || name === 'get_user_meta' || name === 'get_order_meta') &&
    second.str !== undefined
  ) {
    const entity = name === 'get_user_meta' ? 'WP_User' : 'WC_Order';
    return eng.readSrc(eng.record(entity, 'woocommerce', pos), second.str, pos);
  }
  if (name === 'wc_get_logger') return { lib: [{ pkg: 'php', path: ['WC_Logger', 'new'] }] };

  if (WP_HTTP.test(name)) {
    eng.sink(eng.httpSink(name, first.names ?? [], writtenNames(e.args[0]?.e)), sent(), pos, frame);
    return EMPTY;
  }
  if (name === 'curl_init') {
    const handle = `${pos.file}:${pos.start}`;
    eng.addHandleNames(handle, addressNames(first, e.args[0]?.e));
    if (hasData(first))
      eng.sink(eng.httpSink('curl', [], []), sent().slice(0, 1), pos, frame, handle);
    return { lib: [{ pkg: 'php', path: ['curl'], handle }] };
  }
  if (name === 'curl_setopt' || name === 'curl_setopt_array')
    return curl(eng, name, e, args, frame);
  if (name.startsWith('curl_')) return EMPTY;

  if (name === 'stream_context_create') return first;
  if (PHP_SOCKETS.has(name)) {
    const names = addressNames(first, e.args[0]?.e);
    if (name === 'popen') leave(eng, name, [], sent().slice(0, 1), e, frame);
    return { lib: [{ pkg: 'php', path: [EXIT, name], names }] };
  }
  if (PHP_SENDS.has(name)) {
    // `shell_exec('curl … https://…')`: the command itself says where it sends
    leave(eng, name, first.names ?? [], sent(), e, frame);
    return EMPTY;
  }
  if (PHP_REDIRECTS.has(name)) {
    sendTo(eng, name, e, args, frame);
    return EMPTY;
  }
  if (PHP_OPENS.has(name)) {
    const at = name === 'hash_file' ? 1 : 0;
    const names = addressNames(args[at] ?? EMPTY, e.args[at]?.e);
    const isAddress = names.some((n) => n.k === 'endpoint' || SAYS_ADDRESS.test(n.name));
    // a value in an address that is written in the code is seen in the text itself
    const data = names.some((n) => n.k === 'endpoint') ? sent(1) : sent();
    if (isAddress || args.some((a) => a.props?.has('http')))
      leave(eng, name, names, data, e, frame);
    return /^(?:fopen|copy)$/.test(name) ? EMPTY : TEXT;
  }
  if (name === 'file_put_contents' || name === 'fwrite' || name === 'fputs' || name === 'fputcsv') {
    const stream = first.lib?.[0]?.path[0] ?? '';
    if (stream === 'STDERR' || stream === 'STDOUT')
      return eng.log(stream.toLowerCase(), e.args, args, pos, frame);
    if (stream === EXIT) {
      leave(eng, first.lib?.[0]?.path[1] ?? name, first.lib?.[0]?.names ?? [], sent(1), e, frame);
      return EMPTY;
    }
    return fileWrite(eng, name, sent(), pos, frame);
  }
  if (
    /^(?:update|add)_(?:post|user|term|comment)_meta$/.test(name) ||
    /^(?:update|add)_option$/.test(name) ||
    /^set_(?:site_)?transient$/.test(name) ||
    /^wp_(?:insert|update)_(?:post|user|comment)$/.test(name)
  ) {
    const table = name.replace(/^(?:wp_)?(?:update|add|set|insert)_/, '');
    eng.sink(
      {
        kind: 'storage',
        api: 'wordpress',
        recipient: { name: table, kind: 'own_storage', basis: 'api' },
      },
      sent(),
      pos,
      frame,
    );
    return EMPTY;
  }

  // `strrchr($email, '@')`, `strstr($email, '@')`: the domain; with a third argument the part before it
  if (/^(?:mb_)?(?:strrchr|strstr|stristr)$/.test(name) && second.says === 'at')
    return e.args.length > 2 ? eng.scalar(first, pos) : without(eng.scalar(first, pos), isEmail);
  if (first.says === PIECES && PICKS_A_PIECE.test(name))
    return first.props?.get(/^(?:array_pop|end)$/.test(name) ? '1' : '0') ?? EMPTY;
  if (PHP_HASH.has(name)) return eng.transform(mergeAll(args), 'hash', name, pos);
  if (PHP_ENCRYPT.has(name)) return eng.transform(first, 'encrypt', name, pos);
  if (name === 'substr' || name === 'mb_substr') {
    const num = (i: number): number | undefined => {
      const x = e.args[i]?.e;
      return x?.k === 'lit' ? x.num : undefined;
    };
    // `substr($email, strpos($email, '@') + 1)`: the domain
    if (e.args.length === 2 && isAtPlace(e.args[1]?.e))
      return without(eng.scalar(first, pos), isEmail);
    const [from, length] = [num(1), num(2)];
    const few = e.args.length === 2 && from !== undefined && from >= 0 && from <= FEW;
    const n = few
      ? Infinity
      : from !== undefined && from < 0
        ? Math.min(-from, length ?? Infinity)
        : length;
    return n !== undefined && n > SHORT_PIECE
      ? eng.scalar(first, pos)
      : eng.transform(first, 'mask', name, pos);
  }
  if (name === 'substr_replace')
    return second.mask === true ? eng.transform(first, 'mask', name, pos) : all();
  if (name === 'preg_replace' || name === 'str_replace' || name === 'str_ireplace') {
    const subject = args[2] ?? EMPTY;
    const isPattern = name === 'preg_replace';
    // `preg_replace('/^.*@/', '', $email)`: the domain
    if (isPattern && first.says === 'to_at' && second.str === '')
      return without(eng.scalar(subject, pos), isEmail);
    if (second.mask === true || second.str === '0') {
      // a fourth argument is the number of places to cover
      // `str_replace('\d', '*', …)` looks for that text as it stands and covers no digit
      const literal = e.args[0]?.e.k === 'lit' ? 'narrow' : undefined;
      const says = !isPattern ? literal : e.args.length > 3 ? 'narrow' : first.says;
      return coveredBy(eng, subject, says, pos) ?? eng.transform(subject, 'mask', name, pos);
    }
    return replacedHost(merge(eng.scalar(subject, pos), eng.scalar(second, pos)), first.str);
  }
  if (name === 'preg_replace_callback') return eng.scalar(args[2] ?? EMPTY, pos);
  if (name === 'str_repeat') return first.mask === true ? { mask: true } : EMPTY;

  if (
    name === 'array_map' ||
    name === 'array_walk' ||
    name === 'array_filter' ||
    name === 'usort'
  ) {
    const [cb, list] = name === 'array_map' ? [first, second] : [second, first];
    const fn = phpCallback(eng, cb);
    const each = withStep(eng.element(list), step('callback', pos, frame));
    if (!fn.fns) {
      if (name === 'array_map' && cb.str !== undefined && PHP_HASH.has(cb.str))
        return { elem: eng.transform(list, 'hash', cb.str, pos) };
      return list;
    }
    const ret = eng.callback(fn, [each], pos, frame);
    return name === 'array_map' ? compact({ elem: ret }) : name === 'array_filter' ? list : EMPTY;
  }
  if (name === 'call_user_func' || name === 'call_user_func_array') {
    const fn = phpCallback(eng, first);
    const given = name === 'call_user_func' ? args.slice(1) : [...(second.props?.values() ?? [])];
    if (fn.fns) return eng.callback(fn, given, pos, frame);
    eng.gap('dynamic_call', pos, given);
    return EMPTY;
  }
  if (name === 'eval' || name === 'create_function') {
    eng.gap('eval', pos, args);
    return EMPTY;
  }
  if (name === 'extract') {
    eng.gap('dynamic_variable', pos);
    return EMPTY;
  }
  // `mysqli_fetch_assoc($res)`, `pg_fetch_all($res)`: the rows of the query that gave `$res`
  if (
    /^(?:mysqli|pg|sqlsrv|sqlite|db2|oci)_(?:fetch_\w+|stmt_get_result|get_result|execute)$/.test(
      name,
    ) &&
    (first.props?.has('recordset') === true || first.src?.some((s) => s.queried) === true)
  )
    return { ...first, lib: undefined };
  if (name === 'define') {
    if (first.str !== undefined && (second.names || second.str !== undefined))
      eng.setGlobal(`php:${first.str}`, { names: second.names, str: second.str }, true);
    return EMPTY;
  }
  if (/^(?:getenv|get_option|config|env)$/.test(name)) {
    if (first.str === undefined) return EMPTY;
    // the second argument is what counts when the server has no value
    const inCode: TargetName[] = (second.names ?? []).filter((n) => n.k === 'endpoint');
    const isEnv = name.endsWith('env');
    if (isEnv) inCode.push(...eng.writtenEnv(first.str));
    const k = isEnv || inCode.length > 0 ? 'env' : 'const';
    return { names: [{ k, name: first.str }, ...inCode] };
  }
  if (name === 'array_merge' || name === 'array_replace') {
    return args.reduce((v, a) => eng.override(v, a, name === 'array_merge'), EMPTY);
  }
  if (name === 'array_diff_key' || name === 'array_intersect_key') {
    const keys = [...(second.props ?? [])].map(([k, v]) => (/^\d+$/.test(k) ? (v.str ?? k) : k));
    if (name === 'array_intersect_key') return eng.keepOnly(first, keys);
    return keys.reduce((v, k) => eng.removeProp(v, k), first);
  }
  if (
    /^(?:array_(?:values|slice|reverse|unique|flip|shift|pop)|reset|end|current|json_decode|maybe_unserialize|unserialize|wp_unslash|wc_clean|iterator_to_array)$/.test(
      name,
    )
  )
    return /^(?:array_(?:shift|pop)|reset|end|current)$/.test(name) ? eng.element(first) : first;
  if (name === 'explode' || name === 'preg_split' || name === 'str_split') {
    const text = eng.scalar(name === 'str_split' ? first : second, pos);
    if (name === 'explode' && first.says === 'at' && text.t?.length) return piecesAt(text);
    return text.t?.length ? { elem: text } : EMPTY;
  }
  if (name === 'array_column') {
    const row = eng.element(first);
    return second.str === undefined ? first : { elem: eng.readProp(row, second.str, pos, 'php') };
  }
  if (name === 'array_push') {
    const target = e.args[0]?.e;
    if (target)
      eng.assignTo(
        target,
        compact({ ...first, elem: merge(first.elem, put(args.slice(1), e.args.slice(1), frame)) }),
        frame,
      );
    return EMPTY;
  }
  // `preg_match($pattern, $text, $found)`: what was found is a piece of the text
  const found = /^preg_match(?:_all)?$/.test(name) ? e.args[2]?.e : undefined;
  if (found) {
    const text = eng.scalar(second, pos);
    const piece = first.says === 'at_on' ? without(text, isEmail) : text;
    eng.assignTo(found, { elem: name === 'preg_match' ? piece : { elem: piece } }, frame);
    return EMPTY;
  }
  // `strtok($email, '@')`: the first piece, which of an address is the person
  if (name === 'strtok') return args.length > 1 ? eng.scalar(first, pos) : EMPTY;
  if (PHP_CLEAN.has(name)) return EMPTY;
  if (PHP_PASS.has(name) || PHP_ESCAPE.has(name) || KEEPS_ADDRESS.has(name)) {
    const isWhole =
      /^(?:json_encode|wp_json_encode|print_r|var_export|serialize|http_build_query)$/.test(name);
    const flat = eng.scalar(mergeAll(args), pos, isWhole);
    const address = e.format?.opens === true ? second : first;
    const names =
      (e.format?.address && eng.addressNames(e.format.address, args, false)) ?? address.names;
    return KEEPS_ADDRESS.has(name) && names ? { ...flat, names } : flat;
  }
  if (
    /^(?:do_settings|register_|wp_enqueue|wp_register|add_(?:menu|submenu|shortcode)|load_plugin|header|exit|die|http_response_code|wp_send_json|wp_die|setcookie|fopen|fclose|sleep|usleep|flush|ob_|session_)/.test(
      name,
    )
  ) {
    const callback = args.map((a) => phpCallback(eng, a)).find((c) => c.fns);
    if (name === 'add_shortcode' && callback) return EMPTY;
    return EMPTY;
  }
  return eng.unknownCall(name, pos, EMPTY, args, frame);
}

/** `'http://HOST/v1'.replace('HOST', partner)`: which host it is now, nobody knows. */
const replacedHost = (v: Val, what: string | undefined): Val =>
  v.names?.some((n) => n.k === 'endpoint') !== true
    ? v
    : {
        ...v,
        names: v.names.map((n) =>
          n.k === 'endpoint' &&
          (what === undefined ? isOneWord(n.host) : n.host.includes(what.toLowerCase()))
            ? { k: 'endpoint', host: '' }
            : n,
        ),
      };
const isOneWord = (host: string): boolean => host !== 'localhost' && !/[.:]/.test(host);

const addressNames = (v: Val, e: Expr | undefined): TargetName[] => [
  ...(v.names ?? []),
  ...writtenNames(e).map((name): TargetName => ({ k: 'const', name })),
];

function curl(eng: Engine, name: string, e: CallExpr, args: readonly Val[], frame: Frame): Val {
  const handle = args[0]?.lib?.find((l) => l.handle !== undefined)?.handle;
  const set = (option: string | undefined, v: Val, at: Expr | undefined, pos: Pos): void => {
    if (option === 'CURLOPT_URL') {
      if (handle !== undefined) eng.addHandleNames(handle, addressNames(v, at));
      if (hasData(v)) eng.sink(eng.httpSink('curl', [], []), [{ v, pos }], e.pos, frame, handle);
    }
    if (option === 'CURLOPT_POSTFIELDS' || option === 'CURLOPT_HTTPHEADER')
      eng.sink(eng.httpSink('curl', [], []), [{ v, pos }], e.pos, frame, handle);
  };
  if (name === 'curl_setopt') {
    const option = e.args[1]?.e;
    set(
      option?.k === 'global' ? option.name : undefined,
      args[2] ?? EMPTY,
      e.args[2]?.e,
      e.args[2]?.pos ?? e.pos,
    );
    return EMPTY;
  }
  const options = e.args[1]?.e;
  if (options?.k !== 'obj') {
    for (const [k, v] of args[1]?.props ?? []) set(k, v, undefined, e.args[1]?.pos ?? e.pos);
    return EMPTY;
  }
  for (const p of options.props) {
    const key = p.keyExpr?.k === 'global' ? p.keyExpr.name : p.key;
    set(key ?? undefined, eng.eval(p.value, frame), p.value, p.pos);
  }
  return EMPTY;
}

const PHP_HTTP = new Set([
  'get',
  'post',
  'put',
  'patch',
  'delete',
  'request',
  'requestAsync',
  'postAsync',
  'getAsync',
  'putAsync',
  'send',
  'sendAsync',
]);

/** The log behind `Psr\\Log\\LoggerInterface`: which library writes it, the settings say. */
const PSR_LOGGER = 'PSR-3';

/** A method of a PHP object that is no class of the project, or a static call. */
function phpMethod(
  eng: Engine,
  l: Lib,
  method: string,
  e: CallExpr,
  args: readonly Val[],
  frame: Frame,
): Val | undefined {
  const { pos } = e;
  const root = l.path[0] ?? '';
  const cls = shortName(root);
  const first = args[0] ?? EMPTY;
  const next: Lib = { ...l, path: [...l.path, method, '()'] };
  if (own(PHP_OPENING_METHODS, cls)?.test(method)) {
    sendTo(eng, `${root}.${method}`, e, args, frame);
    return EMPTY;
  }
  const service = root.startsWith('$') ? undefined : serviceOfClass(root);
  if (service) {
    toService(eng, service, method, e, args, frame);
    return { lib: [next] };
  }
  const isPsr = /(?:^|\\)loggerinterface$/i.test(root);
  const isLogger = cls === 'wc_logger' || isPsr || /^(?:monolog\\)?.*logger$/i.test(root);
  if (cls === 'prestashoplogger' || cls === 'prestashoplog')
    return eng.log('PrestaShopLogger', e.args, args, pos, frame);
  if (isLogger) {
    if (LOG_LEVELS.has(method) || method === 'add' || method === 'addLog')
      return eng.log(
        cls === 'wc_logger' ? 'wc_get_logger' : isPsr ? PSR_LOGGER : 'logger',
        e.args,
        args,
        pos,
        frame,
      );
    return { lib: [l] };
  }
  if (cls === 'log' && LOG_LEVELS.has(method)) return eng.log('Log', e.args, args, pos, frame);
  if (cls === 'openai') {
    if (/^(?:create|createStreamed|retrieve)$/.test(method) && l.path.length > 1) {
      const what: SinkTarget = {
        kind: 'ai',
        api: 'openai',
        recipient: sdk('openai', 'ai_service'),
      };
      eng.sink(what, payload(e.args, args), pos, frame);
      return EMPTY;
    }
    return { lib: [next] };
  }
  if (cls === 'anthropic' && l.path.length > 1) {
    if (method !== 'create' && method !== 'createStreamed') return { lib: [next] };
    const what: SinkTarget = {
      kind: 'ai',
      api: 'anthropic',
      recipient: sdk('anthropic', 'ai_service'),
    };
    eng.sink(what, payload(e.args, args), pos, frame);
    return EMPTY;
  }
  // escaping for a query keeps the value
  if (
    (cls === 'db' || /^(?:\$wpdb|mysqli|pdo)$/i.test(root)) &&
    /^(?:_?escape|_real_escape|real_escape_string|escape_string|esc_like|quote)$/.test(method)
  )
    return eng.scalar(first, pos);
  if (root === '$wpdb') {
    if (method === 'insert' || method === 'update' || method === 'replace') {
      const table = dotted(e.args[0]?.e ?? { k: 'lit', pos }) ?? first.str ?? 'tabela';
      const what: SinkTarget = {
        kind: 'storage',
        api: 'wpdb',
        recipient: { name: table, kind: 'own_storage', basis: 'api' },
      };
      eng.sink(what, payload(e.args, args).slice(1, 2), pos, frame);
      return EMPTY;
    }
    if (method === 'prepare') return eng.scalar(mergeAll(args), pos);
    if (method === 'query') {
      const what: SinkTarget = {
        kind: 'storage',
        api: 'wpdb',
        recipient: { name: 'zapytanie SQL', kind: 'own_storage', basis: 'api' },
      };
      eng.sink(what, payload(e.args, args), pos, frame);
      return EMPTY;
    }
    return method.startsWith('get_') ? eng.rawQuery(e) : EMPTY;
  }
  if (cls === 'db') {
    if (method === 'getInstance') return { lib: [next] };
    if (method === 'insert' || method === 'update' || method === 'execute' || method === 'query') {
      const name =
        method === 'insert' || method === 'update' ? (first.str ?? 'tabela') : 'zapytanie SQL';
      const what: SinkTarget = {
        kind: 'storage',
        api: 'Db',
        recipient: { name, kind: 'own_storage', basis: 'api' },
      };
      const data = payload(e.args, args);
      eng.sink(
        what,
        method === 'insert' || method === 'update' ? data.slice(1, 2) : data,
        pos,
        frame,
      );
      return EMPTY;
    }
    return eng.rawQuery(e);
  }
  if (cls === 'tools') {
    if (method === 'getValue' || method === 'getValueRaw') {
      if (first.str === undefined) {
        eng.gap('dynamic_property', pos);
        return EMPTY;
      }
      return eng.readSrc(
        { kind: 'formdata', entity: 'request', origin: 'request', basis: 'known_api', pos },
        first.str,
        pos,
      );
    }
    if (method === 'hash' || method === 'encrypt' || method === 'hashIV')
      return eng.transform(first, 'hash', `Tools::${method}`, pos);
    return eng.scalar(mergeAll(args), pos);
  }
  if (cls === 'context' && method === 'getContext')
    return { lib: [{ pkg: 'php', path: ['Context'] }] };
  if (cls === 'wc' || root === 'WC') {
    if (method === 'customer') return { src: [eng.record('WC_Customer', 'woocommerce', pos)] };
    return { lib: [next] };
  }
  const http =
    /(?:^|\\)(?:guzzlehttp\\)?(?:client|httpclient|curlhttpclient)$/i.test(root) ||
    cls === 'httpclient';
  if (cls === 'httpclient' && method === 'create')
    return { lib: [{ ...l, path: [root, 'new'], names: optionNames(args) }] };
  if (cls === 'soapclient' && l.path.includes('new')) {
    leave(eng, 'SoapClient', l.names ?? [], payload(e.args, args), e, frame);
    return EMPTY;
  }
  // Laravel: `Mail::raw($text, …)`, `Mail::to($address)->send(new Mailable(…))`
  if (cls === 'mail' && /^(?:to|cc|bcc|mailer|locale)$/.test(method)) return { lib: [next] };
  if (
    cls === 'mail' &&
    (l.path.length === 1 || l.path.includes('()')) &&
    /^(?:raw|html|plain|send|queue|later|sendNow)$/.test(method)
  ) {
    const recipient = { name: 'poczta e-mail', kind: 'external_service', basis: 'api' } as const;
    eng.sink({ kind: 'http', api: 'Mail', recipient }, payload(e.args, args), pos, frame);
    return EMPTY;
  }
  if (http && l.path.includes('new') && PHP_HTTP.has(method)) {
    const at = method.startsWith('request') ? 1 : 0;
    const url = args[at] ?? EMPTY;
    const names = [...(l.names ?? []), ...(url.names ?? [])];
    eng.sink(
      eng.httpSink('guzzle', names, writtenNames(e.args[at]?.e)),
      payload(e.args, args),
      pos,
      frame,
    );
    return EMPTY;
  }
  if (cls === 'http' && (PHP_HTTP.has(method) || /^with/.test(method))) {
    // Laravel: `Http::withToken(…)->post($url, $data)`
    if (/^with/.test(method)) return { lib: [next] };
    eng.sink(
      eng.httpSink('Http', first.names ?? [], writtenNames(e.args[0]?.e)),
      payload(e.args, args),
      pos,
      frame,
    );
    return EMPTY;
  }
  if (method === 'fputcsv' || method === 'fwrite')
    return fileWrite(eng, method, payload(e.args, args), pos, frame);
  const record = own(PHP_RECORD_CLASSES, cls);
  // `Customer::getByEmail()`, `Order::getByCartId()`: a static finder gives a record
  if (
    record &&
    l.path.length === 1 &&
    /^(?:get|find|load)/.test(method) &&
    !/Id(?:s)?$/.test(method.replace(/By.*$/, ''))
  )
    return { src: [eng.record(record.entity, record.origin, pos)] };
  return undefined;
}

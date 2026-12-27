/**
 * Ways that a program joins by a name and no call: a job put on a queue and the worker that takes it, an
 * event and its listeners. The data go in at one place and come out at another, and only the name of the
 * queue or of the event says that the two belong together.
 *
 * A queue of Bull or BullMQ lives in the Redis of the company itself, so putting a job on it is a stop on
 * the way and no recipient: what the worker does with the job is the path. A name that the code computes
 * is said as a gap and never guessed.
 */
import type { Expr } from './ir.js';
import type { Engine, Frame } from './engine.js';
import { isInnerAddress, isOwnHost } from './address.js';
import { EMPTY, TEXT, hostsIn, mergeAll, type Lib, type Val } from './values.js';

type CallExpr = Extract<Expr, { k: 'call' }>;
type NewExpr = Extract<Expr, { k: 'new' }>;

/** Packages whose queues are kept in the Redis of the program. */
const QUEUES = /^(?:bull|bullmq|bee-queue)$/;
/** Packages that only hand an event to the listeners inside of the program. */
export const EMITTERS =
  /^(?:(?:node:)?events|eventemitter[23]|@nestjs\/event-emitter|mitt|nanoevents|emittery)$/;
/** Queues in the database of the program, where the name of the job is said at every call. */
const NAMED = /^(?:agenda|@hokify\/agenda|pg-boss)$/;
const TAKES = /^(?:define|work)$/;
const PUTS = /^(?:now|schedule|every|send|sendAfter|publish)$/;
/**
 * Putting a job on a queue is a stop on the way and no recipient: the queue is kept in the Redis or the
 * database of the company, and what the worker does with the job is the path.
 */
const OWN_QUEUE = EMPTY;
const LISTENS = /^(?:on|once|addListener|prependListener|prependOnceListener|onAny)$/;
const EMITS = /^(?:emit|emitAsync)$/;
/** The name of a queue that the code does not write. */
const UNNAMED = '\0';

export const queueKey = (queue: string, job?: string): string =>
  job === undefined ? `q ${queue}` : `q ${queue}\0${job}`;
export const eventKey = (name: string): string => `e ${name}`;

const hasData = (v: Val | undefined): boolean =>
  v !== undefined &&
  (Boolean(v.t?.length) ||
    Boolean(v.src?.length) ||
    hasData(v.elem) ||
    [...(v.props?.values() ?? [])].some(hasData));

/**
 * The host of the Redis that a queue is kept in, when the code writes one outside of the company:
 * `new Queue('x', 'rediss://kolejka.partner.example:6380')`, `{ connection: { host: '…' } }`, `{ redis: … }`.
 */
function hostedAt(e: Expr | undefined, v: Val | undefined): string | undefined {
  const written = (x: Expr | undefined): string | undefined => {
    if (x?.k === 'lit') {
      const url = typeof x.value === 'string' ? REDIS_URL.exec(x.value) : null;
      return url?.[1] ?? x.host;
    }
    if (x?.k !== 'obj') return undefined;
    for (const p of x.props) {
      const { value } = p;
      if (p.key === 'host' && value.k === 'lit' && typeof value.value === 'string')
        return value.value;
      if (p.key === 'connection' || p.key === 'redis' || p.key === 'url') {
        const inner = written(value);
        if (inner !== undefined) return inner;
      }
    }
    return undefined;
  };
  const known = (x: Val | undefined, depth = 0): string | undefined => {
    if (x === undefined || depth > 2) return undefined;
    const [host] = hostsIn(x.names ?? []);
    if (host !== undefined) return host;
    for (const key of ['connection', 'redis', 'url', 'host']) {
      const inner = known(x.props?.get(key), depth + 1);
      if (inner !== undefined) return inner;
    }
    return undefined;
  };
  const host = (written(e) ?? known(v))?.toLowerCase();
  return host === undefined || isInnerAddress(host) || isOwnHost(host) ? undefined : host;
}

const REDIS_URL = /^rediss?:\/\/(?:[^@/]*@)?(\[[^\]]+\]|[^:/?#]+)/i;

/** `new Queue('poczta')`, `new Worker('poczta', fn)`: the object, with the name of its queue. */
export function openQueue(eng: Engine, l: Lib, e: NewExpr, args: readonly Val[]): Val | undefined {
  if (!QUEUES.test(l.pkg)) return undefined;
  const cls = l.path[l.path.length - 1] ?? '';
  const name = args[0]?.str ?? UNNAMED;
  if (cls === 'Worker') {
    const work = args[1];
    if (work?.fns?.length) {
      if (name === UNNAMED) eng.gap('dynamic_queue', e.pos);
      else eng.addHook(queueKey(name), work);
    }
  }
  const hosted = cls === 'Worker' ? undefined : hostedAt(e.args[1]?.e, args[1]);
  return { lib: [{ pkg: l.pkg, path: [...l.path, 'new'], channel: name, hosted }] };
}

/**
 * A method of a queue or of an emitter. Undefined: the call is something else, or it is this and something
 * else as well (`socket.emit` sends, `req.on` reads).
 */
export function channelCall(
  eng: Engine,
  receiver: Val,
  method: string,
  e: CallExpr,
  args: readonly Val[],
  frame: Frame,
): Val | undefined {
  const first = args[0] ?? EMPTY;
  const queues = receiver.lib?.filter((l) => l.channel !== undefined) ?? [];
  if (queues.length > 0) {
    const names = [...new Set(queues.map((l) => l.channel ?? UNNAMED))];
    const [queue] = names;
    const isOne = names.length === 1 && queue !== undefined && queue !== UNNAMED;
    if (method === 'process') {
      // Bull: `process(fn)`, `process('name', fn)`, `process('name', 5, fn)`
      const work = args.find((a) => a.fns?.length);
      if (!work) return undefined;
      const job = e.args[0]?.e.k === 'lit' ? first.str : undefined;
      if (isOne) eng.addHook(queueKey(queue, job), work);
      else eng.gap('dynamic_queue', e.pos);
      return EMPTY;
    }
    if (method === 'add' || method === 'addBulk' || method === 'createJob') {
      // a queue at another company is a recipient like any other, whoever takes the job later
      const hosts = [...new Set(queues.flatMap((l) => (l.hosted === undefined ? [] : [l.hosted])))];
      if (hosts.length > 0) {
        const names = hosts.map((host) => ({ k: 'endpoint' as const, host }));
        const sent = e.args.map((a, i) => ({ v: args[i] ?? EMPTY, pos: a.pos }));
        eng.sink(eng.httpSink(queues[0]?.pkg ?? 'queue', names, hosts), sent, e.pos, frame);
      }
      const many = method === 'addBulk';
      // `add(data)`, `add('name', data)`: a name is a text, and the data is not
      const isNamed = !many && args.length > 1 && !first.props && !hasData(first);
      const data = many
        ? (eng.element(first).props?.get('data') ?? EMPTY)
        : ((isNamed ? args[1] : first) ?? EMPTY);
      const job = isNamed ? first.str : undefined;
      if (!isOne || (isNamed && job === undefined)) {
        if (hasData(data)) eng.gap('dynamic_queue', e.pos, [data]);
        if (!isOne) return OWN_QUEUE;
      }
      const given: Val = {
        props: new Map([
          ['data', data],
          ['name', TEXT],
          ['id', TEXT],
        ]),
      };
      const workers = [eng.hook(queueKey(queue))];
      if (job !== undefined) workers.push(eng.hook(queueKey(queue, job)));
      for (const w of workers) eng.callback(w, [given], e.pos, frame);
      return OWN_QUEUE;
    }
    return undefined;
  }
  if (receiver.lib?.some((l) => NAMED.test(l.pkg) && l.path.includes('new')) === true) {
    if (TAKES.test(method)) {
      const work = args.find((a) => a.fns?.length);
      if (!work) return undefined;
      if (first.str === undefined) eng.gap('dynamic_queue', e.pos);
      else eng.addHook(queueKey(first.str), work);
      return EMPTY;
    }
    if (PUTS.test(method)) {
      // `schedule('in 5 minutes', 'name', data)`, `every('1 hour', 'name', data)`
      const at = method === 'schedule' || method === 'every' ? 1 : 0;
      const data = args[at + 1] ?? EMPTY;
      const name = args[at]?.str;
      if (name === undefined) {
        if (hasData(data)) eng.gap('dynamic_queue', e.pos, [data]);
        return OWN_QUEUE;
      }
      const attrs: Val = { props: new Map([['data', data]]) };
      const job: Val = {
        props: new Map([
          ['data', data],
          ['attrs', attrs],
          ['name', TEXT],
        ]),
      };
      // pg-boss hands the worker a list of jobs
      eng.callback(eng.hook(queueKey(name)), [{ ...job, elem: job }], e.pos, frame);
      return OWN_QUEUE;
    }
    return undefined;
  }
  if (LISTENS.test(method)) {
    const listener = args[1];
    if (first.str !== undefined && listener?.fns?.length)
      eng.addHook(eventKey(first.str), listener);
    return undefined;
  }
  if (EMITS.test(method)) {
    const sent = args.slice(1);
    const isEmitter =
      receiver.lib?.some((l) => EMITTERS.test(l.pkg)) === true || eng.isEmitter(receiver);
    if (first.str !== undefined) eng.callback(eng.hook(eventKey(first.str)), sent, e.pos, frame);
    else if (isEmitter && hasData(mergeAll(sent))) eng.gap('dynamic_event', e.pos, sent);
    // nothing but the listeners gets it; where nobody knows them, the call is what it was before
    return isEmitter && first.str !== undefined ? EMPTY : undefined;
  }
  return undefined;
}

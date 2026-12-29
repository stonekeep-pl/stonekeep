/**
 * Calls of Python that leave the code of the project: the names that the language brings along, its standard
 * library, and packages. A package is known by the name it is imported under (`py:requests`); the index of
 * PyPI was not asked, so a name here is the one that the documentation of the package uses.
 *
 * Each call is a sink, a source, a transformation, a function that passes its arguments on, or unknown.
 * `undefined` means unknown: the caller then asks about the package when it gets personal data.
 */
import { LANGCHAIN_PROVIDERS, LOGGER_NAME } from './apis.js';
import { PIECES, isEmail, isNumber, piecesAt, without as cutAway } from './cuts.js';
import { payload, serviceSink, step, type Engine, type Frame, type SinkTarget } from './engine.js';
import type { Arg, Expr, Pos, PyModel } from './ir.js';
import type { PathRecipient } from './report.js';
import { SERVICES } from './services.js';
import {
  EMPTY,
  TEXT,
  compact,
  hasData,
  merge,
  mergeAll,
  withStep,
  type Lib,
  type SrcObj,
  type TargetName,
  type Val,
} from './values.js';

type CallExpr = Extract<Expr, { k: 'call' }>;

const PY = 'py:';
const PY_BUILTINS = 'py:builtins';
const PY_MODEL = 'py:@model';
const PY_FORM = 'py:@form';
const PY_FORM_ONLY = '@fields:';
const PY_FORM_OMIT = '@exclude:';
/** What `select(Klient)` gives, and what a session gives for it. */
const PY_SELECT = 'py:@select';
const PY_RESULT = 'py:@result';
const PY_WRITE = 'py:@write';
/** A module that the program picks while it runs. */
const PY_DYNAMIC = 'py:@dynamic';

/** What `calls.ts` lends: the same sinks as for the other languages. */
export interface PyHelpers {
  httpRequest(
    eng: Engine,
    api: string,
    base: TargetName[] | undefined,
    e: CallExpr,
    args: readonly Val[],
    frame: Frame,
  ): Val;
  fileWrite(eng: Engine, api: string, data: { v: Val; pos: Pos }[], pos: Pos, frame: Frame): Val;
  sourceMethod(
    eng: Engine,
    receiver: Val,
    method: string,
    e: CallExpr,
    args: readonly Val[],
    frame: Frame,
  ): Val | undefined;
}

const LOG_LEVELS = new Set(
  'debug info warning warn error critical exception fatal log success trace msg'.split(' '),
);
const HTTP_METHODS = new Set(
  'get post put patch delete head options request stream send'.split(' '),
);
const HTTP_PACKAGES = new Set(['requests', 'httpx', 'aiohttp', 'urllib3', 'requests_toolbelt']);

/** Packages that work on what they are given, or keep it in the database of the program. */
const HELPERS = new Set(
  [
    'django rest_framework flask flask_sqlalchemy flask_wtf flask_login flask_migrate flask_cors',
    'flask_restful fastapi starlette pydantic pydantic_settings sqlalchemy sqlmodel alembic celery',
    'jinja2 marshmallow wtforms pytest numpy pandas dateutil pytz dotenv decouple environ yaml click',
    'typer tqdm uvicorn gunicorn werkzeug itsdangerous jwt passlib bcrypt argon2 cryptography PIL',
    'phonenumbers validators email_validator babel slugify unidecode openpyxl xlsxwriter reportlab',
    'psycopg psycopg2 psycopg_pool pymysql MySQLdb mysql asyncpg aiomysql aiosqlite databases',
    'aiofiles tenacity cachetools attr attrs msgspec orjson ujson simplejson redis rq dramatiq',
    'markupsafe bleach nh3 humanize arrow pendulum faker factory freezegun mock six django_filters',
    'drf_spectacular corsheaders whitenoise environs dj_database_url django_extensions crispy_forms',
  ]
    .join(' ')
    .split(' '),
);
/** The standard library, as far as shop code uses it. */
const STDLIB = new Set(
  [
    'os sys re json csv io logging datetime time math random typing collections itertools functools',
    'pathlib subprocess shutil tempfile email smtplib ssl socket http urllib uuid hashlib hmac base64',
    'secrets decimal dataclasses enum abc contextlib asyncio threading multiprocessing queue copy pickle',
    'sqlite3 argparse traceback warnings unittest string textwrap struct zipfile gzip tarfile glob',
    'fnmatch html xml configparser getpass platform signal types operator statistics locale gettext',
    'calendar pprint inspect importlib zoneinfo concurrent mimetypes typing_extensions codecs binascii',
    'unicodedata difflib fractions numbers array bisect heapq weakref gc atexit sched selectors',
  ]
    .join(' ')
    .split(' '),
);

/** The name of a package in Python and the service of `services.ts` behind it. */
const SERVICE_OF: Readonly<Record<string, string>> = {
  stripe: 'stripe',
  twilio: 'twilio',
  sendgrid: 'sendgrid',
  resend: 'resend',
  mailchimp_marketing: 'mailchimp',
  mailchimp_transactional: 'mailchimp',
  smsapi: 'smsapi',
  sentry_sdk: 'sentry',
  postmarker: 'postmark',
  mailerlite: 'mailerlite',
};

const MAIL: PathRecipient = { name: 'poczta e-mail', kind: 'external_service', basis: 'api' };
const sdk = (name: string, kind: PathRecipient['kind']): PathRecipient => ({
  name,
  kind,
  basis: 'sdk',
});

/** So few characters cut off one end leave the value what it was; so few kept are a mask. */
const FEW = 3;
const SHORT_PIECE = 12;

/** `email.index("@") + 1`, `email.find("@")`: the place where the domain begins. */
function isAtPlace(x: Expr | undefined): boolean {
  if (x?.k === 'tmpl' && x.concat)
    return (
      x.parts.some(isAtPlace) &&
      x.parts.every((p) => isAtPlace(p) || (p.k === 'lit' && p.num !== undefined && p.num >= 0))
    );
  return (
    x?.k === 'call' &&
    x.callee.k === 'prop' &&
    /^r?(?:index|find)$/.test(x.callee.name ?? '') &&
    x.args.some((a) => a.e.k === 'lit' && a.e.says === 'at')
  );
}

/**
 * A text with places of it covered by a mask, when the pattern is written and says how much that is: as
 * `coveredBy` of `calls.ts` judges it for the other languages. Undefined: a mask of a part.
 */
function coveredBy(eng: Engine, text: Val, says: string | undefined, pos: Pos): Val | undefined {
  const flat = eng.scalar(text, pos);
  if (says === 'all') return cutAway(flat, () => true);
  if (says === 'digits') return cutAway(flat, isNumber);
  return says === 'narrow' ? flat : undefined;
}

/** Call a function value with these arguments, named ones by their names. */
function run(
  eng: Engine,
  fn: Val,
  args: readonly Val[],
  exprs: readonly Arg[],
  pos: Pos,
  frame: Frame,
): Val {
  return mergeAll(
    (fn.fns ?? []).map((f) => eng.invoke(f, args, exprs, f.self ?? EMPTY, pos, frame)),
  );
}

/**
 * A function handed over to be run later, with what it is to be run with: `Thread(target=f, args=(a,))`,
 * `executor.submit(f, a)`, `queue.enqueue(f, a, b=c)`.
 */
function runGiven(eng: Engine, e: CallExpr, args: readonly Val[], frame: Frame): void {
  const at = e.args.findIndex(
    (a, i) =>
      (a.name === undefined || /^(?:target|func|f|fn)$/.test(a.name)) && args[i]?.fns?.length,
  );
  const fn = args[at];
  if (!fn) return;
  const given = e.args.findIndex((a) => a.name === 'args');
  const named = e.args.findIndex((a) => a.name === 'kwargs');
  const vals: Val[] = [];
  const exprs: Arg[] = [];
  if (given >= 0) for (const v of args[given]?.props?.values() ?? []) vals.push(v);
  if (named >= 0)
    for (const [key, v] of args[named]?.props ?? []) {
      exprs[vals.length] = { e: { k: 'lit', pos: e.pos }, pos: e.pos, name: key };
      vals.push(v);
    }
  if (given < 0 && named < 0)
    e.args.forEach((a, i) => {
      if (
        i <= at ||
        /^(?:timeout|queue|job_id|countdown|eta|priority|daemon|name)$/.test(a.name ?? '')
      )
        return;
      exprs[vals.length] = a;
      vals.push(args[i] ?? EMPTY);
    });
  // sparse: an argument without a written form is given by its place
  const filled = Array.from(
    vals,
    (_, i): Arg => exprs[i] ?? { e: { k: 'lit', pos: e.pos }, pos: e.pos },
  );
  run(eng, fn, vals, filled, e.pos, frame);
}

const called = (l: Lib): Lib => ({ ...l, path: [...l.path, '()'] });
const first0 = (args: readonly Val[]): Val => args[0] ?? EMPTY;

/** The argument with this name, or at this place among those without a name. */
function arg(e: CallExpr, args: readonly Val[], name: string, at?: number): Val | undefined {
  const named = e.args.findIndex((a) => a.name === name);
  if (named >= 0) return args[named];
  if (at === undefined) return undefined;
  let seen = 0;
  for (const [i, a] of e.args.entries()) {
    if (a.name !== undefined) continue;
    if (seen++ === at) return args[i];
  }
  return undefined;
}

const argIndex = (e: CallExpr, name: string, at: number): number => {
  const named = e.args.findIndex((a) => a.name === name);
  if (named >= 0) return named;
  let seen = 0;
  for (const [i, a] of e.args.entries()) {
    if (a.name !== undefined) continue;
    if (seen++ === at) return i;
  }
  return -1;
};

/** Named arguments as an object: `create(imie=…, **dane)`. */
function namedArgs(eng: Engine, e: CallExpr, args: readonly Val[], frame: Frame): Val {
  let out: Val = { props: new Map() };
  e.args.forEach((a, i) => {
    const v = args[i] ?? EMPTY;
    if (a.name === '**') out = eng.override(out, v);
    else if (a.name !== undefined)
      out = eng.setProp(out, a.name, withStep(v, step('property', a.pos, frame, a.name)));
  });
  return out;
}

const some = (
  e: CallExpr,
  args: readonly Val[],
  indexes: readonly number[],
): { v: Val; pos: Pos }[] =>
  indexes.flatMap((i) => {
    const a = e.args[i];
    const v = args[i];
    return a && v ? [{ v, pos: a.pos }] : [];
  });

const writtenOf = (e: CallExpr): string | undefined => {
  const of = e.callee.k === 'prop' ? e.callee.obj : undefined;
  if (of?.k === 'var') return of.name;
  if (of?.k === 'prop') return of.name ?? undefined;
  if (of?.k === 'import') return of.local?.split('.').pop();
  return undefined;
};

/** Changes the value that the method was called on: `lista.append(x)`. */
function change(eng: Engine, e: CallExpr, v: Val, frame: Frame): void {
  if (e.callee.k === 'prop') eng.assignTo(e.callee.obj, v, frame);
}

const baseNames = (e: CallExpr, args: readonly Val[]): TargetName[] | undefined => {
  for (const key of ['base_url', 'endpoint_url', 'api_base', 'azure_endpoint', 'host', 'url']) {
    const names = arg(e, args, key)?.names;
    if (names?.length) return names;
  }
  const first = args[0]?.names;
  const isAddress = first?.some((n) => n.k === 'env' || (n.k === 'endpoint' && n.host !== ''));
  return isAddress === true && e.args[0]?.name === undefined ? first : undefined;
};

// -------------------------------------------------------------------- records of an ORM

interface Reached {
  model: Pick<PyModel, 'orm' | 'entity' | 'name'>;
  only?: string[];
}

/** The model that a value names: the class itself, a column of it, or a query for it. */
function modelOf(eng: Engine, v: Val | undefined): Reached | undefined {
  for (const id of v?.cls ?? []) {
    const model = eng.program.pyModels.get(id);
    if (model) return { model };
  }
  for (const l of v?.lib ?? []) {
    if (l.pkg !== PY_MODEL && l.pkg !== PY_SELECT && l.pkg !== PY_RESULT) continue;
    const [orm, entity, name, kind, column] = l.path;
    if (orm === undefined || entity === undefined || name === undefined) continue;
    const model = { orm: orm as PyModel['orm'], entity, name };
    const only = onlyOf(l.path);
    if (l.pkg === PY_MODEL && kind === 'col' && column !== undefined)
      return { model, only: [column] };
    return only ? { model, only } : { model };
  }
  return undefined;
}

const ONLY = '@only:';
const onlyOf = (path: readonly string[]): string[] | undefined => {
  const marks = path.filter((p) => p.startsWith(ONLY));
  const last = marks[marks.length - 1];
  return last === undefined ? undefined : last.slice(ONLY.length).split(',').filter(Boolean);
};

function reached(eng: Engine, args: readonly Val[]): Reached | undefined {
  const all = args.flatMap((a) => {
    const one = modelOf(eng, a);
    return one ? [one] : [];
  });
  const [first] = all;
  if (!first) return undefined;
  // `select(Klient.email, Klient.imie)`: only these columns come back
  const columns = all.every((x) => x.only !== undefined && x.model.entity === first.model.entity);
  return columns
    ? { model: first.model, only: all.flatMap((x) => x.only ?? []) }
    : { model: first.model };
}

function record(eng: Engine, to: Reached, pos: Pos, list: boolean): SrcObj {
  const src = eng.record(to.model.entity, to.model.orm, pos, list);
  const named: SrcObj = { ...src, model: to.model.name };
  return to.only?.length ? { ...named, only: new Set(to.only) } : named;
}

function stored(
  eng: Engine,
  orm: string,
  entity: string,
  given: Val,
  e: CallExpr,
  frame: Frame,
): void {
  // `klient=klient`: of another row only its key is written
  const isRow = (v: Val): boolean =>
    !v.props &&
    (v.src?.some((s) => s.kind === 'record') === true ||
      v.lib?.some((l) => l.pkg === PY_MODEL && l.path[3] === '@inst') === true);
  const data = given.props
    ? compact({ ...given, props: new Map([...given.props].filter(([, v]) => !isRow(v))) })
    : given;
  if (!hasData(data)) return;
  const name = eng.options.entityOf(entity) ?? entity;
  const what: SinkTarget = {
    kind: 'storage',
    api: orm,
    recipient: { name, kind: 'own_storage', basis: 'api' },
  };
  eng.sink(what, [{ v: data, pos: e.args[0]?.pos ?? e.pos }], e.pos, frame);
}

/** The texts of a list written in the code: `("telefon", "pesel")`. Nothing when one of them is no text. */
function listed(v: Val | undefined): string[] | undefined {
  const items = [...(v?.props?.values() ?? [])];
  if (items.length === 0 || v?.elem || v?.src?.length) return undefined;
  const out = items.map((x) => x.str);
  return out.every((x): x is string => x !== undefined) ? out : undefined;
}

const without = (eng: Engine, v: Val, keys: readonly string[]): Val =>
  keys.reduce((all, key) => eng.removeProp(all, key), v);

/**
 * `queue.Queue()`, `asyncio.Queue()`, `multiprocessing.Queue()`: a queue inside of the program. What one
 * place puts on it, another place takes, and only the object says that the two belong together. So each
 * queue is known by the place that makes it, and `get` gives all that any `put` of the project hands it.
 */
const QUEUE_MARK = '@queue:';
function inProcessQueue(
  eng: Engine,
  l: Lib,
  last: string,
  e: CallExpr,
  first: Val,
): Val | undefined {
  const { path } = l;
  if (!path.includes('()'))
    return /^(?:Simple|Lifo|Priority|Joinable)?Queue$/.test(last)
      ? {
          lib: [{ pkg: l.pkg, path: [...path, `${QUEUE_MARK}${e.pos.file}:${e.pos.start}`, '()'] }],
        }
      : undefined;
  const mark = path.find((x) => x.startsWith(QUEUE_MARK));
  if (mark === undefined) return undefined;
  const key = `py ${mark}`;
  if (/^(?:put|put_nowait)$/.test(last)) {
    eng.addHook(key, compact({ ...first, lib: undefined }));
    return EMPTY;
  }
  if (/^(?:get|get_nowait)$/.test(last)) return eng.hook(key) ?? EMPTY;
  return EMPTY;
}

/** `fields` and `exclude` of `class Meta`: see `shown` in the front. */
function formFields(eng: Engine, given: Val, path: readonly string[]): Val {
  const mark = (prefix: string): string[] | undefined =>
    path
      .find((p) => p.startsWith(prefix))
      ?.slice(prefix.length)
      .split(',')
      .filter(Boolean);
  const only = mark(PY_FORM_ONLY);
  const omit = mark(PY_FORM_OMIT);
  const one = (v: Val): Val => (only ? eng.keepOnly(v, only) : omit ? without(eng, v, omit) : v);
  if (!only && !omit) return given;
  // `many=True`: a list of rows, each of them with the same fields
  return compact({
    ...one(compact({ ...given, elem: undefined })),
    elem: given.elem ? one(given.elem) : undefined,
  });
}

const strings = (args: readonly Val[]): string[] =>
  args.flatMap((a) => (a.str !== undefined ? [a.str] : []));

const ONE =
  /^a?(?:get|first|last|earliest|latest|one|one_or_none|scalar|scalar_one|scalar_one_or_none|get_or_404|first_or_404|one_or_404|get_or_none|fetchone|get_one)$/;
const NOTHING = /^a?(?:count|exists|delete|aggregate|explain|contains|in_bulk)$/;
const WRITES =
  /^a?(?:create|update|update_or_create|get_or_create|bulk_create|bulk_update|values)$/;

const CHAIN =
  /^a?(?:all|filter|exclude|order_by|distinct|select_related|prefetch_related|annotate|alias|reverse|using|iterator|none|union|intersection|difference|select_for_update|where|filter_by|options|limit|offset|join|outerjoin|group_by|having|unique|scalars|mappings|with_for_update|execution_options|yield_per|fetchall|fetchmany|partitions|paginate|slice|from_statement|populate_existing|with_entities|dates|datetimes|extra|raw|latest_by|in_bulk_by)$/;

/** A manager or a query of a model: `Klient.objects.filter(…).first()`, `session.query(Klient).all()`. */
function queryCall(
  eng: Engine,
  l: Lib,
  to: Reached,
  method: string,
  e: CallExpr,
  args: readonly Val[],
  frame: Frame,
): Val | undefined {
  const { orm, entity } = to.model;
  const next = (path: string[] = l.path): Lib => ({ ...l, path: [...path, '()'] });
  const django = orm === 'django';
  if (NOTHING.test(method)) return EMPTY;
  if (method === 'update' || (django && WRITES.test(method) && method !== 'values')) {
    const data = merge(
      namedArgs(eng, e, args, frame),
      mergeAll(args.filter((_, i) => e.args[i]?.name === undefined)),
    );
    const defaults = arg(e, args, 'defaults');
    stored(eng, orm, entity, defaults ? merge(data, defaults) : data, e, frame);
    const made: Val = { src: [record(eng, to, e.pos, false)] };
    if (/get_or_create|update_or_create/.test(method))
      return {
        props: new Map([
          ['0', made],
          ['1', EMPTY],
        ]),
      };
    return method === 'update' || /bulk/.test(method) ? EMPTY : made;
  }
  if (django && (method === 'values' || method === 'values_list' || method === 'only')) {
    const names = strings(args);
    if (names.length === 0) return { src: [record(eng, to, e.pos, true)], lib: [next()] };
    const chosen: Reached = { ...to, only: names };
    const lib = next([...l.path, `${ONLY}${names.join(',')}`]);
    if (method !== 'values_list') return { src: [record(eng, chosen, e.pos, true)], lib: [lib] };
    const one = record(eng, chosen, e.pos, false);
    const fields = names.map((n) => eng.readSrc(one, n, e.pos));
    // `flat=True` gives the values themselves
    const isFlat = e.args.some((a) => a.name === 'flat');
    return {
      elem: isFlat ? mergeAll(fields) : { props: new Map(fields.map((f, i) => [String(i), f])) },
    };
  }
  if (django && method === 'defer') {
    const src = { ...record(eng, to, e.pos, true), removed: new Set(strings(args)) };
    return { src: [src], lib: [next()] };
  }
  if (ONE.test(method)) return { src: [record(eng, to, e.pos, false)] };
  // these narrow or order the same rows
  if (CHAIN.test(method)) return { src: [record(eng, to, e.pos, true)], lib: [next()] };
  return undefined;
}

/** A project class by the name of its model: a record of the table has the methods of that class. */
function classOf(eng: Engine, v: Val): string[] {
  const names = new Set([
    ...(v.src ?? []).flatMap((s) =>
      s.kind === 'record' && s.model !== undefined ? [s.model] : [],
    ),
    ...(v.lib ?? []).flatMap((l) =>
      l.pkg === PY_MODEL && l.path[2] !== undefined ? [l.path[2]] : [],
    ),
  ]);
  if (names.size === 0) return [];
  return [...eng.program.pyModels].flatMap(([id, m]) => (names.has(m.name) ? [id] : []));
}

/**
 * What a session of SQLAlchemy or SQLModel does, known by what it is given and not by its own name:
 * `session.get(Klient, 5)`, `db.session.execute(select(Klient))`, `session.add(klient)`.
 */
function sessionCall(
  eng: Engine,
  method: string,
  e: CallExpr,
  args: readonly Val[],
  frame: Frame,
): Val | undefined {
  if (/^(?:query|get|get_one|scalars|scalar|exec|execute|stream|stream_scalars)$/.test(method)) {
    const isQuery = method === 'query';
    const to = isQuery ? reached(eng, args) : modelOf(eng, args[0]);
    const written = args[0]?.lib?.find((l) => l.pkg === PY_WRITE);
    if (written && !isQuery) return EMPTY;
    if (!to) return undefined;
    const one = method === 'get' || method === 'get_one' || method === 'scalar';
    if (one) return { src: [record(eng, to, e.pos, false)] };
    const path = [
      to.model.orm,
      to.model.entity,
      to.model.name,
      ...(to.only ? [`${ONLY}${to.only.join(',')}`] : []),
    ];
    return {
      src: [record(eng, to, e.pos, true)],
      lib: [{ pkg: PY_RESULT, path: [...path, '()'] }],
    };
  }
  if (/^(?:add|add_all|merge|bulk_save_objects|bulk_insert_mappings|save)$/.test(method)) {
    const given = method === 'bulk_insert_mappings' ? args[1] : args[0];
    const made = (v: Val | undefined): Lib | undefined =>
      v?.lib?.find((l) => l.pkg === PY_MODEL && l.path[3] === '@inst');
    const model =
      made(given) ??
      made(given?.elem) ??
      [...(given?.props?.values() ?? [])].map(made).find(Boolean);
    const to = method === 'bulk_insert_mappings' ? modelOf(eng, args[0]) : undefined;
    const [orm, entity] = model?.path ?? (to ? [to.model.orm, to.model.entity] : []);
    if (orm === undefined || entity === undefined || !given) return undefined;
    stored(eng, orm, entity, withoutLib(given), e, frame);
    return EMPTY;
  }
  return undefined;
}

const withoutLib = (v: Val): Val =>
  compact({
    ...v,
    lib: undefined,
    elem: v.elem ? compact({ ...v.elem, lib: undefined }) : undefined,
    props: v.props
      ? new Map([...v.props].map(([k, x]) => [k, compact({ ...x, lib: undefined })]))
      : undefined,
  });

function ownModel(
  eng: Engine,
  l: Lib,
  receiver: Val,
  e: CallExpr,
  args: readonly Val[],
  frame: Frame,
  h: PyHelpers,
): Val {
  const [orm = '', entity = '', name = '', kind = '', ...rest] = l.path;
  const to: Reached = { model: { orm: orm as PyModel['orm'], entity, name } };
  const method = l.path[l.path.length - 1] ?? '';
  if (kind === 'new') {
    const made = namedArgs(eng, e, args, frame);
    return { ...made, lib: [{ pkg: PY_MODEL, path: [orm, entity, name, '@inst'] }] };
  }
  if (kind === '@inst') {
    const data = withoutLib(receiver);
    if (rest.length === 1 && (method === 'save' || method === 'asave')) {
      stored(eng, orm, entity, data, e, frame);
      return EMPTY;
    }
    return pyMethod(
      eng,
      { ...data, lib: receiver.lib?.filter((x) => x.pkg === PY_MODEL) },
      method,
      e,
      args,
      frame,
      h,
      true,
    );
  }
  if (kind === 'col') return EMPTY;
  const only = onlyOf(l.path);
  // the calls before this one are forgotten, but for the columns they chose
  const base = [orm, entity, name, kind, ...l.path.filter((p) => p.startsWith(ONLY))];
  return (
    queryCall(eng, { ...l, path: base }, only ? { ...to, only } : to, method, e, args, frame) ??
    pyMethod(eng, compact({ ...receiver, lib: undefined }), method, e, args, frame, h, true)
  );
}

// -------------------------------------------------------------------- packages

function aiProvider(names: readonly string[]): string | undefined {
  const [root = ''] = names;
  const last = names[names.length - 1] ?? '';
  const made = names.includes('()');
  const has = (...words: string[]): boolean => words.some((w) => names.includes(w));
  switch (root) {
    case 'openai':
    case 'groq': {
      const speaks =
        /^(?:create|parse|stream|generate|edit|create_variation|transcribe|translate|acreate)$/.test(
          last,
        ) &&
        has(
          ...'chat completions responses embeddings images audio moderations ChatCompletion Completion Embedding Moderation Image threads runs'.split(
            ' ',
          ),
        );
      if (!speaks) return undefined;
      if (root === 'groq') return 'groq';
      return has('AzureOpenAI', 'AsyncAzureOpenAI') ? 'azure-openai' : 'openai';
    }
    case 'anthropic':
      return /^(?:create|stream|count_tokens)$/.test(last) && has('messages', 'completions')
        ? 'anthropic'
        : undefined;
    case 'google':
    case 'vertexai':
      if (root === 'google' && !has('generativeai', 'genai')) return undefined;
      return /^(?:generate_content|generate_content_async|generate_content_stream|send_message|send_message_async|embed_content|generate_text|generate_images|embed_contents|predict)$/.test(
        last,
      )
        ? 'google-ai'
        : undefined;
    case 'mistralai':
      return /^(?:complete|stream|chat|complete_async|stream_async|create|embeddings)$/.test(
        last,
      ) && has('chat', 'embeddings', 'fim', 'agents')
        ? 'mistral'
        : undefined;
    case 'cohere':
      return made && /^(?:chat|generate|embed|chat_stream|rerank|classify|summarize)$/.test(last)
        ? 'cohere'
        : undefined;
    case 'ollama':
      return /^(?:chat|generate|embed|embeddings)$/.test(last) ? 'ollama' : undefined;
    case 'litellm':
      return /^a?(?:completion|embedding|text_completion|responses|image_generation)$/.test(last)
        ? 'litellm'
        : undefined;
    default:
      break;
  }
  if (root.startsWith('langchain') && made) {
    if (
      !/^a?(?:invoke|stream|batch|predict|generate|predict_messages|embed_query|embed_documents|run|call)$/.test(
        last,
      )
    )
      return undefined;
    const cls = names.find((n) => LANGCHAIN_PROVIDERS[n] !== undefined);
    return cls !== undefined ? LANGCHAIN_PROVIDERS[cls] : 'langchain';
  }
  return undefined;
}

function analyticsOf(names: readonly string[]): string | undefined {
  const [root = ''] = names;
  const last = names[names.length - 1] ?? '';
  if (
    (root === 'segment' || root === 'analytics') &&
    /^(?:track|identify|page|group|alias|screen)$/.test(last)
  )
    return 'segment';
  if (
    root === 'posthog' &&
    /^(?:capture|identify|alias|group_identify|set|set_once|capture_exception)$/.test(last)
  )
    return 'posthog';
  if (
    root === 'mixpanel' &&
    /^(?:track|people_set|people_set_once|people_append|people_update|alias|import_data|group_set)$/.test(
      last,
    )
  )
    return 'mixpanel';
  if (root === 'amplitude' && /^(?:track|identify|group_identify|revenue)$/.test(last))
    return 'amplitude';
  return undefined;
}

/** A request of HTTP. The address goes first, as the sink of the other languages expects it. */
function http(
  eng: Engine,
  api: string,
  l: Lib,
  e: CallExpr,
  args: readonly Val[],
  frame: Frame,
  h: PyHelpers,
  /** `request('POST', url)`: the address is the second argument. */
  hasVerb: boolean,
): Val {
  const url = argIndex(e, 'url', hasVerb ? 1 : 0);
  const verb = hasVerb ? argIndex(e, 'method', 0) : -1;
  const order = e.args.map((_, i) => i).filter((i) => i !== url && i !== verb);
  if (url >= 0) order.unshift(url);
  // without an address of its own the call goes where the client was made for
  if (url < 0 && !l.names?.length) return EMPTY;
  const call: CallExpr = {
    ...e,
    args: order.flatMap((i): Arg[] => {
      const a = e.args[i];
      return a ? [a] : [];
    }),
  };
  const vals = order.map((i) => args[i] ?? EMPTY);
  if (url < 0) {
    eng.sink(eng.httpSink(api, l.names ?? [], []), payload(call.args, vals), e.pos, frame);
    return EMPTY;
  }
  return h.httpRequest(eng, api, l.names, call, vals, frame);
}

const withoutRecipients = (v: Val): Val =>
  v.props
    ? compact({
        ...v,
        props: new Map(
          [...v.props].filter(
            ([k]) => !/^(?:to|from|from_|cc|bcc|reply-to|reply_to|recipients|sender)$/i.test(k),
          ),
        ),
      })
    : v;

function mail(
  eng: Engine,
  api: string,
  data: readonly { v: Val; pos: Pos }[],
  e: CallExpr,
  frame: Frame,
): Val {
  eng.sink({ kind: 'http', api, recipient: MAIL }, data, e.pos, frame);
  return EMPTY;
}

function awsSink(eng: Engine, service: string): SinkTarget {
  const name = `aws-${service}`;
  const t = eng.options.targets.get(name) ?? eng.options.targets.get('boto3');
  const recipient: PathRecipient = t
    ? { name: t.name, kind: t.kind, basis: 'configuration' }
    : sdk(name, 'external_service');
  return { kind: 'http', api: 'boto3', recipient };
}

const AWS_SENDS =
  /^(?:put|upload|send|publish|write|create|update|batch_write|start|invoke|add|post|copy|index)/;

/** Is this the value of `open(…, 'w')`, or of a file of another kind that is written to? */
const isWritten = (v: Val | undefined): boolean =>
  v?.lib?.some(
    (l) =>
      l.path.includes('@w') ||
      /^(?:NamedTemporaryFile|TemporaryFile|SpooledTemporaryFile)$/.test(l.path[0] ?? ''),
  ) === true;
const isBuffer = (v: Val | undefined): boolean =>
  v?.lib?.some((l) => l.path.includes('StringIO') || l.path.includes('BytesIO')) === true;

function opened(l: Lib, e: CallExpr, args: readonly Val[], at: number): Val {
  const mode = arg(e, args, 'mode', at);
  // no mode reads; a mode that is no written text may write
  const writes = mode === undefined ? false : mode.str === undefined || /[wax+]/.test(mode.str);
  return { lib: [{ pkg: l.pkg, path: [...l.path, '()', writes ? '@w' : '@r'] }] };
}

function builtin(
  eng: Engine,
  name: string,
  l: Lib,
  e: CallExpr,
  args: readonly Val[],
  frame: Frame,
  h: PyHelpers,
): Val | undefined {
  const first = first0(args);
  const all = (): Val => eng.scalar(mergeAll(args), e.pos);
  switch (name) {
    case 'print': {
      const file = arg(e, args, 'file');
      const data = payload(e.args, args).filter((_, i) => e.args[i]?.name === undefined);
      if (isWritten(file)) return h.fileWrite(eng, 'print', data, e.pos, frame);
      eng.sink(
        {
          kind: 'log',
          api: 'print',
          recipient: { name: 'print', kind: 'application_log', basis: 'api' },
        },
        data,
        e.pos,
        frame,
      );
      return EMPTY;
    }
    case 'open':
      return opened(l, e, args, 1);
    case '@sqlwrite': {
      const what: SinkTarget = {
        kind: 'storage',
        api: 'sql',
        recipient: {
          name: eng.options.entityOf(first.str ?? '', 'sql') ?? first.str ?? 'zapytanie SQL',
          kind: 'own_storage',
          basis: 'api',
        },
      };
      eng.sink(what, payload(e.args, args).slice(1), e.pos, frame);
      return EMPTY;
    }
    case '@last': {
      if (first.says !== PIECES) return args[1] ?? EMPTY;
      const keys = [...(first.props?.keys() ?? [])].sort();
      return first.props?.get(keys[keys.length - 1] ?? '') ?? EMPTY;
    }
    case '@data':
      return first.cls?.length ? { ...(args[1] ?? EMPTY), inst: first.cls } : (args[1] ?? EMPTY);
    case '@pick':
    case '@omit': {
      const keys = listed(args[1]);
      if (!keys) return first;
      return name === '@pick'
        ? eng.keepOnly(compact({ ...first, elem: undefined }), keys)
        : without(eng, first, keys);
    }
    case '@omit_each': {
      const keys = strings(args.slice(1));
      return compact({
        ...without(eng, first, keys),
        elem: first.elem ? without(eng, first.elem, keys) : undefined,
      });
    }
    case '@slice': {
      const [, lower, upper] = e.args;
      if (!first.t?.length || first.props || first.elem || first.src) return first;
      const none = (x: Arg | undefined): boolean =>
        x === undefined || (x.e.k === 'lit' && x.e.nullish === true);
      // `email[email.index("@") + 1:]`: the domain; `email[:email.index("@")]`: the person
      if (none(upper) && isAtPlace(lower?.e)) return cutAway(first, isEmail);
      if (none(lower) && isAtPlace(upper?.e)) return first;
      const num = (x: Arg | undefined): number | undefined =>
        x?.e.k === 'lit' ? x.e.num : undefined;
      const a = none(lower) ? 0 : num(lower);
      const b = num(upper);
      // a mask is judged by what stays: all but a few characters at one end is the value itself
      let kept: number | undefined;
      if (a === undefined) kept = undefined;
      else if (a < 0) kept = none(upper) ? -a : undefined;
      else if (none(upper)) kept = a <= FEW ? Infinity : undefined;
      else if (b === undefined) kept = undefined;
      else if (b < 0) kept = a === 0 && -b <= FEW ? Infinity : undefined;
      else kept = b - a;
      return kept !== undefined && kept > SHORT_PIECE
        ? first
        : eng.transform(first, 'mask', 'slice', e.pos);
    }
    case 'str':
    case 'repr':
    case 'format':
    case 'bytes':
    case 'ascii':
    case 'bytearray':
      return compact({ ...eng.scalar(first, e.pos), names: first.names });
    case 'list':
    case 'tuple':
    case 'set':
    case 'frozenset':
    case 'reversed':
    case 'iter':
    case 'aiter':
    case 'vars':
    case 'property':
    case 'staticmethod':
    case 'classmethod':
      return args.length === 0 ? { props: new Map() } : first;
    case 'sorted':
    case 'filter': {
      const fn = name === 'filter' ? first : arg(e, args, 'key');
      const list = name === 'filter' ? (args[1] ?? EMPTY) : first;
      if (fn?.fns?.length) eng.callback(fn, [eng.element(list)], e.pos, frame);
      return list;
    }
    case 'map': {
      const lists = args.slice(1).map((a) => eng.element(a));
      return compact({ elem: eng.callback(first, lists, e.pos, frame) });
    }
    case 'dict': {
      const named = namedArgs(eng, e, args, frame);
      return e.args[0] !== undefined && e.args[0].name === undefined
        ? eng.override(first, named)
        : named;
    }
    case 'enumerate':
      return {
        elem: {
          props: new Map([
            ['0', EMPTY],
            ['1', eng.element(first)],
          ]),
        },
      };
    case 'zip':
      return { elem: { props: new Map(args.map((a, i) => [String(i), eng.element(a)])) } };
    case 'next':
    case 'anext':
    case 'min':
    case 'max':
      return args.length === 1 ? eng.element(first) : mergeAll(args);
    case 'getattr':
    case 'setattr':
    case 'delattr':
      // also a value of a person put under a name that is chosen while the program runs
      if (hasData(first) || (name === 'setattr' && hasData(args[2] ?? EMPTY)))
        eng.gap('dynamic_property', e.pos);
      return EMPTY;
    case 'exec':
    case 'eval':
    case 'compile':
      eng.gap('eval', e.pos);
      return EMPTY;
    case 'input':
    case 'len':
    case 'int':
    case 'float':
    case 'bool':
    case 'abs':
    case 'round':
    case 'sum':
    case 'hash':
    case 'id':
    case 'ord':
    case 'any':
    case 'all':
    case 'isinstance':
    case 'issubclass':
    case 'callable':
    case 'hasattr':
    case 'range':
    case 'type':
    case 'super':
    case 'object':
    case 'divmod':
    case 'pow':
    case 'globals':
    case 'locals':
    case 'dir':
    case 'breakpoint':
      return EMPTY;
    default:
      // an error carries the text it was made with
      return /Error$|Exception$|^StopIteration$/.test(name)
        ? all()
        : hasData(mergeAll(args))
          ? all()
          : EMPTY;
  }
}

/** A call into a package of Python, or on an object that came out of one. */
export function pyLibCall(
  eng: Engine,
  l: Lib,
  receiver: Val,
  e: CallExpr,
  args: readonly Val[],
  frame: Frame,
  h: PyHelpers,
): Val | undefined {
  const { pkg, path } = l;
  const last = path[path.length - 1] ?? '';
  const first = first0(args);
  const data = (): Val => mergeAll(args);
  const made = (names?: TargetName[]): Val =>
    compact({ lib: [{ ...called(l), names: names ?? l.names ?? baseNames(e, args) }] });
  const kept = (): Val => {
    const all = data();
    return compact({ ...made(), elem: hasData(all) ? all : undefined });
  };

  if (pkg === PY_DYNAMIC) {
    eng.gap('dynamic_import', e.pos);
    return { lib: [l] };
  }
  if (pkg === PY_MODEL) return ownModel(eng, l, receiver, e, args, frame, h);
  // `select(Klient).where(…)` is still a query for the same rows
  if (pkg === PY_SELECT) return { lib: [{ ...l, path: path.slice(0, -1) }] };
  if (pkg === PY_WRITE) {
    const [orm = '', entity = ''] = path;
    if (last === 'values' || last === 'set') {
      const given = merge(
        namedArgs(eng, e, args, frame),
        mergeAll(args.filter((_, i) => e.args[i]?.name === undefined)),
      );
      stored(eng, orm, entity, given, e, frame);
    }
    return { lib: [{ ...l, path: path.slice(0, -1) }] };
  }
  if (pkg === PY_RESULT) {
    const to = modelOf(eng, { lib: [l] });
    if (!to) return EMPTY;
    return (
      queryCall(
        eng,
        { ...l, path: path.slice(0, 3).concat(path.filter((p) => p.startsWith(ONLY))) },
        to,
        last,
        e,
        args,
        frame,
      ) ?? pyMethod(eng, compact({ ...receiver, lib: undefined }), last, e, args, frame, h, true)
    );
  }
  if (pkg === PY_FORM) {
    if (!path.includes('@inst')) {
      const given = arg(e, args, 'data', 0) ?? arg(e, args, 'instance') ?? EMPTY;
      const shown = formFields(eng, given, path);
      const props = new Map<string, Val>();
      // what came in and the row itself are whole; what the form lets through is its fields
      for (const key of ['initial_data', 'instance']) props.set(key, given);
      for (const key of ['cleaned_data', 'validated_data', 'data']) props.set(key, shown);
      return { props, lib: [{ pkg, path: [path[0] ?? 'form', '@inst'] }] };
    }
    const given = receiver.props?.get('data') ?? EMPTY;
    if (last === 'is_valid' || last === 'full_clean' || last === 'validate') return EMPTY;
    if (last === 'save' || last === 'create' || last === 'update') {
      stored(eng, 'django', 'rekord', merge(given, data()), e, frame);
      return given;
    }
    if (last === 'load' || last === 'dump' || last === 'loads' || last === 'dumps') return first;
    return pyMethod(eng, { ...receiver, lib: undefined }, last, e, args, frame, h, true);
  }
  if (!pkg.startsWith(PY)) return undefined;

  const names = [...pkg.slice(PY.length).split('.'), ...path];
  const [root = '', second = ''] = names;
  const dotted = names.filter((n) => n !== '()' && !n.startsWith('@')).join('.');

  if (pkg === PY_BUILTINS) {
    if (path.length === 1) return builtin(eng, last, l, e, args, frame, h);
    // `open(…).write(…)`
    if (path[0] === 'open') return fileMethod(eng, l, last, receiver, e, args, frame, h);
    // an error, a text, a list that a builtin made: its methods are those of a value
    return pyMethod(eng, { ...receiver, lib: undefined }, last, e, args, frame, h, true);
  }

  // rows that an earlier `execute` of a SELECT left with the cursor
  const rows = fetched(eng, receiver, last, e);
  if (rows) return rows;
  const session = sessionCall(eng, last, e, args, frame);
  if (session) return session;

  // a logger of any package: `current_app.logger.info(…)`
  if (
    LOG_LEVELS.has(last) &&
    (names[names.length - 2] === 'logger' || names[names.length - 2] === 'log')
  )
    return eng.log(root, e.args, args, e.pos, frame);

  switch (root) {
    case 'logging':
    case 'loguru':
    case 'structlog':
      if (LOG_LEVELS.has(last) && last !== 'log') return eng.log(root, e.args, args, e.pos, frame);
      if (last === 'log') return eng.log(root, e.args.slice(1), args.slice(1), e.pos, frame);
      // what is bound to a logger is written with each of its entries
      if (/^(?:bind|new|contextualize|bind_contextvars)$/.test(last) && hasData(data()))
        eng.log(root, e.args, args, e.pos, frame);
      return made();
    case 'warnings':
    case 'traceback':
      return EMPTY;
    case 'importlib':
      // which module, only the running program knows
      if (/^(?:import_module|__import__|reload)$/.test(last)) {
        eng.gap('dynamic_import', e.pos);
        return { lib: [{ pkg: PY_DYNAMIC, path: [] }] };
      }
      return made();
    case 'pprint':
      return /^pp(?:rint)?$/.test(last) ? eng.log('print', e.args, args, e.pos, frame) : data();
    case 'sys':
      if (
        /^(?:stdout|stderr|__stdout__|__stderr__)$/.test(second) &&
        /^write(?:lines)?$/.test(last)
      )
        return eng.log('print', e.args, args, e.pos, frame);
      return made();
    case 'requests':
    case 'httpx':
    case 'aiohttp':
    case 'urllib3':
    case 'requests_toolbelt': {
      const client = names.some((n) =>
        /^(?:Session|session|Client|AsyncClient|ClientSession|PoolManager|HTTPSConnectionPool|HTTPConnectionPool)$/.test(
          n,
        ),
      );
      const direct =
        names.length === 2 || (root === 'requests' && second === 'api' && names.length === 3);
      if (HTTP_METHODS.has(last) && (direct || (client && names[names.length - 2] === '()'))) {
        const hasVerb = last === 'request' || last === 'stream' || root === 'urllib3';
        return http(eng, root, l, e, args, frame, h, hasVerb);
      }
      if (last === 'ws_connect') return http(eng, root, l, e, args, frame, h, false);
      return made();
    }
    case 'urllib':
      if (second === 'request' && last === 'urlopen')
        return http(eng, 'urllib', l, e, args, frame, h, false);
      if (second === 'request' && last === 'Request') {
        const body = arg(e, args, 'data', 1);
        return compact({
          ...made(first.names),
          names: first.names,
          elem: body && hasData(body) ? body : undefined,
          t: first.t,
        });
      }
      if (second === 'parse') return compact({ ...eng.scalar(data(), e.pos), names: first.names });
      return made();
    case 'http':
      if (second === 'client') {
        if (/Connection$/.test(last) && first.str !== undefined && first.str.includes('.'))
          return made([{ k: 'endpoint', host: first.str.toLowerCase() }]);
        if (last === 'request') {
          const sent = payload(e.args, args).slice(1);
          eng.sink(eng.httpSink('http.client', l.names ?? [], []), sent, e.pos, frame);
          return EMPTY;
        }
      }
      return made();
    case 'smtplib':
      if (last === 'sendmail')
        return mail(eng, 'smtplib', some(e, args, [argIndex(e, 'msg', 2)]), e, frame);
      if (last === 'send_message')
        return mail(
          eng,
          'smtplib',
          [{ v: withoutRecipients(withoutLib(first)), pos: e.args[0]?.pos ?? e.pos }],
          e,
          frame,
        );
      return made();
    case 'email':
      return message(eng, last, receiver, e, args, frame, made);
    case 'flask_mail':
      if (last === 'send' && path.includes('()'))
        return mail(
          eng,
          'flask-mail',
          [{ v: withoutRecipients(withoutLib(first)), pos: e.args[0]?.pos ?? e.pos }],
          e,
          frame,
        );
      if (last === 'Message') {
        const text = mergeAll(
          [arg(e, args, 'subject', 0), arg(e, args, 'body'), arg(e, args, 'html')].flatMap((x) =>
            x ? [x] : [],
          ),
        );
        return compact({ ...made(), elem: hasData(text) ? text : undefined });
      }
      return made();
    case 'boto3':
    case 'aioboto3':
    case 'botocore': {
      if ((last === 'client' || last === 'resource') && first.str !== undefined)
        return {
          lib: [{ pkg, path: [...path, `@${first.str}`, '()'], names: baseNames(e, args) }],
        };
      const service = names.find((n) => n.startsWith('@') && n.length > 1)?.slice(1);
      if (service === undefined) return made();
      if (service === 'bedrock-runtime' && /^(?:invoke_model|converse)/.test(last)) {
        eng.sink(
          { kind: 'ai', api: 'aws-bedrock', recipient: sdk('aws-bedrock', 'ai_service') },
          payload(e.args, args),
          e.pos,
          frame,
        );
        return EMPTY;
      }
      if (AWS_SENDS.test(last)) {
        eng.sink(awsSink(eng, service), payload(e.args, args), e.pos, frame);
        return EMPTY;
      }
      return made();
    }
    case 'json':
    case 'orjson':
    case 'ujson':
    case 'simplejson':
    case 'pickle':
    case 'yaml':
    case 'toml':
    case 'marshal': {
      if (/^(?:loads|load|safe_load|full_load|unsafe_load)$/.test(last))
        return last === 'loads' || root === 'yaml' ? first : EMPTY;
      if (/^(?:dump|safe_dump|dump_all)$/.test(last)) {
        const to = arg(e, args, root === 'yaml' ? 'stream' : 'fp', 1);
        if (isWritten(to)) return h.fileWrite(eng, root, some(e, args, [0]), e.pos, frame);
        if (to !== undefined && !isBuffer(to) && root !== 'yaml') {
          // a file that came in from elsewhere: nobody knows how it was opened
          return h.fileWrite(eng, root, some(e, args, [0]), e.pos, frame);
        }
        if (root !== 'yaml' || to !== undefined) return EMPTY;
      }
      if (/^(?:dumps|dump|safe_dump)$/.test(last))
        return withStep(eng.scalar(first, e.pos, true), step('serialise', e.pos, frame));
      return made();
    }
    case 'csv': {
      if (last === 'writer' || last === 'DictWriter')
        return { lib: [{ pkg, path: [...path, '()', isBuffer(first) ? '@buf' : '@w'] }] };
      if (/^writerows?$/.test(last) && path.includes('@w'))
        return h.fileWrite(eng, 'csv', payload(e.args, args), e.pos, frame);
      if (last === 'reader' || last === 'DictReader') return EMPTY;
      return EMPTY;
    }
    case 'io':
    case 'codecs':
    case 'gzip':
    case 'bz2':
    case 'lzma':
    case 'aiofiles':
      if (last === 'open' && path.length === 1) return opened(l, e, args, 1);
      if (path[0] === 'open') return fileMethod(eng, l, last, receiver, e, args, frame, h);
      if (last === 'getvalue' || last === 'read') return compact({ ...receiver, lib: undefined });
      if (last === 'write' && isBuffer(receiver)) {
        change(eng, e, compact({ ...receiver, elem: merge(receiver.elem, first) }), frame);
        return EMPTY;
      }
      return kept();
    case 'tempfile':
      if (/TemporaryFile$/.test(last)) return made();
      if (/^write(?:lines)?$/.test(last))
        return h.fileWrite(eng, 'tempfile', payload(e.args, args), e.pos, frame);
      return made();
    case 'pathlib':
      if (/^write_(?:text|bytes)$/.test(last))
        return h.fileWrite(eng, 'pathlib', payload(e.args, args), e.pos, frame);
      if (last === 'open') return opened(l, e, args, 0);
      if (path.includes('@w') || path.includes('@r'))
        return fileMethod(eng, l, last, receiver, e, args, frame, h);
      if (/^read_(?:text|bytes)$/.test(last)) return EMPTY;
      return kept();
    case 'hashlib':
    case 'hmac':
      if (last === 'compare_digest') return EMPTY;
      // the digest as a text: `.hexdigest()`, `.hex()`, `.decode()`
      if (path.includes('()') && last !== 'update' && last !== 'copy')
        return receiver.t ? compact({ t: receiver.t, steps: receiver.steps }) : EMPTY;
      if (last === 'update') {
        change(eng, e, merge(receiver, eng.transform(data(), 'hash', dotted, e.pos)), frame);
        return EMPTY;
      }
      return { ...eng.transform(data(), 'hash', dotted, e.pos), lib: [called(l)] };
    case 'bcrypt':
    case 'argon2':
    case 'passlib':
      if (/^(?:check|verify|checkpw|identify|needs)/.test(last)) return EMPTY;
      if (/^(?:hash|hashpw|encrypt|using)$/.test(last))
        return eng.transform(data(), 'hash', dotted, e.pos);
      return made();
    case 'cryptography':
      if (/^encrypt/.test(last)) return eng.transform(data(), 'encrypt', dotted, e.pos);
      if (/^decrypt/.test(last)) return first;
      return made();
    case 're':
      if (/^sub[n]?$/.test(last)) {
        const text = args[2] ?? EMPTY;
        // a count says how many places are covered: a few
        const isCounted = e.args.length > 3 || e.args.some((a) => a.name === 'count');
        const says = isCounted && first.says !== undefined ? 'narrow' : first.says;
        // `re.sub(r"^.*@", "", email)`: the domain
        if (says === 'to_at' && args[1]?.str === '')
          return cutAway(eng.scalar(text, e.pos), isEmail);
        if (args[1]?.mask === true || args[1]?.str === '' || args[1]?.str === '0')
          return (
            coveredBy(eng, text, args[1].str === '' ? undefined : says, e.pos) ??
            eng.transform(text, 'mask', 're.sub', e.pos)
          );
        return merge(eng.scalar(text, e.pos), args[1] ? eng.scalar(args[1], e.pos) : EMPTY);
      }
      if (/^(?:match|search|fullmatch|findall|finditer|split)$/.test(last)) {
        const text = eng.scalar(
          path.includes('()') && path.length > 2 ? first : (args[1] ?? EMPTY),
          e.pos,
        );
        // `re.search(r"@(.+)$", email)`: what the pattern finds begins at the `@`
        const found = first.says === 'at_on' && last !== 'split' ? cutAway(text, isEmail) : text;
        return found.t?.length ? { elem: found, t: found.t } : EMPTY;
      }
      if (/^(?:group|groups|groupdict)$/.test(last))
        return compact({ t: receiver.t ?? receiver.elem?.t });
      return made();
    case 'base64':
    case 'binascii':
    case 'html':
    case 'textwrap':
    case 'string':
    case 'unicodedata':
    case 'locale':
    case 'gettext':
      return compact({ ...eng.scalar(data(), e.pos), names: first.names });
    case 'copy':
    case 'dataclasses':
      if (/^(?:copy|deepcopy|asdict|astuple|replace)$/.test(last)) {
        const named = namedArgs(eng, e, args, frame);
        return named.props?.size ? eng.override(first, named) : first;
      }
      return made();
    case 'typing':
    case 'typing_extensions':
      return last === 'cast' ? (args[1] ?? EMPTY) : EMPTY;
    case 'functools':
      return last === 'partial' || last === 'wraps' || last === 'lru_cache' || last === 'cache'
        ? first
        : made();
    case 'itertools':
      if (last === 'chain' || last === 'from_iterable')
        return compact({ elem: mergeAll(args.map((a) => eng.element(a))) });
      return first;
    case 'collections':
      if (path.length === 1)
        return /^(?:defaultdict|namedtuple)$/.test(last)
          ? { props: new Map() }
          : args.length
            ? first
            : { props: new Map() };
      return pyMethod(eng, { ...receiver, lib: undefined }, last, e, args, frame, h, true);
    case 'os':
      if (second === 'path' || last === 'fspath')
        return compact({ ...eng.scalar(data(), e.pos), names: first.names });
      if (last === 'system' || last === 'popen') eng.gap('eval', e.pos);
      return made();
    case 'subprocess':
      return made();
    case 'datetime':
    case 'time':
    case 'math':
    case 'uuid':
    case 'random':
    case 'secrets':
    case 'decimal':
    case 'zoneinfo':
    case 'calendar':
    case 'statistics':
    case 'enum':
    case 'abc':
    case 'operator':
    case 'contextlib':
    case 'asyncio':
    case 'threading':
    case 'concurrent':
    case 'multiprocessing':
    case 'queue':
    case 'argparse':
    case 'inspect':
    case 'unittest':
    case 'pytest': {
      const queued = inProcessQueue(eng, l, last, e, first);
      if (queued) return queued;
      runGiven(eng, e, args, frame);
      return made();
    }
    default:
      break;
  }

  const ai = aiProvider(names);
  if (ai !== undefined) {
    const named = eng.httpSink(ai, l.names ?? [], []).recipient;
    // `OpenAI(base_url="http://127.0.0.1:11434/v1")`: a model on a machine of the firm itself. The data
    // still move, so the path stays, but to no other company: a system of its own, as any inner address
    if (named.kind === 'own_service' && named.basis === 'written_address') {
      eng.sink({ kind: 'http', api: ai, recipient: named }, payload(e.args, args), e.pos, frame);
      return EMPTY;
    }
    const recipient = named.basis === 'configuration' ? named : sdk(ai, 'ai_service');
    eng.sink({ kind: 'ai', api: ai, recipient }, payload(e.args, args), e.pos, frame);
    return EMPTY;
  }
  if (
    /^(?:openai|anthropic|groq|mistralai|cohere|ollama|litellm|vertexai)$/.test(root) ||
    root.startsWith('langchain') ||
    (root === 'google' && /^(?:generativeai|genai)$/.test(second))
  )
    return root.startsWith('langchain') && !/^[A-Z]/.test(last) && hasData(data())
      ? kept()
      : made();

  const analytics = analyticsOf(names);
  if (analytics !== undefined) {
    eng.sink(
      { kind: 'analytics', api: analytics, recipient: sdk(analytics, 'analytics') },
      payload(e.args, args),
      e.pos,
      frame,
    );
    return EMPTY;
  }
  if (/^(?:posthog|mixpanel|amplitude|segment)$/.test(root)) return made();

  const service = SERVICES.find((s) => s.name === SERVICE_OF[root]);
  if (service) {
    // a message of the company is checked there, nothing is sent
    if (!/^(?:construct_event|verify|validate|parse|init)/i.test(last))
      eng.sink(serviceSink(service), payload(e.args, args), e.pos, frame);
    return made();
  }

  const known = framework(eng, dotted, names, receiver, e, args, frame, h, made, kept);
  if (known) return known;
  if (HELPERS.has(root) || STDLIB.has(root) || HTTP_PACKAGES.has(root)) {
    if (path.includes('()')) {
      // an object of a helper: a list, a text, a response. Its own methods are those of a value
      const own = pyValue(eng, { ...receiver, lib: undefined }, last, e, args, frame);
      if (own && (hasData(receiver) || receiver.props !== undefined)) return own;
    }
    runGiven(eng, e, args, frame);
    return kept();
  }
  return undefined;
}

/** What frameworks give and take: answers to the caller, templates, rows of a model by its class. */
function framework(
  eng: Engine,
  dotted: string,
  names: readonly string[],
  receiver: Val,
  e: CallExpr,
  args: readonly Val[],
  frame: Frame,
  h: PyHelpers,
  made: () => Val,
  kept: () => Val,
): Val | undefined {
  const [root = ''] = names;
  const last = names[names.length - 1] ?? '';
  const first = first0(args);
  const data = mergeAll(args);
  if (/(?:^|\.)(?:get_object_or_404|get_list_or_404|aget_object_or_404)$/.test(dotted)) {
    const to = modelOf(eng, first);
    return to ? { src: [record(eng, to, e.pos, /list/.test(last))] } : EMPTY;
  }
  if (/^(?:sqlalchemy|sqlmodel)(?:\.\w+)*\.select$/.test(dotted)) {
    const to = reached(eng, args);
    if (!to) return made();
    const { orm, entity, name } = to.model;
    return {
      lib: [
        {
          pkg: PY_SELECT,
          path: [orm, entity, name, ...(to.only ? [`${ONLY}${to.only.join(',')}`] : [])],
        },
      ],
    };
  }
  if (/^(?:sqlalchemy|sqlmodel)(?:\.\w+)*\.(?:insert|update)$/.test(dotted)) {
    const to = modelOf(eng, first);
    return to
      ? { lib: [{ pkg: PY_WRITE, path: [to.model.orm, to.model.entity, to.model.name] }] }
      : made();
  }
  // the answer goes back to whoever asked
  if (
    /^(?:django\.(?:http|shortcuts|template\.response)|rest_framework\.response|flask|fastapi(?:\.responses)?|starlette\.responses|quart|aiohttp\.web)\.(?:\w*Response|jsonify|render|render_template|render_template_string|make_response|json_response|abort|HTTPException|Http404|send_file|stream_with_context)$/.test(
      dotted,
    )
  ) {
    eng.escape(data, e.pos);
    return EMPTY;
  }
  if (
    /^django\.core\.mail(?:\.\w+)*\.(?:send_mail|mail_admins|mail_managers|send_mass_mail)$/.test(
      dotted,
    )
  ) {
    const sent =
      last === 'send_mail'
        ? [argIndex(e, 'subject', 0), argIndex(e, 'message', 1), argIndex(e, 'html_message', 99)]
        : last === 'send_mass_mail'
          ? [0]
          : [argIndex(e, 'subject', 0), argIndex(e, 'message', 1), argIndex(e, 'html_message', 99)];
    return mail(eng, 'django.core.mail', some(e, args, sent), e, frame);
  }
  if (/^django\.core\.mail(?:\.\w+)*\.(?:EmailMessage|EmailMultiAlternatives)$/.test(dotted)) {
    const text = mergeAll(
      [arg(e, args, 'subject', 0), arg(e, args, 'body', 1)].flatMap((x) => (x ? [x] : [])),
    );
    return compact({ ...made(), elem: hasData(text) ? text : undefined });
  }
  if (root === 'django' && names.includes('mail') && names.includes('()')) {
    if (last === 'send')
      return mail(
        eng,
        'django.core.mail',
        [{ v: withoutRecipients(withoutLib(receiver)), pos: e.pos }],
        e,
        frame,
      );
    if (/^attach/.test(last)) {
      change(eng, e, compact({ ...receiver, elem: merge(receiver.elem, first) }), frame);
      return EMPTY;
    }
  }
  if (
    /(?:^|\.)(?:render_to_string|render_template_string|render)$/.test(dotted) &&
    (root === 'django' || root === 'jinja2')
  )
    return eng.scalar(data, e.pos, true);
  if (root === 'jinja2' && last === 'render') return eng.scalar(data, e.pos, true);
  if (/^django\.contrib\.auth\.hashers\.make_password$/.test(dotted))
    return eng.transform(data, 'hash', 'make_password', e.pos);
  if (/^werkzeug\.security\.generate_password_hash$/.test(dotted))
    return eng.transform(data, 'hash', 'generate_password_hash', e.pos);
  if (root === 'pandas') {
    if (/^to_(?:csv|excel|json|parquet|pickle|feather|html|xml|stata|hdf)$/.test(last)) {
      const written = e.args.length > 0;
      const rows = compact({ ...receiver, lib: undefined });
      return written
        ? h.fileWrite(eng, 'pandas', [{ v: rows, pos: e.pos }], e.pos, frame)
        : eng.scalar(rows, e.pos);
    }
    if (/^(?:read_sql|read_sql_query|read_sql_table)$/.test(last)) return made();
    if (
      last === 'DataFrame' ||
      last === 'Series' ||
      last === 'from_records' ||
      last === 'from_dict' ||
      last === 'json_normalize'
    )
      return compact({ ...made(), elem: hasData(data) ? eng.element(first) : undefined });
    return kept();
  }
  if (root === 'openpyxl' || root === 'xlsxwriter') {
    if (/^(?:append|write|write_row|write_column|write_string|cell)$/.test(last) && hasData(data))
      return h.fileWrite(eng, root, payload(e.args, args), e.pos, frame);
    return made();
  }
  if (
    /^(?:pydantic|marshmallow)$/.test(root) &&
    /^(?:load|loads|dump|dumps|validate|model_validate|parse_obj|parse_raw|validate_python)$/.test(
      last,
    )
  )
    return first;
  return undefined;
}

/** `EmailMessage`, `MIMEText`, `MIMEMultipart`: a mail is made by its fields. */
function message(
  eng: Engine,
  last: string,
  receiver: Val,
  e: CallExpr,
  args: readonly Val[],
  frame: Frame,
  made: () => Val,
): Val {
  const data = mergeAll(args);
  if (/^(?:set_content|add_alternative|attach|set_payload|add_attachment|add_header)$/.test(last)) {
    if (last !== 'add_header')
      change(
        eng,
        e,
        compact({
          ...receiver,
          elem: merge(receiver.elem, withoutRecipients(withoutLib(first0(args)))),
        }),
        frame,
      );
    return EMPTY;
  }
  if (/^(?:as_string|as_bytes|__str__)$/.test(last))
    return eng.scalar(withoutRecipients(withoutLib(receiver)), e.pos);
  if (/^(?:MIMEText|MIMEApplication|MIMEImage|MIMEAudio|MIMEBase)$/.test(last))
    return compact({ ...made(), elem: hasData(data) ? first0(args) : undefined });
  if (/^(?:formataddr|make_msgid|formatdate|parseaddr)$/.test(last)) return eng.scalar(data, e.pos);
  return made();
}

function fileMethod(
  eng: Engine,
  l: Lib,
  last: string,
  receiver: Val,
  e: CallExpr,
  args: readonly Val[],
  frame: Frame,
  h: PyHelpers,
): Val {
  if (/^write(?:lines)?$/.test(last) && l.path.includes('@w'))
    return h.fileWrite(eng, 'open', payload(e.args, args), e.pos, frame);
  return EMPTY;
}

const FETCH_ONE = /^(?:fetchone|fetchrow|fetch_one|first|one|one_or_none|scalar_one_or_none)$/;
const FETCH_ALL = /^(?:fetchall|fetchmany|fetch_all|all|mappings|scalars|unique|partitions)$/;

/** `cur.fetchall()` after `cur.execute("SELECT …")`: the rows that the text of the query told of. */
function fetched(eng: Engine, receiver: Val, method: string, e: CallExpr): Val | undefined {
  const rows = receiver.props?.get('recordset');
  if (rows === undefined || receiver.elem === undefined) {
    // nothing was read into this cursor: what it gives, no code here says
    return /^fetch(?:one|all|many|row|val)$/.test(method) && !hasData(receiver)
      ? eng.rawQuery(e)
      : undefined;
  }
  if (FETCH_ONE.test(method)) return rows;
  if (FETCH_ALL.test(method)) return compact({ ...receiver, lib: undefined });
  return undefined;
}

// -------------------------------------------------------------------- values

/** Methods of a text, a list and a dictionary. */
function pyValue(
  eng: Engine,
  receiver: Val,
  method: string,
  e: CallExpr,
  args: readonly Val[],
  frame: Frame,
): Val | undefined {
  const first = first0(args);
  const { pos } = e;
  const text = (): Val => compact({ ...eng.scalar(receiver, pos), names: receiver.names });
  const isList = receiver.props !== undefined || receiver.elem !== undefined;
  const put = (vals: readonly Val[], from: number): Val =>
    mergeAll(
      vals.map((v, i) => {
        const at = e.args[from + i]?.pos;
        return at ? withStep(v, { ...step('element', at, frame), isPut: true }) : v;
      }),
    );
  switch (method) {
    case 'get': {
      if (args.length === 0) return undefined;
      const other = args[1];
      const read =
        first.str !== undefined
          ? eng.readProp(receiver, first.str, pos, 'js')
          : eng.element(receiver);
      return other ? merge(read, other) : read;
    }
    case 'items':
      return {
        elem: {
          props: new Map([
            ['0', EMPTY],
            ['1', eng.element(receiver)],
          ]),
        },
      };
    case 'values':
      return args.length === 0 ? compact({ elem: eng.element(receiver) }) : undefined;
    case 'keys':
      return EMPTY;
    case 'first':
    case 'last':
    case 'one':
      return receiver.elem && !receiver.src?.length ? eng.element(receiver) : undefined;
    case 'pop':
    case 'popitem':
    case 'popleft': {
      if (first.str === undefined) return eng.element(receiver);
      const read = eng.readProp(receiver, first.str, pos, 'js');
      change(eng, e, eng.removeProp(receiver, first.str), frame);
      return args[1] ? merge(read, args[1]) : read;
    }
    case 'setdefault': {
      if (first.str === undefined) return undefined;
      const old = eng.readProp(receiver, first.str, pos, 'js');
      const value = merge(old, args[1] ?? EMPTY);
      change(eng, e, eng.setProp(receiver, first.str, value), frame);
      return value;
    }
    case 'update': {
      if (receiver.src?.some((s) => s.kind === 'record') === true && !receiver.props)
        return undefined;
      const named = namedArgs(eng, e, args, frame);
      const given =
        e.args[0] !== undefined && e.args[0].name === undefined
          ? eng.override(receiver, first)
          : receiver;
      change(eng, e, named.props?.size ? eng.override(given, named) : given, frame);
      return EMPTY;
    }
    case 'copy':
    case 'deepcopy':
    case 'dict':
    case 'model_dump':
    case 'to_dict':
    case 'as_dict':
    case '_asdict':
    case 'model_copy':
      return isList || receiver.src?.length ? receiver : undefined;
    case 'json':
    case 'model_dump_json':
      return isList && args.every((a) => !hasData(a))
        ? withStep(eng.scalar(receiver, pos, true), step('serialise', pos, frame))
        : undefined;
    case 'append':
    case 'appendleft':
    case 'add':
      if (method === 'add' && !isList && hasData(receiver)) return undefined;
      if (receiver.src?.length && !isList) return undefined;
      change(eng, e, compact({ ...receiver, elem: merge(receiver.elem, put(args, 0)) }), frame);
      return EMPTY;
    case 'insert':
      change(
        eng,
        e,
        compact({ ...receiver, elem: merge(receiver.elem, put(args.slice(1), 1)) }),
        frame,
      );
      return EMPTY;
    case 'extend':
      change(
        eng,
        e,
        compact({ ...receiver, elem: merge(receiver.elem, eng.element(first)) }),
        frame,
      );
      return EMPTY;
    case 'sort':
      for (const a of args) if (a.fns?.length) eng.callback(a, [eng.element(receiver)], pos, frame);
      return EMPTY;
    case 'remove':
    case 'clear':
    case 'reverse':
    case 'index':
    case 'count':
    case 'startswith':
    case 'endswith':
    case 'isdigit':
    case 'isalpha':
    case 'isalnum':
    case 'isnumeric':
    case 'isspace':
    case 'islower':
    case 'isupper':
    case 'find':
    case 'rfind':
    case 'close':
    case 'flush':
    case 'commit':
    case 'rollback':
    case 'raise_for_status':
      return EMPTY;
    case 'join':
      return eng.scalar(mergeAll([receiver, first]), pos);
    case 'format':
    case 'format_map':
      return eng.scalar(mergeAll([receiver, ...args]), pos);
    case 'strip':
    case 'lstrip':
    case 'rstrip':
    case 'lower':
    case 'upper':
    case 'title':
    case 'capitalize':
    case 'casefold':
    case 'encode':
    case 'decode':
    case 'zfill':
    case 'ljust':
    case 'rjust':
    case 'center':
    case 'expandtabs':
    case 'swapcase':
    case 'removeprefix':
    case 'removesuffix':
    case 'translate':
    case 'isoformat':
    case 'strftime':
    case 'hex':
      return isList || receiver.src?.some((s) => s.kind === 'record' || s.kind === 'formdata')
        ? undefined
        : text();
    case 'replace':
      if (args[1]?.mask === true) return eng.transform(receiver, 'mask', 'replace', pos);
      return merge(eng.scalar(receiver, pos), args[1] ? eng.scalar(args[1], pos) : EMPTY);
    case 'split':
    case 'rsplit':
    case 'splitlines':
    case 'partition':
    case 'rpartition': {
      const whole = eng.scalar(receiver, pos);
      // `email.split("@")`: the piece before the `@` is the person, the piece behind it only the domain
      if (first0(args).says === 'at' && whole.t?.length && !/lines$/.test(method)) {
        const pieces = piecesAt(whole);
        if (!/partition$/.test(method)) return pieces;
        const [person, domain] = [pieces.props?.get('0') ?? EMPTY, pieces.props?.get('1') ?? EMPTY];
        return {
          props: new Map([
            ['0', person],
            ['1', TEXT],
            ['2', domain],
          ]),
          says: PIECES,
        };
      }
      return whole.t?.length ? { elem: whole } : whole;
    }
    default:
      return undefined;
  }
}

const FILE_NAME =
  /^(?:f|fh|fp|file|plik|out|outfile|output|fout|handle|csvfile|csv_file|plik_csv|buffer|buf)$/;

/** A method call on anything that is no object of a class of the project and no package. */
export function pyMethod(
  eng: Engine,
  receiver: Val,
  method: string,
  e: CallExpr,
  args: readonly Val[],
  frame: Frame,
  h: PyHelpers,
  /** The object came out of a package: what nobody knows of it is not asked about again. */
  isQuiet = false,
): Val {
  const first = first0(args);
  const { pos } = e;
  if (receiver.fns?.length) {
    // a task of Celery or RQ runs the function, here or elsewhere
    if (/^(?:delay|s|si|apply|__call__|enqueue|send)$/.test(method))
      return run(eng, receiver, args, e.args, pos, frame);
    if (method === 'apply_async') {
      const given = arg(e, args, 'args', 0);
      const named = arg(e, args, 'kwargs', 1);
      const list = [...(given?.props?.values() ?? []), ...(named?.props?.values() ?? [])];
      return eng.callback(receiver, list, pos, frame);
    }
  }
  // `kolejka.enqueue(wyslij, klient.email)`, `tlo.add_task(…)`, `pula.submit(…)`: the function runs later
  if (
    /^(?:enqueue|enqueue_call|enqueue_in|enqueue_at|add_task|submit|apply_async|run_in_executor|call_soon|call_later|spawn|start_soon|add_job|map)$/.test(
      method,
    ) &&
    args.some((a) => a.fns?.length)
  ) {
    runGiven(eng, e, args, frame);
    return EMPTY;
  }
  if (
    receiver.cls?.length &&
    /^(?:model_validate|parse_obj|parse_raw|from_orm|model_validate_json|from_dict|construct|model_construct)$/.test(
      method,
    )
  )
    return first;
  const session = sessionCall(eng, method, e, args, frame);
  if (session) return session;
  const rows = fetched(eng, receiver, method, e);
  if (rows) return rows;

  // a method that the class of the model has itself
  const owners = classOf(eng, receiver);
  for (const id of owners) {
    const own = eng.methods({ inst: [id] }, method);
    if (own.length > 0)
      return mergeAll(own.map((m) => eng.invoke(m, args, e.args, receiver, pos, frame)));
  }
  if (receiver.src?.length) {
    const web = receiver.src.some((s) => s.entity === 'request');
    if (web) {
      if (/^(?:get_json|json|form|post|body|read|text|dict|to_dict|copy|multi_items)$/.test(method))
        return { src: receiver.src.map((s) => ({ ...s, kind: 'formdata', pos })) };
      if (/^(?:getlist|getall|getone|get)$/.test(method) && first.str !== undefined) {
        const name = first.str;
        return mergeAll(
          receiver.src.map((s) => eng.readSrc({ ...s, kind: 'formdata' }, name, pos)),
        );
      }
    }
    const isRecord = receiver.src.some((s) => s.kind === 'record');
    if (isRecord && /^a?(?:save|delete|refresh_from_db|full_clean|clean|refresh)$/.test(method)) {
      if (/save$/.test(method) && receiver.props?.size) {
        const [s] = receiver.src;
        if (s) stored(eng, s.origin, s.entity, { props: receiver.props }, e, frame);
      }
      return EMPTY;
    }
    if (method === 'get' && first.str !== undefined)
      return eng.readProp(receiver, first.str, pos, 'js');
    const known = pyValue(eng, receiver, method, e, args, frame);
    if (known) return known;
    const read = h.sourceMethod(eng, receiver, method, e, args, frame);
    if (read) return read;
  } else {
    const known = pyValue(eng, receiver, method, e, args, frame);
    if (known) return known;
  }
  const written = writtenOf(e) ?? '';
  if (/^write(?:lines)?$/.test(method)) {
    if (/stdout|stderr/.test(written)) return eng.log('print', e.args, args, pos, frame);
    if (FILE_NAME.test(written)) return h.fileWrite(eng, 'open', payload(e.args, args), pos, frame);
    if (/^(?:response|resp|res)$/.test(written)) {
      eng.escape(mergeAll(args), pos);
      return EMPTY;
    }
  }
  if (/^write_(?:text|bytes)$/.test(method))
    return h.fileWrite(eng, 'pathlib', payload(e.args, args), pos, frame);
  // `sciezka.open("w")` of a path that came in as an argument
  if (method === 'open' && !hasData(receiver)) {
    const mode = arg(e, args, 'mode', 0);
    if (mode?.str !== undefined && /[wax+]/.test(mode.str))
      return { lib: [{ pkg: 'py:pathlib', path: ['Path', '()', 'open', '()', '@w'] }] };
    return EMPTY;
  }
  // `zamowienie.status = …; zamowienie.save()` on an object that came in as an argument: a row is written
  if (
    /^a?save$/.test(method) &&
    receiver.props?.size &&
    !receiver.src?.length &&
    e.args.every((a) => a.name !== undefined)
  ) {
    stored(eng, 'orm', written, { props: receiver.props }, e, frame);
    return EMPTY;
  }
  if (/^writerows?$/.test(method))
    return h.fileWrite(eng, 'csv', payload(e.args, args), pos, frame);
  if (method === 'writeheader') return EMPTY;
  if ((method === 'exception' || method === 'log') && LOGGER_NAME.test(written))
    return eng.log(written, e.args, args, pos, frame);
  if (/^(?:sendmail|send_message)$/.test(method) && /smtp|server|mail|poczt/i.test(written)) {
    const data =
      method === 'sendmail'
        ? some(e, args, [argIndex(e, 'msg', 2)])
        : [{ v: withoutRecipients(withoutLib(first)), pos: e.args[0]?.pos ?? pos }];
    return mail(eng, 'smtplib', data, e, frame);
  }
  if (
    /^(?:execute|executemany|executescript|cursor|connect|begin|close|commit|rollback|flush|refresh|expunge|is_valid|raise_for_status)$/.test(
      method,
    )
  )
    return EMPTY;
  if (isQuiet) {
    const all = mergeAll([receiver, ...args]);
    return hasData(all) ? eng.scalar(all, pos) : EMPTY;
  }
  return eng.unknownCall(method, pos, receiver, args, frame);
}

/** The top name of the package, for a question about it: `py:google.cloud.storage` is `google`. */
export const pyPackage = (pkg: string): string => pkg.slice(PY.length).split('.')[0] ?? pkg;

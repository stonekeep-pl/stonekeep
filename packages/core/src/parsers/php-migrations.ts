/**
 * Migrations written in PHP: Laravel (`Schema::create`, `Schema::table`, the methods of a Blueprint,
 * `DB::statement`) and Doctrine (`$this->addSql`).
 *
 * A migration says what a database is told to do, so each file is written down again as the SQL it
 * stands for, statement by statement and on the same lines, and `parseSql` replays it together with
 * the `.sql` files of the project. That gives one history for both: the order of the files, renames,
 * removed columns, a dump of the schema beside the migrations (see `history.ts`).
 *
 * The PHP is read with the parser of `flows`, never run. Only `up()` counts. What a file does not fix
 * in its own text is passed to `skipped` with its line and left out: a name made at run time, a macro
 * or a method of a trait, a table handed to other code, a removal under a condition. Nothing is
 * guessed in silence.
 */
import type {
  PhpArg,
  PhpClass,
  PhpClassMember,
  PhpClosure,
  PhpExpr,
  PhpStmt,
  Span,
} from '../flows/paths/php/ast.js';
import { PhpSyntaxError } from '../flows/paths/php/ast.js';
import { parsePhp } from '../flows/paths/php/parser.js';
import { LineIndex, maskSql } from '../text.js';
import { TimeUp, tick } from '../time-limit.js';
import type { NotChecked } from '../types.js';
import {
  classesOf,
  namesOfClass,
  resolve,
  textOf,
  variablesOf,
  walk,
  type Env,
  type Piece,
} from './php-read.js';
import type { SourceFile } from './sql.js';

const MARKS =
  /\bSchema\s*::\s*\w+\s*\(|\baddSql\s*\(|\bDB\s*::\s*(?:statement|unprepared)\s*\(|->\s*createTable\s*\(/;
/** Where migrations lie by custom: there a file without a class is a migration too. */
const MIGRATION_PATH = /(?:^|\/)migrations?\/[^/]+\.php$/i;

export function isPhpMigrationPath(path: string): boolean {
  return MIGRATION_PATH.test(path);
}
/**
 * Could the file change a schema? Decided before it is parsed: by its text, or by `up()` in a folder of
 * migrations, where a migration may do all its work through a trait.
 */
export function looksLikePhpMigration(content: string, path: string): boolean {
  return MARKS.test(content) || (isPhpMigrationPath(path) && /\bfunction\s+up\s*\(/i.test(content));
}

interface Column {
  name: string;
  type: string;
  primary?: true;
}

type Maker = (name: string, args: Args) => Column[];

/** Arguments of a call, by place or by name: `decimal('kwota', places: 2)`. */
class Args {
  constructor(
    private readonly args: readonly PhpArg[],
    private readonly env: Env,
  ) {}
  expr(index: number, name?: string): PhpExpr | undefined {
    const named = name === undefined ? undefined : this.args.find((a) => a.name === name);
    if (named) return named.value;
    const arg = this.args[index];
    return arg && arg.name === undefined && !arg.spread ? arg.value : undefined;
  }
  text(index: number, name?: string): string | undefined {
    return textOf(this.expr(index, name), this.env);
  }
  /** A whole number written in the file, e.g. a length. */
  number(index: number, name?: string): string | undefined {
    const text = this.text(index, name)?.trim();
    return text !== undefined && /^\d{1,9}$/.test(text) ? text : undefined;
  }
  /** `'a'`, `['a', 'b']` or `'a', 'b'`: every name, or nothing when one of them is not fixed. */
  names(): string[] | undefined {
    const out: string[] = [];
    for (const arg of this.args) {
      if (arg.spread || arg.name !== undefined) return undefined;
      const items = arg.value.kind === 'array' ? arg.value.items : undefined;
      if (items) {
        for (const item of items) {
          const text = item.spread || item.key ? undefined : textOf(item.value, this.env);
          if (text === undefined) return undefined;
          out.push(text);
        }
      } else {
        const text = textOf(arg.value, this.env);
        if (text === undefined) return undefined;
        out.push(text);
      }
    }
    return out;
  }
  get length(): number {
    return this.args.length;
  }
}

const sized =
  (type: string, standard?: string): Maker =>
  (name, args) => {
    const size = args.number(1, 'length') ?? standard;
    return [{ name, type: size === undefined ? type : `${type}(${size})` }];
  };
const plain =
  (type: string, primary = false): Maker =>
  (name) => [{ name, type, ...(primary ? { primary: true as const } : {}) }];
const decimal =
  (type: string): Maker =>
  (name, args) => [
    {
      name,
      type: `${type}(${args.number(1, 'total') ?? '8'},${args.number(2, 'places') ?? '2'})`,
    },
  ];
const morphs =
  (idType: string): Maker =>
  (name) => [
    { name: `${name}_type`, type: 'varchar(255)' },
    { name: `${name}_id`, type: idType },
  ];

/** Methods of a Blueprint that add one column named by their first argument. */
const COLUMNS: Readonly<Record<string, Maker>> = {
  string: sized('varchar', '255'),
  char: sized('char', '255'),
  tinyText: plain('tinytext'),
  text: plain('text'),
  mediumText: plain('mediumtext'),
  longText: plain('longtext'),
  integer: plain('int'),
  tinyInteger: plain('tinyint'),
  smallInteger: plain('smallint'),
  mediumInteger: plain('mediumint'),
  bigInteger: plain('bigint'),
  unsignedInteger: plain('int unsigned'),
  unsignedTinyInteger: plain('tinyint unsigned'),
  unsignedSmallInteger: plain('smallint unsigned'),
  unsignedMediumInteger: plain('mediumint unsigned'),
  unsignedBigInteger: plain('bigint unsigned'),
  increments: plain('int unsigned', true),
  integerIncrements: plain('int unsigned', true),
  tinyIncrements: plain('tinyint unsigned', true),
  smallIncrements: plain('smallint unsigned', true),
  mediumIncrements: plain('mediumint unsigned', true),
  bigIncrements: plain('bigint unsigned', true),
  foreignId: plain('bigint unsigned'),
  foreignUuid: plain('uuid'),
  foreignUlid: plain('char(26)'),
  float: plain('float'),
  double: plain('double'),
  decimal: decimal('decimal'),
  unsignedDecimal: decimal('decimal'),
  unsignedFloat: plain('float'),
  unsignedDouble: plain('double'),
  boolean: plain('boolean'),
  enum: plain('enum'),
  set: plain('set'),
  json: plain('json'),
  jsonb: plain('jsonb'),
  date: plain('date'),
  dateTime: plain('datetime'),
  dateTimeTz: plain('datetime'),
  time: plain('time'),
  timeTz: plain('time'),
  timestamp: plain('timestamp'),
  timestampTz: plain('timestamp'),
  year: plain('year'),
  binary: plain('blob'),
  uuid: plain('uuid'),
  ulid: plain('char(26)'),
  ipAddress: plain('varchar(45)'),
  macAddress: plain('varchar(17)'),
  geometry: plain('geometry'),
  geography: plain('geography'),
  point: plain('geometry'),
  lineString: plain('geometry'),
  polygon: plain('geometry'),
  geometryCollection: plain('geometry'),
  multiPoint: plain('geometry'),
  multiLineString: plain('geometry'),
  multiPolygon: plain('geometry'),
  multiPolygonZ: plain('geometry'),
  vector: plain('vector'),
  computed: plain('text'),
  morphs: morphs('bigint unsigned'),
  nullableMorphs: morphs('bigint unsigned'),
  numericMorphs: morphs('bigint unsigned'),
  nullableNumericMorphs: morphs('bigint unsigned'),
  uuidMorphs: morphs('uuid'),
  nullableUuidMorphs: morphs('uuid'),
  ulidMorphs: morphs('char(26)'),
  nullableUlidMorphs: morphs('char(26)'),
};

const stamps = (type: string): Column[] => [
  { name: 'created_at', type },
  { name: 'updated_at', type },
];
/** Methods that add columns with names of their own. The first argument, where there is one, replaces the name. */
const FIXED: Readonly<Record<string, (name: string | undefined) => Column[]>> = {
  id: (name) => [{ name: name ?? 'id', type: 'bigint unsigned', primary: true }],
  rememberToken: () => [{ name: 'remember_token', type: 'varchar(100)' }],
  timestamps: () => stamps('timestamp'),
  nullableTimestamps: () => stamps('timestamp'),
  timestampsTz: () => stamps('timestamp'),
  datetimes: () => stamps('datetime'),
  softDeletes: (name) => [{ name: name ?? 'deleted_at', type: 'timestamp' }],
  softDeletesTz: (name) => [{ name: name ?? 'deleted_at', type: 'timestamp' }],
  softDeletesDatetime: (name) => [{ name: name ?? 'deleted_at', type: 'datetime' }],
};
/** What the methods above add, for the methods that take it away again. */
const DROPS: Readonly<Record<string, (name: string | undefined) => string[]>> = {
  dropTimestamps: () => ['created_at', 'updated_at'],
  dropTimestampsTz: () => ['created_at', 'updated_at'],
  dropSoftDeletes: (name) => [name ?? 'deleted_at'],
  dropSoftDeletesTz: (name) => [name ?? 'deleted_at'],
  dropRememberToken: () => ['remember_token'],
};
/** Methods of a Blueprint that change no column. */
const NO_COLUMN = new Set(
  (
    'index unique fullText spatialIndex rawIndex dropForeign dropIndex dropUnique dropPrimary dropFullText ' +
    'dropSpatialIndex renameIndex engine charset collation temporary comment innoDb withoutRowId strict ' +
    'getTable getColumns getCommands getAddedColumns getChangedColumns creating toSql build'
  ).split(' '),
);
/** Calls on the facade that change nothing, or only ask. */
const SCHEMA_QUIET = new Set(
  (
    'hasTable hasColumn hasColumns hasIndex hasView hasType getColumnListing getColumnType getColumns ' +
    'getIndexes getIndexListing getForeignKeys getTables getTableListing getViews getTypes getSchemas ' +
    'getCurrentSchemaName getConnection setConnection disableForeignKeyConstraints ' +
    'enableForeignKeyConstraints defaultStringLength defaultMorphKeyType morphUsingUuids ' +
    'morphUsingUlids createDatabase dropDatabaseIfExists blueprintResolver useNativeSchemaOperationsIfPossible'
  ).split(' '),
);
const SCHEMA_ASKS = new Set(['hasTable', 'hasColumn', 'hasColumns', 'hasIndex', 'hasView']);
const SCHEMA_CHANGES = new Set([
  'create',
  'table',
  'drop',
  'dropIfExists',
  'rename',
  'dropColumns',
  'dropAllTables',
  'whenTableHasColumn',
  'whenTableDoesntHaveColumn',
]);
/** Methods of the base classes of a migration: they hold no change of their own. */
const BASE_METHODS = new Set(
  (
    'abortIf skipIf warnIf write throwIrreversibleMigrationException getConnection shouldRun ' +
    'getDescription isTransactional'
  ).split(' '),
);
const RAW_CALLS = new Set(['statement', 'unprepared']);
const DOCTRINE_RAW = new Set(['executeStatement', 'executeUpdate', 'executeQuery', 'exec']);
const DOCTRINE_SCHEMA = new Set(['createTable', 'dropTable', 'renameTable', 'getTable']);
const TABLE_DDL = /\b(?:create|alter|drop|rename)\s+(?:\w+\s+){0,3}?table\b/i;
const REMOVES = /\b(?:drop|rename|change|modify|truncate)\b/i;
const MAX_INLINE = 8;

/** `kategoria` -> `kategorias`, `category` -> `categories`: the table Laravel takes for `constrained()`. */
const IRREGULAR: Readonly<Record<string, string>> = {
  person: 'people',
  child: 'children',
  man: 'men',
  woman: 'women',
  foot: 'feet',
  tooth: 'teeth',
  mouse: 'mice',
  goose: 'geese',
};
const UNCOUNTABLE = new Set(
  'data information equipment staff news media series species sheep fish money rice audio feedback'.split(
    ' ',
  ),
);
function plural(word: string): string {
  const cut = word.lastIndexOf('_') + 1;
  const [head, last] = [word.slice(0, cut), word.slice(cut)];
  const lower = last.toLowerCase();
  if (UNCOUNTABLE.has(lower)) return word;
  const irregular = IRREGULAR[lower];
  if (irregular !== undefined) return head + irregular;
  if (/(?:[sxz]|ch|sh)$/.test(lower)) return `${word}es`;
  if (/[^aeiou]y$/.test(lower)) return `${word.slice(0, -1)}ies`;
  return `${word}s`;
}
/** `App\Models\DanePacjenta` -> `dane_pacjenta` */
const snake = (name: string): string =>
  (name.split('\\').pop() ?? name).replace(/(?<=[a-z0-9])(?=[A-Z])/g, '_').toLowerCase();

// eslint-disable-next-line no-control-regex
const UNSAFE = /[\u0000-\u001f\u007f\\]/;
/** A name as SQL takes it, or nothing for a name that no database would take either. */
function ident(name: string | undefined): string | undefined {
  if (name === undefined || name.length === 0 || UNSAFE.test(name)) return undefined;
  return `"${name.replace(/"/g, '""')}"`;
}
/** `prefix.table` names a table in a schema; each part is quoted on its own. */
function tableIdent(name: string | undefined): string | undefined {
  if (name === undefined) return undefined;
  const all = name.split('.').map(ident);
  return all.length <= 3 && all.every((p) => p !== undefined) ? all.join('.') : undefined;
}
/** A comment says what a column is for; a page of text is no comment, and SQL would choke on it. */
const MAX_COMMENT = 500;
const commentText = (text: string): string =>
  text
    .slice(0, MAX_COMMENT)
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f'\\]/g, ' ')
    .trim();

/** Raw SQL without its comments, so that nothing written behind it on the line is swallowed. */
function withoutComments(sql: string): { text: string; closed: boolean } {
  let closed = true;
  const masked = maskSql(sql, { unclosed: () => (closed = false) });
  let out = '';
  let literal = false;
  let name: string | undefined;
  for (let i = 0; i < sql.length; i++) {
    const [raw, seen] = [sql.charAt(i), masked.charAt(i)];
    if (seen === '\n') name = undefined;
    else if (!literal && (seen === '"' || seen === '`'))
      name = name === undefined ? seen : name === seen ? undefined : name;
    else if (name === undefined && seen === "'") literal = !literal;
    // what the mask hid between two quotes is the text of a literal, anything else was a comment
    out += raw === seen || literal || raw === '\n' ? raw : ' ';
  }
  return { text: out, closed };
}

interface Call {
  name: string | null;
  args: readonly PhpArg[];
  line: number;
  node: Span;
}

/** `$a->b()->c()` as its first value and the calls made on it, in order. */
function chainOf(expr: PhpExpr): { root: PhpExpr; calls: Call[] } {
  const calls: Call[] = [];
  let at = expr;
  for (;;) {
    if (at.kind === 'method_call') {
      calls.push({ name: at.name, args: at.args, line: at.nameSpan.line, node: at });
      at = at.object;
    } else if (at.kind === 'static_call') {
      calls.push({ name: at.name, args: at.args, line: at.line, node: at });
      return { root: at.class, calls: calls.reverse() };
    } else return { root: at, calls: calls.reverse() };
  }
}
const isFacade = (root: PhpExpr, name: string): boolean =>
  root.kind === 'name' && (root.name.split('\\').pop() ?? '').toLowerCase() === name;

/** A table that a closure fills or changes. */
interface Blueprint {
  variable: string;
  /** Quoted name; missing when the file does not fix it, and then nothing inside is written down. */
  table: string | undefined;
  shown: string;
  mode: 'create' | 'table';
  /** Every statement goes to this line: the code lies elsewhere, the table is built here. */
  at?: number;
}

interface Context {
  env: Env;
  cls: PhpClass | undefined;
  /** A migration: its raw SQL is the schema. Elsewhere SQL in code is somebody's query. */
  migration: boolean;
  /** Under a condition, or in a method nobody is known to call: additions count, removals do not. */
  unsure: boolean;
  blueprint?: Blueprint;
  /** Methods being read, so that one that calls itself ends. */
  inside: readonly PhpClassMember[];
  /** The variable that holds the Schema object of Doctrine in `up(Schema $schema)`. */
  doctrineSchema?: string | undefined;
}

class Reader {
  private readonly lines: LineIndex;
  /** Statements in the order they run. A new part starts where the order of the lines goes back. */
  private readonly partsOut: Map<number, string>[] = [new Map<number, string>()];
  private lastLine = 0;
  /** Calls that were read or named. */
  private readonly done = new WeakSet<Span>();

  constructor(
    private readonly file: SourceFile,
    private readonly skipped: (what: NotChecked) => void,
  ) {
    this.lines = new LineIndex(file.content);
  }

  private say(line: number, kind: NotChecked['kind'], what: string, name?: string): void {
    this.skipped({
      file: this.file.path,
      line,
      kind,
      ...(name !== undefined ? { name } : {}),
      what,
    });
  }

  private emit(line: number, text: string, within = false): void {
    // inside CREATE TABLE ( ... ) the list must stay in one part
    const at = within ? Math.max(line, this.lastLine) : line;
    if (at < this.lastLine) this.partsOut.push(new Map());
    const part = this.partsOut[this.partsOut.length - 1] ?? new Map<number, string>();
    part.set(at, `${part.get(at) ?? ''}${text} `);
    this.lastLine = at;
  }

  result(): SourceFile[] {
    return this.partsOut
      .filter((part) => part.size > 0)
      .map((part) => {
        const last = Math.max(...part.keys());
        const lines: string[] = [];
        for (let i = 1; i <= last; i++) lines.push(part.get(i) ?? '');
        return { path: this.file.path, content: `${lines.join('\n')}\n` };
      });
  }

  read(): void {
    const tree = parsePhp(this.file.content);
    const classes = classesOf(tree);
    const byPath = isPhpMigrationPath(this.file.path);
    const base = { src: this.file.content, lines: this.lines };
    const downs: Span[] = [];
    const ups: Span[] = [];
    let hasUp = false;
    for (const cls of classes) {
      const methods = cls.members.filter((m) => m.member === 'method' && Array.isArray(m.body));
      for (const m of methods) if (m.name.toLowerCase() === 'down') downs.push(m);
      const up = methods.find((m) => m.name.toLowerCase() === 'up');
      const migration =
        up !== undefined || byPath || cls.extends.some((name) => /Migration$/.test(name));
      hasUp ||= up !== undefined;
      if (up) ups.push(up);
      const names = { ...base, ...namesOfClass(cls) };
      for (const method of up ? [up] : methods.filter((m) => m.name.toLowerCase() !== 'down')) {
        const schema = method.params?.find((p) => /(?:^|\\)Schema$/.test(p.type ?? ''))?.name;
        this.statements(method.body ?? [], {
          env: variablesOf(method.body, names),
          cls,
          migration,
          // a method that is not `up` may be the one that takes the tables away again
          unsure: up === undefined,
          inside: [method],
          doctrineSchema: schema,
        });
      }
    }
    // a file without a class: the statements themselves, and plain functions
    const names = { ...base, consts: new Map<string, PhpExpr>(), props: new Map(), className: '' };
    const loose: PhpStmt[] = [];
    const functions: PhpStmt[][] = [];
    const collect = (body: readonly PhpStmt[]): void => {
      for (const s of body) {
        if (s.kind === 'namespace') collect(s.body);
        else if (s.kind === 'function') functions.push(s.body);
        else if (s.kind !== 'class') loose.push(s);
      }
    };
    collect(tree.body);
    this.statements(loose, {
      env: variablesOf(loose, names),
      cls: undefined,
      migration: byPath && !hasUp,
      unsure: !(byPath && !hasUp),
      inside: [],
    });
    for (const body of functions)
      this.statements(body, {
        env: variablesOf(body, names),
        cls: undefined,
        migration: false,
        unsure: true,
        inside: [],
      });

    // what changes a schema and was reached by nothing above
    const migrationFile = hasUp || byPath;
    /** Calls that are a part of a chain already looked at. */
    const inner = new WeakSet<Span>();
    walk(tree, (node) => {
      if (downs.includes(node)) return false;
      if ((node.kind !== 'static_call' && node.kind !== 'method_call') || inner.has(node)) return;
      const { root, calls } = chainOf(node as PhpExpr);
      for (const c of calls) inner.add(c.node);
      const open = calls.filter((c) => c.name !== null && !this.done.has(c.node));
      const change = isFacade(root, 'schema') && open.find((c) => SCHEMA_CHANGES.has(c.name ?? ''));
      const runs =
        migrationFile &&
        open.find(
          (c) =>
            (isFacade(root, 'db') && RAW_CALLS.has(c.name ?? '')) ||
            (root.kind === 'variable' && root.name === 'this' && c.name === 'addSql'),
        );
      if (change)
        this.say(
          calls[0]?.line ?? change.line,
          'statement',
          'a change of the schema inside code that Stonekeep does not follow; it was not read',
        );
      else if (runs)
        this.say(
          runs.line,
          'later',
          'SQL that is run inside code that Stonekeep does not follow; what it changes in the schema was not read',
        );
      if (change || runs) for (const c of calls) this.done.add(c.node);
    });
    if (!migrationFile) return;
    const within = (line: number, span: Span): boolean =>
      line >= span.line && line <= this.lines.lineAt(span.end);
    for (const s of tree.skipped)
      if (hasUp ? ups.some((u) => within(s.line, u)) : !downs.some((d) => within(s.line, d)))
        this.say(
          s.line,
          'statement',
          'PHP that was not understood; a change of the schema in it was not read',
        );
  }

  private statements(body: readonly PhpStmt[], ctx: Context): void {
    for (const s of body) {
      tick();
      switch (s.kind) {
        case 'expr':
          this.expression(s.expr, ctx);
          break;
        case 'return':
          if (s.expr) this.expression(s.expr, ctx);
          break;
        case 'block':
          this.statements(s.body, ctx);
          break;
        case 'if': {
          const inner = this.asksSchema(s.test) ? ctx : { ...ctx, unsure: true };
          this.statements(s.then, inner);
          if (s.else) this.statements(s.else, inner);
          break;
        }
        case 'try':
          this.statements(s.body, ctx);
          for (const c of s.catches) this.statements(c.body, { ...ctx, unsure: true });
          if (s.finally) this.statements(s.finally, ctx);
          break;
        case 'foreach':
        case 'for':
        case 'while':
        case 'do_while':
          this.statements(s.body, ctx);
          break;
        case 'switch':
          for (const c of s.cases) this.statements(c.body, { ...ctx, unsure: true });
          break;
        default:
      }
    }
  }

  /** `if (Schema::hasTable('x'))`, `if (! Schema::hasColumn(...))`: a question to the same schema. */
  private asksSchema(test: PhpExpr): boolean {
    if (test.kind === 'unary' && test.op === '!') return this.asksSchema(test.expr);
    if (test.kind === 'binary' && /^(?:&&|\|\||and|or)$/.test(test.op))
      return this.asksSchema(test.left) && this.asksSchema(test.right);
    if (test.kind !== 'static_call' && test.kind !== 'method_call') return false;
    const { root, calls } = chainOf(test);
    const last = calls.at(-1);
    return isFacade(root, 'schema') && last?.name != null && SCHEMA_ASKS.has(last.name);
  }

  private expression(expr: PhpExpr, ctx: Context): void {
    if (expr.kind === 'assign') {
      this.expression(expr.value, ctx);
      return;
    }
    if (expr.kind !== 'static_call' && expr.kind !== 'method_call') {
      this.handedOver(expr, ctx);
      return;
    }
    const { root, calls } = chainOf(expr);
    const first = calls[0];
    if (!first) return;
    const bp = ctx.blueprint;
    if (bp && root.kind === 'variable' && root.name === bp.variable) {
      for (const c of calls) this.done.add(c.node);
      this.blueprintCall(calls, bp, ctx);
      return;
    }
    if (bp) {
      // inside a table only the table itself is written down
      if (root.kind === 'variable' && root.name === 'this' && calls.length === 1)
        if (this.inline(first, ctx)) return;
      this.handedOver(expr, ctx);
      return;
    }
    if (isFacade(root, 'schema')) {
      for (const c of calls) this.done.add(c.node);
      this.schemaCall(calls, ctx);
      return;
    }
    if (isFacade(root, 'db')) {
      const call = calls.find((c) => c.name !== 'connection');
      if (call?.name != null && RAW_CALLS.has(call.name)) this.raw(call, ctx);
      else if (call?.name === 'transaction') this.closureBody(call.args[0]?.value, ctx);
      return;
    }
    if (root.kind === 'variable' && root.name === 'this') {
      if (first.name === 'addSql' && calls.length === 1) {
        this.raw(first, ctx);
        return;
      }
      if (calls.length !== 1 || first.name === null || this.inline(first, ctx)) return;
      if (ctx.migration) this.unknownMethod(first, ctx);
      return;
    }
    // `$this->connection->executeStatement(...)` in a migration of Doctrine
    if (
      ctx.migration &&
      root.kind === 'property' &&
      root.object.kind === 'variable' &&
      root.object.name === 'this' &&
      root.name === 'connection' &&
      first.name !== null &&
      DOCTRINE_RAW.has(first.name)
    ) {
      this.raw(first, ctx);
      return;
    }
    if (
      ctx.doctrineSchema !== undefined &&
      root.kind === 'variable' &&
      root.name === ctx.doctrineSchema &&
      first.name !== null &&
      DOCTRINE_SCHEMA.has(first.name)
    )
      this.say(
        first.line,
        'statement',
        `a change made with the Schema object of Doctrine (${first.name}), which Stonekeep does not read`,
      );
  }

  /** A table given to code that is not read: what that code adds is unknown. */
  private handedOver(expr: PhpExpr, ctx: Context): void {
    const bp = ctx.blueprint;
    if (!bp) return;
    const seen = { given: false };
    walk(expr, (node) => {
      if (node.kind === 'variable' && (node as unknown as { name: string }).name === bp.variable)
        seen.given = true;
    });
    if (seen.given && bp.table !== undefined)
      this.say(
        bp.at ?? expr.line,
        'column',
        `table "${bp.shown}" is handed to code that Stonekeep does not follow; the columns added there were not read`,
        bp.shown,
      );
  }

  /** `$this->helper(...)`: a method of the same class is read where it is called. */
  private inline(call: Call, ctx: Context): boolean {
    const method = ctx.cls?.members.find(
      (m) => m.member === 'method' && m.name === call.name && Array.isArray(m.body),
    );
    if (!method || !ctx.cls) return false;
    if (ctx.inside.includes(method) || ctx.inside.length >= MAX_INLINE) return true;
    const env = variablesOf(method.body, { ...ctx.env });
    let blueprint: Blueprint | undefined;
    for (const [i, param] of (method.params ?? []).entries()) {
      const arg = call.args[i]?.value;
      if (!arg) continue;
      const bp = ctx.blueprint;
      if (bp && arg.kind === 'variable' && arg.name === bp.variable)
        blueprint = { ...bp, variable: param.name, at: bp.at ?? call.line };
      else env.vars.set(param.name, resolve(arg, ctx.env) ?? null);
    }
    if (ctx.blueprint && !blueprint) return true;
    this.statements(method.body ?? [], {
      ...ctx,
      env,
      inside: [...ctx.inside, method],
      ...(blueprint ? { blueprint } : {}),
    });
    return true;
  }

  /** A method that the class does not have: it comes from a trait or a parent that is not read here. */
  private unknownMethod(call: Call, ctx: Context): void {
    const cls = ctx.cls;
    if (!cls || call.name === null || BASE_METHODS.has(call.name)) return;
    const traits = cls.members.some((m) => m.member === 'use_trait');
    const plainBase = cls.extends.every((name) =>
      /^(?:Migration|AbstractMigration)$/.test(name.split('\\').pop() ?? ''),
    );
    if (!traits && plainBase) return;
    this.say(
      call.line,
      'statement',
      `a call of "${call.name}", which a trait or a parent class defines; what it changes in the schema was not read`,
      call.name,
    );
  }

  private closureBody(value: PhpExpr | undefined, ctx: Context): void {
    if (value?.kind === 'closure') this.statements(value.body, ctx);
  }

  private schemaCall(calls: readonly Call[], ctx: Context): void {
    const call = calls.find((c) => c.name !== 'connection' && c.name !== 'setConnection');
    if (!call) return;
    const name = call.name;
    const args = new Args(call.args, ctx.env);
    const runtime = (what: string): void => this.say(call.line, 'statement', what);
    if (name === 'getConnection') {
      const next = calls[calls.indexOf(call) + 1];
      if (next?.name != null && RAW_CALLS.has(next.name)) this.raw(next, ctx);
      return;
    }
    if (name === null) {
      runtime('a call on Schema whose name is made at run time; it was not read');
      return;
    }
    if (name === 'withoutForeignKeyConstraints') {
      this.closureBody(call.args[0]?.value, ctx);
      return;
    }
    if (SCHEMA_QUIET.has(name)) return;
    if (!SCHEMA_CHANGES.has(name)) {
      runtime(`a call of Schema::${name}, which Stonekeep does not know; it was not read`);
      return;
    }
    if (name === 'dropAllTables') {
      runtime('Schema::dropAllTables: the tables were kept');
      return;
    }
    const shown = args.text(0);
    const table = tableIdent(shown);
    if (table === undefined || shown === undefined) {
      runtime(
        name === 'create'
          ? 'a table whose name is made at run time; its columns were not read'
          : 'a change of a table whose name is made at run time; it was not read',
      );
      // the columns inside belong to a table nobody can name
      const closure = call.args.map((a) => a.value).find((v) => v.kind === 'closure');
      if (closure) this.markDone(closure);
      return;
    }
    const removal = (what: string): boolean => {
      if (!ctx.unsure) return false;
      this.say(
        call.line,
        'change',
        `${what} of table "${shown}" under a condition or in a method that may not run; the fields were kept`,
        shown,
      );
      return true;
    };
    switch (name) {
      case 'create':
      case 'table':
      case 'whenTableHasColumn':
      case 'whenTableDoesntHaveColumn': {
        const closure = call.args.map((a) => a.value).find((v) => v.kind === 'closure');
        const mode = name === 'create' ? 'create' : 'table';
        const inner = name === 'create' || name === 'table' ? ctx : { ...ctx, unsure: true };
        if (!closure) {
          this.say(
            call.line,
            'statement',
            `table "${shown}" is ${mode === 'create' ? 'defined' : 'changed'} by code that Stonekeep does not follow; its columns were not read`,
            shown,
          );
          return;
        }
        this.fill(closure, { variable: closure.params[0]?.name ?? '', table, shown, mode }, inner);
        return;
      }
      case 'drop':
      case 'dropIfExists':
        if (!removal('the removal'))
          this.emit(call.line, `DROP TABLE ${name === 'drop' ? '' : 'IF EXISTS '}${table};`);
        return;
      case 'rename': {
        const to = tableIdent(args.text(1));
        if (to === undefined)
          runtime('a new name of a table that is made at run time; it was not read');
        else if (!removal('the renaming'))
          this.emit(call.line, `ALTER TABLE ${table} RENAME TO ${to};`);
        return;
      }
      case 'dropColumns': {
        const columns = new Args(call.args.slice(1), ctx.env).names()?.map(ident);
        if (!columns || columns.some((c) => c === undefined))
          this.say(
            call.line,
            'change',
            `columns of table "${shown}" are removed by names made at run time; the fields were kept`,
            shown,
          );
        else if (!removal('the removal of columns'))
          for (const c of columns) this.emit(call.line, `ALTER TABLE ${table} DROP COLUMN ${c};`);
        return;
      }
      default:
    }
  }

  private markDone(node: unknown): void {
    walk(node, (inner) => {
      if (inner.kind === 'static_call' || inner.kind === 'method_call') this.done.add(inner);
    });
  }

  /** The closure of `Schema::create` or `Schema::table`. */
  private fill(closure: PhpClosure, bp: Blueprint, ctx: Context): void {
    const first = closure.line;
    const create = bp.mode === 'create' && bp.table !== undefined;
    if (create) this.emit(first, `CREATE TABLE ${bp.table} (`);
    const env = { ...ctx.env, vars: new Map(ctx.env.vars) };
    // the parameters of the closure are set by the caller
    for (const p of closure.params) env.vars.set(p.name, null);
    this.statements(closure.body, { ...ctx, env, blueprint: bp });
    if (create) this.emit(this.lines.lineAt(Math.max(closure.start, closure.end - 1)), ');', true);
  }

  private blueprintCall(calls: readonly Call[], bp: Blueprint, ctx: Context): void {
    const first = calls[0];
    if (!first || bp.table === undefined) return;
    const table = bp.table;
    const line = bp.at ?? first.line;
    const create = bp.mode === 'create';
    const args = new Args(first.args, ctx.env);
    const notRead = (what: string, kind: NotChecked['kind'] = 'column'): void =>
      this.say(line, kind, what, bp.shown);
    const name = first.name;
    if (name === null) {
      notRead(
        `a call on table "${bp.shown}" whose name is made at run time; its columns were not read`,
      );
      return;
    }
    const item = (sql: string): void => {
      if (create) this.emit(line, `${sql},`, true);
      else this.emit(line, `ALTER TABLE ${table} ${sql};`);
    };
    const drop = (columns: readonly (string | undefined)[] | undefined): void => {
      if (create) return;
      if (!columns || columns.some((c) => ident(c) === undefined)) {
        notRead(
          `columns of table "${bp.shown}" are removed by names made at run time; the fields were kept`,
          'change',
        );
        return;
      }
      if (ctx.unsure) {
        notRead(
          `the removal of columns of table "${bp.shown}" under a condition or in a method that may not run; the fields were kept`,
          'change',
        );
        return;
      }
      for (const c of columns)
        this.emit(line, `ALTER TABLE ${table} DROP COLUMN ${ident(c) ?? ''};`);
    };
    const rest = calls.slice(1);
    const has = (method: string): Call | undefined => rest.find((c) => c.name === method);
    /** The table a key leads to: `->on('t')`, `->constrained('t')`, or the plural that `constrained()` takes. */
    const target = (column?: string): string | undefined => {
      const on = has('on');
      if (on) return tableIdent(textOf(on.args[0]?.value, ctx.env));
      const constrained = has('constrained');
      if (!constrained) return undefined;
      const said = constrained.args.find((a) => a.name === undefined || a.name === 'table');
      if (said) return tableIdent(textOf(said.value, ctx.env));
      return column === undefined ? undefined : tableIdent(plural(column.replace(/_id$/, '')));
    };

    let columns: Column[] | undefined;
    const maker = Object.hasOwn(COLUMNS, name) ? COLUMNS[name] : undefined;
    const fixed = Object.hasOwn(FIXED, name) ? FIXED[name] : undefined;
    if (maker || name === 'addColumn' || name === 'foreignIdFor') {
      let column: string | undefined;
      if (name === 'foreignIdFor') {
        column = args.text(1, 'column');
        const model = args.expr(0, 'model');
        if (column === undefined && args.expr(1, 'column') === undefined) {
          const cls =
            model?.kind === 'class_const' && model.name === 'class' && model.class.kind === 'name'
              ? model.class.name
              : undefined;
          if (cls !== undefined) {
            column = `${snake(cls)}_id`;
            this.say(
              line,
              'column',
              `column "${column}" of table "${bp.shown}" is named after a model by the custom of Laravel; the model itself was not read`,
              bp.shown,
            );
          }
        }
        columns = column === undefined ? undefined : [{ name: column, type: 'bigint unsigned' }];
      } else if (name === 'addColumn') {
        const type = args.text(0, 'type');
        column = args.text(1, 'name');
        columns =
          column === undefined || type === undefined || !/^\w{1,40}$/.test(type)
            ? undefined
            : [{ name: column, type: type.toLowerCase() }];
      } else {
        column = args.text(0, 'column') ?? args.text(0, 'name');
        columns = column === undefined || !maker ? undefined : maker(column, args);
      }
      if (!columns || columns.some((c) => ident(c.name) === undefined)) {
        notRead(`a column of table "${bp.shown}" whose name is made at run time; it was not read`);
        return;
      }
    } else if (fixed) {
      let said: string | undefined;
      if (first.args.length > 0 && /^(?:id|softDeletes)/.test(name)) {
        said = args.text(0, 'column');
        if (said === undefined || ident(said) === undefined) {
          notRead(
            `a column of table "${bp.shown}" whose name is made at run time; it was not read`,
          );
          return;
        }
        // the first argument of softDeletes was once a precision
        if (/^\d+$/.test(said)) said = undefined;
      }
      columns = fixed(said);
    }

    if (columns) {
      // the table of a model is not read, so `foreignIdFor(...)->constrained()` names none
      const reference = target(name === 'foreignIdFor' ? undefined : columns[0]?.name);
      const noted = has('comment');
      const comment = commentText((noted && textOf(noted.args[0]?.value, ctx.env)) ?? '');
      const tail =
        (has('primary') ? ' PRIMARY KEY' : '') +
        (reference !== undefined ? ` REFERENCES ${reference}` : '') +
        (comment !== '' ? ` COMMENT '${comment}'` : '');
      const changes = has('change') !== undefined && !create;
      for (const c of columns) {
        const def = `${ident(c.name) ?? ''} ${c.type}${c.primary ? ' PRIMARY KEY' : ''}${tail}`;
        item(changes ? `MODIFY COLUMN ${def}` : create ? def : `ADD COLUMN ${def}`);
      }
      return;
    }

    switch (name) {
      case 'foreign': {
        const names = args.names()?.map(ident);
        const to = target();
        if (names && names.every((n) => n !== undefined) && to !== undefined) {
          const key = `FOREIGN KEY (${names.join(', ')}) REFERENCES ${to}`;
          item(create ? key : `ADD ${key}`);
        }
        return;
      }
      case 'primary': {
        const names = args.names()?.map(ident);
        if (names && names.length > 0 && names.every((n) => n !== undefined)) {
          const key = `PRIMARY KEY (${names.join(', ')})`;
          item(create ? key : `ADD ${key}`);
        }
        return;
      }
      case 'dropColumn':
        drop(args.names());
        return;
      case 'dropMorphs': {
        const morph = args.text(0);
        drop(morph === undefined ? undefined : [`${morph}_type`, `${morph}_id`]);
        return;
      }
      case 'dropConstrainedForeignId':
        drop(args.text(0) === undefined ? undefined : [args.text(0)]);
        return;
      case 'dropForeignIdFor':
      case 'dropConstrainedForeignIdFor':
        drop(args.text(1) === undefined ? undefined : [args.text(1)]);
        return;
      case 'renameColumn': {
        const [from, to] = [ident(args.text(0)), ident(args.text(1))];
        if (create) return;
        if (from === undefined || to === undefined)
          notRead(
            `a column of table "${bp.shown}" is renamed by names made at run time; it was not read`,
            'change',
          );
        else if (ctx.unsure)
          notRead(
            `the renaming of a column of table "${bp.shown}" under a condition or in a method that may not run; the fields were kept`,
            'change',
          );
        else this.emit(line, `ALTER TABLE ${table} RENAME COLUMN ${from} TO ${to};`);
        return;
      }
      case 'rename': {
        const to = tableIdent(args.text(0));
        if (create) return;
        if (to === undefined || ctx.unsure)
          notRead(
            `the renaming of table "${bp.shown}" by a name made at run time or under a condition; it was not read`,
            'change',
          );
        else this.emit(line, `ALTER TABLE ${table} RENAME TO ${to};`);
        return;
      }
      case 'drop':
      case 'dropIfExists':
        if (create) return;
        if (ctx.unsure)
          notRead(
            `the removal of table "${bp.shown}" under a condition or in a method that may not run; the fields were kept`,
            'change',
          );
        else this.emit(line, `DROP TABLE IF EXISTS ${table};`);
        return;
      case 'after': {
        const closure = first.args.map((a) => a.value).find((v) => v.kind === 'closure');
        if (closure)
          this.statements(closure.body, {
            ...ctx,
            blueprint: { ...bp, variable: closure.params[0]?.name ?? bp.variable },
          });
        return;
      }
      default:
    }
    if (Object.hasOwn(DROPS, name)) {
      const said = first.args.length > 0 ? args.text(0) : undefined;
      if (first.args.length > 0 && said === undefined && /^dropSoftDeletes/.test(name))
        drop(undefined);
      else drop(DROPS[name]?.(said));
      return;
    }
    if (NO_COLUMN.has(name)) return;
    notRead(
      `a call of "${name}" on table "${bp.shown}", which Stonekeep does not know (a macro or a package); its columns were not read`,
    );
  }

  /** `DB::statement('...')`, `$this->addSql('...')`: SQL as the file writes it. */
  private raw(call: Call, ctx: Context): void {
    this.done.add(call.node);
    const arg = call.args[0]?.value;
    if (!arg) return;
    const source = this.file.content.slice(arg.start, arg.end);
    const pieces: Piece[] | undefined = resolve(arg, ctx.env);
    const later = (what: string): void => this.say(call.line, 'later', what);
    if (!ctx.migration) {
      // a query of the application; only one that makes tables is worth a word
      if (TABLE_DDL.test(pieces?.map((p) => p.text).join(' ') ?? source))
        later('SQL that code outside of a migration would run; its tables were not read');
      return;
    }
    if (!pieces) {
      later('SQL that is put together at run time; what it changes in the schema was not read');
      return;
    }
    const clean = withoutComments(pieces.map((p) => p.text).join('\n'));
    if (!clean.closed) {
      later('SQL with a quote or a comment that is never closed; it was not read');
      return;
    }
    if (ctx.unsure && REMOVES.test(maskSql(clean.text))) {
      later(
        'SQL that removes or renames something under a condition; it was not applied and the fields were kept',
      );
      return;
    }
    const texts = clean.text.split('\n');
    let begun = false;
    for (const [i, piece] of pieces.entries()) {
      // eslint-disable-next-line no-control-regex
      const text = (texts[i] ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim();
      if (text === '') continue;
      // one statement stays in one part, also when a piece of it is written further up
      this.emit(piece.line, text, begun);
      begun = true;
    }
    if (begun) this.emit(this.lastLine, ';', true);
  }
}

const LARAVEL_DUMP = /^(.*?)database\/schema\/([^/]+-schema\.sql)$/i;

/**
 * `php artisan schema:dump` writes the schema into `database/schema/<connection>-schema.sql`, with the
 * names of the migrations it holds. Laravel loads that file first and then runs only the migrations it
 * does not name, and so does the reading here: the dump gets its place before the migrations beside it,
 * and the migrations it names are left out. Returns the migrations that still run.
 */
export function afterLaravelDumps(
  sql: SourceFile[],
  php: readonly SourceFile[],
): readonly SourceFile[] {
  const inDump = new Set<SourceFile>();
  for (const [i, dump] of sql.entries()) {
    const found = LARAVEL_DUMP.exec(dump.path);
    if (found?.[1] === undefined || (found[1] !== '' && !found[1].endsWith('/'))) continue;
    const folder = `${found[1]}database/migrations/`;
    const beside = php.filter(
      (f) => f.path.startsWith(folder) && !f.path.slice(folder.length).includes('/'),
    );
    if (beside.length === 0) continue;
    sql[i] = { ...dump, order: `${folder}0000_00_00_000000_${found[2] ?? ''}` };
    for (const migration of beside) {
      tick();
      const name = migration.path.slice(folder.length).replace(/\.php$/i, '');
      for (
        let at = dump.content.indexOf(name);
        at !== -1;
        at = dump.content.indexOf(name, at + 1)
      ) {
        const around = dump.content.charAt(at - 1) + dump.content.charAt(at + name.length);
        if (!/\w/.test(around)) {
          inDump.add(migration);
          break;
        }
      }
    }
  }
  return php.filter((f) => !inDump.has(f));
}

/**
 * The SQL that PHP migrations stand for, as files for `parseSql`: the same paths, each statement on
 * the line of the code it comes from. A file whose statements run in another order than they are
 * written comes back in several parts.
 */
export function readPhpMigrations(
  files: readonly SourceFile[],
  report: (problem: string) => void = () => undefined,
  skipped: (what: NotChecked) => void = () => undefined,
): SourceFile[] {
  const out: SourceFile[] = [];
  for (const [i, file] of files.entries()) {
    const reader = new Reader(file, skipped);
    try {
      tick();
      reader.read();
    } catch (error) {
      if (error instanceof TimeUp) {
        for (const { path } of files.slice(i))
          report(`Skipped ${path}: the time for reading was up`);
        return out;
      }
      report(
        error instanceof PhpSyntaxError
          ? `Could not parse ${file.path}: the PHP is broken near line ${error.line} (${error.reason}), so its tables were not read`
          : `Could not parse ${file.path}: its tables were not read`,
      );
      continue;
    }
    for (const part of reader.result()) out.push(part);
  }
  return out;
}

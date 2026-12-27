/**
 * Schemas written in Python: models of Django, mapped classes of SQLAlchemy (with `Column` and with
 * `Mapped` of 2.0, also through Flask-SQLAlchemy), tables of SQLModel, and the migrations of Django and of
 * Alembic.
 *
 * Read with the parser of the code analysis (`flows/paths/py`): nothing is run and no Python is needed. A
 * table is listed under the name the database has, a column under the name of its attribute, which is what
 * the code of the project reads, with the name of the column beside it where the two differ.
 *
 * A model says what the code works with, so a table that a model defines is taken from the model, and the
 * migrations of the same table are not replayed. Migrations give the tables that no model was read for.
 * Those of Django run in the order of their file names inside one app, those of Alembic in the order of
 * `down_revision`. What a migration does with SQL of its own (`RunSQL`, `op.execute`) or with code
 * (`RunPython`) is not read and is passed to `skipped` with its line.
 */
import type { PyArg, PyCall, PyClass, PyExpr, PyFile, PyStmt } from '../flows/paths/py/ast.js';
import { PySyntaxError } from '../flows/paths/py/ast.js';
import {
  classAssignments,
  djangoApp,
  djangoTable,
  dottedName,
  lastName,
  metaOf,
  snake,
  textOf,
} from '../flows/paths/py/models.js';
import { parsePython } from '../flows/paths/py/parser.js';
import { TimeUp, tick } from '../time-limit.js';
import type { NotChecked, SchemaField, SourceKind } from '../types.js';
import { MIGRATION_TEXT } from './python-marks.js';
import type { SourceFile } from './sql.js';

export { looksLikePySchema } from './python-marks.js';

interface Col {
  field: string;
  column?: string;
  type?: string;
  references?: string;
  isKey?: boolean;
  file: string;
  line: number;
}
interface Table {
  name: string;
  source: SourceKind;
  cols: Map<string, Col>;
}

const DJANGO_TYPES: Readonly<Record<string, string>> = {
  CharField: 'varchar',
  SlugField: 'varchar',
  EmailField: 'varchar',
  URLField: 'varchar',
  TextField: 'text',
  IntegerField: 'integer',
  SmallIntegerField: 'smallint',
  BigIntegerField: 'bigint',
  PositiveIntegerField: 'integer',
  PositiveSmallIntegerField: 'smallint',
  PositiveBigIntegerField: 'bigint',
  AutoField: 'integer',
  BigAutoField: 'bigint',
  SmallAutoField: 'smallint',
  BooleanField: 'boolean',
  NullBooleanField: 'boolean',
  DateField: 'date',
  DateTimeField: 'timestamp',
  TimeField: 'time',
  DurationField: 'interval',
  DecimalField: 'numeric',
  FloatField: 'double precision',
  UUIDField: 'uuid',
  JSONField: 'jsonb',
  BinaryField: 'bytea',
  GenericIPAddressField: 'inet',
  IPAddressField: 'inet',
  FileField: 'varchar',
  ImageField: 'varchar',
  FilePathField: 'varchar',
  ForeignKey: 'bigint',
  OneToOneField: 'bigint',
};
const SA_TYPES: Readonly<Record<string, string>> = {
  String: 'varchar',
  Unicode: 'varchar',
  VARCHAR: 'varchar',
  CHAR: 'char',
  Text: 'text',
  UnicodeText: 'text',
  TEXT: 'text',
  Integer: 'integer',
  INTEGER: 'integer',
  BigInteger: 'bigint',
  BIGINT: 'bigint',
  SmallInteger: 'smallint',
  Boolean: 'boolean',
  BOOLEAN: 'boolean',
  Date: 'date',
  DATE: 'date',
  DateTime: 'timestamp',
  TIMESTAMP: 'timestamp',
  Time: 'time',
  Interval: 'interval',
  Numeric: 'numeric',
  DECIMAL: 'numeric',
  Float: 'double precision',
  JSON: 'json',
  JSONB: 'jsonb',
  LargeBinary: 'bytea',
  Uuid: 'uuid',
  UUID: 'uuid',
  INET: 'inet',
  Enum: 'varchar',
  // what an annotation says
  str: 'varchar',
  EmailStr: 'varchar',
  int: 'integer',
  bool: 'boolean',
  float: 'double precision',
  date: 'date',
  datetime: 'timestamp',
  time: 'time',
  Decimal: 'numeric',
  bytes: 'bytea',
  dict: 'json',
  list: 'json',
  IPv4Address: 'inet',
  IPv6Address: 'inet',
  IPvAnyAddress: 'inet',
};

const named = (call: PyCall, name: string): PyExpr | undefined =>
  call.args.find((a) => a.name === name)?.value;
const plain = (call: PyCall): PyArg[] =>
  call.args.filter((a) => a.name === undefined && a.star === undefined);
const isTrue = (e: PyExpr | undefined): boolean => e?.kind === 'const' && e.value === 'True';
const number = (source: string, e: PyExpr | undefined): string | undefined =>
  e?.kind === 'number' && /^\d+$/.test(source.slice(e.start, e.end))
    ? source.slice(e.start, e.end)
    : undefined;

function sized(base: string, length: string | undefined): string {
  return length !== undefined && (base === 'varchar' || base === 'char')
    ? `${base}(${length})`
    : base;
}

/** `models.CharField(max_length=11)`: its type, and what it points at. */
function djangoColumn(
  source: string,
  attr: string,
  call: PyCall,
): Omit<Col, 'file' | 'line'> | undefined {
  const kind = lastName(call.callee) ?? '';
  if (/^ManyToMany/.test(kind)) return undefined;
  const base = DJANGO_TYPES[kind];
  if (base === undefined && !/Field$/.test(kind)) return undefined;
  const isLink = /^(?:ForeignKey|OneToOne)/.test(kind);
  const written = textOf(source, named(call, 'db_column'));
  const field = isLink ? `${attr}_id` : attr;
  const to = isLink ? (named(call, 'to') ?? plain(call)[0]?.value) : undefined;
  const target = to ? (textOf(source, to) ?? lastName(to)) : undefined;
  return {
    field,
    ...(written !== undefined && written !== field && { column: written }),
    type: sized(base ?? 'varchar', number(source, named(call, 'max_length'))),
    ...(target !== undefined && target !== 'self' && { references: target.split('.').pop() ?? '' }),
    ...(isTrue(named(call, 'primary_key')) && { isKey: true }),
  };
}

/** `String(120)`, `sa.String(length=120)`, `Integer`, `Mapped[Optional[str]]`: a type of SQL. */
function saType(source: string, e: PyExpr | undefined): string | undefined {
  if (!e) return undefined;
  if (e.kind === 'call') {
    const base = SA_TYPES[lastName(e.callee) ?? ''];
    if (base === undefined) return undefined;
    return sized(base, number(source, named(e, 'length') ?? plain(e)[0]?.value));
  }
  if (e.kind === 'sub') {
    const outer = lastName(e.obj) ?? '';
    if (/^(?:Mapped|Optional|Annotated|Final)$/.test(outer)) {
      const inner = e.index.kind === 'tuple' ? e.index.items[0] : e.index;
      return saType(source, inner);
    }
    return SA_TYPES[outer];
  }
  // `str | None`
  if (e.kind === 'binary' && e.op === '|') return saType(source, e.left) ?? saType(source, e.right);
  if (e.kind === 'string') return undefined;
  const name = lastName(e);
  return name === undefined ? undefined : SA_TYPES[name];
}

/** `ForeignKey("klienci.id")` among the arguments of a column: the table. */
function foreignKey(source: string, call: PyCall): string | undefined {
  const direct = textOf(source, named(call, 'foreign_key'));
  if (direct !== undefined) return direct.split('.').slice(0, -1).join('.') || undefined;
  for (const a of call.args) {
    if (a.value.kind !== 'call' || lastName(a.value.callee) !== 'ForeignKey') continue;
    const to = textOf(source, plain(a.value)[0]?.value);
    if (to !== undefined) return to.split('.').slice(0, -1).join('.') || undefined;
  }
  return undefined;
}

/** `Column("e_mail", String(120), primary_key=True)` or `mapped_column(...)` or `Field(...)` of SQLModel. */
function saColumn(
  source: string,
  attr: string,
  call: PyCall | undefined,
  annotation: PyExpr | undefined,
): Omit<Col, 'file' | 'line'> {
  const args = call ? plain(call) : [];
  const first = args[0]?.value;
  const written =
    textOf(source, first) ??
    (call ? textOf(source, named(call, 'name') ?? named(call, 'sa_column_name')) : undefined);
  const typed = args.map((a) => saType(source, a.value)).find((t) => t !== undefined);
  const type =
    typed ??
    (call ? saType(source, named(call, 'type_')) : undefined) ??
    saType(source, annotation);
  const to = call ? foreignKey(source, call) : undefined;
  return {
    field: attr,
    ...(written !== undefined && written !== attr && { column: written }),
    ...(type !== undefined && { type }),
    ...(to !== undefined && { references: to }),
    ...(call && isTrue(named(call, 'primary_key')) && { isKey: true }),
  };
}

interface Parsed {
  file: SourceFile;
  tree: PyFile;
}

interface ClassSeen {
  node: PyClass;
  file: SourceFile;
  kind: 'django' | 'sqlalchemy' | 'sqlmodel' | undefined;
  /** Declares no table itself: an abstract model, a mixin, the declarative base. */
  isBase: boolean;
}

const RELATION = /^(?:relationship|Relationship|backref|dynamic_loader)$/;
const SA_COLUMN = /^(?:Column|mapped_column|Field|column_property|deferred)$/;

class Models {
  private readonly byName = new Map<string, ClassSeen[]>();
  private readonly all: ClassSeen[] = [];
  /** `klienci = Table("klienci", metadata, Column("email", String), …)` of SQLAlchemy Core. */
  private readonly core: Table[] = [];

  constructor(
    files: readonly Parsed[],
    private readonly skipped: (what: NotChecked) => void,
  ) {
    for (const f of files) this.collect(f.file, f.tree.body);
    // a class that extends a model of another file is a model too: settle until nothing changes
    for (let pass = 0; pass < 8; pass++) {
      let changed = false;
      for (const c of this.all) {
        if (c.kind !== undefined) continue;
        const kind = this.parents(c).find((p) => p.kind !== undefined)?.kind;
        if (kind === undefined) continue;
        c.kind = kind;
        c.isBase = this.isBaseOf(c, kind);
        changed = true;
      }
      if (!changed) break;
    }
  }

  private collect(file: SourceFile, body: readonly PyStmt[]): void {
    for (const s of body) {
      if (s.kind === 'if' || s.kind === 'try') {
        this.collect(file, s.body);
        continue;
      }
      if (s.kind === 'assign' || s.kind === 'expr')
        this.coreTable(file, s.kind === 'assign' ? s.value : s.expr);
      if (s.kind !== 'class') continue;
      const kind = this.kindOf(s);
      const seen: ClassSeen = { node: s, file, kind, isBase: false };
      seen.isBase = kind !== undefined && this.isBaseOf(seen, kind);
      this.all.push(seen);
      const list = this.byName.get(s.name);
      if (list) list.push(seen);
      else this.byName.set(s.name, [seen]);
    }
  }

  private coreTable(file: SourceFile, value: PyExpr | null | undefined): void {
    if (value?.kind !== 'call' || lastName(value.callee) !== 'Table') return;
    const args = plain(value);
    const cols = args.flatMap((a) =>
      a.value.kind === 'call' ? (alembicColumn(file.content, a.value, file.path) ?? []) : [],
    );
    if (cols.length === 0) return;
    const name = textOf(file.content, args[0]?.value);
    if (name === undefined || name === '') {
      this.skipped({
        file: file.path,
        line: value.line,
        kind: 'statement',
        what: 'a table of SQLAlchemy whose name is made when the program runs; its columns were not read',
      });
      return;
    }
    this.core.push({ name, source: 'sqlalchemy', cols: new Map(cols.map((x) => [x.field, x])) });
  }

  private kindOf(node: PyClass): ClassSeen['kind'] {
    const bases = node.bases.filter((b) => b.name === undefined).map((b) => dottedName(b.value));
    const assigned = classAssignments(node.body);
    const calls = [...assigned.values()].flatMap((v) => (v?.kind === 'call' ? [v] : []));
    if (bases.some((b) => b === 'models.Model' || b === 'django.db.models.Model')) return 'django';
    if (
      bases.includes('Model') &&
      calls.some((c) => /^models\.\w+$/.test(dottedName(c.callee) ?? ''))
    )
      return 'django';
    if (bases.some((b) => b === 'SQLModel' || b === 'sqlmodel.SQLModel')) return 'sqlmodel';
    if (assigned.has('__tablename__')) return 'sqlalchemy';
    if (
      bases.some((b) =>
        /^(?:DeclarativeBase|DeclarativeBaseNoMeta|MappedAsDataclass)$/.test(b ?? ''),
      )
    )
      return 'sqlalchemy';
    const hasColumns = calls.some((c) =>
      /^(?:Column|mapped_column)$/.test(lastName(c.callee) ?? ''),
    );
    if (hasColumns && bases.some((b) => /(?:^|\.)(?:Base|Model)$/.test(b ?? '')))
      return 'sqlalchemy';
    return undefined;
  }

  private isBaseOf(c: ClassSeen, kind: NonNullable<ClassSeen['kind']>): boolean {
    const { node, file } = c;
    if (kind === 'django') return metaOf(file.content, node).isAbstract;
    if (kind === 'sqlmodel') return !node.bases.some((b) => b.name === 'table' && isTrue(b.value));
    const assigned = classAssignments(node.body);
    if (isTrue(assigned.get('__abstract__') ?? undefined)) return true;
    if (assigned.has('__tablename__')) return false;
    // Flask-SQLAlchemy names the table after the class; a class without a column of its own is a base
    const hasColumns = [...assigned.values()].some(
      (v) => v?.kind === 'call' && /^(?:Column|mapped_column)$/.test(lastName(v.callee) ?? ''),
    );
    const isFlask = node.bases.some((b) => /(?:^|\.)Model$/.test(dottedName(b.value) ?? ''));
    return !(hasColumns && isFlask);
  }

  private parents(c: ClassSeen): ClassSeen[] {
    return c.node.bases.flatMap((b) => {
      const name = b.name === undefined ? lastName(b.value) : undefined;
      const found = name === undefined ? undefined : this.byName.get(name);
      if (!found) return [];
      // the one of the same file first, then the only one of that name
      const near = found.find((p) => p.file.path === c.file.path && p !== c);
      return near ? [near] : found.length === 1 && found[0] !== c ? [found[0] as ClassSeen] : [];
    });
  }

  private columnsOf(c: ClassSeen, depth = 0, kind = c.kind): Col[] {
    if (depth > 8 || kind === undefined) return [];
    const { node, file } = c;
    const source = file.content;
    // a plain class with columns (`class Kontakt: telefon = Column(…)`) gives them to the model that
    // takes it as a parent; Django takes fields only from a model, abstract or not
    const out: Col[] = this.parents(c).flatMap((p) =>
      (p.kind === kind && p.isBase) || (p.kind === undefined && kind !== 'django')
        ? this.columnsOf(p, depth + 1, kind)
        : [],
    );
    for (const s of node.body) {
      if (s.kind !== 'assign') continue;
      const [target] = s.targets;
      if (s.targets.length !== 1 || target?.kind !== 'name' || target.name.startsWith('__'))
        continue;
      const call = s.value?.kind === 'call' ? s.value : undefined;
      const called = call ? lastName(call.callee) : undefined;
      let col: Omit<Col, 'file' | 'line'> | undefined;
      if (kind === 'django') {
        if (!call) continue;
        col = djangoColumn(source, target.name, call);
      } else {
        if (called !== undefined && RELATION.test(called)) continue;
        if (call && (called === undefined || !SA_COLUMN.test(called))) continue;
        if (!call && s.annotation === undefined) continue;
        if (lastName(s.annotation) === 'ClassVar') continue;
        // `zamowienia: Mapped[list["Zamowienie"]]` names other rows, not a column
        const inner =
          s.annotation?.kind === 'sub' && lastName(s.annotation.obj) === 'Mapped'
            ? s.annotation.index
            : s.annotation?.kind === 'sub'
              ? s.annotation
              : undefined;
        if (
          !call &&
          inner !== undefined &&
          (inner.kind === 'string' ||
            (inner.kind === 'sub' && /^(?:list|List|set|Set)$/.test(lastName(inner.obj) ?? '')))
        )
          continue;
        if (kind === 'sqlalchemy' && !call && lastName(s.annotation) !== 'Mapped') continue;
        col = saColumn(source, target.name, call, s.annotation);
      }
      if (!col) continue;
      const at = out.findIndex((x) => x.field === col.field);
      const made: Col = { ...col, file: file.path, line: s.line };
      if (at >= 0) out[at] = made;
      else out.push(made);
    }
    return out;
  }

  tables(): Table[] {
    const out: Table[] = [];
    /** The table of a class, when one class has the name. */
    const classes = new Map<string, string | undefined>();
    for (const c of this.all) {
      if (c.kind === undefined || c.isBase) continue;
      tick();
      const { node, file } = c;
      const assigned = classAssignments(node.body);
      let name: string | undefined;
      if (c.kind === 'django')
        name = metaOf(file.content, node).table ?? djangoTable(file.path, node.name);
      else {
        const written = assigned.get('__tablename__');
        name =
          textOf(file.content, written) ??
          (written === undefined
            ? c.kind === 'sqlmodel'
              ? node.name.toLowerCase()
              : snake(node.name)
            : undefined);
      }
      if (name === undefined || name === '') {
        this.skipped({
          file: file.path,
          line: node.line,
          kind: 'statement',
          name: node.name,
          what: `the model ${node.name}, whose table name is made when the program runs; its columns were not read`,
        });
        continue;
      }
      const cols = this.columnsOf(c);
      if (c.kind === 'django' && !cols.some((x) => x.isKey === true))
        cols.unshift({
          field: 'id',
          type: 'bigint',
          isKey: true,
          file: file.path,
          line: node.line,
        });
      if (cols.length === 0) continue;
      out.push({
        name,
        source: c.kind === 'django' ? 'django' : 'sqlalchemy',
        cols: new Map(cols.map((x) => [x.field, x])),
      });
      classes.set(node.name, classes.has(node.name) ? undefined : name);
    }
    for (const t of this.core) if (!out.some((x) => x.name === t.name)) out.push(t);
    // Django names the class it points at: the data map names its table
    for (const t of out)
      if (t.source === 'django')
        for (const col of t.cols.values()) {
          const to = col.references === undefined ? undefined : classes.get(col.references);
          if (to !== undefined) col.references = to;
        }
    return out;
  }
}

// -------------------------------------------------------------------- migrations

interface Step {
  file: string;
  line: number;
  run(tables: Map<string, Table>): void;
}

function alembicColumn(source: string, call: PyCall, file: string): Col | undefined {
  if (lastName(call.callee) !== 'Column') return undefined;
  const name = textOf(source, plain(call)[0]?.value);
  if (name === undefined) return undefined;
  const col = saColumn(source, name, { ...call, args: call.args.slice(1) }, undefined);
  return { ...col, field: name, file, line: call.line };
}

/** `upgrade()` of Alembic: what `op` does, in the order it is written. */
function alembicSteps(parsed: Parsed, skipped: (what: NotChecked) => void): Step[] | undefined {
  const { file, tree } = parsed;
  const source = file.content;
  const upgrade = tree.body.find(
    (s): s is Extract<PyStmt, { kind: 'def' }> => s.kind === 'def' && s.name === 'upgrade',
  );
  if (!upgrade) return undefined;
  const steps: Step[] = [];
  const add = (line: number, run: Step['run']): void => {
    steps.push({ file: file.path, line, run });
  };
  const text = (e: PyExpr | undefined): string | undefined => textOf(source, e);
  const read = (body: readonly PyStmt[], batch?: { name: string; table: string }): void => {
    for (const s of body) {
      if (s.kind === 'with') {
        const [item] = s.items;
        const opened = item?.context.kind === 'call' ? item.context : undefined;
        const table =
          opened && lastName(opened.callee) === 'batch_alter_table'
            ? text(plain(opened)[0]?.value)
            : undefined;
        const as = item?.target?.kind === 'name' ? item.target.name : undefined;
        if (table !== undefined && as !== undefined) read(s.body, { name: as, table });
        else read(s.body, batch);
        continue;
      }
      if (s.kind === 'if' || s.kind === 'try' || s.kind === 'for') {
        read(s.body, batch);
        continue;
      }
      if (s.kind !== 'expr' && s.kind !== 'assign') continue;
      const call = s.kind === 'expr' ? s.expr : s.value;
      if (call?.kind !== 'call' || call.callee.kind !== 'attr') continue;
      const on = dottedName(call.callee.obj);
      const inBatch = batch !== undefined && on === batch.name;
      if (on !== 'op' && !inBatch) continue;
      const args = plain(call).map((a) => a.value);
      const table = inBatch ? batch.table : text(args[0]);
      const rest = inBatch ? args : args.slice(1);
      const { line } = s;
      const unknown = (): void =>
        skipped({
          file: file.path,
          line,
          kind: 'statement',
          what: 'a change of Alembic whose table or column is not written as a text; it was not read',
        });
      switch (call.callee.name) {
        case 'create_table': {
          if (table === undefined) {
            unknown();
            break;
          }
          const cols = call.args.flatMap((a) => {
            const c =
              a.value.kind === 'call' ? alembicColumn(source, a.value, file.path) : undefined;
            return c ? [c] : [];
          });
          add(line, (tables) => {
            tables.set(table, {
              name: table,
              source: 'sqlalchemy',
              cols: new Map(cols.map((c) => [c.field, c])),
            });
          });
          break;
        }
        case 'add_column': {
          const made =
            rest[0]?.kind === 'call' ? alembicColumn(source, rest[0], file.path) : undefined;
          if (table === undefined || !made) {
            unknown();
            break;
          }
          add(line, (tables) => tables.get(table)?.cols.set(made.field, { ...made, line }));
          break;
        }
        case 'drop_column': {
          const column = text(rest[0]);
          if (table === undefined || column === undefined) unknown();
          else add(line, (tables) => tables.get(table)?.cols.delete(column));
          break;
        }
        case 'drop_table':
          if (table === undefined) unknown();
          else add(line, (tables) => tables.delete(table));
          break;
        case 'rename_table': {
          const to = text(args[1] ?? named(call, 'new_table_name'));
          if (table === undefined || to === undefined) {
            unknown();
            break;
          }
          add(line, (tables) => {
            const old = tables.get(table);
            if (!old) return;
            tables.delete(table);
            tables.set(to, { ...old, name: to });
          });
          break;
        }
        case 'alter_column': {
          const column = text(rest[0]);
          const to = text(named(call, 'new_column_name'));
          if (to === undefined) break;
          if (table === undefined || column === undefined) {
            unknown();
            break;
          }
          add(line, (tables) => {
            const cols = tables.get(table)?.cols;
            const old = cols?.get(column);
            if (!cols || !old) return;
            cols.delete(column);
            cols.set(to, { ...old, field: to, file: file.path, line });
          });
          break;
        }
        case 'execute':
          skipped({
            file: file.path,
            line,
            kind: 'later',
            what: 'SQL that a migration of Alembic runs with op.execute; it was not read',
          });
          break;
        default:
          break;
      }
    }
  };
  read(upgrade.body);
  return steps;
}

/** `revision = "ab12"`, `down_revision = "9f3c"` at the top of a migration of Alembic. */
function revisions(parsed: Parsed): { id?: string; down?: string } {
  const out: { id?: string; down?: string } = {};
  for (const s of parsed.tree.body) {
    if (s.kind !== 'assign' || s.targets[0]?.kind !== 'name') continue;
    const value = textOf(parsed.file.content, s.value);
    if (value === undefined) continue;
    if (s.targets[0].name === 'revision') out.id = value;
    if (s.targets[0].name === 'down_revision') out.down = value;
  }
  return out;
}

/** Oldest first: each after the one its `down_revision` names. What names nothing known keeps its place by path. */
function inAlembicOrder(files: readonly Parsed[]): Parsed[] {
  const sorted = [...files].sort((a, b) => (a.file.path < b.file.path ? -1 : 1));
  const info = new Map(sorted.map((f) => [f, revisions(f)]));
  const byId = new Map(
    sorted.flatMap((f) => (info.get(f)?.id ? [[info.get(f)?.id, f] as const] : [])),
  );
  const done = new Set<Parsed>();
  const out: Parsed[] = [];
  const visit = (f: Parsed, depth: number): void => {
    if (done.has(f) || depth > 10_000) return;
    done.add(f);
    const before = byId.get(info.get(f)?.down);
    if (before) visit(before, depth + 1);
    out.push(f);
  };
  for (const f of sorted) visit(f, 0);
  return out;
}

/** `operations = [...]` of a migration of Django. */
function djangoSteps(parsed: Parsed, skipped: (what: NotChecked) => void): Step[] | undefined {
  const { file, tree } = parsed;
  const source = file.content;
  const cls = tree.body.find((s): s is PyClass => s.kind === 'class' && s.name === 'Migration');
  const operations = cls ? classAssignments(cls.body).get('operations') : undefined;
  if (operations?.kind !== 'list') return undefined;
  // `sklep/migrations/0001_initial.py`: the app is `sklep`
  const app = djangoApp(file.path.replace(/\/migrations\/[^/]+$/, '/x.py'));
  const tableOf = (model: string): string =>
    app === '' ? model.toLowerCase() : `${app}_${model.toLowerCase()}`;
  const steps: Step[] = [];
  const text = (e: PyExpr | undefined): string | undefined => textOf(source, e);
  for (const item of operations.items) {
    if (item.kind !== 'call') continue;
    const call = item;
    const op = lastName(call.callee) ?? '';
    const args = plain(call).map((a) => a.value);
    const { line } = call;
    const add = (run: (tables: Map<string, Table>, renamed: Map<string, string>) => void): void => {
      steps.push({
        file: file.path,
        line,
        run: (tables) => {
          // the names that `db_table` or a rename gave are kept beside the tables
          const key = `\u0000names:${app}`;
          let names = tables.get(key);
          if (!names) {
            names = { name: key, source: 'django', cols: new Map() };
            tables.set(key, names);
          }
          const renamed = new Map([...names.cols].map(([k, v]) => [k, v.field]));
          run(tables, renamed);
          names.cols = new Map(
            [...renamed].map(([k, v]) => [k, { field: v, file: file.path, line }]),
          );
        },
      });
    };
    const model = (
      text(named(call, 'model_name') ?? named(call, 'name') ?? args[0]) ?? ''
    ).toLowerCase();
    const find = (renamed: Map<string, string>, m: string): string => renamed.get(m) ?? tableOf(m);
    switch (op) {
      case 'CreateModel': {
        const name = text(named(call, 'name') ?? args[0]);
        const fields = named(call, 'fields') ?? args[1];
        if (name === undefined || fields?.kind !== 'list') break;
        const options = named(call, 'options');
        const written =
          options?.kind === 'dict'
            ? options.items.find((i) => text(i.key ?? undefined) === 'db_table')?.value
            : undefined;
        const cols: Col[] = [];
        for (const f of fields.items) {
          if (f.kind !== 'tuple' || f.items[1]?.kind !== 'call') continue;
          const attr = text(f.items[0]);
          const col = attr === undefined ? undefined : djangoColumn(source, attr, f.items[1]);
          if (col) cols.push({ ...col, file: file.path, line: f.line });
        }
        add((tables, renamed) => {
          const table = text(written) ?? tableOf(name);
          renamed.set(name.toLowerCase(), table);
          tables.set(table, {
            name: table,
            source: 'django',
            cols: new Map(cols.map((c) => [c.field, c])),
          });
        });
        break;
      }
      case 'AddField': {
        const attr = text(named(call, 'name') ?? args[1]);
        const field = named(call, 'field') ?? args[2];
        const col =
          attr !== undefined && field?.kind === 'call'
            ? djangoColumn(source, attr, field)
            : undefined;
        const of = (text(named(call, 'model_name') ?? args[0]) ?? '').toLowerCase();
        if (col)
          add((tables, renamed) =>
            tables.get(find(renamed, of))?.cols.set(col.field, { ...col, file: file.path, line }),
          );
        break;
      }
      case 'RemoveField': {
        const attr = text(named(call, 'name') ?? args[1]);
        const of = (text(named(call, 'model_name') ?? args[0]) ?? '').toLowerCase();
        if (attr !== undefined)
          add((tables, renamed) => {
            const cols = tables.get(find(renamed, of))?.cols;
            cols?.delete(attr);
            cols?.delete(`${attr}_id`);
          });
        break;
      }
      case 'RenameField': {
        const from = text(named(call, 'old_name') ?? args[1]);
        const to = text(named(call, 'new_name') ?? args[2]);
        const of = (text(named(call, 'model_name') ?? args[0]) ?? '').toLowerCase();
        if (from !== undefined && to !== undefined)
          add((tables, renamed) => {
            const cols = tables.get(find(renamed, of))?.cols;
            const old = cols?.get(from);
            if (!cols || !old) return;
            cols.delete(from);
            cols.set(to, { ...old, field: to, file: file.path, line });
          });
        break;
      }
      case 'DeleteModel':
        add((tables, renamed) => {
          tables.delete(find(renamed, model));
        });
        break;
      case 'RenameModel': {
        const from = (text(named(call, 'old_name') ?? args[0]) ?? '').toLowerCase();
        const to = text(named(call, 'new_name') ?? args[1]);
        if (to !== undefined)
          add((tables, renamed) => {
            const before = find(renamed, from);
            const old = tables.get(before);
            // a table with a name of its own keeps it
            const after = renamed.has(from) && before !== tableOf(from) ? before : tableOf(to);
            renamed.delete(from);
            renamed.set(to.toLowerCase(), after);
            if (!old || before === after) return;
            tables.delete(before);
            tables.set(after, { ...old, name: after });
          });
        break;
      }
      case 'AlterModelTable': {
        const to = text(named(call, 'table') ?? args[1]);
        if (to !== undefined)
          add((tables, renamed) => {
            const before = find(renamed, model);
            const old = tables.get(before);
            renamed.set(model, to);
            if (!old || before === to) return;
            tables.delete(before);
            tables.set(to, { ...old, name: to });
          });
        break;
      }
      case 'RunSQL':
      case 'RunPython':
      case 'SeparateDatabaseAndState':
        skipped({
          file: file.path,
          line,
          kind: 'later',
          what: `what a migration of Django does with ${op}; it was not read`,
        });
        break;
      default:
        break;
    }
  }
  return steps;
}

const isDjangoMigration = (path: string): boolean => /(?:^|\/)migrations\/[^/]+\.py$/.test(path);

/**
 * Read the tables that Python files define. A file that cannot be parsed is passed to `report`; what was
 * seen and not read, to `skipped`.
 */
export function parsePythonSchemas(
  files: readonly SourceFile[],
  report: (problem: string) => void = () => undefined,
  skipped: (what: NotChecked) => void = () => undefined,
): SchemaField[] {
  const parsed: Parsed[] = [];
  for (const [i, file] of files.entries()) {
    try {
      tick();
      const tree = parsePython(file.content);
      parsed.push({ file, tree });
      for (const s of tree.skipped)
        skipped({
          file: file.path,
          line: s.line,
          kind: 'statement',
          what: 'a statement of Python that was not understood; a table inside it was not read',
        });
    } catch (error) {
      if (error instanceof TimeUp) {
        for (const { path } of files.slice(i))
          report(`Skipped ${path}: the time for reading was up`);
        break;
      }
      report(
        error instanceof PySyntaxError
          ? `Could not parse ${file.path}: the Python is broken near line ${error.line} (${error.reason}), so its tables were not read`
          : `Could not parse ${file.path}: the Python could not be read, so its tables were not read`,
      );
    }
  }
  const models = new Models(
    parsed.filter((p) => !isDjangoMigration(p.file.path)),
    skipped,
  ).tables();
  const fromModels = new Set(models.map((t) => t.name));

  const history = new Map<string, Table>();
  const django = parsed
    .filter((p) => isDjangoMigration(p.file.path))
    .sort((a, b) => (a.file.path < b.file.path ? -1 : a.file.path > b.file.path ? 1 : 0));
  const alembic = inAlembicOrder(
    parsed.filter(
      (p) => !isDjangoMigration(p.file.path) && /\bdef\s+upgrade\s*\(/.test(p.file.content),
    ),
  );
  /** A migration by its words, and nothing of it could be replayed: said, never passed over. */
  const unread = (p: Parsed): void => {
    if (MIGRATION_TEXT.test(p.file.content))
      skipped({
        file: p.file.path,
        kind: 'statement',
        what: 'a migration in Python whose operations are not written in the usual place (the list "operations", the function "upgrade"); it was not read',
      });
  };
  for (const p of django) {
    const steps = djangoSteps(p, skipped);
    if (!steps) unread(p);
    for (const s of steps ?? []) s.run(history);
  }
  for (const p of alembic) for (const s of alembicSteps(p, skipped) ?? []) s.run(history);
  for (const p of parsed)
    if (!django.includes(p) && !alembic.includes(p) && /\bop\.\w+\s*\(/.test(p.file.content))
      unread(p);

  const out: SchemaField[] = [];
  const emit = (t: Table): void => {
    for (const c of t.cols.values())
      out.push({
        entity: t.name,
        field: c.field,
        ...(c.column !== undefined && { columnName: c.column }),
        ...(c.type !== undefined && { rawType: c.type }),
        ...(c.references !== undefined && { references: c.references }),
        ...(c.isKey === true && { primaryKey: true as const }),
        source: t.source,
        location: { file: c.file, line: c.line },
      });
  };
  for (const t of models) emit(t);
  for (const t of history.values())
    if (!t.name.startsWith('\u0000') && !fromModels.has(t.name)) emit(t);
  return out;
}

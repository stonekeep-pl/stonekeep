/**
 * How the tables of Python ORMs are named. The front end of the code analysis and the readers of schemas
 * both ask here, so that a model in code and its table in the data map get the same name.
 */
import type { PyClass, PyExpr, PyStmt } from './ast.js';

export type PyOrm = 'django' | 'sqlalchemy' | 'sqlmodel';

export const snake = (name: string): string =>
  name
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1_$2')
    .toLowerCase();

/** The app of a Django model: the folder of `models.py`, or the one above a folder `models`. */
export function djangoApp(file: string): string {
  const parts = file.split('/');
  parts.pop();
  if (parts[parts.length - 1] === 'models') parts.pop();
  return (parts.pop() ?? '').toLowerCase();
}

/** The table of a Django model without `db_table`: `<app>_<model>`. */
export const djangoTable = (file: string, name: string): string => {
  const app = djangoApp(file);
  return app === '' ? name.toLowerCase() : `${app}_${name.toLowerCase()}`;
};

/** The text of a string literal, without its quotes. Nothing for an f-string or a name. */
export function textOf(source: string, e: PyExpr | null | undefined): string | undefined {
  if (e?.kind !== 'string') return undefined;
  return e.pieces
    .map((p) => (e.isRaw ? source.slice(p.start, p.end) : unescape(source.slice(p.start, p.end))))
    .join('');
}

const ESCAPES: Readonly<Record<string, string>> = {
  n: '\n',
  t: '\t',
  r: '\r',
  '\\': '\\',
  "'": "'",
  '"': '"',
  '0': '\0',
  '\n': '',
};

export const unescape = (body: string): string =>
  body.includes('\\')
    ? body.replace(/\\(\r\n|[\s\S])/g, (all, c: string) => ESCAPES[c.replace('\r\n', '\n')] ?? all)
    : body;

/** `name = value` statements of a class body, by name. Later ones replace earlier ones. */
export function classAssignments(body: readonly PyStmt[]): Map<string, PyExpr | null> {
  const out = new Map<string, PyExpr | null>();
  for (const s of body) {
    if (s.kind !== 'assign') continue;
    for (const t of s.targets) if (t.kind === 'name') out.set(t.name, s.value);
  }
  return out;
}

/** `class Meta:` of a Django model. */
export function metaOf(source: string, node: PyClass): { table?: string; isAbstract: boolean } {
  const meta = node.body.find((s): s is PyClass => s.kind === 'class' && s.name === 'Meta');
  const values = classAssignments(meta?.body ?? []);
  const table = textOf(source, values.get('db_table'));
  const abstract = values.get('abstract');
  return {
    ...(table !== undefined && { table }),
    isAbstract: abstract?.kind === 'const' && abstract.value === 'True',
  };
}

/** The last name of `a.b.C`, `C` or `C[...]`. */
export function lastName(e: PyExpr | null | undefined): string | undefined {
  if (!e) return undefined;
  if (e.kind === 'name') return e.name;
  if (e.kind === 'attr') return e.name;
  if (e.kind === 'sub') return lastName(e.obj);
  if (e.kind === 'call') return lastName(e.callee);
  return undefined;
}

/** `a.b.c` as written, or nothing when it is no chain of names. */
export function dottedName(e: PyExpr | null | undefined): string | undefined {
  if (!e) return undefined;
  if (e.kind === 'name') return e.name;
  if (e.kind === 'attr') {
    const left = dottedName(e.obj);
    return left === undefined ? undefined : `${left}.${e.name}`;
  }
  return undefined;
}

/** Calls that declare a column, by the last name of what is called. */
const COLUMN_CALL =
  /^(?:Column|mapped_column|Field|relationship|Relationship|column_property|synonym|deferred|composite|association_proxy)$/;
const DJANGO_FIELD = /(?:Field|ForeignKey|OneToOne\w*|ManyToMany\w*|GenericIPAddress\w*)$/;

/** A name of a model that leads to rows of another one. */
export interface PyLink {
  name: string;
  /** The class of the other model, as written: `Klient`. */
  to?: string;
  list: boolean;
  /** The name that the other model reads these rows under: `related_name`, `back_populates`, `backref`. */
  back?: string;
}

/** `"sklep.Klient"`, `Klient`, `list["Klient"]`, `Mapped[Optional[Klient]]`: the class and whether it is many. */
function linked(
  source: string,
  e: PyExpr | null | undefined,
  depth = 0,
): { to?: string; list: boolean } {
  if (!e || depth > 6) return { list: false };
  if (e.kind === 'string') {
    const text = textOf(source, e) ?? '';
    const many = /^(?:list|List|set|Set|Sequence)\[/.test(text);
    const name = /([\p{L}_][\p{L}\p{N}_]*)\W*$/u.exec(text.replace(/^.*[.[]/, ''))?.[1];
    return { ...(name !== undefined && name !== 'self' && { to: name }), list: many };
  }
  if (e.kind === 'sub') {
    const holder = lastName(e.obj) ?? '';
    const inner = e.index.kind === 'tuple' ? e.index.items[0] : e.index;
    const found = linked(source, inner, depth + 1);
    return /^(?:list|List|set|Set|Sequence|WriteOnlyMapped|DynamicMapped)$/.test(holder)
      ? { ...found, list: true }
      : found;
  }
  if (e.kind === 'binary' && e.op === '|') {
    const left = linked(source, e.left, depth + 1);
    return left.to !== undefined ? left : linked(source, e.right, depth + 1);
  }
  const name = lastName(e);
  return name !== undefined && name !== 'None' ? { to: name, list: false } : { list: false };
}

/** The columns that the body of a model class declares, in their order. `relations`: names of other models. */
export function modelColumns(
  source: string,
  node: PyClass,
  orm: PyOrm,
): { columns: string[]; relations: string[]; links: PyLink[] } {
  const columns: string[] = [];
  const links: PyLink[] = [];
  const named = (call: PyExpr | null | undefined, name: string): PyExpr | undefined =>
    call?.kind === 'call' ? call.args.find((x) => x.name === name)?.value : undefined;
  const firstOf = (call: PyExpr | null | undefined): PyExpr | undefined =>
    call?.kind === 'call'
      ? call.args.find((x) => x.name === undefined && x.star === undefined)?.value
      : undefined;
  for (const s of node.body) {
    if (s.kind !== 'assign') continue;
    const [target] = s.targets;
    if (s.targets.length !== 1 || target?.kind !== 'name' || target.name.startsWith('__')) continue;
    const called = s.value?.kind === 'call' ? lastName(s.value.callee) : undefined;
    const typed = lastName(s.annotation);
    if (orm === 'django') {
      if (called === undefined || !DJANGO_FIELD.test(called)) continue;
      const isLink = /^(?:ForeignKey|OneToOne|ManyToMany)/.test(called);
      if (isLink) {
        const to = linked(source, named(s.value, 'to') ?? firstOf(s.value)).to;
        const back = textOf(source, named(s.value, 'related_name'));
        links.push({
          name: target.name,
          ...(to !== undefined && { to }),
          list: /^ManyToMany/.test(called),
          ...(back !== undefined && { back }),
        });
      }
      if (/^(?:ForeignKey|OneToOne)/.test(called)) columns.push(`${target.name}_id`);
      else if (!isLink) columns.push(target.name);
      continue;
    }
    if (called !== undefined && /^(?:relationship|Relationship)$/.test(called)) {
      const written = linked(source, firstOf(s.value));
      const said = linked(source, s.annotation);
      const to = written.to ?? said.to;
      const backref = named(s.value, 'backref');
      const back = textOf(source, named(s.value, 'back_populates') ?? backref ?? firstOf(backref));
      const one = named(s.value, 'uselist');
      links.push({
        name: target.name,
        ...(to !== undefined && { to }),
        list: said.list && !(one?.kind === 'const' && one.value === 'False'),
        ...(back !== undefined && { back }),
      });
      continue;
    }
    if (called !== undefined && COLUMN_CALL.test(called)) columns.push(target.name);
    else if (s.annotation !== undefined && typed !== 'ClassVar') {
      // `Mapped[list["Zamowienie"]]` without a call is a relation of SQLAlchemy 2.0
      const inner = s.annotation.kind === 'sub' ? s.annotation.index : undefined;
      const isRelation =
        orm === 'sqlalchemy' &&
        typed === 'Mapped' &&
        s.value === null &&
        inner !== undefined &&
        (inner.kind === 'string' || /^(?:list|List|set|Set)$/.test(lastName(inner) ?? '')) &&
        inner.kind !== 'name';
      if (isRelation) links.push({ name: target.name, ...linked(source, s.annotation) });
      else columns.push(target.name);
    }
  }
  return { columns, relations: links.map((l) => l.name), links };
}

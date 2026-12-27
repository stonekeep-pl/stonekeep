/**
 * Entities of Doctrine ORM, as Symfony and Sylius projects write them: classes whose properties carry
 * `#[ORM\Column]` (PHP attributes) or `@ORM\Column` (annotations in a docblock).
 *
 * The class and its properties come from the PHP parser of `flows`; the attributes and docblocks, which
 * that parser passes over, are read here from the text in front of each class and property. Nothing is
 * run. An entity is listed as the class with its properties, like an entity of TypeORM, with the name of
 * the table and of a column where the mapping says them: how a property becomes a column otherwise is
 * decided by a naming strategy in the configuration, which is not read.
 *
 * An entity gets the columns of its mapped parents, of its traits and of its embedded classes. A parent,
 * a trait or an embedded class that no file of the project defines (it lies in a package) is passed to
 * `skipped`, and so is a mapping written as PHP code (`loadMetadata`). A mapping in XML is read by
 * `doctrine-xml.ts` and joins the same classes; a mapping in YAML is named by `unsupported.ts`.
 */
import type { PhpClass, PhpExpr, PhpStmt } from '../flows/paths/php/ast.js';
import { parsePhp } from '../flows/paths/php/parser.js';
import { normalizeName } from '../normalize.js';
import { LineIndex } from '../text.js';
import { TimeUp, tick } from '../time-limit.js';
import { withComment, type NotChecked, type SchemaField } from '../types.js';
import { XmlRefused, isDoctrineXmlPath, readDoctrineXml } from './doctrine-xml.js';
import { classesOf, textOf, type Env } from './php-read.js';
import type { SourceFile } from './sql.js';

const NAMESPACE = 'Doctrine\\ORM\\Mapping';
const MARKS =
  /(?:#\[|@)\s*[\w\\]*\b(?:Entity|Embeddable|MappedSuperclass|Column)\b|\bfunction\s+loadMetadata\s*\(/;

/** Could the file map a class? Decided by its text alone, before it is parsed. */
export function looksLikeDoctrine(content: string): boolean {
  return content.includes(NAMESPACE) && MARKS.test(content);
}

/** A folder where a project of Symfony keeps its mapped classes. */
export const isEntityPath = (path: string): boolean => /(?:^|\/)(?:Entity|Entities)\//.test(path);

const HEAD =
  /\b(?:class|trait)\s+([\p{L}_][\p{L}\p{N}_]*)(?:\s+extends\s+\\?([\p{L}_][\p{L}\p{N}_\\]*))?/gu;
/** Classes and traits of a file that maps nothing, with what they extend: links between mapped classes. */
export function phpClassHeads(content: string): [name: string, base: string | undefined][] {
  return [...content.matchAll(HEAD)].flatMap((m) =>
    m[1] === undefined ? [] : [[m[1], m[2]?.split('\\').pop()] as [string, string | undefined]],
  );
}

/** A value of a mapping: a text, yes or no, a list, or a map. `undefined`: not fixed by the file. */
type Value = string | boolean | Value[] | Map<string, Value> | undefined;

/** One attribute or annotation: `Column(name: 'x', length: 11)`. */
interface Mark {
  name: string;
  named: Map<string, Value>;
  listed: Value[];
}

const MAX_DEPTH = 12;

/** Arguments of an annotation: `name="x", options={"comment": "y"}`. Never throws on any text. */
function annotationArguments(text: string): Pick<Mark, 'named' | 'listed'> {
  let at = 0;
  const space = (): void => {
    while (at < text.length && /[\s*,]/.test(text.charAt(at))) at++;
  };
  const word = (): string => /^[\w\\.:-]+/.exec(text.slice(at, at + 300))?.[0] ?? '';
  const value = (depth: number): Value => {
    tick();
    const ch = text.charAt(at);
    if (ch === '"') {
      let out = '';
      at++;
      while (at < text.length) {
        if (text.charAt(at) === '"') {
          if (text.charAt(at + 1) !== '"') break;
          at++;
        }
        out += text.charAt(at++);
      }
      at++;
      return out;
    }
    if (ch === '{') {
      at++;
      const inner = depth < MAX_DEPTH ? pairs('}', depth + 1) : { named: new Map(), listed: [] };
      // an unclosed or too deep list: the rest is not read
      if (depth >= MAX_DEPTH) at = text.length;
      return inner.named.size > 0 ? inner.named : inner.listed;
    }
    if (ch === '@') {
      // an annotation inside: `indexes={@ORM\Index(...)}`
      at++;
      at += word().length;
      space();
      if (text.charAt(at) === '(') {
        at++;
        if (depth < MAX_DEPTH) pairs(')', depth + 1);
        else at = text.length;
      }
      return undefined;
    }
    const found = word();
    if (found === '') {
      at++;
      return undefined;
    }
    at += found.length;
    if (found === 'true' || found === 'false') return found === 'true';
    return constant(found);
  };
  const pairs = (close: string, depth: number): Pick<Mark, 'named' | 'listed'> => {
    const named = new Map<string, Value>();
    const listed: Value[] = [];
    for (;;) {
      space();
      if (at >= text.length) break;
      if (text.charAt(at) === close) {
        at++;
        break;
      }
      const start = at;
      let key: Value;
      if (text.charAt(at) === '"') key = value(depth);
      else {
        key = word();
        at += key.length;
      }
      while (/\s/.test(text.charAt(at))) at++;
      const sign = text.charAt(at);
      if (typeof key === 'string' && key !== '' && (sign === '=' || sign === ':')) {
        at++;
        space();
        named.set(key, value(depth));
      } else {
        at = start;
        listed.push(value(depth));
      }
    }
    return { named, listed };
  };
  return pairs(')', 0);
}

/** `Types::DATE_IMMUTABLE` -> `date_immutable`, `Lekarz::class` -> `Lekarz`, `App\Entity\Lekarz` -> `Lekarz` */
function constant(written: string): string {
  const [owner = '', name] = written.split('::');
  if (name === undefined || name === 'class') return owner.split('\\').pop() ?? owner;
  return name.toLowerCase();
}

/** Annotations of a docblock, in order. Annotations inside another one are its arguments. */
function annotations(doc: string): { name: string; args: string }[] {
  const out: { name: string; args: string }[] = [];
  const text = doc.replace(/^\s*\/?\*+\/?/gm, ' ');
  const start = /@([\p{L}_\\][\p{L}\p{N}_\\]*)/gu;
  for (let m = start.exec(text); m; m = start.exec(text)) {
    tick();
    let at = start.lastIndex;
    while (text.charAt(at) === ' ') at++;
    if (text.charAt(at) !== '(') {
      out.push({ name: m[1] ?? '', args: '' });
      continue;
    }
    let depth = 0;
    let end = at;
    for (; end < text.length; end++) {
      const ch = text.charAt(end);
      if (ch === '"') {
        const close = text.indexOf('"', end + 1);
        end = close === -1 ? text.length : close;
      } else if (ch === '(') depth++;
      else if (ch === ')' && --depth === 0) break;
    }
    out.push({ name: m[1] ?? '', args: text.slice(at + 1, end + 1) });
    start.lastIndex = Math.min(text.length, end + 1);
  }
  return out;
}

/** What a PHP expression in an attribute stands for. */
function valueOf(expr: PhpExpr, env: Env, depth = 0): Value {
  tick();
  if (depth > MAX_DEPTH) return undefined;
  switch (expr.kind) {
    case 'const':
      if (/^(?:true|false)$/i.test(expr.name)) return expr.name.toLowerCase() === 'true';
      return expr.name;
    case 'name':
      return expr.name;
    case 'class_const':
      return expr.class.kind === 'name' ? constant(`${expr.class.name}::${expr.name}`) : undefined;
    case 'array': {
      const named = new Map<string, Value>();
      const listed: Value[] = [];
      for (const item of expr.items) {
        const key = item.key ? textOf(item.key, env) : undefined;
        if (key !== undefined) named.set(key, valueOf(item.value, env, depth + 1));
        else listed.push(valueOf(item.value, env, depth + 1));
      }
      return named.size > 0 ? named : listed;
    }
    default:
      return textOf(expr, env);
  }
}

/** `#[ORM\Id, ORM\Column(type: 'integer')]` without its brackets, as marks. Unreadable: nothing. */
function attributes(inner: string): Mark[] | undefined {
  const src = `<?php [${inner}\n];`;
  let body: PhpStmt[];
  try {
    body = parsePhp(src).body;
  } catch (error) {
    if (error instanceof TimeUp) throw error;
    return undefined;
  }
  const list = body[0]?.kind === 'expr' ? body[0].expr : undefined;
  if (list?.kind !== 'array') return undefined;
  const env: Env = {
    src,
    lines: new LineIndex(src),
    vars: new Map(),
    consts: new Map(),
    props: new Map(),
    className: '',
  };
  const out: Mark[] = [];
  for (const item of list.items) {
    const value = item.value;
    if (value.kind === 'name' || value.kind === 'const') {
      out.push({ name: value.name, named: new Map(), listed: [] });
      continue;
    }
    if (value.kind !== 'call' || value.callee.kind !== 'name') return undefined;
    const mark: Mark = { name: value.callee.name, named: new Map(), listed: [] };
    for (const arg of value.args) {
      if (arg.name !== undefined) mark.named.set(arg.name, valueOf(arg.value, env));
      else mark.listed.push(valueOf(arg.value, env));
    }
    out.push(mark);
  }
  return out;
}

/** Where an attribute group that opens at `open` (`#[`) closes. Texts in quotes are passed over. */
function groupEnd(src: string, open: number, limit: number): number {
  let depth = 0;
  for (let i = open; i < limit; i++) {
    tick();
    const ch = src.charAt(i);
    if (ch === "'" || ch === '"') {
      for (i++; i < limit && src.charAt(i) !== ch; i++) if (src.charAt(i) === '\\') i++;
    } else if (ch === '[') depth++;
    else if (ch === ']' && --depth === 0) return i;
  }
  return -1;
}

interface Lead {
  marks: Mark[];
  /** An attribute group that could not be read, and that names a column. */
  broken: boolean;
}

/** Names of the mapping as a file writes them: `ORM\Column`, `Column`, `\Doctrine\ORM\Mapping\Column`. */
class Names {
  private readonly prefixes = new Set<string>();
  private readonly direct = new Map<string, string>();
  constructor(body: readonly PhpStmt[]) {
    const collect = (stmts: readonly PhpStmt[]): void => {
      for (const s of stmts) {
        if (s.kind === 'namespace') collect(s.body);
        if (s.kind !== 'use') continue;
        for (const u of s.uses) {
          if (u.name === NAMESPACE) this.prefixes.add(u.alias);
          else if (u.name.startsWith(`${NAMESPACE}\\`))
            this.direct.set(u.alias, u.name.slice(NAMESPACE.length + 1));
        }
      }
    };
    collect(body);
  }
  /** `Column` for a name that means `Doctrine\ORM\Mapping\Column` here, else nothing. */
  short(written: string): string | undefined {
    const name = written.replace(/^\\/, '');
    if (name.startsWith(`${NAMESPACE}\\`)) return name.slice(NAMESPACE.length + 1);
    const parts = name.split('\\');
    if (parts.length === 2 && this.prefixes.has(parts[0] ?? '')) return parts[1];
    return parts.length === 1 ? this.direct.get(name) : undefined;
  }
}

/** The attributes and annotations that stand between `from` and `to`, in front of a class or a property. */
function leading(src: string, from: number, to: number, names: Names): Lead {
  const lead: Lead = { marks: [], broken: false };
  const add = (mark: Mark): void => {
    const name = names.short(mark.name);
    if (name !== undefined) lead.marks.push({ ...mark, name });
  };
  for (let i = Math.max(0, from); i < to; i++) {
    tick();
    if (src.startsWith('/*', i)) {
      const end = src.indexOf('*/', i + 2);
      const stop = end === -1 || end > to ? to : end + 2;
      if (src.startsWith('/**', i))
        for (const a of annotations(src.slice(i, stop)))
          add({ name: a.name, ...annotationArguments(a.args) });
      i = stop - 1;
    } else if (src.startsWith('//', i) || (src.charAt(i) === '#' && src.charAt(i + 1) !== '[')) {
      const end = src.indexOf('\n', i);
      i = end === -1 || end > to ? to : end;
    } else if (src.startsWith('#[', i)) {
      const end = groupEnd(src, i + 1, to);
      if (end === -1) break;
      const inner = src.slice(i + 2, end);
      const marks = attributes(inner);
      if (marks) for (const m of marks) add(m);
      else if (/\b(?:Column|Embedded|ManyToOne|OneToOne)\b/.test(inner)) lead.broken = true;
      i = end;
    } else if (src.charAt(i) === "'" || src.charAt(i) === '"') {
      // a default value of the property before: `= 'tekst #[nie atrybut]'`
      const quote = src.charAt(i);
      for (i++; i < to && src.charAt(i) !== quote; i++) if (src.charAt(i) === '\\') i++;
    }
  }
  return lead;
}

export interface Column {
  field: string;
  columnName?: string;
  rawType?: string;
  fullType?: string;
  references?: string;
  primaryKey?: true;
  comment?: string;
  location: { file: string; line: number };
}
interface Embed {
  property: string;
  target: string | undefined;
  /** `false`: no prefix. Missing: the name of the property and `_`. */
  prefix: string | false | undefined;
  line: number;
}
export interface ClassInfo {
  name: string;
  kind: 'entity' | 'part';
  table: string | undefined;
  schema: string | undefined;
  base: string | undefined;
  traits: { name: string; line: number }[];
  columns: Column[];
  embeds: Embed[];
  at: { file: string; line: number };
}

const text = (value: Value): string | undefined => (typeof value === 'string' ? value : undefined);
/** A name no table and no column has: one with a control character in it. */
// eslint-disable-next-line no-control-regex
const badName = (name: string | undefined): boolean => /[\u0000-\u001f\u007f]/.test(name ?? '');
const MAX_COMMENT = 500;
/** `?\DateTimeImmutable` -> `DateTimeImmutable`, `int|null` -> `int` */
function phpType(type: string | undefined): string | undefined {
  const first = type
    ?.split(/[|&]/)
    .map((t) => t.trim().replace(/^[?\\]+/, ''))
    .find((t) => t !== '' && t.toLowerCase() !== 'null');
  return first?.split('\\').pop();
}

function readFile(file: SourceFile, skipped: (what: NotChecked) => void): ClassInfo[] {
  const src = file.content;
  const tree = parsePhp(src);
  const names = new Names(tree.body);
  const lines = new LineIndex(src);
  const out: ClassInfo[] = [];
  // the text in front of a class starts where the statement before it ends
  const before = new Map<PhpClass, number>();
  const order = (stmts: readonly PhpStmt[], start: number): void => {
    let end = start;
    for (const s of stmts) {
      if (s.kind === 'class') before.set(s, end);
      if (s.kind === 'namespace') order(s.body, s.start);
      else end = s.end;
    }
  };
  order(tree.body, 0);

  for (const cls of classesOf(tree)) {
    tick();
    if (cls.name === '') continue;
    const at = { file: file.path, line: cls.line };
    const head = leading(src, before.get(cls) ?? cls.start, cls.start, names);
    const has = (lead: Lead, name: string): Mark | undefined =>
      lead.marks.find((m) => m.name === name);
    const table = has(head, 'Table');
    const tableName = text(table?.named.get('name') ?? table?.listed[0]);
    const schema = text(table?.named.get('schema') ?? table?.listed[1]);
    if (badName(tableName) || badName(schema))
      skipped({
        ...at,
        kind: 'statement',
        name: cls.name,
        what: `the name of the table of "${cls.name}", which has a control character in it; the entity is listed without it`,
      });
    const info: ClassInfo = {
      name: cls.name,
      kind: has(head, 'Entity') ? 'entity' : 'part',
      table: badName(tableName) ? undefined : tableName,
      schema: badName(schema) ? undefined : schema,
      base: cls.extends[0]?.split('\\').pop(),
      traits: [],
      columns: [],
      embeds: [],
      at,
    };
    const property = (name: string, type: string | undefined, lead: Lead, line: number): void => {
      const location = { file: file.path, line };
      if (lead.broken) {
        skipped({
          ...location,
          kind: 'column',
          name: cls.name,
          what: `the mapping of a property of "${cls.name}" that was not understood`,
        });
        return;
      }
      const column = has(lead, 'Column');
      const one = has(lead, 'ManyToOne') ?? has(lead, 'OneToOne');
      const embedded = has(lead, 'Embedded');
      if (embedded) {
        const prefix = embedded.named.get('columnPrefix') ?? embedded.listed[1];
        info.embeds.push({
          property: name,
          target: text(embedded.named.get('class') ?? embedded.listed[0]) ?? phpType(type),
          prefix: prefix === false ? false : text(prefix),
          line,
        });
        return;
      }
      const join = has(lead, 'JoinColumn');
      const written = text((column ?? join)?.named.get('name') ?? (column ?? join)?.listed[0]);
      if (badName(written)) {
        skipped({
          ...location,
          kind: 'column',
          name: cls.name,
          what: `a column of "${cls.name}.${name}" whose name has a control character in it; it was not read`,
        });
        return;
      }
      if (column) {
        const said = written;
        const rawType = text(column.named.get('type') ?? column.listed[1]) ?? phpType(type);
        const length = text(column.named.get('length') ?? column.listed[2]);
        const options = column.named.get('options');
        const comment = options instanceof Map ? text(options.get('comment')) : undefined;
        info.columns.push({
          field: name,
          ...(said !== undefined && said !== name ? { columnName: said } : {}),
          rawType: rawType ?? 'string',
          ...(length !== undefined && /^\d{1,9}$/.test(length)
            ? { fullType: `${rawType ?? 'string'}(${length})` }
            : {}),
          ...(has(lead, 'Id') ? { primaryKey: true as const } : {}),
          ...(comment !== undefined ? { comment: comment.slice(0, MAX_COMMENT) } : {}),
          location,
        });
        return;
      }
      // the side that holds the key; `mappedBy` marks the other one
      if (one && one.named.get('mappedBy') === undefined) {
        const target = text(one.named.get('targetEntity') ?? one.listed[0]) ?? phpType(type);
        info.columns.push({
          field: name,
          columnName: written ?? `${name}_id`,
          ...(target !== undefined ? { references: target.split('\\').pop() ?? target } : {}),
          ...(has(lead, 'Id') ? { primaryKey: true as const } : {}),
          location,
        });
      }
    };

    let end = cls.start;
    for (const m of cls.members) {
      tick();
      const from = end;
      end = m.end;
      if (m.member === 'use_trait') {
        for (const trait of m.traits ?? [m.name])
          info.traits.push({ name: trait.split('\\').pop() ?? trait, line: m.line });
      } else if (m.member === 'property') {
        const name = m.name.replace(/^\$/, '');
        const lead = leading(src, from, m.start, names);
        const nameAt = src.indexOf(`$${name}`, m.start);
        property(
          name,
          m.type,
          lead,
          nameAt === -1 || nameAt > m.end ? m.line : lines.lineAt(nameAt),
        );
      } else if (m.member === 'method' && m.name === '__construct') {
        // `public function __construct(#[ORM\Column] private string $email)`
        let paramEnd = m.start;
        for (const p of m.params ?? []) {
          const lead = leading(src, paramEnd, p.start, names);
          paramEnd = p.end;
          if (p.promoted !== undefined) property(p.name, p.type, lead, p.line);
        }
      } else if (m.member === 'method' && m.name === 'loadMetadata' && m.isStatic) {
        skipped({
          file: file.path,
          line: m.line,
          kind: 'statement',
          name: cls.name,
          what: `"${cls.name}" is mapped by PHP code (loadMetadata), which Stonekeep does not read; its columns were not read`,
        });
      }
    }
    out.push(info);
  }
  return out;
}

/** The class of that name that lies nearest to `file`: two bundles may each have an `Adres`. */
function nearest(found: readonly ClassInfo[] | undefined, file: string): ClassInfo | undefined {
  const shared = (other: string): number => {
    const [a, b] = [file.split('/'), other.split('/')];
    let n = 0;
    while (n < a.length && a[n] === b[n]) n++;
    return n;
  };
  return [...(found ?? [])].sort((x, y) => shared(y.at.file) - shared(x.at.file))[0];
}

/**
 * Parse classes mapped with attributes or annotations of Doctrine ORM. `plain` holds the classes and
 * traits of the PHP files that map nothing, each with what it extends. A file that cannot be parsed is
 * passed to `report`.
 */
export function parseDoctrine(
  files: readonly SourceFile[],
  report: (problem: string) => void = () => undefined,
  skipped: (what: NotChecked) => void = () => undefined,
  plain: ReadonlyMap<string, string | undefined> = new Map(),
): SchemaField[] {
  const byName = new Map<string, ClassInfo[]>();
  const all: ClassInfo[] = [];
  for (const file of files) {
    tick();
    let classes: ClassInfo[];
    try {
      classes = isDoctrineXmlPath(file.path)
        ? readDoctrineXml(file, skipped, plain)
        : readFile(file, skipped);
    } catch (error) {
      if (error instanceof TimeUp) throw error;
      if (error instanceof XmlRefused) {
        if (error.why === 'broken')
          report(
            `Could not parse ${file.path}: the XML is not well formed (line ${error.line}), so its mapping was not read`,
          );
        else
          skipped({
            file: file.path,
            line: error.line,
            kind: 'form',
            name: 'Doctrine XML mapping',
            what:
              error.why === 'doctype'
                ? 'a Doctrine XML mapping with a DOCTYPE or an entity of its own, which Stonekeep does not expand; the file was not read'
                : 'a Doctrine XML mapping nested too deep; the file was not read',
          });
        continue;
      }
      report(`Could not parse ${file.path}: the PHP is broken, so its entities were not read`);
      continue;
    }
    for (const c of classes) {
      all.push(c);
      byName.set(c.name, [...(byName.get(c.name) ?? []), c]);
    }
  }

  /** Classes that an entity takes columns from: they are no tables of their own. */
  const used = new Set<ClassInfo>();
  const said = new Set<string>();
  const missing = (cls: ClassInfo, line: number, name: string, what: string): void => {
    // a parent of several entities lacks its own parent once
    const key = `${cls.at.file}\n${line}\n${name}`;
    if (said.has(key)) return;
    said.add(key);
    skipped({ file: cls.at.file, line, kind: 'base', name, what });
  };

  /** Own columns, then those of the traits, the embedded classes and the parents. The nearer one wins. */
  const columnsOf = (cls: ClassInfo, root: ClassInfo, seen: Set<ClassInfo>): Column[] => {
    tick();
    if (seen.has(cls) || seen.size > 64) return [];
    seen.add(cls);
    if (cls !== root) used.add(cls);
    const out = [...cls.columns];
    const have = new Set(out.map((c) => c.field));
    const take = (more: readonly Column[]): void => {
      for (const c of more) {
        if (have.has(c.field)) continue;
        have.add(c.field);
        out.push(c);
      }
    };
    for (const e of cls.embeds) {
      const target = nearest(byName.get(e.target?.split('\\').pop() ?? ''), cls.at.file);
      if (!target) {
        missing(
          cls,
          e.line,
          e.target ?? e.property,
          `embedded class "${e.target ?? '?'}" of "${root.name}.${e.property}", which no file defines; its columns were not read`,
        );
        continue;
      }
      const prefix = e.prefix === false ? '' : (e.prefix ?? `${e.property}_`);
      take(
        columnsOf(target, root, new Set(seen)).map((c) => ({
          ...c,
          field: `${e.property}.${c.field}`,
          columnName: `${prefix}${c.columnName ?? c.field.split('.').pop() ?? c.field}`,
        })),
      );
    }
    for (const t of cls.traits) {
      const trait = nearest(byName.get(t.name), cls.at.file);
      if (trait) take(columnsOf(trait, root, seen));
      else if (!plain.has(t.name))
        missing(
          cls,
          t.line,
          t.name,
          `trait "${t.name}" of "${root.name}", which no file defines; the columns it may add were not read`,
        );
    }
    let base = cls.base;
    const passed = new Set<string>();
    while (base !== undefined && !passed.has(base)) {
      passed.add(base);
      // a parent may have the name of its child: `class Customer extends \Sylius\...\Customer`
      const parent = nearest(
        (byName.get(base) ?? []).filter((c) => c !== cls),
        cls.at.file,
      );
      if (parent) {
        take(columnsOf(parent, root, seen));
        break;
      }
      if (base === cls.name || !plain.has(base)) {
        missing(
          cls,
          cls.at.line,
          base,
          `base class "${base}" of "${root.name}", which no file defines; its columns were not read`,
        );
        break;
      }
      base = plain.get(base);
    }
    return out;
  };

  const fields: SchemaField[] = [];
  const emit = (cls: ClassInfo, columns: readonly Column[]): void => {
    for (const c of columns) {
      const field: SchemaField = {
        entity: cls.name,
        field: c.field,
        source: 'doctrine',
        location: c.location,
      };
      if (c.columnName !== undefined) field.columnName = c.columnName;
      if (cls.table !== undefined && cls.table !== cls.name) field.tableName = cls.table;
      if (cls.schema !== undefined) field.schema = cls.schema;
      if (c.rawType !== undefined) field.rawType = c.rawType;
      if (c.fullType !== undefined) field.fullType = c.fullType;
      if (c.references !== undefined) field.references = c.references;
      if (c.primaryKey) field.primaryKey = true;
      fields.push(withComment(field, c.comment));
    }
  };
  const entities = all.filter((c) => c.kind === 'entity');
  for (const cls of entities) emit(cls, columnsOf(cls, cls, new Set()));
  // a mapped parent, a trait or an embeddable that no entity of the files uses: its columns are not lost
  for (const cls of all)
    if (cls.kind === 'part' && !used.has(cls) && cls.columns.length + cls.embeds.length > 0)
      emit(cls, columnsOf(cls, cls, new Set()));
  return fields;
}

const PHP_MARKS = new Set(['src', 'config', 'Entity', 'Entities']);
const SCRIPT_MARKS = new Set([
  'src',
  'db',
  'database',
  'drizzle',
  'schema',
  'app',
  'lib',
  'server',
]);

/** The folder of the project a mapped class belongs to: what stands above `src/` or `config/`, or above the class. */
function projectOf(file: string): string {
  const parts = file.split('/');
  // `config/doctrine/Klient.orm.xml`, `src/Resources/config/doctrine/Klient.orm.xml`; `db/schema.ts`
  // a project of Python has no folder that says where it starts: its SQL may lie anywhere beside it
  if (/\.py$/i.test(file)) return '';
  const marks = /\.php$|\.xml$/i.test(file) ? PHP_MARKS : SCRIPT_MARKS;
  const found = parts.findIndex((p) => marks.has(p));
  return parts.slice(0, found !== -1 ? found : parts.length - 1).join('/');
}

/**
 * A project of Doctrine or of Drizzle has its tables twice: in the code, and in the SQL that made them
 * (its migrations, a dump). The SQL says what the database has, so its fields stay exactly as they are, and a property
 * that maps a column the SQL of the same project has is left out. The entities add what the SQL does not
 * know: a column no migration made yet, a project without any SQL. So a project that was read from its
 * SQL before keeps every field it had, under the same name, and the commands that work on the database
 * keep matching them. Names are compared as the usual naming strategies make them (`dataUrodzenia`,
 * `data_urodzenia`).
 */
export function withoutEntityDoubles(fields: readonly SchemaField[]): SchemaField[] {
  const inCode = (f: SchemaField): boolean =>
    f.source === 'doctrine' ||
    f.source === 'drizzle' ||
    f.source === 'django' ||
    f.source === 'sqlalchemy';
  if (!fields.some(inCode)) return [...fields];
  const inSql = new Map<string, string[]>();
  for (const f of fields) {
    if (f.source !== 'sql') continue;
    const key = `${normalizeName(f.entity)}\n${normalizeName(f.field)}`;
    const files = inSql.get(key);
    if (files) files.push(f.location.file);
    else inSql.set(key, [f.location.file]);
  }
  return fields.filter((f) => {
    if (!inCode(f)) return true;
    const leaf = f.field.split('.').pop() ?? f.field;
    const files = inSql.get(
      `${normalizeName(f.tableName ?? f.entity)}\n${normalizeName(f.columnName ?? leaf)}`,
    );
    if (!files) return true;
    const project = projectOf(f.location.file);
    return !files.some((file) => project === '' || file.startsWith(`${project}/`));
  });
}

/**
 * Schemas of Mongoose: `new Schema({ email: String, adres: { ulica: String } }, { timestamps: true })`.
 *
 * Read from the text of one file; nothing is run and no other file is opened. A schema is listed under the
 * name of its model (`mongoose.model('Klient', klientSchema)`), a field under its path in the document:
 * `adres.ulica`, `zgody[].rodzaj` for a list of documents, `grafik.*.od` for the values of a map. A schema
 * that another schema of the file uses by its variable is listed where it is used. `_id` and `__v`, which
 * Mongoose adds by itself, are not listed; `createdAt` and `updatedAt` of `timestamps` are, under the names
 * the options give them.
 *
 * What the file does not fix in its own text is passed to `skipped` with its line and never guessed: a
 * spread, fields from a variable or a function (`new Schema(pola)`, `schema.add(pola)`), a plugin, a key made
 * at run time, a schema that comes from another file, a model whose name is no text. A schema that no model
 * of the file names is listed under the name of its variable (or of the file, when it has none), and said.
 * Classes of `@nestjs/mongoose` are another form, which is named and not read (see `unsupported.ts`).
 */
import { LineIndex } from '../text.js';
import { tick } from '../time-limit.js';
import type { NotChecked, SchemaField } from '../types.js';
import { codeOnly, propOf, readJsArguments, type JsNode, type JsObject } from './js-literal.js';
import type { SourceFile } from './sql.js';

const MENTIONS = /['"]mongoose['"]|\bmongoose\s*\./;
const NEW_SCHEMA = /\bnew\s+(?:[A-Za-z_$][\w$]*\s*\.\s*)?Schema\b|(?:^|[^\w$])model\s*[<(]/;
/** Could the file define schemas of Mongoose? It names the package and makes a `Schema` or a model. */
export function looksLikeMongoose(content: string): boolean {
  return MENTIONS.test(content) && NEW_SCHEMA.test(content);
}

const MAX_DEPTH = 16;
const IDENT = String.raw`[A-Za-z_$][\w$]*`;
/** `String`, `Schema.Types.ObjectId`, `mongoose.Schema.Types.Mixed`, `mongoose.Types.Decimal128`. */
const TYPE_NAME = new RegExp(
  String.raw`^(?:(?:${IDENT}\s*\.\s*)*(?:Schema\s*\.\s*)?(?:Types\s*\.\s*|SchemaTypes\s*\.\s*))?(String|Number|Date|Boolean|Buffer|Map|BigInt|Object|Array|Mixed|ObjectId|Decimal128|UUID|Double|Int32|Subdocument|DocumentArray)$`,
);
const SCHEMA_CALL = new RegExp(String.raw`\bnew\s+(?:${IDENT}\s*\.\s*)?Schema\b`, 'g');
const ASSIGNED = new RegExp(
  String.raw`(?:^|[;{}\n])\s*(?:export\s+)?(?:const|let|var)\s+(${IDENT})\s*(?::[^=;\n]{0,200})?=\s*$`,
);
const MODEL_CALL = new RegExp(String.raw`(?:^|[^\w$])model\s*(?=[<(])`, 'g');
const METHOD_CALL = new RegExp(
  String.raw`\b(${IDENT})\s*\.\s*(add|plugin|discriminator)\s*(?=[<(])`,
  'g',
);

interface Found {
  path: string;
  type?: string;
  list?: true;
  ref?: string;
  offset: number;
}
interface SchemaDef {
  /** A statement of its own: nothing holds the schema. */
  lone?: boolean;
  /** The variable it is kept in. */
  name?: string;
  offset: number;
  end: number;
  fields: Found[];
  collection?: string;
  /** Listed inside another schema, or under a model. */
  used: boolean;
}

/** Behind `<...>` of TypeScript, at the `(` of the call; -1 when there is none. */
function callOpen(code: string, from: number): number {
  let i = from;
  while (/\s/.test(code.charAt(i))) i++;
  if (code.charAt(i) === '<') {
    let depth = 0;
    for (; i < code.length; i++) {
      tick();
      const ch = code.charAt(i);
      if (ch === '<') depth++;
      else if (ch === '>' && code.charAt(i - 1) !== '=' && --depth === 0) break;
      else if (ch === ';') return -1;
    }
    i++;
    while (/\s/.test(code.charAt(i))) i++;
  }
  return code.charAt(i) === '(' ? i : -1;
}

export function parseMongoose(
  files: readonly SourceFile[],
  report: (problem: string) => void = () => undefined,
  skipped: (what: NotChecked) => void = () => undefined,
): SchemaField[] {
  const out: SchemaField[] = [];
  for (const file of files) {
    try {
      readFile(file, out, skipped);
    } catch (error) {
      if (!(error instanceof RangeError)) throw error;
      report(`Could not parse ${file.path}: it is nested too deep, so its schemas were not read`);
    }
  }
  return out;
}

function readFile(file: SourceFile, out: SchemaField[], skipped: (what: NotChecked) => void): void {
  const text = file.content;
  const code = codeOnly(text);
  const lines = new LineIndex(text);
  const noted = new Set<string>();
  const skip = (offset: number, kind: NotChecked['kind'], what: string, name?: string): void => {
    const line = lines.lineAt(offset);
    if (noted.has(`${line}`)) return;
    noted.add(`${line}`);
    skipped({ file: file.path, line, kind, ...(name !== undefined ? { name } : {}), what });
  };

  const byName = new Map<string, SchemaDef>();
  const defs: SchemaDef[] = [];
  /** The schema an expression stands for: a variable of this file, or `new Schema(...)` written in place. */
  const schemaOf = (node: JsNode): SchemaDef | undefined => {
    if (node.kind !== 'other') return undefined;
    const known = byName.get(node.text);
    if (known) return known;
    return defs.find((d) => d.offset === node.start);
  };

  const typeName = (node: JsNode): string | undefined =>
    node.kind === 'string'
      ? TYPE_NAME.exec(node.value)?.[1]
      : node.kind === 'other'
        ? TYPE_NAME.exec(node.text)?.[1]
        : undefined;

  /** The fields of an object of definitions, below `prefix`. */
  const fieldsOf = (node: JsObject, prefix: string, depth: number, into: Found[]): void => {
    for (const at of node.spreads)
      skip(
        at,
        'reference',
        'fields spread into a Mongoose schema from a variable; they were not read',
      );
    for (const prop of node.props) {
      tick();
      if (prop.method === true) continue;
      if (prop.computed === true) {
        skip(prop.keyOffset, 'line', 'a field of a Mongoose schema whose name is made at run time');
        continue;
      }
      define(prop.value, `${prefix}${prop.key}`, prop.keyOffset, depth, into);
    }
  };
  /** Fields of another schema, below `prefix`. */
  const embed = (def: SchemaDef, prefix: string, into: Found[]): void => {
    def.used = true;
    for (const f of def.fields) into.push({ ...f, path: `${prefix}${f.path}` });
  };
  /** One field: what its value declares. */
  const define = (
    value: JsNode,
    path: string,
    offset: number,
    depth: number,
    into: Found[],
  ): void => {
    if (depth > MAX_DEPTH) {
      skip(offset, 'deep', 'fields of a Mongoose schema that are nested too deep to list');
      return;
    }
    const leaf = (extra: Partial<Found> = {}): void => {
      into.push({ path, offset, ...extra });
    };
    const named = typeName(value);
    if (named !== undefined) {
      leaf({ type: named });
      return;
    }
    const schema = schemaOf(value);
    if (schema) {
      embed(schema, `${path}.`, into);
      return;
    }
    if (value.kind === 'array') {
      const [item] = value.items;
      if (!item) {
        leaf({ list: true });
        return;
      }
      listOf(item, path, offset, depth, into);
      return;
    }
    if (value.kind === 'object') {
      const type = propOf(value, 'type');
      // `type: { type: String }` is a field called `type`; any other `type` says what this field is
      const declares = type !== undefined && !(type.kind === 'object' && propOf(type, 'type'));
      if (!declares) {
        if (value.props.length === 0 && value.spreads.length === 0) {
          leaf({ type: 'Mixed' });
          return;
        }
        fieldsOf(value, `${path}.`, depth + 1, into);
        return;
      }
      const ref = propOf(value, 'ref');
      const refTo = ref?.kind === 'string' ? { ref: ref.value } : {};
      const of = propOf(value, 'of');
      if (typeName(type) === 'Map' && of !== undefined && typeName(of) === undefined) {
        const before = into.length;
        define(of, `${path}.*`, offset, depth + 1, into);
        // the values are documents: their fields stand for the map
        if (into.length > before && into.slice(before).some((f) => f.path !== `${path}.*`)) return;
        into.length = before;
        leaf({ type: 'Map' });
        return;
      }
      const typed = typeName(type);
      if (typed !== undefined) {
        leaf({ type: typed, ...refTo });
        return;
      }
      if (type.kind === 'array') {
        const [item] = type.items;
        if (!item) {
          leaf({ list: true });
          return;
        }
        listOf(item, path, offset, depth, into, refTo);
        return;
      }
      if (type.kind === 'object') {
        if (type.props.length === 0 && type.spreads.length === 0) {
          leaf({ type: 'Mixed' });
          return;
        }
        fieldsOf(type, `${path}.`, depth + 1, into);
        return;
      }
      const inner = schemaOf(type);
      if (inner) {
        embed(inner, `${path}.`, into);
        return;
      }
      unknown(type, offset);
      leaf(refTo);
      return;
    }
    unknown(value, offset);
    leaf();
  };
  /** `[String]`, `[{ rodzaj: String }]`, `[adresSchema]`, `[{ type: ObjectId, ref: 'Produkt' }]`. */
  const listOf = (
    item: JsNode,
    path: string,
    offset: number,
    depth: number,
    into: Found[],
    extra: Partial<Found> = {},
  ): void => {
    const named = typeName(item);
    if (named !== undefined) {
      into.push({ path, offset, type: named, list: true, ...extra });
      return;
    }
    const schema = schemaOf(item);
    if (schema) {
      embed(schema, `${path}[].`, into);
      return;
    }
    if (item.kind === 'object') {
      const type = propOf(item, 'type');
      const declares = type !== undefined && !(type.kind === 'object' && propOf(type, 'type'));
      if (!declares) {
        if (item.props.length === 0 && item.spreads.length === 0) {
          into.push({ path, offset, type: 'Mixed', list: true, ...extra });
          return;
        }
        fieldsOf(item, `${path}[].`, depth + 1, into);
        return;
      }
      const before = into.length;
      define(item, path, offset, depth + 1, into);
      // a list of one typed value is one field; a list of documents has the fields of the document
      for (const f of into.slice(before)) {
        if (f.path === path) f.list = true;
        else f.path = `${path}[]${f.path.slice(path.length)}`;
      }
      return;
    }
    if (item.kind === 'array') {
      into.push({ path, offset, list: true, ...extra });
      return;
    }
    unknown(item, offset);
    into.push({ path, offset, list: true, ...extra });
  };
  /** A value that is no type and no schema of this file: the field is listed, what is below it is not known. */
  const unknown = (node: JsNode, offset: number): void => {
    if (node.kind !== 'other' || !new RegExp(`^${IDENT}$`).test(node.text)) return;
    skip(
      offset,
      'reference',
      `a field of a Mongoose schema whose type "${node.text}" this file does not define; what is below it was not read`,
      node.text,
    );
  };

  const timestamps = (options: JsNode | undefined, def: SchemaDef): void => {
    if (options?.kind !== 'object') return;
    const collection = propOf(options, 'collection');
    if (collection?.kind === 'string') def.collection = collection.value;
    const stamps = propOf(options, 'timestamps');
    if (!stamps) return;
    const at = options.props.find((p) => p.key === 'timestamps')?.keyOffset ?? options.start;
    const add = (path: string): void => {
      if (!def.fields.some((f) => f.path === path))
        def.fields.push({ path, type: 'Date', offset: at });
    };
    if (stamps.kind === 'other' && stamps.text === 'true') {
      add('createdAt');
      add('updatedAt');
    } else if (stamps.kind === 'object') {
      for (const usual of ['createdAt', 'updatedAt']) {
        const named = propOf(stamps, usual);
        if (named === undefined || (named.kind === 'other' && named.text === 'true')) add(usual);
        else if (named.kind === 'string') add(named.value);
        else if (!(named.kind === 'other' && named.text === 'false'))
          skip(at, 'line', 'a name of a timestamp of a Mongoose schema that is made at run time');
      }
    } else if (!(stamps.kind === 'other' && stamps.text === 'false'))
      skip(at, 'line', 'the timestamps of a Mongoose schema, which a variable decides about');
  };

  // Every `new Schema(...)`, the inner ones first: a schema written inside another is known when the outer is read.
  const calls: { offset: number; open: number }[] = [];
  for (const m of code.matchAll(SCHEMA_CALL)) {
    tick();
    const open = callOpen(code, m.index + m[0].length);
    if (open !== -1) calls.push({ offset: m.index, open });
  }
  const read = calls.map((c) => ({ ...c, ...readJsArguments(text, c.open) }));
  // an inner call ends before the outer one does
  for (const call of [...read].sort((a, b) => a.end - b.end)) {
    const [fields, options] = call.args;
    const name = ASSIGNED.exec(code.slice(Math.max(0, call.offset - 400), call.offset))?.[1];
    // `new Schema({...});` as a statement of its own: the schema is made and thrown away
    const lone =
      /(?:^|[;}])\s*$/.test(code.slice(Math.max(0, call.offset - 400), call.offset)) &&
      /^\s*(?:;|$)/.test(code.slice(call.end, call.end + 400));
    const def: SchemaDef = {
      ...(name !== undefined ? { name } : {}),
      ...(lone ? { lone } : {}),
      offset: call.offset,
      end: call.end,
      fields: [],
      used: false,
    };
    if (fields?.kind === 'object') fieldsOf(fields, '', 0, def.fields);
    else if (fields !== undefined)
      skip(
        call.offset,
        'reference',
        'a Mongoose schema whose fields come from a variable or a function; they were not read',
        name,
      );
    timestamps(options, def);
    defs.push(def);
    if (name !== undefined) byName.set(name, def);
  }
  // a schema written inside the arguments of another is a part of it
  for (const def of defs)
    if (defs.some((outer) => outer !== def && outer.offset < def.offset && def.end <= outer.end))
      def.used = true;

  // `schema.add({...})`, `schema.plugin(...)`, in the order of the file
  const entities: { name: string; def: SchemaDef; offset: number; collection?: string }[] = [];
  for (const m of code.matchAll(METHOD_CALL)) {
    tick();
    const [, owner = '', method = ''] = m;
    const open = callOpen(code, m.index + m[0].length);
    if (open === -1) continue;
    const { args } = readJsArguments(text, open);
    const def = byName.get(owner);
    if (method === 'discriminator') {
      const [named, schema] = args;
      const inner = schema && schemaOf(schema);
      if (!inner) continue; // not of Mongoose, or its schema is not in this file
      if (named?.kind === 'string') {
        inner.used = true;
        entities.push({ name: named.value, def: inner, offset: m.index });
      } else
        skip(
          m.index,
          'line',
          'a discriminator of Mongoose whose name is made at run time',
          inner.name,
        );
      continue;
    }
    if (!def) continue;
    if (method === 'plugin') {
      skip(
        m.index,
        'reference',
        `a plugin of the Mongoose schema "${owner}"; the fields it may add were not read`,
        owner,
      );
      continue;
    }
    const [added, prefix] = args;
    const below = prefix?.kind === 'string' ? `${prefix.value}.` : '';
    const inner = added && schemaOf(added);
    if (added?.kind === 'object') fieldsOf(added, below, 0, def.fields);
    else if (inner) embed(inner, below, def.fields);
    else
      skip(
        m.index,
        'reference',
        `fields added to the Mongoose schema "${owner}" from a variable; they were not read`,
        owner,
      );
  }

  for (const m of code.matchAll(MODEL_CALL)) {
    tick();
    const open = callOpen(code, m.index + m[0].length);
    if (open === -1) continue;
    const { args } = readJsArguments(text, open);
    const [named, schema, collection] = args;
    if (!schema) continue; // `mongoose.model('Klient')` only asks for a model
    const def = schemaOf(schema);
    const at = m.index + m[0].indexOf('model');
    if (!def) {
      if (named?.kind === 'string')
        skip(
          at,
          'reference',
          `the Mongoose model "${named.value}": its schema is not written in this file, so its fields were not read`,
          named.value,
        );
      continue;
    }
    if (named?.kind !== 'string') {
      skip(at, 'line', 'a Mongoose model whose name is made at run time', def.name);
      continue;
    }
    def.used = true;
    entities.push({
      name: named.value,
      def,
      offset: at,
      ...(collection?.kind === 'string' ? { collection: collection.value } : {}),
    });
  }

  // what no model and no other schema of the file uses: its fields are not lost
  const stem = (file.path.split('/').pop() ?? file.path)
    .replace(/\.[cm]?[jt]sx?$/i, '')
    .replace(/\.(?:schema|model)$/i, '');
  for (const def of defs) {
    if (def.used || def.fields.length === 0) continue;
    if (def.lone === true) {
      skip(
        def.offset,
        'form',
        'a Mongoose schema that is made and not kept: no variable, model or export holds it, so its fields were not listed',
      );
      continue;
    }
    const name = def.name ?? (stem.length > 0 ? stem : 'schema');
    skip(
      def.offset,
      'reference',
      `the Mongoose schema "${name}": no model of this file names it, so it is listed under the name of its ${def.name !== undefined ? 'variable' : 'file'}`,
      name,
    );
    entities.push({ name, def, offset: def.offset });
  }

  entities.sort((a, b) => a.def.offset - b.def.offset || a.offset - b.offset);
  for (const entity of entities) {
    const seen = new Set<string>();
    const table = entity.collection ?? entity.def.collection;
    const lastOf = new Map(entity.def.fields.map((f) => [f.path, f]));
    for (const f of entity.def.fields) {
      // the last definition of a path counts, as in Mongoose; the first place keeps the order
      if (seen.has(f.path)) continue;
      seen.add(f.path);
      const last = lastOf.get(f.path) ?? f;
      const field: SchemaField = {
        entity: entity.name,
        field: f.path,
        source: 'mongoose',
        location: { file: file.path, line: lines.lineAt(last.offset) },
      };
      if (last.type !== undefined) field.rawType = last.type;
      if (last.list === true && last.type !== undefined) field.fullType = `${last.type}[]`;
      if (last.ref !== undefined) field.references = last.ref;
      if (table !== undefined) field.tableName = table;
      out.push(field);
    }
  }
}

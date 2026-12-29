import {
  LineCounter,
  isAlias,
  isMap,
  isScalar,
  isSeq,
  parseAllDocuments,
  type Document,
  type Node,
  type YAMLMap,
} from 'yaml';
import { TimeUp, tick } from '../time-limit.js';
import { withComment, type NotChecked, type SchemaField, type SourceKind } from '../types.js';
import type { SourceFile } from './sql.js';

const MAX_DEPTH = 10;
/** Upper bound on emitted fields per file, so aliases that fan out cannot exhaust memory. */
const MAX_FIELDS = 50_000;
const HTTP_METHODS = new Set(['get', 'put', 'post', 'delete', 'options', 'head', 'patch', 'trace']);
/** Text that makes a file worth a warning when it does not parse: it was meant to be a schema. */
const SCHEMA_HINT = /["']?(?:openapi|swagger|\$schema)["']?\s*:/;

type Kind = Extract<SourceKind, 'json-schema' | 'openapi'>;

/** What the parser may ask for and has to tell. */
export interface SchemaOptions {
  /** Text of another file of the project (path relative to the scan root), for `$ref`. */
  load?: (path: string) => string | undefined;
  skipped?: (what: NotChecked) => void;
}

interface Walker {
  doc: Document.Parsed;
  file: string;
  source: Kind;
  lines: LineCounter;
  out: SchemaField[];
  options: SchemaOptions;
  /** Nodes already walked for a place (`Entity.path`), so that a cycle of references ends. */
  walked: Map<string, Set<YAMLMap>>;
  /** Schemas of other files that already have their entry. */
  seen: Set<string>;
  /** Documents of other files, by path. */
  others: Map<string, Walker | undefined>;
  /** Shared parameters that some operation uses. */
  used: Set<string>;
}

function skip(w: Walker, node: unknown, about: Omit<NotChecked, 'file' | 'line'>): void {
  w.options.skipped?.({ file: w.file, line: lineOf(w, node), ...about });
}

interface Target {
  w: Walker;
  node: YAMLMap;
  /** Last step of the reference, or the file name: what people call this schema. */
  name: string;
  key: string;
  external: boolean;
}

/** The map a `$ref` of `node` points to. A target outside the project is said, not guessed. */
function follow(w: Walker, node: YAMLMap): Target | undefined {
  const ref = getString(w, node, '$ref');
  if (ref === undefined) return undefined;
  const [path = '', fragment = ''] = ref.split('#');
  const outside = (): undefined => {
    skip(w, node, {
      kind: 'reference',
      what: 'a reference to a schema that is not in the scanned files',
    });
    return undefined;
  };
  let target: Walker | undefined = w;
  if (path.length > 0) {
    if (/^[a-z][a-z0-9+.-]*:|\\/i.test(path) || path.startsWith('/')) {
      outside();
      return;
    }
    const at: string[] = [...w.file.split('/').slice(0, -1)];
    for (const part of path.split('/')) {
      if (part === '..') {
        if (at.length === 0) {
          outside();
          return;
        }
        at.pop();
      } else if (part !== '.' && part.length > 0) at.push(part);
    }
    const file = at.join('/');
    if (!w.others.has(file)) {
      const text = w.options.load?.(file);
      const lines = new LineCounter();
      const doc =
        text === undefined
          ? undefined
          : (
              parseAllDocuments(text, {
                lineCounter: lines,
                uniqueKeys: false,
              }) as Document.Parsed[]
            )[0];
      w.others.set(file, doc && doc.errors.length === 0 ? { ...w, doc, file, lines } : undefined);
    }
    target = w.others.get(file);
    if (!target) {
      outside();
      return;
    }
  }
  const steps = fragment
    .split('/')
    .filter((s) => s.length > 0)
    .map((s) => decodeURIComponent(s).replace(/~1/g, '/').replace(/~0/g, '~'));
  let found: unknown = target.doc.contents;
  for (const step of steps) {
    const here: unknown = deref(target, found);
    found = isMap(here) ? get(target, here, step) : isSeq(here) ? here.get(step, true) : undefined;
  }
  found = deref(target, found);
  if (!isMap(found)) {
    outside();
    return;
  }
  return {
    w: target,
    node: found,
    name: steps.at(-1) ?? stem(target.file),
    key: `${target.file}#${steps.join('/')}`,
    external: path.length > 0,
  };
}

/** A schema kept in another file belongs to no list of this one, so it is walked where it is used. */
function walkExternal(w: Walker, node: YAMLMap, entity?: string): void {
  if (getString(w, node, '$ref')?.startsWith('#') !== false) return;
  const target = follow(w, node);
  if (!target || w.seen.has(`${entity ?? ''}=${target.key}`)) return;
  w.seen.add(`${entity ?? ''}=${target.key}`);
  walkSchema(target.w, target.node, entity ?? target.name, '', 0);
}

/** Value of `key`, with a YAML alias (`*name`) replaced by the node it points to. */
function get(w: Walker, map: YAMLMap, key: string): unknown {
  return deref(w, map.get(key, true));
}

function deref(w: Walker, node: unknown): unknown {
  return isAlias(node) ? node.resolve(w.doc) : node;
}

function getMap(w: Walker, map: YAMLMap, key: string): YAMLMap | undefined {
  const v = get(w, map, key);
  return isMap(v) ? v : undefined;
}

function getString(w: Walker, map: YAMLMap, key: string): string | undefined {
  const v = get(w, map, key);
  if (isScalar(v) && typeof v.value === 'string') return v.value;
  if (isSeq(v)) {
    // JSON Schema allows `type: ["string", "null"]`.
    for (const raw of v.items) {
      const item = deref(w, raw);
      if (isScalar(item) && typeof item.value === 'string' && item.value !== 'null')
        return item.value;
    }
  }
  return undefined;
}

function keyName(key: unknown): string | undefined {
  if (isScalar(key) && (typeof key.value === 'string' || typeof key.value === 'number')) {
    return String(key.value);
  }
  return undefined;
}

function offsetOf(node: unknown): number {
  const range = (node as Node | null)?.range;
  return range ? range[0] : 0;
}

function lineOf(w: Walker, node: unknown): number {
  return Math.max(1, w.lines.linePos(offsetOf(node)).line);
}

const COMBINATORS = ['allOf', 'oneOf', 'anyOf'] as const;
/** Parts that add fields to the same object under a condition. */
const CONDITIONS = ['if', 'then', 'else'] as const;

/** Does the schema describe an object with fields of its own? */
function hasFields(w: Walker, node: YAMLMap): boolean {
  return (
    getMap(w, node, 'properties') !== undefined ||
    getMap(w, node, 'patternProperties') !== undefined ||
    getMap(w, node, 'additionalProperties')?.has('properties') === true ||
    COMBINATORS.some((k) => isSeq(get(w, node, k)))
  );
}

/** `type`, or the type of the one real option: `anyOf: [{ type: string }, { type: 'null' }]`. */
/**
 * Set only in the build of the page `podglad.html` (packages/site/podglad/buduj.mjs), which has no room for the
 * validators of MongoDB: there such a file is what it was before 0.11, a JSON without a schema.
 */
declare const STONEKEEP_PAGE: true | undefined;

/** `type`, or `bsonType` of a validator of MongoDB (`$jsonSchema`), which has both. */
const declared = (w: Walker, node: YAMLMap): string | undefined =>
  getString(w, node, 'type') ??
  (typeof STONEKEEP_PAGE === 'undefined' ? getString(w, node, 'bsonType') : undefined);

function typeOf(w: Walker, node: YAMLMap): { type?: string; format?: string } {
  const type = declared(w, node);
  const format = getString(w, node, 'format');
  if (type !== undefined) return { type, ...(format !== undefined ? { format } : {}) };
  for (const key of COMBINATORS) {
    const list = get(w, node, key);
    if (!isSeq(list)) continue;
    for (const raw of list.items) {
      const option = deref(w, raw);
      const found = isMap(option) ? typeOf(w, option) : {};
      if (found.type !== undefined && found.type !== 'null') return found;
    }
  }
  // the name of a referenced schema says what it is: `$ref: .../Adres`
  const named = /([A-Za-z_]\w*)$/.exec(getString(w, node, '$ref') ?? '')?.[1];
  return named !== undefined ? { type: named } : {};
}

function walkSchema(w: Walker, node: YAMLMap, entity: string, prefix: string, depth: number): void {
  if (depth > MAX_DEPTH || w.out.length >= MAX_FIELDS) {
    skip(w, node, {
      kind: 'deep',
      name: entity,
      what: `fields of "${entity}" that are nested too deep or too many to list`,
    });
    return;
  }
  tick();
  const place = `${entity}.${prefix}`;
  const walked = w.walked.get(place) ?? new Set();
  if (walked.has(node)) return;
  w.walked.set(place, walked.add(node));
  walkExternal(w, node);

  for (const combinator of COMBINATORS) {
    const list = get(w, node, combinator);
    if (!isSeq(list)) continue;
    for (const raw of list.items) {
      const item = deref(w, raw);
      if (!isMap(item)) continue;
      walkSchema(w, item, entity, prefix, depth + 1);
      // `allOf` takes over the fields of the other schema; the options of `oneOf` are listed there
      const target = combinator === 'allOf' && item.has('$ref') ? follow(w, item) : undefined;
      if (target) walkSchema(target.w, target.node, entity, prefix, depth + 1);
    }
  }
  for (const key of CONDITIONS) {
    const part = getMap(w, node, key);
    if (part) walkSchema(w, part, entity, prefix, depth + 1);
  }
  const dependent = getMap(w, node, 'dependentSchemas');
  for (const pair of dependent?.items ?? []) {
    const part = deref(w, pair.value);
    if (isMap(part)) walkSchema(w, part, entity, prefix, depth + 1);
  }
  // a map: the keys are data, the values have fields
  const values = [
    getMap(w, node, 'additionalProperties'),
    ...(getMap(w, node, 'patternProperties')?.items ?? []).map((pair) => deref(w, pair.value)),
  ];
  for (const value of values)
    if (isMap(value)) walkSchema(w, value, entity, prefix ? `${prefix}.*` : '*', depth + 1);

  // a schema that is itself an array of objects, e.g. a response body listing users
  if (getMap(w, node, 'properties') === undefined && declared(w, node) === 'array') {
    for (const items of itemsOf(w, node))
      walkSchema(w, items, entity, prefix ? `${prefix}[]` : '', depth + 1);
    return;
  }

  const properties = getMap(w, node, 'properties');
  if (!properties) return;
  for (const pair of properties.items) {
    const name = keyName(pair.key);
    const prop = deref(w, pair.value);
    if (name === undefined || name.length === 0 || !isMap(prop)) continue;
    const path = prefix ? `${prefix}.${name}` : name;
    const items = itemsOf(w, prop);
    const before = w.out.length;
    if (hasFields(w, prop)) walkSchema(w, prop, entity, path, depth + 1);
    else walkExternal(w, prop);
    for (const item of items) {
      if (hasFields(w, item)) walkSchema(w, item, entity, `${path}[]`, depth + 1);
      else walkExternal(w, item);
    }
    // fields of another schema got its own name; only fields below this one replace it
    if (w.out.slice(before).some((f) => f.entity === entity && f.field.startsWith(path))) continue;

    const own = typeOf(w, prop);
    const inner = items[0] ? typeOf(w, items[0]) : {};
    const field: SchemaField = {
      entity,
      field: path,
      source: w.source,
      location: { file: w.file, line: lineOf(w, pair.key) },
    };
    const rawType = inner.type ?? own.type;
    if (rawType !== undefined) field.rawType = rawType;
    // an array of texts: recognition reads the element, the question about an answer sees the list
    if (own.type === 'array' && inner.type !== undefined) field.fullType = `${inner.type}[]`;
    const format = own.format ?? inner.format;
    if (format !== undefined) field.format = format;
    w.out.push(
      withComment(field, getString(w, prop, 'title') ?? getString(w, prop, 'description')),
    );
  }
}

/** Schemas of the elements: `items`, or the positions of a tuple. */
function itemsOf(w: Walker, node: YAMLMap): YAMLMap[] {
  return ['items', 'prefixItems'].flatMap((key) => {
    const found = get(w, node, key);
    const list = isSeq(found) ? found.items.map((i) => deref(w, i)) : [found];
    return list.filter((i): i is YAMLMap => isMap(i));
  });
}

function walkNamedSchemas(w: Walker, container: YAMLMap | undefined): void {
  if (!container) return;
  for (const pair of container.items) {
    const name = keyName(pair.key);
    const value = deref(w, pair.value);
    if (name === undefined || name.length === 0 || !isMap(value)) continue;
    if (value.has('$ref')) walkExternal(w, value, name);
    else walkSchema(w, value, name, '', 0);
  }
}

/** `parameters:` of a path or an operation: one field per parameter, `<in>.<name>`. */
function walkParameters(w: Walker, owner: YAMLMap, entity: string): void {
  const list = get(w, owner, 'parameters');
  if (!isSeq(list)) return;
  for (const raw of list.items) {
    let param = deref(w, raw);
    if (!isMap(param)) continue;
    const target = follow(w, param);
    if (target) {
      w.used.add(target.key);
      param = target.node;
    }
    if (!isMap(param)) continue;
    walkParameter(w, param, entity);
  }
}

function walkParameter(w: Walker, param: YAMLMap, entity: string): void {
  {
    const name = getString(w, param, 'name');
    const where = getString(w, param, 'in');
    if (name === undefined || name.length === 0 || where === undefined) return;
    const schema = getMap(w, param, 'schema');
    if (where === 'body') {
      // Swagger 2 request body
      if (schema) walkSchema(w, schema, entity, 'request', 0);
      return;
    }
    const field: SchemaField = {
      entity,
      field: `${where}.${name}`,
      source: w.source,
      location: { file: w.file, line: lineOf(w, param) },
    };
    const rawType =
      (schema ? getString(w, schema, 'type') : undefined) ?? getString(w, param, 'type');
    if (rawType !== undefined) field.rawType = rawType;
    const format =
      (schema ? getString(w, schema, 'format') : undefined) ?? getString(w, param, 'format');
    if (format !== undefined) field.format = format;
    w.out.push(field);
  }
}

/** Schemas under `content.<media type>.schema` (OpenAPI 3) or `schema` (Swagger 2). */
function walkBody(w: Walker, body: YAMLMap | undefined, entity: string, prefix: string): void {
  if (!body) return;
  const direct = getMap(w, body, 'schema');
  if (direct) walkSchema(w, direct, entity, prefix, 0);
  const content = getMap(w, body, 'content');
  if (!content) return;
  const seen = new Set<string>();
  for (const pair of content.items) {
    const media = deref(w, pair.value);
    const schema = isMap(media) ? getMap(w, media, 'schema') : undefined;
    if (!schema) continue;
    // the same body is often declared for several media types: report each field once
    const before = w.out.length;
    walkSchema(w, schema, entity, prefix, 0);
    const added = w.out.splice(before);
    for (const f of added) {
      if (seen.has(f.field)) continue;
      seen.add(f.field);
      w.out.push(f);
    }
  }
}

/** Inline schemas of `paths`: parameters, request bodies and responses of every operation. */
function walkPaths(w: Walker, paths: YAMLMap | undefined): void {
  if (!paths) return;
  for (const pathPair of paths.items) {
    const route = keyName(pathPair.key);
    const item = deref(w, pathPair.value);
    if (route === undefined || !isMap(item)) continue;
    for (const opPair of item.items) {
      const method = keyName(opPair.key)?.toLowerCase();
      const op = deref(w, opPair.value);
      if (method === undefined || !HTTP_METHODS.has(method) || !isMap(op)) continue;
      const entity = `${method.toUpperCase()} ${route}`;
      walkParameters(w, item, entity);
      walkParameters(w, op, entity);
      walkBody(w, getMap(w, op, 'requestBody'), entity, 'request');
      for (const callback of getMap(w, op, 'callbacks')?.items ?? []) {
        const inner = deref(w, callback.value);
        if (isMap(inner)) walkPaths(w, inner);
      }
      const responses = getMap(w, op, 'responses');
      if (!responses) continue;
      for (const resPair of responses.items) {
        const status = keyName(resPair.key);
        const response = deref(w, resPair.value);
        if (status !== undefined && isMap(response))
          walkBody(w, response, entity, `response.${status}`);
      }
    }
  }
}

function stem(path: string): string {
  const base = path.split('/').pop() ?? path;
  return base.replace(/\.(json|ya?ml)$/i, '').replace(/\.schema$/i, '');
}

export const JSON_TYPE = /^(?:string|number|integer|boolean|object|array|null)$/;
/** `properties` without `$schema` and `type`: a schema when every entry describes a value. */
function looksLikeFields(w: Walker, root: YAMLMap): boolean {
  const items = getMap(w, root, 'properties')?.items ?? [];
  return (
    items.length > 0 &&
    items.every((pair) => {
      const prop = deref(w, pair.value);
      if (!isMap(prop)) return false;
      return (
        JSON_TYPE.test(getString(w, prop, 'type') ?? '') || prop.has('$ref') || hasFields(w, prop)
      );
    })
  );
}

function parseOne(w: Walker): void {
  // the first statement of the function: only there does the build of the page take it for a constant
  const WHOLE = typeof STONEKEEP_PAGE === 'undefined';
  const root = w.doc.contents;
  if (!isMap(root)) return;

  if (['openapi', 'swagger', 'asyncapi'].some((key) => get(w, root, key) !== undefined)) {
    w.source = 'openapi';
    const components = getMap(w, root, 'components');
    walkNamedSchemas(w, components ? getMap(w, components, 'schemas') : undefined);
    walkNamedSchemas(w, getMap(w, root, 'definitions'));
    walkPaths(w, getMap(w, root, 'paths'));
    walkPaths(w, getMap(w, root, 'webhooks'));
    // shared parts: OpenAPI 3 keeps them under `components`, Swagger 2 at the root
    const shared = components ?? root;
    for (const [key, prefix] of [
      ['requestBodies', 'request'],
      ['responses', 'response'],
    ] as const)
      for (const pair of getMap(w, shared, key)?.items ?? []) {
        const name = keyName(pair.key);
        const body = deref(w, pair.value);
        if (name !== undefined && isMap(body)) walkBody(w, body, name, prefix);
      }
    const parameters = getMap(w, shared, 'parameters');
    for (const pair of parameters?.items ?? []) {
      const name = keyName(pair.key);
      const param = deref(w, pair.value);
      const key = `${w.file}#${components ? 'components/' : ''}parameters/${name ?? ''}`;
      if (isMap(param) && !w.used.has(key)) walkParameter(w, param, 'parameters');
    }
    return;
  }

  // a validator of MongoDB kept as a file: `{ "$jsonSchema": {...} }`, alone or as the body of `collMod` / `create`
  const validator = WHOLE
    ? (getMap(w, root, '$jsonSchema') ??
      getMap(w, getMap(w, root, 'validator') ?? root, '$jsonSchema'))
    : undefined;
  if (WHOLE && validator) {
    w.source = 'json-schema';
    const collection =
      getString(w, root, 'collMod') ??
      getString(w, root, 'create') ??
      getString(w, validator, 'title');
    const fromFile = stem(w.file).replace(/\.validator$/i, '');
    walkSchema(w, validator, collection ?? (fromFile.length > 0 ? fromFile : 'schema'), '', 0);
    return;
  }

  const schemaUri = getString(w, root, '$schema');
  const isJsonSchema =
    (schemaUri !== undefined && /json-schema/i.test(schemaUri)) ||
    (getMap(w, root, 'properties') !== undefined &&
      (getString(w, root, 'type') === 'object' ||
        getString(w, root, '$id') !== undefined ||
        looksLikeFields(w, root))) ||
    (getString(w, root, 'type') === 'array' && itemsOf(w, root).some((i) => hasFields(w, i)));
  if (!isJsonSchema) return;

  w.source = 'json-schema';
  const title = getString(w, root, 'title');
  const id = getString(w, root, '$id');
  const named = title ?? (id !== undefined ? stem(id.replace(/[#?].*$/, '')) : stem(w.file));
  const entity = named.length > 0 ? named : stem(w.file) || 'schema';
  walkSchema(w, root, entity, '', 0);
  walkNamedSchemas(w, getMap(w, root, 'definitions'));
  walkNamedSchemas(w, getMap(w, root, '$defs'));
}

/**
 * A `$jsonSchema` taken out of a script of MongoDB: `text` is the object alone, on the lines it has in the file. An
 * object literal of JavaScript with plain values is a flow mapping of YAML; one that is more than that (a variable,
 * a spread, a regular expression) does not parse, and the caller names it. Undefined: not read.
 */
export function parseValidator(
  file: string,
  text: string,
  entity: string,
  options: SchemaOptions = {},
): SchemaField[] | undefined {
  const lines = new LineCounter();
  let doc: Document.Parsed | undefined;
  try {
    const parsed = parseAllDocuments(text, { lineCounter: lines, uniqueKeys: false });
    doc = Array.isArray(parsed) && parsed.length === 1 ? parsed[0] : undefined;
  } catch (error) {
    if (error instanceof TimeUp) throw error;
    return undefined;
  }
  if (!doc || doc.errors.length > 0 || !isMap(doc.contents)) return undefined;
  const out: SchemaField[] = [];
  const w: Walker = {
    doc,
    file,
    source: 'json-schema',
    lines,
    out,
    options,
    walked: new Map(),
    seen: new Set(),
    others: new Map(),
    used: new Set(),
  };
  try {
    walkSchema(w, doc.contents, entity, '', 0);
  } catch (error) {
    if (error instanceof TimeUp) throw error;
    return undefined;
  }
  return out;
}

/** Without one of these words `parseOne` finds nothing in a document, whatever else is in it. */
const SCHEMA_WORDS = /openapi|swagger|asyncapi|\$schema|properties|[iI]tems|\\[ux]/;
export const mayBeSchema = (text: string): boolean => SCHEMA_WORDS.test(text);

/**
 * Detect and parse JSON Schema and OpenAPI/Swagger documents (JSON or YAML, one or several
 * documents per file). Files that are neither (e.g. package.json, CI configs) yield no fields.
 *
 * `report` receives a message (file path only) when a file that declares itself a schema
 * cannot be parsed, so the caller knows its fields are missing from the result.
 */
export function parseSchemaDocument(
  file: SourceFile,
  report: (problem: string) => void = () => {},
  options: SchemaOptions = {},
): SchemaField[] {
  const lines = new LineCounter();
  let docs: Document.Parsed[];
  try {
    const parsed = parseAllDocuments(file.content, { lineCounter: lines, uniqueKeys: false });
    docs = Array.isArray(parsed) ? parsed : [];
  } catch {
    if (SCHEMA_HINT.test(file.content)) report(`Could not parse ${file.path}`);
    return [];
  }
  const out: SchemaField[] = [];
  let broken = false;
  for (const doc of docs) {
    if (doc.errors.length > 0) {
      broken = true;
      continue;
    }
    try {
      parseOne({
        doc,
        file: file.path,
        source: 'json-schema',
        lines,
        out,
        options,
        walked: new Map(),
        seen: new Set(),
        others: new Map(),
        used: new Set(),
      });
    } catch (error) {
      if (error instanceof TimeUp) throw error;
      // e.g. an alias that points nowhere
      broken = true;
    }
  }
  if (broken && SCHEMA_HINT.test(file.content))
    report(`Could not parse ${file.path}: it has syntax errors, so its fields were not read`);
  return out;
}

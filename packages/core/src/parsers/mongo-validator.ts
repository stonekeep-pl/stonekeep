/**
 * Validators of MongoDB written in scripts: `db.createCollection('klienci', { validator: { $jsonSchema: {...} } })`
 * and `db.runCommand({ collMod: 'klienci', validator: { $jsonSchema: {...} } })`, in a script of mongosh, a
 * playground (`.mongodb`) or a migration.
 *
 * The collection is the one the call names with a text; the fields are those of the schema, read by the reader of
 * JSON Schema (`schema.ts`) from the literal as it stands in the file. A later validator replaces the earlier one in
 * the database, but the documents keep their fields, so the fields of all validators of a collection are listed.
 * Nothing is run. A validator or a schema kept in a variable of the same file (`const v = { $jsonSchema: ... }`) is
 * read where it is used. Passed to `skipped` with its line: a collection whose name is no text, a part of a schema
 * that is no literal (a variable from elsewhere, a spread, a call), a `$jsonSchema` that no call of the file gives
 * to a collection, and a collection made without a validator, whose fields no file says.
 */
import { LineIndex } from '../text.js';
import { tick } from '../time-limit.js';
import type { NotChecked, SchemaField } from '../types.js';
import {
  codeOnly,
  readJsArguments,
  readJsValue,
  skipToken,
  type JsNode,
  type JsObject,
} from './js-literal.js';
import { parseValidator, type SchemaOptions } from './schema.js';
import type { SourceFile } from './sql.js';

/** A playground or a script of mongosh by its name; other scripts are looked at where schemas lie. */
export const isMongoScriptPath = (path: string): boolean =>
  /\.(?:mongodb|mongosh)(?:\.[cm]?js)?$/i.test(path);
export const looksLikeMongoValidator = (content: string): boolean =>
  content.includes('$jsonSchema') || /\bcreateCollection\s*\(/.test(content);

const IDENT = String.raw`[A-Za-z_$][\w$]*`;
const ONE_IDENT = new RegExp(`^${IDENT}$`);
const SCHEMA_KEY = /(["'`]?)\$jsonSchema\1\s*:/g;
const CREATE = /\bcreateCollection\s*(?=\()/g;
const COLL_MOD = /(["'`]?)collMod\1\s*:/g;
const VALIDATOR_KEY = new RegExp(String.raw`(["'\x60]?)validator\1\s*:\s*(${IDENT})\s*[,}]`, 'g');
const HELD = new RegExp(
  String.raw`(?:const|let|var)\s+(${IDENT})\s*(?::[^=;\n]{0,200})?=\s*(?=\{)`,
  'g',
);
const PLAIN = /^(?:-?\d+(?:\.\d+)?(?:e[+-]?\d+)?|true|false|null)$/i;
/**
 * What a value is for the fields of a schema: a schema itself, a map or a list of schemas, or nothing of the kind
 * (`pattern`, `default`, `enum`). Where a schema is expected, a value that is no literal hides fields.
 */
type Part = 'schema' | 'map' | 'list' | 'other';
const BELOW: Readonly<Record<string, Part>> = {
  properties: 'map',
  patternProperties: 'map',
  dependentSchemas: 'map',
  items: 'schema',
  additionalProperties: 'schema',
  if: 'schema',
  then: 'schema',
  else: 'schema',
  allOf: 'list',
  anyOf: 'list',
  oneOf: 'list',
  prefixItems: 'list',
};

/** The same text with its comments as blanks; strings stay, because a key may stand in quotes. */
function withoutComments(text: string): string {
  let out = '';
  let i = 0;
  while (i < text.length) {
    tick();
    const ch = text.charAt(i);
    const next = text.charAt(i + 1);
    // brackets are passed one sign at a time, so that comments inside them are found
    if (ch === '(' || ch === '[' || ch === '{') {
      out += ch;
      i++;
      continue;
    }
    const end = skipToken(text, i);
    const comment = ch === '/' && (next === '/' || next === '*');
    out += comment ? text.slice(i, end).replace(/[^\n]/g, ' ') : text.slice(i, end);
    i = end;
  }
  return out;
}

/**
 * The literal as JSON, every key on the line it has in the file. `hidden` gets the places where fields may stand
 * and no literal does: a spread, a variable, a call.
 */
function toJson(
  root: JsObject,
  lineAt: (offset: number) => number,
  hidden: (offset: number) => void,
): string {
  let out = '';
  let line = 1;
  const put = (text: string, offset: number): void => {
    const wanted = lineAt(offset);
    if (wanted > line) {
      out += '\n'.repeat(wanted - line);
      line = wanted;
    }
    out += text;
  };
  const write = (node: JsNode, part: Part, depth: number): void => {
    tick();
    if (node.kind === 'string') put(JSON.stringify(node.value), node.start);
    else if (node.kind === 'array' && depth < 60) {
      put('[', node.start);
      node.items.forEach((item, i) => {
        if (i > 0) out += ',';
        // `items: [a, b]` and `allOf: [a, b]` hold schemas
        write(item, part === 'other' ? 'other' : 'schema', depth + 1);
      });
      out += ']';
    } else if (node.kind === 'object' && depth < 60) {
      put('{', node.start);
      if (part !== 'other') for (const at of node.spreads) hidden(at);
      let first = true;
      for (const prop of node.props) {
        if (prop.method === true) continue;
        if (prop.computed === true) {
          if (part === 'map') hidden(prop.keyOffset);
          continue;
        }
        if (!first) out += ',';
        first = false;
        put(`${JSON.stringify(prop.key)}:`, prop.keyOffset);
        const below =
          part === 'map' ? 'schema' : part === 'schema' ? (BELOW[prop.key] ?? 'other') : 'other';
        write(prop.value, below, depth + 1);
      }
      out += '}';
    } else if (node.kind === 'other' && PLAIN.test(node.text)) put(node.text, node.start);
    else {
      // a pattern or a default made by code says nothing about fields; a schema made by code hides them
      if (part !== 'other') hidden(node.start);
      put(part === 'other' ? 'null' : part === 'list' ? '[]' : '{}', node.start);
    }
  };
  write(root, 'schema', 0);
  return out;
}

interface Owner {
  offset: number;
  end: number;
  name: string | undefined;
}

export function parseMongoValidators(
  files: readonly SourceFile[],
  skipped: (what: NotChecked) => void = () => undefined,
  options: SchemaOptions = {},
): SchemaField[] {
  const out: SchemaField[] = [];
  const listed = new Set<string>();
  for (const file of files) {
    const text = file.content;
    const code = codeOnly(text);
    const plain = withoutComments(text);
    const lines = new LineIndex(text);
    const noted = new Set<number>();
    const skip = (offset: number, kind: NotChecked['kind'], what: string, name?: string): void => {
      const line = lines.lineAt(offset);
      if (noted.has(line)) return;
      noted.add(line);
      skipped({ file: file.path, line, kind, ...(name !== undefined ? { name } : {}), what });
    };
    /** `const name = {`: the literals that the variables of this file hold, by name and by place. */
    const held = [...code.matchAll(HELD)].map((m) => ({
      name: m[1] ?? '',
      open: m.index + m[0].length,
    }));
    const heldBy = (name: string): JsObject | undefined => {
      const found = held.find((h) => h.name === name);
      const node = found && readJsValue(text, found.open);
      return node?.kind === 'object' ? node : undefined;
    };

    const creates: Owner[] = [...code.matchAll(CREATE)].map((m) => {
      tick();
      const { args, end } = readJsArguments(text, m.index + m[0].length);
      const [named] = args;
      return { offset: m.index, end, name: named?.kind === 'string' ? named.value : undefined };
    });
    const mods: Owner[] = [...plain.matchAll(COLL_MOD)]
      .filter((m) => m[1] !== '' || code.charAt(m.index) === 'c')
      .map((m) => {
        const value = readJsValue(text, m.index + m[0].length);
        return {
          offset: m.index,
          end: m.index,
          name: value.kind === 'string' ? value.value : undefined,
        };
      });
    /** The call that takes what stands at `at`: `createCollection(...)` around it, or `collMod` a little before it. */
    const ownerAt = (at: number): Owner | undefined =>
      creates.filter((c) => c.offset < at && at < c.end).at(-1) ??
      mods
        .filter(
          (c) => c.offset < at && at - c.offset < 400 && !code.slice(c.offset, at).includes(';'),
        )
        .at(-1);
    /** `validator: name` inside a call: the validator is a variable. */
    const uses = [...plain.matchAll(VALIDATOR_KEY)]
      .filter((m) => m[1] !== '' || code.charAt(m.index) === 'v')
      .map((m) => ({ offset: m.index, name: m[2] ?? '' }));

    const withSchema = new Set<Owner>();
    const keys = [...plain.matchAll(SCHEMA_KEY)]
      // a key in quotes is a string for `codeOnly`; one inside a longer string is no key
      .filter((m) => m[1] !== '' || code.charAt(m.index) === '$');
    for (const m of keys) {
      tick();
      const at = m.index;
      let value = readJsValue(text, at + m[0].length);
      if (value.kind === 'other' && ONE_IDENT.test(value.text)) value = heldBy(value.text) ?? value;
      // the validator may itself be kept in a variable that a call names
      let owner = ownerAt(at);
      if (!owner) {
        const holder = held.filter((h) => h.open < at && at - h.open < 40).at(-1)?.name;
        const use = holder === undefined ? undefined : uses.find((u) => u.name === holder);
        owner = use && ownerAt(use.offset);
      }
      if (!owner) {
        skip(
          at,
          'reference',
          'a $jsonSchema that no call of this file gives to a collection; its fields were not read',
        );
        continue;
      }
      withSchema.add(owner);
      if (owner.name === undefined) {
        skip(
          owner.offset,
          'line',
          'a $jsonSchema of a collection whose name is made at run time; its fields were not read',
        );
        continue;
      }
      const name = owner.name;
      const unread = (offset: number): void => {
        skip(
          offset,
          'reference',
          `a part of the $jsonSchema of the collection "${name}" that is no literal (a variable, a spread or a call); the fields it may hold were not read`,
          name,
        );
      };
      if (value.kind !== 'object') {
        unread(at);
        continue;
      }
      const fields = parseValidator(
        file.path,
        toJson(value, (o) => lines.lineAt(o), unread),
        name,
        options,
      );
      if (!fields) {
        unread(at);
        continue;
      }
      for (const field of fields) {
        const key = `${field.entity}\n${field.field}`;
        if (listed.has(key)) continue;
        listed.add(key);
        out.push(field);
      }
    }
    for (const call of creates) {
      if (withSchema.has(call) || call.name === undefined) continue;
      // `capped`, `timeseries` and the like say nothing about fields either
      skip(
        call.offset,
        'reference',
        `the collection "${call.name}" of MongoDB is made without a $jsonSchema in this file, so its fields were not read`,
        call.name,
      );
    }
  }
  return out;
}

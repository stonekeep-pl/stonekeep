/**
 * Is a file that is too large to parse a schema? The same question that `parseSchemaDocument` asks of a small
 * one, answered from the first three levels of keys while the file is read piece by piece: a version under
 * `openapi`, a JSON Schema under `$schema`, or `properties` in which every entry describes a value.
 */
import { JSON_TYPE } from './schema.js';

/** Enough for a key and for the values that count. */
const MAX_TEXT = 300;
const VERSION = /^\d+(?:\.\d+)*(?:-[\w.]+)?$/;
const API_PARTS = ['components', 'definitions', 'paths', 'webhooks', 'parameters'];
const COMBINATORS = ['allOf', 'oneOf', 'anyOf'];
const FIELDS = ['properties', 'patternProperties', ...COMBINATORS];
const JSON_PARTS = [...FIELDS, 'additionalProperties', 'items', 'definitions', '$defs'];

type Kind = 'map' | 'list' | 'text';

/** What the keys of one document say. */
class Marks {
  private readonly root = new Map<string, { kind: Kind; text: string }>();
  private field: { isMap: boolean; isGood: boolean } | undefined;
  private good = 0;
  private others = 0;
  private hasMap = false;
  private hasItems = false;

  /** `path`: the keys from outside in, at most three. A list adds none. */
  mark(path: readonly string[], kind: Kind, text = ''): void {
    const [key = '', second = '', third] = path;
    if (second === '') {
      this.close();
      // `type: ["object", "null"]`: the texts of a list come under its key
      const old = this.root.get(key);
      if (old?.kind !== 'list' || kind !== 'text' || text === 'null')
        this.root.set(key, { kind, text });
      else old.text ||= text;
    } else if (key === 'items' && FIELDS.includes(second)) this.hasItems = true;
    else if (key !== 'properties') return;
    else if (third === undefined) {
      this.close();
      this.field = { isMap: kind === 'map', isGood: false };
      this.hasMap ||= kind === 'map';
    } else if (this.field)
      this.field.isGood ||=
        third === 'type'
          ? kind === 'text' && JSON_TYPE.test(text)
          : third === '$ref' || (kind !== 'text' && FIELDS.includes(third));
  }

  private close(): void {
    if (this.field?.isMap && this.field.isGood) this.good++;
    else if (this.field) this.others++;
    this.field = undefined;
  }

  private has(keys: readonly string[]): boolean {
    return keys.some((k) => this.root.has(k) && this.root.get(k)?.kind !== 'text');
  }

  /** `isEnd`: nothing more comes that could show another entry of `properties`. */
  isSchema(isEnd: boolean): boolean {
    const text = (key: string): string => this.root.get(key)?.text ?? '';
    if (
      ['openapi', 'swagger', 'asyncapi'].some((k) => VERSION.test(text(k))) &&
      this.has(API_PARTS)
    )
      return true;
    if (/json-schema/i.test(text('$schema')) && this.has(JSON_PARTS)) return true;
    if (this.hasMap && (text('type') === 'object' || text('$id') !== '')) return true;
    if (this.hasItems && text('type') === 'array') return true;
    if (!isEnd) return false;
    this.close();
    return this.good > 0 && this.others === 0;
  }
}

/** Takes a text in pieces. */
interface Reader {
  /** True as soon as the marks of a schema are seen. */
  add(text: string): boolean;
  end(): boolean;
}

/** Containers that are told apart. What lies deeper is only counted. */
const MAX_STACK = 12;

class JsonReader implements Reader {
  private readonly marks = new Marks();
  private readonly stack: { isList: boolean; key: string }[] = [];
  private deeper = 0;
  private roots = 0;
  private value: string | undefined;
  private isInText = false;
  private isEscaped = false;

  add(text: string): boolean {
    let backslash = -1;
    for (let i = 0; i < text.length; i++) {
      if (this.isInText) {
        if (this.isEscaped) {
          this.isEscaped = false;
          continue;
        }
        const quote = text.indexOf('"', i);
        const end = quote < 0 ? text.length : quote;
        if (backslash < i) backslash = text.indexOf('\\', i);
        if (backslash < 0) backslash = text.length;
        const to = Math.min(end, backslash);
        this.keep(text, i, to);
        i = to;
        if (backslash < end) this.isEscaped = true;
        else if (quote >= 0) this.isInText = false;
        continue;
      }
      const c = text.charAt(i);
      if (c === '"') {
        this.isInText = true;
        this.value = '';
      } else if (c === '{' || c === '[') this.open(c === '[');
      else if (c === '}' || c === ']') {
        this.told();
        if (this.deeper > 0) this.deeper--;
        else this.stack.pop();
      } else if (c === ',') this.told();
      else if (c === ':') {
        const top = this.stack.at(-1);
        if (top && this.deeper === 0) top.key = this.value ?? '';
        this.value = undefined;
      } else if (c > ' ') this.keep(text, i, i + 1);
    }
    return this.roots === 1 && this.marks.isSchema(false);
  }

  end(): boolean {
    return this.roots === 1 && this.marks.isSchema(true);
  }

  private keep(text: string, from: number, to: number): void {
    const { value = '' } = this;
    if (value.length < MAX_TEXT)
      this.value = value + text.slice(from, Math.min(to, from + MAX_TEXT));
  }

  private open(isList: boolean): void {
    if (this.stack.length === 0) this.roots++;
    else this.mark(isList ? 'list' : 'map');
    this.value = undefined;
    if (this.deeper > 0 || this.stack.length === MAX_STACK) this.deeper++;
    else this.stack.push({ isList, key: '' });
  }

  private told(): void {
    if (this.value !== undefined) this.mark('text', this.value);
    this.value = undefined;
  }

  private mark(kind: Kind, text?: string): void {
    if (this.deeper > 0 || this.stack[0]?.isList !== false) return;
    const path = this.stack.flatMap((x) => (x.isList ? [] : [x.key]));
    if (path.length <= 3) this.marks.mark(path, kind, text);
  }
}

class YamlReader implements Reader {
  private marks = new Marks();
  private stack: { indent: number; key: string }[] = [];
  /** A text in lines of its own, `|`: whatever is indented more belongs to it. */
  private block: number | undefined;
  private rest = '';
  private isCut = false;

  add(text: string): boolean {
    const lines = (this.rest + text).split('\n');
    this.rest = lines.pop() ?? '';
    for (const line of lines) {
      const isRest = this.isCut;
      this.isCut = false;
      if (!isRest && this.line(line)) return true;
    }
    // of a line that is longer than a piece only the beginning matters
    if (this.isCut) this.rest = '';
    else if (this.rest.length > 2 * MAX_TEXT) {
      const isSeen = this.line(this.rest);
      this.isCut = true;
      this.rest = '';
      if (isSeen) return true;
    }
    return this.marks.isSchema(false);
  }

  end(): boolean {
    if (!this.isCut) this.line(this.rest);
    return this.marks.isSchema(true);
  }

  /** True when a document ends here and was a schema. */
  private line(whole: string): boolean {
    const line = whole.slice(0, 2 * MAX_TEXT);
    if (/^(?:---|\.\.\.)(?:\s|$)/.test(line)) {
      const isSchema = this.marks.isSchema(true);
      [this.marks, this.stack, this.block] = [new Marks(), [], undefined];
      return isSchema;
    }
    const indented = line.trimStart();
    if (indented === '' || indented.startsWith('#')) return false;
    const [dashes = ''] = /^(?:-\s+)*/.exec(indented) ?? [];
    let indent = line.length - indented.length;
    if (this.block !== undefined && indent > this.block) return false;
    this.block = undefined;
    indent += dashes.length;
    while ((this.stack.at(-1)?.indent ?? -1) >= indent) this.stack.pop();
    if (this.stack.length === 3) return false;
    const body = indented.slice(dashes.length);
    const found =
      /^(["'])(.*?)\1\s*:(?:\s+|$)/.exec(body) ?? /^()([^"'{}[\],\s].*?):(?:\s+|$)/.exec(body);
    // the keys of a list at the top are no keys of the document
    if (!found || (this.stack.length === 0 && indent > 0)) return false;
    const key = found[2] ?? '';
    this.stack.push({ indent, key });
    this.told(
      this.stack.map((x) => x.key),
      dashes !== '',
      body
        .slice(found[0].length)
        .replace(/^[&!]\S*\s*/, '')
        .replace(/(?:^|\s+)#.*$/, '')
        .trim(),
    );
    if (/^[|>]/.test(body.slice(found[0].length))) this.block = indent;
    return false;
  }

  private told(path: string[], isInList: boolean, value: string): void {
    const kind =
      value === '' || /^[{*]/.test(value) ? 'map' : value.startsWith('[') ? 'list' : 'text';
    const isField = path.length === 2 && path[0] === 'properties';
    if (isField && isInList) this.marks.mark(path, 'list');
    else if (kind === 'text') this.marks.mark(path, 'text', value.replace(/^(["'])(.*)\1$/, '$2'));
    else this.marks.mark(path, kind, kind === 'list' ? /\w+/.exec(value)?.[0] : '');
    // the rest of it on the same line: `email: { type: string }`
    if (value.startsWith('{') && path.length < 3) {
      const json = new FlowReader(path, this.marks);
      json.add(value);
    }
  }
}

/** `{ type: string, format: email }` in a line of YAML, one level of it. */
class FlowReader {
  constructor(
    private readonly path: readonly string[],
    private readonly marks: Marks,
  ) {}

  add(value: string): void {
    const inner = value.slice(1).replace(/\}\s*$/, '');
    for (const m of inner.matchAll(/(?:^|,)\s*["']?([\w$-]+)["']?\s*:\s*(\{[^{}]*\}|[^,{}]*)/g)) {
      const [, key = '', text = ''] = m;
      const path = [...this.path, key];
      const isMap = text.startsWith('{');
      this.marks.mark(path, isMap ? 'map' : 'text', text.trim().replace(/^(["'])(.*)\1$/, '$2'));
      if (isMap && path.length < 3) new FlowReader(path, this.marks).add(text);
    }
  }
}

/** Reads a JSON or YAML file in pieces and says whether it is a schema by the marks of the parsers. */
export function schemaMarks(): Reader {
  let reader: Reader | undefined;
  return {
    add(text) {
      const start = reader ? text : text.replace(/^(?:ï»¿|ÿþ|þÿ)/, '').trimStart();
      if (start === '') return false;
      reader ??= /^[{[]/.test(start) ? new JsonReader() : new YamlReader();
      return reader.add(start);
    },
    end: () => reader?.end() ?? false,
  };
}

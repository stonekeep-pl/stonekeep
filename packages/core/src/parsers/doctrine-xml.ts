/**
 * The XML mapping of Doctrine ORM (`*.orm.xml`), the form Sylius and its plugins use.
 *
 * The reader of XML is our own and strict on purpose. It knows elements, attributes, text, comments,
 * CDATA and the five entities every XML has. A file with a DOCTYPE or an entity of its own is refused
 * whole and named: nothing is expanded, and no other file is ever opened. A file that is not well
 * formed is refused as well. Depth and time are bounded.
 */
import { LineIndex } from '../text.js';
import { tick } from '../time-limit.js';
import type { NotChecked } from '../types.js';
import type { ClassInfo, Column } from './doctrine.js';
import type { SourceFile } from './sql.js';

/** Could the file be a mapping of Doctrine ORM in XML? Decided by its path and its text. */
export const isDoctrineXmlPath = (path: string): boolean => /\.(?:orm|dcm)\.xml$/i.test(path);
export const looksLikeDoctrineXml = (content: string): boolean =>
  /<(?:[\w.-]+:)?doctrine-mapping[\s>]/.test(content);

export interface XmlElement {
  /** The name without a prefix: `orm:field` -> `field`. */
  name: string;
  attributes: Map<string, string>;
  children: XmlElement[];
  text: string;
  line: number;
}

export class XmlRefused extends Error {
  constructor(
    readonly why: 'doctype' | 'broken' | 'deep',
    readonly line: number,
  ) {
    super(why);
  }
}

const MAX_DEPTH = 64;
const NAMED: Readonly<Record<string, string>> = {
  lt: '<',
  gt: '>',
  amp: '&',
  quot: '"',
  apos: "'",
};

/** Read one XML document. Throws `XmlRefused`; never opens anything and expands nothing of its own. */
export function readXml(src: string): XmlElement {
  const lines = new LineIndex(src);
  const refuse = (why: XmlRefused['why'], at: number): never => {
    throw new XmlRefused(why, lines.lineAt(Math.min(at, Math.max(0, src.length - 1))));
  };
  const decode = (raw: string, at: number): string => {
    if (!raw.includes('&')) return raw;
    return raw.replace(/&([^;&\s]{0,12});?/g, (whole, name: string) => {
      if (!whole.endsWith(';')) return refuse('broken', at);
      const known = NAMED[name];
      if (known !== undefined) return known;
      const code = /^#x([0-9a-f]{1,6})$/i.exec(name) ?? /^#([0-9]{1,7})$/.exec(name);
      if (!code?.[1]) return refuse('doctype', at);
      const value = parseInt(code[1], name.startsWith('#x') || name.startsWith('#X') ? 16 : 10);
      return value > 0 && value <= 0x10ffff && !(value >= 0xd800 && value <= 0xdfff)
        ? String.fromCodePoint(value)
        : refuse('broken', at);
    });
  };
  const local = (name: string): string => name.slice(name.indexOf(':') + 1);

  const root: XmlElement = { name: '', attributes: new Map(), children: [], text: '', line: 1 };
  const stack: { element: XmlElement; written: string }[] = [{ element: root, written: '' }];
  const NAME = /[A-Za-z_][\w.:-]*/y;
  const ATTRIBUTE = /\s+([A-Za-z_][\w.:-]*)\s*=\s*(?:"([^"<]*)"|'([^'<]*)')/y;
  let at = 0;
  while (at < src.length) {
    tick();
    const top = stack[stack.length - 1];
    if (!top) return refuse('broken', at);
    const open = src.indexOf('<', at);
    const textEnd = open === -1 ? src.length : open;
    if (textEnd > at) {
      const piece = src.slice(at, textEnd);
      if (stack.length === 1 ? piece.trim() !== '' : false) return refuse('broken', at);
      if (stack.length > 1) top.element.text += decode(piece, at);
      at = textEnd;
      continue;
    }
    if (src.startsWith('<!--', at)) {
      const end = src.indexOf('-->', at + 4);
      if (end === -1) return refuse('broken', at);
      at = end + 3;
    } else if (src.startsWith('<![CDATA[', at)) {
      const end = src.indexOf(']]>', at + 9);
      if (end === -1 || stack.length === 1) return refuse('broken', at);
      top.element.text += src.slice(at + 9, end);
      at = end + 3;
    } else if (src.startsWith('<?', at)) {
      const end = src.indexOf('?>', at + 2);
      if (end === -1) return refuse('broken', at);
      at = end + 2;
    } else if (src.startsWith('<!', at)) {
      // a DOCTYPE, an ENTITY: what could pull in other text
      return refuse('doctype', at);
    } else if (src.startsWith('</', at)) {
      NAME.lastIndex = at + 2;
      const name = NAME.exec(src)?.[0];
      const end = src.indexOf('>', at);
      if (name === undefined || end === -1 || stack.length === 1 || top.written !== name)
        return refuse('broken', at);
      if (src.slice(at + 2 + name.length, end).trim() !== '') return refuse('broken', at);
      stack.pop();
      at = end + 1;
    } else {
      NAME.lastIndex = at + 1;
      const name = NAME.exec(src)?.[0];
      if (name === undefined) return refuse('broken', at);
      if (stack.length === 1 && root.children.length > 0) return refuse('broken', at);
      const element: XmlElement = {
        name: local(name),
        attributes: new Map(),
        children: [],
        text: '',
        line: lines.lineAt(at),
      };
      let next = at + 1 + name.length;
      for (;;) {
        tick();
        ATTRIBUTE.lastIndex = next;
        const found = ATTRIBUTE.exec(src);
        if (!found) break;
        const key = found[1] ?? '';
        if (element.attributes.has(key)) return refuse('broken', next);
        // namespace declarations are no data of the mapping
        if (!key.startsWith('xmlns') && !key.startsWith('xsi:'))
          element.attributes.set(local(key), decode(found[2] ?? found[3] ?? '', next));
        next = ATTRIBUTE.lastIndex;
      }
      while (next < src.length && /\s/.test(src.charAt(next))) next++;
      const selfClosed = src.startsWith('/>', next);
      if (!selfClosed && src.charAt(next) !== '>') return refuse('broken', next);
      top.element.children.push(element);
      if (!selfClosed) {
        if (stack.length > MAX_DEPTH) return refuse('deep', at);
        stack.push({ element, written: name });
      }
      at = next + (selfClosed ? 2 : 1);
    }
  }
  const only = root.children[0];
  if (stack.length !== 1 || !only) return refuse('broken', src.length);
  return only;
}

// eslint-disable-next-line no-control-regex
const badName = (name: string | undefined): boolean => /[\u0000-\u001f\u007f]/.test(name ?? '');
const short = (className: string): string => className.split('\\').pop() ?? className;
const MAX_COMMENT = 500;

/**
 * The classes one XML mapping describes. `plain` gives what a class extends, from the PHP files: the
 * mapping itself does not say it. Unknown elements that could hold columns are passed to `skipped`.
 */
export function readDoctrineXml(
  file: SourceFile,
  skipped: (what: NotChecked) => void,
  plain: ReadonlyMap<string, string | undefined>,
): ClassInfo[] {
  const root = readXml(file.content);
  if (root.name !== 'doctrine-mapping') return [];
  const out: ClassInfo[] = [];
  for (const node of root.children) {
    tick();
    const isEntity = node.name === 'entity';
    if (!isEntity && node.name !== 'mapped-superclass' && node.name !== 'embeddable') continue;
    const written = node.attributes.get('name');
    const at = { file: file.path, line: node.line };
    if (written === undefined || written === '' || badName(written)) {
      skipped({
        ...at,
        kind: 'statement',
        what: `a <${node.name}> without a readable class name; its columns were not read`,
      });
      continue;
    }
    const name = short(written);
    const table = node.attributes.get('table');
    const schema = node.attributes.get('schema');
    if (badName(table) || badName(schema))
      skipped({
        ...at,
        kind: 'statement',
        name,
        what: `the name of the table of "${name}", which has a control character in it; the entity is listed without it`,
      });
    const info: ClassInfo = {
      name,
      kind: isEntity ? 'entity' : 'part',
      table: badName(table) ? undefined : table,
      schema: badName(schema) ? undefined : schema,
      base: plain.get(name),
      traits: [],
      columns: [],
      embeds: [],
      at,
    };
    if (!plain.has(name) && node.name !== 'embeddable')
      skipped({
        ...at,
        kind: 'base',
        name,
        what: `the PHP class "${name}" that this mapping describes, which no file defines; whether it has a mapped parent is not known`,
      });
    const refused = (child: XmlElement, what: string): void =>
      skipped({ file: file.path, line: child.line, kind: 'column', name, what });
    const column = (child: XmlElement, primaryKey: boolean): void => {
      const field = child.attributes.get('name');
      const said = child.attributes.get('column');
      if (field === undefined || field === '' || badName(field) || badName(said)) {
        refused(child, `a <${child.name}> of "${name}" without a readable name; it was not read`);
        return;
      }
      // an id that is a relation: `<id name="klient" association-key="true"/>` gets its column below
      if (child.attributes.get('association-key') === 'true') return;
      const rawType = child.attributes.get('type') ?? 'string';
      const length = child.attributes.get('length');
      const comment = child.children
        .filter((c) => c.name === 'options')
        .flatMap((c) => c.children)
        .find((o) => o.name === 'option' && o.attributes.get('name') === 'comment')
        ?.text.trim();
      const made: Column = {
        field,
        ...(said !== undefined && said !== field ? { columnName: said } : {}),
        rawType,
        ...(length !== undefined && /^\d{1,9}$/.test(length)
          ? { fullType: `${rawType}(${length})` }
          : {}),
        ...(primaryKey ? { primaryKey: true as const } : {}),
        ...(comment !== undefined && comment !== ''
          ? { comment: comment.slice(0, MAX_COMMENT) }
          : {}),
        location: { file: file.path, line: child.line },
      };
      info.columns.push(made);
    };
    const relation = (child: XmlElement): void => {
      const field = child.attributes.get('field');
      // the side that holds the key; `mapped-by` marks the other one
      if (child.attributes.get('mapped-by') !== undefined) return;
      const joins = child.children.flatMap((c) =>
        c.name === 'join-column' ? [c] : c.name === 'join-columns' ? c.children : [],
      );
      const said = joins[0]?.attributes.get('name');
      if (field === undefined || field === '' || badName(field) || badName(said)) {
        refused(child, `a <${child.name}> of "${name}" without a readable name; it was not read`);
        return;
      }
      if (joins.length > 1) {
        refused(
          child,
          `the relation "${name}.${field}" over several columns; only its first column was read`,
        );
      }
      const target = child.attributes.get('target-entity');
      info.columns.push({
        field,
        columnName: said ?? `${field}_id`,
        ...(target !== undefined && target !== '' ? { references: short(target) } : {}),
        location: { file: file.path, line: child.line },
      });
    };
    for (const child of node.children) {
      tick();
      switch (child.name) {
        case 'id':
          column(child, true);
          break;
        case 'field':
          column(child, false);
          break;
        case 'many-to-one':
        case 'one-to-one':
          relation(child);
          break;
        case 'embedded': {
          const property = child.attributes.get('name');
          if (property === undefined || property === '' || badName(property)) {
            refused(child, `an <embedded> of "${name}" without a readable name; it was not read`);
            break;
          }
          const prefix = child.attributes.get('column-prefix');
          const target = child.attributes.get('class');
          info.embeds.push({
            property,
            target: target === undefined ? undefined : short(target),
            prefix:
              child.attributes.get('use-column-prefix') === 'false' || badName(prefix)
                ? false
                : prefix,
            line: child.line,
          });
          break;
        }
        case 'attribute-overrides':
        case 'association-overrides':
          refused(
            child,
            `<${child.name}> of "${name}": columns of a parent under other names, which Stonekeep does not apply`,
          );
          break;
        default:
          // indexes, unique constraints, lifecycle callbacks, to-many relations: no column of this table
          break;
      }
    }
    out.push(info);
  }
  return out;
}

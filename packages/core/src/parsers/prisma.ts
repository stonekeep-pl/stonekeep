import { LineIndex, findMatching, maskCodeComments } from '../text.js';
import { withComment, type NotChecked, type SchemaField } from '../types.js';
import type { SourceFile } from './sql.js';

const BLOCK = /\b(model|type|view|enum)\s+(\w+)\s*\{/g;
const FIELD = /^(\w+)\s+(\w+)(?:\(([^)]*)\))?(\[\])?(\?)?(.*)$/;
const SCALAR = /^(?:String|Boolean|Int|BigInt|Float|Decimal|DateTime|Json|Bytes|Unsupported)$/;
/** `@db.Inet`: the type in the database can say more than `String`. */
const NATIVE_TYPE = /@db\.(\w+)(\([^)]*\))?/;
const RELATION_KEYS = /@relation\([^)]*\bfields\s*:\s*\[([^\]]*)\]/;
const TABLE_MAP = /^\s*@@map\(\s*(?:name\s*:\s*)?"([^"]+)"\s*\)/m;
/** `@@schema("auth")` */
const SCHEMA_ATTR = /^\s*@@schema\(\s*(?:map\s*:\s*)?"([^"]+)"\s*\)/m;
const MAP_ATTR = /@map\(\s*(?:name\s*:\s*)?"([^"]+)"\s*\)/;

interface Block {
  kind: string;
  name: string;
  bodyStart: number;
  body: string;
}
/** A field that holds a composite type: `adres Adres`, `adresy Adres[] @map("adresy_dodatkowe")`. */
interface Embedded {
  name: string;
  mapped: string | undefined;
  list: boolean;
  type: Block;
}
const MAX_EMBEDDED = 12;
interface Composites {
  /** What each block has, and the fields that hold a composite type. */
  partsOf: ReadonlyMap<Block, { own: SchemaField[]; holds: Embedded[] }>;
  fileOf: ReadonlyMap<Block, string>;
  skipped: (what: NotChecked) => void;
}
/**
 * Set only in the build of the page `podglad.html` (packages/site/podglad/buduj.mjs), which has no room for the
 * documents inside documents: there a composite type is listed under its own name, as it was before 0.11.
 */
declare const STONEKEEP_PAGE: true | undefined;
/** The fields of the documents a block holds, below `prefix`; a type that holds itself ends where it starts again. */
function embedded(
  all: Composites,
  block: Block,
  owner: SchemaField | undefined,
  entity: Block,
  prefix: string,
  mappedPrefix: string,
  within: readonly Block[],
): SchemaField[] {
  const parts = all.partsOf.get(block);
  if (!parts) return [];
  const out: SchemaField[] = [];
  if (prefix !== '')
    for (const f of parts.own) {
      const physical = `${mappedPrefix}${f.columnName ?? f.field}`;
      const field: SchemaField = {
        ...f,
        entity: entity.name,
        field: `${prefix}${f.field}`,
        ...(physical !== `${prefix}${f.field}` ? { columnName: physical } : {}),
      };
      if (physical === field.field) delete field.columnName;
      if (owner?.tableName !== undefined) field.tableName = owner.tableName;
      else delete field.tableName;
      if (owner?.schema !== undefined) field.schema = owner.schema;
      delete field.primaryKey;
      out.push(withComment(field, f.comment));
    }
  for (const hold of parts.holds) {
    if (within.includes(hold.type) || within.length >= MAX_EMBEDDED) {
      all.skipped({
        file: all.fileOf.get(block) ?? '',
        kind: 'deep',
        name: entity.name,
        what: `fields of "${entity.name}" below "${prefix}${hold.name}": the composite type "${hold.type.name}" holds itself`,
      });
      continue;
    }
    const list = hold.list ? '[]' : '';
    out.push(
      ...embedded(
        all,
        hold.type,
        owner,
        entity,
        `${prefix}${hold.name}${list}.`,
        `${mappedPrefix}${hold.mapped ?? hold.name}${list}.`,
        [...within, hold.type],
      ),
    );
  }
  return out;
}

/** How many leading folders two files share. The same file is nearest to itself. */
function sharedFolders(a: string, b: string): number {
  if (a === b) return Number.MAX_SAFE_INTEGER;
  const [x, y] = [a.split('/').slice(0, -1), b.split('/').slice(0, -1)];
  const apart = x.findIndex((part, i) => part !== y[i]);
  return apart === -1 ? x.length : apart;
}

/**
 * Parse Prisma schema files. Relation fields (whose type is another model) are skipped. A field whose type is a
 * composite type (`type Adres { ... }`, MongoDB) holds a document: the fields of the type are listed below it,
 * `adres.ulica`, and `adresy[].ulica` for a list. A composite type that nothing uses is listed under its own name. A block
 * without its closing brace is passed to `report`: its fields are unknown, not absent. A single line
 * that is no field goes to `skipped`.
 */
export function parsePrisma(
  files: readonly SourceFile[],
  report: (problem: string) => void = () => undefined,
  skipped: (what: NotChecked) => void = () => undefined,
): SchemaField[] {
  // the first statement of the function: only there does the build of the page take it for a constant
  const WHOLE = typeof STONEKEEP_PAGE === 'undefined';
  const parsed = files.map((file) => {
    const masked = maskCodeComments(file.content);
    const blocks: Block[] = [];
    for (const m of masked.matchAll(BLOCK)) {
      const open = m.index + m[0].length - 1;
      const close = findMatching(masked, open);
      if (m[1] === undefined || m[2] === undefined) continue;
      if (close === -1) {
        report(`Could not parse ${file.path}: "${m[1]} ${m[2]}" has no closing brace`);
        continue;
      }
      blocks.push({
        kind: m[1],
        name: m[2],
        bodyStart: open + 1,
        body: masked.slice(open + 1, close),
      });
    }
    return { file, blocks };
  });

  // Names across files: Prisma supports a schema in several files. Two schemas may use one name for
  // a model and for an enum, so the nearest definition counts. Equally near: no relation, the field
  // stays.
  const defined = new Map<string, { relation: boolean; path: string; block: Block }[]>();
  for (const { file, blocks } of parsed)
    for (const b of blocks)
      defined.set(b.name, [
        ...(defined.get(b.name) ?? []),
        { relation: b.kind !== 'enum', path: file.path, block: b },
      ]);
  const nearestOf = (type: string, from: string): { relation: boolean; block: Block }[] => {
    const found = (defined.get(type) ?? []).map((d) => ({
      ...d,
      near: sharedFolders(d.path, from),
    }));
    const nearest = found.reduce((n, d) => Math.max(n, d.near), -Infinity);
    return found.filter((d) => d.near === nearest);
  };
  const kindOf = (type: string, from: string): 'relation' | 'enum' | undefined => {
    const found = nearestOf(type, from);
    if (found.length === 0) return undefined;
    return found.some((d) => !d.relation) ? 'enum' : 'relation';
  };
  /** What each composite type has, and the fields that hold another one. */
  const partsOf = new Map<Block, { own: SchemaField[]; holds: Embedded[] }>();
  const usedTypes = new Set<Block>();

  const fields: SchemaField[] = [];
  const order: Block[] = [];
  const fileOf = new Map<Block, string>();
  /** The table and the schema of a model that has no column of its own. */
  const tableOf = new Map<Block, SchemaField>();
  for (const { file, blocks } of parsed) {
    const lines = new LineIndex(file.content);
    const source = file.content.split('\n');
    /** `/// text` behind the field or on the line above it. */
    const commentAt = (line: number): string | undefined =>
      /\/\/\/\s*(.*)$/.exec(source[line - 1] ?? '')?.[1] ??
      /^\s*\/\/\/\s*(.*)$/.exec(source[line - 2] ?? '')?.[1];
    for (const block of blocks) {
      if (block.kind === 'enum') continue;
      const table = TABLE_MAP.exec(block.body)?.[1];
      const schema = SCHEMA_ATTR.exec(block.body)?.[1];
      if (WHOLE) fileOf.set(block, file.path);
      if (WHOLE && (table !== undefined || schema !== undefined))
        tableOf.set(block, {
          entity: block.name,
          field: '',
          source: 'prisma',
          location: { file: file.path, line: 0 },
          ...(table !== undefined ? { tableName: table } : {}),
          ...(schema !== undefined ? { schema } : {}),
        });
      /** `@relation(fields: [authorId], references: [id])`: the column and the model it leads to. */
      const keys = new Map<string, string>();
      const own: SchemaField[] = [];
      const holds: Embedded[] = [];
      let offset = block.bodyStart;
      for (const rawLine of block.body.split('\n')) {
        const lineOffset = offset;
        offset += rawLine.length + 1;
        const line = rawLine.trim();
        if (line.length === 0 || line.startsWith('@')) continue;
        const m = FIELD.exec(line);
        const at = { file: file.path, line: lines.lineAt(lineOffset) };
        if (!m?.[1] || !m[2]) {
          skipped({
            ...at,
            kind: 'line',
            name: block.name,
            what: `a line of "${block.name}" that is no field definition`,
          });
          continue;
        }
        const type = m[2];
        const kind = kindOf(type, file.path);
        // the composite type a field holds, when the nearest definitions of the name are one such type
        if (WHOLE) {
          const nearest = nearestOf(type, file.path);
          const composite =
            nearest.length === 1 && nearest[0]?.block.kind === 'type'
              ? nearest[0].block
              : undefined;
          if (composite) {
            usedTypes.add(composite);
            holds.push({
              name: m[1],
              mapped: MAP_ATTR.exec(m[6] ?? '')?.[1],
              list: m[4] !== undefined,
              type: composite,
            });
            continue;
          }
        }
        if (kind === 'relation') {
          for (const key of RELATION_KEYS.exec(line)?.[1]?.split(',') ?? [])
            keys.set(key.trim(), type);
          continue;
        }
        if (kind === undefined && !SCALAR.test(type))
          skipped({
            ...at,
            kind: 'type',
            name: type,
            what: `type "${type}" of "${block.name}.${m[1]}", which no file defines`,
          });
        const field: SchemaField = {
          entity: block.name,
          field: m[1],
          rawType: kind === 'enum' ? 'enum' : type,
          source: 'prisma',
          location: at,
        };
        const mapped = MAP_ATTR.exec(m[6] ?? '');
        if (mapped?.[1] !== undefined) field.columnName = mapped[1];
        if (table !== undefined) field.tableName = table;
        if (schema !== undefined) field.schema = schema;
        const [, native, size] = NATIVE_TYPE.exec(m[6] ?? '') ?? [];
        if (native !== undefined) field.nativeType = native;
        if (native !== undefined && size !== undefined)
          field.fullType = `${native}${size.replace(/\s+/g, '')}`;
        // `String[]`: the list stays out of `rawType`, which recognition reads, and goes into the whole type
        if (m[4] !== undefined) field.fullType = `${field.fullType ?? native ?? type}[]`;
        if (/@id\b/.test(m[6] ?? '')) field.primaryKey = true;
        own.push(withComment(field, commentAt(at.line)));
      }
      for (const field of own) {
        const target = keys.get(field.field);
        if (target !== undefined) field.references = target;
      }
      if (WHOLE) {
        partsOf.set(block, { own, holds });
        order.push(block);
      } else for (const one of own) fields.push(one);
    }
  }
  // a model after all types are known: its own fields, then the documents it holds
  if (WHOLE)
    for (const block of order) {
      const parts = partsOf.get(block);
      if (!parts || (block.kind === 'type' && usedTypes.has(block))) continue;
      for (const one of parts.own) fields.push(one);
      // the table and the schema of the model are on each of its fields, or on none
      const owner = parts.own[0] ?? tableOf.get(block);
      for (const one of embedded({ partsOf, fileOf, skipped }, block, owner, block, '', '', [
        block,
      ]))
        fields.push(one);
    }
  return fields;
}

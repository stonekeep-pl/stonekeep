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

/** How many leading folders two files share. The same file is nearest to itself. */
function sharedFolders(a: string, b: string): number {
  if (a === b) return Number.MAX_SAFE_INTEGER;
  const [x, y] = [a.split('/').slice(0, -1), b.split('/').slice(0, -1)];
  const apart = x.findIndex((part, i) => part !== y[i]);
  return apart === -1 ? x.length : apart;
}

/**
 * Parse Prisma schema files. Relation fields (whose type is another model) are skipped. A block
 * without its closing brace is passed to `report`: its fields are unknown, not absent. A single line
 * that is no field goes to `skipped`.
 */
export function parsePrisma(
  files: readonly SourceFile[],
  report: (problem: string) => void = () => undefined,
  skipped: (what: NotChecked) => void = () => undefined,
): SchemaField[] {
  const parsed = files.map((file) => {
    const masked = maskCodeComments(file.content);
    const blocks: { kind: string; name: string; bodyStart: number; body: string }[] = [];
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
  const defined = new Map<string, { relation: boolean; path: string }[]>();
  for (const { file, blocks } of parsed)
    for (const b of blocks)
      defined.set(b.name, [
        ...(defined.get(b.name) ?? []),
        { relation: b.kind !== 'enum', path: file.path },
      ]);
  const kindOf = (type: string, from: string): 'relation' | 'enum' | undefined => {
    const found = (defined.get(type) ?? []).map((d) => ({
      ...d,
      near: sharedFolders(d.path, from),
    }));
    if (found.length === 0) return undefined;
    const nearest = found.reduce((n, d) => Math.max(n, d.near), -Infinity);
    return found.some((d) => d.near === nearest && !d.relation) ? 'enum' : 'relation';
  };

  const fields: SchemaField[] = [];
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
      /** `@relation(fields: [authorId], references: [id])`: the column and the model it leads to. */
      const keys = new Map<string, string>();
      const own: SchemaField[] = [];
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
      for (const one of own) fields.push(one);
    }
  }
  return fields;
}

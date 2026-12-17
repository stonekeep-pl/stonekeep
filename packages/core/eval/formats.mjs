// Renders labelled cases ({entity, field, type}) as schema files in the five formats the scanner
// reads. Used by the detection eval to measure names only: no data values, no JSON Schema
// `format` hints. Dependency-free on purpose (plain Node, no build step).

/** @typedef {'string' | 'number' | 'boolean' | 'date' | 'json'} FieldType */
/** @typedef {{ entity: string, field: string, type: FieldType }} Case */
/** @typedef {'sql' | 'prisma' | 'typeorm' | 'json-schema' | 'openapi'} Format */
/** @typedef {{ file: string, text: string }} RenderedFile */

/** @type {readonly Format[]} */
export const FORMATS = Object.freeze(['sql', 'prisma', 'typeorm', 'json-schema', 'openapi']);

/**
 * Obviously synthetic values that the SQL output holds in an INSERT and in a comment. They are
 * not data of anybody. A test can search every scan output for them: the scanner must never
 * read or echo a literal.
 */
export const LITERALS = Object.freeze([
  'SYNTH-LIT-ALFA-7Q2',
  'SYNTH-LIT-BETA-5K8',
  'SYNTH-LIT-GAMMA-4Z9',
]);

const IDENTIFIER = /^[A-Za-z_][A-Za-z0-9_]*$/;
const POLISH = { ł: 'l', Ł: 'L' };

/**
 * ASCII identifier for ecosystems that need one (Prisma, TypeScript property names):
 * `imię` -> `imie`, `data urodzenia` -> `data_urodzenia`.
 * @param {string} name
 */
export function asciiName(name) {
  if (IDENTIFIER.test(name)) return name;
  const folded = name
    .replace(/[łŁ]/g, (c) => POLISH[/** @type {'ł' | 'Ł'} */ (c)])
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .replace(/[^A-Za-z0-9_]+/g, '_')
    .replace(/^_+|_+$/g, '');
  return /^[A-Za-z_]/.test(folded) ? folded : `f_${folded}`;
}

/**
 * The datamap id (`Entity.field`) the scanner should report for a case in a format.
 * SQL, JSON Schema and OpenAPI keep the name as written. Prisma and TypeORM use the code
 * identifier (the original name only travels in `@map` / `name:`).
 * @param {Case} c
 * @param {Format} format
 */
export function expectedId(c, format) {
  if (format === 'prisma' || format === 'typeorm')
    return `${asciiName(c.entity)}.${asciiName(c.field)}`;
  return `${c.entity}.${c.field}`;
}

/** Ids of parsed schema fields, sorted. Use on `collectSchemaFields(config).fields`.
 * A case whose expected id is missing here was lost by the parser; a case that is present here
 * but absent from `scan(config).fields` was parsed and then classified as non-personal.
 * @param {readonly { entity: string, field: string }[]} schemaFields
 * @returns {string[]}
 */
export function parsedIds(schemaFields) {
  return [...new Set(schemaFields.map((f) => `${f.entity}.${f.field}`))].sort();
}

/** @param {readonly Case[]} cases @returns {Map<string, Case[]>} */
function byEntity(cases) {
  /** @type {Map<string, Case[]>} */
  const map = new Map();
  for (const c of cases) {
    const list = map.get(c.entity) ?? [];
    list.push(c);
    map.set(c.entity, list);
  }
  return map;
}

const q = (/** @type {string} */ s) => `"${s.replace(/"/g, '""')}"`;
const sq = (/** @type {string} */ s) => `'${s.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`;

/** @type {Record<FieldType, string>} */
const SQL_TYPES = {
  string: 'varchar(255)',
  number: 'integer',
  boolean: 'boolean',
  date: 'timestamp',
  json: 'jsonb',
};
/** @type {Record<FieldType, string>} */
const PRISMA_TYPES = {
  string: 'String',
  number: 'Int',
  boolean: 'Boolean',
  date: 'DateTime',
  json: 'Json',
};
/** @type {Record<FieldType, [string, string]>} [TypeScript type, TypeORM column type] */
const TYPEORM_TYPES = {
  string: ['string', 'varchar'],
  number: ['number', 'int'],
  boolean: ['boolean', 'boolean'],
  date: ['Date', 'timestamp'],
  json: ['Record<string, unknown>', 'jsonb'],
};
/** @type {Record<FieldType, string>} */
const JSON_TYPES = {
  string: 'string',
  number: 'integer',
  boolean: 'boolean',
  date: 'string',
  json: 'object',
};

/** Fail loudly if two cases would share an id: that would hide a parse loss. */
function assertUnique(/** @type {readonly Case[]} */ cases, /** @type {Format} */ format) {
  const seen = new Set();
  for (const c of cases) {
    const id = expectedId(c, format).toLowerCase();
    if (seen.has(id)) throw new Error(`Cases collide in ${format}: ${expectedId(c, format)}`);
    seen.add(id);
  }
}

/** @param {readonly Case[]} cases */
function renderSql(cases) {
  const out = ['-- Initial schema (synthetic)', ''];
  for (const [entity, list] of byEntity(cases)) {
    out.push(`CREATE TABLE ${q(entity)} (`);
    list.forEach((c, i) => {
      out.push(`  ${q(c.field)} ${SQL_TYPES[c.type]}${i < list.length - 1 ? ',' : ''}`);
    });
    out.push(');', '');
  }
  const [first] = byEntity(cases).entries();
  if (first) {
    const [entity, list] = first;
    const [a, b] = list;
    if (a && b) {
      out.push(
        `INSERT INTO ${q(entity)} (${q(a.field)}, ${q(b.field)}) VALUES (${sq(LITERALS[0] ?? '')}, ${sq(LITERALS[1] ?? '')});`,
      );
    } else if (a) {
      out.push(`INSERT INTO ${q(entity)} (${q(a.field)}) VALUES (${sq(LITERALS[0] ?? '')});`);
    }
    out.push(`-- seed note: ${LITERALS[2] ?? ''}`, '');
  }
  return [{ file: 'db/migrations/001_init.sql', text: out.join('\n') }];
}

/** @param {readonly Case[]} cases */
function renderPrisma(cases) {
  const out = [
    'generator client {',
    '  provider = "prisma-client-js"',
    '}',
    '',
    'datasource db {',
    '  provider = "postgresql"',
    '  url      = env("DATABASE_URL")',
    '}',
    '',
  ];
  for (const [entity, list] of byEntity(cases)) {
    out.push(`model ${asciiName(entity)} {`);
    for (const c of list) {
      const name = asciiName(c.field);
      const map = name === c.field ? '' : ` @map(${JSON.stringify(c.field)})`;
      out.push(`  ${name} ${PRISMA_TYPES[c.type]}?${map}`);
    }
    if (asciiName(entity) !== entity) out.push('', `  @@map(${JSON.stringify(entity)})`);
    out.push('}', '');
  }
  return [{ file: 'prisma/schema.prisma', text: out.join('\n') }];
}

/** @param {readonly Case[]} cases */
function renderTypeOrm(cases) {
  /** @type {RenderedFile[]} */
  const files = [];
  for (const [entity, list] of byEntity(cases)) {
    const cls = asciiName(entity);
    const out = [
      "import { Column, Entity, PrimaryGeneratedColumn } from 'typeorm';",
      '',
      `@Entity(${sq(entity)})`,
      `export class ${cls} {`,
      '  @PrimaryGeneratedColumn()',
      '  rowKey!: number;',
      '',
    ];
    for (const c of list) {
      const [ts, db] = TYPEORM_TYPES[c.type];
      out.push(
        `  @Column({ name: ${sq(c.field)}, type: ${sq(db)}, nullable: true })`,
        `  ${asciiName(c.field)}!: ${ts} | null;`,
        '',
      );
    }
    out.push('}', '');
    files.push({ file: `src/entities/${cls}.entity.ts`, text: out.join('\n') });
  }
  return files;
}

/** @param {readonly Case[]} list */
function jsonProperties(list) {
  /** @type {Record<string, { type: string }>} */
  const props = {};
  for (const c of list) props[c.field] = { type: JSON_TYPES[c.type] };
  return props;
}

/** @param {readonly Case[]} cases */
function renderJsonSchema(cases) {
  return [...byEntity(cases)].map(([entity, list]) => ({
    file: `schemas/${asciiName(entity)}.schema.json`,
    text:
      JSON.stringify(
        {
          $schema: 'https://json-schema.org/draft/2020-12/schema',
          title: entity,
          type: 'object',
          properties: jsonProperties(list),
        },
        null,
        2,
      ) + '\n',
  }));
}

/** @param {readonly Case[]} cases */
function renderOpenApi(cases) {
  // YAML with JSON-quoted keys: valid YAML for any name, including spaces and Polish letters.
  const out = [
    'openapi: 3.0.3',
    'info:',
    '  title: Synthetic API',
    '  version: 1.0.0',
    'paths: {}',
    'components:',
    '  schemas:',
  ];
  for (const [entity, list] of byEntity(cases)) {
    out.push(`    ${JSON.stringify(entity)}:`, '      type: object', '      properties:');
    for (const c of list) {
      out.push(`        ${JSON.stringify(c.field)}:`, `          type: ${JSON_TYPES[c.type]}`);
    }
  }
  return [{ file: 'api/openapi.yaml', text: out.join('\n') + '\n' }];
}

/**
 * Render cases as the schema files of one format.
 * @param {readonly Case[]} cases
 * @param {Format} format
 * @returns {RenderedFile[]}
 */
export function renderProject(cases, format) {
  assertUnique(cases, format);
  switch (format) {
    case 'sql':
      return renderSql(cases);
    case 'prisma':
      return renderPrisma(cases);
    case 'typeorm':
      return renderTypeOrm(cases);
    case 'json-schema':
      return renderJsonSchema(cases);
    case 'openapi':
      return renderOpenApi(cases);
    default:
      throw new Error(`Unknown format: ${String(format)}`);
  }
}

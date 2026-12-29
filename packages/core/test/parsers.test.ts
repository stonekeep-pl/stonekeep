import { describe, expect, it } from 'vitest';
import { parsePrisma, parseSchemaDocument, parseSql, parseTypeOrm } from '../src/index.js';

const names = (fields: { entity: string; field: string }[]) =>
  fields.map((f) => `${f.entity}.${f.field}`);

describe('parseSql', () => {
  it('parses CREATE TABLE columns and skips constraints', () => {
    const fields = parseSql([
      {
        path: 'm/1.sql',
        content: `CREATE TABLE "Users" (
  "id" SERIAL NOT NULL,
  email varchar(255) NOT NULL,
  \`phone\` text,
  [full name] nvarchar(100),
  CONSTRAINT users_pkey PRIMARY KEY (id),
  UNIQUE (email)
);`,
      },
    ]);
    expect(names(fields)).toEqual(['Users.id', 'Users.email', 'Users.phone', 'Users.full name']);
    expect(fields.find((f) => f.field === 'email')).toMatchObject({
      rawType: 'varchar(255)',
      location: { file: 'm/1.sql', line: 3 },
    });
  });

  it('replays ALTER/RENAME/DROP across files in natural order', () => {
    const fields = parseSql([
      { path: 'm/10_drop.sql', content: 'ALTER TABLE users DROP COLUMN fax;' },
      { path: 'm/1_init.sql', content: 'CREATE TABLE users (id int, fax text, name text);' },
      {
        path: 'm/2_alter.sql',
        content:
          'ALTER TABLE users ADD COLUMN email text, ADD CONSTRAINT c UNIQUE (email);\nALTER TABLE users RENAME COLUMN name TO full_name;\nCREATE TABLE tmp (x int);\nDROP TABLE tmp;',
      },
    ]);
    expect(names(fields).sort()).toEqual(['users.email', 'users.full_name', 'users.id']);
  });

  it('follows SQLite-style table rebuilds (Prisma migrations)', () => {
    const fields = parseSql([
      {
        path: 'a.sql',
        content: `CREATE TABLE "User" ("id" INTEGER, "email" TEXT);
CREATE TABLE "new_User" ("id" INTEGER, "email" TEXT, "phone" TEXT);
INSERT INTO "new_User" ("id", "email") SELECT "id", "email" FROM "User";
DROP TABLE "User";
ALTER TABLE "new_User" RENAME TO "User";`,
      },
    ]);
    expect(names(fields)).toEqual(['User.id', 'User.email', 'User.phone']);
  });

  it('ignores comments and never reads string literal contents', () => {
    const fields = parseSql([
      {
        path: 'a.sql',
        content: `-- CREATE TABLE commented (ssn text);
/* CREATE TABLE also_commented (ssn text); */
CREATE TABLE t (note text DEFAULT 'a, b; CREATE TABLE x (ssn text)');
INSERT INTO t (note) VALUES ('secret@example.com');`,
      },
    ]);
    expect(names(fields)).toEqual(['t.note']);
  });

  it.each([
    ['CREATE TABLE', 'CREATE TABLE users (id int, email text);'],
    ['CREATE TABLE IF NOT EXISTS', 'CREATE TABLE IF NOT EXISTS users (id int, email text);'],
    [
      'CREATE TABLE LIKE',
      'CREATE TABLE base (id int, email text); CREATE TABLE users (LIKE base);',
    ],
  ])('keeps a column added in a file that sorts before %s', (_name, create) => {
    const fields = parseSql([
      { path: 'db/002_pesel.sql', content: 'ALTER TABLE users ADD COLUMN pesel char(11);' },
      { path: 'db/schema.sql', content: create },
    ]).filter((f) => f.entity === 'users');
    expect(fields.map((f) => f.field).sort()).toEqual(['email', 'id', 'pesel']);
    expect(fields.find((f) => f.field === 'pesel')?.location.file).toBe('db/002_pesel.sql');
  });

  // Until 0.9.0 the second CREATE replaced the first. A database refuses a second CREATE without
  // DROP, and with IF NOT EXISTS it does nothing: the first definition is the one that exists.
  // Dropping its fields could hide personal data, so they stay and a note asks a person.
  it('a table created twice without DROP keeps the fields of both definitions', () => {
    const notes: string[] = [];
    const fields = parseSql(
      [
        { path: '1.sql', content: 'CREATE TABLE users (id int, pesel text);' },
        { path: '2.sql', content: 'CREATE TABLE users (id int, email text);' },
      ],
      undefined,
      (n) => notes.push(n),
    );
    expect([...new Set(fields.map((f) => f.field))].sort()).toEqual(['email', 'id', 'pesel']);
    expect(notes).toHaveLength(1);
  });

  it('reads columns named key, index, period, exclude, fulltext and spatial, and still skips the index lines', () => {
    const names = (sql: string): string[] =>
      parseSql([{ path: 'm.sql', content: sql }]).map((f) => f.field);
    // legal names without quotes in PostgreSQL and SQLite; they used to vanish without a word
    expect(
      names(
        `CREATE TABLE t (id int, key varchar(64), index int, period varchar(10) NOT NULL, exclude boolean,
         fulltext text, spatial numeric(9,6), last int);`,
      ),
    ).toEqual(['id', 'key', 'index', 'period', 'exclude', 'fulltext', 'spatial', 'last']);
    expect(
      names(
        `CREATE TABLE t (key varchar(max), period daterange CHECK (period IS NOT NULL), index enum('a','b'));
         ALTER TABLE t ADD key2 int, ADD COLUMN fulltext text; ALTER TABLE t ADD exclude text;`,
      ),
    ).toEqual(['key', 'period', 'index', 'key2', 'fulltext', 'exclude']);
    // and these are no columns
    expect(
      names(
        `CREATE TABLE t (a int, b int, KEY (a), KEY idx_a (a), KEY idx_b(b) USING BTREE, INDEX ix USING btree (a, b),
         KEY low ((lower(a))), KEY \`key\` (\`a\`(10)), FULLTEXT KEY ft (a), FULLTEXT (a), SPATIAL INDEX sp (b),
         INDEX ix2 NONCLUSTERED (a), EXCLUDE USING gist (a WITH =), EXCLUDE (a WITH =),
         PERIOD FOR SYSTEM_TIME (a, b), PRIMARY KEY (a), UNIQUE (b), CHECK (a > 0), CONSTRAINT c UNIQUE (a));
         ALTER TABLE t ADD KEY k (a), ADD INDEX (b), ADD FULLTEXT INDEX f (a), ADD UNIQUE KEY u (a);
         ALTER TABLE t DROP KEY k, DROP INDEX ix, DROP PRIMARY KEY, DROP CONSTRAINT c;`,
      ),
    ).toEqual(['a', 'b']);
    expect(
      names(
        `CREATE TABLE t (a int, key text, period text, index text);
         ALTER TABLE t DROP COLUMN key; ALTER TABLE t DROP COLUMN IF EXISTS period CASCADE; ALTER TABLE t DROP index;`,
      ),
    ).toEqual(['a']);
  });
});

describe('parsePrisma', () => {
  it('extracts scalar fields, @map names and skips relations', () => {
    const fields = parsePrisma([
      {
        path: 'schema.prisma',
        content: `model User {
  id     Int     @id
  // phone String  (commented out)
  email  String  @unique @map("email_address")
  posts  Post[]
  role   Role
  @@map("users")
}
model Post {
  id     Int  @id
  author User @relation(fields: [authorId], references: [id])
  authorId Int
}
enum Role { A B }`,
      },
    ]);
    expect(names(fields)).toEqual([
      'User.id',
      'User.email',
      'User.role',
      'Post.id',
      'Post.authorId',
    ]);
    expect(fields[1]).toMatchObject({
      columnName: 'email_address',
      rawType: 'String',
      location: { line: 4 },
    });
    expect(fields[2]?.rawType).toBe('enum');
  });
});

describe('parseTypeOrm', () => {
  it('extracts decorated columns with options', () => {
    const fields = parseTypeOrm([
      {
        path: 'u.ts',
        content: `@Entity()
export class Account {
  @PrimaryGeneratedColumn() id: number;
  @Column({ name: 'mail', type: 'varchar', comment: 'has (parens)' })
  @IsEmail()
  email!: string;
  helper(): void {}
  @Column('date') readonly birthday?: Date;
}`,
      },
    ]);
    expect(names(fields)).toEqual(['Account.id', 'Account.email', 'Account.birthday']);
    expect(fields[1]).toMatchObject({
      columnName: 'mail',
      rawType: 'varchar',
      location: { line: 6 },
    });
    expect(fields[2]?.rawType).toBe('date');
  });
});

describe('parseSchemaDocument', () => {
  it('reads OpenAPI component schemas, nested objects and arrays (YAML)', () => {
    const fields = parseSchemaDocument({
      path: 'api.yaml',
      content: `openapi: 3.0.0
components:
  schemas:
    User:
      type: object
      properties:
        email: { type: string, format: email }
        address:
          type: object
          properties:
            zip: { type: string }
        tags:
          type: array
          items:
            type: object
            properties:
              label: { type: string }
`,
    });
    expect(names(fields)).toEqual(['User.email', 'User.address.zip', 'User.tags[].label']);
    expect(fields[0]).toMatchObject({ source: 'openapi', format: 'email', location: { line: 7 } });
  });

  it('reads JSON Schema with $defs', () => {
    const fields = parseSchemaDocument({
      path: 'x/person.schema.json',
      content: JSON.stringify({
        $schema: 'https://json-schema.org/draft/2020-12/schema',
        type: 'object',
        properties: { phone: { type: ['string', 'null'] } },
        $defs: { Card: { type: 'object', properties: { number: { type: 'string' } } } },
      }),
    });
    expect(names(fields)).toEqual(['person.phone', 'Card.number']);
    expect(fields[0]?.rawType).toBe('string');
  });

  it('ignores JSON that is not a schema', () => {
    expect(
      parseSchemaDocument({ path: 'p.json', content: '{"name":"x","properties":{"email":{}}}' }),
    ).toEqual([]);
    expect(parseSchemaDocument({ path: 'bad.json', content: '{ not json' })).toEqual([]);
  });
});

describe('the base type of a domain', () => {
  it.each([
    ['character varying(255)', 'character varying(255)'],
    ["character varying(11) CHECK (VALUE ~ '^[0-9]+$')", 'character varying(11)'],
    ['timestamp with time zone NOT NULL', 'timestamp with time zone'],
    ['text COLLATE "pl"', 'text'],
    ['double precision', 'double precision'],
    ['numeric(10, 2) DEFAULT 0', 'numeric(10,2)'],
  ])('%s is read as %s', (written, read) => {
    const [field] = parseSql([
      { path: 'a.sql', content: `CREATE DOMAIN d_t AS ${written};\nCREATE TABLE t (x d_t);\n` },
    ]);
    expect(field?.fullType).toBe(read);
  });

  it('a long comment inside the statement does not stall the scan', () => {
    const content = `CREATE DOMAIN d_t AS text /*${'x'.repeat(200_000)}*/ ${'y'.repeat(300)};\nCREATE TABLE t (x d_t);\n`;
    const started = performance.now();
    expect(parseSql([{ path: 'a.sql', content }])).toHaveLength(1);
    expect(performance.now() - started).toBeLessThan(5_000);
  });
});

describe('a list keeps its brackets in the whole type, and recognition reads what it read before', () => {
  const prisma = (line: string) =>
    parsePrisma([
      {
        path: 's.prisma',
        content: `model K {\n  id Int @id\n  ${line}\n}\nmodel Order {\n  id Int @id\n}\n`,
      },
    ]).find((f) => f.field !== 'id');
  it.each([
    ['email String[]', 'String', 'String[]'],
    ['telefon Int[]', 'Int', 'Int[]'],
    ['imie String[] @db.VarChar(20)', 'String', 'VarChar(20)[]'],
  ])('Prisma %s', (line, raw, full) => {
    const f = prisma(line);
    expect([f?.rawType, f?.fullType]).toEqual([raw, full]);
  });
  it('a relation of Prisma is no column', () => {
    expect(prisma('orders Order[]')).toBeUndefined();
  });
  it.each([
    ["@Column('text', { array: true }) email: string;", 'text', 'text[]'],
    [
      "@Column({ type: 'varchar', length: 20, array: true }) imie: string;",
      'varchar',
      'varchar(20)[]',
    ],
    ['@Column({ array: true }) tagi: string[];', 'string[]', undefined],
  ])('TypeORM %s', (column, raw, full) => {
    const [f] = parseTypeOrm([
      { path: 'k.entity.ts', content: `@Entity()\nexport class K {\n  ${column}\n}\n` },
    ]);
    expect([f?.rawType, f?.fullType]).toEqual([raw, full]);
  });
  it('JSON Schema: an array of texts', () => {
    const [f] = parseSchemaDocument({
      path: 'k.schema.json',
      content: JSON.stringify({
        $schema: 'http://json-schema.org/draft-07/schema#',
        title: 'K',
        type: 'object',
        properties: { email: { type: 'array', items: { type: 'string', format: 'email' } } },
      }),
    });
    expect([f?.rawType, f?.fullType, f?.format]).toEqual(['string', 'string[]', 'email']);
  });
});

/**
 * What the commands that work on the database make of the schema kinds read from PHP.
 *
 * The data map enters the engine in one place, `resolvePiiColumns`: `delete`, `anonymize` and `export`
 * call it with the purpose "anonymize", `mask` with "mask". Which tables an operation reaches is decided
 * by `buildScopes` from the database and the connector config, and that function does not get the map.
 * So both are asked here directly, over a catalog written by hand, without a database.
 */
import { describe, expect, it } from 'vitest';
import {
  buildScopes,
  parseConnectorConfig,
  resolvePiiColumns,
  type Catalog,
  type ColumnInfo,
} from '../src/engine/index.js';
import { createDataMap, loadConfig, scan } from '../src/index.js';
import { inFolder } from './schema-kinds.js';

const col = (name: string, udtName = 'varchar'): ColumnInfo => ({
  name,
  dataType: udtName,
  udtName,
  nullable: true,
  maxLength: null,
  identity: null,
  generated: false,
});
const catalogOf = (
  tables: Record<string, string[]>,
  keys: [string, string, string][],
): Catalog => ({
  schema: 'public',
  tables: new Map(
    Object.entries(tables).map(([name, columns]) => [
      name,
      {
        name,
        primaryKey: ['id'],
        columns: columns.map((c) => col(c, c === 'id' ? 'int4' : 'varchar')),
      },
    ]),
  ),
  foreignKeys: keys.map(([table, column, refTable]) => ({
    name: `${table}_${column}_fk`,
    table,
    columns: [column],
    refTable,
    refColumns: ['id'],
    onDelete: 'a',
    onUpdate: 'a',
    source: 'database',
  })),
});

interface Seen {
  /** `table.column source` of every column the operation treats as personal data. */
  anonymize: string[];
  mask: string[];
  unmatched: string[];
  /** The tables a deletion or a copy of one person reaches. */
  reached: string[];
  mapIds: string[];
}
function seen(files: Record<string, string>, catalog: Catalog, subject: string): Seen {
  const { config } = parseConnectorConfig(
    `version: 1\nconnector: postgres\nsubject: { table: ${subject}, key: id }\n`,
  );
  return inFolder(files, (dir) => {
    const cfg = loadConfig(dir);
    const datamap = createDataMap(scan(cfg).fields);
    const ctx = { datamap, ruleSet: cfg.ruleSet, minConfidence: cfg.minConfidence, overrides: {} };
    const list = (purpose: 'anonymize' | 'mask'): string[] =>
      resolvePiiColumns(catalog, config, ctx, purpose).columns.map(
        (c) => `${c.table}.${c.column} ${c.source}${c.question !== undefined ? ' ?' : ''}`,
      );
    return {
      anonymize: list('anonymize'),
      mask: list('mask'),
      unmatched: resolvePiiColumns(catalog, config, ctx, 'anonymize').unmatchedDatamap,
      reached: [...buildScopes(catalog, config, { stopAtRetained: true }).keys()].sort(),
      mapIds: datamap.fields.map((f) => f.id),
    };
  });
}

const HEAD = `<?php\nnamespace App\\Entity;\nuse Doctrine\\ORM\\Mapping as ORM;\n`;

describe('a project with an SQL dump gets entities of Doctrine read as well', () => {
  // `kod_opiekuna` is personal by its comment alone: the rules do not find it by its name in the database
  const dump = `CREATE TABLE pacjenci (
  id INT PRIMARY KEY,
  pesel VARCHAR(11),
  nazwisko VARCHAR(120),
  kod_opiekuna VARCHAR(20) COMMENT 'PESEL opiekuna prawnego',
  data_urodzenia DATE
);
CREATE TABLE wizyta (id INT PRIMARY KEY, pacjent_id INT, kod_opiekuna VARCHAR(20) COMMENT 'PESEL opiekuna prawnego');
`;
  const entities = {
    'src/Entity/Pacjent.php': `${HEAD}#[ORM\\Entity]\n#[ORM\\Table(name: 'pacjenci')]\nclass Pacjent\n{\n    #[ORM\\Id, ORM\\Column]\n    private int $id;\n    #[ORM\\Column(length: 11)]\n    private string $pesel;\n    #[ORM\\Column(length: 120)]\n    private string $nazwisko;\n    #[ORM\\Column(length: 20)]\n    private string $kodOpiekuna;\n    #[ORM\\Column(type: 'date')]\n    private \\DateTime $dataUrodzenia;\n    #[ORM\\Column(length: 20, options: ['comment' => 'PESEL drugiego opiekuna'])]\n    private string $kodDrugiegoOpiekuna;\n}\n`,
    'src/Entity/Wizyta.php': `${HEAD}#[ORM\\Entity]\nclass Wizyta\n{\n    #[ORM\\Id, ORM\\Column]\n    private int $id;\n    #[ORM\\ManyToOne]\n    private Pacjent $pacjent;\n    #[ORM\\Column(length: 20)]\n    private string $kodOpiekuna;\n}\n`,
  };
  const catalog = catalogOf(
    {
      pacjenci: [
        'id',
        'pesel',
        'nazwisko',
        'kod_opiekuna',
        'data_urodzenia',
        'kod_drugiego_opiekuna',
      ],
      wizyta: ['id', 'pacjent_id', 'kod_opiekuna'],
    },
    [['wizyta', 'pacjent_id', 'pacjenci']],
  );
  const before = seen({ 'schema.sql': dump }, catalog, 'pacjenci');
  const after = seen({ 'schema.sql': dump, ...entities }, catalog, 'pacjenci');

  it('the case is a real one: the map alone makes a column personal data', () => {
    expect(before.anonymize).toContain('wizyta.kod_opiekuna datamap');
    expect(before.mask).toContain('wizyta.kod_opiekuna datamap');
    const rulesOnly = seen({}, catalog, 'pacjenci');
    // in the table of the persons the rules ask about it; in the other table they see nothing
    expect(rulesOnly.anonymize.filter((c) => c.includes('kod_opiekuna'))).toEqual([
      'pacjenci.kod_opiekuna rules ?',
    ]);
  });

  it('delete, anonymize, export and mask treat the same columns as before, from the same source', () => {
    expect(after.anonymize).toEqual(before.anonymize);
    expect(after.mask).toEqual(before.mask);
    expect(after.unmatched).toEqual(before.unmatched);
    expect(after.reached).toEqual(before.reached);
  });

  it('every field the map had stays under its name; the entities add only what the SQL lacks', () => {
    for (const id of before.mapIds) expect(after.mapIds, id).toContain(id);
    expect(after.mapIds.filter((id) => !before.mapIds.includes(id))).toEqual([
      'Pacjent.kodDrugiegoOpiekuna',
    ]);
  });

  it('a field known from an entity alone is not used by the engine: the column stays as the rules see it', () => {
    expect(after.anonymize.filter((c) => c.includes('kod_drugiego_opiekuna'))).toEqual([
      'pacjenci.kod_drugiego_opiekuna rules ?',
    ]);
    const alone = seen(entities, catalog, 'pacjenci');
    expect(alone.mapIds).toContain('Pacjent.kodDrugiegoOpiekuna');
    expect(alone.anonymize.filter((c) => c.endsWith(' datamap'))).toEqual([]);
    // what the rules find in the database by the names of its columns does not depend on the map
    expect(alone.anonymize).toEqual(seen({}, catalog, 'pacjenci').anonymize);
    expect(alone.reached).toEqual(before.reached);
  });
});

describe('a project read from Drizzle alone', () => {
  const schema = `import { pgTable, serial, varchar } from 'drizzle-orm/pg-core';
export const pacjenci = pgTable('pacjenci', {
  id: serial('id').primaryKey(),
  pesel: varchar('pesel', { length: 11 }),
  kodOpiekuna: varchar('kod_opiekuna', { length: 20 }),
});
`;
  const catalog = catalogOf({ pacjenci: ['id', 'pesel', 'kod_opiekuna'] }, []);

  it('the engine does not take its fields from the map: the plan is the plan of the rules', () => {
    const drizzle = seen({ 'src/db/schema.ts': schema }, catalog, 'pacjenci');
    expect(drizzle.mapIds).toContain('pacjenci.pesel');
    expect(drizzle.anonymize.filter((c) => c.endsWith(' datamap'))).toEqual([]);
    expect(drizzle.anonymize).toEqual(seen({}, catalog, 'pacjenci').anonymize);
    expect(drizzle.mask).toEqual(seen({}, catalog, 'pacjenci').mask);
    expect(drizzle.unmatched).toEqual([]);
  });
});

describe('a Laravel project gets a map from its migrations for the first time', () => {
  const migration = `<?php
return new class extends Migration {
    public function up(): void
    {
        Schema::create('klienci', function (Blueprint $table) {
            $table->id();
            $table->string('email');
            $table->string('kod_opiekuna', 20)->comment('PESEL opiekuna prawnego');
        });
        Schema::create('zamowienia', function (Blueprint $table) {
            $table->id();
            $table->foreignId('klient_id')->constrained('klienci');
            $table->string('kod_odbiorcy', 20)->comment('PESEL osoby odbierającej');
        });
        Schema::create('notatki', function (Blueprint $table) {
            $table->id();
            $table->string('kod_autora', 20)->comment('PESEL autora');
        });
    }
};
`;
  const catalog = catalogOf(
    {
      klienci: ['id', 'email', 'kod_opiekuna'],
      zamowienia: ['id', 'klient_id', 'kod_odbiorcy'],
      // no key leads from it to a person
      notatki: ['id', 'kod_autora'],
    },
    [['zamowienia', 'klient_id', 'klienci']],
  );
  // before: no schema was read, so there was no map and the rules alone decided
  const before = seen({}, catalog, 'klienci');
  const after = seen(
    { 'database/migrations/2024_01_01_000000_create_tables.php': migration },
    catalog,
    'klienci',
  );

  it('no table comes into the reach of a deletion or a copy: the map is not asked for that', () => {
    expect(after.reached).toEqual(before.reached);
    expect(after.reached).toEqual(['klienci', 'zamowienia']);
    expect(after.reached).not.toContain('notatki');
  });

  const names = (columns: string[]): string[] => columns.map((c) => c.split(' ')[0] ?? c);

  it('no column the rules found before is lost', () => {
    for (const column of names(before.anonymize)) expect(names(after.anonymize)).toContain(column);
    for (const column of names(before.mask)) expect(names(after.mask)).toContain(column);
  });

  it('what changes: columns the map knows by their comments are now personal data, said as "datamap"', () => {
    expect(before.anonymize).toEqual(['klienci.email rules', 'klienci.kod_opiekuna rules ?']);
    expect(after.anonymize).toEqual([
      'klienci.email datamap',
      // a question of the rules before, an answer of the map now
      'klienci.kod_opiekuna datamap',
      // new: in a table no deletion reaches, so it is shown and masked, and never deleted by a key
      'notatki.kod_autora datamap',
      // new: in a table a deletion reached before as well
      'zamowienia.kod_odbiorcy datamap',
    ]);
    expect(after.mask).toEqual(after.anonymize);
    expect(before.mask).toEqual(before.anonymize);
  });
});

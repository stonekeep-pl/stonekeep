/**
 * Entities of Doctrine ORM and its migrations. The example project (an invented Polish clinic) was
 * written before the parser. The list of its columns below was written after the parser, before the
 * parser ran on the example for the first time. The cases under "single constructs", "several kinds"
 * and "hostile" were written after it. The rule for a column that both an entity and the SQL have was
 * turned round later (the field of the SQL stays), and the list of the tables below was written then.
 * When the XML mapping became readable, the class `Zgoda` got its PHP file and its three columns
 * moved from the unread places to the list.
 */
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  categories,
  example,
  inFolder,
  lineOf,
  measure,
  read,
  readFolder,
} from './schema-kinds.js';

const CLINIC = example('doctrine-przychodnia');

/** Every property of the clinic that the files map to a column, by its entity. */
const ENTITIES: Record<string, string[]> = {
  Pacjent: [
    'pesel',
    'telefon',
    'email',
    'grupaKrwi',
    'adres.ulica',
    'adres.kodPocztowy',
    'adres.miejscowosc',
    'lekarzProwadzacy',
    // from the trait
    'utworzono',
    'zmieniono',
    // from the mapped parent
    'id',
    'imie',
    'nazwisko',
    'dataUrodzenia',
  ],
  Lekarz: ['id', 'imie', 'nazwisko', 'numerPwz', 'specjalizacja', 'telefonSluzbowy'],
  Wizyta: ['id', 'termin', 'pacjent', 'lekarz', 'gabinet', 'rozpoznanie', 'zalecenia', 'status'],
  Recepta: ['id', 'kodRecepty', 'lek', 'dawkowanie', 'pacjent'],
  Gabinet: ['id', 'numer', 'pietro', 'nazwa'],
  Lek: ['id', 'nazwaHandlowa', 'substancjaCzynna', 'kodEan'],
  Ubezpieczyciel: ['id', 'nazwa', 'nip'],
  // mapped in config/doctrine/Zgoda.orm.xml
  Zgoda: ['id', 'email', 'udzielono'],
};
/** The tables the two migrations leave behind. 16 of the columns no read entity maps. */
const TABLES: Record<string, string[]> = {
  pacjenci: [
    'id',
    'lekarz_id',
    'imie',
    'nazwisko',
    'data_urodzenia',
    'pesel',
    'telefon',
    'email',
    'adres_ulica',
    'adres_kod_pocztowy',
    'adres_miejscowosc',
    'utworzono',
    'zmieniono',
    'grupa_krwi',
  ],
  lekarze: ['id', 'imie', 'nazwisko', 'nr_pwz', 'specjalizacja', 'telefon_sluzbowy'],
  wizyta: [
    'id',
    'pacjent_id',
    'lekarz_id',
    'gabinet_id',
    'termin',
    'rozpoznanie',
    'zalecenia',
    'status',
  ],
  recepta: [
    'id',
    'pacjent_id',
    'numer_dokumentu',
    'wystawiono',
    'kod_recepty',
    'lek',
    'dawkowanie',
    'deleted_at',
  ],
  gabinet: ['id', 'numer', 'pietro', 'nazwa'],
  lek: ['id', 'nazwa_handlowa', 'substancja_czynna', 'kod_ean'],
  ubezpieczyciel: ['id', 'nazwa', 'nip', 'skladka_amount', 'skladka_currency'],
  skierowanie: ['id', 'cel'],
  zgody_marketingowe: ['id', 'pacjent_id', 'email', 'udzielono'],
  messenger_messages: ['id', 'body', 'headers', 'queue_name', 'created_at'],
};
const ids = (of: Record<string, string[]>): string[] =>
  Object.entries(of).flatMap(([entity, fields]) => fields.map((f) => `${entity}.${f}`));
/** The files of the clinic, without those of one folder. */
function clinicWithout(folder: string): Record<string, string> {
  const out: Record<string, string> = {};
  const walk = (dir: string): void => {
    for (const entry of readdirSync(join(CLINIC, dir), { withFileTypes: true })) {
      const rel = dir === '' ? entry.name : `${dir}/${entry.name}`;
      if (entry.isDirectory()) walk(rel);
      else if (!rel.startsWith(`${folder}/`)) out[rel] = readFileSync(join(CLINIC, rel), 'utf8');
    }
  };
  walk('');
  return out;
}
/** The places of the clinic that cannot be read, as `file:line`. */
const UNREAD = [
  'src/Entity/Recepta.php:10',
  'src/Entity/Recepta.php:12',
  'src/Entity/Skierowanie.php:12',
  'src/Entity/Ubezpieczyciel.php:20',
];

describe('the clinic: its entities of Doctrine alone', () => {
  const got = read(clinicWithout('migrations'));

  it('measure: every mapped property found once, none invented, every unread place named', () => {
    const m = measure(got, { columns: ids(ENTITIES), unread: UNREAD });
    expect(m.missed).toEqual([]);
    expect(m.wrong).toEqual([]);
    expect(`${m.found} of ${m.all}`).toBe('47 of 47');
    expect(`${m.named} of ${m.unread}`).toBe('4 of 4');
    expect(got.named).toEqual(UNREAD);
    expect(new Set(got.ids).size).toBe(got.ids.length);
    expect(got.fields.every((f) => f.source === 'doctrine')).toBe(true);
  });

  it('a property carries its file and line, the table, the column, the type and the comment', () => {
    const pesel = got.field('Pacjent.pesel');
    expect(pesel).toMatchObject({
      source: 'doctrine',
      tableName: 'pacjenci',
      rawType: 'string',
      fullType: 'string(11)',
      location: {
        file: 'src/Entity/Pacjent.php',
        line: lineOf(CLINIC, 'src/Entity/Pacjent.php', 'private string $pesel'),
      },
    });
    expect((pesel as { comment?: string }).comment).toBe('PESEL pacjenta, wymagany przez NFZ');
    // annotations in a docblock
    const pwz = got.field('Lekarz.numerPwz');
    expect(pwz).toMatchObject({
      columnName: 'nr_pwz',
      tableName: 'lekarze',
      fullType: 'string(7)',
      location: { file: 'src/Entity/Lekarz.php', line: 35 },
    });
    expect((pwz as { comment?: string }).comment).toBe('numer PWZ, 7 cyfr');
    expect(got.field('Lekarz.id')).toMatchObject({ primaryKey: true, rawType: 'integer' });
    expect(got.field('Wizyta.termin')?.rawType).toBe('datetime_immutable');
    expect(got.field('Gabinet.numer')?.tableName).toBeUndefined();
  });

  it('a relation is a column with a reference; the other side of it is none', () => {
    expect(got.field('Pacjent.lekarzProwadzacy')).toMatchObject({
      columnName: 'lekarz_id',
      references: 'Lekarz',
    });
    expect(got.field('Wizyta.gabinet')).toMatchObject({
      columnName: 'gabinet_id',
      references: 'Gabinet',
    });
    expect(got.field('Pacjent.wizyty')).toBeUndefined();
  });

  it('columns of the parent, of the trait and of the embedded class point at their own files', () => {
    expect(got.field('Pacjent.dataUrodzenia')).toMatchObject({
      rawType: 'date_immutable',
      tableName: 'pacjenci',
      location: { file: 'src/Entity/Osoba.php', line: 23 },
    });
    expect(got.field('Pacjent.utworzono')?.location.file).toBe(
      'src/Entity/Traits/ZnacznikiCzasu.php',
    );
    expect(got.field('Pacjent.adres.kodPocztowy')).toMatchObject({
      columnName: 'adres_kodPocztowy',
      location: { file: 'src/Entity/Adres.php', line: 14 },
    });
    // the parts are no tables of their own
    expect(got.ids.filter((id) => /^(?:Osoba|Adres|ZnacznikiCzasu)\./.test(id))).toEqual([]);
  });

  it('a property promoted in the constructor is a column when it is mapped', () => {
    expect(got.field('Wizyta.status')?.fullType).toBe('string(20)');
    expect(got.field('Wizyta.niezapisanaNotatka')).toBeUndefined();
  });

  it('what is no mapping is no column', () => {
    for (const id of [
      'Pacjent.pelneNazwiskoDoWydruku',
      'Lekarz.kolumnaZeZwyklegoKomentarza',
      'Gabinet.peselSprzataczki',
      'PacjentDto.pesel',
      'PacjentDto.numerKartyKredytowej',
      'PacjentRepository.falszywa_kolumna',
    ])
      expect(got.field(id), id).toBeUndefined();
    expect(got.ids.filter((id) => /dto|repository|falszywa/i.test(id))).toEqual([]);
  });

  it('a class from a package is named', () => {
    const named = Object.fromEntries(got.notChecked.map((n) => [`${n.file}:${n.line ?? 0}`, n]));
    expect(named['src/Entity/Recepta.php:10']).toMatchObject({
      kind: 'base',
      name: 'BaseDokument',
    });
    expect(named['src/Entity/Recepta.php:12']?.name).toBe('SoftDeleteableEntity');
    expect(named['src/Entity/Ubezpieczyciel.php:20']?.name).toBe('Money');
    expect(named['src/Entity/Skierowanie.php:12']?.what).toContain('loadMetadata');
  });
});

describe('the clinic: entities of Doctrine with their migrations', () => {
  const got = readFolder(CLINIC);

  it('measure: every column of the migrations once, no property beside it, the unread places named', () => {
    const m = measure(got, { columns: ids(TABLES), unread: UNREAD });
    expect(m.missed).toEqual([]);
    expect(m.wrong).toEqual([]);
    expect(`${m.found} of ${m.all}`).toBe('60 of 60');
    expect(`${m.named} of ${m.unread}`).toBe('4 of 4');
    expect(got.named).toEqual(UNREAD);
    // each of the 47 mapped properties is a column the migrations have: the field of the SQL stays
    expect(got.fields.filter((f) => f.source === 'doctrine')).toEqual([]);
  });

  it('the migrations are replayed: a column added later is there, a dropped table is gone', () => {
    expect(got.field('pacjenci.grupa_krwi')?.location).toEqual({
      file: 'migrations/Version20240301090000.php',
      line: 15,
    });
    // dropped by the second migration
    expect(got.ids.filter((id) => id.startsWith('stare_zgody.'))).toEqual([]);
    // only `up` counts
    expect(got.field('messenger_messages.body')?.source).toBe('sql');
    expect(got.field('zgody_marketingowe.email')).toMatchObject({
      source: 'sql',
      location: { file: 'migrations/Version20240301090000.php', line: 21 },
    });
  });

  it('the columns of a class from a package come from the migration', () => {
    expect(got.field('recepta.numer_dokumentu')?.source).toBe('sql');
    expect(got.field('ubezpieczyciel.skladka_amount')?.source).toBe('sql');
  });

  it('the scan finds the personal data of the clinic and leaves the harmless tables alone', () => {
    const { map, asked } = categories(CLINIC);
    const known = new Set([...Object.keys(map), ...asked]);
    for (const id of [
      'pacjenci.pesel',
      'pacjenci.email',
      'pacjenci.telefon',
      'pacjenci.nazwisko',
      'pacjenci.data_urodzenia',
      'pacjenci.adres_ulica',
      'pacjenci.adres_kod_pocztowy',
      'lekarze.nazwisko',
      'zgody_marketingowe.email',
    ])
      expect(known.has(id), id).toBe(true);
    expect(map['pacjenci.pesel']).toBe('government_id');
    for (const id of Object.keys(map))
      expect(/^(?:gabinet|lek|messenger_messages)\./.test(id), id).toBe(false);
  });

  it('the entities alone give the same findings under the names of the properties', () => {
    const files = clinicWithout('migrations');
    const { map, asked } = inFolder(files, categories);
    const known = new Set([...Object.keys(map), ...asked]);
    for (const id of ['Pacjent.pesel', 'Pacjent.email', 'Pacjent.adres.ulica', 'Lekarz.nazwisko'])
      expect(known.has(id), id).toBe(true);
    expect(map['Pacjent.pesel']).toBe('government_id');
    for (const id of Object.keys(map)) expect(/^(?:Gabinet|Lek)\./.test(id), id).toBe(false);
  });
});

const HEAD = `<?php\nnamespace App\\Entity;\nuse Doctrine\\ORM\\Mapping as ORM;\n`;
const entity = (body: string, head = '#[ORM\\Entity]'): string =>
  `${HEAD}${head}\nclass Osoba\n{\n${body}\n}\n`;

describe('single constructs', () => {
  it('names imported one by one, and names written in full', () => {
    const got = read({
      'src/Entity/A.php': `<?php
use Doctrine\\ORM\\Mapping\\Column;
use Doctrine\\ORM\\Mapping\\Entity as Encja;
/** @Encja */
class A {
    /** @Column(type="string", length=11) */
    private $pesel;
    #[\\Doctrine\\ORM\\Mapping\\Column(length: 9)]
    private string $telefon;
}
`,
    });
    expect(got.ids).toEqual(['A.pesel', 'A.telefon']);
    expect(got.field('A.pesel')?.fullType).toBe('string(11)');
    expect(got.field('A.telefon')?.location.line).toBe(9);
  });

  it('arguments by position: the name, the type and the length', () => {
    const got = read({
      'src/Entity/Osoba.php': entity(
        `    #[ORM\\Column('nr_pesel', 'string', 11)]\n    private string $pesel;`,
        `#[ORM\\Entity]\n#[ORM\\Table('osoby', 'kadry')]`,
      ),
    });
    expect(got.field('Osoba.pesel')).toMatchObject({
      columnName: 'nr_pesel',
      fullType: 'string(11)',
      tableName: 'osoby',
      schema: 'kadry',
    });
  });

  it('an attribute that mentions a column in a text of another attribute is no column', () => {
    const got = read({
      'src/Entity/Osoba.php': entity(
        `    #[ORM\\Column]\n    private string $imie = '#[ORM\\Column] w tekscie';\n    #[Assert\\Regex('/#\\[ORM\\\\Column\\]/')]\n    private string $wzor = '';`,
      ),
    });
    expect(got.ids).toEqual(['Osoba.imie']);
    expect(got.named).toEqual([]);
  });

  it('the prefix of an embedded class: its own, none, and the name of the property', () => {
    const got = read({
      'src/Entity/Osoba.php': entity(
        `    #[ORM\\Id, ORM\\Column]\n    private int $id;
    #[ORM\\Embedded(class: Adres::class, columnPrefix: 'dom_')]\n    private Adres $domowy;
    #[ORM\\Embedded(class: Adres::class, columnPrefix: false)]\n    private Adres $bez;
    /** @ORM\\Embedded(class="Adres") */\n    private $sluzbowy;`,
      ),
      'src/Entity/Adres.php': `${HEAD}#[ORM\\Embeddable]\nclass Adres\n{\n    #[ORM\\Column(name: 'kod')]\n    private string $kodPocztowy;\n}\n`,
    });
    expect(got.ids).toEqual([
      'Osoba.bez.kodPocztowy',
      'Osoba.domowy.kodPocztowy',
      'Osoba.id',
      'Osoba.sluzbowy.kodPocztowy',
    ]);
    expect(got.field('Osoba.domowy.kodPocztowy')?.columnName).toBe('dom_kod');
    expect(got.field('Osoba.bez.kodPocztowy')?.columnName).toBe('kod');
    expect(got.field('Osoba.sluzbowy.kodPocztowy')?.columnName).toBe('sluzbowy_kod');
  });

  it('one to one: the side with the key is a column, the side with mappedBy is none', () => {
    const got = read({
      'src/Entity/Osoba.php': entity(
        `    #[ORM\\OneToOne(targetEntity: Karta::class)]\n    #[ORM\\JoinColumn(name: 'karta_pacjenta_id')]\n    private ?Karta $karta = null;
    #[ORM\\OneToOne(mappedBy: 'osoba')]\n    private ?Konto $konto = null;
    #[ORM\\ManyToMany(targetEntity: Grupa::class)]\n    private $grupy;`,
      ),
    });
    expect(got.ids).toEqual(['Osoba.karta']);
    expect(got.field('Osoba.karta')).toMatchObject({
      columnName: 'karta_pacjenta_id',
      references: 'Karta',
    });
  });

  it('a parent that maps nothing stands between the entity and its mapped parent', () => {
    const got = read({
      'src/Entity/Osoba.php': `${HEAD}#[ORM\\Entity]\nclass Osoba extends Posrednia\n{\n    #[ORM\\Column]\n    private string $imie;\n}\n`,
      'src/Model/Posrednia.php': `<?php\nnamespace App\\Model;\nabstract class Posrednia extends \\App\\Entity\\Podstawa\n{\n}\n`,
      'src/Entity/Podstawa.php': `${HEAD}#[ORM\\MappedSuperclass]\nabstract class Podstawa\n{\n    #[ORM\\Id, ORM\\Column]\n    protected int $id;\n}\n`,
    });
    expect(got.ids).toEqual(['Osoba.id', 'Osoba.imie']);
    expect(got.named).toEqual([]);
  });

  it('a trait of the project that maps nothing is no gap; one from a package is named once', () => {
    const got = read({
      'src/Entity/Osoba.php': `${HEAD}use Paczka\\Obca;\n#[ORM\\Entity]\nclass Osoba\n{\n    use Pomocnik;\n    use Obca;\n    #[ORM\\Column]\n    private string $imie;\n}\n`,
      'src/Entity/Pomocnik.php': `<?php\nnamespace App\\Entity;\ntrait Pomocnik\n{\n    public function nic(): void {}\n}\n`,
    });
    expect(got.ids).toEqual(['Osoba.imie']);
    expect(got.named).toEqual(['src/Entity/Osoba.php:9']);
    expect(got.notChecked[0]).toMatchObject({ kind: 'base', name: 'Obca' });
  });

  it('a mapped parent that no entity of the files extends keeps its columns', () => {
    const got = read({
      'src/Entity/Podstawa.php': `${HEAD}#[ORM\\MappedSuperclass]\nabstract class Podstawa\n{\n    #[ORM\\Column(length: 11)]\n    protected string $pesel;\n}\n`,
    });
    expect(got.ids).toEqual(['Podstawa.pesel']);
  });

  it('an attribute that cannot be read is named and its property is not listed as read', () => {
    const got = read({
      'src/Entity/Osoba.php': entity(
        `    #[ORM\\Column(length: )]\n    private string $pesel;\n    #[ORM\\Column]\n    private string $imie;`,
      ),
    });
    expect(got.ids).toEqual(['Osoba.imie']);
    expect(got.named).toEqual(['src/Entity/Osoba.php:8']);
    expect(got.notChecked[0]?.kind).toBe('column');
  });

  it('a file of entities with broken PHP makes the scan not whole', () => {
    const got = read({
      'src/Entity/Osoba.php': `${HEAD}#[ORM\\Entity]\nclass Osoba\n{\n    #[ORM\\Column]\n    private string $pesel;\n    public function x( { {{{ \n`,
    });
    expect(got.ids).toEqual([]);
    expect(got.incomplete.join('\n')).toContain('src/Entity/Osoba.php');
  });

  it('documents of MongoDB ODM and mappings in YAML are named as not read', () => {
    const got = read({
      'src/Document/Osoba.php': `<?php\nuse Doctrine\\ODM\\MongoDB\\Mapping\\Annotations as ODM;\n#[ODM\\Document]\nclass Osoba\n{\n    #[ODM\\Field(type: 'string')]\n    private string $pesel;\n}\n`,
      'config/doctrine/Osoba.orm.yml': `App\\Entity\\Osoba:\n  type: entity\n  fields:\n    pesel:\n      type: string\n`,
    });
    expect(got.ids).toEqual([]);
    expect(got.notChecked.map((n) => `${n.file} ${n.name ?? ''}`).sort()).toEqual([
      'config/doctrine/Osoba.orm.yml Doctrine YAML mapping',
      'src/Document/Osoba.php Doctrine MongoDB ODM',
    ]);
  });

  it('a PHP class that only looks alike is nothing: validation, a comment, another library', () => {
    const got = read({
      'src/Dto/Osoba.php': `<?php\nuse Symfony\\Component\\Validator\\Constraints as ORM;\nclass Osoba\n{\n    #[ORM\\Column]\n    public string $pesel;\n}\n`,
      'src/Opis.php': `<?php\n// use Doctrine\\ORM\\Mapping as ORM; #[ORM\\Column]\n$tekst = 'Doctrine\\\\ORM\\\\Mapping @ORM\\\\Entity';\n`,
    });
    expect(got.ids).toEqual([]);
    expect(got.named).toEqual([]);
  });
});

describe('several kinds in one project', () => {
  const pacjent = `${HEAD}#[ORM\\Entity]\n#[ORM\\Table(name: 'pacjenci')]\nclass Pacjent\n{\n    #[ORM\\Id, ORM\\Column]\n    private int $id;\n    #[ORM\\Column(length: 11)]\n    private string $pesel;\n}\n`;

  it('a dump in SQL beside the entities: the fields of the dump stay, a property adds what it lacks', () => {
    const got = read({
      'src/Entity/Pacjent.php': pacjent,
      'schema.sql': `CREATE TABLE pacjenci (id INT PRIMARY KEY, pesel VARCHAR(11), stary_telefon VARCHAR(20));\nCREATE TABLE logi (id INT, tresc TEXT);\n`,
    });
    expect(got.ids).toEqual([
      'logi.id',
      'logi.tresc',
      'pacjenci.id',
      'pacjenci.pesel',
      'pacjenci.stary_telefon',
    ]);
    const more = read({
      'src/Entity/Pacjent.php': pacjent.replace(
        /\n}\n$/,
        `\n    #[ORM\\Column(length: 120)]\n    private string $nazwiskoRodowe;\n}\n`,
      ),
      'schema.sql': `CREATE TABLE pacjenci (id INT PRIMARY KEY, pesel VARCHAR(11));\n`,
    });
    expect(more.ids).toEqual(['Pacjent.nazwiskoRodowe', 'pacjenci.id', 'pacjenci.pesel']);
    expect(more.field('Pacjent.nazwiskoRodowe')).toMatchObject({
      source: 'doctrine',
      tableName: 'pacjenci',
    });
    expect(got.warnings.filter((w) => /differ|conflict/i.test(w))).toEqual([]);
  });

  it('the same table name in another project of the repository is not taken for the double', () => {
    const got = read({
      'apps/klinika/src/Entity/Pacjent.php': pacjent,
      'apps/klinika/migrations/Version1.php': `<?php\nfinal class Version1 extends AbstractMigration\n{\n    public function up(Schema $schema): void\n    {\n        $this->addSql('CREATE TABLE pacjenci (id INT NOT NULL, pesel VARCHAR(11) NOT NULL)');\n    }\n}\n`,
      'apps/stary/db/schema.sql': `CREATE TABLE pacjenci (id INT, pesel CHAR(11));\n`,
    });
    // the migration of the clinic covers its entity; the dump of the other project does not
    const only = read({
      'apps/klinika/src/Entity/Pacjent.php': pacjent,
      'apps/stary/db/schema.sql': `CREATE TABLE pacjenci (id INT, pesel CHAR(11));\n`,
    });
    expect(only.ids).toEqual(['Pacjent.id', 'Pacjent.pesel', 'pacjenci.id', 'pacjenci.pesel']);
    expect(only.field('pacjenci.pesel')?.location.file).toBe('apps/stary/db/schema.sql');
    expect(got.fields.filter((f) => f.source === 'doctrine')).toEqual([]);
    expect(got.fields.map((f) => `${f.entity}.${f.field} ${f.location.file}`).sort()).toEqual([
      'pacjenci.id apps/klinika/migrations/Version1.php',
      'pacjenci.id apps/stary/db/schema.sql',
      'pacjenci.pesel apps/klinika/migrations/Version1.php',
      'pacjenci.pesel apps/stary/db/schema.sql',
    ]);
  });

  it('Laravel migrations and entities of Doctrine in two folders are both read', () => {
    const got = read({
      'panel/src/Entity/Pacjent.php': pacjent,
      'sklep/database/migrations/2024_01_01_000000_create_klienci.php': `<?php\nreturn new class extends Migration {\n    public function up(): void\n    {\n        Schema::create('klienci', function (Blueprint $table) {\n            $table->id();\n            $table->string('email');\n        });\n    }\n};\n`,
    });
    expect(got.ids).toEqual(['Pacjent.id', 'Pacjent.pesel', 'klienci.email', 'klienci.id']);
  });

  it('entities alone, without any migration, are a schema', () => {
    const got = read({ 'src/Entity/Pacjent.php': pacjent });
    expect(got.ids).toEqual(['Pacjent.id', 'Pacjent.pesel']);
    expect(got.incomplete).toEqual([]);
  });
});

describe('hostile files', () => {
  const timed = (files: Record<string, string>): ReturnType<typeof read> => {
    const start = Date.now();
    const got = read(files);
    expect(Date.now() - start).toBeLessThan(20_000);
    return got;
  };

  it('ten thousand mapped properties', () => {
    const body = Array.from(
      { length: 10_000 },
      (_, i) => `    #[ORM\\Column(length: 11)]\n    private string $p${i};`,
    ).join('\n');
    const got = timed({ 'src/Entity/Osoba.php': entity(body) });
    expect(got.fields).toHaveLength(10_000);
  });

  it('an attribute and an annotation nested very deep', () => {
    const deep = `${'['.repeat(5000)}1${']'.repeat(5000)}`;
    const braces = `${'{'.repeat(5000)}"x"${'}'.repeat(5000)}`;
    const got = timed({
      'src/Entity/Osoba.php': entity(
        `    #[ORM\\Column(options: ${deep})]\n    private string $pesel;\n    /** @ORM\\Column(options=${braces}) */\n    private $nip;\n    #[ORM\\Column]\n    private string $imie;`,
      ),
    });
    expect(got.field('Osoba.imie')).toBeDefined();
    // the first one is named or read, never lost without a word
    expect(got.ids.includes('Osoba.pesel') || got.named.includes('src/Entity/Osoba.php:8')).toBe(
      true,
    );
    expect(got.ids).toContain('Osoba.nip');
  });

  it('an attribute, a docblock and an annotation that never close', () => {
    for (const tail of [
      `    #[ORM\\Column(length: 11\n    private string $pesel;`,
      `    /** @ORM\\Column(type="string\n    private $pesel;`,
      `    /** @ORM\\Column(type="string", options={"comment": "x" */\n    private $pesel;\n    #[ORM\\Column]\n    private string $imie;`,
    ]) {
      const got = timed({ 'src/Entity/Osoba.php': entity(tail) });
      expect(got.fields.length + got.named.length + got.incomplete.length).toBeGreaterThan(0);
    }
  });

  it('a megabyte of blanks and of quotes inside annotations', () => {
    const got = timed({
      'src/Entity/Osoba.php': entity(
        `    /** @ORM\\Column(type="string",${' '.repeat(1_000_000)}length=11) */\n    private $pesel;\n    /** @ORM\\Column(options={"comment": "${'" "'.repeat(100_000)}"}) */\n    private $nip;\n    /** ${'@ORM\\Column('.repeat(50_000)} */\n    private $regon;`,
      ),
    });
    expect(got.field('Osoba.pesel')?.fullType).toBe('string(11)');
  });

  it('a comment of a megabyte is cut, a name with a control character is refused and named', () => {
    const got = timed({
      'src/Entity/Osoba.php': entity(
        `    #[ORM\\Column(options: ['comment' => '${'PESEL '.repeat(200_000)}'])]\n    private string $pesel;\n    #[ORM\\Column(name: "zl\\x00a\\nnazwa")]\n    private string $zla;\n    #[ORM\\Column(name: 'o"sob\\'a')]\n    private string $cudzyslow;`,
      ),
    });
    expect((got.field('Osoba.pesel') as { comment?: string }).comment).toHaveLength(500);
    expect(got.field('Osoba.zla')).toBeUndefined();
    expect(got.named).toEqual(['src/Entity/Osoba.php:10']);
    expect(got.field('Osoba.cudzyslow')?.columnName).toBe(`o"sob'a`);
  });

  it('classes that extend and embed each other in a circle', () => {
    const got = timed({
      'src/Entity/A.php': `${HEAD}#[ORM\\Entity]\nclass A extends B\n{\n    use T;\n    #[ORM\\Column]\n    private string $a;\n    #[ORM\\Embedded(class: A::class)]\n    private A $ja;\n}\n`,
      'src/Entity/B.php': `${HEAD}#[ORM\\MappedSuperclass]\nclass B extends A\n{\n    #[ORM\\Column]\n    private string $b;\n}\n`,
      'src/Entity/T.php': `${HEAD}trait T\n{\n    use T;\n    #[ORM\\Column]\n    private string $t;\n}\n`,
    });
    expect(got.ids).toEqual(expect.arrayContaining(['A.a', 'A.b', 'A.t']));
  });
});

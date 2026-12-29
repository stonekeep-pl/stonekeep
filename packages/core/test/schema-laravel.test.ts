/**
 * Laravel migrations. The example project (an invented Polish shop) and the list of its columns below
 * were written before the parser; the cases under "single constructs" and "hostile" after it.
 */
import { describe, expect, it } from 'vitest';
import { collectSchemaFields, loadConfig } from '../src/index.js';
import {
  categories,
  example,
  inFolder,
  lineOf,
  measure,
  read,
  readFolder,
} from './schema-kinds.js';

const SHOP = example('laravel-sklep');
const M = 'database/migrations/';

/** Every column of the shop that the files fix, by the table it ends up in. */
const TABLES: Record<string, string[]> = {
  klienci: [
    'id',
    'imie',
    'nazwisko',
    'email',
    'telefon_komorkowy',
    'pesel',
    'data_urodzenia',
    'haslo',
    'remember_token',
    'created_at',
    'updated_at',
    'deleted_at',
    'alergie',
    'zgoda_marketing',
    'numer_dowodu',
  ],
  adresy_dostawy: [
    'id',
    'klient_id',
    'ulica',
    'nr_domu',
    'nr_lokalu',
    'kod_pocztowy',
    'miejscowosc',
    'kraj',
    'telefon_kontaktowy',
  ],
  kategorie: ['id', 'nazwa', 'kategoria_nadrzedna_id'],
  produkty: [
    'id',
    'kategoria_id',
    'nazwa',
    'sku',
    'cena',
    'stan_magazynowy',
    'opis',
    'parametry',
    'created_at',
    'updated_at',
  ],
  zamowienia: [
    'id',
    'klient_id',
    'numer',
    'status',
    'kwota',
    'uwagi_klienta',
    'adres_dostawy_id',
    'ip_zamowienia',
    'created_at',
    'updated_at',
  ],
  pozycje_zamowienia: ['id', 'zamowienie_id', 'produkt_id', 'ilosc', 'cena'],
  firmy: ['id', 'klient_id', 'nazwa', 'nip', 'regon'],
  newsletter: ['id', 'email', 'ip_zapisu'],
  reklamacje: ['id', 'zamowienie_id', 'opis_wady', 'numer_rachunku_zwrotu'],
  komentarze: ['id', 'autor_type', 'autor_id', 'moderator_id', 'tresc', 'created_at', 'updated_at'],
  punkty_odbioru: ['id', 'nazwa'],
};
const READABLE = Object.entries(TABLES).flatMap(([t, cols]) => cols.map((c) => `${t}.${c}`));
/**
 * Columns that exist and that the files do not fix for a reader who runs nothing: a table with a prefix
 * from the configuration, names from a loop, SQL with a variable inside.
 */
const BEYOND = [
  '?logi.id',
  '?logi.email_logujacego',
  'zamowienia.karta_numer',
  'zamowienia.karta_wlasciciel',
  '?.pesel_opiekuna',
];
const LAST = `${M}2024_05_01_000000_places_not_read.php`;
/** The places that cannot be read, each by the line a person would point at. */
const unreadPlaces = (): string[] => [
  `${LAST}:${lineOf(SHOP, LAST, '$table->adresPolski')}`,
  `${LAST}:${lineOf(SHOP, LAST, '$this->stemple')}`,
  `${LAST}:${lineOf(SHOP, LAST, "Schema::create(config('sklep.prefiks')")}`,
  `${LAST}:${lineOf(SHOP, LAST, '$table->string($kolumna)')}`,
  `${LAST}:${lineOf(SHOP, LAST, 'DB::statement("ALTER TABLE {$tabela}')}`,
  `${LAST}:${lineOf(SHOP, LAST, "$table->dropColumn('data_urodzenia')")}`,
];

describe('the shop: migrations of Laravel from the first to the last', () => {
  const got = readFolder(SHOP);

  it('finds every column that the files fix, and no other', () => {
    expect(got.ids).toEqual([...READABLE].sort());
    expect(got.incomplete).toEqual([]);
  });

  it('measure: columns found, wrong ones, unread places named', () => {
    const m = measure(got, { columns: [...READABLE, ...BEYOND], unread: unreadPlaces() });
    expect(m).toEqual({
      found: READABLE.length,
      all: READABLE.length + BEYOND.length,
      wrong: [],
      missed: BEYOND,
      named: 6,
      unread: 6,
    });
    // and nothing else was named: a word about a place that was read is noise
    expect(got.named).toEqual(unreadPlaces().sort());
    expect(READABLE.length).toBe(73);
  });

  it('follows the history: renamed, removed, dropped', () => {
    expect(got.ids).not.toContain('klienci.telefon');
    expect(got.ids).not.toContain('klienci.nip');
    expect(got.ids.filter((id) => id.startsWith('adresy.'))).toEqual([]);
    expect(got.ids).not.toContain('adresy_dostawy.created_at');
    expect(got.ids.filter((id) => id.startsWith('newsletter_stary.'))).toEqual([]);
  });

  it('does not run down(), and reads no table from a comment, a text, a model or a seeder', () => {
    expect(got.ids.filter((id) => /falszywa|wymyslone|seederze/.test(id))).toEqual([]);
    expect(got.ids).toContain('reklamacje.id');
  });

  it('keeps types, keys, comments and the place of each column', () => {
    const pesel = got.field('klienci.pesel');
    const first = `${M}2024_01_10_000000_create_klienci_table.php`;
    expect(pesel).toMatchObject({
      rawType: 'char(11)',
      source: 'sql',
      location: { file: first, line: lineOf(SHOP, first, "'pesel'") },
    });
    expect(pesel?.comment).toBe('PESEL, tylko przy sprzedaży na raty');
    expect(got.field('klienci.id')).toMatchObject({ primaryKey: true, rawType: 'bigint unsigned' });
    expect(got.field('klienci.email')?.rawType).toBe('varchar(190)');
    const second = `${M}2024_02_01_000000_change_klienci_add_firmy.php`;
    expect(got.field('klienci.alergie')).toMatchObject({
      rawType: 'text',
      location: { file: second, line: lineOf(SHOP, second, "$table->text('alergie')") },
    });
    expect(got.field('klienci.alergie')?.comment).toBe(
      'alergie pokarmowe, do zamówień z cateringu',
    );
    expect(got.field('klienci.telefon_komorkowy')?.rawType).toBe('varchar(20)');
    expect(got.field('adresy_dostawy.klient_id')?.references).toBe('klienci');
    expect(got.field('zamowienia.adres_dostawy_id')?.references).toBe('adresy');
    expect(got.field('kategorie.kategoria_nadrzedna_id')?.references).toBe('kategorie');
    expect(got.field('pozycje_zamowienia.zamowienie_id')?.references).toBe('zamowienia');
    expect(got.field('produkty.cena')?.rawType).toBe('decimal(10,2)');
    expect(got.field('komentarze.id')).toMatchObject({ primaryKey: true, rawType: 'uuid' });
    const raw = `${M}2024_03_15_000000_raw_sql.php`;
    expect(got.field('reklamacje.numer_rachunku_zwrotu')).toMatchObject({
      rawType: 'VARCHAR(34)',
      location: { file: raw, line: lineOf(SHOP, raw, 'numer_rachunku_zwrotu') },
    });
    expect(got.field('klienci.numer_dowodu')?.comment).toBe('seria i numer dowodu osobistego');
    expect(got.field('reklamacje.zamowienie_id')?.references).toBe('zamowienia');
  });

  it('says in words what was not read', () => {
    const said = got.notChecked.map((n) => n.what).join('\n');
    expect(said).toMatch(/"adresPolski" on table "punkty_odbioru".*macro/);
    expect(said).toMatch(/table "punkty_odbioru" is handed to code/);
    expect(said).toMatch(/a table whose name is made at run time/);
    expect(said).toMatch(/a column of table "zamowienia" whose name is made at run time/);
    expect(said).toMatch(/SQL that is put together at run time/);
    expect(said).toMatch(/removal of columns of table "klienci" under a condition.*kept/);
    // the words never carry text of the project beyond names
    expect(said).not.toMatch(/sklep\.prefiks|TABELA_OPIEKUNOW/);
  });

  it('scan: the map has PESEL, health and addresses, and the catalogue is no personal data', () => {
    const { map, asked } = categories(SHOP);
    expect(map['klienci.pesel']).toBe('government_id');
    expect(map['klienci.numer_dowodu']).toBe('government_id');
    expect(map['klienci.email']).toBe('contact');
    expect(map['klienci.alergie']).toBe('health');
    expect(map['adresy_dostawy.kod_pocztowy']).toBe('location');
    expect(map['reklamacje.numer_rachunku_zwrotu']).toBe('financial');
    // the NIP of a company is a question to a person, as it is for the same table in SQL
    expect(asked).toContain('firmy.nip');
    expect(Object.keys(map).filter((id) => /^(?:produkty|kategorie)\./.test(id))).toEqual([]);
  });
});

const HEAD =
  '<?php\nuse Illuminate\\Database\\Migrations\\Migration;\nuse Illuminate\\Database\\Schema\\Blueprint;\nuse Illuminate\\Support\\Facades\\Schema;\n';
/** A migration whose `up()` holds the given statements; they start on line 10. */
const migration = (up: string, more = ''): string =>
  `${HEAD}\nreturn new class extends Migration\n{\n    public function up(): void\n    {\n${up}\n    }\n${more}};\n`;
const one = (up: string, more = '') =>
  read({ [`${M}2024_01_01_000000_x.php`]: migration(up, more) });

describe('single constructs', () => {
  it('a file without a class, as old projects and tests have it', () => {
    const r = read({
      [`${M}2024_01_01_000000_x.php`]:
        "<?php\nSchema::create('uczniowie', function ($table) {\n  $table->id();\n  $table->string('pesel', 11);\n});\n",
    });
    expect(r.ids).toEqual(['uczniowie.id', 'uczniowie.pesel']);
    expect(r.field('uczniowie.pesel')?.location.line).toBe(4);
    expect(r.notChecked).toEqual([]);
  });

  it('an arrow function, named arguments, another connection, addColumn', () => {
    const r = one(
      "Schema::connection('archiwum')->create('a', fn (Blueprint $t) => $t->string(column: 'imie', length: 40));\n" +
        "Schema::table('a', function (Blueprint $t) { $t->addColumn('string', 'drugie_imie'); $t->decimal('kwota', places: 4); });",
    );
    expect(r.ids).toEqual(['a.drugie_imie', 'a.imie', 'a.kwota']);
    expect(r.field('a.imie')?.rawType).toBe('varchar(40)');
    expect(r.field('a.kwota')?.rawType).toBe('decimal(8,4)');
  });

  it('a name the file fixes: a constant, a property, a variable, a text with a name inside', () => {
    const r = one(
      '$t = self::T;\nSchema::create($t, function (Blueprint $table) { $table->string(self::KOLUMNA); });\n' +
        'Schema::create("{$this->prefiks}osoby", function (Blueprint $table) { $table->id(); });\n' +
        "Schema::create(self::T . '_archiwum', function (Blueprint $table) { $table->id(); });",
      "    const T = 'pacjenci';\n    const KOLUMNA = 'pesel';\n    protected $prefiks = 'kadry_';\n",
    );
    expect(r.ids).toEqual(['kadry_osoby.id', 'pacjenci.pesel', 'pacjenci_archiwum.id']);
    expect(r.notChecked).toEqual([]);
  });

  it('a property that a method sets is no fixed name', () => {
    const r = one(
      'Schema::create($this->tabela, function (Blueprint $table) { $table->id(); });',
      "    protected $tabela = 'a';\n    public function __construct() { $this->tabela = config('x'); }\n",
    );
    expect(r.ids).toEqual([]);
    expect(r.notChecked).toEqual([expect.objectContaining({ line: 10, kind: 'statement' })]);
  });

  it('the table that constrained() takes, as Laravel makes it', () => {
    const r = one(
      "Schema::create('a', function (Blueprint $table) {\n" +
        "$table->foreignId('user_id')->constrained();\n" +
        "$table->foreignId('category_id')->constrained()->nullOnDelete();\n" +
        "$table->foreignId('klient_id')->constrained(table: 'klienci');\n" +
        "$table->foreignId('autor_id');\n" +
        '$table->foreignIdFor(Uzytkownik::class);\n});',
    );
    expect(r.field('a.user_id')?.references).toBe('users');
    expect(r.field('a.category_id')?.references).toBe('categories');
    expect(r.field('a.klient_id')?.references).toBe('klienci');
    expect(r.field('a.autor_id')?.references).toBeUndefined();
    // the name follows the custom of Laravel, and the reader says that it did not see the model
    expect(r.ids).toContain('a.uzytkownik_id');
    expect(r.notChecked).toEqual([
      expect.objectContaining({
        line: 15,
        what: expect.stringContaining('custom of Laravel') as unknown,
      }),
    ]);
  });

  it('a method of the same class is read where it is called', () => {
    const r = one(
      "$this->osoby();\nSchema::table('osoby', function (Blueprint $table) { $table->renameColumn('tel', 'telefon'); });\n" +
        "Schema::create('firmy', function (Blueprint $table) {\n$table->id();\n$this->adres($table, 'siedziba');\n});",
      "    private function osoby(): void\n    {\n        Schema::create('osoby', function (Blueprint $table) { $table->string('tel'); });\n    }\n" +
        "    private function adres(Blueprint $t, string $co): void\n    {\n        $t->string($co . '_ulica');\n        $t->string($co . '_kod');\n    }\n",
    );
    expect(r.ids).toEqual([
      'firmy.id',
      'firmy.siedziba_kod',
      'firmy.siedziba_ulica',
      'osoby.telefon',
    ]);
    // the columns of the helper stand on the line where the table takes them
    expect(r.field('firmy.siedziba_ulica')?.location.line).toBe(14);
    expect(r.notChecked).toEqual([]);
  });

  it('a helper above up() runs when it is called, not where it is written', () => {
    const file =
      `${HEAD}\nclass X extends Migration\n{\n` +
      "    private function druga(): void\n    {\n        Schema::table('a', function (Blueprint $table) { $table->dropColumn('stara'); });\n    }\n" +
      "    public function up(): void\n    {\n        Schema::create('a', function (Blueprint $table) { $table->string('stara'); $table->string('nowa'); });\n        $this->druga();\n    }\n}\n";
    const r = read({ [`${M}2024_01_01_000000_x.php`]: file });
    expect(r.ids).toEqual(['a.nowa']);
    expect(r.incomplete).toEqual([]);
  });

  it('a method that calls itself ends', () => {
    const r = one(
      '$this->raz();',
      "    private function raz(): void { Schema::create('a', function (Blueprint $table) { $table->id(); }); $this->raz(); }\n",
    );
    expect(r.ids).toEqual(['a.id']);
  });

  it('a method of a trait or a parent is named, a method of the base class is not', () => {
    const r = one('$this->tabeleKadr();\n$this->abortIf(false, "x");', '    use Kadry;\n');
    expect(r.notChecked).toEqual([
      expect.objectContaining({ line: 10, name: 'tabeleKadr', kind: 'statement' }),
    ]);
    expect(one('$this->cokolwiek();').notChecked).toEqual([]);
  });

  it('a change inside code that is not followed is named', () => {
    const r = one(
      "Schema::create('a', function (Blueprint $table) { $table->id(); });\n" +
        "collect(['a'])->each(function ($t) {\n    Schema::dropIfExists($t);\n});\n" +
        "array_map(fn ($sql) => DB::statement($sql), ['DROP TABLE a']);",
    );
    expect(r.ids).toEqual(['a.id']);
    expect(r.named).toEqual([`${M}2024_01_01_000000_x.php:12`, `${M}2024_01_01_000000_x.php:14`]);
  });

  it('a question to the schema is no condition; any other condition keeps what it would remove', () => {
    const r = one(
      "Schema::create('a', function (Blueprint $table) { $table->string('x'); $table->string('y'); $table->string('z'); });\n" +
        "if (Schema::hasColumn('a', 'x')) {\n    Schema::table('a', function (Blueprint $table) { $table->dropColumn('x'); });\n}\n" +
        "if (! Schema::hasColumn('a', 'nowa')) {\n    Schema::table('a', function (Blueprint $table) { $table->string('nowa'); });\n}\n" +
        "if (app()->environment('production')) {\n    Schema::table('a', function (Blueprint $table) { $table->dropColumn('y'); $table->string('tylko_prod'); });\n    Schema::drop('a');\n    DB::statement('ALTER TABLE a DROP COLUMN z');\n}",
    );
    expect(r.ids).toEqual(['a.nowa', 'a.tylko_prod', 'a.y', 'a.z']);
    expect(r.notChecked.map((n) => [n.line, n.kind])).toEqual([
      [18, 'change'],
      [19, 'change'],
      [20, 'later'],
    ]);
  });

  it('a class without up(): what it creates is read, what it removes is kept and named', () => {
    const r = read({
      'app/Instalator.php':
        "<?php\nclass Instalator\n{\n    public function instaluj(): void\n    {\n        Schema::create('wtyczka_osoby', function ($table) { $table->string('email'); });\n    }\n" +
        "    public function odinstaluj(): void\n    {\n        Schema::dropIfExists('wtyczka_osoby');\n    }\n}\n",
    });
    expect(r.ids).toEqual(['wtyczka_osoby.email']);
    expect(r.notChecked).toEqual([expect.objectContaining({ line: 10, kind: 'change' })]);
  });

  it('raw SQL: joined pieces keep their lines, a comment swallows nothing', () => {
    const r = one(
      "DB::statement('CREATE TABLE a (id INT, ' .\n    'pesel CHAR(11), ' .\n    'email VARCHAR(190)) -- koniec');\n" +
        "DB::statement('ALTER TABLE a ADD nip CHAR(10) /* firmy */');\n" +
        'DB::statement("ALTER TABLE a ADD uwagi TEXT COMMENT \'dla obsługi; -- nie komentarz\'");',
    );
    expect(r.ids).toEqual(['a.email', 'a.id', 'a.nip', 'a.pesel', 'a.uwagi']);
    expect(r.field('a.pesel')?.location.line).toBe(11);
    expect(r.field('a.email')?.location.line).toBe(12);
    expect(r.field('a.uwagi')?.comment).toBe('dla obsługi; -- nie komentarz');
    expect(r.incomplete).toEqual([]);
  });

  it('raw SQL that never closes a quote is named, and what follows is still read', () => {
    const r = one(
      'DB::statement("ALTER TABLE a ADD x TEXT COMMENT \'bez końca");\n' +
        'DB::statement("/* bez końca");\n' +
        "Schema::create('b', function (Blueprint $table) { $table->string('pesel'); });",
    );
    expect(r.ids).toEqual(['b.pesel']);
    expect(r.notChecked.map((n) => [n.line, n.kind])).toEqual([
      [10, 'later'],
      [11, 'later'],
    ]);
    expect(r.incomplete).toEqual([]);
  });

  it('SQL in code that is no migration: a query is nothing, a table is named', () => {
    const r = read({
      'db/a.sql': 'CREATE TABLE a (id int);',
      'app/Raport.php':
        '<?php\nclass Raport\n{\n    public function licz(): void\n    {\n        DB::statement(\'SET SESSION sql_mode = ""\');\n' +
        "        DB::statement('CREATE TEMPORARY TABLE tmp_raport (email VARCHAR(190))');\n    }\n}\n",
    });
    expect(r.ids).toEqual(['a.id']);
    expect(r.notChecked).toEqual([expect.objectContaining({ line: 7, kind: 'later' })]);
    expect(r.incomplete).toEqual([]);
  });

  it('PHP that is broken is said for a migration, and for no other file', () => {
    const broken =
      "<?php\nSchema::create('a', function ($table) {\n  $table->string('pesel);\n});\n";
    const r = read({
      [`${M}2024_01_01_000000_x.php`]: broken,
      'app/Inne.php': "<?php\n$x = 'bez końca;\n",
    });
    expect(r.ids).toEqual([]);
    expect(r.incomplete).toEqual([
      expect.stringMatching(
        /^Could not parse database\/migrations\/2024_01_01_000000_x\.php: the PHP is broken near line \d+/,
      ),
    ]);
  });
});

describe('several kinds in one project', () => {
  const create = (table: string, columns: string): string =>
    migration(`Schema::create('${table}', function (Blueprint $table) {\n${columns}\n});`);
  const KLIENCI =
    "$table->id();\n$table->string('email');\n$table->char('pesel', 11);\n$table->string('fax');";
  const DUMP =
    'CREATE TABLE `klienci` (\n  `id` bigint unsigned NOT NULL AUTO_INCREMENT,\n  `email` varchar(255) NOT NULL,\n  `pesel` char(11) NOT NULL,\n  `fax` varchar(255) NOT NULL,\n  PRIMARY KEY (`id`)\n);\n' +
    'CREATE TABLE `migrations` (`id` int unsigned NOT NULL, `migration` varchar(255) NOT NULL, `batch` int NOT NULL);\n';
  const LATER = migration(
    "Schema::table('klienci', function (Blueprint $table) {\n$table->dropColumn('fax');\n$table->renameColumn('email', 'e_mail');\n$table->string('telefon');\n});",
  );
  const AFTER = ['klienci.e_mail', 'klienci.id', 'klienci.pesel', 'klienci.telefon'];
  const tables = (r: ReturnType<typeof read>): string[] =>
    r.ids.filter((id) => !id.startsWith('migrations.'));

  it('a dump of Laravel that names the old migrations: they are not run a second time', () => {
    const r = read({
      'database/schema/mysql-schema.sql': `${DUMP}INSERT INTO \`migrations\` (\`id\`, \`migration\`, \`batch\`) VALUES (1,'2024_01_01_000000_create_klienci',1);\n`,
      [`${M}2024_01_01_000000_create_klienci.php`]: create('klienci', KLIENCI),
      [`${M}2024_06_01_000000_change_klienci.php`]: LATER,
    });
    expect(tables(r)).toEqual(AFTER);
    expect(r.warnings).toEqual([]);
    expect(r.incomplete).toEqual([]);
    expect(r.field('klienci.pesel')?.location.file).toBe('database/schema/mysql-schema.sql');
    expect(r.field('klienci.telefon')?.location.file).toBe(
      `${M}2024_06_01_000000_change_klienci.php`,
    );
  });

  it('a dump after --prune: only the new migrations are left, and they run after it', () => {
    const r = read({
      'sklep/database/schema/pgsql-schema.sql': DUMP.replaceAll('`', '"'),
      [`sklep/${M}2024_06_01_000000_change_klienci.php`]: LATER,
    });
    expect(tables(r)).toEqual(AFTER);
    expect(r.warnings).toEqual([]);
  });

  it('a dump that names no migration beside all of them: one table, and a question only where they differ', () => {
    const same = read({
      'database/schema/mysql-schema.sql': DUMP,
      [`${M}2024_01_01_000000_create_klienci.php`]: create('klienci', KLIENCI),
    });
    expect([...new Set(tables(same))]).toEqual([
      'klienci.email',
      'klienci.fax',
      'klienci.id',
      'klienci.pesel',
    ]);
    expect(same.warnings).toEqual([]);
    const differ = read({
      'database/schema/mysql-schema.sql': DUMP,
      [`${M}2024_01_01_000000_create_klienci.php`]: create(
        'klienci',
        `${KLIENCI}\n$table->string('nip');`,
      ),
    });
    expect(differ.warnings).toEqual([
      expect.stringMatching(/Table "klienci" is defined 2 times.*nip only in/),
    ]);
  });

  it('a hand-made SQL file beside the migrations gives each column once in the map', () =>
    inFolder(
      {
        'db/schema.sql':
          'CREATE TABLE klienci (id bigint, email varchar(255), pesel char(11), fax varchar(255));\n',
        [`${M}2024_01_01_000000_create_klienci.php`]: create('klienci', KLIENCI),
      },
      (dir) => {
        expect(readFolder(dir).warnings).toEqual([]);
        const { map } = categories(dir);
        expect(Object.keys(map).sort()).toEqual(['klienci.email', 'klienci.fax', 'klienci.pesel']);
      },
    ));

  it('SQL files and PHP files of one folder run in the order of their names', () => {
    const r = read({
      [`${M}2024_01_01_000000_create.php`]: create('klienci', KLIENCI),
      [`${M}2024_02_01_000000_rename.sql`]:
        'ALTER TABLE klienci RENAME COLUMN fax TO faks;\nALTER TABLE klienci DROP COLUMN pesel;\n',
      [`${M}2024_03_01_000000_more.php`]: migration(
        "Schema::table('klienci', function (Blueprint $table) { $table->renameColumn('faks', 'telefaks'); });",
      ),
    });
    expect(r.ids).toEqual(['klienci.email', 'klienci.id', 'klienci.telefaks']);
    expect(r.warnings).toEqual([]);
  });
});

describe('hostile files', () => {
  const NAME = `${M}2024_01_01_000000_x.php`;

  it('names with quotes, SQL inside and signs that no database takes', () => {
    const r = one(
      "Schema::create('a', function (Blueprint $table) {\n" +
        "$table->string('x\"); DROP TABLE a; --');\n" +
        '$table->string("o\'brien `q` \\"z\\"");\n' +
        '$table->string("zna\\x00k");\n' +
        '$table->string("dwie\nlinie");\n' +
        "$table->string('uko\\\\sny');\n" +
        "$table->string('');\n" +
        "$table->string('imię_matki')->comment(\"a'b */ -- \\\\ c\nd\");\n" +
        "$table->string('ok');\n});\n" +
        "Schema::create('b\"c.d', function (Blueprint $table) { $table->id(); });\n" +
        'Schema::create("e\n", function (Blueprint $table) { $table->id(); });',
    );
    expect(r.ids).toEqual([
      'a.imię_matki',
      'a.o\'brien `q` "z"',
      'a.ok',
      'a.x"); DROP TABLE a; --',
      'd.id',
    ]);
    expect(r.field('d.id')?.schema).toBe('b"c');
    expect(r.field('a.imię_matki')?.comment).toBe('a b */ --   c d');
    // every name that was refused has its line
    expect(r.notChecked.map((n) => n.line)).toEqual([13, 14, 16, 17, 23]);
    expect(r.incomplete).toEqual([]);
  });

  it('a name longer than any database allows is said by the scan, not judged', () => {
    const r = one(
      `Schema::create('a', function (Blueprint $table) { $table->string('${'x'.repeat(600)}'); $table->string('ok'); });`,
    );
    expect(r.ids).toEqual(['a.ok']);
    expect(r.incomplete).toEqual([expect.stringMatching(/A name of 600 characters/)]);
  });

  it('a very large migration is read in bounded time', () => {
    const columns = Array.from(
      { length: 60_000 },
      (_, i) => `$table->string('kolumna_${i}', 40)->nullable();`,
    );
    const started = Date.now();
    const r = one(
      `Schema::create('wielka', function (Blueprint $table) {\n${columns.join('\n')}\n});`,
    );
    expect(r.ids.length).toBe(60_000);
    expect(r.field('wielka.kolumna_59999')?.location.line).toBe(60_010);
    expect(Date.now() - started).toBeLessThan(30_000);
  });

  it('nesting deeper than any real file is refused in words', () => {
    const deep = `${'['.repeat(20_000)}${']'.repeat(20_000)}`;
    const r = read({
      [NAME]: migration(
        `Schema::create('a', function (Blueprint $table) { $table->id(); });\n$x = ${deep};`,
      ),
      'db/b.sql': 'CREATE TABLE b (id int);',
    });
    expect(r.ids).toEqual(['b.id']);
    expect(r.incomplete).toEqual([
      expect.stringMatching(/^Could not parse database\/migrations\/.*broken near line/),
    ]);
  });

  it('a chain of ten thousand calls and a text of a megabyte do not stop the scan', () => {
    const chain = `$table->string('a')${'->nullable()'.repeat(10_000)};`;
    const r = one(
      `Schema::create('a', function (Blueprint $table) {\n${chain}\n$table->string('b')->comment('${'ż'.repeat(1_000_000)}');\n});`,
    );
    expect(r.ids).toEqual(['a.a', 'a.b']);
  });

  it('when the time is up the files are named', () =>
    inFolder(
      Object.fromEntries(
        Array.from({ length: 30 }, (_, i) => [
          `${M}2024_01_${String(i + 1).padStart(2, '0')}_000000_x.php`,
          migration(
            `Schema::create('t${i}', function (Blueprint $table) {\n${"$table->string('a');\n".repeat(2000)}});`,
          ),
        ]),
      ),
      (dir) => {
        const r = collectSchemaFields(loadConfig(dir), { ms: 1 });
        expect(r.incomplete.join('\n')).toMatch(/the time for reading was up/);
      },
    ));
});

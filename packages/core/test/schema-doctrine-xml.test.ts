/**
 * The XML mapping of Doctrine ORM. The example project (an invented Polish shop on Sylius) and the list
 * of its columns were written after the reader, before the reader ran for the first time. The other
 * cases were written after that run.
 */
import { describe, expect, it } from 'vitest';
import { XmlRefused, readXml } from '../src/parsers/doctrine-xml.js';
import { categories, example, measure, read, readFolder } from './schema-kinds.js';

const SHOP = example('sylius-sklep');
const ENTITIES: Record<string, string[]> = {
  Klient: [
    'pesel',
    'nip',
    'numerKartyStalegoKlienta',
    'daneDoFaktury.nazwaFirmy',
    'daneDoFaktury.ulica',
    'daneDoFaktury.kodPocztowy',
    'daneDoFaktury.miejscowosc',
  ],
  Reklamacja: [
    'opis',
    'numerRachunkuDoZwrotu',
    'telefonKontaktowy',
    'klient',
    // from the mapped parent, which the PHP class names
    'id',
    'utworzono',
  ],
  Producent: ['id', 'nazwa', 'kraj'],
};
const COLUMNS = Object.entries(ENTITIES).flatMap(([e, fields]) => fields.map((f) => `${e}.${f}`));
/** The parent of Sylius that lies in a package, and the mapping with a DOCTYPE. */
const UNREAD = ['config/doctrine/Klient.orm.xml:7', 'config/doctrine/Wysylka.orm.xml:2'];

describe('the shop on Sylius: entities mapped in XML', () => {
  const got = readFolder(SHOP);

  it('measure: every mapped column found once, none invented, every unread place named', () => {
    const m = measure(got, { columns: COLUMNS, unread: UNREAD });
    expect(m.missed).toEqual([]);
    expect(m.wrong).toEqual([]);
    expect(`${m.found} of ${m.all}`).toBe('16 of 16');
    expect(`${m.named} of ${m.unread}`).toBe('2 of 2');
    expect(got.named).toEqual(UNREAD);
    expect(got.incomplete).toEqual([]);
  });

  it('a field carries the file and line of the mapping, the table, the column, the type, the comment', () => {
    const pesel = got.field('Klient.pesel');
    expect(pesel).toMatchObject({
      source: 'doctrine',
      tableName: 'sylius_customer',
      fullType: 'string(11)',
      location: { file: 'config/doctrine/Klient.orm.xml', line: 8 },
    });
    expect((pesel as { comment?: string }).comment).toBe(
      'PESEL klienta, potrzebny do umowy ratalnej',
    );
    expect(got.field('Klient.numerKartyStalegoKlienta')?.columnName).toBe('nr_karty');
    // the same name as the property is no other name
    expect(got.field('Klient.nip')?.columnName).toBeUndefined();
    expect((got.field('Reklamacja.opis') as { comment?: string }).comment).toBe(
      'opis wady; bywa w nim stan zdrowia klienta (alergia, uraz)',
    );
    expect(got.field('Producent.id')).toMatchObject({ primaryKey: true, rawType: 'integer' });
  });

  it('the embedded class, the mapped parent and the relation', () => {
    expect(got.field('Klient.daneDoFaktury.kodPocztowy')).toMatchObject({
      columnName: 'faktura_kod_pocztowy',
      tableName: 'sylius_customer',
      location: { file: 'config/doctrine/FakturaDane.orm.xml', line: 6 },
    });
    expect(got.field('Reklamacja.id')).toMatchObject({
      primaryKey: true,
      tableName: 'app_reklamacja',
      location: { file: 'config/doctrine/Znaczniki.orm.xml', line: 4 },
    });
    expect(got.field('Reklamacja.klient')).toMatchObject({
      columnName: 'customer_id',
      references: 'Klient',
    });
    expect(got.ids.filter((id) => /^(?:FakturaDane|Znaczniki)\./.test(id))).toEqual([]);
  });

  it('what is no column of the table is none', () => {
    expect(got.field('Klient.reklamacje')).toBeUndefined();
    expect(got.field('Klient.poleBezMapowania')).toBeUndefined();
    expect(got.ids.filter((id) => /wysylka|container|parameter|service/i.test(id))).toEqual([]);
  });

  it('the parent from the package and the file with a DOCTYPE are said', () => {
    const named = Object.fromEntries(got.notChecked.map((n) => [`${n.file}:${n.line ?? 0}`, n]));
    expect(named['config/doctrine/Klient.orm.xml:7']).toMatchObject({
      kind: 'base',
      name: 'BaseCustomer',
    });
    expect(named['config/doctrine/Wysylka.orm.xml:2']).toMatchObject({
      kind: 'form',
      name: 'Doctrine XML mapping',
    });
    expect(named['config/doctrine/Wysylka.orm.xml:2']?.what).toContain('DOCTYPE');
  });

  it('the scan finds the personal data of the shop and leaves the producer alone', () => {
    const { map, asked } = categories(SHOP);
    const known = new Set([...Object.keys(map), ...asked]);
    for (const id of [
      'Klient.pesel',
      'Klient.nip',
      'Klient.daneDoFaktury.ulica',
      'Klient.daneDoFaktury.kodPocztowy',
      'Reklamacja.telefonKontaktowy',
      'Reklamacja.numerRachunkuDoZwrotu',
    ])
      expect(known.has(id), id).toBe(true);
    expect(map['Klient.pesel']).toBe('government_id');
    expect(Object.keys(map).filter((id) => id.startsWith('Producent.'))).toEqual([]);
  });
});

const xml = (body: string): string =>
  `<?xml version="1.0" encoding="UTF-8"?>\n<doctrine-mapping xmlns="http://doctrine-project.org/schemas/orm/doctrine-mapping">\n${body}\n</doctrine-mapping>\n`;
const php = (name: string, base = ''): string =>
  `<?php\nnamespace App\\Entity;\nclass ${name}${base === '' ? '' : ` extends ${base}`}\n{\n}\n`;

describe('the reader of XML is strict', () => {
  const refused = (src: string): string => {
    try {
      readXml(src);
      return 'read';
    } catch (error) {
      if (error instanceof XmlRefused) return `${error.why}:${error.line}`;
      throw error;
    }
  };

  it('reads elements, attributes in both quotes, the five entities, numbers, CDATA, comments', () => {
    const root = readXml(
      `<?xml version="1.0"?>\n<!-- a -->\n<a:root xmlns:a="x" k='1' l="a &amp; b &lt;&#65;&#x42;&gt;">\n  <b/>tekst &quot;x&apos; <![CDATA[<surowe & >]]>\n  <c d="e"></c>\n</a:root>\n<!-- b -->\n`,
    );
    expect(root.name).toBe('root');
    expect([...root.attributes]).toEqual([
      ['k', '1'],
      ['l', 'a & b <AB>'],
    ]);
    expect(root.children.map((c) => `${c.name}:${c.line}`)).toEqual(['b:4', 'c:5']);
    expect(root.text.trim().replace(/\s+/g, ' ')).toBe(`tekst "x' <surowe & >`);
  });

  it.each([
    ['a DOCTYPE', `<!DOCTYPE a>\n<a/>`, 'doctype:1'],
    ['an entity of its own', `<!DOCTYPE a [<!ENTITY x "y">]>\n<a>&x;</a>`, 'doctype:1'],
    ['an entity nobody declared', `<a>\n&nazwa;</a>`, 'doctype:1'],
    [
      'an external entity',
      `<!DOCTYPE a [<!ENTITY x SYSTEM "file:///etc/passwd">]><a>&x;</a>`,
      'doctype:1',
    ],
    ['a bare ampersand', `<a k="x & y"/>`, 'broken:1'],
    ['a tag closed by another', `<a>\n<b>\n</c>\n</a>`, 'broken:3'],
    ['a tag never closed', `<a>\n<b>`, 'broken:2'],
    ['an attribute twice', `<a k="1" k="2"/>`, 'broken:1'],
    ['an attribute without quotes', `<a k=1/>`, 'broken:1'],
    ['a less-than sign in an attribute', `<a k="<"/>`, 'broken:1'],
    ['two roots', `<a/>\n<b/>`, 'broken:2'],
    ['text beside the root', `<a/>\ntekst`, 'broken:1'],
    ['an empty file', ``, 'broken:1'],
    ['a comment never closed', `<a><!-- </a>`, 'broken:1'],
    ['a character number that is none', `<a>&#0;</a>`, 'broken:1'],
  ])('refuses %s', (_name, src, how) => {
    expect(refused(src)).toBe(how);
  });

  it('a mapping that is not well formed makes the scan not whole, and nothing of it is listed', () => {
    const got = read({
      'config/doctrine/Osoba.orm.xml': xml(
        `<entity name="App\\Entity\\Osoba">\n<field name="pesel" type="string"/>\n<field name="nip">\n</entity>`,
      ),
      'src/Entity/Osoba.php': php('Osoba'),
    });
    expect(got.ids).toEqual([]);
    expect(got.incomplete.join('\n')).toContain('config/doctrine/Osoba.orm.xml');
  });
});

describe('single constructs', () => {
  it('a parent of the same name from a package is named, not taken for the class itself', () => {
    const got = read({
      'config/doctrine/Customer.orm.xml': xml(
        `<entity name="App\\Entity\\Customer" table="sylius_customer">\n<field name="pesel" length="11"/>\n</entity>`,
      ),
      'src/Entity/Customer.php': `<?php\nnamespace App\\Entity;\nclass Customer extends \\Sylius\\Component\\Core\\Model\\Customer\n{\n}\n`,
    });
    expect(got.ids).toEqual(['Customer.pesel']);
    expect(got.field('Customer.pesel')?.fullType).toBe('string(11)');
    expect(got.notChecked).toEqual([
      expect.objectContaining({
        file: 'config/doctrine/Customer.orm.xml',
        line: 3,
        kind: 'base',
        name: 'Customer',
      }),
    ]);
  });

  it('a mapping whose PHP class no file defines says that its parent is not known', () => {
    const got = read({
      'config/doctrine/Osoba.orm.xml': xml(
        `<entity name="App\\Entity\\Osoba">\n<field name="pesel"/>\n</entity>`,
      ),
    });
    expect(got.ids).toEqual(['Osoba.pesel']);
    expect(got.named).toEqual(['config/doctrine/Osoba.orm.xml:3']);
    expect(got.notChecked[0]?.what).toContain('whether it has a mapped parent is not known');
  });

  it('a class mapped in XML takes the columns of a parent mapped with attributes, and the other way', () => {
    const got = read({
      'config/doctrine/Osoba.orm.xml': xml(
        `<entity name="App\\Entity\\Osoba">\n<field name="pesel"/>\n</entity>\n<mapped-superclass name="App\\Entity\\Wspolne">\n<field name="uwagi" type="text"/>\n</mapped-superclass>`,
      ),
      'src/Entity/Osoba.php': php('Osoba', 'Podstawa'),
      'src/Entity/Wspolne.php': php('Wspolne'),
      'src/Entity/Podstawa.php': `<?php\nnamespace App\\Entity;\nuse Doctrine\\ORM\\Mapping as ORM;\n#[ORM\\MappedSuperclass]\nabstract class Podstawa\n{\n    #[ORM\\Id, ORM\\Column]\n    protected int $id;\n}\n`,
      'src/Entity/Notatka.php': `<?php\nnamespace App\\Entity;\nuse Doctrine\\ORM\\Mapping as ORM;\n#[ORM\\Entity]\nclass Notatka extends Wspolne\n{\n    #[ORM\\Id, ORM\\Column]\n    private int $id;\n}\n`,
    });
    expect(got.ids).toEqual(['Notatka.id', 'Notatka.uwagi', 'Osoba.id', 'Osoba.pesel']);
    expect(got.named).toEqual([]);
  });

  it('relations: the key side is a column, several join columns are said, an id that is a relation', () => {
    const got = read({
      'config/doctrine/Osoba.orm.xml': xml(
        `<entity name="App\\Entity\\Osoba">
<id name="konto" association-key="true"/>
<one-to-one field="konto" target-entity="Konto"><join-column name="konto_id"/></one-to-one>
<one-to-one field="karta" target-entity="Karta" mapped-by="osoba"/>
<many-to-one field="firma" target-entity="App\\Entity\\Firma"/>
<many-to-one field="miejsce" target-entity="Miejsce">
  <join-columns><join-column name="kraj"/><join-column name="kod"/></join-columns>
</many-to-one>
<many-to-many field="grupy" target-entity="Grupa"/>
</entity>`,
      ),
      'src/Entity/Osoba.php': php('Osoba'),
    });
    expect(got.ids).toEqual(['Osoba.firma', 'Osoba.konto', 'Osoba.miejsce']);
    expect(got.field('Osoba.firma')).toMatchObject({ columnName: 'firma_id', references: 'Firma' });
    expect(got.field('Osoba.miejsce')?.columnName).toBe('kraj');
    expect(got.named).toEqual(['config/doctrine/Osoba.orm.xml:8']);
  });

  it('the prefix of an embedded class: its own, none, the default; a class nobody maps is named', () => {
    const got = read({
      'config/doctrine/Osoba.orm.xml': xml(
        `<entity name="App\\Entity\\Osoba">
<embedded name="domowy" class="Adres" column-prefix="dom_"/>
<embedded name="bez" class="Adres" use-column-prefix="false"/>
<embedded name="sluzbowy" class="App\\Entity\\Adres"/>
<embedded name="kwota" class="Money\\Money"/>
</entity>
<embeddable name="App\\Entity\\Adres"><field name="kod" length="6"/></embeddable>`,
      ),
      'src/Entity/Osoba.php': php('Osoba'),
    });
    expect(got.fields.map((f) => `${f.field} ${f.columnName ?? ''}`).sort()).toEqual([
      'bez.kod kod',
      'domowy.kod dom_kod',
      'sluzbowy.kod sluzbowy_kod',
    ]);
    expect(got.named).toEqual(['config/doctrine/Osoba.orm.xml:7']);
  });

  it('overrides of the columns of a parent are said', () => {
    const got = read({
      'config/doctrine/Osoba.orm.xml': xml(
        `<entity name="App\\Entity\\Osoba">\n<field name="pesel"/>\n<attribute-overrides>\n<attribute-override name="email"><field column="adres_email"/></attribute-override>\n</attribute-overrides>\n</entity>`,
      ),
      'src/Entity/Osoba.php': php('Osoba'),
    });
    expect(got.ids).toEqual(['Osoba.pesel']);
    expect(got.named).toEqual(['config/doctrine/Osoba.orm.xml:5']);
  });

  it('XML that is no mapping of Doctrine ORM: other files stay unread, MongoDB and YAML are named', () => {
    const got = read({
      'config/doctrine/Inne.orm.xml': `<?xml version="1.0"?>\n<cos><field name="pesel"/></cos>\n`,
      'config/services.xml': `<?xml version="1.0"?>\n<doctrine-mapping><entity name="A"><field name="pesel"/></entity></doctrine-mapping>\n`,
      'config/doctrine/Osoba.mongodb.xml': `<?xml version="1.0"?>\n<doctrine-mongo-mapping><document name="Osoba"><field field-name="pesel"/></document></doctrine-mongo-mapping>\n`,
      'config/doctrine/Osoba.orm.yml': `App\\Entity\\Osoba:\n  type: entity\n  fields:\n    pesel:\n      type: string\n`,
    });
    expect(got.ids).toEqual([]);
    expect(got.notChecked.map((n) => `${n.file} ${n.name ?? ''}`).sort()).toEqual([
      'config/doctrine/Osoba.mongodb.xml Doctrine MongoDB ODM',
      'config/doctrine/Osoba.orm.yml Doctrine YAML mapping',
    ]);
  });
});

describe('several kinds in one project', () => {
  it('the SQL of the project has the column: its field stays, the mapping adds what it lacks', () => {
    const got = read({
      'config/doctrine/Klient.orm.xml': xml(
        `<entity name="App\\Entity\\Klient" table="klienci">\n<id name="id" type="integer"/>\n<field name="pesel" length="11"/>\n<field name="nazwiskoRodowe" column="nazwisko_rodowe"/>\n<field name="telefonDodatkowy"/>\n</entity>`,
      ),
      'src/Entity/Klient.php': php('Klient'),
      'migrations/Version1.php': `<?php\nfinal class Version1 extends AbstractMigration\n{\n    public function up(Schema $schema): void\n    {\n        $this->addSql('CREATE TABLE klienci (id INT NOT NULL, pesel VARCHAR(11), nazwisko_rodowe VARCHAR(80))');\n    }\n}\n`,
    });
    expect(got.ids).toEqual([
      'Klient.telefonDodatkowy',
      'klienci.id',
      'klienci.nazwisko_rodowe',
      'klienci.pesel',
    ]);
  });
});

describe('hostile files', () => {
  const timed = (files: Record<string, string>): ReturnType<typeof read> => {
    const start = Date.now();
    const got = read(files);
    expect(Date.now() - start).toBeLessThan(20_000);
    return got;
  };
  const one = (body: string): Record<string, string> => ({
    'config/doctrine/Osoba.orm.xml': body,
    'src/Entity/Osoba.php': php('Osoba'),
  });

  it('a billion laughs: the file is refused before anything is expanded', () => {
    const got = timed(
      one(
        `<?xml version="1.0"?>\n<!DOCTYPE lolz [\n<!ENTITY lol "lol">\n<!ENTITY lol2 "&lol;&lol;&lol;&lol;&lol;&lol;&lol;&lol;&lol;&lol;">\n<!ENTITY lol3 "&lol2;&lol2;&lol2;&lol2;&lol2;&lol2;&lol2;&lol2;&lol2;&lol2;">\n]>\n<doctrine-mapping><entity name="Osoba"><field name="pesel">&lol3;</field></entity></doctrine-mapping>\n`,
      ),
    );
    expect(got.ids).toEqual([]);
    expect(got.named).toEqual(['config/doctrine/Osoba.orm.xml:2']);
  });

  it('a hundred thousand fields', () => {
    const fields = Array.from(
      { length: 100_000 },
      (_, i) => `<field name="p${i}" type="string" length="11"/>`,
    ).join('\n');
    const got = timed(one(xml(`<entity name="App\\Entity\\Osoba">\n${fields}\n</entity>`)));
    expect(got.fields).toHaveLength(100_000);
  });

  it('elements nested ten thousand deep are refused and named', () => {
    const got = timed(
      one(
        xml(
          `<entity name="App\\Entity\\Osoba"><field name="pesel">${'<options>'.repeat(10_000)}${'</options>'.repeat(10_000)}</field></entity>`,
        ),
      ),
    );
    expect(got.ids).toEqual([]);
    expect(got.notChecked[0]?.what).toContain('nested too deep');
  });

  it('a megabyte and a half of blanks between attributes, in a value, in a comment and in the text', () => {
    // four of them in one file, which may have two megabytes
    const big = ' '.repeat(250_000);
    const got = timed(
      one(
        xml(
          `<entity name="App\\Entity\\Osoba"${big}table="osoby">\n<!--${big}-->\n<field name="pesel"${big}length="11"><options><option name="comment">${'PESEL '.repeat(100_000)}</option></options></field>\n<field name="nip" column="${big}"/>${big}\n</entity>`,
        ),
      ),
    );
    // the column name made of blanks is too long for a name, and the scan says so
    expect(got.ids).toEqual(['Osoba.pesel']);
    expect(got.incomplete.join('\n')).toMatch(
      /A name of 250000 characters in config\/doctrine\/Osoba\.orm\.xml/,
    );
    expect(got.field('Osoba.pesel')).toMatchObject({ tableName: 'osoby', fullType: 'string(11)' });
    expect((got.field('Osoba.pesel') as { comment?: string }).comment).toHaveLength(500);
  });

  it('a megabyte of ampersands, of open brackets and of half tags never hangs', () => {
    for (const body of ['&'.repeat(1_000_000), '<'.repeat(1_000_000), '<a '.repeat(300_000)]) {
      const got = timed(one(xml(`<entity name="App\\Entity\\Osoba">${body}</entity>`)));
      expect(got.ids).toEqual([]);
      expect(got.incomplete.join('\n')).toContain('Osoba.orm.xml');
    }
  });

  it('names with control characters are refused and named, quotes stay as written', () => {
    const got = timed(
      one(
        xml(
          `<entity name="App\\Entity\\Osoba" table="oso&#10;by">\n<field name="pesel" column="pe&#9;sel"/>\n<field name="nip" column="n&quot;i'p"/>\n<field name="zl&#1;a"/>\n</entity>`,
        ),
      ),
    );
    expect(got.ids).toEqual(['Osoba.nip']);
    expect(got.field('Osoba.nip')).toMatchObject({ columnName: `n"i'p` });
    expect(got.field('Osoba.nip')?.tableName).toBeUndefined();
    expect(got.named).toEqual([
      'config/doctrine/Osoba.orm.xml:3',
      'config/doctrine/Osoba.orm.xml:4',
      'config/doctrine/Osoba.orm.xml:6',
    ]);
  });
});

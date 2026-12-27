// Schemas written in Python: models of Django, SQLAlchemy and SQLModel, migrations of Django and Alembic.
// Read as text with the parser of the code analysis; no Python is installed or run.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { collectSchemaFields, loadConfig, scan } from '../src/index.js';

function project<T>(files: Record<string, string>, use: (dir: string) => T): T {
  const dir = mkdtempSync(join(tmpdir(), 'stonekeep-pyschema-'));
  try {
    for (const [file, text] of Object.entries(files)) {
      mkdirSync(dirname(join(dir, file)), { recursive: true });
      writeFileSync(join(dir, file), text);
    }
    return use(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
const read = (files: Record<string, string>) =>
  project(files, (dir) => {
    const { fields, incomplete, warnings, notChecked } = collectSchemaFields(loadConfig(dir));
    return {
      fields,
      ids: fields.map((f) => `${f.entity}.${f.field}`).sort(),
      types: Object.fromEntries(fields.map((f) => [`${f.entity}.${f.field}`, f.rawType])),
      incomplete,
      warnings,
      notChecked,
    };
  });

const DJANGO = `from django.db import models


class Znaczniki(models.Model):
    utworzono = models.DateTimeField(auto_now_add=True)

    class Meta:
        abstract = True


class Klient(Znaczniki):
    imie = models.CharField(max_length=80)
    email = models.EmailField(unique=True)
    pesel = models.CharField(max_length=11, db_column="nr_pesel")
    ip = models.GenericIPAddressField(null=True)
    tagi = models.ManyToManyField("Tag")


class Zamowienie(models.Model):
    numer = models.CharField(max_length=20, primary_key=True)
    klient = models.ForeignKey(Klient, on_delete=models.CASCADE, related_name="zamowienia")

    class Meta:
        db_table = "zamowienia"
`;

describe('Django', () => {
  it('reads models: the table of the app, an abstract base, a foreign key, a column of another name', () => {
    const r = read({ 'sklep/models.py': DJANGO });
    expect(r.ids).toEqual([
      'sklep_klient.email',
      'sklep_klient.id',
      'sklep_klient.imie',
      'sklep_klient.ip',
      'sklep_klient.pesel',
      'sklep_klient.utworzono',
      'zamowienia.klient_id',
      'zamowienia.numer',
    ]);
    expect(r.types).toMatchObject({
      'sklep_klient.imie': 'varchar(80)',
      'sklep_klient.ip': 'inet',
      'sklep_klient.utworzono': 'timestamp',
      'zamowienia.klient_id': 'bigint',
    });
    const pesel = r.fields.find((f) => f.field === 'pesel');
    expect(pesel).toMatchObject({ columnName: 'nr_pesel', source: 'django' });
    expect(pesel?.location).toEqual({ file: 'sklep/models.py', line: 14 });
    const link = r.fields.find((f) => f.field === 'klient_id');
    expect(link?.references).toBe('sklep_klient');
    expect(r.fields.find((f) => f.field === 'numer')?.primaryKey).toBe(true);
    expect(r.notChecked).toEqual([]);
    expect(r.incomplete).toEqual([]);
  });

  it('replays migrations in the order of their names when no model was read', () => {
    const r = read({
      'sklep/migrations/0001_initial.py': `from django.db import migrations, models


class Migration(migrations.Migration):
    initial = True
    operations = [
        migrations.CreateModel(
            name='Klient',
            fields=[
                ('id', models.BigAutoField(auto_created=True, primary_key=True)),
                ('email', models.EmailField(max_length=254)),
                ('fax', models.CharField(max_length=20)),
                ('stare', models.CharField(max_length=20)),
            ],
        ),
        migrations.CreateModel(
            name='Koszyk',
            fields=[('id', models.BigAutoField(primary_key=True))],
            options={'db_table': 'koszyki'},
        ),
        migrations.CreateModel(name='Zbedny', fields=[('pesel', models.CharField(max_length=11))]),
    ]
`,
      'sklep/migrations/0002_zmiany.py': `from django.db import migrations, models


class Migration(migrations.Migration):
    dependencies = [('sklep', '0001_initial')]
    operations = [
        migrations.AddField(model_name='klient', name='telefon', field=models.CharField(max_length=20)),
        migrations.RemoveField(model_name='klient', name='fax'),
        migrations.RenameField(model_name='klient', old_name='stare', new_name='nazwisko'),
        migrations.AddField(
            model_name='koszyk',
            name='klient',
            field=models.ForeignKey(on_delete=models.CASCADE, to='sklep.klient'),
        ),
        migrations.DeleteModel(name='Zbedny'),
        migrations.RunSQL("ALTER TABLE sklep_klient ADD COLUMN nip text"),
    ]
`,
    });
    expect(r.ids).toEqual([
      'koszyki.id',
      'koszyki.klient_id',
      'sklep_klient.email',
      'sklep_klient.id',
      'sklep_klient.nazwisko',
      'sklep_klient.telefon',
    ]);
    expect(r.fields.find((f) => f.field === 'telefon')?.location).toEqual({
      file: 'sklep/migrations/0002_zmiany.py',
      line: 7,
    });
    // SQL of a migration is not read, and it is said
    expect(r.notChecked).toEqual([
      expect.objectContaining({ file: 'sklep/migrations/0002_zmiany.py', line: 16, kind: 'later' }),
    ]);
  });

  it('takes a table from its model and not once more from its migration', () => {
    const r = read({
      'sklep/models.py': DJANGO,
      'sklep/migrations/0001_initial.py': `from django.db import migrations, models


class Migration(migrations.Migration):
    operations = [
        migrations.CreateModel(
            name='Klient',
            fields=[('id', models.BigAutoField(primary_key=True)), ('dawne', models.TextField())],
        ),
    ]
`,
    });
    expect(r.ids.filter((id) => id.startsWith('sklep_klient.'))).toEqual([
      'sklep_klient.email',
      'sklep_klient.id',
      'sklep_klient.imie',
      'sklep_klient.ip',
      'sklep_klient.pesel',
      'sklep_klient.utworzono',
    ]);
  });
});

describe('SQLAlchemy and SQLModel', () => {
  it('reads classes with Column, with Mapped, of Flask-SQLAlchemy and of SQLModel', () => {
    const r = read({
      'app/models.py': `from datetime import date
from typing import Optional

from flask_sqlalchemy import SQLAlchemy
from sqlalchemy import Column, ForeignKey, Integer, String, Text
from sqlalchemy.orm import DeclarativeBase, Mapped, declarative_base, mapped_column, relationship
from sqlmodel import Field, Relationship, SQLModel

db = SQLAlchemy()
Stara = declarative_base()


class Base(DeclarativeBase):
    pass


class Klient(Base):
    __tablename__ = "klienci"

    id: Mapped[int] = mapped_column(primary_key=True)
    email: Mapped[str] = mapped_column(String(120), unique=True)
    pesel: Mapped[Optional[str]] = mapped_column("nr_pesel", String(11))
    data_urodzenia: Mapped[Optional[date]]
    zamowienia: Mapped[list["Zamowienie"]] = relationship(back_populates="klient")


class Zamowienie(Stara):
    __tablename__ = "zamowienia"
    id = Column(Integer, primary_key=True)
    klient_id = Column(Integer, ForeignKey("klienci.id"))
    uwagi = Column(Text)
    klient = relationship("Klient", back_populates="zamowienia")


class Adres(db.Model):
    id = db.Column(db.Integer, primary_key=True)
    ulica = db.Column(db.String(160))


class KurierBaza(SQLModel):
    nazwisko: str


class Kurier(KurierBaza, table=True):
    id: Optional[int] = Field(default=None, primary_key=True)
    telefon: str = Field(max_length=20)
    paczki: list["Paczka"] = Relationship(back_populates="kurier")


class KurierOdczyt(KurierBaza):
    id: int
`,
    });
    expect(r.ids).toEqual([
      'adres.id',
      'adres.ulica',
      'klienci.data_urodzenia',
      'klienci.email',
      'klienci.id',
      'klienci.pesel',
      'kurier.id',
      'kurier.nazwisko',
      'kurier.telefon',
      'zamowienia.id',
      'zamowienia.klient_id',
      'zamowienia.uwagi',
    ]);
    expect(r.types).toMatchObject({
      'klienci.email': 'varchar(120)',
      'klienci.data_urodzenia': 'date',
      'klienci.id': 'integer',
      'zamowienia.uwagi': 'text',
      'adres.ulica': 'varchar(160)',
      'kurier.nazwisko': 'varchar',
    });
    expect(r.fields.find((f) => f.field === 'pesel')).toMatchObject({
      columnName: 'nr_pesel',
      source: 'sqlalchemy',
    });
    expect(r.fields.find((f) => f.field === 'klient_id')?.references).toBe('klienci');
    expect(r.notChecked).toEqual([]);
  });

  it('reads the columns of a plain parent class and a table of SQLAlchemy Core', () => {
    const r = read({
      'app/tabele.py': `from sqlalchemy import Column, Integer, MetaData, String, Table
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column

metadata = MetaData()
pacjenci = Table(
    "pacjenci",
    metadata,
    Column("id", Integer, primary_key=True),
    Column("pesel", String(11)),
)
bez_nazwy = Table(NAZWA, metadata, Column("telefon", String(20)))


class Base(DeclarativeBase):
    pass


class Kontakt:
    telefon: Mapped[str] = mapped_column(String(20))


class Lekarz(Kontakt, Base):
    __tablename__ = "lekarze"
    id: Mapped[int] = mapped_column(primary_key=True)
    nazwisko: Mapped[str]
`,
    });
    expect(r.ids).toEqual([
      'lekarze.id',
      'lekarze.nazwisko',
      'lekarze.telefon',
      'pacjenci.id',
      'pacjenci.pesel',
    ]);
    expect(r.types['pacjenci.pesel']).toBe('varchar(11)');
    expect(r.notChecked).toEqual([expect.objectContaining({ file: 'app/tabele.py', line: 11 })]);
  });

  it('replays migrations of Alembic in the order of down_revision, not of the file names', () => {
    const r = read({
      'alembic/versions/a1_telefon.py': `import sqlalchemy as sa
from alembic import op

revision = "bbb"
down_revision = "aaa"


def upgrade():
    op.add_column("klienci", sa.Column("telefon", sa.String(length=20), nullable=True))
    op.drop_column("klienci", "fax")
    op.alter_column("klienci", "mail", new_column_name="email")
    with op.batch_alter_table("klienci") as batch_op:
        batch_op.add_column(sa.Column("nip", sa.String(10)))
    op.execute("UPDATE klienci SET telefon = ''")


def downgrade():
    op.drop_column("klienci", "telefon")
    op.add_column("klienci", sa.Column("fax", sa.String()))
`,
      'alembic/versions/z9_poczatek.py': `import sqlalchemy as sa
from alembic import op

revision = "aaa"
down_revision = None


def upgrade():
    op.create_table(
        "klienci",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("mail", sa.String(length=120), nullable=False),
        sa.Column("fax", sa.String(length=20)),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_table("tymczasowa", sa.Column("pesel", sa.String(11)))
    op.drop_table("tymczasowa")
`,
    });
    expect(r.ids).toEqual(['klienci.email', 'klienci.id', 'klienci.nip', 'klienci.telefon']);
    expect(r.types).toMatchObject({
      'klienci.email': 'varchar(120)',
      'klienci.nip': 'varchar(10)',
    });
    expect(r.notChecked).toEqual([
      expect.objectContaining({ file: 'alembic/versions/a1_telefon.py', line: 14, kind: 'later' }),
    ]);
  });
});

describe('what is not read is said', () => {
  it('reports a Python schema that is broken, and keeps the others', () => {
    const r = read({
      'a/models.py':
        'from django.db import models\nclass K(models.Model:\n    pesel = models.CharField(\n',
      'b/models.py':
        'from django.db import models\nclass Klient(models.Model):\n    email = models.EmailField()\n',
    });
    expect(r.ids).toEqual(['b_klient.email', 'b_klient.id']);
    expect(r.incomplete.join('\n')).toMatch(
      /Could not parse a\/models\.py: the Python is broken near line \d+ \(\w+\), so its tables were not read/,
    );
  });

  it('names a model whose table is made when the program runs', () => {
    const r = read({
      'app/models.py': `class Klient(Base):
    __tablename__ = PREFIKS + "klienci"
    pesel = Column(String(11))
`,
    });
    expect(r.ids).toEqual([]);
    expect(r.notChecked).toEqual([
      expect.objectContaining({ file: 'app/models.py', line: 1, name: 'Klient' }),
    ]);
  });

  it('keeps the column of the SQL when a model maps the same one', () => {
    const r = read({
      'db/schema.sql': 'CREATE TABLE klienci (id int, email text);',
      'app/models.py': `class Klient(Base):
    __tablename__ = "klienci"
    id = Column(Integer, primary_key=True)
    email = Column(String(120))
    telefon = Column(String(20))
`,
    });
    expect(r.fields.map((f) => `${f.entity}.${f.field} ${f.source}`).sort()).toEqual([
      'klienci.email sql',
      'klienci.id sql',
      'klienci.telefon sqlalchemy',
    ]);
  });

  it('classifies what it read like any other schema', () => {
    const found = project({ 'sklep/models.py': DJANGO }, (dir) => {
      const result = scan(loadConfig(dir));
      return Object.fromEntries(result.fields.map((f) => [f.id, f.category]));
    });
    expect(found).toMatchObject({
      'sklep_klient.email': 'contact',
      'sklep_klient.pesel': 'government_id',
    });
  });

  it('stays quiet about Python that defines no table', () => {
    const r = read({
      'db/a.sql': 'CREATE TABLE a (id int);',
      'src/raport.py': 'from reportlab.platypus import Table\n\ndef f():\n    print(1)\n',
    });
    expect(r.notChecked).toEqual([]);
    expect(r.ids).toEqual(['a.id']);
  });
});

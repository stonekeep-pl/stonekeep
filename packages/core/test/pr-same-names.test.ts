/**
 * Several tables have columns of the same name, and the code writes a row of one of them from a
 * request. `pr` names the columns of that table only: the number of items does not grow with the
 * number of tables. The text of a report has a bound of its own.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import {
  analysePaths,
  renderChangeText,
  resolveConfig,
  reviewChanges,
  reviewRevisions,
  scan,
  transfersFromPaths,
  type DataMap,
  type Transfer,
} from '../src/index.js';
import { MAX_TEXT_ITEMS } from '../src/changes/render.js';

const TABLES = 5;
const scope = { organization: 'wisla', project: 'sklep' };
const roots: string[] = [];
afterAll(() => {
  for (const root of roots) rmSync(root, { recursive: true, force: true });
});

type Files = Record<string, string>;
const each = (file: (a: number) => [string, string]): Files =>
  Object.fromEntries(Array.from({ length: TABLES }, (_, a) => file(a)));

const django = (write: (a: number) => string): Files => ({
  ...each((a) => [
    `app${a}/models.py`,
    `from django.db import models\n\n\nclass Osoba${a}(models.Model):\n    imie = models.CharField(max_length=80)\n    email = models.EmailField()\n    telefon = models.CharField(max_length=20)\n`,
  ]),
  ...each((a) => [
    `app${a}/views.py`,
    `from django.db import connection\nfrom django.http import JsonResponse\n\nfrom .models import Osoba${a}\n\n\ndef dodaj(request):\n${write(a)}\n    return JsonResponse({"ok": True})\n`,
  ]),
});
const POST =
  'imie=request.POST["imie"], email=request.POST["email"], telefon=request.POST["telefon"]';

const PROJECTS: Record<string, Files> = {
  'Django objects.create': django((a) => `    Osoba${a}.objects.create(${POST})`),
  'Django filter().update': django(
    (a) => `    Osoba${a}.objects.filter(pk=request.POST["id"]).update(${POST})`,
  ),
  'Django save': django(
    (a) =>
      `    osoba = Osoba${a}(imie=request.POST["imie"], email=request.POST["email"])\n    osoba.telefon = request.POST["telefon"]\n    osoba.save()`,
  ),
  'Django bulk_create': django(
    (a) =>
      `    Osoba${a}.objects.bulk_create(\n        [Osoba${a}(imie=w["imie"], email=w["email"], telefon=w["telefon"]) for w in request.data["osoby"]]\n    )`,
  ),
  'INSERT in text': django(
    (a) =>
      `    with connection.cursor() as cur:\n        cur.execute(\n            "INSERT INTO app${a}_osoba${a} (imie, email, telefon) VALUES (%s, %s, %s)",\n            [request.POST["imie"], request.POST["email"], request.POST["telefon"]],\n        )`,
  ),
  'SQLAlchemy session.add': {
    'app/db.py': 'from sqlalchemy.orm import Session\n\nsession = Session()\n',
    'app/models.py': `from sqlalchemy import Column, Integer, String\nfrom sqlalchemy.orm import declarative_base\n\nBase = declarative_base()\n${Array.from(
      { length: TABLES },
      (_, a) =>
        `\n\nclass Osoba${a}(Base):\n    __tablename__ = "osoby${a}"\n    id = Column(Integer, primary_key=True)\n    imie = Column(String)\n    email = Column(String)\n    telefon = Column(String)\n`,
    ).join('')}`,
    ...each((a) => [
      `app/trasa${a}.py`,
      `from flask import Blueprint, request\n\nfrom .db import session\nfrom .models import Osoba${a}\n\nbp = Blueprint("t${a}", __name__)\n\n\n@bp.post("/osoby${a}")\ndef dodaj():\n    dane = request.get_json()\n    osoba = Osoba${a}(imie=dane["imie"], email=dane["email"], telefon=dane["telefon"])\n    session.add(osoba)\n    session.commit()\n    return {"ok": True}\n`,
    ]),
  },
  'Prisma create': {
    'prisma/schema.prisma': `datasource db {\n  provider = "postgresql"\n  url      = env("DATABASE_URL")\n}\n${Array.from(
      { length: TABLES },
      (_, a) =>
        `\nmodel Osoba${a} {\n  id      Int    @id\n  imie    String\n  email   String\n  telefon String\n}\n`,
    ).join('')}`,
    'src/db.ts':
      "import { PrismaClient } from '@prisma/client';\nexport const prisma = new PrismaClient();\n",
    ...each((a) => [
      `src/trasa${a}.ts`,
      `import type { Request, Response } from 'express';\nimport { prisma } from './db';\n\nexport async function dodaj${a}(req: Request, res: Response) {\n  await prisma.osoba${a}.create({\n    data: { imie: req.body.imie, email: req.body.email, telefon: req.body.telefon },\n  });\n  res.json({ ok: true });\n}\n`,
    ]),
  },
  'TypeORM save': {
    'src/db.ts':
      "import { DataSource } from 'typeorm';\nexport const db = new DataSource({ type: 'postgres' });\n",
    ...each((a) => [
      `src/entity/osoba${a}.entity.ts`,
      `import { Column, Entity, PrimaryGeneratedColumn } from 'typeorm';\n\n@Entity()\nexport class Osoba${a} {\n  @PrimaryGeneratedColumn()\n  id!: number;\n\n  @Column()\n  imie!: string;\n\n  @Column()\n  email!: string;\n\n  @Column()\n  telefon!: string;\n}\n`,
    ]),
    ...each((a) => [
      `src/trasa${a}.ts`,
      `import type { Request, Response } from 'express';\nimport { db } from './db';\nimport { Osoba${a} } from './entity/osoba${a}.entity';\n\nexport async function dodaj${a}(req: Request, res: Response) {\n  await db.getRepository(Osoba${a}).save({\n    imie: req.body.imie,\n    email: req.body.email,\n    telefon: req.body.telefon,\n  });\n  res.json({ ok: true });\n}\n`,
    ]),
  },
};

async function written(files: Files): Promise<{ map: DataMap; transfers: Transfer[] }> {
  const root = mkdtempSync(join(tmpdir(), 'stonekeep-same-names-'));
  roots.push(root);
  for (const [file, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, file)), { recursive: true });
    writeFileSync(join(root, file), text);
  }
  const config = resolveConfig(root, {});
  const map: DataMap = { version: 1, fields: scan(config).fields };
  const { findings } = await analysePaths({ root, config: {}, map, ruleSet: config.ruleSet });
  return { map, transfers: transfersFromPaths(findings, scope, map) };
}
const tableOf = (fieldId: string): string => fieldId.slice(0, fieldId.lastIndexOf('.'));

describe('a row written to one of several tables with the same columns', () => {
  it.each(Object.entries(PROJECTS))('%s: three columns for each writer', async (_, files) => {
    const { map, transfers } = await written(files);
    expect(new Set(map.fields.map((f) => f.entity)).size).toBe(TABLES);
    const rows = transfers.filter((t) => t.sink === 'storage');
    // three columns of a person in each of the tables, and not three for each pair of tables
    expect(rows.map((t) => t.fieldId).sort()).toEqual(
      map.fields
        .filter((f) => ['imie', 'email', 'telefon'].includes(f.field))
        .map((f) => f.id)
        .sort(),
    );
    for (const t of rows) {
      expect(tableOf(t.fieldId).toLowerCase()).toBe(t.recipient?.toLowerCase());
      expect(t.places).toHaveLength(1);
      expect(t.maybe).toBeUndefined();
    }
  });

  it('a table that the map does not have keeps every guess: nothing is dropped', async () => {
    const { transfers } = await written({
      '1.sql':
        'CREATE TABLE klienci (id int, email text);\nCREATE TABLE pracownicy (id int, email text);\n',
      'src/a.ts': `import type { Request } from 'express';\nimport { PrismaClient } from '@prisma/client';\nconst prisma = new PrismaClient();\nexport const a = (req: Request) => prisma.zapis.create({ data: { email: req.body.email } });\n`,
    });
    expect(transfers.map((t) => t.fieldId).sort()).toEqual(['klienci.email', 'pracownicy.email']);
  });
});

describe('the text of a report', () => {
  const field = (n: number) => ({
    id: `t${n}.email`,
    entity: `t${n}`,
    field: 'email',
    category: 'contact',
    rule: 'r',
    confidence: 0.9,
    source: 'sql' as const,
    location: { file: 'db/1.sql', line: n + 1 },
  });
  const review = (fields: number) => {
    const base = { map: { version: 1 as const, fields: [] } };
    const head = {
      map: { version: 1 as const, fields: Array.from({ length: fields }, (_, n) => field(n)) },
    };
    return reviewRevisions({
      scope,
      comparedWith: { label: 'main' },
      base: { snapshot: base, transfers: [] },
      head: { snapshot: head, transfers: [] },
      findings: reviewChanges(base, head, { today: '2026-12-27' }),
      accepted: undefined,
      proposed: undefined,
      today: '2026-12-27',
    });
  };

  it('shows every item of a change of ordinary size', () => {
    const r = review(MAX_TEXT_ITEMS);
    expect(r.items).toHaveLength(MAX_TEXT_ITEMS);
    const text = renderChangeText(r);
    expect(text.match(/^ {2}\[wymagaj przeglądu\]/gm)).toHaveLength(MAX_TEXT_ITEMS);
    expect(text).not.toContain('Pokazano');
  });

  it('is bounded, says how many items there are and where all of them stand', () => {
    const r = review(3000);
    expect(r.items).toHaveLength(3000);
    const text = renderChangeText(r);
    expect(text.match(/^ {2}\[wymagaj przeglądu\]/gm)).toHaveLength(MAX_TEXT_ITEMS);
    expect(text).toContain(`Pokazano ${MAX_TEXT_ITEMS} z 3000 pozycji`);
    expect(text.split('\n').length).toBeLessThan(MAX_TEXT_ITEMS + 20);
    // the result itself is not cut
    expect((JSON.parse(JSON.stringify(r)) as typeof r).items).toHaveLength(3000);
  });
});

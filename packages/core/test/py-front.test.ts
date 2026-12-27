/**
 * Python read by the data-path analysis: what it has to find in ordinary shop code, what it must leave
 * alone, and what it must admit it cannot see. The code under test is written here and only read as text;
 * no Python is installed or run.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { analysePaths, loadConfig, scan, type PathReport } from '../src/index.js';

let root: string;
beforeEach(() => (root = mkdtempSync(join(tmpdir(), 'stonekeep-py-'))));
afterEach(() => rmSync(root, { recursive: true, force: true }));

const SQL = `CREATE TABLE klienci (
  id SERIAL PRIMARY KEY,
  imie TEXT,
  nazwisko TEXT,
  email TEXT NOT NULL,
  telefon TEXT,
  pesel CHAR(11),
  status TEXT
);
`;

async function analyse(files: Record<string, string>): Promise<PathReport> {
  const all = { 'stonekeep.config.json': '{ "flows": {} }', 'db/schema.sql': SQL, ...files };
  for (const [name, text] of Object.entries(all)) {
    mkdirSync(dirname(join(root, name)), { recursive: true });
    writeFileSync(join(root, name), text);
  }
  const config = loadConfig(root);
  const { fields } = scan(config);
  return analysePaths({
    root: config.root,
    config: config.flows ?? {},
    map: { version: 1, fields },
    ruleSet: config.ruleSet,
    overrides: config.overrides,
    exclude: config.exclude,
  });
}

/** `line field -> kind` with the transformations, certain paths only unless asked. */
const lines = (r: PathReport, withQuestions = false): string[] =>
  r.findings
    .filter((f) => withQuestions || f.certainty !== 'needs_review')
    .map((f) => {
      const how = f.transformations.map((t) => t.kind).join('+');
      const asked = f.certainty === 'needs_review' ? ' ?' : '';
      return `${f.sink.location.file}:${f.sink.location.line} ${f.source.field} -> ${f.sink.kind}${how && ` [${how}]`}${asked}`;
    })
    .sort();

const BAZA = `import psycopg2

def polacz():
    return psycopg2.connect("dbname=sklep")

def klient_po_id(conn, klient_id):
    cur = conn.cursor()
    cur.execute("SELECT id, imie, email, telefon FROM klienci WHERE id = %s", (klient_id,))
    return cur.fetchone()

def wszyscy(conn):
    with conn.cursor() as cur:
        cur.execute("SELECT * FROM klienci")
        return cur.fetchall()
`;

describe('raw SQL and the usual sinks', () => {
  it('follows a row from another file to the log, an address, an AI service and a file', async () => {
    const r = await analyse({
      'sklep/__init__.py': '',
      'sklep/baza.py': BAZA,
      'sklep/praca.py': `import csv
import logging
import requests
from openai import OpenAI
from .baza import klient_po_id, polacz, wszyscy

logger = logging.getLogger(__name__)
CRM_URL = "https://api.crm.example/v1/kontakty"
client = OpenAI()

def powiadom(klient_id):
    conn = polacz()
    klient = klient_po_id(conn, klient_id)
    logger.info("Powiadamiam %s", klient[2])
    print(f"telefon: {klient[3]}")
    requests.post(CRM_URL, json={"email": klient[2], "imie": klient[1]})
    logger.info("gotowe %s", klient[0])

def streszczenie(conn):
    for k in wszyscy(conn):
        client.chat.completions.create(
            model="gpt-4o",
            messages=[{"role": "user", "content": f"Powitaj {k['imie']} {k['nazwisko']}"}],
        )
        logger.debug("gotowe %s", k["id"])

def eksport(conn, sciezka):
    with open(sciezka, "w", newline="") as f:
        w = csv.writer(f)
        for k in wszyscy(conn):
            w.writerow([k["email"], k["pesel"]])
`,
    });
    expect(lines(r)).toEqual([
      'sklep/praca.py:14 email -> log',
      'sklep/praca.py:15 telefon -> log',
      'sklep/praca.py:16 email -> http',
      'sklep/praca.py:16 imie -> http',
      'sklep/praca.py:21 imie -> ai',
      'sklep/praca.py:21 nazwisko -> ai',
      'sklep/praca.py:31 email -> export',
      'sklep/praca.py:31 pesel -> export',
    ]);
    expect(r.coverage.files.py).toBe(3);
    expect(r.coverage.unread).toEqual([]);
  });

  it('knows an INSERT as a write to the own database and mail, S3 and Anthropic as recipients', async () => {
    const r = await analyse({
      'baza.py': BAZA,
      'zadania.py': `import smtplib
from email.message import EmailMessage
import anthropic
import boto3
from baza import klient_po_id

def archiwizuj(conn, klient_id):
    k = klient_po_id(conn, klient_id)
    cur = conn.cursor()
    cur.execute("INSERT INTO archiwum (klient_id, email) VALUES (%s, %s)", (klient_id, k[2]))

def napisz(conn, klient_id):
    k = klient_po_id(conn, klient_id)
    wiadomosc = EmailMessage()
    wiadomosc["To"] = k[2]
    wiadomosc.set_content(f"Dzien dobry {k[1]}, dzwonimy pod {k[3]}")
    with smtplib.SMTP("localhost") as serwer:
        serwer.send_message(wiadomosc)

def kopia(conn, klient_id):
    k = klient_po_id(conn, klient_id)
    s3 = boto3.client("s3")
    s3.put_object(Bucket="kopie", Key="klient.txt", Body=k[2])
    s3.put_object(Bucket="kopie", Key="licznik.txt", Body=str(klient_id))

def zapytaj(conn, klient_id):
    k = klient_po_id(conn, klient_id)
    klient = anthropic.Anthropic()
    klient.messages.create(model="m", max_tokens=10, messages=[{"role": "user", "content": k[1]}])
`,
    });
    expect(lines(r)).toEqual([
      'zadania.py:10 email -> storage',
      'zadania.py:18 imie -> http',
      'zadania.py:18 telefon -> http',
      'zadania.py:23 email -> http',
      'zadania.py:29 imie -> ai',
    ]);
    const mail = r.findings.find((f) => f.sink.location.line === 18);
    expect(mail?.sink.recipient.name).toBe('poczta e-mail');
    const s3 = r.findings.find((f) => f.sink.location.line === 23);
    expect(s3?.sink.recipient.name).toBe('aws-s3');
  });
});

describe('what must not be reported', () => {
  it('leaves ids, counts, removed keys, hashes and masks alone or says how they were changed', async () => {
    const r = await analyse({
      'baza.py': BAZA,
      'czysto.py': `import hashlib
import json
import logging
from baza import klient_po_id, wszyscy

logger = logging.getLogger(__name__)
BEZPIECZNE = ("id", "status")

def raport(conn, klient_id):
    wiersze = wszyscy(conn)
    logger.info("klientow: %d", len(wiersze))
    k = wiersze[0]
    logger.info("klient %s ma status %s", k["id"], k["status"])
    d = dict(k)
    del d["pesel"]
    d.pop("email")
    d.pop("telefon", None)
    d.pop("imie")
    d.pop("nazwisko")
    logger.info("rekord: %s", d)
    bezpieczny = {klucz: wartosc for klucz, wartosc in dict(k).items() if klucz in BEZPIECZNE}
    print(json.dumps(bezpieczny))
    skrot = hashlib.sha256(k["email"].encode("utf-8")).hexdigest()
    logger.info("skrot %s", skrot)
    logger.info("telefon ***%s", k["telefon"][-3:])
    if k["email"]:
        logger.info("ma adres")
`,
    });
    expect(lines(r, true)).toEqual([
      'czysto.py:24 email -> log [hash]',
      'czysto.py:25 telefon -> log [mask]',
    ]);
  });

  it('asks about a package it does not know instead of calling it a transfer', async () => {
    const r = await analyse({
      'baza.py': BAZA,
      'obce.py': `import nieznana_biblioteka
from baza import klient_po_id

def wyslij(conn, klient_id):
    k = klient_po_id(conn, klient_id)
    nieznana_biblioteka.przekaz(k[2])
`,
    });
    expect(lines(r)).toEqual([]);
    const asked = r.findings.filter((f) => f.certainty === 'needs_review');
    expect(asked.map((f) => f.sink.location.line)).toEqual([6]);
  });
});

describe('ORMs and requests', () => {
  it('reads models of Django: managers, relations from both sides, values and saves', async () => {
    const r = await analyse({
      'db/schema.sql': 'CREATE TABLE inne (id int);\n',
      'sklep/__init__.py': '',
      'sklep/models.py': `from django.db import models

class Klient(models.Model):
    imie = models.CharField(max_length=80)
    email = models.EmailField()
    telefon = models.CharField(max_length=20)
    pesel = models.CharField(max_length=11)

class Zamowienie(models.Model):
    klient = models.ForeignKey(Klient, on_delete=models.CASCADE, related_name="zamowienia")
    status = models.CharField(max_length=20)
`,
      'sklep/views.py': `import json
import logging
from django.http import JsonResponse
from django.shortcuts import get_object_or_404
from .models import Klient, Zamowienie

logger = logging.getLogger(__name__)

def szczegoly(request, pk):
    zamowienie = get_object_or_404(Zamowienie, pk=pk)
    logger.info("zamowienie %s klienta %s", zamowienie.id, zamowienie.klient.email)
    for z in zamowienie.klient.zamowienia.filter(status="nowe"):
        logger.info("inne zamowienie %s", z.status)
    return JsonResponse({"email": zamowienie.klient.email})

def rejestracja(request):
    dane = json.loads(request.body)
    klient = Klient.objects.create(imie=dane["imie"], email=dane["email"])
    logger.info("nowy klient %s", klient.id)
    Zamowienie.objects.create(klient=klient, status="nowe")
    return JsonResponse({"id": klient.id})

def lista(request):
    for wiersz in Klient.objects.filter(telefon__isnull=False).values("id", "telefon"):
        logger.info("telefon %s", wiersz["telefon"])
    for imie in Klient.objects.values_list("imie", flat=True):
        print(imie)
    k = Klient.objects.only("id").first()
    logger.info("pierwszy %s", k.id)
`,
    });
    expect(lines(r)).toEqual([
      'sklep/views.py:11 email -> log',
      'sklep/views.py:18 email -> storage',
      'sklep/views.py:18 imie -> storage',
      'sklep/views.py:25 telefon -> log',
      'sklep/views.py:27 imie -> log',
    ]);
  });

  it('reads SQLAlchemy 2.0 and SQLModel sessions, Flask and FastAPI requests, and named arguments', async () => {
    const r = await analyse({
      'db/schema.sql': 'CREATE TABLE inne (id int);\n',
      'app/__init__.py': '',
      'app/models.py': `from sqlalchemy import String
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column
from sqlmodel import Field, SQLModel

class Base(DeclarativeBase):
    pass

class Klient(Base):
    __tablename__ = "klienci"
    id: Mapped[int] = mapped_column(primary_key=True)
    email: Mapped[str] = mapped_column(String(120))
    telefon: Mapped[str] = mapped_column(String(20))

class Kurier(SQLModel, table=True):
    id: int | None = Field(default=None, primary_key=True)
    nazwisko: str
    telefon: str
`,
      'app/api.py': `import logging
import httpx
from fastapi import FastAPI
from flask import Flask, request
from pydantic import BaseModel
from sqlalchemy import select
from sqlmodel import Session as ModelSession, select as wybierz
from .models import Klient, Kurier

logger = logging.getLogger(__name__)
flask_app = Flask(__name__)
api = FastAPI()
SMS_URL = "https://sms.bramka.example/send"

class Zgloszenie(BaseModel):
    email: str
    opis_usterki: str

def powiadom(*, numer, tresc="x"):
    httpx.post(SMS_URL, json={"to": numer, "text": tresc})

@flask_app.route("/kontakt", methods=["POST"])
def kontakt():
    dane = request.get_json()
    logger.info("kontakt od %s", dane["email"])
    logger.info("formularz %s", request.form["telefon"])
    return "ok"

@api.post("/zgloszenia")
def zgloszenie(body: Zgloszenie, session):
    print("zgloszenie od", body.email)
    klient = session.execute(select(Klient).where(Klient.email == body.email)).scalars().first()
    powiadom(tresc="przyjeto", numer=klient.telefon)
    nowy = Klient(email=body.email, telefon="")
    session.add(nowy)
    return {"id": klient.id}

def kurierzy(engine):
    with ModelSession(engine) as session:
        for kurier in session.exec(wybierz(Kurier)).all():
            logger.info("kurier %s", kurier.nazwisko)
        jeden = session.get(Kurier, 1)
        logger.info("numer %s", jeden.id)
`,
    });
    expect(lines(r)).toEqual([
      'app/api.py:20 telefon -> http',
      'app/api.py:25 email -> log',
      'app/api.py:26 telefon -> log',
      'app/api.py:31 email -> log',
      'app/api.py:35 email -> storage',
      'app/api.py:41 nazwisko -> log',
    ]);
  });

  it('follows methods of a class and a value kept in self', async () => {
    const r = await analyse({
      'baza.py': BAZA,
      'repo.py': `import logging
from baza import klient_po_id

class Powiadomienia:
    def __init__(self, conn, dziennik=None):
        self.conn = conn
        self.dziennik = dziennik or logging.getLogger("powiadomienia")

    def _klient(self, klient_id):
        return klient_po_id(self.conn, klient_id)

    def wyslij(self, klient_id):
        k = self._klient(klient_id)
        self.dziennik.warning("brak zgody klienta %s", k[2])

    @staticmethod
    def maskuj(numer):
        return "***" + numer[-3:]

    def pokaz(self, klient_id):
        k = self._klient(klient_id)
        print(Powiadomienia.maskuj(k[3]))

def uruchom(conn):
    Powiadomienia(conn).wyslij(5)
    Powiadomienia(conn).pokaz(5)
`,
    });
    expect(lines(r)).toEqual(['repo.py:14 email -> log', 'repo.py:22 telefon -> log [mask]']);
  });

  it('follows a function handed over to be run later: a thread, a pool, a queue', async () => {
    const r = await analyse({
      'baza.py': BAZA,
      'tlo.py': `import logging
import threading
from concurrent.futures import ThreadPoolExecutor
from baza import klient_po_id

log = logging.getLogger(__name__)

def zapisz(adres, powod="brak"):
    log.info("wysylka do %s (%s)", adres, powod)

def pokaz(numer):
    print(numer)

def uruchom(conn, kolejka):
    k = klient_po_id(conn, 7)
    threading.Thread(target=zapisz, args=(k["email"],)).start()
    with ThreadPoolExecutor() as pula:
        pula.submit(pokaz, k["telefon"])
    kolejka.enqueue(pokaz, k["imie"])
`,
    });
    expect(lines(r)).toEqual([
      'tlo.py:12 imie -> log',
      'tlo.py:12 telefon -> log',
      'tlo.py:9 email -> log',
    ]);
  });
});

describe('the four rules against false alarms, as for the other languages', () => {
  it('reads no branch that a constant of the file settles, and reads what a setting decides', async () => {
    const r = await analyse({
      'baza.py': BAZA,
      'flagi.py': 'STARY_EKSPORT = False\nNOWY = True\n',
      'settings.py': 'WYSYLKA = False\n',
      'a.py': `import logging
from baza import klient_po_id
from flagi import STARY_EKSPORT, NOWY
from settings import WYSYLKA

log = logging.getLogger(__name__)
tryb = False

def uruchom(conn):
    k = klient_po_id(conn, 1)
    if STARY_EKSPORT:
        log.info("stary %s", k["email"])
    if not NOWY:
        print(k["email"])
    if NOWY and STARY_EKSPORT:
        log.warning("oba %s", k["telefon"])
    if False:
        log.error("nigdy %s", k["imie"])
    if WYSYLKA:
        log.info("wysylka %s", k["telefon"])
    if tryb:
        print(k["imie"])
`,
    });
    expect(lines(r)).toEqual(['a.py:20 telefon -> log', 'a.py:22 imie -> log']);
  });

  it('lists apart what a private function sends that nothing names', async () => {
    const r = await analyse({
      'baza.py': BAZA,
      'a.py': `import logging
from baza import klient_po_id

log = logging.getLogger(__name__)

def _stary_eksport(conn):
    k = klient_po_id(conn, 1)
    log.info("stary %s", k["email"])

def _uzywana(conn):
    k = klient_po_id(conn, 1)
    log.info("nowy %s", k["telefon"])

def publiczna(conn):
    k = klient_po_id(conn, 1)
    print(k["imie"])

def _z_nazwy(conn):
    k = klient_po_id(conn, 1)
    print(k["telefon"])

ZADANIA = {"nocne": "_z_nazwy"}

class Raport:
    def __init__(self, conn):
        self.conn = conn

    def _martwa(self):
        print(klient_po_id(self.conn, 2)["email"])

    def __str__(self):
        return self._zywa()

    def _zywa(self):
        return "raport"

def start(conn):
    _uzywana(conn)
`,
    });
    expect(lines(r)).toEqual([
      'a.py:12 telefon -> log',
      'a.py:16 imie -> log',
      'a.py:20 telefon -> log',
    ]);
    const apart = (r.uncalled ?? []).map(
      (f) => `${f.sink.location.file}:${f.sink.location.line} ${f.source.field}`,
    );
    expect(apart.sort()).toEqual(['a.py:29 email', 'a.py:8 email']);
  });

  it('keeps a private function in use when a decorator or a computed name may call it', async () => {
    const r = await analyse({
      'baza.py': BAZA,
      'a.py': `import logging
from baza import klient_po_id
from celery import shared_task

log = logging.getLogger(__name__)

@shared_task
def _zadanie(conn):
    log.info("zadanie %s", klient_po_id(conn, 1)["email"])
`,
      'b.py': `from baza import klient_po_id

def _krok_eksport(conn):
    print(klient_po_id(conn, 1)["telefon"])

def wykonaj(nazwa, conn):
    return globals()["_krok_" + nazwa](conn)
`,
    });
    expect(lines(r)).toEqual(['a.py:9 email -> log', 'b.py:4 telefon -> log']);
    expect(r.uncalled ?? []).toEqual([]);
  });

  it('takes the domain of an address for no person, in the ways Python cuts it', async () => {
    const r = await analyse({
      'baza.py': BAZA,
      'a.py': `import logging
import re
from baza import klient_po_id

log = logging.getLogger(__name__)

def uruchom(conn):
    k = klient_po_id(conn, 1)
    email = k["email"]
    log.info("domena %s", email.split("@")[1])
    log.info("domena %s", email.split("@")[-1])
    log.info("domena %s", email.rsplit("@", 1)[-1])
    log.info("domena %s", email.partition("@")[2])
    log.info("domena %s", email[email.index("@") + 1:])
    log.info("domena %s", re.sub(r"^.*@", "", email))
    _, domena = email.split("@")
    log.info("domena %s", domena)
    print(email.split("@")[0])
`,
    });
    expect(lines(r)).toEqual(['a.py:18 email -> log']);
  });

  it('judges a mask by what stays of the value', async () => {
    const r = await analyse({
      'baza.py': BAZA,
      'a.py': `import logging
import re
from baza import klient_po_id

log = logging.getLogger("a")

def uruchom(conn, plik):
    k = klient_po_id(conn, 1)
    tel = k["telefon"]
    log.info("zakryty %s", re.sub(r"\\d", "*", tel))
    print(tel[2:])
    plik.write(tel[-3:])
`,
    });
    expect(lines(r)).toEqual(['a.py:11 telefon -> log', 'a.py:12 telefon -> export [mask]']);
  });

  it('takes a service at an inner address for the own system of the firm', async () => {
    const r = await analyse({
      'baza.py': BAZA,
      'a.py': `import requests
from baza import klient_po_id

def uruchom(conn):
    k = klient_po_id(conn, 1)
    requests.post("http://10.0.4.12:8080/etykiety", json={"tel": k["telefon"]})
    requests.post("https://api.kurier.example/v1", json={"tel": k["telefon"]})
`,
    });
    const kinds = r.findings.map((f) => `${f.sink.location.line} ${f.sink.recipient.kind}`).sort();
    expect(kinds).toEqual(['6 own_service', '7 external_service']);
  });
});

/** `file:line recipient kind: fields`, every place of every path. */
const byPlace = (r: PathReport): string[] => {
  const all = new Map<string, string[]>();
  for (const f of r.findings)
    for (const p of [f.sink.location, ...f.alsoAt]) {
      const key = `${p.file}:${p.line} ${f.sink.recipient.host ?? f.sink.recipient.name} ${f.sink.kind}`;
      all.set(key, [...(all.get(key) ?? []), f.source.field]);
    }
  return [...all].map(([k, v]) => `${k}: ${v.sort().join(' ')}`).sort();
};

const MODELE = `from django.db import models


class Klient(models.Model):
    imie = models.CharField(max_length=80)
    email = models.EmailField()
    telefon = models.CharField(max_length=20)
    pesel = models.CharField(max_length=11)
`;

describe('what a sealed set of shop code found', () => {
  it('a serializer of a model shows the fields that its Meta lists, and no others', async () => {
    const r = await analyse({
      'shop/__init__.py': '',
      'shop/models.py': MODELE,
      'shop/serializers.py': `from rest_framework import serializers

from .models import Klient


class Krotki(serializers.ModelSerializer):
    class Meta:
        model = Klient
        fields = ["imie", "email", "telefon"]


class BezNumeru(serializers.ModelSerializer):
    class Meta:
        model = Klient
        exclude = ("pesel", "telefon")


class Caly(serializers.ModelSerializer):
    class Meta:
        model = Klient
        fields = "__all__"


class Liczy(serializers.ModelSerializer):
    opis = serializers.SerializerMethodField()

    class Meta:
        model = Klient
        fields = ["imie", "opis"]

    def get_opis(self, obj):
        return obj.pesel


class Inaczej(serializers.ModelSerializer):
    kontakt = serializers.CharField(source="email")

    class Meta:
        model = Klient
        fields = ["imie", "kontakt"]
`,
      'shop/views.py': `import requests

from .models import Klient
from .serializers import BezNumeru, Caly, Inaczej, Krotki, Liczy


def a(request, pk):
    requests.post("https://api.a.example/v1", json=Krotki(Klient.objects.get(pk=pk)).data)


def b(request, pk):
    requests.post("https://api.b.example/v1", json=BezNumeru(Klient.objects.get(pk=pk)).data)


def c(request, pk):
    requests.post("https://api.c.example/v1", json=Caly(Klient.objects.get(pk=pk)).data)


def d(request):
    requests.post("https://api.d.example/v1", json=Krotki(Klient.objects.all(), many=True).data)


def e(request, pk):
    requests.post("https://api.e.example/v1", json=Liczy(Klient.objects.get(pk=pk)).data)


def f(request, pk):
    requests.post("https://api.f.example/v1", json=Inaczej(Klient.objects.get(pk=pk)).data)
`,
    });
    expect(byPlace(r)).toEqual([
      'shop/views.py:12 api.b.example http: email imie',
      'shop/views.py:16 api.c.example http: email imie pesel telefon',
      'shop/views.py:20 api.d.example http: email imie telefon',
      // a field that a method computes can read any column: nothing is left out
      'shop/views.py:24 api.e.example http: email imie pesel telefon',
      'shop/views.py:28 api.f.example http: email imie',
      'shop/views.py:8 api.a.example http: email imie telefon',
    ]);
  });

  it('a model inside the body of a request gives its fields, whole or by a part', async () => {
    const r = await analyse({
      'api.py': `import httpx
from fastapi import APIRouter
from pydantic import BaseModel

router = APIRouter()


class AdresIn(BaseModel):
    ulica: str
    miasto: str


class KlientIn(BaseModel):
    imie: str
    email: str
    adres: AdresIn
    poprzednie: list["AdresIn"] = []


class ZamowienieIn(BaseModel):
    numer: str
    klient: KlientIn
    uwagi: str | None = None


@router.post("/a")
def a(zam: ZamowienieIn):
    httpx.post("https://api.a.example/v1", json=zam.model_dump())


@router.post("/b")
async def b(zam: ZamowienieIn):
    async with httpx.AsyncClient() as client:
        await client.post("https://api.b.example/v1", json=zam.klient.model_dump())


@router.post("/c")
def c(zam: ZamowienieIn):
    httpx.Client().post("https://api.c.example/v1", json={"m": zam.klient.adres.miasto})


@router.post("/d")
def d(zam: ZamowienieIn):
    httpx.Client().post("https://api.d.example/v1", json=zam.klient.adres.model_dump())
`,
    });
    expect(byPlace(r)).toEqual([
      'api.py:28 api.a.example http: email imie miasto ulica',
      'api.py:34 api.b.example http: email imie miasto ulica',
      'api.py:39 api.c.example http: miasto',
      'api.py:44 api.d.example http: miasto ulica',
    ]);
  });

  it('joins what is put on a queue of the process with the worker that takes it', async () => {
    const r = await analyse({
      'shop/__init__.py': '',
      'shop/models.py': MODELE,
      'shop/kolejka.py': `import asyncio
import queue
import threading
from queue import Queue

import anthropic
from openai import OpenAI

from .models import Klient

zadania: queue.Queue = queue.Queue()
ai = OpenAI()


def pracownik() -> None:
    while True:
        zadanie = zadania.get()
        ai.chat.completions.create(
            model="gpt-4o-mini",
            messages=[{"role": "user", "content": f"Odpowiedz {zadanie['imie']} ({zadanie['email']})"}],
        )
        zadania.task_done()


threading.Thread(target=pracownik, daemon=True).start()


def zglos(pk: int) -> None:
    k = Klient.objects.get(pk=pk)
    zadania.put({"imie": k.imie, "email": k.email})


class Asystent:
    def __init__(self) -> None:
        self.kolejka: Queue[tuple[int, str]] = Queue(maxsize=100)
        self.klient = anthropic.Anthropic()
        threading.Thread(target=self._petla, daemon=True).start()

    def dodaj(self, k: Klient) -> None:
        self.kolejka.put((k.id, f"tel. {k.telefon}"))

    def _petla(self) -> None:
        while True:
            numer, tekst = self.kolejka.get()
            self.klient.messages.create(
                model="claude-sonnet-4-5", max_tokens=200, messages=[{"role": "user", "content": tekst}]
            )


inna = asyncio.Queue()
pusta = asyncio.Queue()


async def bierz():
    print(await inna.get())
    print(await pusta.get())


async def daj(pk):
    await inna.put(Klient.objects.get(pk=pk).pesel)
`,
    });
    expect(byPlace(r)).toEqual([
      'shop/kolejka.py:18 openai ai: email imie',
      'shop/kolejka.py:45 anthropic ai: telefon',
      // each queue is its own: what goes on one does not come out of another
      'shop/kolejka.py:55 print log: pesel',
    ]);
  });

  it('a model at an inner address is a system of the firm, and no AI service of another', async () => {
    const r = await analyse({
      'shop/__init__.py': '',
      'shop/models.py': MODELE,
      'shop/ai.py': `from openai import OpenAI

from .models import Klient

lokalny = OpenAI(base_url="http://127.0.0.1:11434/v1", api_key="x")
obcy = OpenAI(base_url="https://api.modele.example/v1")
zwykly = OpenAI()


def pytaj(pk):
    k = Klient.objects.get(pk=pk)
    wiadomosci = [{"role": "user", "content": f"Opisz {k.pesel}"}]
    lokalny.chat.completions.create(model="llama3", messages=wiadomosci)
    obcy.chat.completions.create(model="x", messages=wiadomosci)
    zwykly.chat.completions.create(model="gpt-4o-mini", messages=wiadomosci)
`,
    });
    const seen = r.findings.flatMap((f) =>
      [f.sink.location, ...f.alsoAt].map(
        (p) => `${p.line} ${f.sink.kind} ${f.sink.recipient.kind} ${f.source.field}`,
      ),
    );
    expect(seen.sort()).toEqual([
      '13 http own_service pesel',
      '14 ai ai_service pesel',
      '15 ai ai_service pesel',
    ]);
  });
});

describe('what cannot be read is said', () => {
  it('names a broken file as unread and reads the others', async () => {
    const r = await analyse({
      'baza.py': BAZA,
      'zle.py': 'def f(:\n    return "nie zamkniety\n',
      'dobre.py': `from baza import klient_po_id

def f(conn):
    print(klient_po_id(conn, 1)[2])
`,
    });
    expect(r.coverage.unread).toEqual([{ file: 'zle.py', reason: 'syntax' }]);
    expect(lines(r)).toEqual(['dobre.py:4 email -> log']);
  });

  it('counts a field chosen while the program runs, eval and a module chosen by name as gaps', async () => {
    const r = await analyse({
      'baza.py': BAZA,
      'dyn.py': `import importlib
from baza import wszyscy

def f(conn, nazwa, modul):
    for k in wszyscy(conn):
        print(k[nazwa])
    eval("1")
    importlib.import_module(modul).wyslij(1)
`,
    });
    const gaps = Object.fromEntries(r.coverage.gaps.map((g) => [g.code, g.count]));
    expect(gaps).toMatchObject({ dynamic_property: 1, eval: 1 });
    expect(gaps.dynamic_import).toBeGreaterThanOrEqual(1);
    expect(lines(r)).toEqual([]);
  });

  it('skips tests of Python as it skips those of the other languages', async () => {
    const r = await analyse({
      'baza.py': BAZA,
      'tests/test_baza.py':
        'from baza import wszyscy\n\ndef test_x(conn):\n    print(wszyscy(conn))\n',
      'conftest.py': 'import pytest\n',
    });
    expect(r.coverage.files.py).toBe(1);
    expect(lines(r)).toEqual([]);
  });

  it('leaves a project without Python exactly as it was: no count of Python files', async () => {
    const r = await analyse({ 'a.js': 'export function f(u) { console.log(u.id); }\n' });
    expect(r.coverage.files).toEqual({ ts: 0, js: 1, php: 0 });
  });
});

/**
 * Ways that a name joins and no call: a job and its worker, an event and its listeners, a row of a table
 * that goes whole into a wrapper of the project.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { analysePaths, renderPaths, resolveConfig, type DataMap } from '../src/index.js';

let root: string;
beforeEach(() => (root = mkdtempSync(join(tmpdir(), 'stonekeep-joined-'))));
afterEach(() => rmSync(root, { recursive: true, force: true }));

/** The schema of the tests: `klienci` with two fields of a person, `zamowienia` with none. */
const MAP: DataMap = {
  version: 1,
  fields: ['email', 'telefon'].map((field) => ({
    id: `klienci.${field}`,
    entity: 'klienci',
    field,
    category: 'contact',
    confidence: 0.9,
    rule: 'test',
    source: 'sql',
    location: { file: 'db/1.sql', line: 1 },
  })),
};
const SCHEMA = { fields: [], tables: [], described: ['klienci', 'zamowienia'] };

async function read(files: Record<string, string>) {
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, name)), { recursive: true });
    writeFileSync(join(root, name), text);
  }
  const { ruleSet } = resolveConfig(root, {});
  const report = await analysePaths({ root, config: {}, map: MAP, unassessed: SCHEMA, ruleSet });
  expect(report.coverage.unread).toEqual([]);
  const ways = report.findings
    .flatMap((f) =>
      [f.sink.location, ...f.alsoAt].map(
        (at) => `${at.file}:${at.line} ${f.source.field} -> ${f.sink.recipient.name}`,
      ),
    )
    .sort();
  const gaps = Object.fromEntries(
    report.coverage.gaps.map((g) => [g.code, g.at.map((p) => `${p.file}:${p.line}`)]),
  );
  return { report, ways, gaps };
}

const ROW =
  "const { rows } = await pool.query('SELECT email, telefon FROM klienci WHERE id = $1', [id]);";
const POOL = "import { Pool } from 'pg';\nconst pool = new Pool();\n";

describe('a job and the worker that takes it', () => {
  it('BullMQ: what is put on the queue leaves where the worker sends it', async () => {
    const { ways } = await read({
      'a.ts': `${POOL}import { Queue, Worker } from 'bullmq';
const poczta = new Queue('poczta');
const raporty = new Queue('raporty');
export async function zapisz(id: number) {
  ${ROW}
  await poczta.add('powitanie', { adres: rows[0].email });
  await raporty.add('dzienny', { id });
}
new Worker('poczta', async (job) => {
  await fetch('https://api.crm-przyklad.pl/kontakty', { method: 'POST', body: JSON.stringify(job.data.adres) });
});
new Worker('raporty', async (job) => {
  await fetch('https://api.crm-przyklad.pl/raporty', { method: 'POST', body: JSON.stringify(job.data.id) });
});
`,
    });
    expect(ways.filter((w) => w.includes('crm'))).toEqual(['a.ts:12 email -> api.crm-przyklad.pl']);
  });

  it('Bull: a worker by the name of the job gets the jobs of that name only', async () => {
    const { ways } = await read({
      'a.js': `const { Pool } = require('pg');
const Queue = require('bull');
const pool = new Pool();
const sms = new Queue('sms', 'redis://127.0.0.1:6379');
async function zapisz(id) {
  ${ROW}
  await sms.add('przypomnienie', { numer: rows[0].telefon });
  await sms.add('adres', { adres: rows[0].email });
}
sms.process('przypomnienie', async (job) => {
  console.log(job.data.numer, job.data.adres);
});
module.exports = { zapisz };
`,
    });
    expect(ways.filter((w) => w.includes('console'))).toEqual(['a.js:11 telefon -> console']);
  });

  it('NestJS: a processor class and a queue that is injected', async () => {
    const { ways } = await read({
      'a.ts': `${POOL}import { InjectQueue, Process, Processor } from '@nestjs/bull';
import type { Queue } from 'bull';
export class Zapis {
  constructor(@InjectQueue('poczta') private readonly kolejka: Queue) {}
  async zapisz(id: number) {
    ${ROW}
    await this.kolejka.add('powitanie', { adres: rows[0].email });
  }
}
@Processor('poczta')
export class Praca {
  @Process('powitanie')
  async powitanie(job: any) {
    console.log(job.data.adres);
  }
}
`,
    });
    expect(ways.filter((w) => w.includes('console'))).toEqual(['a.ts:16 email -> console']);
  });

  it('Laravel: a job made by `dispatch` runs `handle()` with what it was made of', async () => {
    const { ways } = await read({
      'a.php': `<?php
use Illuminate\\Support\\Facades\\Http;
class Wyslij {
  use Dispatchable;
  public function __construct(private string $adres, private int $ile) {}
  public function handle(): void {
    Http::post('https://api.crm-przyklad.pl/kontakty', ['a' => $this->adres, 'ile' => $this->ile]);
  }
}
class K {
  public function a(PDO $pdo): void {
    $w = $pdo->query('SELECT email FROM klienci WHERE id = 1')->fetch();
    Wyslij::dispatch($w['email'], 3);
  }
}
`,
    });
    expect(ways).toEqual(['a.php:7 email -> api.crm-przyklad.pl']);
  });

  it('Symfony Messenger: the handler of the message, and the client the container gives', async () => {
    const { ways } = await read({
      'a.php': `<?php
use Symfony\\Component\\Messenger\\MessageBusInterface;
use Symfony\\Contracts\\HttpClient\\HttpClientInterface;
final class Faktura { public function __construct(public readonly string $adres) {} }
final class FakturaHandler {
  public function __construct(private HttpClientInterface $http) {}
  public function __invoke(Faktura $f): void {
    $this->http->request('POST', 'https://api.faktury-przyklad.pl/wyslij', ['json' => ['a' => $f->adres]]);
  }
}
final class S {
  public function a(PDO $pdo, MessageBusInterface $szyna): void {
    $w = $pdo->query('SELECT email FROM klienci WHERE id = 1')->fetch();
    $szyna->dispatch(new Faktura($w['email']));
  }
}
`,
    });
    expect(ways).toEqual(['a.php:8 email -> api.faktury-przyklad.pl']);
  });

  it('Action Scheduler: the hook gets the values of the list', async () => {
    const { ways } = await read({
      'a.php': `<?php
function przypomnij($numer, $ile) {
  wp_remote_post('https://api.smsapi.pl/sms.do', ['body' => ['to' => $numer, 'ile' => $ile]]);
}
add_action('sklep_przypomnienie', 'przypomnij', 10, 2);
function zapisz() {
  global $wpdb;
  $w = $wpdb->get_row('SELECT telefon FROM klienci WHERE id = 1', ARRAY_A);
  as_enqueue_async_action('sklep_przypomnienie', [$w['telefon'], 2]);
}
`,
    });
    expect(ways).toEqual(['a.php:3 telefon -> smsapi']);
  });

  it('a name that the code computes is a gap, and nothing is guessed', async () => {
    const { ways, gaps } = await read({
      'a.ts': `${POOL}import { Queue, Worker } from 'bullmq';
const kolejki: Record<string, Queue> = { a: new Queue('a'), b: new Queue('b') };
export async function zapisz(id: number, nazwa: string) {
  ${ROW}
  await new Queue(nazwa).add('x', { adres: rows[0].email });
}
new Worker('a', async (job) => {
  console.log(job.data.wartosc);
});
export const k = kolejki;
`,
      'a.php': `<?php
function zapisz($hak) {
  global $wpdb;
  $w = $wpdb->get_row('SELECT telefon FROM klienci WHERE id = 1', ARRAY_A);
  as_enqueue_async_action($hak, [$w['telefon']]);
}
`,
    });
    expect(ways.filter((w) => w.includes('console'))).toEqual([]);
    expect(gaps.dynamic_queue).toEqual(['a.ts:7']);
    expect(gaps.dynamic_hook).toEqual(['a.php:5']);
  });
});

describe('a queue of the company itself', () => {
  it('is a stop on the way and no recipient; a queue at another company is one', async () => {
    const { ways, gaps } = await read({
      'a.ts': `${POOL}import { Queue } from 'bullmq';
import Bull from 'bull';
import { Agenda } from 'agenda';
import PgBoss from 'pg-boss';
import { SQSClient, SendMessageCommand } from '@aws-sdk/client-sqs';
const a = new Queue('poczta');
const b = new Bull('sms');
const c = new Agenda();
const d = new PgBoss('postgres://localhost/app');
const sqs = new SQSClient({});
const u = new Bull('wysylka', 'rediss://kolejka.partner.example:6380');
const w = new Queue('paczki', { connection: { host: 'kolejka.partner.example', port: 6380 } });
export async function wyslij(id: number) {
  ${ROW}
  await u.add({ adres: rows[0].email });
  await w.add('paczka', { adres: rows[0].email });
}
export async function zapisz(id: number) {
  ${ROW}
  await a.add('powitanie', { adres: rows[0].email });
  await a.addBulk([{ name: 'powitanie', data: { adres: rows[0].email } }]);
  await b.add({ numer: rows[0].telefon });
  await c.now('powitanie', { adres: rows[0].email });
  await d.send('sms', { numer: rows[0].telefon });
  await sqs.send(new SendMessageCommand({ QueueUrl: 'https://sqs.eu-north-1.amazonaws.com/1/q', MessageBody: rows[0].email }));
}
`,
      'a.php': `<?php
use Illuminate\\Support\\Facades\\Queue;
class Wyslij { public function __construct(public string $adres) {} public function handle(): void {} }
class K {
  public function a(PDO $pdo, $szyna): void {
    $w = $pdo->query('SELECT email FROM klienci WHERE id = 1')->fetch();
    Wyslij::dispatch($w['email']);
    dispatch(new Wyslij($w['email']));
    Queue::push(new Wyslij($w['email']));
    as_enqueue_async_action('sklep_poczta', [$w['email']]);
  }
}
`,
    });
    expect(ways).toEqual([
      'a.ts:17 email -> kolejka.partner.example',
      'a.ts:18 email -> kolejka.partner.example',
      'a.ts:27 email -> pakiet @aws-sdk/client-sqs',
    ]);
    // the command of SQS is an object of a package: nobody reads it, and that is said
    expect(gaps).toEqual({ unknown_call: ['a.ts:27'] });
  });
});

describe('an event and its listeners', () => {
  it('an emitter of Node, also as the base of a class of the project', async () => {
    const { ways } = await read({
      'a.ts': `${POOL}import { EventEmitter } from 'node:events';
export const szyna = new EventEmitter();
szyna.on('klient', (k) => {
  console.log(k.adres);
});
szyna.on('licznik', (n) => {
  console.log(n.adres);
});
class Sklep extends EventEmitter {
  async kup(id: number) {
    ${ROW}
    this.emit('zakup', rows[0].telefon);
  }
}
export const sklep = new Sklep();
sklep.once('zakup', (numer) => {
  console.warn(numer);
});
export async function zapisz(id: number) {
  ${ROW}
  szyna.emit('klient', { adres: rows[0].email });
  szyna.emit('licznik', { ile: 1 });
}
`,
    });
    expect(ways.filter((w) => w.includes('console'))).toEqual([
      'a.ts:19 telefon -> console',
      'a.ts:6 email -> console',
    ]);
  });

  it('NestJS: a method with `@OnEvent`', async () => {
    const { ways } = await read({
      'a.ts': `${POOL}import { EventEmitter2, OnEvent } from '@nestjs/event-emitter';
export class Zapis {
  constructor(private readonly zdarzenia: EventEmitter2) {}
  async zapisz(id: number) {
    ${ROW}
    this.zdarzenia.emit('konto.nowe', { adres: rows[0].email });
  }
}
export class Sluchacz {
  @OnEvent('konto.nowe')
  poZapisie(dane: any) {
    console.log(dane.adres);
  }
  @OnEvent('konto.inne')
  poInnym(dane: any) {
    console.log(dane.wartosc);
  }
}
`,
    });
    expect(ways.filter((w) => w.includes('console'))).toEqual(['a.ts:14 email -> console']);
  });

  it('a name of an event that the code computes is a gap', async () => {
    const { gaps } = await read({
      'a.ts': `${POOL}import { EventEmitter } from 'node:events';
export const szyna = new EventEmitter();
export async function zapisz(id: number, nazwa: string) {
  ${ROW}
  szyna.emit(nazwa, { adres: rows[0].email });
}
`,
    });
    expect(gaps.dynamic_event).toEqual(['a.ts:7']);
  });
});

describe('a whole row in a wrapper of the project', () => {
  const WRAPPER = `import { Analytics } from '@segment/analytics-node';
const segment = new Analytics({ writeKey: 'x' });
export function track(nazwa: string, wlasciwosci: Record<string, unknown>) {
  segment.track({ userId: 'u', event: nazwa, properties: wlasciwosci });
}
`;
  it('of a table that no schema describes is one question about the row', async () => {
    const { report, ways } = await read({
      'analityka.ts': WRAPPER,
      'a.ts': `${POOL}import { track } from './analityka';
export async function profil(id: number) {
  const { rows } = await pool.query('SELECT * FROM subskrybenci WHERE id = $1', [id]);
  track('profil', { ...rows[0] });
  console.log(rows[0]);
}
`,
    });
    expect(ways).toEqual(['analityka.ts:4 * -> segment']);
    expect(report.findings[0]?.certainty).toBe('needs_review');
    expect(renderPaths(report)).toContain('**cały wiersz tabeli subskrybenci**');
  });

  it('of a table that the schema describes is its columns of a person, and nothing where it has none', async () => {
    const { ways } = await read({
      'analityka.ts': WRAPPER,
      'a.ts': `${POOL}import { track } from './analityka';
export async function profil(id: number) {
  const { rows } = await pool.query('SELECT * FROM klienci WHERE id = $1', [id]);
  track('profil', { ...rows[0] });
  const z = await pool.query('SELECT * FROM zamowienia WHERE id = $1', [id]);
  track('zamowienie', { ...z.rows[0] });
}
`,
    });
    expect(ways).toEqual(['analityka.ts:4 email -> segment', 'analityka.ts:4 telefon -> segment']);
  });
});

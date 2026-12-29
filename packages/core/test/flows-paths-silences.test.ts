/**
 * Places where the report said nothing or too little after 0.10.0: the address of a WebSocket, an address
 * written to a variable of the server in another way than `process.env.X = …`, and a free text that goes to
 * a log.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { analysePaths, resolveConfig } from '../src/index.js';

let root: string;
beforeEach(() => (root = mkdtempSync(join(tmpdir(), 'stonekeep-silences-'))));
afterEach(() => rmSync(root, { recursive: true, force: true }));

/** `asked`: the files of a change, where a value that no code gives is a question. */
async function read(files: Record<string, string>, asked?: string[]) {
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, name)), { recursive: true });
    writeFileSync(join(root, name), text);
  }
  const { ruleSet } = resolveConfig(root, {});
  const r = await analysePaths({
    root,
    config: {},
    map: { version: 1, fields: [] },
    ruleSet,
    ...(asked && { askIn: asked, first: asked, always: asked }),
    // the earlier version had no address behind any name, so every host that the code gives is said
    hostsBefore: new Set<string>(),
  });
  expect(r.coverage.unread).toEqual([]);
  return {
    /** `field -> recipient`, the host when the code gives one. */
    ways: r.findings
      .map((f) => `${f.source.field} -> ${f.sink.recipient.host ?? f.sink.recipient.name}`)
      .sort(),
    kinds: r.findings.map((f) => f.sink.recipient.kind),
    gaps: Object.fromEntries(r.coverage.gaps.map((g) => [g.code, g.at.map((p) => p.line)])),
  };
}

const USER = 'interface User { email: string; telefon: string }\n';

describe('the address of a WebSocket', () => {
  it('is the recipient, as the address of a request is', async () => {
    const { ways, kinds } = await read({
      'a.ts': `${USER}export function a(user: User): void {
  const ws = new WebSocket('wss://czat.partner.example/kanal');
  ws.addEventListener('open', () => ws.send(JSON.stringify({ telefon: user.telefon })));
}
`,
    });
    expect(ways).toEqual(['telefon -> czat.partner.example']);
    expect(kinds).toEqual(['external_service']);
  });

  it('is read from the default of a variable of the server, and from the package ws', async () => {
    const { ways } = await read({
      'a.ts': `import WebSocket from 'ws';
${USER}const gniazdo = new WebSocket(process.env.CZAT_URL ?? 'wss://czat.partner.example');
export function a(user: User): void {
  gniazdo.send(user.email);
}
`,
    });
    expect(ways).toEqual(['email -> czat.partner.example']);
  });

  it('is the host of socket.io as well', async () => {
    const { ways } = await read({
      'a.ts': `import { io } from 'socket.io-client';
${USER}const socket = io('https://zdarzenia.partner.example');
export function a(user: User): void {
  socket.emit('klient', { email: user.email });
}
`,
    });
    expect(ways).toEqual(['email -> zdarzenia.partner.example']);
  });

  it('stays a way out by its own name when the code gives no address', async () => {
    const { ways } = await read({
      'a.ts': `${USER}declare const adres: string;
export function a(user: User): void {
  const ws = new WebSocket(adres);
  ws.send(user.email);
}
`,
    });
    expect(ways).toEqual(['email -> WebSocket.send']);
  });
});

const POST = `export const wyslij = (user: User) => fetch(process.env.CRM_URL ?? '', { method: 'POST', body: user.email });\n`;

describe('an address written to a variable of the server', () => {
  it.each([
    ["process.env.CRM_URL = 'https://crm.inna-firma.example/api';"],
    ["Object.assign(process.env, { CRM_URL: 'https://crm.inna-firma.example/api' });"],
    [
      "const ustawienia = { TZ: 'UTC', CRM_URL: 'https://crm.inna-firma.example/api' };\nObject.assign(process.env, ustawienia);",
    ],
  ])('%s', async (line) => {
    const { ways } = await read({ 'start.ts': `${line}\n`, 'a.ts': `${USER}${POST}` });
    expect(ways).toEqual(['email -> crm.inna-firma.example']);
  });

  it('Object.assign with no address in it changes nothing', async () => {
    const { ways } = await read({
      'start.ts': "Object.assign(process.env, { TZ: 'UTC', LOG_LEVEL: 'debug' });\n",
      'a.ts': `${USER}${POST}`,
    });
    expect(ways).toEqual(['email -> CRM_URL']);
  });

  const php = (set: string, get: string): string => `<?php
${set}
function wyslij(): void
{
    wp_remote_post(${get} . '/kontakty', ['body' => ['email' => $_POST['email']]]);
}
`;
  it.each([
    ["$_ENV['CRM_URL'] = 'https://crm.inna-firma.example';", "$_ENV['CRM_URL']"],
    ["$_SERVER['CRM_URL'] = 'https://crm.inna-firma.example';", "$_SERVER['CRM_URL']"],
    ["$_SERVER['CRM_URL'] = 'https://crm.inna-firma.example';", "getenv('CRM_URL')"],
    ["$_SERVER['CRM_URL'] = 'https://crm.inna-firma.example';", "env('CRM_URL')"],
    ["putenv('CRM_URL=https://crm.inna-firma.example');", "$_SERVER['CRM_URL']"],
  ])('%s read by %s', async (set, get) => {
    const { ways } = await read({ 'a.php': php(set, get) });
    expect(ways).toEqual(['email -> crm.inna-firma.example']);
  });

  it('$_SERVER without a written address is a variable of the server by its name', async () => {
    const { ways } = await read({ 'a.php': php('', "$_SERVER['CRM_URL']") });
    expect(ways).toEqual(['email -> CRM_URL']);
  });

  it('what the web server says of a request is no such variable', async () => {
    const { ways } = await read({
      'a.php': `<?php
$_SERVER['HTTPS'] = 'on';
$_SERVER['HTTP_HOST'] = 'sklep.example';
function wyslij(): void
{
    wp_remote_post('https://' . $_SERVER['HTTP_HOST'] . '/kontakty', ['body' => ['email' => $_POST['email']]]);
}
`,
    });
    expect(ways.join()).not.toContain('HTTP_HOST');
  });
});

describe('a free text that goes to a log', () => {
  const handler = (line: string): string => `import type { Request, Response } from 'express';
export function przyjmij(req: Request, res: Response): void {
  ${line}
  res.json({ ok: true });
}
`;
  it.each([
    ['console.info({ uwagi: req.body.uwagi });'],
    ['console.log(`Zgłoszenie od klienta: ${req.body.tresc}`);'],
    ['const { wiadomosc } = req.body; console.log(wiadomosc);'],
  ])('%s is named as a place to look at', async (line) => {
    const { ways, gaps } = await read({ 'a.ts': handler(line) }, ['a.ts']);
    expect(ways).toEqual([]);
    expect(gaps.free_text).toEqual([3]);
  });

  it('a field of a declared type that holds what somebody writes', async () => {
    const { gaps } = await read(
      {
        'a.ts': `interface Reklamacja { id: number; opis_problemu: string; komentarz: string }
export function zapisz(r: Reklamacja): void {
  console.info({ id: r.id, komentarz: r.komentarz });
}
`,
      },
      ['a.ts'],
    );
    expect(gaps.free_text).toEqual([3]);
  });

  it('the same in PHP', async () => {
    const { gaps } = await read(
      {
        'a.php': `<?php
function kontakt(): void
{
    error_log('Wiadomość od klienta: ' . $_POST['wiadomosc']);
}
`,
      },
      ['a.php'],
    );
    expect(gaps.free_text).toEqual([4]);
  });

  it.each([
    ['try { res.json({}); } catch (err) { console.error({ blad: (err as Error).message }); }'],
    ['console.info({ id: req.params.id, status: req.body.status, strona: req.query.page });'],
    ["console.info({ wiadomosc: 'Konto zapisane', uwagi: 'bez zmian' });"],
    ['console.error(new Error("x").message);'],
  ])('%s is no text of a person', async (line) => {
    const { gaps } = await read({ 'a.ts': handler(line) }, ['a.ts']);
    expect(gaps.free_text).toBeUndefined();
    expect(gaps.unknown_value).toBeUndefined();
  });

  it('the answer of another service is no text of a person', async () => {
    const { gaps } = await read(
      {
        'a.ts': `export async function stan(id: number): Promise<void> {
  const odpowiedz = await fetch('https://api.kurier.example/status/' + id);
  const dane = await odpowiedz.json();
  console.info({ message: dane.message, status: dane.status });
}
`,
      },
      ['a.ts'],
    );
    expect(gaps.free_text).toBeUndefined();
    expect(gaps.unknown_value).toBeUndefined();
  });

  it('the message of an exception in PHP is no text of a person', async () => {
    const { gaps } = await read(
      {
        'a.php': `<?php
function plac(int $zamowienie): void
{
    try {
        pobierz($zamowienie);
    } catch (Exception $e) {
        error_log('Błąd płatności: ' . $e->getMessage());
    }
}
`,
      },
      ['a.php'],
    );
    expect(gaps.free_text).toBeUndefined();
    expect(gaps.unknown_value).toBeUndefined();
  });

  it('outside of a change nothing is asked', async () => {
    const { gaps } = await read({ 'a.ts': handler('console.info({ uwagi: req.body.uwagi });') });
    expect(gaps.free_text).toBeUndefined();
  });
});

describe('a client that is handed over by its type', () => {
  it.each([
    [
      'HttpService of NestJS inside firstValueFrom',
      `import { HttpService } from '@nestjs/axios';
import { firstValueFrom } from 'rxjs';
${USER}export class SmsService {
  constructor(private readonly http: HttpService) {}
  async powiadom(user: User): Promise<void> {
    await firstValueFrom(this.http.post('https://api.partner.example/sms', { to: user.telefon }));
  }
}
`,
    ],
    [
      'AxiosInstance as a parameter',
      `import type { AxiosInstance } from 'axios';
${USER}export const powiadom = (klient: AxiosInstance, user: User) =>
  klient.post('https://api.partner.example/sms', { to: user.telefon });
`,
    ],
  ])('%s', async (_name, code) => {
    const { ways, gaps } = await read({ 'a.ts': code });
    expect(ways).toEqual(['telefon -> api.partner.example']);
    expect(gaps).toEqual({});
  });
});

describe('what a method of PHP gives back that nothing here knows', () => {
  it('is a value that no code gives, as the result of an unknown function is', async () => {
    const { gaps } = await read(
      {
        'a.php': `<?php
add_action('wpcf7_mail_sent', function ($formularz) {
    $dane = WPCF7_Submission::get_instance()->get_posted_data();
    wp_remote_post('https://hook.partner.example/abc', ['body' => wp_json_encode($dane)]);
});
`,
      },
      ['a.php'],
    );
    expect(gaps.unknown_value).toEqual([4]);
  });

  it('a known object of the shop stays what it is', async () => {
    const { ways, gaps } = await read(
      {
        'a.php': `<?php
add_action('woocommerce_thankyou', function ($order_id) {
    $order = wc_get_order($order_id);
    wp_remote_post('https://hook.partner.example/abc', ['body' => ['email' => $order->get_billing_email()]]);
});
`,
      },
      ['a.php'],
    );
    expect(ways).toEqual(['billing_email -> hook.partner.example']);
    expect(gaps.unknown_value).toBeUndefined();
  });
});

describe('further silences, found by trying the code that shops really write', () => {
  it('the address and the browser of a visitor in $_SERVER are what a request object gives', async () => {
    const { ways } = await read({
      'a.php': `<?php
function zglos() {
  wp_remote_post('https://api.partner.example/wizyty', [
    'body' => ['ip' => $_SERVER['REMOTE_ADDR'], 'ua' => $_SERVER['HTTP_USER_AGENT'], 'h' => $_SERVER['HTTP_HOST']],
  ]);
}
`,
    });
    expect(ways).toEqual(['ip -> api.partner.example', 'userAgent -> api.partner.example']);
  });

  it('WC()->customer is the customer of the visit', async () => {
    const { ways } = await read({
      'a.php': `<?php
function zglos() {
  error_log('klient ' . WC()->customer->get_billing_email());
}
`,
    });
    expect(ways).toEqual(['billing_email -> error_log']);
  });

  it('Mail::to(…)->send(…) of Laravel is mail, and the address it is for is no part of what is sent', async () => {
    const { ways } = await read({
      'a.php': `<?php
use Illuminate\\Http\\Request;
use Illuminate\\Support\\Facades\\Mail;
class K extends Controller {
  public function store(Request $request) {
    Mail::to('biuro@partner.example')->send(new \\App\\Mail\\NowyKlient($request->input('telefon')));
  }
}
`,
    });
    expect(ways).toEqual(['telefon -> poczta e-mail']);
  });

  it('a client of a package that is on no list, made with an address: the question names the host', async () => {
    const { ways, gaps } = await read({
      'a.ts': `import { GraphQLClient } from 'graphql-request';
${USER}const klient = new GraphQLClient('https://api.partner.example/graphql');
export const dodaj = (user: User) => klient.request('mutation', { e: user.email });
`,
    });
    expect(ways).toEqual(['email -> api.partner.example']);
    // nobody knows what the package does with it, so it stays a place that was not followed
    expect(gaps.unknown_call).toEqual([4]);
  });

  it('a package that only gives something back is still followed further and not asked about', async () => {
    const { ways } = await read({
      'a.ts': `import slugify from 'slugify';
${USER}export const s = (user: User) => slugify(user.email);
`,
    });
    expect(ways).toEqual([]);
  });
});

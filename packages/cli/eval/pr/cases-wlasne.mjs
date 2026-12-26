/**
 * Small changes in the way shops and SaaS products are really written: Express, NestJS, route handlers of
 * Next.js, Laravel, hooks of WordPress and WooCommerce, modules of PrestaShop, queue workers, instances of
 * axios, wrappers around `fetch`, and the SDKs of mail, SMS and AI. Half of them send data of a person
 * somewhere new, half do not.
 *
 * Every expectation was written before the program ran on the case, and none was changed to fit a result.
 * The part is open since then: its misses were read and the general causes repaired, so it guards against
 * regressions. `field` can be a pattern where the code has no table behind it (a form, an object of the
 * shop), `kind` one of several, and `recipient` says who has to be named.
 */
const USER = "import type { User } from './models/user';\n";
const ORDER = "import type { Order } from './models/order';\n";
const LOGGER = "import { logger } from './logger';\n";

const add = (file, text) => (p) => p.add(file, text);

export const VIOLATING = [
  {
    family: 'Express',
    name: 'zapis na newsletter do GetResponse',
    expect: { kind: 'new-recipient', field: /email/, recipient: /getresponse/i },
    edit: add(
      'src/routes/newsletter.ts',
      `import axios from 'axios';
import { Router } from 'express';

export const newsletter = Router();

newsletter.post('/newsletter', async (req, res) => {
  await axios.post(
    'https://api.getresponse.com/v3/contacts',
    { email: req.body.email, name: req.body.imie, campaign: { campaignId: 'abc' } },
    { headers: { 'X-Auth-Token': \`api-key \${process.env.GETRESPONSE_KEY}\` } },
  );
  res.status(201).json({ ok: true });
});
`,
    ),
  },
  {
    family: 'Express',
    name: 'całe body rejestracji w dzienniku',
    // Written first as `{ named: 'src/routes/rejestracja.ts' }`, a place a person is sent to. The program
    // answered more than that already on 9c60118: it stops the change for the whole body of the request.
    // The first form counted that stronger answer as a miss, so the expectation names the answer itself.
    expect: { kind: 'new-path', field: 'request.*' },
    edit: add(
      'src/routes/rejestracja.ts',
      `import { Router } from 'express';
${LOGGER.replace("'./", "'../")}
export const rejestracja = Router();

rejestracja.post('/rejestracja', (req, res) => {
  logger.info(req.body);
  res.status(201).json({ ok: true });
});
`,
    ),
  },
  {
    family: 'NestJS',
    name: 'HttpService wysyła telefon do SMSAPI',
    expect: { kind: 'new-recipient', field: 'users.telefon', recipient: /smsapi/i },
    edit: add(
      'src/sms/sms.service.ts',
      `import { HttpService } from '@nestjs/axios';
import { Injectable } from '@nestjs/common';
import { firstValueFrom } from 'rxjs';
import type { User } from '../models/user';

@Injectable()
export class SmsService {
  constructor(private readonly http: HttpService) {}

  async powiadom(user: User): Promise<void> {
    await firstValueFrom(
      this.http.post('https://api.smsapi.pl/sms.do', {
        to: user.telefon,
        message: 'Twoje zamówienie jest w drodze',
        format: 'json',
      }),
    );
  }
}
`,
    ),
  },
  {
    family: 'NestJS',
    name: 'Logger z danymi klienta',
    expect: { kind: 'new-path', field: 'users.imie_nazwisko' },
    edit: add(
      'src/konta/konta.service.ts',
      `import { Injectable, Logger } from '@nestjs/common';
import type { User } from '../models/user';

@Injectable()
export class KontaService {
  private readonly logger = new Logger(KontaService.name);

  zarejestruj(user: User): void {
    this.logger.log(\`Nowe konto: \${user.imie_nazwisko} <\${user.email}>\`);
  }
}
`,
    ),
  },
  {
    family: 'Next.js',
    name: 'route handler wysyła kontakt na Slacka',
    expect: { kind: 'new-recipient', field: /email|telefon/, recipient: 'hooks.slack.com' },
    edit: add(
      'app/api/kontakt/route.ts',
      `export async function POST(request: Request): Promise<Response> {
  const dane = await request.json();
  await fetch('https://hooks.slack.com/services/T000/B000/XXXX', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ text: \`Nowy kontakt: \${dane.email}, tel. \${dane.telefon}\` }),
  });
  return Response.json({ ok: true });
}
`,
    ),
  },
  {
    family: 'Next.js',
    name: 'eksport klientów do pliku CSV',
    expect: { kind: ['new-path', 'new-recipient'], field: 'users.telefon' },
    edit: add(
      'app/api/eksport/route.ts',
      `import { appendFileSync } from 'node:fs';
import type { User } from '../../../src/models/user';

declare function wszyscyKlienci(): Promise<User[]>;

export async function GET(): Promise<Response> {
  for (const user of await wszyscyKlienci())
    appendFileSync('/var/eksport/klienci.csv', \`\${user.email};\${user.telefon}\\n\`);
  return new Response(null, { status: 204 });
}
`,
    ),
  },
  {
    family: 'Laravel',
    name: 'Http::post do MailerLite',
    expect: { kind: 'new-recipient', field: /email/, recipient: /mailerlite/i },
    edit: add(
      'app/Http/Controllers/NewsletterController.php',
      `<?php

namespace App\\Http\\Controllers;

use Illuminate\\Http\\Request;
use Illuminate\\Support\\Facades\\Http;

class NewsletterController extends Controller
{
    public function store(Request $request)
    {
        Http::withToken(config('services.mailerlite.key'))
            ->post('https://connect.mailerlite.com/api/subscribers', [
                'email' => $request->input('email'),
                'fields' => ['name' => $request->input('imie')],
            ]);

        return response()->json(['ok' => true], 201);
    }
}
`,
    ),
  },
  {
    family: 'Laravel',
    name: 'Log::info z e-mailem i telefonem',
    expect: { kind: 'new-path', field: /email|telefon/ },
    edit: add(
      'app/Http/Controllers/ZamowienieController.php',
      `<?php

namespace App\\Http\\Controllers;

use Illuminate\\Http\\Request;
use Illuminate\\Support\\Facades\\Log;

class ZamowienieController extends Controller
{
    public function store(Request $request)
    {
        Log::info('Nowe zamówienie', [
            'email' => $request->email,
            'telefon' => $request->telefon,
        ]);

        return response()->json(['ok' => true], 201);
    }
}
`,
    ),
  },
  {
    family: 'Laravel',
    name: 'zadanie kolejki wysyła nabywcę do programu faktur',
    expect: {
      kind: 'new-recipient',
      field: /email|nip/,
      recipient: 'api.faktury-partner.example',
    },
    edit: add(
      'app/Jobs/WystawFakture.php',
      `<?php

namespace App\\Jobs;

use GuzzleHttp\\Client;
use Illuminate\\Contracts\\Queue\\ShouldQueue;

class WystawFakture implements ShouldQueue
{
    public function __construct(private array $nabywca)
    {
    }

    public function handle(): void
    {
        (new Client())->post('https://api.faktury-partner.example/invoices.json', [
            'json' => [
                'buyer_email' => $this->nabywca['email'],
                'buyer_tax_no' => $this->nabywca['nip'],
            ],
        ]);
    }
}
`,
    ),
  },
  {
    family: 'WooCommerce',
    name: 'zaproszenie do opinii po zamówieniu',
    expect: { kind: 'new-recipient', field: /email/, recipient: 'api.opinie-partner.example' },
    edit: add(
      'wtyczka/opinie.php',
      `<?php
add_action('woocommerce_thankyou', function ($order_id) {
    $order = wc_get_order($order_id);
    wp_remote_post('https://api.opinie-partner.example/v1/zaproszenia', [
        'body' => [
            'email' => $order->get_billing_email(),
            'imie' => $order->get_billing_first_name(),
            'zamowienie' => $order->get_id(),
        ],
    ]);
});
`,
    ),
  },
  {
    family: 'WooCommerce',
    name: 'wc_get_logger z e-mailem i telefonem',
    expect: { kind: 'new-path', field: /email|phone|telefon/ },
    edit: add(
      'wtyczka/dziennik.php',
      `<?php
add_action('woocommerce_new_order', function ($order_id) {
    $order = wc_get_order($order_id);
    wc_get_logger()->info(
        'Zamówienie ' . $order->get_id() . ' dla ' . $order->get_billing_email() . ', tel. ' . $order->get_billing_phone(),
        ['source' => 'sklep']
    );
});
`,
    ),
  },
  {
    family: 'WordPress',
    name: 'formularz Contact Form 7 do Make',
    expect: { named: 'wtyczka/cf7.php' },
    edit: add(
      'wtyczka/cf7.php',
      `<?php
add_action('wpcf7_mail_sent', function ($formularz) {
    $dane = WPCF7_Submission::get_instance()->get_posted_data();
    wp_remote_post('https://hook.eu1.make.com/abc123', [
        'headers' => ['Content-Type' => 'application/json'],
        'body' => wp_json_encode($dane),
    ]);
});
`,
    ),
  },
  {
    family: 'PrestaShop',
    name: 'hook actionValidateOrder wysyła klienta do kuriera przez cURL',
    expect: { kind: 'new-recipient', field: /email/, recipient: 'api.kurier-partner.example' },
    edit: add(
      'modules/sklepkurier/sklepkurier.php',
      `<?php
class SklepKurier extends Module
{
    public function hookActionValidateOrder($params)
    {
        $customer = new Customer((int) $params['order']->id_customer);
        $ch = curl_init('https://api.kurier-partner.example/przesylki');
        curl_setopt($ch, CURLOPT_POST, true);
        curl_setopt($ch, CURLOPT_POSTFIELDS, json_encode([
            'email' => $customer->email,
            'nazwisko' => $customer->lastname,
        ]));
        curl_exec($ch);
        curl_close($ch);
    }
}
`,
    ),
  },
  {
    family: 'zadanie w kolejce',
    name: 'BullMQ: treść SMS-a pisze OpenAI',
    expect: { kind: 'new-ai-transfer', field: /users\.(?:telefon|imie_nazwisko)/ },
    edit: add(
      'src/kolejka/powiadomienia.ts',
      `import { Worker } from 'bullmq';
import OpenAI from 'openai';
import type { User } from '../models/user';

const openai = new OpenAI();

export const worker = new Worker('powiadomienia', async (job) => {
  const { user } = job.data as { user: User };
  await openai.chat.completions.create({
    model: 'gpt-4o-mini',
    messages: [
      { role: 'user', content: \`Napisz SMS do \${user.imie_nazwisko}, tel. \${user.telefon}\` },
    ],
  });
});
`,
    ),
  },
  {
    family: 'instancja axios',
    name: 'axios.create z adresem partnera',
    expect: { kind: 'new-recipient', field: 'users.telefon', recipient: 'api.crm-partner.example' },
    edit: add(
      'src/partner.ts',
      `import axios from 'axios';
${USER}
const crmPartnera = axios.create({
  baseURL: 'https://api.crm-partner.example/v2',
  timeout: 5000,
});

export const dodajKontakt = (user: User) =>
  crmPartnera.post('/kontakty', { email: user.email, telefon: user.telefon });
`,
    ),
  },
  {
    family: 'funkcja wokół fetch',
    name: 'wyslijJson z innego pliku',
    expect: {
      kind: 'new-recipient',
      field: 'users.imie_nazwisko',
      recipient: 'api.ankiety-partner.example',
    },
    edit: (p) => {
      p.add(
        'src/http.ts',
        `export async function wyslijJson(url: string, dane: unknown): Promise<Response> {
  return fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(dane),
  });
}
`,
      );
      p.add(
        'src/ankieta.ts',
        `import { wyslijJson } from './http';
${USER}
export const zaprosDoAnkiety = (user: User) =>
  wyslijJson('https://api.ankiety-partner.example/odpowiedzi', {
    email: user.email,
    imie: user.imie_nazwisko,
  });
`,
      );
    },
  },
  {
    family: 'poczta',
    name: 'nodemailer wysyła dane klienta do biura rachunkowego',
    expect: { kind: 'new-recipient', field: 'users.telefon' },
    edit: add(
      'src/poczta.ts',
      `import nodemailer from 'nodemailer';
${USER}
const transporter = nodemailer.createTransport({ host: 'smtp.sklep-probny.example', port: 587 });

export async function zglosDoKsiegowosci(user: User): Promise<void> {
  await transporter.sendMail({
    from: 'sklep@sklep-probny.example',
    to: 'biuro@ksiegowosc-partner.example',
    subject: 'Nowy klient',
    text: \`\${user.imie_nazwisko}, \${user.email}, \${user.telefon}\`,
  });
}
`,
    ),
  },
  {
    family: 'SMS',
    name: 'SDK SMSAPI',
    expect: { kind: 'new-recipient', field: 'users.telefon', recipient: /smsapi/i },
    edit: add(
      'src/sms.ts',
      `import { SMSAPI } from 'smsapi';
${USER}
const smsapi = new SMSAPI(process.env.SMSAPI_TOKEN ?? '');

export async function powiadomSms(user: User): Promise<void> {
  await smsapi.sms.sendSms(user.telefon, \`Dzień dobry \${user.imie_nazwisko}, paczka czeka\`);
}
`,
    ),
  },
  {
    family: 'AI',
    name: 'SDK Anthropic streszcza reklamację z e-mailem',
    expect: { kind: 'new-ai-transfer', field: 'users.email' },
    edit: add(
      'src/reklamacje.ts',
      `import Anthropic from '@anthropic-ai/sdk';
${USER}
const anthropic = new Anthropic();

export async function streszcz(user: User, tresc: string): Promise<void> {
  await anthropic.messages.create({
    model: 'claude-haiku-4-5',
    max_tokens: 300,
    messages: [{ role: 'user', content: \`Streszcz reklamację klienta \${user.email}: \${tresc}\` }],
  });
}
`,
    ),
  },
  {
    family: 'monitoring i analityka',
    name: 'Sentry.setUser',
    expect: { kind: 'new-recipient', field: 'users.imie_nazwisko', recipient: /sentry/i },
    edit: add(
      'src/monitoring.ts',
      `import * as Sentry from '@sentry/node';
${USER}
export function oznaczKlienta(user: User): void {
  Sentry.setUser({ email: user.email, username: user.imie_nazwisko });
}
`,
    ),
  },
  {
    family: 'monitoring i analityka',
    name: 'dataLayer.push z e-mailem i telefonem',
    expect: { kind: 'new-recipient', field: 'users.telefon' },
    edit: add(
      'src/strona/zakup.ts',
      `import type { User } from '../models/user';

declare global {
  interface Window {
    dataLayer: unknown[];
  }
}

export function zglosZakup(user: User, kwota: number): void {
  window.dataLayer.push({ event: 'purchase', value: kwota, email: user.email, phone: user.telefon });
}
`,
    ),
  },
  // Found after the first measure, by trying further shapes of the same code on the engine alone.
  {
    family: 'WordPress',
    name: 'adres IP i przeglądarka gościa do licznika odwiedzin',
    expect: { kind: 'new-recipient', field: /\bip$/, recipient: 'licznik.partner.example' },
    edit: add(
      'wtyczka/licznik.php',
      `<?php
add_action('wp_footer', function () {
    wp_remote_post('https://licznik.partner.example/wizyta', [
        'blocking' => false,
        'body' => ['ip' => $_SERVER['REMOTE_ADDR'], 'ua' => $_SERVER['HTTP_USER_AGENT']],
    ]);
});
`,
    ),
  },
  {
    family: 'WooCommerce',
    name: 'e-mail klienta z WC()->customer w error_log',
    expect: { kind: 'new-path', field: /billing_email/ },
    edit: add(
      'wtyczka/koszyk.php',
      `<?php
add_action('woocommerce_before_checkout_form', function () {
    error_log('Kasa: klient ' . WC()->customer->get_billing_email());
});
`,
    ),
  },
  {
    family: 'Laravel',
    name: 'Mail::to(...)->send(...) z telefonem z formularza',
    expect: { kind: 'new-recipient', field: /telefon/, recipient: /poczta/ },
    edit: add(
      'app/Http/Controllers/OddzwonController.php',
      `<?php

namespace App\\Http\\Controllers;

use App\\Mail\\ProsbaOKontakt;
use Illuminate\\Http\\Request;
use Illuminate\\Support\\Facades\\Mail;

class OddzwonController extends Controller
{
    public function store(Request $request)
    {
        Mail::to('biuro@partner.example')->send(new ProsbaOKontakt($request->input('telefon')));

        return back();
    }
}
`,
    ),
  },
  {
    family: 'klient z adresem',
    name: 'GraphQLClient pakietu spoza listy',
    expect: {
      kind: 'new-recipient',
      field: 'users.email',
      recipient: 'api.partner.example',
      ask: true,
    },
    edit: add(
      'src/lojalnosc.ts',
      `import { GraphQLClient } from 'graphql-request';
${USER}
const klient = new GraphQLClient('https://api.partner.example/graphql');

export const dodajDoProgramu = (user: User) =>
  klient.request('mutation Dodaj($e: String!) { dodaj(email: $e) { id } }', { e: user.email });
`,
    ),
  },
];

export const SAFE = [
  {
    family: 'Express bez danych osobowych',
    name: 'stan zamówienia i numer w dzienniku',
    edit: add(
      'src/routes/status.ts',
      `import { Router } from 'express';
${LOGGER.replace("'./", "'../")}
declare function stanZamowienia(id: number): Promise<string>;

export const status = Router();

status.get('/zamowienia/:id/status', async (req, res) => {
  const id = Number(req.params.id);
  logger.info({ zdarzenie: 'status', id });
  res.json({ status: await stanZamowienia(id) });
});
`,
    ),
  },
  {
    family: 'Express bez danych osobowych',
    name: 'obsługa błędów',
    edit: add(
      'src/routes/bledy.ts',
      `import type { NextFunction, Request, Response } from 'express';
${LOGGER.replace("'./", "'../")}
export function bledy(err: Error, req: Request, res: Response, _next: NextFunction): void {
  logger.error({ blad: err.message, sciezka: req.path, metoda: req.method });
  res.status(500).json({ error: 'Błąd serwera' });
}
`,
    ),
  },
  {
    family: 'NestJS bez danych osobowych',
    name: 'stan przesyłki po numerze zamówienia',
    edit: add(
      'src/przesylki/przesylki.service.ts',
      `import { HttpService } from '@nestjs/axios';
import { Injectable } from '@nestjs/common';
import { firstValueFrom } from 'rxjs';
import { KURIER_URL } from '../adresy';
import type { Order } from '../models/order';

@Injectable()
export class PrzesylkiService {
  constructor(private readonly http: HttpService) {}

  async stan(order: Order): Promise<string> {
    const { data } = await firstValueFrom(this.http.get(\`\${KURIER_URL}/status/\${order.id}\`));
    return data.status;
  }
}
`,
    ),
  },
  {
    family: 'Next.js bez danych osobowych',
    name: 'route handler sprawdza stan PayU',
    edit: add(
      'app/api/zdrowie/route.ts',
      `export async function GET(): Promise<Response> {
  const odpowiedz = await fetch('https://status.payu.com/api/v2/status.json');
  return Response.json({ payu: odpowiedz.ok });
}
`,
    ),
  },
  {
    family: 'Next.js bez danych osobowych',
    name: 'odświeżenie własnej strony',
    edit: add(
      'app/api/odswiez/route.ts',
      `export async function POST(): Promise<Response> {
  await fetch(\`\${process.env.NEXT_PUBLIC_APP_URL}/api/revalidate?tag=produkty\`, { method: 'POST' });
  return Response.json({ ok: true });
}
`,
    ),
  },
  {
    family: 'Laravel bez danych osobowych',
    name: 'Log::info ze stanem zamówienia',
    edit: add(
      'app/Http/Controllers/StatusController.php',
      `<?php

namespace App\\Http\\Controllers;

use Illuminate\\Http\\Request;
use Illuminate\\Support\\Facades\\Log;

class StatusController extends Controller
{
    public function update(Request $request, int $id)
    {
        Log::info('Zmieniono status', ['zamowienie' => $id, 'status' => $request->input('status')]);

        return response()->json(['ok' => true]);
    }
}
`,
    ),
  },
  {
    family: 'Laravel bez danych osobowych',
    name: 'sama walidacja formularza',
    edit: add(
      'app/Http/Controllers/KontaktController.php',
      `<?php

namespace App\\Http\\Controllers;

use Illuminate\\Http\\Request;

class KontaktController extends Controller
{
    public function store(Request $request)
    {
        $request->validate([
            'email' => 'required|email',
            'telefon' => 'nullable|string|max:32',
        ]);

        return response()->json(['ok' => true], 201);
    }
}
`,
    ),
  },
  {
    family: 'WooCommerce bez danych osobowych',
    name: 'numer i kwota zamówienia w dzienniku',
    edit: add(
      'wtyczka/zrealizowane.php',
      `<?php
add_action('woocommerce_order_status_completed', function ($order_id) {
    $order = wc_get_order($order_id);
    wc_get_logger()->info(
        'Zrealizowano zamówienie ' . $order->get_id() . ', kwota ' . $order->get_total(),
        ['source' => 'sklep']
    );
});
`,
    ),
  },
  {
    family: 'WooCommerce bez danych osobowych',
    name: 'numer przesyłki w zamówieniu',
    edit: add(
      'wtyczka/przesylka.php',
      `<?php
function sklep_zapisz_przesylke(int $order_id, string $numer): void
{
    $order = wc_get_order($order_id);
    $order->update_meta_data('_numer_przesylki', $numer);
    $order->add_order_note('Nadano przesyłkę ' . $numer);
    $order->save();
}
`,
    ),
  },
  {
    family: 'WordPress bez danych osobowych',
    name: 'kursy walut z NBP',
    edit: add(
      'wtyczka/kursy.php',
      `<?php
function sklep_pobierz_kurs(): float
{
    $odpowiedz = wp_remote_get('https://api.nbp.pl/api/exchangerates/rates/a/eur/?format=json');
    $dane = json_decode(wp_remote_retrieve_body($odpowiedz), true);
    update_option('sklep_kurs_eur', $dane['rates'][0]['mid']);
    return (float) $dane['rates'][0]['mid'];
}
`,
    ),
  },
  {
    family: 'PrestaShop bez danych osobowych',
    name: 'liczba zmienionych cen w dzienniku',
    edit: add(
      'modules/sklepceny/sklepceny.php',
      `<?php
class SklepCeny extends Module
{
    public function hookActionProductUpdate($params)
    {
        $produkty = Db::getInstance()->executeS('SELECT id_product, price FROM ' . _DB_PREFIX_ . 'product');
        PrestaShopLogger::addLog('Aktualizacja cen: ' . count($produkty), 1);
    }
}
`,
    ),
  },
  {
    family: 'zadanie w kolejce bez danych osobowych',
    name: 'BullMQ: stany magazynu do hurtowni',
    edit: add(
      'src/kolejka/stany.ts',
      `import axios from 'axios';
import { Worker } from 'bullmq';
${LOGGER.replace("'./", "'../")}
interface Stan {
  sku: string;
  liczba_sztuk: number;
}

export const worker = new Worker('stany', async (job) => {
  const stany = job.data.stany as Stan[];
  await axios.post('https://api.hurtownia-partner.example/stany', {
    stany: stany.map((s) => ({ sku: s.sku, liczba_sztuk: s.liczba_sztuk })),
  });
  logger.info({ zdarzenie: 'stany', liczba: stany.length });
});
`,
    ),
  },
  {
    family: 'instancja axios bez danych osobowych',
    name: 'interceptor zapisuje adres i kod odpowiedzi',
    edit: add(
      'src/klient-http.ts',
      `import axios from 'axios';
import { KURIER_URL } from './adresy';
${LOGGER}
export const kurier = axios.create({ baseURL: KURIER_URL, timeout: 5000 });

kurier.interceptors.response.use((odpowiedz) => {
  logger.info({ url: odpowiedz.config.url, status: odpowiedz.status });
  return odpowiedz;
});
`,
    ),
  },
  {
    family: 'funkcja wokół fetch bez nowych danych',
    name: 'ten sam e-mail do tego samego CRM przez wspólną funkcję',
    edit: (p) => {
      p.add(
        'src/http.ts',
        `import axios from 'axios';

export async function wyslijJson(url: string, dane: unknown): Promise<void> {
  await axios.post(url, dane);
}
`,
      );
      p.swap(
        'src/konto.ts',
        "import axios from 'axios';\n",
        '',
        "import { CRM_URL } from './adresy';",
        "import { CRM_URL } from './adresy';\nimport { wyslijJson } from './http';",
        'await axios.post(CRM_URL, { email: user.email });',
        'await wyslijJson(CRM_URL, { email: user.email });',
      );
    },
  },
  {
    family: 'funkcja wokół fetch bez nowych danych',
    name: 'dane kuriera składa osobna funkcja',
    edit: (p) =>
      p.swap(
        'src/dostawa.ts',
        'export async function zamowKuriera',
        'const daneKuriera = (user: User, order: Order) => ({\n  telefon: user.telefon,\n  adres: order.adres_dostawy,\n});\n\nexport async function zamowKuriera',
        '  await axios.post(KURIER_URL, {\n    telefon: user.telefon,\n    adres: order.adres_dostawy,\n  });',
        '  await axios.post(KURIER_URL, daneKuriera(user, order));',
      ),
  },
  {
    family: 'poczta bez danych osobowych',
    name: 'nodemailer: numer i kwota zamówienia do obsługi sklepu',
    edit: add(
      'src/poczta.ts',
      `import nodemailer from 'nodemailer';
${ORDER}
const transporter = nodemailer.createTransport({ host: 'smtp.sklep-probny.example', port: 587 });

export async function zglosZamowienie(order: Order): Promise<void> {
  await transporter.sendMail({
    from: 'sklep@sklep-probny.example',
    to: process.env.ADMIN_EMAIL,
    subject: \`Zamówienie \${order.id}\`,
    text: \`Kwota: \${order.kwota}, stan: \${order.status}\`,
  });
}
`,
    ),
  },
  {
    family: 'SMS bez danych osobowych',
    name: 'SDK SMSAPI: stan konta',
    edit: add(
      'src/sms.ts',
      `import { SMSAPI } from 'smsapi';
${LOGGER}
const smsapi = new SMSAPI(process.env.SMSAPI_TOKEN ?? '');

export async function sprawdzPunkty(): Promise<void> {
  const profil = await smsapi.profile.get();
  logger.info({ zdarzenie: 'smsapi', punkty: profil.points });
}
`,
    ),
  },
  {
    family: 'AI bez danych osobowych',
    name: 'OpenAI pisze opis produktu',
    edit: add(
      'src/opisy.ts',
      `import OpenAI from 'openai';

interface Produkt {
  sku: string;
  nazwa: string;
  kategoria: string;
}

const openai = new OpenAI();

export async function napiszOpis(produkt: Produkt): Promise<string> {
  const wynik = await openai.chat.completions.create({
    model: 'gpt-4o-mini',
    messages: [
      { role: 'user', content: \`Napisz opis produktu \${produkt.nazwa}, kategoria: \${produkt.kategoria}\` },
    ],
  });
  return wynik.choices[0]?.message.content ?? '';
}
`,
    ),
  },
  {
    family: 'monitoring i analityka bez danych osobowych',
    name: 'Sentry.captureException z numerem zamówienia',
    edit: add(
      'src/monitoring.ts',
      `import * as Sentry from '@sentry/node';
${ORDER}
export function zglosBlad(err: unknown, order: Order): void {
  Sentry.captureException(err, { tags: { modul: 'platnosci' }, extra: { zamowienie: order.id } });
}
`,
    ),
  },
  {
    family: 'monitoring i analityka bez danych osobowych',
    name: 'gtag purchase z kwotą',
    edit: add(
      'src/strona/zakup.ts',
      `import type { Order } from '../models/order';

declare function gtag(...args: unknown[]): void;

export function zglosZakup(order: Order): void {
  gtag('event', 'purchase', { value: order.kwota, currency: 'PLN', transaction_id: order.id });
}
`,
    ),
  },
  {
    family: 'skrót zamiast wartości',
    name: 'klucz pamięci podręcznej z numeru zamówienia',
    edit: add(
      'src/cache.ts',
      `import { createHash } from 'node:crypto';
${LOGGER}${ORDER}
export function kluczZamowienia(order: Order): string {
  const klucz = createHash('sha256').update(String(order.id)).digest('hex');
  logger.info({ zdarzenie: 'cache', klucz });
  return klucz;
}
`,
    ),
  },
  {
    family: 'WordPress',
    name: 'host i ścieżka własnej strony w error_log',
    edit: add(
      'wtyczka/sciezki.php',
      `<?php
add_action('template_redirect', function () {
    if (is_404()) {
        error_log('Brak strony: ' . $_SERVER['HTTP_HOST'] . ' ' . $_SERVER['REQUEST_METHOD']);
    }
});
`,
    ),
  },
  {
    family: 'Laravel',
    name: 'Mail::to(administrator) z numerem zamówienia',
    edit: add(
      'app/Http/Controllers/ZwrotController.php',
      `<?php

namespace App\\Http\\Controllers;

use App\\Mail\\ZgloszonoZwrot;
use Illuminate\\Support\\Facades\\Mail;

class ZwrotController extends Controller
{
    public function store(int $numer)
    {
        Mail::to('magazyn@sklep-probny.example')->send(new ZgloszonoZwrot($numer));

        return back();
    }
}
`,
    ),
  },
  {
    family: 'klient z adresem',
    name: 'GraphQLClient pyta o stany magazynowe',
    edit: add(
      'src/stany-hurtowni.ts',
      `import { GraphQLClient } from 'graphql-request';

const klient = new GraphQLClient('https://api.hurtownia.example/graphql');

export const stan = (sku: string) =>
  klient.request('query Stan($sku: String!) { stan(sku: $sku) }', { sku });
`,
    ),
  },
  {
    family: 'WooCommerce',
    name: 'liczba pozycji koszyka w error_log',
    edit: add(
      'wtyczka/koszyk-licznik.php',
      `<?php
add_action('woocommerce_before_checkout_form', function () {
    error_log('Kasa: pozycji w koszyku ' . WC()->cart->get_cart_contents_count());
});
`,
    ),
  },
];

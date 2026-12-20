/** The list of companies: every entry has a source and is found by each of its packages and addresses. */
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { analysePaths, renderPaths, resolveConfig, type PathReport } from '../src/index.js';
import { SERVICES } from '../src/flows/paths/services.js';

let root: string;
beforeEach(() => (root = mkdtempSync(join(tmpdir(), 'stonekeep-services-'))));
afterEach(() => rmSync(root, { recursive: true, force: true }));

async function run(file: string, text: string, config: object = {}): Promise<PathReport> {
  writeFileSync(join(root, file), text);
  const { ruleSet } = resolveConfig(root, {});
  return analysePaths({ root, config, map: { version: 1, fields: [] }, ruleSet });
}
const ways = (r: PathReport): string[] =>
  r.findings
    .map((f) => `${f.source.field} ${f.sink.recipient.name.replace(/#[0-9a-f]{6}$/, '#')}`)
    .sort();
const route = (head: string, body: string): string =>
  `import express from 'express';\n${head}\nconst app = express();\napp.post('/a', async (req, res) => {\n  const { email, firstName, lastName, phone } = req.body;\n  ${body}\n});\n`;

/** One address for each pattern of the list, as the documentation of the company writes it. */
const ADDRESSES: Record<string, string> = {
  'api.stripe.com': 'stripe',
  'secure.payu.com': 'payu',
  'secure.snd.payu.com': 'payu',
  'secure.przelewy24.pl': 'przelewy24',
  'sandbox.przelewy24.pl': 'przelewy24',
  'api.getresponse.com': 'getresponse',
  'connect.mailerlite.com': 'mailerlite',
  'us1.api.mailchimp.com': 'mailchimp',
  'mandrillapp.com': 'mailchimp',
  'api.smsapi.pl': 'smsapi',
  'api2.smsapi.pl': 'smsapi',
  'api.smsapi.com': 'smsapi',
  'api.twilio.com': 'twilio',
  'api.sendgrid.com': 'sendgrid',
  'api.resend.com': 'resend',
  'api.mailgun.net': 'mailgun',
  'api.eu.mailgun.net': 'mailgun',
  'api.postmarkapp.com': 'postmark',
  'www.google-analytics.com': 'google-analytics',
  'graph.facebook.com': 'meta',
  'connect.facebook.net': 'meta',
};

describe('the list', () => {
  it('has a source for every company, no name twice, and an address in this test for every pattern', () => {
    expect(new Set(SERVICES.map((s) => s.name)).size).toBe(SERVICES.length);
    for (const s of SERVICES) {
      expect(s.source, s.name).toMatch(/^https:\/\//);
      expect((s.npm ?? []).length + (s.composer ?? []).length, s.name).toBeGreaterThan(0);
      for (const h of s.hosts ?? [])
        expect(
          Object.keys(ADDRESSES).some((a) => h.test(a) && ADDRESSES[a] === s.name),
          String(h),
        ).toBe(true);
    }
  });

  it.each(SERVICES.flatMap((s) => (s.npm ?? []).map((pkg) => [pkg, s.name])))(
    '%s',
    async (pkg, name) => {
      const text = route(
        `import Klient from '${pkg}';\nconst klient = new Klient(process.env.KLUCZ);`,
        'await klient.contacts.create({ email });',
      );
      expect(ways(await run('a.ts', text))).toEqual([`email ${name}`]);
    },
  );

  it.each(SERVICES.flatMap((s) => (s.composer ?? []).map(([pkg, ns]) => [pkg, ns, s.name])))(
    '%s',
    async (_pkg, ns, name) => {
      const cls = ns.endsWith('\\') ? `${ns}Klient` : `${ns}_Klient`;
      const r = await run(
        'a.php',
        `<?php\n\\${cls}::create(['email' => $_POST['email']]);\n$k = new \\${cls}('klucz');\n$k->add($_POST['phone']);\n`,
      );
      expect(ways(r)).toEqual([`email ${name}`, `phone ${name}`]);
    },
  );

  it.each(Object.entries(ADDRESSES))('https://%s', async (host, name) => {
    const body = `await fetch('https://${host}/v1/x', { method: 'POST', body: JSON.stringify({ email }) });`;
    expect(ways(await run('a.ts', route('', body)))).toEqual([`email ${name}`]);
  });
});

describe('two ordinary shops', () => {
  it('Stripe, a mail, an SMS and a CRM in TypeScript', async () => {
    const r = await run(
      'a.ts',
      route(
        "import Stripe from 'stripe';\nimport nodemailer from 'nodemailer';\nconst stripe = new Stripe(process.env.STRIPE_KEY!);",
        `await stripe.customers.create({ email, name: \`\${firstName} \${lastName}\`, phone });
  await nodemailer.createTransport({}).sendMail({ to: email, subject: 'Dzień dobry', text: 'x' });
  await fetch('https://api.smsapi.pl/sms.do', { method: 'POST', body: new URLSearchParams({ to: phone }) });
  await fetch('https://api.crm-przyklad.pl/contacts', { method: 'POST', body: JSON.stringify({ email }) });`,
      ),
    );
    expect(ways(r)).toEqual([
      'email adres wpisany w kodzie #',
      'email poczta e-mail',
      'email stripe',
      'firstName stripe',
      'lastName stripe',
      'phone smsapi',
      'phone stripe',
    ]);
    expect(renderPaths(r)).not.toContain('adres odbiorcy powstaje w trakcie działania');
  });

  it('Laravel: the request, Stripe, a CRM and PHPMailer', async () => {
    const r = await run(
      'a.php',
      `<?php
namespace App\\Http\\Controllers;
use Illuminate\\Http\\Request;
use Illuminate\\Support\\Facades\\Http;
use PHPMailer\\PHPMailer\\PHPMailer;
use Stripe\\Customer;
class K {
  public function a(Request $request) {
    $email = $request->input('email');
    Customer::create(['email' => $email]);
    Http::post('https://api.crm-przyklad.pl/contacts', ['email' => $email]);
    $mail = new PHPMailer(true);
    $mail->addAddress($email);
    $mail->Body = 'Telefon: ' . $request->input('phone');
    $mail->send();
  }
}
`,
    );
    expect(ways(r)).toEqual([
      'email adres wpisany w kodzie #',
      'email poczta e-mail',
      'email stripe',
      'phone poczta e-mail',
    ]);
  });
});

describe('a package that is on no list', () => {
  it('is named as an unknown recipient, as a question', async () => {
    const r = await run(
      'a.ts',
      route("import { klient } from 'crm-nieznany';", 'await klient.kontakt({ email });'),
    );
    expect(ways(r)).toEqual(['email pakiet crm-nieznany']);
    expect(r.findings[0]?.certainty).toBe('needs_review');
    expect(renderPaths(r)).toContain('nieznany odbiorca: `pakiet crm-nieznany`');
  });

  it('is who the config says it is, and so is an address from the code', async () => {
    const text = route(
      "import { klient } from 'crm-nieznany';",
      "await klient.kontakt({ email });\n  await fetch('https://api.crm-przyklad.pl/x', { method: 'POST', body: phone });",
    );
    const { flows } = resolveConfig(root, {
      flows: {
        targets: {
          'crm-nieznany': { name: 'nasz crm', kind: 'own_service' },
          'api.crm-przyklad.pl': { name: 'crm', kind: 'external_service' },
        },
      },
    });
    const r = await run('a.ts', text, flows);
    expect(ways(r)).toEqual(['email nasz crm', 'phone crm']);
    expect(r.findings.map((f) => f.sink.recipient.basis)).toEqual([
      'configuration',
      'configuration',
    ]);
    for (const key of ['https://api.crm.pl/x?token=1', 'api.crm.pl/x', 'a b', 'crm?x=1'])
      expect(() =>
        resolveConfig(root, { flows: { targets: { [key]: { name: 'x', kind: 'own_service' } } } }),
      ).toThrow(/key no\. 1/);
  });

  it('the same in PHP', async () => {
    const r = await run(
      'a.php',
      "<?php\nuse Acme\\Crm\\Klient;\n$k = new Klient();\n$k->dodaj($_POST['email']);\n",
    );
    expect(ways(r)).toEqual(['email pakiet Acme']);
  });

  it.each([
    ['a helper', "import validator from 'validator';", 'validator.normalizeEmail(email);'],
    [
      'the own database',
      "import { createClient } from 'redis';\nconst db = createClient();",
      'await db.set(email, 1);',
    ],
    [
      'what only gives something back',
      "import { sprawdz } from 'cokolwiek';",
      'const ok = sprawdz(email);\n  res.json({ ok });',
    ],
    [
      'no personal data',
      "import { klient } from 'crm-nieznany';",
      "await klient.dodaj({ typ: 'start' });",
    ],
    [
      'a message of the company that is checked',
      "import Stripe from 'stripe';\nconst stripe = new Stripe('x');",
      'stripe.webhooks.constructEvent(req.body, 1, 2);',
    ],
    ['the own computer', '', "await fetch('http://localhost:3000/x', { method: 'GET' });"],
  ])('%s is no recipient', async (_name, head, body) => {
    expect(ways(await run('a.ts', route(head, body)))).toEqual([]);
  });
});

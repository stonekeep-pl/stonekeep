/**
 * What the analysis has to get right about shops on WooCommerce and PrestaShop, and what it must admit
 * it cannot see. The code under test is written here and only read as text, never run.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { analysePaths, comparePaths, resolveConfig, type PathReport } from '../src/index.js';

let root: string;
beforeEach(() => (root = mkdtempSync(join(tmpdir(), 'stonekeep-paths-'))));
afterEach(() => rmSync(root, { recursive: true, force: true }));

function analyse(files: Record<string, string>, folder = 'app'): Promise<PathReport> {
  const dir = join(root, folder);
  rmSync(dir, { recursive: true, force: true });
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, name)), { recursive: true });
    writeFileSync(join(dir, name), text);
  }
  const { ruleSet } = resolveConfig(dir, {});
  const config = {
    organization: 'agencja',
    project: 'sklep',
    targets: { KURIER_URL: { name: 'kurier', kind: 'external_service' as const } },
  };
  return analysePaths({ root: dir, config, map: { version: 1, fields: [] }, ruleSet });
}

const lines = (r: PathReport): string[] =>
  r.findings
    .map((f) => {
      const how = f.transformations.map((t) => t.kind).join('+');
      return `${f.sink.location.line} ${f.source.field} -> ${f.sink.recipient.name}${how && ` [${how}]`}`;
    })
    .sort((a, b) => parseInt(a) - parseInt(b));
const gaps = (r: PathReport): Record<string, number> =>
  Object.fromEntries(r.coverage.gaps.map((g) => [g.code, g.count]));

describe('WooCommerce', () => {
  it('follows an order from the hook to the log, the courier and the AI service', async () => {
    const r = await analyse({
      'wtyczka.php': `<?php
add_action('woocommerce_payment_complete', 'agencja_oplacone');
function agencja_oplacone($order_id) {
    $order = wc_get_order($order_id);
    wc_get_logger()->info('Zamówienie ' . $order->get_order_number());
    wc_get_logger()->info('Telefon ' . $order->get_billing_phone());
    wp_remote_post(KURIER_URL, ['body' => wp_json_encode(agencja_paczka($order))]);
    $client = OpenAI::client(getenv('OPENAI_API_KEY'));
    $client->chat()->create(['model' => 'm', 'messages' => [
        ['role' => 'user', 'content' => 'Napisz do ' . $order->get_billing_first_name()]]]);
    error_log('konto ' . hash('sha256', $order->get_billing_email()));
}
function agencja_paczka(WC_Order $order) {
    return ['nr' => $order->get_order_number(), 'miasto' => $order->get_shipping_city()];
}
`,
    });
    expect(lines(r)).toEqual(
      [
        '6 phone -> wc_logger',
        '7 city -> kurier',
        '9 first_name -> openai',
        '11 email -> error_log [hash]',
      ].map((x) => expect.stringMatching(pattern(x)) as string),
    );
    expect(r.coverage.unread).toEqual([]);
  });
});

/** `6 phone -> x` also fits `6 billing_phone -> x`; the recipient of a log is its API. */
const pattern = (x: string): RegExp => {
  const [line, field, , to, how] = x.split(' ');
  const recipient = to === 'wc_logger' ? '.*' : to;
  return new RegExp(
    `^${line} \\S*${field} -> ${recipient}${how ? ` \\${how.slice(0, -1)}\\]` : ''}$`,
  );
};

describe('PrestaShop', () => {
  it('follows hook parameters and the address loaded by id', async () => {
    const r = await analyse({
      'modules/agencja/agencja.php': `<?php
class Agencja extends Module {
    public function hookActionValidateOrder($params) {
        $order = $params['order'];
        $address = new Address((int) $order->id_address_delivery);
        PrestaShopLogger::addLog('Zamówienie ' . $order->reference);
        PrestaShopLogger::addLog('Telefon ' . $address->phone_mobile);
        $ch = curl_init(KURIER_URL);
        curl_setopt($ch, CURLOPT_POSTFIELDS, http_build_query(['mail' => $params['customer']->email]));
        curl_exec($ch);
    }
}
`,
    });
    expect(r.findings.map((f) => [f.source.field, f.sink.kind, f.sink.recipient.name])).toEqual(
      expect.arrayContaining([
        ['phone_mobile', 'log', expect.any(String)],
        ['email', 'http', 'kurier'],
      ]),
    );
    expect(r.findings).toHaveLength(2);
  });
});

describe('the end of the provable chain', () => {
  it('counts what it could not follow instead of leaving it out', async () => {
    const r = await analyse({
      'a.js': `export function f(user, key) { console.log(user[key]); eval('1'); }\n`,
      'b.php': `<?php\nfunction g($o, $name) { error_log($o->$name); call_user_func($name, $o); }\n`,
      'c.py': 'print(1)\n',
      'd.rb': 'puts 1\n',
      'zle.ts': 'export const = ;\n',
    });
    expect(gaps(r)).toMatchObject({ eval: 1 });
    expect(gaps(r).dynamic_property).toBeGreaterThanOrEqual(2);
    expect(gaps(r).dynamic_call).toBeGreaterThanOrEqual(1);
    expect(r.coverage.unread).toEqual([{ file: 'zle.ts', reason: 'syntax' }]);
    // Python is read since the front end of py-front.ts; a language without one is still counted
    expect(r.coverage.files.py).toBe(1);
    expect(r.coverage.unsupported).toEqual([{ extension: '.rb', files: 1 }]);
  });

  it('tells masking, hashing and deletion apart', async () => {
    const r = await analyse({
      'a.ts': `import { createHash } from 'node:crypto';
export interface Klient { telefon: string; email: string; pesel: string }
export function zapisz(k: Klient): void {
  console.log(k.telefon.slice(-3));
  console.log(createHash('sha256').update(k.email).digest('hex'));
  const { pesel, ...reszta } = k;
  console.log(Object.keys(reszta).length, typeof pesel);
  console.log(k.pesel);
}
`,
    });
    expect(lines(r)).toEqual([
      '4 telefon -> console [mask]',
      '5 email -> console [hash]',
      '8 pesel -> console',
    ]);
  });
});

describe('patterns that were once wrong', () => {
  it('a mask built from pieces of one value is a mask, in both languages', async () => {
    const r = await analyse({
      'a.ts': `export interface Klient { email: string }
const ukryj = (email: string): string => {
  const [user, host] = email.split('@');
  return user[0] + '***@' + host;
};
export const f = (k: Klient): void => console.log(ukryj(k.email), '*** koniec ***');
export const g = (k: Klient): void => console.log('*** nowy klient ' + k.email);
`,
      'b.php': `<?php
$p = explode('@', $_POST['email']);
error_log(substr($p[0], 0, 1) . '***@' . $p[1]);
error_log(preg_replace('/\\d+$/', '0', $_SERVER['REMOTE_ADDR']));
`,
    });
    const at = (file: string) =>
      r.findings
        .filter((f) => f.sink.location.file === file)
        .map((f) => [f.sink.location.line, ...new Set(f.transformations.map((t) => t.kind))])
        .sort((x, y) => Number(x[0]) - Number(y[0]));
    expect(at('a.ts')).toEqual([[6, 'mask'], [7]]);
    expect(at('b.php')[0]).toEqual([3, 'mask']);
  });

  it('two objects of one data class are kept apart', async () => {
    const r = await analyse({
      'a.ts': `class Wysylka { telefon?: string; waga?: number }
export interface Klient { telefon: string }
export function f(k: Klient): void {
  const a = new Wysylka();
  a.telefon = k.telefon;
  const b = new Wysylka();
  b.waga = 2;
  console.log(b);
  console.log(a);
}
`,
    });
    expect(r.findings.map((f) => f.sink.location.line)).toEqual([9]);
  });

  it('follows exports.name = function of a CommonJS file', async () => {
    const r = await analyse({
      'opis.js': `exports.opis = function opis(z) { return z.nr + ' ' + z.telefon; };\n`,
      'a.js': `const { opis } = require('./opis');
require('express')().post('/', (req, res) => { console.log(opis(req.body)); res.end(); });
`,
    });
    expect(r.findings.map((f) => [f.source.field, f.certainty === 'needs_review'])).toEqual([
      ['telefon', false],
    ]);
  });

  it('a field chosen at run time is a question and a gap, not a certain path', async () => {
    const r = await analyse({
      'a.ts': `export interface Klient { telefon: string; email: string }
export function f(k: Klient, pole: string, probka: (k: Klient) => string): void {
  const dane = { nr: 1, telefon: k.telefon };
  console.log(dane[pole]);
  console.log(new Function('x', 'return x')(k));
}
`,
    });
    expect(r.findings.filter((f) => f.certainty !== 'needs_review')).toEqual([]);
    expect(r.coverage.gaps.map((g) => g.code)).toContain('dynamic_property');
  });

  it('resolves @/ without a tsconfig and a client handed over under the name of its SDK', async () => {
    const r = await analyse({
      'lib/skrot.ts': `import { createHash } from 'node:crypto';
export const skrot = (v: string): string => createHash('sha256').update(v).digest('hex');
`,
      'app/a.js': `import { skrot } from '@/lib/skrot';
export function f(klient, posthog) {
  posthog.capture({ distinctId: skrot(klient.email), event: 'x' });
}
`,
    });
    expect(lines(r)).toEqual(['3 email -> posthog [hash]']);
  });

  it('a field inside a nested part of a request is named by itself, not by the part', async () => {
    const r = await analyse({
      'a.js': `const app = require('express')();
app.post('/', (req, res) => {
  const { owner: { pesel, rola } } = req.body;
  console.log(rola);
  console.log(pesel);
  res.end();
});
`,
    });
    expect(lines(r)).toEqual(['5 pesel -> console']);
  });

  it('a list of order ids holds no personal data', async () => {
    const r = await analyse({
      'a.php': `<?php
foreach (wc_get_orders(['limit' => 5, 'return' => 'ids']) as $id) { error_log($id); }
`,
    });
    expect(r.findings).toEqual([]);
  });

  it('a request written down without its framework is still a question', async () => {
    const r = await analyse({
      'a.ts': `export const f = (req: { body: unknown }): void => console.log(req.body);\n`,
    });
    expect(r.findings.map((f) => f.certainty)).toEqual(['needs_review']);
  });
});

describe('comparison of versions', () => {
  const code = (body: string): string =>
    `export interface Klient { telefon: string; email: string }\nexport function zapisz(k: Klient): void {\n${body}\n}\n`;

  it('moved and renamed code is unchanged, a removed mask is a change', async () => {
    const base = await analyse(
      { 'stary.ts': code('  console.log(k.telefon.slice(-3));\n  console.log(k.email);') },
      'a',
    );
    const moved = await analyse(
      {
        'src/nowy.ts': `// przeniesione\n\n${code('  const t = k.telefon;\n  console.log(t);\n  console.log(k.email);').replace('zapisz', 'zapiszKlienta')}`,
      },
      'b',
    );
    const email = moved.findings.find((f) => f.source.field === 'email');
    const phone = moved.findings.find((f) => f.source.field === 'telefon');
    const c = comparePaths(base, moved, 'a');
    expect(c.new).toEqual([]);
    expect(c.removed).toEqual([]);
    expect(c.unchanged).toEqual([email?.id]);
    expect(c.changed).toEqual([{ id: phone?.id, before: [['mask']], after: [[]] }]);
  });
});

describe('privacy of the result', () => {
  it('holds the name of a server and no value, secret, login, path, query or source text', async () => {
    const r = await analyse({
      'a.ts': `const TOKEN = 'sk-CANARY-1';
const URL = 'https://jan.canary:CANARY-2@serwer.example.test/canary/x?k=CANARY-3&e=jan@canary.test';
export interface Klient { telefon: string }
export async function f(k: Klient) {
  await fetch(URL, { method: 'POST', headers: { authorization: TOKEN }, body: \`CANARY-4 \${k.telefon}\` });
  await fetch('https://drugi.example.test/canary/?x=CANARY-7&t=' + k.telefon);
  document.title = \`<img src="https://jan.canary:CANARY-8@trzeci.example.test/canary?t=\${k.telefon}">\`;
}
`,
      'b.php': `<?php\n$haslo = 'CANARY-5';\nerror_log('CANARY-6 ' . $_POST['telefon'] . $haslo);\n`,
    });
    expect(r.findings.length).toBeGreaterThanOrEqual(2);
    expect(JSON.stringify(r)).not.toMatch(/canary/i);
    expect([...new Set(r.findings.map((f) => f.sink.recipient.name))]).toEqual(
      expect.arrayContaining(['drugi.example.test', 'trzeci.example.test']),
    );
  });
});

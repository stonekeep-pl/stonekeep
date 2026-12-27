/**
 * What the report said and should not have: the domain of an address, a number under stars, code that never
 * runs, a function that nothing calls, a service of the company itself. And what it must keep saying beside
 * each of them.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { analysePaths, renderPaths, renderPathsForClient, resolveConfig } from '../src/index.js';

let root: string;
beforeEach(() => (root = mkdtempSync(join(tmpdir(), 'stonekeep-false-'))));
afterEach(() => rmSync(root, { recursive: true, force: true }));

async function read(files: Record<string, string>) {
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, name)), { recursive: true });
    writeFileSync(join(root, name), text);
  }
  const { ruleSet } = resolveConfig(root, {});
  const r = await analysePaths({ root, config: {}, map: { version: 1, fields: [] }, ruleSet });
  expect(r.coverage.unread).toEqual([]);
  const way = (f: (typeof r.findings)[number]): string =>
    `${f.sink.location.line}: ${f.source.field} -> ${f.sink.recipient.name}${f.transformations.map((t) => ` [${t.kind}]`).join('')}`;
  const lines = (list: typeof r.findings): string[] =>
    list
      .flatMap((f) =>
        [f.sink.location, ...f.alsoAt].map((at) =>
          way({ ...f, sink: { ...f.sink, location: at } }),
        ),
      )
      .sort((a, b) => parseInt(a, 10) - parseInt(b, 10) || a.localeCompare(b));
  return { report: r, ways: lines(r.findings), apart: lines(r.uncalled ?? []) };
}

const TS = (body: string): string =>
  `interface Klient { email: string; telefon: string; pesel: string; imie: string }\nexport function f(k: Klient) {\n${body}\n}\n`;
const PHP = (body: string): string =>
  `<?php\nfunction f() {\n  $e = $_POST['email'];\n  $t = $_POST['telefon'];\n${body}\n}\n`;

describe('the domain of an address', () => {
  it('is no person in TypeScript, and the part before the @ still is', async () => {
    const { ways } = await read({
      'a.ts': TS(`  console.log(k.email.split('@')[1]);
  const [, domena] = k.email.split('@');
  console.log(domena);
  console.log(k.email.split('@').pop());
  console.log(k.email.slice(k.email.indexOf('@') + 1));
  console.log(k.email.replace(/^.*@/, ''));
  console.log(k.email.split('@')[0]);
  const [kto] = k.email.split('@');
  console.log(kto);
  console.log(k.email.slice(0, k.email.indexOf('@')));
  console.log(k.email.split(',')[1]);`),
    });
    expect(ways).toEqual([
      '9: email -> console',
      '11: email -> console',
      '12: email -> console [mask]',
      '13: email -> console',
    ]);
  });

  it('is not guessed once the pieces are put in another order or cut before the @', async () => {
    const { ways } = await read({
      'a.ts': TS(`  console.log(k.email.split('@').reverse()[1]);
  const czesci = k.email.split('@');
  czesci.reverse();
  console.log(czesci[1]);
  console.log(k.email.slice(k.email.indexOf('@') - 3));`),
      'a.php': PHP(`  error_log(array_reverse(explode('@', $e))[1]);
  $czesci = explode('@', $e);
  rsort($czesci);
  error_log($czesci[1]);
  error_log(substr($e, strpos($e, '@') - 3));`),
    });
    expect(ways.map((w) => w.replace(' [mask]', ''))).toEqual([
      '3: email -> console',
      '5: email -> error_log',
      '6: email -> console',
      '7: email -> console',
      '8: email -> error_log',
      '9: email -> error_log',
    ]);
  });

  it('is no person in PHP, and the part before the @ still is', async () => {
    const { ways } = await read({
      'a.php': PHP(`  error_log(substr(strrchr($e, '@'), 1));
  error_log(explode('@', $e)[1]);
  $czesci = explode('@', $e);
  error_log(end($czesci));
  error_log(substr($e, strpos($e, '@') + 1));
  error_log(explode('@', $e)[0]);
  error_log(strstr($e, '@', true));`),
    });
    expect(ways).toEqual(['10: email -> error_log', '11: email -> error_log']);
  });
});

describe('a value under stars', () => {
  it('is no path when every digit of a number is covered', async () => {
    const { ways } = await read({
      'a.ts': TS(`  console.log(k.telefon.replace(/\\d/g, '*'));
  console.log(k.pesel.replace(/[0-9]/g, 'X'));
  console.log(k.imie.replace(/./g, '*'));`),
      'a.php': PHP(
        `  error_log(preg_replace('/\\d/', '*', $t));\n  error_log(str_repeat('*', strlen($t)));`,
      ),
    });
    expect(ways).toEqual([]);
  });

  it('is a masked value when a part stays, and the whole value when most of it stays', async () => {
    const { ways } = await read({
      'a.ts': TS(`  console.log(k.telefon.replace(/\\d(?=\\d{3})/g, '*'));
  console.log('***' + k.telefon.slice(-3));
  console.log(k.telefon.replace(/\\d/, '*'));
  console.log(k.telefon.slice(1));
  console.log(k.email.replace(/\\d/g, '*'));`),
    });
    expect(ways).toEqual([
      '3: telefon -> console [mask]',
      '4: telefon -> console [mask]',
      '5: telefon -> console',
      '6: telefon -> console',
      '7: email -> console',
    ]);
  });
});

describe('code that never runs', () => {
  it('is skipped under a constant of the same file or an imported one', async () => {
    const { ways } = await read({
      'flagi.ts':
        'export const DIAGNOSTYKA = false;\nexport const TRYB = { szczegoly: false } as const;\n',
      'a.ts': `import { DIAGNOSTYKA, TRYB } from './flagi';
const WLACZONE = false;
interface Klient { email: string }
export function f(k: Klient) {
  if (WLACZONE) console.log(k.email);
  if (DIAGNOSTYKA) console.log(k.email);
  if (TRYB.szczegoly) console.log(k.email);
  if (!WLACZONE) console.log('nic'); else console.log(k.email);
  WLACZONE && console.log(k.email);
  return;
  console.log(k.email);
}
`,
      'a.php': `<?php\nconst WLACZONE = false;\ndefine('SZCZEGOLY', false);\nfunction f() {\n  if (WLACZONE) { error_log($_POST['email']); }\n  if (SZCZEGOLY) { error_log($_POST['email']); }\n}\n`,
    });
    expect(ways).toEqual([]);
  });

  it('is read where the value can change: a variable of the server, a setting, `let`', async () => {
    const { ways } = await read({
      'a.ts': `const Z_SERWERA = process.env.DIAGNOSTYKA === '1';
let zmienne = false;
const ustawienia = { szczegoly: false };
const PRAWDA = true;
interface Klient { email: string }
export function wlacz() { zmienne = true; ustawienia.szczegoly = true; }
export function f(k: Klient) {
  if (Z_SERWERA) console.log(k.email);
  if (zmienne) console.log(k.email);
  if (ustawienia.szczegoly) console.log(k.email);
  if (PRAWDA) console.log(k.email);
}
`,
      'a.php': `<?php\nfunction f() {\n  if (WP_DEBUG) { error_log($_POST['email']); }\n  if (getenv('DIAGNOSTYKA')) { error_log($_POST['email']); }\n}\n`,
    });
    expect(ways).toEqual([
      '3: email -> error_log',
      '4: email -> error_log',
      '8: email -> console',
      '9: email -> console',
      '10: email -> console',
      '11: email -> console',
    ]);
  });
});

describe('a function that nothing calls', () => {
  it('is listed apart, with its reason, and never dropped', async () => {
    const { ways, apart, report } = await read({
      'a.ts': `interface Klient { email: string }
function stare(k: Klient) {
  console.log(k.email);
}
function uzywane(k: Klient) {
  console.log(k.email);
}
export class Usluga {
  private nieuzywana(k: Klient) {
    console.log(k.email);
  }
  private uzywana(k: Klient) {
    console.log(k.email);
  }
  wyslij(k: Klient) {
    this.uzywana(k);
    uzywane(k);
  }
}
`,
      'a.php': `<?php
class Usluga {
  private function nieuzywana() {
    error_log($_POST['email']);
  }
  private function uzywana() {
    error_log($_POST['email']);
  }
  private function zaczep() {
    error_log($_POST['email']);
  }
  public function start() {
    $this->uzywana();
    add_action('init', [$this, 'zaczep']);
  }
}
`,
    });
    expect(apart).toEqual(['3: email -> console', '4: email -> error_log', '10: email -> console']);
    expect(ways).toEqual([
      '6: email -> console',
      '7: email -> error_log',
      '10: email -> error_log',
      '13: email -> console',
    ]);
    expect(report.uncalled?.every((f) => f.uncalled === true && !f.fixable)).toBe(true);
    const text = renderPaths(report);
    expect(text).toContain('Znalezione: 2 możliwe ścieżki.');
    expect(text).toContain(
      'Osobno, poza tą liczbą: 2 możliwe ścieżki w funkcjach, których nic w projekcie nie wywołuje.',
    );
    expect(text).toContain('## W funkcjach, których nic w projekcie nie wywołuje: 2');
    expect(text).toContain('  - Nic w projekcie nie wywołuje tej funkcji');
  });

  it('says so to the client of the agency as well', async () => {
    const { report } = await read({
      'a.ts': `import axios from 'axios';\ninterface Klient { email: string }\nfunction stare(k: Klient) {\n  return axios.post('https://api.crm-przyklad.pl/kontakty', { email: k.email });\n}\nexport const x = 1;\n`,
    });
    expect(report.findings).toEqual([]);
    expect(renderPathsForClient(report)).toContain('| kod, którego program dziś nie używa |');
  });

  it.each([
    ['a name in a text', "export const tablica = { a: 'stare' };"],
    ['an export at the end', 'export { stare };'],
    ['a callback', 'export const lista = [1].map(() => stare);'],
    ['a default export', 'export default stare;'],
  ])('is in use by %s', async (_name, line) => {
    const { ways, apart } = await read({
      'a.ts': `interface Klient { email: string }\nfunction stare(k: Klient) {\n  console.log(k.email);\n}\n${line}\n`,
    });
    expect(apart).toEqual([]);
    expect(ways).toEqual(['3: email -> console']);
  });

  it('keeps a function of a plain script, a lifecycle method and a decorated one in use', async () => {
    const { ways, apart } = await read({
      'skrypt.js': `function poKliknieciu(form) {\n  console.log(form.email.value, document.querySelector('#email').value);\n}\n`,
      'a.ts': `interface Klient { email: string }
declare const OnEvent: (n: string) => MethodDecorator;
export class Widok {
  klient!: Klient;
  private ngOnInit() {
    console.log(this.klient.email);
  }
  @OnEvent('klient.nowy')
  private poZdarzeniu(k: Klient) {
    console.log(k.email);
  }
}
`,
    });
    expect(apart).toEqual([]);
    expect(ways.filter((w) => w.includes('email'))).toContain('10: email -> console');
  });

  it('keeps every private method of PHP in use when a name is computed at run time', async () => {
    const { ways, apart } = await read({
      'a.php': `<?php
class Usluga {
  private function eksport() {
    error_log($_POST['email']);
  }
  public function __call($nazwa, $argumenty) {
    return $this->$nazwa(...$argumenty);
  }
}
`,
    });
    expect(apart).toEqual([]);
    expect(ways).toEqual(['4: email -> error_log']);
  });

  it('leaves a helper that a function in use calls as well among the followed ways, once', async () => {
    const { ways, apart } = await read({
      'a.ts': `interface Klient { email: string }
function wspolna(k: Klient) {
  console.log(k.email);
}
function stara(k: Klient) {
  wspolna(k);
}
export function nowa(k: Klient) {
  wspolna(k);
}
`,
      'a.php': `<?php
class U {
  private function pomoc($e) { error_log($e); }
  private function martwa() { $this->pomoc($_POST['email']); }
  public function zywa() { $this->pomoc($_POST['telefon']); }
}
`,
    });
    expect(ways).toEqual(['3: email -> console', '3: telefon -> error_log']);
    expect(apart).toEqual(['3: email -> error_log']);
  });

  it('is apart when only itself or another unused function names it', async () => {
    const { ways, apart } = await read({
      'a.ts': `interface Klient { email: string }
function pierwsza(k: Klient, n: number): void {
  console.log(k.email);
  if (n > 0) pierwsza(k, n - 1);
  druga(k);
}
function druga(k: Klient): void {
  console.error(k.email);
}
export const x = 1;
`,
    });
    expect(ways).toEqual([]);
    expect(apart).toEqual(['3: email -> console', '8: email -> console']);
  });
});

describe('a service of the company itself', () => {
  it('at an address inside is an own system and no other company', async () => {
    const { report } = await read({
      'a.ts':
        TS(`  void fetch('http://127.0.0.1:9200/klienci', { method: 'POST', body: JSON.stringify({ email: k.email }) });
  void fetch('http://localhost:3001/licz', { method: 'POST', body: k.telefon });
  void fetch('https://api.crm-przyklad.pl/kontakty', { method: 'POST', body: k.imie });`),
    });
    expect(
      report.findings.map(
        (f) => `${f.source.field} ${f.sink.recipient.name} ${f.sink.recipient.kind}`,
      ),
    ).toEqual([
      'email 127.0.0.1 own_service',
      'telefon localhost own_service',
      'imie api.crm-przyklad.pl external_service',
    ]);
    expect(renderPaths(report)).toContain('własny system pod adresem wewnętrznym `127.0.0.1`');
  });
});

describe('a package of PHP that is called by its class', () => {
  it('is a recipient: analytics, mail, errors', async () => {
    const { report } = await read({
      'a.php': `<?php
use Psr\\Log\\LoggerInterface;
class K {
  public function __construct(private LoggerInterface $logger) {}
  public function a() {
    $e = $_POST['email'];
    Segment::track(['userId' => 1, 'properties' => ['email' => $e]]);
    Mixpanel::getInstance('token')->track('zakup', ['email' => $e]);
    \\Sentry\\captureMessage('klient ' . $e);
    PostHog::capture(['distinctId' => $e]);
    \\Bugsnag::notifyError('blad', $e);
    $this->logger->info('klient ' . $e);
  }
}
`,
    });
    expect(
      report.findings.map(
        (f) => `${f.sink.location.line} ${f.sink.recipient.name} ${f.sink.recipient.kind}`,
      ),
    ).toEqual([
      '7 segment analytics',
      '8 mixpanel analytics',
      '9 sentry external_service',
      '10 posthog analytics',
      '11 bugsnag external_service',
      '12 PSR-3 application_log',
    ]);
  });
});

describe('what the code settles in other ways', () => {
  it('a comparison of two constants, also of members of an enum', async () => {
    const { ways } = await read({
      'tryb.ts': `export enum Tryb { Cichy = 'cichy', Pelny = 'pelny' }
export const TRYB: Tryb = Tryb.Cichy;
export const POZIOM = 2;
`,
      'a.ts': `import { POZIOM, TRYB, Tryb } from './tryb';
interface Klient { email: string }
export function f(k: Klient, tryb: Tryb) {
  if (TRYB === Tryb.Pelny) console.log(k.email);
  if (TRYB !== Tryb.Cichy) console.log(k.email);
  if (POZIOM === 3) console.log(k.email);
  if (TRYB === Tryb.Cichy) console.log(k.email);
  if (tryb === Tryb.Pelny) console.log(k.email);
  if (POZIOM == 2) console.log(k.email);
}
`,
    });
    expect(ways).toEqual(['7: email -> console', '8: email -> console', '9: email -> console']);
  });

  it('a constant copied out of a plain `module.exports`, while nothing writes a member of that name', async () => {
    const { ways } = await read({
      'ustawienia.js': 'module.exports = { DIAGNOSTYKA: false, SLEDZENIE: false, ZAPIS: false };\n',
      'zmiana.js': "const u = require('./ustawienia');\nu.SLEDZENIE = true;\n",
      'a.js': `const { DIAGNOSTYKA, SLEDZENIE } = require('./ustawienia');
const ustawienia = require('./ustawienia');
function f(req) {
  const email = req.body.email;
  if (DIAGNOSTYKA) console.log(email);
  if (SLEDZENIE) console.log(email);
  if (ustawienia.ZAPIS) console.log(email);
}
module.exports = { f };
`,
    });
    // a member that some line writes, and a member read from the object itself, may be anything
    expect(ways).toEqual(['6: email -> console', '7: email -> console']);
  });

  it('a constant of PHP belongs to its namespace, and a constant inside `&&` settles it', async () => {
    const { ways } = await read({
      'stale.php': "<?php\nconst DEBUG = false;\ndefine('SLEDZENIE', false);\n",
      'magazyn.php': `<?php
namespace Sklep\\Magazyn;
const DEBUG = true;
function f() {
  $e = $_POST['email'];
  if (DEBUG) { error_log($e); }
  if (\\DEBUG) { error_log($e); }
  if (\\SLEDZENIE && $e !== '') { error_log($e); }
  if (\\SLEDZENIE || $e !== '') { error_log($e); }
  if (!\\DEBUG && $e !== '') { error_log($e); }
}
`,
      'raport.php': PHP('  if (DEBUG) { error_log($e); }\n  if (!DEBUG) { error_log($t); }'),
    });
    expect(ways).toEqual([
      '6: email -> error_log',
      '6: telefon -> error_log',
      '9: email -> error_log',
      '10: email -> error_log',
    ]);
  });

  it('a loop that never runs and what stands behind `continue` and `break`', async () => {
    const { ways } = await read({
      'a.ts': `interface Klient { email: string; telefon: string }
export function f(lista: Klient[], n: number) {
  for (const k of lista) {
    if (!k.email) continue;
    console.log(k.email);
    continue;
    console.log(k.telefon);
  }
  while (false) console.log(lista[0].email);
  do { console.warn(lista[0].email); } while (false);
  switch (n) {
    case 0:
      console.info(lista[0].email);
      break;
      console.info(lista[0].telefon);
    default:
      console.error(lista[0].email);
  }
  console.debug(lista[0].telefon);
}
`,
      'a.php': PHP(`  foreach ([1, 2] as $x) {
    if ($x) { continue; }
    error_log($e);
    break;
    error_log($t);
  }
  while (false) { error_log($t); }
  switch ($x) { case 0: error_log($e); break; default: error_log($e); }
  error_log($t);`),
    });
    expect(ways).toEqual([
      '5: email -> console',
      '7: email -> error_log',
      '10: email -> console',
      // both cases of the `switch` of PHP stand in one line
      '12: email -> error_log',
      '12: email -> error_log',
      '13: email -> console',
      '13: telefon -> error_log',
      '17: email -> console',
      '19: telefon -> console',
    ]);
  });
});

describe('a cover that covers nothing, and a piece that is still the person', () => {
  it('every character that is no digit, and a pattern that is a written text', async () => {
    const { ways } = await read({
      'a.ts': TS(`  console.log(k.telefon.replace(/\\D/g, '*'));
  console.log(k.telefon.replace('\\\\d', '*'));
  console.log(k.email.replace(/\\D/g, '*'));
  console.log(k.telefon.replace(/\\d/g, '*'));`),
      'a.php': PHP(`  error_log(preg_replace('/\\D/', '*', $t));
  error_log(str_replace('\\d', '*', $t));
  error_log(substr_replace($t, str_repeat('*', strlen($t) - 4), 0, -4));`),
    });
    expect(ways).toEqual([
      '3: telefon -> console',
      '4: telefon -> console',
      '5: email -> console [mask]',
      '5: telefon -> error_log',
      '6: telefon -> error_log',
      '7: telefon -> error_log [mask]',
    ]);
  });

  it('`strtok` and what `preg_match` found', async () => {
    const { ways } = await read({
      'a.php': PHP(`  error_log(strtok($e, '@'));
  if (preg_match('/^(.+)@(.+)$/', $e, $m)) { error_log($m[1]); }
  if (preg_match('/@(.+)$/', $e, $d)) { error_log($d[1]); }
  preg_match_all('/\\d+/', $t, $n);
  error_log($n[0][0]);`),
    });
    expect(ways).toEqual([
      '5: email -> error_log',
      '6: email -> error_log',
      '9: telefon -> error_log',
    ]);
  });
});

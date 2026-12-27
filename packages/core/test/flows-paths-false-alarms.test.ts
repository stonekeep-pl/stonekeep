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

/**
 * A value that no code gives goes to a log or a recipient in a changed file. Whatever shape it is sent in,
 * the result is a block, a question or a place that is named. It is never nothing.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { analysePaths, resolveConfig, scan, type PathReport } from '@stonekeep/core';

let root: string;
beforeAll(() => {
  root = mkdtempSync(join(tmpdir(), 'stonekeep-shapes-'));
  writeFileSync(join(root, '1.sql'), 'CREATE TABLE users (id int, email text, telefon text);\n');
});
afterAll(() => rmSync(root, { recursive: true, force: true }));

/** The same options as `pr` gives for the files of a change. */
async function analyse(file: string, text: string): Promise<PathReport> {
  mkdirSync(dirname(join(root, file)), { recursive: true });
  writeFileSync(join(root, file), text);
  try {
    const config = resolveConfig(root, {});
    return await analysePaths({
      root,
      config: { targets: { SMS_URL: { name: 'sms', kind: 'external_service' } } },
      map: { version: 1, fields: scan(config).fields },
      ruleSet: config.ruleSet,
      askIn: [file],
    });
  } finally {
    rmSync(join(root, file));
  }
}
const named = (r: PathReport): string[] => [...new Set(r.findings.map((f) => f.source.field))];
const count = (r: PathReport, code: RegExp): number =>
  r.coverage.gaps.filter((g) => code.test(g.code)).reduce((n, g) => n + g.count, 0);
/** Every place: those of the headline, and the quiet ones that stand in the JSON. */
const places = (r: PathReport): number => count(r, /^unknown_(?:value|piece)$/);

/** Where the open value comes from; it is called `X`. */
const ORIGIN = {
  'a key of a record': ['(dane: Record<string, string>)', "dane['x']"],
  'a property of any': ['(dane: any)', 'dane.x'],
  'an unknown call': ['()', 'wczytaj()'],
  'an undeclared name': ['()', 'cos'],
} as const;
/** How it is sent; `KEY` is the name it gets. */
const SHAPE = {
  'an object': '{ KEY: X }',
  'a nested object': '{ klient: { KEY: X } }',
  'an array of objects': '[{ KEY: X }]',
  'JSON.stringify': 'JSON.stringify({ KEY: X })',
  URLSearchParams: 'new URLSearchParams({ KEY: X })',
  'a spread object': '{ ...{ KEY: X }, b: 1 }',
} as const;
const SINK = {
  axios: ["import axios from 'axios';\n", 'axios.post(process.env.SMS_URL!, BODY)'],
  fetch: ['', "fetch(process.env.SMS_URL!, { method: 'POST', body: BODY as any })"],
  console: ['', 'console.log(BODY)'],
} as const;

const TABLE = Object.entries(ORIGIN).flatMap(([from, [params, x]]) =>
  Object.entries(SHAPE).flatMap(([shape, body]) =>
    Object.entries(SINK).map(([to, [head, call]]) => ({
      name: `${from}, ${shape}, ${to}`,
      code: (key: string) =>
        `${head}export const a = ${params} => ${call.replace('BODY', body.replace('KEY', key).replace('X', x))};\n`,
    })),
  ),
);

describe('TypeScript and JavaScript, every shape', () => {
  it.each(TABLE)('$name: a question by its key', async ({ code }) => {
    expect(named(await analyse('a.ts', code('telefon')))).toEqual(['telefon']);
  });
  it.each(TABLE)('$name: named when the key says nothing', async ({ code }) => {
    const r = await analyse(
      'a.js',
      code('wynik')
        .replace(/: (?:any|Record<string, string>)\)/, ')')
        .replaceAll('!', '')
        .replace(' as any', ''),
    );
    expect([named(r), places(r)]).toEqual([[], 1]);
  });
});

describe('other ways to send it', () => {
  it.each([
    [
      'a variable of that name',
      "const telefon = dane['x'];\naxios.post(process.env.SMS_URL, { telefon });",
    ],
    [
      'FormData',
      "const f = new FormData();\nf.append('telefon', dane.x);\naxios.post(process.env.SMS_URL, f);",
    ],
    [
      'parameters put in later',
      "const f = new URLSearchParams();\nf.set('telefon', dane.x);\nfetch(process.env.SMS_URL, { body: f });",
    ],
    [
      'a field put in later',
      'const b = {};\nb.telefon = dane.x;\naxios.post(process.env.SMS_URL, b);',
    ],
    ['a logger', "logger.info('zapis', { telefon: dane.x });"],
  ])('%s', async (_name, code) => {
    const head = "import axios from 'axios';\nimport pino from 'pino';\nconst logger = pino();\n";
    const r = await analyse('a.js', `${head}export function a(dane) {\n${code}\n}\n`);
    expect(named(r)).toEqual(['telefon']);
  });

  it.each([
    [
      'an array in curl',
      "$ch = curl_init(getenv('SMS_URL'));\ncurl_setopt($ch, CURLOPT_POSTFIELDS, ['telefon' => $x]);\ncurl_exec($ch);",
    ],
    ['json_encode', "error_log(json_encode(['telefon' => $x]));"],
    ['http_build_query', "file_put_contents('a.txt', http_build_query(['telefon' => $x]));"],
    ['a nested array', "error_log(print_r(['klient' => ['telefon' => $x]], true));"],
    ['a mail', "mail('biuro@example.net', 'Nowy', json_encode(['telefon' => $x]));"],
  ])('PHP, %s', async (_name, code) => {
    expect(named(await analyse('a.php', `<?php\n${code}\n`))).toEqual(['telefon']);
    const other = await analyse('a.php', `<?php\n${code.replaceAll("'telefon'", "'wynik'")}\n`);
    expect([named(other), places(other)]).toEqual([[], 1]);
  });
});

describe('what can be data of a person is in the headline, the rest is counted', () => {
  it.each([
    ['a whole object', 'a.js', 'export const a = (dane) => console.log(dane);'],
    ['one nobody has a word for', 'a.js', 'console.log(cos);'],
    [
      'a whole object as JSON',
      'a.js',
      "export const a = (dane) => console.log('x ' + JSON.stringify(dane));",
    ],
    [
      'a body under a key',
      'a.js',
      'export const a = (dane) => axios.post(process.env.SMS_URL, { body: dane.body });',
    ],
    ['the answer of an unknown call', 'a.js', 'console.log(wczytaj());'],
    [
      'a free text that goes out',
      'a.js',
      'export const a = (pytanie) => fetch(process.env.SMS_URL, { body: JSON.stringify({ pytanie }) });',
    ],
    ['PHP, a whole array', 'a.php', '<?php error_log(json_encode($dane));'],
  ])('%s', async (_name, file, text) => {
    const r = await analyse(file, `${text}\n`);
    expect([named(r), count(r, /^unknown_value$/)]).toEqual([[], 1]);
  });

  it.each([
    [
      'a state under its key',
      'a.js',
      'export const a = (id, status) => axios.post(process.env.SMS_URL, { id, status });',
    ],
    ['a part of a text', 'a.js', 'export const a = (wynik) => console.log(`gotowe: ${wynik}`);'],
    ['the text of an error', 'a.js', 'export const a = (err) => console.error(err.message);'],
    ['a typed text', 'a.ts', 'export const a = (opcja: string) => console.log(opcja);'],
    ['PHP, a count', 'a.php', "<?php error_log('razem: ' . $n);"],
  ])('%s', async (_name, file, text) => {
    const r = await analyse(file, `${text}\n`);
    expect([named(r), count(r, /^unknown_value$/), count(r, /^unknown_piece$/)]).toEqual([
      [],
      0,
      1,
    ]);
  });
});

describe('ordinary code stays quiet', () => {
  it.each([
    [
      'a.ts',
      "export const a = (ile: number, czy: boolean) => console.log('gotowe', ile, czy, { ile, razem: ile * 2 });\n",
    ],
    [
      'a.ts',
      "import { randomUUID } from 'node:crypto';\nconsole.log({ id: randomUUID(), czas: Date.now(), dzien: new Date().toISOString() });\n",
    ],
    [
      'a.ts',
      "const LISTA = ['a', 'b'];\nconsole.log(`Wierszy: ${LISTA.length}`, LISTA.join(', '), 'x'.padEnd(3));\n",
    ],
    [
      'a.ts',
      "const telefon = 'Numer telefonu klienta';\nconsole.log({ telefon, email: 'Adres e-mail' });\n",
    ],
    [
      'a.js',
      "fetch(process.env.SMS_URL, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ typ: 'start' }) });\n",
    ],
    [
      'a.php',
      "<?php\n$n = count([1, 2]);\nerror_log('Pozycji: ' . $n . ', ' . date('Y-m-d'));\nerror_log(json_encode(['telefon' => 'brak', 'n' => strlen('abc')]));\n",
    ],
    [
      'a.php',
      '<?php\nfunction a(int $ile, bool $czy) { error_log("Razem $ile"); error_log($czy ? "tak" : "nie"); }\n',
    ],
  ])('%s %#', async (file, text) => {
    const r = await analyse(file, text);
    expect([named(r), places(r)]).toEqual([[], 0]);
  });
});

/**
 * The forms in which PHP code writes a query: a heredoc, a nowdoc, a text kept under a name, pieces put
 * together over several lines, `sprintf`, `implode`. A form that is read gives the columns of its table.
 * A form that is not read is said to be unread: a query is never passed over without a word.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { analysePaths, resolveConfig, type DataMap } from '../src/index.js';

let root: string;
beforeEach(() => (root = mkdtempSync(join(tmpdir(), 'stonekeep-sql-forms-'))));
afterEach(() => rmSync(root, { recursive: true, force: true }));

const MAP: DataMap = {
  version: 1,
  fields: ['klienci.imie', 'klienci.telefon', 'klienci.email', 'zamowienia.telefon'].map((id) => {
    const [entity = '', field = ''] = id.split('.');
    return {
      id,
      entity,
      field,
      category: 'contact',
      confidence: 0.9,
      rule: 'test',
      source: 'sql',
      location: { file: 'db/1.sql', line: 1 },
    };
  }),
};

async function read(code: string, asked = false, ts = false) {
  const files: Record<string, string> = ts ? { 'a.ts': code } : { 'a.php': `<?php\n${code}\n` };
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, name)), { recursive: true });
    writeFileSync(join(root, name), text);
  }
  const { ruleSet } = resolveConfig(root, {});
  const r = await analysePaths({
    root,
    config: {},
    map: MAP,
    ruleSet,
    // what `pr` does for the files of a change
    ...(asked && {
      askIn: Object.keys(files),
      first: Object.keys(files),
      always: Object.keys(files),
    }),
  });
  return {
    ways: r.findings
      .map(
        (f) =>
          `${f.source.fieldIds.length ? f.source.fieldIds.join('|') : `${f.source.entity}.${f.source.field}`} -> ${f.sink.recipient.name} [${f.certainty}]`,
      )
      .sort(),
    gaps: r.coverage.gaps.map((g) => g.code),
    unread: r.coverage.unread,
  };
}

const SEND = `
  $ch = curl_init('https://api.kurier.example/k');
  curl_setopt($ch, CURLOPT_POSTFIELDS, json_encode(['n' => $k['imie'], 't' => $k['telefon']]));
  curl_exec($ch);`;
const FETCH = `
  $st->execute(['id' => $id]);
  $k = $st->fetch(PDO::FETCH_ASSOC);`;
/** `$sql` is made by the lines given, and asked through a PDO that the function gets. */
const withSql = (lines: string): string =>
  `function zglos(PDO $db, $id, $tab) {\n${lines}\n  $st = $db->prepare($sql);${FETCH}${SEND}\n}`;
const READ = [
  'klienci.imie -> api.kurier.example [followed]',
  'klienci.telefon -> api.kurier.example [followed]',
];

describe('a query in a form that is read', () => {
  it.each([
    ['a text under a name', `  $sql = 'SELECT imie, telefon FROM klienci WHERE id = :id';`],
    [
      'a heredoc with an indented closing mark',
      `  $sql = <<<SQL\n    SELECT imie, telefon\n    FROM klienci\n    WHERE id = :id\n    SQL;`,
    ],
    [
      'a heredoc with its mark in quotes',
      `  $sql = <<<"SQL"\nSELECT imie, telefon FROM klienci WHERE id = :id\nSQL;`,
    ],
    ['a nowdoc', `  $sql = <<<'SQL'\nSELECT imie, telefon FROM klienci WHERE id = :id\nSQL;`],
    [
      'a heredoc with a value put into it',
      `  $sql = <<<SQL\nSELECT imie, telefon FROM klienci WHERE id = {$id} AND typ = '$tab'\nSQL;`,
    ],
    [
      'a heredoc with a prefix before the table',
      `  $sql = <<<SQL\nSELECT imie, telefon FROM {$tab}klienci WHERE id = :id\nSQL;`,
    ],
    [
      'pieces put together over several lines',
      `  $sql = 'SELECT imie, telefon '\n    . 'FROM klienci '\n    . 'WHERE id = :id';`,
    ],
    [
      'pieces added one statement after another',
      `  $sql = 'SELECT imie, telefon';\n  $sql .= ' FROM klienci';\n  $sql .= ' WHERE id = :id';`,
    ],
    [
      'conditions added in a loop',
      `  $sql = 'SELECT imie, telefon FROM klienci WHERE 1=1';\n  foreach ([1, 2] as $w) { $sql .= ' AND id <> ' . $w; }`,
    ],
    [
      'sprintf with a value',
      `  $sql = sprintf('SELECT imie, telefon FROM klienci WHERE id = %d AND typ = %s', $id, $tab);`,
    ],
    [
      'implode of written pieces',
      `  $sql = implode(' ', ['SELECT imie, telefon', 'FROM klienci', 'WHERE id = :id']);`,
    ],
  ])('%s', async (_name, lines) => {
    const { ways, gaps } = await read(withSql(lines));
    expect(ways).toEqual(READ);
    expect(gaps).toEqual([]);
  });

  it('a heredoc given to the call itself', async () => {
    const { ways, gaps } = await read(
      `function zglos(PDO $db, $id) {\n  $st = $db->prepare(<<<SQL\n    SELECT imie, telefon FROM klienci WHERE id = :id\n    SQL);${FETCH}${SEND}\n}`,
    );
    expect(ways).toEqual(READ);
    expect(gaps).toEqual([]);
  });

  it.each([
    ['a handle from a factory of the project', '$db = Baza::polaczenie();'],
    ['a handle made here', `$db = new PDO('mysql:host=db;dbname=sklep');`],
    ['a handle of the class', '$db = $this->db;'],
  ])('through %s', async (_name, handle) => {
    const { ways, gaps } = await read(
      `class Kurier {\n  private $db;\n  function zglos($id) {\n  ${handle}\n  $sql = <<<SQL\n    SELECT imie, telefon FROM klienci WHERE id = :id\n    SQL;\n  $st = $db->prepare($sql);${FETCH}${SEND}\n  }\n}`,
    );
    expect(ways).toEqual(READ);
    expect(gaps).toEqual([]);
  });

  it('mysqli and pg as functions', async () => {
    for (const [ask, fetch] of [
      ['mysqli_query($conn, $sql)', 'mysqli_fetch_assoc($res)'],
      ['pg_query_params($conn, $sql, [$id])', 'pg_fetch_assoc($res)'],
      ['$conn->query($sql)', '$res->fetch_assoc()'],
    ]) {
      const { ways, gaps } = await read(
        `function zglos($conn, $id) {\n  $sql = <<<SQL\n    SELECT imie, telefon FROM klienci WHERE id = 1\n    SQL;\n  $res = ${ask};\n  $k = ${fetch};${SEND}\n}`,
      );
      expect(ways, ask).toEqual(READ);
      expect(gaps, ask).toEqual([]);
    }
  });

  it('the whole row goes out: every column of the query is named', async () => {
    const { ways, gaps } = await read(
      `function zglos(PDO $db, $id) {\n  $sql = <<<SQL\n    SELECT imie, telefon FROM klienci WHERE id = :id\n    SQL;\n  $st = $db->prepare($sql);${FETCH}\n  $ch = curl_init('https://api.kurier.example/k');\n  curl_setopt($ch, CURLOPT_POSTFIELDS, json_encode($k));\n  curl_exec($ch);\n}`,
    );
    expect(ways).toEqual(READ);
    expect(gaps).toEqual([]);
  });
});

describe('a heredoc that is no query', () => {
  it('HTML and the text of a mail are no unread queries, and the rest of the file is read', async () => {
    const { ways, gaps, unread } = await read(
      `function tresc($imie) {
  $html = <<<HTML
    <p>Select your option from the list, $imie</p>
    <select name="x"><option>from here</option></select>
    HTML;
  $txt = <<<'TXT'
SELECT is only a word here; "quotes" and 'apostrophes and a $dollar
TXT;
  $naglowek = <<<EOT
  Zamówienie {$imie}: wybierz (SELECT) sposób dostawy
  EOT;
  return $html . $txt . $naglowek;
}
${withSql(`  $sql = 'SELECT imie, telefon FROM klienci WHERE id = :id';`)}`,
    );
    expect(unread).toEqual([]);
    expect(gaps).toEqual([]);
    expect(ways).toEqual(READ);
  });

  it('a text that begins with SELECT and is asked of nobody is no query', async () => {
    const { ways, gaps } = await read(
      `function etykieta() {\n  $t = <<<TXT\nSELECT one of the options\nTXT;\n  error_log($t);\n  return strlen($t);\n}`,
    );
    expect(ways).toEqual([]);
    expect(gaps).toEqual([]);
  });
});

describe('a query in a form that is not read is said to be unread', () => {
  it.each([
    [
      'two different queries under one name',
      `  if ($tab) { $sql = 'SELECT imie, telefon FROM klienci WHERE id = :id'; }\n  else { $sql = 'SELECT telefon FROM zamowienia WHERE id = :id'; }`,
    ],
    [
      'sprintf that puts the table in',
      `  $sql = sprintf('SELECT imie, telefon FROM %s WHERE id = :id', $tab);`,
    ],
    [
      'a heredoc with the table as a value',
      `  $sql = <<<SQL\nSELECT imie, telefon FROM {$tab} WHERE id = :id\nSQL;`,
    ],
    [
      'columns put together by implode',
      `  $sql = 'SELECT ' . implode(', ', $tab) . ' FROM klienci WHERE id = :id';`,
    ],
    ['a query that another function wrote', `  $sql = zapytanie_o_klienta($tab);`],
  ])('%s', async (_name, lines) => {
    const { ways, gaps } = await read(withSql(lines));
    expect(gaps).toContain('raw_query');
    expect(ways).toEqual([
      'wynik zapytania.imie -> api.kurier.example [uncertain]',
      'wynik zapytania.telefon -> api.kurier.example [uncertain]',
    ]);
  });

  it.each([
    ['a handle from a factory of the project', '$db = Baza::polaczenie();'],
    ['a handle made here', `$db = new PDO('mysql:host=db;dbname=sklep');`],
  ])('also through %s, when the text is seen to be a query', async (_name, handle) => {
    const { ways, gaps } = await read(
      `function zglos($id, $tab) {\n  ${handle}\n  $sql = sprintf('SELECT imie, telefon FROM %s WHERE id = :id', $tab);\n  $st = $db->prepare($sql);${FETCH}${SEND}\n}`,
    );
    expect(gaps).toContain('raw_query');
    expect(ways).toEqual([
      'wynik zapytania.imie -> api.kurier.example [uncertain]',
      'wynik zapytania.telefon -> api.kurier.example [uncertain]',
    ]);
  });

  it('its whole answer sent to a recipient outside is a question in a change, not a place to look at', async () => {
    const { ways } = await read(
      `function zglos(PDO $db, $id, $tab) {\n  $sql = sprintf('SELECT imie, telefon FROM %s WHERE id = :id', $tab);\n  $st = $db->prepare($sql);${FETCH}\n  $ch = curl_init('https://api.kurier.example/k');\n  curl_setopt($ch, CURLOPT_POSTFIELDS, json_encode($k));\n  curl_exec($ch);\n}`,
      true,
    );
    expect(ways).toEqual(['wynik zapytania.* -> api.kurier.example [needs_review]']);
  });
});

describe('the same in TypeScript', () => {
  const head = `import { Pool } from 'pg';\nconst pool = new Pool();\nexport async function zglos(id: number, tab: string) {\n`;
  const tail = (q = 'sql', sent = '{ n: rows[0].imie, t: rows[0].telefon }'): string =>
    `\n  const { rows } = await pool.query(${q}, [id]);\n  await fetch('https://api.kurier.example/k', { method: 'POST', body: JSON.stringify(${sent}) });\n}\n`;

  it.each([
    [
      'a text under a name',
      `  const sql = 'SELECT imie, telefon FROM klienci WHERE id = $1';`,
      'sql',
    ],
    [
      'pieces over several lines',
      `  const sql = 'SELECT imie, telefon ' +\n    'FROM klienci ' +\n    'WHERE id = $1';`,
      'sql',
    ],
    [
      'a template over several lines, trimmed',
      '  const sql = `\n    SELECT imie, telefon\n    FROM klienci WHERE id = $1\n  `.trim();',
      'sql',
    ],
    [
      'join of written pieces',
      `  const sql = ['SELECT imie, telefon', 'FROM klienci', 'WHERE id = $1'].join(' ');`,
      'sql',
    ],
    [
      'a tagged template given to the call',
      '',
      'sql`SELECT imie, telefon FROM klienci WHERE id = ${id}`',
    ],
  ])('%s', async (_name, lines, asked) => {
    const { ways, gaps } = await read(head + lines + tail(asked), false, true);
    expect(ways).toEqual(READ);
    expect(gaps).toEqual([]);
  });

  it.each([
    [
      'a text that the code may change',
      `  let sql = 'SELECT imie, telefon FROM klienci WHERE 1=1';\n  if (tab) sql += ' AND id = $1';`,
    ],
    [
      'a template with the table as a value',
      '  const sql = `SELECT imie, telefon FROM ${tab} WHERE id = $1`;',
    ],
    ['a query that another function wrote', '  const sql = zapytanie(tab);'],
  ])('unread and said so: %s', async (_name, lines) => {
    const { ways, gaps } = await read(head + lines + tail(), false, true);
    expect(gaps).toContain('raw_query');
    expect(ways).toEqual([
      'wynik zapytania.imie -> api.kurier.example [uncertain]',
      'wynik zapytania.telefon -> api.kurier.example [uncertain]',
    ]);
  });

  it('the whole answer of an unread query to a recipient outside is a question in a change', async () => {
    const { ways } = await read(
      head + '  const sql = zapytanie(tab);' + tail('sql', 'rows'),
      true,
      true,
    );
    expect(ways).toEqual(['wynik zapytania.* -> api.kurier.example [needs_review]']);
  });
});

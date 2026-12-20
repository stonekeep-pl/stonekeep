/** Names that every JavaScript object has. WordPress has a parameter called `constructor`. */
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { analysePaths, renderPaths, resolveConfig } from '../src/index.js';

let root: string;
beforeEach(() => (root = mkdtempSync(join(tmpdir(), 'stonekeep-names-'))));
afterEach(() => rmSync(root, { recursive: true, force: true }));

const NAMES = [
  'constructor',
  'toString',
  'valueOf',
  'hasOwnProperty',
  '__proto__',
  'isPrototypeOf',
];

it.each(NAMES)('%s as a parameter, field, class, function, key and import', async (n) => {
  const files = {
    'a.js': `import x from '${n}';
export function a(${n}, req) { ${n}.query.read(1); x(${n}); console.log(req.body.email); }
export function b(o) { const { ${n}: y } = o; console.info(o.${n}.phone, y); return { ['${n}']: y }; }
`,
    'b.ts': `interface Dane { ${n}: string; email: string }
export function c(d: Dane) { console.log(d.email, d.${n}); }
export function d(${n}: Dane) { console.warn(${n}.email); }
`,
    'c.php': `<?php
function p($${n}, $o) { $x = ['${n}' => $${n}]; error_log($o->${n}); error_log($_POST['email']); return $x['${n}']; }
add_action('${n}', 'p');
do_action('${n}', $_POST['phone'], 1);
$k = new Klient_${n}(); $k->${n}($_POST['phone']);
`,
  };
  for (const [name, text] of Object.entries(files)) writeFileSync(join(root, name), text);
  const { ruleSet } = resolveConfig(root, {});
  const r = await analysePaths({ root, config: {}, map: { version: 1, fields: [] }, ruleSet });
  expect(r.coverage.unread).toEqual([]);
  const at = new Set(r.findings.flatMap((f) => [f.sink.location, ...f.alsoAt]).map((l) => l.file));
  expect([...at].sort()).toEqual(['a.js', 'b.ts', 'c.php']);
  expect(renderPaths(r)).not.toContain('[native code]');
});

/** Long ways: what may be another value by the end is a question, and where the way stops is named. */
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { analysePaths, renderPaths, resolveConfig, type PathReport } from '../src/index.js';

let root: string;
beforeEach(() => (root = mkdtempSync(join(tmpdir(), 'stonekeep-far-'))));
afterEach(() => rmSync(root, { recursive: true, force: true }));

function run(name: string, code: string): Promise<PathReport> {
  writeFileSync(join(root, name), code);
  const { ruleSet } = resolveConfig(root, {});
  return analysePaths({ root, config: {}, map: { version: 1, fields: [] }, ruleSet });
}
const found = (r: PathReport): string[] =>
  r.findings
    .map((f) => `${f.source.field} ${f.sink.kind} ${f.certainty} ${f.limits.join()}`.trim())
    .sort();
const gaps = (r: PathReport): string[] => r.coverage.gaps.map((g) => g.code);

/** `count` classes; each takes the value of the one before into its own field. */
const chain = (count: number): string => `
${Array.from({ length: count }, (_, i) => `class K${i} { private v${i}: string; constructor(x: string) { this.v${i} = x; } get${i}() { return this.v${i}; } }`).join('\n')}
export function h(req: import('express').Request) {
  const a0 = new K0(req.body.email);
${Array.from({ length: count - 1 }, (_, i) => `  const a${i + 1} = new K${i + 1}(a${i}.get${i}());`).join('\n')}
  console.log(a${count - 1}.get${count - 1}());
}
`;

it('one object on the way is a finding, two or three are a question, more are a named gap', async () => {
  expect(found(await run('a.ts', chain(1)))).toEqual(['email log followed']);
  expect(found(await run('a.ts', chain(2)))).toEqual(['email log needs_review many_objects']);
  expect(found(await run('a.ts', chain(3)))).toEqual(['email log needs_review many_objects']);
  const far = await run('a.ts', chain(4));
  expect(found(far)).toEqual([]);
  expect(gaps(far)).toContain('many_objects');
  expect(renderPaths(far)).toContain('dalej ich nie śledzono');
});

it('a function nobody knows on the way makes it a question', async () => {
  const r = await run(
    'a.ts',
    `import { przetworz } from 'nieznany-pakiet';
export function h(req: import('express').Request) {
  console.log(przetworz(req.body.email));
  console.warn(req.body.phone);
}
`,
  );
  expect(found(r)).toEqual(['email log needs_review opaque_call', 'phone log followed']);
});

it('an object passed whole: its own fields, the objects in them, and no further', async () => {
  const r = await run(
    'a.php',
    `<?php
class C { public $c; function __construct($x) { $this->c = $x; } }
class B { public $b; public $tel; function __construct($x, $t) { $this->b = $x; $this->tel = $t; } }
class A { public $a; public $mail; function __construct($x, $m) { $this->a = $x; $this->mail = $m; } }
function h() {
    $a = new A(new B(new C($_POST['pesel']), $_POST['phone']), $_POST['email']);
    error_log(print_r($a, true));
}
`,
  );
  expect(found(r)).toEqual(['email log followed', 'phone log needs_review many_objects']);
  expect(gaps(r)).toContain('many_objects');
});

it('an object kept in a list of another object counts as a second one', async () => {
  const r = await run(
    'a.php',
    `<?php
class Meta { public $value; function __construct($v) { $this->value = $v; } }
class Order {
    public $meta = [];
    function dodaj($klucz, $v) { $this->meta[$klucz] = new Meta($v); }
    function daj($klucz) { return $this->meta[$klucz]->value; }
}
function h($klucz) {
    $o = new Order();
    $o->dodaj('adres', $_POST['email']);
    error_log($o->daj($klucz));
}
`,
  );
  expect(found(r)).toEqual(['email log needs_review many_objects']);
});

it('a way whose middle is left out is a question that says so', async () => {
  const count = 30;
  const r = await run(
    'a.ts',
    `export function h(req: import('express').Request) {
  const a0 = req.body.email;
${Array.from({ length: count }, (_, i) => `  const a${i + 1} = a${i};`).join('\n')}
  console.log(a${count});
}
`,
  );
  expect(found(r)).toEqual(['email log needs_review long_way']);
  expect(renderPaths(r)).toContain('nie zachował jej środka');
});

it('a queue kept in a service is still found', async () => {
  const r = await run(
    'a.ts',
    `class Kolejka {
  private lista: { email: string }[] = [];
  dodaj(o: { email: string }) { this.lista.push(o); }
  wyslij() { for (const o of this.lista) console.log(o.email); }
}
const k = new Kolejka();
export function h(req: import('express').Request) { k.dodaj(req.body); k.wyslij(); }
`,
  );
  expect(found(r)).toEqual(['email log followed']);
});

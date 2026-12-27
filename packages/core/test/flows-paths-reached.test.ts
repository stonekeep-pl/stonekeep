/**
 * Attacks on the rule "a function that nothing calls only asks": code that does run and reaches a private
 * method without writing its name where the rule looked. Each of them must stay among the followed ways,
 * where `pr` stops for it. The burden of proof is on the rule: apart is only what nothing could reach.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { analysePaths, resolveConfig } from '../src/index.js';

let root: string;
beforeEach(() => (root = mkdtempSync(join(tmpdir(), 'stonekeep-reached-'))));
afterEach(() => rmSync(root, { recursive: true, force: true }));

async function read(files: Record<string, string>) {
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, name)), { recursive: true });
    writeFileSync(join(root, name), text);
  }
  const { ruleSet } = resolveConfig(root, {});
  const r = await analysePaths({ root, config: {}, map: { version: 1, fields: [] }, ruleSet });
  const to = (list: typeof r.findings): string[] =>
    list.filter((f) => f.sink.recipient.name === 'licznik.example.net').map((f) => f.source.field);
  return { followed: to(r.findings), apart: to(r.uncalled ?? []) };
}

/** A class of TypeScript whose private method sends health data to an outside host. */
const SKLEP = (extra = '', decorator = ''): string => `interface Pacjent { rozpoznanie: string }
${decorator}export class Sklep {
  ${extra}
  private doLicznika(p: Pacjent) {
    return fetch('https://licznik.example.net/z', { method: 'POST', body: JSON.stringify({ r: p.rozpoznanie }) });
  }
}
`;
const PHP_SKLEP = (inside = '', before = ''): string => `<?php
${before}
class Sklep {
  ${inside}
  private function doLicznika(array $p) {
    wp_remote_post('https://licznik.example.net/z', ['body' => ['r' => $p['rozpoznanie']]]);
  }
}
`;
const REACHED = { followed: ['rozpoznanie'], apart: [] };
const APART = { followed: [], apart: ['rozpoznanie'] };

const TS_ATTACKS: Record<string, Record<string, string>> = {
  'a text in brackets in another file': {
    'sklep.ts': SKLEP(),
    'b.ts':
      "import { Sklep } from './sklep';\nexport const f = (p: any) => (new Sklep() as any)['doLicznika'](p);\n",
  },
  'a computed name in brackets in another file': {
    'sklep.ts': SKLEP(),
    'b.ts':
      "import { Sklep } from './sklep';\nexport const f = (n: string, p: any) => (new Sklep() as any)[n](p);\n",
  },
  'a template of Angular in a file of its own': {
    'sklep.ts': SKLEP('', "@Component({ selector: 's', templateUrl: './sklep.html' })\n"),
    'sklep.html': '<button (click)="doLicznika(pacjent)">Zapisz</button>\n',
  },
  'a template of Angular in a text of the decorator': {
    'sklep.ts': SKLEP(
      '',
      "@Component({ selector: 's', template: '<button (click)=\"doLicznika(pacjent)\">Zapisz</button>' })\n",
    ),
  },
  'a template in a file, and no decorator': {
    'sklep.ts': SKLEP(),
    'widok.html': '<a (click)="doLicznika(p)">x</a>\n',
  },
  'a loop over the prototype in another file': {
    'sklep.ts': SKLEP(),
    'b.ts': `import { Sklep } from './sklep';
export function f(p: unknown) {
  const s = new Sklep();
  for (const n of Object.getOwnPropertyNames(Sklep.prototype)) {
    const m = Reflect.get(s, n);
    if (typeof m === 'function' && n !== 'constructor') m.call(s, p);
  }
}
`,
  },
  'a loop with `for … in` over the prototype in another file': {
    'sklep.ts': SKLEP(),
    'b.js': `const { Sklep } = require('./sklep');
module.exports = (p) => {
  const s = new Sklep();
  const proto = Object.getPrototypeOf(s);
  for (const n of Object.getOwnPropertyNames(proto)) if (n !== 'constructor') proto[n].call(s, p);
};
`,
  },
  '`Reflect.ownKeys` and `Reflect.apply` in another file': {
    'sklep.ts': SKLEP(),
    'b.ts': `import { Sklep } from './sklep';
export function f(p: unknown) {
  const s = new Sklep();
  for (const k of Reflect.ownKeys(Sklep.prototype))
    if (k !== 'constructor') Reflect.apply(Reflect.get(s, k), s, [p]);
}
`,
  },
  'a name joined from two pieces': {
    'sklep.ts': SKLEP(),
    'b.ts':
      "import { Sklep } from './sklep';\nconst n = ['do', 'Licznika'].join('');\nexport const f = (p: any) => (new Sklep() as any)[n](p);\n",
  },
  'a name from a file of settings in JSON': {
    'sklep.ts': SKLEP(),
    'akcje.json': '{ "zapis": "doLicznika" }\n',
    'b.ts':
      "import { Sklep } from './sklep';\nimport akcje from './akcje.json';\nexport const f = (p: any) => (new Sklep() as any)[akcje.zapis](p);\n",
  },
  'a name in a file of a container in YAML, and the container is a package': {
    'sklep.ts': SKLEP(),
    'uslugi.yaml': 'services:\n  sklep:\n    class: Sklep\n    calls:\n      - [doLicznika]\n',
  },
  'a decorator of the class that may register every method': {
    'sklep.ts': `declare const Rejestruj: any;\n${SKLEP('', '@Rejestruj()\n')}`,
  },
  'a subclass in another file, past the compiler': {
    'sklep.ts': SKLEP(),
    'b.ts':
      "import { Sklep } from './sklep';\nexport class Apteka extends Sklep {\n  zapisz(p: any) {\n    return (this as any).doLicznika(p);\n  }\n}\n",
  },
  'the method taken out of the object in another file': {
    'sklep.ts': SKLEP(),
    'b.ts':
      "import { Sklep } from './sklep';\nexport function f(p: any) {\n  const s = new Sklep() as any;\n  const { doLicznika } = s;\n  return doLicznika.call(s, p);\n}\n",
  },
  'a template of another kind that names the method': {
    'sklep.ts': SKLEP(),
    'widok.ejs': '<%= sklep.doLicznika(pacjent) %>\n',
  },
  'a computed name inside the class, in a method of its base in another file': {
    'baza.ts':
      'export class Baza {\n  uruchom(n: string, p: unknown) {\n    return (this as any)[n](p);\n  }\n}\n',
    'sklep.ts': SKLEP()
      .replace('export class Sklep {', 'export class Sklep extends Baza {')
      .replace('interface Pacjent', "import { Baza } from './baza';\ninterface Pacjent"),
  },
};

const PHP_ATTACKS: Record<string, Record<string, string>> = {
  'the own trait of the class calls it, from another file': {
    'Sklep.php': PHP_SKLEP('use Zapisuje;'),
    'Zapisuje.php':
      '<?php\ntrait Zapisuje {\n  public function zapisz(array $p) { $this->doLicznika($p); }\n}\n',
  },
  '`array_map` with a name joined from pieces': {
    'Sklep.php': PHP_SKLEP(
      "public function wszystkie(array $lista, string $co) { return array_map([$this, 'do' . $co], $lista); }",
    ),
  },
  '`ReflectionMethod` in another file, with the name written': {
    'Sklep.php': PHP_SKLEP(),
    'b.php':
      "<?php\nfunction f($p) {\n  $m = new ReflectionMethod(Sklep::class, 'doLicznika');\n  $m->setAccessible(true);\n  $m->invoke(new Sklep(), $p);\n}\n",
  },
  '`ReflectionClass` in another file, with no name written': {
    'Sklep.php': PHP_SKLEP(),
    'b.php':
      '<?php\nfunction f($o, $p) {\n  foreach ((new ReflectionClass($o))->getMethods() as $m) {\n    $m->setAccessible(true);\n    $m->invoke($o, $p);\n  }\n}\n',
  },
  '`Closure::bind` in another file': {
    'Sklep.php': PHP_SKLEP(),
    'b.php':
      '<?php\nfunction f($p) {\n  $z = Closure::bind(function ($p) { return $this->doLicznika($p); }, new Sklep(), Sklep::class);\n  $z($p);\n}\n',
  },
  '`Closure::call` in another file, with a computed name': {
    'Sklep.php': PHP_SKLEP(),
    'b.php':
      '<?php\nfunction f($o, $n, $p) {\n  (function () use ($n, $p) { return $this->{$n}($p); })->call($o);\n}\n',
  },
  '`add_action` with a name joined from pieces': {
    'Sklep.php': PHP_SKLEP(
      "public function init(string $co) { add_action('init', [$this, 'do' . ucfirst($co)]); }",
    ),
  },
  'a computed call in a trait that the class uses, from another file': {
    'Sklep.php': PHP_SKLEP('use Uruchamia;'),
    'Uruchamia.php':
      '<?php\ntrait Uruchamia {\n  public function uruchom(string $n, array $p) { return $this->$n($p); }\n}\n',
  },
  '`__call` in a trait that the class uses, from another file': {
    'Sklep.php': PHP_SKLEP('use Magia;'),
    'Magia.php':
      "<?php\ntrait Magia {\n  public function __call($n, $a) { return $this->{'do' . ucfirst($n)}(...$a); }\n}\n",
  },
  '`call_user_func` with a text made by `sprintf`': {
    'Sklep.php': PHP_SKLEP(
      "public function a(array $p, string $co) { return call_user_func([$this, sprintf('do%s', $co)], $p); }",
    ),
  },
  'a name of the method in a file of settings': {
    'Sklep.php': PHP_SKLEP(
      "public function a(array $p) { $u = json_decode(file_get_contents(__DIR__ . '/akcje.json'), true); return $this->{$u['zapis']}($p); }",
    ),
    'akcje.json': '{ "zapis": "doLicznika" }\n',
  },
  'a first-class callable made in the class and handed out': {
    'Sklep.php': PHP_SKLEP(
      "public function uchwyt() { return Closure::fromCallable([$this, 'do' . 'Licznika']); }",
    ),
  },
};

/**
 * Written after the repair, to see whether it holds for more than the attacks it was made against.
 */
const TS_MORE: Record<string, Record<string, string>> = {
  'an object of the class handed to a package': {
    'sklep.ts': SKLEP(),
    'b.ts':
      "import { expose } from 'zdalne-wywolania';\nimport { Sklep } from './sklep';\nexpose(new Sklep());\n",
  },
  '`this` handed to a package': {
    'sklep.ts': `import { rejestr } from 'szyna';\n${SKLEP('constructor() {\n    rejestr.dodaj(this);\n  }')}`,
  },
  'an object of a subclass handed to a package': {
    'sklep.ts': SKLEP(),
    'b.ts':
      "import { expose } from 'zdalne-wywolania';\nimport { Sklep } from './sklep';\nclass Apteka extends Sklep {}\nexpose(new Apteka());\n",
  },
  'a class that a function builds on': {
    'sklep.ts': SKLEP(),
    'b.ts':
      "import { Sklep } from './sklep';\ndeclare function Zdalny<T>(b: T): T;\nexport class Apteka extends Zdalny(Sklep) {}\n",
  },
  'the markup of a component of Vue': {
    'Sklep.vue': `<template><button @click="doLicznika(pacjent)">Zapisz</button></template>\n<script lang="ts">\n${SKLEP()}</script>\n`,
  },
  'a `Proxy` in another file': {
    'sklep.ts': SKLEP(),
    'b.ts':
      "import { Sklep } from './sklep';\nexport const s = new Proxy(new Sklep(), {\n  get: (cel, nazwa) => (...a: unknown[]) => (cel as never)[nazwa](...a),\n});\n",
  },
  'a name in a file of a container in XML': {
    'sklep.ts': SKLEP(),
    'uslugi.xml':
      '<services><service class="Sklep"><call method="doLicznika"/></service></services>\n',
  },
  'a computed name on an object typed by an interface': {
    'sklep.ts': SKLEP('', '').replace(
      'export class Sklep {',
      'export class Sklep implements Zapis {',
    ),
    'typy.ts': 'export interface Zapis {}\n',
    'b.ts':
      "import type { Zapis } from './typy';\nexport const f = (z: Zapis, n: string, p: unknown) => (z as unknown as Record<string, Function>)[n](p);\n",
  },
  'an object of the class kept as a record, and read by a key': {
    'sklep.ts': SKLEP(),
    'b.ts':
      "import { Sklep } from './sklep';\nconst s: Record<string, Function> = new Sklep() as never;\nexport const f = (n: string, p: unknown) => s[n](p);\n",
  },
  'an object of the class given to a function of the project that takes anything': {
    'sklep.ts': SKLEP(),
    'c.ts':
      'export function wszystko(o: object, p: unknown) {\n  for (const [, f] of Object.entries(o)) f(p);\n}\n',
    'b.ts':
      "import { Sklep } from './sklep';\nimport { wszystko } from './c';\nwszystko(new Sklep(), {});\n",
  },
  'an object of the class returned as an interface and called by a key': {
    'sklep.ts': SKLEP(),
    'b.ts':
      "import { Sklep } from './sklep';\ninterface Zapis { [k: string]: (p: unknown) => unknown }\nexport function daj(): Zapis {\n  const s = new Sklep();\n  return s as unknown as Zapis;\n}\nexport const f = (n: string, p: unknown) => daj()[n](p);\n",
  },
  'a test that calls it by a text': {
    'sklep.ts': SKLEP(),
    'sklep.test.ts':
      "import { Sklep } from './sklep';\nit('x', () => (new Sklep() as any)['doLicznika']({ rozpoznanie: 'x' }));\n",
  },
};
const PHP_MORE: Record<string, Record<string, string>> = {
  'an attribute on the method': {
    'Sklep.php': PHP_SKLEP().replace(
      '  private function',
      "  #[AsEventListener(event: 'zapis')]\n  private function",
    ),
  },
  'an annotation on the method': {
    'Sklep.php': PHP_SKLEP().replace(
      '  private function',
      '  /**\n   * @ORM\\PostPersist\n   */\n  private function',
    ),
  },
  'a callable in a text joined from pieces': {
    'Sklep.php': PHP_SKLEP(
      "public static function a(array $p, string $m) { return call_user_func('Sklep::' . $m, $p); }",
    ),
  },
  'a callable with a name written into a text': {
    'Sklep.php': PHP_SKLEP(
      'public function a(array $p, string $co) { return array_map([$this, "do{$co}"], [$p]); }',
    ),
  },
  'a callable kept in a variable': {
    'Sklep.php': PHP_SKLEP(
      'public function a(array $p, string $m) { $f = [$this, $m]; return $f($p); }',
    ),
  },
  'a name in a file of a container in XML': {
    'Sklep.php': PHP_SKLEP(),
    'services.xml':
      '<services><service class="Sklep"><call method="doLicznika"/></service></services>\n',
  },
  'a name in a constant of the class': {
    'Sklep.php': PHP_SKLEP(
      "const AKCJE = ['zapis' => 'doLicznika'];\n  public function a(array $p) { foreach (self::AKCJE as $m) { $this->$m($p); } }",
    ),
  },
  'a static call with a computed name': {
    'Sklep.php': PHP_SKLEP('public function a(array $p, string $m) { return static::{$m}($p); }'),
  },
};

describe('a private method that code of the project does reach', () => {
  for (const [name, files] of Object.entries({ ...TS_ATTACKS, ...TS_MORE }))
    it(`TypeScript: ${name}`, async () => expect(await read(files)).toEqual(REACHED));
  for (const [name, files] of Object.entries({ ...PHP_ATTACKS, ...PHP_MORE }))
    it(`PHP: ${name}`, async () => expect(await read(files)).toEqual(REACHED));
});

describe('what nothing could reach stays apart', () => {
  it('TypeScript: a private method beside a list that is read by a number', async () => {
    expect(
      await read({
        'sklep.ts': SKLEP('pierwszy(lista: string[], i: number) { return lista[i]; }'),
        'b.ts': "import { Sklep } from './sklep';\nexport const s = new Sklep();\n",
      }),
    ).toEqual(APART);
  });
  it('TypeScript: a `#private` method, whatever other files compute', async () => {
    expect(
      await read({
        'sklep.ts': SKLEP().replaceAll('private doLicznika', '#doLicznika'),
        'b.ts':
          "import { Sklep } from './sklep';\nexport const f = (n: string) => (new Sklep() as any)[n]();\n",
      }),
    ).toEqual(APART);
  });
  it('TypeScript: a function of a module that is neither exported nor named', async () => {
    expect(
      await read({
        'a.ts':
          "interface Pacjent { rozpoznanie: string }\nfunction doLicznika(p: Pacjent) {\n  return fetch('https://licznik.example.net/z', { method: 'POST', body: p.rozpoznanie });\n}\nexport const x = 1;\n",
      }),
    ).toEqual(APART);
  });
  it('TypeScript: a private method beside a record that is read by a key', async () => {
    expect(
      await read({
        'sklep.ts': SKLEP(
          "nazwa(k: string) {\n    const nazwy: Record<string, string> = { a: 'A' };\n    return nazwy[k] ?? process.env[k];\n  }",
        ),
      }),
    ).toEqual(APART);
  });
  it('TypeScript: a computed name on another class leaves this one apart', async () => {
    expect(
      await read({
        'sklep.ts': SKLEP(),
        'b.ts': 'export class Inna {\n  a(n: string) {\n    return (this as any)[n]();\n  }\n}\n',
      }),
    ).toEqual(APART);
  });
  it('TypeScript: an object of the class given to a function that asks for this class', async () => {
    expect(
      await read({
        'sklep.ts': SKLEP('otworz() {\n    return 1;\n  }'),
        'b.ts':
          "import { Sklep } from './sklep';\nfunction uruchom(s: Sklep) {\n  return s.otworz();\n}\nexport const x = uruchom(new Sklep());\n",
      }),
    ).toEqual(APART);
  });
  it('TypeScript: a service of NestJS with `@Injectable()` alone', async () => {
    expect(
      await read({
        'sklep.ts': `import { Injectable } from '@nestjs/common';\n${SKLEP('', '@Injectable()\n')}`,
      }),
    ).toEqual(APART);
  });
  it('PHP: a private method under a comment that only documents it', async () => {
    expect(
      await read({
        'Sklep.php': PHP_SKLEP().replace(
          '  private function',
          '  /**\n   * @param array $p\n   * @return void\n   */\n  private function',
        ),
      }),
    ).toEqual(APART);
  });
  it('PHP: a private method beside a callable with a written name of another method', async () => {
    expect(
      await read({
        'Sklep.php': PHP_SKLEP(
          "public function init() { add_action('init', [$this, 'start']); }\n  public function start() {}",
        ),
        'b.php': '<?php\nfunction f() { return new Sklep(); }\n',
      }),
    ).toEqual(APART);
  });
});

// Builds packages/site/podglad.html: one file with the page, its script and the worker inside, so it also
// works saved on a disk. Run after changes here, in core/src or in connectors/src/report:
//   node packages/site/podglad/buduj.mjs          writes the page
//   node packages/site/podglad/buduj.mjs --check  fails when the page is not what would be written
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';
import { bezWww, loadConfig, render } from '../render.mjs';
import { naglowek, okruchy, stopka, znaki } from '../strony/wspolne.mjs';
import { typografia } from '../strony/typografia.mjs';
import { wycinek } from './wycinek.mjs';
import { spakuj } from './zasady.mjs';

const tu = dirname(fileURLToPath(import.meta.url));
const site = join(tu, '..');
/**
 * More than the other pages may have (they keep their limits), for one reason: here finding more fields IS
 * the product, the rules and their words are most of what grows. It loads on this page only, and the page
 * must work as one file without a network, so nothing can be fetched later. The rules come in a short
 * notation (zasady.mjs) and the parts of the libraries that no scan uses are left out.
 * 120 KB since 2026-12-20: a blind test showed one personal column in four passing without a word, and the
 * vocabulary that repairs it is a third larger.
 * 128 KB since later that day: the 8 KB take 0.02 s more on a slow 4G and 0.1 s on 3G (processor six times slower), and the
 * first text appears as early as before. Not a compressed block of its own: as text in the page it would be no shorter.
 */
export const LIMIT_GZIP = 128 * 1024;

/** Types of zod that no schema here uses. A schema that starts to use one fails as soon as it is loaded. */
const ZOD_NIEUZYWANE =
  'BigInt Date Symbol Undefined Null Any Void DiscriminatedUnion Intersection Tuple Map Set Function Lazy NativeEnum Promise Catch NaN Branded Pipeline Readonly'.split(
    ' ',
  );
/** The same for the checks of a string: `z.string().email()` would fail there with "not a function". */
const ZOD_NAPISY =
  'email emoji uuid nanoid cuid cuid2 ulid url endsWith includes toLowerCase toUpperCase base64 base64url jwt ip cidr datetime date time duration'.split(
    ' ',
  );
/** Ways to make a new schema out of another one. */
const ZOD_PRZEROBKI =
  'strip passthrough extend merge setKey catchall pick omit deepPartial partial required keyof brand catch pipe readonly promise and extract exclude refinement nullish isOptional isNullable describe'.split(
    ' ',
  );
/** A method of a class in a library, by its name. A build that does not find it stops. */
function bezMetod(tekst, nazwy, gdzie) {
  for (const n of nazwy) {
    const wzor = new RegExp(
      `^ {4}(?:static |async )*${n}\\([^\\n]*\\) \\{[\\s\\S]*?^ {4}\\}$`,
      'm',
    );
    if (!wzor.test(tekst))
      throw new Error(`${gdzie} has no "${n}" where it was: look at buduj.mjs`);
    tekst = tekst.replace(wzor, '');
  }
  return tekst;
}
/** Methods of `yaml` that build or change a document. The page reads documents and lets them go. */
const YAML_ZMIANY = {
  'doc/Document.js':
    'clone add addIn createAlias createNode createPair delete deleteIn get getIn has hasIn set setIn toString',
  'nodes/Collection.js': 'clone addIn deleteIn getIn hasIn setIn',
  'doc/directives.js': 'clone toString',
  'nodes/YAMLSeq.js': 'delete set from',
  'nodes/YAMLMap.js': 'from',
  'nodes/Pair.js': 'clone toString',
  'nodes/Node.js': 'clone',
  'nodes/Alias.js': 'toString',
};
function zodBezNieuzywanych(tekst) {
  for (const n of ZOD_NIEUZYWANE) {
    const klasa = new RegExp(`^export class Zod${n} extends ZodType \\{[\\s\\S]*?^\\}$`, 'm');
    if (!klasa.test(tekst)) throw new Error(`zod has no Zod${n} where it was: look at buduj.mjs`);
    tekst = tekst
      .replace(klasa, `export class Zod${n} {}`)
      .replace(new RegExp(`^Zod${n}\\.create = [\\s\\S]*?^\\};$`, 'm'), '');
  }
  const metoda = (n) => [n, `^ {4}${n}\\([^\\n]*\\) \\{[\\s\\S]*?^ {4}\\}$`];
  const sprawdzenie = (n) => [
    n,
    `^ {12}else if \\(check\\.kind === "${n}"\\) \\{[\\s\\S]*?^ {12}\\}$`,
  ];
  for (const [n, czesc] of [
    ...ZOD_NAPISY.flatMap((x) => [sprawdzenie(x), metoda(x)]),
    ...ZOD_PRZEROBKI.map(metoda),
  ]) {
    const wzor = new RegExp(czesc, 'm');
    if (!wzor.test(tekst)) throw new Error(`zod has no "${n}" where it was: look at buduj.mjs`);
    tekst = tekst.replace(wzor, '');
  }
  // every schema here is checked at once; the ways for promises would double the code of each type
  const nigdy = tekst.split('ctx.common.async').length - 1;
  if (nigdy < 8) throw new Error('zod asks for "async" in another way: look at buduj.mjs');
  tekst = bezMetod(
    tekst
      .replace(/\bctx\.common\.async\b/g, 'false')
      .replace(/^ {8}this\.(?:spa|parseAsync|safeParseAsync) = .*$/gm, ''),
    ['_parseAsync', '"~validate"', 'parseAsync', 'safeParseAsync'],
    'zod',
  );
  // what a string was checked for, asked afterwards: nobody asks
  tekst = tekst.replace(/^ {4}get is(?!Int|Finite)\w+\(\) \{[\s\S]*?^ {4}\}$/gm, '');
  // the constructor of ZodType ties its methods to the object
  for (const n of ZOD_PRZEROBKI)
    tekst = tekst.replace(new RegExp(`^ {8}this\\.${n} = this\\.${n}\\.bind\\(this\\);$`, 'm'), '');
  return tekst;
}

// esbuild comes with vitest, so the page needs no dependency of its own
const zGlownego = createRequire(join(site, '../../package.json'));
const zVitest = createRequire(zGlownego.resolve('vitest/package.json'));
const esbuild = createRequire(zVitest.resolve('vite/package.json'))('esbuild');

const zamienniki = {
  name: 'zamienniki',
  setup(b) {
    b.onResolve({ filter: /^node:(fs|path|crypto)$/ }, (a) => ({
      path: join(tu, 'zamiast', `${a.path.slice(5)}.js`),
    }));
    // the page does not analyse code, so it takes the section `flows` as it is; `stonekeep` checks it
    b.onLoad({ filter: /[\\/]core[\\/]src[\\/]flows[\\/]config\.ts$/ }, () => ({
      contents: "import * as z from 'zod';\nexport const flowsConfigSchema = z.unknown();",
      loader: 'ts',
    }));
    // `import { z }` drags every type of zod along; a namespace import takes what is used
    b.onLoad({ filter: /[\\/](core|connectors)[\\/]src[\\/].*\.ts$/ }, (a) => ({
      contents: readFileSync(a.path, 'utf8').replace(
        /^import \{ z \} from 'zod';$/m,
        "import * as z from 'zod';",
      ),
      loader: 'ts',
    }));
    // an error of zod as a tree or as lists: the messages here are made from its issues
    b.onLoad({ filter: /[\\/]zod[\\/]v3[\\/]ZodError\.js$/ }, (a) => ({
      contents: bezMetod(readFileSync(a.path, 'utf8'), ['format', 'assert', 'flatten'], 'ZodError'),
      loader: 'js',
    }));
    b.onLoad({ filter: /[\\/]zod[\\/]v3[\\/]types\.js$/ }, (a) => ({
      contents: zodBezNieuzywanych(readFileSync(a.path, 'utf8')),
      loader: 'js',
    }));
    b.onResolve(
      { filter: /\/stringify(Collection|Document|Number|Pair|String)?\.js$/ },
      ({ importer }) =>
        /[\\/]yaml[\\/]browser[\\/]/.test(importer)
          ? { path: join(tu, 'zamiast/yaml-zapis.js') }
          : undefined,
    );
    // makes nodes out of values, for writing
    b.onLoad({ filter: /[\\/]yaml[\\/]browser[\\/]dist[\\/]doc[\\/]createNode\.js$/ }, () => ({
      contents: 'export const createNode = undefined;',
      loader: 'js',
    }));
    b.onLoad({ filter: /[\\/]yaml[\\/]browser[\\/]dist[\\/](?:doc|nodes)[\\/]\w+\.js$/ }, (a) => {
      const plik = a.path.split(/[\\/]/).slice(-2).join('/');
      return {
        contents: Object.hasOwn(YAML_ZMIANY, plik)
          ? bezMetod(readFileSync(a.path, 'utf8'), YAML_ZMIANY[plik].split(' '), plik)
          : readFileSync(a.path, 'utf8'),
        loader: 'js',
      };
    });
    // The merge key `<<` of YAML 1.1. The page reads YAML 1.2 with the core types only (zamiast/yaml-typy.js
    // refuses every other list of types), so no document on it has such a key: `isMergeKey` asks the list of
    // types for the merge type and never finds it.
    b.onLoad(
      { filter: /[\\/]yaml[\\/]browser[\\/]dist[\\/]schema[\\/]yaml-1\.1[\\/]merge\.js$/ },
      () => ({
        contents: 'export const isMergeKey = () => false; export const addMergeToJSMap = undefined;',
        loader: 'js',
      }),
    );
    // a walk through the tokens of a YAML file, for editors
    b.onLoad({ filter: /[\\/]yaml[\\/]browser[\\/]dist[\\/]parse[\\/]cst-visit\.js$/ }, () => ({
      contents: 'export const visit = undefined;',
      loader: 'js',
    }));
    b.onResolve({ filter: /\/tags\.js$/ }, ({ importer }) =>
      /[\\/]yaml[\\/]browser[\\/]/.test(importer)
        ? { path: join(tu, 'zamiast/yaml-typy.js') }
        : undefined,
    );
    // texts that no page shows: English error messages of zod and the descriptions of the rules
    b.onResolve({ filter: /\/locales\/en\.js$/ }, () => ({
      path: join(tu, 'zamiast/zod-en.js'),
    }));
    b.onLoad({ filter: /default-rules\.json$/ }, (a) => ({
      contents: JSON.stringify(spakuj(JSON.parse(readFileSync(a.path, 'utf8')))),
      loader: 'json',
    }));
    // ropa.ts is needed for one file name; a test compares it
    b.onResolve({ filter: /^\.\/ropa\.js$/ }, () => ({ path: join(tu, 'zamiast/ropa.js') }));
    // the page takes no file that is too large to parse
    b.onResolve({ filter: /^\.\/parsers\/marks\.js$/ }, () => ({
      path: join(tu, 'zamiast/znaki.js'),
    }));
    // schemas that only the program reads: the page tells them and names them (zamiast/czytniki.js)
    b.onResolve({ filter: /^\.\/parsers\/(?:php-migrations|doctrine|doctrine-xml|drizzle|mongoose|mongo-validator|dbt|python)\.js$/ }, () => ({
      path: join(tu, 'zamiast/czytniki.js'),
    }));
    b.onResolve({ filter: /^@stonekeep\/core$/ }, () => ({ path: join(tu, 'zamiast/rdzen.js') }));
  },
};

async function kod(wejscie, opcje) {
  const r = await esbuild.build({
    bundle: true,
    write: false,
    minify: true,
    format: 'iife',
    platform: 'browser',
    target: 'es2022',
    legalComments: 'none',
    charset: 'utf8',
    logLevel: 'error',
    entryPoints: [join(tu, wejscie)],
    ...opcje,
  });
  return r.outputFiles[0].text;
}

/** The worker alone, also for the comparison with the CLI. */
export const robotnik = () =>
  kod('robotnik.js', {
    plugins: [zamienniki],
    inject: [join(tu, 'zamiast/buffer.js')],
    // STONEKEEP_PAGE: the readers leave out what the page has no room for (see WHOLE in core/src)
    define: { 'import.meta.url': '"file:///core/src/rules.js"', STONEKEEP_PAGE: 'true' },
  });

const suma = (t) => `'sha256-${createHash('sha256').update(t).digest('base64')}'`;

export async function strona() {
  const worker = await robotnik();
  // The worker travels as the text of a function: readable in the source, and shorter than in quotes.
  const js = (await kod('ui.js', { define: { __ROBOTNIK__: '"@@robotnik@@"' } })).replace(
    /["'`]@@robotnik@@["'`]/,
    () => `(function(){${worker.trim()}}).toString().slice(11,-1)`,
  );
  // inside HTML a script must not hold its own end or the start of a comment, not even in a string
  const skrypt = js
    .trim()
    .replace(/<\/(script)/gi, '<\\/$1')
    .replace(/<!--/g, '<\\!--');
  // the sheet of all pages, then the rules of this one
  const arkusze = [join(site, 'wspolne.css'), join(tu, 'styl.css')];
  const css = await esbuild.transform(
    arkusze.map((a) => readFileSync(a, 'utf8')).join('\n'),
    {
      loader: 'css',
      minify: true,
    },
  );
  const konfiguracja = loadConfig(site);
  const wspolne = (html) =>
    render(html, konfiguracja)
      .replace(/<script>[\s\S]*<\/script>/, '')
      // saved on a disk "./" would open a folder, and index.html would be a second address of the home page
      .replace(/href="\.\/(?=["#])/g, `href="${konfiguracja.siteUrl}/`)
      .trim();
  const szablon = typografia(readFileSync(join(tu, 'strona.html'), 'utf8'));
  const czesci = {
    naglowek: wspolne(naglowek()),
    stopka: wspolne(stopka()),
    okruchy: wspolne(okruchy('Pliki w przeglądarce')),
  };
  // the words for the share picture, as on the other pages
  const ogalt = /<meta property="og:image:alt"[^>]*>/.exec(znaki('podglad.html'))[0];
  // the shared style also dresses pages with other parts: here only what this page has
  const styl = wycinek(
    css.code.trim(),
    [szablon, ...Object.values(czesci), readFileSync(join(tu, 'ui.js'), 'utf8')].join('\n'),
  );
  const pola = {
    adres: konfiguracja.siteUrl,
    ...czesci,
    ogalt,
    styl,
    skrypt,
    // Only this script and this style run. No address may be asked for anything, forms included.
    csp: [
      "default-src 'none'",
      `script-src ${suma(skrypt)}`,
      'worker-src blob:',
      `style-src ${suma(styl)}`,
      "img-src 'self'",
      "connect-src 'none'",
      "form-action 'none'",
      "base-uri 'none'",
    ].join('; '),
  };
  return szablon
    // it stands before the policy below, so the policy needs no word about it; on a disk it does nothing
    .replace('<head>', () => `<head>${bezWww(konfiguracja.siteUrl)}`)
    .replace(/<(style|script)>\s*(\[\[\w+\]\]);?\s*<\/\1>/g, '<$1>$2</$1>')
    .replace(/\[\[(\w+)\]\]/g, (_, k) => pola[k]);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const html = await strona();
  const cel = join(site, 'podglad.html');
  const gz = gzipSync(html).length;
  if (gz > LIMIT_GZIP) {
    process.stderr.write(`error: podglad.html has ${gz} B gzip, the limit is ${LIMIT_GZIP}\n`);
    process.exit(1);
  }
  if (!process.argv.includes('--check')) writeFileSync(cel, html);
  else if (!existsSync(cel) || readFileSync(cel, 'utf8') !== html) {
    process.stderr.write(
      'error: podglad.html is out of date. Run: node packages/site/podglad/buduj.mjs\n',
    );
    process.exit(1);
  }
  process.stdout.write(
    `podglad.html: ${Math.round(html.length / 1024)} KB, gzip ${(gz / 1024).toFixed(1)} KB\n`,
  );
}

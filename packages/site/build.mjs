// Builds the publishable site into packages/site/dist: fills the templates from config.js and writes
// robots.txt and sitemap.xml. Upload dist/ as-is to any static host.
//
//   node packages/site/build.mjs           real build; stops when a REQUIRED config field is empty
//   node packages/site/build.mjs --draft   preview build; allows empty fields and blocks indexing
import { createHash } from 'node:crypto';
import {
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { takePictures, loadConfig, pages, render, template, validate } from './render.mjs';
import { ubierz } from './strony/historia.mjs';
import { PORADNIKI } from './strony/poradnik.mjs';

const root = dirname(fileURLToPath(import.meta.url));
const out = join(root, 'dist');
const draft = process.argv.includes('--draft');

const cfg = loadConfig(root);
/**
 * Pages for the search engines and the day on which their CONTENT last changed, written by hand: a search engine uses the date
 * only while it proves true, and the day of a build says nothing. The policy takes its date from config.js.
 */
const ZMIENIONE = {
  '': '2026-12-29',
  'raport-przykladowy.html': '2026-12-28',
  'sprawdz-projekt.html': '2026-12-28',
  'start.html': '2026-12-28',
  'podglad.html': '2026-12-28',
  'jak-podlaczyc.html': '2026-12-28',
  'proba-krok-po-kroku.html': '2026-12-28',
  ...Object.fromEntries(Object.entries(PORADNIKI).map(([p, { zmieniono }]) => [p, zmieniono])),
};
const { errors, warnings } = validate(cfg);
for (const w of warnings) console.warn(`warning: ${w}`);
if (errors.length) {
  for (const e of errors) console[draft ? 'warn' : 'error'](`${draft ? 'warning' : 'error'}: ${e}`);
  if (!draft) {
    console.error(
      '\nFill these in packages/site/config.js, or run with --draft for a preview build.',
    );
    process.exit(1);
  }
}

const assets = [
  'wspolne.css',
  // the example of the protocol: for the customer, on request, for the firm
  'protokol-stonekeep.pdf',
  'porownanie.pdf',
  'protokol-pelny.pdf',
  'baza.css',
  'proba.css',
  'baza.js',
  'przekroj.css',
  'przekroj-mobile.css',
  'blok1.css',
  'przekroj.js',
  'blok1.js',
  'blok1-dane.js',
  'plyta.css',
  'zegar.js',
  'znak.svg',
  'znak-192.png',
  'znak-512.png',
  'znak-180.png',
  'og-przekroj.png',
  // og-przekroj.png and og-baza.png: links that people shared before still ask for them
  'og-baza.png',
  'og-cwiczenie.png',
  // every fine behind the sum in the first block, to be added up again by anybody
  'kary-uodo-2019-2025.csv',
  // the picture of links shared before the new top
  'og-glowna.png',
  'og-sprawdz.png',
  'og-usuwanie.png',
  'og-test-kopii.png',
  'og-kopie.png',
  'og-ankieta.png',
  'og-wspolny.png',
  'schemat-kopia-szeroki.svg',
  'schemat-kopia-waski.svg',
  'znak.webmanifest',
];
// Only the fonts the stylesheet asks for, with their licences. fonts/fonts.css and the file names of the
// previous site (style.css, main.js, og.png, favicon.svg, icon-*.png, site.webmanifest) are never built:
// older pages that live only in the bucket still use them, and a release must not overwrite them.
assets.push(
  ...new Set(
    [
      ...readFileSync(join(root, 'przekroj.css'), 'utf8').matchAll(
        /url\((fonts\/[\w-]+\.woff2)\)/g,
      ),
    ].map((m) => m[1]),
  ),
  'fonts/OFL-Jost.txt',
);
// Static pages of the simulation, made with: node examples/sklep-wisla/demo.mjs --out packages/site/przyklad
// The files in przyklad/raport stay byte for byte as they are: their manifest lists their checksums.
assets.push('przyklad');
// Where to report a hole in the program or the site (RFC 9116). Its date ends in November 2027 and has to be renewed before.
assets.push('.well-known/security.txt');
// One finished file with the hash of its script in its CSP: copied as it is, never filled as a template.
assets.push('podglad.html');
// Scripts of the page tools, stills and the scene: only what a browser loads, no notes or test files.
const inside = (dir, types) =>
  existsSync(join(root, dir))
    ? readdirSync(join(root, dir))
        .filter((f) => types.some((t) => f.endsWith(t)))
        .map((f) => `${dir}/${f}`)
    : [];
const scripts = inside('skrypty', ['.js']);
const stills = inside('kadry', ['.webp', '.jpg']);
const scene = inside('scena', ['.js', '.bin', '.webp', '.avif']);
const dolFiles = [...inside('dol', ['.js', '.css']), ...inside('kadry/dol', ['.webp', '.png'])];
assets.push(...scripts, ...stills, ...scene, ...dolFiles);
if (cfg.founder?.photo) assets.push(cfg.founder.photo);

rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
// Pictures that come later: see render.mjs.
const pictures = (text) => takePictures(root, text);
// Cache busting: assets keep their names but pages ask for `name?v=<content hash>`, so a new deploy is
// picked up at once even by browsers that still hold the previous file in their cache.
const versioned = ['wspolne.css', 'baza.css', 'proba.css', 'baza.js', 'przekroj.css', 'przekroj-mobile.css', 'blok1.css', 'plyta.css', 'przekroj.js', ...scripts, ...stills, ...dolFiles.filter((f) => f.endsWith('.css'))];
// The entry script hands its own version to the modules it loads, so it stands for all of them.
const modules = [
  'przekroj.js',
  'blok1.js',
  'blok1-dane.js',
  'zegar.js',
  ...scene,
];
const hash = (f) => {
  const sum = createHash('sha256');
  for (const part of f === 'przekroj.js' ? modules : [f])
    sum.update(part.endsWith('.css') ? pictures(readFileSync(join(root, part), 'utf8')) : readFileSync(join(root, part)));
  return sum.digest('hex').slice(0, 10);
};
const bust = (html) =>
  versioned.reduce(
    (h, f) =>
      h.replace(
        new RegExp(`(["'\\s,(]\\/?)${f.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')}(?=["'\\s,)])`, 'g'),
        `$1${f}?v=${hash(f)}`,
      ),
    html,
  );
// The home page carries its styles inside, the shared sheet and its own as one: one request less before the first paint on a
// slow phone. The files stay in dist: the other pages link the shared one.
const inline = (html) =>
  html.replace(/(?:<link rel="stylesheet" href="(?:wspolne|baza)\.css" \/>\s*)+/g, (linki) => {
    const css = [...linki.matchAll(/href="([\w.]+)"/g)].map(([, f]) => readFileSync(join(root, f), 'utf8')).join('\n');
    return `<style>${css
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/\s*\n\s*/g, '\n')
      .trim()}</style>\n`;
  });
for (const page of pages) {
  const html = render(pictures(template(root, page)), cfg);
  writeFileSync(join(out, page), bust(page === 'index.html' ? inline(html) : html));
}
for (const a of assets) {
  if (!existsSync(join(root, a))) {
    console.error(`error: missing ${a}`);
    process.exit(1);
  }
  mkdirSync(dirname(join(out, a)), { recursive: true });
  if (a.startsWith('dol/') && a.endsWith('.css'))
    // the comments stay in the source, a phone does not download them
    writeFileSync(
      join(out, a),
      pictures(readFileSync(join(root, a), 'utf8'))
        .replace(/\/\*[\s\S]*?\*\//g, '')
        .replace(/\n\s*/g, '\n')
        .trim(),
    );
  else cpSync(join(root, a), join(out, a), { recursive: true });
}

// Static imports between the modules get the same version as the entry script (dynamic ones pass it on
// themselves), so a cached module of an older release is never mixed with a new one.
for (const m of [...modules, 'skrypty/plyta.js']) {
  const file = join(out, m);
  if (!m.endsWith('.js')) continue;
  const code = readFileSync(file, 'utf8');
  writeFileSync(
    file,
    code.replace(/(\bfrom\s*['"]\.{1,2}\/[^'"?]+\.js)(['"])/g, `$1?v=${hash('przekroj.js')}$2`),
  );
}

const example = join(out, 'przyklad', 'index.html');
const pendingNote = cfg.release?.pending
  ? ' Pokazuje następną wersję Stonekeep, której nie ma jeszcze w npm.'
  : '';
// The page comes from the demo as it is; strony/historia.mjs gives it the head, the footer and the sheet of its neighbours.
const marked = render(ubierz(readFileSync(example, 'utf8'), { uwaga: pendingNote }), cfg).replace(
  '../wspolne.css"',
  `../wspolne.css?v=${hash('wspolne.css')}"`,
);
writeFileSync(example, marked);

const base = cfg.siteUrl ?? '';
writeFileSync(
  join(out, 'robots.txt'),
  draft
    ? 'User-agent: *\nDisallow: /\n'
    : `User-agent: *\nDisallow: /przyklad/raport/\nDisallow: /protokol-stonekeep.pdf\nDisallow: /porownanie.pdf\nDisallow: /protokol-pelny.pdf\nAllow: /\n\nSitemap: ${base}/sitemap.xml\n`,
);
writeFileSync(
  join(out, 'sitemap.xml'),
  `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${Object.entries({ ...ZMIENIONE, 'polityka-prywatnosci.html': cfg.privacy?.updated })
  .map(([p, dzien]) => `  <url><loc>${base}/${p}</loc><lastmod>${dzien}</lastmod></url>`)
  .join('\n')}
</urlset>
`,
);
if (draft) {
  // belt and braces: a draft must never be indexed even if robots.txt is ignored
  for (const page of pages) {
    const p = join(out, page);
    writeFileSync(
      p,
      readFileSync(p, 'utf8').replace(
        '<head>',
        '<head>\n    <meta name="robots" content="noindex" />',
      ),
    );
  }
}
console.log(`Built ${draft ? 'DRAFT ' : ''}site in ${out}`);

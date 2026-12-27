// Static checks of the promo site: no browser, no network.
//
//   node --test packages/site/test/static.test.mjs
//   STONEKEEP_SITE_SRC=<folder> node --test packages/site/test/static.test.mjs   checks another copy
//
// The site is copied to a temporary folder and built there with build.mjs, so the shared
// packages/site/dist is never touched. The checks read the built files and never fetch anything.
import {
  cpSync,
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { gzipSync } from 'node:zlib';
import { dirname, join, posix, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { after, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { buildCopy } from './build-copy.mjs';
import { sprawdz } from './inwentarz.mjs';
import { STANY } from './selektory.mjs';
import { KADRY, WYSOKIE } from '../blok1-dane.js';

const here = dirname(fileURLToPath(import.meta.url));
const SRC = resolve(process.env.STONEKEEP_SITE_SRC ?? join(here, '..'));

// Built in a temporary copy (see build-copy.mjs); the shared packages/site/dist is not touched.
// STONEKEEP_SITE_DIST=<folder> checks a ready build instead (a deployed copy, for one).
const given = process.env.STONEKEEP_SITE_DIST && resolve(process.env.STONEKEEP_SITE_DIST);
const { dist, cfg, cleanup } = given
  ? { dist: given, cfg: { siteUrl: 'https://stonekeep.pl' }, cleanup: () => {} }
  : await buildCopy(SRC);
after(cleanup);
const siteUrl = cfg.siteUrl;
const siteOrigin = new URL(siteUrl).origin;

import { allEls, bezKomentarzy, classes, dopokad, norm, parse, rawText, textOf } from './html.mjs';

/* ---------- references and URLs ---------- */

// Classifies a reference: a local file in the build, a same-origin fragment, a skipped scheme,
// or an external URL. Same-origin absolute URLs (canonical, og:image) count as local.
function classify(ref) {
  const v = ref.trim();
  if (/^(mailto|tel|data):/i.test(v)) return { kind: 'skip' };
  if (v.startsWith('#')) return { kind: 'fragment', path: '', fragment: v.slice(1) };
  if (/^(?:[a-z][a-z0-9+.-]*:|\/\/)/i.test(v)) {
    const u = new URL(v.startsWith('//') ? `https:${v}` : v);
    if (u.origin === siteOrigin) return classify(u.pathname + u.search + u.hash);
    return {
      kind: 'external',
      url: v,
      protocol: v.startsWith('//') ? 'protocol-relative' : u.protocol,
    };
  }
  const [beforeHash, fragment = ''] = v.split('#');
  const path = beforeHash.split('?')[0];
  return { kind: 'local', path: decodeURIComponent(path), fragment };
}
// Path inside dist for a local reference, relative to the folder of the referencing file.
function distPath(path, baseDir = '') {
  const rel = path.startsWith('/')
    ? posix.normalize(path.slice(1) || '.')
    : posix.normalize(posix.join(baseDir, path));
  const full = rel.endsWith('/') || rel === '.' || rel === '' ? posix.join(rel, 'index.html') : rel;
  return full;
}
const isFile = (rel) => {
  if (rel.startsWith('..')) return false;
  const p = join(dist, ...rel.split('/'));
  return existsSync(p) && statSync(p).isFile();
};

function collectRefs(doc) {
  const refs = [];
  for (const el of allEls(doc)) {
    const at = el.attrs;
    if (el.tag === 'a' && at.href !== undefined) refs.push({ el, kind: 'link', value: at.href });
    if (el.tag === 'link' && at.href !== undefined) {
      const canonical = /\bcanonical\b/.test(at.rel ?? '');
      refs.push({ el, kind: canonical ? 'link' : 'resource', value: at.href });
    }
    if (at.src !== undefined) refs.push({ el, kind: 'resource', value: at.src });
    if (at.poster !== undefined) refs.push({ el, kind: 'resource', value: at.poster });
    if (at.srcset !== undefined) {
      for (const candidate of at.srcset.split(',')) {
        const url = candidate.trim().split(/\s+/)[0];
        if (url) refs.push({ el, kind: 'resource', value: url });
      }
    }
    if (el.tag === 'meta' && at.content !== undefined) {
      const key = at.property ?? at.name ?? '';
      if (key === 'og:url') refs.push({ el, kind: 'link', value: at.content });
      if (key === 'og:image' || key === 'twitter:image')
        refs.push({ el, kind: 'resource', value: at.content });
    }
  }
  return refs;
}

const PAGE_FILES = ['index.html', 'polityka-prywatnosci.html', 'start.html', 'podglad.html', 'demo.html', 'opinia.html'];
const pages = Object.fromEntries(
  PAGE_FILES.map((f) => [f, { html: readFileSync(join(dist, f), 'utf8') }]),
);
for (const f of PAGE_FILES) {
  pages[f].doc = parse(pages[f].html);
  pages[f].ids = allEls(pages[f].doc)
    .map((e) => e.attrs.id)
    .filter((v) => v !== undefined);
}
/** Pages that the others link into; their own contents are checked elsewhere. */
for (const f of ['raport-przykladowy.html', 'sprawdz-projekt.html'])
  pages[f] = {
    ids: allEls(parse(readFileSync(join(dist, f), 'utf8')))
      .map((e) => e.attrs.id)
      .filter((v) => v !== undefined),
  };
const idsOf = (file) => new Set(pages[file].ids);
const describeRef = (r) => `${r.el.tag} ${r.value}`;

/* ---------- checks on each page ---------- */

for (const file of PAGE_FILES) {
  const { html, doc } = pages[file];
  const refs = collectRefs(doc);

  describe(file, () => {
    it('declares lang="pl"', () => {
      const htmlEl = allEls(doc).find((e) => e.tag === 'html');
      assert.equal(htmlEl?.attrs.lang, 'pl');
    });

    it('every local href, src, srcset and og reference exists in the build', () => {
      const missing = [];
      for (const r of refs) {
        const c = classify(r.value);
        if (c.kind !== 'local') continue;
        const rel = distPath(c.path);
        if (!isFile(rel)) missing.push(`${describeRef(r)} -> ${rel}`);
      }
      assert.deepEqual(missing, []);
    });

    it('every #anchor points to an id that exists (same page or target page)', () => {
      const broken = [];
      for (const r of refs) {
        if (r.kind !== 'link') continue;
        const c = classify(r.value);
        if (c.kind === 'fragment') {
          if (!c.fragment) broken.push(`${describeRef(r)}: empty fragment`);
          else if (!idsOf(file).has(c.fragment))
            broken.push(`${describeRef(r)}: no id on this page`);
        } else if (c.kind === 'local' && c.fragment) {
          const target = distPath(c.path);
          if (!Object.hasOwn(pages, target))
            broken.push(`${describeRef(r)}: fragment on a non-page`);
          else if (!idsOf(target).has(c.fragment))
            broken.push(`${describeRef(r)}: no id on ${target}`);
        }
      }
      assert.deepEqual(broken, []);
    });

    it('ids are non-empty and unique', () => {
      const ids = pages[file].ids;
      const dup = ids.filter((id, i) => ids.indexOf(id) !== i);
      const empty = ids.filter((id) => id.trim() === '');
      assert.deepEqual([...new Set(dup)], []);
      assert.deepEqual(empty, []);
    });

    it('external links use https and rel="noopener"', () => {
      const bad = [];
      for (const r of refs) {
        if (r.kind !== 'link' || r.el.tag !== 'a') continue;
        const c = classify(r.value);
        if (c.kind !== 'external') continue;
        if (c.protocol !== 'https:') bad.push(`${r.value}: protocol ${c.protocol}`);
        const rel = (r.el.attrs.rel ?? '').split(/\s+/);
        if (!rel.includes('noopener')) bad.push(`${r.value}: missing rel="noopener"`);
      }
      assert.deepEqual(bad, []);
    });

    it('no link element or meta points to a foreign origin', () => {
      const bad = refs
        .filter((r) => r.kind === 'link' && r.el.tag !== 'a')
        .filter((r) => classify(r.value).kind === 'external')
        .map(describeRef);
      assert.deepEqual(bad, []);
    });

    it('rendering needs no request to a foreign origin (stylesheets, scripts, fonts, images)', () => {
      const foreign = refs
        .filter((r) => r.kind === 'resource')
        .filter((r) => classify(r.value).kind === 'external')
        .map(describeRef);
      assert.deepEqual(foreign, []);
    });

    it('has exactly one h1, and no heading skips a level', () => {
      const headings = allEls(doc).filter((e) => /^h[1-6]$/.test(e.tag));
      const levels = headings.map((e) => Number(e.tag[1]));
      assert.equal(levels.filter((l) => l === 1).length, 1, 'exactly one h1');
      assert.equal(levels[0], 1, 'the first heading is h1');
      const skips = [];
      for (let i = 1; i < levels.length; i++) {
        if (levels[i] > levels[i - 1] + 1) {
          skips.push(
            `h${levels[i - 1]} -> h${levels[i]}: "${norm(textOf(headings[i])).slice(0, 60)}"`,
          );
        }
      }
      assert.deepEqual(skips, []);
    });

    it('every input, select and textarea has a label', () => {
      const els = allEls(doc);
      const labels = els.filter((e) => e.tag === 'label');
      const labelFor = new Set(labels.map((l) => l.attrs.for).filter(Boolean));
      const controls = els.filter(
        (e) =>
          (e.tag === 'input' &&
            !['hidden', 'submit', 'button', 'reset', 'image'].includes(e.attrs.type ?? 'text')) ||
          e.tag === 'select' ||
          e.tag === 'textarea',
      );
      const unlabelled = controls.filter((e) => {
        if (e.attrs.id && labelFor.has(e.attrs.id)) return false;
        if (e.attrs['aria-label'] || e.attrs['aria-labelledby']) return false;
        for (let p = e.parent; p; p = p.parent) if (p.tag === 'label') return false;
        return true;
      });
      assert.deepEqual(
        unlabelled.map((e) => `${e.tag}#${e.attrs.id ?? e.attrs.name ?? '?'}`),
        [],
      );
    });

    it('every img has an alt attribute', () => {
      const bad = allEls(doc).filter((e) => e.tag === 'img' && e.attrs.alt === undefined);
      assert.deepEqual(
        bad.map((e) => e.attrs.src),
        [],
      );
    });

    it('every button and link has an accessible name', () => {
      const bad = allEls(doc)
        .filter((e) => e.tag === 'button' || (e.tag === 'a' && e.attrs.href !== undefined))
        .filter((e) => {
          const name = e.attrs['aria-label'] ?? norm(textOf(e, true));
          return name.trim() === '';
        })
        .map((e) => `${e.tag} ${e.attrs.href ?? e.attrs.class ?? ''}`);
      assert.deepEqual(bad, []);
    });

    it('no template leftovers ({{...}}, <!--if, <!--jsonld)', () => {
      const leftovers = [];
      // the script of podglad.html may hold two braces in a row: a leftover has a name between them
      if (/\{\{[^{}\n]{0,60}\}\}/.test(html)) leftovers.push('{{');
      if (/<!--\s*\/?if:/.test(html)) leftovers.push('<!--if');
      if (html.includes('<!--jsonld')) leftovers.push('<!--jsonld');
      // parts that render.mjs puts in: the style, the head, the foot, the joints, the lower page
      const part = /<!--(?:strony|dol|jest|brak):[\w:-]+-->/.exec(html);
      if (part) leftovers.push(part[0]);
      const visible = norm(textOf(doc));
      if (/\bundefined\b|\[object Object\]/.test(visible)) leftovers.push('undefined in text');
      assert.deepEqual(leftovers, []);
    });
  });
}

/* ---------- index page: metadata, structured data, FAQ ---------- */

describe('index.html metadata and structured data', () => {
  const { doc, html } = pages['index.html'];
  const meta = (name) =>
    allEls(doc).find(
      (e) => e.tag === 'meta' && (e.attrs.name === name || e.attrs.property === name),
    );
  const canonicalOf = (file) =>
    allEls(pages[file].doc).find((e) => e.tag === 'link' && /\bcanonical\b/.test(e.attrs.rel ?? ''))
      ?.attrs.href;

  it('config.siteUrl is an https origin with no trailing slash', () => {
    assert.match(siteUrl, /^https:\/\/[^\s/]+$/);
  });

  it('canonical link and og:url agree with config.siteUrl', () => {
    assert.equal(canonicalOf('index.html'), `${siteUrl}/`);
    assert.equal(canonicalOf('polityka-prywatnosci.html'), `${siteUrl}/polityka-prywatnosci.html`);
    assert.equal(meta('og:url')?.attrs.content, `${siteUrl}/`);
  });

  it('og:image and twitter card point at the site origin', () => {
    assert.equal(meta('og:image')?.attrs.content, `${siteUrl}/og-baza.png`);
    assert.ok(statSync(join(dist, 'og-baza.png')).size <= 150 * 1024, 'the picture of a shared link is at most 150 KB');
    assert.equal(meta('twitter:card')?.attrs.content, 'summary_large_image');
  });

  it('sitemap.xml lists exactly the built pages with config.siteUrl', () => {
    const xml = readFileSync(join(dist, 'sitemap.xml'), 'utf8');
    const locs = [...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]).sort();
    assert.deepEqual(
      locs,
      [
        '',
        'podglad.html',
        'polityka-prywatnosci.html',
        'raport-przykladowy.html',
        'sprawdz-projekt.html',
        'start.html',
      ]
        .map((p) => `${siteUrl}/${p}`)
        .sort(),
    );
    for (const loc of locs) assert.ok(loc.startsWith(`${siteUrl}/`));
  });

  it('robots.txt points at the sitemap and does not block the site', () => {
    const txt = readFileSync(join(dist, 'robots.txt'), 'utf8');
    assert.match(
      txt,
      new RegExp(`^Sitemap: ${siteUrl.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}/sitemap\\.xml$`, 'm'),
    );
    assert.doesNotMatch(txt, /^Disallow: \/$/m);
  });

  it('google-site-verification meta is in the head and not empty', () => {
    const head = allEls(doc).find((e) => e.tag === 'head');
    const tag = head
      ? allEls(head).find((e) => e.tag === 'meta' && e.attrs.name === 'google-site-verification')
      : undefined;
    assert.ok(tag, 'meta missing from head');
    assert.ok(tag.attrs.content?.trim(), 'empty content');
  });

  it('JSON-LD parses and the FAQPage equals the visible FAQ', () => {
    const blocks = allEls(doc).filter(
      (e) => e.tag === 'script' && e.attrs.type === 'application/ld+json',
    );
    assert.equal(blocks.length, 1, 'one JSON-LD block');
    const data = JSON.parse(rawText(blocks[0]));
    const graph = data['@graph'];
    assert.ok(Array.isArray(graph), '@graph is an array');

    const org = graph.find((n) => n['@type'] === 'Organization');
    const app = graph.find((n) => n['@type'] === 'SoftwareApplication');
    assert.equal(org?.url, `${siteUrl}/`);
    assert.equal(app?.url, `${siteUrl}/`);

    const faqPage = graph.find((n) => n['@type'] === 'FAQPage');
    assert.ok(faqPage, 'FAQPage missing');
    const structured = faqPage.mainEntity.map((q) => ({
      q: norm(q.name),
      a: norm(q.acceptedAnswer.text),
    }));
    const visible = allEls(doc)
      .filter((e) => e.tag === 'details' && classes(e).includes('faq-item'))
      .map((d) => ({
        q: norm(textOf(allEls(d).find((e) => e.tag === 'summary'))),
        a: norm(textOf(allEls(d).find((e) => classes(e).includes('faq-a')))),
      }));
    assert.ok(visible.length > 0, 'no visible FAQ items');
    assert.deepEqual(structured, visible);
  });

  it('JSON-LD carries no forbidden element (no raw "<" or "{{")', () => {
    const block = allEls(doc).find(
      (e) => e.tag === 'script' && e.attrs.type === 'application/ld+json',
    );
    assert.ok(!/<\/?script/i.test(rawText(block)));
    assert.ok(!rawText(block).includes('{{'));
  });

  it('the page only has the form control it needs (no hidden third-party form)', () => {
    assert.equal(allEls(doc).filter((e) => e.tag === 'form').length, 1);
    assert.ok(html.includes('id="demoForm"'));
  });
});

/* ---------- assets ---------- */

function walk(dir, out = []) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, entry.name);
    if (entry.isDirectory()) walk(p, out);
    else out.push(p);
  }
  return out;
}
const relToDist = (abs) => relative(dist, abs).split(/[\\/]/).join('/');
const cssFiles = walk(dist).filter((p) => p.endsWith('.css'));
const scriptFiles = walk(dist).filter((p) => p.endsWith('.js'));

describe('assets', () => {
  it('every url() and @import in CSS is local and exists', () => {
    const bad = [];
    for (const file of cssFiles) {
      const css = readFileSync(file, 'utf8');
      const base = posix.dirname(relToDist(file));
      const refs = [
        ...css.matchAll(/url\(\s*(['"]?)([^'")\s]+)\1\s*\)/g),
        ...css.matchAll(/@import\s+(?:url\()?\s*(['"])([^'"]+)\1/g),
      ].map((m) => m[2]);
      for (const ref of refs) {
        if (ref.startsWith('data:')) continue;
        const c = classify(ref);
        if (c.kind === 'external') bad.push(`${relToDist(file)}: ${ref}`);
        else if (c.kind === 'local' && !isFile(distPath(c.path, base)))
          bad.push(`${relToDist(file)}: missing ${distPath(c.path, base)}`);
      }
    }
    assert.deepEqual(bad, []);
  });

  it('CSS is served from the site only (no external font or image host)', () => {
    const bad = [];
    for (const file of cssFiles) {
      const css = readFileSync(file, 'utf8');
      for (const m of css.matchAll(/https?:\/\/[^\s'")]+|\/\/[^\s'")]+/g))
        bad.push(`${relToDist(file)}: ${m[0]}`);
    }
    assert.deepEqual(bad, []);
  });

  it('no script has a hard-coded foreign origin (the form endpoint comes from config)', () => {
    const bad = [];
    for (const file of scriptFiles) {
      const js = readFileSync(file, 'utf8');
      // an XML namespace name is an identifier, not a request
      for (const m of js.matchAll(
        /https?:\/\/(?!www\.w3\.org\/(?:2000\/svg|1999\/xhtml))[^\s'"`)]+/g,
      ))
        bad.push(`${relToDist(file)}: ${m[0]}`);
    }
    assert.deepEqual(bad, []);
  });
});

/* ---------- commands that do not exist in 0.9.0 ---------- */

// While config.js has release.pending set, every visible mention of a command that is not in 0.9.0
// must sit in a block element whose text contains "w następnej wersji".
const UNRELEASED = [
  '--base',
  'report create',
  'retention plan',
  'breach-card',
  'flows',
  'zamowienia',
  'shop plan',
  'request-status',
  'policy',
];
const PHRASE = 'w następnej wersji';
const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const mentionRe = (cmd) => new RegExp(`(^|[^\\w-])${escapeRe(cmd)}(?![\\w-])`, 'i');

function nearestBlock(node) {
  for (let p = node.parent; p; p = p.parent) if (BLOCK.has(p.tag)) return p;
  return null;
}
function textNodes(node, out = []) {
  if (node.type === 'text') {
    if (!node.raw) out.push(node);
    return out;
  }
  if (node.tag === 'script' || node.tag === 'style') return out;
  for (const k of node.kids) textNodes(k, out);
  return out;
}

describe('the split slab', () => {
  it('is never static: its drawn layer is placed against it and would cover the headline', () => {
    for (const sheet of ['przekroj.css', 'przekroj-mobile.css', 'blok1.css', 'plyta.css', 'style.css']) {
      const css = readFileSync(join(here, '..', sheet), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
      for (const [, selectors, body] of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
        if (!/position:\s*static/.test(body)) continue;
        const slab = selectors.split(',').filter((s) => /\.plyta(?![\w-])[^\s>]*$/.test(s.trim()));
        assert.deepEqual(slab, [], sheet);
      }
    }
  });
});

describe('unreleased commands', () => {
  for (const file of PAGE_FILES) {
    it(`${file}: unreleased commands are marked "${PHRASE}"`, (t) => {
      if (!cfg.release?.pending) return t.skip('release.pending is not set in config.js');
      const { doc } = pages[file];
      const problems = [];
      for (const node of textNodes(doc)) {
        const value = norm(node.value);
        for (const cmd of UNRELEASED) {
          if (!mentionRe(cmd).test(value)) continue;
          const block = nearestBlock(node);
          if (!block) problem(cmd, 'outside any block element');
          else if (!norm(textOf(block)).toLowerCase().includes(PHRASE))
            problem(cmd, `block <${block.tag}> lacks the phrase`);
        }
      }
      for (const el of allEls(doc).filter(
        (e) => e.tag === 'meta' && e.attrs.content !== undefined,
      )) {
        for (const cmd of UNRELEASED)
          if (mentionRe(cmd).test(el.attrs.content)) problem(cmd, 'in a meta tag');
      }
      function problem(cmd, why) {
        problems.push(`"${cmd}": ${why}`);
      }
      assert.deepEqual(problems, []);
    });
  }
});

describe('the example pages', () => {
  // CloudFront serves index.html only for the root; a folder address would open the landing page.
  it('no page links to a folder, and every local link of the example names a file', () => {
    const problems = [];
    for (const file of ['index.html', 'polityka-prywatnosci.html', 'przyklad/index.html']) {
      const html = readFileSync(join(dist, file), 'utf8');
      for (const [, href] of html.matchAll(/href="([^"]*)"/g)) {
        if (/^(?:[a-z]+:|#)/i.test(href)) continue;
        const target = join(dist, dirname(file), href.replace(/[?#].*$/, ''));
        if (resolve(target) === resolve(dist)) continue; // the root is served
        if (!existsSync(target) || !statSync(target).isFile()) problems.push(`${file}: ${href}`);
      }
    }
    assert.deepEqual(problems, []);
  });

  it('links outside a sentence are 44 px high for a finger on every subpage', () => {
    for (const f of ['raport-przykladowy.html', 'sprawdz-projekt.html', 'demo.html', 'opinia.html'])
      assert.match(distText(f), /@media \(pointer:coarse\),\(max-width:63\.99em\)\{:is\(\.znak,\.stopka nav a,\.linki a\)\{[^}]*min-height:2\.75rem/, f);
  });

  it('the example report shows first what the published version does, and the next version only under the divider', async () => {
    const html = distText('raport-przykladowy.html');
    const [pierwszy, drugi] = html.slice(html.indexOf('<main')).split('Drugi przykład:');
    assert.ok(drugi, 'the divider');
    assert.match(pierwszy, /<h1[\s\S]*Jedno pole bez wpisu w mapie/);
    assert.match(pierwszy, /FAIL {2}Stonekeep check: 1 unmapped personal data field/);
    assert.match(pierwszy, /kod wyjścia 1/);
    assert.match(pierwszy, /href="sprawdz-projekt\.html"/);
    assert.doesNotMatch(pierwszy, /następnej wersji/);
    assert.match(drugi, /Sprawa otwarta/);
    // the rows are read from the first page, and the build stops when the page and the recording say different things
    const { kontrola } = await import('../strony/raport.mjs');
    const site = new URL('../', import.meta.url);
    const strona = readFileSync(new URL('index.html', site), 'utf8');
    const sciezka = JSON.parse(readFileSync(new URL('dol/dane/sciezka-pola.json', site), 'utf8'));
    assert.deepEqual(kontrola(strona, sciezka).pola.map((p) => p.brak), [true, false, false, false]);
    assert.throws(() => kontrola(strona.replace('class="brak"', 'class="jest"'), sciezka), /nie zgadzają się/);
  });

  it('the example says that it is a simulation', () => {
    const html = readFileSync(join(dist, 'przyklad/index.html'), 'utf8');
    assert.match(html, /SYMULACJA/);
    assert.match(html, /name="robots" content="noindex"/);
  });
});

/* ====================================================================================================
   The page "Przekrój": stills, files of the scene, ids, simulation marks, weights.
   ==================================================================================================== */

const idx = pages['index.html'];
const byId = (id) => allEls(idx.doc).find((e) => e.attrs.id === id);
const within = (root, fn) => allEls(root).filter(fn);
const distText = (rel) => readFileSync(join(dist, ...rel.split('/')), 'utf8');
const gz = (buf) => gzipSync(buf, { level: 6 }).length;
const kb = (n) => `${(n / 1024).toFixed(1)} KB`;

describe('the first block: one screen in the ordinary flow, as it stands in the HTML (no JavaScript needed)', () => {
  const sections = allEls(idx.doc).filter((e) => e.tag === 'section' && classes(e).includes('blok1'));
  const sec = sections[0];
  const wszystkie = allEls(idx.doc);
  const miejsce = (e) => wszystkie.indexOf(e);
  const plik = (adres) => adres.trim().split(/\s+/)[0].replace(/[?#].*$/, '');
  const obraz = (jaki) => within(sec, (e) => e.tag === 'img' && e.attrs['data-still'] === jaki);

  it('exactly one section.blok1 with one stage, an id and the headline as its name', () => {
    assert.equal(sections.length, 1);
    assert.equal(within(sec, (e) => e.attrs['data-scena-kadr'] !== undefined).length, 1);
    assert.ok(sec.attrs.id, 'the block needs an id');
    const nazwa = byId(sec.attrs['aria-labelledby']);
    assert.ok(nazwa, 'aria-labelledby names no element');
    assert.equal(nazwa.tag, 'h1');
    assert.ok(within(sec, (e) => e === nazwa).length === 1, 'the name of the block is its own headline');
  });

  it('the block starts as a still and carries nothing of a scrolled chapter', () => {
    assert.equal(sec.attrs['data-render'], 'still', 'the scene takes over only after a first render');
    for (const a of ['data-postep', 'data-akt', 'data-galaz', 'data-ruch', 'data-dlugosc'])
      assert.equal(sec.attrs[a], undefined, `${a} belonged to the chapter that was scrolled`);
    for (const k of ['rozdzial-sceny', 'akty', 'akt', 'pomin', 'przypis'])
      assert.deepEqual(
        wszystkie.filter((e) => classes(e).includes(k)).map((e) => e.tag),
        [],
        `.${k}`,
      );
    // the state of the event is written by scripts only: the page without script shows the open stone
    const html = wszystkie.find((e) => e.tag === 'html');
    assert.equal(html.attrs['data-pekniecie'], undefined);
    assert.ok(STANY.includes('czeka') && STANY.includes('bylo'));
  });

  it('two stills: the open stone is the picture of the page, the whole one lies over it only for the event', () => {
    const [otwarty, caly] = [obraz('otwarty'), obraz('caly')];
    assert.equal(within(sec, (e) => e.tag === 'img').length, 2, 'the block has two pictures and no third');
    assert.equal(otwarty.length, 1);
    assert.equal(caly.length, 1);
    assert.ok(miejsce(otwarty[0]) < miejsce(caly[0]), 'the open stone comes first: the whole one covers it');
    const o = otwarty[0].attrs;
    assert.ok(o.alt && o.alt.length > 40, 'the open stone says what is seen');
    assert.equal(o.fetchpriority, 'high', 'the picture of the page is fetched first');
    assert.equal(o.loading, undefined, 'the picture of the page is not lazy');
    assert.equal(caly[0].attrs.alt, '', 'the whole stone is a moment of the event, not a second picture to read');
    assert.equal(caly[0].attrs.loading, undefined, 'a lazy whole stone would show the open one first');
    for (const img of [otwarty[0], caly[0]]) {
      assert.match(img.attrs.width ?? '', /^\d+$/, 'width attribute (no layout shift)');
      assert.match(img.attrs.height ?? '', /^\d+$/, 'height attribute (no layout shift)');
      assert.equal(img.parent.tag, 'picture');
      assert.ok(isFile(plik(img.attrs.src)), img.attrs.src);
      for (const z of within(img.parent, (e) => e.tag === 'source')) {
        assert.ok(isFile(plik(z.attrs.srcset)), z.attrs.srcset);
        assert.match(z.attrs.width ?? '', /^\d+$/);
        assert.match(z.attrs.height ?? '', /^\d+$/);
        assert.ok(z.attrs.media, 'a source without a query would hide every one after it');
      }
    }
  });

  it('both stills come in the same compositions, the ones blok1-dane.js names, in its order and sizes', () => {
    const zrodla = (jaki) =>
      within(obraz(jaki)[0].parent, (e) => e.tag === 'source').map((z) => ({
        media: z.attrs.media,
        plik: plik(z.attrs.srcset),
        w: +z.attrs.width,
        h: +z.attrs.height,
      }));
    const waskie = [
      '(max-width: 63.99em) and (max-aspect-ratio: 8/17)',
      '(max-width: 34.99em), (max-width: 63.99em) and (min-height: 33.01em)',
    ];
    const szerokie = KADRY.filter((k) => k.media);
    const ostatni = KADRY.find((k) => !k.media);
    for (const jaki of ['otwarty', 'caly']) {
      const oczekiwane = [
        ...WYSOKIE.map((k, i) => ({ media: waskie[i], plik: `kadry/${jaki}-${k.nazwa}.webp`, w: k.W, h: k.H })),
        ...szerokie.map((k) => ({ media: k.media, plik: `kadry/${jaki}-${k.nazwa}.webp`, w: k.W, h: k.H })),
      ];
      const sa = zrodla(jaki);
      // with reduced motion and without scripts the whole stone is never shown: one transparent pixel stands for it, first in its picture
      if (jaki === 'caly') {
        assert.deepEqual(sa.shift(), {
          media: '(prefers-reduced-motion: reduce), (scripting: none)',
          plik: 'kadry/pusty.webp',
          w: 1,
          h: 1,
        });
        assert.ok(statSync(join(dist, 'kadry', 'pusty.webp')).size < 100);
      }
      assert.deepEqual(sa, oczekiwane, jaki);
      const img = obraz(jaki)[0].attrs;
      assert.equal(plik(img.src), `kadry/${jaki}-${ostatni.nazwa}.webp`);
      assert.deepEqual([+img.width, +img.height], [ostatni.W, ostatni.H]);
    }
    // nothing else of this kind lies in the build, and no still is heavier than a first picture may be
    const wBudowie = readdirSync(join(dist, 'kadry')).filter((f) => /^(caly|otwarty)-/.test(f));
    assert.equal(wBudowie.length, 2 * (WYSOKIE.length + KADRY.length));
    for (const f of wBudowie)
      assert.ok(statSync(join(dist, 'kadry', f)).size <= 45 * 1024, `${f} is heavier than 45 KB`);
  });

  it('no canvas in the HTML: the scene adds one, as decoration, and takes it away again', () => {
    assert.equal(within(sec, (e) => e.tag === 'canvas').length, 0);
    const kod = distText('blok1.js');
    assert.match(kod, /createElement\('canvas'\)/);
    assert.match(kod, /setAttribute\('aria-hidden', 'true'\)/);
    assert.match(kod, /tabIndex = -1/);
  });

  it('the words of the first screen, word for word and in document order', () => {
    const h1 = wszystkie.filter((e) => e.tag === 'h1');
    assert.equal(h1.length, 1);
    assert.equal(norm(textOf(h1[0])), 'Gdzie trafiają dane?');
    const zdanie = within(sec, (e) => e.tag === 'p' && classes(e).includes('zdanie'));
    assert.equal(zdanie.length, 1);
    assert.equal(
      norm(textOf(zdanie[0])),
      'Stonekeep czyta kod sklepu i pokazuje pola, których brakuje w mapie, czyli w spisie danych osobowych.',
    );
    const plyta = within(sec, (e) => classes(e).includes('plyta'));
    assert.equal(plyta.length, 1, 'one slab');
    const polowy = plyta[0].kids.filter((k) => k.type === 'el');
    assert.deepEqual(
      polowy.map((a) => [a.tag, norm(textOf(a)), a.attrs.href, a.attrs['data-cta']]),
      [
        ['a', 'Zobacz przykładowy raport', 'raport-przykladowy.html', 'hero-raport'],
        ['a', 'Sprawdź swój projekt', 'sprawdz-projekt.html', 'hero-sprawdz'],
      ],
      'the slab is two links and nothing else',
    );
    assert.ok(miejsce(h1[0]) < miejsce(zdanie[0]) && miejsce(zdanie[0]) < miejsce(plyta[0]));
    // nothing in the block has to be operated, waited for or skipped
    assert.deepEqual(
      within(sec, (e) => ['button', 'input', 'select', 'details', 'video'].includes(e.tag)).map((e) => e.tag),
      [],
    );
    assert.deepEqual(
      within(sec, (e) => e.attrs.hidden !== undefined || e.attrs.tabindex !== undefined).map((e) => e.tag),
      [],
    );
    assert.equal(
      within(sec, (e) => e.attrs['aria-hidden'] === 'true' && norm(textOf(e)) !== '').length,
      0,
      'no words of the block are kept from assistive technology',
    );
  });

  it('the slab is whole until the stone gives, and only where a script can break it', () => {
    const plyta = within(sec, (e) => classes(e).includes('plyta'))[0];
    assert.notEqual(plyta.attrs['data-plyta-cala'], undefined);
    // whoever sets it down takes it away: the controller with every state, the entry when nothing will play
    assert.match(distText('blok1.js'), /toggleAttribute\('data-plyta-cala', stan === 'czeka' \|\| stan === 'rysa'\)/);
    assert.equal((distText('przekroj.js').match(/removeAttribute\('data-plyta-cala'\)/g) ?? []).length, 2);
    assert.match(distText('skrypty/plyta.js'), /hasAttribute\('data-plyta-cala'\)/);
    // without plyta.js the halves are drawn by the page: they are joined only while the head says the event is to come
    assert.match(
      distText('blok1.css'),
      /html:is\(\[data-pekniecie='czeka'\], \[data-pekniecie='rysa'\]\) \.blok1 \.plyta > \*::before/,
    );
    assert.doesNotMatch(distText('blok1.css'), /\[data-plyta-cala\]/, 'the attribute alone must not change the page without script');
  });

  it('the head says before the first paint that the stone will break, and only with motion allowed', () => {
    const glowa = wszystkie.find((e) => e.tag === 'head');
    const skrypty = within(glowa, (e) => e.tag === 'script' && !e.attrs.src).map((e) => rawText(e));
    const ten = skrypty.filter((t) => t.includes("dataset.pekniecie = 'czeka'"));
    assert.equal(ten.length, 1);
    assert.match(ten[0], /prefers-reduced-motion: reduce[^\n]*\breturn\b/);
    assert.match(ten[0], /saveData/);
    assert.match(ten[0], /location\.hash\.length > 1[^\n]*\breturn\b/, 'a visitor sent to a section below is not shown an event above');
    // where the styles take the picture away, nothing waits for it: the same query in the head and in blok1.css
    assert.match(ten[0], /matchMedia\('\(max-width: 34\.99em\) and \(max-height: 33em\)'\)\.matches\) return;/);
    assert.match(
      distText('blok1.css'),
      /@media \(max-width: 34\.99em\) and \(max-height: 33em\) \{[\s\S]*?\.blok1 \.scena \{\s*display: none;/,
    );
    // every state the scripts write is one of the agreed ones
    const pisane = [...`${distText('blok1.js')}${distText('przekroj.js')}`.matchAll(/pisz\('([\w-]+)'\)/g)].map((m) => m[1]);
    assert.deepEqual([...new Set(pisane)].sort(), ['bylo', 'peka', 'rysa'], 'one event, three states, whoever draws it');
    assert.deepEqual(pisane.filter((st) => !STANY.includes(st)), []);
    for (const st of [...distText('blok1.css').matchAll(/data-pekniecie='([\w-]+)'/g)].map((m) => m[1]))
      assert.ok(STANY.includes(st), `blok1.css reads the state "${st}"`);
  });

  it('one screen, ordinary flow: no style and no script of the block holds or moves the page', () => {
    const css = distText('blok1.css');
    const regula = css.match(/^\.blok1 \{[^}]*\}/m)?.[0] ?? '';
    assert.match(regula, /\bheight: 100svh;/, 'the block is one window high');
    assert.doesNotMatch(regula, /position:\s*(sticky|fixed)/);
    assert.doesNotMatch(css, /position:\s*(sticky|fixed)/);
    assert.doesNotMatch(css, /(animation|scroll|view)-timeline|scroll-snap|overscroll-behavior/);
    assert.doesNotMatch(
      css,
      /(?:^|[\s;{])(?:min-|max-)?height:[^;]*\b(1[0-9][1-9]|1[1-9]\d|[2-9]\d\d|\d{4,})(svh|vh|dvh|lvh)\b/,
      'nothing in the block is higher than one window',
    );
    for (const f of ['blok1.js', 'blok1-dane.js']) {
      const kod = distText(f);
      assert.doesNotMatch(kod, /scrollTo\(|scrollBy\(|scrollIntoView\(|scrollTop\s*=|preventDefault\(/, f);
      assert.doesNotMatch(kod, /['"](wheel|touchmove|touchstart|keydown|scroll)['"]/, `${f} listens to the visitor's scrolling`);
    }
    // the event is time, not scroll: the numbers know no window position
    assert.doesNotMatch(distText('blok1-dane.js'), /scrollY|pageYOffset|document\.|window\./);
  });

  it('the second sentence follows in the ordinary flow and is where „Jak działa” leads', () => {
    const rodzenstwo = sec.parent.kids.filter((k) => k.type === 'el');
    const nastepna = rodzenstwo[rodzenstwo.indexOf(sec) + 1];
    assert.equal(nastepna.tag, 'section');
    assert.ok(classes(nastepna).includes('blok2'));
    assert.equal(nastepna.attrs.id, 'jak');
    const h2 = within(nastepna, (e) => e.tag === 'h2');
    assert.equal(h2.length, 1);
    assert.equal(norm(textOf(h2[0])), 'W kodzie przybyło jedno pole. W mapie nie przybyło nic.');
    assert.equal(nastepna.attrs['aria-labelledby'], h2[0].attrs.id);
    assert.equal(norm(textOf(nastepna)), norm(textOf(h2[0])), 'the band carries this one sentence only');
  });

  it('the warning about version 0.9.0 is ordinary, visible text in „Kto co robi”', () => {
    const uwagi = wszystkie.filter((e) => classes(e).includes('uwaga-wersji'));
    assert.equal(uwagi.length, 1);
    const u = uwagi[0];
    assert.equal(
      norm(textOf(u)),
      'Usuwania i eksportu z wersji 0.9.0 nie uruchamiaj na danych, które są Ci potrzebne: poprawiamy je w następnej wersji. Skan i kontrola nie dotykają bazy.',
    );
    let wZakresie = false;
    for (let n = u; n && n.tag !== '#root'; n = n.parent) {
      assert.equal(n.attrs.hidden, undefined, `<${n.tag}> around the warning is hidden`);
      assert.notEqual(n.attrs['aria-hidden'], 'true');
      assert.ok(!['details', 'dialog', 'template', 'noscript'].includes(n.tag), `the warning sits in <${n.tag}>`);
      if (n.attrs.id === 'zakres') wZakresie = true;
    }
    assert.ok(wZakresie, 'the warning stands in #zakres');
    // its styles make it louder, never quieter
    const regula = distText('blok1.css').match(/^\.uwaga-wersji \{[^}]*\}/m)?.[0] ?? '';
    assert.match(regula, /font-weight: 600/);
    assert.doesNotMatch(regula, /display:\s*none|visibility|opacity|font-size|clip/);
    for (const f of ['przekroj.css', 'przekroj-mobile.css', 'dol/dol.css', 'dol/telefon.css'])
      assert.doesNotMatch(distText(f), /uwaga-wersji/, `${f} restyles the warning`);
  });

  it('the anchors of the old chapter still lead somewhere: #jak, #zostaje, #rozdzial', () => {
    assert.equal(byId('rozdzial'), sec);
    assert.ok(classes(byId('jak')).includes('blok2'));
    const zostaje = byId('zostaje');
    assert.ok(zostaje);
    let n = zostaje;
    while (n && n.attrs.id !== 'zakres') n = n.parent;
    assert.ok(n, '#zostaje lies in „Kto co robi”, where the page says what stays with whom');
  });

  // Controls that do nothing without a script, and messages that are not true yet, start hidden.
  it('only script controls, form messages and the thank-you panel are hidden in the HTML', () => {
    const known = (e) =>
      classes(e).includes('js-tylko') ||
      e.attrs['data-dol-slady'] !== undefined || // the list of the visitor's own choices, filled and shown by dol/slady.js
      e.attrs['data-js-tylko'] !== undefined || // script-only controls and panels (dol/ATRYBUTY.md): the script unhides them
      classes(e).includes('err') ||
      classes(e).includes('p-inne') ||
      e.attrs['data-drukuj'] !== undefined ||
      e.attrs.id === 'formDone';
    const unexpected = allEls(idx.doc).filter((e) => e.attrs.hidden !== undefined && !known(e));
    assert.deepEqual(
      unexpected.map((e) => `${e.tag}#${e.attrs.id ?? ''}.${e.attrs.class ?? ''}`),
      [],
    );
  });

  it('the class "js" is set by a script, never in the HTML', () => {
    const htmlEl = allEls(idx.doc).find((e) => e.tag === 'html');
    assert.ok(!classes(htmlEl).includes('js'));
  });

  it('first frame: the title is real text and both actions are links', () => {
    const h1 = allEls(idx.doc).find((e) => e.tag === 'h1');
    assert.equal(norm(textOf(h1)), 'Gdzie trafiają dane?');
    const links = allEls(idx.doc)
      .filter((e) => e.tag === 'a')
      .map((e) => [norm(textOf(e)), e.attrs.href]);
    assert.ok(links.some(([t, h]) => t === 'Zobacz, jak to działa' && h === '#jak'));
    assert.ok(links.some(([t, h]) => t === 'Umów demo' && h === '#demo'));
  });

  it('nav links lead to ids that exist (no scene needed)', () => {
    for (const id of ['funkcje', 'zakres', 'jak', 'cennik', 'faq', 'demo']) {
      assert.ok(byId(id), `#${id}`);
      assert.ok(
        within(idx.doc, (e) => e.tag === 'a' && e.attrs.href === `#${id}`).length > 0,
        `no link to #${id}`,
      );
    }
  });
});

describe('inventory: nothing that must survive has disappeared (inwentarz.json)', () => {
  const inv = JSON.parse(readFileSync(join(here, 'inwentarz.json'), 'utf8'));
  it('the build contains every id, link, data-cta, form field, SEO tag, JSON-LD node, price, version mark and reservation', () => {
    assert.deepEqual(sprawdz(dist, inv), []);
  });
  it('the inventory itself is not empty (an empty list would prove nothing)', () => {
    assert.ok(inv.pages['index.html'].ids.length >= 20);
    assert.ok(inv.pages['index.html'].cta.length >= 20);
    assert.ok(inv.frazy.length >= 40);
    assert.ok(inv.pages['index.html'].form.fields.length >= 12);
  });
  it('it can fail: a copy without #zakres, without a data-cta and without a legal reservation is caught', () => {
    const work = mkdtempSync(join(tmpdir(), 'stonekeep-inv-'));
    try {
      cpSync(dist, work, { recursive: true });
      let html = readFileSync(join(work, 'index.html'), 'utf8');
      html = html
        .replaceAll('id="zakres"', 'id="x"')
        .replaceAll('data-cta="nav-github"', '')
        .replace(/nie\s+gwarantuje\s+zgodności/g, 'gwarantuje zgodność');
      writeFileSync(join(work, 'index.html'), html);
      const p = sprawdz(work, inv).join('\n');
      assert.match(p, /id #zakres/);
      assert.match(p, /data-cta nav-github/);
      assert.match(p, /nie gwarantuje zgodności z prawem/);
    } finally {
      rmSync(work, { recursive: true, force: true });
    }
  });
});

describe('the old site is not referenced', () => {
  // Old names stay in the production bucket for demo.html: a new release must neither use nor overwrite them.
  const OLD_FILES = [
    'style.css',
    'main.js',
    'og.png',
    'favicon.svg',
    'icon-192.png',
    'icon-512.png',
    'apple-touch-icon.png',
    'site.webmanifest',
  ];
  const OLD = [
    /(^|[^\w-])style\.css(?!\w)/,
    /(^|[^\w/-])main\.js/,
    /(^|["'(=/])img\//,
    /(^|["'(=/\s])(og|icon-192|icon-512|apple-touch-icon)\.png/,
    /(^|["'(=/\s])favicon\.svg/,
    /(^|["'(=/\s])site\.webmanifest/,
  ];
  const mine = ['index.html', 'polityka-prywatnosci.html', 'przekroj.css', 'przekroj-mobile.css'];
  const scripts = walk(dist)
    .map(relToDist)
    .filter((p) => p.endsWith('.js'));

  it('pages, CSS, scripts and the manifest name no old file (style.css, main.js, img/, og.png, favicon.svg, icon-*.png, apple-touch-icon.png, site.webmanifest)', () => {
    const bad = [];
    for (const f of [
      ...mine,
      ...scripts,
      ...walk(dist)
        .map(relToDist)
        .filter((p) => p.endsWith('.webmanifest')),
    ]) {
      // a comment may say what was left behind; only code and markup count
      const text = bezKomentarzy(dopokad(distText(f), /\/\*[\s\S]*?\*\//g));
      for (const re of OLD) if (re.test(text)) bad.push(`${f}: ${re}`);
    }
    assert.deepEqual(bad, []);
  });

  it('dist carries none of the old files (the bucket keeps them for demo.html)', () => {
    const all = walk(dist).map(relToDist);
    assert.deepEqual(
      all.filter((p) => OLD_FILES.includes(p) || p.startsWith('img/')),
      [],
    );
  });

  it('the new files carry the new names', () => {
    const all = new Set(walk(dist).map(relToDist));
    for (const f of [
      'przekroj.css',
      'przekroj-mobile.css',
      'przekroj.js',
      'blok1.css',
      'blok1.js',
      'blok1-dane.js',
    ])
      assert.ok(all.has(f), f);
    // what played the scrolled chapter is not shipped any more
    assert.deepEqual(
      [...all].filter((f) =>
        /^(partytura|sterowanie|cien-wie)\.js$|^scena\/wnetrze|^dol\/styk\.js$|^kadry\/akt-/.test(f),
      ),
      [],
    );
    assert.ok(
      [...all].some((p) => /^scena\/.+\.js$/.test(p)),
      'scena/*.js',
    );
  });
});

// Reads import specifiers: static (`import x from './a.js'`, `export * from`) and dynamic (`import(\`./a.js${v}\`)`).
function specifiers(rel) {
  const code = distText(rel)
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:])\/\/.*$/gm, '$1');
  const out = [];
  for (const m of code.matchAll(
    /(?:^|[;\s}])(?:import|export)\s+(?:[^'"()`;]*?\sfrom\s*)?(['"])([^'"]+)\1/g,
  ))
    out.push({ spec: m[2], dynamic: false, versioned: /\?/.test(m[2]) });
  for (const m of code.matchAll(/import\(\s*(['"`])((?:(?!\1)[\s\S])+)\1\s*\)/g))
    out.push({
      spec: m[2].replace(/\$\{[^}]*\}/g, ''),
      dynamic: true,
      versioned: m[1] === '`' && /\$\{[^}]+\}\s*$/.test(m[2]),
    });
  return out.filter((s) => s.spec.startsWith('.'));
}
describe('modules: everything the scripts import is in dist, and the version reaches it', () => {
  function graph(entry) {
    const seen = new Map();
    const edges = [];
    const visit = (rel) => {
      if (seen.has(rel)) return;
      seen.set(rel, true);
      if (!isFile(rel)) return;
      for (const s of specifiers(rel)) {
        const to = posix.normalize(posix.join(posix.dirname(rel), s.spec.split('?')[0]));
        edges.push({ from: rel, to, ...s });
        visit(to);
      }
    };
    visit(entry);
    return { files: [...seen.keys()], edges };
  }
  const g = graph('przekroj.js');

  it('every module that is imported exists in dist', () => {
    const missing = g.edges.filter((e) => !isFile(e.to)).map((e) => `${e.from} -> ${e.to}`);
    assert.deepEqual(missing, []);
  });

  it('the graph reaches the entry, the first block (blok1.js, blok1-dane.js), the sundial and the scene (scena/*)', () => {
    for (const f of ['przekroj.js', 'blok1.js', 'blok1-dane.js', 'zegar.js'])
      assert.ok(g.files.includes(f), `${f} is not reached from przekroj.js`);
    assert.ok(
      g.files.some((f) => /^scena\/.+\.js$/.test(f)),
      'no module of scena/ is reached',
    );
  });

  it('the entry script is loaded as a module with ?v=<hash>', () => {
    const tag = allEls(idx.doc).find(
      (e) => e.tag === 'script' && /przekroj\.js/.test(e.attrs.src ?? ''),
    );
    assert.ok(tag, 'script tag');
    assert.equal(tag.attrs.type, 'module');
    assert.match(tag.attrs.src, /^przekroj\.js\?v=[0-9a-f]{10}$/);
    for (const l of allEls(idx.doc).filter((e) => e.tag === 'link' && e.attrs.rel === 'stylesheet'))
      // dol/dol.css is the second stylesheet on purpose: the lower page, loaded after the first screen;
      // plyta.css is the split button, blok1.css the first block
      assert.match(l.attrs.href, /^(przekroj(-mobile)?|blok1|plyta|dol\/(dol|telefon))\.css\?v=[0-9a-f]{10}$/);
  });

  it('the entry takes its version from import.meta.url and passes it to every dynamic import', () => {
    const code = distText('przekroj.js');
    assert.match(code, /import\.meta\.url/);
    // the entry asks for the first block and the sundial, the block for the scene and its poses
    const dyn = g.edges.filter((e) => e.dynamic && ['przekroj.js', 'blok1.js'].includes(e.from));
    assert.deepEqual(
      dyn.map((e) => e.to.replace(/^.*\//, '')).sort(),
      ['blok1.js', 'poza.js', 'scena.js', 'zegar.js'],
      'the first block, the scene, its poses and the sundial are imported dynamically',
    );
    assert.match(distText('blok1.js'), /new URL\(import\.meta\.url\)\.search/);
    // the head starts the block and the scene before the entry runs: with the same version, or the modules would load twice
    const glowa = distText('index.html').match(/dataset\.pekniecie = 'czeka';[\s\S]*?<\/script>/)[0];
    assert.match(glowa, /var v = 'przekroj\.js\?v=[0-9a-f]{10}'\.split\('\?'\)\[1\];/);
    assert.match(glowa, /import\('\.\/blok1\.js' \+ v\)\s*\.then\(function \(m\) \{\s*return m\.start\(\);/);
    assert.match(glowa, /import\('\.\/scena\/scena\.js' \+ v\)\.catch/);
    assert.deepEqual(
      dyn.filter((e) => !e.versioned).map((e) => e.to),
      [],
    );
  });

  it('a static import inside the graph would load the module without the version (stale-cache risk)', () => {
    // The entry imports ./postep.js and scena.js imports ./geometria.js: the specifier has no query, so
    // a browser that holds an old copy keeps it. The hash in build.mjs covers them, the URL does not.
    const bare = g.edges
      .filter((e) => !e.dynamic && !e.versioned)
      .map((e) => `${e.from} imports ${e.to}`);
    assert.deepEqual(bare, []);
  });

  it('every file in scena/ and the entry modules is covered by the build hash of przekroj.js', async () => {
    // Change one module in a copy: the version of the entry script must change.
    const base = idx.html.match(/przekroj\.js\?v=([0-9a-f]{10})/)?.[1];
    const probe = mkdtempSync(join(tmpdir(), 'stonekeep-hash-'));
    try {
      for (const rel of g.files.filter((f) => f !== 'przekroj.js' && isFile(f))) {
        rmSync(probe, { recursive: true, force: true });
        cpSync(SRC, probe, {
          recursive: true,
          filter: (p) =>
            !['dist', 'test', 'artboard', 'node_modules'].includes(
              relative(SRC, p).split(/[\\/]/)[0],
            ),
        });
        writeFileSync(
          join(probe, ...rel.split('/')),
          `${readFileSync(join(probe, ...rel.split('/')), 'utf8')}\n// changed\n`,
        );
        const copy = await buildCopy(probe);
        try {
          const changed = readFileSync(join(copy.dist, 'index.html'), 'utf8').match(
            /przekroj\.js\?v=([0-9a-f]{10})/,
          )?.[1];
          assert.notEqual(changed, base, `${rel} changed but przekroj.js?v= did not`);
        } finally {
          copy.cleanup();
        }
      }
    } finally {
      rmSync(probe, { recursive: true, force: true });
    }
  });
});

describe('simulation marks and print', () => {
  it('the first block simulates nothing, and what is invented further down says so', () => {
    const sec = allEls(idx.doc).find((e) => e.tag === 'section' && classes(e).includes('blok1'));
    // the chapter that played a request is gone with its mark „Symulacja”: the block shows a stone and says what the product does
    assert.doesNotMatch(norm(textOf(sec)), /wniosek|żądani|usunię|symulacj/i);
    const strona = norm(textOf(idx.doc));
    assert.match(strona, /Raport z kontroli · przykład na wymyślonym projekcie/);
    assert.match(strona, /Przebieg obok jest zmyślony/);
  });

  it('the page has a print rule', () => {
    assert.match(distText('przekroj.css'), /@media\s+print/, 'przekroj.css has no @media print');
  });

  it('no claim of compliance or global rollback is made by the simulation', () => {
    const t = norm(textOf(idx.doc)).toLowerCase();
    for (const bad of [
      '100% rodo',
      'pełna zgodność z rodo',
      'gwarancja zgodności',
      'cofnij wszystko',
      'globalny rollback',
    ])
      assert.ok(!t.includes(bad), bad);
  });
});

describe('ids and hooks that must survive', () => {
  const IDS = [
    'top',
    'tresc',
    'funkcje',
    'zakres',
    'jak',
    'bezpieczenstwo',
    'start',
    'cennik',
    'faq',
    'demo',
    'naruszenie',
  ];
  const FORM = [
    'demoForm',
    'demoSubmit',
    'formMsg',
    'formDone',
    'formDoneTitle',
    'formDoneText',
    'f-name',
    'f-email',
    'f-company',
    'f-hp',
    'f-msg',
    'f-consent',
    'scopeChips',
    'site-config',
  ];
  for (const [name, ids] of [
    ['section ids', IDS],
    ['form ids', FORM],
  ])
    it(name, () =>
      assert.deepEqual(
        ids.filter((id) => !idsOf('index.html').has(id)),
        [],
      ),
    );

  it('data-cta and data-copy hooks exist, and every copy button has a source', () => {
    const ctas = allEls(idx.doc).filter((e) => e.attrs['data-cta'] !== undefined);
    assert.ok(ctas.length >= 6);
    const copies = allEls(idx.doc).filter((e) => e.attrs['data-copy'] !== undefined);
    assert.ok(copies.length >= 4);
    for (const b of copies) {
      let p = b.parent;
      while (p && !(classes(p).includes('wiersz') || classes(p).includes('gha-code'))) p = p.parent;
      assert.ok(
        p && allEls(p).some((e) => e.attrs['data-copy-src'] !== undefined),
        'copy button without source',
      );
    }
  });

  it('every landmark that has the same role has a different name (axe landmark-unique)', () => {
    // The cause found on V1: <section id="zakres" aria-labelledby="zakres-h"> and, inside it,
    // <div role="region" aria-labelledby="zakres-h"> are two regions with one name.
    const regions = allEls(idx.doc)
      .filter(
        (e) =>
          e.attrs.role === 'region' ||
          (e.tag === 'section' && (e.attrs['aria-label'] || e.attrs['aria-labelledby'])),
      )
      .map((e) => {
        const by = e.attrs['aria-labelledby'];
        const name = by ? norm(textOf(byId(by) ?? e)) : e.attrs['aria-label'];
        return `${name}`;
      });
    const dup = regions.filter((n, i) => regions.indexOf(n) !== i);
    assert.deepEqual(dup, []);
    const navs = allEls(idx.doc)
      .filter((e) => e.tag === 'nav' || e.attrs.role === 'navigation')
      .map((e) => e.attrs['aria-label'] ?? '');
    assert.deepEqual(
      navs.filter((n, i) => navs.indexOf(n) !== i),
      [],
      'two <nav> with the same name',
    );
  });
});

describe('no forbidden things (contract of the redesign)', () => {
  const css = ['przekroj.css', 'przekroj-mobile.css'].map(distText).join('\n');
  it('no glass, custom cursor, marquee, scroll hijack or infinite animation in CSS', () => {
    const bad = [];
    if (/backdrop-filter/.test(css)) bad.push('backdrop-filter (glass card)');
    if (/cursor\s*:\s*url\(/.test(css)) bad.push('custom cursor');
    if (/scroll-snap-type/.test(css)) bad.push('scroll-snap (hijack)');
    if (/animation[^;{}]*infinite/.test(css)) bad.push('infinite animation');
    if (/<marquee/i.test(idx.html)) bad.push('marquee');
    assert.deepEqual(bad, []);
  });

  it('scripts never take scrolling: no non-passive wheel/touch listener, no preventDefault on them', () => {
    const bad = [];
    for (const f of walk(dist)
      .map(relToDist)
      .filter((p) => p.endsWith('.js'))) {
      const code = distText(f);
      for (const m of code.matchAll(
        /addEventListener\(\s*['"](wheel|mousewheel|touchstart|touchmove|scroll)['"][\s\S]{0,400}?\)/g,
      )) {
        if (/passive\s*:\s*false/.test(m[0])) bad.push(`${f}: non-passive ${m[1]}`);
      }
      if (/\.(onwheel|ontouchmove|ontouchstart)\s*=/.test(code)) bad.push(`${f}: on* handler`);
      if (/scroll-behavior|overflow\s*:\s*hidden/.test(code) && /body\.style/.test(code))
        bad.push(`${f}: locks body`);
    }
    assert.deepEqual(bad, []);
  });

  it('the menu starts with the two ways on every page, and its open sheet can be scrolled', () => {
    for (const f of ['index.html', 'raport-przykladowy.html', 'sprawdz-projekt.html']) {
      const menu = distText(f).split('id="menu"')[1].split('</details>')[0];
      const cele = [...menu.matchAll(/<a\s[^>]*href="([^"]+)"/g)].map((m) => m[1]);
      assert.deepEqual(cele.slice(0, 2), ['raport-przykladowy.html', 'sprawdz-projekt.html'], f);
    }
    assert.match(css, /\.menu\[open\] nav\s*\{[^}]*overflow-y:\s*auto/);
  });

  it('CSS does not lock the page scroll (no overflow:hidden on html or body)', () => {
    assert.doesNotMatch(
      css,
      /(?:^|\})\s*(?:html|body)\s*(?:,\s*(?:html|body)\s*)?\{[^}]*overflow(?:-y)?\s*:\s*(?:hidden|scroll)/,
    );
  });

  it('no external font, only Jost is declared, Latin and Polish sets, with woff2 files that exist', () => {
    const faces = [...css.matchAll(/@font-face\s*\{[^}]*\}/g)].map((m) => m[0]);
    for (const set of ['jost-latin-wght', 'jost-latin-ext-wght'])
      assert.equal(faces.filter((f) => f.includes(`/${set}-`)).length, 1, `one face of ${set}`);
    assert.equal(faces.length, 2);
    for (const f of faces) {
      assert.match(f, /font-family:\s*['"]?Jost['"]?/);
      const url = f.match(/url\(([^)]+)\)/)?.[1].replace(/['"]/g, '');
      assert.ok(url && isFile(distPath(url)), `font file ${url}`);
    }
  });
});

describe('weights (gzip level 6, upper bound; lab numbers, not field data)', () => {
  // First screen without the scene = HTML + CSS (wide and mobile together) + every declared font file
  // (an upper bound: not all are fetched on one device) + the scripts loaded at once. Images of the page are
  // inline SVG, so there is nothing else.
  const css = ['przekroj.css', 'przekroj-mobile.css', 'blok1.css', 'plyta.css'];
  // the entry and what it asks for at once: the first block and its numbers, the slab; the scene's own files are counted separately below
  const entry = ['przekroj.js', 'blok1.js', 'blok1-dane.js', 'skrypty/plyta.js', 'skrypty/plyta-vt.js'];
  const fontFiles = [
    ...new Set(
      [...distText('przekroj.css').matchAll(/url\(([^)]+\.woff2)\)/g)].map((m) =>
        m[1].replace(/['"]/g, ''),
      ),
    ),
  ];

  // The two pictures of the first block. A window takes one composition of each, so the heaviest pair is the bound.
  const stillFiles = () => {
    const obrazy = allEls(idx.doc).filter(
      (e) =>
        e.tag === 'picture' &&
        within(e, (x) => x.tag === 'img' && x.attrs['data-still'] !== undefined).length === 1,
    );
    assert.equal(obrazy.length, 2, 'the open and the whole stone');
    const waga = (c) =>
      statSync(join(dist, ...distPath(c.trim().split(/\s+/)[0].replace(/[?#].*$/, '')).split('/'))).size;
    return obrazy.map((o) =>
      Math.max(...within(o, (e) => e.tag === 'img' || e.tag === 'source').map((e) => waga(e.attrs.srcset ?? e.attrs.src))),
    );
  };

  it('the pictures of the lower sections wait for the visitor, and without the script nothing waits', () => {
    const html = distText('index.html');
    const glowa = html.slice(0, html.indexOf('</head>'));
    // only the script switches the waiting on, and it stands before the styles that ask for the pictures
    assert.ok(glowa.indexOf("h.dataset.czeka = ''") > 0);
    assert.ok(glowa.indexOf("h.dataset.czeka = ''") < glowa.search(/<style|rel="stylesheet"/));
    assert.doesNotMatch(html, /<html[^>]*data-czeka/);
    const css = readFileSync(new URL('../przekroj.css', import.meta.url), 'utf8');
    const regula = css.slice(css.lastIndexOf('@media screen'));
    for (const w of ['background-image', 'border-image-source', 'mask-image']) assert.ok(regula.includes(`${w}: none !important`), w);
    for (const sel of regula.match(/^ {2}html.*$/gm)) assert.match(sel, /^ {2}html\[data-czeka\] :is\(\.dol \.d, \.foot\):not\(\[data-blisko\]\)/);
  });

  it('first screen before the scene (HTML, CSS, fonts, both stills, the scripts asked for at once) is at most 195 KB', (t) => {
    const parts = {
      'index.html': gz(readFileSync(join(dist, 'index.html'))),
      css: css.reduce((n, f) => n + gz(readFileSync(join(dist, f))), 0),
      fonts: fontFiles.reduce(
        (n, f) => n + gz(readFileSync(join(dist, ...distPath(f).split('/')))),
        0,
      ),
      // an image is already compressed: its transferred size is its file size (a WebP cannot be gzipped further)
      stills: stillFiles().reduce((n, b) => n + b, 0),
      entry: entry.reduce((n, f) => n + gz(readFileSync(join(dist, f))), 0),
    };
    const total = Object.values(parts).reduce((a, b) => a + b, 0);
    t.diagnostic(
      `first screen ${kb(total)}: ${Object.entries(parts)
        .map(([k, v]) => `${k} ${kb(v)}`)
        .join(', ')}; ${fontFiles.length} font files (an upper bound: both font sets, and the heaviest composition of each still)`,
    );
    assert.equal(fontFiles.length, 2, 'both sets of Jost are counted');
    assert.ok(parts.stills <= 75 * 1024, `the two stills weigh ${kb(parts.stills)} > 75 KB`);
    assert.ok(parts.entry <= 30 * 1024, `the scripts asked for at once weigh ${kb(parts.entry)} > 30 KB`);
    assert.ok(total <= 195 * 1024, `${kb(total)} > 195 KB`);
  });

  // The skin of the stone is baked beforehand and travels as files: that costs weight and saves the visitor 6 to
  // 12 s of work in the browser (decision of 2026-12-16). It is loaded after the first paint; a device loads one
  // set of files, 2048 or 1024. Since 2026-12-24 the stone has no inside: the scene is the white room and nothing
  // else, so one limit holds per set, a little above what the files weigh (855 KB and 376 KB). The evening of the
  // sundial (zegar.js, scena/wieczor.js) is fetched near its section and counted in.
  const moduly = ['zegar.js'];
  for (const [device, other, obcy, granica] of [
    ['2048', '1024', 'wysoki', 875],
    ['1024', '2048', 'szeroki', 390],
  ])
    it(`the scene for the ${device} set is at most ${granica} KB`, (t) => {
      const files = [
        ...walk(join(dist, 'scena')).filter(
          (f) => !f.includes(`-${other}.`) && !f.endsWith(`-${obcy}.bin`),
        ),
        ...moduly.map((f) => join(dist, f)),
      ];
      // text compresses with gzip, anything else (meshes, textures) counts as it is on disk
      const size = (f) =>
        /\.(js|json|css|svg|glsl|txt)$/.test(f) ? gz(readFileSync(f)) : statSync(f).size;
      const total = files.reduce((n, f) => n + size(f), 0);
      t.diagnostic(
        `${kb(total)} in ${files.length} file(s): ${files.map((f) => `${relToDist(f)} ${kb(size(f))}`).join(', ')}`,
      );
      assert.ok(
        files.some((f) => f.includes(`-${device}.`)),
        'the baked files of this set are in the build',
      );
      assert.ok(total <= granica * 1024, `${kb(total)} > ${granica} KB`);
    });

  it('the scene asks for nothing beyond the white room: no module of an inside, no import decided at run time', () => {
    assert.deepEqual(
      walk(join(dist, 'scena')).map(relToDist).filter((f) => /wnetrze/.test(f)),
      [],
    );
    for (const f of walk(join(dist, 'scena')).map(relToDist).filter((x) => x.endsWith('.js')))
      assert.deepEqual(
        specifiers(f).filter((x) => x.dynamic).map((x) => x.spec),
        [],
        `${f} imports at run time`,
      );
    assert.doesNotMatch(distText('scena/scena.js'), /Z\.wnetrze|bezWnetrza|wnetrze\.js/);
  });

  it('the HTML itself stays reasonable (inline stills): at most 120 KB gzip', (t) => {
    const n = gz(readFileSync(join(dist, 'index.html')));
    t.diagnostic(`index.html ${kb(n)} gzip, ${kb(statSync(join(dist, 'index.html')).size)} raw`);
    assert.ok(n <= 120 * 1024);
  });
});

/* ---------- repairs of 24.12.2026 ---------- */

// skrypty/tresc.js in a page that is not there: enough of the DOM for the header to react to scrolling and to a click.
function naglowekNaProbie({ odstepStrony, marginesSekcji, wysokoscGlowy }) {
  const sluchacze = {};
  const klasy = new Set();
  const zegary = new Map();
  let nrZegara = 0;
  function Element() {}
  const html = new Element();
  const cel = new Element();
  const odnosnik = new Element();
  odnosnik.closest = (s) => (s === 'a[href^="#"]' ? odnosnik : null);
  odnosnik.getAttribute = () => '#demo';
  const okno = {
    Element,
    scrollY: 0,
    document: {
      documentElement: html,
      querySelector: (s) =>
        s === '.glowa'
          ? {
              offsetHeight: wysokoscGlowy,
              classList: {
                toggle: (k, tak) => (tak ? klasy.add(k) : klasy.delete(k)),
                remove: (k) => klasy.delete(k),
              },
              addEventListener() {},
            }
          : null,
      getElementById: (id) => (id === 'demo' ? cel : null),
    },
    getComputedStyle: (el) =>
      el === html
        ? { scrollPaddingTop: `${odstepStrony}px` }
        : { scrollMarginTop: `${marginesSekcji}px` },
    addEventListener: (typ, fn) => (sluchacze[typ] ??= []).push(fn),
    requestAnimationFrame: (fn) => fn(0),
    setTimeout: (fn) => (zegary.set(++nrZegara, fn), nrZegara),
    clearTimeout: (nr) => zegary.delete(nr),
  };
  vm.runInNewContext(distText('skrypty/tresc.js'), okno);
  const zdarzenie = (typ, e = {}) => (sluchacze[typ] ?? []).forEach((fn) => fn(e));
  return {
    przewin(y) {
      okno.scrollY = y;
      zdarzenie('scroll');
    },
    kliknijOdnosnik: () => zdarzenie('click', { target: odnosnik }),
    kolko: () => zdarzenie('wheel'),
    minelo() {
      const teraz = [...zegary.values()];
      zegary.clear();
      teraz.forEach((fn) => fn());
    },
    schowany: () => klasy.has('schowany'),
  };
}

describe('the header and a link to a section (found 24.12.2026: the footer link put the heading under the header)', () => {
  const szeroki = { odstepStrony: 59, marginesSekcji: -59, wysokoscGlowy: 59 };
  const telefon = { odstepStrony: 52, marginesSekcji: 0, wysokoscGlowy: 52 };

  it('on a wide screen the lower sections land on the very edge of the window: the header strip is given back', () => {
    assert.match(distText('przekroj.css'), /html\s*\{[^}]*scroll-padding-top:\s*var\(--hh\)/);
    assert.match(
      distText('dol/dol.css'),
      /\.dol>\.d:not\(\.d-raport\)\{scroll-margin-top:calc\(-1\*var\(--hh\)\)\}/,
    );
  });

  it('a jump upwards to such a section keeps the header away, and the next scroll of the visitor brings it back', () => {
    const s = naglowekNaProbie(szeroki);
    s.przewin(9000);
    s.przewin(17000);
    assert.equal(s.schowany(), true, 'going down hides the header');
    s.kliknijOdnosnik();
    for (const y of [16600, 16000, 15500, 15427]) s.przewin(y);
    assert.equal(s.schowany(), true, 'the header must not cover the heading the link leads to');
    s.minelo();
    s.przewin(15400);
    assert.equal(s.schowany(), false, 'scrolling up by hand shows the header as before');
  });

  it('a header that was in view when the link was pressed gives way too', () => {
    const s = naglowekNaProbie(szeroki);
    s.przewin(17000);
    s.przewin(16900);
    assert.equal(s.schowany(), false);
    s.kliknijOdnosnik();
    s.przewin(15427);
    assert.equal(s.schowany(), true);
  });

  it('where the section lands under the header (a phone) nothing changes: the header comes back on the way up', () => {
    const s = naglowekNaProbie(telefon);
    s.przewin(17000);
    s.kliknijOdnosnik();
    s.przewin(16317);
    assert.equal(s.schowany(), false);
    // the open menu of a phone makes the header as tall as the window: that is no reason to keep it away
    const m = naglowekNaProbie({ ...telefon, wysokoscGlowy: 844 });
    m.przewin(17000);
    m.kliknijOdnosnik();
    m.przewin(5153);
    assert.equal(m.schowany(), false);
  });

  it('the visitor takes over at once: a wheel during the jump ends it, and without a link nothing is different', () => {
    const s = naglowekNaProbie(szeroki);
    s.przewin(17000);
    s.kliknijOdnosnik();
    s.przewin(16600);
    s.kolko();
    s.przewin(16500);
    assert.equal(s.schowany(), false);
    const bez = naglowekNaProbie(szeroki);
    bez.przewin(17000);
    bez.przewin(16000);
    assert.equal(bez.schowany(), false);
    bez.przewin(60);
    bez.przewin(100);
    assert.equal(bez.schowany(), false, 'near the top the header always stands');
  });
});

// WCAG contrast of two colours written as #rrggbb.
const jasnoscWzgledna = (hex) => {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
  const f = (v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
  return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
};
const kontrastBarw = (a, b) => {
  const [x, y] = [jasnoscWzgledna(a), jasnoscWzgledna(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
};

describe('light words keep a dark ground without their picture (found 24.12.2026)', () => {
  const dolCss = distText('dol/dol.css');
  const telefonCss = distText('dol/telefon.css');
  const jasny = dolCss.match(/--jasny:(#[0-9a-f]{6})/)[1];
  const ciemne = (hex, gdzie) =>
    assert.ok(kontrastBarw(jasny, hex) >= 4.5, `${gdzie}: ${hex} under ${jasny} gives ${kontrastBarw(jasny, hex).toFixed(2)}:1`);

  it('the footer has its dark colour under the gradient, so it is there when the gradient is not', () => {
    const m = dolCss.match(/\.foot\{[^}]*background:(#[0-9a-f]{6}) linear-gradient\(/);
    assert.ok(m, 'the .foot rule names a colour before its gradient');
    ciemne(m[1], 'footer');
  });

  it('the open answer has a dark layer under the cleft picture on every width', () => {
    const szeroko = dolCss.match(
      /\.faq-item\[open\]>\.faq-a\{[^}]*background:url\([^)]*szczelina-niska-szeroki\.webp\)[^,;}]*,linear-gradient\((#[0-9a-f]{6}),\1\)/,
    );
    assert.ok(szeroko, 'wide: a plain layer after the picture');
    ciemne(szeroko[1], 'answer, wide');
    const waskie = [
      ...telefonCss.matchAll(
        /\.dol :is\(\.d-faq \.faq-item,\.d-raport \.pelny\)\[open\]>:is\(\.faq-a,\.pelny-klin\)\{background:linear-gradient\((#[0-9a-f]{6}),\1\)/g,
      ),
    ];
    assert.equal(waskie.length, 2, 'phone and tablet each have their own rectangle');
    for (const m of waskie) ciemne(m[1], 'answer, narrow');
    // they stand after the rule that takes the background of the answer away, or that one would win
    assert.ok(
      telefonCss.indexOf(waskie[0][0]) >
        telefonCss.search(/:is\(\.faq-a,\.pelny-klin\)\{[^}]*background:none;/),
    );
  });

  it('the ground of the command plate begins above its caption', () => {
    const m = dolCss.match(
      /\.d-start \.kadr>\.tlo\{background:linear-gradient\((#[0-9a-f]{6}),\1\) [\d.]+vw ([\d.]+)vw\/[\d.]+vw ([\d.]+)vw no-repeat\}/,
    );
    assert.ok(m);
    ciemne(m[1], 'plate');
    const gora = Number(m[2]);
    const dol = gora + Number(m[3]);
    // the caption is the first line of .plyta-term: its top is the first number of every `top:calc(Nvw - 40svh)` of the plate
    const podpisy = [...dolCss.matchAll(/\.plyta-term\{[^}]*top:calc\(([\d.]+)vw - 40svh\)/g)].map((x) => Number(x[1]));
    assert.ok(podpisy.length >= 2, 'both positions of the plate were found');
    for (const t of podpisy) assert.ok(gora <= t - 0.5, `ground from ${gora}vw, caption at ${t}vw`);
    // and it still ends under the list of what the command touches (its foot stands at 43.2vw)
    const stopa = Number(dolCss.match(/\.skutki-polecenia\{[^}]*top:calc\(([\d.]+)vw - 40svh\)/)[1]);
    assert.ok(dol >= stopa, `ground to ${dol}vw, list to ${stopa}vw`);
  });

  it('a section that waits for its pictures gives its light words a dark colour meanwhile (axe reads this state)', () => {
    // przekroj.css takes every background picture of a waiting section away; these are the light texts that stand on one
    const czekaja = [
      ...dolCss.matchAll(/html\[data-czeka\](?:\[data-dol=gotowe\])? \.dol \.d:not\(\[data-blisko\]\) ([^{]+)\{background-color:(#[0-9a-f]{6})\}/g),
    ];
    const kto = czekaja.map((m) => m[1]);
    for (const s of ['.plyta-term>.plyta-polecenie', '.faq-item[open]>.faq-a', '.kroki li>.skutki-polecenia'])
      assert.ok(kto.includes(s), `${s} has a colour while it waits (found: ${kto.join(' | ')})`);
    for (const m of czekaja) ciemne(m[2], `waiting ${m[1]}`);
  });
});

describe('print: a closed row shows nothing of its inside (found 24.12.2026: a legend lay across the line)', () => {
  it('what the narrow style sheet squeezes to nothing is also hidden on paper', () => {
    const css = distText('dol/telefon.css');
    const sciska = css.match(/([^{}\n]+)\{max-height:0!important;overflow:hidden!important/);
    assert.ok(sciska, 'the rule that closes the rows');
    assert.ok(
      css.includes(`@media print{${sciska[1]}{visibility:hidden!important}}`),
      'the same selector is hidden in print: overflow does not cut the legend of a fieldset',
    );
  });
});

describe('a choice that swaps a panel is told to a screen reader (found 24.12.2026)', () => {
  // dol/wybory.js with the least of a page: radios, panels that are shown or not, labels
  const strona = (widoczne) => {
    const sprawy = ['nowe-pole', 'stripe', 'payu'];
    const el = (o) => ({ dataset: {}, attributes: [], addEventListener() {}, ...o });
    const radia = sprawy.map((v) => el({ value: v, checked: v === 'nowe-pole' }));
    const panele = sprawy.map((v) =>
      el({ dataset: { panel: `sprawa:${v}` }, checkVisibility: () => widoczne(v) }),
    );
    const etykiety = Object.fromEntries(
      sprawy.map((v) => {
        // two parts that stand in the markup with nothing between them, as the hour and the name of an event do
        const czesci = [`\n  ${v === 'stripe' ? 'Stripe' : v}`, 'w\u00a0kodzie\n '].map((t) => ({
          nodeType: 1,
          textContent: t,
        }));
        return [v, el({ children: czesci, childNodes: czesci, checkVisibility: () => true })];
      }),
    );
    return {
      documentElement: el({}),
      querySelectorAll(s) {
        if (s === 'input[type=radio][name="sprawa"]') return radia;
        if (s === '[data-panel^="sprawa:"]') return panele;
        const m = s.match(/^label\[data-opcja="sprawa:(.+)"\]$/);
        return m && etykiety[m[1]] ? [etykiety[m[1]]] : [];
      },
      querySelector: () => null,
    };
  };
  const proba = async (widoczne) => {
    const { wybory } = await import(new URL(`file:///${join(dist, 'dol', 'wybory.js').replace(/\\/g, '/')}`).href);
    const { utworzStan } = await import(new URL(`file:///${join(dist, 'dol', 'stan.js').replace(/\\/g, '/')}`).href);
    const dawny = globalThis.document;
    globalThis.document = strona(widoczne);
    const powiedziane = [];
    try {
      const stan = utworzStan();
      const w = wybory(stan, { przyZmianie() {}, komunikat: (t) => powiedziane.push(t) });
      stan.subskrybuj((zmiana) => {
        w.rysuj();
        w.oglos(zmiana);
      });
      w.rysuj();
      assert.deepEqual(powiedziane, [], 'nothing is read when the page loads');
      stan.ustaw('sprawa', 'payu', { zrodlo: 'powiazanie' });
      assert.deepEqual(powiedziane, [], 'a hint from another section is not the visitor’s choice');
      stan.ustaw('sprawa', 'stripe');
    } finally {
      globalThis.document = dawny;
    }
    return powiedziane;
  };

  it('one short sentence with the name of the option, in plain spaces', async () => {
    const stan = { teraz: 'nowe-pole' };
    assert.deepEqual(await proba((v) => v === 'stripe' || stan.teraz === v), ['Pokazano: Stripe w kodzie']);
  });

  it('nothing is said where the choice hides no panel (all of them stay in view)', async () => {
    assert.deepEqual(await proba(() => true), []);
  });

  it('the page has one quiet place for it, empty until then', () => {
    const live = within(idx.doc, (e) => 'data-dol-live' in e.attrs);
    assert.equal(live.length, 1);
    assert.equal(live[0].attrs.role, 'status');
    assert.equal(live[0].attrs['aria-live'], 'polite');
    assert.equal(textOf(live[0]).trim(), '');
    assert.match(distText('dol/dol.js'), /wybory\(stan, \{ komunikat,/);
    assert.match(distText('dol/dol.js'), /wybor\.oglos\(zmiana\)/);
  });
});

describe('found 25.12.2026 on the way to 0.10.0', () => {
  it('on a phone the picture of the depth follows the chosen case, not the cases that merely exist', () => {
    // every article of a case carries data-zasieg; only the fieldset carries the one of the choice
    const css = distText('dol/telefon.css');
    const rules = [...css.matchAll(/\.d-zakres:has\(([^)]*)\)\{--z:/g)].map((m) => m[1]);
    assert.equal(rules.length, 3);
    for (const r of rules) assert.match(r, /^fieldset\[data-zasieg="[124]"\]$/);
  });

  it('a flag stands in the code face wherever a page names it, also after a hard space', () => {
    // in Jost two hyphens join into a dash: „--offline” would read „–offline”
    const bare = [];
    for (const f of ['index.html', 'sprawdz-projekt.html', 'start.html', 'demo.html', 'opinia.html', 'raport-przykladowy.html']) {
      const text = distText(f)
        .replace(/<(pre|code|script|style|textarea)\b[\s\S]*?<\/\1>/g, ' ')
        .replace(/<!--[\s\S]*?-->/g, ' ')
        .replace(/<[^>]+>/g, ' ');
      for (const m of text.matchAll(/.{0,24}--[a-z][a-z-]*/g)) bare.push(`${f}: ${m[0].trim()}`);
    }
    assert.deepEqual(bare, []);
  });

  it('the heading of the policy stays inside the page: no element is pushed out by a negative margin in vw', () => {
    // at 1440 px the heading reached 86 px past the window and the page could be scrolled sideways
    const style = pages['polityka-prywatnosci.html'].html.match(/<style>([\s\S]*?)<\/style>/)[1];
    const pushed = [...style.matchAll(/([^{}]+)\{[^}]*margin:[^;}]*-[\d.]+vw[^;}]*/g)].map((m) => m[1].trim());
    assert.deepEqual(pushed, ['.doc::before'], 'only the full-width strip, which the padding of the page takes back');
    assert.match(style, /\.doc>h1\{grid-column:2\/-1;/);
  });

  it('on demo.html and opinia.html a header without a ground of its own does not stay over the form', () => {
    // on a phone it stuck to the top of the window and its words lay across the fields while the page moved
    for (const f of ['demo.html', 'opinia.html']) {
      const css = pages[f].html.match(/<style>([\s\S]*?)<\/style>/)[1].replace(/@media[^{]*\{(?:[^{}]*\{[^}]*\})*[^{}]*\}/g, '');
      const rules = [...css.matchAll(/(?:^|[}\s])\.glowa\{([^}]*)\}/g)].map((m) => m[1]);
      const last = (prop) => rules.map((r) => r.match(new RegExp(`(?:^|;)${prop}:([^;]+)`))?.[1]).filter(Boolean).at(-1);
      assert.equal(last('background'), 'none', f);
      assert.equal(last('position'), 'relative', f);
    }
  });

  it('the skip link lies above the header on every subpage that has both', () => {
    // with z-index 20 under the header's 30 the logo was drawn across the focused link and took its clicks
    let seen = 0;
    for (const f of ['sprawdz-projekt.html', 'start.html', 'podglad.html', 'demo.html', 'opinia.html', 'raport-przykladowy.html']) {
      const html = distText(f);
      const z = (sel) => Number(html.match(new RegExp(`(?:^|[}\\s>])\\.${sel}\\{[^}]*z-index:(\\d+)`))?.[1]);
      assert.ok(z('skip') > z('glowa'), `${f}: skip ${z('skip')}, header ${z('glowa')}`);
      seen += 1;
    }
    assert.equal(seen, 6);
  });

  it('the card of the command export says what export does', () => {
    const karta = norm(distText('sprawdz-projekt.html').match(/<details[^>]*id="ref-export"[\s\S]*?<\/details>/)[0]);
    assert.match(karta, /Zapisuje kopię danych jednej osoby z PostgreSQL w pliku ZIP\./);
    assert.doesNotMatch(karta, /usunięcie|wyczyszczenie/);
  });
});

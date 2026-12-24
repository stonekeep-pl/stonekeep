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
import { after, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { buildCopy } from './build-copy.mjs';
import { sprawdz } from './inwentarz.mjs';
import { ATR, AKTY, NAZWY } from './selektory.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const SRC = resolve(process.env.STONEKEEP_SITE_SRC ?? join(here, '..'));

// Built in a temporary copy (see build-copy.mjs); the shared packages/site/dist is not touched.
// STONEKEEP_SITE_DIST=<folder> checks a ready build instead (the fixture of makieta.mjs, or a deployed copy).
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
    assert.equal(meta('og:image')?.attrs.content, `${siteUrl}/og-przekroj.png`);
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

describe('the chapter of the scene: contract of V2 as it stands in the HTML (no JavaScript needed)', () => {
  const sections = allEls(idx.doc).filter(
    (e) => e.tag === 'section' && classes(e).includes('rozdzial-sceny'),
  );
  const sec = sections[0];
  it('exactly one section.rozdzial-sceny with one stage and a name for assistive technology', () => {
    assert.equal(sections.length, 1);
    assert.equal(within(sec, (e) => e.attrs['data-scena-kadr'] !== undefined).length, 1);
    assert.ok(sec.attrs['aria-label'] || sec.attrs['aria-labelledby'], 'the landmark has no name');
    assert.ok(sec.attrs.id, 'the chapter needs an id for the #jak link');
  });

  it('the state lives in data attributes with valid initial values', () => {
    const a = (k) => sec.attrs[ATR[k]];
    assert.match(a('postep') ?? '', /^(0|1|0\.\d+)$/);
    assert.ok(
      AKTY.some(([id]) => id === a('akt')),
      `data-akt="${a('akt')}"`,
    );
    assert.ok(['dostep', 'usuniecie'].includes(a('galaz')), `data-galaz="${a('galaz')}"`);
    assert.ok(['still', 'canvas', 'druk'].includes(a('render')), `data-render="${a('render')}"`);
    assert.ok(['0', '1'].includes(a('ruch')), `data-ruch="${a('ruch')}"`);
    assert.equal(
      a('render'),
      'still',
      'the HTML starts as a still: the scene takes over only after a first render',
    );
  });

  it('the still is a real picture with size and alt, in two compositions (wide and tall)', () => {
    const img = within(sec, (e) => e.tag === 'img' && e.attrs['data-still'] !== undefined);
    assert.equal(img.length, 1);
    assert.ok(img[0].attrs.alt && img[0].attrs.alt.length > 10, 'alt text');
    assert.match(img[0].attrs.width ?? '', /^\d+$/, 'width attribute (no layout shift)');
    assert.match(img[0].attrs.height ?? '', /^\d+$/, 'height attribute (no layout shift)');
    const pic = img[0].parent;
    assert.equal(pic.tag, 'picture', 'wide and tall compositions need <picture>');
    assert.ok(
      within(pic, (e) => e.tag === 'source' && /max-width|orientation/.test(e.attrs.media ?? ''))
        .length >= 1,
      'no <source media> for the tall composition',
    );
  });

  it('the canvas is decoration (aria-hidden) and is not in the HTML as the only picture', () => {
    for (const c of within(sec, (e) => e.tag === 'canvas')) {
      assert.equal(c.attrs['aria-hidden'], 'true');
      assert.ok(
        c.attrs.hidden !== undefined,
        'the canvas starts hidden until the first render succeeds',
      );
    }
  });

  it('skip control and both branches are real buttons with the agreed names', () => {
    const buttons = allEls(idx.doc).filter((e) => e.tag === 'button');
    const named = (n) => buttons.filter((b) => norm(textOf(b)) === n);
    assert.equal(named(NAZWY.pomin).length, 1, `button "${NAZWY.pomin}"`);
    for (const n of [NAZWY.dostep, NAZWY.usuniecie]) {
      const b = within(sec, (e) => e.tag === 'button' && norm(textOf(e)) === n);
      assert.equal(b.length, 1, `button "${n}" inside the chapter`);
      assert.ok(['true', 'false'].includes(b[0].attrs['aria-pressed']), `${n}: aria-pressed`);
      assert.equal(b[0].attrs.type, 'button');
    }
    assert.equal(
      within(sec, (e) => e.tag === 'button' && e.attrs['aria-pressed'] === 'true').length,
      1,
      'exactly one branch is pressed',
    );
  });

  it('the important text is HTML next to the effect: "Brak w mapie" and the report lines', () => {
    const t = within(sec, (e) => e.attrs['data-anamorfoza-tekst'] !== undefined);
    assert.equal(t.length, 1);
    assert.match(norm(textOf(t[0])), /Brak w mapie/);
    const r = within(sec, (e) => e.attrs['data-raport'] !== undefined);
    assert.equal(r.length, 1);
    assert.ok(
      within(r[0], (e) => e.attrs['data-wiersz'] !== undefined).length >= 3,
      'report lines [data-wiersz]',
    );
  });

  // Controls that do nothing without a script, and messages that are not true yet, start hidden.
  it('only script controls, form messages and the thank-you panel are hidden in the HTML', () => {
    const known = (e) =>
      (e.tag === 'button' &&
        (e.attrs['data-pomin'] !== undefined || e.attrs['data-wybierz-galaz'] !== undefined)) ||
      classes(e).includes('js-tylko') ||
      e.attrs['data-dol-slady'] !== undefined || // the list of the visitor's own choices, filled and shown by dol/slady.js
      e.attrs['data-js-tylko'] !== undefined || // script-only controls and panels (dol/ATRYBUTY.md): the script unhides them
      classes(e).includes('err') ||
      classes(e).includes('p-inne') ||
      e.attrs['data-anamorfoza-tekst'] !== undefined ||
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
      'partytura.js',
      'sterowanie.js',
    ])
      assert.ok(all.has(f), f);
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

  it('the graph reaches the entry, the controller (sterowanie.js, partytura.js) and the scene (scena/*)', () => {
    for (const f of ['przekroj.js', 'partytura.js', 'sterowanie.js', 'cien-wie.js', 'zegar.js'])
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
      // plyta.css is the split button
      assert.match(l.attrs.href, /^(przekroj(-mobile)?|plyta|dol\/(dol|telefon))\.css\?v=[0-9a-f]{10}$/);
  });

  it('the entry takes its version from import.meta.url and passes it to every dynamic import', () => {
    const code = distText('przekroj.js');
    assert.match(code, /import\.meta\.url/);
    const dyn = g.edges.filter((e) => e.dynamic && e.from === 'przekroj.js');
    assert.ok(dyn.length >= 2, 'sterowanie and the scene are imported dynamically');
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
  it('„Symulacja” is visible text inside the chapter that simulates a request (branch choice)', () => {
    const sec = allEls(idx.doc).find(
      (e) => e.tag === 'section' && classes(e).includes('rozdzial-sceny'),
    );
    const marks = within(
      sec,
      (e) => /\bSymulacja\b/.test(norm(textOf(e))) && e.attrs['aria-hidden'] !== 'true',
    );
    assert.ok(marks.length > 0, 'no „Symulacja” inside section.rozdzial-sceny');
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
  const css = ['przekroj.css', 'przekroj-mobile.css'];
  const entry = ['przekroj.js']; // the scene's own files are counted separately below
  const fontFiles = [
    ...new Set(
      [...distText('przekroj.css').matchAll(/url\(([^)]+\.woff2)\)/g)].map((m) =>
        m[1].replace(/['"]/g, ''),
      ),
    ),
  ];

  // The first picture only: <img data-still> and the <source>s of its <picture>. The pictures of the later
  // acts are lazy and shown only when the scene does not run.
  const stillFiles = () => {
    const picture = allEls(idx.doc).find(
      (e) =>
        e.tag === 'picture' &&
        within(e, (x) => x.tag === 'img' && x.attrs['data-still'] !== undefined).length === 1,
    );
    assert.ok(picture, 'img[data-still] inside a picture');
    return within(picture, (e) => e.tag === 'img' || e.tag === 'source')
      .flatMap((e) => (e.attrs.srcset ?? e.attrs.src).split(','))
      .map((c) => c.trim().split(/\s+/)[0]);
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

  it('first screen before the scene (HTML, CSS, fonts, the still, entry script) is at most 500 KB', (t) => {
    const parts = {
      'index.html': gz(readFileSync(join(dist, 'index.html'))),
      css: css.reduce((n, f) => n + gz(readFileSync(join(dist, f))), 0),
      fonts: fontFiles.reduce(
        (n, f) => n + gz(readFileSync(join(dist, ...distPath(f).split('/')))),
        0,
      ),
      // an image is already compressed: its transferred size is its file size (a WebP cannot be gzipped further)
      stills: stillFiles().reduce(
        (n, f) => n + statSync(join(dist, ...distPath(f.replace(/[?#].*$/, '')).split('/'))).size,
        0,
      ),
      entry: entry.reduce((n, f) => n + gz(readFileSync(join(dist, f))), 0),
    };
    const total = Object.values(parts).reduce((a, b) => a + b, 0);
    t.diagnostic(
      `first screen ${kb(total)}: ${Object.entries(parts)
        .map(([k, v]) => `${k} ${kb(v)}`)
        .join(', ')}; ${fontFiles.length} font files (an upper bound: both stills are counted)`,
    );
    assert.equal(fontFiles.length, 2, 'both sets of Jost are counted');
    assert.ok(stillFiles().length >= 1, 'no still is referenced by the chapter');
    assert.ok(total <= 500 * 1024, `${kb(total)} > 500 KB`);
  });

  // The skin of the stone is baked beforehand and travels as files: that costs weight and saves the visitor 6 to
  // 12 s of work in the browser (decision of 2026-12-16, limit raised from 350 KB). It is loaded after the first
  // paint; a device loads one set of files, 2048 or 1024. Two limits (decision for „The stone remembers”, same day):
  // what the live first screen needs, and that together with the inside of the stone (scena/wnetrze*), which is
  // fetched only when the first picture stands, and the evening of the sundial (zegar.js, scena/wieczor.js), which
  // is fetched near its section.
  const moduly = ['partytura.js', 'sterowanie.js', 'cien-wie.js', 'zegar.js'];
  const pozniej = (f) => /[\\/]scena[\\/](wnetrze[^\\/]*|wieczor\.js)$|[\\/]zegar\.js$/.test(f);
  for (const [device, other, obcy, naStart, razem] of [
    ['2048', '1024', 'wysoki', 900, 1400],
    ['1024', '2048', 'szeroki', 400, 650],
  ])
    it(`the scene for the ${device} set is at most ${naStart} KB before the take-over and ${razem} KB with the inside`, (t) => {
      const files = [
        // the stone in one size of skin, the inside in the pictures of one layout
        ...walk(join(dist, 'scena')).filter(
          (f) =>
            !f.includes(`-${other}.`) &&
            !f.includes(`wnetrze-${obcy}-`) &&
            !f.endsWith(`-${obcy}.bin`),
        ),
        ...moduly.map((f) => join(dist, f)).filter((f) => existsSync(f)),
      ];
      // text compresses with gzip, anything else (meshes, textures) counts as it is on disk
      const size = (f) =>
        /\.(js|json|css|svg|glsl|txt)$/.test(f) ? gz(readFileSync(f)) : statSync(f).size;
      const suma = (l) => l.reduce((n, f) => n + size(f), 0);
      const start = suma(files.filter((f) => !pozniej(f)));
      const total = suma(files);
      t.diagnostic(
        `before the take-over ${kb(start)}, together ${kb(total)} in ${files.length} file(s): ${files.map((f) => `${relToDist(f)} ${kb(size(f))}`).join(', ')}`,
      );
      assert.ok(
        files.some((f) => f.includes(`-${device}.`)),
        'the baked files of this set are in the build',
      );
      assert.ok(files.some(pozniej), 'the inside is a set of its own');
      assert.ok(start <= naStart * 1024, `${kb(start)} > ${naStart} KB before the take-over`);
      assert.ok(total <= razem * 1024, `${kb(total)} > ${razem} KB together`);
    });

  it('the first picture does not ask for the inside: scena.js reaches it only by a dynamic import', () => {
    const seen = new Set();
    const visit = (rel) => {
      if (seen.has(rel)) return;
      seen.add(rel);
      for (const s of specifiers(rel))
        if (!s.dynamic)
          visit(posix.normalize(posix.join(posix.dirname(rel), s.spec.split('?')[0])));
    };
    for (const f of [
      'scena/scena.js',
      'scena/poza.js',
      'scena/robotnik.js',
      'partytura.js',
      'sterowanie.js',
    ])
      visit(f);
    assert.deepEqual(
      [...seen].filter((f) => pozniej(`/${f}`)),
      [],
    );
    assert.ok(specifiers('scena/scena.js').some((s) => s.dynamic && /wnetrze/.test(s.spec)));
  });

  it('the HTML itself stays reasonable (inline stills): at most 120 KB gzip', (t) => {
    const n = gz(readFileSync(join(dist, 'index.html')));
    t.diagnostic(`index.html ${kb(n)} gzip, ${kb(statSync(join(dist, 'index.html')).size)} raw`);
    assert.ok(n <= 120 * 1024);
  });
});

// Shared by serve.mjs (preview) and build.mjs (publish): reads config.js and fills the HTML templates.
//
// Template syntax, kept deliberately tiny:
//   {{a.b}}                         the config value, HTML-escaped ('' when missing)
//   <!--if:a.b--> ... <!--/if:a.b-->  kept only when the config value is non-empty
//   <!--jsonld-->                   replaced with the page's JSON-LD (Organization, software, FAQ)
import { kontrola, raportPrzykladowy } from './strony/raport.mjs';
import { STRONY, oryginal } from './strony/oryginal.mjs';
import { naglowek, okruchy, stopka, styl, znaki } from './strony/wspolne.mjs';
import { PODLACZ, podlacz } from './strony/podlacz.mjs';
import { PROBA, proba } from './strony/proba.mjs';
import { typografia } from './strony/typografia.mjs';
import { PORADNIKI, poradnik } from './strony/poradnik.mjs';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import vm from 'node:vm';

export function loadConfig(root) {
  const sandbox = { window: {} };
  vm.runInNewContext(readFileSync(join(root, 'config.js'), 'utf8'), sandbox, {
    filename: 'config.js',
  });
  return sandbox.window.STONEKEEP_SITE ?? {};
}

const get = (cfg, path) => path.split('.').reduce((v, k) => (v == null ? undefined : v[k]), cfg);
const present = (v) => v !== undefined && v !== null && String(v).trim() !== '';
const esc = (s) =>
  String(s).replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
  );
// Removing tags once can leave a new tag behind (`<scr<b>ipt>`), so repeat until nothing changes.
const stripTags = (html) => {
  let out = html;
  for (;;) {
    const next = out.replace(/<[^>]*>/g, '');
    if (next === out) return out;
    out = next;
  }
};
const text = (html) =>
  stripTags(html)
    .replace(/\s+/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')
    .trim();

function jsonLd(cfg) {
  const url = cfg.siteUrl ? `${cfg.siteUrl}/` : undefined;
  const strona = {
    '@type': 'WebSite',
    '@id': url ? `${url}#site` : undefined,
    name: 'Stonekeep',
    alternateName: url ? new URL(url).hostname : undefined,
    url,
    inLanguage: 'pl',
    publisher: url ? { '@id': `${url}#org` } : undefined,
  };
  // the name of the project, not of a firm: there is none yet, and the page says so
  const org = {
    '@type': 'Organization',
    '@id': url ? `${url}#org` : undefined,
    name: 'Stonekeep',
    url,
    logo: url ? `${url}znak-512.png` : undefined,
    email: cfg.contactEmail || undefined,
    founder: present(cfg.founder?.name) ? { '@type': 'Person', name: cfg.founder.name } : undefined,
    sameAs: [cfg.links?.github, cfg.links?.npm, cfg.founder?.linkedin].filter(present),
  };
  // What the published version does; with 0.10.0 the deletion joins this sentence. No version: 0.9.0 is the one we warn against.
  // No rating and no review, because there is none; no macOS, because nobody has tried it there.
  const app = {
    '@type': 'SoftwareApplication',
    name: 'Stonekeep',
    applicationCategory: 'DeveloperApplication',
    operatingSystem: 'Windows, Linux (Node.js 20+)',
    inLanguage: 'pl',
    isAccessibleForFree: true,
    description:
      'Otwarty program wiersza poleceń. Czyta definicje tabel w kodzie, pokazuje pola, które wyglądają na dane osobowe, i pilnuje, żeby nowe rozpoznane pole trafiło do mapy danych.',
    license: 'https://www.apache.org/licenses/LICENSE-2.0',
    downloadUrl: cfg.links?.npm || undefined,
    offers: { '@type': 'Offer', price: '0', priceCurrency: 'PLN' },
    url,
    publisher: url ? { '@id': `${url}#org` } : undefined,
  };
  // the questions stay on the page; Google has not shown FAQPage since 7.05.2026
  const graph = [strona, org, app];
  const json = JSON.stringify({ '@context': 'https://schema.org', '@graph': graph }, (_, v) =>
    Array.isArray(v) && v.length === 0 ? undefined : v,
  );
  return `<script type="application/ld+json">${json.replace(/</g, '\\u003c')}</script>`;
}

/** Pages of the site. The example report is written from the data of the demo, the rest are templates. */
export const pages = [
  'index.html',
  'raport-przykladowy.html',
  'sprawdz-projekt.html',
  'start.html',
  'polityka-prywatnosci.html',
  'demo.html',
  'opinia.html',
  ...Object.keys(STRONY),
  ...Object.keys(PORADNIKI),
  PODLACZ,
  PROBA,
  '404.html',
];
/** The small sheet of each page that is a file here; the generated ones name theirs themselves. */
const ARKUSZE = {
  'sprawdz-projekt.html': 'sprawdz',
  'start.html': 'start',
  'polityka-prywatnosci.html': 'polityka',
  'opinia.html': 'kontakt',
};
export function template(root, page) {
  if (PORADNIKI[page]) return poradnik(page);
  if (page === PODLACZ) return podlacz();
  if (page === PROBA) return proba();
  // the page of a wrong address appears at any depth: its links start at the root
  if (page === '404.html')
    return szablon(root, page).replace(/(href|src)="(?!https?:|mailto:|#|\/|\{\{)(?:\.\/)?/g, '$1="/');
  return szablon(root, page);
}
function szablon(root, page) {
  if (STRONY[page])
    return oryginal(
      page,
      JSON.parse(readFileSync(join(root, 'przyklad', 'raport', 'raport-dla-klienta.json'), 'utf8')).client,
    );
  if (page === 'raport-przykladowy.html')
    return raportPrzykladowy(
      JSON.parse(readFileSync(join(root, 'przyklad', 'raport', 'raport-dla-klienta.json'), 'utf8')),
      kontrola(
        // the four fields of the check: they stood on the home page until variant B
        readFileSync(join(root, 'strony', 'kontrola-pola.html'), 'utf8'),
        JSON.parse(readFileSync(join(root, 'dol', 'dane', 'sciezka-pola.json'), 'utf8')),
      ),
    );
  // D (dol/ATRYBUTY.md): <!--dol:NAZWA--> becomes the ready fragment of the lower page
  return mono(readFileSync(join(root, page), 'utf8').replace(/<!--dol:([\w-]+)-->/g, (_, n) =>
    fragment(root, n),
  )
    // the parts that the pages beside the home page share (strony/wspolne.mjs)
    .replace('<!--strony:znaki-->', () => znaki(page))
    .replace('<!--strony:styl-->', () => styl(ARKUSZE[page]))
    .replace(/<!--strony:okruchy:([^>]+?)-->/, (_, tu) => okruchy(tu))
    .replace('<!--strony:naglowek-->', () => naglowek())
    .replace('<!--strony:stopka-->', () => stopka()));
}

// Flags such as --help or --apply outside code/pre are set as code (mono, ligatures off): in Jost the two hyphens become a dash.
function mono(s) {
  s = s.replace(/cee-government-id/g, '<span class="nb">cee-government-id</span>');
  return s
    .split(/(<pre[\s\S]*?<\/pre>|<code[\s\S]*?<\/code>|<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>|<[^>]+>)/)
    .map((part) => (part.startsWith('<') ? part : part.replace(/(^|[\s(\u00a0]|&nbsp;)(--[a-z][a-z-]*)/g, '$1<code>$2</code>')))
    .join('');
}

// Lower-page fragments (dol/dane/fragmenty) as they stand on the page. Editorial decisions, not changes of the product text:
//  - granica-*: the evidence lines ("Dowód: ...") and the duplicate "Nic nie przekracza granicy." stay in the claims file;
//    "--offline" is set as code (mono).
//  - kto-co: the three sentences are the approved ones of the table; the arrow notes ("A → B: ...") are left out.
function fragment(root, n) {
  let s = readFileSync(join(root, 'dol', 'dane', 'fragmenty', `${n}.html`), 'utf8');
  if (n.startsWith('granica-'))
    s = s.replace(/<p class="(?:dowod|nic)">.*?<\/p>\s*/gs, '').replace(/(\bz[ \u00a0])(--offline)\b(?![^<]*<\/code>)/g, '$1<code>$2</code>');
  if (n === 'naruszenie-wybor') {
    // default is 10:05 "Stwierdzone" (as in the key frame); the hour in mono, the name of the event in Jost with a capital letter
    s = s.replace(' checked', '').replace('value="stwierdzone"', 'value="stwierdzone" checked');
    s = s.replace(/<span>(\d\d:\d\d) (\p{L}+)<\/span>/gu, (_, t, w) => `<span><time>${t}</time><span class="nazwa">${w[0].toUpperCase()}${w.slice(1)}</span></span>`);
  }
  if (n === 'kto-co') {
    // labels of the levels as in the key frame (coordinator): the table keeps its own headings for the no-JS copy
    s = s.replace('<b>Automatycznie</b>', '<b>Program robi sam</b>').replace('<b>Z udziałem człowieka</b>', '<b>Decyduje człowiek</b>');
    s = s.replace(/<ul class="lacza">.*?<\/ul>\s*/gs, '');
    s = s.replace('Kontrola porównuje schematy z mapą i kończy się kodem 1. W CI to zatrzymuje build.', 'Kontrola porównuje schematy z mapą i nie przepuszcza pola bez wpisu');
    s = s.replace('Liczba rekordów i osób we wskazanych tabelach, orientacyjna ocena ryzyka z kategorii danych i szkic zgłoszenia', 'Liczba rekordów i osób we wskazanych tabelach, szkic zgłoszenia');
  }
  return s;
}

/** The state of the server-log sentence of the policy: 'days', 'none' or 'unknown' (null, not looked up). */
export function logState(cfg) {
  const v = cfg.privacy?.hostingLogDays;
  if (v === 0) return 'none';
  if (Number.isInteger(v) && v > 0) return 'days';
  return 'unknown';
}

/**
 * The first thing in <head>: whoever comes by www goes to the address without it, with the same path, query and anchor.
 * The form endpoint accepts only that origin (form/template.yaml, ALLOWED_ORIGIN): from www every message was refused.
 * Everywhere else (localhost, a file on a disk) the script does nothing.
 */
export function bezWww(siteUrl) {
  if (!present(siteUrl)) return '';
  const { hostname, origin } = new URL(siteUrl);
  if (hostname.startsWith('www.')) return '';
  return `<script>if(location.hostname==='www.${hostname}')location.replace('${origin}'+location.pathname+location.search+location.hash)</script>`;
}

export function render(html, cfg) {
  const state = logState(cfg);
  const zVat = (netto) => {
    if (!Number.isFinite(netto)) return '';
    const gr = Math.round(netto * 123);
    return gr % 100 === 0 ? String(gr / 100) : (gr / 100).toFixed(2).replace('.', ',');
  };
  cfg = {
    ...cfg,
    fine: { show: cfg.fine?.show === true ? '1' : '' },
    price: { ...cfg.price, firstOpen: cfg.price?.firstLeft > 0 ? '1' : '', firstVat: zVat(cfg.price?.first), fullVat: zVat(cfg.price?.full), careVat: zVat(cfg.price?.care), careMoreVat: zVat(cfg.price?.careMore) },
    privacy: { ...cfg.privacy, logDays: state === 'days' ? '1' : '', logNone: state === 'none' ? '1' : '', logUnknown: state === 'unknown' ? '1' : '' },
  };
  // innermost first, so nested blocks with different keys work
  let prev;
  do {
    prev = html;
    html = html.replace(/<!--if:([\w.]+)-->([\s\S]*?)<!--\/if:\1-->/g, (_, key, body) =>
      present(get(cfg, key)) ? body : '',
    );
    html = html.replace(/<!--ifnot:([\w.]+)-->([\s\S]*?)<!--\/ifnot:\1-->/g, (_, key, body) =>
      present(get(cfg, key)) ? '' : body,
    );
  } while (html !== prev);
  // {{h1}}: the heading of the page itself, for its title and the preview of a link, so that it is written only once
  const h1 = text(html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/)?.[1] ?? '');
  html = html.replaceAll('{{h1}}', () => esc(h1.charAt(0).toLowerCase() + h1.slice(1)));
  html = html.replace('<head>', () => `<head>${bezWww(cfg.siteUrl)}`);
  if (html.includes('<!--jsonld-->')) html = html.replace('<!--jsonld-->', jsonLd(cfg));
  // {{raw:key}}: for use inside a JSON string in the page (quotes and < escaped, no HTML escaping)
  html = html.replace(/\{\{raw:([\w.]+)\}\}/g, (_, key) =>
    JSON.stringify(String(get(cfg, key) ?? ''))
      .slice(1, -1)
      .replace(/</g, '\\u003c'),
  );
  // last, so that words from config.js are set like the rest
  return typografia(
    html.replace(/\{\{([\w.]+)\}\}/g, (_, key) => {
      const v = get(cfg, key);
      return present(v) ? esc(v) : '';
    }),
  );
}

const isHttps = (v) => /^https:\/\/[^\s"'<>]+$/.test(v);

// Errors block a real build; warnings are printed. `draft` turns errors into warnings.
/** `dzis` is the day of the build, YYYY-MM-DD; a test gives its own. */
export function validate(cfg, dzis = new Date().toISOString().slice(0, 10)) {
  const errors = [];
  const warnings = [];
  if (!present(cfg.siteUrl))
    errors.push('siteUrl is empty (canonical, Open Graph, sitemap need it)');
  else if (!isHttps(cfg.siteUrl) || cfg.siteUrl.endsWith('/'))
    errors.push('siteUrl must look like https://example.pl (https, no trailing slash)');
  if (!present(cfg.contactEmail))
    errors.push('contactEmail is empty (footer, privacy policy, form fallback)');
  if (!present(cfg.company?.name))
    errors.push('company.name is empty (data controller in the privacy policy)');
  // Art. 5 ust. 2 pkt 2 of the act on electronic services: the name and the postal address of the provider.
  if (!present(cfg.company?.address)) {
    const powod = 'company.address is empty: the privacy policy and the footer must name the controller with a postal address';
    const d = cfg.company?.addressDecision;
    const dzien = (x) => /^\d{4}-\d{2}-\d{2}$/.test(x ?? '') && !Number.isNaN(Date.parse(x));
    if (d?.bezAdresu !== true || !dzien(d.zdecydowano) || !dzien(d.do)) errors.push(powod);
    else if (dzis > d.do) errors.push(`${powod}. The decision of ${d.zdecydowano} to go without one ended on ${d.do}: decide again`);
    else warnings.push(`NO POSTAL ADDRESS ON THE SITE. Decided on ${d.zdecydowano}, holds until ${d.do}; after that day the build stops`);
  }
  if (logState(cfg) === 'unknown')
    errors.push(
      'privacy.hostingLogDays is null: look up how many days the hosting keeps IP addresses in logs (0 when none) and write the number',
    );
  const { first, firstLeft, full, tables, care, careMore } = cfg.price ?? {};
  if (![care, careMore].every((n) => Number.isInteger(n) && n > 0) || care >= careMore)
    errors.push('price: care and careMore must be whole numbers above 0, care below careMore');
  if (![first, full, tables].every((n) => Number.isInteger(n) && n > 0) || first >= full)
    errors.push('price: first, full and tables must be whole numbers above 0, first below full');
  if (!Number.isInteger(firstLeft) || firstLeft < 0 || firstLeft > 3) errors.push('price.firstLeft must be 0, 1, 2 or 3');
  if (!present(cfg.demoEndpoint))
    warnings.push('demoEndpoint is empty: demo requests fall back to an e-mail link');
  else if (!isHttps(cfg.demoEndpoint)) errors.push('demoEndpoint must be an https URL');
  if (!present(cfg.analytics?.src))
    warnings.push('analytics.src is empty: no visits or conversions are measured');
  if (!present(cfg.links?.github))
    warnings.push('links.github is empty: the free-start section has no repository link');
  if (!present(cfg.founder?.name))
    warnings.push('founder.name is empty: "Kto za tym stoi" does not name a person');
  if (present(cfg.demoEndpoint) && !present(cfg.privacy?.forms))
    warnings.push('privacy.forms is empty: name the form backend in the privacy policy');
  if (!present(cfg.privacy?.hosting))
    warnings.push('privacy.hosting is empty: name the hosting provider in the privacy policy');
  for (const key of [
    'links.github',
    'links.npm',
    'links.docs',
    'founder.linkedin',
    'founder.github',
    'analytics.src',
  ]) {
    const v = get(cfg, key);
    if (present(v) && !isHttps(v)) errors.push(`${key} must be an https URL`);
  }
  return { errors, warnings };
}

// Pictures that come later: in HTML <!--jest:name-->...<!--/jest:name-->, in CSS /*jest:name*/.../*/jest:name*/ stay only when
// kadry/dol/name.webp exists; brak: is the opposite. So a new file is taken by its name and no page asks for a missing one.
export const takePictures = (root, text) =>
  text.replace(
    /(?:<!--|\/\*)(jest|brak):([\w-]+)(?:-->|\*\/)([\s\S]*?)(?:<!--|\/\*)\/\1:\2(?:-->|\*\/)/g,
    (_, kind, name, body) =>
      existsSync(join(root, 'kadry/dol', `${name}.webp`)) === (kind === 'jest') ? body : '',
  );

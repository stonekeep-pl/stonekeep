// Inventory of everything that must survive the redesign, read from a built folder and compared with the
// machine-readable list inwentarz.json (made from the V1 build, and anew from the home page of 28.12.2026).
//
//   node packages/site/test/inwentarz.mjs zbierz <dist-folder> [out.json]   writes the inventory of a build
//   node packages/site/test/inwentarz.mjs sprawdz <dist-folder>             lists what is missing (exit 1 if any)
//
// static.test.mjs imports `sprawdz`, so nothing can disappear silently: a removal is either a failing test or an
// explicit edit of inwentarz.json with a reason in `zmiany` (see the file).
import { existsSync, readFileSync, writeFileSync, readdirSync, statSync } from 'node:fs';
import { join, resolve, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { allEls, classes, norm, parse, rawText, textOf } from './html.mjs';
const say = (s = '') => process.stdout.write(`${s}\n`);

const PAGES = ['index.html', 'proba-krok-po-kroku.html', 'polityka-prywatnosci.html'];

// Phrases of the home page that carry a legal or honesty reservation. They are fragments, not whole paragraphs, so that the
// editor may rewrite around them but not drop the reservation. Kept by hand because a regex cannot tell a reservation from
// an ordinary sentence. Since 28.12.2026 they are the ones of the page "the whole database"; the earlier list is in git.
export const FRAZY = [
  // what the trial does not cover and does not prove (part 6, 28.12.2026 in the evening)
  'Test nie potwierdza zgodności z przepisami o ochronie danych (RODO)',
  'Pomagam tylko przy pytaniach o usuwanie danych i o kopie',
  'Danych poza bazą: plików, poczty, innych usług. Kopii zapasowych też nie czyszczę.',
  'Na razie tylko PostgreSQL: jedna aplikacja, jedna baza',
  'Niektórych baz program jeszcze nie obsłuży. Programista sprawdzi to przed testem: których',
  'Sklep na gotowej platformie zwykle nie ma dostępu do bazy',
  'Przykład dla wymyślonego sklepu',
  'Bez Państwa zgody nic nie znika',
  'nie zauważy błędu w samym planie',
  'nie gwarantuje zgodności z prawem',
  'nie zastępuje porady prawnej',
  'Program nie znajduje wszystkiego',
  // what cannot be undone and what is dangerous
  'Po zakończeniu dane można odzyskać tylko z własnej kopii zapasowej',
  'nie ma jeszcze w npm',
  // who stands behind it
  'Nie mam jeszcze klientów ani zarejestrowanej firmy',
  'na bazie klienta jeszcze go nie robiłem',
  'Płatne testy usunięcia danych zacznę po wydaniu wersji 0.10.0 i rejestracji firmy',
  'Proszę nią nie usuwać ani nie eksportować danych, bo może to objąć także dane innych osób',
  'Nazwisk proszę nie podawać',
  'To dobrowolne i nie wpływa na cenę',
  'jeszcze nie wiem',
  'Firma nie jest jeszcze zarejestrowana',
  'Prawie cały kod powstaje z pomocą AI i widać to w historii zmian',
  // what leaves the machine
  'Nie wysyła do mnie kodu ani danych',
  'Zewnętrzne AI działa tylko wtedy, gdy sami je Państwo włączą',
  'bez konta i bez telemetrii',
  'nie używa plików cookie',
  // the form
  'art. 6 ust. 1 lit. b albo f RODO',
  'Usunę je najpóźniej 12 miesięcy po ostatniej wiadomości',
  'Mogą Państwo wnieść sprzeciw',
  'Tylko do odpowiedzi na tę wiadomość. Bez newslettera.',
  'kontakt@stonekeep.pl',
];

// The reservations of the proofs, on the page for programmers since 28.12.2026 in the evening.
export const FRAZY_PROBA = [
  'Program nie znajduje wszystkiego',
  'od 54 do 69 na 100 kolumn',
  'wymyślone osoby',
  'PRZYKŁAD, dane wymyślone',
  'To próba na kopii. Prawdziwe usunięcie z bazy produkcyjnej to osobny krok i osobny zapis.',
  'Do bazy próbnej wróciła osoba usunięta wcześniej, bo kopia powstała przed jej usunięciem',
  'To nie jest niezależny audyt',
  'Bazy produkcyjnej nie zmieniano',
  'Role, daty i nazwy firm w tym przykładzie są wymyślone',
  'Protokół opisuje jedną bazę w jednym dniu. Nie jest oceną prawną.',
  'nazwisk w środku tekstów',
  'firmy i ich użytkownicy wskazują na siebie nawzajem',
  'Jeśli testu nie da się zrobić, nic Państwo nie płacą',
];

// Prices in words (the figures stand in config.js, price), versions and licence marks: exact needles.
export const CENY = ['Rozmowa jest bezpłatna', 'Płacą Państwo dopiero po otrzymaniu trzech plików z protokołem', 'nie oferta w rozumieniu Kodeksu cywilnego. Zamówień jeszcze nie przyjmuję'];
export const WERSJE = ['0.9.0', '0.10.0', 'Apache-2.0'];

// ids that belonged to the V1 scene only; they may go. Everything else that is an anchor or a form id must stay.
export const WYCOFANE_V1 = new Set([
  'ziarno',
  'cien-szeroki',
  'cien-waski',
  'farba',
  'lico',
  'hw-lewa',
  'hw-prawa',
  'hw-stoi',
  'ht-lewa',
  'ht-prawa',
  'ht-stoi',
  'scena-blok',
  'w-sciana',
  'w-warstwa',
  'w-karty',
  'w-profil',
  'w-faktura',
  't-sciana',
  't-warstwa',
  't-karty',
  't-profil',
  't-faktura',
  'scena-przekroj',
  'nowe-pole',
  'sw-skala',
  'st-skala',
  'jak-h',
  'suwak',
  'przesun',
  'zostaje',
  'scena-zostaje',
  'ew-sciana',
  'ew-faktura',
  'ew-profil',
  'ew-zadanie',
  'et-sciana',
  'et-faktura',
  'et-profil',
  'zostaje-h',
  'raport',
  'scena-odcisk',
  'raport-h',
]);

const read = (dist, f) => readFileSync(join(dist, f), 'utf8');
const clean = (s) =>
  s
    .replace(/[\u00a0\u202f]/g, ' ')
    .replace(/\u00ad/g, '')
    .replace(/\s+/g, ' ')
    .trim();
const visibleText = (doc) => {
  const body = allEls(doc).find((e) => e.tag === 'body') ?? doc;
  // Recorded terminal output (.plyta-polecenie, .ref-polecenie) is a quotation of the program, not a claim of the page: a reservation
  // that only occurs inside a recording does not count as the reservation of the page.
  const sansPre = (n) => (n.type === 'text' ? n : /\b(plyta|ref)-polecenie\b/.test(n.attrs?.class ?? '') ? { type: 'text', value: '' } : { ...n, kids: (n.kids ?? []).map(sansPre) });
  return clean(textOf(sansPre(body)));
};
const isSvgChild = (el) => {
  for (let p = el.parent; p; p = p.parent) if (p.tag === 'svg') return true;
  return false;
};

function pageInventory(dist, file) {
  const html = read(dist, file);
  const doc = parse(html);
  const els = allEls(doc);
  const head = els.find((e) => e.tag === 'head');
  const inHead = head ? allEls(head) : [];
  const meta = {};
  for (const e of inHead) {
    if (e.tag === 'meta' && e.attrs.content !== undefined) {
      const key = e.attrs.name ?? e.attrs.property;
      if (key) meta[key] = clean(e.attrs.content);
    }
  }
  const linksInHead = inHead
    .filter((e) => e.tag === 'link')
    .map((e) => ({
      rel: e.attrs.rel,
      href: e.attrs.href,
      type: e.attrs.type ?? null,
      sizes: e.attrs.sizes ?? null,
    }))
    .filter((l) => /canonical|icon|manifest/.test(l.rel ?? ''))
    .map((l) => ({ ...l, href: l.href.replace(/\?v=[0-9a-f]+$/, '') }));
  const ld = els
    .filter((e) => e.tag === 'script' && e.attrs.type === 'application/ld+json')
    .map((e) => JSON.parse(rawText(e)));

  const anchors = [
    ...new Set(
      els
        .filter((e) => e.tag === 'a' && /^#./.test(e.attrs.href ?? ''))
        .map((e) => e.attrs.href.slice(1)),
    ),
  ].sort();
  const formIds = [
    ...new Set(
      els
        .filter((e) => e.tag === 'form')
        .flatMap((f) => allEls(f))
        .map((e) => e.attrs.id)
        .filter(Boolean),
    ),
  ];
  const ids = [
    ...new Set([
      ...anchors,
      ...formIds,
      ...[
        'top',
        'tresc',
        'demoForm',
        'site-config',
        'formDone',
        'formMsg',
        'formDoneTitle',
        'formDoneText',
        // the old addresses of the proofs: links to them are out there
        'protokol',
        'kopia',
        'porownanie',
        'polecenia',
      ].filter((i) => els.some((e) => e.attrs.id === i)),
    ]),
  ]
    .filter((i) => els.some((e) => e.attrs.id === i))
    .filter((i) => !WYCOFANE_V1.has(i))
    .sort();

  const links = [];
  const seen = new Set();
  for (const a of els.filter(
    (e) => e.tag === 'a' && e.attrs.href && !e.attrs.href.startsWith('#'),
  )) {
    const rec = {
      href: a.attrs.href.replace(/\?v=[0-9a-f]+$/, ''),
      target: a.attrs.target ?? null,
      rel: (a.attrs.rel ?? '').split(/\s+/).filter(Boolean).sort(),
    };
    const k = JSON.stringify(rec);
    if (!seen.has(k)) {
      seen.add(k);
      links.push(rec);
    }
  }
  const cta = [];
  for (const e of els.filter((x) => x.attrs['data-cta'] !== undefined))
    cta.push({
      name: e.attrs['data-cta'],
      tag: e.tag,
      href: e.attrs.href ?? null,
      text: clean(textOf(e)),
    });

  const copies = els
    .filter((e) => e.attrs['data-copy-src'] !== undefined)
    .map((e) => clean(textOf(e)));
  const scripts = els.filter((e) => e.tag === 'script' && e.attrs.id === 'site-config');
  const siteConfig = scripts.length ? JSON.parse(rawText(scripts[0])) : null;

  const form = els.find((e) => e.tag === 'form');
  let formInv = null;
  if (form) {
    const inner = allEls(form);
    const fields = inner
      .filter((e) => ['input', 'textarea', 'select', 'button'].includes(e.tag))
      .map((e) => ({
        tag: e.tag,
        id: e.attrs.id ?? null,
        name: e.attrs.name ?? null,
        type: e.attrs.type ?? (e.tag === 'input' ? 'text' : null),
        value:
          e.attrs.type === 'radio' || e.attrs.type === 'checkbox' ? (e.attrs.value ?? null) : null,
        required: e.attrs.required !== undefined,
        autocomplete: e.attrs.autocomplete ?? null,
      }));
    const legends = inner.filter((e) => e.tag === 'legend').map((e) => clean(textOf(e)));
    const labels = inner
      .filter((e) => e.tag === 'label' && e.attrs.for)
      .map((e) => ({ for: e.attrs.for, text: clean(textOf(e)).slice(0, 60) }));
    const msg = inner.find((e) => e.attrs.id === 'formMsg');
    const consentLink = inner.find(
      (e) => e.tag === 'a' && /polityka-prywatnosci/.test(e.attrs.href ?? ''),
    );
    formInv = {
      id: form.attrs.id,
      novalidate: form.attrs.novalidate !== undefined,
      fields,
      legends,
      labels,
      msgRole: msg ? (msg.attrs.role ?? null) : null,
      msgLive: msg ? (msg.attrs['aria-live'] ?? null) : null,
      consentLink: consentLink
        ? {
            href: consentLink.attrs.href,
            target: consentLink.attrs.target ?? null,
            rel: consentLink.attrs.rel ?? null,
          }
        : null,
      doneTexts: ['formDoneTitle', 'formDoneText'].map((i) =>
        clean(textOf(els.find((e) => e.attrs.id === i) ?? { type: 'text', value: '' })),
      ),
      submitText: clean(
        textOf(inner.find((e) => e.attrs.id === 'demoSubmit') ?? { type: 'text', value: '' }),
      ),
    };
  }
  const headings = els
    .filter((e) => ['h1', 'h2'].includes(e.tag) && !isSvgChild(e))
    .map((e) => clean(textOf(e)));
  return {
    lang: els.find((e) => e.tag === 'html')?.attrs.lang ?? null,
    title: clean(textOf(inHead.find((e) => e.tag === 'title') ?? { type: 'text', value: '' })),
    meta,
    headLinks: linksInHead,
    jsonld: ld,
    ids,
    anchors,
    links,
    cta,
    copies,
    siteConfig,
    form: formInv,
    headings,
    text: visibleText(doc),
    h1Count: els.filter((e) => e.tag === 'h1').length,
  };
}

const walkFiles = (dir, base = dir, out = []) => {
  for (const n of readdirSync(dir)) {
    const p = join(dir, n);
    if (statSync(p).isDirectory()) walkFiles(p, base, out);
    else out.push(relative(base, p).replace(/\\/g, '/'));
  }
  return out;
};

/** Reads a build and returns everything the inventory records (the visible text itself is not stored). */
export function zbierz(distIn) {
  const dist = resolve(distIn);
  const pages = {};
  for (const f of PAGES) {
    const p = pageInventory(dist, f);
    pages[f] = p;
  }
  const idx = pages['index.html'];
  const all = idx.text;
  const miss = (arr) => arr.filter((s) => !all.includes(clean(s)));
  const proba = pages['proba-krok-po-kroku.html'].text;
  const bad = [...miss(FRAZY), ...miss(CENY), ...miss(WERSJE), ...FRAZY_PROBA.filter((s) => !proba.includes(clean(s)))];
  if (bad.length)
    throw new Error(
      `these inventory phrases are not in ${dist} (typo or wrong source): ${JSON.stringify(bad)}`,
    );
  const articles = [
    ...new Set(
      [...all.matchAll(/art\.\s?\d+(?:\s?ust\.\s?\d+)?(?:\s?lit\.\s?[a-z])?/g)].map((m) =>
        clean(m[0]),
      ),
    ),
  ].sort();
  const numbers = [
    ...new Set(
      [...all.matchAll(/\b\d+[\d ]*\s?(?:zł|godzin\w*|dni\w*|miesi\w+)\b/g)].map((m) =>
        clean(m[0]),
      ),
    ),
  ].sort();
  const files = walkFiles(dist).filter((f) =>
    /^(robots\.txt|sitemap\.xml|znak[^/]*|og-[\w-]+\.png|polityka-prywatnosci\.html|przyklad\/.*)$/.test(
      f,
    ),
  );
  const slim = (p) => {
    const { text, ...rest } = p;
    return { ...rest, textLength: text.length };
  };
  return {
    schemat: 1,
    zrodlo: 'home page of 28.12.2026 with the new top, the proofs on a page of their own (branch gora-prosta)',
    pages: Object.fromEntries(Object.entries(pages).map(([k, v]) => [k, slim(v)])),
    frazy: FRAZY.map(clean),
    frazyProba: FRAZY_PROBA.map(clean),
    ceny: CENY.map(clean),
    wersje: WERSJE.map(clean),
    artykuly: articles,
    liczby: numbers,
    pliki: files.sort(),
    wycofaneIdV1: [...WYCOFANE_V1].sort(),
    zmiany: [],
  };
}

const sameSet = (a, b) => a.length === b.length && a.every((x) => b.includes(x));

/** Compares a build with the inventory. Returns a list of problems (empty list = nothing is missing). */
export function sprawdz(distIn, inv) {
  const dist = resolve(distIn);
  const problems = [];
  const waived = new Set((inv.zmiany ?? []).map((z) => z.id));
  const add = (id, msg) => {
    if (!waived.has(id)) problems.push(`${id}: ${msg}`);
  };
  const cur = {};
  for (const f of PAGES) {
    if (!existsSync(join(dist, f))) {
      add(`plik:${f}`, 'missing page');
      continue;
    }
    cur[f] = pageInventory(dist, f);
  }
  for (const [f, was] of Object.entries(inv.pages)) {
    const now = cur[f];
    if (!now) continue;
    const at = (x) => `${f} ${x}`;
    if (now.lang !== was.lang) add(at('lang'), `${now.lang} instead of ${was.lang}`);
    if (now.h1Count !== 1) add(at('h1'), `${now.h1Count} h1 elements, expected exactly one`);
    // SEO: fixed values must be equal, editorial ones must exist and stay Polish and sane
    const FIXED = [
      'viewport',
      'robots',
      'google-site-verification',
      'theme-color',
      'og:type',
      'og:locale',
      'og:site_name',
      'og:url',
      'og:image',
      'og:image:width',
      'og:image:height',
      'twitter:card',
    ];
    for (const k of FIXED)
      if (k in was.meta && now.meta[k] !== was.meta[k])
        add(at(`meta ${k}`), `"${now.meta[k] ?? '(missing)'}" instead of "${was.meta[k]}"`);
    const EDIT = ['description', 'og:title', 'og:description', 'og:image:alt'];
    for (const k of EDIT)
      if (k in was.meta && !(now.meta[k] ?? '').length) add(at(`meta ${k}`), 'missing or empty');
    if (!now.title || !/Stonekeep/.test(now.title) || now.title.length > 80)
      add(at('title'), `"${now.title}"`);
    if ((now.meta.description ?? '').length < 70 || (now.meta.description ?? '').length > 200)
      add(at('meta description'), 'length outside 70..200');
    for (const l of was.headLinks) {
      const same = now.headLinks.some(
        (n) => n.rel === l.rel && n.href === l.href && n.type === l.type && n.sizes === l.sizes,
      );
      if (!same) add(at(`head link ${l.rel} ${l.href}`), 'missing');
    }
    // JSON-LD: the same graph
    const strip = (g) => JSON.stringify(g);
    if (strip(now.jsonld) !== strip(was.jsonld))
      add(
        at('JSON-LD'),
        'the structured data differs from the inventory (Organization/SoftwareApplication/prices/urls)',
      );
    // ids and anchors
    for (const id of was.ids) if (!now.ids.includes(id)) add(at(`id #${id}`), 'missing');
    for (const id of now.anchors)
      if (!cur[f].ids.includes(id) && !allEls(parse(read(dist, f))).some((e) => e.attrs.id === id))
        add(at(`anchor #${id}`), 'a link points at an id that does not exist');
    // links
    for (const l of was.links) {
      const m = now.links.filter((n) => n.href === l.href);
      if (!m.length) add(at(`link ${l.href}`), 'missing');
      else if (!m.some((n) => n.target === l.target && l.rel.every((r) => n.rel.includes(r))))
        add(at(`link ${l.href}`), `target/rel changed (was ${l.target} ${l.rel.join(',')})`);
    }
    for (const n of now.links)
      if (n.target === '_blank' && !(n.rel.includes('noopener') || n.rel.includes('noreferrer')))
        add(at(`link ${n.href}`), 'target=_blank without rel=noopener');
    // data-cta: every name keeps its destination
    for (const c of was.cta) {
      const m = now.cta.filter((n) => n.name === c.name);
      if (!m.length) add(at(`data-cta ${c.name}`), 'missing');
      else if (!m.some((n) => n.href === c.href))
        add(at(`data-cta ${c.name}`), `href changed (was ${c.href})`);
    }
    // copy buttons
    for (const c of was.copies)
      if (!now.copies.includes(c)) add(at(`copy source "${c}"`), 'missing');
    // config
    if (JSON.stringify(now.siteConfig) !== JSON.stringify(was.siteConfig))
      add(at('site-config'), 'differs');
    // form contract
    if (was.form) {
      const nf = now.form;
      if (!nf) add(at('form'), 'missing');
      else {
        const key = (x) =>
          `${x.tag}|${x.id}|${x.name}|${x.type}|${x.value}|${x.required}|${x.autocomplete}`;
        for (const x of was.form.fields)
          if (!nf.fields.some((y) => key(y) === key(x)))
            add(at(`form field ${x.id ?? x.name ?? x.value}`), `changed or missing: ${key(x)}`);
        for (const k of ['id', 'novalidate', 'msgRole', 'msgLive', 'submitText'])
          if (nf[k] !== was.form[k]) add(at(`form ${k}`), `${nf[k]} instead of ${was.form[k]}`);
        if (JSON.stringify(nf.consentLink) !== JSON.stringify(was.form.consentLink))
          add(at('form consent link'), 'differs');
        if (!sameSet(nf.legends, was.form.legends)) add(at('form legends'), 'differ');
        for (const l of was.form.labels)
          if (!nf.labels.some((n) => n.for === l.for))
            add(at(`form label for=${l.for}`), 'missing');
      }
    }
    // headings: the page keeps its H2 topics (wording may change, count must not collapse)
    if (now.headings.length < Math.ceil(was.headings.length * 0.5))
      add(at('headings'), `${now.headings.length} headings against ${was.headings.length}`);
  }
  // texts (index page only)
  const idx = cur['index.html'];
  if (idx) {
    const all = idx.text;
    for (const s of inv.frazy)
      if (!all.includes(s)) add(`fraza:${s.slice(0, 48)}`, `missing: "${s}"`);
    for (const s of inv.ceny) if (!all.includes(s)) add(`cena:${s}`, `price text missing: "${s}"`);
    for (const s of inv.wersje)
      if (!all.includes(s)) add(`wersja:${s}`, `version mark missing: "${s}"`);
    for (const s of inv.artykuly)
      if (!all.includes(s)) add(`artykul:${s}`, `legal reference missing: "${s}"`);
    for (const s of inv.liczby) if (!all.includes(s)) add(`liczba:${s}`, `figure missing: "${s}"`);
    // the first screen and the names of the parts under it
    for (const s of [
      'Prośba o usunięcie danych może skończyć się karą. Warto się przygotować',
      'Ani test, ani program nie chronią przed karą.',
      'Porozmawiajmy',
      'Kiedy to się przydaje',
      'Dokument można wygenerować w sekundę. Wynik trzeba sprawdzić na bazie',
      'Stonekeep pracuje, Państwo zatwierdzają plan',
      'Usunięta osoba może wrócić',
      'Czego to nie obejmuje',
    ])
      if (!all.includes(s)) add(`kadr:${s}`, `text of the first screen missing: "${s}"`);
  }
  const proba = cur['proba-krok-po-kroku.html'];
  if (proba) {
    for (const s of [...inv.frazyProba, 'Anna zniknęła. Została jej faktura. Bogdan został.', 'Celina wróciła z kopii', 'Jak powtórzyć porównanie: cztery polecenia'])
      if (!proba.text.includes(s)) add(`proba:${s.slice(0, 48)}`, `missing on the page for programmers: "${s}"`);
  }
  for (const f of inv.pliki) if (!existsSync(join(dist, f))) add(`plik:${f}`, 'file missing');
  // mojibake and replacement characters: Polish letters must be intact in every page
  for (const f of PAGES) {
    const t = existsSync(join(dist, f)) ? read(dist, f) : '';
    if (/�|Ã[\u0080-¿]|Å[\u0080-¿]|Ä[\u0080-¿]/.test(t))
      add(`kodowanie:${f}`, 'replacement character or mojibake');
  }
  return problems;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [cmd, dir, out] = process.argv.slice(2);
  if (cmd === 'zbierz' && dir) {
    const inv = zbierz(dir);
    if (out) writeFileSync(out, `${JSON.stringify(inv, null, 2)}\n`);
    else say(JSON.stringify(inv, null, 2));
  } else if (cmd === 'sprawdz' && dir) {
    const inv = JSON.parse(readFileSync(new URL('./inwentarz.json', import.meta.url), 'utf8'));
    const p = sprawdz(dir, inv);
    for (const x of p) say(`MISSING ${x}`);
    say(p.length ? `${p.length} problem(s)` : 'inventory complete');
    process.exitCode = p.length ? 1 : 0;
  } else {
    say('usage: inwentarz.mjs zbierz <dist> [out.json] | sprawdz <dist>');
    process.exitCode = 2;
  }
}
// kept for tests that want the same helpers
export { classes, norm };

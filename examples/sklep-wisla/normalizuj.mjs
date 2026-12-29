// Helpers for demo.test.mjs: normalise demo output for comparison and search it for personal values.
// Everything that normalisation may remove is listed in USUWANE; nothing else is touched.
import { Buffer } from 'node:buffer';
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { pathToFileURL } from 'node:url';

/** What may legitimately differ between two clean runs. The test prints this list. */
export const USUWANE = [
  { id: 'czasy', opis: 'top-level key "czasy" of wynik.json (times, durations)' },
  {
    id: 'sumaManifestu',
    opis: 'raport.sumaManifestu, only when it has the shape of a hash (it covers timestamps and run id)',
  },
  {
    id: 'czas',
    opis: 'ISO-8601 date-times and Polish "dd.mm.rrrr, gg:mm[:ss]" and "rrrr-mm-dd, gg:mm:ss" date-times (date alone is kept)',
  },
  { id: 'czas-trwania', opis: 'durations written as "123 ms", "45 sek" or "0,84 s"' },
  { id: 'uuid', opis: 'UUIDs' },
  { id: 'przebieg', opis: 'run ids written as run-/przebieg-/bieg- plus hex' },
  { id: 'port', opis: 'port numbers after 127.0.0.1: and localhost:' },
  {
    id: 'sciezki',
    opis: 'absolute paths: output folder, repository, temp folder, cwd, drive-letter paths (any slash style, URL, JSON-escaped)',
  },
  {
    id: 'skrot-w-plikach-raportu',
    opis: '64-hex digests inside report files other than wynik.json (manifests hash files that hold timestamps)',
  },
];

// Also "2026-12-28, 02:14:05", the time of the search in the report for the client.
const RE_ISO = /\d{4}-\d{2}-\d{2}(?:[T ]|, )\d{2}:\d{2}:\d{2}(?:[.,]\d+)?(?:Z|[+-]\d{2}:?\d{2})?/g;
const RE_PL_CZAS = /\d{1,2}\.\d{2}\.\d{4},?\s+\d{1,2}:\d{2}(?::\d{2})?/g;
const RE_DUR = /\b\d+(?:[.,]\d+)?\s?(?:ms|sek\.?)(?![\p{L}\d])|\b\d+[.,]\d+\s?s(?![\p{L}\d])/gu;
const RE_UUID = /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi;
const RE_RUN = /\b(?:run|przebieg|bieg)[-_][0-9a-f]{6,}\b/gi;
const RE_PORT = /\b(127\.0\.0\.1|localhost):\d{2,5}\b/g;
const RE_DRIVE = /\b[A-Za-z]:(?:[\\/]|\\\\)[^\s"'<>|*?]*/g;
const RE_COMMIT = /\b[0-9a-f]{40}\b/g;
const RE_HASH64 = /\b[0-9a-f]{64}\b/gi;
const RE_HASH_SHAPE = /^[0-9a-f]{32,128}$/i;

function variants(path) {
  const p = String(path);
  const fwd = p.split(sep).join('/').replace(/\\/g, '/');
  const bwd = fwd.replace(/\//g, '\\');
  const set = new Set([p, fwd, bwd, bwd.replace(/\\/g, '\\\\')]);
  try {
    const url = pathToFileURL(p).href;
    set.add(url);
    set.add(url.replace(/^file:\/\/\//, 'file://'));
  } catch {
    // not an absolute path: only the plain variants apply
  }
  set.add(encodeURI(fwd));
  return [...set].filter((v) => v.length > 3).sort((a, b) => b.length - a.length);
}

function replaceAllLiteral(text, needle, to) {
  return text.split(needle).join(to);
}

/** roots: [{ path, etykieta }]. Longest paths are replaced first. */
export function normalizujTekst(text, { korzenie = [], plikRaportu = false } = {}) {
  let t = String(text);
  const wszystkie = korzenie
    .flatMap((k) => variants(k.path).map((v) => ({ v, e: k.etykieta })))
    .sort((a, b) => b.v.length - a.v.length);
  for (const { v, e } of wszystkie) t = replaceAllLiteral(t, v, e);
  t = t.replace(RE_ISO, '<CZAS>').replace(RE_PL_CZAS, '<CZAS>');
  t = t.replace(RE_DUR, '<CZAS-TRWANIA>');
  t = t.replace(RE_UUID, '<UUID>').replace(RE_RUN, '<PRZEBIEG>');
  t = t.replace(RE_PORT, '$1:<PORT>');
  t = t.replace(RE_DRIVE, '<ABS>');
  t = t.replace(RE_COMMIT, '<COMMIT>');
  if (plikRaportu) t = t.replace(RE_HASH64, '<SHA256>');
  return t;
}

function sortKeys(v) {
  if (Array.isArray(v)) return v.map(sortKeys);
  if (v && typeof v === 'object') {
    return Object.fromEntries(
      Object.keys(v)
        .sort()
        .map((k) => [k, sortKeys(v[k])]),
    );
  }
  return v;
}

/** Normalise the parsed wynik.json model. Returns a new canonical value. */
export function normalizujModel(model, opcje = {}) {
  const kopia = JSON.parse(JSON.stringify(model));
  if (kopia && typeof kopia === 'object') {
    if ('czasy' in kopia) kopia.czasy = '<CZASY>';
    const suma = kopia.raport?.sumaManifestu;
    if (typeof suma === 'string' && RE_HASH_SHAPE.test(suma)) kopia.raport.sumaManifestu = '<HASH>';
  }
  const tekst = normalizujTekst(JSON.stringify(sortKeys(kopia)), opcje);
  return JSON.parse(tekst);
}

function jestTekstem(buf) {
  return !buf.includes(0);
}

export function wypiszPliki(dir) {
  const wynik = [];
  const idz = (d) => {
    for (const nazwa of readdirSync(d).sort()) {
      const pelna = join(d, nazwa);
      if (statSync(pelna).isDirectory()) idz(pelna);
      else wynik.push(pelna);
    }
  };
  idz(dir);
  return wynik.map((p) => ({ pelna: p, wzgledna: relative(dir, p).split(sep).join('/') }));
}

/** Map relative path -> canonical content. wynik.json is compared structurally. */
export function normalizujFolder(dir, korzenie = []) {
  const opcje = { korzenie: [{ path: dir, etykieta: '<OUT>' }, ...korzenie] };
  const mapa = new Map();
  for (const { pelna, wzgledna } of wypiszPliki(dir)) {
    const buf = readFileSync(pelna);
    const nazwa = normalizujTekst(wzgledna, opcje);
    if (!jestTekstem(buf)) {
      mapa.set(nazwa, `binary:${createHash('sha256').update(buf).digest('hex')}`);
    } else if (wzgledna === 'wynik.json') {
      mapa.set(
        nazwa,
        JSON.stringify(normalizujModel(JSON.parse(buf.toString('utf8')), opcje), null, 1),
      );
    } else {
      mapa.set(nazwa, normalizujTekst(buf.toString('utf8'), { ...opcje, plikRaportu: true }));
    }
  }
  return mapa;
}

/** Returns a list of human-readable differences, empty when equal. */
export function porownaj(a, b) {
  const roznice = [];
  for (const k of new Set([...a.keys(), ...b.keys()])) {
    if (!a.has(k)) roznice.push(`only in second: ${k}`);
    else if (!b.has(k)) roznice.push(`only in first: ${k}`);
    else if (a.get(k) !== b.get(k)) roznice.push(`content differs: ${k}`);
  }
  return roznice;
}

// ---- search for personal values -------------------------------------------------

/** All string and number leaves of a JSON value, as strings. Keys are not values. */
export function liscie(v, out = []) {
  if (typeof v === 'string') out.push(v);
  else if (typeof v === 'number') out.push(String(v));
  else if (Array.isArray(v)) v.forEach((x) => liscie(x, out));
  else if (v && typeof v === 'object') Object.values(v).forEach((x) => liscie(x, out));
  return out;
}

function htmlEscape(s) {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function htmlNumeryczne(s, hex) {
  return [...s]
    .map((c) =>
      c.codePointAt(0) > 127
        ? `&#${hex ? 'x' + c.codePointAt(0).toString(16) : c.codePointAt(0)};`
        : c,
    )
    .join('');
}

function base64Warianty(s) {
  // Three alignments, so the value is found wherever it starts inside a larger base64 string.
  const wynik = [];
  const bajty = Buffer.from(s, 'utf8');
  for (let przod = 0; przod < 3; przod++) {
    const b64 = Buffer.concat([Buffer.alloc(przod, 0x41), bajty]).toString('base64');
    // Drop characters that depend on neighbouring bytes at both ends.
    const od = przod === 0 ? 0 : przod === 1 ? 2 : 3;
    const doo = b64.length - 3;
    const rdzen = b64.slice(od, Math.max(od, doo)).replace(/=+$/, '');
    if (rdzen.length >= 8) {
      wynik.push(rdzen, rdzen.replace(/\+/g, '-').replace(/\//g, '_'));
    }
  }
  return wynik;
}

/** Needles: [{ rodzaj, igla }] all lower-cased; the haystack is lower-cased too. */
export function igly(wartosc) {
  const v = String(wartosc);
  const lista = [];
  const dodaj = (rodzaj, s) => {
    if (s && s.length >= 3) lista.push({ rodzaj, igla: s.toLowerCase() });
  };
  dodaj('tekst', v);
  dodaj('tekst-NFD', v.normalize('NFD'));
  dodaj('html', htmlEscape(v));
  dodaj('html-numeryczny', htmlNumeryczne(htmlEscape(v), false));
  dodaj('html-hex', htmlNumeryczne(htmlEscape(v), true));
  const url = encodeURIComponent(v);
  dodaj('url', url);
  dodaj('url-plus', url.replace(/%20/g, '+'));
  dodaj(
    'url-calosc',
    [...v].map((c) => (/[A-Za-z0-9\-_.~]/.test(c) ? c : encodeURIComponent(c))).join(''),
  );
  for (const b of base64Warianty(v)) dodaj('base64', b);
  // base64 is case-sensitive in meaning, but the brief asks for a case-insensitive search: both are lower-cased.
  return lista;
}

function dekodujJson(s) {
  return s.replace(/\\u([0-9a-fA-F]{4})/g, (_, h) => String.fromCharCode(parseInt(h, 16)));
}

/** Returns [{ zrodlo, wartoscNr, rodzaj }] for every needle found. Never returns the value itself. */
export function szukajWartosci(zrodla, wartosci) {
  const znalezione = [];
  const stogi = zrodla.map(({ nazwa, tekst }) => ({
    nazwa,
    teksty: [
      tekst.toLowerCase(),
      dekodujJson(tekst).toLowerCase(),
      tekst.normalize('NFC').toLowerCase(),
    ],
  }));
  wartosci.forEach((w, nr) => {
    const needles = igly(w);
    for (const { nazwa, teksty } of stogi) {
      for (const { rodzaj, igla } of needles) {
        if (teksty.some((t) => t.includes(igla)))
          znalezione.push({ zrodlo: nazwa, wartoscNr: nr, rodzaj });
      }
    }
  });
  return znalezione;
}

/** Sources for the search: every file (utf-8), every relative path, plus extra named texts (stdout, stderr). */
export function zrodlaZFolderu(dir, dodatkowe = []) {
  const zrodla = [...dodatkowe];
  for (const { pelna, wzgledna } of wypiszPliki(dir)) {
    zrodla.push({ nazwa: `plik:${wzgledna}`, tekst: readFileSync(pelna).toString('utf8') });
    zrodla.push({ nazwa: `sciezka:${wzgledna}`, tekst: wzgledna });
  }
  return zrodla;
}

/**
 * Which of the picked files may be opened. Decided from the name and the size alone: a file that is
 * refused here is never read.
 */
import { DEFAULT_EXCLUDED_DIRS, MAX_FILE_BYTES } from '../../core/src/browser.ts';
import { isDoctrineXmlPath, isEntityPath, isPhpMigrationPath } from './zamiast/czytniki.js';

export const LIMITY = {
  plik: MAX_FILE_BYTES,
  razem: 30 * 1024 * 1024,
  ile: 2000,
  nazw: 200_000,
};

const WLASNE = new Set(['stonekeep.config.json', 'stonekeep-datamap.json']);
const OMIJANE = new Set(DEFAULT_EXCLUDED_DIRS);
const SEKRET = new RegExp(
  [
    String.raw`^\.env`,
    String.raw`\.env$`,
    String.raw`\.(?:pem|key|p12|pfx|jks|keystore|ppk|kdbx|asc|gpg|crt|cer|der|tfvars|tfstate|ovpn)(?:\.|$)`,
    String.raw`^id_(?:rsa|dsa|ecdsa|ed25519)`,
    String.raw`^\.(?:npmrc|netrc|pgpass|htpasswd|git-credentials|pypirc|dockercfg)$`,
  ].join('|'),
  'i',
);
/** Words that name a table in `password_resets.sql`, but a file of secrets in `credentials.json`. */
const SLOWO_SEKRET =
  /(?:^|[._-])(?:secrets?|credentials?|creds|passwords?|passwd|hasla?|tokens?|apikeys?|kubeconfig|service[-_]?account)(?:[._-]|$)/i;
const ARCHIWUM = /\.(?:zip|7z|rar|tar|t?gz|tgz|bz2|xz|zst|jar|war|iso|dmg|cab)$/i;
const ZRZUT = /\.(?:dump|bak|backup|sqlite3?|db|mdb|accdb|csv|tsv|xlsx?|ods|parquet)$/i;
/** JSON and YAML hold everything from translations to passwords: only names that speak of a schema. */
const O_SCHEMACIE =
  /(?:^|[/._-])(?:schemas?|schemat|openapi|swagger|api|apis|definitions?|models?|spec|specs|contracts?|dto)(?:[/._-]|$)/i;
const ENCJA = /(?:^|\/)(?:entity|entities|encje|models?)\/[^/]+$|\.(?:entity|model)\.[cm]?ts$/i;
/**
 * Where a schema may lie that only the program reads: a migration or an entity in PHP, a mapping of
 * Doctrine in XML, a schema of Drizzle. Such a file is opened so that the page can name it, with the
 * marks of the program, as one it does not read. Refused as "code" it would look like a file without a schema.
 */
const DRIZZLE = /(?:^|\/)(?:db|database|drizzle|schemas?)\/[^/]+$|(?:^|\/)schema\.[cm]?ts$/i;
const tylkoProgram = (sciezka) =>
  /\.php$/i.test(sciezka)
    ? isPhpMigrationPath(sciezka) || isEntityPath(sciezka)
    : isDoctrineXmlPath(sciezka);

/** @returns {string | null} why the file stays closed, or null when it may be read */
export function powodOdmowy({ sciezka, rozmiar, wskazany }) {
  const nazwa = sciezka.split('/').pop() ?? '';
  const schemat = /\.(?:sql|prisma|[cm]?ts)$/i.test(nazwa);
  if (SEKRET.test(nazwa) || (!schemat && SLOWO_SEKRET.test(nazwa))) return 'sekret';
  if (ARCHIWUM.test(nazwa)) return 'archiwum';
  if (
    sciezka
      .split('/')
      .slice(0, -1)
      .some((f) => OMIJANE.has(f))
  )
    return 'folder';
  if (ZRZUT.test(nazwa)) return 'dane';
  if (WLASNE.has(nazwa)) return sciezka === nazwa ? null : 'inne';
  if (/\.d\.[cm]?ts$/i.test(nazwa)) return 'kod';
  if (/\.[cm]?ts$/i.test(nazwa)) {
    if (!ENCJA.test(sciezka) && !DRIZZLE.test(sciezka)) return 'kod';
  } else if (/\.(?:json|ya?ml)$/i.test(nazwa)) {
    if (!wskazany && !O_SCHEMACIE.test(sciezka)) return 'json';
  } else if (!/\.(?:sql|prisma)$/i.test(nazwa) && !tylkoProgram(sciezka)) {
    return KOD.test(nazwa) ? 'kod' : 'inne';
  }
  if (rozmiar > LIMITY.plik) return 'duzy';
  return null;
}
const KOD =
  /\.(?:[cm]?jsx?|tsx|py|rb|php|java|kt|kts|cs|go|rs|c|cc|cpp|h|hpp|swift|scala|ex|exs|sh|bash|ps1|bat|cmd|vue|svelte|html?|css|scss)$/i;

/** Splits the picked files into those to read and those that stay closed, with the reason. */
export function plan(pliki) {
  const czytaj = [];
  const odmowy = new Map();
  let bajty = 0;
  pliki.forEach((p, i) => {
    let powod = powodOdmowy(p);
    if (!powod && (czytaj.length >= LIMITY.ile || bajty + p.rozmiar > LIMITY.razem))
      powod = 'limit';
    if (!powod) {
      czytaj.push(i);
      bajty += p.rozmiar;
      return;
    }
    const wpis = odmowy.get(powod) ?? { powod, ile: 0, przyklady: [] };
    wpis.ile += 1;
    if (wpis.przyklady.length < 50) wpis.przyklady.push(p.sciezka);
    odmowy.set(powod, wpis);
  });
  return { czytaj, bajty, odmowy: [...odmowy.values()] };
}

/**
 * What must not leave in a package for a customer: personal data values, secrets and paths of
 * this computer. The check reads text and names the kind and the line, never the value.
 */
export interface Finding {
  kind: string;
  line: number;
}

const PESEL_WEIGHTS = [1, 3, 7, 9, 1, 3, 7, 9, 1, 3];
const NIP_WEIGHTS = [6, 5, 7, 2, 3, 4, 5, 6, 7];

export function isPesel(digits: string): boolean {
  if (!/^\d{11}$/.test(digits)) return false;
  const sum = PESEL_WEIGHTS.reduce((s, w, i) => s + w * Number(digits[i]), 0);
  return (10 - (sum % 10)) % 10 === Number(digits[10]);
}

export function isNip(digits: string): boolean {
  if (!/^\d{10}$/.test(digits)) return false;
  const sum = NIP_WEIGHTS.reduce((s, w, i) => s + w * Number(digits[i]), 0) % 11;
  return sum !== 10 && sum === Number(digits[9]);
}

function ibanValid(compact: string): boolean {
  if (!/^[A-Z]{2}\d{2}[A-Z0-9]{11,30}$/.test(compact)) return false;
  const moved = compact.slice(4) + compact.slice(0, 4);
  let rest = 0;
  for (const ch of moved) {
    const v = ch >= 'A' ? ch.charCodeAt(0) - 55 : Number(ch);
    rest = Number(`${rest}${v}`) % 97;
  }
  return rest === 1;
}

/** Documentation domains (RFC 2606): an address there is not a person's. */
const PLACEHOLDER_DOMAINS =
  /@(?:example\.(?:com|org|net|invalid|test)|[\w-]+\.(?:invalid|test|example))$/i;

const SECRETS: readonly [string, RegExp][] = [
  ['klucz prywatny', /-----BEGIN [A-Z ]*PRIVATE KEY-----/],
  ['klucz dostępu AWS', /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/],
  ['token', /\b(?:ghp|gho|ghs|github_pat|xox[abp]|sk-live|sk_live|pk_live)[-_][A-Za-z0-9_-]{16,}/],
  ['nagłówek Bearer', /\bBearer\s+[A-Za-z0-9._~+/-]{20,}/],
  [
    'hasło lub sekret z wartością',
    /\b(?:password|passwd|secret|api[_-]?key|apikey|token)\s*[:=]\s*["']?(?=[A-Za-z0-9+/_-]*\d)[A-Za-z0-9+/_-]{12,}/i,
  ],
  ['adres połączenia z hasłem', /\b[a-z][a-z0-9+.-]*:\/\/[^\s/:@]+:[^\s/@]+@/i],
];

const PATHS: readonly [string, RegExp][] = [
  ['ścieżka bezwzględna systemu Windows', /(?:^|[\s"'(=[,;`])[A-Za-z]:[\\/][^\s"')\]]+/],
  ['ścieżka sieciowa', /(?:^|[\s"'(=])\\\\[A-Za-z0-9._-]+\\/],
  [
    'ścieżka katalogu domowego',
    /(?:^|[\s"'(=[,;`])(?:\/Users\/|\/home\/|\/root\/|\/mnt\/[a-z]\/|~\/)\S*/,
  ],
  ['ścieżka z /c/Users', /\/[a-z]\/Users\//i],
];

export interface GuardOptions {
  /** Texts that must not appear: the project folder, the home folder. */
  forbidden?: readonly string[];
}

/** Find what must not be handed over. Each finding is a kind and a line number. */
export function findSensitive(text: string, options: GuardOptions = {}): Finding[] {
  const found: Finding[] = [];
  const lines = text.split(/\r\n|\r|\n/);
  const forbidden = (options.forbidden ?? []).filter((f) => f.length >= 4);
  lines.forEach((line, i) => {
    const at = i + 1;
    const add = (kind: string) => {
      if (!found.some((f) => f.line === at && f.kind === kind)) found.push({ kind, line: at });
    };
    for (const m of line.matchAll(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g))
      if (!PLACEHOLDER_DOMAINS.test(m[0])) add('adres e-mail');
    for (const m of line.matchAll(/(?<![\d])\d{11}(?![\d])/g))
      if (isPesel(m[0])) add('numer PESEL');
    for (const m of line.matchAll(/(?<![\d-])\d{3}[- ]?\d{3}[- ]?\d{2}[- ]?\d{2}(?![\d])/g))
      if (isNip(m[0].replace(/\D/g, ''))) add('numer NIP');
    for (const m of line.matchAll(/(?<![A-Za-z0-9])(?:PL)?\d{2}(?:[ ]?\d{4}){6}(?![\d])/g)) {
      const compact = m[0].replace(/\s/g, '');
      if (ibanValid(compact.startsWith('PL') ? compact : `PL${compact}`))
        add('numer rachunku bankowego');
    }
    if (/(?<![\w.])(?:\+48|0048)[ -]?(?:\d[ -]?){9}(?!\d)/.test(line)) add('numer telefonu');
    for (const [kind, re] of SECRETS) if (re.test(line)) add(kind);
    for (const [kind, re] of PATHS) if (re.test(line)) add(kind);
    for (const f of forbidden) if (line.includes(f)) add('ścieżka tego komputera');
  });
  return found;
}

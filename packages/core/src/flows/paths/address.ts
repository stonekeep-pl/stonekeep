/**
 * Addresses that a text is built around: `<img src="https://licznik.example/p?e=${email}">`. Whoever opens
 * the page or the mail, sends the value there, with no call in the code.
 */

/** Names that no public register gives out: only the network around the program knows them. */
const INNER_NAME =
  /^localhost$|\.(?:local|localhost|localdomain|internal|intranet|private|corp|home|lan|home\.arpa)$/i;
/**
 * With 100.64.0.0/10, the shared space of RFC 6598: no host of the public network has such an address, and a
 * VPN between own machines (Tailscale) gives them out.
 */
const INNER_IPV4 =
  /^(?:0\.0\.0\.0|(?:127|10)(?:\.\d{1,3}){3}|(?:192\.168|169\.254|172\.(?:1[6-9]|2\d|3[01])|100\.(?:6[4-9]|[7-9]\d|1[01]\d|12[0-7]))(?:\.\d{1,3}){2})$/;
/** Loopback, unique local and link-local. */
const INNER_IPV6 = /^(?:::1?|f[cd][\da-f]{2}:[\da-f:.]*|fe[89ab][\da-f]:[\da-f:.]*)$/i;
const OPEN =
  /(?:^|[\s"'`=(,>])(?:(?:https?|wss?):)?\/\/(?:[^\s"'`<>/?#@]*@)?((?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z][a-z0-9-]*[a-z0-9])(?::\d+)?[/?#][^\s"'<>`]*$/i;

/** `10.0.0.7`, `crm.local`, `[::1]`: a client gets no word of how the network is built. */
export function isInnerAddress(name: string): boolean {
  const host = name.replace(/^\[(.*)\]$/, '$1').replace(/\.$/, '');
  if (!host.includes(':')) return INNER_NAME.test(host) || INNER_IPV4.test(host);
  const dotted = mappedIpv4(host);
  return dotted === undefined ? INNER_IPV6.test(host) : INNER_IPV4.test(dotted);
}
/** `10.0.0.7` of `::ffff:10.0.0.7`, which a parser of addresses writes as `::ffff:a00:7`. */
function mappedIpv4(host: string): string | undefined {
  const [, dotted, high, low] =
    /^::ffff:(?:([\d.]+)|([\da-f]{1,4}):([\da-f]{1,4}))$/i.exec(host) ?? [];
  if (high === undefined || low === undefined) return dotted;
  const [a, b] = [parseInt(high, 16), parseInt(low, 16)];
  return [a >> 8, a & 255, b >> 8, b & 255].join('.');
}
/** The same for what is known to be a host: a name of one word (`crm`) is no address of another company. */
export const isOwnHost = (host: string): boolean =>
  isInnerAddress(host) || !/[.:]/.test(host.replace(/\.$/, ''));

/** One key for `CRM_URL` and `URLS.CRM_URL` with this host behind it. */
export const nameWithHost = (name: string, host: string): string =>
  `${name.split('.').pop() ?? name}|${host.toLowerCase()}`;

/**
 * A host as `new URL` reads it, so that one address has one name: `3405803783`, `0xcb007107` and `203.7` are
 * IPv4 too. Undefined when it is no host.
 */
export function normalHost(host: string): string | undefined {
  const lower = host.toLowerCase();
  if (/^[^.]*\.$/.test(lower)) return undefined;
  if (!/^\[|(?:^|\.)(?:0x[\da-f]*|\d+)\.?$/.test(lower)) return lower;
  let read: string;
  try {
    read = new URL(`http://${lower}`).hostname;
  } catch {
    return undefined;
  }
  // `[::ffff:cb00:7107]` is what a parser makes of `[::ffff:203.0.113.7]`
  const dotted = mappedIpv4(read.slice(1, -1));
  return dotted === undefined ? read : `[::ffff:${dotted}]`;
}

/** Stands for a piece that nobody knows. */
const UNKNOWN = '\ufffc';

/**
 * The host of an address that is put together from pieces; undefined is one that nobody knows. `open`: the
 * text ends with the host, so another piece can still make it longer. `host` is empty while it is no whole
 * one: `https://api.`. `isSum`: `BASE + path`, where a public host counts though a value follows it.
 */
export function hostOf(
  given: readonly (string | undefined)[],
  isSum = false,
): { host: string; open?: string } | undefined {
  const begin = commandAddress(given);
  const pieces = begin ? fromAddress(given, begin) : given;
  const [, all, end] =
    /^(?:https?|wss?):\/\/([^/?#\\]*)([/?#\\]?)/i.exec(pieces.map((p) => p ?? UNKNOWN).join('')) ??
    [];
  if (all === undefined) return undefined;
  const authority = all.slice(all.lastIndexOf('@') + 1);
  const written = /^(?:\[[^\]]*\]?|[^:]*)/.exec(authority)?.[0] ?? '';
  const known = written.replace(new RegExp(`${UNKNOWN}+$`), '');
  if (!/^(?:[a-z0-9_.-]+|\[[\da-f:.]*\]?)$/i.test(known)) return undefined;
  const isEnded = end !== '' || written !== authority;
  if (known !== written)
    return isSum &&
      known.toLowerCase() === normalHost(known) &&
      !isOwnHost(known) &&
      !/\.$/.test(known)
      ? { host: known.toLowerCase() }
      : undefined;
  const host = normalHost(known);
  if (!isEnded) return { host: known.endsWith('.') ? '' : (host ?? ''), open: known };
  return host === undefined ? undefined : { host };
}

/** Programs that are given an address and send to it. */
const SENDS = /^\s*(?:(?:sudo|exec|nohup|time)\s+)*(?:\/[\w./-]*\/)?(?:curl|wget|https?|xh)\s/;
/** Their options whose next word is a value, and so no address. */
export const TAKES_VALUE =
  /^(?:-[dHuXoAebcKmwxEFTOUP]|--(?:data(?:-raw|-binary|-urlencode|-ascii)?|json|form|form-string|header|user|request|output|upload-file|post-data|post-file|body-data|body-file|method|user-agent|referer|cookie|cookie-jar|max-time|connect-timeout|retry|retry-delay|proxy|cacert|cert|key|write-out|output-document|password|auth))$/;

/**
 * `curl -d "tel=…" https://api.partner.example/v1`: a command that the program starts. Where its address
 * begins: the number of the piece and the place in it. The address is the first word that is no option and
 * no value of one, and it has to begin with `http(s)://` or with a value of the program.
 */
export function commandAddress(
  texts: readonly (string | undefined)[],
): { piece: number; at: number } | undefined {
  if (typeof texts[0] !== 'string' || !SENDS.test(texts[0])) return undefined;
  // each character with the piece it is from
  const chars: { c: string; piece: number; at: number }[] = [];
  texts.forEach((t, piece) => {
    if (t === undefined) chars.push({ c: UNKNOWN, piece, at: 0 });
    // by the units that `slice` counts, so that the place fits a text with any characters
    else
      for (let at = 0; at < Math.min(t.length, 4000); at++)
        chars.push({ c: t.charAt(at), piece, at });
  });
  let [quote, word, start, last, n] = ['', '', -1, '', 0];
  for (let i = 0; i <= chars.length; i++) {
    const c = chars[i]?.c;
    if (c !== undefined && (quote !== '' ? c !== quote : !/\s/.test(c))) {
      if (quote === '' && (c === '"' || c === "'")) quote = c;
      else {
        if (word === '') start = i;
        word += c;
      }
      continue;
    }
    if (c !== undefined && quote !== '') {
      quote = '';
      continue;
    }
    if (word === '') continue;
    const [isFirst, before] = [n++ === 0, last];
    last = word;
    const begins = chars[start];
    word = '';
    if (isFirst || begins === undefined) continue;
    if (/^(?:https?|wss?):\/\//i.test(last) || last.startsWith(UNKNOWN)) {
      if (!TAKES_VALUE.test(before)) return { piece: begins.piece, at: begins.at };
    }
  }
  return undefined;
}

const fromAddress = (
  texts: readonly (string | undefined)[],
  begin: { piece: number; at: number },
): (string | undefined)[] => [texts[begin.piece]?.slice(begin.at), ...texts.slice(begin.piece + 1)];

/** The host of the address of such a command that is written out whole. */
export const hostOfCommand = (text: string): string | undefined => {
  const begin = commandAddress([text]);
  return begin ? hostOf([text])?.host || undefined : undefined;
};

/**
 * What the host of a text is made of: the host itself when it is written, otherwise `address`, the pieces up
 * to its end with the numbers of the values between them. `texts`: a value is undefined. In a sum every
 * piece has a number, in a template only the values. Nothing behind the host is kept, and no login.
 */
export function addressPieces(
  texts: readonly (string | undefined)[],
  isSum: boolean,
): { host?: string; open?: string; address?: (string | number)[] } {
  const begin = commandAddress(texts);
  if (begin) {
    // the numbers of the values stay those of the whole text
    const before = texts.slice(0, begin.piece);
    const shift = isSum ? before.length : before.filter((x) => x === undefined).length;
    const found = addressPieces(fromAddress(texts, begin), isSum);
    return {
      ...found,
      ...(found.address && {
        address: found.address.map((p) => (typeof p === 'number' ? p + shift : p)),
      }),
    };
  }
  // an empty text says nothing: `${BASE}/v1` begins with a value
  const first = texts.find((t) => t !== '');
  if (first !== undefined && !/^(?:https?|wss?):/i.test(first)) return {};
  const address: (string | number)[] = [];
  let [text, values] = ['', 0];
  for (const [i, t] of texts.entries()) {
    if (t === '') continue;
    if (t === undefined) {
      text += UNKNOWN;
      address.push(isSum ? i : values);
      if (++values > 8) break;
      continue;
    }
    // `${name} (${city})` is no address
    if (first === undefined && values === 1 && /^[^\w.:/?#@[-]/.test(t)) return {};
    const from = text.length;
    text += t;
    const scheme = /^(?:https?|wss?):\/\//i.exec(text)?.[0].length;
    const start = first === undefined ? 0 : scheme;
    const end = start === undefined ? -1 : text.slice(start).search(/[/?#\\\s]/);
    const cut = start === undefined || end < 0 ? t : text.slice(from, start + end + 1);
    address.push(cut.slice(0, 300).replace(/^((?:https?|wss?):\/\/)[^/?#\\]*@/i, '$1'));
    if (end >= 0) break;
  }
  const written =
    first === undefined
      ? undefined
      : hostOf(
          address.map((p) => (typeof p === 'number' ? undefined : p)),
          isSum,
        );
  return written ?? { address };
}

/** The host of another company in whose address the next piece of text stands. */
export function hostBefore(text: string): string | undefined {
  const host = OPEN.exec(text.slice(-2000))?.[1]?.toLowerCase();
  return host === undefined || isInnerAddress(host) ? undefined : host;
}

/** A form, from its tag to its end, that is sent to another company by `action` or by a button of it. */
export function foreignForms(text: string): { from: number; to: number; host: string }[] {
  const out: { from: number; to: number; host: string }[] = [];
  for (const m of text.matchAll(/<form\b/gi)) {
    const end = text.slice(m.index).search(/<\/form\s*>/i);
    const to = end < 0 ? text.length : m.index + end;
    const host =
      /\s(?:form)?action\s*=\s*[{]?\s*["'`]?\s*(?:https?:)?\/\/(?:[^\s"'`<>/?#@]*@)?((?:[a-z0-9-]+\.)+[a-z][a-z0-9-]*)(?=[\s"'`>/:?#])/i
        .exec(text.slice(m.index, to))?.[1]
        ?.toLowerCase();
    if (host !== undefined && !isInnerAddress(host)) out.push({ from: m.index, to, host });
  }
  return out;
}

/** What is written here is a value that a form sends: in `value="…"` or inside of a `textarea`. */
export const isFormValue = (before: string): boolean =>
  /(?:\bvalue\s*=\s*(?:"[^"]*|'[^']*)|<textarea\b[^>]*>[^<]*)$/i.test(before.slice(-600));

/** Stands for a value in a text, one letter for each, so that a later one finds the piece it follows. */
export const marker = (i: number): string => String.fromCharCode(0xe000 + (i % 6000));

/** What opens an address: an attribute of a page, `url(` of a style, a redirect in a header or a page. */
const BEGINS =
  /(?:\b(?:src|srcset|href|action|formaction|poster|ping|background|cite)\s*=\s*(?:\\?["'`])?\s*|\burl\(\s*(?:\\?["'`])?\s*|\blocation:\s*|;\s*url\s*=\s*["']?)(?:([\ue000-\uf8ff])[^\s"'<>`)\\]*)?$/i;

/**
 * `url(${LICZNIK_URL}?e=${email})`: the address is a value itself. The number of the piece that it begins
 * with, which is `self` when nothing of it stands before this one.
 */
export function pieceBefore(text: string, self: number): number | undefined {
  const m = BEGINS.exec(text.slice(-2000));
  return m === null ? undefined : m[1] === undefined ? self : m[1].charCodeAt(0) - 0xe000;
}

/** What a name of an address says. */
export const NAMES_ADDRESS = /url|uri|endpoint|host|origin|adres|address|link|href|webhook|domen/i;

/** Names that frameworks give to the address of the application itself: a link to it is no other company. */
export const OWN_ADDRESS =
  /(?:^|[._]|PUBLIC_|VITE_)(?:APP|SITE|FRONTEND|HOME|NEXTAUTH|SELF)[_.]?(?:URL|URI|HOST|ORIGIN)$/i;

/**
 * The same for each piece of a text: a host, or the number of the piece that holds the address. `before` is
 * what stands between the last piece and this one. In a chain of `+` the written texts are pieces too
 * (`isText`), and no value stands for them.
 */
export function addresses(
  before: readonly string[],
  isText: (i: number) => boolean = () => false,
): (string | number | undefined)[] | undefined {
  let text = '';
  let marked = '';
  const hosts = before.map((x, i) => {
    text += x;
    marked += x;
    const form = isFormValue(text)
      ? foreignForms(text).find((f) => f.to === text.length)
      : undefined;
    const host = hostBefore(text) ?? form?.host;
    if (isText(i)) return host;
    const piece = host === undefined ? pieceBefore(marked, i) : undefined;
    text += 'x';
    marked += marker(i);
    return host ?? piece;
  });
  return hosts.some((h) => h !== undefined) ? hosts : undefined;
}

/**
 * What a Twig template writes, as PHP on the same lines: `{{ user.email|lower }}` is `$user->email`. Only for
 * the addresses in it. Its conditions, loops and filters are not read, so the file stays named as unread.
 */
export const twigToPhp = (text: string): string =>
  text
    .replace(/\{#[\s\S]*?#\}/g, (c) => c.replace(/[^\r\n]/g, ' '))
    .replace(
      /\{\{-?\s*([a-z_]\w*(?:\.[a-z_]\w*)+)([^}]*)\}\}/gi,
      (_, path: string, rest: string) =>
        `<?= $${path.split('.').join('->')} ?>${rest.replace(/[^\r\n]/g, '')}`,
    );

const ECHO = /\{\{--[\s\S]*?--\}\}|@?\{\{([\s\S]*?)\}\}|@?\{!!([\s\S]*?)!!\}/g;

/**
 * A Blade template as the PHP it becomes, each character in its place: `{{ $x }}` writes a value like
 * `<?= $x ?>`. A comment and `@{{ x }}`, which Blade prints as it stands, stay text.
 */
export function bladeToPhp(text: string): string {
  let out = '';
  let at = 0;
  for (const m of text.matchAll(ECHO)) {
    out += text.slice(at, m.index);
    at = m.index + m[0].length;
    const [all, code, raw] = m;
    if (all.startsWith('@') || (code ?? raw) === undefined) out += all;
    else if (raw !== undefined) out += `<?=${raw} ?>`;
    else if (code !== undefined && /^[ \t]/.test(code)) out += `<?=${code.slice(1)}?>`;
    // two characters have to become three, so the one before them goes
    else if (out !== '' && !out.endsWith('\n')) out = `${out.slice(0, -1)}<?=${code ?? ''}?>`;
    else out += all;
  }
  return out + text.slice(at);
}

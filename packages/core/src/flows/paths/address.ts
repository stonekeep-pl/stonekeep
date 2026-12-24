/**
 * Addresses that a text is built around: `<img src="https://licznik.example/p?e=${email}">`. Whoever opens
 * the page or the mail, sends the value there, with no call in the code.
 */

/** Names that no public register gives out: only the network around the program knows them. */
const INNER_NAME =
  /^localhost$|\.(?:local|localhost|localdomain|internal|intranet|private|corp|home|lan|home\.arpa)$/i;
const INNER_IPV4 =
  /^(?:0\.0\.0\.0|(?:127|10)(?:\.\d{1,3}){3}|(?:192\.168|169\.254|172\.(?:1[6-9]|2\d|3[01]))(?:\.\d{1,3}){2})$/;
/** Loopback, unique local and link-local. */
const INNER_IPV6 = /^(?:::1?|f[cd][\da-f]{2}:[\da-f:.]*|fe[89ab][\da-f]:[\da-f:.]*)$/i;
const OPEN =
  /(?:^|[\s"'`=(,>])(?:https?:)?\/\/(?:[^\s"'`<>/?#@]*@)?((?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z][a-z0-9-]*[a-z0-9])(?::\d+)?[/?#][^\s"'<>`]*$/i;

/** `10.0.0.7`, `crm.local`, `[::1]`: a client gets no word of how the network is built. */
export function isInnerAddress(name: string): boolean {
  const host = name.replace(/^\[(.*)\]$/, '$1').replace(/\.$/, '');
  if (!host.includes(':')) return INNER_NAME.test(host) || INNER_IPV4.test(host);
  // `::ffff:10.0.0.7`, which a parser of addresses writes as `::ffff:a00:7`
  const [, dotted, high, low] =
    /^::ffff:(?:([\d.]+)|([\da-f]{1,4}):([\da-f]{1,4}))$/i.exec(host) ?? [];
  if (dotted !== undefined) return INNER_IPV4.test(dotted);
  if (high === undefined || low === undefined) return INNER_IPV6.test(host);
  const [a, b] = [parseInt(high, 16), parseInt(low, 16)];
  return INNER_IPV4.test([a >> 8, a & 255, b >> 8, b & 255].join('.'));
}
/** The same for what is known to be a host: a name of one word (`crm`) is no address of another company. */
export const isOwnHost = (host: string): boolean =>
  isInnerAddress(host) || !/[.:]/.test(host.replace(/\.$/, ''));

/** One key for `CRM_URL` and `URLS.CRM_URL` with this host behind it. */
export const nameWithHost = (name: string, host: string): string =>
  `${name.split('.').pop() ?? name}|${host.toLowerCase()}`;

/**
 * Where the host of an address is a value: `https://${HOST}/v1`. `texts`: the pieces in their order, a
 * value is undefined. `rest`: what is written behind the value and still belongs to the host.
 */
export function hostPiece(
  texts: readonly (string | undefined)[],
): { at: number; rest: string } | undefined {
  const [scheme = '', value] = texts;
  if (texts.length < 2 || value !== undefined || !/^https?:\/\/(?:[^/?#@]*@)?$/i.test(scheme))
    return undefined;
  const end = texts.findIndex((t, i) => i > 1 && t === undefined);
  const rest = texts.slice(2, end < 0 ? undefined : end).join('');
  // another value right behind it can make the host longer
  if (end >= 0 && !/[/?#:]/.test(rest)) return undefined;
  return { at: 1, rest: /^[^/?#:]*/.exec(rest)?.[0] ?? '' };
}
/** The same for a template, whose written pieces stand around its values. */
export function pieceOfTemplate(
  written: readonly string[],
): { at: number; rest: string } | undefined {
  // an empty text at the end is no piece, and one between two values ends nothing
  const found = hostPiece(written.flatMap((t, i) => (i === 0 ? [t] : [undefined, t])));
  return found && { ...found, at: 0 };
}
/** The host that such a value and the text behind it make. */
export const hostFrom = (value: string, rest: string): string | undefined =>
  /^([a-z0-9](?:[a-z0-9.-]*[a-z0-9])?)(?=$|[/:?#])/i.exec(value + rest)?.[1]?.toLowerCase();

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

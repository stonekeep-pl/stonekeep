/**
 * Addresses that a text is built around: `<img src="https://licznik.example/p?e=${email}">`. Whoever opens
 * the page or the mail, sends the value there, with no call in the code.
 */

/** Only here, or on the same network. A name without a dot is no address of another company. */
const OWN =
  /^(?:localhost|127\.|10\.|192\.168\.|172\.(?:1[6-9]|2\d|3[01])\.|0\.0\.0\.0)|\.(?:local|localhost|internal)$/i;
const OPEN =
  /(?:^|[\s"'`=(,>])(?:https?:)?\/\/(?:[^\s"'`<>/?#@]*@)?((?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z][a-z0-9-]*[a-z0-9])(?::\d+)?[/?#][^\s"'<>`]*$/i;

export const isOwnHost = (host: string): boolean => OWN.test(host) || !host.includes('.');
/** `10.0.0.7`, `crm.local`, `localhost`: a client gets no word of how the network is built. */
export const isInnerAddress = (name: string): boolean =>
  OWN.test(name) || /^(?:\d{1,3}\.){3}\d{1,3}$/.test(name);

/** The host of another company in whose address the next piece of text stands. */
export function hostBefore(text: string): string | undefined {
  const host = OPEN.exec(text.slice(-2000))?.[1]?.toLowerCase();
  return host === undefined || OWN.test(host) ? undefined : host;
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
    if (host !== undefined && !OWN.test(host)) out.push({ from: m.index, to, host });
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

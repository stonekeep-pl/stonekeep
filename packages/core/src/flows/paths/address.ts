/**
 * Addresses that a text is built around: `<img src="https://licznik.example/p?e=${email}">`. Whoever opens
 * the page or the mail, sends the value there, with no call in the code.
 */

/** Only here, or on the same network. A name without a dot is no address of another company. */
const OWN =
  /^(?:localhost|127\.|10\.|192\.168\.|172\.(?:1[6-9]|2\d|3[01])\.|0\.0\.0\.0)|\.(?:local|localhost|internal)$/i;
const OPEN =
  /(?:^|[\s"'`=(,>])(?:https?:)?\/\/((?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z][a-z0-9-]*[a-z0-9])(?::\d+)?[/?#][^\s"'<>`]*$/i;

/** The host of another company in whose address the next piece of text stands. */
export function hostBefore(text: string): string | undefined {
  const host = OPEN.exec(text.slice(-2000))?.[1]?.toLowerCase();
  return host === undefined || OWN.test(host) ? undefined : host;
}

/** The same for each piece of a text; `before` is what stands between the last piece and this one. */
export function addresses(before: readonly string[]): (string | undefined)[] | undefined {
  let text = '';
  const hosts = before.map((x) => {
    text += x;
    const host = hostBefore(text);
    text += 'x';
    return host;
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

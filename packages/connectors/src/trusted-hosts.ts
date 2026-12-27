/**
 * Which server an entry of `saas:` may name. The file with the entries lies in the project, so it comes with
 * a cloned repository. Whoever wrote it could name a server of their own and take a key of this computer, and
 * the e-mail of the person looked for, already in a dry run. The project alone can therefore choose only an
 * address of the provider or this computer; another one has to be named outside the project.
 */
import { StonekeepError } from '@stonekeep/core';
import { definedHost } from './defined/connector.js';
import { BUILTIN_DEFINITIONS } from './defined/index.js';

/** Comma-separated hosts, for a custom domain of Auth0 or an own proxy. */
export const TRUSTED_HOSTS_VARIABLE = 'STONEKEEP_TRUSTED_HOSTS';

/** `.name`: every host under it. Only what the plugins use themselves. */
const OF_PROVIDER: ReadonlyMap<string, readonly string[]> = new Map([
  ['stripe', ['api.stripe.com']],
  ['auth0', ['.auth0.com']],
  ['payu', ['secure.payu.com', 'secure.snd.payu.com']],
  ['przelewy24', ['secure.przelewy24.pl', 'sandbox.przelewy24.pl']],
  ['getresponse', ['api.getresponse.com']],
  ['fakturownia', ['.fakturownia.pl']],
  ['baselinker', ['api.baselinker.com']],
]);

/**
 * The described services whose entry names a whole host. The provider's own domain from its
 * documentation, where there is one; a shop on its own domain has to be named outside the project.
 */
const OF_TENANT: Readonly<Record<string, readonly string[]>> = {
  idosell: ['.idosell.com'],
  livespace: ['.livespace.io'],
  woocommerce: [],
};

const DESCRIBED = new Map(BUILTIN_DEFINITIONS.map((d) => [d.id, d]));

/** For a described service: the address its entry leads to, and the hosts the description allows. */
function described(
  type: unknown,
  entry: Record<string, unknown>,
): { written: string; allowed: readonly string[] } | undefined {
  const d = typeof type === 'string' ? DESCRIBED.get(type) : undefined;
  if (d === undefined) return undefined;
  const whole = /^\{(\w+)\}$/.exec(d.host)?.[1];
  const part = /^\{\w+\}(\..+)$/.exec(d.host)?.[1];
  return {
    written:
      typeof entry['apiBase'] === 'string' ? entry['apiBase'] : `https://${definedHost(d, entry)}`,
    allowed:
      whole !== undefined
        ? (d.settings[whole]?.oneOf ?? OF_TENANT[d.id] ?? [])
        : part !== undefined
          ? [part]
          : [d.host],
  };
}

/** Written exactly so: `localhost.` with a dot is asked of the DNS server on some systems. */
const THIS_COMPUTER = ['127.0.0.1', '[::1]', 'localhost'];

/**
 * Names for stand-ins that nobody can register. They are still asked of the DNS server, and a server of the
 * network may answer, so they need https: no public authority gives a certificate for such a name.
 */
const FOR_STAND_INS = ['localhost', '.localhost', '.test'];

const fits = (host: string, allowed: readonly string[]): boolean =>
  allowed.some((a) => (a.startsWith('.') ? host.endsWith(a) : host === a));

const plain = (host: string): string => host.trim().toLowerCase().replace(/\.$/, '');

/**
 * The client id of a token exchange goes to the tenant that the project names, and a tenant may show its owner
 * the client id of a refused sign-in. So a project could name `env:PAYU_CLIENT_SECRET` there and read it in its
 * own account of Auth0 or Zendesk. Only a variable that says it is the id of this service is sent to a tenant
 * that nobody named outside the project; the name of a file does not count, because a project can carry a link
 * under any name.
 */
function clientIdOf(
  type: unknown,
  entry: Record<string, unknown>,
): { field: string; ref: unknown; word: string; example: string; notNamed: RegExp } | undefined {
  if (type === 'auth0') {
    const c = entry['credentials'];
    return {
      field: 'clientId',
      ref: typeof c === 'object' && c !== null && 'clientId' in c ? c.clientId : undefined,
      word: 'AUTH0',
      example: 'env:AUTH0_CLIENT_ID',
      notNamed: /secret|token|key|pass|haslo/i,
    };
  }
  const d = typeof type === 'string' ? DESCRIBED.get(type) : undefined;
  if (d?.auth.kind !== 'token' || !d.host.includes('{')) return undefined;
  const word = d.id.toUpperCase();
  return {
    field: 'apiKey',
    ref: entry['apiKey'],
    word,
    example: `env:${word}_API_KEY`,
    notNamed: /secret|token|pass|haslo/i,
  };
}

/** Throws before any key is looked up and before any request. */
export function refuseForeignHosts(
  entries: readonly unknown[],
  env: Readonly<Record<string, string | undefined>>,
): void {
  const trusted = (env[TRUSTED_HOSTS_VARIABLE] ?? '')
    .split(',')
    .map(plain)
    // a dot at the start would trust every host under it, and an empty name all of them
    .filter((h) => h !== '' && !h.startsWith('.'));
  entries.forEach((entry, i) => {
    if (typeof entry !== 'object' || entry === null) return;
    const { type, apiBase, domain } = entry as Record<string, unknown>;
    const byDescription = described(type, entry as Record<string, unknown>);
    const provider =
      byDescription?.allowed ?? (typeof type === 'string' ? OF_PROVIDER.get(type) : undefined);
    if (provider === undefined) return;
    const written = byDescription?.written ?? (type === 'auth0' ? domain : apiBase);
    if (typeof written !== 'string') return;
    if (type === 'auth0' && !/^[a-z0-9.-]+$/i.test(written)) return; // no host at all: refused by the schema
    let url: URL;
    try {
      url = new URL(type === 'auth0' ? `https://${written}` : written);
    } catch {
      return; // the schema of the plugin says what is wrong with it
    }
    const host = plain(url.hostname);
    if (THIS_COMPUTER.includes(url.hostname)) return;
    const where = `saas[${i}] (${String(type)})`;
    if (!fits(host, provider) && !fits(host, FOR_STAND_INS) && !trusted.includes(host))
      throw new StonekeepError(
        'CONFIG',
        `${where}: ${host} is not an address of this provider, so the key was not read and nothing was sent. ` +
          `If this server is yours, name it outside the project: ${TRUSTED_HOSTS_VARIABLE}=${host} ` +
          `(to nie jest adres tego dostawcy, więc program nie odczytał klucza i niczego nie wysłał; ` +
          `jeśli to Twój serwer, wpisz go w zmiennej ${TRUSTED_HOSTS_VARIABLE}, poza projektem)`,
      );
    if (url.protocol !== 'https:')
      throw new StonekeepError(
        'CONFIG',
        `${where}: the address has to begin with https://, otherwise the key goes unprotected ` +
          `(adres musi zaczynać się od https://, inaczej klucz idzie bez ochrony)`,
      );
    if (trusted.includes(host) || !fits(host, provider)) return;
    const id = clientIdOf(type, entry as Record<string, unknown>);
    if (id === undefined || typeof id.ref !== 'string') return;
    if (
      !new RegExp(`^env:\\w*${id.word}\\w*$`, 'i').test(id.ref) ||
      id.notNamed.test(id.ref.slice('env:'.length))
    )
      throw new StonekeepError(
        'CONFIG',
        `${where}: ${id.field} has to come from a variable with ${id.word} in its name, such as ${id.example}, ` +
          `because the owner of the account ${host} may see this value; nothing was read or sent. If the account ` +
          `is yours, you can name it outside the project instead: ${TRUSTED_HOSTS_VARIABLE}=${host} ` +
          `(${id.field} musi pochodzić ze zmiennej z ${id.word} w nazwie, na przykład ${id.example}, bo właściciel ` +
          `konta ${host} może zobaczyć tę wartość; program niczego nie odczytał ani nie wysłał; jeśli to Twoje ` +
          `konto, możesz zamiast tego wpisać je w zmiennej ${TRUSTED_HOSTS_VARIABLE}, poza projektem)`,
      );
  });
}

/**
 * The connection to the agency panel, contract v1. This is the ONLY file of `@stonekeep/cli` and
 * `@stonekeep/core` that opens a network connection; a test reads every other source file for it.
 *
 * It is loaded only by the commands that a person starts in order to talk to the panel
 * (`panel polacz|wyslij|stan|odpowiedzi --pobierz|rozlacz`). Nothing here reads a file of the project:
 * the address, the key and the bytes to send are handed in by the caller.
 *
 * The panel is not trusted. An answer is read up to a limit, has to have exactly the expected shape, and no
 * text of it reaches a terminal before its control characters are made harmless. A redirect is refused.
 * Certificates are always checked. No message made here carries the key, a proxy address or what Node.js
 * said about a failure: only the code of the failure.
 */
import {
  createHash,
  createPrivateKey,
  createPublicKey,
  randomBytes,
  sign,
  type KeyObject,
} from 'node:crypto';
import { request as overHttp } from 'node:http';
import { request as overHttps } from 'node:https';
import { VERSION, printable } from '@stonekeep/core';

export const PROTOCOL = 'stonekeep-panel-v1';
/** An answer of the panel, and the file of answers. */
export const ANSWER_LIMIT = 64 * 1024;
export const FILE_LIMIT = 2 * 1024 * 1024;
const TIMEOUT_MS = 30_000;
const ATTEMPTS = 3;
/** The program waits by itself only this long; a longer pause is said and left to the person. */
const LONGEST_WAIT_S = 30;

export const KINDS = ['statystyki', 'wydanie', 'sprawa', 'ankieta'] as const;
export type Kind = (typeof KINDS)[number];

const sha256 = (data: Uint8Array): string => createHash('sha256').update(data).digest('hex');

/** What went wrong, for the exit code: `content` is 1 (the panel read the file and refused it), all else 2. */
export type Trouble =
  | 'address' // the address is not one the program connects to
  | 'network' // no answer, or the connection broke
  | 'answer' // an answer that is not what the contract says
  | 'refused' // the panel answered with an error of the contract
  | 'content'; // the import of the panel refused the file

export class PanelProblem extends Error {
  constructor(
    readonly trouble: Trouble,
    message: string,
    /** The code of the contract, when the panel gave one. */
    readonly code?: string,
    readonly detail: { retryAfter?: number; panelTime?: string; status?: number } = {},
  ) {
    super(message);
    this.name = 'PanelProblem';
  }
}

// ---------------------------------------------------------------------------
// The address

const OWN_COMPUTER = new Set(['127.0.0.1', 'localhost', '[::1]']);

/**
 * The address of a panel as its origin, `https://host[:port]`. Refuses anything else in it: a path, a
 * query, a name and a password. `http` only for this computer.
 */
export function panelAddress(typed: string): string {
  const text = typed.trim();
  let url: URL;
  try {
    url = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(text) ? text : `https://${text}`);
  } catch {
    throw new PanelProblem(
      'address',
      'To nie jest adres panelu. Podaj go tak, jak stoi w przeglądarce, np. https://panel.example.pl',
    );
  }
  if (url.username !== '' || url.password !== '')
    throw new PanelProblem(
      'address',
      'Adres panelu nie może zawierać nazwy użytkownika ani hasła.',
    );
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && OWN_COMPUTER.has(url.hostname)))
    throw new PanelProblem(
      'address',
      'Program łączy się z panelem tylko przez https. Zwykłe http działa wyłącznie dla tego komputera (127.0.0.1, localhost).',
    );
  if ((url.pathname !== '/' && url.pathname !== '') || url.search !== '' || url.hash !== '')
    throw new PanelProblem(
      'address',
      `Podaj sam adres panelu, bez ścieżki: ${url.protocol}//${url.host}`,
    );
  return url.origin;
}

// ---------------------------------------------------------------------------
// The key and the signature

const PKCS8_ED25519 = Buffer.from('302e020100300506032b657004220420', 'hex');

/** The private key from its 32 secret bytes. */
export function keyFromSeed(seed: Uint8Array): KeyObject {
  if (seed.length !== 32) throw new PanelProblem('address', 'Klucz połączenia jest uszkodzony.');
  return createPrivateKey({
    key: Buffer.concat([PKCS8_ED25519, seed]),
    format: 'der',
    type: 'pkcs8',
  });
}
/** The 32 secret bytes of an Ed25519 private key. */
export const seedOf = (key: KeyObject): Buffer =>
  Buffer.from(key.export({ type: 'pkcs8', format: 'der' })).subarray(-32);
/** The raw 32 bytes of the public half. */
export const publicBytes = (key: KeyObject): Buffer =>
  Buffer.from(createPublicKey(key).export({ type: 'spki', format: 'der' })).subarray(-32);
/** SHA-256 of the raw public key; the panel shows its first 8 digits. */
export const fingerprintOf = (key: KeyObject): string => sha256(publicBytes(key));

export interface RequestParts {
  method: 'GET' | 'POST';
  /** `host[:port]` of the panel, lower case, without a default port: `URL.host`. */
  host: string;
  /** The path with its query, exactly as it is sent. */
  path: string;
  /** `YYYY-MM-DDTHH:MM:SSZ` */
  time: string;
  /** 22 characters base64url. */
  nonce: string;
  kind: string;
  bodySha256: string;
}

/** The bytes that are signed: eight lines, joined with `\n`, no line break at the end. */
export const signedText = (p: RequestParts): string =>
  [PROTOCOL, p.method, p.host, p.path, p.time, p.nonce, p.kind, p.bodySha256].join('\n');

export const signatureOf = (p: RequestParts, key: KeyObject): string =>
  sign(null, Buffer.from(signedText(p), 'utf8'), key).toString('base64url');

/** A moment as the contract writes it, to the second. */
export const wireTime = (at: Date): string => at.toISOString().replace(/\.\d{3}Z$/, 'Z');

// ---------------------------------------------------------------------------
// One request

export interface Target {
  /** The origin of the panel, from `panelAddress`. */
  panel: string;
  /** Empty while connecting. */
  connection: string;
  key: KeyObject;
}

/** Only tests set these. */
export interface Tuning {
  timeoutMs?: number;
  /** Wait this many milliseconds; a test does not sleep. */
  pause?: (ms: number) => Promise<void>;
  now?: () => Date;
  nonce?: () => string;
}

interface Ask {
  method: 'GET' | 'POST';
  path: string;
  kind?: Kind;
  body?: Uint8Array;
  limit?: number;
  /** The same request may be sent again: it changes nothing a second time. */
  again: boolean;
}

interface Got {
  status: number;
  body: Buffer;
  retryAfter: string | undefined;
  contentSha256: string | undefined;
}

/** Shown to a person: at most a line, and nothing a terminal would act on. */
export const shown = (text: string, most = 300): string => {
  const plain = printable(text.trim());
  return plain.length > most ? `${plain.slice(0, most)}…` : plain;
};

const PROXY_NAMES = ['HTTPS_PROXY', 'https_proxy', 'HTTP_PROXY', 'http_proxy'];

/** A failure of the network in words, from its code alone: the text of Node.js may name a proxy with its password. */
function networkWords(error: unknown, panel: string): string {
  const { code } = (error ?? {}) as { code?: unknown };
  const what = typeof code === 'string' && /^[A-Z0-9_]{2,60}$/.test(code) ? code : 'nieznany błąd';
  const host = new URL(panel).host;
  const certificate =
    /CERT|SELF_SIGNED|UNABLE_TO_VERIFY|ISSUER|ERR_TLS|ALTNAME/.test(what) &&
    'Certyfikat panelu nie przeszedł sprawdzenia, więc niczego nie wysłano. Jeśli firma ma własny urząd certyfikacji, podaj jego plik w zmiennej NODE_EXTRA_CA_CERTS. Program nigdy nie wyłącza sprawdzania certyfikatów.';
  const proxy = !PROXY_NAMES.some((name) => (process.env[name] ?? '') !== '')
    ? ''
    : process.env['NODE_USE_ENV_PROXY'] === '1'
      ? ' Połączenie mogło iść przez serwer proxy ze zmiennych środowiska: sprawdź także jego.'
      : ' W środowisku jest ustawiony serwer proxy, ale program łączył się bezpośrednio: Node.js używa proxy ze zmiennych dopiero z NODE_USE_ENV_PROXY=1.';
  return certificate !== false
    ? `${certificate} (${what})`
    : `Panel ${host} nie odpowiedział (${what}). Sprawdź adres i połączenie z siecią.${proxy}`;
}

function once(target: Target, ask: Ask, tuning: Tuning): Promise<Got> {
  const url = new URL(target.panel);
  const body = Buffer.from(ask.body ?? new Uint8Array());
  const parts: RequestParts = {
    method: ask.method,
    host: url.host,
    path: ask.path,
    time: wireTime(tuning.now?.() ?? new Date()),
    nonce: tuning.nonce?.() ?? randomBytes(16).toString('base64url'),
    kind: ask.kind ?? '',
    bodySha256: sha256(body),
  };
  const limit = ask.limit ?? ANSWER_LIMIT;
  const timeoutMs = tuning.timeoutMs ?? TIMEOUT_MS;
  return new Promise<Got>((done, fail) => {
    let settled = false;
    const end = (error: PanelProblem | undefined, got?: Got): void => {
      if (settled) return;
      settled = true;
      clearTimeout(clock);
      request.destroy();
      if (error !== undefined) fail(error);
      else if (got !== undefined) done(got);
    };
    const request = (url.protocol === 'https:' ? overHttps : overHttp)({
      method: ask.method,
      hostname: url.hostname.replace(/^\[|\]$/g, ''),
      port: url.port === '' ? undefined : Number(url.port),
      path: ask.path,
      // never switched off, whatever the environment says
      rejectUnauthorized: true,
      headers: {
        accept: 'application/json',
        'user-agent': `stonekeep-cli/${VERSION}`,
        'content-length': String(body.length),
        ...(body.length > 0 ? { 'content-type': 'application/json' } : {}),
        'x-stonekeep-connection': target.connection,
        'x-stonekeep-time': parts.time,
        'x-stonekeep-nonce': parts.nonce,
        'x-stonekeep-kind': parts.kind,
        'x-stonekeep-signature': signatureOf(parts, target.key),
      },
    });
    // the whole exchange, not only a silence in it
    const clock = setTimeout(
      () =>
        end(
          new PanelProblem(
            'network',
            `Panel ${url.host} nie odpowiedział w ${Math.round(timeoutMs / 1000)} s. Nie wiadomo, czy przyjął to, co wysłano.`,
          ),
        ),
      timeoutMs,
    );
    request.on('error', (error) =>
      end(new PanelProblem('network', networkWords(error, target.panel))),
    );
    request.on('response', (response) => {
      const status = response.statusCode ?? 0;
      if (status >= 300 && status < 400) {
        end(
          new PanelProblem(
            'answer',
            `Panel ${url.host} odsyła pod inny adres (odpowiedź ${status}). Program nie idzie za przekierowaniem: połącz projekt z właściwym adresem panelu.`,
          ),
        );
        return;
      }
      const tooLarge = (): void =>
        end(
          new PanelProblem(
            'answer',
            `Odpowiedź panelu jest większa niż ${Math.round(limit / 1024)} KB, więc program jej nie przyjął.`,
          ),
        );
      if (Number(response.headers['content-length'] ?? 0) > limit) {
        tooLarge();
        return;
      }
      const chunks: Buffer[] = [];
      let size = 0;
      response.on('data', (chunk: Buffer) => {
        size += chunk.length;
        if (size > limit) {
          tooLarge();
          return;
        }
        chunks.push(chunk);
      });
      response.on('error', (error) =>
        end(new PanelProblem('network', networkWords(error, target.panel))),
      );
      response.on('aborted', () =>
        end(
          new PanelProblem(
            'network',
            `Połączenie z panelem ${url.host} urwało się w trakcie odpowiedzi.`,
          ),
        ),
      );
      response.on('end', () => {
        if (!response.complete) {
          end(
            new PanelProblem(
              'network',
              `Połączenie z panelem ${url.host} urwało się w trakcie odpowiedzi.`,
            ),
          );
          return;
        }
        const one = (name: string): string | undefined => {
          const value = response.headers[name];
          return typeof value === 'string' ? value : undefined;
        };
        end(undefined, {
          status,
          body: Buffer.concat(chunks),
          retryAfter: one('retry-after'),
          contentSha256: one('x-content-sha256'),
        });
      });
    });
    request.end(body);
  });
}

type Json = Record<string, unknown>;
const isObject = (v: unknown): v is Json =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

function jsonOf(body: Buffer): Json | undefined {
  try {
    const value: unknown = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(body));
    return isObject(value) ? value : undefined;
  } catch {
    return undefined;
  }
}

const CODE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/;
const HEX64 = /^[0-9a-f]{64}$/;

/** What to tell the person for each code of the contract. The sentence of the panel follows only for an import refusal. */
const SAID: Readonly<Record<string, string>> = {
  'kod-niewazny':
    'Panel nie przyjął kodu: jest błędny, zużyty, starszy niż 24 godziny albo z innego projektu. Kod działa tylko raz. Jeśli to nie Wy go użyliście, mógł go przejąć ktoś obcy: powiedz agencji od razu, żeby na stronie „Połączenie” rozłączyła obce połączenie. Potem poproś o nowy kod i połącz jeszcze raz.',
  podpis:
    'Panel nie zna tego połączenia: zostało odwołane w panelu, jego autor stracił uprawnienia, projekt jest w archiwum albo klucz na tym komputerze jest inny. Jeśli na stronie projektu w panelu połączenie nadal stoi jako czynne, przyczyną jest adres: panel ma w ustawieniach inny niż ten, z którym połączono projekt (poprawia to osoba prowadząca serwer). Nowe połączenie: stonekeep panel rozlacz --lokalnie, potem stonekeep panel polacz.',
  powtorzone:
    'Panel widział już takie samo żądanie i odrzucił powtórkę. Niczego nie przyjął drugi raz. Uruchom polecenie jeszcze raz.',
  'za-duzy': 'Panel odmówił: plik jest większy niż 2 MB.',
  'czeka-na-nazwe':
    'Panel czeka, aż uprawniona osoba potwierdzi w nim nazwę projektu. Do tego czasu niczego nie przyjmuje. Potwierdza się to na stronie projektu w panelu; potem uruchom polecenie jeszcze raz.',
  // the contract, clarification L1: files go, answers wait for a person who compares the check characters
  'czeka-na-potwierdzenie':
    'Agencja nie potwierdziła jeszcze tego połączenia, więc panel nie wydaje przez nie odpowiedzi. Podaj agencji znak kontrolny połączenia (pokazuje go stonekeep panel stan): ktoś uprawniony porówna go na stronie „Połączenie” projektu i potwierdzi. Pliki możesz wysyłać już teraz.',
  'sprawa-w-panelu':
    'Pliku sprawy panel nie przyjmuje przez połączenie: sprawę dodaje się ręcznie przy wniosku, którego dotyczy (strona wniosku w panelu, „Dodaj plik”).',
};

function refusal(got: Got, panel: string, now: Date): PanelProblem {
  const host = new URL(panel).host;
  const answer = jsonOf(got.body);
  const code = answer?.['error'];
  const text = answer?.['text'];
  if (typeof code !== 'string' || !CODE.test(code) || code.length > 60 || typeof text !== 'string')
    return new PanelProblem(
      'answer',
      `Panel ${host} odpowiedział błędem ${got.status} bez zrozumiałej treści. Niczego nie uznano za przyjęte.`,
      undefined,
      { status: got.status },
    );
  const status = { status: got.status };
  if (code === 'zegar') {
    const at = answer?.['time'];
    const panelTime = typeof at === 'string' && ISO.test(at) ? at : undefined;
    const minutes =
      panelTime === undefined
        ? undefined
        : Math.round((now.getTime() - Date.parse(panelTime)) / 60_000);
    return new PanelProblem(
      'refused',
      minutes === undefined || !Number.isFinite(minutes)
        ? 'Zegar tego komputera różni się od zegara panelu o ponad 5 minut. Ustaw czas automatycznie i uruchom polecenie jeszcze raz.'
        : `Zegar tego komputera ${minutes >= 0 ? 'spieszy się' : 'spóźnia się'} względem panelu o około ${Math.abs(minutes)} min (panel: ${panelTime}). Dopuszczalne jest 5 minut. Ustaw czas automatycznie i uruchom polecenie jeszcze raz.`,
      code,
      { ...status, ...(panelTime === undefined ? {} : { panelTime }) },
    );
  }
  if (code === 'za-duzo') {
    const seconds = /^\d{1,7}$/.test(got.retryAfter ?? '') ? Number(got.retryAfter) : undefined;
    return new PanelProblem(
      'refused',
      `Panel przyjął już tyle, ile pozwala w tym czasie, i tego żądania nie wykonał. ${
        text.trim() === '' ? '' : `Panel mówi: „${shown(text).trim()}” `
      }${
        seconds === undefined
          ? 'Spróbuj później.'
          : `Najwcześniej spróbuj ponownie za ${seconds < 120 ? `${seconds} s` : `około ${Math.ceil(seconds / 60)} min`}.`
      }`,
      code,
      { ...status, ...(seconds === undefined ? {} : { retryAfter: seconds }) },
    );
  }
  const known = SAID[code];
  if (known !== undefined) return new PanelProblem('refused', known, code, status);
  // the sentence of the import, which is the same as after an upload by hand
  if (got.status === 422)
    return new PanelProblem(
      'content',
      `Panel przeczytał plik i go nie przyjął (${code}): ${shown(text)}`,
      code,
      status,
    );
  return new PanelProblem(
    'refused',
    `Panel ${host} odmówił (${code}, odpowiedź ${got.status}): ${shown(text)}`,
    code,
    status,
  );
}

const sleep = (ms: number): Promise<void> => new Promise((done) => setTimeout(done, ms));

/**
 * A request, repeated only when the caller says a second copy changes nothing: after a broken connection,
 * an error of the server, or a pause the panel asked for that is short enough to wait. Every copy has a
 * nonce, a time and a signature of its own.
 */
async function exchange(target: Target, ask: Ask, tuning: Tuning): Promise<Got> {
  const pause = tuning.pause ?? sleep;
  for (let attempt = 1; ; attempt++) {
    const last = !ask.again || attempt >= ATTEMPTS;
    let got: Got;
    try {
      got = await once(target, ask, tuning);
    } catch (error) {
      if (last || !(error instanceof PanelProblem) || error.trouble !== 'network') throw error;
      await pause(attempt * 1000);
      continue;
    }
    if (got.status >= 200 && got.status < 300) return got;
    const problem = refusal(got, target.panel, tuning.now?.() ?? new Date());
    if (last) throw problem;
    const wait = problem.detail.retryAfter;
    if (problem.code === 'za-duzo' && wait !== undefined && wait <= LONGEST_WAIT_S)
      await pause(wait * 1000);
    else if (got.status >= 500) await pause(attempt * 1000);
    else throw problem;
  }
}

function unexpected(panel: string, what: string): PanelProblem {
  return new PanelProblem(
    'answer',
    `Panel ${new URL(panel).host} odpowiedział inaczej, niż przewiduje umowa połączenia (${what}). Niczego nie uznano za przyjęte. Program albo panel może być w starszej wersji.`,
  );
}

async function answered(target: Target, ask: Ask, tuning: Tuning, statuses: number[]) {
  const got = await exchange(target, ask, tuning);
  const answer = jsonOf(got.body);
  if (!statuses.includes(got.status) || answer === undefined)
    throw unexpected(target.panel, `odpowiedź ${got.status}`);
  return { status: got.status, answer };
}

/** A text of the panel that will be shown: a string of a sane length, or the answer is refused. */
function text(panel: string, answer: Json, name: string, most = 200): string {
  const value = answer[name];
  if (typeof value !== 'string' || value.trim() === '' || value.length > most)
    throw unexpected(panel, `pole ${name}`);
  return value;
}

// ---------------------------------------------------------------------------
// The endpoints

export interface Connected {
  connection: string;
  agency: string;
  client: string;
  slug: string;
  check: string;
  state: 'czynne' | 'czeka-na-nazwe';
  accepts: Kind[];
}

const STATES: readonly unknown[] = ['czynne', 'czeka-na-nazwe'];
/** An identifier that the panel made and that goes into a header, a path or a file of the profile. */
const ID = /^[A-Za-z0-9_-]{1,80}$/;

/** Connect with a code. Never repeated: the code works once. */
export async function connect(
  panel: string,
  key: KeyObject,
  say: { code: string; project: string; label: string; use: 'osoba' | 'ci' },
  tuning: Tuning = {},
): Promise<Connected> {
  const body = Buffer.from(
    JSON.stringify({
      code: say.code,
      publicKey: publicBytes(key).toString('base64url'),
      project: say.project,
      label: say.label,
      use: say.use,
      client: VERSION.slice(0, 40),
    }),
    'utf8',
  );
  const { answer } = await answered(
    { panel, connection: '', key },
    { method: 'POST', path: '/lacze/v1/polacz', body, again: false },
    tuning,
    [201],
  ).catch((error: unknown) => {
    // there is no connection yet that could have been ended: the address is part of what is signed
    if (error instanceof PanelProblem && error.code === 'podpis')
      throw new PanelProblem(
        'refused',
        `Panel ${new URL(panel).host} odrzucił podpis przy łączeniu. Zwykle znaczy to, że panel ma w ustawieniach inny adres niż ten, z którym się łączysz (${panel}). Porównaj adres z wierszem na stronie projektu w panelu. Jeśli jest ten sam, poproś agencję, żeby osoba prowadząca serwer sprawdziła publiczny adres panelu. Kod nie został zużyty.`,
        error.code,
        error.detail,
      );
    throw error;
  });
  const connection = text(panel, answer, 'connection', 80);
  const { state, accepts, check } = answer;
  if (!ID.test(connection)) throw unexpected(panel, 'pole connection');
  if (!STATES.includes(state)) throw unexpected(panel, 'pole state');
  if (!Array.isArray(accepts) || accepts.length > 20 || accepts.some((k) => typeof k !== 'string'))
    throw unexpected(panel, 'pole accepts');
  if (typeof check !== 'string' || !/^[0-9a-f]{8}$/.test(check))
    throw unexpected(panel, 'pole check');
  return {
    connection,
    agency: text(panel, answer, 'agency'),
    client: text(panel, answer, 'client'),
    slug: text(panel, answer, 'slug'),
    check,
    state: state as Connected['state'],
    // a kind this version does not know is not one it could send
    accepts: KINDS.filter((k) => accepts.includes(k)),
  };
}

export interface Sent {
  result: 'przyjete' | 'juz-jest';
  /** The page of the file in the panel; missing when the panel named a page that is not its own. */
  page: string | undefined;
  sha256: string;
}

/** A page of the connected panel, or nothing: an address elsewhere is never shown as the panel's. */
function ownPage(panel: string, page: unknown): string | undefined {
  if (typeof page !== 'string' || page.length > 500) return undefined;
  try {
    const url = new URL(page);
    return url.origin === panel && url.username === '' && url.password === ''
      ? printable(url.href)
      : undefined;
  } catch {
    return undefined;
  }
}

/** Send one file, byte for byte. The same bytes a second time change nothing in the panel, so it may be repeated. */
export async function sendFile(
  target: Target,
  kind: Kind,
  bytes: Uint8Array,
  tuning: Tuning = {},
): Promise<Sent> {
  const { status, answer } = await answered(
    target,
    { method: 'POST', path: '/lacze/v1/pliki', kind, body: bytes, again: true },
    tuning,
    [200, 201],
  );
  const result = status === 201 ? 'przyjete' : 'juz-jest';
  if (answer['result'] !== result) throw unexpected(target.panel, 'pole result');
  const sum = sha256(bytes);
  if (answer['sha256'] !== sum)
    throw new PanelProblem(
      'answer',
      'Panel potwierdził inną sumę SHA-256 niż suma wysłanego pliku. Nie wiadomo, co zapisał: sprawdź plik na stronie projektu w panelu.',
    );
  return { result, page: ownPage(target.panel, answer['page']), sha256: sum };
}

interface Added {
  sha256: string;
  addedAt: string;
}
export interface PanelState {
  state: 'czynne' | 'czeka-na-nazwe';
  /** Everything below is missing while the connection waits for its name. */
  client?: string;
  slug?: string;
  signingKey?: boolean;
  statistics?: { day: string; addedAt: string } | null;
  files?: Partial<Record<'wydanie' | 'ankieta' | 'sprawa', Added | null>>;
  /** Answers that nobody fetched yet. */
  answers?: number;
}

export async function panelState(target: Target, tuning: Tuning = {}): Promise<PanelState> {
  const { panel } = target;
  const { answer } = await answered(
    target,
    { method: 'GET', path: '/lacze/v1/stan', again: true },
    tuning,
    [200],
  );
  const { state } = answer;
  if (!STATES.includes(state)) throw unexpected(panel, 'pole state');
  if (state === 'czeka-na-nazwe') return { state };
  const { signingKey, statistics, files, answers } = answer;
  const moment = (v: unknown, name: string): string => {
    if (typeof v !== 'string' || !ISO.test(v)) throw unexpected(panel, `pole ${name}`);
    return v;
  };
  if (typeof signingKey !== 'boolean') throw unexpected(panel, 'pole signingKey');
  if (typeof answers !== 'number' || !Number.isInteger(answers) || answers < 0 || answers > 1e6)
    throw unexpected(panel, 'pole answers');
  let stats: PanelState['statistics'] = null;
  if (statistics !== null) {
    if (!isObject(statistics) || !/^\d{4}-\d{2}-\d{2}$/.test(String(statistics['day'])))
      throw unexpected(panel, 'pole statistics');
    stats = {
      day: String(statistics['day']),
      addedAt: moment(statistics['addedAt'], 'statistics.addedAt'),
    };
  }
  if (!isObject(files)) throw unexpected(panel, 'pole files');
  const last: NonNullable<PanelState['files']> = {};
  for (const kind of ['wydanie', 'ankieta', 'sprawa'] as const) {
    const file = files[kind];
    if (file === null || file === undefined) {
      last[kind] = null;
      continue;
    }
    if (!isObject(file) || !HEX64.test(String(file['sha256'])))
      throw unexpected(panel, `pole files.${kind}`);
    last[kind] = {
      sha256: String(file['sha256']),
      addedAt: moment(file['addedAt'], `files.${kind}.addedAt`),
    };
  }
  return {
    state: 'czynne',
    client: text(panel, answer, 'client'),
    slug: text(panel, answer, 'slug'),
    signingKey,
    statistics: stats,
    files: last,
    answers,
  };
}

export interface AnswersEntry {
  id: string;
  sha256: string;
  bytes: number;
  decidedAt: string;
  fetched: boolean;
}

/** The answers the panel holds for this project. The name of the file that the panel gives is not used. */
export async function listAnswers(target: Target, tuning: Tuning = {}): Promise<AnswersEntry[]> {
  const { panel } = target;
  const { answer } = await answered(
    target,
    { method: 'GET', path: '/lacze/v1/odpowiedzi', again: true },
    tuning,
    [200],
  );
  const list = answer['answers'];
  if (!Array.isArray(list) || list.length > 500) throw unexpected(panel, 'pole answers');
  return list.map((entry: unknown) => {
    if (!isObject(entry)) throw unexpected(panel, 'pole answers');
    const { id, sha256: sum, bytes, decidedAt, fetched } = entry;
    if (
      typeof id !== 'string' ||
      !ID.test(id) ||
      typeof sum !== 'string' ||
      !HEX64.test(sum) ||
      typeof bytes !== 'number' ||
      !Number.isInteger(bytes) ||
      bytes < 0 ||
      typeof decidedAt !== 'string' ||
      !ISO.test(decidedAt) ||
      typeof fetched !== 'boolean'
    )
      throw unexpected(panel, 'pole answers');
    return { id, sha256: sum, bytes, decidedAt, fetched };
  });
}

/**
 * One file of answers, byte for byte. Its sum is counted here; what the panel says about it in the list and
 * in the header has to agree, or the file is refused.
 */
export async function fetchAnswers(
  target: Target,
  entry: Pick<AnswersEntry, 'id' | 'sha256'>,
  tuning: Tuning = {},
): Promise<{ bytes: Buffer; sha256: string }> {
  if (!ID.test(entry.id)) throw unexpected(target.panel, 'pole id');
  const got = await exchange(
    target,
    { method: 'GET', path: `/lacze/v1/odpowiedzi/${entry.id}`, limit: FILE_LIMIT, again: true },
    tuning,
  );
  if (got.status !== 200) throw unexpected(target.panel, `odpowiedź ${got.status}`);
  const sum = sha256(got.body);
  if (sum !== entry.sha256 || (got.contentSha256 !== undefined && got.contentSha256 !== sum))
    throw new PanelProblem(
      'answer',
      'Plik odpowiedzi ma inną sumę SHA-256, niż panel podał na liście. Pliku nie zapisano. Spróbuj jeszcze raz; jeśli to się powtarza, pobierz plik w przeglądarce.',
    );
  return { bytes: got.body, sha256: sum };
}

/** End the connection at the panel. A second time changes nothing, so it may be repeated. */
export async function disconnect(target: Target, tuning: Tuning = {}): Promise<void> {
  const { answer } = await answered(
    target,
    { method: 'POST', path: '/lacze/v1/rozlacz', again: true },
    tuning,
    [200],
  );
  if (answer['result'] !== 'rozlaczone') throw unexpected(target.panel, 'pole result');
}

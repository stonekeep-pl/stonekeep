import { similarNames, type NameAliases } from './aliases.js';
import { inspectPayload, type FindingKind, type GuardFinding } from './guard.js';
import { inspectMetadata, type SchemaMetadata } from './metadata.js';
import { buildPrompt } from './prompt.js';
import {
  DEFAULT_BASE_URL,
  DEFAULT_MODEL,
  MAX_RETRIES,
  messagesEndpoint,
  type PromptPayload,
} from './providers.js';

/** What `stonekeep setup` would send, computed on this machine without creating a client. */
export interface SendPreview {
  /** URL the request would go to. */
  destination: string;
  model: string;
  /** Kinds of information in the request, with how many items of each. */
  categories: { id: string; labelPl: string; count: number }[];
  notSentPl: string[];
  /** Exactly what the provider would get. Empty strings when blocked. */
  payload: PromptPayload;
  findings: GuardFinding[];
  blocked: boolean;
  /** URL of the sign-in request the SDK makes first, when the environment asks for one. */
  tokenExchange?: string;
  /** With aliases: names still in the payload that resemble a hidden one. For local display. */
  similarNames?: string[];
}

export interface PreviewOptions {
  model?: string;
  /** Result of `aliasNames`; `metadata` must then be the aliased metadata. */
  aliases?: NameAliases;
}

const NOT_SENT_PL = [
  'wartości z bazy danych: żaden wiersz ani pole z danymi osób',
  'kod źródłowy, treść plików i komentarze ze schematu',
  'ścieżki plików i numery wierszy z mapy danych',
  'adres i hasło bazy danych oraz dotychczasowy plik stonekeep.connector.yaml',
];

/**
 * A preview that shows only why the request is blocked. The payload is left out, because it
 * contains the value that was caught.
 */
export function previewBlocked(
  findings: readonly GuardFinding[],
  options: Pick<PreviewOptions, 'model'> = {},
): SendPreview {
  return {
    destination: messagesEndpoint(process.env),
    model: options.model ?? DEFAULT_MODEL,
    categories: [],
    notSentPl: [...NOT_SENT_PL],
    payload: { system: '', user: '' },
    findings: [...findings],
    blocked: true,
  };
}

/**
 * Workload identity: without an API key the SDK trades an identity token for an access token
 * before the actual request. A profile file can ask for the same and is not read here.
 */
function exchangesToken(env: Readonly<Record<string, string | undefined>>): boolean {
  const set = (name: string): boolean => (env[name]?.trim() ?? '') !== '';
  return (
    !set('ANTHROPIC_API_KEY') &&
    !set('ANTHROPIC_AUTH_TOKEN') &&
    set('ANTHROPIC_FEDERATION_RULE_ID') &&
    (set('ANTHROPIC_IDENTITY_TOKEN') || set('ANTHROPIC_IDENTITY_TOKEN_FILE'))
  );
}

/** Names the caller asked to hide that are still in the metadata (it was not the aliased one). */
function notHidden(metadata: SchemaMetadata, aliases: NameAliases | undefined): GuardFinding[] {
  const hidden = new Set(aliases?.hiddenNames() ?? []);
  const out: GuardFinding[] = [];
  metadata.entities.forEach((e, i) => {
    if (hidden.has(e.name)) out.push({ kind: 'identifier', path: `$.entities[${i}].name` });
    e.columns.forEach((c, j) => {
      if (hidden.has(c.name))
        out.push({ kind: 'identifier', path: `$.entities[${i}].columns[${j}].name` });
    });
  });
  return out;
}

/** Build the preview of a request. Purely local: no client, no network, no files. */
export function previewSend(metadata: SchemaMetadata, options: PreviewOptions = {}): SendPreview {
  const payload = buildPrompt(metadata);
  const located = [...inspectMetadata(metadata), ...notHidden(metadata, options.aliases)];
  // The guard sees the metadata as one string (`$.user`). Report that only for a kind the
  // structured check could not place more precisely.
  const kinds = new Set(located.map((f) => f.kind));
  const findings = [...located, ...inspectPayload(payload).filter((f) => !kinds.has(f.kind))];
  if (findings.length > 0) return previewBlocked(findings, options);

  const columns = metadata.entities.flatMap((e) => e.columns);
  const classified = columns.flatMap((c) => (c.pii ? [c.pii] : []));
  const hidden = options.aliases?.size ?? 0;
  const categories = [
    { id: 'entity-names', labelPl: 'nazwy tabel i modeli', count: metadata.entities.length },
    { id: 'column-names', labelPl: 'nazwy kolumn i pól', count: columns.length },
    {
      id: 'column-types',
      labelPl: 'typy kolumn (np. varchar, date)',
      count: columns.filter((c) => c.type !== null).length,
    },
    {
      id: 'classifications',
      labelPl: 'oznaczenia Stonekeep: które kolumny zawierają dane osobowe i jakiego rodzaju',
      count: classified.length,
    },
    {
      id: 'special-classifications',
      labelPl: 'w tym oznaczenia danych o zdrowiu i innych szczególnych kategorii (art. 9 RODO)',
      count: classified.filter((p) => p.category === 'health' || p.category === 'special_category')
        .length,
    },
  ].filter((c) => c.count > 0);
  const destination = messagesEndpoint(process.env);
  return {
    destination,
    model: options.model ?? DEFAULT_MODEL,
    ...(exchangesToken(process.env)
      ? { tokenExchange: destination.replace(/\/v1\/messages$/, '/v1/oauth/token') }
      : {}),
    ...(options.aliases !== undefined && hidden > 0
      ? { similarNames: similarNames(metadata, options.aliases) }
      : {}),
    categories,
    notSentPl: [
      ...NOT_SENT_PL,
      ...(hidden > 0
        ? [
            `nazwy zastąpione pseudonimami (liczba: ${hidden}) oraz lista zamian, która zostaje tylko w pamięci tego procesu`,
          ]
        : []),
    ],
    payload,
    findings: [],
    blocked: false,
  };
}

const FINDING_PL: Record<FindingKind, string> = {
  email: 'adres e-mail',
  phone: 'numer telefonu',
  ipv4: 'adres IPv4',
  ipv6: 'adres IPv6',
  credit_card: 'numer karty płatniczej',
  iban: 'numer rachunku (IBAN)',
  national_id: 'numer identyfikacyjny osoby',
  date: 'data',
  number_sequence: 'długi ciąg cyfr (np. PESEL, numer konta)',
  secret: 'klucz lub token dostępu',
  url_credentials: 'adres URL z hasłem',
  identifier: 'nazwa, typ lub oznaczenie, których nie wolno wysłać w tej postaci',
};

const list = (items: readonly string[]): string => items.map((i) => `  - ${i}\n`).join('');

const recipientPl = (preview: SendPreview): string =>
  preview.destination.startsWith(`${DEFAULT_BASE_URL}/`)
    ? `do firmy Anthropic, pod adres ${preview.destination}`
    : `pod adres ustawiony w ANTHROPIC_BASE_URL: ${preview.destination}`;

/** What, to whom and how much, for the person who is asked whether it may be sent. */
export function renderSendQuestionPl(preview: SendPreview): string {
  return `
Aby ułożyć propozycję, Stonekeep wyśle nazwy z Twojego schematu ${recipientPl(preview)} (model ${preview.model}).
${list(preview.categories.map((c) => `${c.labelPl}: ${c.count}`))}Danych z bazy w tym nie ma, ale same nazwy też mogą coś ujawnić. Wysłanej treści nie da się cofnąć.
Tryb --offline układa propozycję bez wysyłania, a --alias zastępuje wybrane nazwy pseudonimami.
`;
}

const CATEGORY_EN: Readonly<Record<string, string>> = {
  'entity-names': 'names of tables and models',
  'column-names': 'names of columns and fields',
  'column-types': 'types of columns (e.g. varchar, date)',
  classifications: 'marks of Stonekeep: which columns hold personal data, and of what kind',
  'special-classifications': 'of these, marks of health and other special categories (Art. 9 GDPR)',
};

/** `renderSendQuestionPl` for a project whose `language` is `en`. */
export function renderSendQuestionEn(preview: SendPreview): string {
  const recipient = preview.destination.startsWith(`${DEFAULT_BASE_URL}/`)
    ? `Anthropic, at ${preview.destination}`
    : `the address set in ANTHROPIC_BASE_URL: ${preview.destination}`;
  return `
To draft the proposal, Stonekeep will send names from your schema to ${recipient} (model ${preview.model}).
${list(preview.categories.map((c) => `${CATEGORY_EN[c.id] ?? c.id}: ${c.count}`))}No data from the database is in it, but names alone can reveal something too. What was sent cannot be taken back.
--offline drafts the proposal without sending, and --alias replaces chosen names by pseudonyms.
`;
}

/** Only the text itself, which is the same in every language. */
export const renderPayload = (preview: SendPreview): string =>
  `--- system ---\n${preview.payload.system}\n--- user ---\n${preview.payload.user}\n--- end ---\n`;

/** The preview for a person who decides whether the request may be sent. */
export function renderPreviewPl(preview: SendPreview): string {
  const recipient = recipientPl(preview);
  const head = 'Podgląd wysyłki. Nic nie zostało wysłane ani zapisane.\n';

  if (preview.blocked) {
    return `${head}
Zapytanie zostałoby ZABLOKOWANE
Miało trafić ${recipient}.
Zabezpieczenie znalazło treść, która wygląda na dane osobowe, klucz dostępu albo niedozwoloną nazwę.
Samej treści nie pokazujemy; poniżej jest jej rodzaj i miejsce:
${list(preview.findings.map((f) => `${FINDING_PL[f.kind]} (${f.kind}): ${f.path}`))}
Zmień lub wyklucz te nazwy i uruchom podgląd ponownie albo użyj trybu --offline, który niczego nie wysyła.
`;
  }

  const exchange =
    preview.tokenExchange === undefined
      ? ''
      : `  Najpierw powstanie osobne zapytanie o token dostępu, pod adres ${preview.tokenExchange}.
  Zawiera token tożsamości (może on wskazywać np. repozytorium lub konto), identyfikator reguły i organizacji oraz, jeśli są ustawione, konta usługi i obszaru roboczego. Nie zawiera nazw ze schematu.
`;
  const similar = preview.similarNames;
  const forms =
    similar === undefined
      ? ''
      : `  Inne formy ukrytych słów mogły pozostać w treści. ${
          similar.length > 0
            ? `Te nazwy są podobne do ukrytych i ZOSTANĄ wysłane: ${similar.join(', ')}. Dopisz je do --alias, jeśli mają być ukryte.`
            : 'Automat nie znalazł podobnych nazw, ale nie zna wszystkich odmian.'
        }
`;

  return `${head}
Dokąd trafi zapytanie
  Zapytanie trafi ${recipient}.
  Model: ${preview.model}. Jeśli odmówi odpowiedzi, dostawca może przekazać to samo zapytanie innemu swojemu modelowi.
  Przy błędzie sieci lub serwera ta sama treść może zostać wysłana ponownie, najwyżej ${MAX_RETRIES} razy.
  Jeżeli logujesz się profilem (\`ant auth login\`) z własnym adresem serwera, zapytanie trafi tam. Profil może też wymagać osobnego zapytania o token. Ten podgląd nie odczytuje profilu.
${exchange}
Co opuści to urządzenie
${list(preview.categories.map((c) => `${c.labelPl}: ${c.count}`))}  - stałe instrukcje dla modelu i opis formatu odpowiedzi, takie same w każdym projekcie
  - dane techniczne połączenia: klucz API lub token logowania, adres IP, wersja biblioteki i Node.js, system operacyjny, typ procesora oraz nagłówki z ANTHROPIC_CUSTOM_HEADERS, jeśli są ustawione

Czego nie wysyłamy
${list(preview.notSentPl)}
Nazwy też mogą coś ujawnić
  Sama nazwa tabeli lub kolumny może zdradzić, że przetwarzasz np. dane o zdrowiu, kim jest Twój klient albo nad czym pracujesz.
  Zabezpieczenie szuka m.in. adresów e-mail, numerów i kluczy. Nie rozpozna nazwiska ani nazwy firmy w nazwie kolumny.
  Przeczytaj treść poniżej. Wybrane nazwy możesz zastąpić pseudonimami (--alias) albo użyć trybu --offline, który niczego nie wysyła.
  Pseudonim ukrywa nazwę, ale nie układ schematu ani pozostałe nazwy.
${forms}
Co dzieje się po wysłaniu
  Stonekeep nie ma już wpływu na wysłaną treść: nie może jej cofnąć ani usunąć, nie kontroluje, jak długo jest przechowywana i kto ma do niej dostęp.
  Decydują o tym warunki odbiorcy oraz umowa i ustawienia Twojego konta. Sprawdź je przed wysłaniem.
  O tym, czy wolno wysłać te informacje, decyduje osoba odpowiedzialna w Twojej organizacji.

Dokładna treść zapytania
--- instrukcje (system) ---
${preview.payload.system}
--- dane o schemacie (user) ---
${preview.payload.user}
--- koniec ---
`;
}

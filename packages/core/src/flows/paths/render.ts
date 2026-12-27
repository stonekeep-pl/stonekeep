/**
 * Polish text of a path report. Two readers: the developer, who gets files and lines, and the client
 * of the agency, who gets neither. No source text, value or address in either. A path is always named
 * a possibility: the analysis reads the code and does not see what was sent.
 */
import { isInnerAddress, isOwnHost } from './address.js';
import { own } from './own.js';
import { SERVICES } from './services.js';
import { nothingRead } from './analyse.js';
import { escapeCode } from '../../review-render.js';
import { isGraveCategory } from '../../changes/types.js';
import { configWarningText } from '../render.js';
import type {
  CoverageItem,
  PathFinding,
  PathLimit,
  PathLocation,
  PathReport,
  PathSinkKind,
  RecipientKind,
  StepKind,
  TransformKind,
} from './report.js';

const MAX_ROWS = 100;
const MAX_FILES = 20;
const MAX_STEPS = 12;
const MAX_MEANT = 6;

export const CATEGORY_TEXT: Readonly<Record<string, string>> = {
  contact: 'dane kontaktowe',
  identity: 'dane identyfikacyjne',
  location: 'adres lub lokalizacja',
  government_id: 'numer urzędowy',
  financial: 'dane finansowe',
  online_identifier: 'identyfikator internetowy',
  demographic: 'dane demograficzne',
  health: 'dane o zdrowiu',
  special_category: 'dane szczególnej kategorii',
  credential: 'dane logowania',
  other: 'inne dane osobowe',
  unknown: 'pole, którego nikt nie ocenił',
};

const SINK_TEXT: Readonly<Record<PathSinkKind, string>> = {
  log: 'dziennik zdarzeń',
  ai: 'zapytanie do usługi AI',
  analytics: 'narzędzie analityczne',
  http: 'zapytanie HTTP',
  storage: 'zapis w bazie',
  export: 'plik',
};

const RECIPIENT_TEXT: Readonly<Record<RecipientKind, string>> = {
  application_log: 'dziennik aplikacji',
  ai_service: 'usługa AI',
  analytics: 'analityka',
  external_service: 'zewnętrzna firma',
  own_service: 'własny system',
  own_storage: 'własna baza',
  file: 'plik',
  unnamed: 'adres o nazwie z kodu, właściciel nieopisany w konfiguracji',
  unknown: 'odbiorca nieustalony',
};

const STEP_TEXT: Readonly<Record<StepKind, string>> = {
  read: 'odczyt',
  alias: 'zmienna',
  destructuring: 'rozpakowanie obiektu',
  property: 'pole obiektu',
  element: 'element listy',
  spread: 'kopia pól obiektu',
  template: 'wstawienie do tekstu',
  concat: 'sklejenie tekstu',
  argument: 'argument funkcji',
  return: 'wynik funkcji',
  field: 'pole klasy',
  callback: 'funkcja zwrotna',
  call: 'wywołanie spoza projektu',
  serialise: 'zamiana obiektu na tekst',
  transform: 'przekształcenie',
};

const TRANSFORM_TEXT: Readonly<Record<TransformKind, string>> = {
  mask: 'maskowanie',
  hash: 'skrót (hash)',
  encrypt: 'szyfrowanie',
};

const LIMIT_TEXT: Readonly<Record<PathLimit, string>> = {
  opaque_call: 'po drodze jest funkcja spoza projektu, której działania Stonekeep nie zna',
  whole_object: 'przekazywany jest cały obiekt; lista pól pochodzi z mapy danych',
  unknown_fields: 'z kodu nie wynika, jakie pola są w środku',
  origin_guessed:
    'nikt w projekcie nie wywołuje tej funkcji, więc pochodzenie danych wynika z nazwy',
  long_way: 'droga jest tak długa, że raport nie zachował jej środka',
  many_objects:
    'po drodze wartość przechodzi przez kilka obiektów albo leży w jednym razem z innymi danymi, więc na końcu może to być już inna wartość',
  dynamic_target: 'adres odbiorcy powstaje w trakcie działania albo nie ma nazwy w kodzie',
};

const BASIS_TEXT = {
  data_map: 'mapa danych',
  name_rule: 'nazwa pola',
  known_api: 'znana funkcja platformy',
} as const;

export const COVERAGE_TEXT: Readonly<Record<string, string>> = {
  dynamic_property: 'nazwa pola powstaje w trakcie działania',
  dynamic_call: 'nazwa wywoływanej funkcji powstaje w trakcie działania',
  dynamic_variable: 'nazwa zmiennej powstaje w trakcie działania',
  dynamic_hook: 'nazwa haka lub jego funkcji powstaje w trakcie działania',
  dynamic_queue:
    'nazwa kolejki albo zadania powstaje w trakcie działania; nie wiadomo, który kod odbiera te dane',
  dynamic_event:
    'nazwa zdarzenia powstaje w trakcie działania; nie wiadomo, który kod odbiera te dane',
  dynamic_import: 'nazwa wczytywanego modułu powstaje w trakcie działania',
  unknown_call: 'dane trafiają do funkcji spoza projektu, której Stonekeep nie zna',
  depth_limit: 'zbyt długi łańcuch wywołań',
  raw_query: 'zapytanie SQL wpisane w kodzie; pola nie są znane',
  eval: 'kod tworzony i uruchamiany w trakcie działania',
  reflection: 'odwołanie do pól przez refleksję',
  php_unsupported: 'konstrukcja PHP, której Stonekeep nie rozkłada',
  py_unsupported: 'instrukcja Pythona, której Stonekeep nie rozkłada',
  test_file: 'plik testów, pominięty',
  library_file: 'zminimalizowana biblioteka, pominięta',
  many_objects: 'dane w obiektach zagnieżdżonych w kolejnych obiektach; dalej ich nie śledzono',
  not_settled:
    'zabrakło czasu, by ponownie prześledzić wartości z pól klas i zmiennych modułów; części ścieżek może brakować',
  unknown_value: 'nie ustalono, co trafia do dziennika albo odbiorcy',
  free_text:
    'do dziennika trafia tekst, który wpisuje człowiek, np. uwagi z formularza; może zawierać dane osobowe',
  unknown_piece:
    'do dziennika albo odbiorcy trafia wartość, której kod nie podaje; nic nie wskazuje na dane osobowe',
  component_markup: 'komponent Vue, Svelte lub Astro: przeczytano tylko skrypt, a znaczników nie',
  excluded_folder: 'katalog z bibliotekami lub wynikiem budowania, pominięty',
};

const UNREAD_TEXT = {
  syntax: 'błąd składni',
  too_large: 'plik jest za duży',
  generated: 'plik wygenerowany',
  unreadable: 'nie da się odczytać',
  time: 'skończył się czas analizy',
  too_deep: 'zbyt głęboko zagnieżdżony kod',
  link: 'dowiązanie poza projekt; uruchom analizę w katalogu, do którego prowadzi',
} as const;

export const NOTHING_READ =
  'Nie przeczytano żadnego pliku TypeScript, JavaScript ani PHP, więc ten wynik nic nie mówi o ścieżkach danych. Sprawdź katalog i „exclude” w konfiguracji.';

const HOW_TO_ASSESS =
  'To dane osobowe? Wpisz „category” tego pola w „overrides” w stonekeep.config.json. Jeśli nie, wpisz „ignore”: true.';

const NOT_PROOF =
  'Możliwa ścieżka oznacza, że tak napisany kod może przekazać te dane. Stonekeep czyta kod, nie uruchamia go i nie widzi ruchu w sieci, więc nie jest to dowód, że dane trafiły do odbiorcy. Brak pozycji też niczego nie dowodzi.';

/** `one` for 1, `few` for 2-4, 22-24…, `many` for the rest. */
function counted(n: number, one: string, few: string, many: string): string {
  const last = n % 10;
  const teen = n % 100 > 11 && n % 100 < 15;
  return `${n} ${n === 1 ? one : last > 1 && last < 5 && !teen ? few : many}`;
}

const q = escapeCode;
const at = (l: PathLocation): string => q(`${l.file}:${l.line}:${l.column}`);
const fieldName = (f: PathFinding): string =>
  f.source.field === '*'
    ? f.source.origin === 'sql'
      ? `cały wiersz tabeli ${f.source.entity}`
      : `${f.source.entity} (całość)`
    : `${f.source.entity}.${f.source.field}`;

/** All fields that it can be, none of them chosen. */
function meant(f: PathFinding): string {
  const { fieldIds } = f.source;
  const more = fieldIds.length - MAX_MEANT;
  return `${fieldIds.slice(0, MAX_MEANT).map(q).join(' lub ')}${more > 0 ? ` i jeszcze ${more}` : ''}`;
}

const category = (f: PathFinding): string =>
  own(CATEGORY_TEXT, f.source.category) ?? f.source.category;

/** Names people know the services by. */
const SERVICE_NAMES: Readonly<Record<string, string>> = {
  openai: 'OpenAI',
  'azure-openai': 'Azure OpenAI',
  anthropic: 'Anthropic',
  google: 'Google',
  'google-ai': 'Google AI',
  mistral: 'Mistral',
  groq: 'Groq',
  openrouter: 'OpenRouter',
  cohere: 'Cohere',
  deepseek: 'DeepSeek',
  perplexity: 'Perplexity',
  xai: 'xAI',
  huggingface: 'Hugging Face',
  'google-analytics': 'Google Analytics',
  segment: 'Segment',
  posthog: 'PostHog',
  mixpanel: 'Mixpanel',
  amplitude: 'Amplitude',
  ...Object.fromEntries(SERVICES.map((s) => [s.name, s.label])),
};

/** The name of a known service for people; any other name as it is. */
export const recipientLabel = (name: string): string => own(SERVICE_NAMES, name) ?? name;

/** A name that says something: not a variable (`wpdb.prefix`) and not our own word for the kind. */
function tellingName({ name, kind }: PathFinding['sink']['recipient']): string | undefined {
  if (kind === 'unknown' || kind === 'file') return undefined;
  if (kind === 'own_storage')
    return /^[\p{L}][\p{L}\p{N}_]*$/u.test(name) && name !== 'tabela' ? name : undefined;
  return name;
}

function recipient(f: PathFinding): string {
  if (f.sink.recipient.basis === 'exit')
    return `odbiorca nieustalony, dane wychodzą przez ${q(f.sink.recipient.name)}`;
  if (f.sink.recipient.basis === 'written_address' && f.sink.recipient.kind === 'own_service')
    return `własny system pod adresem wewnętrznym ${q(f.sink.recipient.name)}`;
  if (f.sink.recipient.basis === 'package') return `nieznany odbiorca: ${q(f.sink.recipient.name)}`;
  const name = tellingName(f.sink.recipient);
  const kind = RECIPIENT_TEXT[f.sink.recipient.kind];
  return name === undefined ? kind : `${kind} ${q(name)}`;
}

/** For the client of the agency: who it is, in words. Names from the code stay with the developer. */
function plainRecipient(f: PathFinding): string {
  const { name, host, kind, basis } = f.sink.recipient;
  const isInner =
    host !== undefined || basis === 'written_address'
      ? isOwnHost(host ?? name)
      : isInnerAddress(name);
  if (isInner) return 'adres wewnętrzny';
  switch (kind) {
    case 'application_log':
      return 'dziennik zdarzeń sklepu lub aplikacji';
    case 'file':
      return 'plik na serwerze';
    case 'own_storage':
      return RECIPIENT_TEXT.own_storage;
    case 'unnamed':
    case 'unknown':
      return 'zewnętrzny adres, którego właściciela jeszcze nie opisano';
    case 'ai_service':
    case 'analytics':
    case 'external_service':
    case 'own_service': {
      // a name in the configuration was written by a person
      const known = basis === 'configuration' ? name : (own(SERVICE_NAMES, name) ?? name);
      return `${RECIPIENT_TEXT[kind]}: ${q(known).slice(1, -1)}`;
    }
  }
}

function forms(f: PathFinding): string {
  const kinds = [...new Set(f.transformations.map((t) => TRANSFORM_TEXT[t.kind]))];
  return kinds.length === 0 ? 'bez zmian' : kinds.join(', ');
}

/** One finding in one sentence, for SARIF. No Markdown. */
/** Under the list of ways in functions that nothing calls. */
const UNCALLED =
  'Te funkcje nie są eksportowane i nic w projekcie nie używa ich nazwy albo są prywatnymi metodami, których klasa nigdzie nie używa. Program do nich nie dochodzi, więc dane tą drogą dziś nie płyną. Kod jednak istnieje: jedno wywołanie wystarczy, żeby ścieżka zaczęła działać. Usuń taką funkcję albo oceń ją tak jak pozostałe ścieżki.';

export function pathMessage(f: PathFinding): string {
  const text = (s: string): string => q(s).slice(1, -1);
  const name = tellingName(f.sink.recipient);
  const kind = RECIPIENT_TEXT[f.sink.recipient.kind];
  const who = name === undefined ? kind : `${kind} „${text(name)}”`;
  const start =
    f.uncalled === true
      ? 'W funkcji, której nic w projekcie nie wywołuje'
      : f.certainty === 'needs_review'
        ? 'Do sprawdzenia'
        : 'Możliwa ścieżka danych';
  return `${start}: pole „${text(fieldName(f))}” (${category(f)}, ${forms(f)}) → ${SINK_TEXT[f.sink.kind]}: ${who}. To możliwość wynikająca z kodu, a nie dowód przekazania.`;
}

function steps(f: PathFinding): string {
  const shown =
    f.path.length > MAX_STEPS
      ? [...f.path.slice(0, MAX_STEPS - 4), undefined, ...f.path.slice(-3)]
      : f.path;
  return shown
    .map((s) =>
      s === undefined
        ? '…'
        : `${STEP_TEXT[s.step]}${s.name !== undefined ? ` ${q(s.name)}` : ''} (${at(s.location)})`,
    )
    .join(' → ');
}

/** The finding with its whole path: `--pokaz`, and each entry of the developer's report. */
export function renderPath(f: PathFinding, full = true): string[] {
  const out = [
    `- **${fieldName(f).replace(/[`*<>|\n\r]/g, '')}** (${category(f)}) → ${SINK_TEXT[f.sink.kind]}: ${recipient(f)}`,
    `  - Miejsce: ${at(f.sink.location)} w ${q(f.sink.function)}, wywołanie ${q(f.sink.api)}`,
  ];
  if (f.uncalled === true) out.push('  - Nic w projekcie nie wywołuje tej funkcji');
  if (f.source.severalTables === true)
    out.push(`  - Z kodu nie wynika, o którą tabelę chodzi: ${meant(f)}`);
  if (f.alsoAt.length > 0)
    out.push(
      `  - Także w: ${f.alsoAt
        .slice(0, full ? MAX_FILES : 3)
        .map(at)
        .join(
          ', ',
        )}${f.alsoAt.length > (full ? MAX_FILES : 3) ? ` i jeszcze ${f.alsoAt.length - (full ? MAX_FILES : 3)}` : ''}`,
    );
  out.push(
    `  - Postać danych: ${f.transformations.length === 0 ? 'bez maskowania i skrótu' : f.transformations.map((t) => `${TRANSFORM_TEXT[t.kind]} przez ${q(t.via)} (${at(t.location)})`).join(', ')}`,
  );
  if (full) {
    out.push(`  - Droga: ${steps(f)}`);
    const schema = f.source.schemaFile === undefined ? '' : `, schemat ${q(f.source.schemaFile)}`;
    out.push(
      f.source.unassessed === true
        ? `  - ${HOW_TO_ASSESS}`
        : `  - Skąd wiadomo, że to dane osobowe: ${BASIS_TEXT[f.source.basis]}${schema}`,
    );
  }
  if (f.limits.length > 0)
    out.push(`  - Zastrzeżenia: ${f.limits.map((l) => LIMIT_TEXT[l]).join('; ')}`);
  out.push(
    `  - Numer: ${q(f.id)}${full ? `; pokaż ponownie: ${q(f.reproduce)}` : ''}${f.fixable ? `; przygotuj poprawkę: ${q(`stonekeep flows --popraw ${f.id}`)}` : ''}`,
    ...(f.fixUnchecked === true
      ? [
          `  - Zabrakło czasu, żeby sprawdzić, czy da się przygotować poprawkę. Sprawdzi to: ${q(`stonekeep flows --popraw ${f.id}`)}`,
        ]
      : []),
  );
  return out;
}

/** A PESEL or a diagnosis before a date of birth, open before hidden. Otherwise in the order of the code. */
const weight = (f: PathFinding): number =>
  (isGraveCategory(f.source.category) ? 0 : 2) + (f.transformations.length > 0 ? 1 : 0);

function list(out: string[], title: string, all: readonly PathFinding[]): void {
  if (all.length === 0) return;
  const findings = [...all].sort((a, b) => weight(a) - weight(b));
  out.push('', `## ${title}: ${findings.length}`, '');
  for (const f of findings.slice(0, MAX_ROWS)) for (const one of renderPath(f)) out.push(one);
  if (findings.length > MAX_ROWS)
    out.push(`- i jeszcze ${findings.length - MAX_ROWS}; całość: ${q('--format json')}`);
}

function transformsOf(kinds: readonly TransformKind[][]): string {
  return [
    ...new Set(
      kinds.map((k) =>
        k.length === 0 ? 'bez zmian' : k.map((x) => TRANSFORM_TEXT[x]).join(' i '),
      ),
    ),
  ].join(' oraz ');
}

export function renderPaths(report: PathReport): string {
  const { findings, questions = [], uncalled = [], scope, comparison, decisions } = report;
  const org = scope.organization === '-' ? '' : `, organizacja ${q(scope.organization)}`;
  const out = [`# Możliwe ścieżki danych w kodzie`, '', `Projekt ${q(scope.project)}${org}.`];
  const certain = findings.filter((f) => f.certainty !== 'needs_review');
  const review = findings.filter((f) => f.certainty === 'needs_review');
  out.push(
    nothingRead(report.coverage)
      ? NOTHING_READ
      : findings.length === 0
        ? 'W przeczytanym kodzie nie ma możliwej ścieżki danych osobowych do śledzonych miejsc.'
        : `Znalezione: ${counted(certain.length, 'możliwa ścieżka', 'możliwe ścieżki', 'możliwych ścieżek')}${review.length > 0 ? ` i ${counted(review.length, 'miejsce', 'miejsca', 'miejsc')} do sprawdzenia przez człowieka` : ''}.`,
  );
  if (uncalled.length > 0 && !nothingRead(report.coverage))
    out.push(
      '',
      `Osobno, poza tą liczbą: ${counted(uncalled.length, 'możliwa ścieżka', 'możliwe ścieżki', 'możliwych ścieżek')} w funkcjach, których nic w projekcie nie wywołuje.`,
    );
  out.push('', NOT_PROOF);
  const accepted = new Set((decisions?.accepted ?? []).map((a) => a.variant));
  if (comparison) {
    const ids = {
      fresh: new Set(comparison.new),
      changed: new Set(comparison.changed.map((c) => c.id)),
    };
    out.push(
      '',
      `Porównanie z wersją ${q(comparison.base)}. Nowe od wersji bazowej: ${comparison.new.length}, zmieniona postać danych: ${comparison.changed.length}, zniknęły: ${new Set(comparison.removed.map((f) => f.id)).size}, bez zmian: ${comparison.unchanged.length}.`,
    );
    if (comparison.baseIncomplete)
      out.push(
        '',
        'W wersji bazowej nie wszystkie pliki dało się przeczytać, więc część „nowych” ścieżek mogła istnieć wcześniej.',
      );
    list(
      out,
      'Nowe ścieżki',
      findings.filter((f) => ids.fresh.has(f.id)),
    );
    if (comparison.changed.length > 0) {
      list(
        out,
        'Ścieżki, w których zmieniła się postać danych',
        findings.filter((f) => ids.changed.has(f.id)),
      );
      out.push('');
      for (const c of comparison.changed)
        out.push(`- ${q(c.id)}: było ${transformsOf(c.before)}, jest ${transformsOf(c.after)}`);
    }
    if (comparison.removed.length > 0) {
      out.push('', `## Zniknęły`, '');
      for (const f of comparison.removed.slice(0, MAX_ROWS))
        out.push(`- ${q(fieldName(f))} → ${SINK_TEXT[f.sink.kind]}: ${recipient(f)}`);
    }
    if (comparison.unchanged.length > 0) {
      out.push('', `## Bez zmian: ${comparison.unchanged.length}`, '');
      const same = new Set(comparison.unchanged);
      for (const f of findings.filter((x) => same.has(x.id)).slice(0, MAX_ROWS))
        out.push(
          `- ${q(fieldName(f))} → ${SINK_TEXT[f.sink.kind]}: ${recipient(f)}, ${at(f.sink.location)}`,
        );
    }
  } else {
    const open = (f: PathFinding): boolean => !accepted.has(f.variant);
    list(out, 'Możliwe ścieżki', certain.filter(open));
    list(out, 'Do sprawdzenia przez człowieka', review.filter(open));
  }
  if (questions.length > 0) {
    list(out, 'Pola, których nikt nie ocenił', questions);
    out.push('', HOW_TO_ASSESS);
  }
  if (uncalled.length > 0) {
    list(out, 'W funkcjach, których nic w projekcie nie wywołuje', uncalled);
    out.push('', UNCALLED);
  }
  renderDecisions(out, report);
  renderCoverage(out, report);
  return `${out.join('\n')}\n`;
}

function renderDecisions(out: string[], report: PathReport): void {
  const { decisions, findings } = report;
  if (!decisions || decisions.accepted.length + decisions.ignored.length === 0) return;
  out.push('', '## Decyzje', '');
  for (const d of decisions.accepted) {
    const f = findings.find((x) => x.variant === d.variant);
    out.push(
      `- ${f ? q(`${fieldName(f)} → ${f.sink.recipient.name}`) : q(d.id)}: zaakceptował(a) ${q(d.owner)}, ważne do ${d.until}. Ścieżka nadal istnieje.`,
    );
  }
  const why = {
    other_scope: 'dotyczą innej organizacji albo innego projektu i tutaj nie obowiązują',
    expired: 'straciły ważność',
    no_such_path: 'dotyczą ścieżek, których już nie ma',
    model_renamed: 'wygląda na zmianę nazwy modelu: uruchom stonekeep migracja',
    other_variant: 'dotyczą innej postaci danych, np. zamaskowanej',
    other_fields:
      'podjęto je dla innych pól niż te, których ścieżka może dotyczyć teraz; potrzebna jest nowa decyzja',
  } as const;
  for (const [code, text] of Object.entries(why)) {
    const n = decisions.ignored.filter((d) => d.why === code).length;
    if (n > 0) out.push(`- Nieuwzględnione (${n}): ${text}.`);
  }
}

/** The file or folder itself is the place. */
const WHOLE_FILES = new Set(['test_file', 'library_file', 'excluded_folder', 'component_markup']);

const gapText = (g: CoverageItem): string => own(COVERAGE_TEXT, g.code) ?? g.code;

function renderCoverage(out: string[], report: PathReport): void {
  const { files, unread, unsupported, gaps } = report.coverage;
  out.push(
    '',
    '## Zakres analizy',
    '',
    `Przeczytane pliki: TypeScript ${files.ts}, JavaScript ${files.js}, PHP ${files.php}${files.py ? `, Python ${files.py}` : ''}.`,
  );
  const libraries = report.coverage.knownLibraries ?? [];
  if (libraries.length > 0)
    out.push(
      `Kodu ${libraries.join(' i ')} tu nie ma, więc go nie czytano. Zamówienia, klientów i funkcje tej platformy Stonekeep zna z nazwy i traktuje jak bibliotekę.`,
    );
  if (report.coverage.dataMap === 'none')
    out.push(
      'Analiza bez mapy danych: w projekcie nie ma schematu bazy, który Stonekeep czyta. Pola osobowe rozpoznano po nazwach i po znanych obiektach sklepu.',
    );
  if (unread.length > 0) {
    out.push('', `Nieprzeczytane pliki (${unread.length}); ścieżki w nich są nieznane:`, '');
    for (const u of unread.slice(0, MAX_FILES))
      out.push(`- ${u.file === '*' ? 'reszta projektu' : q(u.file)}: ${UNREAD_TEXT[u.reason]}`);
    if (unread.length > MAX_FILES) out.push(`- i jeszcze ${unread.length - MAX_FILES}`);
  }
  if (unsupported.length > 0)
    out.push(
      '',
      `Języki, których ta analiza nie czyta: ${unsupported.map((u) => `${q(u.extension)} (${counted(u.files, 'plik', 'pliki', 'plików')})`).join(', ')}.`,
    );
  if (gaps.length > 0) {
    out.push('', 'Miejsca, w których kończy się to, co da się ustalić z kodu:', '');
    for (const g of gaps) {
      const name = WHOLE_FILES.has(g.code) ? (l: PathLocation) => q(l.file) : at;
      const places = g.at.slice(0, 3).map(name).join(', ');
      out.push(
        `- ${gapText(g)}: ${g.count} (${places}${g.count > 3 ? ` i jeszcze ${g.count - 3}` : ''})`,
      );
    }
  }
  const { warnings = [] } = report;
  if (warnings.length > 0) {
    out.push('', 'Konfiguracja nie pasuje do kodu, więc wynik jest niepełny:', '');
    for (const w of warnings.slice(0, MAX_FILES)) out.push(`- ${configWarningText(w, q)}`);
  }
}

/**
 * For the client of the agency: which data may reach whom, and what was decided. No file, line,
 * function or path number; those stay with the developer.
 */
export function renderPathsForClient(report: PathReport): string {
  const {
    scope,
    findings,
    questions = [],
    uncalled = [],
    decisions,
    comparison,
    coverage,
  } = report;
  const org = scope.organization === '-' ? '' : `, ${q(scope.organization)}`;
  const accepted = new Map((decisions?.accepted ?? []).map((a) => [a.variant, a]));
  const fresh = new Set(comparison?.new ?? []);
  const out = [
    '# Komu kod może przekazywać dane osobowe',
    '',
    `Projekt ${q(scope.project)}${org}.`,
    '',
    NOT_PROOF,
    '',
  ];
  const rows = new Map<string, string>();
  for (const f of [...findings, ...questions, ...uncalled]) {
    if (f.sink.kind === 'storage') continue;
    const decision = accepted.get(f.variant);
    const status =
      f.uncalled === true
        ? 'kod, którego program dziś nie używa'
        : decision !== undefined
          ? `zaakceptowane do ${decision.until}`
          : f.certainty === 'needs_review'
            ? 'do sprawdzenia'
            : fresh.has(f.id)
              ? 'nowe, do decyzji'
              : 'do decyzji';
    const cells = [
      f.source.severalTables === true ? meant(f) : q(fieldName(f)),
      category(f),
      plainRecipient(f),
      forms(f),
      status,
    ];
    rows.set(cells.join('|'), `| ${cells.join(' | ')} |`);
  }
  if (nothingRead(coverage)) out.push(NOTHING_READ);
  else if (rows.size === 0) out.push('W przeczytanym kodzie nie ma takich możliwości.');
  else
    out.push(
      '| Pole | Rodzaj danych | Odbiorca | Postać | Stan |',
      '| --- | --- | --- | --- | --- |',
      ...[...rows.values()].slice(0, MAX_ROWS),
    );
  const open =
    coverage.unread.length +
    coverage.gaps.reduce((n, g) => n + (WHOLE_FILES.has(g.code) ? 0 : g.count), 0);
  if (open > 0)
    out.push(
      '',
      `Są też ${counted(open, 'miejsce', 'miejsca', 'miejsc')} w kodzie, których nie da się ocenić automatycznie. Szczegóły ma zespół techniczny.`,
    );
  return `${out.join('\n')}\n`;
}

/**
 * Polish text for data-flow findings: field, where the value is handed over, who receives it and a
 * question for the review. Identifiers, file positions and fixed phrases only. A finding never says
 * that data leaked or that a flow is unlawful.
 */
import { escapeCode } from '../review-render.js';
import { printable } from '../review-types.js';
import type {
  FlowAnalysis,
  FlowConfigWarning,
  FlowFinding,
  FlowLimit,
  RecipientCategory,
  SinkKind,
} from './types.js';

const MAX_ROWS = 50;
const MAX_FILES = 20;
const MAX_PATH = 100;

export const FLOW_RULE_ID = 'stonekeep/data-flow';

const SINKS: Readonly<Record<SinkKind, string>> = {
  console: 'konsola',
  logger: 'dziennik zdarzeń (logger)',
  http: 'zapytanie HTTP',
};

const RECIPIENTS: Readonly<Record<RecipientCategory, string>> = {
  application_log: 'dziennik aplikacji',
  own_service: 'własny system',
  external_service: 'zewnętrzna firma',
  unknown: 'odbiorca nieustalony',
};

/** `{f}` is the field, `{g}` the same in the genitive, `{n}` the name of the recipient. */
const QUESTIONS: Readonly<Record<RecipientCategory, string>> = {
  application_log: 'Czy dziennik musi zawierać {f}, kto go czyta i jak długo jest przechowywany?',
  own_service: 'Do czego {n} potrzebuje {g}?',
  external_service: 'Czy {n} ma dostawać {f} i na jakiej umowie?',
  unknown: 'Kto w tym miejscu dostaje {f}?',
};

const LIMITS: Readonly<Record<FlowLimit, string>> = {
  opaque_call: 'po drodze jest funkcja, której działania Stonekeep nie odczytał',
  dynamic_target: 'adresata nie ma w konfiguracji albo powstaje dopiero w trakcie działania',
  dynamic_key: 'nazwa pola powstaje dopiero w trakcie działania',
  whole_object: 'przekazywany jest obiekt, a nie pojedyncze pole',
  container_element:
    'wartość jest częścią listy, mapy lub dłuższego tekstu, a jej miejsce nie jest pewne',
  changed_in_place:
    'obiekt był wcześniej zmieniany albo przekazany do innej funkcji, która mogła go zmienić',
  possibly_masked: 'część danych może być zamaskowana albo usunięta, trzeba to sprawdzić',
  crosses_function: 'wartość przechodzi między funkcjami',
};

const SCOPE_NOTE =
  'To pytania do przeglądu, a nie stwierdzenie naruszenia. To poprzednia analiza (--engine 1): czyta tylko TypeScript i nie śledzi danych między funkcjami. Pełniejsza jest domyślna: stonekeep flows. Brak pozycji nie dowodzi, że dane nigdzie nie trafiają.';

type Quote = (value: string) => string;

/** For SARIF and the terminal: no Markdown, but still one line. */
function plain(value: string): string {
  return `„${printable(value).replace(/\s+/g, ' ').trim().slice(0, 120)}”`;
}

/** A long path loses its beginning: the file name and the line are what the reader needs. */
function placeText({ file, line }: { file: string; line: number }): string {
  return `${file.length > MAX_PATH ? `…${file.slice(-MAX_PATH)}` : file}:${line}`;
}

/** `users.*` stands for an object: the reader gets its name and not a pattern. */
function fieldText(f: FlowFinding, quote: Quote, genitive = false): string {
  const { fieldId } = f.source;
  if (!fieldId.endsWith('.*')) return `${genitive ? 'pola' : 'pole'} ${quote(fieldId)}`;
  const entity = quote(fieldId.slice(0, -2));
  if (f.limits.includes('dynamic_key') && !f.limits.includes('whole_object'))
    return `${genitive ? 'nieustalonego pola' : 'nieustalone pole'} obiektu ${entity}`;
  return `${genitive ? 'pól' : 'pola'} obiektu ${entity}`;
}

function questionText(f: FlowFinding, quote: Quote): string {
  const { recipient, recipientName } = f.sink;
  const values: Record<string, string> = {
    f: fieldText(f, quote),
    g: fieldText(f, quote, true),
    n: recipientName === undefined ? 'ten odbiorca' : quote(recipientName),
  };
  // One pass with a function: `$&` or `{n}` inside an identifier is text, not a pattern.
  return QUESTIONS[recipient].replace(/\{([fgn])\}/g, (_, key: string) => values[key] ?? '');
}

function chain(f: FlowFinding, quote: Quote): string {
  const { kind, recipient, recipientName, location } = f.sink;
  const name = recipientName === undefined ? '' : ` ${quote(recipientName)}`;
  return [
    fieldText(f, quote),
    `${SINKS[kind]}, ${quote(placeText(location))}`,
    `${RECIPIENTS[recipient]}${name}`,
    questionText(f, quote),
  ].join(' → ');
}

/**
 * Two kinds of doubt. A limit on the way is a strong one. An ordinary call that got the object
 * before, such as `isActive(user)`, is a weak one: it names the function to look at.
 */
function doubts(f: FlowFinding, quote: Quote): string[] {
  const { changedBy = [] } = f;
  const strong = f.limits.filter((limit) => limit !== 'changed_in_place' || changedBy.length === 0);
  const out: string[] = [];
  if (strong.length > 0) out.push(`Niepewne: ${strong.map((limit) => LIMITS[limit]).join('; ')}.`);
  const names = changedBy.map(quote).join(', ');
  if (changedBy.length === 1)
    out.push(`Wcześniej obiekt dostała funkcja ${names}; sprawdź, czy go nie zmienia.`);
  if (changedBy.length > 1)
    out.push(`Wcześniej obiekt dostały funkcje ${names}; sprawdź, czy go nie zmieniają.`);
  return out;
}

/** One finding as plain text, for a terminal or SARIF. */
export function flowMessage(f: FlowFinding): string {
  return [chain(f, plain), ...doubts(f, plain)].join(' ');
}

/** Plain comparison: the order must not depend on the language of the machine. */
function byText(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function compare(a: FlowFinding, b: FlowFinding): number {
  return (
    byText(a.sink.location.file, b.sink.location.file) ||
    a.sink.location.line - b.sink.location.line ||
    byText(a.source.fieldId, b.source.fieldId) ||
    a.source.location.line - b.source.location.line
  );
}

/** What does not fit in `flows.modelModules` and what to write there. */
export function configWarningText(w: FlowConfigWarning, quote: Quote = plain): string {
  const suggestions = w.suggestions.map(quote).join(', ');
  if (w.code === 'module_entry_unused')
    return (
      `Wpis ${quote(w.entry)} w ${quote('modelModules')} dla typu ${quote(w.type)} nie pasuje do ` +
      'żadnego importu ani pliku z tym typem. ' +
      (suggestions === ''
        ? 'Podaj ścieżkę od katalogu głównego projektu albo nazwę modułu dokładnie tak jak w imporcie.'
        : `Typ o tej nazwie jest w: ${suggestions}.`)
    );
  const [module] = w.suggestions;
  return (
    `${quote(placeText(w.location))}: import typu ${quote(w.type)} nie pasuje do żadnego wpisu w ` +
    `${quote('modelModules')}, więc pola tego typu nie są tu śledzone. ` +
    (module === undefined
      ? 'Dopisz moduł z tego importu.'
      : `Jeśli to właściwy typ, dopisz ${quote(module)}. Jeśli to inny typ o tej samej nazwie, dopisz ${quote(`!${module}`)}.`)
  );
}

/** `one` for 1, `few` for 2-4, 22-24…, `many` for the rest. */
function counted(n: number, one: string, few: string, many: string): string {
  const last = n % 10;
  const teen = n % 100 > 11 && n % 100 < 15;
  return `${n} ${n === 1 ? one : last > 1 && last < 5 && !teen ? few : many}`;
}

/** Section of a pull request comment or a report. */
export function renderFlowsMarkdown(analysis: FlowAnalysis): string {
  const findings = [...analysis.findings].sort(compare);
  const files = counted(analysis.filesAnalysed, 'plik', 'pliki', 'plików');
  const out = ['## Stonekeep: dokąd kod przekazuje dane osobowe', ''];
  if (findings.length === 0)
    out.push(`Sprawdzone: ${files}. Nie znaleziono przekazania pól z mapy danych.`);
  else {
    const questions = counted(findings.length, 'pytanie', 'pytania', 'pytań');
    out.push(`Sprawdzone: ${files}. Do przejrzenia: ${questions}.`, '');
    out.push('Pole → miejsce przekazania → kategoria odbiorcy → pytanie do przeglądu', '');
    for (const f of findings.slice(0, MAX_ROWS)) {
      out.push(`- ${chain(f, escapeCode)}`);
      for (const doubt of doubts(f, escapeCode)) out.push(`  - ${doubt}`);
    }
    if (findings.length > MAX_ROWS)
      out.push(
        '',
        `Pokazano ${MAX_ROWS} z ${findings.length} pozycji; pozostałe w raporcie SARIF.`,
      );
  }
  const { warnings = [] } = analysis;
  if (warnings.length > 0) {
    out.push('', 'Wynik jest niepełny, bo konfiguracja nie pasuje do kodu:', '');
    for (const w of warnings.slice(0, MAX_FILES)) out.push(`- ${configWarningText(w, escapeCode)}`);
    if (warnings.length > MAX_FILES) out.push(`- i jeszcze ${warnings.length - MAX_FILES}`);
  }
  if (analysis.incomplete.length > 0) {
    out.push('', 'Tych plików nie udało się przeczytać, więc przepływy w nich są nieznane:', '');
    for (const file of analysis.incomplete.slice(0, MAX_FILES)) out.push(`- ${escapeCode(file)}`);
    if (analysis.incomplete.length > MAX_FILES)
      out.push(`- i jeszcze ${analysis.incomplete.length - MAX_FILES}`);
  }
  out.push('', SCOPE_NOTE);
  return `${out.join('\n')}\n`;
}

/** Rule entry for `tool.driver.rules`. */
export const FLOW_SARIF_RULE = {
  id: FLOW_RULE_ID,
  name: 'PersonalDataFlow',
  shortDescription: { text: 'Pole z danymi osobowymi trafia do dziennika albo zapytania HTTP' },
  help: { text: SCOPE_NOTE },
  defaultConfiguration: { level: 'note' },
} as const;

export interface SarifLocation {
  physicalLocation: { artifactLocation: { uri: string }; region: { startLine: number } };
  message?: { text: string };
}

export interface FlowSarifResult {
  ruleId: typeof FLOW_RULE_ID;
  level: 'note';
  message: { text: string };
  locations: SarifLocation[];
  partialFingerprints: Record<string, string>;
  codeFlows: { threadFlows: { locations: { location: SarifLocation }[] }[] }[];
}

/** SARIF wants a URI: a space, `#` or `%` in a file name would point somewhere else. */
function fileUri(file: string): string {
  return file
    .replace(/\p{Cs}/gu, '\ufffd')
    .split('/')
    .map((part) => encodeURIComponent(part))
    .join('/');
}

export function sarifLocation(at: { file: string; line: number }, text?: string): SarifLocation {
  return {
    physicalLocation: {
      artifactLocation: { uri: fileUri(at.file) },
      region: { startLine: Math.max(1, at.line) },
    },
    ...(text === undefined ? {} : { message: { text } }),
  };
}

/** Results for the `results` array of a SARIF run, in a fixed order. */
export function flowSarifResults(analysis: FlowAnalysis): FlowSarifResult[] {
  const seen = new Map<string, number>();
  return [...analysis.findings].sort(compare).map((f) => {
    const { sink, source } = f;
    const key = [
      source.fieldId,
      sink.kind,
      sink.recipient,
      sink.recipientName ?? '',
      sink.location.file,
    ].join('|');
    // No line number, so moving code does not open a new alert. The same field can reach the same
    // kind of sink twice in a file: the order of appearance tells these apart.
    const nth = (seen.get(key) ?? 0) + 1;
    seen.set(key, nth);
    return {
      ruleId: FLOW_RULE_ID,
      level: 'note',
      message: { text: flowMessage(f) },
      locations: [sarifLocation(sink.location)],
      partialFingerprints: { 'stonekeepFlow/v1': nth === 1 ? key : `${key}|${nth}` },
      codeFlows: [
        {
          threadFlows: [
            {
              locations: [
                { location: sarifLocation(source.location, 'odczyt pola') },
                { location: sarifLocation(sink.location, 'miejsce przekazania') },
              ],
            },
          ],
        },
      ],
    };
  });
}

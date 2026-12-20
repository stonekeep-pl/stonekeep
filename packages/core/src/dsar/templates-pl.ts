/**
 * Polish letter templates for data subject requests (RODO art. 12-19).
 *
 * Pure and deterministic: no clock, no I/O, nothing is sent. Every fact in a letter comes
 * from a variable a person supplied; a missing variable becomes a visible
 * "[DO UZUPEŁNIENIA: …]" marker and is listed in `missing`. Deadlines exist only as the
 * approved variables `deadline` and `extendedDeadline`: the text never states or computes
 * a period. A letter that claims the request is finished is refused unless the person
 * confirms with `requestClosable: true`. The texts are drafts for a responsible person,
 * not legal advice.
 */
import { RODO_FACTS } from '../legal.js';

export type DsarTemplateId =
  | 'acknowledgement'
  | 'identity-request'
  | 'scope-clarification'
  | 'extension-notice'
  | 'access-answer'
  | 'erasure-answer'
  | 'refusal'
  | 'recipient-notice'
  | 'closing'
  | 'not-carried-out'
  | 'interim-answer';

/** One entry kept after a request for erasure; the legal basis is stated by a person. */
export interface RetainedItem {
  what: string;
  basis: string;
}

interface DsarVariablesShape {
  controllerName?: string;
  /** Contact for questions about the letter (e-mail or phone). */
  contact?: string;
  placeAndDate?: string;
  signature?: string;
  /** Date of the request as written by the person, e.g. "12 marca 2026". */
  requestDate?: string;
  /** Short subject of the request, e.g. "dostęp do danych". */
  requestSubject?: string;
  /** Optional reference the person chose to show to the requester. */
  reference?: string;
  /** Approved date of the answer. Never computed here. */
  deadline?: string;
  /** Approved new date after an extension. Never computed here. */
  extendedDeadline?: string;
  extensionReason?: string;
  /** Person confirms the extension notice goes out within the first month. */
  extensionSentWithinFirstMonth?: boolean;
  identityDoubts?: string;
  identityInfoRequested?: string[];
  /** Override: allow asking for an ID document (off by default). */
  allowIdDocumentRequest?: boolean;
  scopeQuestions?: string[];
  copyDescription?: string;
  purposes?: string;
  categories?: string;
  recipients?: string;
  retention?: string;
  source?: string;
  /** Decision about whether data goes to third countries; undefined = missing. */
  thirdCountryTransfersApply?: boolean;
  thirdCountryTransfers?: string;
  transferSafeguards?: string;
  /** Whether automated decisions or profiling are used; undefined = missing. */
  automatedDecisionsApply?: boolean;
  automatedLogic?: string;
  erased?: string[];
  retained?: RetainedItem[];
  /** Data that sits with a provider and needs the provider's action. */
  providerPending?: string[];
  refusalType?: 'full' | 'partial';
  fulfilledPart?: string;
  refusedPart?: string;
  refusalReason?: string;
  refusalLegalBasis?: string;
  recipientName?: string;
  recipientAction?: 'erasure' | 'rectification' | 'restriction';
  /** The one identifier the recipient needs to find the record. */
  recordIdentifier?: string;
  dataDescription?: string;
  completedSummary?: string;
  /** Why something was not carried out; names follow the case outcome in case.ts. */
  notCarriedOutReason?:
    'provider_refused' | 'no_effect' | 'delivery_returned' | 'request_withdrawn';
  /** What was not carried out, in plain words. */
  notCarriedOutWhat?: string;
  /** What happens next, in plain words. */
  nextSteps?: string;
  /** What has been done so far (interim answer). */
  doneSoFar?: string[];
  /** What is still in progress (interim answer). */
  inProgress?: string[];
  /** Date a person promised for the next message (interim answer). Date only. */
  promised?: string;
  /** The case requires the complaint and court remedies to be stated; undefined = missing. */
  statesRemedies?: boolean;
  /** A person confirms nothing is left to do for this request. */
  requestClosable?: boolean;
}

/** Every field optional; `undefined` counts as not supplied. */
export type DsarVariables = { [K in keyof DsarVariablesShape]?: DsarVariablesShape[K] | undefined };

export type DsarErrorCode =
  | 'unknown_template'
  | 'not_closable'
  | 'extension_unconfirmed'
  | 'id_document_request'
  | 'invalid_deadline';

export class DsarTemplateError extends Error {
  readonly code: DsarErrorCode;
  constructor(code: DsarErrorCode, message: string) {
    super(message);
    this.name = 'DsarTemplateError';
    this.code = code;
  }
}

export interface DsarTemplateInfo {
  id: DsarTemplateId;
  title: string;
  purpose: string;
  /** The letter says the request is finished; needs `requestClosable: true`. */
  claimsCompletion: boolean;
}

export interface RenderedDsarLetter {
  text: string;
  /** Names of variables that were not supplied, in order of first use. */
  missing: string[];
}

const LABELS: Record<string, string> = {
  controllerName: 'nazwa administratora',
  contact: 'kontakt w sprawie pisma',
  placeAndDate: 'miejscowość, data',
  signature: 'podpis, imię i nazwisko, stanowisko',
  requestDate: 'data wniosku',
  requestSubject: 'czego dotyczy wniosek',
  deadline: 'termin odpowiedzi zatwierdzony przez osobę odpowiedzialną',
  extendedDeadline: 'nowy termin zatwierdzony przez osobę odpowiedzialną',
  extensionReason: 'przyczyny przedłużenia: złożony charakter wniosku lub liczba wniosków',
  identityDoubts: 'na czym polegają uzasadnione wątpliwości co do tożsamości',
  identityInfoRequested: 'jakich informacji potrzeba, tylko niezbędne minimum',
  scopeQuestions: 'o co prosimy w sprawie zakresu wniosku',
  copyDescription: 'co przekazano jako kopię danych i w jakiej formie',
  purposes: 'cele przetwarzania',
  categories: 'kategorie danych',
  recipients: 'konkretni odbiorcy; same kategorie tylko wtedy, gdy odbiorców nie da się ustalić',
  retention: 'okres przechowywania lub kryteria jego ustalenia',
  source: 'źródło danych, jeśli nie od osoby',
  thirdCountryTransfersApply:
    'czy dane trafiają do państw trzecich lub organizacji międzynarodowych (tak/nie)',
  thirdCountryTransfers: 'do jakich państw trzecich lub organizacji międzynarodowych',
  transferSafeguards: 'jakie zabezpieczenia przy przekazaniu (art. 46 RODO)',
  automatedDecisionsApply: 'czy stosowane są zautomatyzowane decyzje lub profilowanie (tak/nie)',
  automatedLogic: 'zasady podejmowania decyzji, znaczenie i przewidywane skutki dla osoby',
  erased: 'co usunięto',
  retained: 'co pozostaje i na jakiej podstawie (pusta lista, jeśli nic)',
  providerPending: 'co wymaga działania dostawcy (pusta lista, jeśli nic)',
  refusalType: 'czy odmowa dotyczy całości, czy części wniosku',
  fulfilledPart: 'w jakim zakresie wniosek spełniono',
  refusedPart: 'w jakim zakresie wniosku nie można spełnić',
  refusalReason: 'uzasadnienie odmowy',
  refusalLegalBasis: 'podstawa prawna odmowy',
  recipientName: 'nazwa odbiorcy danych',
  recipientAction: 'sprostowanie, usunięcie czy ograniczenie przetwarzania',
  recordIdentifier: 'jeden identyfikator potrzebny odbiorcy do znalezienia danych',
  dataDescription: 'których danych dotyczy zmiana, bez zbędnych szczegółów',
  completedSummary: 'co zostało zrobione',
  notCarriedOutReason:
    'dlaczego nie wykonano: provider_refused, no_effect, delivery_returned lub request_withdrawn',
  notCarriedOutWhat: 'co nie zostało wykonane, prostymi słowami',
  nextSteps: 'co dalej, prostymi słowami',
  doneSoFar: 'co już zrobiono',
  inProgress: 'co jeszcze trwa',
  promised: 'data następnej wiadomości obiecana przez osobę odpowiedzialną',
  statesRemedies: 'czy pismo ma zawierać pouczenie o skardze do Prezesa UODO i o sądzie (tak/nie)',
};

const MAX_VALUE_LENGTH = 1000;

// Built from code points so the source holds no invisible characters.
const INVISIBLE = new RegExp('[\\u200b-\\u200f\\u202a-\\u202e\\u2066-\\u2069\\ufeff]', 'g');
// eslint-disable-next-line no-control-regex -- control characters are exactly what is removed
const CONTROL = new RegExp('[\\u0000-\\u001f\\u007f-\\u009f\\u2028\\u2029]+', 'g');
const MARKUP = /[`*#>|<[\]{}\\~]/g;

/** One line of plain text: no line breaks, markup characters, brackets or invisible controls. */
function clean(value: unknown): string {
  if (typeof value !== 'string') return '';
  return value
    .normalize('NFC')
    .replace(INVISIBLE, '')
    .replace(CONTROL, ' ')
    .replace(MARKUP, '')
    .replace(/_{2,}/g, '_')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, MAX_VALUE_LENGTH);
}

const MONTHS_GENITIVE = [
  'stycznia',
  'lutego',
  'marca',
  'kwietnia',
  'maja',
  'czerwca',
  'lipca',
  'sierpnia',
  'września',
  'października',
  'listopada',
  'grudnia',
];

function validDate(y: number, m: number, d: number): boolean {
  const t = new Date(Date.UTC(y, m - 1, d));
  return t.getUTCFullYear() === y && t.getUTCMonth() === m - 1 && t.getUTCDate() === d;
}

/** YYYY-MM-DD, DD.MM.YYYY or "D <month in genitive> YYYY [r.]", and a real calendar date. */
function isDateText(s: string): boolean {
  let m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (m) return validDate(Number(m[1]), Number(m[2]), Number(m[3]));
  m = /^(\d{1,2})\.(\d{1,2})\.(\d{4})(?: r\.)?$/.exec(s);
  if (m) return validDate(Number(m[3]), Number(m[2]), Number(m[1]));
  m = /^(\d{1,2}) ([a-ząćęłńóśźż]+) (\d{4})(?: r\.)?$/i.exec(s);
  if (m) {
    const month = MONTHS_GENITIVE.indexOf((m[2] as string).toLowerCase());
    return month >= 0 && validDate(Number(m[3]), month + 1, Number(m[1]));
  }
  return false;
}

/** ISO date as "10 kwietnia 2026"; any other accepted notation, and placeholders, unchanged. */
function polishDate(text: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
  return m ? `${Number(m[3])} ${MONTHS_GENITIVE[Number(m[2]) - 1]} ${m[1]}` : text;
}

const fill = (what: string): string => `[DO UZUPEŁNIENIA: ${what}]`;
const bullets = (items: readonly string[]): string => items.map((i) => `- ${i}`).join('\n');

class Ctx {
  readonly missing: string[] = [];
  constructor(readonly v: DsarVariables) {}

  private miss(name: string): string {
    if (!this.missing.includes(name)) this.missing.push(name);
    return fill(LABELS[name] ?? name);
  }

  /** Date only: ISO or Polish notation. A period such as "30 dni od otrzymania" is refused. */
  date(name: 'deadline' | 'extendedDeadline' | 'promised'): string {
    const s = clean(this.v[name]);
    if (s === '') return this.miss(name);
    if (!isDateText(s)) {
      throw new DsarTemplateError(
        'invalid_deadline',
        `${name} must be a calendar date (YYYY-MM-DD or e.g. "12 marca 2026"), not a period.`,
      );
    }
    return s;
  }

  str(name: keyof DsarVariables): string {
    const s = clean(this.v[name]);
    return s === '' ? this.miss(name) : s;
  }

  optional(name: keyof DsarVariables): string | undefined {
    const s = clean(this.v[name]);
    return s === '' ? undefined : s;
  }

  /** Non-empty list required: placeholder bullet when absent or empty. */
  list(
    name: 'identityInfoRequested' | 'scopeQuestions' | 'erased' | 'doneSoFar' | 'inProgress',
  ): string {
    const items = (this.v[name] ?? []).map(clean).filter((s) => s !== '');
    return items.length === 0 ? `- ${this.miss(name)}` : bullets(items);
  }

  /** List where an empty array is a real answer ("nothing"), but undefined is missing. */
  givenList(name: 'providerPending'): string[] | undefined {
    const raw = this.v[name];
    if (raw === undefined) {
      this.miss(name);
      return undefined;
    }
    return raw.map(clean).filter((s) => s !== '');
  }

  givenRetained(): RetainedItem[] | undefined {
    const raw = this.v.retained;
    if (raw === undefined) {
      this.miss('retained');
      return undefined;
    }
    return raw
      .map((r) => ({ what: clean(r.what), basis: clean(r.basis) }))
      .filter((r) => r.what !== '');
  }
}

const UODO = RODO_FACTS.uodoAddress;
/** The address without the name of the authority, which the sentence already has. */
const UODO_ADDRESS = UODO.slice(UODO.indexOf(',') + 1).trim();
const REMEDIES = `Przysługuje prawo wniesienia skargi do Prezesa Urzędu Ochrony Danych Osobowych (${UODO_ADDRESS}; art. 77 RODO) oraz prawo do skorzystania ze środków ochrony prawnej przed sądem (art. 79 RODO).`;

function frame(c: Ctx, body: string[], withSubject = true): string {
  const ref = c.optional('reference');
  const subject = withSubject
    ? [`Dotyczy: wniosku z dnia ${c.str('requestDate')}${ref ? `, sygnatura ${ref}` : ''}`, '']
    : [];
  const contact = c.optional('contact');
  return [
    c.str('placeAndDate'),
    '',
    ...subject,
    'Dzień dobry,',
    '',
    ...body,
    ...(contact ? ['', `W razie pytań prosimy o kontakt: ${contact}.`] : []),
    '',
    'Z poważaniem',
    c.str('signature'),
    c.str('controllerName'),
    '',
  ].join('\n');
}

interface TemplateDef extends DsarTemplateInfo {
  build(c: Ctx): string;
}

function acknowledgement(c: Ctx): string {
  return frame(c, [
    `potwierdzamy otrzymanie wniosku z dnia ${c.str('requestDate')} dotyczącego: ${c.str('requestSubject')}.`,
    '',
    `Odpowiemy najpóźniej do dnia ${c.date('deadline')}. Jeśli będziemy potrzebować dodatkowych informacji, napiszemy wcześniej.`,
    '',
    'To potwierdzenie nie rozstrzyga, czy wniosek zostanie spełniony w całości lub w części. O sposobie jego rozpatrzenia poinformujemy w odpowiedzi.',
  ]);
}

/** Lowercase words without diacritics, so matching is by word and not by substring. */
function words(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/ł/g, 'l')
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .split(/[^a-z0-9]+/)
    .filter((w) => w !== '');
}

const starts = (w: string | undefined, ...stems: string[]): boolean =>
  w !== undefined && stems.some((s) => w.startsWith(s));

// Words that turn a document word into a copy or an identifier of it.
const ACTION_STEMS = [
  'kopi',
  'ksero',
  'foto',
  'fotk',
  'zdjeci',
  'selfie',
  'odpis',
  'numer',
  'nr',
  'seri',
  'skan',
];
// "dowód zakupu", "numer zamówienia" and similar are ordinary business references.
const BENIGN_NEXT = [
  'zakup',
  'wplat',
  'platnosc',
  'przelew',
  'zamowien',
  'nadani',
  'dostaw',
  'sprzedaz',
  'transakcj',
  'rezerwac',
  'wz',
  'pz',
  'faktur',
  'paragon',
  'rachun',
  'handlow',
  'ksiegow',
  'magazyn',
];

/** True when an item asks for an ID document, a copy or number of one, or a national number. */
function asksForIdDocument(item: string): boolean {
  const w = words(item);
  return w.some((word, i) => {
    const next = w[i + 1];
    const prev = w[i - 1];
    if (starts(word, 'skan', 'paszport', 'legitymac', 'pesel')) return true;
    if (starts(word, 'praw') && next === 'jazdy') return true;
    if (starts(word, 'kar') && starts(next, 'pobyt')) return true;
    if (starts(word, 'dowod') && starts(next, 'osob', 'tozsam')) return true;
    if (starts(word, 'dokument') && (starts(next, 'tozsam') || starts(prev, 'tozsam'))) return true;
    if (
      starts(word, 'dowod') &&
      prev === 'z' &&
      starts(w[i - 2], 'dan') &&
      !starts(next, ...BENIGN_NEXT)
    ) {
      return true;
    }
    // A bare "ID" counts only at the end of the item ("zdjęcie ID"), not in "ID klienta".
    if (word === 'id') {
      return (
        next === undefined && w.slice(Math.max(0, i - 2), i).some((n) => starts(n, ...ACTION_STEMS))
      );
    }
    if (!starts(word, 'dowod', 'dokument') || starts(next, ...BENIGN_NEXT)) return false;
    return w.slice(Math.max(0, i - 3), i + 4).some((n) => starts(n, ...ACTION_STEMS));
  });
}

function identityRequest(c: Ctx): string {
  const asked = (c.v.identityInfoRequested ?? []).map(clean);
  if (!c.v.allowIdDocumentRequest && asked.some(asksForIdDocument)) {
    throw new DsarTemplateError(
      'id_document_request',
      'The identity request asks for an ID document or national number; ask for the minimum or set allowIdDocumentRequest after a person decides.',
    );
  }
  const noScan = c.v.allowIdDocumentRequest
    ? []
    : ['Nie prosimy o przesłanie skanu ani zdjęcia dowodu osobistego.'];
  return frame(
    c,
    [
      `w związku z wnioskiem z dnia ${c.str('requestDate')} mamy uzasadnione wątpliwości co do tożsamości osoby, która go złożyła. Powód: ${c.str('identityDoubts')}.`,
      '',
      'Na podstawie art. 12 ust. 6 RODO prosimy o podanie dodatkowych informacji, które pozwolą potwierdzić tożsamość:',
      c.list('identityInfoRequested'),
      '',
      [
        'Prosimy o podanie tylko tych informacji.',
        ...noScan,
        'Wykorzystamy je wyłącznie do potwierdzenia tożsamości.',
      ].join(' '),
      '',
      'Do czasu potwierdzenia tożsamości nie możemy zrealizować wniosku.',
    ],
    false,
  );
}

function scopeClarification(c: Ctx): string {
  return frame(
    c,
    [
      `aby prawidłowo rozpatrzyć wniosek z dnia ${c.str('requestDate')}, prosimy o doprecyzowanie jego zakresu:`,
      c.list('scopeQuestions'),
      '',
      'Odpowiedź ułatwi nam znalezienie właściwych danych i udzielenie odpowiedzi na to, o co chodzi we wniosku.',
    ],
    false,
  );
}

function extensionNotice(c: Ctx): string {
  if (c.v.extensionSentWithinFirstMonth !== true) {
    throw new DsarTemplateError(
      'extension_unconfirmed',
      'An extension notice must go out within the first month; a person must confirm it with extensionSentWithinFirstMonth: true.',
    );
  }
  return frame(
    c,
    [
      `na podstawie art. 12 ust. 3 RODO informujemy o przedłużeniu terminu odpowiedzi na wniosek z dnia ${c.str('requestDate')}.`,
      '',
      `Przyczyna przedłużenia: ${c.str('extensionReason')}.`,
      '',
      `Odpowiedź przekażemy najpóźniej do dnia ${c.date('extendedDeadline')}.`,
    ],
    false,
  );
}

function transfersLine(c: Ctx): string {
  const apply = c.v.thirdCountryTransfersApply;
  if (apply === undefined)
    return `przekazywanie do państw trzecich: ${c.str('thirdCountryTransfersApply')};`;
  if (!apply)
    return 'przekazywanie do państw trzecich lub organizacji międzynarodowych: nie przekazujemy;';
  return `przekazywanie do państw trzecich lub organizacji międzynarodowych: ${c.str('thirdCountryTransfers')}; zabezpieczenia (art. 46 RODO): ${c.str('transferSafeguards')};`;
}

function automatedLine(c: Ctx): string {
  const apply = c.v.automatedDecisionsApply;
  if (apply === undefined)
    return `zautomatyzowane podejmowanie decyzji, w tym profilowanie: ${c.str('automatedDecisionsApply')}.`;
  if (!apply) return 'zautomatyzowane podejmowanie decyzji, w tym profilowanie: nie stosujemy.';
  return `zautomatyzowane podejmowanie decyzji, w tym profilowanie: stosujemy; zasady, znaczenie i przewidywane skutki: ${c.str('automatedLogic')}.`;
}

function accessAnswer(c: Ctx): string {
  return frame(
    c,
    [
      `w odpowiedzi na wniosek z dnia ${c.str('requestDate')} przekazujemy informacje o przetwarzaniu danych oraz kopię danych: ${c.str('copyDescription')}.`,
      '',
      'Informacje o przetwarzaniu:',
      bullets([
        `cele przetwarzania: ${c.str('purposes')};`,
        `kategorie danych: ${c.str('categories')};`,
        `odbiorcy danych: ${c.str('recipients')};`,
        `okres przechowywania lub kryteria jego ustalenia: ${c.str('retention')};`,
        `źródło danych, jeśli nie pochodzą od osoby, której dotyczą: ${c.str('source')};`,
        transfersLine(c),
        automatedLine(c),
      ]),
      '',
      'Przysługuje prawo do sprostowania danych, ich usunięcia lub ograniczenia przetwarzania oraz prawo sprzeciwu, jeśli mają zastosowanie.',
      '',
      REMEDIES,
    ],
    false,
  );
}

function erasureAnswer(c: Ctx): string {
  const retained = c.givenRetained();
  const pending = c.givenList('providerPending');
  const nothingLeft = retained?.length === 0 && pending?.length === 0;
  if (nothingLeft && c.v.requestClosable !== true) {
    throw new DsarTemplateError(
      'not_closable',
      'The answer would state that nothing remains; a person must confirm with requestClosable: true.',
    );
  }
  const retainedBlock =
    retained === undefined
      ? `- ${fill(LABELS.retained as string)}`
      : retained.length === 0
        ? pending === undefined || pending.length > 0
          ? 'Poza danymi wymienionymi niżej jako oczekujące na dostawcę nie zachowujemy innych danych objętych wnioskiem.'
          : 'Nie zachowaliśmy danych objętych wnioskiem.'
        : bullets(
            retained.map(
              (r) =>
                `${r.what}. Podstawa: ${r.basis === '' ? fill('podstawa prawna zachowania danych') : r.basis}`,
            ),
          );
  if (retained?.some((r) => r.basis === '') && !c.missing.includes('retained')) {
    c.missing.push('retained');
  }
  const pendingBlock =
    pending === undefined
      ? `- ${fill(LABELS.providerPending as string)}`
      : pending.length === 0
        ? 'Żadne dane nie czekają na działanie dostawcy.'
        : [
            'Poniższe dane znajdują się u dostawców. Ich usunięcie wymaga działania po stronie dostawcy i nie jest jeszcze potwierdzone:',
            bullets(pending),
          ].join('\n');
  // Data that stays is a partial refusal (Art. 12(4)). A draft that does not say yet keeps the
  // information too; it goes away only when somebody states that nothing stays.
  const complaint = retained?.length === 0 ? [] : ['', REMEDIES];
  return frame(
    c,
    [
      `informujemy o sposobie rozpatrzenia wniosku z dnia ${c.str('requestDate')} o usunięcie danych.`,
      '',
      'Co usunęliśmy:',
      c.list('erased'),
      '',
      'Co pozostaje i na jakiej podstawie:',
      retainedBlock,
      '',
      'Co wymaga działania dostawcy:',
      pendingBlock,
      ...complaint,
    ],
    false,
  );
}

function refusal(c: Ctx): string {
  const type = c.v.refusalType;
  const head = `po rozpatrzeniu wniosku z dnia ${c.str('requestDate')} informujemy, że`;
  const lead =
    type === 'full'
      ? `${head} odmawiamy jego spełnienia. Wniosek nie został spełniony w żadnym zakresie.`
      : type === 'partial'
        ? `${head} spełniliśmy go tylko częściowo, a w pozostałym zakresie odmawiamy jego spełnienia.`
        : `${head} odmawiamy jego spełnienia: ${c.str('refusalType')}.`;
  const parts =
    type === 'partial'
      ? [
          `Wniosek spełniliśmy w zakresie: ${c.str('fulfilledPart')}.`,
          `Odmawiamy spełnienia go w zakresie: ${c.str('refusedPart')}.`,
          '',
        ]
      : [];
  return frame(
    c,
    [
      lead,
      '',
      ...parts,
      `Powód: ${c.str('refusalReason')}.`,
      `Podstawa prawna: ${c.str('refusalLegalBasis')}.`,
      '',
      REMEDIES,
    ],
    false,
  );
}

const ACTION_TEXT: Record<NonNullable<DsarVariables['recipientAction']>, string> = {
  erasure: 'usunięto dane',
  rectification: 'sprostowano dane',
  restriction: 'ograniczono przetwarzanie danych',
};

function recipientNotice(c: Ctx): string {
  const action = c.v.recipientAction;
  const what = action === undefined ? c.str('recipientAction') : ACTION_TEXT[action];
  return [
    c.str('placeAndDate'),
    '',
    `Do: ${c.str('recipientName')}`,
    '',
    'Dzień dobry,',
    '',
    `na podstawie art. 19 RODO informujemy, że na wniosek osoby, której dane dotyczą, u nas ${what}. Prosimy o wykonanie tej samej zmiany w danych, które Państwo przetwarzają.`,
    '',
    `Dane, których dotyczy zmiana: ${c.str('dataDescription')}.`,
    `Identyfikator potrzebny do znalezienia danych: ${c.str('recordIdentifier')}.`,
    '',
    'Przekazujemy tylko tyle informacji, ile jest niezbędne do wykonania zmiany. Prosimy o potwierdzenie jej wykonania.',
    '',
    'Z poważaniem',
    c.str('signature'),
    c.str('controllerName'),
    '',
  ].join('\n');
}

const NOT_CARRIED_OUT_TEXT: Record<NonNullable<DsarVariables['notCarriedOutReason']>, string> = {
  provider_refused: 'Dostawca, u którego znajdują się te dane, odmówił ich usunięcia lub zmiany.',
  no_effect: 'Wykonana czynność nie przyniosła skutku: dane nadal są dostępne.',
  delivery_returned: 'Nie udało się nam doręczyć wcześniejszego pisma: wróciło do nas bez odbioru.',
  request_withdrawn: 'Wniosek został wycofany, dlatego nie podejmujemy dalszych czynności.',
};

function notCarriedOut(c: Ctx): string {
  const reason = c.v.notCarriedOutReason;
  const why = reason === undefined ? c.str('notCarriedOutReason') : NOT_CARRIED_OUT_TEXT[reason];
  return frame(
    c,
    [
      `informujemy, że nie wszystko, o co Pani/Pan wnioskował(a) w piśmie z dnia ${c.str('requestDate')}, zostało wykonane.`,
      '',
      `Co nie zostało wykonane: ${c.str('notCarriedOutWhat')}.`,
      `Dlaczego: ${why}`,
      '',
      `Co dalej: ${c.str('nextSteps')}.`,
      ...(reason === 'request_withdrawn'
        ? ['', 'Jeśli wniosek ma jednak zostać rozpatrzony, prosimy o kontakt.']
        : [
            '',
            'Zgodnie z art. 12 ust. 4 RODO informujemy o możliwościach dalszego działania.',
            REMEDIES,
          ]),
    ],
    false,
  );
}

function interimAnswer(c: Ctx): string {
  const remedies =
    c.v.statesRemedies === true
      ? ['', REMEDIES]
      : c.v.statesRemedies === false
        ? []
        : ['', `- ${c.str('statesRemedies')}`];
  return frame(
    c,
    [
      `przekazujemy informację o stanie sprawy wniosku z dnia ${c.str('requestDate')}. To nie jest ostateczna odpowiedź.`,
      '',
      'Co już zrobiono:',
      c.list('doneSoFar'),
      '',
      'Co jeszcze trwa:',
      c.list('inProgress'),
      '',
      'Na tym etapie nie potwierdzamy, że sprawa została zakończona ani że wszystkie dane objęte wnioskiem zostały usunięte lub zmienione.',
      `Napiszemy ponownie najpóźniej do dnia ${polishDate(c.date('promised'))}. Ta informacja nie zastępuje odpowiedzi na wniosek i nie przesądza o zachowaniu terminu na jej udzielenie.`,
      ...remedies,
    ],
    false,
  );
}

function closing(c: Ctx): string {
  return frame(
    c,
    [
      `informujemy, że wniosek z dnia ${c.str('requestDate')} został zrealizowany, a sprawę uznajemy za zamkniętą.`,
      '',
      `Zakres wykonanych czynności: ${c.str('completedSummary')}.`,
      '',
      'Jeśli ma Pani/Pan uwagi do sposobu załatwienia sprawy, prosimy o kontakt.',
      '',
      REMEDIES,
    ],
    false,
  );
}

const TEMPLATES: readonly TemplateDef[] = [
  {
    id: 'acknowledgement',
    title: 'Potwierdzenie otrzymania wniosku',
    purpose: 'Potwierdza wpływ wniosku i podaje zatwierdzony termin odpowiedzi.',
    claimsCompletion: false,
    build: acknowledgement,
  },
  {
    id: 'identity-request',
    title: 'Prośba o informacje potwierdzające tożsamość',
    purpose:
      'Tylko przy uzasadnionych wątpliwościach (art. 12 ust. 6 RODO); prosi o minimum, domyślnie bez skanu dowodu.',
    claimsCompletion: false,
    build: identityRequest,
  },
  {
    id: 'scope-clarification',
    title: 'Prośba o doprecyzowanie zakresu wniosku',
    purpose: 'Pytania pomagające ustalić, jakich danych dotyczy wniosek.',
    claimsCompletion: false,
    build: scopeClarification,
  },
  {
    id: 'extension-notice',
    title: 'Zawiadomienie o przedłużeniu terminu',
    purpose: 'Wysyłane w pierwszym miesiącu; wymaga przyczyn i nowego, zatwierdzonego terminu.',
    claimsCompletion: false,
    build: extensionNotice,
  },
  {
    id: 'access-answer',
    title: 'Odpowiedź na wniosek o dostęp',
    purpose: 'Informacje z art. 15 RODO i opis przekazanej kopii danych.',
    claimsCompletion: false,
    build: accessAnswer,
  },
  {
    id: 'erasure-answer',
    title: 'Odpowiedź na wniosek o usunięcie',
    purpose:
      'Rozdziela: co usunięto, co pozostaje i dlaczego, co wymaga działania dostawcy. Gdy nic nie zostaje, wymaga potwierdzenia zamknięcia.',
    claimsCompletion: false,
    build: erasureAnswer,
  },
  {
    id: 'refusal',
    title: 'Odmowa pełna lub częściowa',
    purpose: 'Uzasadnienie, podstawa oraz pouczenie o skardze do Prezesa UODO i o sądzie.',
    claimsCompletion: false,
    build: refusal,
  },
  {
    id: 'recipient-notice',
    title: 'Informacja dla odbiorcy danych (art. 19 RODO)',
    purpose: 'Przekazuje odbiorcy tylko tyle danych, ile potrzeba do wykonania zmiany.',
    claimsCompletion: false,
    build: recipientNotice,
  },
  {
    id: 'closing',
    title: 'Potwierdzenie zamknięcia sprawy',
    purpose: 'Stwierdza, że wniosek zrealizowano; wymaga potwierdzenia przez osobę.',
    claimsCompletion: true,
    build: closing,
  },
  {
    id: 'not-carried-out',
    title: 'Informacja o czynności, której nie wykonano',
    purpose:
      'Co nie zostało wykonane i dlaczego, co dalej, pouczenie o skardze do Prezesa UODO i o sądzie (art. 12 ust. 4 RODO).',
    claimsCompletion: false,
    build: notCarriedOut,
  },
  {
    id: 'interim-answer',
    title: 'Odpowiedź tymczasowa',
    purpose: 'Stan sprawy bez twierdzenia, że usunięcie jest zakończone.',
    claimsCompletion: false,
    build: interimAnswer,
  },
];

export const DSAR_TEMPLATES: readonly DsarTemplateInfo[] = TEMPLATES.map(
  ({ id, title, purpose, claimsCompletion }) => ({ id, title, purpose, claimsCompletion }),
);

/** Render a letter. Throws DsarTemplateError for letters a person has not cleared. */
export function renderDsarTemplate(
  id: DsarTemplateId,
  variables: DsarVariables = {},
): RenderedDsarLetter {
  const def = TEMPLATES.find((t) => t.id === id);
  if (def === undefined) {
    throw new DsarTemplateError('unknown_template', `Unknown DSAR template: ${id}`);
  }
  if (def.claimsCompletion && variables.requestClosable !== true) {
    throw new DsarTemplateError(
      'not_closable',
      `Template ${id} states the request is finished; pass requestClosable: true after a person confirms it.`,
    );
  }
  const ctx = new Ctx(variables);
  const text = def.build(ctx);
  return { text, missing: ctx.missing };
}

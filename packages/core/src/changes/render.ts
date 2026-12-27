/**
 * One review in the words and formats of the places where a change is read: a comment in a pull
 * request, a terminal, GitHub annotations, GitLab Code Quality, SARIF. They differ in form only: the
 * items, their decisions and the result are those of the `ChangeReview`.
 */
import { createHash } from 'node:crypto';
import { posix } from 'node:path';
import { isInnerAddress, isOwnHost } from '../flows/paths/address.js';
import { isServerEnvFile } from './env-files.js';
import { settingsKind } from './beside/settings.js';
import { dataCategoryLabel } from '../ropa-render.js';
import { escapeCode } from '../review-render.js';
import { printable } from '../review-types.js';
import type { SarifLog } from '../sarif.js';
import { VERSION } from '../version.js';
import { unreadCount, unreadReason } from './unread.js';
import { CHANGE_POLICY_FILENAME, DECISION_PL } from './policy-file.js';
import {
  CHANGE_KINDS,
  GRAVE_CATEGORIES,
  type ChangeItem,
  type ChangeKind,
  type ChangeReview,
  type Decision,
  type Verdict,
} from './types.js';

const MAX_ROWS = 25;
const MAX_LISTED = 10;
/** A report in text is read by a person in a terminal or in the log of a build. */
export const MAX_TEXT_ITEMS = 200;
/** The same words in the result of a change and in the report for a client. */
export const RECORD_COLUMNS = 'Nowe kwoty, daty i podobne kolumny w tabelach o ludziach';

const KIND: Readonly<Record<ChangeKind, { title: string; ask: string }>> = {
  'unmapped-field': {
    title: 'Pole z danymi osobowymi, którego nie ma w mapie danych',
    ask: 'Uruchom `stonekeep scan` i dodaj do tej zmiany każdy plik, który zapisze: mapę, a razem z nią stonekeep-files.json, jeśli projekt go ma.',
  },
  'new-field': {
    title: 'Nowe pole z danymi osobowymi',
    ask: 'Po co jest to pole i kto za nie odpowiada?',
  },
  'new-field-decided': {
    title: 'Nowe pole z zapisaną decyzją',
    ask: 'Czy zapisany cel i właściciel się zgadzają?',
  },
  'new-recipient': {
    title: 'Nowy odbiorca danych',
    ask: 'Czy ma dostawać to pole i na jakiej umowie?',
  },
  'new-ai-transfer': {
    title: 'Dane mogą trafić do usługi AI',
    ask: 'Czy to pole jest tam potrzebne? Jeśli nie, usuń je z zapytania.',
  },
  'new-path': {
    title: 'Nowe miejsce, do którego kod przekazuje dane',
    ask: 'Kto to odczyta i czy to pole musi tam być?',
  },
  'new-place': {
    title: 'Ten sam odbiorca, nowe miejsce w kodzie',
    ask: 'Czy to przekazanie jest potrzebne także tutaj?',
  },
  'unknown-recipient': {
    title: 'Nieznany odbiorca: połączenie, którego nie opisują ustawienia',
    ask: 'Dokąd idzie to połączenie i czy są w nim dane osobowe?',
  },
  'unread-file': {
    title: 'Zmieniony plik nie został sprawdzony',
    ask: 'Kto sprawdzi ten plik ręcznie?',
  },
  'masking-removed': {
    title: 'Zniknęło maskowanie',
    ask: 'Czy odbiorca ma teraz widzieć pełną wartość?',
  },
  'retention-changed': {
    title: 'Zmienił się okres przechowywania',
    ask: 'Kto zatwierdził nowy okres i czy zgadza się z informacją dla osób?',
  },
  'decision-changed': {
    title: 'Zmieniono wcześniejszą decyzję o polu',
    ask: 'Kto zmienił decyzję i dlaczego?',
  },
  'meaning-changed': {
    title: 'Pole zmieniło znaczenie',
    ask: 'Czy zapisana decyzja nadal pasuje?',
  },
  renamed: {
    title: 'Prawdopodobna zmiana nazwy pola',
    ask: 'Czy to te same dane? Jeśli tak, przenieś decyzje: `stonekeep migracja --rename <stara nazwa>=<nowa nazwa>`.',
  },
  'control-changed': {
    title: 'Zmieniono zasady kontroli',
    ask: 'Kto zatwierdził tę zmianę?',
  },
  'exception-ended': {
    title: 'Skończył się wyjątek, więc zasada znów działa',
    ask: 'Usuń przyczynę albo przedłuż wyjątek osobną zmianą.',
  },
  'open-question': {
    title: 'Zaległa sprawa w stonekeep.policy.yaml',
    ask: 'Czy ten zapis jest nadal aktualny?',
  },
  moved: { title: 'Przeniesiono bez zmiany odbiorcy', ask: '' },
  'field-removed': {
    title: 'Pole zniknęło ze schematu',
    ask: 'Co z danymi, które już w nim zapisano?',
  },
  'recipient-removed': {
    title: 'Odbiorca nie dostaje już pola',
    ask: 'Co z danymi, które już ma?',
  },
  'path-removed': { title: 'Kod nie przekazuje już pola w tym miejscu', ask: '' },
};
/** The title of a kind as a whole. One item can have words of its own, see `wordsOf`. */
export const changeTitle = (kind: ChangeKind): string =>
  kind === 'unknown-recipient'
    ? 'Połączenie, którego odbiorcy albo treści nie opisano'
    : KIND[kind].title;

/** The package is the service itself, `openai`: who gets it is known, and what is in it is not. */
export const isKnownService = (i: Pick<ChangeItem, 'kind' | 'via' | 'recipient'>): boolean =>
  i.kind === 'unknown-recipient' && i.recipient !== undefined && i.recipient === i.via;

const SERVICE_LABELS: readonly (readonly [RegExp, string])[] = [
  [/^openai$/, 'OpenAI'],
  [/^@anthropic-ai\//, 'Anthropic'],
  [/^@google\//, 'Google AI'],
  [/^@mistralai\//, 'Mistral'],
  [/^cohere-ai$/, 'Cohere'],
  [/^groq-sdk$/, 'Groq'],
  [/^ollama$/, 'Ollama'],
  [/^replicate$/, 'Replicate'],
  [/^@huggingface\//, 'Hugging Face'],
  [/^@aws-sdk\//, 'Amazon AWS'],
  [/^@azure\//, 'Microsoft Azure'],
  [/^@google-cloud\//, 'Google Cloud'],
  [/^nodemailer$/, 'poczta e-mail'],
  [/^@sendgrid\//, 'SendGrid'],
  [/^mailgun\.js$/, 'Mailgun'],
  [/^postmark$/, 'Postmark'],
  [/^resend$/, 'Resend'],
  [/^twilio$/, 'Twilio'],
  [/^@slack\//, 'Slack'],
  [/^stripe$/, 'Stripe'],
  [/^@sentry\//, 'Sentry'],
  [/^posthog-/, 'PostHog'],
  [/^mixpanel/, 'Mixpanel'],
  [/^@amplitude\//, 'Amplitude'],
  [/^firebase/, 'Firebase'],
  [/^@supabase\//, 'Supabase'],
  [/^algoliasearch$/, 'Algolia'],
  [/^@hubspot\//, 'HubSpot'],
];
/** The name of the service behind a package, as its customers know it. */
export const serviceLabel = (name: string): string =>
  SERVICE_LABELS.find(([pattern]) => pattern.test(name))?.[1] ?? name;

/** An address inside of the own network: whose system that is, the code does not say, but it is no other company. */
export const isInnerRecipient = (i: Pick<ChangeItem, 'recipient' | 'isHost'>): boolean =>
  i.recipient !== undefined && (i.isHost ? isOwnHost(i.recipient) : isInnerAddress(i.recipient));

function wordsOf(i: ChangeItem): { title: string; ask: string } {
  if (isKnownService(i))
    return {
      title: `Nowe lub zmienione zapytanie do znanej usługi${i.isPlain ? '' : ', nie wiadomo, co zawiera'}`,
      ask: 'Co jest w tym zapytaniu i czy są w nim dane osobowe?',
    };
  // nobody signs a contract with a system of one's own
  if (i.kind === 'new-recipient' && i.sink === 'own')
    return { ...KIND[i.kind], ask: 'Do czego ten własny system potrzebuje tego pola?' };
  if (i.kind === 'new-recipient' && isInnerRecipient(i))
    return { ...KIND[i.kind], ask: 'Do czego ten system potrzebuje tego pola?' };
  if (i.kind === 'masking-removed' && i.elsewhere)
    return {
      title: 'Nowe miejsce bez maskowania, które to pole ma gdzie indziej',
      ask: 'Czy w tym miejscu ma być widać pełną wartość?',
    };
  return KIND[i.kind];
}

const CONTROL: readonly [RegExp, (m: RegExpExecArray, i: ChangeItem) => string][] = [
  [/^decision:(.+)$/, (m) => `decyzja dla „${changeTitle(m[1] as ChangeKind).toLowerCase()}”`],
  [/^prohibition:(.+)$/, (m) => `zakaz ${m[1] ?? ''}`],
  [/^exception:(.+)$/, (m) => `wyjątek ${m[1] ?? ''}`],
  [/^ai-recipient:(.+)$/, (m) => `odbiorca AI ${m[1] ?? ''}`],
  [
    /^config:flows\.targets\.(.+)$/,
    (m) => `własna usługa ${m[1] ?? ''} w stonekeep.config.json (flows.targets)`,
  ],
  [/^config:(.+)$/, (m) => `ustawienie ${m[1] ?? ''} w stonekeep.config.json`],
  [/^rules:file$/, () => `plik ${CHANGE_POLICY_FILENAME}`],
  [/^rules:(?:organization|project)$/, () => 'zasady innego klienta lub projektu'],
];
const WORD: Readonly<Record<string, string>> = {
  set: 'jest',
  edited: 'zmieniony',
  show: DECISION_PL.show,
  review: DECISION_PL.review,
  block: DECISION_PL.block,
  none: 'pełna wartość',
  unclear: 'prawdopodobnie zamaskowana',
  masked: 'zamaskowana',
  hashed: 'skrót',
  removed: 'usunięta',
  'hidden:settings': 'ukryte zmianą ustawień',
  'hidden:marker': 'ukryte znacznikiem stonekeep-ignore',
};
const POLICY_KINDS: ReadonlySet<ChangeKind> = new Set(['control-changed', 'masking-removed']);

type Quote = (text: string) => string;
const plain: Quote = (text) => `„${printable(text).replace(/\s+/g, ' ').trim().slice(0, 120)}”`;

/** A host is asked about under the name that the developer knows it by, too. */
const inCode = (i: ChangeItem, quote: Quote): string =>
  i.inCode === undefined ? '' : ` (w kodzie: ${quote(i.inCode)})`;

/** The field and where it goes, in words. */
export function changeSubject(i: ChangeItem, quote: Quote = plain): string {
  if (i.kind === 'control-changed')
    for (const [pattern, say] of CONTROL) {
      const m = pattern.exec(i.fieldId);
      if (m) return quote(say(m, i));
    }
  if (i.kind === 'unread-file') return quote(i.fieldId.replace(/^file:/, ''));
  if (isKnownService(i)) return quote(i.recipient ?? '');
  if (i.kind === 'unknown-recipient')
    return `${quote(i.via ?? '')} → ${i.recipient === undefined ? 'adres nieustalony' : quote(i.recipient) + inCode(i, quote)}`;
  if (i.origin === 'retention')
    return `reguła ${quote(i.after ?? i.before ?? '')}, np. ${quote(i.fieldId)}`;
  const category =
    (i.category === undefined || i.unassessed ? '' : ` (${dataCategoryLabel('pl', i.category)})`) +
    (i.likely ? ', prawdopodobnie to pole' : '') +
    (i.unassessed ? ', tego pola nikt nie ocenił' : '');
  const to =
    i.sink === undefined
      ? ''
      : ` → ${
          i.recipient !== undefined
            ? `${i.ai ? 'AI: ' : ''}${quote(i.recipient)}${inCode(i, quote)}`
            : i.sink === 'log'
              ? 'dziennik aplikacji'
              : 'odbiorca nieustalony'
        }`;
  return `${quote(i.fieldId)}${category}${to}`;
}

/** A type of a column as the schema writes it: in plain text without quotes, as people say it. */
const typeName = (type: string | undefined, quote: Quote): string =>
  quote === plain ? printable(type ?? '').slice(0, 60) : quote(type ?? '');

/** What it was and what it is, when that is not in the subject already. */
function beforeAfter(i: ChangeItem, quote: Quote): string {
  if (i.origin === 'retention')
    return i.before === undefined ? 'nowa reguła' : i.after === undefined ? 'reguła usunięta' : '';
  const word = (v: string): string =>
    POLICY_KINDS.has(i.kind) && Object.hasOwn(WORD, v)
      ? (WORD[v] ?? v)
      : i.kind === 'meaning-changed'
        ? dataCategoryLabel('pl', v)
        : quote(v);
  if (i.answer !== undefined && i.kind === 'meaning-changed')
    return `typ pola zmienił się od odpowiedzi: ${typeName(i.before, quote)} → ${typeName(i.after, quote)}; wcześniejsza odpowiedź: ${quote(i.answer)}`;
  if (i.kind === 'exception-ended') return i.before ? `wyjątek był do ${i.before}` : '';
  if (i.kind === 'control-changed' && i.before === undefined && i.after === undefined)
    return 'zmieniono treść';
  if (i.kind === 'control-changed')
    return `było: ${i.before ? word(i.before) : 'brak'}, jest: ${i.after ? word(i.after) : 'brak'}`;
  if (i.before === undefined) return '';
  if (i.elsewhere && i.after !== undefined)
    return `w dotychczasowych miejscach nadal ${word(i.before)}, tutaj ${word(i.after)}`;
  if (i.after === undefined)
    return i.kind === 'recipient-removed' || i.kind === 'path-removed'
      ? ''
      : `było: ${word(i.before)}`;
  return `${word(i.before)} → ${word(i.after)}`;
}

const because = (v: Verdict, quote: Quote): string =>
  (CHANGE_KINDS as readonly string[]).includes(v.because)
    ? ''
    : v.because.startsWith('stonekeep.policy.yaml:')
      ? `reguła ${quote(v.because.slice(v.because.indexOf(':') + 1))} w stonekeep.policy.yaml`
      : `zakaz ${quote(v.because)}`;

function why(i: ChangeItem, quote: Quote): string {
  const v = i.accepted.because === i.because ? i.accepted : i.proposed;
  const out = [
    ...(i.recognised === undefined
      ? []
      : [`rozpoznano, bo ${quote === plain ? i.recognised : md(i.recognised)}`]),
    ...(i.unread === undefined
      ? []
      : [quote === plain ? unreadReason(i.unread) : md(unreadReason(i.unread))]),
    ...(i.isPlain ? ['w kodzie nie widać, żeby szły tam dane osób'] : []),
    because(v, quote),
    // the reason may be the general rule, and a ban of the client is in doubt all the same
    ...(v.mayBreak ?? [])
      .filter((id) => id !== v.because)
      .map((id) => `nie wiadomo, czy łamie zakaz ${quote(id)}`),
  ];
  if (v.grave === true && i.decision === 'block')
    out.push(
      `dane tej kategorii nie idą do nowego odbiorcy bez zapisanej decyzji; przy tym polu w stonekeep.policy.yaml wpisz cel (purpose), osobę odpowiedzialną (owner) i dokładnie takiego odbiorcę w recipients${i.recipient === undefined ? '' : `: ${quote(i.recipient)}`}; sam odbiorca nie wystarczy. Możesz też zapisać wyjątek w ${CHANGE_POLICY_FILENAME}: rule: ${i.kind}, to pole, ten odbiorca, osoba, powód i termin; wyjątek działa dopiero wtedy, gdy jest w wersji, z którą porównujesz`,
    );
  if (i.answer !== undefined && i.kind !== 'meaning-changed')
    out.push(
      `decyzja w stonekeep.policy.yaml${i.isNewAnswer === true ? ', zapisana w tej samej zmianie' : i.isNewAnswer ? ' była wcześniej, a tego odbiorcę dopisano do niej dopiero w tej zmianie' : ''}: ${quote(i.answer)}`,
    );
  // the same data to an address in the code would stop: who approves this has to know why it did not
  if (
    i.sink === 'unknown' &&
    i.decision === 'review' &&
    v.because === i.kind &&
    GRAVE_CATEGORIES.has(i.category ?? '')
  )
    out.push('z kodu nie widać, jaki to adres, więc program tylko pyta, a nie zatrzymuje');
  const e = i.accepted.exception ?? i.proposed.exception;
  if (e?.state === 'valid' && i.decision === 'show')
    out.push(`wyjątek do ${e.expiresOn}, odpowiada: ${quote(e.owner)}`);
  if (e?.state === 'ended' && i.kind !== 'exception-ended')
    out.push(`wyjątek skończył się ${e.expiresOn}`);
  if (i.accepted.decision !== i.proposed.decision)
    out.push(
      `zasady z gałęzi bazowej: ${DECISION_PL[i.accepted.decision]}, zasady z tej zmiany: ${DECISION_PL[i.proposed.decision]}; liczy się surowsza`,
    );
  if (i.certain === false)
    out.push(
      i.uncalled === true
        ? 'nic w projekcie nie wywołuje tej funkcji, więc program tylko pyta, a nie zatrzymuje'
        : isServerEnvFile(i.location?.file ?? '')
          ? 'adres jest w pliku z ustawieniami serwera, a z kodu nie widać, czy serwer czyta ten plik'
          : settingsKind(i.location?.file ?? '') !== undefined && i.location?.step === undefined
            ? 'adres jest w pliku z ustawieniami, a z kodu nie widać, czy serwer bierze go stamtąd'
            : i.location?.step !== undefined
              ? 'w scenariuszu nie widać na pewno, skąd pochodzi to pole: rozpoznano je po nazwie albo zmienia się po drodze'
              : 'części drogi w kodzie nie dało się odczytać',
    );
  return out.filter((x) => x !== '').join('; ');
}

/** One change as plain text: terminal, annotation, SARIF, Code Quality. */
export function changeMessage(i: ChangeItem): string {
  const { title, ask } = wordsOf(i);
  const details = [beforeAfter(i, plain), why(i, plain)].filter((x) => x !== '').join('; ');
  return (
    `${title}: ${changeSubject(i)}${details ? ` (${details})` : ''}. ` +
    `Decyzja: ${DECISION_PL[i.decision]}.${ask && i.decision !== 'show' ? ` ${ask.replaceAll('`', '')}` : ''}`
  );
}

const place = (i: ChangeItem): string =>
  i.location
    ? `${i.location.file}:${Math.max(1, i.location.line)}${i.location.step === undefined ? '' : ` (krok „${i.location.step.replace(/\s+/g, ' ').slice(0, 60)}”)`}`
    : '';

const of = (r: ChangeReview, d: Decision): ChangeItem[] => r.items.filter((i) => i.decision === d);

/**
 * What happened when the base is the checked commit: said so that a first user knows it is no failure, and
 * what the comparison still shows (the working copy is read, so work without a commit is seen).
 */
export const SELF_PL =
  'Porównano wersję z nią samą: wersja podana w --base to ta, na której teraz pracujesz. Widać więc tylko zmiany, których jeszcze nie zapisano w repozytorium (bez git commit), a zapisanych nie.';
/** The next step, when nothing at all was seen. */
export const SELF_NEXT_PL =
  'Żeby zobaczyć wcześniejsze zmiany, podaj starszą wersję, np. --base HEAD~1 albo poprzedni tag (listę pokaże git tag).';

/** The first sentence of every form. Never says that all is well when something was not read. */
export function changeResult(r: ChangeReview): string {
  const result = resultOf(r);
  if (r.comparedWith.self !== true) return result;
  // A version compared with itself proves nothing, so "nothing to decide" would be a false calm.
  const calm = r.items.length + r.gaps.length === 0;
  return `${SELF_PL} ${calm ? SELF_NEXT_PL : result}`;
}

const openPlaces = (r: ChangeReview): number =>
  r.openValues.reduce((n, x) => n + x.lines.length, 0);

/** Gaps that are a ban in doubt and not something unread: they start with this and stand first. */
const isDoubt = (gap: string): boolean => gap.startsWith('Ta zmiana może łamać zakaz klienta');
const doubts = (r: ChangeReview): number => r.gaps.filter(isDoubt).length;

function resultOf(r: ChangeReview): string {
  const places = openPlaces(r);
  const block = of(r, 'block').length;
  const review = of(r, 'review').length;
  const parts = [
    ...(block > 0 ? [`zablokowane: ${block}`] : []),
    ...(review > 0 ? [`do przeglądu: ${review}`] : []),
  ];
  const lead =
    block > 0
      ? 'Zmiana zatrzymana'
      : !r.complete
        ? doubts(r) > 0
          ? `Ta zmiana może łamać zakaz klienta${r.gaps.length > doubts(r) ? ', a porównanie jest niepełne' : ''}`
          : 'Nie wiadomo, bo porównanie jest niepełne'
        : review > 0
          ? 'Zmiana wymaga przeglądu'
          : r.unread.length > 0
            ? `Bez zatrzymania, ale ${unreadCount(r.unread.length)}`
            : places > 0
              ? `Bez zatrzymania, ale nie ustalono, co wychodzi z programu (miejsca: ${places})`
              : r.items.length > 0 || r.record !== undefined
                ? 'Nic nie wymaga decyzji'
                : 'Bez zmian w danych osobowych, które widać w sprawdzonych plikach';
  const passing = block === 0 && review === 0 && r.complete;
  const unread = r.unread.length > 0 && !passing ? ` ${unreadCount(r.unread.length)}.` : '';
  const isSaid = passing && r.unread.length === 0;
  const open =
    places > 0 && !isSaid ? ` Nie ustalono, co wychodzi z programu (miejsca: ${places}).` : '';
  return `${lead}${parts.length > 0 ? ` (${parts.join(', ')})` : ''}.${unread}${open}`;
}

/** One line at the end: a check that speaks at every state and counter is switched off. */
const otherLine = (r: ChangeReview): string =>
  `Inne wartości bez treści w kodzie (np. identyfikatory, stany, liczby): ${r.otherOpenValues.reduce((n, x) => n + x.lines.length, 0)}. Nic nie wskazuje, że to dane osób. Pliki i wiersze: --format json, pole otherOpenValues.`;

const OPEN_TITLE = 'Nie ustalono, co trafia do dziennika albo odbiorcy';

export const CHANGE_LIMITS =
  'Nowe pole w schemacie nie dowodzi, że dane są już zbierane, a droga w kodzie nie dowodzi, że dane wysłano. Wynik nie ocenia zgodności z prawem i nie wskazuje podstawy prawnej.';

const policyLine = (r: ChangeReview): string => {
  const { accepted, proposed, changed } = r.policy;
  if (!accepted && !proposed) {
    // without rules of the client a change is still stopped: by the map, the older policy or a gap
    const blocks = of(r, 'block');
    const reasons = [
      ...(blocks.some((i) => i.kind === 'unmapped-field')
        ? ['pola, których nie ma w mapie danych']
        : []),
      ...(blocks.some((i) => i.because.startsWith('stonekeep.policy.yaml:'))
        ? ['reguły blocking w stonekeep.policy.yaml']
        : []),
      ...(r.gaps.length > doubts(r) ? ['niepełne porównanie'] : []),
      ...(blocks.some((i) => (i.accepted.grave ?? i.proposed.grave) === true)
        ? [
            'dane, które nie idą do nowego odbiorcy bez zapisanej decyzji (numery PESEL i dokumentów, zdrowie i inne dane szczególnych kategorii, finanse, hasła)',
          ]
        : []),
    ];
    return reasons.length === 0
      ? `Projekt nie ma pliku ${CHANGE_POLICY_FILENAME}, więc nic z tej listy samo nie zatrzymuje zmiany.`
      : `Zmianę zatrzymują ${reasons.join(', i ')}, a nie zasady klienta: projekt nie ma pliku ${CHANGE_POLICY_FILENAME}.`;
  }
  if (!accepted) return `Zasady dodano w tej zmianie (wersja ${plain(proposed?.revision ?? '')}).`;
  if (!changed) return `Zasady: wersja ${plain(accepted.revision)}.`;
  return `Zasady z gałęzi bazowej: wersja ${plain(accepted.revision)}. W tej zmianie: ${proposed ? `wersja ${plain(proposed.revision)}` : 'plik usunięto'}. Liczy się surowsza decyzja z obu.`;
};

/** Short Polish comment for a pull request. */
export function renderChangeMarkdown(r: ChangeReview): string {
  const out = ['## Stonekeep: dane osobowe w tej zmianie', '', `**${changeResult(r)}**`, ''];
  for (const gap of r.gaps) out.push(`- **${isDoubt(gap) ? 'Zakaz' : 'Brakuje'}:** ${md(gap)}`);
  if (r.gaps.length > 0) out.push('');

  const risks = r.items.filter((i) => i.decision !== 'show');
  if (risks.length > 0) {
    out.push(
      '### Nowe w tej zmianie',
      '',
      '| Decyzja | Co się zmieniło | Pytanie | Gdzie |',
      '| --- | --- | --- | --- |',
    );
    for (const i of risks.slice(0, MAX_ROWS)) {
      const details = [beforeAfter(i, escapeCode), why(i, escapeCode)]
        .filter((x) => x !== '')
        .join('; ');
      out.push(
        `| ${i.decision === 'block' ? '**zablokuj**' : DECISION_PL[i.decision]} | ${wordsOf(i).title}: ${changeSubject(i, escapeCode)}${details ? `. ${details}` : ''} | ${wordsOf(i).ask} | ${i.location ? escapeCode(place(i)) : '-'} |`,
      );
    }
    if (risks.length > MAX_ROWS)
      out.push('', `Pokazano ${MAX_ROWS} z ${risks.length}. Resztę zawiera wynik JSON i SARIF.`);
    out.push('');
  }
  const unread = of(r, 'show').filter((i) => i.kind === 'unread-file');
  const calm = of(r, 'show').filter((i) => i.kind !== 'unread-file');
  if (calm.length > 0) {
    const counts = new Map<string, number>();
    for (const i of calm) counts.set(wordsOf(i).title, (counts.get(wordsOf(i).title) ?? 0) + 1);
    out.push(
      `Dla informacji: ${[...counts].map(([title, n]) => `${lower(title)}: ${n}`).join('; ')}.`,
      '',
    );
  }
  const excused = of(r, 'show').filter((i) => i.accepted.exception ?? i.proposed.exception);
  for (const i of excused.slice(0, MAX_LISTED))
    out.push(`- ${changeSubject(i, escapeCode)}: ${why(i, escapeCode)}`);
  if (excused.length > 0) out.push('');
  if (r.history.problems.length + r.history.questions.length > 0) {
    out.push('### Było już wcześniej', '', 'Nie blokuje tej zmiany.', '');
    const old = [...r.history.problems, ...r.history.questions];
    for (const i of old.slice(0, MAX_LISTED))
      out.push(
        `- ${i.kind === 'open-question' ? KIND[i.kind].title : 'Łamie dzisiejsze zasady'}: ${changeSubject(i, escapeCode)}${why(i, escapeCode) ? `, ${why(i, escapeCode)}` : ''}`,
      );
    if (old.length > MAX_LISTED) out.push(`- i jeszcze ${old.length - MAX_LISTED}`);
    out.push('');
  }
  if (r.record) out.push(`- ${recordLine(r.record, escapeCode)}`, '');
  if (r.openValues.length > 0) {
    out.push(`### ${OPEN_TITLE}`, '');
    for (const x of r.openValues.slice(0, MAX_ROWS))
      out.push(`- ${escapeCode(x.file)}, wiersze: ${x.lines.join(', ')}`);
    if (r.openValues.length > MAX_ROWS)
      out.push(`- i jeszcze plików: ${r.openValues.length - MAX_ROWS}`);
    out.push('');
  }
  const unchecked = r.unchecked.filter((u) => u.kind !== 'value');
  if (unchecked.length + unread.length > 0) {
    const fresh = unchecked.filter((u) => u.isNew);
    out.push('### Nie sprawdzono', '');
    for (const i of unread.slice(0, MAX_ROWS))
      out.push(`- **Zmieniony plik:** ${changeSubject(i, escapeCode)}, ${why(i, escapeCode)}`);
    if (unread.length > MAX_ROWS)
      out.push(
        `- i jeszcze zmienionych plików: ${unread.length - MAX_ROWS}. Wszystkie są w wyniku JSON i SARIF.`,
      );
    for (const u of fresh.slice(0, MAX_LISTED))
      out.push(
        `- **${u.unsure ? 'Nie wiadomo, czy nowe' : 'Nowe'}:** ${md(u.text)}${u.file ? `, ${escapeCode(`${u.file}${u.line ? `:${u.line}` : ''}`)}` : ''}`,
      );
    if (fresh.length > MAX_LISTED) out.push(`- i jeszcze nowych: ${fresh.length - MAX_LISTED}`);
    const old = unchecked.filter((u) => !u.isNew);
    for (const u of old.filter((x) => x.kind === 'code')) out.push(`- ${md(u.text)}`);
    const rest = old.filter((x) => x.kind !== 'code').length;
    if (rest > 0) out.push(`- Wcześniejsze miejsca bez sprawdzenia: ${rest}.`);
    out.push('');
  }
  for (const n of r.notes) out.push(`- **Uwaga.** ${md(n)}`);
  if (r.notes.length > 0) out.push('');
  if (r.otherOpenValues.length > 0) out.push(otherLine(r), '');
  out.push(
    `${md(policyLine(r))} Porównano z ${escapeCode(r.comparedWith.label)}.`,
    '',
    CHANGE_LIMITS,
  );
  return `${out.join('\n')}\n`;
}

const lower = (s: string): string => s.charAt(0).toLowerCase() + s.slice(1);
/** Our own sentences that may carry a name from the project. */
const md = (s: string): string =>
  printable(s)
    .replace(/[\\`*_[\]<>|#]/g, '\\$&')
    .replace(/\s+/g, ' ');

/** Personal data without a question each: the reader sees what came and can object. */
const recordLine = (ids: readonly string[], as: (s: string) => string): string =>
  `${RECORD_COLUMNS}: ${ids.slice(0, MAX_LISTED).map(as).join(', ')}${ids.length > MAX_LISTED ? ` i jeszcze ${ids.length - MAX_LISTED}` : ''}. Nie trzeba o nich decydować. Należą do osoby, której dotyczy wiersz, więc obejmuje je kopia danych i usunięcie.`;

export function renderChangeText(r: ChangeReview): string {
  const out = [
    `Dane osobowe w tej zmianie (względem ${printable(r.comparedWith.label)})`,
    changeResult(r),
  ];
  for (const g of r.gaps) out.push(`  [${isDoubt(g) ? 'zakaz' : 'brakuje'}] ${printable(g)}`);
  // grave data on its way out comes first, then the strictest
  for (const i of r.items.slice(0, MAX_TEXT_ITEMS))
    out.push(
      `  [${DECISION_PL[i.decision]}] ${changeMessage(i)}${i.location ? `  ${printable(place(i))}` : ''}`,
    );
  if (r.items.length > MAX_TEXT_ITEMS)
    out.push(
      `  Pokazano ${MAX_TEXT_ITEMS} z ${r.items.length} pozycji, najpierw dane szczególnie wrażliwe, które wychodzą z programu, potem najsurowsze. Wszystkie zawiera wynik JSON i SARIF (--format json, --format sarif).`,
    );
  if (r.history.problems.length > 0) {
    out.push('Było już wcześniej, nie blokuje tej zmiany:');
    for (const i of r.history.problems) out.push(`  ${changeSubject(i)}: ${why(i, plain)}`);
  }
  if (r.record) out.push(`  ${recordLine(r.record, plain)}`);
  if (r.openValues.length > 0) {
    out.push(`${OPEN_TITLE} (${openPlaces(r)}):`);
    for (const x of r.openValues)
      out.push(`  ${printable(x.file)}, wiersze: ${x.lines.join(', ')}`);
  }
  const unchecked = r.unchecked.filter((u) => u.kind !== 'value');
  if (unchecked.length > 0) {
    out.push(`Nie sprawdzono (${unchecked.length}):`);
    for (const u of unchecked)
      out.push(
        `  ${u.unsure ? '[nie wiadomo, czy nowe] ' : u.isNew ? '[nowe] ' : ''}${printable(u.text)}${u.file ? `  ${printable(u.file)}${u.line ? `:${u.line}` : ''}` : ''}`,
      );
  }
  for (const n of r.notes) out.push(`  [uwaga] ${printable(n)}`);
  if (r.otherOpenValues.length > 0) out.push(otherLine(r));
  out.push(policyLine(r), CHANGE_LIMITS);
  return `${out.join('\n')}\n`;
}

export interface ChangeFormatOptions {
  /** Project directory inside the repository: CI resolves paths from its top. */
  pathPrefix?: string | undefined;
}
const uri = (file: string, o: ChangeFormatOptions): string =>
  o.pathPrefix ? posix.join(o.pathPrefix, file) : file;
const where = (i: ChangeItem): { file: string; line: number } => ({
  file: i.location?.file || CHANGE_POLICY_FILENAME,
  line: Math.max(1, i.location?.line ?? 1),
});
/** Short, the same for the same item in every format. */
const fingerprint = (id: string): string =>
  createHash('sha256').update(id).digest('hex').slice(0, 40);

/** What has to be seen: not read, or a decision of the rules. Gaps stop the check, so they are errors. */
const GAP_RULE = 'incomplete';

const GITHUB: Readonly<Record<Decision, string>> = {
  block: 'error',
  review: 'warning',
  show: 'notice',
};
const data = (s: string): string =>
  printable(s).replace(/%/g, '%25').replace(/\r/g, '%0D').replace(/\n/g, '%0A');
const property = (s: string): string => data(s).replace(/:/g, '%3A').replace(/,/g, '%2C');

/** GitHub Actions workflow commands. */
export function changeToGithub(r: ChangeReview, o: ChangeFormatOptions = {}): string {
  const lines = [
    ...r.gaps.map(
      (g) => `::error title=Stonekeep::${isDoubt(g) ? '' : 'Porównanie niepełne. '}${data(g)}`,
    ),
    ...r.items.map((i) => {
      const { file, line } = where(i);
      return `::${GITHUB[i.decision]} file=${property(uri(file, o))},line=${line},title=${property(`Stonekeep: ${DECISION_PL[i.decision]}`)}::${data(changeMessage(i))}`;
    }),
    changeResult(r),
  ];
  return `${lines.join('\n')}\n`;
}

/** https://docs.gitlab.com/ci/testing/code_quality/#code-quality-report-format */
export interface GitlabIssue {
  description: string;
  check_name: string;
  fingerprint: string;
  severity: 'info' | 'minor' | 'major' | 'critical' | 'blocker';
  location: { path: string; lines: { begin: number } };
}
const GITLAB: Readonly<Record<Decision, GitlabIssue['severity']>> = {
  block: 'blocker',
  review: 'major',
  show: 'info',
};

/** GitLab Code Quality report (`artifacts:reports:codequality`). */
export function changeToGitlab(r: ChangeReview, o: ChangeFormatOptions = {}): GitlabIssue[] {
  return [
    ...r.gaps.map((g): GitlabIssue => ({
      description: `Porównanie niepełne. ${printable(g)}`,
      check_name: `stonekeep/${GAP_RULE}`,
      fingerprint: fingerprint(`gap:${g}`),
      severity: 'blocker',
      location: { path: uri('stonekeep-datamap.json', o), lines: { begin: 1 } },
    })),
    ...r.items.map((i): GitlabIssue => {
      const { file, line } = where(i);
      return {
        description: changeMessage(i),
        check_name: `stonekeep/${i.kind}`,
        fingerprint: fingerprint(i.id),
        severity: GITLAB[i.decision],
        location: { path: uri(file, o), lines: { begin: line } },
      };
    }),
  ];
}

const SARIF: Readonly<Record<Decision, string>> = {
  block: 'error',
  review: 'warning',
  show: 'note',
};

export function changeToSarif(r: ChangeReview, o: ChangeFormatOptions = {}): SarifLog {
  const location = (file: string, line: number) => ({
    physicalLocation: {
      artifactLocation: { uri: uri(file, o).split('/').map(encodeURIComponent).join('/') },
      region: { startLine: line },
    },
  });
  return {
    $schema: 'https://json.schemastore.org/sarif-2.1.0.json',
    version: '2.1.0',
    runs: [
      {
        tool: {
          driver: {
            name: 'Stonekeep',
            version: VERSION,
            informationUri: 'https://github.com/stonekeep-pl/stonekeep',
            rules: [
              ...CHANGE_KINDS.map((k) => ({
                id: `stonekeep/${k}`,
                name: k,
                shortDescription: { text: changeTitle(k) },
                help: { text: CHANGE_LIMITS },
              })),
              {
                id: `stonekeep/${GAP_RULE}`,
                name: GAP_RULE,
                shortDescription: { text: 'Porównanie niepełne' },
              },
            ],
          },
        },
        // keeps these alerts apart from those of `stonekeep check`
        automationDetails: { id: 'stonekeep/changes/' },
        invocations: [
          {
            executionSuccessful: r.complete,
            toolExecutionNotifications: r.gaps.map((g) => ({
              level: 'error',
              message: { text: printable(g) },
            })),
          },
        ],
        results: [
          ...r.gaps.map((g) => ({
            ruleId: `stonekeep/${GAP_RULE}`,
            level: 'error',
            message: { text: `Porównanie niepełne. ${printable(g)}` },
            locations: [location('stonekeep-datamap.json', 1)],
            partialFingerprints: { 'stonekeepChange/v1': fingerprint(`gap:${g}`) },
          })),
          ...r.items.map((i) => {
            const { file, line } = where(i);
            return {
              ruleId: `stonekeep/${i.kind}`,
              level: SARIF[i.decision],
              message: { text: changeMessage(i) },
              locations: [location(file, line)],
              partialFingerprints: { 'stonekeepChange/v1': fingerprint(i.id) },
            };
          }),
        ],
      },
    ],
  };
}

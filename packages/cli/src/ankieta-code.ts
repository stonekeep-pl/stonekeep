/**
 * Two facts for a questionnaire that only the code knows: who can get which data, and which data a log
 * can hold. The analysis is the one of `stonekeep flows`, with the same map and the same names of recipients.
 */
import {
  StonekeepError,
  VERSION,
  analysePaths,
  dataCategoryLabel,
  isIncomplete,
  loadConfig,
  questionnaire as qn,
  recipientLabel,
  type PathFinding,
} from '@stonekeep/core';
import { mapOf, withAi } from './flows-command.js';

const SHOWN = 12;
const some = (all: readonly string[]): string =>
  `${all.slice(0, SHOWN).join(', ')}${all.length > SHOWN ? ` i jeszcze ${all.length - SHOWN}` : ''}`;
const unique = (all: readonly string[]): string[] => [...new Set(all)].sort();
const nameOf = (f: PathFinding): string =>
  f.source.field === '*'
    ? `${f.source.entity} (cały wpis)`
    : `${f.source.entity}.${f.source.field}`;
const isHidden = (f: PathFinding): boolean => f.transformations.length > 0;

export async function codeEvidence(options: {
  root: string;
  now: string;
  role?: string | undefined;
}): Promise<qn.SourceResult> {
  const { root } = options;
  let report;
  try {
    const config = loadConfig(root);
    if (config.flows === undefined)
      return {
        drafts: [],
        notes: [
          'Kodu nie czytano, więc nie wiadomo, komu program przekazuje dane i co trafia do dziennika. Włącza to jedno polecenie: `stonekeep flows --init`.',
        ],
      };
    report = withAi(
      await analysePaths({
        root: config.root,
        config: config.flows,
        ...mapOf(config, false),
        ruleSet: config.ruleSet,
        overrides: config.overrides,
        exclude: config.exclude,
      }),
      config.root,
    );
  } catch (error) {
    if (!(error instanceof StonekeepError)) throw error;
    const reason = /optional package "typescript"/.test(error.message)
      ? 'brakuje pakietu typescript (npm install --save-dev typescript@5)'
      : error.message;
    return { drafts: [], notes: [`Kodu nie przeczytano: ${reason}.`] };
  }
  const { coverage } = report;
  const { ts, js, php, py = 0 } = coverage.files;
  const read = ts + js + php + py;
  if (read === 0)
    return {
      drafts: [],
      notes: ['W projekcie nie przeczytano żadnego pliku kodu, więc nie ma ustaleń o odbiorcach.'],
    };

  const asOf = qn.dayOf(options.now);
  const open = coverage.gaps
    .filter((g) => g.code === 'unknown_value' || g.code === 'free_text')
    .reduce((n, g) => n + g.count, 0);
  const limits = [
    'Możliwość wynikająca z kodu, a nie dowód, że dane wysłano albo że innych dróg nie ma.',
    ...(open > 0 ? [`Miejsca, w których nie ustalono, co wychodzi: ${open}.`] : []),
    ...(isIncomplete(report) ? ['Części kodu nie udało się przeczytać.'] : []),
  ];
  const draft = (kind: 'odbiorcy' | 'dziennik', title: string, fact: string): qn.EvidenceDraft => ({
    origin: 'narzędzie',
    kind,
    title,
    fact,
    source: '',
    version: `stonekeep ${VERSION}`,
    collectedAt: asOf,
    validUntil: qn.addDays(asOf, qn.DEFAULT_VALIDITY_DAYS),
    role: options.role ?? 'zespół techniczny',
    scope: `Kod projektu w dniu kontroli, przeczytane pliki: ${read}. Nie obejmuje bibliotek, ustawień serwera ani tego, co ludzie wysyłają sami.`,
    topics: [],
    limitation: limits.join(' '),
  });

  // a question to a person is no fact, and a function that nobody calls sends nothing today
  const certain = report.findings.filter((f) => f.certainty !== 'needs_review' && !f.uncalled);
  const out = certain.filter(
    (f) =>
      ['http', 'ai', 'analytics'].includes(f.sink.kind) && f.sink.recipient.kind !== 'own_service',
  );
  const who = new Map<string, PathFinding[]>();
  for (const f of out) {
    const { recipient } = f.sink;
    const name =
      recipient.kind === 'unnamed' || recipient.kind === 'unknown'
        ? 'odbiorca nieopisany w ustawieniach'
        : `${recipientLabel(recipient.name)}${recipient.kind === 'ai_service' ? ' (usługa AI)' : ''}`;
    who.set(name, [...(who.get(name) ?? []), f]);
  }
  const logged = certain.filter((f) => f.sink.kind === 'log');
  const bare = logged.filter((f) => !isHidden(f));
  return {
    notes: [],
    drafts: [
      draft(
        'odbiorcy',
        'Odbiorcy danych według kodu',
        who.size === 0
          ? 'W przeczytanym kodzie nie znaleziono miejsca, w którym program przekazuje dane osobowe na zewnątrz.'
          : `Według kodu program może przekazywać dane osobowe na zewnątrz. ${[...who]
              .sort(([a], [b]) => (a < b ? -1 : 1))
              .slice(0, SHOWN)
              .map(([name, fs]) => `${name}: ${some(unique(fs.map(nameOf)))}`)
              .join('; ')}.`,
      ),
      draft(
        'dziennik',
        'Dane osobowe w dzienniku według kodu',
        logged.length === 0
          ? 'W przeczytanym kodzie nie znaleziono miejsca, w którym program zapisuje dane osobowe w dzienniku.'
          : `Według kodu do dziennika mogą trafiać: ${some(unique(bare.map((f) => `${nameOf(f)} (${dataCategoryLabel('pl', f.source.category)})`))) || 'tylko dane zakryte'}.${logged.length > bare.length ? ` Zakryte przed zapisem: ${some(unique(logged.filter(isHidden).map(nameOf)))}.` : ''}`,
      ),
    ],
  };
}

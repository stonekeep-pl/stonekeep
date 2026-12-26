/**
 * The impact assessment of one processing activity as a document: the parts Art. 35(7) GDPR asks for,
 * what is still open first, the facts of the project apart from what people judged. The model is built
 * here once; Markdown is written here and the printable page in `@stonekeep/connectors`.
 *
 * The word "zakończona" comes from the state of the assessment alone: a decision of a person that is
 * older than an answer, or stands over a missing one, does not count.
 */
import { formatArticle, art } from '../legal.js';
import { dataCategoryLabel } from '../ropa-render.js';
import { OUTCOME_PL, SOURCE_NAMES } from './criteria.js';
import { QUESTIONS, type ActivityStatus, type AssessmentState, type ItemState } from './assess.js';
import type { ProjectFacts } from './facts.js';
import {
  LEVEL_WORD_L,
  LEVEL_WORD_S,
  LIKELIHOOD_PL,
  SEVERITY_PL,
  pointsToHighResidual,
  type Level,
} from './risks.js';

export interface Signed {
  by?: string | undefined;
  on?: string | undefined;
  state: ItemState;
  why: string[];
}

export interface DocFact {
  label: string;
  values: string[];
  source: string;
}

export interface DocRisk extends Signed {
  id: string;
  title: string;
  harm: string;
  /** Suggested by the program from facts, or added by a person. */
  suggested: boolean;
  evidence: string[];
  notApplicable?: string | undefined;
  before?: string | undefined;
  after?: string | undefined;
  measures: string[];
  /** Both values after the measures are at least 3 on the scale of the document. */
  pointsHigh: boolean;
}

export interface DpiaDocument {
  activity: { id: string; name: string };
  controller: string;
  dpo: string | undefined;
  asOf: string;
  state: AssessmentState;
  stateWord: string;
  stateLead: string;
  /** Answers nobody gave yet. */
  open: string[];
  /** Answers older than the facts, each with the changes. */
  outdated: { label: string; why: string[] }[];
  notes: string[];
  screening: {
    outcome: string;
    reason: string;
    decision: (Signed & { answer: string; reason: string }) | undefined;
    questions: { text: string; state: string; basis: string; hint?: string | undefined }[];
    criteria: { source: string; no: string; title: string; state: string; approximate: boolean }[];
  };
  facts: DocFact[];
  fields: { category: string; fields: string[] }[];
  answers: (Signed & {
    id: string;
    title: string;
    legal: string;
    ask: string;
    text?: string | undefined;
  })[];
  risks: DocRisk[];
  sharedMeasures: string[];
  dpoOpinion: (Signed & { text: string }) | undefined;
  priorConsultation: (Signed & { answer: string; reason: string }) | undefined;
  decision: Signed | undefined;
  movedFrom: string | undefined;
}

const STATE_WORD: Readonly<Record<AssessmentState, [string, string]>> = {
  'przed-decyzja': [
    'Wersja robocza: brak decyzji, czy ocena jest potrzebna',
    'Program pokazuje, na co wskazują fakty i odpowiedzi. O tym, czy przeprowadzić ocenę, decyduje człowiek.',
  ],
  niepotrzebna: [
    'Oceny nie przeprowadzono: decyzja z uzasadnieniem',
    'Człowiek zdecydował, że ocena skutków nie jest wymagana. Kryteria są dziś takie same jak w dniu decyzji.',
  ],
  robocza: [
    'Wersja robocza: brakuje odpowiedzi',
    'Tego dokumentu nie można jeszcze traktować jako oceny skutków. Lista braków jest niżej.',
  ],
  'do-przejrzenia': [
    'Do ponownego przejrzenia: projekt się zmienił',
    'Część odpowiedzi dotyczy stanu projektu, którego już nie ma. Niżej jest lista: co i dlaczego. Reszta pozostaje aktualna.',
  ],
  zakonczona: [
    'Ocena zakończona',
    'Na każde wymagane pytanie odpowiedział człowiek, a odpowiedzi dotyczą obecnego stanu projektu.',
  ],
  'bez-czynnosci': [
    'Ocena bez czynności w rejestrze',
    'Czynności, której dotyczy ta ocena, nie ma już w rejestrze czynności przetwarzania.',
  ],
};

const levels = (l: Level | undefined, s: Level | undefined): string | undefined =>
  l === undefined || s === undefined
    ? undefined
    : `prawdopodobieństwo ${l} (${LEVEL_WORD_L[l]}), waga ${s} (${LEVEL_WORD_S[s]})`;

const BASIS_PL: Readonly<Record<string, string>> = {
  consent: 'art. 6 ust. 1 lit. a (zgoda)',
  contract: 'art. 6 ust. 1 lit. b (umowa)',
  legal_obligation: 'art. 6 ust. 1 lit. c (obowiązek prawny)',
  vital_interests: 'art. 6 ust. 1 lit. d (żywotne interesy)',
  public_task: 'art. 6 ust. 1 lit. e (zadanie publiczne)',
  legitimate_interests: 'art. 6 ust. 1 lit. f (prawnie uzasadniony interes)',
  TODO: 'nie ustalono (TODO w rejestrze)',
};

const QUESTION_STATE = { tak: 'tak', nie: 'nie', brak: 'brak odpowiedzi' } as const;

export function buildDocument(
  project: ProjectFacts,
  status: ActivityStatus,
  asOf: string,
): DpiaDocument {
  const { facts, assessment: a } = status;
  const item = (key: string) => status.items.find((i) => i.key === key);
  const signed = (key: string): Signed => {
    const i = item(key);
    return { by: i?.by, on: i?.on, state: i?.state ?? 'brak', why: i?.why ?? [] };
  };
  const [stateWord, stateLead] = STATE_WORD[status.state];
  const ROPA = 'stonekeep.ropa.yaml';
  const docFacts: DocFact[] =
    facts === undefined
      ? []
      : [
          { label: 'Cele przetwarzania', values: facts.purposes, source: ROPA },
          {
            label: 'Podstawa prawna',
            values: facts.legalBasis.map((b) => BASIS_PL[b] ?? b),
            source: ROPA,
          },
          { label: 'Kategorie osób', values: facts.subjects, source: ROPA },
          {
            label: 'Kategorie danych',
            values: [
              ...[...new Set(facts.fields.map((f) => f.category))].map((c) =>
                dataCategoryLabel('pl', c),
              ),
              ...facts.extraCategories,
            ],
            source: 'stonekeep-datamap.json',
          },
          {
            label: 'Tabele',
            values: [...new Set(facts.fields.map((f) => f.table))],
            source: 'stonekeep-datamap.json',
          },
          {
            label: 'Odbiorcy',
            values: facts.recipients.map(
              (r) => r.name + (r.source === 'polityka' ? ` (dla pól: ${r.fields.join(', ')})` : ''),
            ),
            source: `${ROPA}, stonekeep.policy.yaml`,
          },
          {
            label: 'Przekazania poza EOG',
            values: facts.transfers.map(
              (t) => `${t.country}: ${t.safeguard ?? 'bez zabezpieczenia'}`,
            ),
            source: ROPA,
          },
          { label: 'Okres przechowywania', values: [facts.retention], source: ROPA },
          {
            label: 'Możliwe drogi danych w kodzie',
            values: facts.pathsKnown
              ? facts.paths.map((p) => `${p.field} → ${p.name} (${p.where})`)
              : ['nie sprawdzono: nie podano raportu `stonekeep flows`'],
            source: 'raport stonekeep flows',
          },
        ];
  const byCategory = new Map<string, string[]>();
  for (const f of facts?.fields ?? [])
    byCategory.set(f.category, [...(byCategory.get(f.category) ?? []), `${f.id} (${f.where})`]);

  const screening = status.screening;
  const need = a?.screening.decision;
  return {
    activity: { id: status.id, name: status.name },
    controller: project.controller.name,
    dpo: project.dpo?.name,
    asOf,
    state: status.state,
    stateWord,
    stateLead,
    open: status.items.filter((i) => i.state === 'brak').map((i) => i.label),
    outdated: status.items
      .filter((i) => i.state === 'nieaktualne' || i.state === 'do-potwierdzenia')
      .map((i) => ({ label: i.label, why: i.why })),
    notes: status.notes,
    screening: {
      outcome: screening === undefined ? 'nie dotyczy' : OUTCOME_PL[screening.outcome],
      reason: screening?.reason ?? '',
      decision:
        need === undefined
          ? undefined
          : { ...signed('potrzeba'), answer: need.answer, reason: need.reason },
      questions: (screening?.questions ?? []).map((q) => ({
        text: q.question.text,
        state: QUESTION_STATE[q.state],
        basis: q.basis,
        hint: q.hint,
      })),
      criteria: (screening?.criteria ?? []).map((c) => ({
        source: SOURCE_NAMES[c.criterion.source],
        no: c.criterion.no,
        title: c.criterion.title,
        state: QUESTION_STATE[c.state],
        approximate: c.criterion.approximate === true,
      })),
    },
    facts: docFacts,
    fields: [...byCategory].map(([category, fields]) => ({
      category: dataCategoryLabel('pl', category),
      fields,
    })),
    answers: QUESTIONS.flatMap((q) => {
      const i = item(q.id);
      if (i === undefined) return [];
      return [
        {
          id: q.id,
          title: q.title,
          legal: q.legal,
          ask: q.ask,
          text: a?.answers[q.id]?.text,
          ...signed(q.id),
        },
      ];
    }),
    risks: status.risks.map((r): DocRisk => {
      const s = r.stored;
      return {
        id: r.id,
        title: r.title,
        harm: r.harm,
        suggested: s?.title === undefined,
        evidence: r.suggestion?.evidence ?? [],
        notApplicable: s?.notApplicable,
        before: levels(s?.likelihood, s?.severity),
        after: levels(s?.residualLikelihood, s?.residualSeverity),
        measures: s?.measures ?? [],
        pointsHigh:
          s?.residualLikelihood !== undefined &&
          s.residualSeverity !== undefined &&
          pointsToHighResidual(s.residualLikelihood, s.residualSeverity),
        by: r.item.by,
        on: r.item.on,
        state: r.item.state,
        why: r.item.why,
      };
    }),
    sharedMeasures: facts?.measures ?? [],
    dpoOpinion:
      a?.dpo === undefined
        ? undefined
        : {
            ...signed('iod'),
            text:
              a.dpo.none === true
                ? 'Nie wyznaczono inspektora ochrony danych.'
                : (a.dpo.opinion ?? ''),
          },
    priorConsultation:
      a?.priorConsultation === undefined
        ? undefined
        : {
            ...signed('konsultacje'),
            by: a.priorConsultation.by,
            on: a.priorConsultation.on,
            answer: a.priorConsultation.answer.replace('-', ' '),
            reason: a.priorConsultation.reason,
          },
    decision: a?.decision === undefined ? undefined : signed('decyzja'),
    movedFrom: a?.movedFrom,
  };
}

export const SCALE_INTRO =
  'Skala ma cztery stopnie. Prawdopodobieństwo i wagę wybiera człowiek, osobno przed zastosowaniem środków i po nim. Program niczego nie mnoży i nie wylicza „poziomu ryzyka”: pokazuje obie wartości i to, kto je podał.';

export const HIGH_NOTE =
  'Oznaczenie „wskazuje na wysokie ryzyko szczątkowe” to umowa tego dokumentu, nie rozstrzygnięcie: dostaje je ryzyko, które po zastosowaniu środków ma prawdopodobieństwo i wagę co najmniej 3. O tym, czy ryzyko jest wysokie w rozumieniu art. 36 RODO, decyduje człowiek.';

export const DISCLAIMER =
  'To projekt dokumentu dla człowieka. Fakty pochodzą z plików projektu i z heurystycznego rozpoznania nazw pól; oceny i decyzje wpisali ludzie w pliku stonekeep.dpia.yaml. Stonekeep nie ocenia, czy odpowiedzi są słuszne, i nie stwierdza zgodności z RODO.';

export const LEGAL_NOTES: readonly string[] = [
  'Rozporządzenie (UE) 2016/679 (RODO), art. 35 i 36, tekst polski z Dz. Urz. UE L 119 z 4.5.2016.',
  'Komunikat Prezesa UODO z 17 czerwca 2019 r. w sprawie wykazu rodzajów operacji przetwarzania wymagających oceny skutków (M.P. 2019 poz. 666).',
  'Wytyczne Grupy Roboczej Art. 29 dotyczące oceny skutków dla ochrony danych, WP 248 rev.01 z 4 października 2017 r., zatwierdzone przez EROD 25 maja 2018 r.',
];

const stamp = (s: Signed): string =>
  s.by === undefined ? '' : ` *(${s.by}, ${s.on ?? 'brak daty'})*`;
const STATE_MARK: Readonly<Record<ItemState, string>> = {
  ok: '',
  brak: ' **[BRAK ODPOWIEDZI]**',
  nieaktualne: ' **[DO PONOWNEGO PRZEJRZENIA]**',
  'do-potwierdzenia': ' **[DO POTWIERDZENIA]**',
};
const cell = (text: string): string => text.replace(/\|/g, '\\|').replace(/\s*\n\s*/g, ' ');
const bullets = (values: readonly string[], empty = 'brak'): string =>
  values.length === 0 ? `- ${empty}\n` : values.map((v) => `- ${v}\n`).join('');

/** The document in Markdown. */
export function renderDpiaMarkdown(d: DpiaDocument): string {
  const out: string[] = [];
  const p = (...lines: string[]): void => void out.push(...lines, '');
  p(`# Ocena skutków dla ochrony danych: ${d.activity.name}`);
  p(
    `Czynność przetwarzania: \`${d.activity.id}\`. Administrator: ${d.controller}. Inspektor ochrony danych: ${d.dpo ?? 'nie wskazano w rejestrze'}. Stan na dzień ${d.asOf}.`,
  );
  p(`**${d.stateWord}.** ${d.stateLead}`);
  p(`> ${DISCLAIMER}`);
  if (d.movedFrom !== undefined)
    p(
      `Odpowiedzi przeniesiono z oceny czynności \`${d.movedFrom}\` po jej podziale. Każda wymaga sprawdzenia dla tej czynności.`,
    );

  p('## Otwarte pytania');
  p(
    d.open.length === 0
      ? 'Żadne wymagane pytanie nie czeka na odpowiedź.'
      : `Bez odpowiedzi: ${d.open.length}.\n\n${bullets(d.open).trimEnd()}`,
  );
  if (d.outdated.length > 0) {
    p('## Do ponownego przejrzenia po zmianie w projekcie');
    for (const o of d.outdated) p(`- **${o.label}**\n${o.why.map((w) => `  - ${w}`).join('\n')}`);
  }
  if (d.notes.length > 0)
    p(`Zmiany, które nie podważają odpowiedzi:\n\n${bullets(d.notes).trimEnd()}`);

  p('## 1. Czy ocena skutków jest potrzebna');
  p(
    `Wstępna ocena: **${d.screening.outcome}**${d.screening.reason ? ` (${d.screening.reason})` : ''}. To wskazanie, a nie rozstrzygnięcie prawne.`,
  );
  p(
    d.screening.decision === undefined
      ? 'Decyzja człowieka: **brak**.'
      : `Decyzja człowieka, czy przeprowadzić ocenę: **${d.screening.decision.answer}**${stamp(d.screening.decision)}${STATE_MARK[d.screening.decision.state]}. Uzasadnienie: ${d.screening.decision.reason}`,
  );
  if (d.screening.questions.length > 0) {
    p(
      '| Pytanie | Odpowiedź | Skąd |',
      '| --- | --- | --- |',
      ...d.screening.questions.map(
        (q) =>
          `| ${cell(q.text)} | ${q.state} | ${cell(q.basis)}${q.hint !== undefined ? `. Wskazówka: ${cell(q.hint)}` : ''} |`,
      ),
    );
    p(
      '| Źródło | Nr | Kryterium | Spełnione |',
      '| --- | --- | --- | --- |',
      ...d.screening.criteria.map(
        (c) =>
          `| ${c.source} | ${c.no} | ${cell(c.title)}${c.approximate ? ' (pytanie jest szersze niż kryterium: przeczytaj je w źródle)' : ''} | ${c.state} |`,
      ),
    );
  }

  p(`## 2. Opis przetwarzania (${formatArticle(art(35, 7, 'a'), 'pl')})`);
  p('### Fakty z projektu');
  p(
    '| Co | Wartość | Źródło |',
    '| --- | --- | --- |',
    ...d.facts.map(
      (f) =>
        `| ${f.label} | ${cell(f.values.length > 0 ? f.values.join('; ') : 'brak')} | ${f.source} |`,
    ),
  );
  if (d.fields.length > 0)
    p(
      'Pola według kategorii (plik i wiersz schematu):',
      '',
      ...d.fields.map((c) => `- ${c.category}: ${c.fields.map((f) => `\`${f}\``).join(', ')}`),
    );
  const answer = (id: string): void => {
    const a = d.answers.find((x) => x.id === id);
    if (a === undefined) return;
    p(`### ${a.title}${STATE_MARK[a.state]}`);
    p(`*${a.ask}* (${a.legal})`);
    p(a.text === undefined ? 'Brak odpowiedzi.' : `${a.text}${stamp(a)}`);
  };
  p('### Odpowiedzi ludzi');
  answer('opis');
  answer('skala');
  answer('interes');

  p(`## 3. Niezbędność i proporcjonalność (${formatArticle(art(35, 7, 'b'), 'pl')})`);
  answer('niezbednosc');

  p(`## 4. Ryzyko naruszenia praw lub wolności osób (${formatArticle(art(35, 7, 'c'), 'pl')})`);
  p(SCALE_INTRO);
  p(
    '| Stopień | Prawdopodobieństwo | Waga skutku dla osoby |',
    '| --- | --- | --- |',
    ...([1, 2, 3, 4] as const).map((n) => `| ${n} | ${LIKELIHOOD_PL[n]} | ${SEVERITY_PL[n]} |`),
  );
  p(HIGH_NOTE);
  if (d.risks.length === 0) p('Analizy ryzyka jeszcze nie zaczęto.');
  for (const r of d.risks) {
    p(`### ${r.title}${STATE_MARK[r.state]}`);
    p(`Co może spotkać osobę: ${r.harm}`);
    p(
      r.suggested
        ? r.evidence.length > 0
          ? `Zaproponowane przez program na podstawie faktów:\n\n${bullets(r.evidence).trimEnd()}`
          : 'Zaproponowane przez program dla każdej oceny (nieuprawniony dostęp, niepożądana zmiana, utrata danych: WP 248 rev.01, załącznik 2).'
        : 'Dodane przez człowieka.',
    );
    if (r.notApplicable !== undefined)
      p(`Ocena człowieka: nie występuje. ${r.notApplicable}${stamp(r)}`);
    else if (r.before === undefined) p('Ocena człowieka: brak.');
    else
      p(
        `Ocena człowieka${stamp(r)}:`,
        '',
        `- przed zastosowaniem środków: ${r.before}`,
        `- środki: ${r.measures.length > 0 ? r.measures.join('; ') : 'żadnych'}`,
        `- po zastosowaniu środków: ${r.after ?? 'brak oceny'}${r.pointsHigh ? '. **Wskazuje na wysokie ryzyko szczątkowe** (patrz punkt 7)' : ''}`,
      );
  }

  p(`## 5. Środki planowane w celu zaradzenia ryzyku (${formatArticle(art(35, 7, 'd'), 'pl')})`);
  p(
    'Środki przypisane do ryzyk są w punkcie 4. Środki wspólne z rejestru czynności (fakt, stonekeep.ropa.yaml):',
  );
  p(bullets(d.sharedMeasures, 'rejestr nie opisuje środków').trimEnd());
  answer('prawa');

  p('## 6. Kto brał udział');
  p(
    `### Inspektor ochrony danych (${formatArticle(art(35, 2), 'pl')})${d.dpoOpinion === undefined ? STATE_MARK.brak : STATE_MARK[d.dpoOpinion.state]}`,
  );
  p(
    d.dpoOpinion === undefined
      ? 'Brak zapisu konsultacji.'
      : `${d.dpoOpinion.text}${stamp(d.dpoOpinion)}`,
  );
  answer('opinie-osob');

  p(`## 7. Uprzednie konsultacje z organem nadzorczym (${formatArticle(art(36, 1), 'pl')})`);
  const high = d.risks.filter((r) => r.pointsHigh);
  p(
    high.length > 0
      ? `Ryzyka, które po zastosowaniu środków wskazują na wysokie ryzyko szczątkowe: ${high.map((r) => r.title).join('; ')}.`
      : 'Żadne ocenione ryzyko nie ma po zastosowaniu środków obu wartości co najmniej 3.',
  );
  const pc = d.priorConsultation;
  p(
    pc === undefined
      ? `Czy pozostaje wysokie ryzyko: **brak odpowiedzi**.`
      : `Czy pozostaje wysokie ryzyko: **${pc.answer}**${stamp(pc)}${STATE_MARK[pc.state]}. ${pc.reason}`,
  );
  if (pc?.answer === 'tak')
    p(
      '**Przed rozpoczęciem przetwarzania administrator konsultuje się z Prezesem UODO** (art. 36 ust. 1 RODO). Organ ma na pisemne zalecenie do ośmiu tygodni od wpłynięcia wniosku i może ten termin przedłużyć o sześć tygodni (art. 36 ust. 2).',
    );

  p('## 8. Decyzja');
  p(
    d.state === 'zakonczona' && d.decision !== undefined
      ? `Ocena zakończona${stamp(d.decision)}.`
      : d.decision !== undefined
        ? `Decyzję o zakończeniu zapisano${stamp(d.decision)}, ale od tego czasu ocena się zmieniła albo projekt się zmienił. **Decyzja wymaga potwierdzenia.**`
        : 'Brak decyzji. Ocena nie jest zakończona.',
  );
  p(
    'Ocenę trzeba przejrzeć, gdy zmienia się ryzyko (art. 35 ust. 11 RODO). `stonekeep dpia sprawdz` pokazuje po każdej zmianie projektu, których odpowiedzi to dotyczy.',
  );

  p('## Źródła');
  p(bullets(LEGAL_NOTES).trimEnd());
  return `${out.join('\n').trimEnd()}\n`;
}

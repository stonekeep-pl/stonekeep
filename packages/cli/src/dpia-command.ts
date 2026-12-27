/**
 * `stonekeep dpia`: the pre-check, the risk analysis and the data protection impact assessment
 * (GDPR Art. 35) of the processing activities of the record.
 *
 * Works on local files only: the data map, `stonekeep.ropa.yaml`, the field policy, optionally a report
 * of `stonekeep flows`, and `stonekeep.dpia.yaml`, where the answers of people are kept. The program
 * fills in facts and asks; it never answers for a person and never judges an answer.
 *
 * Exit codes: 0 fine, 1 an answer is older than the project and has to be looked at again, 2 wrong use
 * or a broken file, 4 something is still unanswered, so the assessment cannot be closed yet.
 */
import { existsSync, readFileSync } from 'node:fs';
import { relative, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import {
  POLICY_FILENAME,
  ROPA_FILENAME,
  StonekeepError,
  collectSchemaFields,
  dpia as d,
  errorMessage,
  loadConfig,
  ownFile,
  parseJsonText,
  readDataMap,
  readPolicy,
  readRopaFile,
  stamps,
  transparency as t,
  writeFileAtomic,
  type PathReport,
  dataCategoryLabel,
} from '@stonekeep/core';
import { runGuide } from './dpia-guide.js';
import type { Io } from './index.js';
import { parseProblemPl, polishOnlyProblem } from './usage-pl.js';

const HELP = `stonekeep dpia: czy ocena skutków jest potrzebna, analiza ryzyka i ocena skutków dla ochrony danych (art. 35 RODO)

Fakty (pola, tabele, odbiorcy, przekazania, okresy) program bierze z mapy danych, rejestru czynności
i polityki pól, każdy ze źródłem. Człowieka pyta tylko o to, czego z projektu nie widać. Odpowiedzi
z rolą i datą trafiają do stonekeep.dpia.yaml. Po zmianie w projekcie program mówi, które odpowiedzi
trzeba przejrzeć jeszcze raz i dlaczego; pozostałe zostają aktualne.

Użycie:
  stonekeep dpia                                          Na terminalu: prowadzi przez pytania po kolei i zapisuje każdą
                                                          odpowiedź; w potoku i w CI: stan i następny krok
  stonekeep dpia decyduje "<rola>"                        Raz: która rola decyduje w imieniu administratora (zapis w rejestrze
                                                          czynności, controller.decisionRole); tylko ona podejmuje decyzje
  stonekeep dpia wstepna [czynność]                       Na co wskazują fakty i odpowiedzi: kryteria z art. 35 ust. 3, wykazu Prezesa UODO i WP 248
  stonekeep dpia kryterium <czynność> <kryterium|pozostale> tak|nie|nie-ustalono --role <rola>
                                                          Odpowiedź na pytanie wstępnej oceny
  stonekeep dpia potrzeba <czynność> tak|nie --role <rola> --reason "…"
                                                          Decyzja człowieka, czy przeprowadzić ocenę
  stonekeep dpia pytania <czynność>                       Fakty z projektu i pytania do człowieka
  stonekeep dpia odpowiedz <czynność> <pytanie> "<tekst>" --role <rola>
  stonekeep dpia ryzyka <czynność>                        Ryzyka dla osób zaproponowane z faktów i skala oceny
  stonekeep dpia ryzyko <czynność> <ryzyko> --prawdopodobienstwo <1-4> --waga <1-4> [--srodek "…"]...
                        --po-prawdopodobienstwo <1-4> --po-waga <1-4> --role <rola>
  stonekeep dpia ryzyko <czynność> <ryzyko> … --srodek "…" --termin <data> --odpowiada <rola>
                        --dzis-prawdopodobienstwo <1-4> --dzis-waga <1-4>
                                                          Środek jeszcze nie działa: osobno ocena na dziś i po wdrożeniu
  stonekeep dpia ryzyko <czynność> <ryzyko> --nie-dotyczy --reason "…" --role <rola>
  stonekeep dpia ryzyko <czynność> --dodaj "<nazwa>" --skutek "<co może spotkać osobę>" … --role <rola>
  stonekeep dpia ryzyko <czynność> --innych-nie-ma --role <rola>
                                                          Innych ryzyk dla osób, niż wymienione, nie ma
  stonekeep dpia ryzyko <czynność> <ryzyko> --wykonano <nr> --role <rola>
                                                          Środek z terminem już działa
  stonekeep dpia ryzyko <czynność> <własne ryzyko> --usun --reason "…" --role <rola>
                                                          Własne ryzyko wychodzi z analizy; powód zostaje w dokumencie
  stonekeep dpia przeglad <czynność> --do <data> [--skala tak|nie --uzycie tak|nie --dostawca tak|nie
                        --odstepstwo tak|nie] --role <rola>
                                                          Dzień następnego przeglądu (art. 35 ust. 11). Po terminie: cztery
                                                          pytania o to, czego program nie widzi (liczba osób, nowe użycie
                                                          danych, nowy dostawca, odstępstwo od oceny)
  stonekeep dpia iod <czynność> "<zalecenia inspektora>" --role <rola>     (albo --brak-iod)
  stonekeep dpia stanowisko <czynność> tak|czesciowo|nie --role <rola> [--reason "…"]
                                                          Czy administrator przyjmuje zalecenia inspektora; „czesciowo”
                                                          i „nie” z powodem
  stonekeep dpia konsultacje <czynność> tak|nie|nie-ustalono --role <rola> --reason "…"
                                                          Czy po środkach pozostaje wysokie ryzyko (art. 36)
  stonekeep dpia potwierdz <czynność> <co>... --role <rola>
                                                          Po zmianie w projekcie: odpowiedź nadal aktualna
  stonekeep dpia potwierdz <czynność> rejestr:usunieta:<tabela> --reason "…" --role <rola>
                                                          Tabela wyszła z czynności: co się z nią stało
  stonekeep dpia zakoncz <czynność> --role <rola>         Decyzja o zakończeniu; kod 4, gdy czegoś brakuje
  stonekeep dpia dokument <czynność> [--format md|html] [-o <plik>]
  stonekeep dpia sprawdz [czynność] [--tylko-zmiany] [--json]
                                                          Dla CI: kod 1, gdy odpowiedź jest starsza niż projekt; kod 4, gdy czegoś brakuje
  stonekeep dpia przenies <stara> <nowa> --role <rola>    Po podziale czynności: przenieś odpowiedzi do sprawdzenia
  stonekeep dpia usun <czynność>                          Usuń ocenę czynności, której nie ma już w rejestrze

Opcje wspólne:
      --projekt <folder>  Folder projektu (domyślnie bieżący)
  -d, --datamap <plik>    Mapa danych (domyślnie z ustawień projektu: stonekeep-datamap.json)
      --rejestr <plik>    Rejestr czynności (domyślnie stonekeep.ropa.yaml)
      --polityka <plik>   Polityka pól (domyślnie stonekeep.policy.yaml, jeśli jest)
      --oceny <plik>      Plik z odpowiedziami (domyślnie stonekeep.dpia.yaml)
      --drogi <plik>      Raport \`stonekeep flows --format json\`: drogi danych w kodzie jako fakty
      --date <data>       Dzień odpowiedzi albo dokumentu (domyślnie dziś, strefa Europe/Warsaw)
      --uwaga "…"         Uwaga do odpowiedzi na pytanie wstępnej oceny
      --termin <data>     Po --srodek: środek jeszcze nie działa, ma działać do tego dnia
      --odpowiada <rola>  Po --srodek: kto odpowiada za ten środek (razem z --termin)
      --json              Wynik maszynowy (wstepna, sprawdz)

Rola w --role to rola (np. właściciel sklepu, kierownik apteki), nie nazwisko i nie adres e-mail.
Decyzje (potrzeba, stanowisko, konsultacje, zakoncz) podejmuje tylko rola zapisana w rejestrze czynności
(stonekeep dpia decyduje). Inspektor ochrony danych doradza (iod); decyzji w jego roli, jakkolwiek
zapisanej, program nie przyjmuje. Żaden wpis nie ma daty późniejszej niż dzień polecenia, a decyzja nie
jest starsza niż odpowiedzi, których dotyczy. Odcisk „covers” w pliku to nie podpis: kto co wpisał, dowodzi historia repozytorium.
Wynik wstępnej oceny to wskazanie, nie rozstrzygnięcie prawne. Dokument jest projektem dla człowieka:
Stonekeep nie ocenia, czy odpowiedzi są słuszne, i nie stwierdza zgodności z RODO.
`;

const OPTIONS = {
  projekt: { type: 'string' },
  datamap: { type: 'string', short: 'd' },
  rejestr: { type: 'string' },
  polityka: { type: 'string' },
  oceny: { type: 'string' },
  drogi: { type: 'string' },
  date: { type: 'string' },
  role: { type: 'string' },
  reason: { type: 'string' },
  uwaga: { type: 'string' },
  prawdopodobienstwo: { type: 'string' },
  waga: { type: 'string' },
  srodek: { type: 'string', multiple: true },
  termin: { type: 'string', multiple: true },
  odpowiada: { type: 'string', multiple: true },
  wykonano: { type: 'string' },
  do: { type: 'string' },
  skala: { type: 'string' },
  uzycie: { type: 'string' },
  dostawca: { type: 'string' },
  odstepstwo: { type: 'string' },
  'dzis-prawdopodobienstwo': { type: 'string' },
  'dzis-waga': { type: 'string' },
  'innych-nie-ma': { type: 'boolean', default: false },
  'po-prawdopodobienstwo': { type: 'string' },
  'po-waga': { type: 'string' },
  'nie-dotyczy': { type: 'boolean', default: false },
  usun: { type: 'boolean', default: false },
  dodaj: { type: 'string' },
  skutek: { type: 'string' },
  'brak-iod': { type: 'boolean', default: false },
  'tylko-zmiany': { type: 'boolean', default: false },
  format: { type: 'string' },
  out: { type: 'string', short: 'o' },
  json: { type: 'boolean', default: false },
  lang: { type: 'string' },
  help: { type: 'boolean', short: 'h', default: false },
} as const;

function parse(args: readonly string[]) {
  return parseArgs({
    args: [...args],
    allowPositionals: true,
    strict: true,
    options: OPTIONS,
    tokens: true,
  });
}

interface Ctx {
  io: Io;
  root: string;
  path: string;
  today: string;
  values: ReturnType<typeof parse>['values'];
  tokens: ReturnType<typeof parse>['tokens'];
}

/** `--srodek "…" --termin 2027-03-01 --odpowiada IOD`: a deadline and a role belong to the measure before them. */
function measuresOf(c: Ctx): d.StoredMeasure[] | undefined {
  const out: { text: string; due?: string; owner?: string }[] = [];
  for (const token of c.tokens) {
    if (token.kind !== 'option') continue;
    const value = token.value ?? '';
    if (token.name === 'srodek') out.push({ text: value });
    if (token.name !== 'termin' && token.name !== 'odpowiada') continue;
    const last = out[out.length - 1];
    if (last === undefined)
      throw new StonekeepError(
        'CONFIG',
        `--${token.name} dotyczy środka: podaj go po --srodek "…".`,
      );
    if (token.name === 'termin') last.due = t.checkDate(value, '--termin');
    else last.owner = t.checkRole(value);
  }
  return out.length === 0
    ? undefined
    : out.map((m): d.StoredMeasure => {
        if (m.due === undefined && m.owner === undefined) return m.text;
        if (m.due === undefined || m.owner === undefined)
          throw new StonekeepError(
            'CONFIG',
            `Środek „${m.text}”, który jeszcze nie działa, potrzebuje terminu i roli, która za niego odpowiada: --termin <data> --odpowiada <rola>.`,
          );
        return { text: m.text, owner: m.owner, due: m.due };
      });
}

const usage = (text: string): never => {
  throw new StonekeepError('CONFIG', `Użycie: stonekeep dpia ${text}`);
};
const shown = (c: Ctx, p: string): string => (relative(c.io.cwd, p) || p).replace(/\\/g, '/');

function readPaths(c: Ctx): PathReport | undefined {
  const file = c.values.drogi;
  if (file === undefined) return undefined;
  const path = resolve(c.io.cwd, file);
  if (!existsSync(path)) throw new StonekeepError('CONFIG', `Nie znaleziono pliku: ${file}`);
  let json: unknown;
  try {
    json = parseJsonText(readFileSync(path, 'utf8'));
  } catch (error) {
    throw new StonekeepError('CONFIG', `Nie można odczytać ${file}: ${errorMessage(error)}`);
  }
  const report = json as Partial<PathReport> | null;
  if (report?.kind !== 'possible_paths' || !Array.isArray(report.findings))
    throw new StonekeepError(
      'CONFIG',
      `${file} to nie raport dróg danych. Utwórz go: stonekeep flows --format json > ${file}`,
    );
  return report as PathReport;
}

/** Foreign keys of the schemas of the project. None when the schemas cannot be read in a short time. */
function readLinks(config: ReturnType<typeof loadConfig>): { from: string; to: string }[] {
  try {
    return collectSchemaFields(config, { ms: 20_000 }).fields.flatMap((f) =>
      f.references === undefined ? [] : [{ from: f.entity, to: f.references }],
    );
  } catch {
    return [];
  }
}

/** The record of processing of the project; without it there is nothing to assess. */
function recordPath(c: Ctx): string {
  const v = c.values;
  const ropaPath =
    v.rejestr !== undefined ? resolve(c.io.cwd, v.rejestr) : resolve(c.root, ROPA_FILENAME);
  if (!existsSync(ropaPath))
    throw new StonekeepError(
      'CONFIG',
      `Nie znaleziono rejestru czynności: ${shown(c, ropaPath)}. Ocena dotyczy czynności z rejestru; zacznij od \`stonekeep ropa --init --lang pl\`.`,
    );
  return ropaPath;
}

function load(c: Ctx, withLinks = false) {
  const v = c.values;
  const config = loadConfig(c.root, {
    datamapPath: v.datamap !== undefined ? resolve(c.io.cwd, v.datamap) : undefined,
  });
  const ropaPath = recordPath(c);
  const policyPath =
    v.polityka !== undefined ? resolve(c.io.cwd, v.polityka) : resolve(c.root, POLICY_FILENAME);
  if (v.polityka !== undefined && !existsSync(policyPath))
    throw new StonekeepError('CONFIG', `Nie znaleziono pliku: ${v.polityka}`);
  const paths = readPaths(c);
  const project = d.gatherFacts({
    map: readDataMap(config.datamapPath),
    ropa: readRopaFile(ropaPath),
    policy: existsSync(policyPath) ? readPolicy(policyPath) : undefined,
    paths,
    links: withLinks ? readLinks(config) : undefined,
    // only a report is compared with the code: without one nothing is hashed
    code: paths === undefined ? undefined : d.codePrint(config.root, config.exclude),
  });
  const { file, text } = d.readDpia(c.path);
  return { project, file, text, ropaPath, statuses: d.assess(project, file, c.today) };
}

type Loaded = ReturnType<typeof load>;

function one(c: Ctx, loaded: Loaded, id: string | undefined, usageText: string) {
  if (id === undefined) return usage(usageText);
  const status = loaded.statuses.find((s) => s.id === id);
  if (status?.facts === undefined)
    throw new StonekeepError(
      'CONFIG',
      `W rejestrze nie ma czynności „${id}”. Czynności: ${loaded.project.activities.map((a) => a.id).join(', ')}.`,
    );
  return { status, facts: status.facts, assessment: status.assessment ?? d.emptyAssessment() };
}

const who = (c: Ctx): d.Who => ({ by: t.checkRole(c.values.role), on: c.today });

function save(c: Ctx, loaded: Loaded, id: string, assessment: d.Assessment | undefined): void {
  writeFileAtomic(c.path, d.withAssessment(loaded.text, id, assessment));
}

const answerOf = (value: string | undefined, allowed: readonly string[], what: string): string => {
  if (value === undefined || !allowed.includes(value))
    throw new StonekeepError('CONFIG', `${what}: wpisz ${allowed.join(', ')}.`);
  return value;
};

function level(value: string | undefined, flag: string): d.RiskLevel | undefined {
  if (value === undefined) return undefined;
  if (!/^[1-4]$/.test(value))
    throw new StonekeepError('CONFIG', `${flag} to liczba od 1 do 4, a jest „${value}”.`);
  return Number(value) as d.RiskLevel;
}

const MARK: Readonly<Record<d.ItemState, string>> = {
  ok: ' ',
  brak: '?',
  nieaktualne: '!',
  'do-potwierdzenia': '~',
};

// ---------------------------------------------------------------------------

function cmdScreening(c: Ctx, args: readonly string[]): number {
  const loaded = load(c);
  const list = loaded.statuses.filter(
    (s) => s.facts !== undefined && (args[0] === undefined || s.id === args[0]),
  );
  if (args[0] !== undefined) one(c, loaded, args[0], 'wstepna [czynność]');
  if (c.values.json) {
    c.io.stdout(
      `${JSON.stringify(
        list.map((s) => ({
          activity: s.id,
          outcome: s.screening?.outcome,
          reason: s.screening?.reason,
          indicated: s.screening?.indicated,
          unanswered: s.screening?.unanswered,
          decision: s.assessment?.screening.decision?.answer ?? null,
        })),
        null,
        2,
      )}\n`,
    );
    return 0;
  }
  const out: string[] = [];
  for (const s of list) {
    const r = s.screening;
    if (r === undefined) continue;
    out.push(`${s.id}: ${s.name}`, `  Wstępna ocena: ${d.OUTCOME_PL[r.outcome]} (${r.reason}).`);
    const need = s.assessment?.screening.decision;
    out.push(
      need === undefined
        ? '  Decyzja człowieka: brak.'
        : `  Decyzja człowieka: ${need.answer} (${need.by}, ${need.on}).`,
    );
    if (args[0] === undefined) continue;
    out.push('', '  Pytania (tak z faktów projektu albo odpowiedź człowieka):');
    for (const q of r.questions) {
      out.push(
        `  [${q.state === 'brak' ? ' ? ' : q.state}] ${q.question.id}: ${q.question.text}`,
        `        ${q.basis}`,
      );
      if (q.hint !== undefined) out.push(`        wskazówka: ${q.hint}`);
    }
    out.push('', '  Spełnione kryteria:');
    const met = r.criteria.filter((x) => x.state === 'tak');
    if (met.length === 0) out.push('    żadne');
    for (const m of met)
      out.push(
        `    ${d.SOURCE_NAMES[m.criterion.source]}, ${m.criterion.source === 'art35' ? 'lit.' : 'nr'} ${m.criterion.no}: ${m.criterion.title}${m.criterion.approximate === true ? ' (pytanie jest szersze niż kryterium: przeczytaj je w źródle)' : ''}`,
      );
    out.push(
      '',
      `  Odpowiedź: stonekeep dpia kryterium ${s.id} <kryterium|pozostale> tak|nie|nie-ustalono --role <rola>`,
      `  Decyzja:   stonekeep dpia potrzeba ${s.id} tak|nie --role <rola> --reason "…"`,
    );
  }
  out.push(
    '',
    'To wskazanie, nie rozstrzygnięcie prawne. Wykaz Prezesa UODO: co do zasady dwa kryteria wymagają oceny, a administrator może uznać, że wystarcza jedno.',
  );
  c.io.stdout(`${out.join('\n')}\n`);
  return 0;
}

function cmdCriterion(c: Ctx, args: readonly string[]): number {
  const text = 'kryterium <czynność> <kryterium|pozostale> tak|nie|nie-ustalono --role <rola>';
  if (args.length !== 3) usage(text);
  const loaded = load(c);
  const { facts, assessment } = one(c, loaded, args[0], text);
  const answer = answerOf(args[2], d.SCREENING_ANSWERS, 'Odpowiedź') as d.ScreeningAnswer;
  const result = d.answerScreening(
    assessment,
    facts,
    args[1] ?? '',
    answer,
    who(c),
    c.values.uwaga,
  );
  save(c, loaded, facts.id, result.assessment);
  const after = d.screen(facts, result.assessment.screening.answers);
  c.io.stdout(
    `Zapisano odpowiedź „${answer.replace('-', ' ')}” dla: ${result.answered.join(', ') || 'żadnego pytania (wszystkie mają już odpowiedź)'}.\n` +
      `Wstępna ocena czynności ${facts.id}: ${d.OUTCOME_PL[after.outcome]} (${after.reason}).\n`,
  );
  return 0;
}

function cmdNeed(c: Ctx, args: readonly string[]): number {
  const text = 'potrzeba <czynność> tak|nie --role <rola> --reason "…"';
  if (args.length !== 2) usage(text);
  const loaded = load(c);
  const { facts, assessment, status } = one(c, loaded, args[0], text);
  const answer = answerOf(args[1], ['tak', 'nie'], 'Decyzja') as 'tak' | 'nie';
  save(c, loaded, facts.id, d.decideNeed(assessment, facts, answer, c.values.reason, who(c)));
  c.io.stdout(
    `Zapisano decyzję: oceny skutków dla czynności ${facts.id} ${answer === 'tak' ? 'przeprowadzamy' : 'nie przeprowadzamy'}.\n`,
  );
  if (answer === 'nie' && status.screening?.outcome === 'wskazuje')
    c.io.stderr(
      'uwaga: wstępna ocena wskazuje na potrzebę oceny skutków. Decyzja należy do administratora; WP 248 zaleca zapisać powody i stanowisko inspektora.\n',
    );
  if (answer === 'nie' && status.screening?.outcome === 'brak-odpowiedzi')
    c.io.stderr(
      `uwaga: decyzja zapadła, choć część pytań nie ma odpowiedzi (${status.screening.unanswered.join(', ')}).\n`,
    );
  if (answer === 'tak') c.io.stdout(`Co dalej: stonekeep dpia pytania ${facts.id}\n`);
  return 0;
}

function cmdQuestions(c: Ctx, args: readonly string[]): number {
  const loaded = load(c);
  const { status, facts, assessment } = one(c, loaded, args[0], 'pytania <czynność>');
  const screened = d.screenedOf(d.screen(facts, assessment.screening.answers), assessment);
  const doc = d.buildDocument(loaded.project, status, c.today);
  const out: string[] = [
    `${facts.id}: ${facts.name}`,
    '',
    'Fakty z projektu (program je wpisuje sam):',
  ];
  for (const f of doc.facts)
    out.push(`  ${f.label}: ${f.values.length > 0 ? f.values.join('; ') : 'brak'}  [${f.source}]`);
  out.push('', 'Pytania do człowieka:');
  for (const q of d.QUESTIONS) {
    const item = status.items.find((i) => i.key === q.id);
    if (item === undefined && q.when !== undefined && !q.when(facts, screened)) continue;
    const state = item?.state ?? 'brak';
    out.push(
      `  [${MARK[state]}] ${q.id}: ${q.title} (${q.legal})`,
      `        ${q.ask}`,
      ...(item?.by !== undefined ? [`        odpowiedź: ${item.by}, ${item.on ?? ''}`] : []),
      ...(state !== 'ok' && state !== 'brak' ? (item?.why.map((w) => `        ! ${w}`) ?? []) : []),
    );
  }
  out.push(
    '',
    `Odpowiedź: stonekeep dpia odpowiedz ${facts.id} <pytanie> "<tekst>" --role <rola>`,
    `Ryzyka:    stonekeep dpia ryzyka ${facts.id}`,
    'Znaki: [ ] aktualne, [?] brak odpowiedzi, [!] do ponownego przejrzenia, [~] do potwierdzenia.',
  );
  c.io.stdout(`${out.join('\n')}\n`);
  return 0;
}

function cmdAnswer(c: Ctx, args: readonly string[]): number {
  const text = 'odpowiedz <czynność> <pytanie> "<tekst>" --role <rola>';
  if (args.length !== 3) usage(text);
  const loaded = load(c);
  const { facts, assessment } = one(c, loaded, args[0], text);
  save(c, loaded, facts.id, d.answerQuestion(assessment, facts, args[1] ?? '', args[2], who(c)));
  c.io.stdout(`Zapisano odpowiedź na pytanie „${args[1]}” dla czynności ${facts.id}.\n`);
  return 0;
}

function cmdRisks(c: Ctx, args: readonly string[]): number {
  const loaded = load(c);
  const { facts, assessment } = one(c, loaded, args[0], 'ryzyka <czynność>');
  // the list shows what the facts suggest also before anybody decided to assess
  const started = assessment;
  const status = d
    .assess(loaded.project, {
      version: 1,
      assessments: {
        ...loaded.file.assessments,
        [facts.id]: {
          ...started,
          screening: {
            ...started.screening,
            decision: started.screening.decision ?? {
              answer: 'tak',
              reason: '-',
              by: '-',
              on: c.today,
              indicated: [],
            },
          },
        },
      },
    })
    .find((s) => s.id === facts.id);
  const out: string[] = [
    `${facts.id}: ${facts.name}`,
    '',
    'Ryzyka dla osób. Program proponuje je z faktów; prawdopodobieństwo i wagę wybiera człowiek.',
    '',
  ];
  for (const r of status?.risks ?? []) {
    out.push(
      `[${MARK[r.item.state]}] ${r.id}: ${r.title}`,
      `      Co może spotkać osobę: ${r.harm}`,
    );
    for (const e of r.suggestion?.evidence ?? []) out.push(`      fakt: ${e}`);
    const s = r.stored;
    if (s?.notApplicable !== undefined)
      out.push(`      ocena (${s.by}, ${s.on}): nie występuje. ${s.notApplicable}`);
    else if (s?.likelihood !== undefined)
      out.push(
        `      ocena (${s.by}, ${s.on}): przed środkami ${s.likelihood}/${s.severity ?? '?'}, ${s.nowLikelihood !== undefined ? `dziś ${s.nowLikelihood}/${s.nowSeverity ?? '?'}, po wdrożeniu` : 'po środkach'} ${s.residualLikelihood ?? '?'}/${s.residualSeverity ?? '?'} (prawdopodobieństwo/waga); środki: ${s.measures.map((m, i) => `${i + 1}. ${d.measureText(m)}${d.measurePlanned(m) ? ` (jeszcze nie działa, do ${m.due}, ${m.owner})` : ''}`).join('; ') || 'żadnych'}`,
      );
    if (r.item.state === 'nieaktualne') for (const w of r.item.why) out.push(`      ! ${w}`);
  }
  out.push('', 'Skala (ta sama w dokumencie):');
  for (const n of d.LEVELS)
    out.push(`  ${n}  prawdopodobieństwo ${d.LIKELIHOOD_PL[n]}`, `     waga ${d.SEVERITY_PL[n]}`);
  out.push(
    '',
    `Ocena:        stonekeep dpia ryzyko ${facts.id} <ryzyko> --prawdopodobienstwo <1-4> --waga <1-4> --srodek "…" --po-prawdopodobienstwo <1-4> --po-waga <1-4> --role <rola>`,
    `Nie dotyczy:  stonekeep dpia ryzyko ${facts.id} <ryzyko> --nie-dotyczy --reason "…" --role <rola>`,
    `Własne:       stonekeep dpia ryzyko ${facts.id} --dodaj "<nazwa>" --skutek "…" (i ocena jak wyżej)`,
    `Innych nie ma: stonekeep dpia ryzyko ${facts.id} --innych-nie-ma --role <rola>`,
  );
  c.io.stdout(`${out.join('\n')}\n`);
  return 0;
}

function cmdRisk(c: Ctx, args: readonly string[]): number {
  const text = 'ryzyko <czynność> <ryzyko> --prawdopodobienstwo <1-4> --waga <1-4> … --role <rola>';
  const v = c.values;
  const alone = v.dodaj !== undefined || v['innych-nie-ma'];
  if (args.length !== (alone ? 1 : 2)) usage(text);
  const loaded = load(c);
  const { facts, assessment } = one(c, loaded, args[0], text);
  if (v['innych-nie-ma']) {
    save(c, loaded, facts.id, d.noOtherRisks(assessment, facts, who(c)));
    c.io.stdout(`Zapisano: innych ryzyk dla osób w czynności ${facts.id} nie ma.\n`);
    return 0;
  }
  const id = v.dodaj !== undefined ? d.ownRiskId(assessment) : (args[1] ?? '');
  if (v.usun) {
    save(c, loaded, facts.id, d.removeRisk(assessment, facts, id, v.reason, who(c)));
    c.io.stdout(
      `Usunięto ryzyko „${id}” z analizy czynności ${facts.id}; powód zostaje w pliku i w dokumencie. Zalecenia inspektora, odpowiedź o art. 36 i zakończenie dotyczyły stanu sprzed tej zmiany: stonekeep dpia sprawdz ${facts.id}\n`,
    );
    return 0;
  }
  const nowLikelihood = level(v['dzis-prawdopodobienstwo'], '--dzis-prawdopodobienstwo');
  const nowSeverity = level(v['dzis-waga'], '--dzis-waga');
  if (v.wykonano !== undefined) {
    if (!/^[1-9]\d?$/.test(v.wykonano))
      throw new StonekeepError('CONFIG', `--wykonano to numer środka, a jest „${v.wykonano}”.`);
    t.checkRole(v.role);
    save(
      c,
      loaded,
      facts.id,
      d.measureDone(
        assessment,
        id,
        Number(v.wykonano),
        nowLikelihood !== undefined && nowSeverity !== undefined
          ? { likelihood: nowLikelihood, severity: nowSeverity }
          : undefined,
      ),
    );
    c.io.stdout(
      `Zapisano: środek ${v.wykonano} ryzyka „${id}” działa. Odpowiedź o art. 36 i decyzja o zakończeniu opierały się na stanie sprzed tej zmiany: stonekeep dpia sprawdz ${facts.id}\n`,
    );
    return 0;
  }
  const next = d.assessRisk(
    assessment,
    facts,
    id,
    {
      title: v.dodaj,
      harm: v.skutek,
      likelihood: level(v.prawdopodobienstwo, '--prawdopodobienstwo'),
      severity: level(v.waga, '--waga'),
      measures: measuresOf(c),
      residualLikelihood: level(v['po-prawdopodobienstwo'], '--po-prawdopodobienstwo'),
      residualSeverity: level(v['po-waga'], '--po-waga'),
      nowLikelihood,
      nowSeverity,
      notApplicable: v['nie-dotyczy'] ? (v.reason ?? '') : undefined,
    },
    who(c),
  );
  save(c, loaded, facts.id, next);
  const risk = next.risks[id];
  c.io.stdout(
    risk?.notApplicable !== undefined
      ? `Zapisano: ryzyko „${id}” nie występuje w czynności ${facts.id}.\n`
      : `Zapisano ocenę ryzyka „${id}” w czynności ${facts.id}.\n`,
  );
  const today = risk === undefined ? undefined : d.valuesToday(risk);
  if (today !== undefined && d.pointsToHighResidual(today.likelihood, today.severity))
    c.io.stdout(
      `Na dziś obie wartości są co najmniej 3: dokument pokaże to przy pytaniu o konsultacje z organem (art. 36). Rozstrzyga człowiek: stonekeep dpia konsultacje ${facts.id} …\n`,
    );
  else if (today !== undefined && d.severeResidual(today.severity))
    c.io.stdout(
      `Na dziś waga wynosi 4: dokument pokaże to przy pytaniu o konsultacje z organem (art. 36), także przy małym prawdopodobieństwie.\n`,
    );
  return 0;
}

function cmdDpo(c: Ctx, args: readonly string[]): number {
  const text = 'iod <czynność> "<zalecenia inspektora>" --role <rola>   (albo --brak-iod)';
  if (args.length < 1 || args.length > 2) usage(text);
  const loaded = load(c);
  const { facts, assessment } = one(c, loaded, args[0], text);
  const next = d.setDpo(
    assessment,
    facts,
    { opinion: args[1], none: c.values['brak-iod'] },
    who(c),
  );
  save(c, loaded, facts.id, next);
  c.io.stdout(`Zapisano konsultację z inspektorem dla czynności ${facts.id}.\n`);
  if (!c.values['brak-iod']) {
    c.io.stdout(
      `Co dalej: administrator zapisuje, czy przyjmuje zalecenia: stonekeep dpia stanowisko ${facts.id} tak|czesciowo|nie --role <rola> [--reason "…"]\n`,
    );
    const again = d.assess(loaded.project, {
      version: 1,
      assessments: { ...loaded.file.assessments, [facts.id]: next },
    });
    const wrote = again.find((s) => s.id === facts.id)?.dpoAlsoWrote ?? [];
    if (wrote.length > 0)
      c.io.stderr(
        `uwaga: ta sama rola wpisała też: ${wrote.join(', ')}. Inspektor nie powinien opiniować własnej pracy (art. 38 ust. 6 RODO); dokument to pokaże.\n`,
      );
  }
  return 0;
}

function cmdResponse(c: Ctx, args: readonly string[]): number {
  const text = 'stanowisko <czynność> tak|czesciowo|nie --role <rola> [--reason "…"]';
  if (args.length !== 2) usage(text);
  const loaded = load(c);
  const { facts, assessment } = one(c, loaded, args[0], text);
  const answer = answerOf(
    args[1] === 'częściowo' ? 'czesciowo' : args[1],
    d.RESPONSES,
    'Odpowiedź',
  ) as d.DpoResponse;
  save(c, loaded, facts.id, d.respondToDpo(assessment, facts, answer, c.values.reason, who(c)));
  c.io.stdout(
    `Zapisano: administrator ${answer === 'tak' ? 'przyjmuje' : answer === 'nie' ? 'nie przyjmuje' : 'przyjmuje częściowo'} zalecenia inspektora dla czynności ${facts.id}.\n`,
  );
  return 0;
}

function cmdConsultation(c: Ctx, args: readonly string[]): number {
  const text = 'konsultacje <czynność> tak|nie|nie-ustalono --role <rola> --reason "…"';
  if (args.length !== 2) usage(text);
  const loaded = load(c);
  const { facts, assessment, status } = one(c, loaded, args[0], text);
  const answer = answerOf(args[1], d.SCREENING_ANSWERS, 'Odpowiedź') as d.ScreeningAnswer;
  save(
    c,
    loaded,
    facts.id,
    d.setPriorConsultation(assessment, facts, answer, c.values.reason, who(c)),
  );
  c.io.stdout(
    `Zapisano odpowiedź „${answer.replace('-', ' ')}” na pytanie o wysokie ryzyko po środkach (art. 36).\n`,
  );
  const today = status.risks.flatMap((r) => {
    const v = r.stored === undefined ? undefined : d.valuesToday(r.stored);
    return v === undefined || r.stored?.notApplicable !== undefined ? [] : [{ id: r.id, ...v }];
  });
  const high = today.filter((r) => d.pointsToHighResidual(r.likelihood, r.severity));
  const severe = today.filter((r) => d.severeResidual(r.severity) && !high.includes(r));
  if (answer === 'nie' && high.length + severe.length > 0)
    c.io.stderr(
      `uwaga: dokument pokaże obok tej odpowiedzi oceny na dziś: obie wartości co najmniej 3 (${high.map((r) => r.id).join(', ') || 'żadne'}), waga 4 (${severe.map((r) => r.id).join(', ') || 'żadne'}).\n`,
    );
  if (answer === 'tak')
    c.io.stdout(
      'Przed rozpoczęciem przetwarzania administrator konsultuje się z Prezesem UODO (art. 36 ust. 1 RODO).\n',
    );
  return 0;
}

function cmdConfirm(c: Ctx, args: readonly string[]): number {
  const text = 'potwierdz <czynność> <co>... --role <rola>';
  if (args.length < 2) usage(text);
  const loaded = load(c);
  const { facts, status } = one(c, loaded, args[0], text);
  let { assessment } = one(c, loaded, args[0], text);
  const stamp = who(c);
  for (const key of args.slice(1)) {
    if (key === 'decyzja')
      throw new StonekeepError(
        'CONFIG',
        `Decyzję o zakończeniu potwierdza: stonekeep dpia zakoncz ${facts.id} --role <rola>`,
      );
    if (!status.items.some((i) => i.key === key))
      throw new StonekeepError(
        'CONFIG',
        `Nie ma części „${key}”. Części tej oceny: ${status.items
          .filter(
            (i) =>
              (i.group !== 'rejestr' || i.key.startsWith('rejestr:usunieta:')) &&
              i.key !== 'decyzja',
          )
          .map((i) => i.key)
          .join(', ')}.`,
      );
    assessment = d.confirm(assessment, facts, key, stamp, c.values.reason);
  }
  save(c, loaded, facts.id, assessment);
  c.io.stdout(
    `Potwierdzono dla obecnego stanu projektu: ${args.slice(1).join(', ')} (${stamp.by}, ${stamp.on}).\n`,
  );
  return 0;
}

function cmdClose(c: Ctx, args: readonly string[]): number {
  const loaded = load(c, true);
  const { facts, assessment, status } = one(c, loaded, args[0], 'zakoncz <czynność> --role <rola>');
  const stamp = who(c);
  try {
    save(c, loaded, facts.id, d.close(assessment, status, stamp));
  } catch (error) {
    if (!(error instanceof d.NotClosable)) throw error;
    c.io.stderr(`${error.message}\n`);
    return 4;
  }
  const planned = status.openMeasures;
  c.io.stdout(
    planned.length === 0
      ? `Ocena skutków czynności ${facts.id} zakończona (${stamp.by}, ${stamp.on}).\n`
      : `Ocena skutków czynności ${facts.id} zakończona warunkowo (${stamp.by}, ${stamp.on}): środki w toku (${planned.length}) mają zacząć działać do ${
          planned
            .map((m) => m.due)
            .sort()
            .pop() ?? ''
        }. Do tego dnia obowiązują wartości ryzyka na dziś.\n`,
  );
  if (assessment.priorConsultation?.answer === 'tak')
    c.io.stdout(
      'Pozostaje wysokie ryzyko: przed rozpoczęciem przetwarzania potrzebna jest konsultacja z Prezesem UODO (art. 36 ust. 1 RODO).\n',
    );
  return 0;
}

function cmdReview(c: Ctx, args: readonly string[]): number {
  const text =
    'przeglad <czynność> --do <data> [--skala tak|nie --uzycie tak|nie --dostawca tak|nie --odstepstwo tak|nie] --role <rola>';
  if (args.length !== 1) usage(text);
  const v = c.values;
  const until = v.do ?? usage(text);
  const loaded = load(c);
  const { facts, assessment, status } = one(c, loaded, args[0], text);
  const topic = (value: string | undefined, flag: string): 'tak' | 'nie' | undefined =>
    value === undefined ? undefined : (answerOf(value, ['tak', 'nie'], flag) as 'tak' | 'nie');
  const changes = {
    skala: topic(v.skala, '--skala'),
    uzycie: topic(v.uzycie, '--uzycie'),
    dostawca: topic(v.dostawca, '--dostawca'),
    odstepstwo: topic(v.odstepstwo, '--odstepstwo'),
  };
  const given = Object.fromEntries(Object.entries(changes).filter(([, x]) => x !== undefined));
  const next = d.setReview(
    assessment,
    status,
    t.checkDate(until, '--do'),
    Object.keys(given).length === 0 ? undefined : given,
    who(c),
  );
  save(c, loaded, facts.id, next);
  c.io.stdout(`Następny przegląd oceny czynności ${facts.id}: do ${next.review?.until ?? ''}.\n`);
  const open = next.review?.open ?? [];
  if (open.length > 0)
    c.io.stdout(
      `Do ponownego przejrzenia po tym, co zgłoszono: ${open.join(', ')}. Szczegóły: stonekeep dpia sprawdz ${facts.id}\n`,
    );
  return 0;
}

async function cmdDocument(c: Ctx, args: readonly string[]): Promise<number> {
  const loaded = load(c, true);
  const id = args[0] ?? usage('dokument <czynność> [--format md|html] [-o <plik>]');
  const status = loaded.statuses.find((s) => s.id === id);
  if (status === undefined) one(c, loaded, id, '');
  const out = c.values.out;
  const format = c.values.format ?? (out?.toLowerCase().endsWith('.html') ? 'html' : 'md');
  if (format !== 'md' && format !== 'html')
    throw new StonekeepError('CONFIG', `Nieznany --format „${format}”. Dozwolone: md, html.`);
  const doc = d.buildDocument(loaded.project, status as d.ActivityStatus, c.today);
  let text: string;
  if (format === 'md') text = d.renderDpiaMarkdown(doc);
  else {
    const { renderDpiaHtml } = await import('@stonekeep/connectors');
    text = renderDpiaHtml(doc, {
      scaleIntro: d.SCALE_INTRO,
      likelihood: d.LIKELIHOOD_PL,
      severity: d.SEVERITY_PL,
      highNote: d.HIGH_NOTE,
      disclaimer: d.DISCLAIMER,
      reviewNote: d.REVIEW_NOTE.replace(/`/g, ''),
      annexTitle: d.ANNEX_TITLE,
      sources: d.LEGAL_NOTES,
    });
  }
  if (out !== undefined) {
    const path = resolve(c.io.cwd, out);
    writeFileAtomic(path, text);
    c.io.stdout(`Zapisano ${shown(c, path)}. Stan: ${doc.stateWord}.\n`);
  } else c.io.stdout(text);
  if (doc.conditionalUntil !== undefined)
    c.io.stderr(
      `uwaga: ocena jest zakończona warunkowo: środki w toku mają zacząć działać do ${doc.conditionalUntil}.\n`,
    );
  if (doc.state !== 'zakonczona' && doc.state !== 'niepotrzebna')
    c.io.stderr(
      `uwaga: to nie jest zakończona ocena (${doc.stateWord.toLowerCase()}). Otwarte: ${doc.open.length}, do przejrzenia: ${doc.outdated.length}.\n`,
    );
  return 0;
}

const STATE_LINE: Readonly<Record<d.AssessmentState, string>> = {
  'przed-decyzja': 'czeka na decyzję człowieka, czy przeprowadzić ocenę',
  niepotrzebna: 'oceny nie przeprowadzamy (decyzja aktualna)',
  robocza: 'wersja robocza: brakuje odpowiedzi',
  'do-przejrzenia': 'DO PONOWNEGO PRZEJRZENIA',
  zakonczona: 'zakończona, aktualna',
  'bez-czynnosci': 'DO PONOWNEGO PRZEJRZENIA: czynności nie ma już w rejestrze',
};

function cmdCheck(c: Ctx, args: readonly string[]): number {
  const loaded = load(c, true);
  const list = loaded.statuses.filter((s) => args[0] === undefined || s.id === args[0]);
  if (args[0] !== undefined && list.length === 0) one(c, loaded, args[0], 'sprawdz [czynność]');
  const old = (i: d.StatusItem): boolean =>
    i.state === 'nieaktualne' || i.state === 'do-potwierdzenia';
  const changed = list.filter((s) => s.items.some(old));
  const open = list.filter((s) => !s.items.some(old) && s.items.some((i) => i.state === 'brak'));
  // personal data that no activity names is covered by no assessment, whatever the assessments say
  const outside = loaded.project.outside.filter((o) => o.certain);
  // a table whose fields the scanner only suspects is a question to a person, never a finding
  const unsure = loaded.project.outside.filter((o) => !o.certain);
  const code =
    changed.length > 0 || outside.length > 0
      ? 1
      : open.length > 0 && !c.values['tylko-zmiany']
        ? 4
        : 0;
  if (c.values.json) {
    c.io.stdout(
      `${JSON.stringify(
        {
          day: c.today,
          exitCode: code,
          outside: outside.map((o) => ({
            table: o.table,
            fields: o.fields.map((f) => f.id),
            joined: o.joined,
          })),
          outsideQuestions: unsure.map((o) => ({
            table: o.table,
            fields: o.fields.map((f) => f.id),
          })),
          activities: list.map((s) => ({
            activity: s.id,
            state: s.state,
            screening: s.screening?.outcome ?? null,
            items: s.items.map(({ key, group, label, state, why, by, on }) => ({
              key,
              group,
              label,
              state,
              why,
              by: by ?? null,
              on: on ?? null,
            })),
            notes: s.notes,
            reviewUntil: s.reviewUntil ?? null,
            openMeasures: s.openMeasures,
            conditional: s.state === 'zakonczona' && s.openMeasures.length > 0,
            dpoAlsoWrote: s.dpoAlsoWrote,
          })),
        },
        null,
        2,
      )}\n`,
    );
    return code;
  }
  const out: string[] = [`Ocena skutków dla ochrony danych: stan na ${c.today}`, ''];
  for (const s of list) {
    out.push(
      `${s.id}: ${s.name}`,
      `  ${
        s.state === 'zakonczona' && s.openMeasures.length > 0
          ? 'zakończona warunkowo: środki w toku jeszcze nie działają'
          : STATE_LINE[s.state]
      }`,
    );
    if (s.screening !== undefined && s.state === 'przed-decyzja')
      out.push(`  wstępna ocena: ${d.OUTCOME_PL[s.screening.outcome]} (${s.screening.reason})`);
    const stale = s.items.filter((i) => i.state === 'nieaktualne');
    const confirm = s.items.filter((i) => i.state === 'do-potwierdzenia');
    const missing = s.items.filter((i) => i.state === 'brak');
    const fine = s.items.filter((i) => i.state === 'ok');
    if (stale.length > 0) {
      out.push(`  Do ponownego przejrzenia (${stale.length}):`);
      for (const i of stale) {
        out.push(
          `    ! ${i.label}${i.by !== undefined ? ` (${i.by}, ${i.on ?? ''})` : ''}  [${i.key}]`,
        );
        for (const w of i.why) out.push(`        ${w}`);
      }
    }
    if (confirm.length > 0)
      out.push(
        `  Do potwierdzenia, gdy powyższe będzie gotowe (${confirm.length}): ${confirm.map((i) => i.key).join(', ')}`,
      );
    if (missing.length > 0 && !c.values['tylko-zmiany']) {
      out.push(`  Brak odpowiedzi (${missing.length}):`);
      for (const i of missing) out.push(`    ? ${i.label}  [${i.key}]`);
    }
    if (fine.length > 0 && (stale.length > 0 || confirm.length > 0))
      out.push(
        `  Bez zmian, nadal aktualne (${fine.length}): ${fine.map((i) => i.key).join(', ')}`,
      );
    for (const n of s.notes) out.push(`  uwaga: ${n}`);
    if (s.dpoAlsoWrote.length > 0)
      out.push(
        `  uwaga: rola, która wydała zalecenia inspektora, sama wpisała też: ${s.dpoAlsoWrote.join(', ')} (art. 38 ust. 6 RODO)`,
      );
    const planned = s.openMeasures.filter((m) => !m.overdue);
    if (planned.length > 0)
      out.push(
        `  Środki w toku, jeszcze nie działają (${planned.length}): ${planned.map((m) => `${m.text}, do ${m.due}, ${m.owner}`).join('; ')}`,
      );
    if (s.reviewUntil !== undefined && s.reviewUntil >= c.today)
      out.push(`  Następny przegląd: do ${s.reviewUntil}`);
    else if (
      s.reviewUntil === undefined &&
      (s.state === 'zakonczona' || s.state === 'niepotrzebna')
    )
      out.push(
        `  Dnia następnego przeglądu nie ustawiono: stonekeep dpia przeglad ${s.id} --do <data> --role <rola>`,
      );
    if (stale.length > 0 && s.facts !== undefined)
      out.push(
        `  Co dalej: nowa odpowiedź (stonekeep dpia odpowiedz|ryzyko ${s.id} …) albo, jeśli nadal aktualna: stonekeep dpia potwierdz ${s.id} <część> --role <rola>`,
      );
    out.push('');
  }
  if (outside.length > 0) {
    out.push('Dane osobowe poza rejestrem czynności: żadna ocena ich nie obejmuje');
    for (const o of outside)
      out.push(
        `  ! tabela ${o.table}: ${o.fields
          .slice(0, 5)
          .map((f) => `${f.id} (${f.where})`)
          .join(', ')}${o.fields.length > 5 ? ` i jeszcze ${o.fields.length - 5}` : ''}${
          o.joined.length > 0
            ? `; klucz obcy łączy ją z czynnością: ${[...new Set(o.joined.map((j) => j.activity))].join(', ')}`
            : ''
        }`,
      );
    out.push(
      '  Co dalej: dopisz tabelę do czynności w stonekeep.ropa.yaml (entities) albo, jeśli to nie dane osobowe, popraw mapę danych.',
      '',
    );
  }
  if (unsure.length > 0) {
    out.push(
      'Do sprawdzenia przez człowieka: pola poza rejestrem, których program nie rozpoznał pewnie (to pytanie, nie stwierdzenie; nie zmienia kodu wyjścia)',
    );
    for (const o of unsure)
      out.push(
        `  ? tabela ${o.table}: ${o.fields
          .slice(0, 5)
          .map(
            (f) =>
              `${f.id} (może: „${dataCategoryLabel('pl', f.category)}”, pewność ${f.confidence.toFixed(2)}, ${f.where})`,
          )
          .join(', ')}${o.fields.length > 5 ? ` i jeszcze ${o.fields.length - 5}` : ''}`,
      );
    out.push(
      '  Jeśli to dane osoby: dopisz tabelę do czynności w rejestrze. Jeśli nie: rozstrzygnij pole w mapie danych (stonekeep scan).',
      '',
    );
  }
  out.push(
    code === 1 && changed.length === 0
      ? `Wynik: ${outside.length === 1 ? 'jedna tabela' : `tabele (${outside.length})`} z danymi osobowymi poza rejestrem czynności. Kod 1.`
      : code === 1
        ? `Wynik: ${changed.length} ${changed.length === 1 ? 'ocena wymaga' : 'ocen(y) wymaga(ją)'} ponownego przejrzenia${changed.every((s) => s.items.every((i) => !old(i) || i.group === 'przeglad' || i.group === 'srodek')) ? ': minął termin' : ' po zmianie w projekcie'}. Kod 1.`
        : code === 4
          ? `Wynik: nic się nie zdezaktualizowało, ale w ${open.length} ${open.length === 1 ? 'czynności' : 'czynnościach'} brakuje odpowiedzi. Kod 4.`
          : 'Wynik: żadna odpowiedź nie jest starsza niż projekt. Kod 0.',
  );
  c.io.stdout(`${out.join('\n')}\n`);
  return code;
}

/** Once: the role that decides for the controller, written into the record of processing. */
function cmdDecides(c: Ctx, args: readonly string[]): number {
  if (args.length !== 1) usage('decyduje "<rola>"');
  // the record alone is read: a record whose deciding role is wrong is repaired by this very command
  const path = recordPath(c);
  const text = readFileSync(path, 'utf8');
  const before = /^ {2}decisionRole:\s*['"]?([^'"\n#]+?)['"]?\s*(?:#.*)?$/m.exec(text)?.[1];
  writeFileAtomic(path, d.withDecisionRole(text, args[0] ?? '', path));
  // the bare word may or may not be the data protection officer: written, and said
  if (stamps.isBareInspector(args[0] ?? '')) c.io.stderr(`uwaga: ${stamps.BARE_INSPECTOR_PL}\n`);
  c.io.stdout(
    `Zapisano w ${shown(c, path)} (controller.decisionRole): w imieniu administratora decyduje rola „${(args[0] ?? '').trim()}”.\n` +
      (before !== undefined
        ? `Wcześniej: „${before}”. Decyzje zapisane w tamtej roli wymagają potwierdzenia: stonekeep dpia sprawdz\n`
        : 'Tylko ta rola zapisuje: potrzeba, stanowisko, konsultacje, zakoncz.\n'),
  );
  return 0;
}

function cmdMove(c: Ctx, args: readonly string[]): number {
  const text = 'przenies <stara> <nowa> --role <rola>';
  if (args.length !== 2) usage(text);
  t.checkRole(c.values.role);
  const loaded = load(c);
  const [from = '', to = ''] = args;
  const source = Object.hasOwn(loaded.file.assessments, from)
    ? loaded.file.assessments[from]
    : undefined;
  if (source === undefined)
    throw new StonekeepError('CONFIG', `W pliku ocen nie ma czynności „${from}”.`);
  const target = one(c, loaded, to, text);
  if (target.status.assessment !== undefined)
    throw new StonekeepError(
      'CONFIG',
      `Czynność ${to} ma już własne odpowiedzi. Niczego nie przeniesiono.`,
    );
  save(c, loaded, to, d.carryOver(source, from));
  c.io.stdout(
    `Przeniesiono odpowiedzi z ${from} do ${to}. Żadna nie jest przez to potwierdzona: stonekeep dpia sprawdz ${to} pokaże, co różni się dla tej czynności.\n` +
      `Ocena ${from} została w pliku. Gdy nie będzie potrzebna: stonekeep dpia usun ${from}\n`,
  );
  return 0;
}

function cmdRemove(c: Ctx, args: readonly string[]): number {
  if (args.length !== 1) usage('usun <czynność>');
  const loaded = load(c);
  const id = args[0] ?? '';
  if (!Object.hasOwn(loaded.file.assessments, id))
    throw new StonekeepError('CONFIG', `W pliku ocen nie ma czynności „${id}”.`);
  if (loaded.project.activities.some((a) => a.id === id))
    throw new StonekeepError(
      'CONFIG',
      `Czynność ${id} jest w rejestrze. Polecenie usuwa tylko oceny czynności, których w rejestrze już nie ma.`,
    );
  save(c, loaded, id, undefined);
  c.io.stdout(
    `Usunięto ocenę czynności ${id} z ${shown(c, c.path)}. Poprzednia wersja jest w historii repozytorium.\n`,
  );
  return 0;
}

/** Entry point used by `main`. Never throws for expected errors. */
export async function runDpiaCommand(
  argv: readonly string[],
  io: Io,
  nowOverride?: Date,
): Promise<number> {
  let parsed: ReturnType<typeof parse>;
  try {
    parsed = parse(argv);
  } catch (error) {
    io.stderr(`error: ${parseProblemPl(error, Object.keys(OPTIONS))}\n\n${HELP}`);
    return 2;
  }
  const { values, positionals, tokens } = parsed;
  const [sub, ...args] = positionals;
  if (values.help || sub === 'help') {
    io.stdout(HELP);
    return 0;
  }
  const language = polishOnlyProblem('dpia', values.lang);
  if (language !== undefined) {
    io.stderr(`error: ${language}\n`);
    return 2;
  }
  try {
    const now =
      nowOverride ??
      (values.date !== undefined
        ? new Date(`${t.checkDate(values.date, '--date')}T12:00:00Z`)
        : new Date());
    // a day given by hand that the clock has not reached: allowed for an example, and said aloud
    if (
      values.date !== undefined &&
      nowOverride === undefined &&
      !values.json &&
      values.date > t.todayOf(new Date())
    )
      io.stderr(
        `uwaga: --date ${values.date} to dzień, który jeszcze nie nadszedł. Wpis z tą datą polecenie bez --date oznaczy jako późniejszy niż dzień polecenia.\n`,
      );
    const root = resolve(io.cwd, values.projekt ?? '.');
    const c: Ctx = {
      io,
      root,
      today: t.todayOf(now),
      values,
      tokens,
      path:
        values.oceny !== undefined
          ? resolve(io.cwd, values.oceny)
          : ownFile(root, resolve(root, d.DPIA_FILENAME)),
    };
    if (sub === undefined) {
      let loaded: Loaded | undefined;
      return await runGuide({
        io,
        today: c.today,
        role: values.role !== undefined ? t.checkRole(values.role) : undefined,
        // in a pipe the state is read once: with the foreign keys, as `sprawdz` reads it
        load: () => (loaded = load(c, io.ask === undefined)),
        save: (activity, assessment) => {
          if (loaded !== undefined) save(c, loaded, activity, assessment);
        },
        setDecisionRole: (role) => {
          const path = (loaded ?? load(c)).ropaPath;
          writeFileAtomic(path, d.withDecisionRole(readFileSync(path, 'utf8'), role, path));
        },
      });
    }
    switch (sub) {
      case 'decyduje':
        return cmdDecides(c, args);
      case 'przeglad':
      case 'przegląd':
        return cmdReview(c, args);
      case 'wstepna':
      case 'wstępna':
        return cmdScreening(c, args);
      case 'kryterium':
        return cmdCriterion(c, args);
      case 'potrzeba':
        return cmdNeed(c, args);
      case 'pytania':
        return cmdQuestions(c, args);
      case 'odpowiedz':
      case 'odpowiedź':
        return cmdAnswer(c, args);
      case 'ryzyka':
        return cmdRisks(c, args);
      case 'ryzyko':
        return cmdRisk(c, args);
      case 'iod':
        return cmdDpo(c, args);
      case 'stanowisko':
        return cmdResponse(c, args);
      case 'konsultacje':
        return cmdConsultation(c, args);
      case 'potwierdz':
      case 'potwierdź':
        return cmdConfirm(c, args);
      case 'zakoncz':
      case 'zakończ':
        return cmdClose(c, args);
      case 'dokument':
        return await cmdDocument(c, args);
      case 'sprawdz':
      case 'sprawdź':
        return cmdCheck(c, args);
      case 'przenies':
      case 'przenieś':
        return cmdMove(c, args);
      case 'usun':
      case 'usuń':
        return cmdRemove(c, args);
      default:
        io.stderr(`error: nieznane polecenie „${sub}”.\n\n${HELP}`);
        return 2;
    }
  } catch (error) {
    if (error instanceof StonekeepError) {
      io.stderr(`error: ${error.message}\n`);
      return 2;
    }
    throw error;
  }
}

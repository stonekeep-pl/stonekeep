/**
 * `stonekeep audyt`: an audit of data protection for a small firm, as a list of control points. The
 * program shows what the files of the project say (facts, with file and line) and a person gives the
 * result of each point, with a role and a day. Findings carry a corrective action, a role that answers
 * for it and a deadline.
 *
 * Works on local files only and writes one file, `stonekeep.audyt.yaml`. It gives no score and never
 * says that the firm complies.
 *
 * Exit codes: 0 fine, 1 an answer is older than the project, an action is late or the day of the next
 * audit passed, 2 wrong use or a broken file, 4 something is still unanswered.
 */
import { existsSync, readFileSync } from 'node:fs';
import { relative, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import {
  POLICY_FILENAME,
  ROPA_FILENAME,
  StonekeepError,
  audit as a,
  collectSchemaFields,
  describePolicyIssuePl,
  dpia as d,
  errorMessage,
  loadConfig,
  ownFile,
  parseJsonText,
  parseRetentionPolicy,
  processorRecord,
  readDataMap,
  stamps,
  readPolicy,
  readRopaFile,
  transparency as t,
  writeFileAtomic,
  type PathReport,
  type SchemaField,
} from '@stonekeep/core';
import { runAuditGuide } from './audyt-guide.js';
import type { Io } from './index.js';
import { parseProblemPl, polishOnlyProblem } from './usage-pl.js';

const HELP = `stonekeep audyt: audyt ochrony danych w małej firmie, punkt po punkcie

Program pokazuje fakty z projektu (mapa danych, rejestr czynności, polityka pól, oceny skutków, rejestr
podmiotu przetwarzającego), każdy z plikiem i wierszem. Wynik punktu podaje człowiek, z rolą i dniem.
Odpowiedzi trafiają do stonekeep.audyt.yaml. Po zmianie w projekcie program mówi, które odpowiedzi trzeba
przejrzeć jeszcze raz i dlaczego.

Użycie:
  stonekeep audyt                              Na terminalu: prowadzi przez punkty po kolei i zapisuje każdą
                                               odpowiedź; w potoku i w CI: stan i następny krok
  stonekeep audyt punkty [obszar]              Lista punktów kontrolnych ze stanem
  stonekeep audyt punkt <punkt>                Pytanie, przepis, co jest dowodem, fakty z projektu, odpowiedź
  stonekeep audyt ocen <punkt> spelnione|czesciowo|niespelnione|nie-dotyczy --role <rola>
                       [--dowod "gdzie jest dowód"] [--reason "dlaczego nie dotyczy"] [--uwaga "…"]
                                               Wynik punktu. Dowód jest wymagany przy spelnione i czesciowo,
                                               uzasadnienie przy nie-dotyczy
  stonekeep audyt ustalenie <punkt> "<co stwierdzono>" --waga duza|srednia|mala --dzialanie "…"
                       --odpowiada <rola> --termin <data> --role <rola>
                                               Ustalenie z działaniem naprawczym. Wagę podaje człowiek,
                                               słowem; program jej nie zgaduje
  stonekeep audyt wykonano <ustalenie> --dowod "…" --role <rola>
                                               Przyjęcie działania jako wykonanego; wyniku punktu to nie zmienia
  stonekeep audyt termin <ustalenie> <data> --reason "…" --role <rola>
                                               Nowy termin działania; poprzedni zostaje w pliku
  stonekeep audyt potwierdz <punkt>... --role <rola>
                                               Po zmianie w projekcie: odpowiedź nadal prawdziwa
                                               (nie dla wyniku nie-dotyczy: ten podaje się od nowa)
  stonekeep audyt wlasny <nazwa> "<pytanie?>" --dlaczego "…" --zrodlo "…" --role <rola>
                                               Punkt własny firmy (np. z umowy z klientem). Obowiązują go
                                               te same zasady; --usun zdejmuje punkt bez odpowiedzi
  stonekeep audyt zakoncz --role <rola>        Zakończenie audytu; kod 4, gdy czegoś brakuje. Zapisuje same
                                               wyniki, żeby następny audyt powiedział, co się zmieniło.
                                               Kończy rola, która decyduje w imieniu administratora
                                               (stonekeep dpia decyduje "<rola>")
  stonekeep audyt przeglad --do <data> --role <rola>
                                               Dzień następnego audytu
  stonekeep audyt raport [--format md|html] [-o <plik>]
  stonekeep audyt sprawdz [--tylko-zmiany] [--json]
                                               Dla CI: kod 1, gdy odpowiedź jest starsza niż projekt, działanie
                                               jest po terminie albo minął dzień następnego audytu; kod 4, gdy
                                               czegoś brakuje

Opcje wspólne:
      --projekt <folder>  Folder projektu (domyślnie bieżący)
  -d, --datamap <plik>    Mapa danych (domyślnie z ustawień projektu: stonekeep-datamap.json)
      --rejestr <plik>    Rejestr czynności (domyślnie stonekeep.ropa.yaml)
      --polityka <plik>   Polityka pól (domyślnie stonekeep.policy.yaml, jeśli jest)
      --oceny <plik>      Oceny skutków (domyślnie stonekeep.dpia.yaml, jeśli jest)
      --przetwarzajacy <plik>
                          Rejestr podmiotu przetwarzającego (domyślnie stonekeep.ropa-processor.yaml, jeśli jest)
      --audyt <plik>      Plik z odpowiedziami (domyślnie stonekeep.audyt.yaml)
      --drogi <plik>      Raport \`stonekeep flows --format json\`: drogi danych w kodzie jako fakty
      --reguly <plik>     Reguły przechowywania (plik dla \`stonekeep retention plan --rules\`) jako fakty
      --date <data>       Dzień odpowiedzi albo raportu (domyślnie dziś, strefa Europe/Warsaw)
      --json              Wynik maszynowy (sprawdz)

Rola w --role to rola (np. IOD, właściciel sklepu), nie nazwisko i nie adres e-mail.
Daty: żaden wpis nie ma daty późniejszej niż dzień polecenia (zegar albo --date), zakończenie nie jest
starsze niż odpowiedzi i ustalenia, a przyjęcie wykonania niż ustalenie. Wpis z datą z przyszłości
\`sprawdz\` pokazuje jako błąd przy każdym uruchomieniu.
Pierwszy punkt obszaru „przetwarzajacy” pyta o zakres: wynik nie-dotyczy przenosi się na pozostałe
punkty obszaru, więc sklep, który nie przetwarza danych w imieniu innych, odpowiada raz.
Fakt z projektu nigdy nie odpowiada sam na punkt; gdy przeczy odpowiedzi, program to mówi i niczego
nie zmienia. Program nie daje punktacji ani procentów, nie sprawdza, czy wskazany dowód istnieje,
i nie certyfikuje ani nie poświadcza zgodności z przepisami. Zakończony przegląd to własny przegląd
firmy, nie certyfikat. Plik stonekeep.audyt.yaml ma format 2; pliki formatu 1 są nadal czytane.
`;

const OPTIONS = {
  projekt: { type: 'string' },
  datamap: { type: 'string', short: 'd' },
  rejestr: { type: 'string' },
  polityka: { type: 'string' },
  oceny: { type: 'string' },
  przetwarzajacy: { type: 'string' },
  audyt: { type: 'string' },
  drogi: { type: 'string' },
  reguly: { type: 'string' },
  date: { type: 'string' },
  role: { type: 'string' },
  reason: { type: 'string' },
  uwaga: { type: 'string' },
  dowod: { type: 'string' },
  dzialanie: { type: 'string' },
  waga: { type: 'string' },
  dlaczego: { type: 'string' },
  zrodlo: { type: 'string' },
  usun: { type: 'boolean', default: false },
  odpowiada: { type: 'string' },
  termin: { type: 'string' },
  do: { type: 'string' },
  'tylko-zmiany': { type: 'boolean', default: false },
  format: { type: 'string' },
  out: { type: 'string', short: 'o' },
  json: { type: 'boolean', default: false },
  lang: { type: 'string' },
  help: { type: 'boolean', short: 'h', default: false },
} as const;

function parse(args: readonly string[]) {
  return parseArgs({ args: [...args], allowPositionals: true, strict: true, options: OPTIONS });
}

interface Ctx {
  io: Io;
  root: string;
  path: string;
  today: string;
  /** Notes about how the file was read (an older format), still to be said. */
  said: boolean;
  values: ReturnType<typeof parse>['values'];
}

const usage = (text: string): never => {
  throw new StonekeepError('CONFIG', `Użycie: stonekeep audyt ${text}`);
};

function load(c: Ctx) {
  const v = c.values;
  const name = (p: string): string => (relative(c.root, p) || p).replace(/\\/g, '/');
  const given = (flag: string | undefined, fallback: string): { path: string; must: boolean } => ({
    path: flag !== undefined ? resolve(c.io.cwd, flag) : resolve(c.root, fallback),
    must: flag !== undefined,
  });
  const present = (file: { path: string; must: boolean }): boolean => {
    if (existsSync(file.path)) return true;
    if (file.must) throw new StonekeepError('CONFIG', `Nie znaleziono pliku: ${name(file.path)}`);
    return false;
  };
  const text = (path: string): string => readFileSync(path, 'utf8');

  const config = loadConfig(c.root, {
    datamapPath: v.datamap !== undefined ? resolve(c.io.cwd, v.datamap) : undefined,
  });
  const mapFile = { path: config.datamapPath, must: v.datamap !== undefined };
  const ropaFile = given(v.rejestr, ROPA_FILENAME);
  const policyFile = given(v.polityka, POLICY_FILENAME);
  const dpiaFile = given(v.oceny, d.DPIA_FILENAME);
  const processorFile = given(v.przetwarzajacy, processorRecord.PROCESSOR_RECORD_FILENAME);

  const ropa = present(ropaFile) ? readRopaFile(ropaFile.path) : undefined;
  const dpiaExists = present(dpiaFile);
  // a file of assessments this version cannot read (a newer format, a slip of a hand) does not stop the
  // audit: the facts about assessments are then "not read", with the reason, and never "none"
  let dpia: {
    file?: d.DpiaFile | undefined;
    text?: string | undefined;
    unreadable?: string | undefined;
  };
  try {
    dpia = d.readDpia(dpiaFile.path);
  } catch (error) {
    if (!(error instanceof StonekeepError)) throw error;
    // the reason as the reader of a report may see it: the name of the file, not its place on this disk
    dpia = { unreadable: error.message.split(dpiaFile.path).join(name(dpiaFile.path)) };
  }
  // every column of the schemas, to name tables the data map leaves out; none when they cannot be read
  let schema: SchemaField[] | undefined;
  try {
    schema = collectSchemaFields(config, { ms: 20_000 }).fields;
  } catch {
    schema = undefined;
  }

  let paths: a.SourceFile<PathReport> | undefined;
  if (v.drogi !== undefined) {
    const path = resolve(c.io.cwd, v.drogi);
    if (!existsSync(path)) throw new StonekeepError('CONFIG', `Nie znaleziono pliku: ${v.drogi}`);
    let json: unknown;
    try {
      json = parseJsonText(text(path));
    } catch (error) {
      throw new StonekeepError('CONFIG', `Nie można odczytać ${v.drogi}: ${errorMessage(error)}`);
    }
    const report = json as Partial<PathReport> | null;
    if (report?.kind !== 'possible_paths' || !Array.isArray(report.findings))
      throw new StonekeepError(
        'CONFIG',
        `${v.drogi} to nie raport dróg danych. Utwórz go: stonekeep flows --format json > ${v.drogi}`,
      );
    paths = { name: name(path), value: report as PathReport };
  }
  // the report says which state of the code it read; compared with the code of today, as `dpia` does
  const pathGaps =
    paths === undefined
      ? undefined
      : d.gapsOf(paths.value, d.codePrint(config.root, config.exclude));
  let rules: a.EvidenceInputs['rules'];
  if (v.reguly !== undefined) {
    const path = resolve(c.io.cwd, v.reguly);
    if (!existsSync(path)) throw new StonekeepError('CONFIG', `Nie znaleziono pliku: ${v.reguly}`);
    const source = text(path);
    const parsed = parseRetentionPolicy(source);
    if (!parsed.ok)
      throw new StonekeepError(
        'CONFIG',
        `Plik reguł przechowywania ${v.reguly} ma błędy:\n${parsed.issues.map((i) => `  - ${describePolicyIssuePl(i)}`).join('\n')}`,
      );
    rules = { name: name(path), value: parsed.policy, text: source };
  }

  const evidence = a.gatherEvidence({
    map: present(mapFile)
      ? { name: name(mapFile.path), value: readDataMap(mapFile.path) }
      : { name: name(mapFile.path) },
    ropa:
      ropa !== undefined
        ? { name: name(ropaFile.path), value: ropa, text: text(ropaFile.path) }
        : { name: name(ropaFile.path) },
    policy: present(policyFile)
      ? { name: name(policyFile.path), value: readPolicy(policyFile.path) }
      : undefined,
    dpia: {
      name: name(dpiaFile.path),
      value: dpia.file,
      text: dpia.text,
      exists: dpiaExists,
      unreadable: dpia.unreadable,
    },
    schema,
    processor: present(processorFile)
      ? {
          name: name(processorFile.path),
          value: processorRecord.readProcessorRecord(processorFile.path),
          text: text(processorFile.path),
        }
      : { name: name(processorFile.path) },
    paths,
    pathGaps,
    rules,
    today: c.today,
  });
  const { file, notes } = a.readAuditNoted(c.path);
  if (!c.said) {
    c.said = true;
    for (const note of notes) c.io.stderr(`uwaga: ${note}\n`);
  }
  return {
    evidence,
    file,
    status: a.assessAudit(file, evidence, c.today, ropa?.controller.decisionRole),
    controller: ropa?.controller.name,
    /** The role that closes: from the record; `null` when there is no record to name it. */
    decides: ropa === undefined ? null : ropa.controller.decisionRole,
  };
}

export type Loaded = ReturnType<typeof load>;

/**
 * What `stonekeep audyt sprawdz` would say about the project in this folder, for a command that only
 * counts it. The same files, the same day; nothing is printed and nothing is written.
 */
export function auditStatusOf(root: string, today: string): a.AuditStatus {
  const io: Io = { stdout: () => undefined, stderr: () => undefined, cwd: root, env: {} };
  const c: Ctx = {
    io,
    root,
    path: resolve(root, a.AUDIT_FILENAME),
    today,
    said: true,
    values: parse([]).values,
  };
  return load(c).status;
}

const save = (c: Ctx, file: a.AuditFile): void => writeFileAtomic(c.path, a.renderAudit(file));
const who = (c: Ctx): a.Who => ({ by: t.checkRole(c.values.role), on: c.today });
const shown = (c: Ctx, p: string): string => (relative(c.io.cwd, p) || p).replace(/\\/g, '/');

const MARK: Readonly<Record<a.ItemState, string>> = {
  ok: ' ',
  brak: '?',
  nieaktualne: '!',
  'do-potwierdzenia': '~',
};

/** The facts of one point as lines for a terminal. `limit` entries of each kind. */
export function factLines(control: a.ControlStatus, limit: number): string[] {
  const out: string[] = [];
  if (control.evidence.length === 0)
    out.push(
      '  Program nie ma do tego punktu żadnych faktów z projektu: ocena opiera się na dowodzie, który wskażesz.',
    );
  for (const e of control.evidence) {
    if (!e.known) {
      out.push(
        e.unreadable === true
          ? `  Fakt: ${e.label}: NIE ODCZYTANO, ${(e.missing ?? '').replace(/^nie odczytano /, '')}`
          : `  Fakt: ${e.label}: NIE SPRAWDZONO, ${e.missing ?? 'brak pliku'}`,
      );
      continue;
    }
    if (e.entries.length === 0) {
      out.push(`  Fakt: ${e.label}: program nic nie znalazł w ${e.source}`);
      continue;
    }
    out.push(`  Fakt: ${e.label} (${e.entries.length}):`);
    for (const entry of e.entries.slice(0, limit))
      out.push(`    - ${entry.text}${entry.where !== undefined ? `  [${entry.where}]` : ''}`);
    if (e.entries.length > limit)
      out.push(
        `    - ${a.leftOut(e.entries, limit)} (wszystkie: stonekeep audyt punkt ${control.control.id})`,
      );
  }
  return out;
}

const resultLine = (s: a.ControlStatus): string =>
  s.answer === undefined
    ? 'brak odpowiedzi'
    : `${a.RESULT_PL[s.answer.result]} (${s.answer.by}, ${s.answer.on}${s.inherited !== undefined ? `; z odpowiedzi na punkt ${s.inherited}` : ''})`;

// ---------------------------------------------------------------------------

function cmdList(c: Ctx, args: readonly string[]): number {
  const { status } = load(c);
  const area = args[0];
  if (area !== undefined && !a.AREAS.some((x) => x.id === area))
    throw new StonekeepError(
      'CONFIG',
      `Nie ma obszaru „${area}”. Obszary: ${a.AREAS.map((x) => x.id).join(', ')}.`,
    );
  const out: string[] = [];
  for (const x of a.AREAS) {
    if (area !== undefined && x.id !== area) continue;
    const points = status.controls.filter((k) => k.control.area === x.id);
    if (points.length === 0) {
      // only the firm's own area can be empty
      if (area !== undefined)
        out.push(
          `${x.title}  [${x.id}]`,
          '  Nie ma jeszcze żadnego: stonekeep audyt wlasny <nazwa> "<pytanie?>" --dlaczego "…" --zrodlo "…" --role <rola>',
          '',
        );
      continue;
    }
    out.push(`${x.title}  [${x.id}]`);
    for (const s of points) {
      out.push(
        `  [${MARK[s.state]}] ${s.control.id}: ${s.control.question}`,
        `        ${s.control.legal}${s.control.kind !== 'obowiazek' ? ` (${a.KIND_PL[s.control.kind]})` : ''}; wynik: ${resultLine(s)}${s.needsFinding ? '; BRAK USTALENIA' : ''}`,
      );
    }
    out.push('');
  }
  out.push(
    'Znaki: [ ] aktualne, [?] brak odpowiedzi, [!] do ponownego przejrzenia, [~] do potwierdzenia.',
    'Szczegóły punktu: stonekeep audyt punkt <punkt>',
  );
  c.io.stdout(`${out.join('\n')}\n`);
  return 0;
}

function one(loaded: Loaded, id: string | undefined, text: string): a.ControlStatus {
  if (id === undefined) return usage(text);
  const found = loaded.status.controls.find((s) => s.control.id === id);
  if (found === undefined)
    throw new StonekeepError(
      'CONFIG',
      `Nie ma punktu kontrolnego „${id}”. Lista punktów: stonekeep audyt punkty.`,
    );
  return found;
}

function cmdShow(c: Ctx, args: readonly string[]): number {
  const s = one(load(c), args[0], 'punkt <punkt>');
  const k = s.control;
  const out = [
    `${k.id}: ${k.question}`,
    `  Obszar: ${a.areaTitle(k.area)}`,
    `  Źródło: ${k.legal} (${a.KIND_PL[k.kind]})`,
    `  Dlaczego: ${k.why}`,
    `  Co jest dowodem: ${k.evidence}`,
    ...(k.notApplicable !== undefined ? [`  Zwykle nie dotyczy: ${k.notApplicable}`] : []),
    '',
    ...factLines(s, Number.MAX_SAFE_INTEGER),
    '',
    `  Wynik: ${resultLine(s)}${s.state !== 'ok' && s.state !== 'brak' ? `  [${a.ITEM_STATE_PL[s.state]}]` : ''}`,
    ...(s.answer?.evidence !== undefined
      ? [`  Dowód wskazany przez człowieka: ${s.answer.evidence}`]
      : []),
    ...(s.answer?.note !== undefined ? [`  Uwaga: ${s.answer.note}`] : []),
    ...s.why.map((w) => `  ! ${w}`),
    ...s.against.map((n) => `  ! fakt wbrew odpowiedzi: ${n}`),
    ...s.notes.map((n) => `  uwaga: ${n}`),
    ...s.findings.map(
      (f) =>
        `  Ustalenie ${f.id} (${a.SEVERITY_PL[f.finding.severity]}; ${f.state === 'po-terminie' ? 'PO TERMINIE' : f.state}): ${f.finding.text} Działanie: ${f.finding.action} Odpowiada: ${f.finding.owner}, termin ${f.finding.due}.`,
    ),
    ...(s.needsFinding ? ['  Brakuje ustalenia i działania naprawczego.'] : []),
    '',
    `  Ocena: stonekeep audyt ocen ${k.id} spelnione|czesciowo|niespelnione|nie-dotyczy --dowod "…" --role <rola>`,
  ];
  c.io.stdout(`${out.join('\n')}\n`);
  return 0;
}

function cmdAnswer(c: Ctx, args: readonly string[]): number {
  const text =
    'ocen <punkt> spelnione|czesciowo|niespelnione|nie-dotyczy [--dowod "…"] [--reason "…"] --role <rola>';
  if (args.length !== 2) usage(text);
  const loaded = load(c);
  const s = one(loaded, args[0], text);
  const v = c.values;
  if (v.reason !== undefined && v.uwaga !== undefined)
    throw new StonekeepError('CONFIG', 'Podaj --reason (dla nie-dotyczy) albo --uwaga, nie oba.');
  const stamp = who(c);
  const next = a.answerControl(
    loaded.file,
    loaded.evidence,
    s.control.id,
    { result: args[1], evidence: v.dowod, note: v.reason ?? v.uwaga },
    stamp,
  );
  save(c, next);
  const result = next.controls[s.control.id]?.result ?? 'spelnione';
  c.io.stdout(
    `Zapisano: punkt „${s.control.id}”: ${a.RESULT_PL[result]} (${stamp.by}, ${stamp.on}).\n`,
  );
  const blind = s.evidence.filter((e) => !e.known && !e.optional);
  if (blind.length > 0)
    c.io.stderr(
      `uwaga: przy tym punkcie program nie sprawdził: ${blind.map((e) => `${e.label.toLowerCase()} (${e.missing ?? ''})`).join('; ')}. Raport to pokaże.\n`,
    );
  // a fact answers nothing, but one that speaks against the answer is said to the person who gave it
  const after = a
    .assessAudit(next, loaded.evidence, c.today, loaded.decides ?? undefined)
    .controls.filter((x) => x.control.area === s.control.area);
  for (const text of after.find((x) => x.control.id === s.control.id)?.against ?? [])
    c.io.stderr(
      `uwaga: ${text}. Odpowiedź zapisano: ocena należy do ciebie, ale raport pokaże to w skrócie.\n`,
    );
  if (s.control.gate === true) {
    const taken = after.filter((x) => x.inherited === s.control.id).map((x) => x.control.id);
    if (taken.length > 0)
      c.io.stdout(
        `Ta odpowiedź dotyczy całego obszaru: wynik „nie dotyczy” mają też punkty ${taken.join(', ')}. Gdy któryś jednak dotyczy firmy, oceń go osobno.\n`,
      );
  }
  if (s.control.aboutOfficer === true && a.isOfficerRole(stamp.by))
    c.io.stderr(
      'uwaga: to punkt o inspektorze ochrony danych, a ocenia go inspektor. To ocena własnej pozycji (art. 38 ust. 6 RODO o konflikcie interesów): punkt powinna ocenić inna rola. Raport to pokaże.\n',
    );
  else if (s.control.aboutOfficer === true && stamps.isBareInspector(stamp.by))
    c.io.stderr(`uwaga: to punkt o inspektorze ochrony danych, a ${stamps.BARE_INSPECTOR_PL}\n`);
  if ((result === 'czesciowo' || result === 'niespelnione') && s.findings.length === 0)
    c.io.stdout(
      `Ten wynik wymaga ustalenia z działaniem naprawczym: stonekeep audyt ustalenie ${s.control.id} "<co stwierdzono>" --waga duza|srednia|mala --dzialanie "…" --odpowiada <rola> --termin <data> --role <rola>\n`,
    );
  return 0;
}

function cmdFinding(c: Ctx, args: readonly string[]): number {
  const text =
    'ustalenie <punkt> "<co stwierdzono>" --waga duza|srednia|mala --dzialanie "…" --odpowiada <rola> --termin <data> --role <rola>';
  if (args.length !== 2) usage(text);
  const loaded = load(c);
  const s = one(loaded, args[0], text);
  const v = c.values;
  if (v.odpowiada === undefined || v.termin === undefined) usage(text);
  const stamp = who(c);
  const { file, id } = a.addFinding(
    loaded.file,
    s.control.id,
    {
      severity: v.waga,
      text: args[1],
      action: v.dzialanie,
      owner: t.checkRole(v.odpowiada),
      due: t.checkDate(v.termin ?? '', '--termin'),
    },
    stamp,
  );
  save(c, file);
  c.io.stdout(
    `Zapisano ustalenie ${id} (${a.SEVERITY_PL[file.findings[id]?.severity ?? 'srednia']}): odpowiada ${file.findings[id]?.owner ?? ''}, termin ${file.findings[id]?.due ?? ''}.\n` +
      `Gdy działanie będzie wykonane: stonekeep audyt wykonano ${id} --dowod "…" --role <rola>\n`,
  );
  if (loaded.status.closed !== undefined && !loaded.status.closedOutdated)
    c.io.stderr(
      'uwaga: audyt był zakończony. Nowe ustalenie zmienia jego treść: zakończenie wymaga potwierdzenia (stonekeep audyt zakoncz).\n',
    );
  return 0;
}

function cmdDone(c: Ctx, args: readonly string[]): number {
  const text = 'wykonano <ustalenie> --dowod "…" --role <rola>';
  if (args.length !== 1) usage(text);
  const loaded = load(c);
  const stamp = who(c);
  const id = args[0] ?? '';
  const next = a.acceptFinding(loaded.file, id, c.values.dowod, stamp);
  save(c, next);
  const finding = next.findings[id];
  c.io.stdout(
    `Zapisano: działanie z ustalenia ${id} przyjęte jako wykonane (${stamp.by}, ${stamp.on}).\n` +
      `Wynik punktu „${finding?.control ?? ''}” się nie zmienił. Gdy stan jest już inny, oceń punkt ponownie: stonekeep audyt ocen ${finding?.control ?? ''} …\n`,
  );
  if (finding?.owner === stamp.by)
    c.io.stderr(
      'uwaga: wykonanie przyjmuje ta sama rola, która działanie wykonywała. Raport to pokaże.\n',
    );
  return 0;
}

function cmdDeadline(c: Ctx, args: readonly string[]): number {
  const text = 'termin <ustalenie> <data> --reason "…" --role <rola>';
  if (args.length !== 2) usage(text);
  const loaded = load(c);
  const id = args[0] ?? '';
  const due = t.checkDate(args[1] ?? '', 'termin');
  save(c, a.postponeFinding(loaded.file, id, due, c.values.reason, who(c)));
  c.io.stdout(`Zapisano: ustalenie ${id} ma termin ${due}. Poprzedni termin został w pliku.\n`);
  return 0;
}

function cmdConfirm(c: Ctx, args: readonly string[]): number {
  if (args.length < 1) usage('potwierdz <punkt>... --role <rola>');
  const loaded = load(c);
  const stamp = who(c);
  let file = loaded.file;
  for (const id of args) file = a.confirmControl(file, loaded.evidence, id, stamp);
  save(c, file);
  c.io.stdout(
    `Potwierdzono dla obecnego stanu projektu: ${args.join(', ')} (${stamp.by}, ${stamp.on}).\n`,
  );
  return 0;
}

function cmdOwn(c: Ctx, args: readonly string[]): number {
  const text =
    'wlasny <nazwa> "<pytanie?>" --dlaczego "…" --zrodlo "…" --role <rola>   albo   wlasny <nazwa> --usun --role <rola>';
  const loaded = load(c);
  const v = c.values;
  if (v.usun) {
    if (args.length !== 1) usage(text);
    const name = args[0] ?? '';
    const id = name.startsWith(a.OWN_PREFIX) ? name : `${a.OWN_PREFIX}${name}`;
    who(c);
    save(c, a.removeOwnPoint(loaded.file, id));
    c.io.stdout(`Usunięto punkt własny ${id}.\n`);
    return 0;
  }
  if (args.length !== 2) usage(text);
  const stamp = who(c);
  const { file, id } = a.addOwnPoint(
    loaded.file,
    args[0] ?? '',
    { question: args[1], why: v.dlaczego, source: v.zrodlo },
    stamp,
  );
  save(c, file);
  c.io.stdout(
    `Zapisano punkt własny ${id} (${stamp.by}, ${stamp.on}). Ocena: stonekeep audyt ocen ${id} spelnione|czesciowo|niespelnione|nie-dotyczy --dowod "…" --role <rola>\n`,
  );
  if (loaded.status.closed !== undefined && !loaded.status.closedOutdated)
    c.io.stderr(
      'uwaga: audyt był zakończony. Nowy punkt nie ma odpowiedzi: audyt nie jest już zakończony.\n',
    );
  return 0;
}

function oneRoleWarning(status: a.AuditStatus, closing: string): string | undefined {
  const roles = new Set([
    closing,
    ...status.controls.flatMap((s) => (s.answer ? [s.answer.by] : [])),
    ...status.findings.flatMap((f) => [
      f.finding.by,
      ...(f.finding.done ? [f.finding.done.by] : []),
    ]),
  ]);
  return roles.size === 1
    ? `uwaga: oceny punktów, ustalenia i zakończenie zapisała jedna rola (${closing}). Raport mówi to wprost: nikt inny tego nie sprawdził.\n`
    : undefined;
}

function cmdClose(c: Ctx, args: readonly string[]): number {
  if (args.length !== 0) usage('zakoncz --role <rola>');
  const loaded = load(c);
  const stamp = who(c);
  try {
    save(c, a.closeAudit(loaded.file, loaded.status, stamp, loaded.decides));
  } catch (error) {
    if (!(error instanceof a.NotClosable)) throw error;
    c.io.stderr(`${error.message}\n`);
    return 4;
  }
  c.io.stdout(
    `Przegląd zakończony (${loaded.decides ?? stamp.by}, ${stamp.on}). ${a.OWN_REVIEW_NOTE}\n`,
  );
  const against = loaded.status.controls.filter((s) => s.against.length > 0);
  if (against.length > 0)
    c.io.stderr(
      `uwaga: fakty z projektu przeczą odpowiedziom na punkty: ${against.map((s) => s.control.id).join(', ')}. Raport wymienia je w skrócie.\n`,
    );
  const officer = a.officerSentence(loaded.status);
  if (officer !== undefined) c.io.stderr(`uwaga: ${officer}\n`);
  const late = loaded.status.findings.filter((f) => f.state === 'po-terminie');
  const open = loaded.status.findings.filter((f) => f.state === 'otwarte');
  c.io.stdout(
    `Działania naprawcze w toku: ${open.length}, po terminie: ${late.length}. Terminów pilnuje: stonekeep audyt sprawdz\n`,
  );
  if (loaded.status.unchecked.length > 0)
    c.io.stderr(
      `uwaga: program nie sprawdził: ${loaded.status.unchecked.map((e) => e.label.toLowerCase()).join('; ')}. To nie znaczy, że nic tam nie ma; raport wymienia to osobno.\n`,
    );
  const single = oneRoleWarning(loaded.status, stamp.by);
  if (single !== undefined) c.io.stderr(single);
  if (loaded.status.reviewUntil === undefined || loaded.status.reviewPassed)
    c.io.stdout('Dzień następnego audytu: stonekeep audyt przeglad --do <data> --role <rola>\n');
  return 0;
}

function cmdReview(c: Ctx, args: readonly string[]): number {
  const text = 'przeglad --do <data> --role <rola>';
  if (args.length !== 0) usage(text);
  const until = c.values.do ?? usage(text);
  const loaded = load(c);
  save(c, a.setReview(loaded.file, loaded.status, t.checkDate(until, '--do'), who(c)));
  c.io.stdout(`Następny audyt: do ${until}.\n`);
  return 0;
}

async function cmdReport(c: Ctx, args: readonly string[]): Promise<number> {
  if (args.length !== 0) usage('raport [--format md|html] [-o <plik>]');
  const loaded = load(c);
  const out = c.values.out;
  const format = c.values.format ?? (out?.toLowerCase().endsWith('.html') ? 'html' : 'md');
  if (format !== 'md' && format !== 'html')
    throw new StonekeepError('CONFIG', `Nieznany --format „${format}”. Dozwolone: md, html.`);
  const report = a.buildAuditReport(loaded.status, loaded.controller);
  let text: string;
  if (format === 'md') text = a.renderAuditMarkdown(report);
  else {
    const { renderAuditHtml } = await import('@stonekeep/connectors');
    text = renderAuditHtml(report, {
      disclaimer: a.AUDIT_DISCLAIMER,
      sources: a.AUDIT_SOURCES,
      fingerprint: a.FINGERPRINT_NOTE,
      marks: {
        ok: '',
        brak: 'Brak odpowiedzi',
        nieaktualne: 'Do ponownego przejrzenia',
        'do-potwierdzenia': 'Do potwierdzenia',
      },
    });
  }
  if (out !== undefined) {
    const path = resolve(c.io.cwd, out);
    writeFileAtomic(path, text);
    c.io.stdout(`Zapisano ${shown(c, path)}. Stan: ${report.stateWord}.\n`);
  } else c.io.stdout(text);
  if (report.state !== 'zakonczony')
    c.io.stderr(
      `uwaga: to nie jest raport zakończonego audytu (${report.stateWord.toLowerCase()}). Bez odpowiedzi: ${report.unanswered.length}, do przejrzenia: ${report.outdated.length}.\n`,
    );
  return 0;
}

/** What `sprawdz` returns and why, in one place for the text and for JSON. */
export function checkCode(status: a.AuditStatus, onlyChanges: boolean): number {
  const stale =
    status.controls.some((s) => s.state === 'nieaktualne' || s.state === 'do-potwierdzenia') ||
    status.closedOutdated ||
    status.dateProblems.length > 0 ||
    status.reviewPassed ||
    status.findings.some((f) => f.state === 'po-terminie');
  if (stale) return 1;
  return status.state !== 'zakonczony' && !onlyChanges ? 4 : 0;
}

function cmdCheck(c: Ctx, args: readonly string[]): number {
  if (args.length !== 0) usage('sprawdz [--tylko-zmiany] [--json]');
  const { status } = load(c);
  const code = checkCode(status, c.values['tylko-zmiany']);
  if (c.values.json) {
    c.io.stdout(
      `${JSON.stringify(
        {
          day: c.today,
          exitCode: code,
          state: status.state,
          closed: status.closed ?? null,
          closedOutdated: status.closedOutdated,
          dateProblems: status.dateProblems,
          closedWhy: status.closedWhy,
          reviewUntil: status.reviewUntil ?? null,
          reviewPassed: status.reviewPassed,
          controls: status.controls.map((s) => ({
            id: s.control.id,
            state: s.state,
            result: s.answer?.result ?? null,
            by: s.answer?.by ?? null,
            on: s.answer?.on ?? null,
            why: s.why,
            notes: s.notes,
            against: s.against,
            inherited: s.inherited ?? null,
            needsFinding: s.needsFinding,
          })),
          findings: status.findings.map((f) => ({
            id: f.id,
            control: f.finding.control,
            severity: f.finding.severity,
            state: f.state,
            owner: f.finding.owner,
            due: f.finding.due,
          })),
          unchecked: status.unchecked.map((e) => e.key),
          comparison:
            status.comparison === undefined
              ? null
              : {
                  base: status.comparison.base,
                  better: status.comparison.better.map((x) => x.control.id),
                  worse: status.comparison.worse.map((x) => x.control.id),
                  new: status.comparison.fresh.map((x) => x.control.id),
                  scope: status.comparison.scope.map((x) => x.control.id),
                  same: status.comparison.same,
                },
        },
        null,
        2,
      )}\n`,
    );
    return code;
  }
  const out: string[] = [
    `Audyt ochrony danych: stan na ${c.today}`,
    `  ${a.auditStateText(status)}${status.closed !== undefined ? ` (zakończenie: ${status.closed.by}, ${status.closed.on})` : ''}`,
    '',
  ];
  const stale = status.controls.filter((s) => s.state === 'nieaktualne');
  const again = status.controls.filter((s) => s.state === 'do-potwierdzenia');
  const missing = status.controls.filter((s) => s.state === 'brak');
  const bare = status.controls.filter((s) => s.needsFinding);
  const fine = status.controls.filter((s) => s.state === 'ok');
  const late = status.findings.filter((f) => f.state === 'po-terminie').sort(a.byUrgency);
  const open = status.findings.filter((f) => f.state === 'otwarte').sort(a.byUrgency);
  if (stale.length > 0) {
    out.push(`Do ponownego przejrzenia po zmianie w projekcie (${stale.length}):`);
    for (const s of stale) {
      out.push(`  ! ${s.control.id}: ${resultLine(s)}`);
      for (const w of s.why) out.push(`      ${w}`);
    }
    out.push(
      '  Co dalej: nowa ocena (stonekeep audyt ocen <punkt> …) albo, jeśli odpowiedź nadal jest prawdziwa: stonekeep audyt potwierdz <punkt> --role <rola>',
      '',
    );
  }
  if (again.length > 0) {
    out.push(
      `Minął dzień następnego audytu (${status.reviewUntil ?? ''}). Odpowiedzi sprzed tego dnia (${again.length}): ${again.map((s) => s.control.id).join(', ')}`,
      '  Co dalej: ocenić punkt ponownie albo potwierdzić odpowiedź, potem stonekeep audyt zakoncz i nowy dzień.',
      '',
    );
  }
  if (late.length > 0) {
    out.push(`Działania naprawcze po terminie (${late.length}):`);
    for (const f of late)
      out.push(
        `  ! ${f.id} (${a.SEVERITY_PL[f.finding.severity]}): termin ${f.finding.due}, odpowiada ${f.finding.owner}. ${f.finding.action}`,
      );
    out.push(
      '  Co dalej: stonekeep audyt wykonano <ustalenie> --dowod "…" --role <rola>   albo   stonekeep audyt termin <ustalenie> <data> --reason "…" --role <rola>',
      '',
    );
  }
  if (status.dateProblems.length > 0) {
    out.push(`Daty wpisów, które nie mogą być prawdziwe (${status.dateProblems.length}):`);
    for (const problem of status.dateProblems) out.push(`  ! ${problem}`);
    out.push('  Co dalej: popraw wpis w pliku albo przywróć plik z repozytorium.', '');
  }
  for (const why of status.closedWhy) out.push(`  ! ${why}`);
  if (status.closedOutdated)
    out.push(
      'Po zakończeniu zmieniono odpowiedzi, ustalenia, samo zakończenie albo dzień następnego audytu. Zakończenie wymaga potwierdzenia: stonekeep audyt zakoncz --role <rola>',
      '',
    );
  if (!c.values['tylko-zmiany']) {
    if (missing.length > 0) {
      out.push(`Brak odpowiedzi (${missing.length}):`);
      for (const s of missing) out.push(`  ? ${s.control.id}: ${s.control.question}`);
      out.push('');
    }
    if (bare.length > 0)
      out.push(
        `Wynik „częściowo” albo „niespełnione” bez ustalenia i działania (${bare.length}): ${bare.map((s) => s.control.id).join(', ')}`,
        '',
      );
  }
  if (open.length > 0)
    out.push(
      `Działania naprawcze w toku (${open.length}): ${open.map((f) => `${f.id} do ${f.finding.due} (${a.SEVERITY_PL[f.finding.severity]}; ${f.finding.owner})`).join('; ')}`,
    );
  for (const s of status.controls) {
    for (const n of s.against) out.push(`uwaga: ${s.control.id}: fakt wbrew odpowiedzi: ${n}`);
    for (const n of s.notes) out.push(`uwaga: ${s.control.id}: ${n}`);
  }
  if (status.unchecked.length > 0)
    out.push(
      `Nie sprawdzono (brak pliku, to nie znaczy „nic nie znaleziono”): ${status.unchecked.map((e) => e.label.toLowerCase()).join('; ')}`,
    );
  if (fine.length > 0 && (stale.length > 0 || again.length > 0))
    out.push(`Bez zmian, nadal aktualne: ${fine.length} odpowiedzi.`);
  if (status.reviewUntil !== undefined && !status.reviewPassed)
    out.push(`Następny audyt: do ${status.reviewUntil}`);
  else if (status.reviewUntil === undefined && status.state === 'zakonczony')
    out.push(
      'Dnia następnego audytu nie ustawiono: stonekeep audyt przeglad --do <data> --role <rola>',
    );
  out.push(
    '',
    code === 1
      ? 'Wynik: coś wymaga ponownego przejrzenia albo minął termin. Kod 1.'
      : code === 4
        ? status.blockers.length > 0
          ? 'Wynik: nic się nie zdezaktualizowało, ale audyt nie jest zakończony: brakuje odpowiedzi albo ustaleń. Kod 4.'
          : 'Wynik: każdy punkt ma aktualną odpowiedź, ale audytu nikt nie zakończył (stonekeep audyt zakoncz). Kod 4.'
        : status.state === 'zakonczony'
          ? 'Wynik: przegląd zakończony, żadna odpowiedź nie jest starsza niż projekt, żadne działanie nie jest po terminie. Kod 0.'
          : 'Wynik: żadna odpowiedź nie jest starsza niż projekt i żadne działanie nie jest po terminie. Audyt nie jest zakończony. Kod 0.',
  );
  c.io.stdout(`${out.join('\n')}\n`);
  return code;
}

/** Entry point used by `main`. Never throws for expected errors. */
export async function runAuditCommand(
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
  const { values, positionals } = parsed;
  const [sub, ...args] = positionals;
  if (values.help || sub === 'help') {
    io.stdout(HELP);
    return 0;
  }
  const language = polishOnlyProblem('audyt', values.lang);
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
    // a day given by hand that the clock has not reached: allowed for an example, and said aloud,
    // in the words of `stonekeep dpia`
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
      said: false,
      values,
      path:
        values.audyt !== undefined
          ? resolve(io.cwd, values.audyt)
          : ownFile(root, resolve(root, a.AUDIT_FILENAME)),
    };
    switch (sub) {
      case undefined:
        return await runAuditGuide({
          io,
          today: c.today,
          role: values.role !== undefined ? t.checkRole(values.role) : undefined,
          load: () => load(c),
          save: (file) => save(c, file),
        });
      case 'punkty':
        return cmdList(c, args);
      case 'punkt':
        return cmdShow(c, args);
      case 'ocen':
      case 'oceń':
        return cmdAnswer(c, args);
      case 'ustalenie':
        return cmdFinding(c, args);
      case 'wykonano':
        return cmdDone(c, args);
      case 'termin':
        return cmdDeadline(c, args);
      case 'potwierdz':
      case 'potwierdź':
        return cmdConfirm(c, args);
      case 'wlasny':
      case 'własny':
        return cmdOwn(c, args);
      case 'zakoncz':
      case 'zakończ':
        return cmdClose(c, args);
      case 'przeglad':
      case 'przegląd':
        return cmdReview(c, args);
      case 'raport':
        return await cmdReport(c, args);
      case 'sprawdz':
      case 'sprawdź':
        return cmdCheck(c, args);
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

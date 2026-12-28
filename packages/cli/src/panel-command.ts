/**
 * `stonekeep panel`: one file for the agency panel, and the answers of the controller back from it. These
 * two commands open no connection: a person carries the files, or sends them with the commands of
 * `panel-polaczenie.ts`, which are loaded only when one of them is typed. The panel never writes into a
 * repository. The reports go into the file byte for byte, with the signature that `report sign` makes.
 */
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import {
  PROVIDER_CONTACTS,
  createProjectRegistry,
  judgeRun,
  type AssessableReport,
  type ManualConfirmation,
  type RequestAssessment,
  type RetentionApproval,
} from '@stonekeep/connectors';
import {
  CHANGE_POLICY_FILENAME,
  POLICY_FILENAME,
  StonekeepError,
  VERSION,
  dateInZone,
  errorMessage,
  loadConfig,
  parseChangePolicy,
  parsePolicy,
  printable,
  verdictOf,
  withFieldPolicies,
  type FieldPolicy,
  makeTemporary,
  removeTemporary,
} from '@stonekeep/core';
import { SIGNATURE_FILES } from '@stonekeep/core/signing';
import { typed } from './hint.js';
import type { Io } from './index.js';
import { withNewNames } from './option-names.js';
import { findPerson, sharesWord, tooShort, wordsOf, type Allowed } from './person-search.js';
import { signReport } from './signing-commands.js';

const HELP = `stonekeep panel: pliki dla panelu agencji i odpowiedzi z panelu

Polecenia plik i odpowiedzi <plik> niczego nie wysyłają i nie łączą się z siecią. Plik przenosisz ręcznie
albo wysyłasz osobnym poleceniem: stonekeep panel wyslij <plik>, po jednorazowym stonekeep panel polacz.
Panel nie zapisuje niczego w repozytorium.

Bezpośrednie połączenie z panelem (polacz, wyslij, stan, odpowiedzi --pobierz, automat, rozlacz):
  stonekeep panel polacz --help

Plik do panelu:
  stonekeep panel plik --type sprawa  --project <p> --report <raport.json> --status <ocena.json> --folder <raport sprawy> --person <plik> -o <plik.json>
  stonekeep panel plik --type wydanie --project <p> --folder <raport> --technical <szczegóły> -o <plik.json>
  stonekeep panel plik --type ankieta --project <p> --folder <pakiet> -o <plik.json>

Odpowiedzi administratora danych (klienta) z panelu, z opinią IOD, jeśli ją dał:
  stonekeep panel odpowiedzi <plik.json> --project <p> --sha256 <suma z panelu> --technical <szczegóły> [--apply]

Opcje:
  --project <nazwa>        Adres projektu w panelu
  --report <plik>          Raport z wykonania: stonekeep delete … -o <plik>
  --status <plik>          Ocena sprawy: stonekeep request-status … --json > <plik>
  --folder <folder>        Folder raportu (report create, wydanie) albo pakietu (ankieta pakiet)
  --technical <folder>     Szczegóły dla programistów z polecenia stonekeep wydanie
  --person <plik>          Dane osoby, po jednej wartości w wierszu: e-mail, imię i nazwisko, numer klienta.
                           Plik zostaje na tym komputerze. Służy do sprawdzenia, czy nic z niego nie trafia do panelu
  -o, --out <plik>         Plik dla panelu: przeniesiesz go ręcznie albo wyślesz (panel wyslij <plik>)
  --key <plik>             Podpisz kluczem z polecenia stonekeep report keygen
  --passphrase-env <VAR>   Zmienna środowiskowa z hasłem klucza
  --policy <plik>          Plik z decyzjami o polach (domyślnie ${POLICY_FILENAME})
  --apply                  Zapisz dopuszczone odpowiedzi w tym pliku. Bez tej opcji polecenie tylko je pokazuje

Kody wyjścia:
  0  plik powstał; odpowiedzi dopuszczają całą zmianę
  1  odpowiedzi: coś jest niedopuszczone, nie ustalono albo nie ma odpowiedzi
  2  odmowa: plik jest z innego projektu, zmieniony, niespójny albo zawiera dane osoby
`;

const MAX_BYTES = 2 * 1024 * 1024;
const KIND = 'stonekeep-most';

type Json = Record<string, unknown>;
const sha256 = (data: string | Uint8Array): string =>
  createHash('sha256').update(data).digest('hex');
const isObject = (v: unknown): v is Json =>
  typeof v === 'object' && v !== null && !Array.isArray(v);
function refuse(message: string): never {
  throw new StonekeepError('SAFETY', message);
}

/** `file` is the name in the list of fields that the program fills; `what` is for the person. */
function notPersonal(
  file: string,
  value: unknown,
  known: readonly string[],
  names: ReadonlySet<string>,
  { what = file, allowed }: { what?: string; allowed?: Allowed } = {},
): void {
  const found = findPerson(file, value, known, names, allowed);
  if (found === undefined) return;
  const field = found.at.slice(file.length + 1).replaceAll('[]', '') || 'treść';
  refuse(
    {
      form: `${what}: w polu ${field} jest coś innego, niż wpisuje tam program. Przygotuj raport jeszcze raz i nie zmieniaj go ręcznie.`,
      person: `${what}: są tu dane osoby (${field}). Wpisz rolę lub numer sprawy zamiast tej wartości. Przyczyną może być też jedno słowo z pliku --person, np. samo imię.`,
      // The value stays out of the message: it would end in the log of somebody's CI.
      unknown:
        `${what}: są tu dane osoby albo inny adres e-mail lub długi numer (${field}). Nie ma tej wartości w pliku --person, więc program nie wie, czyja jest. ` +
        'Dane osoby zastąp rolą albo numerem sprawy. Jeśli to dane samej firmy, np. jej NIP lub telefon, wpisz raz w stonekeep.config.json dokładnie tę wartość z tego pola i powód: ' +
        '"panel": { "allow": { "<wartość>": "<co to jest, np. NIP sklepu>" } }. Panel pokaże, co dopuszczono.',
    }[found.why],
  );
}

// ---------------------------------------------------------------------------
// Reading

function read(io: Io, file: string, what: string): string {
  const path = resolve(io.cwd, file);
  const found = existsSync(path) ? statSync(path) : undefined;
  if (!found?.isFile()) throw new StonekeepError('CONFIG', `Nie ma pliku: ${what}`);
  if (found.size > MAX_BYTES) throw new StonekeepError('CONFIG', `Plik jest za duży: ${what}`);
  return readFileSync(path, 'utf8');
}

const keysIn = (v: unknown): number =>
  typeof v !== 'object' || v === null
    ? 0
    : Object.values(v).reduce<number>(
        (n, x) => n + keysIn(x),
        isObject(v) ? Object.keys(v).length : 0,
      );

/**
 * A JSON object. A key that stands twice is refused: the parser keeps the second value, so nobody would
 * see what is in the first. In valid JSON a text before a colon is always a key.
 */
function object(text: string, what: string): Json {
  let v: unknown;
  try {
    v = JSON.parse(text);
  } catch {
    v = undefined;
  }
  if (!isObject(v)) return refuse(`To nie jest czytelny plik JSON: ${what}`);
  let keys = 0;
  for (const m of text.matchAll(/"(?:[^"\\]|\\.)*"(\s*:)?/g)) if (m[1] !== undefined) keys += 1;
  return keys === keysIn(v) ? v : refuse(`W pliku JSON ten sam klucz stoi dwa razy: ${what}`);
}

function personFile(io: Io, file: string | undefined): string[] {
  if (file === undefined) return [];
  const values = read(io, file, '--person')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l !== '');
  return values.length > 0 ? values : refuse('Plik --person jest pusty.');
}

const text = { type: 'string' } as const;
const OPTIONS = {
  type: text,
  project: text,
  report: text,
  status: text,
  folder: text,
  technical: text,
  person: text,
  key: text,
  'passphrase-env': text,
  out: { type: 'string', short: 'o' },
  sha256: text,
  policy: text,
  apply: { type: 'boolean', default: false },
  help: { type: 'boolean', short: 'h', default: false },
} as const;
const parse = (args: readonly string[]) =>
  parseArgs({
    args: withNewNames('panel', args),
    strict: true,
    allowPositionals: true,
    options: OPTIONS,
  });
type Flags = ReturnType<typeof parse>['values'];

/** The value of an option that this command cannot do without. */
function need(flags: Flags, name: Exclude<keyof Flags, 'apply' | 'help'>): string {
  const value = flags[name];
  if (!value)
    throw new StonekeepError(
      'CONFIG',
      `Podaj ${name === 'out' ? '-o' : `--${name}`}. Zobacz: stonekeep panel --help`,
    );
  return value;
}

// ---------------------------------------------------------------------------
// To the panel

type Files = Map<string, string>;
const DETAILS = 'szczegoly-techniczne.json';

/** The manifest of a report names the sum of each of its files. */
function listed(files: Files, manifest: string, paths: readonly string[]): void {
  const list = object(files.get(manifest) ?? '', manifest)['files'];
  for (const path of paths) {
    const name = path.split('/').pop();
    const sum = sha256(files.get(path) ?? '');
    if (
      !Array.isArray(list) ||
      !list.some((f) => isObject(f) && f['path'] === name && f['sha256'] === sum)
    )
      refuse(`Plik ${path} zmienił się po przygotowaniu raportu. Przygotuj raport jeszcze raz.`);
  }
}

/** Each part of a case names its project. Says which name was found where. */
function namedAs(project: string, found: unknown, part: string): void {
  if (found !== project)
    refuse(
      `Raport sprawy dotyczy innego projektu: w pliku ${part} jest „${printable(String(found))}”, a --project to „${printable(project)}”. W obu poleceniach podaj tę samą nazwę: adres projektu w panelu.`,
    );
}

const resources = (v: unknown): string =>
  JSON.stringify(
    (Array.isArray(v) ? v : [])
      .map((r) => (isObject(r) ? `${String(r['connector'])}:${String(r['resource'])}` : ''))
      .sort(),
  );

/** The files of one kind, checked against each other, and what to tell the person about them. */
function collect(flags: Flags, io: Io): { files: Files; says: string[] } {
  const files: Files = new Map();
  const take = (path: string, file: string): string => {
    const content = read(io, file, path);
    files.set(path, content);
    return content;
  };
  const folder = need(flags, 'folder');
  if (flags.type === 'ankieta') {
    const manifest = object(take('MANIFEST.json', join(folder, 'MANIFEST.json')), 'MANIFEST.json');
    if (manifest['kind'] !== 'stonekeep-ankieta-pakiet') refuse('To nie jest pakiet ankiety.');
    return { files, says: [] };
  }
  if (flags.type === 'wydanie') {
    const manifest = take('manifest.json', join(folder, 'manifest.json'));
    take('raport-wydania.json', join(folder, 'raport-wydania.json'));
    const details = take(DETAILS, join(need(flags, 'technical'), DETAILS));
    listed(files, 'manifest.json', ['raport-wydania.json']);
    if (object(details, DETAILS)['clientReport'] !== sha256(manifest))
      refuse('Szczegóły techniczne i raport pochodzą z dwóch różnych poleceń.');
    return {
      files,
      says: [`Suma szczegółów, których dotyczą odpowiedzi z panelu: ${sha256(details)}`],
    };
  }
  const run = object(take('raport.json', need(flags, 'report')), '--report');
  const status = object(take('ocena.json', need(flags, 'status')), '--status');
  const manifest = take('raport-sprawy/manifest.json', join(folder, 'manifest.json'));
  const client = 'raport-sprawy/raport-dla-klienta.json';
  take(client, join(folder, 'raport-dla-klienta.json'));
  const appendix = 'raport-sprawy/zalacznik-techniczny.json';
  const technical = object(take(appendix, join(folder, 'zalacznik-techniczny.json')), appendix);
  listed(files, 'raport-sprawy/manifest.json', [client, appendix]);
  if (run['operation'] !== 'delete') refuse('--report nie jest raportem z usunięcia.');
  // Each part names its project, and the panel compares it with the address of the project.
  for (const part of ['raport-sprawy/manifest.json', client, appendix])
    namedAs(flags.project ?? '', object(files.get(part) ?? '', part)['project'], part);
  if (technical['runId'] !== run['id'])
    refuse('Raport sprawy opisuje inne wykonanie niż --report.');
  const request = isObject(run['request']) ? run['request'] : {};
  if (resources(request['resources']) !== resources(status['resources']))
    refuse('Ocena sprawy dotyczy innego wykonania niż --report.');
  const plan = isObject(run['plan']) ? run['plan']['code'] : undefined;
  const sum = technical['deletionSha256'];
  if (typeof sum === 'string' && sum !== sha256(files.get('raport.json') ?? ''))
    refuse(
      'Plik --report zmienił się po przygotowaniu raportu sprawy. Wróć do pliku, który zapisało stonekeep delete, albo przygotuj raport sprawy jeszcze raz.',
    );
  return {
    files,
    says: [
      typeof plan === 'string'
        ? `Kod planu: ${plan}. Panel zamknie wniosek tylko wtedy, gdy zatwierdzono w nim ten kod.`
        : 'W raporcie nie ma kodu planu, więc panel nie zamknie wniosku.',
      status['decision'] === 'closable' && run['dryRun'] === false
        ? status['beforeClosing'] === undefined
          ? 'Według oceny usunięcie można zamknąć.'
          : 'Program nie ma już nic do zrobienia. Zanim zamkniesz wniosek, przejrzyj miejsca, które wymienia request-status.'
        : 'Według oceny usunięcia nie można jeszcze zamknąć. Panel pokaże, czego brakuje.',
      `Raport sprawy, suma manifestu SHA-256: ${sha256(manifest)}`,
      typeof sum === 'string'
        ? 'Raport z wykonania to ten sam plik, z którego powstał raport sprawy.'
        : 'Raport sprawy nie zna sumy raportu z wykonania, bo zrobiła go starsza wersja. Nikt nie sprawdził, czy ten plik zmieniono później.',
    ],
  };
}

/** The same content, whatever the order of the keys. */
const canonical = (v: unknown): string =>
  JSON.stringify(v, (_, x: unknown) =>
    isObject(x) ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => (a < b ? -1 : 1))) : x,
  );

/**
 * The assessment is worked out again from the report and from what people approved and confirmed in it.
 * A byte that changed before the signature is signed like any other, so this is the place to notice it.
 */
function assessedFrom(files: Files, projectDir: string): void {
  const run = object(files.get('raport.json') ?? '', '--report') as unknown as AssessableReport;
  const status = object(files.get('ocena.json') ?? '', '--status');
  const listOf = (v: unknown): Json[] => (Array.isArray(v) ? v.filter(isObject) : []);
  const judged = listOf(status['resources']);
  const again = judgeRun(run, {
    capabilities: createProjectRegistry(projectDir).listCapabilities(),
    approvals: judged.flatMap((r) =>
      isObject(r['approval']) ? [r['approval'] as unknown as RetentionApproval] : [],
    ),
    confirmations: judged.flatMap((r) =>
      isObject(r['confirmation']) ? [r['confirmation'] as unknown as ManualConfirmation] : [],
    ),
    savedFile: true,
  });
  const parts: readonly (keyof RequestAssessment)[] = [
    'decision',
    'canConfirm',
    'resources',
    'nextActions',
    'problems',
    'beforeClosing',
  ];
  /** A step is done when the resource it settles says the same. */
  const confirmed = (list: Json[]): string[] => [
    ...new Set(
      list
        .flatMap((x) => (isObject(x['confirmation']) ? [canonical(x['confirmation'])] : []))
        .sort(),
    ),
  ];
  const steps = listOf(status['manualSteps']);
  if (
    parts.some((k) => canonical(again[k]) !== canonical(status[k])) ||
    canonical(confirmed(steps)) !== canonical(confirmed(judged)) ||
    steps.some((s) => (s['state'] === 'confirmed') !== isObject(s['confirmation']))
  )
    refuse(
      'Ocena nie wynika z tego raportu z wykonania: ktoś zmienił jeden z plików, zatwierdzenie straciło ważność albo ocenę zrobiła starsza wersja programu, a ta zna więcej miejsc, które trzeba sprawdzić. Zrób ocenę jeszcze raz: stonekeep request-status <raport.json> --json',
    );
}

/** The signature of `report sign` over the same files, made in a folder of its own. */
function sign(files: Files, project: string, flags: Flags, io: Io): void {
  const dir = makeTemporary('stonekeep-panel-');
  try {
    for (const [path, content] of files) {
      const to = join(dir, ...path.split('/'));
      mkdirSync(dirname(to), { recursive: true });
      writeFileSync(to, content);
    }
    const silent: Io = { ...io, stdout: () => undefined };
    signReport(
      dir,
      { key: flags.key, passphraseEnv: flags['passphrase-env'] },
      { project },
      silent,
    );
    for (const name of SIGNATURE_FILES) files.set(name, readFileSync(join(dir, name), 'utf8'));
  } finally {
    removeTemporary(dir);
  }
}

function toPanel(flags: Flags, io: Io): number {
  const { type: typ } = flags;
  if (typ !== 'sprawa' && typ !== 'wydanie' && typ !== 'ankieta')
    throw new StonekeepError('CONFIG', 'Podaj --type sprawa, wydanie albo ankieta.');
  const project = need(flags, 'project');
  const output = need(flags, 'out');
  // Only a case is about one person, and only the caller knows who that is.
  const known = personFile(io, typ === 'sprawa' ? need(flags, 'person') : flags.person);
  const { files, says } = collect(flags, io);
  // What the reports call the client and the project stands in all of them.
  const called = ['raport-sprawy/raport-dla-klienta.json', 'raport-wydania.json']
    .map((path) => files.get(path))
    .flatMap((text) => (text === undefined ? [] : [object(text, 'raport')]));
  const names = wordsOf(project, ...called.flatMap((r) => [r['client'], r['project']]));
  const { panelAllow } = loadConfig(io.cwd);
  // What the program writes into its own instructions needs no line in the config.
  const reasons: Readonly<Record<string, string>> = { ...panelAllow, ...PROVIDER_CONTACTS };
  const allowed: Allowed = { values: Object.keys(reasons), used: new Set() };
  notPersonal('--project', project, known, names);
  for (const [path, content] of files)
    notPersonal(path, object(content, path), known, names, { allowed });
  const letThrough = [...allowed.used].map((v) => ({ wartosc: v, powod: reasons[v] ?? '' }));
  // A reason is typed by a person too.
  notPersonal(
    'stonekeep.config.json',
    letThrough.map((x) => x.powod),
    known,
    names,
  );
  if (typ === 'sprawa') assessedFrom(files, io.cwd);
  if (flags.key !== undefined) sign(files, project, flags, io);
  const bridge = {
    kind: KIND,
    version: 1,
    direction: 'do-panelu',
    type: typ,
    project,
    createdAt: new Date().toISOString().replace(/\.\d+Z$/, 'Z'),
    tool: { name: '@stonekeep/cli', version: VERSION },
    ...(letThrough.length > 0 ? { dopuszczone: letThrough } : {}),
    files: [...files].map(([path, t]) => ({ path, sha256: sha256(t), text: t })),
  };
  const content = `${JSON.stringify(bridge, null, 2)}\n`;
  if (Buffer.byteLength(content) > MAX_BYTES)
    refuse('Plik miałby ponad 2 MB. Panel go nie przyjmie.');
  writeFileSync(resolve(io.cwd, output), content, { flag: 'wx' });
  io.stdout(
    `Plik dla panelu: ${output}\n${says.map((s) => `${s}\n`).join('')}` +
      `SHA-256 pliku: ${sha256(content)}\n` +
      letThrough
        .filter((x) => Object.hasOwn(panelAllow, x.wartosc))
        .map(
          (x) => `Dopuszczone w stonekeep.config.json: ${printable(x.powod)}. Panel to pokaże.\n`,
        )
        .join('') +
      (flags.key === undefined
        ? 'Plik nie ma podpisu. Panel pokaże go albo odrzuci, ale sprawy nim nie zamknie: do tego potrzebny jest --key i odcisk klucza zapisany w projekcie.\n'
        : 'Plik jest podpisany. Odcisk klucza przekaż agencji innym kanałem niż plik.\n' +
          'Podpis mówi, kto podpisał te pliki. Nie mówi, że nikt nie zmienił ich wcześniej.\n') +
      (typ === 'sprawa'
        ? 'Niczego nie wysłano: dodaj plik ręcznie w panelu, na stronie wniosku, którego dotyczy.\n'
        : `Niczego nie wysłano: zaimportuj plik w panelu albo wyślij go poleceniem stonekeep panel wyslij ${output}\n`),
  );
  io.stderr(
    'Uwaga: program szuka adresów e-mail, długich numerów i wartości z pliku --person. Nazwisko znajdzie też w odmianie. Nie rozpozna innych osób, zdrobnień, przezwisk ani liczb zapisanych słowami. Przeczytaj plik, zanim go przekażesz.\n',
  );
  if (known.some((v) => sharesWord(v, names)))
    io.stderr(
      'Uwaga: jedno ze słów z pliku --person stoi też w nazwie klienta lub projektu, więc samego tego słowa program nie szuka. Całego imienia i nazwiska szuka nadal.\n',
    );
  if (known.some(tooShort))
    io.stderr(
      'Uwaga: identyfikator z jednej lub dwóch cyfr stoi w wielu miejscach jako zwykła liczba. Program znajdzie go tylko po słowie (np. „klient 1”) albo po „=” i „#”. Sprawdź to sam.\n',
    );
  return 0;
}

// ---------------------------------------------------------------------------
// From the panel

const POLICY_KEYS = new Set(['purpose', 'owner', 'recipients', 'retention', 'noticeReview']);
const DECISIONS = new Set<unknown>(['dopuszczone', 'niedopuszczone', 'nie ustalono']);

/**
 * Who answers: the controller, through a person it authorised. Files from before that say `IOD`; they are
 * read and shown as what they say.
 */
const ROLES = ['administrator danych', 'IOD'] as const;
const OPINIONS: readonly unknown[] = ['bez uwag', 'z uwagami', 'odradzam'];

/** The opinion of the IOD about the whole file, as lines. It is shown and never changes an answer. */
function opinionIn(bridge: Json): string[] {
  const given = bridge['opinia'];
  const despite = bridge['uzasadnienieMimoOpinii'];
  if (despite !== undefined && typeof despite !== 'string')
    refuse('Uzasadnienie mimo opinii IOD nie jest tekstem.');
  if (given === undefined) return ['Opinii IOD nie ma w pliku.'];
  const { role, ocena, text: said, on } = isObject(given) ? given : {};
  const text = typeof said === 'string' ? said.trim() : undefined;
  if (
    role !== 'IOD' ||
    !OPINIONS.includes(ocena) ||
    text === undefined ||
    (text === '' && ocena !== 'bez uwag') ||
    typeof on !== 'string' ||
    !/^\d{4}-\d{2}-\d{2}$/.test(on)
  )
    return refuse(
      'Opinia IOD w pliku jest niepełna albo ma postać, której ta wersja nie zna. Pobierz plik z panelu jeszcze raz albo użyj nowszego Stonekeep.',
    );
  return [
    `Opinia IOD z ${on}: ${String(ocena)}${text === '' ? '' : `. ${text}`}`,
    ...(typeof despite === 'string' && despite.trim() !== ''
      ? [`Administrator danych zdecydował mimo opinii: ${despite.trim()}`]
      : []),
  ];
}

interface Entry {
  id: string;
  no: string;
  kind: string;
  fieldId: string;
  category?: string;
  recipient?: string;
  decision: string;
}

/** A recipient that the client forbids for this field, judged as `stonekeep pr` does it. */
function bannedRecipient(
  entry: Entry,
  policy: Json,
  io: Io,
): { recipient: string; rule: string } | undefined {
  const path = resolve(io.cwd, CHANGE_POLICY_FILENAME);
  const recipients = policy['recipients'];
  if (!existsSync(path) || !Array.isArray(recipients)) return undefined;
  const rules = parseChangePolicy(readFileSync(path, 'utf8'));
  const bans = new Set(rules.prohibitions.map((p) => p.id));
  const same = (a: string, b: string): boolean => a.trim().toLowerCase() === b.trim().toLowerCase();
  for (const recipient of recipients.map(String)) {
    const { decision, because } = verdictOf(
      {
        kind: 'new-recipient',
        fieldId: entry.fieldId,
        category: entry.category,
        sink: 'external',
        ...(rules.aiRecipients.some((r) => same(r, recipient)) ? { ai: true as const } : {}),
        recipient,
        certain: true,
      },
      rules,
      dateInZone(new Date().toISOString()),
    );
    if (decision === 'block' && bans.has(because)) return { recipient, rule: because };
  }
  return undefined;
}

function fromPanel(file: string, flags: Flags, io: Io): number {
  const sum = need(flags, 'sha256').trim().toLowerCase();
  const project = need(flags, 'project');
  const content = read(io, file, 'odpowiedzi z panelu');
  if (sha256(content) !== sum)
    refuse('Suma pliku jest inna niż podana. Plik zmieniono albo suma jest z innego pliku.');
  const bridge = object(content, 'odpowiedzi z panelu');
  const { answers } = bridge;
  if (
    bridge['kind'] !== KIND ||
    bridge['version'] !== 1 ||
    bridge['direction'] !== 'z-panelu' ||
    bridge['type'] !== 'odpowiedzi' ||
    !Array.isArray(answers)
  )
    return refuse('To nie są odpowiedzi z panelu w znanej wersji.');
  if (bridge['project'] !== project) refuse('Odpowiedzi dotyczą innego projektu.');
  notPersonal('odpowiedzi', bridge, personFile(io, flags.person), wordsOf(project), {
    what: 'odpowiedzi z panelu',
  });
  const details = read(io, join(need(flags, 'technical'), DETAILS), DETAILS);
  const reply = bridge['inReplyTo'];
  if (!isObject(reply) || reply['sha256'] !== sha256(details))
    refuse('Odpowiedzi dotyczą innej wersji zmiany.');
  const opinion = opinionIn(bridge);

  const entries = object(details, DETAILS)['entries'] as Entry[];
  const open = new Map<unknown, Entry>(entries.map((x) => [x.id, x]));
  const fields: Record<string, FieldPolicy> = {};
  const lines: string[] = [];
  const answeredBy = new Set<(typeof ROLES)[number]>();
  let stopped = 0;
  for (const a of answers) {
    const entry = isObject(a) ? open.get(a['entryId']) : undefined;
    if (!isObject(a) || entry === undefined || a['fieldId'] !== entry.fieldId)
      return refuse('Odpowiedź dotyczy pozycji spoza tej zmiany albo jest podana dwa razy.');
    open.delete(entry.id);
    const { decision, reason, policy } = a;
    if (!DECISIONS.has(decision)) refuse('Nieznana decyzja w odpowiedziach z panelu.');
    const role = ROLES.find((r) => r === a['role']);
    if (role === undefined)
      return refuse(
        `Pozycja ${entry.no}: odpowiedź podaje rolę, której ta wersja nie zna. Może pochodzić z nowszego panelu: wtedy odczyta ją nowszy Stonekeep.`,
      );
    answeredBy.add(role);
    const why = typeof reason === 'string' ? reason.trim() : '';
    if (decision !== 'nie ustalono' && why === '')
      refuse(`Pozycja ${entry.no}: decyzja nie ma uzasadnienia.`);
    const to = entry.recipient ? ` → ${entry.recipient}` : '';
    lines.push(`  [${String(decision)}] ${entry.no} ${entry.fieldId}${to}${why && `: ${why}`}`);
    if (decision !== 'dopuszczone') {
      stopped += 1;
      continue;
    }
    if (entry.decision === 'block') {
      stopped += 1;
      lines.push(
        '      Zatrzymuje ją zasada klienta. Odpowiedź w panelu jej nie znosi: wyjątek wpisuje klient.',
      );
    }
    if (policy === undefined) continue;
    if (entry.kind !== 'new-field' || !isObject(policy))
      return refuse('Cel, właściciel i okres mogą dotyczyć tylko nowego pola.');
    if (Object.keys(policy).some((k) => !POLICY_KEYS.has(k)))
      refuse('W odpowiedzi jest nieznane ustawienie pola.');
    const ban = bannedRecipient(entry, policy, io);
    if (ban !== undefined)
      refuse(
        `Pozycja ${entry.no}: odbiorcy „${printable(ban.recipient)}” zabrania zasada klienta „${ban.rule}” (${CHANGE_POLICY_FILENAME}). Odpowiedź w panelu jej nie znosi. Niczego nie zapisano.`,
      );
    fields[entry.fieldId] = policy;
  }
  // An item that is only shown needs no decision of anybody.
  const unanswered = [...open.values()].filter((x) => x.decision !== 'show');
  for (const x of unanswered) lines.push(`  [brak odpowiedzi] ${x.no} ${x.fieldId}`);

  const policyName = flags.policy ?? POLICY_FILENAME;
  const policyPath = resolve(io.cwd, policyName);
  const before = existsSync(policyPath) ? readFileSync(policyPath, 'utf8') : undefined;
  const present = before === undefined ? {} : parsePolicy(before, policyName).fields;
  for (const [id, values] of Object.entries(fields))
    for (const [key, value] of Object.entries(values)) {
      const old = (present[id] as Json | undefined)?.[key];
      if (old !== undefined && JSON.stringify(old) !== JSON.stringify(value))
        refuse(
          `${policyName}: pole ${id} ma już inną decyzję (${key}). Uzgodnijcie ją i zmieńcie wpis ręcznie.`,
        );
    }
  const names = Object.keys(fields);
  // Checked as a whole before anything is written.
  const after = withFieldPolicies(before, fields);
  if (flags.apply && names.length > 0) writeFileSync(policyPath, after);

  const made = bridge['createdAt'];
  const about = bridge['podpisPlikuWydania'];
  const signed =
    typeof about === 'string'
      ? `Podpis pliku o wydaniu, według panelu: ${printable(about).slice(0, 120)}\n`
      : '';
  const day = typeof made === 'string' ? `, plik z ${printable(made).slice(0, 40)}` : '';
  io.stdout(
    `Odpowiedzi według pliku z panelu${day}. Odpowiada: ${[...answeredBy].join(', ') || 'nikt'}\n` +
      (answeredBy.has('IOD')
        ? 'Według tego pliku odpowiedział IOD. O celach i odbiorcach decyduje administrator danych (klient), a IOD doradza (art. 38 i 39 RODO): upewnij się, że to decyzja klienta.\n'
        : '') +
      opinion.map((l) => `${printable(l)}\n`).join('') +
      `${signed}${lines.map((l) => `${printable(l)}\n`).join('')}` +
      (names.length === 0
        ? 'Nie ma odpowiedzi do zapisania.\n'
        : flags.apply
          ? `Zapisano w ${policyName}: ${names.join(', ')}\n`
          : `Do zapisania w ${policyName}: ${names.join(', ')}. Niczego nie zapisano: dodaj --apply.\n`) +
      'Suma dowodzi, że pliku nie zmieniono. Nie dowodzi, kto go przygotował: plik z panelu nie ma podpisu.\n' +
      'Jeśli ktoś zmienił potem zdanie, ten plik o tym nie wie. Porównaj datę z panelem.\n',
  );
  return stopped + unanswered.length > 0 ? 1 : 0;
}

/** The first word that is no option: the command, also when an option stands before it. */
const CONNECTION = new Set(['polacz', 'wyslij', 'stan', 'automat', 'rozlacz']);

export function runPanelCommand(args: readonly string[], io: Io): number | Promise<number> {
  const named = args.find((a) => !a.startsWith('-'));
  const connection =
    named !== undefined && CONNECTION.has(named)
      ? named
      : named === 'odpowiedzi' && args.includes('--pobierz')
        ? named
        : undefined;
  // only these load the commands of the connection; `plik` and `odpowiedzi <plik>` never do
  if (connection !== undefined && args[0] === connection)
    return import('./panel-polaczenie.js').then((m) =>
      m.runConnectionCommand(connection as Parameters<typeof m.runConnectionCommand>[0], args, io),
    );
  try {
    const { values, positionals } = parse(args);
    const [what, file, ...rest] = positionals;
    if (values.help) {
      io.stdout(typed(HELP, io.env));
      return 0;
    }
    if (what === 'plik' && file === undefined) return toPanel(values, io);
    if (what === 'odpowiedzi' && file !== undefined && rest.length === 0)
      return fromPanel(file, values, io);
    throw new StonekeepError(
      'CONFIG',
      'Podaj, co zrobić: plik, odpowiedzi <plik.json>, polacz, wyslij, stan, automat albo rozlacz. Zobacz: stonekeep panel --help',
    );
  } catch (error) {
    io.stderr(`error: ${typed(errorMessage(error), io.env)}\n`);
    return 2;
  }
}

import { createHash } from 'node:crypto';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import {
  SIGNATURE_FILES,
  StonekeepError,
  check,
  commitDate,
  dateInZone,
  decisionDates,
  instantInTimeZone,
  loadConfig,
  parseCase,
  parseReportLabels,
  parseRequestDecisions,
  printable,
  printableText,
  readDataMap,
  type RequestDecisions,
  type ReviewResult,
} from '@stonekeep/core';
import {
  buildChangeReport,
  buildReports,
  changeStateWord,
  collectReportContext,
  createProjectRegistry,
  renderChangeReportHtml,
  renderClientReportHtml,
  renderTechnicalAppendixHtml,
  verifyReportFolder,
  writeReportFolder,
  type AssessableReport,
  type ManualConfirmation,
  type RetentionApproval,
  type VerifyProblem,
} from '@stonekeep/connectors';
import { speaking } from './hint.js';
import { differencesPl, identityLines, identityOf } from './report-identity.js';
import {
  EXIT_SIGNATURE,
  checkSigningKey,
  keygen,
  signCommand,
  signReport,
  verifySigned,
} from './signing-commands.js';
import { unknownFieldsPl } from './request-dates.js';
import { reviewAgainst } from './review-command.js';
import { textsOf } from './scan-text.js';
import { projectName } from './project-name.js';
import type { Io } from './index.js';

const MAX_INPUT_BYTES = 20 * 1024 * 1024;

export interface ReportFlags {
  client?: string | undefined;
  /** Who makes the report: firm, role, contact. */
  issuer?: string | undefined;
  project?: string | undefined;
  caseNumber?: string | undefined;
  /** JSON of `stonekeep delete -o`. */
  deletion?: string | undefined;
  /** Case file (`DsarCase`). */
  caseFile?: string | undefined;
  decisions?: string | undefined;
  labels?: string | undefined;
  base?: string | undefined;
  out?: string | undefined;
  demonstration: boolean;
  /** `verify`: the release the report has to be about. */
  release?: string | undefined;
  manifestSha256?: string | undefined;
  /** Private key: `create` signs the report right after writing it. */
  key?: string | undefined;
  publicKey?: string | undefined;
  fingerprint?: string | undefined;
  passphraseEnv?: string | undefined;
  force?: boolean | undefined;
}

const USAGE =
  'usage, what a change brings:\n' +
  '       stonekeep report create --client <name> --base <git ref> -o <new folder>\n' +
  '         [--issuer <firm, role, contact>] [--project <name>] [--case <number of the change>]\n' +
  '         [--labels <file.yaml>] [--demonstration]\n' +
  "usage, a person's request:\n" +
  '       stonekeep report create --client <name> --project <name> --case <number> -o <new folder>\n' +
  '         [--deletion <report.json>] [--case-file <case.json>] [--decisions <file.yaml>]\n' +
  '         [--issuer <firm, role, contact>] [--labels <file.yaml>] [--base <git ref>] [--demonstration]\n' +
  '       stonekeep report verify <folder> [--manifest-sha256 <sum>] [--client <name>] [--case <number>] [--release <version>]\n' +
  'usage, signature (Ed25519, offline):\n' +
  '       stonekeep report keygen -o <private key file> [--passphrase-env VAR] [--force]\n' +
  '       stonekeep report sign <folder> --key <private key file> [--passphrase-env VAR]\n' +
  '       stonekeep report verify <folder> --public-key <file.pub> | --fingerprint <fingerprint>\n' +
  '       stonekeep report create ... --key <private key file>   signs the new report at once';

/** Read an input file. Messages name the kind of file, never its content. */
function read(io: Io, file: string, what: string): string {
  const path = resolve(io.cwd, file);
  if (!existsSync(path) || !statSync(path).isFile()) {
    throw new StonekeepError('CONFIG', `${what} not found: ${file}`);
  }
  if (statSync(path).size > MAX_INPUT_BYTES) {
    throw new StonekeepError('CONFIG', `${what} is too large`);
  }
  return readFileSync(path, 'utf8');
}

function readJson(io: Io, file: string, what: string): unknown {
  try {
    return JSON.parse(read(io, file, what));
  } catch (error) {
    if (error instanceof StonekeepError) throw error;
    throw new StonekeepError('CONFIG', `${what} is not valid JSON`); // the parser quotes the text
  }
}

function reviewOf(base: string, root: string): ReviewResult {
  const config = loadConfig(root);
  return reviewAgainst(base, config, check(config, readDataMap(config.datamapPath))).result;
}

/** Entities of the data map, to notice a table that the deletion report leaves out. */
function mapTables(io: Io): string[] {
  try {
    const { datamapPath } = loadConfig(io.cwd);
    if (!existsSync(datamapPath)) return [];
    return [...new Set(readDataMap(datamapPath).fields.map((f) => f.entity))];
  } catch {
    io.stderr(
      'Uwaga: nie odczytano mapy danych, więc nie sprawdzono, czy raport wymienia wszystkie tabele.\n',
    );
    return [];
  }
}

/** Only a change of the schema: nothing about a person, so nothing is asked about a case. */
const isChangeOnly = (flags: ReportFlags): boolean =>
  flags.base !== undefined &&
  flags.deletion === undefined &&
  flags.caseFile === undefined &&
  flags.decisions === undefined;

/** The true names, each sign that could not be seen written as JSON writes it. */
const json = (value: unknown): string => `${printableText(JSON.stringify(value, null, 2))}\n`;

const KEEP_SUM =
  'Zapisz tę sumę poza folderem raportu, np. w zgłoszeniu. Bez niej nie wykryjesz podmiany pliku razem z manifestem.\n';
const READ_FIRST =
  'Uwaga: program nie rozpoznaje imion, nazwisk ani adresów, a hasła i klucze tylko po typowym zapisie.';

/** Open questions on the screen; the report has more. */
const SHOWN = 15;
/** The same pointer as in the report for a pull request: the entries are in the scan. */
const SETTLE_BY_TABLE =
  'Pola do sprawdzenia rozstrzyga się tabelami: gotowy wpis dla każdej tabeli pokazuje stonekeep scan --dry-run --pytania, a wkleja się go do „overrides” w stonekeep.config.json.';

function createChange(flags: ReportFlags, io: Io): number {
  const { client, out, base } = flags;
  if (!client || !out || base === undefined) throw new StonekeepError('CONFIG', USAGE);
  checkSigningKey(out, flags, io);
  const config = loadConfig(io.cwd);
  const checked = check(config, readDataMap(config.datamapPath));
  const review = reviewAgainst(base, config, checked);
  const say = textsOf('pl');
  const context = collectReportContext(io.cwd);
  const report = buildChangeReport({
    client,
    issuer: flags.issuer,
    project: flags.project ?? projectName(config, io),
    reference: flags.caseNumber,
    today: dateInZone(new Date().toISOString()),
    demonstration: flags.demonstration,
    labels:
      flags.labels === undefined
        ? undefined
        : parseReportLabels(read(io, flags.labels, 'Labels file')),
    context,
    base: review.base,
    comparedWith: {
      label: base,
      on: review.base.commit === undefined ? null : commitDate(io.cwd, review.base.commit),
    },
    head: review.head,
    review: review.result,
    unsure: {
      toCheck: checked.toCheck.map((f) => ({ ...f, why: say.why[f.why] })),
      notRead: checked.notChecked.map((n) => ({ ...n, what: say.what(n) })),
      notAssessed: checked.notAssessed.length,
    },
    decidedOn: decisionDates(io.cwd),
  });
  const written = writeReportFolder(
    resolve(io.cwd, out),
    [
      { path: 'raport-zmiany.html', content: renderChangeReportHtml(report) },
      { path: 'raport-zmiany.json', content: json(report) },
    ],
    {
      project: report.project,
      caseNumber: report.reference,
      runId: null,
      simulation: report.simulation,
    },
  );
  io.stdout(
    `Raport zmiany: ${relative(io.cwd, resolve(io.cwd, out)) || out}\n${changeStateWord(report)}\n` +
      'Porównano spis pól i decyzje, nie kod. Czy dane trafiają w nowe miejsce i czy nadal są maskowane, sprawdza stonekeep pr albo stonekeep wydanie z tym samym --base; projekt musi mieć sekcję flows (stonekeep flows --init).\n',
  );
  for (const gap of report.gaps) io.stdout(`  brakuje: ${printable(gap)}\n`);
  for (const f of report.added)
    io.stdout(
      `  ${f.decision ? 'nowe, z decyzją' : 'nowe, do decyzji'}: ${printable(f.name)}  ${printable(f.file)}:${f.line}\n`,
    );
  for (const f of report.removed) io.stdout(`  zniknęło: ${printable(f.name)}\n`);
  for (const o of report.other)
    io.stdout(`  ${printable(o.text)}${o.question === null ? '' : `. ${o.question}`}\n`);
  for (const f of report.toCheck.fields.slice(0, SHOWN))
    io.stdout(`  sprawdź sam: ${printable(f.name)}  ${printable(f.file)}:${f.line}  ${f.why}\n`);
  for (const n of report.notRead.places.slice(0, SHOWN))
    io.stdout(
      `  nie odczytano: ${printable(n.file)}${n.line === null ? '' : `:${n.line}`}  ${printable(n.what)}\n`,
    );
  const more =
    Math.max(0, report.toCheck.total - SHOWN) + Math.max(0, report.notRead.total - SHOWN);
  if (more > 0) io.stdout(`  ... i jeszcze ${more} (pełna lista: stonekeep scan --json)\n`);
  if (report.toCheck.total > 0) io.stdout(`  ${SETTLE_BY_TABLE}\n`);
  io.stdout(
    `Suma manifestu SHA-256: ${written.manifestSha256}\n${KEEP_SUM}` +
      'Odpowiedzi klienta zapisz w stonekeep.policy.yaml i przygotuj raport jeszcze raz.\n',
  );
  io.stderr(
    `${READ_FIRST} Cele i role pochodzą z pliku polityki. Przeczytaj raport, zanim go wyślesz.\n`,
  );
  if (flags.key !== undefined)
    signReport(
      out,
      flags,
      {
        project: report.project,
        revisions: { base: review.base.commit ?? null, head: context.commit },
        scope: {
          filesRead: checked.filesScanned,
          unsupportedFiles: new Set(
            checked.notChecked.filter((x) => x.kind === 'form').map((x) => x.file),
          ).size,
          parseErrors: checked.incomplete.length,
          notChecked: checked.notChecked.length,
          toCheck: checked.toCheck.length,
          notes: context.dirty
            ? [
                'Drzewo robocze miało niezatwierdzone zmiany: rewizja końcowa nie opisuje ich w całości.',
              ]
            : [],
        },
      },
      io,
    );
  return 0;
}

function create(flags: ReportFlags, io: Io): number {
  if (isChangeOnly(flags)) return createChange(flags, io);
  const { client, project, caseNumber, out } = flags;
  if (!client || !project || !caseNumber || !out) throw new StonekeepError('CONFIG', USAGE);
  checkSigningKey(out, flags, io);
  const today = dateInZone(new Date().toISOString());
  const decisions: RequestDecisions =
    flags.decisions === undefined
      ? { retentionApprovals: [], confirmations: [], tasks: [], requests: [], extensions: [] }
      : parseRequestDecisions(read(io, flags.decisions, 'Decisions file'));
  io.stderr(unknownFieldsPl(decisions));

  const built = buildReports({
    client,
    issuer: flags.issuer,
    project,
    caseNumber,
    today,
    demonstration: flags.demonstration,
    context: collectReportContext(io.cwd),
    mapTables: mapTables(io),
    capabilities: createProjectRegistry(io.cwd).listCapabilities(),
    approvals: decisions.retentionApprovals as unknown as RetentionApproval[],
    confirmations: decisions.confirmations as unknown as ManualConfirmation[],
    ...(flags.labels !== undefined
      ? { labels: parseReportLabels(read(io, flags.labels, 'Labels file')) }
      : {}),
    ...(flags.deletion !== undefined
      ? {
          deletion: {
            report: readJson(io, flags.deletion, 'Deletion report') as AssessableReport,
            savedFile: true,
            sha256: createHash('sha256')
              .update(read(io, flags.deletion, 'Deletion report'))
              .digest('hex'),
          },
        }
      : {}),
    ...(flags.caseFile !== undefined
      ? { dsar: { case: parseCase(readJson(io, flags.caseFile, 'Case file')) } }
      : {}),
    ...(flags.base !== undefined
      ? { review: { project, result: reviewOf(flags.base, io.cwd) } }
      : {}),
  });

  const written = writeReportFolder(
    resolve(io.cwd, out),
    [
      { path: 'raport-dla-klienta.html', content: renderClientReportHtml(built.client) },
      { path: 'raport-dla-klienta.json', content: json(built.client) },
      { path: 'zalacznik-techniczny.html', content: renderTechnicalAppendixHtml(built.technical) },
      { path: 'zalacznik-techniczny.json', content: json(built.technical) },
    ],
    {
      project: built.technical.project,
      caseNumber: built.technical.caseNumber,
      runId: built.technical.runId,
      simulation: built.technical.simulation,
    },
  );
  const state = {
    closed: 'zamknięte',
    closed_unfulfilled: 'zamknięte, nie wykonano w całości',
    to_complete: 'do uzupełnienia',
    simulation: 'symulacja',
  }[built.client.state];
  io.stdout(`Raport: ${relative(io.cwd, resolve(io.cwd, out)) || out}\nStan: ${state}\n`);
  for (const r of built.client.results) {
    io.stdout(`  ${r.right}: ${r.result}${r.reason === null ? '' : ` (${r.reason})`}\n`);
  }
  for (const t of built.client.openTasks) io.stdout(`  do zrobienia: ${t.text} (${t.owner})\n`);
  // The tasks are words for the client's report; the person at the keyboard needs the options.
  if (!isChangeOnly(flags) && (flags.deletion === undefined || flags.caseFile === undefined))
    io.stdout(
      `  Jak dołączyć: ${[
        ...(flags.deletion === undefined
          ? [
              'raport z wykonania to --deletion <plik>, czyli plik zapisany przez delete albo export z -o',
            ]
          : []),
        ...(flags.caseFile === undefined
          ? ['sprawę z rejestru wniosków podaje --case-file <plik>']
          : []),
      ].join('; ')}. Potem utwórz raport jeszcze raz w nowym folderze.\n`,
    );
  io.stdout(
    `Suma manifestu SHA-256: ${written.manifestSha256}\n` +
      KEEP_SUM +
      'Raport dla klienta i załącznik techniczny to osobne dokumenty. Załącznika nie wysyłaj klientowi końcowemu.\n',
  );
  io.stderr(READ_FIRST + ' Dotyczy to nazw, ról i dowodów. Przeczytaj raport, zanim go wyślesz.\n');
  if (flags.key !== undefined)
    signReport(
      out,
      flags,
      {
        project: built.technical.project,
        revisions: { base: null, head: collectReportContext(io.cwd).commit },
        scope: {
          notes: [
            'Raport o żądaniu osoby: nie obejmuje skanu kodu, więc zakres skanu nie jest zapisany.',
          ],
        },
      },
      io,
    );
  return 0;
}

const PROBLEM_PL: Readonly<Record<VerifyProblem['code'], string>> = {
  missing_file: 'brakuje pliku',
  changed_file: 'plik zmieniono po przygotowaniu raportu',
  extra_file: 'plik spoza raportu',
  unsafe_path: 'niedozwolona ścieżka',
  unsupported_version: 'nieobsługiwana wersja raportu',
  invalid_manifest: 'manifest jest uszkodzony albo go nie ma',
  mixed_projects: 'pliki należą do różnych projektów',
  mixed_reports: 'pliki należą do różnych spraw lub przebiegów',
};
function verify(dir: string, flags: ReportFlags, io: Io): number {
  const folder = resolve(io.cwd, dir);
  const withKey = flags.publicKey !== undefined || flags.fingerprint !== undefined;
  const r = verifyReportFolder(folder, { expectedManifestSha256: flags.manifestSha256 });
  // Only another sum gives this problem for the manifest itself.
  const otherSum = r.problems.some((p) => p.code === 'changed_file' && p.path === 'manifest.json');
  const OTHER_SUM = 'Suma manifestu różni się od podanej: to inny raport albo zmieniony.\n';

  // Read only after the files were checked. A difference goes before everything that sounds good.
  const which = (signedAt?: string): { differs: string; is: string; wrong: boolean } => {
    const found = identityOf(folder);
    const differences = differencesPl(found, flags);
    return {
      wrong: differences.length > 0,
      differs:
        differences.length === 0
          ? ''
          : `To nie ten raport, o który pytasz:\n${differences.join('\n')}\n`,
      is: `${identityLines(found, signedAt).join('\n')}\n`,
    };
  };

  if (withKey) {
    const asked = { wrong: false };
    const code = verifySigned(dir, { ...flags, force: false }, io, (m) => {
      const at = instantInTimeZone(m.createdAt, 'Europe/Warsaw').slice(0, 16).replace('T', ' ');
      const w = which(at);
      asked.wrong = w.wrong;
      return (
        (otherSum ? OTHER_SUM : '') +
        w.differs +
        `To raport:\n${w.is}` +
        'Podpis dowodzi, kto zrobił ten raport. Nie dowodzi, że to raport najnowszy: porównaj sprawę i datę z tym, na co czekasz.\n'
      );
    });
    return code !== 0 ? code : otherSum ? 1 : asked.wrong ? EXIT_SIGNATURE.otherReport : 0;
  }

  const w = r.ok ? which() : { differs: '', is: '', wrong: false };
  io.stdout(w.differs);
  if (SIGNATURE_FILES.some((f) => existsSync(join(folder, f))))
    io.stdout(
      'Ten folder ma podpis, ale go NIE sprawdzono. Podaj klucz, który znasz z innego źródła: --public-key <plik.pub> albo --fingerprint <odcisk>.\n',
    );
  io.stdout(r.ok ? 'Pliki zgodne z manifestem.\n' : 'Raport NIE przeszedł sprawdzenia:\n');
  for (const p of r.problems) {
    if (p.code === 'changed_file' && p.path === 'manifest.json') io.stdout(`  ${OTHER_SUM}`);
    else io.stdout(`  ${PROBLEM_PL[p.code]}${'path' in p ? `: ${printable(p.path)}` : ''}\n`);
  }
  if (r.ok) io.stdout(`Według tych plików to raport:\n${w.is}`);
  if (r.manifestSha256 !== null) io.stdout(`Suma manifestu SHA-256: ${r.manifestSha256}\n`);
  for (const limit of r.limitsPl) io.stdout(`${limit}\n`);
  return !r.ok ? 1 : w.wrong ? EXIT_SIGNATURE.otherReport : 0;
}

/** `stonekeep report create|verify`. Works on local files only; sends nothing. */
export const runReportCommand = (args: readonly string[], flags: ReportFlags, io: Io): number =>
  speaking(io, (spoken) => report(args, flags, spoken));

function report(args: readonly string[], flags: ReportFlags, io: Io): number {
  const [action, dir, ...extra] = args;
  if (action === 'keygen' && dir === undefined)
    return keygen({ ...flags, force: flags.force === true }, io);
  if (action === 'sign' && dir !== undefined && extra.length === 0)
    return signCommand(dir, { ...flags, force: false }, io);
  if (action === 'create' && dir === undefined) return create(flags, io);
  if (action === 'verify' && dir !== undefined && extra.length === 0) return verify(dir, flags, io);
  throw new StonekeepError('CONFIG', USAGE);
}

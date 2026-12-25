import { parseArgs } from 'node:util';
import { existsSync, readFileSync } from 'node:fs';
import { join, posix, relative, resolve } from 'node:path';
import {
  MIGRATION_BACKUP_FILENAME,
  MissingPackageError,
  StonekeepError,
  VERSION,
  ambiguousText,
  byReviewPriority,
  check,
  createDataMap,
  errorMessage,
  loadConfig,
  oneQuestionPerField,
  oldNames,
  printable,
  readDataMap,
  refuseForeignMap,
  reopened,
  settledTypes,
  reviewPriority,
  mapTooLarge,
  scan,
  serializeDataMap,
  renderReviewMarkdown,
  reviewMessage,
  toSarif,
  writeDataMap,
  type CheckResult,
  type DataMap,
  type DataMapField,
  type Reason,
  type ResolvedConfig,
} from '@stonekeep/core/scan';
// Commands are imported where they run: a static import here slows down every start.
import {
  Interrupted,
  interrupted,
  readable,
  settledLanguage,
  typed,
  typedCommand,
  unexpected,
} from './hint.js';
import { refreshCreated } from './created-files.js';
import { howToAdd } from './missing-package.js';
import type { Review } from './review-command.js';
import { saveForUndo } from './undo-copy.js';
import { mapProblemPl, mapTooLargePl, noTableRightPl, parserProblemPl } from './parser-pl.js';
import {
  because,
  categoryName,
  decisionsLeft,
  isLang,
  openLines,
  stateLines,
  textsOf,
  type Lang,
  unknownCategories,
  unknownCategoryLines,
} from './scan-text.js';

const ENGINE_COMMANDS = new Set(['discover', 'export', 'delete', 'mask', 'breach']);

export const EXIT_OK = 0;
export const EXIT_UNMAPPED = 1;
export const EXIT_ERROR = 2;

export interface Io {
  stdout: (text: string) => void;
  stderr: (text: string) => void;
  cwd: string;
  env: Readonly<Record<string, string | undefined>>;
  /** Interactive prompt; only present when stdin is a terminal. */
  ask?: (question: string) => Promise<string>;
  color?: boolean;
}

/** Exported for the test: a terminal is two streams. */
export async function askOn(
  input: NodeJS.ReadableStream,
  output: NodeJS.WritableStream,
  question: string,
): Promise<string> {
  const { createInterface } = await import('node:readline/promises');
  const rl = createInterface({ input, output });
  try {
    // after Ctrl+D newer versions of Node.js reject the question, older ones never answer it
    return await new Promise<string>((ok, fail) => {
      rl.once('close', () => fail(new Interrupted()));
      rl.question(question).then(ok, () => fail(new Interrupted()));
    });
  } finally {
    rl.close();
  }
}
const askTerminal = (question: string): Promise<string> =>
  askOn(process.stdin, process.stdout, question);

const heard = new WeakSet<NodeJS.WriteStream>();

/**
 * `stonekeep report verify … | head` closes the pipe before the end. Then nobody reads the rest, and that is
 * no error: the command goes on to its end, and its exit code stays the one of its result.
 */
function writerTo(stream: NodeJS.WriteStream): (text: string) => void {
  if (!heard.has(stream)) {
    heard.add(stream);
    stream.on('error', (error: NodeJS.ErrnoException) => {
      // Windows says EOF for the same
      if (error.code === 'EPIPE' || error.code === 'EOF') return;
      // the result did not arrive, e.g. on a full disk, so no exit code of a result may be given
      process.once('exit', () => (process.exitCode = EXIT_ERROR));
      if (stream !== process.stderr) unexpected(error, defaultIo());
    });
  }
  return (text) => {
    if (stream.writable) stream.write(text);
  };
}

const defaultIo = (): Io => ({
  stdout: writerTo(process.stdout),
  stderr: writerTo(process.stderr),
  cwd: process.cwd(),
  env: process.env,
  ...(process.stdin.isTTY ? { ask: askTerminal } : {}),
  color: process.stdout.isTTY && !('NO_COLOR' in process.env),
});

const HELP = `stonekeep ${VERSION} — find personal data fields in your schemas and keep them mapped.

Usage:
  stonekeep init [path]      Start here: scan, write datamap, config, ROPA template and CI workflow
  stonekeep scan [path]      Detect PII fields and write stonekeep-datamap.json
  stonekeep check [path]     Fail (exit 1) if the code has PII fields missing from the datamap
  stonekeep pr --base <ref>  New fields, recipients and AI transfers judged by the client's rules (Polish; see pr --help)
  stonekeep wydanie --base <ref>  Report of a release for the client (Polish; see wydanie --help)
  stonekeep panel plik|odpowiedzi   Files for and from the agency panel; nothing is sent (Polish; see panel --help)
  stonekeep policy [path] --init   Start a record of purposes, owners and recipients per field
  stonekeep porady [path]    RODO advice for this project, with article references (alias: advise)
  stonekeep dokumenty [path] Polish RODO document pack in ./rodo: information clause, procedures, letters (alias: documents)
  stonekeep ropa [path]      Write the GDPR Art. 30 record of processing from stonekeep.ropa.yaml + datamap
  stonekeep discover         Show tables, relations and PII columns of the configured database
  stonekeep export           Export one subject's data as a ZIP (JSON + CSV + SHA-256 manifest)
  stonekeep delete           Delete (or --mode anonymize) one subject's data, honouring retain rules
  stonekeep request-status <report.json>   Can the request be closed? Judge a saved report again with --decisions
  stonekeep zamowienia plan <file>   Copies of one order in the shop, Base and Allegro (alias: orders); offline
  stonekeep shop plan <report.json>  Plan for one request from a local WooCommerce report (alias: sklep); offline
  stonekeep shop config              Print a connector config for the database of WooCommerce or PrestaShop (alias: sklep konfiguracja)
  stonekeep shop find --subject-env EMAIL   Accounts and guests of that shop with one address: ids and counts only (alias: sklep szukaj)
  stonekeep report create --client <c> --base <ref> -o <folder>   What a change brings: new data, gone data, open decisions (Polish)
  stonekeep report create --client <c> --project <p> --case <n> -o <folder>   Polish report about a person's request + technical appendix
  stonekeep report verify <folder>   Which report is it, and have its files changed? --client, --case, --release: exit 16 for another one
  stonekeep przejrzystosc    Privacy notice vs data map: links, version diff, discrepancy queue, overdue reviews (Polish; alias: transparency)
  stonekeep report keygen -o <file>  New Ed25519 signing key (private + .pub + fingerprint); offline
  stonekeep report sign <folder> --key <file>   Sign a report folder (also: report create ... --key <file>)
  stonekeep report verify <folder> --public-key <file.pub> | --fingerprint <fp>   Signature + files; exit 10-15 on failure
  stonekeep retention plan --rules <f> --facts <f> [--request]   What may be erased and what stays; calculates only
  stonekeep flows [path] [--base <folder|git ref>] [--fail-on-new]   Possible paths of personal data in TS, JS and PHP code: logs, AI, analytics, HTTP, files
  stonekeep flows [path] --init   Write the section "flows" with the recipients found in the code, as a proposal, and show the paths
  stonekeep flows [path] --pokaz <id> | --popraw <id> [--zastosuj]   One path in full; a fix as a diff, written only with --zastosuj
  stonekeep flows [path] --akceptuj <id> --wlasciciel <who> --uzasadnienie <why> --do <date>   Accept one path, for this project only
  stonekeep mask             Clone production into staging with personal data replaced by fakes
  stonekeep breach --tables a,b   Breach impact (records, data subjects, categories) + Art. 33 draft
  stonekeep breach-card      Breach decision card in Polish: facts, two assessments, a person's decision, history
  stonekeep ankieta import|status|zaproponuj|dowod|odpowiedz|eksport|pakiet|weryfikuj   Ankiety klientów i dostawców: dowody, luki, pakiet z sumami SHA-256 (alias: questionnaire)
  stonekeep evidence export <subject>   Verifiable consent history (JSON chain segment)
  stonekeep evidence verify <file>      Verify an exported evidence segment
  stonekeep evidence verify-ledger      Verify the whole consent ledger (chain + signed head)
  stonekeep setup            Propose stonekeep.connector.yaml with AI from schema metadata (diff + confirm)
  stonekeep skill            Write SKILL.md (instructions for AI coding agents)
  stonekeep migracja [path]  Write full field names (schema, source) into the map and the decisions; preview first
  stonekeep odlacz [path]    Remove what init created and nobody changed; asks first (alias: detach)

Options (scan):
  -c, --config <file>    Config file (default: <path>/stonekeep.config.json, optional)
  -d, --datamap <file>   The same as --out: the map may lie next to the project only when a person says so here.
                         Also in check, flows, pr, wydanie, ropa, porady, dokumenty, policy, migracja
  -o, --out <file>       Datamap output path (default: <path>/stonekeep-datamap.json)
      --dry-run          Print results without writing the datamap
      --json             Print machine-readable JSON
      --lang <l>         pl | en (default: "language" in the config, otherwise pl)
      --allow-incomplete End with 0 although some schema files were not read; they are listed either way

Options (check):
  -c, --config <file>    Config file
  -d, --datamap <file>   Datamap to compare against (default: <path>/stonekeep-datamap.json)
      --format <fmt>     text | json | github | sarif | markdown (default: github on GitHub Actions, else
                         text); markdown is the Polish summary for a pull request and needs --base
      --strict           Also fail on stale entries and category changes
      --lang <l>         pl | en (default: "language" in the config, otherwise pl)
      --allow-incomplete Pass even when some schema files could not be read or parsed
      --base <ref>       Also ask the owner about changes since this git version (local, e.g. origin/main):
                         new fields without a purpose, changed meaning, new recipients. Questions only,
                         unless stonekeep.policy.yaml lists the rule under "blocking"

Options (policy):
      --init             Write a starter <path>/stonekeep.policy.yaml; it lists the fields and decides nothing
      --dry-run          Print it instead

Options (init):
      --lang <l>         pl | en (default: pl)
      --ci <ci>          auto | github | gitlab | none (default: auto-detect)
      --from <config>    Take the rules of another project, e.g. for the second client of an agency.
                         Its decisions, notes and folder names stay there
      --force            Overwrite files that already exist
      --dry-run          Show what would be written

Options (migracja):
      --apply            Write the new names; the old files go to stonekeep-mapa-kopia.json. Without it: a preview
      --undo             Put the old files back, unless somebody changed the new ones since
      --rename <a=b>     A table or a field has another name: Klient=Customer, Klient.telefon=Customer.phone
                         (repeatable). Its decisions, exceptions, bans and labels go along
      --labels <file>    Also the names for the client's report; give it again with --undo
      --zakazy-pelne     Full names in bans too. A ban keeps its short name otherwise, to cover later tables

Options (odlacz):
      --dry-run          Only show the files; the default in CI and without a terminal
      --apply            Remove without a question

Options (porady):
      --lang <l>         pl | en (default: "language" in the config, otherwise pl)
      --format <fmt>     text | markdown | json (default: text)
  -o, --out <file>       Write to a file
      --strict           Exit 1 when there is high-severity advice

Options (dokumenty):
  -o, --out <dir>        Output folder (default: <path>/rodo)
      --date <date>      Date printed on the documents, YYYY-MM-DD (default: today)
      --force            Overwrite existing files
      --dry-run          Show what would be written

Options (ropa):
      --init             Write a starter stonekeep.ropa.yaml listing every PII entity
      --ropa <file>      Activity file (default: <path>/stonekeep.ropa.yaml)
      --lang <l>         en | pl (default: the file's "language")
      --format <fmt>     markdown | json (default: markdown)
      --date <date>      "As of" date, YYYY-MM-DD (default: today)
  -o, --out <file>       Write to a file instead of stdout
      --strict           Exit 1 when the record has open points (e.g. PII tables no activity covers)

Options (breach):
      --tables <list>    Affected tables, comma-separated (repeatable)
      --aware <ts>       When the controller became aware of the breach (stwierdzenie naruszenia), not the
                         time of the alert; e.g. 2026-11-08T10:30 (Polish time) or 2026-11-08T09:30:00Z.
                         Starts the 72 hours; without it they are not calculated
      --discovered <ts>  Older name of --aware
      --lang <l>         pl | en (default: "language" in the config, otherwise pl)
      --ropa <file>      DPO contact source (default: stonekeep.ropa.yaml next to the connector, if present)
  -o, --out <file>       Write the report to a file
      --json             Machine-readable impact instead of Markdown

Options (breach-card); works on local files only and sends nothing:
      --template         Print a commented entry file to fill in (with -o: save it)
      --card <file>      Card file (JSON); the first entry creates it, later entries are appended to its history
      --entry <file>     Entry (YAML or JSON) with new facts, a person's decision, or both
      --confirm-deadline-change  Allow the entry to move or remove the start of the 72 hours
      --dry-run          Show the result without saving the card
      --json             Card and assessment as JSON instead of Polish Markdown
  -o, --out <file>       Write the output to a file

Options (setup):
      --preview          Show in Polish exactly what would leave this device; sends and saves nothing
      --send             Send the names without asking first. Without a terminal nothing is sent unless
                         this is given. Saving is always asked about
      --alias <names>    Replace these table/column names by pseudonyms before sending (comma-separated,
                         repeatable), or "suggested" for names that look telling. The map stays in memory
      --offline          Use local rules only; nothing is sent
      --model <id>       Model to use
      --connector <file> Connector config to propose changes for

Options (request-status):
      --decisions <file> Approved bases, manual confirmations and who does what, YAML
      --assign-to <role> Give the manual steps to this role; written into the decisions file. Needs --received
      --received <date>  Day the request arrived; the steps are due within the month for the answer
      --due <date>       Another day for the steps; more than a month after the request only with --reason <why>
                         --told-on <date the person was told>
      --step <s:r>       Only this step, e.g. przelewy24:transaction (repeatable)
      --confirm <s:r>    This step is done (repeatable); written into the decisions file. Needs --role and
                         --evidence, e.g. a case number, without personal data

Options (discover, export, delete, mask):
      --connector <file> Connector config (default: stonekeep.connector.yaml)
      --subject <key>    Subject key (export/delete); prefer --subject-env to keep it out of shell history
      --subject-env <V>  Read the subject key from environment variable V
      --mode <m>         delete | anonymize (delete; default: delete)
      --saas-identity <c.f=v>  External id for a SaaS connector, e.g. stripe.customerId=cus_123 (repeatable);
                         visible in shell history and the process list
      --saas-identity-env <c.f=V>  The same, read from environment variable V
      --finish-earlier-erasure <code>  Record in the consent ledger what an earlier run erased but could not
                         record; that run prints the code (delete)
      --with-providers   Also copy the person's data from the services in "saas", into <name>-uslugi.json next
                         to the ZIP (export)
  -o, --out <file>       ZIP path (export); JSON report of the run (delete), never overwritten
      --apply            Actually change data (delete, mask); without it they are dry runs. In a terminal
                         delete shows the plan and asks; elsewhere it needs --plan
      --plan <code>      Do exactly the plan of that dry run, or stop (delete --apply); also the file of its -o
      --accept-account <c=id>  This provider account is ours; kept in stonekeep.accounts.json (delete, repeatable)
      --place <t.col=hers|not-hers>  About rows with the person's e-mail, phone or key in a table without a
                         link, for this request only (delete, repeatable); =leave, =side-hers and =shared-not-hers as
                         the dry run prints them
      --retention-facts <file>  Facts about this person's records for the retention rules (delete)
      --override-retention <reason>  Run once against the retention rules; the reason is kept in the report
      --require-closable Strict mode for automation (delete): exit 4 when the run succeeded but the request
                         cannot be closed; always the case for a dry run
      --truncate         Replace existing rows in the target (mask)
      --dry-run          Count only, write no file (export)
      --json             Machine-readable output

  -h, --help             Show help
  -v, --version          Show version

Database URLs and the mask secret are read from environment variables named in the connector config.
Output never contains data values or the subject key.

Exit codes: 0 ok, 1 unmapped personal data found, 2 usage, configuration, safety or database error,
            3 partial failure (some connectors failed; see the report),
            4 delete --require-closable, request-status: the request cannot be closed yet; export: the copy has gaps;
              scan: some schema files were not read ("complete": false in --json), unless --allow-incomplete,
            5 delete, also as a dry run: stopped on purpose, nothing was changed; "Zatrzymano" says why.
              Also Ctrl+D at a question of any command.
Stonekeep runs locally and sends no telemetry.
`;

function pad(s: string, n: number): string {
  return s.length >= n ? s : s + ' '.repeat(n - s.length);
}

/** One line per field, and under it why it was reported. Stale entries have no reason any more. */
function fieldRows(
  fields: readonly DataMapField[],
  lang: Lang,
  reasons: Readonly<Record<string, Reason>> = {},
): string {
  const catW = fields.reduce((w, f) => Math.max(w, categoryName(f.category, lang).length), 8);
  const idW = fields.reduce((w, f) => Math.max(w, printable(f.id).length), 5);
  return fields
    .map((f) => {
      const reason = reasons[f.id];
      return (
        `  ${pad(categoryName(f.category, lang), catW)}  ${pad(printable(f.id), idW)}  ${printable(f.location.file)}:${f.location.line}  (${f.rule}, ${f.confidence.toFixed(2)})\n` +
        (reason === undefined ? '' : `  ${pad('', catW)}    ${because(reason, lang)}\n`)
      );
    })
    .join('');
}

/** GitHub Actions workflow command; escape per the runner's rules. */
function ghEscapeData(s: string): string {
  return s.replace(/%/g, '%25').replace(/\r/g, '%0D').replace(/\n/g, '%0A');
}
function ghEscapeProp(s: string): string {
  return ghEscapeData(s).replace(/:/g, '%3A').replace(/,/g, '%2C');
}
function ghAnnotation(
  level: 'error' | 'warning' | 'notice',
  f: { location?: DataMapField['location'] | undefined },
  message: string,
  prefix = '',
): string {
  const file = f.location?.file ?? '';
  const path = prefix !== '' && file !== '' ? posix.join(prefix, file) : file;
  return `::${level} file=${ghEscapeProp(path)},line=${f.location?.line ?? 1},title=${ghEscapeProp('Stonekeep')}::${ghEscapeData(printable(message))}\n`;
}

interface CommonFlags {
  config?: string | undefined;
}

/**
 * Writes over an old or a damaged map, as always, but not over the map of another project. Returns the
 * map that was there.
 */
/** The map at its place, or nothing when there is none or it cannot be read. */
function mapIfReadable(path: string): DataMap | undefined {
  try {
    return existsSync(path) ? readDataMap(path) : undefined;
  } catch {
    return undefined;
  }
}

function refuseToReplace(config: ResolvedConfig): DataMap | undefined {
  let map: DataMap;
  try {
    map = readDataMap(config.datamapPath);
  } catch {
    return undefined;
  }
  refuseForeignMap(map, config, config.datamapPath);
  return map;
}

/**
 * The copy that the first map of version 2 left is there, and the map is of version 1 again: somebody has
 * run an older program since, and its map has lost the types of the settled columns.
 */
const wroteBack = (root: string, map: DataMap): boolean => {
  if (map.version !== 1) return false;
  try {
    const text = readFileSync(join(root, MIGRATION_BACKUP_FILENAME), 'utf8');
    return (JSON.parse(text) as { madeBy?: unknown }).madeBy === 'scan';
  } catch {
    return false;
  }
};

/** Earlier names stay in the map as long as their field is in the code. */
const namesKept = (
  before: DataMap | undefined,
  now: readonly { id: string }[],
): DataMap['renamed'] => {
  const ids = new Set(now.map((f) => f.id));
  return Object.fromEntries(Object.entries(before?.renamed ?? {}).filter(([id]) => ids.has(id)));
};

/** What the person asked for now, then what the project has settled, then Polish. */
const languageOf = (asked: Lang | undefined, config: ResolvedConfig): Lang =>
  asked ?? config.language ?? 'pl';

/** The scanner speaks English; JSON and SARIF keep its words. */
const inLanguage = (problems: readonly string[], lang: Lang): string[] =>
  lang === 'en'
    ? [...problems]
    : problems.map((p) =>
        p.startsWith('No schema was read') ? textsOf(lang).nothingRead : parserProblemPl(p),
      );

/** What was not read ends like a copy with gaps: the result is there, and it is not whole. */
export const EXIT_INCOMPLETE = 4;

function runScan(
  path: string,
  flags: CommonFlags & {
    out?: string | undefined;
    dryRun: boolean;
    json: boolean;
    allowIncomplete: boolean;
    lang?: Lang | undefined;
  },
  io: Io,
): number {
  const root = resolve(io.cwd, path);
  const config = loadConfig(root, {
    configPath: flags.config !== undefined ? resolve(io.cwd, flags.config) : undefined,
    datamapPath: flags.out !== undefined ? resolve(io.cwd, flags.out) : undefined,
  });
  const lang = languageOf(flags.lang, config);
  io.stderr(unknownCategoryLines(config, lang));
  const t = textsOf(lang);
  const before = flags.dryRun ? undefined : refuseToReplace(config);
  // the map before this scan, also in a dry run: a file it has fields from must not be lost unseen
  const earlier = before ?? (flags.dryRun ? mapIfReadable(config.datamapPath) : undefined);
  const scanned = scan(config, {}, earlier);
  const result = {
    ...scanned,
    toCheck: [...scanned.toCheck, ...reopened(before, scanned.settled)],
  };
  // A scan that did not read everything marks its map, and keeps what the map before it had and it could
  // not confirm: an entry is never lost because a file could not be read this time.
  const partial = result.incomplete.length > 0;
  const found = new Set(result.fields.map((f) => f.id));
  const kept = partial ? (before?.fields ?? []).filter((f) => !found.has(f.id)) : [];
  const map = {
    ...createDataMap(
      [...result.fields, ...kept],
      config,
      settledTypes(result.settled),
      namesKept(before, result.identities),
    ),
    ...(partial && { incomplete: true as const }),
  };
  // An empty map would look like a result, and would replace a good one.
  const nothing = result.nothingRead === true;
  // A map that no other command would read is no result either: said before it replaces anything.
  const tooLarge = nothing ? undefined : mapTooLarge(serializeDataMap(map), map.fields.length);
  const whole =
    tooLarge !== undefined || (result.incomplete.length > 0 && !flags.allowIncomplete)
      ? EXIT_INCOMPLETE
      : EXIT_OK;
  const said: string[] = [];
  if (tooLarge !== undefined) said.push(lang === 'pl' ? mapTooLargePl(tooLarge) : tooLarge);
  if (!flags.dryRun && !nothing && tooLarge === undefined) {
    const copy = join(root, MIGRATION_BACKUP_FILENAME);
    if (before?.version === 1 && map.version === 2) {
      if (wroteBack(root, before)) said.push(t.olderWrote);
      else if (!existsSync(copy)) {
        const old = readFileSync(config.datamapPath, 'utf8');
        saveForUndo(copy, [
          { path: relative(root, config.datamapPath), before: old, after: serializeDataMap(map) },
        ]);
        said.push(t.newVersion);
      }
    }
    writeDataMap(config.datamapPath, map);
    refreshCreated(root, config.datamapPath);
  }

  if (flags.json) {
    io.stdout(
      `${JSON.stringify(
        {
          complete: result.incomplete.length === 0,
          ...(partial && { keptFromEarlierMap: kept.length }),
          filesScanned: result.filesScanned,
          schemaFields: result.schemaFieldCount,
          datamap: flags.dryRun || nothing || tooLarge !== undefined ? null : config.datamapPath,
          ...(tooLarge !== undefined && { notWritten: tooLarge }),
          warnings: result.warnings,
          incomplete: result.incomplete,
          fields: map.fields,
          // `fields` are probable unless their rule is "override": then a person decided
          reasons: result.reasons,
          toCheck: result.toCheck,
          notAssessed: result.notAssessed,
          passedOver: result.passedOver,
          /** Tables that wait for a person: one decision settles one of them. */
          decisionsLeft: decisionsLeft(result.toCheck, result.notAssessed),
          notChecked: result.notChecked,
          ambiguous: result.ambiguous,
        },
        null,
        2,
      )}\n`,
    );
    return nothing ? EXIT_ERROR : whole;
  }

  for (const w of inLanguage(result.warnings, lang))
    io.stderr(`${lang === 'pl' ? 'uwaga' : 'warning'}: ${printable(w)}\n`);
  for (const line of said) io.stderr(`${line}\n`);
  for (const a of result.ambiguous) io.stderr(`${printable(ambiguousText(a))}\n`);
  if (nothing) {
    for (const w of inLanguage(result.incomplete, lang)) io.stderr(`error: ${printable(w)}\n`);
    io.stderr(openLines(result, lang)); // a schema that was seen and is not read
    io.stderr(`${existsSync(config.datamapPath) ? t.mapLeft : t.mapNotWritten}\n`);
    return EXIT_ERROR;
  }
  for (const w of inLanguage(result.incomplete, lang))
    io.stderr(`${lang === 'pl' ? 'nie odczytano' : 'incomplete'}: ${printable(w)}\n`);
  if (result.incomplete.length > 0) io.stderr(`${t.notWhole}\n`);
  if (partial && !flags.dryRun && tooLarge === undefined)
    io.stderr(`${t.partialMap(kept.length)}\n`);
  io.stdout(`${t.scanned(result.filesScanned, result.schemaFieldCount, map.fields.length)}\n`);
  if (map.fields.length > 0) io.stdout(fieldRows(map.fields, lang, result.reasons));
  io.stdout(stateLines(map.fields, lang, unknownCategories(config)));
  io.stdout(openLines(result, lang));
  // `scan` writes the full names into the map; the decisions in the other files keep the short ones.
  if (before !== undefined && oldNames(before, result.identities) > 0) io.stdout(`\n${oldMap(io)}`);
  io.stdout(`\n${t.notFound}\n`);
  const shown = relative(io.cwd, config.datamapPath) || config.datamapPath;
  const done = flags.dryRun
    ? t.dryRun
    : tooLarge !== undefined
      ? existsSync(config.datamapPath)
        ? t.mapLeft
        : t.mapNotWritten
      : t.wrote(shown);
  io.stdout(`${done}\n${t.disclaimer}\n`);
  return whole;
}

/** Scanning tools show the results of a log, not its exit code, so the failure must be one of them. */
function sarifNothingRead(log: object, incomplete: readonly string[], prefix?: string): object {
  const text = incomplete.join(' ');
  const { runs } = log as { runs: { results: object[] }[] };
  return {
    ...log,
    runs: runs.map((run) => ({
      ...run,
      invocations: [
        {
          executionSuccessful: false,
          toolExecutionNotifications: [{ level: 'error', message: { text } }],
        },
      ],
      results: [
        {
          ruleId: 'stonekeep/nothing-read',
          level: 'error',
          message: { text },
          locations: [
            {
              physicalLocation: {
                artifactLocation: {
                  uri: posix.join(prefix ?? '', 'stonekeep.config.json'),
                },
                region: { startLine: 1 },
              },
            },
          ],
        },
        ...run.results,
      ],
    })),
  };
}

/** A map from before the full names: one line that leads to the command for it. */
const oldMap = (io: Io): string =>
  typed(
    'Mapa albo decyzje mają jeszcze krótkie nazwy pól. Pełne nazwy wpisze: stonekeep migracja (najpierw podgląd)\n',
    io.env,
  );

type Format = 'text' | 'json' | 'github' | 'sarif' | 'markdown';

function printCheck(
  result: CheckResult,
  format: Format,
  strict: boolean,
  allowIncomplete: boolean,
  io: Io,
  lang: Lang,
  review?: Review,
  printReview?: (review: Review, io: Io) => void,
  pathPrefix = review?.pathPrefix,
): void {
  const t = textsOf(lang);
  const nothing = result.nothingRead === true;
  if (format === 'sarif') {
    const log = toSarif(result, strict, review?.result, { pathPrefix });
    io.stdout(
      `${JSON.stringify(nothing ? sarifNothingRead(log, result.incomplete, pathPrefix) : log, null, 2)}\n`,
    );
    return;
  }
  if (format === 'markdown' && review) {
    io.stdout(
      renderReviewMarkdown(review.result, {
        baseLabel: review.baseLabel,
        baseHadMap: review.baseHadMap,
        command: typedCommand(io.env),
      }),
    );
    return;
  }
  if (format === 'json') {
    io.stdout(
      `${JSON.stringify(
        {
          ok: result.ok,
          complete: result.incomplete.length === 0,
          ...(nothing ? { nothingRead: true } : {}),
          detected: result.detected,
          filesScanned: result.filesScanned,
          unmapped: result.unmapped,
          stale: result.stale,
          changed: result.changed.map(({ id, mapped, detected }) => ({ id, mapped, detected })),
          warnings: result.warnings,
          incomplete: result.incomplete,
          reasons: result.reasons,
          toCheck: result.toCheck,
          notAssessed: result.notAssessed,
          passedOver: result.passedOver,
          /** Tables that wait for a person: one decision settles one of them. */
          decisionsLeft: decisionsLeft(result.toCheck, result.notAssessed),
          notChecked: result.notChecked,
          ambiguous: result.ambiguous,
          ...(review
            ? {
                review: { base: review.baseLabel, baseHadMap: review.baseHadMap, ...review.result },
              }
            : {}),
        },
        null,
        2,
      )}\n`,
    );
    return;
  }

  if (format === 'github') {
    for (const problem of inLanguage(result.incomplete, lang)) {
      io.stdout(
        `::${allowIncomplete ? 'warning' : 'error'} title=Stonekeep::${ghEscapeData(printable(problem))}\n`,
      );
    }
    for (const f of result.unmapped) {
      io.stdout(
        ghAnnotation(
          'error',
          f,
          t.unmappedField(f.id, categoryName(f.category, lang), f.confidence.toFixed(2)),
          pathPrefix,
        ),
      );
    }
    for (const c of result.changed) {
      io.stdout(
        ghAnnotation(
          strict ? 'error' : 'warning',
          c.field,
          t.changedField(c.id, categoryName(c.mapped, lang), categoryName(c.detected, lang)),
          pathPrefix,
        ),
      );
    }
  }

  for (const w of inLanguage(result.warnings, lang))
    io.stderr(`${lang === 'pl' ? 'uwaga' : 'warning'}: ${printable(w)}\n`);
  if (result.incomplete.length > 0) {
    io.stdout(
      `${allowIncomplete ? 'WARN' : 'FAIL'}  ${t.unreadSources(result.incomplete.length)}\n`,
    );
    for (const problem of inLanguage(result.incomplete, lang))
      io.stdout(`  ${printable(problem)}\n`);
    if (!allowIncomplete) io.stdout(`\n${t.unreadHow}\n`);
  }
  for (const a of result.ambiguous) io.stdout(`${printable(ambiguousText(a))}\n`);
  if (result.oldNames > 0 || result.ambiguous.some((a) => a.where === 'map')) io.stdout(oldMap(io));
  if (result.unmapped.length > 0) {
    io.stdout(`${t.unmapped(result.unmapped.length)}\n`);
    io.stdout(fieldRows(result.unmapped, lang, result.reasons));
    io.stdout(typed(t.resolve, io.env));
  }
  if (result.stale.length > 0) {
    io.stdout(
      `${strict ? 'FAIL' : 'WARN'}  ${t.stale(result.stale.length, `\`${typedCommand(io.env)} scan\``)}\n`,
    );
    io.stdout(fieldRows(result.stale, lang));
  }
  if (result.changed.length > 0) {
    io.stdout(`${strict ? 'FAIL' : 'WARN'}  ${t.changed(result.changed.length)}\n`);
    for (const c of result.changed)
      io.stdout(`  ${printable(c.id)}: ${c.mapped} -> ${c.detected}\n`);
  }
  if (result.ok) {
    io.stdout(`${t.ok(result.detected, result.filesScanned)}\n`);
  }
  io.stdout(openLines(result, lang));
  if (review) {
    if (format === 'github') {
      for (const n of review.result.notes ?? []) {
        io.stdout(`::warning title=Stonekeep::${ghEscapeData(reviewMessage(n))}\n`);
      }
      // GitHub shows only the first annotations of a step, so the important ones go first.
      for (const f of byReviewPriority(oneQuestionPerField(review.result.findings))) {
        if (!f.location) continue; // the job summary and SARIF show the rest
        if (!review.baseHadMap && reviewPriority(f) >= 2) continue; // a first map: all is new
        const level = f.blocking ? 'error' : reviewPriority(f) < 4 ? 'warning' : 'notice';
        io.stdout(ghAnnotation(level, f, reviewMessage(f), review.pathPrefix));
      }
    }
    printReview?.(review, io);
  }
}

async function runCheck(
  path: string,
  flags: CommonFlags & {
    datamap?: string | undefined;
    format?: string | undefined;
    strict: boolean;
    allowIncomplete: boolean;
    base?: string | undefined;
    lang?: Lang | undefined;
  },
  io: Io,
): Promise<number> {
  const format: Format =
    flags.format === undefined
      ? io.env.GITHUB_ACTIONS === 'true'
        ? 'github'
        : 'text'
      : (flags.format as Format);
  if (!['text', 'json', 'github', 'sarif', 'markdown'].includes(format)) {
    io.stderr(
      `error: unknown --format "${String(flags.format)}" (expected text, json, github, sarif or markdown)\n`,
    );
    return EXIT_ERROR;
  }
  if (format === 'markdown' && flags.base === undefined) {
    io.stderr('error: --format markdown describes changes, so it needs --base <ref>\n');
    return EXIT_ERROR;
  }
  const root = resolve(io.cwd, path);
  const config = loadConfig(root, {
    configPath: flags.config !== undefined ? resolve(io.cwd, flags.config) : undefined,
    datamapPath: flags.datamap !== undefined ? resolve(io.cwd, flags.datamap) : undefined,
  });
  const lang = languageOf(flags.lang, config);
  io.stderr(unknownCategoryLines(config, lang));
  const datamap = readDataMap(config.datamapPath);
  const result = check(config, datamap, {
    strict: flags.strict,
    allowIncomplete: flags.allowIncomplete,
  });
  if (wroteBack(root, datamap)) io.stderr(`${textsOf(lang).olderWrote}\n`);
  // `--allow-incomplete` accepts a gap in what was read, not that nothing was read.
  const nothing = result.nothingRead === true;
  const allowIncomplete = flags.allowIncomplete && !nothing;
  const reviews = flags.base === undefined ? undefined : await import('./review-command.js');
  const review =
    flags.base === undefined
      ? undefined
      : reviews?.reviewAgainst(flags.base, config, result, {
          config: flags.config !== undefined ? resolve(io.cwd, flags.config) : undefined,
          datamap: flags.datamap !== undefined ? resolve(io.cwd, flags.datamap) : undefined,
        });
  // GitHub and code scanning name a file from the top of the repository, not from the project
  const pathPrefix =
    review?.pathPrefix ??
    (format === 'github' || format === 'sarif'
      ? (await import('@stonekeep/core')).pathInRepository(root)
      : undefined);
  printCheck(
    result,
    format,
    flags.strict,
    allowIncomplete,
    io,
    lang,
    review,
    reviews?.printReview,
    pathPrefix,
  );
  if (nothing) return EXIT_ERROR;
  return result.ok && review?.result.ok !== false ? EXIT_OK : EXIT_UNMAPPED;
}

/** CLI entry point. Returns the process exit code; never calls `process.exit`. */
/** Commands that read their own positional arguments. */
const SUBCOMMANDS: ReadonlySet<string> = new Set([
  'request-status',
  'zamowienia',
  'orders',
  'shop',
  'sklep',
  'retention',
  'przechowywanie',
  'report',
  'raport',
  'ankieta',
  'questionnaire',
]);

const REPOSITORY_COMMANDS = new Set(['pr', 'zmiany', 'wydanie', 'release', 'report', 'init']);
const readsRepository = (argv: readonly string[]): boolean =>
  REPOSITORY_COMMANDS.has(argv[0] ?? '') ||
  argv.some((a) => a === '--base' || a.startsWith('--base='));

export async function main(argv: readonly string[], given: Io = defaultIo()): Promise<number> {
  const io = readable(given);
  // a command that reads the repository reads it once; the panel serves for hours and reads it anew
  // for each request. The core is loaded here only for those commands, which load it anyway.
  const close = readsRepository(argv)
    ? (await import('@stonekeep/core')).openGitRun()
    : () => undefined;
  try {
    return await run(argv, io);
  } catch (error) {
    return error instanceof Interrupted ? interrupted(io) : unexpected(error, io);
  } finally {
    close();
  }
}

async function run(argv: readonly string[], io: Io): Promise<number> {
  if (argv[0] === 'przejrzystosc' || argv[0] === 'przejrzystość' || argv[0] === 'transparency') {
    // own options and Polish help: see `stonekeep przejrzystosc --help`
    const { runTransparencyCommand } = await import('./transparency-command.js');
    return runTransparencyCommand(argv.slice(1), io);
  }
  if (argv[0] === 'pr' || argv[0] === 'zmiany') {
    const { runPrCommand } = await import('./pr-command.js');
    return runPrCommand(argv.slice(1), io);
  }
  if (argv[0] === 'wydanie' || argv[0] === 'release') {
    const { runReleaseCommand } = await import('./release-command.js');
    return runReleaseCommand(argv.slice(1), io);
  }
  if (argv[0] === 'panel') {
    const { runPanelCommand } = await import('./panel-command.js');
    return runPanelCommand(argv.slice(1), io);
  }
  let parsed;
  try {
    parsed = parseArgs({
      args: [...argv],
      allowPositionals: true,
      strict: true,
      options: {
        config: { type: 'string', short: 'c' },
        out: { type: 'string', short: 'o' },
        datamap: { type: 'string', short: 'd' },
        format: { type: 'string' },
        'dry-run': { type: 'boolean', default: false },
        json: { type: 'boolean', default: false },
        strict: { type: 'boolean', default: false },
        'allow-incomplete': { type: 'boolean', default: false },
        connector: { type: 'string' },
        subject: { type: 'string' },
        'subject-env': { type: 'string' },
        'saas-identity': { type: 'string', multiple: true },
        'saas-identity-env': { type: 'string', multiple: true },
        'finish-earlier-erasure': { type: 'string' },
        plan: { type: 'string' },
        'accept-account': { type: 'string', multiple: true },
        place: { type: 'string', multiple: true },
        'retention-facts': { type: 'string' },
        'override-retention': { type: 'string' },
        mode: { type: 'string' },
        apply: { type: 'boolean', default: false },
        undo: { type: 'boolean', default: false },
        'zakazy-pelne': { type: 'boolean', default: false },
        rename: { type: 'string', multiple: true },
        truncate: { type: 'boolean', default: false },
        'require-closable': { type: 'boolean', default: false },
        decisions: { type: 'string' },
        'assign-to': { type: 'string' },
        step: { type: 'string', multiple: true },
        received: { type: 'string' },
        reason: { type: 'string' },
        'told-on': { type: 'string' },
        due: { type: 'string' },
        confirm: { type: 'string', multiple: true },
        'with-providers': { type: 'boolean', default: false },
        role: { type: 'string' },
        client: { type: 'string' },
        project: { type: 'string' },
        case: { type: 'string' },
        release: { type: 'string' },
        'case-file': { type: 'string' },
        deletion: { type: 'string' },
        labels: { type: 'string' },
        demonstration: { type: 'boolean', default: false },
        'manifest-sha256': { type: 'string' },
        key: { type: 'string' },
        'public-key': { type: 'string' },
        fingerprint: { type: 'string' },
        'passphrase-env': { type: 'string' },
        rules: { type: 'string' },
        facts: { type: 'string' },
        request: { type: 'boolean', default: false },
        'shop-rules': { type: 'string' },
        'request-date': { type: 'string' },
        'request-ref': { type: 'string' },
        'identity-confirmed': { type: 'boolean', default: false },
        base: { type: 'string' },
        'fail-on-new': { type: 'boolean', default: false },
        pokaz: { type: 'string' },
        popraw: { type: 'string' },
        zastosuj: { type: 'boolean', default: false },
        akceptuj: { type: 'string' },
        wlasciciel: { type: 'string' },
        uzasadnienie: { type: 'string' },
        do: { type: 'string' },
        engine: { type: 'string' },
        model: { type: 'string' },
        offline: { type: 'boolean', default: false },
        preview: { type: 'boolean', default: false },
        send: { type: 'boolean', default: false },
        alias: { type: 'string', multiple: true },
        ropa: { type: 'string' },
        lang: { type: 'string' },
        date: { type: 'string' },
        init: { type: 'boolean', default: false },
        ci: { type: 'string' },
        from: { type: 'string' },
        force: { type: 'boolean', default: false },
        tables: { type: 'string', multiple: true },
        aware: { type: 'string' },
        discovered: { type: 'string' },
        card: { type: 'string' },
        entry: { type: 'string' },
        questionnaire: { type: 'string' },
        status: { type: 'string' },
        evidence: { type: 'string', multiple: true },
        note: { type: 'string' },
        answer: { type: 'string' },
        scope: { type: 'string' },
        'valid-until': { type: 'string' },
        revision: { type: 'string' },
        zip: { type: 'boolean', default: false },
        'nadpisz-nowsze': { type: 'boolean', default: false },
        template: { type: 'boolean', default: false },
        'confirm-deadline-change': { type: 'boolean', default: false },
        help: { type: 'boolean', short: 'h', default: false },
        version: { type: 'boolean', short: 'v', default: false },
      },
    });
  } catch (error) {
    io.stderr(`error: ${errorMessage(error)}\n\n${HELP}`);
    return EXIT_ERROR;
  }

  const { values, positionals } = parsed;
  if (values.version) {
    io.stdout(`${VERSION}\n`);
    return EXIT_OK;
  }
  const [command, ...rest] = positionals;
  const isEngine = command !== undefined && ENGINE_COMMANDS.has(command);
  const isEvidence = command === 'evidence';
  const isAi = command === 'setup' || command === 'skill';
  const parsesOwnArgs = isEngine || isEvidence || isAi || (command && SUBCOMMANDS.has(command));
  const [path = '.', ...extra] = parsesOwnArgs ? ['.'] : rest;
  if (values.help || command === undefined || command === 'help') {
    io.stdout(HELP);
    return command === undefined && !values.help ? EXIT_ERROR : EXIT_OK;
  }
  if (extra.length > 0) {
    io.stderr(`error: unexpected arguments: ${extra.join(' ')}\n`);
    return EXIT_ERROR;
  }

  try {
    if (command === 'setup' || command === 'skill') {
      if (rest.length > 0) {
        io.stderr(`error: unexpected arguments: ${rest.join(' ')}\n`);
        return EXIT_ERROR;
      }
      const { runAiCommand } = await import('./ai-commands.js');
      return await runAiCommand(
        command,
        {
          connector: values.connector,
          datamap: values.datamap,
          model: values.model,
          out: values.out,
          offline: values.offline,
          preview: values.preview,
          send: values.send,
          alias: values.alias,
        },
        io,
      );
    }
    if (command === 'zamowienia' || command === 'orders') {
      const { runOrdersCommand } = await import('./orders-command.js');
      return runOrdersCommand(rest, { role: values.role, json: values.json }, io);
    }
    if (command === 'shop' || command === 'sklep') {
      const { runShopCommand, runShopConfig, runShopSearch } = await import('./shop-command.js');
      if (rest[0] === 'konfiguracja' || rest[0] === 'config') return await runShopConfig(rest, io);
      if (rest[0] === 'szukaj' || rest[0] === 'find')
        return await runShopSearch(rest, { env: values['subject-env'], json: values.json }, io);
      return runShopCommand(
        rest,
        {
          format: values.format,
          shopRules: values['shop-rules'],
          requestDate: values['request-date'],
          requestRef: values['request-ref'],
          identityConfirmed: values['identity-confirmed'],
        },
        io,
      );
    }
    if (command === 'retention' || command === 'przechowywanie') {
      if (rest[0] !== 'plan' || rest.length > 1) {
        throw new StonekeepError(
          'CONFIG',
          'usage: stonekeep retention plan --rules <file> --facts <file> [--request] [--json]',
        );
      }
      const { runRetentionPlan } = await import('./retention-command.js');
      return runRetentionPlan(
        { rules: values.rules, facts: values.facts, request: values.request, json: values.json },
        io,
      );
    }
    if (command === 'ankieta' || command === 'questionnaire') {
      const { runQuestionnaireCommand } = await import('./ankieta-command.js');
      return runQuestionnaireCommand(
        rest,
        {
          questionnaire: values.questionnaire,
          status: values.status,
          evidence: values.evidence,
          note: values.note,
          answer: values.answer,
          scope: values.scope,
          validUntil: values['valid-until'],
          revision: values.revision,
          role: values.role,
          client: values.client,
          project: values.project,
          format: values.format,
          out: values.out,
          date: values.date,
          manifestSha256: values['manifest-sha256'],
          key: values.key,
          passphraseEnv: values['passphrase-env'],
          publicKey: values['public-key'],
          fingerprint: values.fingerprint,
          zip: values.zip,
          overrideNewer: values['nadpisz-nowsze'],
          strict: values.strict,
          json: values.json,
          dryRun: values['dry-run'],
        },
        io,
      );
    }
    if (command === 'report' || command === 'raport') {
      const { runReportCommand } = await import('./report-command.js');
      return runReportCommand(
        rest,
        {
          client: values.client,
          project: values.project,
          caseNumber: values.case,
          deletion: values.deletion,
          caseFile: values['case-file'],
          decisions: values.decisions,
          labels: values.labels,
          base: values.base,
          out: values.out,
          demonstration: values.demonstration,
          release: values.release,
          manifestSha256: values['manifest-sha256'],
          key: values.key,
          publicKey: values['public-key'],
          fingerprint: values.fingerprint,
          passphraseEnv: values['passphrase-env'],
          force: values.force,
        },
        io,
      );
    }
    if (command === 'request-status') {
      const file = rest[0];
      if (file === undefined || rest.length > 1) {
        throw new StonekeepError(
          'CONFIG',
          'usage: stonekeep request-status <report.json> [--decisions <file.yaml>] [--assign-to <role> --received <date>] [--confirm <system:resource> --role <role> --evidence <ref>]',
        );
      }
      const { runRequestStatus } = await import('./request-status-command.js');
      return runRequestStatus(
        file,
        {
          decisions: values.decisions,
          json: values.json,
          assignTo: values['assign-to'],
          step: values.step,
          received: values.received,
          due: values.due,
          reason: values.reason,
          toldOn: values['told-on'],
          confirm: values.confirm,
          role: values.role,
          evidence: values.evidence?.join(', '),
        },
        io,
      );
    }
    if (isEvidence) {
      const { runEvidenceCommand } = await import('./evidence-commands.js');
      return await runEvidenceCommand(
        rest,
        {
          connector: values.connector,
          subject: values.subject,
          subjectEnv: values['subject-env'],
          out: values.out,
          json: values.json,
        },
        io,
      );
    }
    if (isEngine) {
      if (rest.length > 0) {
        io.stderr(`error: unexpected arguments: ${rest.join(' ')}\n`);
        return EXIT_ERROR;
      }
      const { runEngineCommand } = await import('./engine-commands.js');
      return await runEngineCommand(
        command,
        {
          connector: values.connector,
          subject: values.subject,
          subjectEnv: values['subject-env'],
          saasIdentity: values['saas-identity'],
          saasIdentityEnv: values['saas-identity-env'],
          finishEarlierErasure: values['finish-earlier-erasure'],
          plan: values.plan,
          acceptAccount: values['accept-account'],
          place: values.place,
          retentionFacts: values['retention-facts'],
          overrideRetention: values['override-retention'],
          mode: values.mode,
          out: values.out,
          apply: values.apply,
          dryRun: values['dry-run'],
          truncate: values.truncate,
          requireClosable: values['require-closable'],
          withProviders: values['with-providers'],
          json: values.json,
          tables: values.tables,
          aware: values.aware,
          discovered: values.discovered,
          lang: values.lang,
          ropa: values.ropa,
        },
        io,
      );
    }
    if (command === 'breach-card') {
      if (rest.length > 0) {
        io.stderr(`error: unexpected arguments: ${rest.join(' ')}\n`);
        return EXIT_ERROR;
      }
      const { runBreachCardCommand } = await import('./breach-card-command.js');
      return runBreachCardCommand(
        {
          card: values.card,
          entry: values.entry,
          template: values.template,
          confirmDeadlineChange: values['confirm-deadline-change'],
          dryRun: values['dry-run'],
          json: values.json,
          out: values.out,
        },
        io,
      );
    }
    const { lang } = values;
    if ((command === 'scan' || command === 'check') && lang !== undefined && !isLang(lang)) {
      io.stderr(`error: unknown --lang "${lang}" (expected pl or en)\n`);
      return EXIT_ERROR;
    }
    const spoken = lang !== undefined && isLang(lang) ? lang : undefined;
    switch (command) {
      case 'scan':
        return runScan(
          path,
          {
            config: values.config,
            out: values.out ?? values.datamap,
            dryRun: values['dry-run'],
            json: values.json,
            allowIncomplete: values['allow-incomplete'],
            lang: spoken,
          },
          io,
        );
      case 'check':
        return await runCheck(
          path,
          {
            config: values.config,
            datamap: values.datamap,
            format: values.format,
            strict: values.strict,
            allowIncomplete: values['allow-incomplete'],
            base: values.base,
            lang: spoken,
          },
          io,
        );
      case 'flows': {
        const { runFlowsCommand } = await import('./flows-command.js');
        return await runFlowsCommand(
          resolve(io.cwd, path),
          {
            config: values.config !== undefined ? resolve(io.cwd, values.config) : undefined,
            datamap: values.datamap !== undefined ? resolve(io.cwd, values.datamap) : undefined,
            format: values.json ? 'json' : values.format,
            base: values.base,
            failOnNew: values['fail-on-new'],
            show: values.pokaz,
            fix: values.popraw,
            apply: values.zastosuj,
            accept: values.akceptuj,
            owner: values.wlasciciel,
            reason: values.uzasadnienie,
            until: values.do,
            init: values.init,
            engine: values.engine,
          },
          io,
        );
      }
      case 'policy': {
        const { runPolicyCommand } = await import('./review-command.js');
        return runPolicyCommand(
          resolve(io.cwd, path),
          {
            config: values.config !== undefined ? resolve(io.cwd, values.config) : undefined,
            datamap: values.datamap !== undefined ? resolve(io.cwd, values.datamap) : undefined,
            init: values.init,
            dryRun: values['dry-run'],
          },
          io,
        );
      }
      case 'porady':
      case 'advise': {
        const { runAdviceCommand } = await import('./rodo-commands.js');
        return runAdviceCommand(
          path,
          {
            config: values.config,
            datamap: values.datamap,
            lang: values.lang,
            format: values.format,
            out: values.out,
            strict: values.strict,
          },
          io,
        );
      }
      case 'dokumenty':
      case 'documents': {
        const { runDocumentsCommand } = await import('./rodo-commands.js');
        return runDocumentsCommand(
          path,
          {
            config: values.config,
            datamap: values.datamap,
            out: values.out,
            date: values.date,
            force: values.force,
            dryRun: values['dry-run'],
          },
          io,
        );
      }
      case 'init': {
        const { runInitAndList } = await import('./created-files.js');
        return await runInitAndList(
          path,
          {
            lang: values.lang,
            ci: values.ci,
            from: values.from,
            dryRun: values['dry-run'],
            force: values.force,
          },
          io,
        );
      }
      case 'migracja':
      case 'migrate-map': {
        const { runMigrateCommand } = await import('./migrate-command.js');
        return await runMigrateCommand(
          path,
          {
            config: values.config,
            datamap: values.datamap,
            labels: values.labels,
            narrowBans: values['zakazy-pelne'],
            rename: values.rename,
            apply: values.apply,
            undo: values.undo,
          },
          io,
        );
      }
      case 'odlacz':
      case 'odłącz':
      case 'detach': {
        const { runDetachCommand } = await import('./detach-command.js');
        return await runDetachCommand(path, { apply: values.apply, dryRun: values['dry-run'] }, io);
      }
      case 'ropa': {
        const { runRopaCommand } = await import('./ropa-commands.js');
        return runRopaCommand(
          path,
          {
            config: values.config,
            datamap: values.datamap,
            ropa: values.ropa,
            lang: values.lang,
            format: values.format,
            out: values.out,
            date: values.date,
            init: values.init,
            strict: values.strict,
          },
          io,
        );
      }
      default:
        io.stderr(`error: unknown command "${command}"\n\n${HELP}`);
        return EXIT_ERROR;
    }
  } catch (error) {
    if (error instanceof MissingPackageError) {
      io.stderr(`error: ${howToAdd(error, command)}\n`);
      return EXIT_ERROR;
    }
    if (error instanceof StonekeepError) {
      const english =
        settledLanguage(
          values.lang,
          resolve(io.cwd, path),
          values.config && resolve(io.cwd, values.config),
        ) === 'en';
      io.stderr(`error: ${typed(english ? error.message : mapProblemPl(error.message), io.env)}\n`);
      const rights =
        error.code === 'DATABASE'
          ? noTableRightPl(error.message, command === 'export' || command === 'discover')
          : undefined;
      if (rights !== undefined) io.stderr(`wskazówka: ${rights}\n`);
      return EXIT_ERROR;
    }
    throw error;
  }
}

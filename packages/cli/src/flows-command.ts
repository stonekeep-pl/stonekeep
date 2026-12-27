import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { speaking } from './hint.js';
import {
  CHANGE_POLICY_FILENAME,
  CONFIG_FILENAME,
  dpia,
  parseChangePolicy,
  recipientKey,
  recipientLabel,
  DECISIONS_FILENAME,
  StonekeepError,
  analyseFlows,
  analysePaths,
  askApart,
  describedTables,
  applyDecisions,
  comparePaths,
  decide,
  flowsToSarif,
  isIncomplete,
  loadConfig,
  openBase,
  openFindings,
  ownFile,
  parseDecisions,
  pathTitle,
  pathsToSarif,
  prepareFix,
  readDataMap,
  renderFlowsMarkdown,
  renderPath,
  renderPaths,
  renderPathsForClient,
  scan,
  type AnalysePathsOptions,
  type PathDecision,
  type PathFix,
  type PathReport,
} from '@stonekeep/core';
import type { Io } from './index.js';

export interface FlowsFlags {
  config?: string | undefined;
  datamap?: string | undefined;
  format?: string | undefined;
  /** Folder or git ref to compare with. */
  base?: string | undefined;
  failOnNew?: boolean | undefined;
  show?: string | undefined;
  fix?: string | undefined;
  apply?: boolean | undefined;
  accept?: string | undefined;
  owner?: string | undefined;
  reason?: string | undefined;
  until?: string | undefined;
  /** Write the section `flows`, with the recipients that the code names, as a proposal. */
  init?: boolean | undefined;
  /** `1`: the analysis of Stonekeep 0.9, inside one function. */
  engine?: string | undefined;
}

type Loaded = ReturnType<typeof loadConfig>;

/**
 * `stonekeep flows [path]`: possible paths of personal data in the code. Local; the project is read
 * and never run. Findings do not change the exit code: 2 means that the result is not complete, and
 * 1 is given only with `--fail-on-new`, when there is a new path without a decision.
 */
export const runFlowsCommand = (path: string, flags: FlowsFlags, raw: Io): Promise<number> =>
  speakingLater(raw, (io) => flows(path, flags, io));

async function flows(path: string, flags: FlowsFlags, io: Io): Promise<number> {
  const format = flags.format ?? 'text';
  if (!['text', 'json', 'sarif', 'klient'].includes(format))
    throw new StonekeepError('CONFIG', 'unknown --format (expected text, json, sarif or klient)');
  if (flags.engine !== undefined && !['1', '2'].includes(flags.engine))
    throw new StonekeepError('CONFIG', 'unknown --engine (expected 1 or 2)');
  if (flags.apply === true && flags.fix === undefined)
    throw new StonekeepError('CONFIG', '--zastosuj needs --popraw <id>');
  if (flags.failOnNew === true && flags.base === undefined)
    throw new StonekeepError('CONFIG', '--fail-on-new needs --base <folder or git ref>');

  const load = (): Loaded =>
    loadConfig(path, { configPath: flags.config, datamapPath: flags.datamap });
  let config = load();
  if (flags.init === true) {
    await begin(config, flags, io);
    config = load();
  }
  if (config.flows === undefined)
    throw new StonekeepError(
      'CONFIG',
      `Projekt nie ma jeszcze sekcji "flows" w ${CONFIG_FILENAME}, więc kodu nikt nie czytał. Jedno polecenie ją zaproponuje, zapisze i pokaże wynik: stonekeep flows --init`,
    );
  if (flags.engine === '1') return runFirstEngine(config, format, io);

  const options: AnalysePathsOptions = {
    root: config.root,
    config: config.flows,
    ...mapOf(config, flags.datamap !== undefined),
    ruleSet: config.ruleSet,
    overrides: config.overrides,
    exclude: config.exclude,
  };
  if (flags.fix !== undefined) return fix(options, flags.fix, flags.apply === true, io);

  const report = askApart(withAi(await analysePaths(options), config.root));
  const today = new Date().toISOString().slice(0, 10);
  if (flags.accept !== undefined)
    return accept(config.root, report, flags.accept, flags, today, io);

  const decisions = readDecisions(config.root);
  if (decisions.length > 0) applyDecisions(report, decisions, today);
  if (flags.base !== undefined) await compare(report, options, config, flags.base, io);

  if (flags.show !== undefined) {
    const found = [
      ...report.findings,
      ...(report.questions ?? []),
      ...(report.uncalled ?? []),
    ].filter((f) => f.id === flags.show);
    if (found.length === 0)
      throw new StonekeepError('CONFIG', 'there is no path with this id in the project');
    io.stdout(
      format === 'json'
        ? `${JSON.stringify(found, null, 2)}\n`
        : `${found.flatMap((f) => renderPath(f)).join('\n')}\n`,
    );
  } else if (format === 'json')
    // `sources`: which state of the code was read, as hashes; `stonekeep dpia` compares it with today's
    io.stdout(
      `${JSON.stringify({ ...report, sources: dpia.codePrint(config.root, config.exclude) }, null, 2)}\n`,
    );
  else if (format === 'sarif') io.stdout(`${JSON.stringify(pathsToSarif(report), null, 2)}\n`);
  else if (format === 'klient') io.stdout(renderPathsForClient(report));
  else io.stdout(renderPaths(report));

  const unread = report.coverage.unread.length;
  const misfits = report.warnings?.length ?? 0;
  if (unread > 0) io.stderr(`warning: ${unread} file(s) not analysed; their paths are unknown\n`);
  if (report.coverage.gaps.some((g) => g.code === 'not_settled'))
    io.stderr(
      'warning: out of time; every file was followed once, but some paths may be missing\n',
    );
  if (misfits > 0)
    io.stderr(
      `warning: ${misfits} problem(s) with "flows.modelModules"; paths of these types may be missing\n`,
    );
  // an incomplete result says nothing about "no new paths", so it comes first
  if (isIncomplete(report)) return 2;
  if (flags.failOnNew === true) {
    const open = new Set(openFindings(report).map((f) => f.id));
    const { comparison } = report;
    const fresh = [...(comparison?.new ?? []), ...(comparison?.changed ?? []).map((c) => c.id)];
    if (fresh.some((id) => open.has(id))) return 1;
  }
  return 0;
}

/** The same as `speaking`, for a command that has to wait. Says in Polish which package is missing. */
async function speakingLater(raw: Io, run: (io: Io) => Promise<number>): Promise<number> {
  try {
    return await speaking(raw, run);
  } catch (error) {
    if (!(error instanceof StonekeepError)) throw error;
    const message = /optional package "typescript"/.test(error.message)
      ? 'Do czytania kodu TypeScript i JavaScript potrzebny jest pakiet typescript w wersji 5, a nie ma go obok Stonekeep. Zainstaluj go w projekcie: npm install --save-dev typescript@5. Niczego nie zapisano.'
      : error.message;
    return speaking(raw, () => {
      throw new StonekeepError(error.code, message, { cause: error });
    });
  }
}

/** The key in `targets`: `pakiet crm-klient` is the package `crm-klient`. */
const keyOf = (name: string): string => name.replace(/^pakiet /, '');

/**
 * What a new user reads first, so it may not sound better than it is. "Nothing is sent" is said only when
 * nothing was found and nothing stayed open.
 */
function whatIsSent(report: PathReport): string {
  const out = report.findings.filter((f) => ['http', 'ai', 'analytics'].includes(f.sink.kind));
  const { gaps, unread, unsupported } = report.coverage;
  const open = gaps.reduce((n, g) => n + g.count, 0) + unread.length + unsupported.length;
  const known = out
    .filter((f) => ['sdk', 'known_endpoint', 'api'].includes(f.sink.recipient.basis))
    .map((f) => recipientLabel(f.sink.recipient.name));
  const names = [...new Set(known)].sort((a, b) => a.localeCompare(b, 'pl'));
  const unknown = out.filter((f) => f.sink.recipient.kind === 'unknown').length;
  const said = [
    ...(names.length > 0 ? [`Odbiorcy rozpoznani bez wpisu: ${names.join(', ')}.`] : []),
    ...(unknown > 0 ? [`Ścieżki, których odbiorcy nie ustalono: ${unknown}.`] : []),
  ];
  const queries = gaps.filter((g) => g.code === 'raw_query').reduce((n, g) => n + g.count, 0);
  // what could not be read comes first: "nothing found" after it says little, and alone it would say too much
  const unreadFirst =
    queries > 0
      ? [
          `Zapytań SQL, których nie udało się odczytać: ${queries}. Nie wiadomo, które kolumny z nich wychodzą ani dokąd trafiają.`,
        ]
      : [];
  if (out.length === 0)
    said.push(
      open === 0
        ? 'Kod nie wysyła danych osobowych pod adres, który ma w nim nazwę.'
        : 'Nie udało się ustalić, czy kod wysyła dane osobowe: w części kodu nie da się tego odczytać.',
    );
  if (open > 0)
    said.push(
      `Miejsca, których nie udało się ustalić: ${open}. Wymienia je „Zakres analizy” w wyniku.`,
    );
  return [...unreadFirst, ...said].join(' ');
}

/**
 * The rules of the client may say that a recipient runs a model (`aiRecipients`). `pr` and the report for
 * the client call it AI, so `flows` does too. The id of a path is made before and stays.
 */
export function withAi(report: PathReport, root: string): PathReport {
  const file = join(root, CHANGE_POLICY_FILENAME);
  if (!existsSync(file)) return report;
  const ai = new Set(parseChangePolicy(readFileSync(file, 'utf8')).aiRecipients.map(recipientKey));
  if (ai.size === 0) return report;
  return {
    ...report,
    findings: report.findings.map((f) =>
      f.sink.kind === 'http' && ai.has(recipientKey(f.sink.recipient.name))
        ? {
            ...f,
            sink: { ...f.sink, kind: 'ai', recipient: { ...f.sink.recipient, kind: 'ai_service' } },
          }
        : f,
    ),
  };
}

/** `KURIER_API_URL` -> `kurier`: a first name, which a person corrects. */
const firstName = (constant: string): string =>
  (constant.split('.').pop() ?? constant)
    .replace(/(?:_?(?:BASE|API|URL|URI|HOST|ENDPOINT|ADDRESS|ADRES))+$/i, '')
    .replace(/_+/g, ' ')
    .trim()
    .toLowerCase() || constant;

/**
 * `--init`: the section `flows` from what the code shows. An address that has a name in the code and no
 * owner in the config becomes a recipient "outside the company", the careful guess. The analysis comes
 * first: when it cannot run, nothing is written.
 */
async function begin(config: Loaded, flags: FlowsFlags, io: Io): Promise<void> {
  const section = config.flows ?? {};
  const named = { ...(section.targets ?? {}), ...(section.http?.targets ?? {}) };
  if (Object.keys(named).length > 0)
    throw new StonekeepError(
      'CONFIG',
      `Sekcja "flows" w ${CONFIG_FILENAME} ma już odbiorców, więc niczego nie zmieniono. Nowych dopisz w "targets"; wynik pokaże: stonekeep flows`,
    );
  const report = await analysePaths({
    root: config.root,
    config: section,
    ...mapOf(config, flags.datamap !== undefined),
    ruleSet: config.ruleSet,
    overrides: config.overrides,
    exclude: config.exclude,
  });
  // whoever is not known yet gets a line: a constant with an address, a host, a package, a way out
  const open = report.findings.filter(
    ({ sink: { recipient } }) =>
      recipient.kind === 'unnamed' ||
      recipient.basis === 'written_address' ||
      (recipient.kind === 'own_service' && recipient.basis === 'constant_name'),
  );
  const found = new Map(
    open.map((f) => [keyOf(f.sink.recipient.name), f.sink.location.file] as const),
  );
  const own = new Set(
    open
      .filter((f) => f.sink.recipient.kind === 'own_service')
      .map((f) => keyOf(f.sink.recipient.name)),
  );
  const targets = Object.fromEntries(
    open
      .map(({ sink: { recipient } }): [string, string] => {
        const key = keyOf(recipient.name);
        return [key, recipient.basis === 'constant_name' ? firstName(key) : key];
      })
      .sort(([a], [b]) => (a < b ? -1 : 1))
      // an address inside of the own network is a system of the firm itself, and no other company
      .map(([key, name]) => [
        key,
        { name, kind: own.has(key) ? ('own_service' as const) : ('external_service' as const) },
      ]),
  );
  const file = flags.config ?? join(config.root, CONFIG_FILENAME);
  const raw = existsSync(file)
    ? (JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown>)
    : {};
  const written = { ...section, ...(found.size > 0 ? { targets } : {}) };
  raw['flows'] = written;
  writeFileSync(file, `${JSON.stringify(raw, null, 2)}\n`);
  // a recipient known by its package needs no entry, and it is a recipient: "there are none" would be false
  const isKnown = report.findings.some(
    (f) =>
      ['http', 'ai', 'analytics'].includes(f.sink.kind) &&
      ['sdk', 'known_endpoint', 'api'].includes(f.sink.recipient.basis),
  );
  const toName = isKnown
    ? 'odbiorców, których znalazł Stonekeep, rozpoznał sam, więc nie trzeba ich nazywać.'
    : 'w kodzie nie ma odbiorców, których trzeba by nazwać.';
  // what the file got, in words: an empty section is still what turns the check of the code on
  const nobody =
    Object.keys(written).length === 0
      ? `Zapisano pustą sekcję "flows": {} w ${CONFIG_FILENAME}: ${toName} Sama sekcja wystarcza, żeby „pr” i „flows” sprawdzały kod.`
      : `Sekcja "flows" w ${CONFIG_FILENAME} zostaje taka, jaka była: ${toName}`;
  io.stdout(
    found.size === 0
      ? `${nobody} ${whatIsSent(report)}\n\n`
      : `Zapisano sekcję "flows" w ${CONFIG_FILENAME}. To propozycja, potwierdź ją: popraw nazwy odbiorców i rodzaj ("kind": own_service, external_service, ai_service albo analytics).\n` +
          Object.entries(targets)
            .map(
              ([constant, t]) =>
                `  ${constant} -> „${t.name}”, ${t.kind === 'own_service' ? 'własny system' : 'firma zewnętrzna'}?  ${found.get(constant) ?? ''}\n`,
            )
            .join('') +
          `${whatIsSent(report)}\n\n`,
  );
}

async function runFirstEngine(config: Loaded, format: string, io: Io): Promise<number> {
  const analysis = await analyseFlows({
    root: config.root,
    config: config.flows,
    map: readDataMap(config.datamapPath),
    exclude: config.exclude,
  });
  if (format === 'json') io.stdout(`${JSON.stringify(analysis, null, 2)}\n`);
  else if (format === 'sarif') io.stdout(`${JSON.stringify(flowsToSarif(analysis), null, 2)}\n`);
  else io.stdout(renderFlowsMarkdown(analysis));
  const unread = analysis.incomplete.length;
  if (unread > 0) io.stderr(`warning: ${unread} file(s) not analysed; their flows are unknown\n`);
  return unread + (analysis.warnings?.length ?? 0) === 0 ? 0 : 2;
}

/** A plugin of a shop has no schema of its own. Where there is one, the map has to be made first. */
export function mapOf(
  config: Loaded,
  isNamed: boolean,
): Pick<AnalysePathsOptions, 'map' | 'noSchema' | 'unassessed'> {
  const found = scan(config);
  // what nobody has assessed is asked about by its name where it leaves the program
  const unassessed = {
    fields: found.toCheck,
    tables: found.notAssessed,
    described: describedTables(found),
  };
  if (existsSync(config.datamapPath) || isNamed)
    return { map: readDataMap(config.datamapPath), unassessed };
  const onlyNoSchema = found.incomplete.every((x) => x.startsWith('No schema was read'));
  if (found.nothingRead === true && onlyNoSchema)
    return { map: { version: 1, fields: [] }, noSchema: true };
  return { map: readDataMap(config.datamapPath) };
}

/** The base is read with the configuration of the new version: names of recipients have to agree. */
async function compare(
  report: PathReport,
  options: AnalysePathsOptions,
  config: Loaded,
  base: string,
  io: Io,
): Promise<void> {
  const version = openBase(config.root, base, io.cwd);
  try {
    const datamap = join(version.dir, basename(config.datamapPath));
    const before = askApart(
      await analysePaths({
        ...options,
        root: version.dir,
        map: existsSync(datamap) ? readDataMap(datamap) : options.map,
        scope: report.scope,
      }),
    );
    report.comparison = comparePaths(before, report, base);
  } finally {
    version.close();
  }
}

function readDecisions(root: string): PathDecision[] {
  const file = join(root, DECISIONS_FILENAME);
  if (!existsSync(file)) return [];
  let json: unknown;
  try {
    json = JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    throw new StonekeepError('CONFIG', `${DECISIONS_FILENAME} is not valid JSON`);
  }
  return parseDecisions(json, DECISIONS_FILENAME).decisions;
}

function accept(
  root: string,
  report: PathReport,
  id: string,
  flags: FlowsFlags,
  today: string,
  io: Io,
): number {
  const { owner, reason, until } = flags;
  if (owner === undefined || reason === undefined || until === undefined)
    throw new StonekeepError(
      'CONFIG',
      '--akceptuj needs --wlasciciel <who>, --uzasadnienie <why> and --do <YYYY-MM-DD>',
    );
  if (report.questions?.some((f) => f.id === id) === true)
    throw new StonekeepError(
      'CONFIG',
      'tego pola nikt jeszcze nie ocenił, więc nie ma czego akceptować. Najpierw wpisz jego „category” albo „ignore” w „overrides” w stonekeep.config.json',
    );
  if (
    report.uncalled?.some((f) => f.id === id) === true &&
    !report.findings.some((f) => f.id === id)
  )
    throw new StonekeepError(
      'CONFIG',
      'ta ścieżka jest w funkcji, której nic w projekcie nie wywołuje, więc nie ma czego akceptować. Usuń tę funkcję albo zacznij jej używać: wtedy ścieżka trafi na zwykłą listę',
    );
  const fresh = decide(report, id, { owner, reason, until, today });
  const variants = new Set(fresh.map((d) => d.variant));
  const same = (d: PathDecision): boolean =>
    variants.has(d.variant) &&
    d.organization === report.scope.organization &&
    d.project === report.scope.project;
  const decisions = [...readDecisions(root).filter((d) => !same(d)), ...fresh];
  writeFileSync(
    ownFile(root, join(root, DECISIONS_FILENAME)),
    `${JSON.stringify({ version: 1, decisions }, null, 2)}\n`,
  );
  const first = report.findings.find((f) => f.id === id);
  io.stdout(
    `Zapisano decyzję w ${DECISIONS_FILENAME}: ${first ? pathTitle(first) : id}, ważna do ${until}.\n` +
      `Dotyczy tylko projektu „${report.scope.project}” organizacji „${report.scope.organization}”. Ścieżka w kodzie nadal istnieje.\n`,
  );
  return 0;
}

async function fix(
  options: AnalysePathsOptions,
  id: string,
  apply: boolean,
  io: Io,
): Promise<number> {
  const result = await prepareFix(options, id);
  if (result.target.length === 0)
    throw new StonekeepError('CONFIG', 'there is no path with this id in the project');
  if (result.refused) {
    io.stdout(whyNoFix(result.refused));
    return 2;
  }
  io.stdout(
    `${result.diff}\nPo zmianie ponowna analiza nie znajduje tej ścieżki: ${[...new Set(result.target.map(pathTitle))].join('; ')}. Pozostałe ścieżki są takie same.\n`,
  );
  if (result.shared.length > 0)
    io.stdout(
      `Zmiana jest poza samym wywołaniem (${result.shared.map((l) => `${l.file}:${l.line}`).join(', ')}). Sprawdź, czy ten tekst nie jest potrzebny w miejscu, którego analiza nie widzi.\n`,
    );
  for (const { name, places } of result.usedBy)
    io.stdout(
      `Funkcja ${name}, którą zmienia poprawka, jest wywoływana w kilku miejscach: ${listed(places)}. Zmiana obejmie każde z nich.\n`,
    );
  if (!apply) {
    io.stdout(`Nic nie zapisano. Aby zapisać: stonekeep flows --popraw ${id} --zastosuj\n`);
    return 0;
  }
  const writes: [string, Buffer][] = [];
  for (const [file, text] of result.files) {
    const absolute = join(options.root, file);
    const bytes = readFileSync(absolute);
    const bom = bytes.subarray(0, 3).equals(BOM) ? BOM : Buffer.alloc(0);
    const old = Buffer.concat([bom, Buffer.from(result.before.get(file) ?? '', 'utf8')]);
    // changed in the meantime, or in an encoding that would not survive
    if (!old.equals(bytes))
      throw new StonekeepError('IO', `${file} changed or is not UTF-8; nothing was written`);
    writes.push([absolute, Buffer.concat([bom, Buffer.from(text, 'utf8')])]);
  }
  for (const [file, bytes] of writes) writeFileSync(file, bytes);
  io.stdout(
    `Zapisano: ${[...result.files.keys()].join(', ')}. Uruchom testy projektu, a potem stonekeep flows.\n`,
  );
  return 0;
}

function whyNoFix(refused: NonNullable<PathFix['refused']>): string {
  if (refused.why === 'no_edit')
    return 'Tej ścieżki Stonekeep nie poprawi automatycznie. Poprawki przygotowuje tylko dla dzienników i zapytań do usług AI, gdy widać w kodzie, które pole usunąć.\n';
  if (refused.why === 'still_there')
    return 'Żadna z prostych poprawek nie usuwa tej ścieżki, więc nic nie zapisano. Trzeba ją poprawić ręcznie.\n';
  const lines =
    refused.why === 'unsafe'
      ? refused.obstacles.map(({ why, title, places }) => {
          if (why === 'test')
            return `- od tej wartości zależy warunek, długość albo liczba (${listed(places)})`;
          if (why === 'callers')
            return `- funkcja ${title} dostaje w innych miejscach coś innego (${listed(places)})`;
          return `- tą samą drogą idzie też: ${title} (${listed(places)})`;
        })
      : refused.others.map((r) => `- ${r.title} (${listed(r.places)})`);
  const more = lines.length - 10;
  const head =
    refused.why === 'unsafe'
      ? 'Nie ma miejsca, w którym da się bezpiecznie usunąć tylko to pole, więc nic nie zapisano. Przeszkody:'
      : 'Poprawka zmieniłaby też inne dane, więc nic nie zapisano. Zmieniłoby się to, co trafia tutaj:';
  return `${head}
${lines.slice(0, 10).join('\n')}${more > 0 ? `\n- i jeszcze ${more}` : ''}
Przygotuj osobne dane dla dziennika albo usługi AI, a te zostaw bez zmian.
`;
}

const listed = (places: readonly { file: string; line: number }[]): string =>
  places
    .slice(0, 5)
    .map((p) => `${p.file}:${p.line}`)
    .join(', ') + (places.length > 5 ? ` i jeszcze ${places.length - 5}` : '');

const BOM = Buffer.from([0xef, 0xbb, 0xbf]);

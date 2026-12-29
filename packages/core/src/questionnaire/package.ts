import {
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, join, resolve, sep } from 'node:path';
import { z } from 'zod';
import { StonekeepError } from '../errors.js';
import { insideProject } from '../project-path.js';
import { VERSION } from '../version.js';
import { assessQuestionnaire, type TimeContext } from './answers.js';
import { emitCsv } from './csv.js';
import { findSensitive } from './guard.js';
import {
  ANSWER_STATUSES,
  answerOf,
  clone,
  dayOf,
  sha256Of,
  type Evidence,
  type QuestionnaireFile,
} from './model.js';
import { STATUS_COLUMN, evidenceRows, questionnaireRows } from './table.js';
import { isSafeEntryName, readZip, writeZip, type ZipEntry } from './zip.js';
import { writeXlsx } from './xlsx.js';

export const MANIFEST_FILENAME = 'MANIFEST.json';
export const PACKAGE_KIND = 'stonekeep-ankieta-pakiet';
const MAX_PACKAGE_FILES = 2000;
const MAX_FILE_BYTES = 50 * 1024 * 1024;
const TEXT_EXTENSIONS = new Set(['.md', '.txt', '.json', '.yaml', '.yml', '.csv', '.html', '.sql']);

export interface PackageFile {
  path: string;
  data: Uint8Array;
}

export interface Gap {
  id: string;
  question: string;
  status: string;
  reasons: string[];
}

export interface BuiltPackage {
  files: PackageFile[];
  /** The bytes of MANIFEST.json (not in `files`). */
  manifest: Uint8Array;
  manifestSha256: string;
  gaps: Gap[];
  counts: Record<string, number>;
  /** Evidence that stays in the project and why, in Polish. */
  notShipped: string[];
}

export interface BuildOptions extends TimeContext {
  /** The project folder, where the evidence files are. */
  root: string;
  /** Extra texts that must not appear in the package (paths of this computer). */
  forbidden?: readonly string[];
}

const encode = (text: string): Uint8Array => new TextEncoder().encode(text);
const safeName = (s: string): string =>
  s
    .toLowerCase()
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .replace(/ł/g, 'l')
    .replace(/[^a-z0-9._-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);

/** What is handed over: only the evidence a person attached, and no suggestions of the tool. */
function forHandover(q: QuestionnaireFile): QuestionnaireFile {
  const next = clone(q);
  next.proposals = {};
  const attached = new Set(Object.values(next.answers).flatMap((a) => a.evidence));
  next.evidence = next.evidence.filter((e) => attached.has(e.id));
  return next;
}

function md(text: string): string {
  return text.replace(/\r\n?/g, '\n').replace(/\n/g, '  \n');
}

function summaryMarkdown(
  q: QuestionnaireFile,
  ctx: TimeContext,
  gaps: readonly Gap[],
  counts: Record<string, number>,
  shipped: ReadonlyMap<string, string>,
): string {
  const asOf = dayOf(ctx.now);
  const assessments = new Map(assessQuestionnaire(q, ctx).map((a) => [a.id, a]));
  const evidence = new Map(q.evidence.map((e) => [e.id, e]));
  const out: string[] = [];
  out.push(`# ${q.title}`, '');
  out.push(
    `Klient: ${q.customer || 'nie podano'}  `,
    `Stan na dzień: ${asOf}  `,
    `Przygotowano programem Stonekeep ${VERSION}`,
    '',
  );
  out.push(
    '## Jak czytać ten dokument',
    '',
    '- **Ustalenia narzędzia** to fakty, które Stonekeep odczytał z projektu: co znalazł, w jakim pliku, kiedy i w jakim zakresie. Narzędzie niczego nie ocenia.',
    '- **Decyzja człowieka** to status i odpowiedź ustawione przez osobę w podanej roli. Tylko osoba może uznać odpowiedź za potwierdzoną, a tylko wtedy, gdy ma ważny dowód.',
    '- Dowód ma datę ważności. Po jej upływie odpowiedź wraca do statusu „wymaga przeglądu”.',
    '',
  );
  out.push('## Podsumowanie', '', '| Status | Liczba pytań |', '| --- | ---: |');
  for (const s of [...ANSWER_STATUSES, 'bez oceny'] as const)
    out.push(`| ${s} | ${counts[s] ?? 0} |`);
  out.push('', `Razem pytań: ${q.questions.length}.`, '');
  out.push('## Luki', '');
  if (gaps.length === 0)
    out.push('Brak luk: każde pytanie ma potwierdzoną odpowiedź z ważnym dowodem.', '');
  else {
    out.push('| Pytanie | Status | Powód |', '| --- | --- | --- |');
    for (const g of gaps)
      out.push(`| ${g.id} | ${g.status} | ${g.reasons.join('; ').replace(/\|/g, '/') || 'brak'} |`);
    out.push('');
  }
  out.push('## Pytania i odpowiedzi', '');
  for (const question of q.questions) {
    const a = assessments.get(question.id);
    const answer = answerOf(q, question.id);
    out.push(`### ${question.id}. ${md(question.text)}`, '');
    if (question.section !== '') out.push(`Sekcja: ${question.section}`, '');
    out.push('**Ustalenia narzędzia (fakty)**', '');
    if (answer.evidence.length === 0) out.push('- Brak dołączonego dowodu.');
    for (const id of answer.evidence) {
      const e = evidence.get(id) as Evidence;
      const why = a?.problems[id];
      out.push(
        `- ${e.id} (${e.origin}): ${md(e.fact)}`,
        `  - źródło: ${e.source === '' ? 'ustalone w dniu kontroli, bez pliku' : e.source}; ustalono: ${e.collectedAt}; wersja: ${e.version}; rola: ${e.role}`,
        `  - zakres sprawdzenia: ${md(e.scope)}`,
        `  - ważny do: ${e.validUntil}${why !== undefined ? ` (NIE OBOWIĄZUJE: ${why})` : ''}`,
        ...(e.limitation !== undefined ? [`  - ograniczenie: ${md(e.limitation)}`] : []),
        ...(shipped.has(e.id) ? [`  - plik w pakiecie: ${shipped.get(e.id)}`] : []),
      );
    }
    out.push('', '**Decyzja człowieka**', '');
    out.push(`- Status: ${a?.effective ?? 'bez oceny'}`);
    out.push(`- Rola odpowiedzialna: ${answer.role || 'nie wskazano'}`);
    out.push(`- Data decyzji: ${answer.decidedAt ?? 'brak'}`);
    out.push(`- Odpowiedź: ${answer.text === '' ? 'brak' : md(answer.text)}`);
    if (answer.note !== '') out.push(`- Uwagi: ${md(answer.note)}`);
    if (
      a !== undefined &&
      (a.stored !== a.effective || a.effective === 'wymaga przeglądu') &&
      a.reasons.length > 0
    )
      out.push(`- Powód statusu „${a.effective}”: ${a.reasons.join('; ')}`);
    out.push('');
  }
  out.push(
    '## Sprawdzenie integralności pakietu',
    '',
    'Plik `MANIFEST.json` zawiera sumę SHA-256 każdego pliku. Sprawdzisz je lokalnie, bez internetu:',
    '',
    '```',
    'stonekeep ankieta weryfikuj <folder-lub-plik-zip>',
    '```',
    '',
    'Polecenie liczy sumy od nowa i wskazuje plik zmieniony, brakujący lub dodany. Sam manifest można podmienić razem z plikami, dlatego sumę manifestu, którą Stonekeep wypisał przy tworzeniu pakietu, zapisz poza pakietem (`--manifest-sha256`).',
    '',
    '## Czego ten pakiet nie dowodzi',
    '',
    '- Że odpowiedzi są zgodne z prawem. Stonekeep zbiera fakty i pilnuje terminów, ocenę wykonuje osoba.',
    '- Że coś działa poza tym, co wskazuje dowód i jego zakres.',
    '- Że nic się nie zmieniło po dacie ustalenia.',
    '',
  );
  return out.join('\n');
}

const manifestSchema = z
  .object({
    kind: z.literal(PACKAGE_KIND),
    version: z.literal(1),
    generatedAt: z.string(),
    stonekeepVersion: z.string(),
    title: z.string(),
    customer: z.string(),
    questions: z.number(),
    counts: z.record(z.number()),
    files: z
      .array(
        z.object({
          path: z.string(),
          bytes: z.number().int().nonnegative(),
          sha256: z.string().regex(/^[0-9a-f]{64}$/),
        }),
      )
      .max(MAX_PACKAGE_FILES),
  })
  .strict();

/**
 * Assemble the package for the customer in memory: the filled questionnaire (CSV and XLSX), the
 * Polish summary with the gaps, the evidence files and the manifest with the SHA-256 of every
 * file. Nothing is written. Refuses to build when a file or a text holds a personal value, a
 * secret or a path of this computer.
 */
export function buildPackage(source: QuestionnaireFile, options: BuildOptions): BuiltPackage {
  const q = forHandover(source);
  const ctx: TimeContext = { now: options.now };
  const root = resolve(options.root);
  const notShipped: string[] = [];
  const shipped = new Map<string, string>();
  const files: PackageFile[] = [];
  const problems: string[] = [];
  const forbidden = [
    root,
    root.split(sep).join('/'),
    homedir(),
    homedir().split(sep).join('/'),
    ...(options.forbidden ?? []),
  ].filter((s) => s.length >= 4);
  const scan = (name: string, text: string) => {
    for (const f of findSensitive(text, { forbidden }))
      problems.push(`${name}: ${f.kind} (wiersz ${f.line})`);
  };

  // evidence files
  for (const e of q.evidence) {
    if (e.source === '') continue;
    if (e.noCopy === true) {
      notShipped.push(
        `${e.id}: plik ${e.source} zostaje w projekcie (zapisano tylko jego sumę SHA-256).`,
      );
      continue;
    }
    const ext = e.source.slice(e.source.lastIndexOf('.')).toLowerCase();
    // the file of the questionnaire lies in the project, and what it names goes to the customer
    const full = insideProject([root], e.source);
    if (full === undefined) {
      notShipped.push(
        `${e.id}: plik ${e.source} leży poza folderem projektu, więc nie został dołączony.`,
      );
      continue;
    }
    if (!TEXT_EXTENSIONS.has(ext)) {
      notShipped.push(
        `${e.id}: plik ${e.source} nie jest tekstowy, więc nie da się sprawdzić jego zawartości; zostaje w projekcie.`,
      );
      continue;
    }
    if (!existsSync(full) || !statSync(full).isFile()) {
      notShipped.push(`${e.id}: pliku ${e.source} nie ma w projekcie.`);
      continue;
    }
    if (statSync(full).size > 5 * 1024 * 1024) {
      notShipped.push(`${e.id}: plik ${e.source} jest za duży na pakiet.`);
      continue;
    }
    const data = readFileSync(full);
    if (e.sha256 !== undefined && sha256Of(data) !== e.sha256) {
      notShipped.push(
        `${e.id}: plik ${e.source} zmienił się po zapisaniu dowodu, więc nie został dołączony.`,
      );
      continue;
    }
    const text = new TextDecoder('utf-8').decode(data);
    scan(`dowody/${e.id}`, text);
    const target = `dowody/${e.id}-${safeName(basename(e.source, ext)) || 'plik'}${ext}`;
    files.push({ path: target, data });
    shipped.set(e.id, target);
  }

  const rows = questionnaireRows(q, ctx);
  const evRows = evidenceRows(q, (id) => shipped.get(id) ?? '');
  const assessments = assessQuestionnaire(q, ctx);
  const counts: Record<string, number> = {};
  const gaps: Gap[] = [];
  for (const a of assessments) {
    const key = a.effective ?? 'bez oceny';
    counts[key] = (counts[key] ?? 0) + 1;
    if (a.gap) {
      const question = q.questions.find((x) => x.id === a.id);
      gaps.push({ id: a.id, question: question?.text ?? '', status: key, reasons: a.reasons });
    }
  }
  const csv = emitCsv(rows);
  const evCsv = emitCsv(evRows);
  const summary = summaryMarkdown(q, ctx, gaps, counts, shipped);
  scan('ankieta.csv', csv);
  scan('dowody.csv', evCsv);
  scan('PODSUMOWANIE.md', summary);
  scan('tytuł', `${q.title}\n${q.customer}`);
  if (problems.length > 0)
    throw new StonekeepError(
      'CONFIG',
      `Pakiet nie powstał, bo zawiera dane, których nie wolno przekazać:\n${problems.map((p) => `  - ${p}`).join('\n')}\nUsuń je ze wskazanych plików albo z tekstów odpowiedzi i spróbuj ponownie.`,
    );

  const widths = [10, 22, 60, 70, 16, 40, 18, 50, 24, 14, 40];
  const xlsx = writeXlsx([
    {
      name: 'Ankieta',
      rows,
      widths,
      list: { column: STATUS_COLUMN, values: ANSWER_STATUSES },
    },
    {
      name: 'Dowody',
      rows: evRows,
      widths: [8, 12, 16, 30, 60, 36, 40, 66, 22, 14, 14, 24, 50, 40],
    },
  ]);
  files.push(
    { path: 'ankieta.csv', data: encode(csv) },
    { path: 'ankieta.xlsx', data: xlsx },
    { path: 'dowody.csv', data: encode(evCsv) },
    { path: 'PODSUMOWANIE.md', data: encode(summary) },
  );
  files.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));

  const manifestObject: z.infer<typeof manifestSchema> = {
    kind: PACKAGE_KIND,
    version: 1,
    generatedAt: dayOf(options.now),
    stonekeepVersion: VERSION,
    title: q.title,
    customer: q.customer,
    questions: q.questions.length,
    counts,
    files: files.map((f) => ({ path: f.path, bytes: f.data.length, sha256: sha256Of(f.data) })),
  };
  const manifest = encode(`${JSON.stringify(manifestObject, null, 2)}\n`);
  return { files, manifest, manifestSha256: sha256Of(manifest), gaps, counts, notShipped };
}

/** Write the package into a new or empty folder. */
export function writePackageFolder(dir: string, built: BuiltPackage): void {
  const target = resolve(dir);
  if (existsSync(target)) {
    if (!statSync(target).isDirectory() || readdirSync(target).length > 0)
      throw new StonekeepError('CONFIG', 'Folder pakietu musi być nowy albo pusty.');
  }
  const created = !existsSync(target);
  try {
    for (const f of [...built.files, { path: MANIFEST_FILENAME, data: built.manifest }]) {
      const path = join(target, ...f.path.split('/'));
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, f.data, { flag: 'wx' });
    }
  } catch (error) {
    if (created) rmSync(target, { recursive: true, force: true });
    throw error;
  }
}

/** The files of a folder, as they are, for an archive. */
export function readPackageFolder(dir: string): PackageFile[] {
  const found = listFolder(resolve(dir));
  if (!(found instanceof Map))
    throw new StonekeepError('SAFETY', 'Folder pakietu zawiera dowiązanie lub plik specjalny.');
  return [...found].map(([path, data]) => ({ path, data }));
}

/** The files of a package archive, unpacked in memory with the usual limits. */
export function readPackageZip(file: string): PackageFile[] {
  return readZip(readFileSync(resolve(file))).map((e) => ({ path: e.name, data: e.data }));
}

export function zipFiles(files: readonly PackageFile[]): Uint8Array {
  return writeZip(files.map((f) => ({ name: f.path, data: f.data })));
}

export function packageZip(built: BuiltPackage): Uint8Array {
  const entries: ZipEntry[] = [
    ...built.files,
    { path: MANIFEST_FILENAME, data: built.manifest },
  ].map((f) => ({ name: f.path, data: f.data }));
  return writeZip(entries);
}

// ---------------------------------------------------------------------------------------------
// Verification

export type PackageProblemCode =
  | 'missing_file'
  | 'changed_file'
  | 'extra_file'
  | 'unsafe_path'
  | 'invalid_manifest'
  | 'unreadable';

export interface PackageProblem {
  code: PackageProblemCode;
  path: string;
}

export interface PackageVerification {
  ok: boolean;
  problems: PackageProblem[];
  manifestSha256: string | null;
  files: number;
}

function listFolder(root: string): Map<string, Uint8Array> | PackageProblem {
  const out = new Map<string, Uint8Array>();
  const walk = (dir: string, prefix: string): PackageProblem | undefined => {
    for (const name of readdirSync(dir).sort()) {
      const full = join(dir, name);
      const rel = prefix === '' ? name : `${prefix}/${name}`;
      const st = lstatSync(full);
      if (st.isSymbolicLink()) return { code: 'unsafe_path', path: rel };
      if (st.isDirectory()) {
        const bad = walk(full, rel);
        if (bad) return bad;
      } else if (st.isFile()) {
        if (out.size >= MAX_PACKAGE_FILES) return { code: 'unreadable', path: rel };
        if (st.size > MAX_FILE_BYTES) return { code: 'unreadable', path: rel };
        out.set(rel, readFileSync(full));
      } else return { code: 'unsafe_path', path: rel };
    }
    return undefined;
  };
  const bad = walk(root, '');
  return bad ?? out;
}

/**
 * Check a package folder or ZIP against its manifest, locally: every listed file is hashed again,
 * and files that are missing, changed or not listed are reported. With `expectedManifestSha256`
 * a replaced manifest is caught as well.
 */
export function verifyPackage(
  path: string,
  options: {
    expectedManifestSha256?: string | undefined;
    /** Files that may sit beside the manifest, e.g. a signature that the caller checks itself. */
    allowExtra?: readonly string[] | undefined;
  } = {},
): PackageVerification {
  const expected = options.expectedManifestSha256
    ?.trim()
    .toLowerCase()
    .replace(/^sha-?256:\s*/, '');
  if (expected !== undefined && !/^[0-9a-f]{64}$/.test(expected))
    throw new StonekeepError('CONFIG', 'Oczekiwana suma SHA-256 ma mieć 64 znaki szesnastkowe.');
  const target = resolve(path);
  if (!existsSync(target))
    throw new StonekeepError('CONFIG', 'Nie ma takiego folderu ani pliku pakietu.');
  const problems: PackageProblem[] = [];
  let found: Map<string, Uint8Array>;
  try {
    if (statSync(target).isDirectory()) {
      const listed = listFolder(target);
      if (!(listed instanceof Map))
        return { ok: false, problems: [listed], manifestSha256: null, files: 0 };
      found = listed;
    } else {
      found = new Map(readZip(readFileSync(target)).map((e) => [e.name, e.data]));
    }
  } catch (error) {
    throw new StonekeepError('IO', `Nie można odczytać pakietu: ${(error as Error).message}`);
  }
  const manifestBytes = found.get(MANIFEST_FILENAME);
  if (manifestBytes === undefined)
    return {
      ok: false,
      problems: [{ code: 'missing_file', path: MANIFEST_FILENAME }],
      manifestSha256: null,
      files: found.size,
    };
  const manifestSha256 = sha256Of(manifestBytes);
  if (expected !== undefined && manifestSha256 !== expected)
    problems.push({ code: 'changed_file', path: MANIFEST_FILENAME });
  let manifest: z.infer<typeof manifestSchema>;
  try {
    manifest = manifestSchema.parse(
      JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(manifestBytes)),
    );
  } catch {
    problems.push({ code: 'invalid_manifest', path: MANIFEST_FILENAME });
    return { ok: false, problems, manifestSha256, files: found.size };
  }
  const listed = new Set<string>();
  for (const entry of manifest.files) {
    if (!isSafeEntryName(entry.path) || listed.has(entry.path)) {
      problems.push({ code: 'unsafe_path', path: entry.path.slice(0, 80) });
      continue;
    }
    listed.add(entry.path);
    const data = found.get(entry.path);
    if (data === undefined) problems.push({ code: 'missing_file', path: entry.path });
    else if (data.length !== entry.bytes || sha256Of(data) !== entry.sha256)
      problems.push({ code: 'changed_file', path: entry.path });
  }
  for (const name of [...found.keys()].sort())
    if (
      name !== MANIFEST_FILENAME &&
      !listed.has(name) &&
      options.allowExtra?.includes(name) !== true
    )
      problems.push({ code: 'extra_file', path: name });
  return { ok: problems.length === 0, problems, manifestSha256, files: manifest.files.length };
}

export const PROBLEM_TEXT: Record<PackageProblemCode, string> = {
  missing_file: 'brakuje pliku',
  changed_file: 'plik się zmienił',
  extra_file: 'plik nie jest wpisany w manifest',
  unsafe_path: 'niebezpieczna ścieżka',
  invalid_manifest: 'manifest jest uszkodzony',
  unreadable: 'pliku nie da się odczytać',
};

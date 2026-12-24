/**
 * The folder of one report: written once, with a manifest of sizes and SHA-256 sums, and checked
 * later without trusting any path or name found in it.
 *
 * A manifest inside the folder only shows that the files fit together. Whoever can replace a file
 * can replace the manifest too, so a real check needs its hash from somewhere else
 * (`expectedManifestSha256`).
 */
import { createHash, randomBytes } from 'node:crypto';
import {
  lstatSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  rmdirSync,
  writeFileSync,
  type Stats,
} from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { SIGNATURE_FILES, StonekeepError, errorMessage } from '@stonekeep/core';
import { z } from 'zod';
import {
  REPORT_VERSION,
  type ManifestFile,
  type ReportManifest,
  type VerifyProblem,
  type VerifyResult,
} from './types.js';

export const MANIFEST_FILENAME = 'manifest.json';
/** Far above any real manifest; a larger file is not read. */
const MAX_MANIFEST_BYTES = 4 * 1024 * 1024;
/** A replaced file is still read, to say whether it came from another report, unless it is huge. */
const MAX_REPLACED_BYTES = 16 * 1024 * 1024;

export interface ReportFile {
  /** POSIX path relative to the folder, e.g. `raport.html`. */
  path: string;
  content: string | Uint8Array;
}
export type ReportMeta = Pick<ReportManifest, 'project' | 'caseNumber' | 'runId' | 'simulation'>;

export interface WrittenReport {
  manifest: ReportManifest;
  /** To be kept outside the folder. */
  manifestSha256: string;
}
export interface ReportVerification extends VerifyResult {
  /** SHA-256 of the manifest found in the folder. Null when it could not be read. */
  manifestSha256: string | null;
}
export interface VerifyOptions {
  /** The sum noted when the report was made. Must not come from the report folder itself. */
  expectedManifestSha256?: string | undefined;
}

const NO_PROOF_PL = [
  'Zgodne sumy nie dowodzą, kto przygotował raport.',
  'Zgodne sumy nie dowodzą, że dostawca usunął dane ani że raport opisuje prawdziwy stan systemów.',
];
const LIMITS_INSIDE_ONLY_PL: readonly string[] = [
  'Sprawdzono tylko, czy pliki pasują do manifestu z tego samego folderu. Jeśli ktoś podmieni plik razem z manifestem, ta kontrola tego nie wykryje.',
  'Zapisz sumę SHA-256 pliku manifest.json poza tym folderem, np. w zgłoszeniu albo w e-mailu do klienta, i podaj ją przy następnym sprawdzeniu.',
  ...NO_PROOF_PL,
];
const LIMITS_WITH_HASH_PL: readonly string[] = [
  'Manifest porównano z podaną sumą. Ma to sens tylko wtedy, gdy suma pochodzi spoza tego folderu, np. ze zgłoszenia albo z e-maila.',
  ...NO_PROOF_PL,
];

const sha256 = (data: string | Uint8Array): string =>
  createHash('sha256').update(data).digest('hex');
const compare = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
/** Windows and macOS treat these as one file. */
const samePathKey = (path: string): string => path.normalize('NFC').toLowerCase();

/** Separators and characters with a meaning on Windows; `:` is a drive or a hidden stream. */
const BAD_CHARACTER = /[\p{Cc}\\:<>"|?*]/u;
const DEVICE = /^(?:con|prn|aux|nul|com\d|lpt\d)(?:\.|$)/i;

/** Only a plain relative POSIX path that means the same file on every system. */
function isSafePath(path: string): boolean {
  return (
    path.length <= 1024 &&
    !BAD_CHARACTER.test(path) &&
    // Also covers `/x`, `x/`, `a//b`, `.` and `..`. Windows drops a final dot or space.
    path.split('/').every((s) => s !== '' && !/[. ]$/.test(s) && !DEVICE.test(s))
  );
}

/** `a/b/c` -> `a`, `a/b`. */
const foldersOf = (path: string): string[] =>
  path
    .split('/')
    .slice(0, -1)
    .map((_, i, parts) => parts.slice(0, i + 1).join('/'));

/** Never follows a link. */
const statOf = (path: string): Stats | undefined => lstatSync(path, { throwIfNoEntry: false });

const name = z.string().refine((s) => s.trim() !== '');
const manifestSchema = z
  .object({
    version: z.literal(REPORT_VERSION),
    kind: z.literal('stonekeep-report'),
    project: name,
    caseNumber: name.nullable(),
    runId: name.nullable(),
    simulation: z.boolean(),
    files: z
      .array(
        z
          .object({
            path: z.string(),
            size: z.number().int().nonnegative(),
            sha256: z.string().regex(/^[0-9a-f]{64}$/),
          })
          .strict(),
      )
      .min(1),
  })
  .strict();

/** Problems of the report as a whole, without a path. */
type ReportCode = Exclude<VerifyProblem, { path: string }>['code'];

/** The models stored as JSON name their project, case and run. Other files, e.g. HTML, do not. */
function problemsOfModel({ path, content }: ReportFile, meta: ReportMeta): ReportCode[] {
  if (!/\.json$/i.test(path)) return [];
  let json: unknown;
  try {
    json = JSON.parse(
      typeof content === 'string' ? content : Buffer.from(content).toString('utf8'),
    );
  } catch {
    return [];
  }
  const model = json as Partial<Record<string, unknown>> | null;
  const kind = model?.['kind'];
  if (
    !model ||
    (kind !== 'client' &&
      kind !== 'technical' &&
      kind !== 'change' &&
      kind !== 'release' &&
      kind !== 'stonekeep-report')
  )
    return [];
  if (model['version'] !== REPORT_VERSION) return ['unsupported_version'];
  // The client page has no run id on purpose.
  const sameRun =
    kind !== 'technical' && kind !== 'stonekeep-report' ? true : model['runId'] === meta.runId;
  // a release is not a case: its report has no number
  const number = kind === 'release' ? null : model[kind === 'change' ? 'reference' : 'caseNumber'];
  const sameReport =
    sameRun && number === meta.caseNumber && model['simulation'] === meta.simulation;
  return [
    ...(model['project'] === meta.project ? [] : ['mixed_projects' as const]),
    ...(sameReport ? [] : ['mixed_reports' as const]),
  ];
}

// ---------------------------------------------------------------------------
// Write

/**
 * Write one report to a folder that does not exist yet or is empty. Everything is prepared next to
 * it and moved at the end, so a failure leaves no half-written report under the final name.
 */
export function writeReportFolder(
  dir: string,
  files: readonly ReportFile[],
  meta: ReportMeta,
): WrittenReport {
  const target = resolve(dir);
  const fail = (message: string): never => {
    throw new StonekeepError('SAFETY', `${message}. Nothing was written`);
  };
  if (files.length === 0) fail('A report needs at least one file');
  const taken = new Set([MANIFEST_FILENAME]);
  for (const { path } of files) {
    if (!isSafePath(path)) fail('A report file has an unsafe path');
    if (taken.has(samePathKey(path))) fail('Two report files have the same path');
    taken.add(samePathKey(path));
  }
  if ([...taken].some((path) => foldersOf(path).some((f) => taken.has(f))))
    fail('A report file is also used as a folder');
  if (files.some((f) => problemsOfModel(f, meta).length > 0))
    fail('The files belong to another project, case or run, or to another version');

  const manifest: ReportManifest = {
    version: REPORT_VERSION,
    kind: 'stonekeep-report',
    project: meta.project,
    caseNumber: meta.caseNumber,
    runId: meta.runId,
    simulation: meta.simulation,
    files: files
      .map(({ path, content }): ManifestFile => ({
        path,
        size: Buffer.byteLength(content),
        sha256: sha256(content),
      }))
      .sort((a, b) => compare(a.path, b.path)),
  };
  if (!manifestSchema.safeParse(manifest).success) fail('The report has no project or case number');
  const text = `${JSON.stringify(manifest, null, 2)}\n`;

  const existing = statOf(target);
  if (existing && (!existing.isDirectory() || readdirSync(target).length > 0))
    fail('The report folder must be new or empty');
  const temp = `${target}.tmp-${randomBytes(6).toString('hex')}`;
  try {
    mkdirSync(dirname(target), { recursive: true });
    mkdirSync(temp);
    for (const { path, content } of [...files, { path: MANIFEST_FILENAME, content: text }]) {
      const file = join(temp, ...path.split('/'));
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, content, { flag: 'wx', flush: true });
    }
    // Windows cannot rename over a folder. `rmdir` refuses one that was filled in the meantime.
    if (existing) rmdirSync(target);
    moveFolder(temp, target);
  } catch (error) {
    rmSync(temp, { recursive: true, force: true });
    throw new StonekeepError(
      'IO',
      `Nie można zapisać folderu raportu ${target} (${codeOf(error)}). Sprawdź prawa do tego miejsca i wolne miejsce na dysku, i uruchom polecenie jeszcze raz`,
    );
  }
  return { manifest, manifestSha256: sha256(text) };
}

/** The message of the system is English and quotes a name of our own. */
const codeOf = (error: unknown): string =>
  (error as NodeJS.ErrnoException).code ?? errorMessage(error);

/** On Windows a virus scanner or an indexer may hold new files for a moment. */
function moveFolder(from: string, to: string): void {
  for (let attempt = 1; ; attempt += 1) {
    try {
      renameSync(from, to);
      return;
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code ?? '';
      const busy =
        process.platform === 'win32' && ['EPERM', 'EACCES', 'EBUSY'].includes(code) && !statOf(to);
      if (!busy || attempt >= 10) throw error;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20 * attempt);
    }
  }
}

// ---------------------------------------------------------------------------
// Verify

/** Check a report folder. Reads only inside it, follows no links and changes nothing. */
export function verifyReportFolder(dir: string, options: VerifyOptions = {}): ReportVerification {
  const expected = options.expectedManifestSha256
    ?.trim()
    .toLowerCase()
    .replace(/^sha-?256:\s*/, '');
  if (expected !== undefined && !/^[0-9a-f]{64}$/.test(expected))
    throw new StonekeepError('CONFIG', 'The expected SHA-256 must have 64 hexadecimal digits');

  const problems: VerifyProblem[] = [];
  let manifestSha256: string | null = null;
  try {
    const bytes = readManifestBytes(resolve(dir), problems);
    if (bytes) {
      manifestSha256 = sha256(bytes);
      if (expected !== undefined && manifestSha256 !== expected)
        problems.push({ code: 'changed_file', path: MANIFEST_FILENAME });
      const manifest = parseManifest(bytes);
      if ('code' in manifest) problems.push(manifest);
      else for (const one of compareFolder(resolve(dir), manifest)) problems.push(one);
    }
  } catch (error) {
    throw new StonekeepError('IO', `Nie można odczytać folderu raportu ${dir} (${codeOf(error)})`);
  }
  return {
    ok: problems.length === 0,
    problems,
    limitsPl: expected === undefined ? LIMITS_INSIDE_ONLY_PL : LIMITS_WITH_HASH_PL,
    manifestSha256,
  };
}

function readManifestBytes(root: string, problems: VerifyProblem[]): Uint8Array | undefined {
  const folder = statOf(root);
  const file = join(root, MANIFEST_FILENAME);
  const manifest = folder?.isDirectory() ? statOf(file) : undefined;
  if (folder && !folder.isDirectory()) problems.push({ code: 'unsafe_path', path: '.' });
  else if (!manifest) problems.push({ code: 'missing_file', path: MANIFEST_FILENAME });
  else if (!manifest.isFile()) problems.push({ code: 'unsafe_path', path: MANIFEST_FILENAME });
  else if (manifest.size > MAX_MANIFEST_BYTES) problems.push({ code: 'invalid_manifest' });
  else return readFileSync(file);
  return undefined;
}

function parseManifest(bytes: Uint8Array): ReportManifest | VerifyProblem {
  let json: unknown;
  try {
    json = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
  } catch {
    return { code: 'invalid_manifest' };
  }
  const head = json as { kind?: unknown; version?: unknown } | null;
  if (head?.kind === 'stonekeep-report' && head.version !== REPORT_VERSION)
    return { code: 'unsupported_version' };
  const parsed = manifestSchema.safeParse(json);
  return parsed.success ? parsed.data : { code: 'invalid_manifest' };
}

function compareFolder(root: string, manifest: ReportManifest): VerifyProblem[] {
  const problems: VerifyProblem[] = [];
  const found = listFolder(root);
  for (const [path, entry] of found)
    if (entry.kind === 'unsafe') problems.push({ code: 'unsafe_path', path });

  const listed = new Set<string>();
  const whole = new Set<ReportCode>();
  for (const file of manifest.files) {
    const { path } = file;
    // Nothing is opened for a path that could lead outside.
    if (!isSafePath(path) || samePathKey(path) === MANIFEST_FILENAME) {
      problems.push({ code: 'unsafe_path', path });
      continue;
    }
    if (listed.has(samePathKey(path))) {
      whole.add('invalid_manifest');
      continue;
    }
    listed.add(samePathKey(path));
    const entry = found.get(path);
    if (entry?.kind === 'unsafe') continue; // reported above
    if (entry?.kind !== 'file') {
      problems.push({ code: 'missing_file', path });
      continue;
    }
    const resized = entry.size !== file.size;
    if (resized && entry.size > MAX_REPLACED_BYTES) {
      problems.push({ code: 'changed_file', path });
      continue;
    }
    const content = readFileSync(join(root, ...path.split('/')));
    if (resized || sha256(content) !== file.sha256) problems.push({ code: 'changed_file', path });
    for (const code of problemsOfModel({ path, content }, manifest)) whole.add(code);
  }
  for (const code of whole) problems.push({ code });

  const files = new Set(manifest.files.map((f) => f.path));
  const folders = new Set(manifest.files.flatMap((f) => foldersOf(f.path)));
  for (const [path, { kind }] of found) {
    // The signature files are checked by `report verify --public-key`, not listed here.
    if (path === MANIFEST_FILENAME || SIGNATURE_FILES.includes(path) || kind === 'unsafe') continue;
    if (kind === 'file' && !files.has(path)) problems.push({ code: 'extra_file', path });
    if (kind === 'folder' && !folders.has(path))
      problems.push({ code: 'extra_file', path: `${path}/` });
  }
  return problems;
}

interface Entry {
  kind: 'file' | 'folder' | 'unsafe';
  size: number;
}

/** Every entry by its exact name on disk. Links, junctions and devices are not entered. */
function listFolder(root: string): Map<string, Entry> {
  const out = new Map<string, Entry>();
  const walk = (folder: string, prefix: string): void => {
    for (const entry of readdirSync(folder).sort(compare)) {
      const path = `${prefix}${entry}`;
      const stat = statOf(join(folder, entry));
      if (!stat) continue;
      const kind = stat.isFile() ? 'file' : stat.isDirectory() ? 'folder' : 'unsafe';
      out.set(path, { kind, size: stat.size });
      if (kind === 'folder') walk(join(folder, entry), `${path}/`);
    }
  };
  walk(root, '');
  return out;
}

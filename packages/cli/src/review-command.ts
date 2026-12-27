import { existsSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import {
  OWN_FILE_LIMITS,
  POLICY_FILENAME,
  megabytes,
  StonekeepError,
  byReviewPriority,
  dateInZone,
  draftPolicy,
  loadBaseSnapshot,
  oneQuestionPerField,
  loadConfig,
  loadSnapshot,
  printable,
  readDataMap,
  resolveMergeBase,
  reviewChanges,
  reviewMessage,
  reviewPriority,
  withNamesOf,
  type BaseSnapshot,
  type CheckResult,
  type DataMap,
  type ResolvedConfig,
  type ReviewNote,
  type ReviewResult,
  type ReviewSnapshot,
} from '@stonekeep/core';
import { speaking } from './hint.js';
import type { Io } from './index.js';
import { PARTIAL_MAP_PL } from './partial-map.js';

export interface Review {
  result: ReviewResult;
  baseLabel: string;
  baseHadMap: boolean;
  /** Project directory inside the repository. CI resolves file paths from the repository's top. */
  pathPrefix: string;
}

/** Also the two versions that were compared, for the report of a change. */
export interface ReviewWithVersions extends Review {
  base: BaseSnapshot;
  head: ReviewSnapshot;
}

/** What `check` already knows about the map. `loadSnapshot` adds the fields the map lacks. */
function mapNotes(check: CheckResult): ReviewNote[] {
  const notes: ReviewNote[] = [
    { code: 'map-stale', items: check.stale.map((f) => f.id) },
    { code: 'map-category-differs', items: check.changed.map((c) => c.id) },
    { code: 'scan-incomplete', items: check.incomplete },
    {
      code: 'map-incomplete',
      items: check.mapIncomplete === undefined ? [] : [check.mapIncomplete],
    },
  ];
  return notes.filter((n) => n.items.length > 0);
}

/**
 * Compare the committed map and policy with the version the branch started from. Reads local files
 * and local git objects only. The common ancestor is used, so that changes made on the base branch
 * in the meantime are not reported as if this branch had undone them.
 */
export function reviewAgainst(
  ref: string,
  config: ResolvedConfig,
  check: CheckResult,
  flags: {
    datamap?: string | undefined;
    config?: string | undefined;
    /** Patterns that were left out of `check` too, besides those in the settings. */
    leftOut?: readonly string[] | undefined;
    /** What to compare with when the base has no map at all. */
    /** The project has no schema at all, so there is nothing to make a map from. */
    withoutSchema?: boolean | undefined;
    insteadOfMap?: ((base: BaseSnapshot) => DataMap | undefined) | undefined;
  } = {},
): ReviewWithVersions {
  const loaded = loadBaseSnapshot({
    root: config.root,
    ref: resolveMergeBase(config.root, ref),
    tip: ref,
    datamapPath: flags.datamap,
    configPath: flags.config,
  });
  const { scanRules } = loaded;
  const base = {
    ...loaded,
    scanRules: { ...scanRules, exclude: [...scanRules.exclude, ...(flags.leftOut ?? [])] },
    ...(!loaded.baseMapFound &&
      loaded.unmatched === undefined && { map: flags.insteadOfMap?.(loaded) ?? loaded.map }),
  };
  const head = loadSnapshot(
    config.root,
    { datamapPath: config.datamapPath, configPath: flags.config },
    { base, config, withoutSchema: flags.withoutSchema },
  );
  // On the base branch itself CI compares a commit with itself. That is no error, but also no proof.
  const self = base.commit === resolveMergeBase(config.root, 'HEAD');
  const notes: ReviewNote[] = [
    ...(self ? [{ code: 'base-is-head' as const, items: [ref] }] : []),
    ...mapNotes(check),
    ...(head.notes ?? []),
  ];
  return {
    result: reviewChanges(
      base,
      { ...head, notes },
      { today: dateInZone(new Date().toISOString()) },
    ),
    baseLabel: ref,
    baseHadMap: base.baseMapFound,
    pathPrefix: base.repositoryPath ?? '',
    base: withNamesOf(head, base),
    head,
  };
}

/** Short text form; the Markdown and SARIF forms carry the details. */
export const printReview = (review: Review, io: Io): void =>
  speaking(io, (spoken) => writeReview(review, spoken));

function writeReview(review: Review, io: Io): void {
  const { notes = [] } = review.result;
  const all = byReviewPriority(oneQuestionPerField(review.result.findings));
  // Without an earlier map every field is new. Only what nobody may overlook is listed then.
  const findings = review.baseHadMap ? all : all.filter((f) => reviewPriority(f) < 2);
  if (!review.baseHadMap) {
    io.stdout(
      notes.some((n) => n.code === 'base-map-elsewhere')
        ? `\nPytania do właściciela danych: nie wiadomo, z którą mapą w ${review.baseLabel} porównać ten projekt.\n`
        : `\nPytania do właściciela danych: w ${review.baseLabel} nie było jeszcze mapy, więc nie ma z czym porównać zmian.\n`,
    );
  } else if (findings.length === 0) {
    io.stdout(
      notes.length > 0
        ? `\nPytania do właściciela danych: porównanie z ${review.baseLabel} nie wykazało innych zmian, ale przeczytaj uwagi.\n`
        : `\nPytania do właściciela danych: brak zmian względem ${review.baseLabel}.\n`,
    );
  } else {
    io.stdout(
      `\nPytania do właściciela danych (względem ${review.baseLabel}): ${findings.length}\n`,
    );
  }
  for (const n of notes) io.stdout(`  [uwaga] ${reviewMessage(n)}\n`);
  for (const f of findings) {
    const where = f.location ? `  ${printable(f.location.file)}:${f.location.line}` : '';
    io.stdout(`  ${f.blocking ? '[blokuje]' : '[pytanie]'} ${reviewMessage(f)}${where}\n`);
  }
}

/** `stonekeep policy [path] --init`: a starter policy that lists the fields and decides nothing. */
export const runPolicyCommand = (path: string, flags: PolicyFlags, io: Io): number =>
  speaking(io, (spoken) => startPolicy(path, flags, io, spoken));

interface PolicyFlags {
  config?: string | undefined;
  datamap?: string | undefined;
  init: boolean;
  dryRun: boolean;
}

function startPolicy(path: string, flags: PolicyFlags, plain: Io, io: Io): number {
  if (!flags.init) {
    throw new StonekeepError('CONFIG', 'usage: stonekeep policy [path] --init [--dry-run]');
  }
  const config = loadConfig(path, { configPath: flags.config, datamapPath: flags.datamap });
  const map = readDataMap(config.datamapPath);
  const { draft, left } = draftThatFits(map);
  const said = [
    // a draft from a partial map lacks fields, and the file says so as long as nobody removes the line
    ...(map.incomplete === true ? [PARTIAL_MAP_PL] : []),
    ...(left > 0
      ? [
          `Szkic obejmuje ${map.fields.length - left} z ${map.fields.length} pól: więcej nie zmieści się w ${megabytes(OWN_FILE_LIMITS.policy)}, które czytają pr i check --base, a część miejsca zostaje na decyzje. Pozostałych pól (${left}) nie wpisano. Taki projekt prowadź w częściach we własnych folderach: każda ma tam własne ustawienia, mapę i zasady (policy --init zapisuje je w folderze części); części wycięte z jednego folderu przez „exclude” mają wspólne zasady tego folderu.`,
        ]
      : []),
  ];
  const text = `${said.map((s) => `# ${s}\n`).join('')}${draft}`;
  for (const s of said) io.stderr(`uwaga: ${s}\n`);
  const code = left > 0 ? 4 : 0;
  if (flags.dryRun) {
    plain.stdout(text); // the file itself
    return code;
  }
  // In the project directory, like the other files people edit. `check --base` reads it there.
  const file = join(config.root, POLICY_FILENAME);
  const shown = relative(io.cwd, file) || file;
  if (existsSync(file)) {
    throw new StonekeepError('CONFIG', `${shown} already exists; it holds decisions of people`);
  }
  writeFileSync(file, text, { flag: 'wx' });
  io.stdout(
    `Zapisano ${shown}\nUzupełnij cel i właściciela pól. Nowe pola bez decyzji pokaże: stonekeep check --base <gałąź>\n`,
  );
  return code;
}

/** Of the draft, a quarter of the limit stays free for what people write into it. */
const DRAFT_SHARE = 0.75;

/**
 * The draft of the policy with as many fields as fit, so that pr and check --base can still read the file
 * once people have filled it in. `left`: the fields that were not written.
 */
function draftThatFits(map: DataMap): { draft: string; left: number } {
  const room = OWN_FILE_LIMITS.policy * DRAFT_SHARE;
  const size = (text: string): number => Buffer.byteLength(text);
  let draft = draftPolicy(map);
  if (size(draft) <= room) return { draft, left: 0 };
  // the fields take nearly the whole file, so their share is a good first guess; then fewer until it fits
  let n = Math.floor((map.fields.length * room) / size(draft));
  for (;;) {
    draft = draftPolicy({ ...map, fields: map.fields.slice(0, n) });
    if (size(draft) <= room || n === 0) return { draft, left: map.fields.length - n };
    n = Math.floor(n * 0.9);
  }
}

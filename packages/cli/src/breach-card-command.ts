import {
  closeSync,
  existsSync,
  openSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { basename, dirname, join, relative, resolve } from 'node:path';
import {
  StonekeepError,
  applyBreachEntry,
  assessBreachCard,
  breachEntryTemplatePl,
  parseBreachCard,
  parseBreachEntryFile,
  renderBreachCardPl,
  type BreachCard,
} from '@stonekeep/core';
import type { Io } from './index.js';

export interface BreachCardFlags {
  /** Card file (JSON). Created by the first entry, then only appended to. */
  card?: string | undefined;
  /** Entry file (YAML or JSON) with facts, decisions or both. */
  entry?: string | undefined;
  template: boolean;
  confirmDeadlineChange: boolean;
  dryRun: boolean;
  json: boolean;
  out?: string | undefined;
}

/** Windows editors may add a byte order mark. */
const read = (file: string): string => readFileSync(file, 'utf8').replace(/^\uFEFF/, '');

function readCard(file: string, name: string): BreachCard {
  let value: unknown;
  try {
    value = JSON.parse(read(file));
  } catch {
    // The parser's message can quote the content.
    throw new StonekeepError('CONFIG', `${name} is not a breach card (invalid JSON)`);
  }
  return parseBreachCard(value);
}

/** True for anything that looks like a card, valid or not: a report must not replace its history. */
function looksLikeCard(file: string): boolean {
  try {
    const value = JSON.parse(read(file)) as { history?: unknown } | null;
    return typeof value === 'object' && value !== null && Array.isArray(value.history);
  } catch {
    return false;
  }
}

/**
 * The name Windows would open: from the first colon on is a stream name, and trailing dots and
 * spaces are dropped. Two linear passes; a pattern with `$` after a repeated character is
 * quadratic on a long name of nothing but spaces or colons.
 */
export function nameWithoutStream(name: string): string {
  const colon = name.indexOf(':');
  let end = colon === -1 ? name.length : colon;
  while (end > 0 && (name[end - 1] === '.' || name[end - 1] === ' ')) end--;
  return name.slice(0, end);
}

/**
 * One spelling for every name of a file, existing or not: links and short names are
 * resolved as far as the path exists. Case, trailing dots and stream names
 * (`card.json::$DATA`) are ignored as Windows ignores them; elsewhere that is only stricter.
 */
function canonical(file: string): string {
  const parent = dirname(file);
  const name = nameWithoutStream(basename(file));
  let path: string;
  try {
    path = realpathSync.native(file);
  } catch {
    path = parent === file ? file : join(canonical(parent), name);
  }
  return path.normalize('NFC').toLowerCase();
}

function isSameFile(a: string, b: string): boolean {
  if (canonical(a) === canonical(b)) return true;
  try {
    const [x, y] = [statSync(a, { bigint: true }), statSync(b, { bigint: true })];
    return x.ino === y.ino && x.dev === y.dev;
  } catch {
    return false; // At least one does not exist, and the paths differ.
  }
}

const errorCode = (error: unknown): string =>
  (error as NodeJS.ErrnoException).code ?? 'unknown error';

/** Fail before the card changes when the report could not be written afterwards. */
function assertWritable(file: string, name: string): void {
  const existed = existsSync(file);
  const refuse = (reason: string): never => {
    throw new StonekeepError('IO', `cannot write --out ${name} (${reason}); nothing was changed`);
  };
  // Windows opens a folder for appending without an error.
  if (existed && statSync(file).isDirectory()) refuse('it is a folder');
  try {
    closeSync(openSync(file, 'a'));
  } catch (error) {
    refuse(errorCode(error));
  }
  if (!existed) rmSync(file, { force: true });
}

/** Written aside first: an interrupted write must not damage the existing card. */
function saveCard(file: string, name: string, card: BreachCard): void {
  const tmp = `${file}.${process.pid}.tmp`;
  try {
    writeFileSync(tmp, `${JSON.stringify(card, null, 2)}\n`, { mode: 0o600 });
    renameSync(tmp, file);
  } catch (error) {
    throw new StonekeepError(
      'IO',
      `cannot save ${name} (${errorCode(error)}); the card was not changed`,
    );
  } finally {
    rmSync(tmp, { force: true });
  }
}

/** Run `write` while holding `<card>.lock`, so two entries at once cannot lose one of them. */
function withLock<T>(file: string, name: string, write: () => T): T {
  const lock = `${file}.lock`;
  try {
    closeSync(openSync(lock, 'wx'));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
    throw new StonekeepError(
      'IO',
      `${name} is being changed by another command; if none is running, delete ${name}.lock`,
    );
  }
  try {
    return write();
  } finally {
    rmSync(lock, { force: true });
  }
}

/**
 * `stonekeep breach-card`: keep a breach decision card in a local file and print it.
 * Works offline and sends nothing. The card is changed only by appending an entry.
 */
export function runBreachCardCommand(flags: BreachCardFlags, io: Io): number {
  const shown = (file: string): string => relative(io.cwd, file) || file;
  const outFile = flags.out === undefined ? undefined : resolve(io.cwd, flags.out);

  const print = (text: string): void => {
    if (outFile === undefined) {
      io.stdout(text);
      return;
    }
    try {
      writeFileSync(outFile, text);
    } catch (error) {
      // Running the same command again is safe: a repeated entry adds nothing to the card.
      throw new StonekeepError(
        'IO',
        `cannot write ${shown(outFile)} (${errorCode(error)}); run the command again`,
      );
    }
    io.stdout(`Wrote ${shown(outFile)}\n`);
  };

  if (flags.template) {
    if (outFile !== undefined && existsSync(outFile)) {
      throw new StonekeepError('IO', `${shown(outFile)} already exists; choose another file`);
    }
    print(breachEntryTemplatePl());
    return 0;
  }

  if (flags.card === undefined) {
    throw new StonekeepError(
      'CONFIG',
      'Missing --card <file>. Start with: stonekeep breach-card --template -o wpis.yaml',
    );
  }
  const cardFile = resolve(io.cwd, flags.card);
  const entryFile = flags.entry === undefined ? undefined : resolve(io.cwd, flags.entry);
  // Checked before the card changes, so a refused report does not leave a half-done command.
  if (outFile !== undefined) {
    const inputs = [cardFile, `${cardFile}.lock`, ...(entryFile === undefined ? [] : [entryFile])];
    if (inputs.some((file) => isSameFile(outFile, file)) || looksLikeCard(outFile)) {
      throw new StonekeepError(
        'IO',
        `--out would overwrite ${shown(outFile)}; choose another file`,
      );
    }
    assertWritable(outFile, shown(outFile));
  }

  let now = new Date();
  let card: BreachCard;
  if (entryFile === undefined) {
    if (!existsSync(cardFile)) {
      throw new StonekeepError(
        'IO',
        `Card ${shown(cardFile)} not found; create it with --entry <file>`,
      );
    }
    card = readCard(cardFile, shown(cardFile));
  } else {
    if (!existsSync(entryFile)) {
      throw new StonekeepError('IO', `Entry file ${shown(entryFile)} not found`);
    }
    const entry = parseBreachEntryFile(read(entryFile));
    const update = (): BreachCard => {
      // Taken under the lock: an entry must not be dated before one saved in the meantime.
      now = new Date();
      const current = existsSync(cardFile) ? readCard(cardFile, shown(cardFile)) : null;
      const next = applyBreachEntry(current, entry, {
        at: now,
        confirmDeadlineChange: flags.confirmDeadlineChange,
      });
      if (next === current) {
        io.stderr('warning: the entry changes nothing; the card was left as it is\n');
      } else if (flags.dryRun) {
        io.stderr(`DRY RUN: ${shown(cardFile)} was not changed\n`);
      } else {
        saveCard(cardFile, shown(cardFile), next);
        const revision = next.history.at(-1)?.revision ?? 0;
        io.stderr(`Saved ${shown(cardFile)} (revision ${revision}). Nothing was sent.\n`);
      }
      return next;
    };
    card = flags.dryRun ? update() : withLock(cardFile, shown(cardFile), update);
  }

  const assessment = assessBreachCard(card, now);
  print(
    flags.json
      ? `${JSON.stringify({ card, assessment }, null, 2)}\n`
      : renderBreachCardPl(card, assessment),
  );
  return 0;
}

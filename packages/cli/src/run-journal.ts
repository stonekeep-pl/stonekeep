import { createHash, randomBytes } from 'node:crypto';
import { existsSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { hostname } from 'node:os';
import { basename, join } from 'node:path';
import { StonekeepError, errorMessage, writeFileAtomic } from '@stonekeep/core';

/**
 * A note next to the connector config while a deletion runs. It is removed at the end, so one that
 * is still there belongs to a run that was killed, and says how far that run got. It holds no key
 * and no value of the person: only a keyed mark, the code for a later run and names of systems.
 */
const FILE = /^\.stonekeep-run-[0-9a-f]{8}\.json$/;

const PHASES = ['started', 'commit', 'providers'] as const;

export interface RunNote {
  kind: 'stonekeep-run';
  version: 1;
  id: string;
  startedAt: string;
  pid: number;
  /** Digest of the computer name: a process id means nothing on another one. */
  host: string;
  mode: string;
  phase: (typeof PHASES)[number];
  /** Keyed mark, comparable only with the password of the same database. */
  person?: string;
  /** The same for nobody: where it differs, the key was another one and `person` says nothing. */
  key?: string;
  finishCode?: string;
  /** Name of the report file that was asked for. */
  report?: string;
  /** Systems whose call began, and whether it came to an end. */
  providers: Record<string, 'started' | 'finished'>;
}

/** Both are missing without a password of the database. */
export interface NoteMarks {
  person: string | undefined;
  key: string | undefined;
}

/** The file could be anything; nothing in it may reach the terminal unchecked. */
function isRunNote(value: unknown): value is RunNote {
  const n = value as Partial<Record<keyof RunNote, unknown>> | null;
  const plain = (v: unknown): boolean => typeof v === 'string' && /^[\w.:/ -]{0,300}$/.test(v);
  const optional = (v: unknown): boolean => v === undefined || plain(v);
  return (
    typeof n === 'object' &&
    n !== null &&
    n.kind === 'stonekeep-run' &&
    n.version === 1 &&
    [n.id, n.startedAt, n.host, n.mode].every(plain) &&
    [n.person, n.key, n.finishCode].every(optional) &&
    (n.report === undefined || typeof n.report === 'string') &&
    Number.isInteger(n.pid) &&
    PHASES.some((p) => p === n.phase) &&
    typeof n.providers === 'object' &&
    n.providers !== null &&
    Object.entries(n.providers).every(([k, v]) => plain(k) && (v === 'started' || v === 'finished'))
  );
}

export interface RunJournal {
  note: (change: Partial<Pick<RunNote, 'phase' | 'finishCode'>>) => void;
  provider: (name: string, state: 'started' | 'finished') => void;
  /** The run came to an end, whatever its result: the report tells the rest. */
  close: () => void;
}

const here = (): string => createHash('sha256').update(hostname()).digest('hex').slice(0, 12);

export function startJournal(
  dir: string,
  run: Pick<RunNote, 'mode'> & NoteMarks & { report: string | undefined },
): RunJournal {
  const id = randomBytes(4).toString('hex');
  const file = join(dir, `.stonekeep-run-${id}.json`);
  let state: RunNote = {
    kind: 'stonekeep-run',
    version: 1,
    id,
    startedAt: new Date().toISOString(),
    pid: process.pid,
    host: here(),
    mode: run.mode,
    phase: 'started',
    ...(run.person !== undefined ? { person: run.person } : {}),
    ...(run.key !== undefined ? { key: run.key } : {}),
    ...(run.report !== undefined ? { report: basename(run.report) } : {}),
    providers: {},
  };
  const save = (): void => {
    writeFileAtomic(file, `${JSON.stringify(state, null, 2)}\n`);
  };
  try {
    save();
  } catch (error) {
    throw new StonekeepError(
      'IO',
      `Nothing was changed. Cannot write the note about this run next to the connector config: ${errorMessage(error)}`,
    );
  }
  // Once the deletion has begun, a full disk must not stop it half way.
  const quietly = (): void => {
    try {
      save();
    } catch {
      // the last state that could be written stays
    }
  };
  return {
    note(change) {
      state = { ...state, ...change };
      quietly();
    },
    provider(name, value) {
      state = { ...state, providers: { ...state.providers, [name]: value } };
      quietly();
    },
    close() {
      rmSync(file, { force: true });
    },
  };
}

export interface LeftRun {
  file: string;
  note: RunNote;
  /** Null: it ran on another computer, so nobody here can tell. */
  alive: boolean | null;
}

function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'EPERM';
  }
}

export function readRunNote(text: string): RunNote | undefined {
  try {
    const value: unknown = JSON.parse(text);
    return isRunNote(value) ? value : undefined;
  } catch {
    return undefined;
  }
}

/** Notes of other runs. A file that cannot be read is no reason to stop, and is not removed. */
export function leftRuns(dir: string): LeftRun[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((name) => FILE.test(name))
    .sort()
    .flatMap((name) => {
      const file = join(dir, name);
      let note: RunNote | undefined;
      try {
        note = readRunNote(readFileSync(file, 'utf8'));
      } catch {
        return [];
      }
      if (!note) return [];
      return [{ file, note, alive: note.host === here() ? isAlive(note.pid) : null }];
    });
}

/** What happened to a killed run and what to do now, in Polish. */
export function explainLeftRun({ file, note, alive }: LeftRun, now: NoteMarks): string {
  const who =
    note.person === undefined || now.person === undefined
      ? 'nie wiadomo, czy dotyczyło tej samej osoby'
      : note.key !== now.key
        ? 'nie da się porównać, czy dotyczyło tej samej osoby: notatka jest ze starszej wersji programu albo baza ma od tego czasu inne hasło lub adres'
        : note.person === now.person
          ? 'dotyczyło TEJ SAMEJ osoby'
          : 'dotyczyło innej osoby';
  const head = `${note.startedAt}, ${who}`;
  if (alive === true) return `Inne usuwanie nadal trwa (${head}). Poczekaj, aż się skończy.\n`;
  const open = Object.entries(note.providers)
    .filter(([, s]) => s === 'started')
    .map(([n]) => n);
  const done = Object.entries(note.providers)
    .filter(([, s]) => s === 'finished')
    .map(([n]) => n);
  const code =
    note.finishCode === undefined
      ? 'Kodu do dokończenia nie ma: dokończ u dostawców ręcznie.'
      : `Dokończ z --finish-earlier-erasure ${note.finishCode} i identyfikatorami u dostawców (--saas-identity-env).`;
  const what = {
    started:
      'Przerwano je przed zatwierdzeniem w bazie: baza niczego nie zmieniła, dostawców nie wywołano. Możesz zacząć od nowa.',
    commit: `Przerwano je w chwili zatwierdzania: nie wiadomo, czy baza usunęła dane. Dostawców nie wywołano. Sprawdź, czy osoba jest w bazie. Jeśli jest, zacznij od nowa. Jeśli jej nie ma: ${code}`,
    providers: `Baza zmiany zatwierdziła. Dostawcy zakończeni: ${done.join(', ') || 'żaden'}; w trakcie, wynik nieznany: ${open.join(', ') || 'żaden'}. Najpierw sprawdź dane u tych dostawców. ${code}`,
  }[note.phase];
  return (
    `Poprzednie usuwanie zostało przerwane (${head})${alive === null ? ' na innym komputerze, może jeszcze trwać' : ''}. ${what}\n` +
    `  Raportu z niego nie ma. Notatka: ${basename(file)}. Usuń ją, gdy sprawa jest wyjaśniona.\n`
  );
}

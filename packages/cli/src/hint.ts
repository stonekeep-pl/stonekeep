import { relative } from 'node:path';
import { StonekeepError, VERSION, printable, printableText } from '@stonekeep/core/scan';
import type { Io } from './index.js';

/**
 * How this person can start the program again. After `npx` there is no command `stonekeep`, and the
 * version keeps it the same program, also without a network. On Windows the `.cmd` form works in
 * every shell: PowerShell blocks the other one (`npx.ps1 cannot be loaded`) until somebody changes
 * the policy of the system.
 */
export function typedCommand(
  env: Io['env'],
  platform: NodeJS.Platform = process.platform,
  version: string = VERSION,
): string {
  const suffix = platform === 'win32' ? '.cmd' : '';
  return env.npm_command === 'exec'
    ? `npx${suffix} @stonekeep/cli@${version}`
    : `stonekeep${suffix}`;
}

/** These read code with the compiler of TypeScript. After `npx` it has to be named in the same command. */
const READS_CODE = /^(?:flows|pr|zmiany|wydanie|release)$/;

/** Replace `stonekeep <command>` in a message by what can be typed. A second time changes nothing. */
export function typed(text: string, env: Io['env'], platform?: NodeJS.Platform): string {
  const plain = typedCommand(env, platform);
  const withCompiler = plain.replace(/^(npx\S*) (\S+)$/, '$1 -p $2 -p typescript@5 stonekeep');
  return text.replace(
    /(?<!typescript@5 )(^|(?<!typescript@5)[\s`("„])stonekeep (?=([a-z]+))/gm,
    (_, before: string, command: string) =>
      `${before}${READS_CODE.test(command) ? withCompiler : plain} `,
  );
}

/** The two colours of the diff in `stonekeep setup`, and only where the terminal has colours. */
const COLOURS = /(\x1b\[(?:0|31|32)m)/; // eslint-disable-line no-control-regex

/**
 * Names of fields, tables and files come from the project. An escape sequence in one could clear the
 * screen or write over a result, so nothing that a command prints is left raw.
 */
export function readable(io: Io): Io {
  const clean = (text: string): string =>
    io.color === true
      ? text
          .split(COLOURS)
          .map((part, i) => (i % 2 === 0 ? printableText(part) : part))
          .join('')
      : printableText(text);
  return {
    ...io,
    stdout: (t) => io.stdout(clean(t)),
    stderr: (t) => io.stderr(clean(t)),
    ...(io.ask ? { ask: (q) => io.ask?.(clean(q)) ?? Promise.resolve('') } : {}),
  };
}

const DISK_PL: Readonly<Record<string, string>> = {
  EACCES: 'nie masz do tego prawa',
  EPERM: 'nie masz do tego prawa albo plik jest chroniony',
  EROFS: 'ten dysk pozwala tylko czytać',
  ENOSPC: 'na dysku nie ma miejsca',
  EBUSY: 'plik jest zajęty przez inny program',
  EMFILE: 'otwartych jest zbyt wiele plików',
  EISDIR: 'to jest folder, a nie plik',
  ENOTDIR: 'część tej ścieżki jest plikiem, a nie folderem',
  ENOENT: 'nie ma takiego pliku albo folderu',
  EEXIST: 'coś o tej nazwie już tam jest',
  ENAMETOOLONG: 'ta ścieżka jest za długa',
  ELOOP: 'dowiązania prowadzą w kółko',
};
/** Calls of the system that change something. The others read. */
const WRITES =
  /^(?:mkdir|mkdtemp|rename|unlink|rm|rmdir|write|copyfile|symlink|chmod|f(?:data)?sync)$/;

/** A sentence for what the disk refused. Undefined for any other error. */
function diskSentence(error: unknown, io: Io): string | undefined {
  const { code, syscall, path } = (error ?? {}) as NodeJS.ErrnoException;
  const why = code === undefined ? undefined : DISK_PL[code];
  if (why === undefined || syscall === undefined || path === undefined) return undefined;
  // a file is first written beside its place, under a name of our own
  const temporary = /\.tmp-[0-9a-f]+$/;
  const name = path.replace(temporary, '');
  const near = relative(io.cwd, name);
  const what =
    WRITES.test(syscall) || temporary.test(path) ? 'Nie można zapisać' : 'Nie można otworzyć';
  return `${what} „${printable(near !== '' && near.length < name.length ? near : name)}”: ${why} (${code}). Polecenie nie zostało ukończone. Sprawdź uprawnienia i miejsce na dysku, i uruchom je jeszcze raz.`;
}

/** Ctrl+D at a question. It is an answer: stop here. */
export class Interrupted extends Error {}

/** `done`: what was saved before, if anything. The same exit code as any other stop on purpose. */
export function interrupted(io: Io, done = 'Niczego nie zmieniono.'): number {
  io.stderr(`\nPrzerwano. ${done}\n`);
  return 5;
}

/**
 * An error that nobody foresaw. The command has no result, so it must not end like one that has: exit
 * code 1 means that something was found.
 */
export function unexpected(error: unknown, io: Io): number {
  const disk = diskSentence(error, io);
  if (disk !== undefined) {
    io.stderr(`error: ${disk}\n`);
    return 2;
  }
  const { name, stack } = error instanceof Error ? error : new Error(String(error));
  io.stderr(
    `error: Nieoczekiwany błąd programu (${name}). Wynik nie powstał. Zgłoś to z tekstem poniżej: https://github.com/stonekeep-pl/stonekeep/issues\n${stack ?? ''}\n`,
  );
  return 2;
}

/** Run a command whose messages and errors name commands as they can be typed. */
export function speaking<T>(io: Io, run: (io: Io) => T): T {
  try {
    return run({
      ...io,
      stdout: (t) => io.stdout(typed(t, io.env)),
      stderr: (t) => io.stderr(typed(t, io.env)),
    });
  } catch (error) {
    if (!(error instanceof StonekeepError)) throw error;
    throw new StonekeepError(error.code, typed(error.message, io.env), { cause: error });
  }
}

import { printable, StonekeepError, VERSION } from '@stonekeep/core/scan';
import { versionFor } from './first-version.js';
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

/**
 * Replace `stonekeep <command>` in a message by what can be typed. A second time changes nothing, and
 * neither does a command that already names the compiler, also with a fixed version as in a CI file.
 */
export function typed(text: string, env: Io['env'], platform?: NodeJS.Platform): string {
  return text.replace(
    /(?<!typescript@\d[\d.]* )(^|(?<!typescript@\d[\d.]*)[\s`("„])stonekeep (?=([a-z]+))/gm,
    (_, before: string, command: string) => {
      // npx fetches exactly the version that is named, so it has to know this command.
      const plain = typedCommand(env, platform, versionFor(command));
      const withCompiler = plain.replace(/^(npx\S*) (\S+)$/, '$1 -p $2 -p typescript@5 stonekeep');
      return `${before}${READS_CODE.test(command) ? withCompiler : plain} `;
    },
  );
}

const FILE_CODES = new Set([
  ...['EACCES', 'EPERM', 'EROFS', 'ENOSPC', 'ENOTDIR', 'EEXIST', 'EISDIR', 'EBUSY'],
]);

/** A place on the disk that does not allow it is no fault of the program: say which, without a stack trace. */
function fileProblem(error: unknown): string | undefined {
  const { code, path } = (error ?? {}) as { code?: unknown; path?: unknown };
  if (typeof code !== 'string' || !FILE_CODES.has(code) || typeof path !== 'string')
    return undefined;
  return (
    `Nie można zapisać albo odczytać: ${printable(path)} (${code}). Sprawdź prawa do tego miejsca, wolne miejsce na dysku ` +
    'i to, czy plik nie stoi tam, gdzie ma być folder. Co zapisano wcześniej, zostało'
  );
}

/**
 * An error that nobody foresaw. The command has no result, so it must not end like one that has: exit
 * code 1 means that something was found.
 */
export function unexpected(error: unknown, io: Io): number {
  const problem = fileProblem(error);
  if (problem !== undefined) {
    io.stderr(`error: ${problem}.\n`);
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
    const problem = fileProblem(error);
    if (problem !== undefined) throw new StonekeepError('IO', problem, { cause: error });
    if (!(error instanceof StonekeepError)) throw error;
    throw new StonekeepError(error.code, typed(error.message, io.env), { cause: error });
  }
}

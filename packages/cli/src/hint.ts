import { loadConfig, printable, StonekeepError, VERSION } from '@stonekeep/core/scan';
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
  const inTheirWords = (error: unknown): never => {
    const problem = fileProblem(error);
    if (problem !== undefined) throw new StonekeepError('IO', problem, { cause: error });
    if (!(error instanceof StonekeepError)) throw error;
    throw new StonekeepError(error.code, typed(error.message, io.env), { cause: error });
  };
  try {
    const result = run({
      ...io,
      stdout: (t) => io.stdout(typed(t, io.env)),
      stderr: (t) => io.stderr(typed(t, io.env)),
    });
    return result instanceof Promise ? (result.catch(inTheirWords) as T) : result;
  } catch (error) {
    return inTheirWords(error);
  }
}

/** The same after an error, when the settings themselves may be what is wrong. */
export function settledLanguage(
  asked: string | undefined,
  root: string,
  configPath?: string,
): string {
  if (asked !== undefined) return asked;
  try {
    return loadConfig(root, { configPath }).language ?? 'pl';
  } catch {
    return 'pl';
  }
}

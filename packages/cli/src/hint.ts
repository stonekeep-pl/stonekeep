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

/**
 * An error that nobody foresaw. The command has no result, so it must not end like one that has: exit
 * code 1 means that something was found.
 */
export function unexpected(error: unknown, io: Io): number {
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

import {
  PILOT,
  loadConfig,
  printable,
  printableText,
  StonekeepError,
  VERSION,
} from '@stonekeep/core/scan';
import { existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Io } from './index.js';

/** What the installer of the pilot kit writes beside its two launchers. */
const KIT_LIST = 'zestaw-lista.json';

/**
 * The launcher of the pilot kit that this program belongs to, if it was installed by one. The kit's
 * folder is not on the PATH, so `stonekeep check` does not run there: only the whole path does.
 * `program` is the folder of this file, `<kit>/node_modules/@stonekeep/cli/dist`.
 */
export function kitLauncher(
  platform: NodeJS.Platform = process.platform,
  program: string = dirname(fileURLToPath(import.meta.url)),
): string | undefined {
  const folder = join(program, '..', '..', '..', '..');
  const launcher = join(folder, platform === 'win32' ? 'stonekeep.cmd' : 'stonekeep');
  return existsSync(join(folder, KIT_LIST)) && existsSync(launcher) ? launcher : undefined;
}

/**
 * A path as a command that runs as it stands. With a space it needs quotes, and PowerShell, the
 * terminal of Windows, runs a quoted path only after `&` (in cmd.exe the same without `& `).
 */
export function asCommand(path: string, platform: NodeJS.Platform = process.platform): string {
  // cmd.exe splits a command at `,`, `;` and `=` too
  const plain = platform === 'win32' ? /^[\w.:\\/-]+$/ : /^[\w@%+=:,./-]+$/;
  if (plain.test(path)) return path;
  return platform === 'win32' ? `& "${path}"` : `'${path.replaceAll("'", "'\\''")}'`;
}

let found: { launcher: string | undefined } | undefined;
const ownLauncher = (platform: NodeJS.Platform): string | undefined =>
  platform === process.platform ? (found ??= { launcher: kitLauncher() }).launcher : undefined;

/**
 * True when this program was made for a pilot kit or installed by one. Such a program is not what npm
 * gives under its version number, so nothing may send its user to npm for "the same" program.
 */
export const fromKit = (platform: NodeJS.Platform = process.platform): boolean =>
  PILOT || ownLauncher(platform) !== undefined;

/**
 * How this person can start the program again. After `npx` there is no command `stonekeep`, and the
 * version keeps it the same program, also without a network. On Windows the `.cmd` form works in
 * every shell: PowerShell blocks the other one (`npx.ps1 cannot be loaded`) until somebody changes
 * the policy of the system. A program of the pilot kit is named by the path of its launcher.
 */
export function typedCommand(
  env: Io['env'],
  platform: NodeJS.Platform = process.platform,
  version: string = VERSION,
  launcher: string | undefined = ownLauncher(platform),
): string {
  if (launcher !== undefined) return asCommand(launcher, platform);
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
export function typed(
  text: string,
  env: Io['env'],
  platform?: NodeJS.Platform,
  launcher: string | undefined = ownLauncher(platform ?? process.platform),
): string {
  if (launcher === undefined) return typedOnce(text, env, platform);
  // a path of Windows has `\`, and a result for a program (--format json, sarif) has to stay one
  const own = asCommand(launcher, platform);
  const shown = isJson(text) ? JSON.stringify(own).slice(1, -1) : own;
  // a folder may be called "moje stonekeep narzedzia": what is already the launcher is left alone
  return text
    .split(shown)
    .map((part) => typedOnce(part, env, platform, shown))
    .join(shown);
}

function isJson(text: string): boolean {
  if (!/^\s*[{[]/.test(text)) return false;
  try {
    JSON.parse(text);
    return true;
  } catch {
    return false;
  }
}

/** `launcher`: the launcher of the kit as it has to stand in this text. */
function typedOnce(
  text: string,
  env: Io['env'],
  platform: NodeJS.Platform | undefined,
  launcher?: string,
): string {
  return text.replace(
    /(?<!typescript@\d[\d.]* )(^|(?<!typescript@\d[\d.]*)[\s`("„])stonekeep (?=([a-z]+))/gm,
    (_, before: string, command: string) => {
      // npx fetches exactly the version that is named, so it has to know this command.
      const plain = launcher ?? typedCommand(env, platform, versionFor(command), undefined);
      const withCompiler = plain.replace(/^(npx\S*) (\S+)$/, '$1 -p $2 -p typescript@5 stonekeep');
      return `${before}${READS_CODE.test(command) ? withCompiler : plain} `;
    },
  );
}

/** The two colours of the diff in `stonekeep setup`, and only where the terminal has colours. */
const COLOURS = /(\x1b\[(?:0|31|32)m)/; // eslint-disable-line no-control-regex

const DIFF_LINE = /^(?:\x1b\[\d+m)?[+-] /m; // eslint-disable-line no-control-regex

/**
 * Names of fields, tables and files come from the project. An escape sequence in one could clear the
 * screen or write over a result, so nothing that a command prints is left raw.
 *
 * In a pilot kit every command that is printed also gets the path of the launcher here, whichever
 * part of the program printed it: `stonekeep` alone starts nothing there.
 */
export function readable(io: Io, launcher: string | undefined = ownLauncher(process.platform)): Io {
  const safe = (text: string): string =>
    io.color === true
      ? text
          .split(COLOURS)
          .map((part, i) => (i % 2 === 0 ? printableText(part) : part))
          .join('')
      : printableText(text);
  const clean =
    launcher === undefined
      ? safe
      : (text: string): string => {
          const name = (part: string): string => typed(part, io.env, process.platform, launcher);
          const shown = safe(text);
          // a line of a diff shows what a file will hold, and the file is not changed here
          return DIFF_LINE.test(shown)
            ? shown
                .split('\n')
                .map((line) => (DIFF_LINE.test(line) ? line : name(line)))
                .join('\n')
            : name(shown);
        };
  return {
    ...io,
    stdout: (t) => io.stdout(clean(t)),
    stderr: (t) => io.stderr(clean(t)),
    ...(io.ask ? { ask: (q) => io.ask?.(clean(q)) ?? Promise.resolve('') } : {}),
  };
}

/** Ctrl+D at a question. It is an answer: stop here. */
export class Interrupted extends Error {}

/** `done`: what was saved before, if anything. The same exit code as any other stop on purpose. */
export function interrupted(io: Io, done = 'Niczego nie zmieniono.'): number {
  io.stderr(`\nPrzerwano. ${done}\n`);
  return 5;
}

const FILE_CODES = new Set([
  ...['EACCES', 'EPERM', 'EROFS', 'ENOSPC', 'ENOTDIR', 'EEXIST', 'EISDIR', 'EBUSY'],
  ...['EMFILE', 'ENAMETOOLONG', 'ELOOP'],
]);

/** A place on the disk that does not allow it is no fault of the program: say which, without a stack trace. */
function fileProblem(error: unknown): string | undefined {
  const { code, path, syscall } = (error ?? {}) as NodeJS.ErrnoException;
  if (code === undefined || !FILE_CODES.has(code) || syscall === undefined) return undefined;
  // a file is first written beside its place, under a name of our own. A full disk names no file.
  const name = path?.replace(/\.tmp-[0-9a-f]+$/, '') ?? 'plik wyniku';
  return (
    `Nie można zapisać albo odczytać: ${printable(name)} (${code}). Sprawdź prawa do tego miejsca, wolne miejsce na dysku ` +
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
    // the file that was named is what is wrong: the project beside it may still say its language
    if (configPath === undefined) return 'pl';
    try {
      return loadConfig(root).language ?? 'pl';
    } catch {
      return 'pl';
    }
  }
}

/**
 * Commands of the published 0.9.0 (tag v0.9.0). Every other one comes with the next version: `npx`
 * fetches exactly the version that a command names, and 0.9.0 answers `pr` with "Unknown option".
 */
const IN_0_9_0: ReadonlySet<string> = new Set([
  ...['scan', 'check', 'init', 'porady', 'advise', 'dokumenty', 'documents', 'ropa', 'breach'],
  ...['setup', 'skill', 'discover', 'export', 'delete', 'mask', 'evidence'],
]);
/** The first version with the commands that 0.9.0 does not have. */
export const NEXT_RELEASE = '0.10.0';

const isNewer = (a: string, b: string): boolean => {
  const [x = [], y = []] = [a, b].map((v) => v.split(/[.-]/).slice(0, 3).map(Number));
  for (let i = 0; i < 3; i++) if ((x[i] ?? 0) !== (y[i] ?? 0)) return (x[i] ?? 0) > (y[i] ?? 0);
  return false;
};

/** The version a command has to name: this one, unless it is older than the first one with the command. */
export function versionFor(command: string, version: string = VERSION): string {
  return IN_0_9_0.has(command) || !isNewer(NEXT_RELEASE, version) ? version : NEXT_RELEASE;
}

/** True when a command names a version that is newer than this program, which may not be published yet. */
export const aheadOf = (command: string, version: string = VERSION): boolean =>
  versionFor(command, version) !== version;

/** The word before a problem and before a warning, as every command writes it on stderr. */
const PREFIX_PL: readonly (readonly [string, string])[] = [
  ['error: ', 'błąd: '],
  ['warning: ', 'uwaga: '],
];

/**
 * In a Polish project a problem starts with "błąd:" and a warning with "uwaga:": a Polish sentence after
 * "error:" looks broken. Only the first word of what is written on stderr changes; stdout, JSON, SARIF and
 * exit codes are not touched, and a project in English (`language` of the settings, or `--lang en`) keeps
 * the words it had. The language is looked up at the first problem, so a run without one reads nothing more.
 */
export function inProjectWords(io: Io, argv: readonly string[]): Io {
  let polish: boolean | undefined;
  const speaksPolish = (): boolean => {
    if (polish !== undefined) return polish;
    const at = argv.findIndex((a) => a === '--lang' || a.startsWith('--lang='));
    const word = argv[at] ?? '';
    const asked = at === -1 ? undefined : word.includes('=') ? word.split('=')[1] : argv[at + 1];
    // a command may name the folder of the project
    const named = argv
      .slice(1)
      .filter((a) => !a.startsWith('-'))
      .map((a) => resolve(io.cwd, a))
      .find((folder) => existsSync(join(folder, 'stonekeep.config.json')));
    polish =
      (asked === 'pl' || asked === 'en' ? asked : settledLanguage(undefined, named ?? io.cwd)) !==
      'en';
    return polish;
  };
  return {
    ...io,
    stderr: (text) => {
      const pair = PREFIX_PL.find(([english]) => text.startsWith(english));
      io.stderr(
        pair !== undefined && speaksPolish() ? `${pair[1]}${text.slice(pair[0].length)}` : text,
      );
    },
  };
}

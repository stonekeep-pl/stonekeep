/**
 * A program of the pilot kit is not on the PATH: a command that it prints has to name its launcher by
 * the whole path, and that has to run as it stands in the terminals people have.
 */
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import { asCommand, kitLauncher, readable, typed, typedCommand } from '../src/hint.js';

const work = mkdtempSync(join(tmpdir(), 'stonekeep-launcher-'));
afterAll(() => rmSync(work, { recursive: true, force: true, maxRetries: 5 }));
const windows = process.platform === 'win32';

/** A folder as the installer of the kit leaves it, with a program that only repeats its arguments. */
function installed(name: string): { folder: string; program: string } {
  const folder = join(work, name);
  const program = join(folder, 'node_modules/@stonekeep/cli/dist');
  mkdirSync(program, { recursive: true });
  mkdirSync(join(folder, 'node_modules/@stonekeep/cli/bin'));
  writeFileSync(
    join(folder, 'node_modules/@stonekeep/cli/bin/stonekeep.js'),
    "process.stdout.write(`ran: ${process.argv.slice(2).join(' ')}`);\n",
  );
  writeFileSync(join(folder, 'zestaw-lista.json'), '{}');
  writeFileSync(
    join(folder, 'stonekeep'),
    '#!/bin/sh\nexec node "$(dirname "$0")/node_modules/@stonekeep/cli/bin/stonekeep.js" "$@"\n',
  );
  chmodSync(join(folder, 'stonekeep'), 0o755);
  writeFileSync(
    join(folder, 'stonekeep.cmd'),
    '@echo off\r\nnode "%~dp0node_modules\\@stonekeep\\cli\\bin\\stonekeep.js" %*\r\n',
  );
  return { folder, program };
}

describe('the launcher of the kit', () => {
  it('is found from the place of the program, for each system', () => {
    const { folder, program } = installed('narzedzia');
    expect(kitLauncher('linux', program)).toBe(join(folder, 'stonekeep'));
    expect(kitLauncher('win32', program)).toBe(join(folder, 'stonekeep.cmd'));
  });

  it('is not there after npm, npx or in the repository', () => {
    const { folder, program } = installed('z-npm');
    rmSync(join(folder, 'zestaw-lista.json'));
    expect(kitLauncher('linux', program)).toBeUndefined();
    expect(kitLauncher('win32', program)).toBeUndefined();
    expect(kitLauncher()).toBeUndefined();
    expect(kitLauncher(process.platform, dirname(fileURLToPath(import.meta.url)))).toBeUndefined();
  });
});

describe('a printed command of the kit names the launcher', () => {
  it.each([
    ['linux', '/home/ola/stonekeep/stonekeep', '/home/ola/stonekeep/stonekeep'],
    ['linux', '/home/ola/moje narzedzia/stonekeep', "'/home/ola/moje narzedzia/stonekeep'"],
    ['linux', "/home/o'la/x y/stonekeep", "'/home/o'\\''la/x y/stonekeep'"],
    ['win32', 'C:\\narzedzia\\stonekeep\\stonekeep.cmd', 'C:\\narzedzia\\stonekeep\\stonekeep.cmd'],
    [
      'win32',
      'C:\\Program Files\\stonekeep\\stonekeep.cmd',
      '& "C:\\Program Files\\stonekeep\\stonekeep.cmd"',
    ],
    ['win32', 'C:\\a,b\\stonekeep.cmd', '& "C:\\a,b\\stonekeep.cmd"'],
  ] as const)('%s %s', (platform, launcher, expected) => {
    expect(asCommand(launcher, platform)).toBe(expected);
    // also for somebody whose shell came from `npm exec`: the kit is not on npm
    for (const env of [{}, { npm_command: 'exec' }]) {
      expect(typedCommand(env, platform, '1.2.3', launcher)).toBe(expected);
      expect(typed('Uruchom `stonekeep check`.', env, platform, launcher)).toBe(
        `Uruchom \`${expected} check\`.`,
      );
      // `pr` reads code: after npx it names the compiler, the kit has it inside
      expect(typed('stonekeep pr --base main', env, platform, launcher)).toBe(
        `${expected} pr --base main`,
      );
    }
  });

  it.each([
    ['win32', 'C:\\narzedzia\\stonekeep\\stonekeep.cmd'],
    ['win32', 'C:\\Program Files\\stonekeep\\stonekeep.cmd'],
    ['linux', "/home/o'la/x y/stonekeep"],
  ] as const)('a result for a program stays JSON: %s %s', (platform, launcher) => {
    const result = { hint: 'pokaż ponownie: `stonekeep flows --pokaz abc`', n: 1 };
    for (const text of [JSON.stringify(result), `${JSON.stringify([result], null, 2)}\n`]) {
      const once = typed(text, {}, platform, launcher);
      const read = JSON.parse(once) as typeof result | [typeof result];
      expect((Array.isArray(read) ? read[0] : read).hint).toBe(
        `pokaż ponownie: \`${asCommand(launcher, platform)} flows --pokaz abc\``,
      );
      expect(typed(once, {}, platform, launcher)).toBe(once);
    }
  });

  it('npx and an ordinary installation stay as they were', () => {
    expect(typedCommand({ npm_command: 'exec' }, 'linux', '1.2.3', undefined)).toBe(
      'npx @stonekeep/cli@1.2.3',
    );
    expect(typedCommand({ npm_command: 'exec' }, 'win32', '1.2.3', undefined)).toBe(
      'npx.cmd @stonekeep/cli@1.2.3',
    );
    expect(typedCommand({}, 'linux', '1.2.3', undefined)).toBe('stonekeep');
    expect(typedCommand({}, 'win32', '1.2.3', undefined)).toBe('stonekeep.cmd');
    expect(typed('stonekeep check', {}, 'linux', undefined)).toBe('stonekeep check');
  });

  it.each([
    ['linux', '/home/ola/moje stonekeep narzedzia/stonekeep'],
    ['linux', '/home/ola/stonekeep/stonekeep'],
    ['win32', 'C:\\moje stonekeep narzedzia\\stonekeep.cmd'],
    ['win32', 'C:\\stonekeep\\stonekeep.cmd'],
  ] as const)('a second time changes nothing: %s %s', (platform, launcher) => {
    const once = typed('Najpierw stonekeep scan, potem `stonekeep check`.', {}, platform, launcher);
    expect(once).toContain(`${asCommand(launcher, platform)} scan`);
    expect(typed(once, {}, platform, launcher)).toBe(once);
  });
});

describe('whatever part of the program prints a command', () => {
  const said = (launcher?: string): string => {
    let out = '';
    const io = readable(
      { stdout: (t) => (out += t), stderr: (t) => (out += t), cwd: work, env: {} },
      launcher,
    );
    io.stdout('Najpierw uruchom `stonekeep scan`.\n');
    io.stderr('z niej korzysta „stonekeep odlacz”\n');
    return out;
  };

  it('in a kit it gets the path of the launcher', () => {
    const { program } = installed('wszedzie');
    const launcher = kitLauncher(process.platform, program);
    const own = asCommand(launcher ?? '', process.platform);
    expect(said(launcher)).toBe(
      `Najpierw uruchom \`${own} scan\`.\nz niej korzysta „${own} odlacz”\n`,
    );
  });

  it('but a line of a diff stays what the file will hold', () => {
    const { program } = installed('diff');
    const launcher = kitLauncher(process.platform, program);
    let out = '';
    const io = readable(
      { stdout: (t) => (out += t), stderr: () => {}, cwd: work, env: {} },
      launcher,
    );
    const diff = '+ # proposed by `stonekeep setup`\n- # written by stonekeep init\n';
    io.stdout(`Proposed changes:\n\n${diff}\nThen run \`stonekeep discover\`.\n`);
    expect(out).toContain(diff);
    expect(out).toContain(`Then run \`${asCommand(launcher ?? '', process.platform)} discover\`.`);
  });

  it('elsewhere the text is left to the command, as before', () => {
    expect(said(undefined)).toBe(
      'Najpierw uruchom `stonekeep scan`.\nz niej korzysta „stonekeep odlacz”\n',
    );
    expect(said()).toBe(said(undefined));
  });
});

describe('the printed command runs as it stands', () => {
  const shells: [string, (command: string) => { status: number | null; stdout: string }][] = windows
    ? [
        [
          'PowerShell',
          (c) =>
            spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', c], {
              encoding: 'utf8',
              cwd: work,
            }),
        ],
        [
          // cmd.exe has no `&` before a quoted path: the instruction of the kit says so
          'cmd.exe',
          (c) => spawnSync(c.replace(/^& /, ''), { encoding: 'utf8', cwd: work, shell: 'cmd.exe' }),
        ],
      ]
    : [['sh', (c) => spawnSync('sh', ['-c', c], { encoding: 'utf8', cwd: work })]];

  for (const [shell, run] of shells)
    it.each([['bez-spacji'], ['ze spacja w nazwie']])(`${shell}: %s`, (name) => {
      const { program } = installed(`${shell}-${name}`);
      const launcher = kitLauncher(process.platform, program);
      expect(launcher).toBeDefined();
      const printed = typed('stonekeep check --strict', {}, process.platform, launcher);
      const r = run(printed);
      expect(r.stdout, printed).toBe('ran: check --strict');
      expect(r.status).toBe(0);
    });
});

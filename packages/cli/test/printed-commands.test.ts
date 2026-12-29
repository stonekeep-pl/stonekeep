// Every command that the documents print is one that the program takes, with the names of today.
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { main } from '../src/index.js';
import { OLD_NAMES, withNewNames } from '../src/option-names.js';

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const FILES = [
  'README.md',
  'packages/cli/README.md',
  ...readdirSync(join(ROOT, 'packages/docs'))
    .filter((f) => f.endsWith('.md'))
    .map((f) => `packages/docs/${f}`),
  'examples/sklep-wisla/README.md',
  'examples/sklep-wisla/przejrzystosc/README.md',
  'examples/sklep-rumianek/README.md',
];

/** `--role "właściciel sklepu" # why` as the shell would split it, without the comment. */
const split = (line: string): string[] =>
  (line.match(/#.*$|(?:"[^"]*"|'[^']*'|[^\s"'])+/g) ?? [])
    .filter((w) => !w.startsWith('#'))
    .map((w) => w.replace(/"([^"]*)"|'([^']*)'/g, (_, a?: string, b?: string) => a ?? b ?? ''));

/** The commands in the shell blocks of one document. */
function commandsOf(file: string): string[][] {
  const text = readFileSync(join(ROOT, file), 'utf8').replace(/\r\n/g, '\n');
  return [...text.matchAll(/^```(?:bash|sh|console)\n([\s\S]*?)^```/gm)].flatMap(([, block = '']) =>
    block
      .replace(/\\\n/g, ' ')
      .split(/\n|&&|;/)
      .flatMap((line) => {
        const words = split(line.replace(/^\s*\$ /, ''));
        // what comes after a pipe or goes to a file is no argument
        const stop = words.findIndex((w) => /^(?:\||\d?>{1,2}|<)/.test(w) && !/^<.+>$/.test(w));
        const own = stop < 0 ? words : words.slice(0, stop);
        const at = own.findIndex((w) => w === 'stonekeep' || /^@stonekeep\/cli(?:@.+)?$/.test(w));
        const rest = own.slice(at + 1);
        return at >= 0 &&
          own.slice(0, at).every((w) => /^(?:npx(?:\.cmd)?|--yes|-y|[A-Z_]+=.*)$/.test(w)) &&
          rest.length > 0
          ? [rest]
          : [];
      }),
  );
}

let dir: string;
beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), 'stonekeep-wydrukowane-'));
});
afterAll(() => rmSync(dir, { recursive: true, force: true, maxRetries: 3 }));

const printed = FILES.flatMap((file) => commandsOf(file).map((args) => ({ file, args })));

describe('the commands in the documents', () => {
  it('are found', () => expect(printed.length).toBeGreaterThan(60));

  it('are known, with every option that they print', async () => {
    const refused: string[] = [];
    // an empty folder: each one starts, reads its options, and finds nothing to work on
    for (const { file, args } of printed) {
      let said = '';
      const say = (t: string) => (said += t);
      await main(args, { stdout: say, stderr: say, env: {}, cwd: dir }).catch(
        (e: unknown) => (said += String(e)),
      );
      if (
        /unknown (?:option|command)|unexpected argument|nieznan[ey] (?:polecenie|opcj)/i.test(said)
      )
        refused.push(`${file}: stonekeep ${args.join(' ')}\n  ${said.split('\n')[0]}`);
    }
    expect(refused).toEqual([]);
  });

  it('use the names of today', () => {
    const old = printed.filter(({ args: [command = '', ...rest] }) => {
      const own =
        command === 'transparency' ? 'przejrzystosc' : command === 'release' ? 'wydanie' : command;
      return (
        own in OLD_NAMES && withNewNames(own as keyof typeof OLD_NAMES, rest).join() !== rest.join()
      );
    });
    expect(old.map(({ file, args }) => `${file}: ${args.join(' ')}`)).toEqual([]);
  });
});

it('an old name works like the new one, with a value beside it or after =', () => {
  expect(
    withNewNames('przejrzystosc', [
      'import',
      'a.md',
      '--wersja=2026-03',
      '--kto',
      'IOD',
      '--zmien',
    ]),
  ).toEqual(['import', 'a.md', '--release=2026-03', '--role', 'IOD', '--zmien']);
  expect(withNewNames('wydanie', ['--version', '1.5.0', '--', '--version'])).toEqual([
    '--release',
    '1.5.0',
    '--',
    '--version',
  ]);
});

it('the help shows no old name', async () => {
  for (const [command, names] of Object.entries(OLD_NAMES)) {
    let said = '';
    const say = (t: string) => (said += t);
    expect(await main([command, '--help'], { stdout: say, stderr: say, env: {}, cwd: dir })).toBe(
      0,
    );
    for (const [old, now] of Object.entries(names)) {
      expect(said, command).toContain(`--${now}`);
      expect(said, command).not.toMatch(new RegExp(`--${old}(?![\\w-])`));
    }
  }
});

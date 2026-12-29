/**
 * The help: short and Polish in general, and for one command the options of that command. Every
 * option that the parser takes has to be found in it, and it names none that the parser refuses.
 */
import { describe, expect, it } from 'vitest';
import { commandsWithHelp, generalHelp, helpFor } from '../src/help.js';
import { OPTIONS, type Io } from '../src/index.js';
import { main } from './agreed.js';

/** Written here by hand, from the list of commands of the help before this one, so that the text cannot agree with itself. */
const COMMANDS = [
  ...['init', 'scan', 'check', 'pr', 'wydanie', 'panel', 'policy', 'porady', 'dokumenty', 'ropa'],
  ...['discover', 'export', 'delete', 'request-status', 'zamowienia', 'shop', 'report'],
  ...['przejrzystosc', 'retention', 'flows', 'mask', 'breach', 'breach-card', 'ankieta'],
  ...['evidence', 'setup', 'skill', 'migracja', 'odlacz', 'dpia', 'audyt'],
];
/** These parse their own arguments and have had a Polish text of their own. */
const OWN = ['pr', 'wydanie', 'panel', 'przejrzystosc', 'dpia', 'audyt'];
/** Options the help before this one named, by the command whose text has to keep them. */
const BEFORE: Record<string, string[]> = {
  scan: ['config', 'datamap', 'out', 'dry-run', 'json', 'lang', 'allow-incomplete'],
  check: ['config', 'datamap', 'format', 'strict', 'lang', 'allow-incomplete', 'base'],
  policy: ['init', 'dry-run'],
  init: ['lang', 'ci', 'from', 'force', 'dry-run'],
  migracja: ['apply', 'undo', 'rename', 'labels', 'zakazy-pelne'],
  odlacz: ['dry-run', 'apply'],
  porady: ['lang', 'format', 'out', 'strict'],
  dokumenty: ['out', 'date', 'force', 'dry-run'],
  ropa: ['init', 'ropa', 'lang', 'format', 'date', 'out', 'strict'],
  breach: ['tables', 'aware', 'discovered', 'lang', 'ropa', 'out', 'json'],
  'breach-card': ['template', 'card', 'entry', 'confirm-deadline-change', 'dry-run', 'json', 'out'],
  setup: ['preview', 'send', 'alias', 'offline', 'model', 'connector'],
  'request-status': [
    ...['decisions', 'assign-to', 'received', 'due', 'reason', 'told-on', 'step', 'confirm'],
    ...['role', 'evidence'],
  ],
  discover: ['connector', 'json'],
  export: [
    ...['connector', 'subject', 'subject-env', 'saas-identity', 'saas-identity-env'],
    ...['with-providers', 'out', 'dry-run', 'json'],
  ],
  delete: [
    ...['connector', 'subject', 'subject-env', 'mode', 'saas-identity', 'saas-identity-env'],
    ...['finish-earlier-erasure', 'out', 'apply', 'plan', 'accept-account', 'place'],
    ...['retention-facts', 'override-retention', 'require-closable', 'json'],
  ],
  mask: ['connector', 'apply', 'truncate', 'json'],
  flows: [
    ...['base', 'fail-on-new', 'init', 'pokaz', 'popraw', 'zastosuj', 'akceptuj', 'wlasciciel'],
    ...['uzasadnienie', 'do'],
  ],
  report: [
    'client',
    'base',
    'out',
    'project',
    'case',
    'release',
    'key',
    'public-key',
    'fingerprint',
  ],
  retention: ['rules', 'facts', 'request'],
};

const named = (text: string): Set<string> =>
  new Set([...text.matchAll(/(?<![\w-])--([a-z][\w-]*)/g)].map((m) => m[1] ?? ''));

async function run(...argv: string[]): Promise<{ code: number; out: string; err: string }> {
  let out = '';
  let err = '';
  const io: Io = { stdout: (t) => (out += t), stderr: (t) => (err += t), cwd: '.', env: {} };
  return { code: await main(argv, io), out, err };
}

describe('the general help', () => {
  const text = generalHelp();

  it('is short: at most 60 lines, none longer than a terminal of 110 columns', () => {
    const lines = text.trimEnd().split('\n');
    expect(lines.length).toBeLessThanOrEqual(60);
    expect(lines.filter((l) => l.length > 110)).toEqual([]);
  });

  it('names every command once, in one line', () => {
    for (const command of COMMANDS)
      expect(text.match(new RegExp(`^  ${command}(?![\\w-])`, 'gm')) ?? [], command).toHaveLength(
        1,
      );
  });

  it('is Polish, and says how to see the options of one command', () => {
    expect(text).toContain('Opcje jednego polecenia: stonekeep <polecenie> --help');
    expect(text).not.toMatch(/\b(Usage|Options|Show help|default|Exit codes)\b/);
    expect(text).not.toMatch(/[—–]/);
  });

  it('is what --help, help and a bare call print; only the bare call is a mistake', async () => {
    const typedText = (await run('--help')).out;
    expect(typedText.replaceAll('stonekeep.cmd', 'stonekeep')).toBe(text);
    expect((await run('help')).out).toBe(typedText);
    expect(await run()).toMatchObject({ code: 2, out: typedText });
    expect((await run('--help')).code).toBe(0);
  });
});

describe('the help of one command', () => {
  it.each(COMMANDS.filter((c) => !OWN.includes(c)))('%s has a text of its own', async (command) => {
    expect(commandsWithHelp()).toContain(command);
    const r = await run(command, '--help');
    expect(r.code).toBe(0);
    expect(r.out).toMatch(new RegExp(`^stonekeep(\\.cmd)? ${command}[ :]`));
    expect(r.out).not.toContain('Mapa danych\n');
    expect(r.out).toMatch(/Wszystkie polecenia: stonekeep(\.cmd)? --help\n$/);
    expect(r.out).not.toMatch(/[—–]/);
    expect((await run('help', command)).out).toBe(r.out);
  });

  it.each(Object.entries(BEFORE))('%s keeps the options it had', (command, options) => {
    const has = named(helpFor(command));
    expect(options.filter((o) => !has.has(o))).toEqual([]);
  });

  it('delete, setup and report create do not print the same wall', async () => {
    const texts = await Promise.all(
      [['delete'], ['setup'], ['report', 'create']].map(
        async (a) => (await run(...a, '--help')).out,
      ),
    );
    expect(new Set(texts).size).toBe(3);
    expect(texts[0]).toContain('--apply');
    expect(texts[1]).toContain('--offline');
    expect(texts[1]).not.toContain('--apply');
    expect(texts[2]).toContain('--deletion');
    for (const t of texts) expect(t.split('\n').length).toBeLessThan(45);
  });

  it('an alias shows the text of its command', () => {
    expect(helpFor('detach')).toBe(helpFor('odlacz'));
    expect(helpFor('sklep')).toBe(helpFor('shop'));
    expect(helpFor('questionnaire')).toBe(helpFor('ankieta'));
  });

  it('the four commands with their own parser still answer in Polish', async () => {
    for (const command of OWN) {
      const r = await run(command, '--help');
      expect(r.code, command).toBe(0);
      expect(r.out, command).toMatch(/Użycie|Opcje:/);
    }
  });
});

describe('the options of the help and of the parser are the same set', () => {
  const all = [generalHelp(), ...commandsWithHelp().map((c) => helpFor(c))].join('\n');

  it('every option that the parser takes is in some text', () => {
    const has = named(all);
    expect(Object.keys(OPTIONS).filter((o) => !has.has(o))).toEqual([]);
  });

  it('no text names an option that the parser refuses', () => {
    expect([...named(all)].filter((o) => !(o in OPTIONS))).toEqual([]);
  });

  it('the short forms are those of the parser', () => {
    const short = Object.entries(OPTIONS).flatMap(([name, o]) =>
      'short' in o ? [`-${o.short}, --${name}`] : [],
    );
    for (const pair of short) expect(all).toContain(pair);
    const shown = new Set([...all.matchAll(/^ +(-[a-z], --[\w-]+)/gm)].map((m) => m[1]));
    expect([...shown].filter((s) => !short.includes(s ?? ''))).toEqual([]);
  });
});

describe('after a mistake', () => {
  it('one line points to the help instead of the whole text', async () => {
    for (const argv of [['check', '--nope'], ['frobnicate']]) {
      const r = await run(...argv);
      expect(r.code).toBe(2);
      expect(r.err.split('\n').length).toBeLessThanOrEqual(4);
      expect(r.err).toMatch(/Lista poleceń: stonekeep(\.cmd)? --help/);
    }
  });
});

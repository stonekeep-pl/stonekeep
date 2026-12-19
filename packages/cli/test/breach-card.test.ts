import {
  existsSync,
  linkSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { BreachCard } from '@stonekeep/core';
import { nameWithoutStream } from '../src/breach-card-command.js';
import { EXIT_ERROR, EXIT_OK, main } from '../src/index.js';

// Real file operations, except where a test makes one rename fail.
vi.mock('node:fs', async (original) => {
  const fs = await original<typeof import('node:fs')>();
  return { ...fs, renameSync: vi.fn(fs.renameSync) };
});

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'stonekeep-card-'));
});
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

async function run(...argv: string[]) {
  let stdout = '';
  let stderr = '';
  const code = await main(['breach-card', ...argv], {
    stdout: (t) => (stdout += t),
    stderr: (t) => (stderr += t),
    cwd: dir,
    env: {},
  });
  return { code, stdout, stderr };
}
const write = (name: string, content: string): void => {
  writeFileSync(join(dir, name), content);
};
const text = (name: string): string => readFileSync(join(dir, name), 'utf8');
const card = (): BreachCard => JSON.parse(text('karta.json')) as BreachCard;

const FIRST = `id: INC-1
role: kierownik IT
reason: pierwsze ustalenia
facts:
  role: controller
  detectedAt: 2026-06-01T10:00
  controllerAwareAt: 2026-06-01T12:00
  confidentiality: yes
`;
const add = (...extra: string[]) => run('--card', 'karta.json', '--entry', 'wpis.yaml', ...extra);

async function created(): Promise<void> {
  write('wpis.yaml', FIRST);
  expect((await add()).code).toBe(EXIT_OK);
}

describe('stonekeep breach-card', () => {
  it('creates a card, appends facts and a decision, and prints it', async () => {
    await created();
    expect(card().facts.controllerAwareAt).toBe('2026-06-01T10:00:00.000Z');
    const before = card().history;

    write(
      'wpis.yaml',
      `role: kierownik IT
reason: policzono osoby
facts:
  people: { min: 10, max: 20, certain: false }
decisions:
  - subject: authority
    outcome: notify_preliminary
    role: zarząd
    decidedAt: 2026-06-01T15:00
    justification: nie można wykluczyć ryzyka
`,
    );
    const res = await add();
    expect(res.code).toBe(EXIT_OK);
    expect(res.stderr).toMatch(/Saved karta\.json \(revision 3\)\. Nothing was sent/);
    expect(res.stdout).toContain('# Karta decyzji w sprawie naruszenia');
    expect(res.stdout).toContain('złożyć zgłoszenie wstępne');
    expect(card().history.slice(0, before.length)).toEqual(before);

    const json = await run('--card', 'karta.json', '--json');
    expect(JSON.parse(json.stdout)).toMatchObject({
      card: { id: 'INC-1' },
      assessment: { deadline: { at: '2026-06-04T10:00:00.000Z' } },
    });
    // Only the files of this test: no lock or temporary file is left behind.
    expect(readdirSync(dir).sort()).toEqual(['karta.json', 'wpis.yaml']);
  });

  it('moves the awareness time only when confirmed', async () => {
    await created();
    const before = text('karta.json');
    write(
      'wpis.yaml',
      'role: kierownik IT\nreason: korekta\nfacts: { controllerAwareAt: 2026-06-01T13:00 }\n',
    );
    const refused = await add();
    expect(refused.code).toBe(EXIT_ERROR);
    expect(refused.stderr).toMatch(/must be confirmed \(controllerAwareAt\)/);
    expect(text('karta.json')).toBe(before);

    expect((await add('--confirm-deadline-change')).code).toBe(EXIT_OK);
    expect(card().history.at(-1)).toMatchObject({
      field: 'controllerAwareAt',
      oldValue: '2026-06-01T10:00:00.000Z',
      newValue: '2026-06-01T11:00:00.000Z',
    });
  });

  it('does not replace a card by another one, by a report or by an invalid entry', async () => {
    await created();
    const before = text('karta.json');
    write('wpis.yaml', FIRST.replace('INC-1', 'INC-2'));
    expect((await add()).stderr).toMatch(/another card/);
    write('wpis.yaml', 'role: kierownik IT\nreason: x\nfacts: { encrypted: maybe }\n');
    expect((await add()).stderr).toMatch(/invalid input \(encrypted\)/);
    expect((await run('--card', 'karta.json', '-o', 'karta.json')).stderr).toMatch(/overwrite/);
    write('druga.json', before);
    expect((await run('--card', 'karta.json', '-o', 'druga.json')).stderr).toMatch(/overwrite/);
    expect(text('karta.json')).toBe(before);
    expect(text('druga.json')).toBe(before);
  });

  it.each([
    ['--out', 'KARTA.json'],
    ['--out', './sub/../Karta.JSON'],
    ['--out', 'Wpis.YAML'],
    ['--out', 'karta.json.lock'],
    ['--out', 'karta.json.'],
  ])('refuses %s %s, for a new and for an existing card', async (option, out) => {
    write('wpis.yaml', FIRST);
    const files = readdirSync(dir);
    // The card does not exist yet: the two names would meet in one file later.
    const fresh = await add(option, out);
    expect(fresh.code).toBe(EXIT_ERROR);
    expect(fresh.stderr).toMatch(/overwrite/);
    expect(readdirSync(dir)).toEqual(files);
    expect(text('wpis.yaml')).toBe(FIRST);

    await created();
    const before = text('karta.json');
    expect((await add(option, out)).stderr).toMatch(/overwrite/);
    expect(text('karta.json')).toBe(before);
    expect(text('wpis.yaml')).toBe(FIRST);
  });

  it('recognises the card and the entry under another link', async () => {
    await created();
    linkSync(join(dir, 'wpis.yaml'), join(dir, 'raport.md'));
    expect((await add('-o', 'raport.md')).stderr).toMatch(/overwrite/);
    expect(text('wpis.yaml')).toBe(FIRST);
  });

  it('checks --out before saving, so a repeated command adds no second revision', async () => {
    write('wpis.yaml', FIRST);
    const failed = await add('-o', 'brak/karta.md');
    expect(failed.code).toBe(EXIT_ERROR);
    expect(failed.stderr).toMatch(/cannot write --out .*nothing was changed/);
    mkdirSync(join(dir, 'folder'));
    expect((await add('-o', 'folder')).stderr).toMatch(/cannot write --out/);
    expect(readdirSync(dir).sort()).toEqual(['folder', 'wpis.yaml']);

    const decision = `decisions:
  - subject: authority
    outcome: notify
    role: zarząd
    decidedAt: 2026-06-01T15:00
    justification: ryzyko
`;
    write('wpis.yaml', FIRST + decision);
    expect((await add('-o', 'karta.md')).code).toBe(EXIT_OK);
    const before = text('karta.json');
    const again = await add('-o', 'karta.md');
    expect(again.code).toBe(EXIT_OK);
    expect(again.stderr).toMatch(/changes nothing/);
    expect(text('karta.json')).toBe(before);
    expect(readdirSync(dir).sort()).toEqual(['folder', 'karta.json', 'karta.md', 'wpis.yaml']);
  });

  it('leaves no temporary file when the card cannot be replaced', async () => {
    await created();
    const before = text('karta.json');
    write('wpis.yaml', 'role: x\nreason: y\nfacts: { reversible: no }\n');
    // Windows refuses the rename while another program holds the card open.
    vi.mocked(renameSync).mockImplementationOnce(() => {
      throw Object.assign(new Error('busy'), { code: 'EPERM' });
    });
    const res = await add();
    expect(res.code).toBe(EXIT_ERROR);
    expect(res.stderr).toMatch(/cannot save karta\.json \(EPERM\); the card was not changed/);
    expect(text('karta.json')).toBe(before);
    expect(readdirSync(dir).sort()).toEqual(['karta.json', 'wpis.yaml']);

    expect((await add()).code).toBe(EXIT_OK);
    expect(card().history.at(-1)?.revision).toBe(2);
  });

  it('keeps the warning when the old decision stays in the entry that changes facts', async () => {
    const decision = `decisions:
  - subject: authority
    outcome: do_not_notify
    role: zarząd
    decidedAt: 2026-06-01T15:00
    justification: dane zaszyfrowane
`;
    write('wpis.yaml', `${FIRST}  encrypted: yes\n  keyCompromised: no\n${decision}`);
    expect((await add()).stdout).not.toContain('zmieniły się fakty');
    write(
      'wpis.yaml',
      `role: kierownik IT\nreason: klucz w logach\nfacts: { keyCompromised: yes }\n${decision}`,
    );
    const res = await add();
    expect(res.code).toBe(EXIT_OK);
    expect(res.stdout).toContain('Po tej decyzji zmieniły się fakty');
  });

  it('refuses an old entry file that would bring back a replaced decision', async () => {
    const decision = (outcome: string, hour: number) => `decisions:
  - subject: authority
    outcome: ${outcome}
    role: zarząd
    decidedAt: 2026-06-01T${hour}:00
    justification: ocena z godziny ${hour}
`;
    const first = FIRST + decision('do_not_notify', 13);
    write('wpis.yaml', first);
    expect((await add()).code).toBe(EXIT_OK);
    write('wpis.yaml', `role: zarząd\nreason: nowa ocena\n${decision('notify', 18)}`);
    expect((await add()).code).toBe(EXIT_OK);
    const before = text('karta.json');

    write('wpis.yaml', first);
    const res = await add();
    expect(res.code).toBe(EXIT_ERROR);
    expect(res.stderr).toMatch(/a newer decision is already recorded \(authority\)/);
    expect(text('karta.json')).toBe(before);
    expect(card().decisions.authority?.outcome).toBe('notify');
  });

  it('refuses a card edited outside its history and leaves the file alone', async () => {
    await created();
    const edited = text('karta.json').replace(
      '"controllerAwareAt": "2026-06-01T10:00:00.000Z"',
      '"controllerAwareAt": "2026-06-03T10:00:00.000Z"',
    );
    write('karta.json', edited);
    const res = await run('--card', 'karta.json');
    expect(res.code).toBe(EXIT_ERROR);
    expect(res.stderr).toMatch(/history does not match the card \(facts\.controllerAwareAt\)/);
    expect(text('karta.json')).toBe(edited);
  });

  it('changes nothing on a dry run, a repeated entry or while the card is locked', async () => {
    write('wpis.yaml', FIRST);
    const dry = await add('--dry-run');
    expect(dry.code).toBe(EXIT_OK);
    expect(dry.stdout).toContain('INC-1');
    expect(existsSync(join(dir, 'karta.json'))).toBe(false);

    await created();
    const before = text('karta.json');
    expect((await add()).stderr).toMatch(/changes nothing/);
    write('karta.json.lock', '');
    write('wpis.yaml', 'role: x\nreason: y\nfacts: { reversible: no }\n');
    expect((await add()).stderr).toMatch(/another command/);
    expect(text('karta.json')).toBe(before);
    expect(existsSync(join(dir, 'karta.json.lock'))).toBe(true);
  });

  it('saves a template once and explains what is missing', async () => {
    expect((await run('--template', '-o', 'wpis.yaml')).code).toBe(EXIT_OK);
    expect(text('wpis.yaml')).toContain('# Stwierdzenie naruszenia przez administratora');
    expect((await run('--template', '-o', 'wpis.yaml')).stderr).toMatch(/already exists/);
    expect((await run()).stderr).toMatch(/Missing --card/);
    expect((await run('--card', 'brak.json')).stderr).toMatch(/not found/);
    expect((await add()).stderr).toMatch(/invalid input \(id, role, reason\)/);
  });
});

describe('nameWithoutStream: linear, as Windows reads a name', () => {
  it('drops a stream name and trailing dots and spaces', () => {
    expect(nameWithoutStream('card.json::$DATA')).toBe('card.json');
    expect(nameWithoutStream('card.json. . ')).toBe('card.json');
    expect(nameWithoutStream('card.json:stream\nmore')).toBe('card.json');
    expect(nameWithoutStream('card.json')).toBe('card.json');
    expect(nameWithoutStream('a b.json')).toBe('a b.json');
    expect(nameWithoutStream('. .')).toBe('');
  });

  it.each([
    ['spaces then a letter', `${' '.repeat(80_000)}x`],
    ['colons then a line break', `${':'.repeat(80_000)}\n`],
    ['dots then a letter', `${'.'.repeat(80_000)}x`],
  ])('does not slow down on %s', (_, name) => {
    const started = performance.now();
    nameWithoutStream(name);
    expect(performance.now() - started).toBeLessThan(500);
  });
});

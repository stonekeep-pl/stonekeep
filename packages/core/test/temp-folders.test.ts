/**
 * What an interrupted run leaves in the temporary folder is swept by the next one. Only folders this program
 * made and no longer uses: a folder of a living run, of somebody else, or with another name is never touched.
 */
import { spawnSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  rmSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  makeTemporary,
  placeOfProcess,
  removeTemporary,
  sweepTemporary,
} from '../src/temp-folders.js';

const NEW = ['stonekeep-pakiet-', 'stonekeep-weryfikacja-', 'stonekeep-panel-'] as const;
const OLD = ['stonekeep-git-', 'stonekeep-base-', 'stonekeep-schema-'] as const;
const ALL = [...OLD, ...NEW] as const;
const TWO_DAYS_AGO = new Date(Date.now() - 2 * 86_400_000);
let outer: string;
let tmp: string;
let ended: number;

const make = (name: string, old = false): string => {
  const path = join(tmp, name);
  mkdirSync(path);
  writeFileSync(join(path, 'odpowiedzi.json'), '{}');
  if (old) utimesSync(path, TWO_DAYS_AGO, TWO_DAYS_AGO);
  return path;
};

beforeEach(() => {
  outer = mkdtempSync(join(tmpdir(), 'stonekeep-sprzatanie-'));
  tmp = join(outer, 'tmp');
  mkdirSync(tmp);
  ended = spawnSync(process.execPath, ['-e', '']).pid;
  expect(ended).toBeGreaterThan(0);
  for (const name of ['TMPDIR', 'TEMP', 'TMP']) vi.stubEnv(name, tmp);
});
afterEach(() => {
  vi.unstubAllEnvs();
  rmSync(outer, { recursive: true, force: true, maxRetries: 3 });
});

describe('folders of a package, a check of a package and a panel', () => {
  it('are made with the place and the process in their name, and removed when the work is done', () => {
    for (const prefix of NEW) {
      const folder = makeTemporary(prefix);
      expect(basename(folder)).toMatch(
        new RegExp(`^${prefix}${placeOfProcess()}-${process.pid}-[A-Za-z0-9]{6}$`),
      );
      expect(existsSync(folder)).toBe(true);
      // a sweep in the same run does not take what is in use
      sweepTemporary();
      expect(existsSync(folder)).toBe(true);
      removeTemporary(folder);
      expect(existsSync(folder)).toBe(false);
    }
    expect(readdirSync(tmp)).toEqual([]);
  });

  it('of a run that was stopped are removed by the next run', () => {
    const here = placeOfProcess();
    for (const prefix of NEW) make(`${prefix}${here}-${ended}-Ab3dE9`);
    sweepTemporary();
    expect(readdirSync(tmp)).toEqual([]);
  });

  it('of a run that still works stay, however long it takes', () => {
    const here = placeOfProcess();
    // the parent of this test runs for sure
    const living = NEW.map((prefix) => `${prefix}${here}-${process.ppid}-Ab3dE9`);
    for (const name of living) make(name);
    sweepTemporary();
    expect(readdirSync(tmp).sort()).toEqual([...living].sort());
  });

  it('of another place stay, however old: nobody here can tell whether that run lives', () => {
    const others = ALL.flatMap((prefix) => [
      `${prefix}0badc0de-${ended}-Ab3dE9`,
      `${prefix}feedf00d-${process.ppid}-Ab3dE9`,
    ]);
    for (const name of others) make(name, true);
    sweepTemporary('aaaaaaaa');
    sweepTemporary();
    expect(readdirSync(tmp).sort()).toEqual([...others].sort());
  });
});

describe('every prefix, the three older ones too', () => {
  it('a folder that a person keeps under a name beginning like ours is never removed', () => {
    const here = placeOfProcess();
    const kept = [
      // these two were removed by an ordinary `pr` of an earlier version, three days old
      'stonekeep-git-kopia-projektu-klienta',
      'stonekeep-schema-moja-praca',
      'stonekeep-base-stara',
      // folders of versions that wrote no place, or another end
      `stonekeep-git-${ended}-Ab3dE9`,
      'stonekeep-git-Ab3dE9',
      `stonekeep-base-${here}-${ended}-abc`,
      `stonekeep-schema-${here}-${ended}-Ab3dE9x`,
      `stonekeep-git-${here.toUpperCase()}X-${ended}-Ab3dE9`,
      `stonekeep-git-${here}-0-Ab3dE9`,
      // a process id is never written with a zero in front
      `stonekeep-git-${here}-0999999-zeroAA`,
      `stonekeep-panel-${here}-0${ended}-Ab3dE9`,
      `stonekeep-git-${here}--5-Ab3dE9`,
    ];
    for (const name of kept) make(name, true);
    writeFileSync(join(tmp, 'stonekeep-git-kopia-projektu-klienta', 'umowa.txt'), 'umowa');
    sweepTemporary();
    expect(readdirSync(tmp).sort()).toEqual([...kept].sort());
    expect(existsSync(join(tmp, 'stonekeep-git-kopia-projektu-klienta', 'umowa.txt'))).toBe(true);
  });

  it('of a stopped run in this place is removed, fresh or old', () => {
    const here = placeOfProcess();
    for (const prefix of ALL) {
      make(`${prefix}${here}-${ended}-Ab3dE9`);
      make(`${prefix}${here}-${ended}-Zz9zZ9`, true);
    }
    sweepTemporary();
    expect(readdirSync(tmp)).toEqual([]);
  });

  it('of a run that lives stays though it looks days old', () => {
    const here = placeOfProcess();
    const living = ALL.map((prefix) => `${prefix}${here}-${process.ppid}-Ab3dE9`);
    for (const name of living) make(name, true);
    sweepTemporary();
    expect(readdirSync(tmp).sort()).toEqual([...living].sort());
  });

  it('a clock that jumps, forwards or back, removes nothing of a living run or of another place', () => {
    const here = placeOfProcess();
    const stay = ALL.flatMap((prefix) => [
      `${prefix}${here}-${process.ppid}-Ab3dE9`,
      `${prefix}0badc0de-${ended}-Ab3dE9`,
    ]);
    for (const name of stay) make(name);
    const gone = `stonekeep-git-${here}-${ended}-Ab3dE9`;
    make(gone);
    const ahead = new Date(Date.now() + 365 * 86_400_000);
    utimesSync(join(tmp, gone), ahead, ahead);
    vi.useFakeTimers();
    try {
      for (const jump of [10 * 365 * 86_400_000, -10 * 365 * 86_400_000]) {
        vi.setSystemTime(Date.now() + jump);
        sweepTemporary();
        expect(readdirSync(tmp).sort()).toEqual([...stay].sort());
      }
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('what is not ours', () => {
  it('a folder with another name under the same beginning is never removed, however old', () => {
    const here = placeOfProcess();
    const others = [
      // a test of the panel, a person, an earlier version
      'stonekeep-panel-test-Ab3dE9',
      'stonekeep-panel-kopia',
      'stonekeep-pakiet-Ab3dE9',
      'stonekeep-weryfikacja-dla-klienta',
      // almost our form: a longer end, no process, letters where the process stands
      `stonekeep-panel-${here}-${ended}-Ab3dE9-kopia`,
      `stonekeep-panel-${here}-Ab3dE9`,
      `stonekeep-pakiet-${here}-abc-Ab3dE9`,
      // another program altogether
      'stonekeep-raporty',
      'moje-pliki',
    ];
    for (const name of others) make(name, true);
    sweepTemporary();
    expect(readdirSync(tmp).sort()).toEqual([...others].sort());
    for (const name of others) expect(existsSync(join(tmp, name, 'odpowiedzi.json'))).toBe(true);
  });

  it('a file and a link that carry our name are left, and so is what the link leads to', () => {
    const here = placeOfProcess();
    const file = `stonekeep-panel-${here}-${ended}-Ab3dE9`;
    writeFileSync(join(tmp, file), 'x');
    const elsewhere = join(outer, 'gdzie-indziej');
    mkdirSync(elsewhere);
    writeFileSync(join(elsewhere, 'zostaje.txt'), 'x');
    utimesSync(elsewhere, TWO_DAYS_AGO, TWO_DAYS_AGO);
    const link = `stonekeep-pakiet-${here}-${ended}-Ab3dE9`;
    symlinkSync(elsewhere, join(tmp, link), 'junction');
    sweepTemporary();
    expect(readdirSync(tmp).sort()).toEqual([file, link].sort());
    expect(existsSync(join(elsewhere, 'zostaje.txt'))).toBe(true);
  });

  it('a temporary folder that does not exist stops nothing', () => {
    for (const name of ['TMPDIR', 'TEMP', 'TMP']) vi.stubEnv(name, join(outer, 'nie-ma'));
    expect(() => sweepTemporary()).not.toThrow();
  });
});

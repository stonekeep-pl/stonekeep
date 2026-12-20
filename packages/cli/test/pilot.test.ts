// The pilot kit changes no database and makes no copy of data. One constant decides it; here both values.
import { describe, expect, it } from 'vitest';
import { MissingPackageError, PILOT } from '@stonekeep/core';
import { refusedInPilot } from '../src/engine-commands.js';
import { howToAdd } from '../src/missing-package.js';

const flags = (apply: boolean, dryRun: boolean) => ({ apply, dryRun });
describe('the pilot kit', () => {
  it('refuses every command that would write, and leaves the plans', () => {
    for (const [command, f] of [
      ['delete', flags(true, false)],
      ['delete', flags(true, true)],
      ['mask', flags(true, false)],
      ['export', flags(false, false)],
    ] as const)
      expect(refusedInPilot(command, f, true), command).toContain(
        'W wersji pilotażowej Stonekeep tylko czyta projekt i pokazuje plan.',
      );
    for (const [command, f] of [
      ['delete', flags(false, false)],
      ['mask', flags(false, false)],
      ['export', flags(false, true)],
      ['discover', flags(false, false)],
      ['breach', flags(false, false)],
    ] as const)
      expect(refusedInPilot(command, f, true), command).toBeUndefined();
  });
  it('is not what is released: there nothing is refused', () => {
    expect(PILOT).toBe(false);
    expect(refusedInPilot('delete', flags(true, false))).toBeUndefined();
  });
  it('says that a part is not in the kit, and does not send anybody to npm', () => {
    const at = { program: '/p/x.js', cwd: '/p', platform: 'linux' as const, version: '1' };
    const text = howToAdd(new MissingPackageError(['better-sqlite3']), 'evidence', at, true);
    expect(text).toContain('w zestawie pilotażowym nie ma części: better-sqlite3');
    expect(text.split('\n')).toHaveLength(3);
    expect(text).not.toMatch(/npm|npx/);
    expect(howToAdd(new MissingPackageError(['@anthropic-ai/sdk']), 'setup', at, true)).toContain(
      '--offline',
    );
  });
});

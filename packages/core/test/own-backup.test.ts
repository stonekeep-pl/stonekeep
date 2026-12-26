/** `pr` knows the copies that this program leaves beside its own settings, and nothing that only looks like one. */
import { describe, expect, it } from 'vitest';
import { kindOfFile } from '../src/changes/unread.js';

const kind = (path: string): string => kindOfFile(path, () => 'x').kind;

describe('a backup of the program beside its settings', () => {
  it.each([
    'stonekeep.connector.yaml.kopia-1',
    'stonekeep.ropa.yaml.kopia-12',
    'stonekeep.config.json.kopia-2',
    '.github/workflows/stonekeep.yml.kopia-1',
    'apps/sklep/stonekeep.connector.yaml.kopia-3',
  ])('%s is as quiet as the file it copies', (path) => {
    expect(kind(path)).toBe('quiet');
  });

  it.each([
    'kod.ts.kopia-1',
    'stonekeep.connector.yaml.kopia',
    'moj-stonekeep.yaml.kopia-1',
    'stonekeep.skrypt.sh.kopia-1',
    'baza.sql.kopia-1',
  ])('%s is still a file that nobody checked', (path) => {
    expect(kind(path)).toBe('unknown');
  });

  it('a script that only carries the name is code, as any other script', () => {
    expect(kind('stonekeep.connector.yaml.kopia-1.sh')).toBe('code');
  });
});

/** A run that is stopped halfway must leave the old file or the new one, never half a file. */
import { spawnSync } from 'node:child_process';
import {
  chmodSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { createDataMap, readDataMap, writeDataMap, writeFileAtomic } from '../src/index.js';

const temps: string[] = [];
afterAll(() => temps.forEach((t) => rmSync(t, { recursive: true, force: true })));
const folder = () => {
  const dir = mkdtempSync(join(tmpdir(), 'stonekeep-atomic-'));
  temps.push(dir);
  return dir;
};

describe('writeFileAtomic', () => {
  it('writes new files with their folders, replaces old ones and leaves nothing beside them', () => {
    const dir = folder();
    const file = join(dir, 'a', 'b.json');
    writeFileAtomic(file, 'zażółć');
    writeFileAtomic(file, 'drugi');
    expect(readFileSync(file, 'utf8')).toBe('drugi');
    expect(readdirSync(join(dir, 'a'))).toEqual(['b.json']);
  });

  it('keeps the old file when the new one cannot be written', () => {
    const dir = folder();
    const file = join(dir, 'map.json');
    writeFileSync(file, 'stary');
    const broken = { toString: () => 'x' } as unknown as string;
    expect(() => writeFileAtomic(file, broken)).toThrow();
    expect(readFileSync(file, 'utf8')).toBe('stary');
    expect(readdirSync(dir)).toEqual(['map.json']);
  });

  it('clears what a killed run left, but not the file of a run that is still going', () => {
    const dir = folder();
    const old = join(dir, 'map.json.tmp-0123456789ab');
    const fresh = join(dir, 'map.json.tmp-ba9876543210');
    writeFileSync(old, 'pół');
    writeFileSync(fresh, 'pół');
    utimesSync(old, new Date(0), new Date(0));
    writeFileAtomic(join(dir, 'map.json'), 'x');
    expect(readdirSync(dir).sort()).toEqual(['map.json', 'map.json.tmp-ba9876543210']);
  });

  it.skipIf(process.platform === 'win32')('keeps the permissions of the file', () => {
    const file = join(folder(), 'map.json');
    writeFileSync(file, 'x');
    chmodSync(file, 0o640);
    writeFileAtomic(file, 'y');
    expect(statSync(file).mode & 0o777).toBe(0o640);
  });

  it('a process killed in the middle of the write leaves the old map readable', () => {
    const dir = folder();
    const file = join(dir, 'map.json');
    writeDataMap(file, createDataMap([]));
    // Stops the process inside the first write, with half of the text on disk.
    const script = `
      const fs = require('node:fs'); const real = fs.writeFileSync;
      fs.writeFileSync = (p, text, o) => { real(p, String(text).slice(0, 20), o); process.kill(process.pid, 'SIGKILL'); };
      require('node:module').syncBuiltinESMExports();`;
    const preload = join(dir, 'kill.cjs');
    writeFileSync(preload, script);
    const dist = new URL('../dist/index.js', import.meta.url).href;
    const run = spawnSync(
      process.execPath,
      [
        '-r',
        preload,
        '--input-type=module',
        '-e',
        `import { writeDataMap, createDataMap } from ${JSON.stringify(dist)}; writeDataMap(${JSON.stringify(file)}, createDataMap([])); console.log('NOT KILLED');`,
      ],
      { encoding: 'utf8' },
    );
    expect(run.stdout).not.toContain('NOT KILLED');
    expect(run.stderr).not.toContain('SyntaxError');
    expect(readDataMap(file).fields).toEqual([]);
  });
});

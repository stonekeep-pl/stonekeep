import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { loadConfig } from '@stonekeep/core';
import { projectName } from '../src/project-name.js';

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'stonekeep-nazwa-'));
});
afterEach(() => rmSync(dir, { recursive: true, force: true, maxRetries: 3 }));
const write = (file: string, text: string) => writeFileSync(join(dir, file), text);
function name() {
  let err = '';
  const io = { stdout: () => undefined, stderr: (t: string) => (err += t), env: {}, cwd: dir };
  return { found: projectName(loadConfig(dir), io), err };
}

it('comes from the settings, then from package.json, then from the folder, and says which', () => {
  expect(name().found).toBe(basename(dir));
  expect(name().err).toContain('od folderu');
  write('package.json', '{ "name": " ');
  expect(name().found).toBe(basename(dir));
  write('package.json', '{ "name": "@wisla/sklep" }');
  expect(name().found).toBe('@wisla/sklep');
  expect(name().err).toContain('z package.json');
  expect(name().err).toContain('--project');
  write('stonekeep.config.json', '{ "project": "Sklep Wisła" }');
  expect(name()).toEqual({ found: 'Sklep Wisła', err: '' });
});

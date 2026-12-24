/**
 * On Linux a name such as `..\cudze.json` stands in the project by its name, and insideProject refuses it
 * because Windows would read it as another place. That is no link, and must not be called one. Here the
 * paths of Linux are used on any computer, so that this branch is seen where the tests run.
 */
import { describe, expect, it, vi } from 'vitest';

vi.mock('node:path', async () => {
  const real = await vi.importActual<typeof import('node:path')>('node:path');
  return { ...real.posix, default: real.posix };
});

const { insideProject, leavesByLink } = await import('../src/project-path.js');

describe('a name that leaves the project only on Windows', () => {
  it.each([
    '..\\cudze.json',
    '\\\\serwer\\udzial\\cudze.json',
    '\\\\?\\C:\\cudze.json',
    'Z:\\cudze.json',
    'Z:cudze.json',
  ])('%s is refused, and is no link', (written) => {
    const folders = ['/nie-ma-takiego-projektu'];
    expect(insideProject(folders, written)).toBeUndefined();
    expect(leavesByLink(folders, written)).toBe(false);
  });
});

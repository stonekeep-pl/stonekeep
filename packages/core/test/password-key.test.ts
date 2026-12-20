/** Marks made with the password of a database: the same for one server, and slow to guess against. */
import { describe, expect, it } from 'vitest';
import { passwordMark } from '../src/engine/password-key.js';

const elapsed = (work: () => unknown): number => {
  const start = performance.now();
  work();
  return performance.now() - start;
};

describe('a mark made with the password', () => {
  it('depends on the password, the server and every value, and on nothing else', () => {
    const mark = passwordMark('haslo', 'serwer', ['1', 'x']);
    expect(mark).toMatch(/^[0-9a-f]{32}$/);
    expect(passwordMark('haslo', 'serwer', ['1', 'x'])).toBe(mark);
    const others = [
      passwordMark('inne', 'serwer', ['1', 'x']),
      passwordMark('haslo', 'inny', ['1', 'x']),
      passwordMark('haslo', 'serwer', ['2', 'x']),
      passwordMark('haslo', 'serwer', ['1x']),
    ];
    expect(new Set([mark, ...others]).size).toBe(5);
  });

  it('one try of a password is slow, and the next mark with the same one is not', () => {
    const first = elapsed(() => passwordMark('proba', 'serwer', ['1']));
    const next = elapsed(() => passwordMark('proba', 'serwer', ['2']));
    // A fast hash needs some microseconds. The fastest computers still need tens of milliseconds here.
    expect(first).toBeGreaterThan(20);
    expect(next).toBeLessThan(first / 4);
  });
});

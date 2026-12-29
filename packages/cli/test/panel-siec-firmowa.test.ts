/**
 * An authority of a company's own: the certificate checks of `stonekeep panel` hold, `NODE_EXTRA_CA_CERTS`
 * is the way in, and no variable switches the checks off. Run by tools/panel-lacze/siec-firmowa.mjs against
 * an HTTPS server on 127.0.0.1; its proxy cases are run by hand, because the tests allow no proxy.
 * Needs `openssl` and the built CLI; without either it says so and checks nothing.
 */
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';

const script = fileURLToPath(
  new URL('../../../tools/panel-lacze/siec-firmowa.mjs', import.meta.url),
);
const built = fileURLToPath(new URL('../dist/panel-lacze.js', import.meta.url));
const ready = existsSync(built) && spawnSync('openssl', ['version']).status === 0;

it.skipIf(!ready)(
  'an own authority works through NODE_EXTRA_CA_CERTS and nothing switches the checks off',
  () => {
    const done = spawnSync(process.execPath, [script, '--tylko-ca'], { encoding: 'utf8' });
    const cases = Object.fromEntries(
      done.stdout
        .split(/\n(?=\S)/)
        .map((part) => part.split('\n').map((line) => line.trim()))
        .map(([name = '', said = '', asked = '']) => [name, { said, asked }]),
    );
    expect(done.stderr).toBe('');
    expect(cases['own-ca-unknown']?.said).toMatch(
      /^problem \(network\): Certyfikat panelu nie przeszedł sprawdzenia/,
    );
    expect(cases['own-ca-unknown']?.asked).toContain('server asked: 0');
    expect(cases['own-ca-in-NODE_EXTRA_CA_CERTS']).toEqual({
      said: 'answered: {"state":"czeka-na-nazwe"}',
      asked: 'server asked: 1, proxy asked: []',
    });
    expect(cases['NODE_TLS_REJECT_UNAUTHORIZED=0-own-ca-unknown']?.said).toMatch(
      /^problem \(network\): Certyfikat panelu/,
    );
    expect(cases['NODE_TLS_REJECT_UNAUTHORIZED=0-own-ca-unknown']?.asked).toContain(
      'server asked: 0',
    );
    expect(done.status).toBe(0);
  },
  60_000,
);

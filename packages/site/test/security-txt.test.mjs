// The file that says where to report a hole (RFC 9116). The test turns red 30 days before its date ends: then renew the date.
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { buildCopy } from './build-copy.mjs';

const site = join(dirname(fileURLToPath(import.meta.url)), '..');
let copy;
before(async () => {
  copy = await buildCopy(site);
});
after(() => copy?.cleanup());

test('security.txt: in the build, the public address, its own address, a date that is still ahead and less than a year away', () => {
  const plik = join(copy.dist, '.well-known', 'security.txt');
  assert.ok(existsSync(plik));
  const pola = Object.fromEntries(
    readFileSync(plik, 'utf8')
      .trim()
      .split('\n')
      .map((w) => [w.slice(0, w.indexOf(':')), w.slice(w.indexOf(':') + 1).trim()]),
  );
  assert.deepEqual(Object.keys(pola), ['Contact', 'Expires', 'Preferred-Languages', 'Canonical']);
  assert.equal(pola.Contact, `mailto:${copy.cfg.contactEmail}`);
  assert.equal(pola.Canonical, `${copy.cfg.siteUrl}/.well-known/security.txt`);
  const dni = (Date.parse(pola.Expires) - Date.now()) / 86_400_000;
  assert.ok(dni > 30 && dni < 366, `${Math.round(dni)} days left`);
});

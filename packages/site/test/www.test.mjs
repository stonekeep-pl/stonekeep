// Whoever comes by www is sent to the address without it before anything else happens: the form endpoint accepts only that origin.
// The script was lost once with an upload (28.12.2026), so every page of a build is asked for it.
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { bezWww } from '../render.mjs';
import { buildCopy } from './build-copy.mjs';

const { dist, cfg, cleanup } = await buildCopy(join(dirname(fileURLToPath(import.meta.url)), '..'));
after(cleanup);
const chodz = (d) => readdirSync(d).flatMap((n) => (statSync(join(d, n)).isDirectory() ? chodz(join(d, n)) : [join(d, n)]));
const strony = chodz(dist)
  .filter((f) => f.endsWith('.html'))
  .map((f) => relative(dist, f).replace(/\\/g, '/'))
  // the two documents of the example are original files with sums in their manifest: they are shown, never changed
  .filter((f) => !f.startsWith('przyklad/raport/'));
const skrypt = bezWww(cfg.siteUrl);

test('every built page has the script once, first in its head', () => {
  assert.ok(strony.length >= 11, `pages found: ${strony.join(', ')}`);
  for (const f of ['index.html', 'demo.html', 'opinia.html', 'podglad.html', 'przyklad/index.html']) assert.ok(strony.includes(f), f);
  for (const f of strony) {
    const html = readFileSync(join(dist, f), 'utf8');
    assert.equal(html.split(skrypt).length, 2, `${f}: once`);
    assert.equal(html.split('www.stonekeep.pl').length, 2, `${f}: no other word about www`);
    const glowa = html.slice(html.indexOf('<head>') + 6).trimStart();
    assert.ok(glowa.startsWith(skrypt), `${f}: first in the head`);
    // the declaration of the letters still stands within the first 1024 bytes
    assert.ok(Buffer.byteLength(html.slice(0, html.search(/<meta charset/i))) < 900, `${f}: charset too late`);
  }
});

test('from www it goes to the same page without www, anywhere else it does nothing', () => {
  const kod = skrypt.replace(/^<script>|<\/script>$/g, '');
  const idz = (adres) => {
    const u = new URL(adres);
    const dokad = [];
    vm.runInNewContext(kod, { location: { hostname: u.hostname, pathname: u.pathname, search: u.search, hash: u.hash, replace: (x) => dokad.push(x) } });
    return dokad;
  };
  assert.deepEqual(idz('https://www.stonekeep.pl/demo.html?a=1#demo'), ['https://stonekeep.pl/demo.html?a=1#demo']);
  assert.deepEqual(idz('https://www.stonekeep.pl/'), ['https://stonekeep.pl/']);
  for (const nic of ['https://stonekeep.pl/demo.html', 'http://localhost:4183/', 'http://127.0.0.1:4183/opinia.html', 'file:///C:/podglad.html', 'https://www.stonekeep.pl.example/'])
    assert.deepEqual(idz(nic), [], nic);
});

test('without an address, or with www as the address itself, there is no script', () => {
  assert.equal(bezWww(''), '');
  assert.equal(bezWww(undefined), '');
  assert.equal(bezWww('https://www.stonekeep.pl'), '');
});

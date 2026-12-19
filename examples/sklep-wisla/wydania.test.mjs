// Raporty w repozytorium muszą być tym, co daje kod, a opowieść musi się zgadzać z wynikiem.
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { build } from './wydania.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
let out;
let r;
before(() => {
  out = mkdtempSync(join(tmpdir(), 'stonekeep-wydania-test-'));
  r = build('po-decyzji', out);
});
after(() => rmSync(out, { recursive: true, force: true, maxRetries: 5 }));

test('raporty w repozytorium są wynikiem kodu, bajt w bajt', () => {
  for (const [made, kept] of [
    ['raport', 'przed-decyzja'],
    ['raport-po-decyzji', 'po-decyzji'],
  ]) {
    const files = readdirSync(join(out, made)).sort();
    assert.deepEqual(readdirSync(join(HERE, 'raporty', kept)).sort(), files);
    for (const f of files)
      assert.equal(
        readFileSync(join(HERE, 'raporty', kept, f), 'utf8'),
        readFileSync(join(out, made, f), 'utf8'),
        `${kept}/${f}: uruchom node examples/sklep-wisla/wydania.mjs raporty`,
      );
  }
});

test('przed decyzją: AI zatrzymuje wydanie, reszta czeka, braki są nazwane', () => {
  const { pr, report } = r.before;
  assert.equal(pr.code, 1);
  assert.match(
    pr.out,
    /\[zablokuj\] Dane mogą trafić do usługi AI: „orders\.telefon_odbiorcy”.*src\/pomoc\.ts:\d+/,
  );
  assert.match(
    pr.out,
    /\[wymagaj przeglądu\] Nowe pole z danymi osobowymi: „users\.pesel”.*migracje\/002_wydanie_b\.sql:\d+/,
  );
  assert.match(pr.out, /\[nowe\].*orders\.uwagi/);
  assert.match(pr.out, /\[nowe\].*models\/opinia\.js/);
  assert.match(pr.out, /Nowe pole w schemacie nie dowodzi, że dane są już zbierane/);
  assert.equal(report.code, 1);
});

test('po decyzji: AI i dziennik wycofane, telefon ustalony, PESEL nadal otwarty', () => {
  assert.equal(r.pr.code, 0);
  assert.equal(r.report.code, 0);
  const now = JSON.parse(readFileSync(join(r.folder, 'raport-wydania.json'), 'utf8'));
  assert.equal(now.state, 'to_decide');
  assert.deepEqual(
    now.entries.map((e) => [e.state, e.about]),
    [
      ['open', 'numer PESEL (klienci)'],
      ['open', 'telefon osoby odbierającej paczkę (zamówienia)'],
      ['settled', 'telefon osoby odbierającej paczkę (zamówienia)'],
    ].filter(([state, about]) => !(state === 'open' && about.startsWith('telefon'))),
  );
  assert.equal(now.since.settled.length, 1);
  assert.ok(now.since.gone.some((t) => t.includes('AI')));
  assert.equal(now.since.stillOpen, 1);
});

test('raporty dla klienta nie mają ścieżek ani nazw technicznych', () => {
  for (const kept of ['przed-decyzja', 'po-decyzji'])
    for (const f of readdirSync(join(HERE, 'raporty', kept)))
      assert.doesNotMatch(
        readFileSync(join(HERE, 'raporty', kept, f), 'utf8'),
        /migracje|\.sql|\.ts\b|src\/|users\.|telefon_odbiorcy|example\.test/,
      );
});

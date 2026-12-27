/**
 * Strona przykładu w repozytorium jest dokładnie tym, co daje polecenie na historii zbudowanej od nowa:
 * żadnej liczby nikt nie wpisał ręcznie.
 */
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { page } from './historia.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const unix = (text) => text.replace(/\r\n/g, '\n');

test('strona i liczby przykładu powstają od nowa takie same', { timeout: 900_000 }, () => {
  const work = mkdtempSync(join(tmpdir(), 'stonekeep-statystyki-'));
  try {
    const made = page(work);
    assert.equal(unix(made.html), unix(readFileSync(join(HERE, 'statystyki.html'), 'utf8')));
    assert.equal(unix(made.json), unix(readFileSync(join(HERE, 'statystyki.json'), 'utf8')));
    const stats = JSON.parse(made.json);
    const [wisla, rumianek] = stats.projects;
    // historia ma zmiany każdego rodzaju, a ocenił je program
    assert.equal(wisla.history.cut, 'none');
    assert.equal(wisla.history.failed, 0);
    const outcomes = new Set(wisla.replayed.map((r) => r.outcome));
    for (const o of ['stopped', 'asked', 'clean']) assert.ok(outcomes.has(o), o);
    const fates = new Set(wisla.replayed.flatMap((r) => r.items.map((i) => i.fate)));
    for (const f of ['removed', 'accepted', 'mapped', 'open']) assert.ok(fates.has(f), f);
    assert.equal(rumianek.replayed.length, 1);
    // wnioski pochodzą z plików prawdziwego przebiegu, ocena skutków i audyt z przykładu Rumianek
    assert.equal(wisla.requests.runs.real, 3);
    assert.equal(wisla.requests.cases.open, 1);
    assert.equal(rumianek.dpia.activities, 3);
    assert.ok(rumianek.audit.findings.open > 0);
    // w raportach przebiegu są adresy zmyślonych osób; na stronie nie ma żadnego adresu
    for (const text of [made.html, made.json])
      assert.doesNotMatch(text, /[\w.-]+@[\w-]+\.[a-z]{2,}/i);
    // w wyniku nie ma ścieżek folderu roboczego
    assert.ok(!made.html.includes(work) && !made.json.includes(work));
  } finally {
    rmSync(work, { recursive: true, force: true, maxRetries: 5 });
  }
});

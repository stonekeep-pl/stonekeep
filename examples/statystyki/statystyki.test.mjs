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
    // odbiorca, który stracił dane 24 lipca i dostał je znowu 9 grudnia, jest znowu nowy
    const fala = wisla.recipients.find((r) => r.name === 'Asystent Fala');
    assert.deepEqual(
      { since: fala.since, earlierUntil: fala.earlierUntil, newIn: fala.newIn },
      { since: '2026-12-09', earlierUntil: '2026-07-24', newIn: ['30', '90'] },
    );
    assert.ok(
      made.html.includes(
        'ponownie od 9&nbsp;grudnia&nbsp;2026, wcześniej do 24&nbsp;lipca&nbsp;2026',
      ),
    );
    assert.deepEqual(wisla.recipients.find((r) => r.name === 'Kurier Bałtyk').newIn, []);
    // Rumianek nie ma kodu, który program czyta: odbiorcy to brak danych, a nie zero; rejestr ma pięciu
    assert.equal(rumianek.recipients.missing, true);
    assert.equal(rumianek.declared.named, 5);
    assert.ok(made.html.includes('W rejestrze czynności wpisanych odbiorców: <b>5</b>.'));
    // pola bez celu w odpowiedziach, których cel jest w rejestrze czynności: wszystkie 13 i wszystkie 4
    const bezCelu = (p) => p.waiting.find((g) => g.kind === 'undecided');
    assert.equal(bezCelu(rumianek).items.length, 13);
    assert.equal(bezCelu(rumianek).purposeInRecord, 13);
    assert.equal(bezCelu(wisla).purposeInRecord, 4);
    // ankieta: jedna oceniona odpowiedź, dziewiętnaście pytań bez oceny
    assert.equal(wisla.survey.unanswered, 19);
    assert.ok(made.html.includes('pytań bez oceny: 19 z 20'));
    // cała historia jest policzona, więc strona nie mówi nigdzie, że coś ucięto
    assert.equal(stats.limits.changes, null);
    assert.ok(!made.html.includes('class="kuciete"') && !made.html.includes('class="uciete"'));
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

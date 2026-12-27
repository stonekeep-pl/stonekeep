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
    // pola bez celu w odpowiedziach, których cel jest w rejestrze czynności: 11 z 13 i 3 z 4;
    // pola szczególnej kategorii (art. 9) do nich nie wchodzą, mają własny wiersz
    const bezCelu = (p) => p.waiting.find((g) => g.kind === 'undecided');
    assert.equal(bezCelu(rumianek).items.length, 13);
    assert.equal(bezCelu(rumianek).purposeInRecord, 11);
    assert.equal(bezCelu(rumianek).special.length, 2);
    assert.equal(bezCelu(wisla).purposeInRecord, 3);
    assert.deepEqual(bezCelu(wisla).special, [
      'orders.alergie_klienta: czynność „Realizacja zamówień” obejmuje tabelę, ale nie wymienia tego pola i nie podaje wyjątku z art. 9 ust. 2',
    ]);
    // dzisiejszy kod wbrew zasadom: telefon do asystenta AI, zatrzymany jako zmiana 9 grudnia i nadal
    // w kodzie. To jedna rzecz, nie dwie.
    assert.deepEqual(
      wisla.standing.items.map((i) => [i.fieldId, i.recipient, i.why, i.age, i.since]),
      [['users.telefon', 'Asystent Fala', 'ban', 'change', '2026-12-09']],
    );
    assert.equal(wisla.waiting.find((g) => g.kind === 'against-rules').items.length, 1);
    assert.equal(wisla.periods.at(-1).changes.fates.open, 1);
    assert.equal(wisla.codeFiles, 10);
    // Rumianek: kodu program nie czytał, więc dróg w kodzie wbrew zasadom nie zna, i mówi to
    // nie ma tam więc liczby, także zera: jest „brak danych” z powodem
    assert.deepEqual(rumianek.standing, {
      missing: true,
      reason: 'not-evaluated',
      why: 'program nie przeczytał tu żadnego pliku kodu (nie ma kodu w języku, który czyta, ani sekcji flows)',
    });
    assert.ok(
      made.html.includes(
        'Dziś w kodzie bez decyzji: <b>brak danych</b>, bo program nie przeczytał tu żadnego pliku kodu',
      ),
    );
    // żaden plik przykładu nie jest nieodczytany
    assert.deepEqual([...wisla.unreadable, ...rumianek.unreadable], []);
    // ankieta: pięć statusów, tak jak w stonekeep ankieta status. Jedyną ocenioną odpowiedź program sam
    // przeniósł do „wymaga przeglądu”, bo mapa danych, która jest jej dowodem, zmieniła się po zapisaniu.
    assert.deepEqual(
      [
        wisla.survey.withEvidence,
        wisla.survey.partial,
        wisla.survey.withoutEvidence,
        wisla.survey.needsReview,
        wisla.survey.unanswered,
      ],
      [0, 0, 0, 1, 19],
    );
    assert.ok(
      made.html.includes(
        '<b>1 z 20</b><span>pytań ankiety z odpowiedzią; potwierdzone: 0; częściowo: 0; brak dowodu: 0; wymaga przeglądu: 1',
      ),
    );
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

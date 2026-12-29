import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { renderStory } from './widok.mjs';

const ids = [
  'pr-pesel',
  'blokada',
  'poprawka',
  'plan-usuniecia',
  'retencja',
  'wykonanie',
  'raport',
];
export const sample = () => ({
  symulacja: true,
  kroki: ids.map((id, i) => ({
    id,
    tytul: `Krok ${i + 1} ${id}`,
    polecenie: `stonekeep check --config "C:\\Users\\Zażółć gęślą\\projekt\\stonekeep.config.json" --step ${id}`,
    kod: id === 'blokada' ? 1 : 0,
    wynik: ['decision-missing: users.pesel', 'Zażółć gęślą jaźń: 3 sprawy'],
    ...(id === 'blokada' ? { pytanie: 'Po co sklepowi numer PESEL klienta?' } : {}),
  })),
  czasy: { pierwszyWynikMs: 1234.567, razemMs: 8910 },
  raport: {
    folder: 'raport',
    sumaManifestu: 'ab12'.repeat(16),
    stan: 'simulation',
    otwarteZadania: [
      {
        text: 'Wykonaj ręcznie i zapisz dowód: transakcje (Przelewy24)',
        owner: 'osoba prowadząca sprawę',
      },
      { text: 'Rozstrzygnij pytania przy zmianach w danych (4)', owner: 'administrator danych' },
    ],
  },
  klient2: {
    bezZmian: true,
    wiersze: [
      { tabela: 'users', wierszy: 1, przed: 'aa', po: 'aa' },
      { tabela: 'orders', wierszy: 2, przed: 'bb', po: 'bb' },
    ],
  },
});

test('renders all steps in order', () => {
  const html = renderStory(sample());
  let at = -1;
  for (const id of ids) {
    const p = html.indexOf(`id="krok-${id}"`);
    assert.ok(p > at, id);
    at = p;
  }
  assert.match(html, /<html lang="pl">/);
  // A static host may have no directory index, so every link names a file.
  assert.doesNotMatch(html, /href="[^"#]*\/"/);
  assert.match(html, /<main>/);
  assert.match(html, /<h1>/);
});

test('SYMULACJA banner with the explanation', () => {
  const html = renderStory(sample());
  assert.match(
    html,
    /<b>SYMULACJA<\/b>Klienci są wymyśleni, a PayU i Przelewy24 zastąpiono lokalnymi atrapami/,
  );
  assert.match(html, /\.sym\{position:fixed/);
  assert.match(
    html,
    /@page\{[^]*?@top-left\{content:"SYMULACJA"[^]*?@bottom-center\{content:"SYMULACJA/,
  );
});

test('escapes every value', () => {
  const m = sample();
  const x = '<img src=x onerror=alert(1)>"\'&';
  m.kroki[0].tytul = x;
  m.kroki[0].polecenie = x;
  m.kroki[0].wynik = [x];
  m.kroki[1].pytanie = x;
  m.raport.otwarteZadania[0].text = x;
  m.raport.otwarteZadania[0].owner = x;
  m.klient2.wiersze[0].tabela = x;
  m.raport.folder = x;
  m.raport.stan = x;
  m.raport.sumaManifestu = x;
  const html = renderStory(m);
  assert.ok(!html.includes('<img'));
  assert.ok(!html.includes('<img src=x'));
  assert.ok(html.includes('&lt;img src=x onerror=alert(1)&gt;&quot;&#39;&amp;'));
});

test('no script, no handler, no external URL', () => {
  const html = renderStory(sample());
  assert.ok(!/<script/i.test(html));
  assert.ok(!/\son[a-z]+\s*=/i.test(html));
  assert.ok(!/https?:\/\//i.test(html));
  assert.ok(!/@import|url\(|<link|<iframe|<img/i.test(html));
});

test('how long this computer needed is not for the client: no duration on the page', () => {
  const html = renderStory(sample());
  assert.doesNotMatch(html, /1234|8910|\d ms\b|Cały przebieg/);
});

test('exit codes are explained in words', () => {
  const html = renderStory(sample());
  assert.match(html, /Kod 0 oznacza: polecenie zakończyło się bez błędu/);
  assert.match(html, /Kod 1 oznacza: kontrola znalazła problem i zatrzymała zmianę/);
});

test('question is not "still open"; the final task list is', () => {
  const html = renderStory(sample());
  assert.match(html, /Pytanie do człowieka/);
  assert.ok(!/Nadal otwarte/.test(html));
  assert.match(html, /Czego jeszcze nie zrobiono/);
  assert.match(html, /Przelewy24\) <span class="kto">Wykonuje: osoba prowadząca sprawę/);
  assert.match(html, /Wykonuje: administrator danych/);
  assert.match(html, /Wykona je człowiek/);
});

test('links to the two client files and states the second customer rows', () => {
  const html = renderStory(sample());
  assert.match(html, /href="raport\/raport-dla-klienta\.html"/);
  assert.match(html, /href="raport\/zalacznik-techniczny\.html"/);
  assert.match(html, /Sprawdzone wiersze: 3, tabele: 2 \(users, orders\)/);
  const m = sample();
  m.klient2.wiersze[0].po = 'zz';
  assert.match(renderStory(m), /UWAGA: dane drugiego klienta/);
});

test('no legal claim about an obligation to keep invoices', () => {
  assert.ok(!/obowiązek/.test(renderStory(sample())));
  assert.match(renderStory(sample()), /Reguły przechowywania sklepu/);
});

test('result is plain text, not a program-output block', () => {
  assert.ok(!/<pre class="wyn"/.test(renderStory(sample())));
});

test('tolerates missing optional fields', () => {
  const html = renderStory({
    symulacja: true,
    kroki: [{ id: 'pr-pesel' }, { id: 'nieznany', tytul: 'X', kod: null }],
  });
  assert.match(html, /brak zapisanego polecenia/);
  assert.match(html, /Kod wyjścia nie został zapisany/);
  assert.match(html, /Model nie zawiera listy otwartych zadań/);
  assert.ok(!html.includes('undefined'));
  assert.ok(!html.includes('id="pomiary"'));
});

test('refuses a model without the simulation flag', () => {
  assert.throws(() => renderStory({ kroki: [] }), /symulacja: true/);
  assert.throws(() => renderStory({ symulacja: 'true', kroki: [] }), /symulacja: true/);
  assert.throws(() => renderStory(null), /symulacja: true/);
  assert.throws(() => renderStory({ symulacja: true }), /kroki/);
});

if (process.env.WIDOK_OUT) {
  test('writes sample page', () => {
    mkdirSync(process.env.WIDOK_OUT, { recursive: true });
    writeFileSync(join(process.env.WIDOK_OUT, 'index.html'), renderStory(sample()));
  });
}

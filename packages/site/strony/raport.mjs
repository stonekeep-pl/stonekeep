// Przykładowy raport: Sklep Wisła. Funkcja czysta: JSON raportu dla klienta (przyklad/raport/raport-dla-klienta.json)
// na wejściu, gotowy szablon HTML na wyjściu (render.mjs wypełnia {{...}} i <!--if:...-->). Żadna liczba ani data
// nie jest wpisana ręcznie: liczby i terminy pochodzą z JSON-a, a zgodność sum jest sprawdzana (wyjątek przy rozjeździe).
import { esc, glowa, naglowek, stopka, styl } from './wspolne.mjs';
import { fuga, spoina, znakOtwarta } from './kamien.mjs';

const MIESIACE = [
  'stycznia',
  'lutego',
  'marca',
  'kwietnia',
  'maja',
  'czerwca',
  'lipca',
  'sierpnia',
  'września',
  'października',
  'listopada',
  'grudnia',
];
export const data = (iso) => {
  const [y, m, d] = iso.split('-').map(Number);
  return `${d} ${MIESIACE[m - 1]} ${y}`;
};
const zad = (n) =>
  `${n} ${n === 1 ? 'zadanie' : n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 12 || n % 100 > 14) ? 'zadania' : 'zadań'}`;
/** Krótka nazwa kroku, słowami właściciela sklepu (rozpoznanie po treści zadania z JSON-a, brak dopasowania = pełny tekst). */
export const krok = (t) =>
  [
    [/^Zdecyduj/, 'zatwierdzić podstawę i okres, na jaki zostają zamówienia w PayU'],
    [/Przelewy24/, 'napisać pismo do Przelewy24 i zapisać odpowiedź'],
    [/^Sprawa: Usuń/, 'usunąć dane według planu i sprawdzić wynik'],
    [/^Sprawa: Powiadom/, 'powiadomić odbiorców danych'],
    [/^Sprawa: Odpowiedz/, 'wysłać odpowiedź osobie'],
    [/^Sprawa: Zostaw/, 'zostawić dowód w aktach sprawy'],
    [
      /^Wykonaj wniosek naprawdę|: Prawdziwe dane \(/,
      'wykonać wniosek naprawdę, na prawdziwych danych',
    ],
  ].find(([re]) => re.test(t))?.[1] ?? t;
const lista = (a) => (a.length < 2 ? a.join('') : `${a.slice(0, -1).join(', ')} i ${a.at(-1)}`);

/** Wiersz wyjścia programu, znak w znak; w wierszu z polem każda część (kategoria, pole, plik) może na telefonie stanąć w osobnej linii. */
export const wiersz = (l) =>
  /^ {2}\S/.test(l) ? esc(l).replace(/( {2,})?(\S+(?: \S+)*)/g, (_, sp = '', cz) => `<span class="cz">${sp}${cz}</span>`) : esc(l);

/** Podział otwartych zadań na cztery powody (suma musi dać openCount). */
export function powody(j) {
  const t = j.openTasks;
  const toComplete = j.items.filter((i) => i.status === 'to_complete');
  const podstawa = t.filter((x) => /^Zdecyduj/.test(x.text));
  const reczne = t.filter((x) => /^Wykonaj ręcznie/.test(x.text));
  const sprawa = t.filter((x) => /^Sprawa:/.test(x.text));
  // A service in test mode belongs here too: its real data were not looked at.
  const naprawde = t.filter((x) =>
    /^Wykonaj wniosek naprawdę|: Prawdziwe dane \(/.test(x.text),
  );
  if (
    podstawa.length + reczne.length + sprawa.length + naprawde.length !== t.length ||
    t.length !== j.openCount
  )
    throw new Error('raport: zadania nie sumują się do openCount');
  const sys = (pred) => [...new Set(toComplete.filter(pred).map((i) => i.system))];
  const payu = toComplete.filter((i) => /zatwierdził/.test(i.text));
  return [
    {
      id: 'podstawa',
      zadania: podstawa,
      tytul: 'Decyzja o danych, które zostają',
      zdanie: `${lista(payu.map((i) => `${i.label} w ${i.system}`).map((s) => s[0].toUpperCase() + s.slice(1)))} zostają, bo nikt jeszcze nie zatwierdził podstawy i okresu.`,
    },
    {
      id: 'reczne',
      zadania: reczne,
      tytul: 'Pismo, które napisze człowiek',
      zdanie: `${lista(sys((i) => /ręcznie/.test(i.text)))} wymaga pisma od człowieka, Stonekeep niczego tam nie usuwa.`,
    },
    {
      id: 'sprawa',
      zadania: sprawa,
      tytul: 'Reszta sprawy',
      zdanie: `Sama sprawa też nie jest zamknięta: czekają jeszcze ${sprawa.length} kroki.`,
    },
    {
      id: 'naprawde',
      zadania: naprawde,
      tytul: 'To tylko przykład',
      zdanie: 'To tylko przykład: wniosek nie został naprawdę wykonany, a usługi to atrapy.',
    },
  ];
}

/** Pierwszy przykład: te same wiersze, co w sekcji #raport strony głównej, i nagrane wyjście polecenia check (dol/dane/sciezka-pola.json).
    Nic nie jest tu przepisane ręcznie; gdy strona główna i nagranie mówią co innego, budowanie staje. */
export function kontrola(stronaGlowna, sciezka) {
  const lista = stronaGlowna.split('data-klin="raport"')[1]?.split('</ul>')[0] ?? '';
  const pola = [
    ...lista.matchAll(
      /data-pole="([^"]+)"[^>]*>\s*<summary[^>]*>\s*<code class="pole">([^<]+)<\/code><span class="co">([^<]+)<\/span><(?:b|span) class="(brak|jest)">([^<]+)</g,
    ),
  ].map(([, id, pole, co, stan, napis]) => ({ id, pole, co, brak: stan === 'brak', napis }));
  const nagrane = sciezka.pola.map((p) => ({ id: p.id, check: p.etapy.znajdz.wyjscia.find((w) => w.krok === 'check-fail') }));
  const zle = nagrane.filter((p) => p.check);
  if (
    pola.length !== nagrane.length ||
    zle.length !== 1 ||
    pola.some((p) => p.pole !== p.id || p.brak !== (p.id === zle[0].id) || !nagrane.some((n) => n.id === p.id))
  )
    throw new Error('raport: wiersze strony głównej nie zgadzają się z nagranym wynikiem check');
  return { wersja: sciezka.wersja, pola, polecenie: zle[0].check.polecenie, kod: zle[0].check.kod, linie: zle[0].check.linie };
}

export function raportPrzykladowy(j, k) {
  const P = powody(j);
  const done = j.items.filter((i) => i.status === 'done');
  const kept = j.items.filter((i) => i.status === 'kept');
  const todo = j.items.filter((i) => i.status === 'to_complete');
  const poSys = (arr) => {
    const m = new Map();
    arr.forEach((i) => m.set(i.system, [...(m.get(i.system) ?? []), i]));
    return [...m];
  };
  const decyzja = (i) =>
    j.decisions.find((d) => d.what.startsWith(i.label) && d.what.includes(i.system));
  const cap = (x) => x[0].toUpperCase() + x.slice(1);

  // jeden powód -> osoba -> krok -> termin (osoby i terminy z JSON-a, zadania grupowane po właścicielu i dacie)
  const wiersze = P.map((g, n) => {
    const m = new Map();
    g.zadania.forEach((t) => {
      const k = `${t.owner}|${t.due}`;
      m.set(k, [...(m.get(k) ?? []), t]);
    });
    const linie = [...m]
      .map(([k, ts]) => {
        const [owner, due] = k.split('|');
        return `<li><b class="o">${esc(cap(owner))}</b><span class="k">${esc([...new Set(ts.map((t) => krok(t.text)))].join(', '))}</span><span class="d">do ${esc(data(due))}</span></li>`;
      })
      .join('');
    return `<li class="w"><p class="dlaczego"><span class="n">${n + 1}</span>${esc(g.zdanie)}</p><ul class="kroki">${linie}</ul>
      <details class="pelne"><summary>Pełne brzmienie (${zad(g.zadania.length)})</summary><ul>${g.zadania.map((t) => `<li>${esc(t.text.replace(/^Sprawa: /, ''))}</li>`).join('')}</ul></details>${fuga(n)}</li>`;
  }).join('');

  // jedno pole bez wpisu: tylko przy nim spoina jest otwarta i wpuszcza światło, pola z wpisem leżą równo
  const pola = k.pola
    .map((p) =>
      p.brak
        ? `<li class="w zle"><p class="pole-w"><b>${p.co}</b><code>${esc(p.pole)}</code><strong class="brak">${p.napis}</strong></p>
      <pre tabindex="0" aria-label="Wynik polecenia check"><span class="cicho">$ ${esc(k.polecenie)}</span>
${k.linie.map(wiersz).join('\n')}
<span class="cicho">kod wyjścia ${k.kod}</span></pre>${fuga(0)}</li>`
        : `<li><p class="pole-w"><b>${p.co}</b><code>${esc(p.pole)}</code><span>${p.napis}</span></p></li>`,
    )
    .join('');

  return `${glowa({
    tytul: 'Przykładowy raport: jedno pole bez wpisu w mapie',
    opis: 'Przykład do nauki na wymyślonym projekcie: kontrola znalazła pole bez wpisu w mapie danych. Drugi przykład: wniosek o usunięcie danych, który czeka na decyzje ludzi.',
    sciezka: 'raport-przykladowy.html',
  })}${styl('raport')}
    <link rel="stylesheet" href="plyta.css" />
    <script src="skrypty/plyta-vt.js" blocking="render"></script>
    <script type="module" src="skrypty/plyta.js"></script>
  </head>
<body>
${naglowek('raport')}
<main id="tresc">
  <div class="sprawa"><i class="bok-l" aria-hidden="true"></i><i class="bok-p" aria-hidden="true"></i>
  <div class="kontrola">
  <section class="hero pierwszy" aria-labelledby="k1-h">
    <h1 id="k1-h"><span class="sklep">Przykładowy raport z kontroli, na wymyślonym projekcie</span><span class="otwarta">Jedno pole bez wpisu w mapie</span></h1>
    <p class="wstep">Tak wygląda porównanie schematu z kodu z mapą danych.</p>
    <!--if:release.pending--><p class="uczciwie">Wersja {{release.current}} pokazuje wynik w terminalu, czyli w oknie poleceń.</p><!--/if:release.pending-->
    <ul class="pola">${pola}</ul>
    <p class="dalej-1"><a class="przycisk" href="sprawdz-projekt.html" data-cta="raport-kontrola-sprawdz">Sprawdź swój projekt</a></p>
  </section>
  <div class="drugi"><h2 id="drugi-h">Drugi przykład: wniosek o&nbsp;usunięcie danych</h2></div>
  </div>
  <section class="hero" aria-labelledby="r-h">
    <p class="kicker">Przykład do nauki: wymyślony sklep, atrapy usług</p>
    <h2 id="r-h"><span class="sklep">Przykładowy raport: ${esc(j.client)}</span><span class="otwarta">${znakOtwarta}Sprawa otwarta</span></h2>
    <p class="wstep"><span>Wniosek o usunięcie danych. ${zad(j.openCount)} czeka<span class="stan-m">, raport z ${esc(data(j.createdOn))}</span>.</span></p>
    <!--if:release.pending--><p class="uczciwie">Taki raport będzie <b>w następnej wersji</b>. Wersja {{release.current}} z npm pokazuje plan i wynik w terminalu i zgłasza kroki ręczne.</p><!--/if:release.pending-->
  </section>

  <section class="rzedy" aria-labelledby="dl-h">
    <h2 id="dl-h">Dlaczego otwarta, kto robi krok i do kiedy</h2>
    <p class="mala">Termin przy każdym kroku to ostatni dzień na odpowiedź osobie. Wszystkie ${zad(j.openCount)} ${/zadania$/.test(zad(j.openCount)) ? 'są' : 'jest'} w tych czterech wierszach.</p>
    <ol>${wiersze}</ol>
  </section>

  <i class="blok" aria-hidden="true"><i></i><i></i><i></i><i></i></i>
  <section class="dwie" aria-labelledby="zrobiono-h">
      <div class="zrobiono">
        <h2 id="zrobiono-h">Co zrobiono</h2>
        <div class="pozycje">${poSys(done)
          .map(
            ([s, a]) =>
              `<div><h3>${esc(s)}</h3><ul>${a.map((i) => `<li>${spoina(false)}<b>${esc(i.label)}</b><span>${esc(i.text)}</span></li>`).join('')}</ul></div>`,
          )
          .join('')}</div>
      </div>
      <div class="zostalo">
        <h2 id="zostalo-h">Co zostało i dlaczego</h2>
        <div class="pozycje">${poSys([...kept, ...todo])
          .map(
            ([s, a]) =>
              `<div><h3>${esc(s)}</h3><ul>${a
                .map((i) => {
                  const d = i.status === 'kept' ? decyzja(i) : null;
                  return `<li>${d ? '' : spoina(true)}<b>${esc(i.label)}</b><span>${esc(i.text)}${d ? ` Decyzja: ${esc(d.by)}, ${esc(data(d.on))}.` : ''}</span></li>`;
                })
                .join('')}</ul></div>`,
          )
          .join('')}</div>
      </div>
  </section>

  <section class="niesprawdzono" aria-labelledby="nie-h">
    <h2 id="nie-h">Czego nie sprawdzono</h2>
    <ul>${j.scope.notChecked.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>
    <p class="p mala" style="margin-top:1rem">Sprawdzono: ${esc(lista(j.scope.checked))}.</p>
    <p class="linki">
      <a href="zalacznik-techniczny.html" data-cta="raport-zalacznik">Załącznik techniczny</a>
      <a href="przyklad/index.html" data-cta="raport-historia">Cała historia sprawy</a>
    </p>
  </section>

  <section class="koniec" aria-labelledby="k-h">
    <div>
      <h2 id="k-h">Co dalej?</h2>
      <p class="p">Przeczytaj cały raport z tego przykładu. Albo sprawdź swój sklep: jedno polecenie pokaże pola, które wyglądają na dane osobowe, i niczego nie zmieni w projekcie.</p>
      <p class="plyta">
        <a href="raport-dla-klienta.html" data-cta="raport-pelny">Pełny raport dla klienta</a>
        <a href="sprawdz-projekt.html" data-cta="raport-sprawdz">Sprawdź swój projekt</a>
      </p>
    </div>
  </section>
  </div>
</main>
${stopka()}
</body>
</html>
`;
}

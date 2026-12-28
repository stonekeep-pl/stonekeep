// Przykładowy raport: Sklep Wisła. Funkcja czysta: JSON raportu dla klienta (przyklad/raport/raport-dla-klienta.json)
// na wejściu, gotowy szablon HTML na wyjściu (render.mjs wypełnia {{...}} i <!--if:...-->). Żadna liczba ani data
// nie jest wpisana ręcznie: liczby i terminy pochodzą z JSON-a, a zgodność sum jest sprawdzana (wyjątek przy rozjeździe).
import { esc, glowa, naglowek, okruchy, stopka, styl } from './wspolne.mjs';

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
  const wiersze = P.map((g) => {
    const m = new Map();
    g.zadania.forEach((t) => {
      const klucz = `${t.owner}|${t.due}`;
      m.set(klucz, [...(m.get(klucz) ?? []), t]);
    });
    const linie = [...m].map(([klucz, ts]) => {
      const [owner, due] = klucz.split('|');
      return `<td data-e="Kto">${esc(cap(owner))}</td><td data-e="Krok">${esc([...new Set(ts.map((t) => krok(t.text)))].join(', '))}</td><td data-e="Do kiedy">do ${esc(data(due))}</td>`;
    });
    const pelne = `<details class="pelne"><summary>Pełne brzmienie (${zad(g.zadania.length)})</summary><ul>${g.zadania.map((t) => `<li>${esc(t.text.replace(/^Sprawa: /, ''))}</li>`).join('')}</ul></details>`;
    return `<tbody>${linie
      .map((l, i) => `<tr>${i === 0 ? `<th scope="rowgroup" rowspan="${linie.length}">${esc(g.zdanie)}${pelne}</th>` : ''}${l}</tr>`)
      .join('\n')}</tbody>`;
  }).join('\n');

  // pole bez wpisu stoi pierwsze; pola z wpisem to zwykłe wiersze, pod nimi prawdziwy wynik polecenia
  const pola = k.pola
    .map(
      (p) =>
        `<tr${p.brak ? ' class="zle"' : ''}><th scope="row">${p.co.replace('e-mail', '<span class="nb">e-mail</span>')}</th><td><code>${esc(p.pole)}</code></td><td>${p.brak ? `<strong class="brak">${p.napis}</strong>` : p.napis}</td></tr>`,
    )
    .join('\n');
  const pozycje = (a, dopisz = () => '') =>
    poSys(a)
      .map(
        ([s, x]) =>
          `<tbody><tr class="g"><th colspan="2" scope="rowgroup">${esc(s)}</th></tr>${x.map((i) => `<tr><th scope="row">${esc(i.label)}</th><td>${esc(i.text)}${dopisz(i)}</td></tr>`).join('')}</tbody>`,
      )
      .join('\n');

  return `${glowa({
    tytul: 'Przykładowy raport o danych osobowych w projekcie · Stonekeep',
    opis: 'Wymyślony sklep: jedno pole bez wpisu w mapie danych i wniosek o usunięcie, który czeka na decyzje ludzi. Tu widać, co jest w raporcie.',
    sciezka: 'raport-przykladowy.html',
  })}${styl('raport')}
</head>
<body>
${naglowek()}
<main id="tresc">
  <section class="czesc otwarcie" aria-labelledby="k1-h">
    <div class="zdanie">
      ${okruchy('Przykładowy raport')}
      <h1 id="k1-h">Jedno pole bez wpisu w mapie</h1>
      <p class="lead">Przykładowy raport z kontroli, na wymyślonym projekcie</p>
      <p>Tak wygląda porównanie schematu z kodu z mapą danych.</p>
      <p class="przyciski"><a class="przycisk glowny" href="sprawdz-projekt.html" data-cta="raport-kontrola-sprawdz">Sprawdź swój projekt</a></p>
      <!--if:release.pending--><p class="mala">Wersja {{release.current}} pokazuje wynik w terminalu, czyli w oknie poleceń.</p><!--/if:release.pending-->
    </div>
    <div class="obok">
      <table class="t pola">
        <caption class="sr">Pola z danymi osobowymi w kodzie i ich wpis w mapie danych</caption>
        <thead><tr><th scope="col">Dane</th><th scope="col">Pole</th><th scope="col">Mapa danych</th></tr></thead>
        <tbody>
${pola}
        </tbody>
      </table>
      <pre class="zapisek" tabindex="0" aria-label="Wynik polecenia check"><span class="cicho">$ ${esc(k.polecenie)}</span>
${k.linie.map(wiersz).join('\n')}
<span class="cicho">kod wyjścia ${k.kod}</span></pre>
    </div>
  </section>

  <section class="czesc szara" aria-labelledby="drugi-h">
    <div class="zdanie">
      <h2 id="drugi-h">Drugi przykład: wniosek o&nbsp;usunięcie danych</h2>
      <p>Przykład do nauki: wymyślony sklep, atrapy usług</p>
      <!--if:release.pending--><p class="mala">Taki raport będzie <b>w następnej wersji</b>. Wersja {{release.current}} z npm pokazuje plan i wynik w terminalu i zgłasza kroki ręczne.</p><!--/if:release.pending-->
      <p class="przyciski"><a class="przycisk" href="raport-dla-klienta.html" data-cta="raport-pelny-gora">Pełny raport dla klienta</a></p>
    </div>
    <div class="kartka sprawa">
      <h3>Przykładowy raport: ${esc(j.client)}</h3>
      <p class="gdzie czeka"><b>Sprawa otwarta.</b> Wniosek o usunięcie danych. ${zad(j.openCount)} czeka, raport z ${esc(data(j.createdOn))}.</p>
      <h3 id="dl-h">Dlaczego otwarta, kto robi krok i do kiedy</h3>
      <p class="mala">Termin przy każdym kroku to ostatni dzień na odpowiedź osobie. Wszystkie ${zad(j.openCount)} ${/zadania$/.test(zad(j.openCount)) ? 'są' : 'jest'} w tych czterech wierszach.</p>
      <table class="t slowa czemu" aria-labelledby="dl-h">
        <thead><tr><th scope="col">Dlaczego otwarta</th><th scope="col">Kto</th><th scope="col">Krok</th><th scope="col">Do kiedy</th></tr></thead>
${wiersze}
      </table>
    </div>
  </section>

  <section class="czesc" aria-labelledby="zrobiono-h">
    <div class="zdanie"><h2 id="zrobiono-h">Co zrobiono</h2></div>
    <table class="t pozycje" aria-labelledby="zrobiono-h">${pozycje(done)}</table>
  </section>
  <section class="czesc" aria-labelledby="zostalo-h">
    <div class="zdanie"><h2 id="zostalo-h">Co zostało i dlaczego</h2></div>
    <table class="t pozycje" aria-labelledby="zostalo-h">${pozycje([...kept, ...todo], (i) => {
      const d = i.status === 'kept' ? decyzja(i) : null;
      return d ? ` Decyzja: ${esc(d.by)}, ${esc(data(d.on))}.` : '';
    })}</table>
  </section>
  <section class="czesc" aria-labelledby="nie-h">
    <div class="zdanie">
      <h2 id="nie-h">Czego nie sprawdzono</h2>
      <p class="mala">Sprawdzono: ${esc(lista(j.scope.checked))}.</p>
    </div>
    <ul class="spis">${j.scope.notChecked.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>
  </section>
  <section class="czesc szara" aria-labelledby="k-h">
    <div class="zdanie"><h2 id="k-h">Co dalej?</h2></div>
    <div class="obok">
      <p>Można przeczytać cały raport z tego przykładu. Albo sprawdzić własny sklep: jedno polecenie pokaże pola, które wyglądają na dane osobowe, i niczego nie zmieni w projekcie.</p>
      <p class="przyciski">
        <a class="przycisk glowny" href="raport-dla-klienta.html" data-cta="raport-pelny">Pełny raport dla klienta</a>
        <a class="przycisk" href="sprawdz-projekt.html" data-cta="raport-sprawdz">Sprawdź swój projekt</a>
      </p>
      <p>
        <a href="zalacznik-techniczny.html" data-cta="raport-zalacznik">Załącznik techniczny</a> ·
        <a href="przyklad/index.html" data-cta="raport-historia">Cała historia sprawy</a>
      </p>
    </div>
  </section>
</main>
${stopka()}
</body>
</html>
`;
}

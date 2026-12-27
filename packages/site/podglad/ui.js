/* global __ROBOTNIK__ */
// The page itself: picks files, talks to the worker and writes its answers as text. Nothing from a file
// is ever parsed as HTML: every element is made here and filled with text nodes.
import { BLEDY, ODMOWY, RAPORT, WRAZLIWE, kategoria } from './zdania.js';

const CZAS_MS = 20_000;
const NAZW = 200_000;
const PLIKOW_RAPORTU = 40;
const $ = (id) => document.getElementById(id);

/** el('p.mala', 'text', child, ...): strings become text nodes, false and null are left out. */
function el(opis, ...dzieci) {
  const [znacznik, ...klasy] = opis.split('.');
  const e = document.createElement(znacznik);
  if (klasy.length > 0) e.className = klasy.join(' ');
  e.append(...dzieci.filter((d) => d !== null && d !== undefined && d !== false));
  return e;
}
const lista = (wiersze) =>
  el('ul.lista', ...wiersze.map((w) => el('li', ...w.map((k) => el('span', k)))));
const prosta = (wiersze) => el('ul.lista.prosta', ...wiersze.map((w) => el('li', w)));
const powiedz = (t) => {
  $('status').textContent = t;
};
const liczba = (n, jedno, dwa, piec) => {
  const d = n % 10;
  const s = n % 100;
  return `${n} ${n === 1 ? jedno : d >= 2 && d <= 4 && !(s >= 12 && s <= 14) ? dwa : piec}`;
};
const PLIKI = ['plik', 'pliki', 'plików'];
const POLA = ['pole', 'pola', 'pól'];
const WYGLADA = ['wygląda', 'wyglądają', 'wygląda'];
const DATA = new Intl.DateTimeFormat('pl-PL', {
  day: 'numeric',
  month: 'long',
  year: 'numeric',
  timeZone: 'UTC',
});
const dzien = (iso) => DATA.format(new Date(`${iso}T00:00:00Z`));
/** A date in words, any other text as it is. */
const kiedy = (t) => (/^\d{4}-\d{2}-\d{2}$/.test(t) ? dzien(t) : t);
const dzisiaj = () => {
  const d = new Date();
  const dwa = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${dwa(d.getMonth() + 1)}-${dwa(d.getDate())}`;
};

/** Shows a state in the place of the previous one and moves the focus to its heading. */
function pokaz(gdzie, naglowek, ...tresc) {
  const h = el('h3', naglowek);
  h.tabIndex = -1;
  gdzie.replaceChildren(el('div.stan', h, ...tresc));
  h.focus({ preventScroll: true });
  h.scrollIntoView({ block: 'start' });
  powiedz(naglowek);
}
/** What happened, what it changed, what to do next. */
function trzyCzesci({ co, stan, dalej }) {
  const e = el('div.czesci', el('p', co), el('p', stan), el('p', dalej));
  e.setAttribute('role', 'alert');
  return e;
}
const pokazBlad = (gdzie, blad, ...reszta) =>
  pokaz(gdzie, 'Nie ma wyniku', trzyCzesci(BLEDY[blad]), ...reszta);

function przycisk(tekst, robi, glowny = false) {
  const b = el(glowny ? 'button.przycisk' : 'button.przycisk.drugi', tekst);
  b.type = 'button';
  b.addEventListener('click', robi);
  return b;
}

// --- worker ---------------------------------------------------------------------------------------
let robotnik;
const adres = URL.createObjectURL(new Blob([__ROBOTNIK__], { type: 'text/javascript' }));
/** One task at a time. A task over the limit is stopped together with the worker. */
function zadanie(typ, dane, przenies = []) {
  robotnik ??= new Worker(adres);
  const w = robotnik;
  return new Promise((ok, zle) => {
    const porzuc = (powod) => {
      clearTimeout(zegar);
      w.terminate();
      if (robotnik === w) robotnik = undefined;
      zle(new Error(powod));
    };
    const zegar = setTimeout(() => porzuc('czas'), CZAS_MS);
    w.onmessage = ({ data }) => {
      if (!data.ok) return porzuc('padl');
      clearTimeout(zegar);
      return ok(data.wynik);
    };
    w.onerror = () => porzuc('padl');
    w.postMessage({ typ, ...dane }, przenies);
  });
}
const powod = (blad) => (Object.hasOwn(BLEDY, blad?.message) ? blad.message : 'padl');

// --- picking files --------------------------------------------------------------------------------
/** Paths relative to the picked folder: its own name says nothing about the project. */
const zPola = (pole) =>
  [...pole.files].map((plik) => {
    const p = plik.webkitRelativePath;
    return {
      plik,
      rozmiar: plik.size,
      sciezka: p ? p.split('/').slice(1).join('/') : plik.name,
      wskazany: !p,
    };
  });

async function zUpuszczenia(zdarzenie) {
  const wpisy = [...zdarzenie.dataTransfer.items]
    .map((i) => i.webkitGetAsEntry?.())
    .filter(Boolean);
  const out = [];
  const idz = async (wpis, sciezka, wskazany) => {
    if (out.length > NAZW) return;
    if (wpis.isFile) {
      const plik = await new Promise((ok, zle) => wpis.file(ok, zle));
      out.push({ sciezka, plik, rozmiar: plik.size, wskazany });
      return;
    }
    const czytnik = wpis.createReader();
    for (;;) {
      const czesc = await new Promise((ok, zle) => czytnik.readEntries(ok, zle));
      if (czesc.length === 0) return;
      for (const d of czesc) await idz(d, sciezka ? `${sciezka}/${d.name}` : d.name, false);
    }
  };
  const jedenFolder = wpisy.length === 1 && wpisy[0].isDirectory;
  for (const w of wpisy) await idz(w, jedenFolder ? '' : w.name, w.isFile);
  return out;
}

const bezTresci = (pliki) =>
  pliki.map(({ sciezka, rozmiar, wskazany }) => ({ sciezka, rozmiar, wskazany }));
async function otworz(pliki) {
  try {
    return await Promise.all(
      pliki.map(async (p) => ({
        path: p.sciezka,
        bytes: new Uint8Array(await p.plik.arrayBuffer()),
      })),
    );
  } catch {
    throw new Error('odczyt');
  }
}
const bufory = (dane) => dane.map((d) => d.bytes.buffer);

// --- schema files ---------------------------------------------------------------------------------
const odmowyJako = (odmowy) =>
  el(
    'div',
    ...odmowy.map((o) =>
      el(
        'details',
        el('summary', `Nie otwieram: ${o.ile}. Powód: ${ODMOWY[o.powod]}`),
        prosta([
          ...o.przyklady.map((p) => el('code', p)),
          ...(o.ile > o.przyklady.length ? [`i jeszcze ${o.ile - o.przyklady.length}`] : []),
        ]),
      ),
    ),
  );

async function schemat(pliki) {
  const gdzie = $('s-wynik');
  if (pliki.length === 0) return;
  if (pliki.length > NAZW) {
    pokazBlad(gdzie, 'duzoNazw');
    return;
  }
  const p = await zadanie('plan', { pliki: bezTresci(pliki) });
  const wybrane = p.czytaj.map((i) => pliki[i]);
  if (wybrane.length === 0) {
    pokazBlad(gdzie, 'nic', odmowyJako(p.odmowy));
    return;
  }
  const tak = przycisk(
    'Przeczytaj te pliki',
    async () => {
      tak.disabled = true;
      tak.textContent = 'Czytam pliki';
      powiedz('Czytam pliki');
      await bezpiecznie(gdzie, () => czytajSchemat(gdzie, wybrane, p.odmowy));
    },
    true,
  );
  pokaz(
    gdzie,
    `Przeczytam ${liczba(wybrane.length, ...PLIKI)}`,
    el(
      'p.mala',
      `Razem ${Math.max(1, Math.round(p.bajty / 1024))} kB. Na razie żadnego z nich nie otworzono.`,
    ),
    el(
      'details',
      el('summary', 'Pokaż listę'),
      prosta([
        ...wybrane.slice(0, 300).map((x) => el('code', x.sciezka)),
        ...(wybrane.length > 300 ? [`i jeszcze ${wybrane.length - 300}`] : []),
      ]),
    ),
    odmowyJako(p.odmowy),
    el('div.rzad', tak),
  );
}

async function czytajSchemat(gdzie, pliki, odmowy) {
  const dane = await otworz(pliki);
  const a = await zadanie('schemat', { pliki: dane, odmowy, dzien: dzisiaj() }, bufory(dane));
  if (a.ustawienia) pokazBlad(gdzie, 'ustawienia');
  else if (a.nothingRead) pokazPuste(gdzie, a);
  else pokazWynik(gdzie, a);
}

const miejsce = (f) => el('code', `${f.location.file}:${f.location.line}`);
const wierszPola = (a, f, nowe) => [
  el('span', el('code.zn', f.id), nowe && ' ', nowe && el('span.plakietka', 'nowe')),
  el('span', kategoria(f.category), el('small', a.powody[f.id])),
  miejsce(f),
];
const DUZO = 300;
/** A long list shows its start and says how much is left; the saved file has all of it. */
const ucieta = (wiersze, wiersz) => [
  lista(wiersze.slice(0, DUZO).map(wiersz)),
  wiersze.length > DUZO &&
    el('p', `i jeszcze ${wiersze.length - DUZO}. Wszystkie są w pliku z wynikiem.`),
];

/** Neither found nor harmless: the name cannot say what is inside. */
const sprawdzSam = (a) =>
  a.pytania.length > 0 &&
  el(
    'div',
    el('h3', `Sprawdź sam: ${a.pytania.length}`),
    el(
      'p',
      'Nazwa tych pól nie rozstrzyga, co w nich jest. Nie liczą się jako znalezione i niczego nie blokują. Zapytaj programistę, co tam trafia.',
    ),
    ...ucieta(a.pytania, (f) => [el('code', f.id), f.pytanie, miejsce(f)]),
  );

function zapisz(nazwa, typ, tresc) {
  const url = URL.createObjectURL(new Blob([tresc], { type: typ }));
  const a = el('a');
  a.href = url;
  a.download = nazwa;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
  powiedz(`Zapisano plik ${nazwa} w folderze pobranych`);
}

const czegoNie = (a) =>
  el(
    'div',
    el('h3', 'Czego nie sprawdzono'),
    prosta([...a.niesprawdzone, ...a.warnings]),
    a.others.length > 0 &&
      el(
        'details',
        el(
          'summary',
          `Pozostałe pola, o które program nie pyta: ${a.others.length}. Ocenił je tylko po nazwie, więc przejrzyj je sam`,
        ),
        prosta([
          ...a.others.slice(0, 500).map((x) => el('code', x)),
          ...(a.others.length > 500 ? [`i jeszcze ${a.others.length - 500}`] : []),
        ]),
      ),
  );

/** Schemas among the files that the program reads and this page does not. Said above the result. */
const tylkoProgram = (a) =>
  a.tylkoProgram.length > 0 &&
  el(
    'div.uwaga.zle',
    el('p', el('b', `Są tu schematy, których ta strona nie czyta: ${a.tylkoProgram.length}.`)),
    el(
      'p',
      'Schematy w PHP i Pythonie, Drizzle i Mongoose czyta program: ',
      el('code', 'stonekeep scan'),
      '. Ich pól nie ma w wyniku, nazwy plików są niżej.',
    ),
  );

function pokazPuste(gdzie, a) {
  const t = a.tylkoProgram.length > 0;
  pokaz(
    gdzie,
    t
      ? 'Nie ma wyniku: tych plików ta strona nie czyta'
      : 'Nie ma wyniku: w tych plikach nie ma żadnej tabeli',
    tylkoProgram(a),
    el(
      'div.uwaga',
      el('p', `To nie znaczy, że projekt nie ma danych osobowych. ${t ? 'Ta strona niczego nie sprawdziła' : 'Nie było czego sprawdzić'}.`),
      !t && el(
        'p',
        'Najczęstsze powody: zły folder, kopia danych zamiast opisu tabel albo format, którego ta strona nie zna, na przykład dbt, walidator MongoDB, Rails lub Hibernate.',
      ),
      !t && el('p', 'Poproś programistę o sam schemat w pliku .sql i wskaż go tutaj.'),
    ),
    czegoNie(a),
  );
}

function zmianyJako(z) {
  if (!z) return false;
  const ile = z.added.length + z.gone.length + z.recategorised.length;
  return el(
    'div',
    el(
      'h3',
      ile === 0 ? 'Spis pól jest taki jak w zapisanej mapie' : `Zmiany od zapisanej mapy: ${ile}`,
    ),
    ile > 0 &&
      prosta([
        ...(z.added.length > 0
          ? [`Nowe pola: ${z.added.length}. Są niżej, z oznaczeniem „nowe”.`]
          : []),
        ...z.gone.map((f) => el('span', 'Nie ma już pola ', el('code', f.id))),
        ...z.recategorised.map((c) =>
          el(
            'span',
            'Inny rodzaj danych: ',
            el('code', c.id),
            `, było: ${kategoria(c.before)}, jest: ${kategoria(c.after)}`,
          ),
        ),
      ]),
  );
}

function wszystkiePola(a) {
  const nowe = new Set((a.changes?.added ?? []).map((f) => f.id));
  const grupy = new Map();
  for (const f of a.fields) grupy.set(f.category, [...(grupy.get(f.category) ?? []), f]);
  const wazne = (k) => Number(WRAZLIWE.has(k));
  return el(
    'details',
    el('summary', `Wszystkie znalezione pola: ${a.fields.length}`),
    ...[...grupy]
      .sort(([x], [y]) => wazne(y) - wazne(x))
      .flatMap(([k, pola]) => [
        el('h3', `${kategoria(k)}: ${pola.length}`),
        ...ucieta(pola, (f) => wierszPola(a, f, nowe.has(f.id))),
      ]),
  );
}

function przekazDalej(a) {
  const tekst = el('textarea', a.tekst);
  tekst.id = 's-tekst';
  tekst.readOnly = true;
  const etykieta = el('label.pole', 'Wiadomość do programisty');
  etykieta.htmlFor = tekst.id;
  const kopiuj = przycisk('Kopiuj wiadomość', async () => {
    try {
      await navigator.clipboard.writeText(a.tekst);
      kopiuj.textContent = 'Skopiowano';
      powiedz('Skopiowano wiadomość');
    } catch {
      tekst.select();
      kopiuj.textContent = 'Zaznaczono: naciśnij Ctrl+C';
      powiedz('Tekst jest zaznaczony. Naciśnij Ctrl+C.');
    }
  });
  return el(
    'div',
    el('h3', 'Przekaż dalej'),
    el(
      'p',
      'Plik z wynikiem otworzy każdy, w dowolnej przeglądarce. Są w nim nazwy pól i plików, bez danych klientów. Mapę zachowaj: wskazana razem ze schematem następnym razem pokaże, co się zmieniło.',
    ),
    el(
      'div.rzad',
      przycisk(
        'Zapisz wynik do przekazania',
        () => zapisz(`stonekeep-wynik-${dzisiaj()}.html`, 'text/html', a.plik),
        true,
      ),
      przycisk('Zapisz mapę danych', () =>
        zapisz('stonekeep-datamap.json', 'application/json', a.dataMap),
      ),
    ),
    etykieta,
    tekst,
    el('div.rzad', kopiuj),
  );
}

function pokazWynik(gdzie, a) {
  const nic = a.fields.length === 0;
  pokaz(
    gdzie,
    (nic
      ? 'Żadna nazwa pola nie wygląda na dane osobowe'
      : `Na dane osobowe ${liczba(a.fields.length, ...WYGLADA).replace(/^\d+ /, '')} ${liczba(a.fields.length, ...POLA)}`) +
      (a.niewiadome && `, ${a.niewiadome}`),
    el(
      'p',
      `Odczytano ${liczba(a.filesScanned, ...PLIKI)} i ${liczba(a.schemaFieldCount, ...POLA)}.`,
    ),
    nic &&
      el(
        'div.uwaga',
        el(
          'p',
          'To nie znaczy, że ich tam nie ma. Program zna tylko nazwy pól. Przejrzyj listę niżej i zapytaj, co trafia do każdego z nich.',
        ),
      ),
    tylkoProgram(a),
    a.incomplete.length > 0 &&
      el(
        'div.uwaga.zle',
        el('p', el('b', `Wynik jest niepełny. Nie odczytano: ${a.incomplete.length}.`)),
        el(
          'p',
          'Nazwy tych plików są niżej, w części „Czego nie sprawdzono”. Poproś programistę o ich poprawienie.',
        ),
      ),
    zmianyJako(a.changes),
    a.decyzje.length > 0 &&
      el(
        'div',
        el('h3', `Wymaga decyzji: ${a.decyzje.length}`),
        el(
          'p',
          'Przy każdym z tych pól ustalcie: po co je zbieracie, kto za nie odpowiada i czy można z niego zrezygnować.',
        ),
        ...ucieta(a.decyzje, (f) => wierszPola(a, f, f.nowe)),
      ),
    !nic && wszystkiePola(a),
    sprawdzSam(a),
    czegoNie(a),
    przekazDalej(a),
  );
}

// --- report ---------------------------------------------------------------------------------------
const PROBLEM = {
  missing_file: 'brakuje pliku',
  changed_file: 'zmieniono plik',
  extra_file: 'plik spoza raportu',
  unsafe_path: 'niedozwolona nazwa',
  unsupported_version: 'nieznana wersja',
  invalid_manifest: 'uszkodzony spis plików',
  mixed_projects: 'pliki z różnych projektów',
  mixed_reports: 'pliki z różnych raportów',
};
const STATUS = {
  done: 'Zrobione',
  kept: 'Zachowane',
  not_done: 'Nie wykonano',
  to_complete: 'Do uzupełnienia',
};
const odmowa = (gdzie, klucz, sciezki = []) =>
  pokaz(
    gdzie,
    'Tego raportu nie pokazujemy',
    trzyCzesci(RAPORT[klucz]),
    sciezki.length > 0 && prosta(sciezki.slice(0, 20).map((x) => el('code', x))),
  );

async function raport(pliki) {
  const gdzie = $('r-wynik');
  if (pliki.length === 0) return;
  const suma = $('r-suma')
    .value.trim()
    .toLowerCase()
    .replace(/^sha-?256:\s*/, '');
  if (suma && !/^[0-9a-f]{64}$/.test(suma)) {
    odmowa(gdzie, 'suma');
    return;
  }
  const zle =
    pliki.length > PLIKOW_RAPORTU
      ? pliki.map((p) => p.sciezka)
      : await zadanie('nazwyRaportu', { pliki: bezTresci(pliki) });
  if (zle.length > 0) {
    odmowa(gdzie, 'nazwy', zle);
    return;
  }
  const dane = await otworz(pliki);
  const w = await zadanie('raport', { pliki: dane, suma }, bufory(dane));
  if (Object.hasOwn(RAPORT, w.stan)) odmowa(gdzie, w.stan);
  else if (w.stan === 'zmieniony') pokazZmieniony(gdzie, w);
  else pokazZgodny(gdzie, w);
}

function stanSprawy(r) {
  if (r.simulation) return 'Przykład albo próba, nie dokument wykonania.';
  if (r.openCount > 0) return 'Sprawa nadal otwarta.';
  return r.state === 'closed'
    ? 'Sprawa zamknięta.'
    : 'Sprawa zamknięta, ale nie wykonano wszystkiego.';
}

const STAN_ZMIANY = {
  incomplete: 'Raport jest niepełny',
  to_decide: 'Do decyzji',
  decided: 'Każda zmiana w spisie ma zapisaną decyzję',
  no_change: 'Spis danych osobowych się nie zmienił',
};
function decyzja(d) {
  const komu =
    d.recipients === null
      ? ''
      : d.recipients.length === 0
        ? ' Nikt inny ich nie dostaje.'
        : ` Dostają je: ${d.recipients.join(', ')}.`;
  return `${d.purpose}. Odpowiada: ${d.owner}.${komu} ${d.on ? `Zapisano ${dzien(d.on)}.` : 'Decyzja jeszcze niezatwierdzona w projekcie.'}${d.reviewBy ? ` Sprawdzić ponownie do ${dzien(d.reviewBy)}.` : ''}`;
}
/** A change of the schema: no case, so nothing here is open or closed. */
function trescZmiany(r) {
  const wiersz = (f, opis, jest = true) => [
    el(
      'span',
      el(jest ? 'code.zn' : 'code', f.name),
      el('br'),
      f.table ? `${f.table}: ${f.what}` : f.what,
    ),
    opis,
    el('code', `${f.file}:${f.line}`),
  ];
  const czekaja = r.added.filter((f) => !f.decision);
  const gotowe = r.added.filter((f) => f.decision);
  const pytania = r.other.filter((o) => o.question);
  const reszta = r.other.filter((o) => !o.question);
  return el(
    'div',
    el(
      'h3',
      `${STAN_ZMIANY[r.state]}${r.state === 'to_decide' ? `: ${r.openCount}` : ''}${r.toCheck.total > 0 ? `. Nierozpoznane pola: ${r.toCheck.total}` : ''}`,
    ),
    el('p', 'Ten raport nie czyta kodu.'),
    r.simulation && el('p.uwaga', 'Przykład albo próba, nie prawdziwa zmiana.'),
    el(
      'p',
      `${r.client}, projekt ${r.project}${r.reference ? `, zmiana ${r.reference}` : ''}. Raport z ${dzien(r.createdOn)}, porównanie z wersją ${r.comparedWith.label}${r.comparedWith.on ? ` z ${dzien(r.comparedWith.on)}` : ''}.`,
    ),
    r.firstList && el('p', 'To pierwszy spis danych w tym projekcie, a nie lista zmian.'),
    r.gaps.length > 0 &&
      el('div.uwaga.zle', el('p', el('b', 'Czego brakuje w tym raporcie')), prosta(r.gaps)),
    czekaja.length + pytania.length > 0 &&
      el(
        'div',
        el('h3', `Co wymaga decyzji: ${r.openCount}`),
        czekaja.length > 0 &&
          lista(czekaja.map((f) => wiersz(f, 'Po co są te dane i kto za nie odpowiada?'))),
        pytania.length > 0 &&
          prosta(pytania.map((o) => el('span', `${o.text}. `, el('b', o.question)))),
        el(
          'p',
          'Odpowiedz osobie, która przysłała raport. Programista zapisze odpowiedź, a następny raport ją pokaże. Samo otwarcie raportu nie jest zgodą.',
        ),
      ),
    gotowe.length > 0 &&
      el(
        'div',
        el('h3', `Nowe dane z decyzją: ${gotowe.length}`),
        lista(gotowe.map((f) => wiersz(f, decyzja(f.decision)))),
      ),
    r.removed.length > 0 &&
      el(
        'div',
        el('h3', `Zniknęły z projektu: ${r.removed.length}`),
        el(
          'p',
          'To nie znaczy, że usunięto dane zapisane wcześniej: zapytaj, co się z nimi stało.',
        ),
        lista(r.removed.map((f) => wiersz(f, '', false))),
      ),
    reszta.length > 0 && el('div', el('h3', 'Inne zmiany'), prosta(reszta.map((o) => o.text))),
    r.toCheck.total > 0 &&
      el(
        'div',
        el('h3', `Sprawdź sam: ${r.toCheck.total}`),
        el(
          'p',
          'Nazwa tych pól nie rozstrzyga, co w nich jest. Lista obejmuje cały projekt, nie tylko tę zmianę, i niczego nie blokuje.',
        ),
        lista(
          r.toCheck.fields.map((f) => [
            el('code', f.name),
            f.why,
            el('code', `${f.file}:${f.line}`),
          ]),
        ),
      ),
    el('h3', 'Czego nie sprawdzono'),
    prosta([
      ...r.notRead.places.map(
        (n) => `${n.file}${n.line === null ? '' : `, wiersz ${n.line}`}: ${n.what}`,
      ),
      ...r.scope.notChecked,
    ]),
  );
}

const tresc = (r) => (r.kind === 'change' ? trescZmiany(r) : trescRaportu(r));
function trescRaportu(r) {
  return el(
    'div',
    el('h3', stanSprawy(r), r.openCount > 0 && ` Do zrobienia: ${r.openCount}.`),
    el(
      'p',
      `${r.client}, projekt ${r.project}, sprawa ${r.caseNumber}. Raport z ${dzien(r.createdOn)}.`,
    ),
    r.nextDate &&
      el('p', el('b', `Najbliższy termin: ${dzien(r.nextDate.on)}. `), r.nextDate.meaning),
    r.openTasks.length > 0 &&
      el(
        'div',
        el('h3', 'Co jest do zrobienia, kto i do kiedy'),
        lista(
          r.openTasks.map((x) => [x.text, x.owner, x.due ? `do ${dzien(x.due)}` : 'bez terminu']),
        ),
      ),
    r.results.length > 0 &&
      el(
        'div',
        el('h3', 'Czego dotyczy wniosek'),
        lista(r.results.map((x) => [x.right, x.result, x.reason ?? ''])),
      ),
    r.interim && el('p.uwaga', r.interim.text),
    el('h3', 'Co się zmieniło w danych'),
    r.changes.length > 0
      ? prosta(r.changes.map((c) => el('span', c.text, c.question && ` Pytanie: ${c.question}`)))
      : el(
          'p',
          r.changesCompared
            ? 'Od poprzedniego raportu nie zapisano zmian.'
            : 'Nie porównano z poprzednią wersją, więc nie wiadomo.',
        ),
    r.items.length > 0 &&
      el(
        'div',
        el('h3', 'Co zrobiono i co zostało'),
        lista(
          r.items.map((i) => [
            `${i.label} (${i.system})`,
            i.unknown ? 'Wynik nieznany' : STATUS[i.status],
            i.confirmation
              ? `${i.text} Potwierdza: ${i.confirmation.by}, ${kiedy(i.confirmation.on)}.`
              : i.text,
          ]),
        ),
      ),
    el('h3', 'Czego nie sprawdzono'),
    r.scope.notChecked.length > 0
      ? prosta(r.scope.notChecked)
      : el('p', 'Raport niczego tu nie wymienia. Zapytaj nadawcę.'),
  );
}

const granice = (w) =>
  el('details', el('summary', 'Czego ta kontrola nie dowodzi'), prosta(w.granice));
const innaStrona = (w) =>
  w.strona === 'inna' &&
  el(
    'div.uwaga.zle',
    el('p', el('b', 'Strona HTML z tego folderu nie odpowiada danym raportu.')),
    el(
      'p',
      'Mogła ją przygotować inna wersja programu albo ktoś ją zmienił. Czytaj raport tutaj, nie w tamtym pliku.',
    ),
  );

function pokazZmieniony(gdzie, w) {
  const mimo = przycisk('Pokaż mimo to', () => {
    const uwaga = el(
      'div.uwaga.zle',
      el('p', el('b', 'Poniższa treść mogła zostać zmieniona. Nie opieraj na niej decyzji.')),
    );
    uwaga.tabIndex = -1;
    mimo.parentElement.replaceWith(uwaga, tresc(w.raport));
    uwaga.focus();
    powiedz('Pokazano treść zmienionego raportu');
  });
  pokaz(
    gdzie,
    'Ten raport zmieniono po przygotowaniu',
    trzyCzesci({
      co: w.zSuma
        ? 'Raport nie zgadza się z podaną sumą albo ze spisem swoich plików.'
        : 'Pliki nie zgadzają się ze spisem zrobionym razem z raportem.',
      stan: 'Twoich plików nie zmieniono.',
      dalej:
        'Nie opieraj na nim decyzji. Poproś nadawcę o oryginalny folder i osobno o sumę kontrolną.',
    }),
    prosta(
      w.problemy.map((p) =>
        el('span', PROBLEM[p.code], p.path && ': ', p.path && el('code', p.path)),
      ),
    ),
    el('div.rzad', mimo),
    granice(w),
  );
}

function pokazZgodny(gdzie, w) {
  pokaz(
    gdzie,
    w.zSuma ? 'Raport jest taki jak w chwili przygotowania' : 'Pliki raportu pasują do siebie',
    el(
      'p',
      w.zSuma
        ? 'Zgadza się z podaną sumą. Ma to znaczenie, jeśli suma przyszła osobno, nie razem z folderem.'
        : 'Nie wiadomo jednak, kto go przygotował i czy ktoś nie podmienił całości. Poproś nadawcę o sumę kontrolną i wpisz ją wyżej.',
    ),
    innaStrona(w),
    tresc(w.raport),
    granice(w),
    el('p.mala', 'Suma tego raportu: ', el('code', w.suma)),
  );
}

// --- the two ways ---------------------------------------------------------------------------------
const DROGI = { schemat, raport };
const WYNIK = { schemat: 's-wynik', raport: 'r-wynik' };
async function bezpiecznie(gdzie, robi) {
  try {
    await robi();
  } catch (blad) {
    pokazBlad(gdzie, powod(blad));
  }
}
function wybierz(skupienie) {
  const zAdresu = location.hash.slice(1);
  if (zAdresu === 'tresc') return; // the skip link is not a choice
  const teraz = Object.hasOwn(DROGI, zAdresu) ? zAdresu : 'schemat';
  for (const d of Object.keys(DROGI)) $(d).hidden = d !== teraz;
  for (const a of document.querySelectorAll('[data-droga]')) {
    if (a.dataset.droga === teraz) a.setAttribute('aria-current', 'true');
    else a.removeAttribute('aria-current');
  }
  if (skupienie) $(`${teraz}-h`).focus();
}
const menu = $('menu');
addEventListener('keydown', (e) => {
  if (e.key !== 'Escape' || !menu.open) return;
  menu.open = false;
  menu.firstElementChild.focus();
});
addEventListener('hashchange', () => wybierz(true));
wybierz(false);

for (const pole of document.querySelectorAll('input[type=file]')) {
  const droga = pole.closest('section').id;
  if (pole.id.endsWith('folder') && !('webkitdirectory' in pole)) pole.parentElement.hidden = true;
  pole.addEventListener('change', () => {
    const pliki = zPola(pole);
    pole.value = ''; // the same folder can be picked again
    void bezpiecznie($(WYNIK[droga]), () => DROGI[droga](pliki));
  });
}
for (const droga of Object.keys(DROGI)) {
  const strefa = $(droga);
  strefa.addEventListener('dragover', () => strefa.classList.add('nad'));
  strefa.addEventListener('dragleave', () => strefa.classList.remove('nad'));
  strefa.addEventListener('drop', (e) => {
    strefa.classList.remove('nad');
    void bezpiecznie($(WYNIK[droga]), async () => {
      let pliki;
      try {
        pliki = await zUpuszczenia(e);
      } catch {
        throw new Error('odczyt');
      }
      await DROGI[droga](pliki);
    });
  });
}
// a file dropped beside the place must not open in the tab
for (const t of ['dragover', 'drop']) addEventListener(t, (e) => e.preventDefault());

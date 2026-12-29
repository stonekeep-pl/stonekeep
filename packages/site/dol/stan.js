/* Pamięć strony: co odwiedzający wybrał w jednej sekcji, widzą pozostałe sekcje.
 *
 * Zasady (sprawdza test/stan.test.mjs):
 *  - Pamięć jest zmienną tego widoku strony. Nie ma tu localStorage, sessionStorage, ciasteczek,
 *    IndexedDB, fetch, XMLHttpRequest, WebSocket ani sendBeacon.
 *  - Przyjmuje tylko wartości z listy dozwolonych. Dla formularza przyjmuje wyłącznie wartości
 *    logiczne (i listę identyfikatorów zakresu z listy). Napisu wpisanego w pole odrzuca.
 *  - Ślad zostawia tylko wybór odwiedzającego (zrodlo "uzytkownik"). Podpowiedź z powiązań
 *    nie jest jego wyborem i nie zostawia śladu.
 *  - Zmiany idą zdarzeniem "zmiana" (EventTarget). Opcjonalnie to samo zdarzenie
 *    "stonekeep:stan" na elemencie podanym jako opcja `cel` (np. document).
 */

export const POLA = ['users.pesel', 'users.email', 'users.full_name', 'orders.delivery_address'];
export const ETAPY = ['znajdz', 'wykonaj', 'slad'];
export const SPRAWY = ['nowe-pole', 'baza', 'stripe', 'payu', 'przelewy24', 'mailchimp-auth0', 'faktury', 'naruszenie'];
export const ZDARZENIA = ['alarm', 'stwierdzone', 'zakres', 'szkic', 'decyzja'];
export const OPERACJE = ['skan', 'instalacja', 'baza', 'ai', 'ai-offline'];
export const POLECENIA = [
  'init', 'porady', 'check', 'scan-dry', 'scan', 'dokumenty', 'ropa',
  'delete-plan', 'export', 'breach',
];
export const ZAKRES = ['wnioski', 'wycieki', 'dokumenty', 'rejestr', 'uslugi', 'zgody'];
export const POLA_FORMULARZA = ['imie', 'email', 'firma', 'zespol', 'wiadomosc', 'zgoda'];

const DOZWOLONE = {
  pole: POLA, etap: ETAPY, sprawa: SPRAWY, zdarzenie: ZDARZENIA, operacja: OPERACJE, polecenie: POLECENIA,
};
const POCZATEK = Object.freeze({
  pole: 'users.pesel', etap: 'znajdz', sprawa: 'nowe-pole', zdarzenie: 'stwierdzone', operacja: 'skan', polecenie: 'init',
});

/** Odcisk formularza: które części ma pokazać „wgłębienie”. Tylko z wartości logicznych. */
export function odcisk(f) {
  const c = [];
  for (const k of POLA_FORMULARZA) if (f[k] === true) c.push('p-' + k);
  for (const z of f.zakres) c.push('p-zakres-' + z);
  if (f.wyslano === true) c.push('p-wyslano');
  return c;
}

export function utworzStan({ cel } = {}) {
  const et = new EventTarget();
  let s = { ...POCZATEK };
  let wybrane = {}; // klucz -> true, gdy odwiedzający wybrał sam
  let slady = []; // [{klucz, wartosc}] w kolejności, bez powtórzeń tej samej pary
  let form = { imie: false, email: false, firma: false, zespol: false, wiadomosc: false, zgoda: false, zakres: [], wyslano: false };
  const odbiorcy = new Set();

  const kopia = () =>
    Object.freeze({
      ...s,
      wybrane: Object.freeze({ ...wybrane }),
      slady: Object.freeze(slady.map((x) => Object.freeze({ ...x }))),
      formularz: Object.freeze({ ...form, zakres: Object.freeze([...form.zakres]) }),
    });

  function oglos(klucz, wartosc, poprzednia, zrodlo) {
    const detail = { klucz, wartosc, poprzednia, zrodlo, stan: kopia() };
    et.dispatchEvent(new CustomEvent('zmiana', { detail }));
    if (cel && typeof cel.dispatchEvent === 'function') cel.dispatchEvent(new CustomEvent('stonekeep:stan', { detail }));
    for (const fn of odbiorcy) fn(detail);
  }

  return {
    pobierz: kopia,
    /** Ustaw wybór. zrodlo: "uzytkownik" (zostawia ślad) albo "powiazanie" (nie zostawia). */
    ustaw(klucz, wartosc, { zrodlo = 'uzytkownik' } = {}) {
      if (!Object.hasOwn(DOZWOLONE, klucz)) throw new RangeError('nieznany klucz: ' + klucz);
      if (!DOZWOLONE[klucz].includes(wartosc)) throw new RangeError(`niedozwolona wartość dla ${klucz}`);
      if (zrodlo !== 'uzytkownik' && zrodlo !== 'powiazanie') throw new RangeError('nieznane źródło');
      if (zrodlo === 'powiazanie' && wybrane[klucz]) return false; // odwiedzający już zdecydował
      const poprzednia = s[klucz];
      if (zrodlo === 'uzytkownik') {
        wybrane = { ...wybrane, [klucz]: true };
        if (!slady.some((x) => x.klucz === klucz && x.wartosc === wartosc)) slady = [...slady, { klucz, wartosc }];
      }
      if (poprzednia === wartosc && zrodlo === 'powiazanie') return false;
      s = { ...s, [klucz]: wartosc };
      oglos(klucz, wartosc, poprzednia, zrodlo);
      return true;
    },
    /** Tylko wartości logiczne i identyfikatory zakresu z listy. Inne typy są odrzucane z wyjątkiem. */
    ustawFormularz(zmiana) {
      const nowy = { ...form };
      for (const [k, v] of Object.entries(zmiana)) {
        if (k === 'zakres') {
          if (!Array.isArray(v) || !v.every((x) => ZAKRES.includes(x))) throw new TypeError('zakres: tylko identyfikatory z listy');
          nowy.zakres = [...new Set(v)];
        } else if (POLA_FORMULARZA.includes(k)) {
          if (typeof v !== 'boolean') throw new TypeError(`formularz.${k}: tylko wartość logiczna`);
          nowy[k] = v;
        } else throw new RangeError('nieznane pole formularza: ' + k);
      }
      const bylo = odcisk(form).join();
      form = nowy;
      if (bylo !== odcisk(form).join()) oglos('formularz', odcisk(form), null, 'uzytkownik');
    },
    /** Tylko po potwierdzeniu przez serwer (odpowiedź ok). Wywołanie bez potwierdzenia nic nie robi. */
    potwierdzWyslanie(odpowiedzOk) {
      if (odpowiedzOk !== true || form.wyslano) return false;
      form = { ...form, wyslano: true };
      oglos('wyslano', true, false, 'serwer');
      return true;
    },
    odcisk: () => odcisk(form),
    subskrybuj(fn) {
      odbiorcy.add(fn);
      return () => odbiorcy.delete(fn);
    },
    nasluchuj: (fn) => et.addEventListener('zmiana', fn),
    reset() {
      s = { ...POCZATEK }; wybrane = {}; slady = [];
      form = { imie: false, email: false, firma: false, zespol: false, wiadomosc: false, zgoda: false, zakres: [], wyslano: false };
      oglos('reset', null, null, 'uzytkownik');
    },
  };
}

/** Podpowiedzi z powiązań (dane/kto-co.json: powiazania). Zwraca, co sekcje mogą zaproponować. */
export function podpowiedzi(stan, p) {
  const sprawy = p.poleDoSprawy[stan.pole] ?? [];
  // etap „Wykonaj” prowadzi do sprawy o bazie albo, dla adresu dostawy, o zachowaniu wierszy; inne etapy do nowego pola
  const z_etapu = stan.etap === 'wykonaj' ? p.poleWykonajSprawa[stan.pole] ?? p.etapDoSprawy.wykonaj : p.etapDoSprawy[stan.etap];
  const sprawa = z_etapu && sprawy.includes(z_etapu) ? z_etapu : sprawy.includes(stan.sprawa) ? stan.sprawa : sprawy[0];
  const operacja = p.sprawaDoOperacji[sprawa];
  const polecenie = p.etapDoPolecenia[stan.etap];
  const naruszenie = p.poleDoZakresuNaruszenia[stan.pole];
  return { sprawy, sprawa, operacja, polecenie, operacjaPolecenie: p.operacjaDoPolecenia[stan.operacja], naruszenie };
}

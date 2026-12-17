/* Formularz: tylko wartości logiczne. Nie wysyła niczego i nie waliduje (robi to skrypt strony). */
import { ZAKRES } from './stan.js';
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const jest = (el) => !!el && el.value.trim().length > 0;
const mail = (v) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v.trim());
const TAK = (b) => (b ? 'tak' : 'nie');

export function formularz(stan, { komunikat, przyZmianie }) {
  const kor = $('[data-dol-formularz]') ?? $('#demo');
  const f = $('#demoForm');
  if (!kor || !f) return;
  function czytaj() {
    const b = {
      imie: jest($('#f-name')), email: mail($('#f-email')?.value ?? ''), firma: jest($('#f-company')),
      zespol: ($('input[name=size]:checked', f)?.value ?? 'Tylko ja') !== 'Tylko ja',
      wiadomosc: jest($('#f-msg')), zgoda: !!$('#f-consent')?.checked,
    };
    const zakres = $$('#scopeChips input:checked', f).map((c) => c.value).filter((v) => ZAKRES.includes(v));
    stan.ustawFormularz({ ...b, zakres });
    for (const [k, v] of Object.entries(b)) kor.dataset['p' + k[0].toUpperCase() + k.slice(1)] = TAK(v);
    for (const z of ZAKRES) kor.dataset['pZakres' + z[0].toUpperCase() + z.slice(1)] = TAK(zakres.includes(z));
    const komory = [b.imie, b.email, b.firma || b.zespol || zakres.length > 0 || b.wiadomosc, b.zgoda];
    komory.forEach((v, i) => kor.setAttribute('data-komora-' + (i + 1), TAK(v)));
    kor.dataset.komory = String(komory.filter(Boolean).length);
    przyZmianie();
  }
  f.addEventListener('input', czytaj);
  f.addEventListener('change', czytaj);
  czytaj();
  const potwierdz = () => {
    if (stan.potwierdzWyslanie(true)) {
      kor.dataset.wyslano = 'tak';
      document.documentElement.dataset.wyslano = 'tak';
      komunikat('Zgłoszenie wysłane.');
      przyZmianie();
    }
  };
  // dokładnie jak dziś: potwierdzenie to tylko gałąź res.ok (tytuł „Dziękujemy. Zgłoszenie dotarło.”)
  const gotowe = $('#formDone');
  if (gotowe) {
    const sprawdz = () => {
      if (!gotowe.hidden && ($('#formDoneTitle')?.textContent ?? '').trim() === 'Dziękujemy. Zgłoszenie dotarło.') potwierdz();
    };
    new MutationObserver(sprawdz).observe(gotowe, { attributes: true, childList: true, subtree: true, characterData: true });
  }
  document.addEventListener('stonekeep:wyslano', potwierdz);
  return { czytaj };
}

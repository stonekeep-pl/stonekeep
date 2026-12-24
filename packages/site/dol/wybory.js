/* Wybór: grupy radiowe, panele, pozycje opcji. Skrypt ustawia tylko data-* (i zdejmuje hidden z [data-js-tylko]). */
import { podpowiedzi } from './stan.js';
import { POWIAZANIA } from './powiazania.js';

const KLUCZE = ['pole', 'etap', 'sprawa', 'zdarzenie', 'operacja', 'polecenie'];
const $$ = (s, r = document) => [...r.querySelectorAll(s)];

export function wybory(stan, { przyZmianie, komunikat = () => {} }) {
  const kontenery = $$('[data-wybor]');
  const radia = (klucz) => $$(`input[type=radio][name="${klucz}"]`);

  function powiaz(klucz) {
    const s = stan.pobierz();
    const p = podpowiedzi(s, POWIAZANIA);
    // podpowiedź tylko tam, gdzie strona ma panel dla tej wartości (na stronie głównej są trzy polecenia, nie dziesięć)
    const jest = (k, v) => !$$(`[data-panel^="${k}:"]`).length || !!document.querySelector(`[data-panel="${k}:${v}"]`);
    const pod = (k, v) => v && jest(k, v) && stan.ustaw(k, v, { zrodlo: 'powiazanie' });
    if (klucz === 'pole' || klucz === 'etap') pod('sprawa', p.sprawa);
    if (klucz === 'pole' || klucz === 'etap' || klucz === 'sprawa') {
      const q = podpowiedzi(stan.pobierz(), POWIAZANIA);
      pod('operacja', q.operacja);
      if (q.sprawa === 'naruszenie') pod('zdarzenie', 'stwierdzone');
    }
    if (klucz === 'etap') pod('polecenie', p.polecenie);
    if (klucz === 'operacja') pod('polecenie', p.operacjaPolecenie);
  }

  function rysuj() {
    const s = stan.pobierz();
    const html = document.documentElement;
    for (const k of KLUCZE) html.dataset[k] = s[k];
    const wlasny = KLUCZE.filter((k) => s.wybrane[k]);
    if (wlasny.length) html.dataset.wlasny = wlasny.join(' '); else delete html.dataset.wlasny;
    for (const k of KLUCZE) {
      const r = radia(k);
      r.forEach((x) => { x.checked = x.value === s[k]; });
      const i = r.findIndex((x) => x.value === s[k]);
      for (const o of $$(`[data-opcja^="${k}:"]`)) {
        const w = o.dataset.opcja.slice(k.length + 1);
        const idx = r.findIndex((x) => x.value === w);
        o.dataset.pozycja = idx < 0 ? 'po' : idx < i ? 'przed' : idx === i ? 'wybrany' : 'po';
      }
      for (const p of $$(`[data-panel^="${k}:"]`)) p.dataset.aktywny = p.dataset.panel === `${k}:${s[k]}` ? 'tak' : 'nie';
      for (const c of kontenery.filter((x) => x.dataset.wybor === k)) {
        c.dataset.wartosc = s[k];
        c.dataset.indeks = String(Math.max(i, 0));
        c.dataset.ostatniIndeks = String(Math.max(r.length - 1, 0));
        if (s.wybrane[k]) c.dataset.wlasny = 'tak'; else delete c.dataset.wlasny;
        const akt = r[i];
        for (const a of [...c.attributes]) if (a.name.startsWith('data-s-')) { /* atrybuty własne kontenera zostają */ }
        for (const a of [...(akt?.attributes ?? [])]) if (a.name.startsWith('data-s-')) c.setAttribute('data-' + a.name.slice(7), a.value);
      }
    }
    for (const el of $$('[data-pole]')) el.dataset.swiec = el.dataset.pole === s.pole ? 'tak' : 'nie';
    przyZmianie(s);
  }

  // Czytnik ekranu: wybór odwiedzającego, który podmienił panel (pozostałe panele tego klucza są schowane), dostaje jedno
  // krótkie zdanie w cichej strefie. Przy wczytaniu strony i przy podpowiedziach z powiązań nic nie jest czytane.
  const widac = (el) => (el.checkVisibility ? el.checkVisibility({ opacityProperty: true, visibilityProperty: true }) : el.getClientRects().length > 0);
  // części etykiety stoją w kodzie bez odstępu (godzina i nazwa zdarzenia): czytane są osobno
  const slowa = (el) => (el.children?.length ? [...el.childNodes].map((n) => (n.nodeType === 1 ? slowa(n) : n.textContent)).join(' ') : el.textContent);
  function oglos({ klucz, wartosc, zrodlo } = {}) {
    if (zrodlo !== 'uzytkownik' || !KLUCZE.includes(klucz)) return;
    const panele = $$(`[data-panel^="${klucz}:"]`);
    const wybrany = panele.filter((p) => p.dataset.panel === `${klucz}:${wartosc}`);
    if (!wybrany.some(widac) || !panele.some((p) => !wybrany.includes(p) && !widac(p))) return;
    const etykieta = $$(`label[data-opcja="${klucz}:${wartosc}"]`).find(widac);
    const nazwa = etykieta && slowa(etykieta).replace(/\s+/g, ' ').trim();
    if (nazwa) komunikat('Pokazano: ' + nazwa);
  }

  for (const f of $$('[data-js-tylko]')) f.hidden = false;
  for (const k of KLUCZE) {
    const r = radia(k);
    r.forEach((x) =>
      x.addEventListener('change', () => {
        stan.ustaw(k, x.value);
        powiaz(k);
        rysuj();
      }),
    );
    r.forEach((x) =>
      x.addEventListener('keydown', (e) => {
        if (e.key !== 'Home' && e.key !== 'End') return;
        e.preventDefault();
        const cel = e.key === 'Home' ? r[0] : r[r.length - 1];
        cel.focus();
        cel.checked = true;
        cel.dispatchEvent(new Event('change', { bubbles: true }));
      }),
    );
  }
  return { rysuj, powiaz, oglos };
}

/* Ślady: każdy wybór odwiedzającego zostawia rysę. Skrypt tylko zapala data-slad-stan i podpowiada zakres w formularzu. */
import { ZAKRES_Z_SLADOW } from './powiazania.js';
const $$ = (s, r = document) => [...r.querySelectorAll(s)];

export function slady(stan) {
  return function rysuj() {
    const s = stan.pobierz();
    const pary = s.slady.map((x) => `${x.klucz}:${x.wartosc}`);
    const html = document.documentElement;
    if (pary.length) html.dataset.slady = pary.join(' '); else delete html.dataset.slady;
    for (const el of $$('[data-slad]')) el.dataset.sladStan = pary.includes(el.dataset.slad) ? 'tak' : 'nie';
    const lista = document.querySelector('[data-dol-slady]');
    if (lista) lista.hidden = pary.length === 0;
    const pasujace = new Set(pary.map((p) => ZAKRES_Z_SLADOW[p]).filter(Boolean));
    for (const l of $$('label[data-zakres]')) l.dataset.pasuje = pasujace.has(l.dataset.zakres) ? 'tak' : 'nie';
  };
}

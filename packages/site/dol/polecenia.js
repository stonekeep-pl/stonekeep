/* Polecenia: stan po skopiowaniu i podświetlanie linii przy objaśnieniu. Samo kopiowanie robi skrypt strony ([data-copy]). */

export function polecenia(stan) {
  const live = document.querySelector('[data-dol-live]');
  const komunikat = (t) => { if (live) live.textContent = t; };
  // cały krok wybiera swoje polecenie: klik w polecenie, nazwę albo opis (nie w link, nie przy zaznaczaniu tekstu); z klawiatury robi to radio w nazwie
  document.addEventListener('click', (e) => {
    const krok = e.target.closest('[data-krok-polecenie]');
    if (!krok || e.target.closest('a,button,label,input') || String(getSelection())) return;
    const r = krok.querySelector('input[name=polecenie]');
    if (r && !r.checked) { r.checked = true; r.dispatchEvent(new Event('change', { bubbles: true })); }
  });
  document.addEventListener('click', (e) => {
    const b = e.target.closest('[data-copy]');
    if (!b) return;
    // klik = wybór tego polecenia (zostawia ślad) i znak na przycisku; schowek ustawia skrypt strony w tym samym kliknięciu
    const art = b.closest('[data-krok-polecenie], [data-panel^="polecenie:"]');
    if (art) {
      const id = art.dataset.krokPolecenie ?? art.dataset.panel.slice('polecenie:'.length);
      try { stan.ustaw('polecenie', id); } catch { /* polecenie spoza listy */ }
    }
    const zr = (b.closest('.cmd, .gha-code, [data-copy-rodzic]') ?? b.parentElement)?.querySelector('[data-copy-src]');
    b.dataset.skopiowano = 'tak';
    komunikat('Skopiowano: ' + (zr?.textContent ?? '').trim());
    clearTimeout(b._dol);
    b._dol = setTimeout(() => { delete b.dataset.skopiowano; }, 1800);
  });
  const podswietl = (el, tak) => {
    const sc = el.closest('[data-scenariusz]');
    const l = sc?.querySelector(`[data-l="${el.dataset.objasnienie}"]`);
    if (l) { if (tak) l.dataset.podswietl = 'tak'; else delete l.dataset.podswietl; }
  };
  for (const ev of ['focusin', 'pointerover']) document.addEventListener(ev, (e) => { const o = e.target.closest?.('[data-objasnienie]'); if (o) podswietl(o, true); });
  for (const ev of ['focusout', 'pointerout']) document.addEventListener(ev, (e) => { const o = e.target.closest?.('[data-objasnienie]'); if (o) podswietl(o, false); });
  // objaśnienia fokusowalne tylko przez Tab: tabindex ustawia HTML
  return { komunikat };
}

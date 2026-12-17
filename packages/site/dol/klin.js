/* Klin: wiersz otwiera się jak szczelina, w jednej grupie otwarty jest jeden. Skrypt tylko ustawia data-klin-stan i open. */
const FAZA = 650; // ms, tyle co przejście CSS (620 ms)
export function klin(stan, { ograniczRuch }) {
  const grupy = [...document.querySelectorAll('[data-klin]')];
  const wiersze = (g) => [...g.querySelectorAll('[data-klin-rzad]')];
  const czasy = new WeakMap();
  const ustawStan = (r, s) => (r.dataset.klinStan = s);

  function otworz(g, r, ruch = true) {
    clearTimeout(czasy.get(r));
    for (const x of wiersze(g)) if (x !== r && x.open) zamknij(g, x, ruch);
    r.open = true;
    if (!ruch || ograniczRuch()) ustawStan(r, 'otwarty');
    else {
      ustawStan(r, 'otwiera');
      requestAnimationFrame(() => requestAnimationFrame(() => r.dataset.klinStan === 'otwiera' && ustawStan(r, 'otwarty')));
    }
    odswiez(g);
  }
  function zamknij(g, r, ruch = true) {
    clearTimeout(czasy.get(r));
    const koniec = () => { r.open = false; ustawStan(r, 'zamkniety'); odswiez(g); };
    if (!ruch || ograniczRuch()) return koniec();
    ustawStan(r, 'zamyka');
    czasy.set(r, setTimeout(koniec, FAZA));
  }
  function odswiez(g) {
    const w = wiersze(g);
    const i = w.findIndex((r) => r.dataset.klinStan === 'otwarty' || r.dataset.klinStan === 'otwiera');
    g.dataset.klinOtwarty = i < 0 ? '-' : String(i);
    w.forEach((r, j) => { if (i >= 0 && j !== i) r.dataset.klinUstepuje = 'tak'; else delete r.dataset.klinUstepuje; });
  }

  for (const g of grupy) {
    const w = wiersze(g);
    w.forEach((r) => (r.dataset.klinStan = r.open ? 'otwarty' : 'zamkniety'));
    // jeśli HTML ma kilka otwartych, zostaje pierwszy
    const otw = w.filter((r) => r.open);
    otw.slice(1).forEach((r) => { r.open = false; ustawStan(r, 'zamkniety'); });
    odswiez(g);
    for (const r of w) {
      const s = r.querySelector('summary');
      s.addEventListener('click', (e) => {
        e.preventDefault();
        if (r.open && r.dataset.klinStan !== 'zamyka') {
          // ostatnio otwarty wiersz zostaje; zamknięcie własne jest dozwolone w FAQ, w raporcie nie
          if (g.dataset.klin === 'raport') return;
          zamknij(g, r);
        } else {
          otworz(g, r);
          if (r.dataset.pole) stan.ustaw('pole', r.dataset.pole);
        }
      });
      s.addEventListener('keydown', (e) => {
        const lista = wiersze(g).map((x) => x.querySelector('summary'));
        const i = lista.indexOf(s);
        const cel = { ArrowDown: lista[i + 1], ArrowUp: lista[i - 1], Home: lista[0], End: lista[lista.length - 1] }[e.key];
        if (e.key in { ArrowDown: 1, ArrowUp: 1, Home: 1, End: 1 }) { e.preventDefault(); cel?.focus(); }
      });
    }
  }
  // wybór pola gdzie indziej otwiera wiersz raportu z tym polem (podpowiedź, bez fokusu)
  return {
    dostosuj(pole) {
      for (const g of grupy) {
        const r = wiersze(g).find((x) => x.dataset.pole === pole);
        if (r && !r.open) otworz(g, r, false);
      }
    },
  };
}

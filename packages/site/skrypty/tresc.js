/* Nagłówek. Zachowanie dolnej strony (wybory, klin, polecenia, formularz) jest w dol/dol.js; stare budowniczowie matrycy, osi czasu i granicy oraz wymuszone otwarcie details zostały wycofane. */
/* Nagłówek: chowa się przy przewijaniu w dół, wraca przy przewijaniu w górę i gdy ma fokus. */
(() => {
  'use strict';
  const glowa = document.querySelector('.glowa');
  if (!glowa) return;
  let ostatni = scrollY;
  let czeka = false;
  // Skok z odnośnika do sekcji, której początek staje na samej krawędzi okna (dolne sekcje na szerokim ekranie oddają
  // pas nagłówka przez scroll-margin): nagłówek nie wraca także wtedy, gdy skok idzie w górę, bo zasłoniłby tytuł,
  // do którego prowadzi. Tam, gdzie sekcja staje pod nagłówkiem (telefon), nic się nie zmienia.
  let skok = false;
  let poSkoku = 0;
  const czekajNaKoniec = () => {
    clearTimeout(poSkoku);
    poSkoku = setTimeout(() => (skok = false), 400);
  };
  addEventListener('click', (e) => {
    const a = e.target instanceof Element ? e.target.closest('a[href^="#"]') : null;
    let cel = null;
    try {
      cel = a && document.getElementById(decodeURIComponent(a.getAttribute('href').slice(1)));
    } catch {
      cel = null;
    }
    if (!cel) return;
    // sekcja sama oddaje pas (ujemny margines): wysokość nagłówka z otwartym menu telefonu o niczym tu nie mówi
    const margines = parseFloat(getComputedStyle(cel).scrollMarginTop) || 0;
    const miejsce =
      (parseFloat(getComputedStyle(document.documentElement).scrollPaddingTop) || 0) + margines;
    skok = margines < -1 && miejsce < glowa.offsetHeight - 1;
    if (skok) czekajNaKoniec();
  });
  for (const z of ['wheel', 'touchstart', 'keydown'])
    addEventListener(z, () => (skok = false), { passive: true });
  addEventListener(
    'scroll',
    () => {
      if (skok) czekajNaKoniec();
      if (czeka) return;
      czeka = true;
      requestAnimationFrame(() => {
        const y = scrollY;
        const menu = document.getElementById('menu');
        if (!(menu && menu.open))
          glowa.classList.toggle('schowany', (y > ostatni || skok) && y > 120);
        ostatni = y;
        czeka = false;
      });
    },
    { passive: true },
  );
  // schowany nagłówek wraca na miejsce, a strona stoi: przy fokusie z klawiatury przeglądarka dosuwa ją o pół okna do odnośnika, który i tak zaraz widać.
  // `ostatni` to miejsce sprzed tego skoku; mysz i palec nie mają :focus-visible, więc skok z menu działa jak zawsze
  glowa.addEventListener('focusin', (e) => {
    const y = ostatni;
    glowa.classList.remove('schowany');
    if (e.target.matches(':focus-visible')) requestAnimationFrame(() => scrollTo({ top: y, behavior: 'instant' }));
  });
})();

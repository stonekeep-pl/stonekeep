/* Nagłówek. Zachowanie dolnej strony (wybory, klin, polecenia, formularz) jest w dol/dol.js; stare budowniczowie matrycy, osi czasu i granicy oraz wymuszone otwarcie details zostały wycofane. */
/* Nagłówek: chowa się przy przewijaniu w dół, wraca przy przewijaniu w górę i gdy ma fokus. */
(() => {
  'use strict';
  const glowa = document.querySelector('.glowa');
  if (!glowa) return;
  let ostatni = scrollY;
  let czeka = false;
  addEventListener(
    'scroll',
    () => {
      if (czeka) return;
      czeka = true;
      requestAnimationFrame(() => {
        const y = scrollY;
        const menu = document.getElementById('menu');
        if (!(menu && menu.open)) glowa.classList.toggle('schowany', y > ostatni && y > 120);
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

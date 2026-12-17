/* Styk: ostatni kadr rozdziału i raport to jeden kadr. Kadr stoi jeszcze jedno okno przewijania, a w tabeli, która już jest na ekranie, otwiera się klin.
   Skrypt liczy tylko, jak daleko za końcem rozdziału jest strona: --otw 0..1 na #raport i data-styk na html:
   0 tabela rozdziału, 1 klin rusza, 2 nagłówek raportu, 3 tekst w klinie. Nie blokuje przewijania; sam przewija raz, po kliknięciu albo fokusie. */
const OD = 0.12; // udział okna za końcem rozdziału: tu klin rusza
const DO = 0.62; // tu jest otwarty
const STOI = 0.7; // tu prowadzi kliknięty wiersz
const TAU = 0.055; // s, tyle co w sterowanie.js
export function styk({ ograniczRuch }) {
  const html = document.documentElement;
  const roz = document.querySelector('.js .rozdzial-sceny');
  const rap = document.getElementById('raport');
  if (!roz || !rap?.querySelector('.styk')) return;
  // od 1024 px i na stojącym telefonie albo tablecie (miary: dol/dol.css i dol/telefon.css)
  const mq = matchMedia('(min-width:64em) and (min-height:33.75em) and (forced-colors:none),(max-width:63.99em) and (min-height:37.5em) and (orientation:portrait) and (forced-colors:none)');
  let koniec = 0;
  let okno = 1;
  let cel = 0;
  let jest = -1;
  let raf = 0;
  let t0 = 0;
  const zmierz = () => {
    okno = roz.querySelector('[data-scena-kadr]').clientHeight || innerHeight;
    koniec = roz.getBoundingClientRect().bottom + scrollY - okno;
    // ile miejsca zajmie otwarty klin (telefon: wiersze pod nim zjeżdżają o tyle)
    const k = rap.querySelector('.klinowy[open] .klin-tresc');
    if (k) rap.style.setProperty('--kh', Math.round(k.offsetHeight + parseFloat(getComputedStyle(k).marginTop)));
  };
  const licz = () => {
    const u = Math.min(1, Math.max(0, ((scrollY - koniec) / okno - OD) / (DO - OD)));
    return ograniczRuch() ? +(u > 0.3) : u * u * (3 - 2 * u);
  };
  const pisz = () => {
    rap.style.setProperty('--otw', jest.toFixed(4));
    const s = jest > 0.97 ? '3' : jest > 0.42 ? '2' : jest > 0.004 ? '1' : '0';
    if (html.dataset.styk !== s) html.dataset.styk = s;
  };
  const klatka = (t) => {
    const dt = t0 ? Math.min(0.05, (t - t0) / 1000) : 1 / 60;
    t0 = t;
    jest += (cel - jest) * (1 - Math.exp(-dt / TAU));
    if (Math.abs(cel - jest) < 0.001) jest = cel;
    pisz();
    if (jest === cel) raf = t0 = 0;
    else raf = requestAnimationFrame(klatka);
  };
  const rusz = (odRazu) => {
    if (!mq.matches) return;
    cel = licz();
    if (odRazu || ograniczRuch() || Math.abs(cel - jest) > 0.9) {
      jest = cel;
      pisz();
    } else if (jest !== cel && !raf) raf = requestAnimationFrame(klatka);
  };
  const uloz = () => {
    if (!mq.matches) return void delete html.dataset.styk;
    html.dataset.styk ??= '0';
    zmierz();
    rusz(true);
  };
  const idz = (u) => {
    if (Math.abs(scrollY - koniec - u * okno) > 2) scrollTo({ top: koniec + u * okno });
  };
  addEventListener('scroll', () => rusz(false), { passive: true });
  addEventListener('resize', uloz, { passive: true });
  mq.addEventListener('change', uloz);
  new ResizeObserver(uloz).observe(roz);
  // wiersz kliknięty w jeszcze zamkniętej tabeli: strona idzie tam, gdzie jego klin jest otwarty
  rap.querySelector('.styk').addEventListener('click', (e) => {
    if (mq.matches && cel < 1 && e.target.closest('summary')) idz(STOI);
  });
  // klawiatura: fokus zawsze pada na to, co widać
  document.addEventListener('focusin', (e) => {
    if (!mq.matches || !e.target.matches(':focus-visible')) return;
    if (e.target.closest('.styk') && cel < 1) idz(STOI);
    else if (e.target.closest('.akt-7') && cel > 0) idz(0);
  });
  uloz();
}

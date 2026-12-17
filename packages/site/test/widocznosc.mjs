// Sprawdzenie w przeglądarce, że tekst wybranego panelu jest NAPRAWDĘ widoczny, a nie tylko obecny w DOM.
// Funkcja `sprawdzPanel` jest samowystarczalna (idzie do page.evaluate). Zwraca listę problemów; pusta lista = widoczny.
//
// Dla każdego elementu z własnym tekstem w panelu:
//   - display/visibility, krycie (iloczyn opacity w górę drzewa >= 0,99), rozmiar pisma >= 16 px,
//   - każda linia tekstu (Range.getClientRects) mieści się w swojej sekcji, w oknie (poza przewijanym pre) i w przodkach z overflow hidden/clip,
//   - elementFromPoint w trzech punktach każdej linii trafia w sam tekst albo jego potomka (nie w obraz ani cudzy panel),
//   - żadna linia nie nakłada się na tekst spoza panelu w tej samej sekcji.
export function sprawdzPanel(selektor, { minFont = 16 } = {}) {
  const panele = [...document.querySelectorAll(selektor)];
  if (!panele.length) return [`brak panelu: ${selektor}`];
  const opis = (el) => (el ? `${el.tagName.toLowerCase()}${el.id ? '#' + el.id : ''}${el.className && typeof el.className === 'string' ? '.' + el.className.trim().split(/\s+/).join('.') : ''}` : 'null');
  const wlasnyTekst = (el) => [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim());
  const linie = (el) => {
    const out = [];
    for (const n of el.childNodes) {
      if (n.nodeType !== 3 || !n.textContent.trim()) continue;
      const r = document.createRange();
      r.selectNodeContents(n);
      for (const q of r.getClientRects()) if (q.width > 1 && q.height > 1) out.push(q);
    }
    return out;
  };
  const problemy = [];
  const stat = (window.__sprawdzStat = { tekstow: 0, linii: 0, punktow: 0 });
  const sr = (el) => { const r = el.getBoundingClientRect(); const cs = getComputedStyle(el); return r.width <= 1 || r.height <= 1 || cs.clip === 'rect(0px, 0px, 0px, 0px)' || /inset\(50%\)/.test(cs.clipPath); };
  for (const P of panele) {
    const id = opis(P);
    if (!P.getClientRects().length) { problemy.push(`${id}: panel nie ma pudełka (display:none?)`); continue; }
    const sekcja = P.closest('section.d') ?? P.closest('section') ?? document.body;
    const teksty = [P, ...P.querySelectorAll('*')].filter((el) => wlasnyTekst(el) && !sr(el) && getComputedStyle(el).display !== 'none');
    if (!teksty.length) problemy.push(`${id}: panel bez widocznego tekstu`);
    for (const el of teksty) {
      stat.tekstow++;
      el.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' });
      const nazwa = `${id} > ${opis(el)} „${el.textContent.trim().slice(0, 28)}”`;
      const cs = getComputedStyle(el);
      if (cs.visibility === 'hidden') problemy.push(`${nazwa}: visibility hidden`);
      let o = 1;
      for (let n = el; n; n = n.parentElement) o *= parseFloat(getComputedStyle(n).opacity);
      if (o < 0.99) problemy.push(`${nazwa}: krycie ${o.toFixed(2)}`);
      if (parseFloat(cs.fontSize) < minFont) problemy.push(`${nazwa}: pismo ${cs.fontSize}`);
      const sek = sekcja.getBoundingClientRect();
      let przewijany = false;
      const przodkowie = [];
      for (let n = el.parentElement; n && n !== document.documentElement; n = n.parentElement) {
        const c = getComputedStyle(n);
        if (/(auto|scroll)/.test(c.overflowX) && n.scrollWidth > n.clientWidth) przewijany = true;
        if (/(hidden|clip)/.test(c.overflowX + c.overflowY) && n !== sekcja) przodkowie.push(n);
      }
      for (const q of linie(el).slice(0, 8)) {
        stat.linii++;
        if (q.left < sek.left - 1 || q.right > sek.right + 1 || q.top < sek.top - 1 || q.bottom > sek.bottom + 1) problemy.push(`${nazwa}: poza sekcją`);
        if (!przewijany && (q.left < -1 || q.right > innerWidth + 1)) problemy.push(`${nazwa}: poza oknem`);
        for (const a of przodkowie) {
          const r = a.getBoundingClientRect();
          if (q.left < r.left - 1 || q.right > r.right + 1 || q.top < r.top - 1 || q.bottom > r.bottom + 1) problemy.push(`${nazwa}: ucięty przez ${opis(a)}`);
        }
        for (const x of [q.left + 2, (q.left + q.right) / 2, q.right - 2]) {
          const y = (q.top + q.bottom) / 2;
          if (x < 0 || y < 0 || x > innerWidth || y > innerHeight) continue;
          stat.punktow++;
          const t = document.elementFromPoint(x, y);
          if (!t) { problemy.push(`${nazwa}: brak elementu w punkcie`); continue; }
          if (el.contains(t) || t.closest('.glowa')) continue;
          // tekst z pointer-events:none (np. podpis w summary) przepuszcza trafienie do przodka; zasłonić go może tylko obcy element
          if (t.contains(el) && el.closest('*') && (() => { for (let n = el; n && n !== t; n = n.parentElement) if (getComputedStyle(n).pointerEvents === 'none') return true; return false; })()) continue;
          problemy.push(`${nazwa}: zasłonięty przez ${opis(t)}`);
          break;
        }
      }
    }
    // nakładanie na tekst spoza panelu w tej samej sekcji
    const moje = teksty.flatMap((el) => linie(el));
    const obce = [...sekcja.querySelectorAll('*')].filter((el) => wlasnyTekst(el) && !P.contains(el) && !el.contains(P) && !sr(el) && getComputedStyle(el).display !== 'none' && getComputedStyle(el).visibility !== 'hidden');
    for (const el of obce) {
      let o = 1;
      for (let n = el; n; n = n.parentElement) o *= parseFloat(getComputedStyle(n).opacity);
      if (o < 0.05) continue;
      // linie obcego tekstu ucięte przez własnego przodka (zwinięty wiersz, schowana warstwa) nie są widoczne, więc nie mogą się nakładać
      const widoczne = (q) => { for (let n = el.parentElement; n && n !== document.documentElement; n = n.parentElement) { if (!/(hidden|clip)/.test(getComputedStyle(n).overflowY + getComputedStyle(n).overflowX)) continue; const r = n.getBoundingClientRect(); if (q.bottom <= r.top + 1 || q.top >= r.bottom - 1 || q.right <= r.left + 1 || q.left >= r.right - 1) return false; } return true; };
      for (const q of linie(el).filter(widoczne)) for (const m of moje) {
        const w = Math.min(q.right, m.right) - Math.max(q.left, m.left), h = Math.min(q.bottom, m.bottom) - Math.max(q.top, m.top);
        if (w > 3 && h > 3) { problemy.push(`${id}: nakłada się na ${opis(el)} „${el.textContent.trim().slice(0, 24)}”`); break; }
      }
    }
  }
  return [...new Set(problemy)];
}

// Okna z decyzji koordynatora.
export const OKNA = [
  { nazwa: '1900x950', width: 1900, height: 950 },
  { nazwa: '1440x900', width: 1440, height: 900 },
  { nazwa: '820x1180', width: 820, height: 1180 },
  { nazwa: '390x844', width: 390, height: 844 },
];

// Wybory do sprawdzenia: [klucz stanu, wartość, selektor panelu, selektor sekcji do otwarcia/sprawdzenia]
export const WYBORY = [
  ...['znajdz', 'wykonaj', 'slad'].map((v) => ['etap', v, `[data-panel="etap:${v}"]`]),
  ...['users.pesel', 'users.email', 'users.full_name', 'orders.delivery_address'].map((v) => ['pole', v, `#raport [data-klin-rzad][data-pole="${v}"] > :not(summary)`]),
  ...['nowe-pole', 'baza', 'stripe', 'payu', 'przelewy24', 'mailchimp-auth0', 'faktury', 'naruszenie'].map((v) => ['sprawa', v, `[data-panel="sprawa:${v}"]`]),
  ...['alarm', 'stwierdzone', 'zakres', 'szkic', 'decyzja'].map((v) => ['zdarzenie', v, `[data-panel="zdarzenie:${v}"]`]),
  ...['skan', 'instalacja', 'baza', 'ai', 'ai-offline'].map((v) => ['operacja', v, `[data-panel="operacja:${v}"]`]),
  ...['init', 'porady', 'check'].map((v) => ['polecenie', v, `[data-panel="polecenie:${v}"]`]),
];

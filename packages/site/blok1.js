// The first block: one screen in the flow of the page, one event in time. The stone stands whole, breaks once, and stays open.
// Nothing here listens to the scroll and nothing holds the page. Without this file, with reduced motion or without WebGL the
// open stone of the HTML is the picture, and the page says the same.
//
//   html[data-pekniecie]   'czeka' (set in the head, before the first paint): the whole stone stands
//                          'rysa'  the hairline runs          'peka' the stone has given, the halves come to rest
//                          'bez-sceny' no canvas: the cut runs down the still once (blok1.css)
//                          'bylo'  the open stone, for good. No attribute: there was never anything to wait for
//   section[data-render]   'still' | 'canvas'
//   podlacz(createScene)  the scene, when the page has fetched it; pozycz(guest) lends its canvas (scena/PLOTNO.md)
import { CHWILE, CISZA, DLUGOSC, KADRY, OTWARTY, WYSOKIE, ZLOM, poza as pozaW, ramaOkna } from './blok1-dane.js';

const CZEKA_NA_SCENE = 3000; // ms after the still stands: longer than this nobody waits for a canvas
const TELEFON =
  '(max-width: 63.99em) and (max-aspect-ratio: 8/17), (max-width: 34.99em), (max-width: 63.99em) and (min-height: 33.01em)';

export function startBlok1({ blok, spokojnie }) {
  const win = window,
    doc = document,
    html = doc.documentElement;
  const miejsce = blok?.querySelector('[data-scena-kadr]');
  const nic = { podlacz: async () => false, pozycz: () => () => {}, zniszcz() {}, stan: () => null };
  if (!miejsce) return nic;
  const still = (n) => miejsce.querySelector(`[data-still="${n}"]`);
  const telefon = win.matchMedia(TELEFON);
  const S = {
    stan: html.dataset.pekniecie === 'czeka' ? 'czeka' : 'bylo',
    scena: null,
    canvas: null,
    pz: null, // scena/poza.js
    uklad: '',
    najem: null,
    wWidoku: true,
    blisko: true,
    stoiOd: 0, // since when the whole picture stands complete
    t0: 0,
    raf: 0,
    zegar: 0,
    bez: false, // no canvas will come
  };
  const off = [];
  const on = (t, ev, fn, o) => {
    t.addEventListener(ev, fn, o);
    off.push(() => t.removeEventListener(ev, fn, o));
  };
  const plyta = blok.querySelector('.plyta');
  const pisz = (stan) => {
    S.stan = stan;
    html.dataset.pekniecie = stan;
    plyta?.toggleAttribute('data-plyta-cala', stan === 'czeka' || stan === 'rysa'); // plyta.js keeps the slab whole until the stone gives
  };
  const render = (r) => blok.setAttribute('data-render', r);
  plyta?.toggleAttribute('data-plyta-cala', S.stan === 'czeka');

  /* ---------- where the stone stands in this window ---------- */
  const ukladTeraz = () => (telefon.matches ? 'wysoki' : 'szeroki');
  function rama(w, h) {
    if (ukladTeraz() === 'wysoki') {
      // the still hangs on the lower right corner (przekroj-mobile.css); the canvas is the whole window and follows uklad0 of the scene
      const u = S.pz.uklad0(w, h, 'wysoki');
      const k = WYSOKIE[h / w >= 2.125 ? 0 : 1];
      const szer = (k.W / k.rama.f) * u.f; // width of the still on the screen
      return { cien: w - szer + (k.rama.cien / k.rama.f) * u.f };
    }
    const plik = still('otwarty')?.currentSrc ?? '';
    const k = KADRY.find((x) => plik.includes(`-${x.nazwa}.`)) ?? KADRY.at(-1);
    return ramaOkna(w, h, k);
  }
  const hero = () => {
    const c = S.canvas;
    const [w, h] = [c.clientWidth || win.innerWidth, c.clientHeight || win.innerHeight];
    return S.pz.pozaHero(w, h, S.uklad, rama(w, h));
  };
  const pozaTeraz = () => ({
    ...hero(),
    ...(S.stan === 'bylo' || S.stan === 'bez-sceny'
      ? OTWARTY
      : pozaW(S.t0 ? performance.now() - S.t0 : -1)),
  });

  /* ---------- the event ---------- */
  function koniec() {
    win.cancelAnimationFrame(S.raf);
    win.clearTimeout(S.zegar);
    S.raf = S.zegar = S.t0 = 0;
    if (S.stan === 'bylo') return;
    pisz('bylo');
    if (S.scena && !S.najem) S.scena.ustaw(pozaTeraz());
  }
  function klatka() {
    S.raf = 0;
    const t = performance.now() - S.t0;
    if (!S.scena || S.najem || blok.getAttribute('data-render') !== 'canvas' || t >= DLUGOSC)
      return koniec();
    if (S.stan === 'rysa' && t >= CHWILE.zerwanie) pisz('peka');
    S.scena.ustaw({ ...hero(), ...pozaW(t) });
    S.raf = win.requestAnimationFrame(klatka);
  }
  /** Decides what happens next; called whenever something it depends on has changed. */
  function plan() {
    if (S.stan !== 'czeka') return;
    win.clearTimeout(S.zegar);
    if (spokojnie?.matches) return koniec();
    if (!S.wWidoku) return koniec(); // the visitor has gone on: the open stone waits for the way back
    if (doc.hidden || !S.stoiOd) return; // it comes again when the tab or the picture is there
    const teraz = performance.now();
    const naPlotnie = S.scena && blok.getAttribute('data-render') === 'canvas';
    const od = S.stoiOd + (naPlotnie || S.bez ? CISZA : CZEKA_NA_SCENE);
    if (teraz < od) return void (S.zegar = win.setTimeout(plan, od - teraz + 4));
    if (naPlotnie) {
      pisz('rysa');
      S.t0 = teraz;
      S.raf = win.requestAnimationFrame(klatka);
    } else if (still('otwarty')?.complete) {
      pisz('bez-sceny');
      S.zegar = win.setTimeout(koniec, 1700);
    } else koniec();
  }
  // the whole stone has to be seen whole first: the silence counts from the moment its picture stands
  {
    const c = still('caly');
    const stoi = () => {
      S.stoiOd ||= performance.now();
      plan();
    };
    if (S.stan === 'czeka') {
      if (c?.complete && c.naturalWidth) stoi();
      else if (c) {
        on(c, 'load', stoi, { once: true });
        on(c, 'error', koniec, { once: true });
      } else koniec();
    }
  }
  on(doc, 'visibilitychange', () => {
    if (doc.hidden && (S.stan === 'rysa' || S.stan === 'peka')) koniec();
    else if (!doc.hidden && S.stan === 'czeka') {
      S.stoiOd = performance.now(); // seen again: the silence begins again
      plan();
    }
    rozdaj();
  });
  if (spokojnie?.addEventListener) on(spokojnie, 'change', () => spokojnie.matches && koniec());
  if ('IntersectionObserver' in win) {
    const io = new IntersectionObserver(
      ([e]) => {
        S.wWidoku = e.intersectionRatio > 0.35;
        if (!S.wWidoku && S.stan !== 'bylo') koniec();
      },
      { threshold: [0, 0.35, 0.6] },
    );
    io.observe(blok);
    const io2 = new IntersectionObserver(
      ([e]) => {
        S.blisko = e.isIntersecting;
        rozdaj();
      },
      { rootMargin: '200% 0px' },
    );
    io2.observe(blok);
    off.push(() => (io.disconnect(), io2.disconnect()));
  }

  /* ---------- the scene ---------- */
  let laczenie = 0;
  let fabryka = null;
  function porzuc() {
    const sc = S.scena;
    S.najem?.koniec();
    S.najem = null;
    S.scena = null;
    render('still');
    try {
      sc?.zniszcz?.();
    } catch {
      /* nothing to clean */
    }
    S.canvas?.remove();
    S.canvas = null;
    laczenie = 0;
    if (S.stan !== 'czeka') koniec(); // the still under it is the open stone
    else plan();
  }
  async function podlacz(createScene) {
    if (S.scena || laczenie || !createScene) return false;
    fabryka = createScene;
    const numer = ++laczenie;
    // the scene's own pure helpers: the first picture of a window (the same module the scene itself has loaded)
    S.pz ??= await import('./scena/poza.js').catch(() => null);
    if (!S.pz?.pozaHero || numer !== laczenie) return ((laczenie = 0), false);
    S.uklad = ukladTeraz();
    const ukladTej = S.uklad;
    const canvas = doc.createElement('canvas');
    canvas.className = 'plotno';
    canvas.setAttribute('aria-hidden', 'true');
    canvas.tabIndex = -1;
    miejsce.append(canvas);
    S.canvas = canvas;
    const gestosc = Math.min(win.devicePixelRatio || 1, 2);
    canvas.width = Math.round(canvas.clientWidth * gestosc);
    canvas.height = Math.round(canvas.clientHeight * gestosc);
    let sc = null;
    let ok = false;
    try {
      sc = createScene(canvas, {
        uklad: S.uklad,
        jakosc: S.uklad === 'wysoki' ? 'lekka' : 'pelna',
        rama,
        wnetrze: false, // this page never goes inside the stone
        rysaZGory: true,
        zlom: ZLOM,
        maxPikseli: 4.2e6,
        poza: pozaTeraz(),
      });
      ok = (await sc.gotowa) !== false;
    } catch {
      ok = false;
    }
    if (!ok || numer !== laczenie || S.uklad !== ukladTej || ukladTeraz() !== ukladTej) {
      try {
        sc?.zniszcz?.();
      } catch {
        /* nothing to clean */
      }
      canvas.remove();
      if (S.canvas === canvas) S.canvas = null;
      const jeszcze = ok && numer === laczenie && ukladTeraz() !== ukladTej;
      if (numer === laczenie) laczenie = 0;
      if (jeszcze) return podlacz(createScene);
      plan();
      return false;
    }
    S.scena = sc;
    sc.na?.('utrata', () => {
      void odbierz(false);
      render('still');
      if (S.stan !== 'czeka') koniec();
    });
    sc.na?.('powrot', () => void wejdz());
    sc.na?.('wolno', porzuc);
    sc.na?.('blad', (e) => e?.kod === 'gl' && porzuc());
    await wejdz();
    return S.scena === sc;
  }
  /** The pose of this moment stands on the canvas; only then it comes up over the still. */
  async function wejdz() {
    const sc = S.scena;
    if (!sc || S.najem) return false;
    sc.ustaw(pozaTeraz());
    const stoi = (await (sc.naEkranie?.() ?? true)) !== false;
    if (!stoi || S.scena !== sc || S.najem) return false;
    render('canvas');
    if (S.stan === 'czeka') {
      S.stoiOd = Math.max(S.stoiOd, performance.now() - CISZA + 520); // the take-over has to be over and forgotten before anything moves
      plan();
    }
    rozdaj();
    return true;
  }
  // the window: the same scene while the layout stays, a new one for the other layout
  let rozmiarRaf = 0;
  const naRozmiar = () => {
    win.cancelAnimationFrame(rozmiarRaf);
    rozmiarRaf = win.requestAnimationFrame(() => {
      if (!S.scena || S.najem) return;
      if (ukladTeraz() !== S.uklad) {
        const f = fabryka;
        porzuc();
        if (f && !spokojnie?.matches) void podlacz(f);
        return;
      }
      if (S.stan === 'rysa' || S.stan === 'peka') return; // the next frame of the event has the new window anyway
      S.scena.rozmiar?.();
      S.scena.ustaw(pozaTeraz());
    });
  };
  on(win, 'resize', naRozmiar, { passive: true });
  for (const n of ['caly', 'otwarty']) if (still(n)) on(still(n), 'load', naRozmiar); // another still of the <picture>: another frame

  /* ---------- the canvas on loan (scena/PLOTNO.md): one other place of the page may have it while this block is far away ---------- */
  let gosc = null;
  function rozdaj() {
    if (S.najem ? !S.blisko : !gosc?.blisko || S.blisko) return;
    if (S.najem) void odbierz();
    else if (S.scena && S.stan === 'bylo' && blok.getAttribute('data-render') === 'canvas' && !doc.hidden)
      void wydaj(gosc);
  }
  async function wydaj(kto) {
    const sc = S.scena,
      canvas = S.canvas;
    S.najem = kto;
    render('still');
    canvas.className = 'plotno-gosc';
    canvas.style.cssText =
      'position:absolute;inset:0;width:100%;height:100%;pointer-events:none;opacity:0';
    kto.miejsce.append(canvas);
    kto.ustaw(sc, canvas.clientWidth, canvas.clientHeight);
    const stoi = (await (sc.naEkranie?.() ?? true)) !== false;
    if (!stoi || S.najem !== kto || S.scena !== sc) return;
    canvas.style.opacity = '1';
    kto.stoi();
  }
  async function odbierz(zWejsciem = true) {
    const kto = S.najem;
    if (!kto) return;
    const sc = S.scena,
      canvas = S.canvas;
    S.najem = null;
    kto.koniec();
    canvas.className = 'plotno';
    canvas.style.cssText = '';
    miejsce.append(canvas);
    sc.gosc?.(null);
    if (zWejsciem) await wejdz();
  }
  function pozycz(nowy) {
    if (S.najem) void odbierz();
    gosc = nowy;
    return (blisko) => {
      if (gosc !== nowy || !nowy || nowy.blisko === blisko) return;
      nowy.blisko = blisko;
      rozdaj();
    };
  }

  plan();
  return {
    podlacz,
    pozycz,
    /** No canvas will come (no WebGL, saved data): the still does it alone and need not wait for one. */
    bezSceny() {
      S.bez = true;
      plan();
    },
    zniszcz() {
      for (const f of off) f();
      win.cancelAnimationFrame(rozmiarRaf);
      porzuc();
      koniec();
    },
    stan: () => ({ ...S }),
  };
}

// The first block: one screen in the flow of the page, one event in time. The stone stands whole, breaks once, and stays open.
// Nothing here listens to the scroll and nothing holds the page. Without this file, with reduced motion or without WebGL the
// open stone of the HTML is the picture, and the page says the same.
//
//   html[data-pekniecie]   'czeka' (set in the head, before the first paint): the whole stone stands
//                          'rysa'  the hairline runs          'peka' the stone has given, the halves come to rest
//                          'bylo'  the open stone, for good. No attribute: there was never anything to wait for
//   section[data-render]   'still' | 'canvas'
// The event has one clock and two ways of being drawn: the scene on the canvas, or, where the canvas is not there in time, the two
// stills themselves (zapas, below): the same hairline, the same moment of the break, the same light in the same order. The canvas
// may still take over while only the hairline runs; after that the stills finish what they began.
//   podlacz(createScene)  the scene, when the page has fetched it; pozycz(guest) lends its canvas (scena/PLOTNO.md)
import {
  CHWILE,
  CISZA,
  DLUGOSC,
  KADRY,
  KAMIEN,
  OTWARTY,
  POLOWA,
  RYSA,
  RYSA_OD,
  WARGA_GORY,
  WYSOKIE,
  ZLOM,
  koniecRysy,
  poza as pozaW,
  ramaOkna,
  swiatloKadru,
  szeroka,
} from './blok1-dane.js';

const wersja = new URL(import.meta.url).search; // the version of the release, handed on to what this file loads
const CZEKA_NA_SCENE = 2400; // ms after the still stands: longer than this nobody waits for a canvas; the stills begin
const NAJPOZNIEJ = 3000; // ms after the navigation: by then the event has begun, if the whole stone has stood its CISZA
const PRZEJECIE = 300; // ms the canvas takes to come up over the still (blok1.css, .plotno)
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
    widac: true, // any of the block is in the window
    bylo: false, // the canvas has shown this block before
    blisko: true,
    stoiOd: 0, // since when the whole picture stands complete
    t0: 0,
    raf: 0,
    zegar: 0,
    bez: false, // no canvas will come
    zapas: null, // the event drawn with the two stills
    krok: 16.7, // ms between two frames of the event
    klatkaO: 0,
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
    ...(S.stan === 'bylo' ? OTWARTY : pozaW(S.t0 ? performance.now() - S.t0 : -1)),
  });

  /* ---------- the event ---------- */
  const naPlotnie = () => !!S.scena && !S.najem && blok.getAttribute('data-render') === 'canvas';
  function koniec() {
    win.cancelAnimationFrame(S.raf);
    win.clearTimeout(S.zegar);
    S.raf = S.zegar = S.t0 = 0;
    if (S.stan !== 'bylo') pisz('bylo');
    S.zapas?.usun();
    if (!S.scena || S.najem) return;
    S.scena.ustaw(pozaTeraz());
    if (!naPlotnie()) void wejdz(); // it came too late for the event: it takes over the open stone once the block is out of the window
  }
  function klatka() {
    S.raf = 0;
    const teraz = performance.now(),
      t = teraz - S.t0,
      plotno = naPlotnie();
    S.krok = Math.min(34, Math.max(4, teraz - (S.klatkaO || teraz - 16.7))); // the length of a frame on this screen
    S.klatkaO = teraz;
    if (t >= DLUGOSC || (!plotno && !S.zapas)) return koniec();
    if (S.stan === 'rysa' && t >= CHWILE.zerwanie) pisz('peka');
    const p = pozaW(t);
    if (plotno) {
      // the scene draws a pose in the frame after it was given: it is given the pose of that frame, so that the stone on the
      // canvas gives in the very frame in which the slab does
      S.scena.ustaw({ ...hero(), ...pozaW(t + S.krok) });
      if (S.stan === 'peka') S.zapas?.usun(); // the canvas has the event: the stills under it rest
    }
    S.zapas?.rysuj(p, t);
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
    const plotno = naPlotnie();
    if (!plotno && teraz >= S.stoiOd + 900) zapasWczytaj();
    // with a canvas, or with the certainty that none comes: after the stillness. Otherwise the canvas is given a little longer,
    // but never past NAJPOZNIEJ on the clock of the page (performance.now() counts from the navigation)
    const od = plotno || S.bez ? S.stoiOd + CISZA : Math.max(S.stoiOd + CISZA, Math.min(S.stoiOd + CZEKA_NA_SCENE, NAJPOZNIEJ));
    if (teraz < od) return void (S.zegar = win.setTimeout(plan, Math.min(od - teraz, plotno ? 1e4 : 450) + 4));
    if (!plotno && !zapasStart()) return koniec();
    pisz('rysa');
    S.t0 = teraz;
    S.raf = win.requestAnimationFrame(klatka);
  }

  /* ---------- the event without the canvas: the two stills and the hairline between them ---------- */
  const kadrTeraz = () => {
    const plik = still('otwarty')?.currentSrc ?? '';
    return [...KADRY, ...WYSOKIE].find((x) => plik.includes(`-${x.nazwa}.`));
  };
  const adresRysy = () => (still('otwarty')?.currentSrc ?? '').replace(/otwarty-(?=[^/]*$)/, 'rysa-');
  let rysaObraz = null;
  /** The hairline is a small picture of its own (kadry/rysa-*.webp), asked for only when the canvas is late. */
  function zapasWczytaj() {
    if (rysaObraz || !kadrTeraz()) return;
    rysaObraz = new Image();
    rysaObraz.src = adresRysy();
  }
  /**
   * Lays copies of the open still over the whole one, each cut to one part of the picture, and returns nothing but true: from then on
   * rysuj(pose, t) shows the pose with them. All measures come from blok1-dane.js, in the pixels of the still, and are brought to
   * the box of the picture here, so the copies lie on the stills to the pixel in every window.
   */
  function zapasStart() {
    const o = still('otwarty'),
      c = still('caly'),
      k = kadrTeraz();
    if (!o?.complete || !o.naturalWidth || !c || !k?.swiatlo) return false;
    zapasWczytaj();
    const r = k.rama ?? szeroka(k.W, k.H);
    // where the still lies in its box (object-fit: cover, object-position)
    const styl = win.getComputedStyle(o),
      [bw, bh] = [o.clientWidth, o.clientHeight],
      s = Math.max(bw / k.W, bh / k.H),
      miejsceW = (v, wolne) => (v.endsWith('%') ? (wolne * parseFloat(v)) / 100 : parseFloat(v)),
      [px, py] = styl.objectPosition.split(' '),
      dx = miejsceW(px, bw - k.W * s),
      dy = miejsceW(py ?? '50%', bh - k.H * s),
      X = (x) => dx + x * s,
      Y = (y) => dy + y * s,
      naF = (u, v) => [X(r.cx + u * r.f), Y(r.cy + v * r.f)];
    const warstwy = [];
    const kopia = (src) => {
      const e = doc.createElement('img');
      e.className = 'kadr kadr-zapas';
      e.alt = '';
      e.setAttribute('aria-hidden', 'true');
      e.decoding = 'sync';
      e.src = src;
      e.style.visibility = 'hidden';
      miejsce.insertBefore(e, S.canvas?.parentNode === miejsce ? S.canvas : null);
      warstwy.push(e);
      return e;
    };
    const maska = (e, m) => {
      e.style.setProperty('-webkit-mask-image', m);
      e.style.setProperty('mask-image', m);
    };
    const wytnij = (e, x0, y0, x1, y1) =>
      (e.style.clipPath = `inset(${y0}px ${bw - x1}px ${bh - y1}px ${x0}px)`);
    const widac = (e, tak) => (e.style.visibility = tak ? 'visible' : 'hidden');
    const src = o.currentSrc;
    // the stone: everything from its left edge on
    const [xs] = naF(KAMIEN.lewa, 0),
      [, yStopa] = naF(0, KAMIEN.stopa),
      [, yZebro] = naF(0, KAMIEN.zebro),
      [xPrawa, yGora] = naF(KAMIEN.prawa, KAMIEN.gora);
    const kamien = kopia(src);
    wytnij(kamien, xs - 2 * s, 0, bw, bh);
    // its right half, which the open still shows at rest: brought back towards the left one, it comes to rest again
    const d0 = POLOWA.przesuw * r.f * s,
      przesuw = (y) => d0 + POLOWA.odchyl * (yStopa - y),
      lewa = RYSA.map(([u, v]) => naF(u, v)),
      warga = lewa.map(([x, y]) => [x + przesuw(y) - s, y]),
      // between them the dark of the stone, until the light of the wall is let through
      mrok = doc.createElement('div');
    mrok.className = 'kadr-zapas kadr-mrok';
    mrok.style.visibility = 'hidden';
    mrok.style.cssText += `left:${o.offsetLeft}px;top:${o.offsetTop}px;width:${bw}px;height:${bh}px`; // the box of the still
    mrok.style.clipPath = `polygon(${[...lewa.map(([x, y]) => [x - s, y]), ...warga.map(([x, y]) => [x + 3 * s, y]).reverse()]
      .map(([x, y]) => `${x.toFixed(1)}px ${y.toFixed(1)}px`)
      .join(',')})`;
    miejsce.insertBefore(mrok, S.canvas?.parentNode === miejsce ? S.canvas : null);
    warstwy.push(mrok);
    const polowa = kopia(src);
    polowa.style.clipPath = `polygon(${[
      // on the rough top face the cut follows the lip of this half, so no straight seam shows while it comes to rest
      [naF(...WARGA_GORY[0])[0] - s, yGora],
      ...WARGA_GORY.map(([u, v]) => naF(u, v)).map(([x, y]) => [x - s, y]),
      ...warga,
      [warga.at(-1)[0], yStopa + 0.03 * r.f * s],
      [xPrawa, yStopa + 0.03 * r.f * s],
      [xPrawa, yGora],
    ]
      .map(([x, y]) => `${x.toFixed(1)}px ${y.toFixed(1)}px`)
      .join(',')})`;
    polowa.style.transformOrigin = `${warga.at(-1)[0].toFixed(1)}px ${yStopa.toFixed(1)}px`;
    // the light: its line on the wall from the top down, then over the floor to the foot of the stone
    const [la, lb, lt, ld] = k.swiatlo,
      zapasu = 14 * s,
      yPodloga = Y(r.cy + 0.14035 * r.f),
      sciana = kopia(src),
      podloga = kopia(src);
    wytnij(sciana, X(la) - zapasu, Y(lt) - zapasu, X(lb) + zapasu, yPodloga);
    wytnij(podloga, X(la) - zapasu, yPodloga, xs - 2 * s, yPodloga + ld * s + zapasu);
    // the hairline: a picture of its own, uncovered from the rib down
    const rysa = kopia(adresRysy());
    let poZerwaniu = false;
    S.zapas = {
      rysuj(p, t) {
        const po = t - CHWILE.zerwanie;
        if (po <= 0) {
          const y = yZebro + koniecRysy(p.rysa) * (yStopa - yZebro),
            pioro = (0.1 / KAMIEN.wys) * (yStopa - yZebro); // the tip thins out over ten centimetres, as on the canvas
          maska(rysa, `linear-gradient(#000 ${(y - pioro).toFixed(1)}px, transparent ${y.toFixed(1)}px)`);
          widac(rysa, y > yZebro);
          return;
        }
        if (!poZerwaniu) {
          poZerwaniu = true;
          widac(rysa, false);
          for (const e of [kamien, mrok, polowa, sciana, podloga]) widac(e, true);
        }
        // the halves: the open still is their place of rest
        const wroc = 1 - p.szczelina / OTWARTY.szczelina,
          pochyl = 1 - p.odchyl / OTWARTY.odchyl;
        polowa.style.transform =
          wroc > 0.002 ? `translateX(${(-wroc * d0).toFixed(2)}px) rotate(${(-pochyl * POLOWA.odchyl).toFixed(5)}rad)` : '';
        mrok.style.opacity = (1 - p.swiatloSzpary / OTWARTY.swiatloSzpary).toFixed(3);
        // the light
        const w = swiatloKadru(p, po),
          pioroS = 0.22 * (yPodloga - Y(lt)),
          ys = Y(lt) - zapasu + w.sciana * (yPodloga - Y(lt) + zapasu + pioroS),
          x0 = X(la) - zapasu,
          pioroP = 0.2 * (xs - x0),
          xp = x0 + w.podloga * (xs - x0 + pioroP);
        maska(sciana, `linear-gradient(#000 ${(ys - pioroS).toFixed(1)}px, transparent ${ys.toFixed(1)}px)`);
        maska(podloga, `linear-gradient(90deg, #000 ${(xp - pioroP).toFixed(1)}px, transparent ${xp.toFixed(1)}px)`);
        sciana.style.opacity = podloga.style.opacity = w.sila.toFixed(3);
        c.style.opacity = w.caly.toFixed(3); // what else differs between the stills goes over quietly
      },
      usun() {
        for (const e of warstwy) e.remove();
        c.style.opacity = '';
        S.zapas = null;
      },
    };
    return true;
  }
  on(win, 'resize', () => S.zapas && koniec(), { passive: true }); // its measures are those of one window

  // the whole stone has to be seen whole first: the silence counts from the moment its picture stands
  {
    const c = still('caly');
    // it stands from the moment it has been painted, not from the moment its file arrived
    const stoi = () =>
      win.requestAnimationFrame(() =>
        win.requestAnimationFrame(() => {
          S.stoiOd ||= performance.now();
          plan();
        }),
      );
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
        S.widac = e.isIntersecting && e.intersectionRatio > 0;
        if (!S.wWidoku && S.stan !== 'bylo') koniec();
        else if (!S.widac && S.stan === 'bylo' && S.scena && !naPlotnie()) void wejdz(); // unseen, the canvas takes over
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
    S.pz ??= await import(`./scena/poza.js${wersja}`).catch(() => null);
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
        rysaZGory: RYSA_OD,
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
    // The stills have begun the event: the canvas may join while only the hairline runs, where both show the same picture, and has
    // to be up before the stone gives. Later it waits for the end (koniec calls again)
    const zaPozno = () =>
      !!S.zapas && !(S.stan === 'rysa' && performance.now() - S.t0 < CHWILE.zerwanie - PRZEJECIE - 40);
    if (zaPozno()) return false;
    // After the end the picture stands still. A canvas that comes only now would lay its own drawing over the still: a small
    // change nobody asked for. It waits until the block has left the window (the observer below calls again); one that has
    // shown the block before (a lost context that is back) returns at once
    if (S.stan === 'bylo' && S.widac && !S.bylo) return false;
    sc.ustaw(pozaTeraz());
    const stoi = (await (sc.naEkranie?.() ?? true)) !== false;
    if (!stoi || S.scena !== sc || S.najem || zaPozno()) return false;
    if (S.zapas) sc.ustaw(pozaTeraz());
    if (S.stan === 'bylo' && S.widac && !S.bylo) return false; // the event ended, or the block came back, while the frame was awaited
    S.bylo = true;
    render('canvas');
    if (S.stan === 'czeka') {
      S.stoiOd = Math.max(S.stoiOd, performance.now() - CISZA + PRZEJECIE + 60); // the take-over has to be over and forgotten before anything moves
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

/* ---------- the start ---------- */
function webgl2() {
  try {
    return !!document.createElement('canvas').getContext('webgl2');
  } catch {
    return false;
  }
}
// The first WebGL context of a browser can hold the page for a quarter of a second, so a worker asks for one first and the page goes on.
// Only its yes counts. When it cannot ask, says no (some browsers have WebGL on the page but not in workers), breaks or stays silent,
// the page asks for itself as before, so the choice between canvas and stills is the same.
function webgl2WWatku() {
  return new Promise((gotowe) => {
    if (typeof Worker === 'undefined' || typeof OffscreenCanvas === 'undefined')
      return gotowe(false);
    let adres = '';
    let watek = null;
    let czas = 0;
    const koniec = (odpowiedz) => {
      clearTimeout(czas);
      watek?.terminate();
      if (adres) URL.revokeObjectURL(adres);
      gotowe(odpowiedz);
    };
    try {
      const pytanie = `let g = null;
try { g = new OffscreenCanvas(1, 1).getContext('webgl2', { powerPreference: 'high-performance' }); } catch {}
postMessage(!!g);`;
      adres = URL.createObjectURL(new Blob([pytanie], { type: 'text/javascript' }));
      watek = new Worker(adres);
      watek.onmessage = (e) => koniec(e.data === true);
      watek.onerror = () => koniec(false);
      czas = setTimeout(() => koniec(false), 1500);
    } catch {
      koniec(false);
    }
  });
}

let poczatek = null;
/**
 * Starts the block, once. The head of the page calls it as soon as this file is there, przekroj.js calls it again at the end of the
 * document: the stone is to break while the visitor still looks at it, so its scene is not kept waiting for the rest of a long page.
 * Resolves with the controller of startBlok1 plus `zeScena` (a promise: will there be a canvas), or null on a page without the block.
 */
export function start() {
  return (poczatek ??= (async () => {
    const doc = document;
    // the section has to be whole: what follows it in the document is the proof
    if (doc.readyState === 'loading' && !doc.querySelector('.blok1 ~ *'))
      await new Promise((ok) => doc.addEventListener('DOMContentLoaded', ok, { once: true }));
    const blok = doc.querySelector('.blok1');
    if (!blok) return null;
    const spokojnie = matchMedia('(prefers-reduced-motion: reduce)');
    const b = startBlok1({ blok, spokojnie });
    b.zeScena = (async () => {
      if (spokojnie.matches || navigator.connection?.saveData) return false;
      // the code of the scene is fetched while the browser is asked about WebGL2, not after it
      performance.mark('scena-prosba'); // the request for the scene starts (lab: scena-prosba, scena-gotowa)
      const modul = import(`./scena/scena.js${wersja}`);
      modul.catch(() => undefined);
      if (!(await webgl2WWatku()) && !webgl2()) return false;
      if (spokojnie.matches) return false; // the setting may have changed meanwhile
      modul
        .then(({ createScene }) => b.podlacz(createScene))
        .then((ok) => (ok ? performance.mark('scena-gotowa') : b.bezSceny()))
        .catch(() => b.bezSceny());
      return true;
    })();
    b.zeScena.then((bedzie) => bedzie || b.bezSceny());
    return b;
  })());
}

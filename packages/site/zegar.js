// The stone as a sundial in „Gdy dojdzie do naruszenia”. The one picture of the page is lent to this section (sterowanie.pozycz, PLOTNO.md) and stands exactly over
// its still. Its late shadow measures the 72 hours: it stands at its full length at the confirmation, moves by a finger for the events of the first hour,
// and as the visitor scrolls on it draws back into the stone.
//
// It explains and does not count: no clock, no number, nothing runs by itself. The hour is a pure function of the scroll and of the chosen event, so it goes back
// the same way. Nothing is asked of the page at rest. Without the scene, without JS and with reduced motion the stills of the section stay.
//
// In: [data-dol-plotno], the element that holds the still (an <img>, its object-fit and object-position are followed); the event stonekeep:stan { klucz: 'zdarzenie' }
// and data-po-godzinach on [data-wybor="zdarzenie"] (hours since the confirmation). Out: data-zegar="zywy" on the place while the live picture stands, and
// --godziny (0..1 of the 72 hours) on its section.
import { KADRY_ZEGARA, brzegi, wieczor } from './scena/wieczor.js';

const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
const TAU = 0.08; // s: the shown hour follows the asked one
// The 72 hours go by while one reads on. They start when the axis stands whole in the window, so the edge of the shadow is met where it begins, at „Stwierdzone”: on a wide
// window not before the section has come to its place either. Both in heights of the window
const OD = 0.05; // after the top of the section has reached the top of the window
const ILE = 0.55; // so long they run
const ILE_NISKI = 0.35; // a low picture (phone, tablet) is sooner out of sight: at least so long, and to the end while its top is still near the upper edge
const DO_NISKI = 0.08;

export function startZegar({ sterowanie }) {
  const miejsce = document.querySelector('[data-dol-plotno]');
  const obraz = miejsce?.querySelector('img');
  if (!obraz || !sterowanie.pozycz) return () => {};
  const sekcja = miejsce.closest('section') ?? miejsce;
  const off = [];
  const on = (t, ev, fn, o) => {
    t.addEventListener(ev, fn, o);
    off.push(() => t.removeEventListener(ev, fn, o));
  };
  // The live picture and its coloured edges come up together over the still
  const warstwa = document.createElement('div');
  warstwa.style.cssText = 'position:absolute;inset:0;overflow:hidden;pointer-events:none;opacity:0';
  const brzeg = document.createElement('div');
  brzeg.style.cssText = 'position:absolute;inset:0;z-index:1';
  warstwa.setAttribute('aria-hidden', 'true');
  warstwa.append(brzeg);
  let sc = null; // the scene while it is here
  let w = null; // the evening for the present box of the picture
  let box = [0, 0];
  let bieg = [0, 1]; // the scroll of the page at which the hours begin to go, and where they have gone
  let h0 = 0; // the hour they begin with: the edge of the shadow stands at the name of the event the clock starts from
  let zdarzenie = 0;
  let h = 0;
  let raf = 0;
  let ostatni = 0;
  let napisane = '';

  /** The layers of a value of background: a comma inside brackets does not part them. */
  function warstwy(v) {
    const o = [''];
    let glebia = 0;
    for (const z of v) {
      glebia += (z === '(') - (z === ')');
      if (z === ',' && !glebia) o.push('');
      else o[o.length - 1] += z;
    }
    return o.map((x) => x.trim());
  }
  /**
   * The still as the background of the place (phone, tablet: the <img> is put away there): its file, its place and width, and the layers that lie over it.
   * Only a plain size in pixels is followed; anything else: null, and the still stays.
   */
  function tlo() {
    const st = getComputedStyle(miejsce);
    const B = warstwy(st.backgroundImage);
    const i = B.findIndex((b) => b.startsWith('url('));
    if (i < 0) return null;
    const [szer, wys = 'auto'] = warstwy(st.backgroundSize)[i]?.split(' ') ?? [];
    const [x, y] = warstwy(st.backgroundPosition)[i]?.split(' ') ?? [];
    if (wys !== 'auto' || ![szer, x, y].every((v) => /^-?[\d.]+px$/.test(v ?? ''))) return null;
    return {
      zrodlo: B[i].slice(4, -1).replace(/"/g, ''),
      nad: B.slice(0, i),
      ...{ x: parseFloat(x), y: parseFloat(y), szer: parseFloat(szer) },
    };
  }
  const wTle = () => !obraz.getBoundingClientRect().width;

  /** The frame of the still as the browser shows it now, in pixels of the place: whatever object-fit and object-position the style sheet gives it. */
  function kadr() {
    const t = wTle() ? tlo() : null;
    const zrodlo = t ? t.zrodlo : obraz.currentSrc || obraz.src;
    const K =
      KADRY_ZEGARA[['wysoki', 'tablet'].find((n) => zrodlo.includes(`-${n}.`)) ?? 'szeroki'];
    const pelny = (x, y, k) => ({
      f: K.f * k,
      cx: x + K.cx * k,
      cy: y + K.cy * k,
      x0: x + K.x0 * k,
      x72: x + K.x72 * k,
      wys: K.wys,
      dno: K.dno,
      gora: y,
      wysokosc: K.h * k,
    });
    if (t) return pelny(t.x, t.y, t.szer / K.w);
    const m = miejsce.getBoundingClientRect();
    const r = obraz.getBoundingClientRect();
    const st = getComputedStyle(obraz);
    const [nw, nh] = [obraz.naturalWidth, obraz.naturalHeight];
    if (!nw || !r.width) return null;
    const [sx, sy] = [r.width / nw, r.height / nh];
    const s = { contain: Math.min(sx, sy), cover: Math.max(sx, sy), none: 1 }[st.objectFit] ?? sx;
    const [px, py] = st.objectPosition.split(' ').map((v, i) => {
      const wolne = i ? r.height - nh * s : r.width - nw * s;
      return v.endsWith('%') ? (parseFloat(v) / 100) * wolne : parseFloat(v) || 0;
    });
    return pelny(r.left - m.left + px, r.top - m.top + py, (s * nw) / K.w);
  }
  function zmierz() {
    const H = innerHeight || 1;
    const r = miejsce.getBoundingClientRect();
    const T = r.top + scrollY;
    // the lower edge of the axis with its names: the list, or the choice that has taken its place
    const os = [...sekcja.querySelectorAll('.godz li, [data-wybor="zdarzenie"] label')]
      .map((e) => e.getBoundingClientRect())
      .filter((q) => q.width && q.height);
    const cala = os.length ? Math.max(...os.map((q) => q.bottom)) + scrollY - H : T;
    const niskie = r.height < 0.7 * H;
    const od = niskie
      ? cala
      : Math.max(cala, sekcja.getBoundingClientRect().top + scrollY + OD * H);
    bieg = [od, niskie ? Math.max(T + DO_NISKI * H, od + ILE_NISKI * H) : od + ILE * H];
    // where the picture is cut narrower (phone) the first edge of the shadow lies left of „Stwierdzone”: the hours then begin a little later than at nought
    const k = kadr();
    const st = [
      ...sekcja.querySelectorAll('[data-opcja="zdarzenie:stwierdzone"], .godz li:nth-child(2)'),
    ]
      .map((e) => e.getBoundingClientRect())
      .find((q) => q.width && q.height);
    h0 = k && st ? clamp((72 * (st.left - r.left - k.x0)) / (k.x72 - k.x0), 0, 24) : 0;
  }
  const cel = () => {
    return Math.max(zdarzenie, h0 + (72 - h0) * clamp((scrollY - bieg[0]) / (bieg[1] - bieg[0])));
  };
  const pokaz = () => {
    const g = (h / 72).toFixed(2); // a hundred steps are enough for a style sheet
    if (g !== napisane) sekcja.style.setProperty('--godziny', (napisane = g));
    if (sc && w) sc.ustaw({ ...w.poza(h, ...box) });
  };
  function klatka(t) {
    raf = 0;
    const dt = ostatni ? clamp((t - ostatni) / 1000, 0.001, 0.05) : 1 / 60;
    ostatni = t;
    const c = cel();
    h = Math.abs(c - h) < 0.05 ? c : h + (c - h) * (1 - Math.exp(-dt / TAU));
    pokaz();
    if (h !== c) plan();
    else ostatni = 0;
  }
  const plan = () => {
    if (!raf && sc && !document.hidden && cel() !== h) raf = requestAnimationFrame(klatka);
  };
  function naWymiar() {
    zmierz();
    if (!sc) return;
    const k = kadr();
    if (!k) return;
    box = [miejsce.clientWidth, miejsce.clientHeight];
    w = wieczor(k);
    // what the style sheet lays over the still (a veil) lies over the live picture too
    brzeg.style.background = [...(wTle() ? (tlo()?.nad ?? []) : []), brzegi(k)].join(', ');
    h = cel();
    sc.gosc(w.swiatlo);
    pokaz();
  }

  const blisko = sterowanie.pozycz({
    miejsce: warstwa,
    ustaw(scena) {
      sc = scena;
      naWymiar();
    },
    stoi() {
      warstwa.style.transition = 'opacity 420ms';
      warstwa.style.opacity = '1';
      miejsce.setAttribute('data-zegar', 'zywy');
    },
    koniec() {
      sc = null;
      cancelAnimationFrame(raf);
      raf = ostatni = 0;
      warstwa.style.transition = 'none';
      warstwa.style.opacity = '0';
      miejsce.removeAttribute('data-zegar');
      sekcja.style.removeProperty('--godziny');
      napisane = '';
    },
  });
  miejsce.append(warstwa);
  // The still comes first: the canvas is asked for only when the picture of this window has arrived, for its place is the place of the canvas
  let jest = false;
  let wczytane = ''; // the file of the background that has arrived
  function przyjdz() {
    if (!jest) return blisko(false);
    if (!wTle()) return obraz.complete && obraz.naturalWidth ? blisko(true) : undefined;
    const z = tlo()?.zrodlo;
    if (!z) return undefined;
    if (z === wczytane) return blisko(true);
    const i = new Image(); // the same file the style sheet has asked for: it comes out of the memory of the browser
    i.src = z;
    return void i.decode().then(
      () => {
        wczytane = z;
        if (jest && tlo()?.zrodlo === z) blisko(true);
      },
      () => undefined,
    );
  }
  const io = new IntersectionObserver(
    ([e]) => {
      jest = e.isIntersecting;
      przyjdz();
    },
    { rootMargin: '60% 0px' },
  );
  io.observe(miejsce);
  off.push(() => io.disconnect());
  on(obraz, 'load', () => {
    naWymiar();
    przyjdz();
  });
  on(window, 'scroll', plan, { passive: true });
  on(window, 'resize', naWymiar, { passive: true });
  on(document, 'visibilitychange', plan);
  const ro = new ResizeObserver(naWymiar);
  ro.observe(miejsce);
  ro.observe(document.body); // what stands above may still change its height
  off.push(() => ro.disconnect());
  const czytaj = () => {
    const g = sekcja.querySelector('[data-wybor="zdarzenie"]')?.getAttribute('data-po-godzinach');
    zdarzenie = clamp(parseFloat(g) || 0, 0, 72);
    plan();
  };
  on(document, 'stonekeep:stan', (e) => {
    // the attributes of the page are written in the same turn, before or after this event
    if (e.detail?.klucz === 'zdarzenie') queueMicrotask(czytaj);
  });
  czytaj();
  return () => {
    sterowanie.pozycz(null);
    off.forEach((f) => f());
    warstwa.remove();
  };
}

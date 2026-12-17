// The hands of the chapter: ONE state (progress, branch, act, mode) and the only place that listens to events.
// In: the native scroll of the section, the buttons of the branch, „Pomiń animację”, the fine pointer, the size of the window,
// the setting of reduced motion, the visibility of the tab. Out: data attributes and custom properties on the section (the contract of
// test/selektory.mjs), the texts and still pictures of the act, and the pose for the scene (scene.ustaw) when there is a scene.
//
// Never: preventDefault on wheel, touch or keys, scrolling by itself (only the button „Pomiń animację” moves the page, once, at a click),
// waiting for an animation, a layout read in a loop. One write per frame; no requestAnimationFrame at rest, off screen or in a hidden tab.
// The pose is a pure function of the progress and the branch (partytura.js), so a jump by an anchor, a reload, the back button, a resize or a
// turn of the phone show the right picture at once and play nothing that was skipped.
//
// Contract with the HTML (all optional; what is not there is skipped):
//   section.rozdzial-sceny            the chapter; gets data-postep, data-akt, data-galaz, data-render, data-ruch and the properties
//                                     --postep, --akt-postep, --rozwin, --swiat (0..1) and --dlugosc (height of the chapter in viewport heights)
//   [data-scena-kadr]                 the sticky stage; gets data-stacja (the act of the picture), the canvas is put next to the still
//   [data-tekst="id"]                 a text of an act: data-widoczne="1|0" and --widocznosc 0..1 (ids: przed swiatlo skala anamorfoza
//                                     anamorfoza-napis druga-strona wybor wybor-dostep wybor-usuniecie cien); [data-anamorfoza-tekst] = anamorfoza-napis
//   [data-kadr-akt="id"]              a still picture of an act: data-widoczne="1" for the act of the present progress (no scene, reduced motion)
//   [data-galaz-przycisk="dostep|usuniecie"] (or buttons named „Dostęp” / „Usunięcie”)   the branch, aria-pressed
//   [data-pomin] (or the button „Pomiń animację”)   moves to the report and focuses it
//   [data-raport] [data-wiersz]       the report; data-stan="ukryty|przejscie|pelny"; its rows lie on the rules of the straightened shadow
import { startCienWie } from './cien-wie.js';
import { AKTY, DLUGOSC, ETYKIETY, STACJE, calosc, poza as policz } from './partytura.js';

const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
const lerp = (a, b, t) => a + (b - a) * t;
const TAU_P = 0.055; // s: the follower of progress (only while the scroll moves; it dies out in about a third of a second)
const POSTOJ_MS = 140; // a page that has not moved for so long has come to rest: inside a flight the eye then goes on to the nearer whole picture
const DOJAZD = 10; // 1/s, how it goes there: critically damped, two thirds of a second, no overshoot
// Where the four places lie in the still pictures of acts 5 and 6, as shares of the picture [x, y, width, height]: for the version without the live scene
const NISZE_KADRU = {
  szeroki: {
    'druga-strona': {
      profil: [0.7685, 0.3227, 0.1429, 0.2385],
      payu: [0.6187, 0.5245, 0.0994, 0.1803],
      p24: [0.4939, 0.3456, 0.0786, 0.1654],
      faktura: [0.4083, 0.4897, 0.0674, 0.1685],
    },
    dostep: {
      profil: [0.7669, 0.324, 0.1434, 0.2392],
      payu: [0.6173, 0.5255, 0.0991, 0.1803],
      p24: [0.4933, 0.3473, 0.0781, 0.1647],
      faktura: [0.4085, 0.4905, 0.0667, 0.1676],
    },
    usuniecie: {
      profil: [0.7485, 0.307, 0.138, 0.2401],
      payu: [0.6019, 0.5136, 0.0974, 0.1814],
      p24: [0.4785, 0.3324, 0.078, 0.1701],
      faktura: [0.393, 0.4813, 0.0674, 0.1728],
    },
  },
  wysoki: {
    'druga-strona': {
      profil: [0.6504, 0.3673, 0.232, 0.118],
      payu: [0.4071, 0.4671, 0.1613, 0.0892],
      p24: [0.2046, 0.3786, 0.1277, 0.0818],
      faktura: [0.0656, 0.4499, 0.1094, 0.0833],
    },
    dostep: {
      profil: [0.6482, 0.368, 0.2329, 0.1183],
      payu: [0.4054, 0.4676, 0.1609, 0.0892],
      p24: [0.2041, 0.3794, 0.1267, 0.0815],
      faktura: [0.0665, 0.4503, 0.1083, 0.0829],
    },
    usuniecie: {
      profil: [0.6122, 0.3596, 0.2238, 0.1186],
      payu: [0.3746, 0.4617, 0.1579, 0.0896],
      p24: [0.1745, 0.3722, 0.1264, 0.084],
      faktura: [0.0358, 0.4457, 0.1092, 0.0854],
    },
  },
};
const TAU_B = 0.09; // s: the follower of the branch (a change goes on from the present position, about a quarter of a second)
const TAU_O = 0.13; // s: the follower of the reflection
const SKOK = 0.2; // a jump of progress in one step is an anchor, a reload or a flick of the page: shown at once
const WEJSCIE_MS = 2600; // the one slow pass of the glint at loading
const KLUCZ_GALEZI = 'stonekeep-galaz';
// A run of the grain until the scene's own torZiarna(t) is there: rolls over the top, reaches the edge, falls with gravity
const torDomyslny = (t) => {
  const a = clamp(t / 0.45);
  const f = clamp((t - 0.45) / 0.55);
  return {
    ziarnoX: lerp(-0.35, 0.02, a),
    ziarnoY: 3.04 - 3.2 * f * f,
    ziarnoZ: 0.1,
    ziarnoObrot: 720 * t,
  };
};

export function startSterowanie({ rozdzial, spokojnie } = {}) {
  const sec = rozdzial ?? document.querySelector('section.rozdzial-sceny');
  if (!sec) return { podlacz: async () => false, zniszcz() {}, stan: () => null };
  const doc = sec.ownerDocument;
  const win = doc.defaultView;
  const kadr = sec.querySelector('[data-scena-kadr]');
  const still = sec.querySelector('img[data-still]');
  const calmQ = spokojnie ?? win.matchMedia('(prefers-reduced-motion: reduce)');
  const fineQ = win.matchMedia('(hover: hover) and (pointer: fine)');
  const off = [];
  let roObs = null;
  const on = (t, ev, fn, o) => {
    t.addEventListener(ev, fn, o);
    off.push(() => t.removeEventListener(ev, fn, o));
  };

  /* ---------- the state ---------- */
  const S = {
    p: 0, // progress of the scroll (the truth)
    pd: 0, // progress shown (follows p for a moment)
    b: 0, // branch asked for: 0 access, 1 deletion
    bd: 0, // branch shown
    galaz: 'dostep',
    tryb: calmQ.matches ? 'druk' : 'ruch',
    uklad: 'szeroki',
    render: 'still',
    widoczna: true,
    wejscie: 1, // 1 = the glint at rest
    wejscieOd: 0,
    odb: { az: 0, wys: 0, w: 0, cel: 0 },
    scena: null,
    hero: null,
    punkt: null,
    torZiarna: null,
    heroZ: null,
    droga: null,
    dalej: null,
    wnetrze: true,
    tScroll: 0,
    czekaOdp: false,
    odpowiedziala: false,
    pokaz: 'still',
    v: 0, // how fast the eye goes while it finishes a flight by itself
    skok: true, // the next picture stands at once: the first one, and after a jump
    skokOd: 0, // when the last jump was
    wchodzi: null, // the canvas while it is coming up over the still
    blisko: true, // the frame of the chapter is in view or within two windows of it
    najem: null, // who has the canvas on loan
  };
  const M = {
    pas: null,
    wys: {},
    T: 0,
    H: 0,
    h: 0,
    w: 0,
    off: 0,
    sticky: 0,
    reguly: [],
    raportWKadrze: false,
  };
  const zapis = new Map(); // what was written last: a write only when the value changed
  const set = (el, name, v) => {
    const k = el;
    let m = zapis.get(k);
    if (!m) zapis.set(k, (m = {}));
    if (m[name] === v) return;
    m[name] = v;
    if (name.startsWith('--')) el.style.setProperty(name, v);
    else el.setAttribute(name, v);
  };

  const cienWie = startCienWie({ sec, stan: S, on, plan: () => plan() });

  /* ---------- the elements the page offers ---------- */
  const teksty = new Map(); // id -> [elements]
  const dodajTekst = (id, el) => (teksty.get(id) ?? teksty.set(id, []).get(id)).push(el);
  for (const el of doc.querySelectorAll('[data-tekst]')) dodajTekst(el.dataset.tekst, el);
  for (const el of doc.querySelectorAll('[data-akt-id]')) dodajTekst(el.dataset.aktId, el);
  for (const el of doc.querySelectorAll('[data-galaz-tekst]'))
    dodajTekst(`wybor-${el.dataset.galazTekst}`, el);
  for (const el of doc.querySelectorAll('[data-anamorfoza-tekst]'))
    dodajTekst('anamorfoza-napis', el);
  const stille = [...sec.querySelectorAll('[data-kadr-akt]')];
  // Names on the niches of the other side: HTML, placed every frame from scena.kotwice().nisze. aria-hidden: the same facts stand in the text of the act.
  const akty = sec.querySelector('.akty');
  const NISZE = [
    ['faktura', 'Faktura', { dostep: 'w kopii', usuniecie: 'decyduje człowiek' }],
    ['p24', 'Przelewy24', { dostep: 'pyta człowiek', usuniecie: 'pisze człowiek' }],
    ['payu', 'PayU', { dostep: 'pyta człowiek', usuniecie: 'karty usunięte' }],
    ['profil', 'Profil klienta', { dostep: 'w kopii', usuniecie: 'usunięty' }],
  ]; // from left to right: where two names would meet, the one further in gives way
  const etykiety = akty
    ? NISZE.map(([id, nazwa, stany]) => {
        const el = doc.createElement('div');
        el.className = 'etykieta';
        el.dataset.etykieta = id;
        el.setAttribute('aria-hidden', 'true');
        const n = doc.createElement('b');
        n.textContent = nazwa;
        const st = doc.createElement('i');
        el.append(n, st);
        akty.append(el);
        return { id, el, st, stany, w: 0, h: 0 };
      })
    : [];
  const raport = doc.querySelector('[data-raport]');
  const byName = (name) =>
    [...sec.querySelectorAll('button')].find((b) => b.textContent.trim() === name);
  let guziki = [...sec.querySelectorAll('[data-galaz-przycisk],[data-wybierz-galaz]')];
  if (!guziki.length) guziki = ['Dostęp', 'Usunięcie'].map(byName).filter(Boolean);
  const galazGuzika = (g, i) =>
    g.dataset.galazPrzycisk ?? g.dataset.wybierzGalaz ?? ['dostep', 'usuniecie'][i];
  const pomin = sec.querySelector('[data-pomin]') ?? byName('Pomiń animację');
  if (pomin) pomin.hidden = false; // always there, in every mode
  for (const g of guziki) g.hidden = false;

  /* ---------- measuring: once after load, fonts, a resize; never in the frame loop ---------- */
  // the same condition as in przekroj.css and przekroj-mobile.css
  const SZEROKI = '(min-width: 64em), (min-width: 35em) and (max-height: 33em)';
  const windowShape = () => (win.matchMedia(SZEROKI).matches ? 'szeroki' : 'wysoki');
  let zmierzone = false;
  function zmierz() {
    const sy = win.scrollY;
    const r = sec.getBoundingClientRect();
    const kr = kadr ? kadr.getBoundingClientRect() : r;
    M.T = r.top + sy;
    M.H = r.height;
    M.h = kr.height || win.innerHeight;
    M.w = kr.width || win.innerWidth;
    M.sticky = kadr ? parseFloat(win.getComputedStyle(kadr).top) || 0 : 0;
    // where the stage sits in the section before it sticks: only readable while it has not stuck (the page puts it first, so 0 otherwise)
    // (once the section has scrolled past the top of the window the stage is stuck or about to stick: its place is not the one in the section)
    const sklejona = r.top < M.sticky + 2;
    if (!sklejona) M.off = Math.max(0, kr.top - r.top);
    // The rules of the report: every line it draws itself (its upper edge on the phone, the rows, the note under them), where the browser puts it: the edge
    // of a box goes to a whole point of the screen, the line lies inside it. The shadow comes to rest on exactly these points
    M.reguly = [];
    if (raport && kadr) {
      M.raportWKadrze = kadr.contains(raport) || !!raport.closest('.akty');
      // the browser's own step: a point of the screen; where a window only pretends to be finer (the phone view of a desktop browser), a whole CSS pixel.
      // The lines are 1.5 px in the style sheet, so their width tells which
      const dpr = win.devicePixelRatio || 1;
      const szer = parseFloat(
        win.getComputedStyle(raport.querySelector('[data-wiersz]')).borderBottomWidth,
      );
      const d = Math.abs(szer - Math.max(1, Math.floor(1.5 * dpr)) / dpr) < 0.02 ? dpr : 1;
      const punkt = (v) => Math.round(v * d) / d;
      const linia = (el, strona) => {
        const st = win.getComputedStyle(el);
        const gr = parseFloat(st[`border${strona}Width`]);
        if (!(gr > 0)) return;
        const q = el.getBoundingClientRect();
        const x = punkt(q.left - kr.left);
        const y =
          strona === 'Top' ? punkt(q.top - kr.top) + gr / 2 : punkt(q.bottom - kr.top) - gr / 2;
        // y: relative to the stage, when the report rides in it; yDoc: in the page
        M.reguly.push({
          x,
          szer: punkt(q.right - kr.left) - x,
          pol: gr / 2,
          yStage: y,
          yDoc: y + kr.top + sy,
        });
      };
      linia(raport, 'Top');
      for (const el of raport.querySelectorAll('[data-wiersz], .przypis')) linia(el, 'Bottom');
      // the shadow is cut into five: a report with fewer lines takes the last bands onto its last line
      while (M.reguly.length && M.reguly.length < 5) M.reguly.push(M.reguly.at(-1));
      M.reguly.length = Math.min(5, M.reguly.length);
    }
    // Phone and upright tablet: the words lie on the picture and push it up, each act by the height of its own words, and only while they stand.
    // In half-frames of the lens: the scene draws what comes into view below, so no edge and no empty ground is ever seen.
    M.pas = null;
    M.wys = {};
    if (S.uklad === 'wysoki') {
      const H = M.h || 1;
      M.pas = {};
      for (const id of ['skala', 'anamorfoza', 'druga-strona', 'wybor', 'cien']) {
        const el = sec.querySelector(`.akt[data-akt-id="${id}"]`);
        M.wys[id] = el ? el.offsetHeight : 0;
        M.pas[id] = M.wys[id] / H;
      }
      // the last act: the line of the floor goes onto the top rule of the report, but the top of the stone stays 12 px under the edge of the screen
      if (S.rama) {
        const f = S.rama(M.w, H, S.uklad).f;
        M.pas.cien =
          (-2 * Math.max(H - M.wys.cien - (H - 218 - 0.124 * f), f * 0.5195 + 230 - H)) / H;
      } else M.pas.cien = 0;
    }
    zmierzone = true;
  }
  const dlugosc = () => (S.tryb === 'druk' ? DLUGOSC.druk : DLUGOSC[S.uklad]);
  function ustawDlugosc() {
    sec.style.setProperty('--dlugosc', String(dlugosc()));
  }

  // progress from the scroll: arithmetic on cached numbers, no layout read
  function przelicz() {
    const sy = win.scrollY;
    const L = Math.max(1, M.H - M.h - M.off);
    return clamp((sy - (M.T + M.off - M.sticky)) / L);
  }
  const stageTop = () => {
    const sy = win.scrollY;
    return Math.min(Math.max(M.T + M.off - sy, M.sticky), M.T + M.H - M.h - sy);
  };

  /* ---------- the frame ---------- */
  let raf = 0;
  let ostatni = 0;
  let brudny = true; // something has to be written
  const mozna = () => !doc.hidden && (S.widoczna || brudny);
  const plan = () => {
    if (raf || !mozna()) return;
    raf = win.requestAnimationFrame(klatka);
  };

  function klatka(t) {
    raf = 0;
    const dt = ostatni ? clamp((t - ostatni) / 1000, 0.001, 0.05) : 1 / 60;
    ostatni = t;
    let rusza = false;
    const druk = S.tryb === 'druk';
    if (!S.widoczna || druk) {
      S.pd = calosc(S.p);
      S.v = 0;
      S.bd = S.b;
      S.wejscie = 1;
      S.odb.w = 0;
    } else {
      const cel = calosc(S.p);
      if (cel !== S.p && t - S.tScroll > POSTOJ_MS) {
        // the page has come to rest inside a flight: the eye finishes the way to the nearer whole picture, softly at both ends, and the page stays where it is
        const d = S.pd - cel;
        const k = S.v + DOJAZD * d;
        const e = Math.exp(-DOJAZD * dt);
        S.pd = cel + (d + k * dt) * e;
        S.v = (S.v - DOJAZD * k * dt) * e;
        if (Math.abs(S.pd - cel) < 3e-4 && Math.abs(S.v) < 4e-3) {
          S.pd = cel;
          S.v = 0;
        } else rusza = true;
      } else if (S.pd !== S.p || cel !== S.p) {
        S.v = 0;
        if (cel !== S.p) rusza = true; // wait for the rest
        S.pd += (S.p - S.pd) * (1 - Math.exp(-dt / TAU_P));
        // the arrival stays soft, but it ends exactly on the target: a resting picture is the same from both sides (within 0.0015, or after 0.6 s of quiet)
        if (Math.abs(S.p - S.pd) < 1.5e-3 || (cel === S.p && t - S.tScroll > 600)) S.pd = S.p;
        else rusza = true;
      }
      if (S.bd !== S.b) {
        S.bd += (S.b - S.bd) * (1 - Math.exp(-dt / TAU_B));
        if (Math.abs(S.b - S.bd) < 2e-3) S.bd = S.b;
        else rusza = true;
      }
      if (S.wejscie < 1 && S.p >= AKTY[0][2]) S.wejscie = 1; // the glint is for the first picture only
      if (S.wejscie < 1) {
        S.wejscie = clamp((t - S.wejscieOd) / WEJSCIE_MS);
        if (S.wejscie < 1) rusza = true;
      }
      const o = S.odb;
      if (Math.abs(o.cel - o.w) > 2e-3) {
        o.w += (o.cel - o.w) * (1 - Math.exp(-dt / TAU_O));
        rusza = true;
      } else o.w = o.cel;
      if (cienWie.krok(dt)) rusza = true;
    }
    // the next frame is asked for before the pose goes to the scene, which then asks for its own: so the scene draws after this function, in the same frame,
    // and the picture stands where the words and the names already are (the other way round it was one frame behind)
    if (rusza) plan();
    else ostatni = 0;
    pisz(rusza);
    brudny = false;
  }

  function opcje() {
    return {
      druk: S.tryb === 'druk',
      wejscie: S.wejscie,
      hero: S.hero ?? undefined,
      punkt: S.punkt ?? undefined,
      droga: S.droga ?? undefined,
      dalej: S.dalej ?? undefined,
      pas: M.pas ?? undefined,
    };
  }

  /** The places in the still of the act as it lies in the window (object-fit: cover), in pixels of the frame; asked of the page once for a still and a window. */
  let kadrNisz = { klucz: '', nisze: null };
  function niszeKadru(stacja) {
    const obraz = stille
      .find((el) => el.dataset.kadrAkt === stacja && (el.dataset.wariant ?? S.galaz) === S.galaz)
      ?.querySelector('img');
    const plik = obraz?.currentSrc || '';
    const klucz = [stacja, S.galaz, M.w, M.h, plik].join();
    if (kadrNisz.klucz === klucz) return kadrNisz.nisze;
    const T = NISZE_KADRU[plik ? (plik.includes('-wysoki.') ? 'wysoki' : 'szeroki') : S.uklad];
    const N = T[stacja] ?? (stacja === 'wybor' ? T[S.galaz] : null);
    kadrNisz = { klucz, nisze: null };
    if (!N || !obraz || !kadr) return null;
    const r = obraz.getBoundingClientRect();
    const k = kadr.getBoundingClientRect();
    if (!r.width || !r.height) return (kadrNisz = { klucz: '', nisze: null }).nisze;
    const [nw, nh] = T === NISZE_KADRU.wysoki ? [780, 1920] : [1440, 1080];
    const s = Math.max(r.width / nw, r.height / nh);
    const [px, py] = win
      .getComputedStyle(obraz)
      .objectPosition.split(' ')
      .map((v) => parseFloat(v) / 100);
    const x0 = r.left - k.left + (r.width - nw * s) * px;
    const y0 = r.top - k.top + (r.height - nh * s) * py;
    kadrNisz.nisze = Object.fromEntries(
      Object.entries(N).map(([id, [x, y, w, h]]) => [
        id,
        {
          x: x0 + x * nw * s,
          y: y0 + y * nh * s,
          szer: w * nw * s,
          wys: h * nh * s,
          widoczna: true,
        },
      ]),
    );
    return kadrNisz.nisze;
  }

  // visible only while the niches are: from the arrival round the letter to the end of the rest of the choice
  function etykietuj(stan) {
    if (!etykiety.length) return;
    const sc = S.scena;
    const w = stan.postep;
    const zywa = S.tryb !== 'druk' && sc && S.pokaz === 'canvas';
    const e = !S.widoczna || stan.poza.swiat < 0.5 ? 0 : stan.etykiety;
    if (!(e > 0)) {
      // asks nothing of the page: a question about a size would make it lay itself out in every frame
      for (const t of etykiety) {
        set(t.el, '--e', '0');
        set(t.el, 'data-widoczne', '0');
        t.nad = false;
      }
      return;
    }
    const nisze = zywa ? sc.kotwice?.()?.nisze : niszeKadru(stan.stacja);
    const cw = (zywa && kanal.canvas?.clientWidth) || M.w;
    const ch = (zywa && kanal.canvas?.clientHeight) || M.h;
    const stoja = []; // the names that have their place already: two of them never lie on one another
    for (const t of etykiety) {
      const pt = nisze?.[t.id];
      if (!pt || !pt.widoczna || !Number.isFinite(pt.x + pt.y + pt.szer + pt.wys)) {
        set(t.el, '--e', '0');
        set(t.el, 'data-widoczne', '0');
        t.nad = false;
        continue;
      }
      const txt = w < ETYKIETY.stany ? '' : (t.stany[S.galaz] ?? '');
      if (t.st.textContent !== txt) {
        t.st.textContent = txt;
        t.w = 0;
      }
      if (!t.w) {
        t.w = t.el.offsetWidth;
        t.h = t.el.offsetHeight;
      }
      const m = 10;
      const gx = cw > 900 ? cw * 0.42 : m; // not over the text of the act
      let x = clamp(pt.x + pt.szer / 2 - t.w / 2, gx, Math.max(gx, cw - t.w - m));
      // under its place; above it when it would lie on another one (on a phone), and then it stays there, so that nothing jumps while the picture moves
      const naInnej = (y) =>
        etykiety.some((o) => {
          const n = nisze[o.id];
          return (
            o !== t &&
            n?.widoczna &&
            x < n.x + n.szer + 4 &&
            x + t.w > n.x - 4 &&
            y < n.y + n.wys &&
            y + t.h > n.y
          );
        });
      const pod = clamp(pt.y + pt.wys + 6, m + 44, Math.max(m + 44, ch - t.h - m));
      const nad = pt.y - t.h - 6;
      t.nad ||= naInnej(pod) && nad > m + 44 && !naInnej(nad);
      const y = t.nad ? Math.max(m + 44, nad) : pod;
      for (const o of stoja) {
        if (y >= o.y + o.h || y + t.h <= o.y || x >= o.x + o.w + 8 || x + t.w + 8 <= o.x) continue;
        x = x + t.w / 2 < o.x + o.w / 2 ? Math.max(gx, o.x - t.w - 8) : o.x + o.w + 8;
      }
      stoja.push({ x, y, w: t.w, h: t.h });
      set(t.el, '--ex', `${x.toFixed(1)}px`);
      set(t.el, '--ey', `${y.toFixed(1)}px`);
      set(t.el, '--e', e.toFixed(2));
      set(t.el, 'data-widoczne', e > 0.5 ? '1' : '0');
    }
  }

  // the pose for the scene: the score, the run of the grain, and where the pointer holds the reflection
  function pozaZ(stan) {
    const pose = { ...stan.poza };
    if (pose.ziarno > 0) Object.assign(pose, (S.torZiarna ?? torDomyslny)(stan.ziarnoT));
    const o = S.odb;
    if (o.w > 0.002 && S.tryb !== 'druk') {
      const w = o.w * (1 - clamp(pose.swiat * 2)); // the reflection explores the stone, not the quarry
      pose.oknoAzymut = lerp(pose.oknoAzymut, o.az, w);
      // the score leaves the height of the lamp to the scene's own first picture; the pointer moves it around that value
      const lampa = pose.lampaWysokosc ?? S.hero?.lampaWysokosc ?? 4;
      pose.lampaWysokosc = Math.max(0.5, lampa + o.wys * w);
    }
    if (S.tryb !== 'druk') cienWie.dodaj(pose);
    return pose;
  }
  const pozaTeraz = () => pozaZ(policz(S.pd, S.bd, S.uklad, opcje()));

  function pisz(rusza) {
    const stan = policz(S.pd, S.bd, S.uklad, opcje());
    const cel = policz(S.p, S.b, S.uklad, { druk: S.tryb === 'druk' }); // what the attributes tell: where the scroll is
    set(sec, 'data-postep', S.p.toFixed(4));
    set(sec, 'data-oko', S.pd.toFixed(4)); // where the eye of the picture is now: it follows the scroll
    set(sec, 'data-akt', cel.akt);
    set(sec, 'data-galaz', S.galaz);
    const czeka = S.scena && S.render === 'canvas' && !S.wnetrze && stan.poza.swiat > 0;
    S.pokaz = czeka ? 'still' : S.render;
    set(sec, 'data-render', S.tryb === 'druk' ? 'druk' : S.pokaz);
    set(sec, 'data-ruch', rusza ? '1' : '0');
    set(sec, '--postep', S.p.toFixed(4));
    set(sec, '--akt-postep', stan.aktPostep.toFixed(3));
    set(sec, '--rozwin', stan.rozwin.toFixed(3));
    set(sec, '--swiat', stan.poza.swiat.toFixed(3)); // 0 the stone in its room (dark text), 1 the quarry (light text)
    // the dark ground lies only under words: from below on the phone (as high as the words), from the left on the desktop
    set(sec, '--zaslona-dol', stan.zaslona.dol.toFixed(3));
    set(sec, '--zaslona-bok', stan.zaslona.bok.toFixed(3));
    if (S.uklad === 'wysoki') {
      let s = 0;
      let h = 0;
      for (const id of ['skala', 'anamorfoza', 'druga-strona', 'wybor']) {
        s += stan.pas[id];
        h += stan.pas[id] * (M.wys[id] ?? 0);
      }
      if (s > 0.001) set(sec, '--zaslona-h', `${(h / s).toFixed(1)}px`);
    }
    if (kadr)
      set(kadr, 'data-mrok', S.pokaz === 'canvas' ? (stan.poza.swiat > 0.5 ? '1' : '0') : ''); // the header takes the tone of the picture, not of the act: an act may begin in the room and end in the rock
    if (S.wchodzi && !S.wnetrze && stan.poza.swiat > 0) {
      Object.assign(S.wchodzi.style, { transition: 'none', opacity: 0 });
      S.wchodzi = null;
    }
    if (kadr) {
      set(kadr, 'data-skok', S.skok ? '1' : '0'); // before the act changes: its still does not come up out of the dark
      set(kadr, 'data-stacja', stan.stacja);
    }
    // texts and stills of the act
    for (const [id, els] of teksty) {
      const v = stan.teksty[id] ?? 0;
      const w = v.toFixed(2);
      for (const el of els) {
        set(el, '--widocznosc', w);
        set(el, 'data-widoczne', v > 0.5 ? '1' : '0');
      }
    }
    // A still is fetched only where the page may need it: while there is no canvas, or the inside is not ready, the one of this act and of the next.
    // Whoever scrolls with the live scene loads none of them
    const bezSceny = S.tryb === 'druk' || S.render !== 'canvas' || !S.wnetrze;
    const teraz = AKTY.findIndex(([id]) => id === stan.stacja);
    for (const el of stille) {
      const daleko = AKTY.findIndex(([id]) => id === el.dataset.kadrAkt) - teraz;
      if (bezSceny && S.p > 0 && Math.abs(daleko) <= (S.najem ? 0 : 1)) set(el, 'data-blisko', '1');
      set(el, 'data-widoczne', daleko === 0 ? '1' : '0');
    }
    if (raport)
      set(
        raport,
        'data-stan',
        stan.rozwin < 0.02 ? 'ukryty' : stan.rozwin > 0.995 ? 'pelny' : 'przejscie',
      );
    // the scene; while it is still being made it gets the pose of now on every change, so its first picture is never one of the past
    const sc = S.scena;
    if (S.wPrzygotowaniu && S.render !== 'canvas') S.wPrzygotowaniu.ustaw(pozaZ(stan));
    if (sc && S.render === 'canvas' && S.widoczna) {
      try {
        sc.ustaw(pozaZ(stan));
        if (stan.rozwin > 0 && M.reguly.length && sc.reguly) sc.reguly(reguly());
      } catch {
        wolno();
      }
    }
    etykietuj(stan); // after the pose: the names ask the scene where the places are now. Before it, a jump into these acts left them without names
  }

  // the five rules in CSS px from the corner of the canvas
  function reguly() {
    if (M.raportWKadrze)
      return M.reguly.map((q) => ({
        x: q.x,
        y: q.yStage,
        szer: q.szer,
        pol: q.pol,
        // the report under the frame takes the same lines over in HTML: the canvas lets go of them in time
        kryje: 0.24 * clamp((0.998 - S.pd) * 250),
      }));
    const top = stageTop();
    const sy = win.scrollY;
    return M.reguly.map((q) => ({ x: q.x, y: q.yDoc - sy - top, szer: q.szer, pol: q.pol }));
  }

  /* ---------- scroll, jumps, size ---------- */
  function naScroll() {
    if (!zmierzone) return;
    const p = przelicz();
    if (p === S.p) return;
    const skok = Math.abs(p - S.p) > SKOK;
    S.p = p;
    S.tScroll = win.performance.now();
    if (skok) S.skokOd = S.tScroll;
    if (S.scena && !S.odpowiedziala) S.czekaOdp = S.odpowiedziala = true; // armed once, after the take-over
    if (skok || S.tryb === 'druk') S.pd = calosc(p); // an anchor, a reload, the back button: the right pose at once, nothing is replayed
    // the mark of a jump stays until the next ordinary movement; what comes within 0.7 s of it (the browser sets the place right by a pixel) still belongs to it:
    // on a busy page two writes may pass before the first one is painted
    S.skok = skok || (S.skok && S.tScroll - S.skokOd < 700);
    brudny = true;
    plan();
  }
  function przemierz(snap = true, zachowaj = false) {
    const staryUklad = S.uklad;
    const stare = S.p;
    S.uklad = windowShape();
    ustawDlugosc();
    zmierz();
    // a resize, a turn or a change of mode changes the length of the chapter: the visitor stays at the same progress, not at the same pixel
    if (zachowaj && zmierzone) {
      const y = M.T + M.off - M.sticky + stare * Math.max(1, M.H - M.h - M.off);
      if (Math.abs(y - win.scrollY) > 2 && stare > 0 && stare < 1)
        win.scrollTo({ top: y, behavior: 'instant' });
    }
    S.p = przelicz();
    if (snap) {
      S.pd = calosc(S.p);
      S.bd = S.b;
    }
    S.hero = heroZ(...boxObrazu(), S.uklad);
    brudny = true;
    if (S.uklad !== staryUklad && S.scena) przeladuj();
    else if (S.uklad !== staryUklad && kanal.createScene && !calmQ.matches)
      podlacz(kanal.createScene); // the scene was dropped (too slow, lost): a new shape of the window is a new chance
    plan();
  }
  let pomiarRaf = 0;
  const przemierzPozniej = () => {
    if (pomiarRaf) return;
    pomiarRaf = win.requestAnimationFrame(() => {
      pomiarRaf = 0;
      przemierz(true, true);
    });
  };
  on(win, 'scroll', naScroll, { passive: true });
  on(win, 'resize', przemierzPozniej, { passive: true });
  on(win, 'orientationchange', przemierzPozniej);
  on(win, 'pageshow', (e) => e.persisted && przemierzPozniej());
  on(win, 'hashchange', () => win.requestAnimationFrame(naScroll));
  on(win, 'load', przemierzPozniej);
  doc.fonts?.ready?.then(() => przemierz(false)).catch(() => {});
  if (win.ResizeObserver) {
    const ro = new win.ResizeObserver(przemierzPozniej);
    roObs = ro;
    ro.observe(sec);
    if (kadr) ro.observe(kadr);
    if (raport) ro.observe(raport);
    off.push(() => ro.disconnect());
  }
  if (win.IntersectionObserver) {
    const io = new win.IntersectionObserver(
      ([e]) => {
        S.widoczna = e.isIntersecting;
        uspij();
        brudny = true;
        if (S.widoczna) S.pd = S.p; // coming back on screen: the right picture at once
        plan();
      },
      { rootMargin: '10% 0px' },
    );
    io.observe(kadr ?? sec); // the frame stays on screen longer than its section
    off.push(() => io.disconnect());
    const io2 = new win.IntersectionObserver(
      ([e]) => {
        S.blisko = e.isIntersecting;
        rozdaj();
      },
      { rootMargin: '200% 0px' }, // a canvas on loan needs half a second for the way back: it must stand before the frame comes into view again
    );
    io2.observe(kadr ?? sec);
    off.push(() => io2.disconnect());
  }
  /** The scene works only where it is seen: in the chapter, or where it has been lent to. */
  function uspij() {
    if (!S.scena) return;
    if (!doc.hidden && (S.widoczna || S.najem || S.wraca)) S.scena.wznow?.();
    else S.scena.zatrzymaj?.();
  }
  on(doc, 'visibilitychange', () => {
    uspij();
    if (!doc.hidden) {
      S.pd = S.p;
      brudny = true;
      plan();
    }
  });

  /* ---------- reduced motion, live ---------- */
  function naSpokojnie() {
    S.tryb = calmQ.matches ? 'druk' : 'ruch';
    S.wejscie = 1;
    S.odb.cel = 0;
    S.odb.w = 0;
    if (S.tryb === 'druk' && S.najem) void odbierz();
    przemierz(true, true);
  }
  calmQ.addEventListener?.('change', naSpokojnie);
  off.push(() => calmQ.removeEventListener?.('change', naSpokojnie));

  /* ---------- the branch ---------- */
  function ustawGalaz(g, { zapisz = true } = {}) {
    if (g !== 'dostep' && g !== 'usuniecie') return;
    S.galaz = g;
    S.b = g === 'usuniecie' ? 1 : 0;
    if (S.tryb === 'druk' || !S.widoczna) S.bd = S.b;
    guziki.forEach((el, i) => el.setAttribute('aria-pressed', String(galazGuzika(el, i) === g)));
    if (zapisz) {
      try {
        win.sessionStorage.setItem(KLUCZ_GALEZI, g);
      } catch {
        /* storage blocked: the choice lives as long as the page */
      }
    }
    brudny = true;
    plan();
  }
  guziki.forEach((el, i) => {
    on(el, 'click', () => ustawGalaz(galazGuzika(el, i)));
    on(el, 'keydown', (e) => {
      // arrows only move the focus inside the pair; they scroll nothing, so nothing is prevented
      if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
      guziki[(i + (e.key === 'ArrowRight' ? 1 : guziki.length - 1)) % guziki.length]?.focus();
    });
  });
  try {
    const zap = win.sessionStorage.getItem(KLUCZ_GALEZI);
    if (zap) ustawGalaz(zap, { zapisz: false });
    else ustawGalaz('dostep', { zapisz: false });
  } catch {
    ustawGalaz('dostep', { zapisz: false });
  }
  S.bd = S.b;

  /* ---------- focus: a control of an act that is not on takes the page to that act's resting point ---------- */
  const aktElementu = (el) => {
    const a = el.closest?.('[data-akt-id],[data-tekst]');
    const id = a?.dataset.aktId ?? a?.dataset.tekst;
    return id && id in STACJE ? id : id?.startsWith('wybor') ? 'wybor' : null;
  };
  on(doc, 'focusin', (e) => {
    if (!zmierzone || !sec.contains(e.target)) return;
    const id = aktElementu(e.target);
    if (!id || id === policz(S.p, S.b, S.uklad, { druk: S.tryb === 'druk' }).akt) return;
    const L = Math.max(1, M.H - M.h - M.off);
    win.scrollTo({ top: M.T + M.off - M.sticky + STACJE[id] * L, behavior: 'instant' });
    S.p = S.pd = przelicz();
    brudny = true;
    plan();
  });

  /* ---------- skip ---------- */
  if (pomin) {
    on(pomin, 'click', () => {
      if (!zmierzone) zmierz();
      let y;
      if (raport && !M.raportWKadrze) y = raport.getBoundingClientRect().top + win.scrollY - 24;
      else y = M.T + M.H - M.h - M.sticky; // the end of the chapter: the report lies on the rules of the shadow
      win.scrollTo({ top: Math.max(0, y), behavior: 'instant' });
      if (raport) {
        if (!raport.hasAttribute('tabindex')) raport.setAttribute('tabindex', '-1');
        raport.focus({ preventScroll: true });
      }
      S.pd = S.p = przelicz();
      brudny = true;
      plan();
    });
  }

  /* ---------- the fine pointer: a narrow reflection explores the relief, the camera stays ---------- */
  on(
    sec,
    'pointermove',
    (e) => {
      if (e.pointerType === 'touch' || !fineQ.matches || S.tryb === 'druk') return;
      const x = e.clientX / Math.max(1, win.innerWidth);
      const y = e.clientY / Math.max(1, win.innerHeight);
      S.odb.az = -80 + (x - 0.5) * 70;
      S.odb.wys = (0.5 - y) * 6;
      S.odb.cel = 1;
      plan();
    },
    { passive: true },
  );
  on(sec, 'pointerleave', () => {
    S.odb.cel = 0;
    plan();
  });

  /* ---------- the scene: attached later, and only if everything is fine ---------- */
  let kanal = { createScene: null, canvas: null, laczenie: 0 };
  async function podlacz(createScene) {
    if (S.scena || kanal.laczenie) return false;
    kanal.createScene = createScene;
    const numer = ++kanal.laczenie;
    const canvas = doc.createElement('canvas');
    canvas.setAttribute('aria-hidden', 'true');
    canvas.tabIndex = -1;
    canvas.style.pointerEvents = 'none';
    canvas.className = 'plotno'; // it has its box from the start (the scene measures it), CSS shows it with data-render="canvas"
    canvas.style.opacity = '0';
    postaw(canvas);
    // its own size from the start (after a turn of the phone too), never the 300 x 150 of an empty canvas
    const gestosc = Math.min(win.devicePixelRatio || 1, 2);
    [canvas.width, canvas.height] = boxObrazu(canvas).map((v) => Math.round(v * gestosc));
    let sc = null;
    let ok = false;
    const ukladTej = S.uklad; // a scene is made for one layout
    try {
      // the scene's own pure helpers, when it has them (the first picture of this window, the run of the grain, the point of the letter)
      const pz = await import('./scena/poza.js').catch(() => null);
      if (pz?.torZiarna) S.torZiarna = pz.torZiarna;
      S.heroZ = pz?.pozaHero ?? null;
      S.droga = pz?.droga ?? null;
      S.dalej =
        pz?.druga && pz?.KADRY?.[S.uklad]?.dostep
          ? {
              druga: (t) => pz.druga(t, S.uklad),
              dostep: pz.KADRY[S.uklad].dostep,
              usuniecie: pz.KADRY[S.uklad].usuniecie,
              wyjscie: pz.wyjscie
                ? (t, H, g) => pz.wyjscie(t, H, S.uklad, g, boxObrazu(canvas))
                : undefined,
              uklad: S.uklad,
            }
          : null;
      S.punkt = punktZ(pz, S.uklad);
      S.rama = pz?.uklad0 ?? null;
      zmierz();
      S.hero = S.heroZ ? S.heroZ(...boxObrazu(canvas), S.uklad) : null;
      sc = createScene(canvas, {
        uklad: S.uklad,
        jakosc: S.uklad === 'wysoki' ? 'lekka' : 'pelna',
      });
      // the scene is ready after its first drawn frame, so it needs a pose before we wait for it
      sc.ustaw(pozaTeraz());
      S.wPrzygotowaniu = sc;
      ok = (await sc.gotowa) !== false;
      if (ok) performance.mark('scena-gotowa'); // the scene has drawn its first frame
    } catch {
      ok = false;
    }
    const obrocone = S.uklad !== ukladTej; // the window was turned or reshaped meanwhile: this scene belongs to the other layout
    if (!ok || numer !== kanal.laczenie || S.scena || obrocone) {
      if (S.wPrzygotowaniu === sc) S.wPrzygotowaniu = null;
      try {
        sc?.zniszcz?.();
      } catch {
        /* nothing to clean */
      }
      canvas.remove();
      kanal.laczenie = 0;
      S.render = 'still';
      brudny = true;
      plan();
      return ok && obrocone && !S.scena ? podlacz(createScene) : false;
    }
    // The still and the bare ground are never swapped: first the pose of this moment stands on the canvas, then the canvas comes up over the
    // still (it follows the scroll meanwhile), and only when it covers everything the caller lets the still go. false: the scene went away
    const wejdz = async (ms = 300, zeSrodkiem = false) => {
      sc.ustaw(pozaTeraz());
      const stoi = (await (sc.naEkranie?.() ?? true)) !== false;
      // a visitor may jump into the rock while the canvas is coming up: before the inside is ready there is only darkness on it, so it does not come, or goes at once (pisz)
      if (stoi && S.scena === sc && (zeSrodkiem || !ciemnoWSzparze())) {
        Object.assign(canvas.style, { transition: `opacity ${ms}ms`, zIndex: 1, opacity: 1 });
        S.wchodzi = zeSrodkiem ? null : canvas;
        await new Promise((gotowe) => win.setTimeout(gotowe, ms + 20));
        S.wchodzi = null;
      }
      return stoi && S.scena === sc;
    };
    S.wejdz = wejdz;
    const ciemnoWSzparze = () => !S.wnetrze && pozaTeraz().swiat > 0; // the quarry is not ready: there the still stays
    kanal.canvas = canvas;
    roObs?.observe(canvas); // the box of the picture changes with the act on the phone (--obraz): the first picture is made again
    S.scena = sc;
    sc.na?.('utrata', () => {
      void odbierz(false);
      S.render = 'still';
      brudny = true;
      plan();
    });
    sc.na?.('powrot', async () => {
      S.wPrzygotowaniu = sc;
      const stoi = await wejdz();
      if (S.wPrzygotowaniu === sc) S.wPrzygotowaniu = null;
      if (!stoi) return;
      S.render = 'canvas';
      brudny = true;
      pisz(false);
      canvas.style.cssText = 'pointer-events:none';
      plan();
      rozdaj();
    });
    sc.na?.('wolno', () => {
      wolno();
    });
    // the number the lab measures: the first frame drawn from a scroll change after the take-over
    sc.na?.('klatka', () => {
      if (S.czekaOdp) {
        S.czekaOdp = false;
        performance.mark('scena-odpowiada');
      }
    });
    // the quarry is ready some seconds after the first frame (until then the scene draws darkness in the gap); false: it never will be, keep the stills
    // until then the acts inside the quarry keep their still pictures (never a dark empty stage); false: they keep them for good
    S.wnetrze = sc.wnetrze === undefined; // a scene without the promise has nothing to wait for
    Promise.resolve(sc.wnetrze).then(
      async (v) => {
        if (S.scena !== sc || sc.wnetrze === undefined) return;
        const podStillem = v !== false && S.render === 'canvas' && ciemnoWSzparze();
        if (podStillem && !(await wejdz(300, true))) return;
        S.wnetrze = v !== false;
        brudny = true;
        if (podStillem) {
          pisz(false);
          canvas.style.cssText = 'pointer-events:none';
        }
        S.calosc = true; // nothing more is loaded or made
        plan();
        rozdaj();
      },
      () => {},
    );
    sc.na?.('blad', (e) => e?.kod === 'gl' && wolno());
    canvas.addEventListener('webglcontextlost', () => {
      S.render = 'still';
      brudny = true;
      plan();
    });
    // the scene draws the pose that is true now, and only then takes the place of the still
    S.hero = S.heroZ ? S.heroZ(...boxObrazu(kanal.canvas), S.uklad) : null;
    if (S.tryb !== 'druk' && S.p < AKTY[0][2]) {
      // the one slow glint starts while the canvas comes up: the still shows the stone at rest, so the change is part of the dissolve and not a jump
      S.wejscie = 0;
      S.wejscieOd = performance.now() + 150;
      brudny = true;
      plan();
    }
    if (!ciemnoWSzparze() && !(await wejdz(S.wejscie < 1 ? 600 : 300))) {
      if (S.wPrzygotowaniu === sc) S.wPrzygotowaniu = null;
      return false;
    }
    S.wPrzygotowaniu = null;
    S.render = 'canvas';
    brudny = true;
    pisz(S.wejscie < 1);
    canvas.style.cssText = 'pointer-events:none'; // from here on the style sheet decides
    brudny = true;
    plan();
    return true;
  }
  /** The place of the canvas in the chapter: next to the still. */
  function postaw(canvas) {
    const gdzie = still?.closest('picture') ?? still;
    if (gdzie?.parentNode) gdzie.after(canvas);
    else (kadr ?? sec).prepend(canvas);
  }
  function punktZ(pz, uklad) {
    const k = pz?.KADRY?.[uklad]?.punkt;
    return k && typeof k.okoX === 'number'
      ? k
      : k?.poza && typeof k.poza.okoX === 'number'
        ? k.poza
        : null;
  }
  function wolno() {
    // too slow even at the lowest quality, or broken: back to the stills, every control keeps working
    const sc = S.scena;
    S.najem?.koniec();
    S.najem = null;
    S.scena = null;
    S.calosc = false;
    S.render = 'still';
    try {
      sc?.zniszcz?.();
    } catch {
      /* nothing to clean */
    }
    kanal.canvas?.remove();
    kanal.canvas = null;
    kanal.laczenie = 0;
    brudny = true;
    plan();
  }
  async function przeladuj() {
    // the shape of the window changed: the scene is built again for the other layout
    const fabryka = kanal.createScene;
    wolno();
    if (fabryka && !calmQ.matches) await podlacz(fabryka);
  }
  // the first picture for a window; with the scene's own pozaHero this is replaced (see podlacz)
  // the first picture is made for the box of the picture (canvas = still), not for the whole stage: on the phone the text lies under it
  function boxObrazu(el) {
    const r = (el ?? (S.najem ? null : kanal.canvas) ?? stille[0] ?? kadr)?.getBoundingClientRect();
    return r && r.width > 0 && r.height > 0
      ? [r.width, r.height]
      : [M.w || win.innerWidth, M.h || win.innerHeight];
  }
  const heroZ = (w, h, u) => (S.heroZ ? S.heroZ(w, h, u) : null);

  /* ---------- the canvas on loan (PLOTNO.md): one other place of the page may have it while the chapter is out of sight ---------- */
  // A guest is { miejsce, ustaw(scena, szer, wys), stoi(), koniec() }; blisko: its place is in view or near. The chapter shows its still meanwhile and
  // always comes first. stoi: the guest's picture stands on the canvas, only now it may come up over the guest's still; so nothing flashes on either way.
  let gosc = null;
  function rozdaj() {
    if (S.najem ? !S.blisko : !gosc?.blisko || S.blisko) return;
    if (S.najem) void odbierz();
    else if (S.scena && S.calosc && S.render === 'canvas' && S.tryb !== 'druk' && !doc.hidden)
      void wydaj(gosc);
  }
  async function wydaj(kto) {
    const sc = S.scena;
    const canvas = kanal.canvas;
    S.najem = kto;
    S.render = 'still';
    brudny = true;
    plan();
    canvas.className = 'plotno-gosc';
    canvas.style.cssText =
      'position:absolute;inset:0;width:100%;height:100%;pointer-events:none;opacity:0';
    kto.miejsce.append(canvas);
    kto.ustaw(sc, canvas.clientWidth, canvas.clientHeight);
    uspij();
    const stoi = (await (sc.naEkranie?.() ?? true)) !== false;
    if (!stoi || S.najem !== kto || S.scena !== sc) return;
    canvas.style.opacity = '1';
    kto.stoi();
  }
  /** Back into the chapter. wejdz false: the scene has been lost, its first new picture brings the canvas up by itself. */
  async function odbierz(zWejsciem = true) {
    const kto = S.najem;
    if (!kto) return;
    const sc = S.scena;
    const canvas = kanal.canvas;
    S.najem = null;
    S.wraca = true;
    kto.koniec();
    canvas.className = 'plotno';
    canvas.style.cssText = 'pointer-events:none;opacity:0';
    postaw(canvas);
    sc.gosc?.(null);
    S.hero = heroZ(...boxObrazu(), S.uklad);
    if (zWejsciem) {
      S.wPrzygotowaniu = sc;
      uspij();
      const stoi = await S.wejdz();
      if (S.scena === sc && !S.najem) {
        S.wPrzygotowaniu = null;
        if (stoi) {
          S.render = 'canvas';
          brudny = true;
          pisz(false);
          canvas.style.cssText = 'pointer-events:none';
        }
      }
    }
    S.wraca = false;
    uspij();
    brudny = true;
    plan();
  }
  /** nowy: a guest, or null. Gives back a function that tells whether its place is near. */
  function pozycz(nowy) {
    if (S.najem) void odbierz();
    gosc = nowy;
    return (blisko) => {
      if (gosc !== nowy || nowy.blisko === blisko) return;
      nowy.blisko = blisko;
      rozdaj();
    };
  }

  /* ---------- start ---------- */
  S.uklad = windowShape();
  ustawDlugosc();
  const start = () => {
    zmierz();
    S.p = przelicz();
    S.pd = calosc(S.p);
    brudny = true;
    plan();
  };
  // the layout of the page is final only after the first paint; the section height depends on --dlugosc just set
  win.requestAnimationFrame(() => win.requestAnimationFrame(start));
  start();

  return {
    podlacz,
    pozycz,
    zniszcz() {
      win.cancelAnimationFrame(raf);
      win.cancelAnimationFrame(pomiarRaf);
      for (const f of off) f();
      wolno();
    },
    stan: () => ({ ...S, M }),
  };
}

export { STACJE };

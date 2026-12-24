// The scene in WebGL2: the stone in its room, the shadow that remembers, the quarry inside the crack.
// It knows numbers (poza.js), nothing about progress, scroll or the page. It draws only when something changed;
// a still picture is then refined for a limited number of frames and left alone.
import { PRZEKROJ, otwarcie } from './cien-pokoje.js';
import { pasma, wycinek, zarysKamienia } from './cien-pasma.js';
import * as G from './glsl.js';
import {
  add,
  clamp,
  dot,
  I4,
  len,
  mm,
  mp,
  mul,
  norm,
  perspektywa,
  RAD,
  ruch,
  sub,
  widok,
} from './mat.js';
import { KAMIEN, SWIATLO } from './kamien-dane.js';
import * as S from './skora.glsl.js';
import { KADRY, POZA, cienHero, domyslna, droga } from './poza.js';
import { KSZTALT, NAJWEZSZY } from './przejscie.js';
import { KU, LOSY, PRZEZ, linia, ustawLinie } from './zlom.js';

const SPOKOJ = 260; // ms without a change before the refinement starts: longer than the pause between two steps of a wheel that is turned on
const BIAS = [0.5, 0, 0, 0, 0, 0.5, 0, 0, 0, 0, 0.5, 0, 0.5, 0.5, 0.5, 1];
const SCIANA = SWIATLO.sala; // depth of the wall of the room
/** The print of the still in four numbers (kadry.js, ton.krzywa). */
const KRZYWA = (() => {
  const t = SWIATLO.ton,
    [a, d, mi, mo] = t.krzywa,
    hi = t.biel,
    m = (hi ** (a * d) - mi ** (a * d)) * mo;
  return {
    uTonK: [t.exp, t.nasyc ?? 1, 0, 0],
    uTonC: [
      a,
      a * d,
      (-(mi ** a) + hi ** a * mo) / m,
      (hi ** (a * d) * mi ** a - hi ** a * mi ** (a * d) * mo) / m,
    ],
  };
})();
/** The light of the day, as the sculptor set it: lamp and windows of the stone, density of the late shadow, matter, print. The section on breaches brings another (wieczor.js). */
const DZIEN = {
  lampa: SWIATLO.lampa.L,
  lampy: SWIATLO.lampy.map(({ L }) => L),
  bazalt: SWIATLO.bazalt,
  odbite: 1, // how much of the light of wall and floor the stone takes
  druk: { ...KRZYWA, uSila: SWIATLO.pozna.sila, uBarwa: [1, 1, 0.985] }, // the shade keeps a little less blue
};
/** Parts of the stone as they are drawn: [half, group of its triangles]. Closed, it is one skin without a line; open, two halves. */
const CALY = [
    ['L', 0],
    ['L', 4],
    ['P', 2],
  ],
  LEWA = [
    ['L', 0],
    ['L', 1],
  ],
  PRAWA = [
    ['P', 2],
    ['P', 3],
  ];
const CALOSC = {
  c: [
    (KAMIEN.pudlo[0] + KAMIEN.pudlo[3]) / 2,
    (KAMIEN.pudlo[1] + KAMIEN.pudlo[4]) / 2,
    (KAMIEN.pudlo[2] + KAMIEN.pudlo[5]) / 2,
  ],
  r: Math.hypot(...[0, 1, 2].map((i) => KAMIEN.pudlo[i + 3] - KAMIEN.pudlo[i])) / 2,
}; // the whole stone, for its shadow maps
const MAXH = 0.016; // how far the true surface may lie from the mesh, metres
/**
 * How closely one looks: at rest; in motion; when the card is busy or the eye goes through the gap, where the stone fills the picture and stands against the
 * light. tapy: looks for the caster and into its half-shade; drobno: the finest grain; lampy: how many lamps stand for each window of light.
 */
const WZROK = [
  { tapy: [7, 12], drobno: 1, lampy: 1 },
  { tapy: [5, 9], drobno: 1, lampy: 1 },
  { tapy: [4, 6], drobno: 0, lampy: 0 },
];
/**
 * The size of the picture in motion, a share of the canvas along each side. It follows the time the card needed for the last frames: down at once, up
 * slowly, in small steps, and never below `least`. The canvas itself keeps its size, so nothing is allocated and nothing jumps. Only while the eye moves: where
 * it stands every point is drawn, at rest and while the light moves, however busy the card is, or two neighbouring frames of one view would differ in their edges.
 */
const SKALA = { cel: 11.5, stale: 1.5, least: 0.6, krok: 0.05 };
const halton = (i, b) => {
  let f = 1,
    r = 0;
  for (i++; i > 0; i = Math.floor(i / b)) r += (f /= b) * (i % b);
  return r;
};
const lin = (hex) =>
  [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
const plynnie = (a, b, x) => {
  const u = clamp((x - a) / (b - a));
  return u * u * u * (u * (6 * u - 15) + 10);
};
/** The box round places on the screen; null when there is none. */
const pudlo = (l) => {
  const q = l.filter(Boolean);
  if (!q.length) return null;
  const x = q.map((v) => v[0]),
    y = q.map((v) => v[1]),
    a = Math.min(...x),
    b = Math.min(...y);
  return { x: a, y: b, szer: Math.max(...x) - a, wys: Math.max(...y) - b };
};
/** Azimuth 0 looks from the viewer, 90 from the right. */
const kierunek = (az, el) => [
  Math.sin(az * RAD) * Math.cos(el * RAD),
  Math.sin(el * RAD),
  Math.cos(az * RAD) * Math.cos(el * RAD),
];

/**
 * The late lamp. The shadow on the wall always shows the outline the viewer knows, so the stone that throws it is turned towards
 * the viewer (patrz, degrees) and squeezed across the light (sciesnij), as in staging A.
 */
const LP = SWIATLO.pozna;
/** How far the honed face falls back for every metre to the left of the split. */
const SPADA = -dot(KAMIEN.gladkie[0][0], PRZEZ) / dot(KAMIEN.gladkie[0][0], KU);
function poznaLampa({ az, odl, wys, sciesnij, obrot: M }) {
  const l = [Math.sin(az * RAD) * odl, Math.cos(az * RAD) * odl],
    ls = [M[0] * l[0] + M[2] * l[1], wys, M[1] * l[0] + M[3] * l[1]],
    sn = norm([ls[0], 0, ls[2]]);
  void sciesnij;
  return {
    uObr: M,
    uLs: ls,
    uSn: sn,
    uSu: [-sn[2], 0, sn[0]],
    uKatS: LP.r,
    uMo: [-0.125, 1.575, 0.875, 1.925],
  };
}

export function createScene(canvas, opcje = {}) {
  const { uklad = 'szeroki', jakosc = 'pelna', limonka = '#c8f560', dostosuj = true } = opcje;
  const lekka = jakosc === 'lekka',
    probki = opcje.probki ?? 16,
    mapa = lekka ? 1024 : 2048,
    maxDpr = opcje.maxDpr ?? 2;
  const sluchacze = {};
  const na = (z, f) => {
    (sluchacze[z] ??= new Set()).add(f);
    return () => sluchacze[z].delete(f);
  };
  const emit = (z, d) => [...(sluchacze[z] ?? [])].forEach((f) => f(d));
  const gl = canvas.getContext('webgl2', {
    alpha: false,
    antialias: false, // the frame of motion has samples of its own (celRuchu)
    depth: false,
    powerPreference: 'high-performance',
    failIfMajorPerformanceCaveat: !opcje.wolnoProgramowo,
  });
  if (!gl)
    return {
      ok: false,
      gotowa: Promise.resolve(false),
      naEkranie: () => Promise.resolve(false),
      wnetrze: Promise.resolve(false),
      ustaw() {},
      poza: () => ({}),
      kotwice: () => null,
      rozmiar() {},
      reguly() {},
      zatrzymaj() {},
      wznow() {},
      zniszcz() {},
      na,
      pomiary: () => ({}),
    };
  canvas.tabIndex = -1;
  canvas.setAttribute('aria-hidden', 'true');

  const st = {
    klatki: 0,
    probki: 0,
    utraty: 0,
    rysowania: 0,
    trojkaty: 0,
    medianaMs: 0,
  };
  const poza = { ...domyslna(), ...opcje.poza },
    LIMONKA = lin(limonka);
  let Z = null; // everything that lives in the context
  let raf = 0,
    czeka = 0,
    martwa = false,
    stoi = false,
    brudna = true,
    zmiana = 0,
    n = 0,
    skala = 1,
    czasy = [],
    ostatnia = 0,
    aktywna = true,
    W = 0,
    H = 0,
    miejsca = [];
  let grzeje = false;
  let cisza = 0; // no refinement before this moment
  let zegarek = 0; // waits for the rest without asking for frames
  let seria = 0, // a change breaks off the refinement that runs
    pracuje = 0; // the number of the one that runs now
  const czekajacy = []; // who waits for the pose to stand on the screen
  let gotowaOk;
  let wnetrzeOk;
  const gotowa = new Promise((ok) => (gotowaOk = ok)),
    gotoweWnetrze = new Promise((ok) => (wnetrzeOk = ok)),
    t00 = performance.now();
  let gosc = null; // another place of the page has the picture on loan: its frame and its light (wieczor.js)
  let box = [canvas.clientWidth || 1440, canvas.clientHeight || 900]; // of the canvas, CSS px
  let PN,
    SLAJD, // the late lamp
    SW = DZIEN; // the light of this picture
  function ustawLampe() {
    const klucz = gosc ? gosc.klucz(poza, ...box) : box.join();
    if (PN?.klucz === klucz) return;
    PN = gosc ? gosc.lampa(poza, ...box) : cienHero(...box, uklad, typeof opcje.rama === 'function' ? opcje.rama(...box) : opcje.rama);
    PN.klucz = klucz;
    SLAJD = poznaLampa(PN);
  }
  ustawLampe();

  /* ---------- geometry: made once in a worker, kept for a lost context ---------- */
  let kamien,
    stopy,
    modul = null, // the inside of the stone: wnetrze.js, fetched after the first picture
    kamienGotowy = null;
  const wersja = new URL(import.meta.url).search; // the query of this file carries the version of the release to everything it loads
  /** Work for a worker of its own, which goes when it is done. Where there is no worker the module is loaded into the page, and not before. */
  const zamow = (co, g, plikRobotnika = 'robotnik') =>
    new Promise((ok, zle) => {
      const adres = new URL(`./${plikRobotnika}.js${wersja}`, import.meta.url),
        tu = () => void import(adres).then(({ policz }) => policz(co, g)).then(ok, zle);
      if (
        opcje.robotnik === false ||
        typeof Worker === 'undefined' ||
        (co === 'skora' && typeof OffscreenCanvas === 'undefined')
      )
        return void setTimeout(tu);
      let r;
      try {
        r = new Worker(adres, { type: 'module' });
      } catch {
        return void setTimeout(tu);
      }
      const f = ({ data: [k, w, e] }) => {
        if (k !== co) return;
        r.terminate();
        if (e) zle(new Error(e));
        else ok(w);
      };
      r.addEventListener('message', f);
      r.addEventListener('error', tu, { once: true });
      r.postMessage([co, g]);
    });

  /* ---------- programs ---------- */
  const E = G.VS_EKRAN;
  const PROGRAMY = {
    // what the first picture needs, and nothing else
    pierwsze: {
      rozpakuj: [E, S.FS_ROZPAKUJ],
      stopa: [E, S.FS_STOPA],
      rozpakujSwiatlo: [E, S.FS_ROZPAKUJ_SWIATLO],
      mniej: [E, S.FS_MNIEJ],
      krysztal: [E, S.FS_KRYSZTAL],
      relief: [S.VS_RELIEF, S.FS_RELIEF],
      maska: [G.VS_MASKA, G.FS_MASKA],
      glebiej: [E, G.FS_GLEBIEJ],
      kamien: [G.VS_KAMIEN, G.FS_KAMIEN],
      sala: [E, G.FS_SALA],
      pokaz: [E, G.FS_POKAZ],
    },
    potem: {
      glebia: [G.VS_GLEBIA, G.FS_GLEBIA],
      wstega: [G.VS_WSTEGA, G.FS_GLEBIA],
      okruchy: [G.VS_OKRUCHY, G.FS_OKRUCHY],
      pylek: [G.VS_PYLEK, G.FS_PYLEK],
      odbitka: [E, G.FS_ODBITKA],
      arkusz: [E, G.FS_ARKUSZ],
      dodaj: [E, G.FS_DODAJ],
    },
  };
  /** Compiles a group without stopping the page; resolves with false when the context went away in the meantime. */
  function kompiluj(z, programy, zlosc, miara = 'kompilacjaMs') {
    const t0 = performance.now(),
      nowe = {};
    for (const [nazwa, zrodla] of Object.entries(programy)) {
      const p = (nowe[nazwa] = z.p[nazwa] = gl.createProgram());
      [gl.VERTEX_SHADER, gl.FRAGMENT_SHADER].forEach((typ, i) => {
        const s = gl.createShader(typ);
        gl.shaderSource(s, zrodla[i]);
        gl.compileShader(s);
        gl.attachShader(p, s);
        gl.deleteShader(s);
      });
      gl.linkProgram(p);
    }
    const czas = (st.programy ??= {}),
      patrz = () => {
        if (z.e.rown)
          for (const [n2, p] of Object.entries(nowe))
            if (!(n2 in czas) && gl.getProgramParameter(p, z.e.rown.COMPLETION_STATUS_KHR))
              czas[n2] = Math.round(performance.now() - t0);
      };
    // Asking for the link status too early would stop the page until the driver is done
    const gotowe = async () => {
      while (
        z.e.rown &&
        Object.values(nowe).some((p) => !gl.getProgramParameter(p, z.e.rown.COMPLETION_STATUS_KHR))
      ) {
        patrz();
        await new Promise((ok) => (czeka = setTimeout(ok, 16)));
        if (martwa || gl.isContextLost()) return false;
      }
      patrz();
      let t1 = performance.now();
      for (const [nazwa, p] of Object.entries(nowe)) {
        // Every question is a trip to the driver: after a few of them the page gets its turn
        if (performance.now() - t1 > 20) {
          await new Promise((ok) => setTimeout(ok));
          if (martwa || gl.isContextLost()) return false;
          t1 = performance.now();
        }
        if (!gl.getProgramParameter(p, gl.LINK_STATUS)) {
          zlosc(
            `${nazwa}: ${gl.getProgramInfoLog(p)} ${gl
              .getAttachedShaders(p)
              .map((s) => gl.getShaderInfoLog(s))
              .join(' ')}`,
          );
          return false;
        }
        const u = (z.u[nazwa] = {}),
          ile = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS);
        for (let i = 0; i < ile; i++) {
          const a = gl.getActiveUniform(p, i);
          u[a.name.replace('[0]', '')] = { l: gl.getUniformLocation(p, a.name), t: a.type };
        }
      }
      st[miara] = performance.now() - t0;
      return true;
    };
    return gotowe();
  }
  let pokolenie = 0; // a lost context starts a new one; what the old one was waiting for is dropped
  async function buduj() {
    const moje = ++pokolenie,
      aktualne = () => moje === pokolenie && !martwa && !gl.isContextLost(),
      e = {};
    for (const [k, x] of [
      ['rown', 'KHR_parallel_shader_compile'],
      ['f32', 'EXT_color_buffer_float'],
      ['f16', 'EXT_color_buffer_half_float'],
      ['mieszaj32', 'EXT_float_blend'],
      ['aniz', 'EXT_texture_filter_anisotropic'],
      ['czas', 'EXT_disjoint_timer_query_webgl2'],
    ])
      e[k] = gl.getExtension(x);
    if (!e.f32) return porazka('brak renderowania do tekstur zmiennoprzecinkowych');
    const z = { e, p: {}, u: {}, vao: {}, teraz: '', stoper: [] };
    // Without the quarry the stone goes on alone; the page shows its stills for the acts inside
    const bezWnetrza = (tekst) => {
      if (!aktualne()) return;
      wnetrzeOk(false);
      emit('blad', Object.assign(new Error(tekst), { kod: 'wnetrze' }));
    };
    let reszta;
    try {
      const znacz = (k, t) => ((st.start ??= {})[k] = Math.round(performance.now() - (t ?? t00)));
      const pierwsze = kompiluj(z, PROGRAMY.pierwsze, porazka);
      const [k, obrazy] = await Promise.all([(kamienGotowy ??= pobierzKamien()), obrazySkory()]);
      if (!aktualne()) return;
      kamien = k;
      stopy = k.stopy;
      st.generacjaMs = k.ms;
      znacz('plikiGotowe');
      st.start.mesh = {
        pobranie: Math.round(k.pobranieMs),
        rozpakowanie: Math.round(k.ms),
        kB: Math.round(k.bajty / 1024),
      };
      if (!(await pierwsze) || !aktualne()) return;
      znacz('programyGotowe');
      // What the break and the report need compiles beside the first picture, on the threads of the driver
      reszta = kompiluj(z, PROGRAMY.potem, porazka);
      const t1 = performance.now();
      if (!(await wyslij(z, obrazy, aktualne))) return;
      st.wysylkaMs = performance.now() - t1;
      znacz('wgrane');
      Z = z;
      // Where the visitor stands now the picture may need more than the stone: then it waits for that, and no still is taken away too early
      if (
        poza.ziarno > 0 ||
        poza.prostowanie > 0 ||
        (poza.okruchy > 0 && poza.okruchy < 1) ||
        poza.swiat > 0
      )
        z.reszta = await reszta;
      if (!aktualne()) return;
      rozmiar();
      zmien();
      await gotowa;
      z.reszta = await reszta;
      if (!z.reszta || !aktualne()) return;
      // The first opening of the stone must not pay for the first use of its programs
      for (const p of [
        { swiat: 0, szczelina: 0, rysa: 1, ziarno: 1 },
        { swiat: 0, szczelina: 20, okruchy: 0.5 },
      ]) {
        await spokojnie(aktualne);
        if (!aktualne() || !(await rozgrzej([p], aktualne))) return;
      }
      zmien();
      if (opcje.wnetrze === false) return;
    } catch (blad) {
      if (aktualne()) porazka(blad.message);
      return;
    }
    /* the inside: its code, its programs and its data come when the first picture stands, and are made behind it */
    try {
      modul ??= import(`./wnetrze.js${wersja}`).then(({ createWnetrze }) =>
        createWnetrze(narzedzia),
      );
      const w = await modul;
      if (!aktualne()) return;
      const [ok] = await Promise.all([
        kompiluj(z, w.PROGRAMY, bezWnetrza, 'kompilacjaWnetrzaMs'),
        w.plan(),
      ]);
      if (!ok || !aktualne()) return;
      const t1 = performance.now();
      if (!(await w.wyslij(z, aktualne))) return;
      z.wnetrze = w;
      // First use of its programs: on a card that has never seen them the driver stops for a tenth of a second. So it waits for a pause of the visitor, until he comes
      // to the break; not at all when the picture is needed now
      for (const k of [droga(0.45, poza, uklad), droga(0.58, poza, uklad), KADRY[uklad].punkt]) {
        await spokojnie(aktualne, 2e4, () => poza.szczelina > 0);
        if (!aktualne()) return;
        const p = { ...k, swiat: k === KADRY[uklad].punkt ? 1 : 0.3, szczelina: 110 };
        if (!(await rozgrzej([{ ...p, kanal: 0.5, impuls: 1, wsiak: 0.5, dostep: 0.5 }], aktualne)))
          return;
        if (pilne()) break; // the visitor is already there: once is enough, so that the first whole picture does not stop him
      }
      if (!aktualne()) return;
      zarysCienia(); // for the print of the shadow at the end of the chapter: made in this calm moment, not when it is asked for
      st.wysylkaWnetrzaMs = performance.now() - t1;
      st.wnetrzeMs ||= performance.now() - t00;
      performance.mark?.('scena-wnetrze'); // for the tests: from here on every act is drawn live
      wnetrzeOk(true);
      emit('wnetrze', pomiary());
      if (poza.swiat > 0) zmien();
    } catch (blad) {
      z.wnetrze = null;
      bezWnetrza(blad.message);
    }
  }
  /** A moment of calm for work that could be felt: nothing moved for a fifth of a second; `najdluzej` at most; none at all when the picture is needed (now, or soon: dosc). */
  async function spokojnie(aktualne, najdluzej = 500, dosc = () => false) {
    for (
      const t = performance.now();
      performance.now() - Math.max(zmiana, ostatnia) < 200 &&
      performance.now() - t < najdluzej &&
      aktualne() &&
      !pilne() &&
      !dosc();
    )
      await new Promise((ok) => setTimeout(ok, 50));
  }
  /** The first use of a program with a new kind of target makes the driver compile once more. Done on a stamp of 16 px with the same samples, so no frame pays for it. */
  async function rozgrzej(pozy, aktualne) {
    const S = 16,
      smieci = [],
      bufor = (format, ile) => {
        const r = gl.createRenderbuffer();
        gl.bindRenderbuffer(gl.RENDERBUFFER, r);
        gl.renderbufferStorageMultisample(gl.RENDERBUFFER, ile, format, S, S);
        smieci.push(() => gl.deleteRenderbuffer(r));
        return r;
      },
      cel = (kolor, glebia) => {
        const f = gl.createFramebuffer();
        gl.bindFramebuffer(gl.FRAMEBUFFER, f);
        if (kolor.r)
          gl.framebufferRenderbuffer(
            gl.FRAMEBUFFER,
            gl.COLOR_ATTACHMENT0,
            gl.RENDERBUFFER,
            kolor.r,
          );
        else
          gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, kolor.t, 0);
        if (glebia)
          gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, glebia);
        smieci.push(() => gl.deleteFramebuffer(f));
        return f;
      },
      obraz = (format) => {
        const t = tekstura(S, S, format, 1, gl.NEAREST, gl.NEAREST);
        smieci.push(() => gl.deleteTexture(t));
        return t;
      },
      [t8, t16, t32] = [gl.RGBA8, gl.RGBA16F, Z.e.mieszaj32 ? gl.RGBA32F : gl.RGBA16F].map(obraz),
      f = [
        cel({ r: bufor(gl.RGBA8, 4) }, bufor(gl.DEPTH_COMPONENT24, 4)), // motion
        cel({ t: t16 }, bufor(gl.DEPTH_COMPONENT24, 0)), // one sample of the still
        cel({ t: t32 }),
        cel({ t: t8 }),
      ],
      koniec = () => {
        smieci.forEach((x) => x());
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      };
    Z.pamiec = {};
    for (const p of pozy)
      for (const t2 of [0, 1]) {
        if (!aktualne()) return false;
        rysuj({ ...poza, ...p }, t2 - 1, f[t2], S, S);
        await oddech();
      }
    if (!aktualne()) return false;
    gl.disable(gl.DEPTH_TEST);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE);
    gl.bindFramebuffer(gl.FRAMEBUFFER, f[2]);
    gl.viewport(0, 0, S, S);
    uzyj(Z, 'dodaj', { uT: [10, t16] });
    ekran(Z);
    gl.disable(gl.BLEND);
    gl.bindFramebuffer(gl.FRAMEBUFFER, f[3]);
    uzyj(Z, 'pokaz', {
      uT: [10, t32],
      uPoprz: [11, t16],
      uWaga: 0.5,
      uCzesc: [0.8, 0.8],
      uWyj: [1, 0, 1 / 255, 0],
    });
    ekran(Z);
    // The shadow maps now belong to these poses; each knows its own key, so the next picture makes anew only what it needs
    koniec();
    await oddech();
    return aktualne();
  }
  function porazka(tekst) {
    czekajacy.splice(0).forEach((ok) => ok(false));
    emit('blad', Object.assign(new Error(tekst), { kod: 'gl' }));
    gotowaOk(false);
    zniszcz();
  }

  /** Uniforms by name. Numbers and arrays go by their GLSL type; a texture is [unit, texture, sampler]. */
  function uzyj(z, nazwa, v) {
    const u = z.u[nazwa];
    if (z.teraz !== nazwa) {
      gl.useProgram(z.p[nazwa]);
      z.teraz = nazwa;
    }
    for (const k in v) {
      const a = u[k],
        x = v[k];
      if (!a || x?.length === 0) continue;
      switch (a.t) {
        case gl.FLOAT:
          if (x.length) gl.uniform1fv(a.l, x);
          else gl.uniform1f(a.l, x);
          break;
        case gl.INT:
          gl.uniform1i(a.l, x);
          break;
        case gl.FLOAT_VEC2:
          gl.uniform2fv(a.l, x);
          break;
        case gl.INT_VEC2:
          gl.uniform2iv(a.l, x);
          break;
        case gl.FLOAT_VEC3:
          gl.uniform3fv(a.l, x);
          break;
        case gl.FLOAT_VEC4:
          gl.uniform4fv(a.l, x);
          break;
        case gl.FLOAT_MAT3:
          gl.uniformMatrix3fv(a.l, false, x);
          break;
        case gl.FLOAT_MAT4:
          gl.uniformMatrix4fv(a.l, false, x);
          break;
        default:
          gl.activeTexture(gl.TEXTURE0 + x[0]);
          gl.bindTexture(a.t === gl.SAMPLER_3D ? gl.TEXTURE_3D : gl.TEXTURE_2D, x[1]);
          gl.bindSampler(x[0], x[2] ?? null);
          gl.uniform1i(a.l, x[0]);
      }
    }
  }
  const ekran = (z) => {
    gl.bindVertexArray(z.pusty);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  };
  function tekstura(
    w,
    h,
    format,
    poziomy,
    min = gl.LINEAR,
    mag = gl.LINEAR,
    wrap = gl.CLAMP_TO_EDGE,
  ) {
    const t = gl.createTexture();
    gl.activeTexture(gl.TEXTURE15);
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texStorage2D(gl.TEXTURE_2D, poziomy, format, w, h);
    for (const [k, v] of [
      ['MIN_FILTER', min],
      ['MAG_FILTER', mag],
      ['WRAP_S', wrap],
      ['WRAP_T', wrap],
    ])
      gl.texParameteri(gl.TEXTURE_2D, gl['TEXTURE_' + k], v);
    return t;
  }
  function plotno(...kolory) {
    const f = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, f);
    kolory.forEach((t, i) =>
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0 + i, gl.TEXTURE_2D, t, 0),
    );
    gl.drawBuffers(kolory.map((_, i) => gl.COLOR_ATTACHMENT0 + i));
    return f;
  }
  function bufory(z, nazwa, dane, ind, krok, format) {
    const vao = gl.createVertexArray(),
      vb = gl.createBuffer(),
      ib = gl.createBuffer();
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, vb);
    gl.bufferData(gl.ARRAY_BUFFER, dane, gl.STATIC_DRAW);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ib);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, ind, gl.STATIC_DRAW);
    format.forEach(([k, typ, norma, od, calk], i) => {
      gl.enableVertexAttribArray(i);
      if (calk) gl.vertexAttribIPointer(i, k, typ, krok, od);
      else gl.vertexAttribPointer(i, k, typ, norma, krok, od);
    });
    z.vao[nazwa] = { vao, vb, ib };
    gl.bindVertexArray(null);
  }
  const TRI = gl.LINEAR_MIPMAP_LINEAR,
    gest = lekka ? 0.5 : 1;
  /** Tools for things baked on the card; sprzatnij() throws the scaffolding away. */
  function piec(z) {
    gl.disable(gl.BLEND);
    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.CULL_FACE);
    const zuzyte = [],
      tymczasem = [];
    const upiecz = (prog, w, h, u, ...cele) => {
      zuzyte.push(plotno(...cele));
      gl.viewport(0, 0, w, h);
      uzyj(z, prog, u);
      ekran(z);
    };
    const mip = (t, aniz = 4) => {
      gl.activeTexture(gl.TEXTURE15);
      gl.bindTexture(gl.TEXTURE_2D, t);
      gl.generateMipmap(gl.TEXTURE_2D);
      if (z.e.aniz) gl.texParameterf(gl.TEXTURE_2D, z.e.aniz.TEXTURE_MAX_ANISOTROPY_EXT, aniz);
    };
    const roboczo = (w, h, f) => {
      const t = tekstura(w, h, f, 1, gl.NEAREST, gl.NEAREST);
      tymczasem.push(t);
      return t;
    };
    const uLos = [13, roboczo(256, 256, gl.R32F)];
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, 256, 256, gl.RED, gl.FLOAT, LOSY);
    const sprzatnij = () => {
      tymczasem.forEach((t) => gl.deleteTexture(t));
      zuzyte.forEach((f) => gl.deleteFramebuffer(f));
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    };
    return { upiecz, mip, roboczo, sprzatnij, uLos };
  }

  /* ---------- buffers and maps of the stone, once per context ---------- */
  /** Lets the page breathe: goes on when the card has done what it was given, so nothing on the page ever waits for the card. */
  async function oddech() {
    const f = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
    gl.flush();
    do await new Promise((ok) => setTimeout(ok, 3));
    while (!martwa && !gl.isContextLost() && gl.clientWaitSync(f, 0, 0) === gl.TIMEOUT_EXPIRED);
    if (!gl.isContextLost()) gl.deleteSync(f);
  }
  const R_SKORY = opcje.skora ?? (lekka ? 1024 : 2048),
    plik = (n2) => new URL(`./${n2}${new URL(import.meta.url).search}`, import.meta.url);
  /** The four pictures of the skin, decoded away from the page, by a worker of their own. */
  async function obrazySkory() {
    const o = await zamow(
      'skora',
      Object.fromEntries(
        ['l-a', 'l-b', 'p-a', 'p-b'].map((n2) => [n2, plik(`skora-${n2}-${R_SKORY}.webp`).href]),
      ),
    );
    st.obrazy = Object.fromEntries(
      Object.entries(o).map(([n2, { kB, pobranie, dekodowanie, kanal }]) => [
        n2,
        { kB, pobranie, dekodowanie, kanal },
      ]),
    );
    return o;
  }
  const pobierzKamien = () => zamow('kamien', plik(`kamien-${R_SKORY}.bin`).href);
  /** The room of the still: wall, floor, the weight of the stone. */
  function pokojNaKarte(z) {
    z.dom = tekstura(128, 128, gl.RGBA16F, 1, gl.LINEAR, gl.LINEAR);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, 128, 128, gl.RGBA, gl.FLOAT, kamien.pokoj.dom);
    const { kontakt, stopa: st2, x0, x1, z1 } = kamien.pokoj,
      [kx, ky] = kontakt.n;
    z.kont = tekstura(kx, ky, gl.RG8, 1, gl.LINEAR, gl.LINEAR);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, kx, ky, gl.RG, gl.UNSIGNED_BYTE, kontakt.d);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
    z.stopa = tekstura(lekka ? 128 : 256, lekka ? 128 : 256, gl.RG8, 1, gl.LINEAR, gl.LINEAR);
    z.swiat = {
      uKont: [12, z.kont],
      uStopa: [4, z.stopa],
      uStopaR: [st2.r, st2.x, st2.z, 0],
      uKontR: [kontakt.r, 0, 0, 0],
      uKontZ: kontakt.z,
      uDomR: [x0, x1 - x0, z1 - SCIANA, 0],
      uDom: [13, z.dom],
      uScianaZ: SCIANA,
      uTlo: [SWIATLO.env.sufit, SWIATLO.env.hala, SWIATLO.env.prawa, SWIATLO.env.lewa].flatMap(
        (q) => [...q, 0],
      ),
    };
  }
  /** The room in the light of a guest: the same pictures of light, remade from those of the day. */
  function goscNaKarte() {
    if (!gosc || !Z || Z.gosc) return;
    const uDom = tekstura(128, 128, gl.RGBA16F, 1, gl.LINEAR, gl.LINEAR),
      { dom, x0, x1, z1 } = kamien.pokoj;
    const d = gosc.pokoj(dom, { x0, x1, z0: SCIANA, z1 });
    gl.activeTexture(gl.TEXTURE15);
    gl.bindTexture(gl.TEXTURE_2D, uDom);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, 128, 128, gl.RGBA, gl.FLOAT, d);
    Z.gosc = { uDom: [13, uDom], uTlo: gosc.tlo.flatMap((q) => [...q, 0]) };
  }
  /** Draws parts of the stone, each with the skin of its half. */
  function rysujCzesci(z, prog, czesci, u = {}) {
    for (const [b, g] of czesci) {
      const a = z.skora?.[b];
      uzyj(
        z,
        prog,
        a
          ? {
              ...u,
              uT0: [6, a.T0],
              uT1: [7, a.T1],
              uT2: [8, a.T2],
              uMaxH: MAXH,
              uStrona: b === 'L' ? 1 : -1,
            }
          : u,
      );
      siec(z, b, ...kamien.czesci[b === 'L' ? 0 : 1].zakresy[g]);
    }
  }
  /** The skin of both halves from its pictures: put together, then the smaller levels. One picture a step, so the page never waits long. */
  async function skora(z, obrazy, aktualne) {
    z.skora = {};
    const R = R_SKORY,
      Ra = R / 2,
      poz = (r2) => Math.log2(r2) + 1,
      czysto = (f, r2) => {
        gl.bindFramebuffer(gl.FRAMEBUFFER, f);
        gl.viewport(0, 0, r2, r2);
        for (const k of ['BLEND', 'DEPTH_TEST', 'CULL_FACE', 'SCISSOR_TEST']) gl.disable(gl[k]);
      };
    const wgraj = ({ w, h, dane }) => {
      const t1 = performance.now(),
        t = tekstura(w, h, gl.R8, 1, gl.LINEAR, gl.LINEAR);
      gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, w, h, gl.RED, gl.UNSIGNED_BYTE, dane);
      gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
      (st.wgrywanie ??= []).push(Math.round(performance.now() - t1));
      return t;
    };
    const ostro = (t) => {
      gl.activeTexture(gl.TEXTURE15);
      gl.bindTexture(gl.TEXTURE_2D, t);
      if (z.e.aniz)
        gl.texParameterf(gl.TEXTURE_2D, z.e.aniz.TEXTURE_MAX_ANISOTROPY_EXT, lekka ? 2 : 4);
    };
    for (const b of ['L', 'P']) {
      const uA = wgraj(obrazy[`${b.toLowerCase()}-a`]);
      await chwila();
      const uB = wgraj(obrazy[`${b.toLowerCase()}-b`]);
      await chwila();
      if (!aktualne()) return false;
      const T0 = tekstura(R, R, gl.RGBA8, poz(R), TRI, gl.LINEAR),
        T2 = tekstura(R, R, gl.RG8, poz(R), TRI, gl.LINEAR),
        T1 = tekstura(Ra, Ra, gl.RGBA8, poz(Ra), TRI, gl.LINEAR),
        f = [plotno(T0, T2), plotno(T1)];
      czysto(f[0], R);
      uzyj(z, 'rozpakuj', { uA: [0, uA], uB: [1, uB] });
      ekran(z);
      czysto(f[1], Ra);
      uzyj(z, 'rozpakujSwiatlo', { uB: [1, uB] });
      ekran(z);
      if (b === 'P') {
        const m = lekka ? 128 : 256;
        f.push(plotno(z.stopa));
        czysto(f[2], m);
        uzyj(z, 'stopa', { uB: [1, uB] });
        ekran(z);
      }
      gl.activeTexture(gl.TEXTURE15);
      gl.bindTexture(gl.TEXTURE_2D, T1);
      gl.generateMipmap(gl.TEXTURE_2D);
      const zakres = (p, q) => {
        for (const t of [T0, T2]) {
          gl.activeTexture(gl.TEXTURE15);
          gl.bindTexture(gl.TEXTURE_2D, t);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_BASE_LEVEL, p);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAX_LEVEL, q);
        }
      };
      for (let k = 1; k < poz(R); k++) {
        const g = gl.createFramebuffer();
        f.push(g);
        gl.bindFramebuffer(gl.FRAMEBUFFER, g);
        [T0, T2].forEach((t, i) =>
          gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0 + i, gl.TEXTURE_2D, t, k),
        );
        gl.drawBuffers([gl.COLOR_ATTACHMENT0, gl.COLOR_ATTACHMENT1]);
        zakres(k - 1, k - 1);
        czysto(g, R >> k);
        uzyj(z, 'mniej', { uT0: [0, T0], uT1: [1, T2] });
        ekran(z);
      }
      zakres(0, 1000);
      [T0, T1, T2].forEach(ostro);
      f.forEach((x) => gl.deleteFramebuffer(x));
      [uA, uB].forEach((t) => gl.deleteTexture(t));
      z.skora[b] = { T0, T1, T2 };
      await chwila();
      if (!aktualne()) return false;
    }
    st.skora = R;
    return true;
  }
  async function wyslij(z, obrazy, aktualne) {
    z.pusty = gl.createVertexArray();
    ['L', 'P'].forEach((b, i) => {
      const c = kamien.czesci[i];
      bufory(z, b, c.wierzcholki, c.indeksy, 28, [
        [3, gl.FLOAT, false, 0],
        [4, gl.UNSIGNED_INT_2_10_10_10_REV, true, 12],
        [2, gl.UNSIGNED_SHORT, true, 16],
        [1, gl.UNSIGNED_SHORT, true, 20],
        [1, gl.UNSIGNED_INT, false, 24, true],
      ]);
    });
    pokojNaKarte(z);
    const zn = (k) => (st.start[k] = Math.round(performance.now() - t00));
    zn('pokoj');
    /* random numbers in space */
    z.szum = gl.createTexture();
    gl.activeTexture(gl.TEXTURE14);
    gl.bindTexture(gl.TEXTURE_3D, z.szum);
    gl.texStorage3D(gl.TEXTURE_3D, 7, gl.RGBA8, 64, 64, 64);
    gl.texSubImage3D(gl.TEXTURE_3D, 0, 0, 0, 0, 64, 64, 64, gl.RGBA, gl.UNSIGNED_BYTE, kamien.losy);
    gl.generateMipmap(gl.TEXTURE_3D);
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    /* shadow map of the lamp, the line of the split, the whole stone as the late lamp sees it */
    z.rCien = mapa;
    glebie(z, 'cien', z.rCien);
    const q = gl.createSampler();
    for (const [k, v] of Object.entries({
      COMPARE_MODE: 'COMPARE_REF_TO_TEXTURE',
      COMPARE_FUNC: 'LEQUAL',
      MIN_FILTER: 'LINEAR_MIPMAP_NEAREST',
      MAG_FILTER: 'LINEAR',
      WRAP_S: 'CLAMP_TO_EDGE',
      WRAP_T: 'CLAMP_TO_EDGE',
    }))
      gl.samplerParameteri(q, gl['TEXTURE_' + k], gl[v]);
    z.porownaj = q;
    z.linia = tekstura(1024, 1, gl.RG16F, 1);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, 1024, 1, gl.RG, gl.FLOAT, kamien.wstega.linia);
    ustawLinie(kamien.wstega.linia);
    zarys(z);
    zn('maska');
    const bk = lekka ? 512 : 1024;
    z.krysztal = tekstura(bk, bk, gl.RGBA8, Math.log2(bk) + 1, TRI, gl.LINEAR, gl.REPEAT);
    const fk = plotno(z.krysztal);
    gl.viewport(0, 0, bk, bk);
    uzyj(z, 'krysztal', { uJeden: 1, uBok: bk });
    ekran(z);
    gl.deleteFramebuffer(fk);
    gl.activeTexture(gl.TEXTURE15);
    gl.bindTexture(gl.TEXTURE_2D, z.krysztal);
    gl.generateMipmap(gl.TEXTURE_2D);
    if (z.e.aniz) gl.texParameterf(gl.TEXTURE_2D, z.e.aniz.TEXTURE_MAX_ANISOTROPY_EXT, 4);
    await chwila();
    zn('krysztal');
    return aktualne() && skora(z, obrazy, aktualne);
  }
  /** The outline of the whole stone as the late lamp sees it. The stone turns with the lamp, so it is drawn anew only for another distance or height. */
  function zarys(z) {
    const klucz = PN.odl + ' ' + PN.wys;
    if (z.zarysDla === klucz) return;
    z.zarysDla = klucz;
    const [mw, mh] = [1024 * gest, 2048 * gest];
    z.maska ??= tekstura(mw, mh, gl.R8, 8, TRI);
    const fm = plotno(z.maska);
    gl.viewport(0, 0, mw, mh);
    gl.clearBufferfv(gl.COLOR, 0, [0, 0, 0, 0]);
    for (const k of ['DEPTH_TEST', 'CULL_FACE', 'BLEND', 'SCISSOR_TEST']) gl.disable(gl[k]);
    rysujCzesci(z, 'maska', CALY, SLAJD);
    gl.deleteFramebuffer(fm);
    gl.activeTexture(gl.TEXTURE15);
    gl.bindTexture(gl.TEXTURE_2D, z.maska);
    gl.generateMipmap(gl.TEXTURE_2D);
  }
  /**
   * A frame's time for the page between two uploads. By the clock: a request for a frame would make the browser draw a page on which nothing moves. The card
   * is not waited for: when something else keeps it busy, every wait would stand in its queue.
   */
  const chwila = () => new Promise((ok) => setTimeout(ok, 12));
  const POZIOMY = 6; // of a shadow map: 2048 down to 64
  function glebie(z, k, r) {
    z[k] = tekstura(r, r, gl.DEPTH_COMPONENT24, POZIOMY, gl.NEAREST_MIPMAP_NEAREST, gl.NEAREST);
    z[k + 'F'] = Array.from({ length: POZIOMY }, (_, i) => {
      const f = gl.createFramebuffer();
      gl.bindFramebuffer(gl.FRAMEBUFFER, f);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, z[k], i);
      gl.drawBuffers([gl.NONE]);
      gl.readBuffer(gl.NONE);
      return f;
    });
  }
  /** Smaller levels of a shadow map, for the wide half-shades. */
  function piramida(z, k, r) {
    const zakres = (a, b) => {
      gl.activeTexture(gl.TEXTURE15);
      gl.bindTexture(gl.TEXTURE_2D, z[k]);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_BASE_LEVEL, a);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAX_LEVEL, b);
    };
    gl.disable(gl.CULL_FACE);
    gl.depthFunc(gl.ALWAYS);
    for (let i = 1; i < POZIOMY; i++) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, z[k + 'F'][i]);
      gl.viewport(0, 0, r >> i, r >> i);
      zakres(i - 1, i - 1);
      uzyj(z, 'glebiej', { uT: [15, z[k]] });
      ekran(z);
    }
    zakres(0, 1000);
    gl.depthFunc(gl.LESS);
  }
  const pilne = () => zOka(poza).swiat > 0; // the eye is already there: no politeness

  /* ---------- size and targets ---------- */
  function rozmiar(w = canvas.clientWidth, h = canvas.clientHeight) {
    if (!w || !h) return;
    const d = Math.min(globalThis.devicePixelRatio || 1, maxDpr),
      r = Math.max(Math.min(0.7, d), Math.min(d, Math.sqrt((opcje.maxPikseli ?? 3.4e6) / (w * h)))),
      a = Math.max(1, Math.round(w * r)),
      b = Math.max(1, Math.round(h * r)); // cost follows pixels
    box = [w, h];
    ustawLampe(); // the lamp of the late shadow follows the window
    if (a === W && b === H) return;
    canvas.width = W = a;
    canvas.height = H = b;
    zwolnijCele();
    zmien();
  }
  function zwolnijCele() {
    if (Z?.ruch) {
      const { c, d, f, t, g } = Z.ruch;
      [c, d].forEach((x) => gl.deleteRenderbuffer(x));
      [f, g].forEach((x) => gl.deleteFramebuffer(x));
      gl.deleteTexture(t);
      Z.ruch = null;
    }
    if (!Z?.cele) return;
    for (const t of Z.cele.t) gl.deleteTexture(t);
    for (const f of Z.cele.f) gl.deleteFramebuffer(f);
    gl.deleteRenderbuffer(Z.cele.d);
    Z.cele = null;
  }
  /** Where the refined picture is gathered: one sample, the sum of them. */
  function cele(w, h) {
    if (Z.cele?.w === w && Z.cele.h === h) return Z.cele;
    const t = [gl.RGBA16F, Z.e.mieszaj32 ? gl.RGBA32F : gl.RGBA16F].map((f) =>
        tekstura(w, h, f, 1, gl.NEAREST, gl.NEAREST),
      ),
      d = gl.createRenderbuffer();
    gl.bindRenderbuffer(gl.RENDERBUFFER, d);
    gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT24, w, h);
    const f = [plotno(t[0])];
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, d);
    f.push(plotno(t[1]));
    return (Z.cele = { w, h, t, f, d });
  }
  /** Where a frame of motion is drawn: four samples a point, put together into one picture. As large as the canvas; a busy card uses only a corner of it. */
  function celRuchu() {
    if (Z.ruch) return Z.ruch;
    const [c, d] = [gl.RGBA8, gl.DEPTH_COMPONENT24].map((x) => {
        const r = gl.createRenderbuffer();
        gl.bindRenderbuffer(gl.RENDERBUFFER, r);
        gl.renderbufferStorageMultisample(gl.RENDERBUFFER, 4, x, W, H);
        return r;
      }),
      f = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, f);
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.RENDERBUFFER, c);
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, d);
    const t = tekstura(W, H, gl.RGBA8, 1);
    return (Z.ruch = { c, d, f, t, g: plotno(t), w: W, h: H });
  }
  /** The frame of motion on the canvas. */
  const OKO = ['okoX', 'okoY', 'okoZ', 'celX', 'celY', 'celZ', 'fov', 'osX', 'osY'];
  let okoBylo = [],
    rozmiarKlatki = 1; // of the frame that is being drawn
  function ruchoma() {
    const R = celRuchu(),
      oko = OKO.map((k) => poza[k]),
      // a standing eye comes out of the curves of the score with the last digits trembling: a micrometre is no movement
      s = (rozmiarKlatki = oko.every((v, j) => Math.abs(v - okoBylo[j]) < 1e-6) ? 1 : skala),
      w = (R.w = Math.round(W * s)),
      h = (R.h = Math.round(H * s)),
      q = Z.e.czas && Z.stoper.length < 4 ? gl.createQuery() : null;
    if (q) gl.beginQuery(Z.e.czas.TIME_ELAPSED_EXT, q);
    rysuj(poza, -1, R.f, w, h);
    gl.disable(gl.SCISSOR_TEST);
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, R.f);
    gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, R.g);
    gl.blitFramebuffer(0, 0, w, h, 0, 0, w, h, gl.COLOR_BUFFER_BIT, gl.NEAREST);
    gl.invalidateFramebuffer(gl.READ_FRAMEBUFFER, [gl.COLOR_ATTACHMENT0, gl.DEPTH_ATTACHMENT]);
    pokaz(null, 0);
    if (q) {
      gl.endQuery(Z.e.czas.TIME_ELAPSED_EXT);
      Z.stoper.push([q, s]);
    }
    okoBylo = oko;
  }

  /* ---------- one frame ---------- */
  /** Draws a range of a mesh and counts it. */
  function siec(z, nazwa, od, ile) {
    gl.bindVertexArray(z.vao[nazwa].vao);
    gl.drawElements(gl.TRIANGLES, ile, gl.UNSIGNED_INT, od * 4);
    st.rysowania++;
    st.trojkaty += ile / 3;
  }
  /** Moves of the heavy left part and of the splinter. */
  function ruchy(p) {
    if (!p.szczelina && !p.uskok && !p.odchyl) return null;
    const g = p.szczelina / 1000,
      L = mul(PRZEZ, -g / 7),
      P = add(mul(PRZEZ, (g * 6) / 7), [0, -1, 0], p.uskok / 1000);
    return [ruch(L), ruch(P, [0, 0, -p.odchyl], [0.62, 0, 0])];
  }
  function kamera(p, w, h, dx, dy) {
    const oko = [p.okoX, p.okoY, p.okoZ],
      v = widok(oko, [p.celX, p.celY, p.celZ], p.przechyl * RAD);
    const sx = p.osX + (2 * dx) / w,
      sy = p.osY + (2 * dy) / h,
      a = w / h,
      f =
        Math.tan((p.fov * RAD) / 2) *
        (1 + (KSZTALT[uklad] / Math.max(a, NAJWEZSZY[uklad]) - 1) * plynnie(0, 1, p.swiat)),
      fov = (2 * Math.atan(f)) / RAD;
    // The near plane follows the distance to the stone, so a macro keeps the precision of the depth
    const d = Math.hypot(
        Math.max(0, Math.abs(oko[0] - 0.12) - 0.75),
        Math.max(0, oko[1] - 3.1),
        Math.max(0, Math.abs(oko[2] + 0.05) - 0.5),
      ),
      blisko = clamp(d * 0.5, 0.004, 0.5);
    const PV = mm(perspektywa(fov, a, blisko, 40, -sx, -sy), v.m);
    // Ray of a pixel = right*x + up*y + middle
    const promien = [
      ...mul(v.x, f * a),
      ...mul(v.y, f),
      ...add(add(mul(v.z, -1), v.x, -sx * f * a), v.y, -sy * f),
    ];
    return { oko, v, PV, promien, f, a, sx, sy, fov };
  }
  /** Shadow map of a near lamp: perspective from its place. za: how its depth is written, its focal length, the nearest place. */
  function mapaLampy(z, fb, r, poz, obszar, rzucaj) {
    const d = len(sub(obszar.c, poz)),
      zap = Math.max(obszar.r, 1.95),
      n = Math.max(0.3, d - zap),
      f = d + zap,
      q = Math.sqrt(d * d - obszar.r * obszar.r) / obszar.r,
      A = (f + n) / (f - n),
      B = (-2 * f * n) / (f - n);
    const PV = mm([q, 0, 0, 0, 0, q, 0, 0, 0, 0, -A, -1, 0, 0, B, 0], widok(poz, obszar.c).m);
    gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
    gl.viewport(0, 0, r, r);
    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LESS);
    gl.depthMask(true);
    gl.disable(gl.BLEND);
    gl.disable(gl.CULL_FACE);
    gl.clear(gl.DEPTH_BUFFER_BIT);
    rzucaj(PV);
    return { m: mm(BIAS, PV), za: [A, B, q, n], pol: obszar.r, zakres: f - n, tx: 1 / r };
  }
  /** A shadow map is drawn again only when its key changes: in motion usually none, never more than one in a frame. */
  const pamiec = (nazwa, klucz, rob) => {
    const m = (Z.pamiec ??= {}),
      k = klucz.join();
    if (m[nazwa]?.k === k) return m[nazwa].w;
    const w = rob();
    piramida(Z, nazwa, Z.rCien);
    m[nazwa] = { k, w };
    st.mapy++;
    return w;
  };
  /**
   * What the place of the eye decides by itself: near the open gap the stone turns black against the light and the quarry comes out of the dark
   * in the gap; past the lips there is only the quarry. A function of the pose, so it runs back the same way.
   */
  function zOka(p) {
    if (p.szczelina < 25) return p;
    const oko = [p.okoX, p.okoY, p.okoZ],
      l = kamien.wstega.linia,
      j = clamp(Math.round(((p.okoY + 0.3) / 3.6) * 1024 - 0.5), 0, 1023),
      d = dot(oko, KU) - l[2 * j + 1],
      bok = Math.abs(dot(oko, PRZEZ) - l[2 * j]);
    if (d < 0.006 && d > -6 && bok < 3) return { ...p, swiat: 1 };
    if (p.swiat >= 1 && d > 1.2) return p;
    const g = plynnie(25, 70, p.szczelina),
      w = Math.log(Math.max(d, 0.01)),
      blisko = (a, b) => g * plynnie(-Math.log(a), -Math.log(b), -w);
    return {
      ...p,
      // Before the lips the eye alone decides: the last bright strip of the gallery leaves the frame by itself and is never cut off
      swiat: Math.max(d < 1.2 ? 0 : p.swiat, 0.62 * blisko(4.8, 1.7)),
      podSwiatlo: Math.max(p.podSwiatlo, 0.55 * blisko(3.6, 0.8)),
      przezSzpare: plynnie(0.15, 0.85, d),
    };
  }
  /** The ribbon on the screen: the only part where the quarry can show. wewnatrz: the eye is already behind it. */
  function wstega(p, w, h) {
    const k = kamera(p, w, h, 0, 0),
      M = ruchy(p) ?? [I4(), I4()],
      { linia: l, gora } = kamien.wstega,
      iy = (y) => clamp(Math.round(((y + 0.3) / 3.6) * 1024 - 0.5), 0, 1023);
    if (dot(k.oko, KU) < l[2 * iy(k.oko[1]) + 1] + 0.006) return { wewnatrz: true };
    let a = 1,
      b = -1,
      c = 1,
      d = -1,
      z = false;
    for (let i = 0; i <= 48; i++)
      for (const s of [0, 1]) {
        const y = (gora * i) / 48,
          j = iy(y),
          q = mp(
            M[s],
            add(add(mul(PRZEZ, l[2 * j] + (s ? 0.15 : -0.16)), [0, y, 0]), KU, l[2 * j + 1]),
          ),
          e = [0, 1, 3].map(
            (r) => k.PV[r] * q[0] + k.PV[4 + r] * q[1] + k.PV[8 + r] * q[2] + k.PV[12 + r],
          );
        if (e[2] < 0.01) {
          z = true;
          continue;
        }
        const x = e[0] / e[2],
          yy = e[1] / e[2];
        a = Math.min(a, x);
        b = Math.max(b, x);
        c = Math.min(c, yy);
        d = Math.max(d, yy);
      }
    if (z) return { okno: [0, 0, w, h] }; // part of it passes the eye: no bounds
    const px = (v, n) => clamp((v * 0.5 + 0.5) * n, 0, n),
      x0 = Math.floor(px(a, w)) - 2,
      y0 = Math.floor(px(c, h)) - 2,
      x1 = Math.ceil(px(b, w)) + 2,
      y1 = Math.ceil(px(d, h)) + 2;
    return {
      okno:
        x1 - x0 < 5 || y1 - y0 < 5 ? null : [Math.max(0, x0), Math.max(0, y0), x1 - x0, y1 - y0],
    };
  }
  const limo = (t, sila) =>
    [1, 0.96, 0.88].map((q, j) => (q * (1 - t) + LIMONKA[j] * 1.25 * t) * sila);
  /** What the inside of the stone needs of the scene: one context, one set of tools. */
  const narzedzia = {
    gl,
    uklad,
    lekka,
    st,
    BIAS,
    wzrok: (spocz) => wzrok(spocz),
    TRI,
    E,
    FS_GLEBIA: G.FS_GLEBIA,
    LIMONKA,
    halton,
    kierunek,
    plynnie,
    uzyj,
    ekran,
    siec,
    tekstura,
    plotno,
    piec,
    glebie,
    pamiec,
    kamera,
    naPlotno: (...a) => naPlotno(...a),
    oddech,
    chwila,
    pilne,
    pelna: () => H, // height of the canvas, however small the picture in motion is
    ruszaSie: () => performance.now() - zmiana < 120,
    rzut: (...a) => rzut(...a),
    pudlo,
    zamow,
    kamien: () => kamien,
    pokojWDali: (...a) => pokojWDali(...a),
    zaslon: (...a) => zaslon(...a),
  };

  /**
   * One picture of the pose. i < 0: the frame of motion, straight to the canvas with MSAA;
   * i >= 0: sample i of the refined still, linear, to the target of the caller.
   */
  function rysuj(p, i, cel, w, h) {
    st.rysowania = st.trojkaty = st.mapy = 0;
    p = zOka(p);
    goscNaKarte(); // after a lost context
    ustawLampe();
    zarys(Z);
    SW = gosc ? gosc.swiatlo(p) : DZIEN;
    // The first picture may stand before the programs of the break and of the report are there: until then the whole stone and its whole shadow
    if (!Z.reszta)
      p = { ...p, swiat: +(p.swiat >= 1), prostowanie: 0, papier: 0, okruchy: 0, ziarno: 0 };
    if (p.prostowanie > 0 || p.papier > 0) odbij(p);
    const w0 = p.swiat > 0 && p.swiat < 1 ? wstega(p, w, h) : null; // where on the screen the gap lies; null: nowhere
    // Until the quarry is ready there is only darkness behind the lips, never the gallery seen through the stone
    const srodek = Z.wnetrze
      ? Z.wnetrze.rysuj
      : (p2, i2, c2, w2, h2, okno) => {
          gl.bindFramebuffer(gl.FRAMEBUFFER, c2);
          if (okno) {
            gl.enable(gl.SCISSOR_TEST);
            gl.scissor(...okno);
          }
          gl.clearBufferfv(gl.COLOR, 0, [0.004, 0.0045, 0.005, 1]);
          gl.disable(gl.SCISSOR_TEST);
        };
    if (p.swiat >= 1 || w0?.wewnatrz) return srodek(p, i, cel, w, h);
    if (w0?.okno) srodek(p, i, cel, w, h, w0.okno);
    zewnatrz(w0?.okno ? p : { ...p, swiat: 0 }, i, cel, w, h);
  }
  const naPlotno = (cel, w, h) => {
    gl.bindFramebuffer(gl.FRAMEBUFFER, cel);
    gl.viewport(0, 0, w, h);
    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LESS);
    gl.depthMask(true);
    gl.disable(gl.BLEND);
    gl.clear(gl.DEPTH_BUFFER_BIT);
    gl.enable(gl.CULL_FACE);
    gl.cullFace(gl.BACK);
  };

  /** The front of the stone, laid before everything in the depth alone: what the quarry would draw behind it costs nothing. */
  function zaslon(p, dx, dy, w, h) {
    const k = kamera(p, w, h, dx, dy),
      MM = ruchy(p);
    if (!MM || !Z.reszta) return;
    gl.enable(gl.CULL_FACE); // only what looks at the eye: its far side lies behind the gap
    gl.cullFace(gl.BACK);
    gl.depthRange(0, 0);
    gl.colorMask(false, false, false, false);
    [
      ['L', 0],
      ['P', 2],
    ].forEach((c, j) => rysujCzesci(Z, 'glebia', [c], { uPVM: mm(k.PV, MM[j]) }));
    gl.colorMask(true, true, true, true);
    gl.depthRange(0, 1);
  }
  /** The feet of both parts on the floor, for the mirror of the stone in it. */
  const stopyU = (MM) =>
    stopy.flatMap((s, j) =>
      s.flatMap(({ a, b }) => {
        const m = MM[j] ?? MM[0],
          q = mp(m, [a[0], 0, a[1]]),
          q2 = mp(m, [b[0], 0, b[1]]);
        return [q[0], q[2], q2[0], q2[2]];
      }),
    );
  /**
   * The real room where nothing nearer stands: seen from deep inside through the far opening. The way out of the stone and the way along the wall are one
   * path, so the picture does not change when the eye comes out; spocz: one sample of the still.
   */
  function pokojWDali(p, spocz, dx, dy, w, h) {
    const k = kamera(p, w, h, dx, dy);
    uzyj(Z, 'sala', {
      uJeden: 1,
      uWyj: [2 ** p.ekspozycja, spocz ? 1 : 0, 1 / 255, 0],
      ...Z.swiat,
      ...SW.druk,
      uKontR: [kamien.pokoj.kontakt.r, p.szczelina / 7000, (p.szczelina * 6) / 7000, linia(0)],
      ...salaU(p),
      uOko: k.oko,
      uPromien: k.promien,
      uStopy: stopyU(ruchy(p) ?? [I4()]),
    });
    ekran(Z);
    st.rysowania++;
    st.trojkaty++;
  }
  const wzrok = (spocz, wSzparze = false) =>
    WZROK[spocz ? 0 : wSzparze || rozmiarKlatki < 0.85 ? 2 : 1];
  function zewnatrz(p, i, cel, w, h) {
    const spocz = i >= 0,
      r = (b) => (spocz ? halton(i, b) : 0.5),
      portal = p.swiat > 0,
      k = kamera(p, w, h, r(2) - 0.5, r(3) - 0.5),
      M = ruchy(p);
    const czesci = M ? [LEWA, PRAWA] : [CALY],
      MM = M ?? [I4()];
    const rzucaj = (PV) =>
      czesci.forEach((cz, j) => rysujCzesci(Z, 'relief', cz, { uPVM: mm(PV, MM[j]) }));
    /* The raking lamp of the sculptor; the pose turns it about the stone. It stands still at rest too: motion and rest are the same picture, only finer */
    const sc = (v, m) => v.map((q) => q * m),
      obrocY = (v, st2) => {
        const a = st2 * RAD;
        return [
          v[0] * Math.cos(a) + v[2] * Math.sin(a),
          v[1],
          v[2] * Math.cos(a) - v[0] * Math.sin(a),
        ];
      },
      SR = [0, 1.2, 0],
      L0 = SWIATLO.lampa.p,
      lam1 = obrocY(L0, p.lampaAzymut - POZA.lampaAzymut[2]),
      lam = [
        lam1[0],
        lam1[1] +
          Math.hypot(L0[0], L0[2]) * Math.tan((p.lampaWysokosc - POZA.lampaWysokosc[2]) * RAD),
        lam1[2],
      ],
      d2 = dot(sub(lam, SR), sub(lam, SR));
    // The shadow map covers only what the camera can see of the stone
    const cel0 = [clamp(p.celX, -0.6, 0.9), clamp(p.celY, 0.2, 2.9), clamp(p.celZ, -0.5, 0.5)],
      calosc = { c: add(CALOSC.c, PRZEZ, p.szczelina / 3000), r: CALOSC.r + p.szczelina / 2000 };
    // Close by it follows in steps, so it is not drawn again for every move of the camera
    const pol = len(sub(k.oko, cel0)) * k.f * Math.max(1, k.a) * 1.4,
      st2 = 1.35 ** Math.ceil(Math.log(Math.max(0.12, pol) / 0.12) / Math.log(1.35)) * 0.12 * 1.3;
    const obszar =
      pol < 0.75
        ? {
            c: cel0.map((q) => Math.round(q / (st2 * 0.22)) * st2 * 0.22),
            r: st2,
          }
        : calosc;
    // In the gap the stone is almost black: so faint a lamp needs no shadow, and the map is left as it was
    const ciemno = p.lampa * (1 - 0.93 * p.podSwiatlo) < 0.12 && Z.pamiec?.cien;
    const c = ciemno
      ? Z.pamiec.cien.w
      : pamiec('cien', [...lam, ...obszar.c, obszar.r, p.szczelina, p.uskok, p.odchyl], () =>
          mapaLampy(Z, Z.cienF[0], Z.rCien, lam, obszar, rzucaj),
        );
    /* his tall window, the long highlight of the honed face, turned aside by the pose; his soft box above and behind */
    const [okno, skrz, pas] = SWIATLO.lampy,
      ob = p.oknoAzymut - POZA.oknoAzymut[2],
      wl = p.pokoj * (1 - 0.94 * p.podSwiatlo);
    const q0 = wzrok(spocz, portal),
      wsp = {
        uJeden: 1,
        uTapy: q0.tapy,
        uDrobno: q0.drobno,
        uLamp: q0.lampy,
        uWyj: [2 ** p.ekspozycja, spocz ? 1 : 0, 1 / 255, 0],
        uOko: k.oko,
        uZa: c.za,
        uLampa: [SWIATLO.lampa.r, SWIATLO.lampa.r],
        uGl: [0, 1].flatMap((q) => KAMIEN.gladkie[q]?.[0] ?? [0, -1, 0, 99]),
        uGlQ: [0, 1].flatMap((q) => KAMIEN.gladkie[q]?.[1] ?? [0, 0, 0, 0]),
        ...Z.swiat,
        ...Z.gosc,
        ...SW.druk,
        uKontR: [kamien.pokoj.kontakt.r, p.szczelina / 7000, (p.szczelina * 6) / 7000, linia(0)],
        ...SLAJD,
        uMaska: [10, Z.maska],
        uCm: c.m,
        uCp: [c.pol, c.zakres, c.tx, 0],
        uC: [2, Z.cien, Z.porownaj],
        uCg: [3, Z.cien],
        uL: [...lam, d2],
        uLk: sc(SW.lampa, 1.18 * p.lampa * (1 - 0.93 * p.podSwiatlo)), // 1.18: what the crystals' own small shadows take away, which the still does not know
        uOp: [...obrocY(okno.p, ob), ...skrz.p, ...pas.p],
        uOu: [...obrocY(okno.u, ob), ...skrz.u, ...pas.u],
        uOv: [...okno.v, ...skrz.v, ...pas.v],
        uOl: [
          ...sc(SW.lampy[0], okno.spec * p.okno * (1 - p.podSwiatlo)),
          ...sc(SW.lampy[1], skrz.spec * wl),
          ...sc(SW.lampy[2], pas.spec * wl),
        ],
        uOe: [okno.edge, skrz.edge, pas.edge],
        uFlaga: SWIATLO.flaga,
        uPokoj: wl * SW.odbite,
        uSzum: [14, Z.szum],
      };
    naPlotno(cel, w, h);
    // The hairline belongs to the time before the break. Once the shadow stands open the closed stone is whole again: only the shadow remembers
    const rysa = p.rysa * (1 - plynnie(0.15, 0.4, p.cienRozwarcie));
    uzyj(Z, 'kamien', {
      ...wsp,
      uLinia: [9, Z.linia],
      uPrzez: PRZEZ,
      uKu: KU,
      uGora: kamien.wstega.gora,
      uBazalt: SW.bazalt.slice(0, 4),
      uBazalt2: SW.bazalt.slice(4, 8),
      uMika: SWIATLO.mika,
      uKrysztal: [5, Z.krysztal],
      uProg: 0,
      uMgla: sc([0.0062, 0.0064, 0.0067], p.podSwiatlo),
      uTryb: [
        ciemno ? 1 : 0,
        portal ? clamp(2 * p.swiat, 0.001, 1) : 0,
        opcje.rysaZGory ? 3.5 - 3.8 * rysa : 3.7 * rysa - 0.1,
        M || !rysa ? 0 : 0.0021 * Math.min(1, 4 * rysa),
      ],
      uZGory: opcje.rysaZGory ? 1 : 0,
      uSzpara: sc([0.96, 1, 1.04], p.swiatloSzpary * (1 - 0.8 * p.podSwiatlo)),
      uZyla: [0, 0.2, 0, 0],
      uLim: limo(1, 1),
      uRoz: M
        ? [M[1][12] - M[0][12], 0, 0, M[1][0] - M[0][0], M[1][4] - M[0][4], M[1][8] - M[0][8]]
        : [0, 0, 0, 0, 0, 0],
    });
    czesci.forEach((cz, j) => rysujCzesci(Z, 'kamien', cz, { uPVM: mm(k.PV, MM[j]), uM: MM[j] }));
    gl.disable(gl.CULL_FACE);
    gl.depthFunc(gl.LEQUAL);
    gl.depthMask(false);
    const pokoj = p.prostowanie > 0 || p.papier > 0 ? 'arkusz' : 'sala';
    uzyj(Z, pokoj, {
      ...wsp,
      ...salaU(p),
      uPromien: k.promien,
      uStopy: stopyU(MM),
      ...(pokoj === 'arkusz' ? arkuszU(p, k, w, h) : {}),
    });
    /* the room; in the open gap it gives way to the quarry */
    if (portal) {
      if (p.swiat < 0.5) {
        // First the light behind the stone goes out in the gap, then the quarry comes out of the dark: two bright worlds are never mixed
        const a = 1 - plynnie(0, 0.28, p.swiat),
          b = plynnie(0.2, 0.5, p.swiat);
        gl.enable(gl.BLEND);
        gl.blendColor(b, b, b, 1);
        gl.blendFunc(gl.ZERO, gl.CONSTANT_COLOR);
        ekran(Z);
        if (a > 0) {
          gl.blendColor(a, a, a, 1);
          gl.blendFunc(gl.CONSTANT_COLOR, gl.ONE);
          ekran(Z);
        }
        gl.disable(gl.BLEND);
      }
      gl.depthMask(true);
      gl.colorMask(false, false, false, false);
      gl.depthFunc(gl.LESS);
      uzyj(Z, 'wstega', {
        uPV: k.PV,
        uMl: MM[0],
        uMr: MM[1] ?? MM[0],
        uPrzez: PRZEZ,
        uKu: KU,
        uLinia: [9, Z.linia],
        uGora: [kamien.wstega.gora, 48, SPADA],
      });
      gl.bindVertexArray(Z.pusty);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 98);
      // The deep faces of the break are not seen, but they too keep the gallery out: no slivers of light beside the ribbon
      if (M)
        [
          ['L', 1],
          ['P', 3],
        ].forEach((c2, j) => rysujCzesci(Z, 'glebia', [c2], { uPVM: mm(k.PV, MM[j]) }));
      gl.colorMask(true, true, true, true);
      gl.depthFunc(gl.LEQUAL);
      gl.depthMask(false);
      uzyj(Z, pokoj, {});
    }
    ekran(Z);
    st.rysowania++;
    st.trojkaty++;
    // On the phone the sheet rises in front of the foot of the stone; what falls below its edge lies on it
    const arkusz = pokoj === 'arkusz' ? brzegArkusza() * plynnie(0.02, 0.36, p.prostowanie) : 0;
    if (arkusz > 0) {
      gl.disable(gl.DEPTH_TEST);
      gl.enable(gl.SCISSOR_TEST);
      gl.scissor(0, 0, w, Math.round(arkusz * h));
      uzyj(Z, 'arkusz', { uSala: [0, p.pokoj, 1, 1] });
      ekran(Z);
      gl.disable(gl.SCISSOR_TEST);
      gl.enable(gl.DEPTH_TEST);
    }
    /* crumbs of the break, the grain */
    const px = h / (2 * k.f),
      sypie = p.okruchy > 0 && p.okruchy < 1;
    if (sypie || p.ziarno > 0) {
      gl.bindVertexArray(Z.pusty);
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
      const w2 = {
        uPV: k.PV,
        uOko: k.oko,
        uWyj: wsp.uWyj,
        uPrzez: PRZEZ,
        uKu: KU,
        uLinia: [9, Z.linia],
      };
      if (sypie) {
        uzyj(Z, 'okruchy', {
          ...w2,
          uOkr: [p.okruchy, p.szczelina / 1000, px, 0],
        });
        gl.drawArrays(gl.POINTS, 0, 150);
        st.rysowania++;
      }
      if (p.ziarno > 0) {
        const q = [p.ziarnoX, p.ziarnoY, p.ziarnoZ],
          n2 = KAMIEN.sciecie,
          rr2 = 0.007 * p.ziarno,
          od = dot(q, n2) - n2[3];
        const w3 = {
          ...w2,
          uSzum: wsp.uSzum,
          uJeden: 1,
          uL: wsp.uL,
          uLk: wsp.uLk,
          uPyl: [...add(q, n2.slice(0, 3), rr2), rr2],
          uPylN: [n2[0], n2[1], n2[2], clamp(1 - Math.abs(od) / 0.02)],
          uPyl3: q,
          uOsX: k.v.x,
          uOsY: k.v.y,
          uOsZ: k.v.z,
          uObrotZ: p.ziarnoObrot * RAD,
        };
        for (const cz of [1, 0]) {
          uzyj(Z, 'pylek', { ...w3, uPx: [px, cz] });
          gl.drawArrays(gl.POINTS, 0, 1);
          st.rysowania++;
        }
      }
      gl.disable(gl.BLEND);
    }
    gl.depthMask(true);
  }

  /* ---------- the late shadow: what it knows, its print, its five bands ---------- */
  const SLONCE = (p) => ({ ...SLAJD, uKatS: LP.r * clamp((p.okoZ + 5) / 9, 0.28, 1) }); // close to the wall the edge of the shadow is finer, or it is a blur
  /** Where the fuse has come: from the lowest point of the notch down to the foot of the stone. */
  const lont = (p) => PN.wrab[1] - (PN.wrab[1] + 0.06) * p.cienLont;
  const rozw = (p) => [0.045, 0.04, 0.008, 0.01].map((q) => q * p.cienRozwarcie);
  /** A point of the room (or of the stone, w: 1 for the stone itself) on the slide of the late lamp: [to the left, up]. */
  function naSlajdzie(q, kamienny = false) {
    const { uLs, uSn, uSu, uObr: o } = SLAJD,
      p = kamienny ? q : [o[0] * q[0] + o[2] * q[2], q[1], o[1] * q[0] + o[3] * q[2]],
      l = sub(uLs, p),
      r = add(p, l, -dot(p, uSn) / dot(l, uSn));
    return [dot(r, uSu), r[1]];
  }
  /** Where a point of the canvas (CSS px) lies in the late shadow: metres on the stone, [to the right, up]; null when it meets neither floor nor wall. */
  function naCieniu(x, y) {
    if (!Z || !W) return null;
    const { oko, promien: m } = kamera(zOka(poza), W, H, 0, 0),
      a = (2 * x) / canvas.clientWidth - 1,
      b = 1 - (2 * y) / canvas.clientHeight,
      d = [0, 1, 2].map((i) => m[i] * a + m[3 + i] * b + m[6 + i]),
      t = Math.min(
        d[1] < -1e-5 ? -oko[1] / d[1] : 1e9,
        d[2] < -1e-5 ? (SCIANA - oko[2]) / d[2] : 1e9,
      );
    if (t > 1e8) return null;
    const [u, v] = naSlajdzie(add(oko, d, t));
    return [-u, v];
  }
  /**
   * The eye before the section: across, up, distance, metres on the slide. The places turn by their depth as the eye of the visitor does before a real
   * opening in the wall; from far away it stands nearer than it is, so that they keep their depth; the score may lead it aside (cienOko).
   */
  function okoSekcji(p) {
    const [u, y] = naSlajdzie([p.okoX, p.okoY, SCIANA]),
      m = Math.abs(naSlajdzie([p.okoX + 0.1, p.okoY, SCIANA])[0] - u) * 10,
      d = Math.max(0.3, (p.okoZ - SCIANA) * m),
      blizej = Math.min(1, 1.5 / d);
    return [p.cienOko - 0.17 + (0.17 - u) * blizej ** 1.4, 2.3 + (y - 2) * blizej, d * blizej];
  }
  function salaU(p) {
    const y = lont(p),
      widac = p.cienPokoje > 0 || p.blysk > 0 || p.reka > 0 || (p.cienLont > 0 && p.cienLont < 1);
    return {
      ...SLONCE(p),
      uSala: [p.cien, p.pokoj, 0, 0],
      uSila: SW.druk.uSila,
      uBarwa: SW.druk.uBarwa,
      uPolyskP: [SWIATLO.podloga.f0, SWIATLO.podloga.r],
      uUskok: p.cienUskok / 1000,
      uMaska: [10, Z.maska],
      uLinia: [9, Z.linia],
      uRozw: rozw(p),
      uWrab: [PN.wrab[0] * p.cienWrab, y, PN.wrab[2], PN.wrab[3]],
      ...(widac
        ? {
            ...PRZEKROJ,
            uOtw: otwarcie(y, p.cienPokoje, p.blyskDo, p.blysk, p.reka),
            // the light of the places seems brighter when the rock around them is denser
            uWieO: [...okoSekcji(p), 1 + 0.3 * Math.max(p.cienPokoje, p.blysk)],
            uReka: [p.rekaX, p.rekaY, 0.34, p.reka],
            uBlysk: [
              p.blysk,
              p.blyskDo,
              y,
              0.6 * plynnie(0, 0.05, p.cienLont) * (1 - plynnie(0.95, 1, p.cienLont)),
            ],
          }
        : { uWieO: [0, 0, 1, 0] }),
    };
  }
  let obrys = null; // the outline of the stone as the present late lamp sees it
  const zarysCienia = () =>
    (obrys?.klucz === PN.klucz
      ? obrys
      : (obrys = { klucz: PN.klucz, l: zarysKamienia(kamien.czesci, SLAJD, linia) })
    ).l;
  /** The shadow on the wall as a picture, made once for a window and a state of the shadow; with it where it is cut. */
  function odbij(p) {
    const klucz = [PN.az, PN.wys, ...rozw(p), p.cienUskok, p.cienLont, p.cienPokoje, W].join();
    if (Z.odbicie?.klucz === klucz) return Z.odbicie;
    const [sz, wy] = lekka ? [512, 1024] : [768, 1536],
      w = wycinek({
        rzuc: (u, y) => {
          const q = naScianie(u, y);
          return q[2] < SCIANA + 1e-3 ? q : null; // what falls on the floor is not cut
        },
        zarys: zarysCienia(),
        linia,
        rozw: rozw(p),
        uskok: p.cienUskok / 1000,
      }),
      t = Z.odbicie?.t ?? tekstura(sz, wy, gl.R8, Math.log2(sz) | 0, TRI),
      s = Z.odbicie?.s ?? tekstura(w.szpara.length / 2, 1, gl.RG16F, 1),
      f = plotno(t);
    gl.activeTexture(gl.TEXTURE15);
    gl.bindTexture(gl.TEXTURE_2D, s);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, w.szpara.length / 2, 1, gl.RG, gl.FLOAT, w.szpara);
    gl.viewport(0, 0, sz, wy);
    for (const k of ['DEPTH_TEST', 'CULL_FACE', 'BLEND', 'SCISSOR_TEST']) gl.disable(gl[k]);
    uzyj(Z, 'odbitka', { uJeden: 1, ...Z.swiat, ...salaU(p), uWycinek: w.wycinek });
    ekran(Z);
    gl.deleteFramebuffer(f);
    gl.activeTexture(gl.TEXTURE15);
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.generateMipmap(gl.TEXTURE_2D);
    return (Z.odbicie = { klucz, t, s, ...w });
  }
  let miejscaPasm = null; // where the bands stand, for the tools
  /** Where the sheet of the report begins: on the phone it lies in front of the stone and its upper edge is the first rule, on a wide window it is the next section. 0..1 from below. */
  const brzegArkusza = () =>
    uklad === 'wysoki' && miejsca.length
      ? clamp(1 - (miejsca[0].y - miejsca[0].pol) / canvas.clientHeight)
      : 0;
  function arkuszU(p, k, w, h) {
    const o = Z.odbicie, // made before the frame was begun
      sz = canvas.clientWidth,
      wy = canvas.clientHeight,
      g = w / sz,
      [x0, y0, dx, dy] = o.wycinek,
      a = rzut(k.PV, [x0, y0, SCIANA], sz, wy),
      b = rzut(k.PV, [x0 + dx, y0 + dy, SCIANA], sz, wy),
      px = (u) => a[0] + (b[0] - a[0]) * u,
      py = (v) => a[1] + (b[1] - a[1]) * v,
      l = pasma(
        p.prostowanie,
        o.zrodlo.map(([u, u2, v, pol]) => [px(u), px(u2), py(v), pol * (a[1] - b[1])]),
        miejsca,
      );
    miejscaPasm = l.map(({ pas }) => pas);
    return {
      uOdbitka: [0, o.t],
      uSzpara: [1, o.s],
      uPas: l.flatMap(
        ({ pas: [a2, b2, y, pol] }) =>
          p.cien > 0 ? [a2 * g, b2 * g, h - y * g, pol * g] : [-9, -8, -99, 0], // a room without the late lamp has nothing to cut
      ),
      uZrodlo: o.zrodlo.flat(),
      uStan: l.flatMap(({ stan: [c, r, t, u] }) => [c, r, t, u * g]),
      uKlin: l.map(({ klin }) => klin),
      uTusz: [0.0667, 0.0824, 0.0902],
      uKryje: Math.min(1, ...miejsca.map((q) => (q.kryje ?? 0.24) / 0.24)), // reguly(): the page takes the lines over in HTML
      uSala: [p.cien * (1 - plynnie(0.05, 0.45, p.prostowanie)), p.pokoj, 0, p.papier],
      uPapier: [0.961, 0.949, 0.918, brzegArkusza()],
    };
  }

  /* ---------- places on the screen ---------- */
  const rzut = (PV, q, sz, wy) => {
    const c = [0, 1, 3].map((r) => PV[r] * q[0] + PV[4 + r] * q[1] + PV[8 + r] * q[2] + PV[12 + r]);
    return c[2] > 1e-4
      ? [((c[0] / c[2]) * 0.5 + 0.5) * sz, (0.5 - (c[1] / c[2]) * 0.5) * wy]
      : null;
  };
  /** A point of the slide thrown by the late lamp onto the wall, or the floor in front of it. */
  function naScianie(u, y) {
    const { uLs: l, uSu: s, uObr: m } = SLAJD,
      q = [s[0] * u, y, s[2] * u],
      det = m[0] * m[3] - m[2] * m[1],
      odw = (x, z) => [(m[3] * x - m[2] * z) / det, (m[0] * z - m[1] * x) / det];
    const L = odw(l[0], l[2]),
      Q = odw(q[0], q[2]),
      d = [Q[0] - L[0], y - l[1], Q[1] - L[1]],
      ts = (SCIANA - L[1]) / d[2],
      tp = d[1] < 0 ? -l[1] / d[1] : 1e9,
      t = Math.min(ts, tp);
    return [L[0] + d[0] * t, l[1] + d[1] * t, L[1] + d[2] * t];
  }
  function kotwice() {
    if (!Z || !W) return null;
    const sz = canvas.clientWidth,
      wy = canvas.clientHeight,
      p = zOka(poza),
      k = kamera(p, W, H, 0, 0),
      M = ruchy(p);
    const naRysie = (y, v = 0.33, X = linia(y)) => add(add([0, y, 0], PRZEZ, X), KU, v),
      R = (q) => rzut(k.PV, q, sz, wy);
    const o = {
      kamien: pudlo(
        [
          [-0.62, 0, 0.1],
          [0.62, 0, 0.1],
          [-0.48, 3.04, 0],
          [0.8, 2.1, 0],
          [-0.62, 0, -0.5],
          [0.6, 0, -0.5],
        ].map(R),
      ),
      oko: R([0.24, 1.55, 0.17]),
      rysa: Array.from({ length: 24 }, (_, i) => R(naRysie(2.78 - (2.76 * i) / 23))),
      wrab: R(naScianie(-linia(2.82), 2.8)),
      cien: pudlo(
        [
          [-0.62, 0],
          [0.62, 0],
          [-0.6, 3.1],
          [0.8, 2.3],
        ].map(([x, y]) => R(naScianie(-x, y))),
      ),
      ziarno: R([p.ziarnoX, p.ziarnoY, p.ziarnoZ]),
      napis: null,
      rozjazd: null,
      nisze: null,
      pasma: p.prostowanie > 0 && p.swiat === 0 ? miejscaPasm : null,
      czesci: M ? 2 : 1,
    };
    if (Z.wnetrze && p.swiat > 0) Z.wnetrze.kotwice(o, p, W, H, sz, wy);
    return o;
  }

  /* ---------- loop ---------- */
  function zmien() {
    brudna = true;
    seria++;
    n = 0;
    popros();
  }
  const mozna = () =>
    Z && !grzeje && aktywna && !stoi && !martwa && !document.hidden && W && !gl.isContextLost();
  function popros() {
    if (raf || !mozna()) return;
    if (brudna) {
      if (performance.now() - ostatnia > 80) ostatnia = 0; // nobody asked right after the last frame: a pause, not a long frame
      raf = requestAnimationFrame(klatka);
    } else if (probki && n < probki) pozniej(SPOKOJ);
  }
  /** At rest nothing asks for frames, not even to see whether it is time: the refinement is called by the clock. */
  function pozniej(ms) {
    clearTimeout(zegarek);
    zegarek = setTimeout(() => {
      zegarek = 0;
      void dopracuj();
    }, ms);
  }
  function klatka(teraz) {
    raf = 0;
    if (!mozna() || !brudna) return;
    if (!ostatnia && teraz - zmiana > 1500) ruszylo = Math.max(ruszylo, teraz - 700); // after a rest the first frames do not count
    if (ostatnia && teraz - ostatnia < 250) mierz(teraz - ostatnia, teraz);
    if (martwa) return;
    ostatnia = zmiana = teraz;
    brudna = false;
    n = 0;
    const t0 = performance.now();
    odczytajStoper();
    ruchoma();
    st.klatki++;
    st.cpuMs = performance.now() - t0;
    if (!st.pierwszaKlatkaMs) {
      // Announced when the card has really finished it: the page takes the still away only for a picture that stands
      st.pierwszaKlatkaMs = performance.now() - t00;
      ruszylo = teraz;
      void oddech().then(() => {
        if (martwa || !Z) return;
        st.gotowaMs = Math.round(performance.now() - t00);
        gotowaOk(true);
        emit('gotowa', pomiary());
      });
    }
    if (!martwa) emit('klatka', poza);
    if (czekajacy.length) {
      const l = czekajacy.splice(0);
      void oddech().then(() =>
        requestAnimationFrame(() => {
          cisza = performance.now() + 700; // the page now brings the canvas up: the first refinement, which may hold a frame, comes after that
          l.forEach((ok) => ok(!martwa));
        }),
      );
    }
    if (probki && !martwa && !brudna) pozniej(SPOKOJ);
  }
  /**
   * The picture at rest: the mean of many samples, each moved by a share of a point. It comes in over the last frame of motion, as fast as the card is done
   * with each pair, and ends; any change breaks it off.
   */
  async function dopracuj() {
    const moje = ++seria,
      trwa = () => moje === seria && mozna() && !brudna;
    if (!trwa()) return;
    if (!Z.reszta || performance.now() < cisza) return pozniej(120);
    pracuje = moje;
    // New targets are large: the card takes them in one after the other before anything is drawn into them
    const c = cele(W, H);
    for (const f of c.f) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, f);
      gl.clearBufferfv(gl.COLOR, 0, [0, 0, 0, 0]);
      await oddech();
      if (!trwa()) return;
    }
    st.spoczynekOd = performance.now();
    for (n = 0; n < probki;) {
      probka(c, n++);
      if (n < probki) probka(c, n++);
      const t = n / probki;
      pokaz(c, t * t * (3 - 2 * t));
      st.probki = n;
      await oddech();
      if (!trwa()) return;
    }
    pracuje = 0;
    st.spoczynekMs = performance.now() - st.spoczynekOd;
    emit('spoczynek', { probki: n, ms: st.spoczynekMs });
  }
  function probka(c, i) {
    rysuj(poza, i, c.f[0], c.w, c.h);
    gl.bindFramebuffer(gl.FRAMEBUFFER, c.f[1]);
    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.CULL_FACE);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE);
    uzyj(Z, 'dodaj', { uT: [10, c.t[0]] });
    ekran(Z);
    gl.disable(gl.BLEND);
  }
  /** Puts the picture on the canvas: the frame of motion, stretched when it is smaller, and over it, by waga, the mean of the samples. */
  function pokaz(c, waga) {
    const R = celRuchu();
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, W, H);
    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.CULL_FACE);
    uzyj(Z, 'pokaz', {
      uT: [10, c?.t[1] ?? R.t],
      uPoprz: [11, R.t],
      uWaga: waga,
      uCzesc: [R.w / W, R.h / H],
      uWyj: [2 ** poza.ekspozycja, 0, waga > 0 ? 1 / 255 : 0, 0],
    });
    ekran(Z);
  }
  /* ---------- how large the picture in motion may be ---------- */
  let czekaGora = 0; // frames for which it could have been larger
  const zaokr = (s) => clamp(Math.round(s / SKALA.krok) * SKALA.krok, SKALA.least, 1);
  /** ms: what the card needed for a frame drawn at the size s; on integrated cards with everything else it does. */
  function dopasuj(ms, s) {
    st.kartaMs = ms;
    if (!dostosuj) return;
    const chce =
      s * Math.sqrt(Math.max(SKALA.cel - SKALA.stale, 1) / Math.max(ms - SKALA.stale, 0.5));
    if (chce < skala - SKALA.krok * 0.4) {
      skala = zaokr(Math.max(chce, skala - 0.15));
      czekaGora = 0;
    } else if (chce > skala + SKALA.krok * 1.2 && skala < 1) {
      if (++czekaGora > 10) {
        skala = zaokr(skala + SKALA.krok);
        czekaGora = 0;
      }
    } else czekaGora = 0;
  }
  function odczytajStoper() {
    while (Z.stoper.length) {
      const [q, s] = Z.stoper[0];
      if (!gl.getQueryParameter(q, gl.QUERY_RESULT_AVAILABLE)) return;
      const ms = gl.getQueryParameter(q, gl.QUERY_RESULT) / 1e6;
      gl.deleteQuery(q);
      Z.stoper.shift();
      if (ms > 0.05 && ms < 400) dopasuj(ms, s);
    }
  }
  /* Intervals of frames that follow each other, not of the first second and not of the first frames after a pause. Where the card does not tell its time
     they decide the size too; three windows of 40 in a row that are hopeless even at the least size, and the page goes back to its stills. */
  let zle = 0,
    ruszylo = 0;
  function mierz(ms, teraz) {
    if (teraz - ruszylo < 1000) return;
    czasy.push(ms);
    if (!Z.e.czas && czasy.length % 8 === 0) {
      const m = czasy.slice(-8).sort((a, b) => a - b)[4];
      dopasuj(m > 18 ? m : m < 12 ? SKALA.cel * 0.7 : SKALA.cel, skala);
    }
    if (czasy.length < 40) return;
    const m = (st.medianaMs = czasy.sort((a, b) => a - b)[20]);
    czasy = [];
    zle = m > 50 && skala <= SKALA.least + 0.01 ? zle + 1 : 0;
    if (zle >= 3 && dostosuj) emit('wolno', { ms: m });
  }

  /* ---------- life ---------- */
  const stop = () => {
    cancelAnimationFrame(raf);
    clearTimeout(zegarek);
    raf = zegarek = 0;
    ostatnia = 0;
    czasy = [];
    ruszylo = performance.now();
  };
  const onHidden = () => (document.hidden ? stop() : popros());
  const onLost = (e) => {
    e.preventDefault();
    stop();
    clearTimeout(czeka);
    Z = null;
    st.utraty++;
    emit('utrata');
  };
  const onRestored = () => {
    if (martwa) return;
    W = H = 0;
    emit('powrot');
    buduj();
  };
  const obs = new ResizeObserver(() => rozmiar());
  const wid = new IntersectionObserver(
    ([e]) => {
      aktywna = e.isIntersecting;
      if (aktywna) popros();
      else stop();
    },
    { rootMargin: '50% 0px' }, // its first picture stands before it comes into view
  );
  document.addEventListener('visibilitychange', onHidden);
  canvas.addEventListener('webglcontextlost', onLost);
  canvas.addEventListener('webglcontextrestored', onRestored);
  obs.observe(canvas);
  wid.observe(canvas);
  function zniszcz() {
    czekajacy.splice(0).forEach((ok) => ok(false));
    if (martwa) return;
    martwa = true;
    gotowaOk(false);
    wnetrzeOk(false); // whoever still waits learns that nothing will come
    stop();
    clearTimeout(czeka);
    obs.disconnect();
    wid.disconnect();
    document.removeEventListener('visibilitychange', onHidden);
    canvas.removeEventListener('webglcontextlost', onLost);
    canvas.removeEventListener('webglcontextrestored', onRestored);
    if (Z && !gl.isContextLost()) {
      zwolnijCele();
      Object.values(Z.p).forEach((p) => gl.deleteProgram(p));
      Object.values(Z.vao).forEach(({ vao, vb, ib }) => {
        gl.deleteVertexArray(vao);
        gl.deleteBuffer(vb);
        gl.deleteBuffer(ib);
      });
      gl.deleteVertexArray(Z.pusty);
      for (const t of [
        Z.szum,
        Z.cien,
        Z.linia,
        Z.maska,
        Z.gosc?.uDom[1],
        ...Object.values(Z.skora ?? {}).flatMap((a) => Object.values(a)),
        Z.dom,
        Z.kont,
        Z.stopa,
        Z.krysztal,
        ...(Z.wnetrzeT ?? []),
      ])
        gl.deleteTexture(t ?? null);
      for (const f of Z.cienF ?? []) gl.deleteFramebuffer(f);
      gl.deleteSampler(Z.porownaj);
    }
    Z = null;
    gl.getExtension('WEBGL_lose_context')?.loseContext();
  }
  /**
   * Resolves when the pose given last stands on the screen. The page takes the still away only then, so a visitor who scrolls while the scene is being
   * made never sees a picture of where he was before. false when the scene is gone for good.
   */
  function naEkranie() {
    return new Promise((ok) => {
      if (martwa) return ok(false);
      czekajacy.push(ok);
      if (Z) zmien(); // otherwise it is being made, or made again after a lost context: its first frame answers
    });
  }
  const pomiary = () => ({
    ...st,
    skala,
    dpr: W / (canvas.clientWidth || 1),
    plotno: [W, H],
    wToku: !!raf || !!zegarek || (brudna && mozna()) || (pracuje > 0 && pracuje === seria),
    wierzcholki: kamien?.czesci.reduce((a, c) => a + c.n, 0),
    kart: kamien?.czesci.map((c) => c.karty),
    tekseliNaMetr: kamien?.czesci.map((c) => Math.round(c.gestosc)),
  });
  const ucinane = new Set();
  buduj();

  return {
    ok: true,
    gotowa,
    wnetrze: gotoweWnetrze,
    naEkranie,
    na,
    zniszcz,
    rozmiar,
    kotwice,
    naCieniu,
    pomiary,
    ustaw(zmiany) {
      let inna = false;
      for (const k in zmiany) {
        const z = POZA[k];
        let v = zmiany[k];
        if (!z) throw new RangeError(`nieznana liczba pozy: ${k}`);
        if (!Number.isFinite(v)) throw new TypeError(`${k}: ${v}`);
        if (v < z[0] || v > z[1]) {
          if (!ucinane.has(k)) {
            ucinane.add(k);
            emit(
              'blad',
              Object.assign(new Error(`${k} = ${v} poza zakresem ${z[0]}..${z[1]}`), {
                kod: 'zakres',
              }),
            );
          }
          v = clamp(v, z[0], z[1]);
        }
        if (poza[k] !== v) {
          poza[k] = v;
          inna = true;
        }
      }
      if (inna) zmien();
    },
    poza: () => ({ ...poza }),
    /** Another place of the page has the picture on loan: its frame, its late lamp and its light (wieczor.js); null: the chapter again. The canvas stands there already. */
    gosc(g) {
      gosc = g;
      if (Z?.gosc) gl.deleteTexture(Z.gosc.uDom[1]);
      if (Z) Z.gosc = null;
      goscNaKarte();
      rozmiar();
      zmien();
    },
    reguly(lista) {
      miejsca = lista;
      zmien();
    },
    zatrzymaj() {
      stoi = true;
      stop();
    },
    wznow() {
      stoi = false;
      popros();
    },
  };
}

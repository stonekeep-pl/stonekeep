// The score of the one shot (MONOLITH-V2.md section 4) as a pure function: progress, branch, layout -> pose.
// No DOM, no clock, no state: the same arguments give the same pose forwards and backwards, so a jump by an
// anchor, a reload in the middle or a resize needs no replay; the next frame is simply the pose of that progress.
//
//   poza(postep, galaz, uklad, opcje?) -> {
//     poza      the pose for the scene: only keys of scena/poza.js (the scene keeps the others as they were)
//     ziarnoT   0..1 the run of the grain (gravity); the controller turns it into ziarnoX/Y/Z with torZiarna(t)
//     akt       id of the act, aktPostep 0..1 inside it, stacja the act whose still picture belongs here
//     teksty    id -> 0..1 visibility of the texts (HTML decides what a text looks like)
//     rozwin    0..1 the shadow is straightened into the rules of the report (= poza.prostowanie)
//     plateau   true while the camera of the anamorphosis stands exactly on the point
//     zaslona   { dol, bok } 0..1: how much of the dark ground under the words is needed (phone: from below, desktop: from the left).
//               It follows the words and nothing else: where no text stands the picture owns the whole screen
//     etykiety  0..1 the names on the niches
//   }
//   postep  0..1;   galaz  'dostep' | 'usuniecie' or a number 0..1 (0 access, 1 deletion; the controller tweens it)
//   uklad   'szeroki' | 'wysoki'
//   opcje   { druk, wejscie, odbicie, hero, punkt }
//             druk     a series of imprints (reduced motion): the pose of the resting point of the act
//             wejscie  0..1 the one slow pass of the glint at loading (1 = at rest)
//             odbicie  [oknoAzymut, lampaWysokosc] of a fine pointer, or null
//             hero     pose of the first picture for this window (scena/poza.js pozaHero(w, h)); the score starts and ends there
//             droga    the scene's droga(t, hero, uklad): the camera path in and out (pure)
//             pas      { act: half-frames } by how much the words of an act push the picture up (phone and upright tablet; measured by the controller)
//             punkt    camera pose of the anamorphosis (scena KADRY[uklad].punkt); until it is given a stand-in is used
export const AKTY = [
  ['przed', 0, 0.1],
  ['swiatlo', 0.1, 0.235],
  ['skala', 0.235, 0.418],
  ['anamorfoza', 0.418, 0.58],
  ['druga-strona', 0.58, 0.689],
  ['wybor', 0.689, 0.805],
  ['cien', 0.805, 1],
];
export const aktPrzy = (p) => (AKTY.find(([, a, b]) => p >= a && p < b) ?? AKTY.at(-1))[0];

/** Length of the chapter in viewport heights (the stage is one of them). Reasons in the report. */
export const DLUGOSC = { szeroki: 6.3, wysoki: 4.6, druk: 3.2 };

/**
 * The break in time. At an ordinary viewing speed (predkosc progress per second: 520 px/s on 5.3 x 900 px of scroll,
 * the whole chapter in 9.2 s) 350 / 90 / 650 ms are 0.038 / 0.0098 / 0.071 of progress, together 0.119.
 */
export const RYTM = { narastanie: 350, zerwanie: 90, wygaszanie: 650, predkosc: 0.109 };
export const ZERWANIE = (() => {
  const od = 0.1;
  const a = od + (RYTM.narastanie / 1000) * RYTM.predkosc;
  const b = a + (RYTM.zerwanie / 1000) * RYTM.predkosc;
  return { od, napiecie: a, szarpniecie: b, koniec: b + (RYTM.wygaszanie / 1000) * RYTM.predkosc };
})();
const { napiecie: NAP, szarpniecie: SZARP } = ZERWANIE; // 0.1382, 0.1480

/** Where the picture rests in each act: the stations of the reduced-motion series and the still pictures. */
export const STACJE = {
  przed: 0.055, // the fuse is half way down, two chambers stand open in the shadow
  swiatlo: 0.205,
  skala: 0.385, // the word has come together: broken it would read as a mistyped one
  anamorfoza: 0.5,
  'druga-strona': 0.66,
  wybor: 0.745,
  cien: 1,
};
/**
 * The flights: [from, divide, to] in progress. There the picture never rests: a page that has come to a stop inside one is taken on by the eye to the nearer end,
 * where the picture is whole and has its words (sterowanie.js). The same place of the page always gives the same end, whichever way one has come.
 * Into the stone to the joined word; up to the letters with the light in them, where the eye may stay; round the letter to the four places; out through the far
 * light to the shadow on the wall.
 */
export const LOTY = [
  [0.28, 0.3, 0.35],
  [0.545, 0.552, 0.566],
  [0.566, 0.58, 0.61],
  [0.79, 0.805, 0.835],
];
export const calosc = (p) => {
  const l = LOTY.find(([a, , b]) => p > a && p < b);
  return l ? (p < l[1] ? l[0] : l[2]) : p;
};
/** Progress ranges in which the whole camera stands still against progress: the plateau of the letter, the pause in the gorge. */
export const PLATEAU = { anamorfoza: [0.418, 0.535] }; // in the time of the score (czas)
/** The hand-over: the shadow straightens in this range; before it the closed stone rests. */
export const ROZWIN = [0.942, 0.993];
/**
 * The way out (scena/poza.js wyjscie(t)): progress -> t. It leaves the niches, climbs over the middle wall and runs into the far light. Where the light fills
 * the frame (SWIATLO) the eye stands 1 m before the wall of the gallery, so the world changes there and nobody sees it; then the split of the shadow, then the room.
 */
export const SWIATLO = 0.862;
const TP_WYJSCIE = [
  [0.786, 0],
  [0.797, 0.032],
  [0.811, 0.11],
  [0.827, 0.208],
  [0.845, 0.345],
  [0.857, 0.505],
  [SWIATLO, 0.558],
  [0.875, 0.62],
  [0.891, 0.705],
  [0.905, 0.82],
  [0.919, 0.94],
  [0.93, 1],
];
/** The gap closes before the eyes of the visitor: from, shut. */
export const ZAMKNIECIE = [0.91, 0.935];
/** The names on the niches: from, whole, begin to leave, gone; their second line (who does it) from stany. */
export const ETYKIETY = { od: 0.597, cale: 0.61, schodza: 0.79, koniec: 0.799, stany: 0.69 }; // in progress, like the words

/* ---------- curves: one per kind of thing ---------- */
const kl = (t) => (t < 0 ? 0 : t > 1 ? 1 : t);
export const KRZYWE = {
  lin: (t) => t,
  // light answers at once: fast first, soft arrival
  out: (t) => 1 - (1 - t) ** 3,
  // the camera: starts and ends at rest
  gl: (t) => t * t * t * (t * (6 * t - 15) + 10),
  // heavy mass: starts late, arrives without a spring
  masa: (t) => {
    const g = t * t * (3 - 2 * t);
    return g ** 1.8;
  },
  // the grain: gravity
  grav: (t) => t * t,
  // heavy stop: takes the jerk and dies away
  stop: (t) => 1 - (1 - t) ** 4,
};

/* ---------- the camera ---------- */
// vector: [okoX, okoY, okoZ, celX, celY, celZ, fov, osX, osY]
const KAM = ['okoX', 'okoY', 'okoZ', 'celX', 'celY', 'celZ', 'fov', 'osX', 'osY'];
const vec = (o) => KAM.map((k) => o[k]);
// First pictures as pozaHero() of scena/poza.js gives them for 1440x900 and 390x844 (replaced by opcje.hero)
const HERO_DOMYSLNY = {
  szeroki: [-0.8, 1.9, 6.9, -0.8, 1.9, 0, 33.4, 0.4083, 0.1289],
  wysoki: [-0.35, 1.9, 6.4, -0.35, 1.9, 0, 41.78, 0.0205, 0.4408],
};
// Stand-in for KADRY[uklad].punkt (the old render path of the study, scaled to the 3.04 m stone). The letter must be seen from the
// real point, so the page passes the scene's own as opcje.punkt as soon as the scene names it.
const S = 3.04;
const PUNKT_DOMYSLNY = {
  szeroki: [0.0523 * S, 0.5 * S, -0.0772 * S, 0.4995 * S, 0.5 * S, -0.97163 * S, 46, 0, 0],
  wysoki: [0.0523 * S, 0.5 * S, -0.0772 * S, 0.4995 * S, 0.5 * S, -0.97163 * S, 62, 0, -0.22],
};
// Beyond the letter, relative to the point (placeholders until the scene names the viewpoints behind it)
const dl = (a) => a.map((x, i) => (i < 6 ? x * S : x));
const ZA = {
  obok: dl([0.038, -0.025, 0.0222, 0.0005, -0.008, 0, 0]),
  druga0: dl([0.1077, -0.01, -0.0628, 0.0805, -0.03, -0.0784, 0]),
  druga1: dl([0.2277, -0.03, -0.1828, 0.1605, -0.04, -0.1684, -2]),
  druga2: dl([0.3077, -0.03, -0.2628, 0.1205, -0.04, -0.2284, -2]),
  wyborD0: dl([0.2877, -0.03, -0.2428, 0.1005, -0.04, -0.2284, -2]),
  wyborD1: dl([0.1477, 0.02, -0.0928, 0.0105, 0.0, -0.0584, -2]),
  wyborU0: dl([0.3277, -0.03, -0.2828, 0.1405, -0.04, -0.2484, -2]),
  wyborU1: dl([0.4277, -0.06, -0.3828, 0.2205, -0.07, -0.3584, -2]),
};
const plus = (P, o) => P.map((x, i) => x + (o[i] ?? 0));
const mix = (a, b, t) => a.map((x, i) => x + (b[i] - x) * t);
const norm3 = (v) => {
  const l = Math.hypot(...v) || 1;
  return v.map((x) => x / l);
};

/** The way in: from the first picture, along the open crack, to the point, arriving along the line of sight. */
function trasa(H, P) {
  const dir = norm3([P[3] - P[0], P[4] - P[1], P[5] - P[2]]);
  const dist = Math.hypot(H[0] - P[0], H[1] - P[1], H[2] - P[2]);
  const L = Math.max(0.6, 0.16 * dist);
  const bok = norm3([dir[2], 0, -dir[0]]);
  const A = [P[0] - dir[0] * L, P[1] - dir[1] * L, P[2] - dir[2] * L];
  // [seg, f along the segment, lateral share of L (the parallax that dies away), u share of lens, aim and shifted lens]
  const at = ([seg, f, lat, u]) => {
    const from = seg ? A : H.slice(0, 3);
    const to = seg ? P.slice(0, 3) : A;
    const oko = [0, 1, 2].map((i) => from[i] + (to[i] - from[i]) * f + bok[i] * L * lat);
    const m = mix(H, P, u);
    const cel = [0, 1, 2].map((i) =>
      u >= 1 ? P[3 + i] : H[3 + i] + (P[3 + i] - H[3 + i]) * u + bok[i] * L * lat,
    );
    return [...oko, ...cel, m[6], m[7], m[8]];
  };
  return { at, A };
}
const WEJ = {
  a: [0, 0.05, 0, 0.04],
  b: [0, 0.2, 0.05, 0.14],
  c: [0, 0.45, 0.2, 0.34],
  d: [0, 0.7, 0.35, 0.55],
  e: [0, 0.9, 0.4, 0.72],
  stoi: [0, 1, 0.3, 0.8],
  f: [1, 0.45, 0.12, 0.9],
  g: [1, 0.8, 0.06, 0.96],
  h: [1, 0.94, 0.02, 0.99],
};

// The way in and out along the scene's own path droga(t): progress -> t. The lips (t 0.8) are passed at 0.35 and 0.919: the near edge of the
// break goes by close to the lens. The crack is open by 110 mm from t 0.7 (progress 0.31), the pause in the gorge stands at t 0.9.
const TP_WEJSCIE = [
  [0.21, 0],
  [0.246, 0.5],
  [0.264, 0.7],
  [0.291, 0.8],
  [0.33, 0.9],
  [0.385, 0.968],
  [PLATEAU.anamorfoza[0], 1],
];
/**
 * Beside the axis. The word is cut over three faces at three depths and is whole only from the point: in the gorge the eye stands aside and higher, so its pieces
 * are fragments of relief that do not meet; on the way to the plateau they close. Metres of the stone: across the gap, up.
 */
const OBOK = { szeroki: [0.066, 0.04], wysoki: [0.03, 0.045] };
const obokRzedy = [
  [0.284, 0],
  [0.316, 1],
  [0.345, 1],
  [0.412, 0],
];
const ZSK = 0.25; // beyond the letter the camera only drifts, until the scene draws the other side of the stone
function drogaRzedy(drogaIn, hero, uklad, punkt) {
  const H = hero ? hero : Object.fromEntries(KAM.map((k, i) => [k, HERO_DOMYSLNY[uklad][i]]));
  const Pv = punkt ? vec(punkt) : PUNKT_DOMYSLNY[uklad];
  const dist = (o) => Math.hypot(o.celX - o.okoX, o.celY - o.okoY, o.celZ - o.okoZ);
  const dH = dist(H);
  const dP = Math.hypot(Pv[3] - Pv[0], Pv[4] - Pv[1], Pv[5] - Pv[2]);
  // only the direction of the view matters; the aim point is kept at a distance that goes smoothly from the first picture's to the point's
  const droga = (t, hh, u) => {
    const o = drogaIn(t, hh, u);
    const d = dist(o) || 1;
    const D = dH + (dP - dH) * t;
    return {
      ...o,
      celX: o.okoX + ((o.celX - o.okoX) / d) * D,
      celY: o.okoY + ((o.celY - o.okoY) / d) * D,
      celZ: o.okoZ + ((o.celZ - o.okoZ) / d) * D,
    };
  };
  const out = [];
  const pr = prepare(TP_WEJSCIE, 'pchip', 'gl');
  const ob = prepare(obokRzedy, 'seg', 'gl');
  const bok = norm3([-(Pv[5] - Pv[2]), 0, Pv[3] - Pv[0]]);
  const [a, b] = [TP_WEJSCIE[0][0], TP_WEJSCIE.at(-1)[0]];
  for (let p = a; p < b - 0.0015; p += 0.003) {
    const v = vec(droga(clamp01(evalOne(pr, pr.v[0], p)), H, uklad));
    const e = evalOne(ob, ob.v[0], p);
    const [x, y] = OBOK[uklad].map((q) => q * e);
    // the aim goes along by two thirds: the eye turns a little towards the word and keeps it in the frame
    v[0] += bok[0] * x;
    v[2] += bok[2] * x;
    v[1] += y;
    v[3] += bok[0] * x;
    v[5] += bok[2] * x;
    v[4] += y;
    out.push([+p.toFixed(4), v]);
  }
  return out;
}
const clamp01 = (t) => Math.min(1, Math.max(0, t));

// Act 5 on the scene's own path round the letter, act 6 at KADRY.dostep / .usuniecie, act 7 along wyjscie(t)
const DR = { od: 0.535, do: 0.655 };
function dalejRzedy(d, P) {
  // druga(t) keeps the lens level (osY 0) while the point has the lens of the first picture: the difference is let go over the first 40 % of the path
  const gl = KRZYWE.gl;
  const at = (t) => {
    const v = vec(d.druga(t));
    v[8] += P[8] * (1 - gl(clamp01(t / 0.4)));
    return v;
  };
  // the way round the letter turns the eye by 70 degrees, mostly at its end: progress follows the turn, not the parameter t
  const N = 120,
    cum = [0];
  let pr = null;
  let po = null;
  for (let i = 0; i <= N; i++) {
    const o = d.druga(i / N),
      v = [o.celX - o.okoX, o.celY - o.okoY, o.celZ - o.okoZ],
      l = Math.hypot(...v),
      u = v.map((x) => x / l);
    if (pr)
      cum.push(
        cum.at(-1) +
          Math.acos(Math.min(1, u[0] * pr[0] + u[1] * pr[1] + u[2] * pr[2])) +
          0.5 * Math.hypot(o.okoX - po[0], o.okoY - po[1], o.okoZ - po[2]) +
          1e-4,
      );
    pr = u;
    po = [o.okoX, o.okoY, o.okoZ];
  }
  const tAt = (s) => {
    const y = s * cum.at(-1);
    let i = 1;
    while (i < N && cum[i] < y) i++;
    return (i - 1 + (y - cum[i - 1]) / (cum[i] - cum[i - 1])) / N;
  };
  const sm = (x) => 0.45 * x + 0.55 * gl(x);
  const rows = [[PLATEAU.anamorfoza[1], P]];
  for (let p = DR.od + 0.005; p < DR.do - 1e-9; p += 0.005)
    rows.push([+p.toFixed(4), at(tAt(sm((p - DR.od) / (DR.do - DR.od))))]);
  rows.push([DR.do, at(1)]);
  const par = [vec(d.dostep), vec(d.usuniecie)];
  rows.push([0.708, par], [TP_WYJSCIE[0][0], par]);
  return rows;
}
// The way out for both branches: they start from their own picture and are one path from the far light on
function wyjscieRzedy(d, H) {
  const pr = prepare(TP_WYJSCIE, 'pchip', 'gl');
  const [a, b] = [TP_WYJSCIE[0][0], TP_WYJSCIE.at(-1)[0]];
  const rows = [];
  for (let p = a + 0.002; p < b - 0.001; p += 0.002) {
    const t = clamp01(evalOne(pr, pr.v[0], p));
    rows.push([+p.toFixed(4), ['dostep', 'usuniecie'].map((g) => vec(d.wyjscie(t, H, g)))]);
  }
  return rows;
}

function kamera(uklad, heroIn, punktIn, droga, dalej) {
  const H = heroIn ? vec(heroIn) : HERO_DOMYSLNY[uklad];
  const P = punktIn ? vec(punktIn) : PUNKT_DOMYSLNY[uklad];
  const { at } = trasa(H, P);
  // the picture is pushed to the calm side by the shifted lens (+osX), so that the letters do not stand behind the texts on the left
  const wyb = (dd, os = 0.6) => {
    const v = plus(
      P,
      dd.map((x) => x * ZSK),
    );
    v[7] += os;
    return v;
  };
  const bez = [
    [PLATEAU.anamorfoza[1], P],
    [0.56, wyb(ZA.obok, 0.25)],
    [0.59, wyb(ZA.druga0)],
    [0.62, wyb(ZA.druga1)],
    [0.655, wyb(ZA.druga2)],
    [0.7, wyb(ZA.druga2)],
    [0.73, [wyb(ZA.wyborD0), wyb(ZA.wyborU0)]],
    [0.79, [wyb(ZA.wyborD1), wyb(ZA.wyborU1)]],
  ];
  if (droga)
    return [
      [0, H],
      ...drogaRzedy(droga, heroIn, uklad, punktIn),
      [PLATEAU.anamorfoza[0], P],
      ...(dalej ? dalejRzedy(dalej, P) : bez),
      ...(dalej?.wyjscie ? wyjscieRzedy(dalej, heroIn) : []),
      [TP_WYJSCIE.at(-1)[0], H],
      [1, H],
    ];
  // without the scene (tests, notes): the same stations on a stand-in path
  return [
    [0, H],
    [0.21, H], // through the break and the fall of the grain the camera stays on the stone
    [0.228, at(WEJ.a)],
    [0.246, at(WEJ.b)],
    [0.264, at(WEJ.c)],
    [0.28, at(WEJ.d)],
    [0.3, at(WEJ.e)],
    [0.33, at(WEJ.stoi)],
    [0.37, at(WEJ.f)],
    [0.39, at(WEJ.g)],
    [0.405, at(WEJ.h)],
    [PLATEAU.anamorfoza[0], P],
    ...bez,
    [TP_WYJSCIE.at(-1)[0], H],
    [1, H],
  ];
}

/* ---------- the other channels ---------- */
// Each channel: [kind, default curve, rows]; row = [progress, value or [access, deletion], curve of the segment that starts here]
const C = {};
const put = (name, kind, rows, curve) => (C[name] = { kind, curve, rows });
const cub = (name, rows) => put(name, 'pchip', rows, 'gl');
const seg = (name, rows, curve = 'out') => put(name, 'seg', rows, curve);
const OTWARTA = 110; // mm: the open crack the camera passes through (the scene lets the heavy left part give way by a seventh of it)

// the world: the stone in its room (0) to the quarry (1). In behind the lips, out in the far light that fills the frame
cub('swiat', [
  [0, 0],
  [0.287, 0],
  [0.293, 1],
  [SWIATLO - 0.0005, 1],
  [SWIATLO + 0.0005, 0],
  [1, 0],
]);

/* 1. the shadow knows first: the notch burns on like a fuse, down the wall, over the floor, to the foot of the stone. What it passes opens: the four chambers
   of the inside stand in the shadow before anybody has seen the inside. On the way back they are there again, and now they have names */
// the places open one after another, a good half notch of the wheel each; then the fuse runs on over the floor
seg('cienLont', [
  [0, 0],
  [0.002, 0, 'lin'],
  [0.062, 0.46, 'lin'],
  [ZERWANIE.od, 1],
  [1, 1],
]);
// they stand in full light as long as the fuse is on the wall, then only the floor by each door keeps a little of it. On the way back they are there again
/** What stays of the section when its light has gone: the split as a hair, the thresholds, the floor by each door. */
export const SLAD = 0.28;
seg(
  'cienPokoje',
  [
    [0, 1],
    [0.074, 1],
    [0.1, SLAD],
    [0.86, SLAD],
    [0.886, 1],
    [0.912, 1],
    [0.938, SLAD],
    [1, SLAD],
  ],
  'gl',
);
cub('cienOko', [
  [0, -0.55],
  [0.07, -0.12],
  [0.1, -0.04],
  [0.25, 0],
  [1, 0],
]);
/* 2. the line climbs the stone from its foot, then the jerk, the heavy stop, the late opening. It closes behind the visitor while he is in the far light;
   the last 20 mm close before his eyes */
seg('rysa', [
  [0, 0],
  [ZERWANIE.od, 0, 'lin'],
  [NAP, 1],
  [1, 1],
]);
seg('szczelina', [
  [0, 0],
  [NAP, 0, 'stop'],
  [SZARP, 6, 'stop'],
  [ZERWANIE.koniec, 9, 'masa'],
  [0.262, OTWARTA],
  [0.8, OTWARTA, 'masa'],
  [0.855, 20],
  [ZAMKNIECIE[0], 20, 'gl'],
  [ZAMKNIECIE[1], 0],
  [1, 0],
]);
seg('uskok', [
  [0, 0],
  [NAP, 0, 'stop'],
  [SZARP, 4, 'stop'],
  [ZAMKNIECIE[0], 4, 'gl'],
  [ZAMKNIECIE[1], 0],
  [1, 0],
]);
seg('odchyl', [
  [0, 0],
  [NAP, 0, 'stop'],
  [SZARP, 0.8, 'stop'],
  [ZAMKNIECIE[0], 0.8, 'gl'],
  [ZAMKNIECIE[1], 0],
  [1, 0],
]);
// the shadow parts by a hair when the fuse has arrived, then late and far; it stays split
seg('cienRozwarcie', [
  [0, 0],
  [ZERWANIE.od, 0, 'out'],
  [0.115, 0.06, 'lin'],
  [NAP, 0.12, 'lin'],
  [SZARP, 0.2, 'gl'],
  [0.25, 1, 'masa'],
  [1, 1],
]);
seg('cienUskok', [
  [0, 0],
  [0.115, 0, 'gl'],
  [NAP, 18, 'gl'],
  [SZARP, 30, 'stop'],
  [1, 30],
]);
seg('okruchy', [
  [0, 0],
  [SZARP, 0, 'lin'],
  [0.215, 1],
  [1, 1],
]);
// the grain: a size while it is in sight, and its run 0..1 (rolls, reaches the edge, falls). The eye goes after it
seg('ziarno', [
  [0, 0],
  [SZARP, 0, 'gl'],
  [0.178, 4.2, 'lin'],
  [0.232, 4.2, 'gl'],
  [0.262, 0],
  [1, 0],
]);
put(
  'ziarnoT',
  'seg',
  [
    [0, 0],
    [0.155, 0, 'lin'],
    [0.212, 0.45, 'grav'],
    [0.262, 1],
    [1, 1],
  ],
  'lin',
);
// light answers at once
seg('lampaAzymut', [
  [0, 72],
  [ZERWANIE.od, 72, 'out'],
  [0.22, 56, 'gl'],
  [0.8, 56, 'gl'],
  [0.86, 72],
  [1, 72],
]);
seg('oknoAzymut', [
  [0, -80],
  [ZERWANIE.od, -80, 'out'],
  [0.22, -60, 'gl'],
  [0.8, -60, 'gl'],
  [0.86, -80],
  [1, -80],
]);
seg('swiatloSzpary', [
  [0, 0],
  [0.244, 0, 'gl'], // the narrow gap stays black: the light comes when the break is wide enough to show its crests
  [0.27, 2.8, 'gl'],
  [0.8, 2.8, 'gl'],
  [0.86, 0],
  [1, 0],
]);
/* 3. inside: the light of every act is in the pictures that were traced there (`miejsce`, wnetrze.js); here only what comes on top of them */
// the reading light comes over the word from left to right while the eye goes towards it and the parts come together
seg(
  'czytelne',
  [
    [0, 0],
    [0.306, 0],
    [0.4, 1],
    [1, 1],
  ],
  'gl',
);
/* 4. the thin lime impulse along the rims; then the light sinks in and shines out of the strokes */
seg(
  'impuls',
  [
    [0, 0],
    [0.44, 0],
    [0.465, 1.7],
    [0.483, 1.7],
    [0.508, 0],
    [1, 0],
  ],
  'gl',
);
seg('zylaGdzie', [
  [0, 0],
  [0.447, 0, 'gl'],
  [0.5, 1],
  [1, 1],
]);
// while the eye stands: the picture of the station with the light in its strokes takes the place of the one in reading light; what comes after it is lit like it
seg(
  'wsiak',
  [
    [0, 0],
    [0.488, 0],
    [0.53, 1],
    [1, 1],
  ],
  'gl',
);
// the light that sank in comes out on the other side: it finds the four places one after another (a simulation, not a promise of a link to every provider).
// One run; which crack it reaches when stands with the cracks (wnetrze-dane.js, `zyly`)
seg('kanal', [
  [0, 0],
  [0.575, 0, 'lin'],
  [0.68, 1],
  [1, 1],
]);
// the branch: the light of the chosen action
seg('dostep', [
  [0, 0],
  [0.705, 0, 'gl'],
  [0.745, [1, 0]],
  [0.805, [1, 0], 'gl'],
  [0.835, 0],
  [1, 0],
]);
seg('usuniecie', [
  [0, 0],
  [0.705, 0, 'gl'],
  [0.745, [0, 1]],
  [0.812, [0, 1], 'gl'], // the place stays closed until it is out of sight
  [0.837, 0],
  [1, 0],
]);
// 7. the room becomes the sheet
seg(
  'papier',
  [
    [0, 0],
    [ROZWIN[0], 0],
    [0.994, 1],
    [1, 1],
  ],
  'gl',
);
const PROSTOWANIE_SCENY = true; // true once the scene draws the straightening itself
seg(
  'prostowanie',
  [
    [0, 0],
    [ROZWIN[0], 0, 'gl'],
    [ROZWIN[1], 1],
  ],
  'gl',
);

/* ---------- evaluation ---------- */
function tangents(rows) {
  const n = rows.length;
  const h = [];
  const dd = [];
  for (let i = 0; i < n - 1; i++) {
    h[i] = rows[i + 1][0] - rows[i][0];
    dd[i] = (rows[i + 1][1] - rows[i][1]) / h[i];
  }
  const m = new Array(n).fill(0); // zero slope at both ends: rest at the start and the end of the chapter
  for (let i = 1; i < n - 1; i++) {
    if (dd[i - 1] * dd[i] <= 0) continue;
    const w1 = 2 * h[i] + h[i - 1];
    const w2 = h[i] + 2 * h[i - 1];
    m[i] = (w1 + w2) / (w1 / dd[i - 1] + w2 / dd[i]);
  }
  return m;
}
// rows with the pair [access, deletion] are split into two plain row lists
const pick = (rows, i) => rows.map((r) => [r[0], Array.isArray(r[1]) ? r[1][i] : r[1], r[2]]);

function prepare(rows, kind, curve) {
  const same = rows.every((r) => !Array.isArray(r[1]));
  const make = (l) => ({ rows: l, m: kind === 'pchip' ? tangents(l) : null });
  return { kind, curve, v: same ? [make(rows)] : [make(pick(rows, 0)), make(pick(rows, 1))] };
}

function segIndex(rows, p) {
  let lo = 0;
  let hi = rows.length - 2;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (rows[mid][0] <= p) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

function evalOne(ch, one, p) {
  const { rows, m } = one;
  if (p <= rows[0][0]) return rows[0][1];
  if (p >= rows.at(-1)[0]) return rows.at(-1)[1];
  const i = segIndex(rows, p);
  const [p0, v0, c] = rows[i];
  const [p1, v1] = rows[i + 1];
  const h = p1 - p0;
  const t = (p - p0) / h;
  if (ch.kind === 'pchip') {
    const t2 = t * t;
    const t3 = t2 * t;
    return (
      (2 * t3 - 3 * t2 + 1) * v0 +
      (t3 - 2 * t2 + t) * h * m[i] +
      (-2 * t3 + 3 * t2) * v1 +
      (t3 - t2) * h * m[i + 1]
    );
  }
  const f = KRZYWE[typeof c === 'string' ? c : ch.curve];
  return v0 + (v1 - v0) * f(kl(t));
}

function ev(ch, p, b) {
  const a = evalOne(ch, ch.v[0], p);
  if (ch.v.length === 1 || b <= 0) return a;
  const u = evalOne(ch, ch.v[1], p);
  return b >= 1 ? u : a + (u - a) * b;
}

const PLAIN = {};
for (const [name, c] of Object.entries(C)) PLAIN[name] = prepare(c.rows, c.kind, c.curve);
const cache = new Map();
function tabela(uklad, hero, punkt, droga, dalej) {
  const key = `${dalej ? (dalej.wyjscie ? 'w' : 'r') : ''}${uklad}|${hero ? vec(hero).join() : ''}|${punkt ? vec(punkt).join() : ''}|${droga ? 'd' : ''}`;
  let T = cache.get(key);
  if (!T) {
    T = { ...PLAIN };
    const rows = kamera(uklad, hero, punkt, droga, dalej);
    KAM.forEach((k, j) => {
      T[k] = prepare(
        rows.map(([p, v]) => [p, Array.isArray(v[0]) ? [v[0][j], v[1][j]] : v[j]]),
        'pchip',
        'gl',
      );
    });
    if (cache.size > 12) cache.clear();
    cache.set(key, T);
  }
  return T;
}
const INNE = new Set(['ziarnoT']); // not keys of the pose

/**
 * The time of the score for a progress of the scroll. Everything above (camera, light, shadow, the pictures of the inside) is written in this time; the words, the
 * acts and the names are written in progress. So a flight is short to scroll and a picture that is read has room, without touching a single pose.
 */
const CZAS = [
  [0.2, 0.2],
  [0.24, 0.24],
  [0.28, 0.28],
  [0.35, 0.418], // the word has come together
  [0.418, 0.44],
  [0.482, 0.488],
  [0.545, 0.535],
  [0.56, 0.566],
  [0.566, 0.57], // the letters with the light in them: the strongest picture, a place of rest
  [0.572, 0.574],
  [0.604, 0.655], // round the letter
  [0.63, 0.68],
  [0.69, 0.705],
  [0.73, 0.745],
  [0.79, 0.786],
  [0.835, 0.885], // out through the far light
  [0.89, 0.93],
  [0.915, 0.942],
  [0.985, 0.993],
  [1, 1],
  [1.04, 1.04],
];
const bieg = prepare(CZAS, 'pchip', 'gl');
export const czas = (p) => (p <= CZAS[2][0] ? p : kl(evalOne(bieg, bieg.v[0], p)));
/** The other way round: the progress at which the score has come to this time. */
export function postepDla(m) {
  if (m <= CZAS[2][0]) return m;
  let a = CZAS[2][0];
  let b = 1;
  for (let i = 0; i < 40; i++) {
    const s = (a + b) / 2;
    if (czas(s) < m) a = s;
    else b = s;
  }
  return +b.toFixed(6);
}

export const klucze = {
  /** progress of every key row (the places where the score has a fixed pose) */
  postepy: [
    ...new Set([
      ...kamera('szeroki').map((w) => w[0]),
      ...Object.values(C).flatMap((c) => c.rows.map((r) => r[0])),
    ]),
  ].sort((a, b) => a - b),
  kanaly: Object.keys(C),
  kamera: KAM,
};

/* ---------- texts ---------- */
// id: [fade in from, fully in at, begins to leave, gone]; the last act stays. In progress: the words go by the scroll, and they come only to a picture that is whole
const OKNA = {
  przed: [-1, 0, 0.084, 0.098], // it stands while the fuse burns through the shadow behind it, and leaves when the line has reached the stone
  swiatlo: [0.1505, 0.161, 0.215, 0.228], // the words come out of the jerk, on the heavy stop
  skala: [0.337, 0.35, 0.404, 0.417], // when the word has come together
  anamorfoza: [0.404, 0.418, 0.546, 0.556],
  'anamorfoza-napis': [0.448, 0.458, 0.546, 0.556], // first the impulse, then the verdict
  'anamorfoza-opis': [0.458, 0.472, 0.546, 0.556],
  'druga-strona': [0.597, 0.609, 0.68, 0.6885], // the eye has arrived: the four places stand whole
  wybor: [0.6875, 0.696, 0.791, 0.801], // the branch buttons are in this act
  cien: [0.886, 0.898, 2, 3], // the camera is back on its place: the line stands where the first one stood
};
/** The ground under the words and the push of the picture: [act, begins, whole, begins to go, gone]. Earlier and later than the words, never without them. */
const PASY = {
  skala: [0.322, 0.344, 0.405, 0.423],
  anamorfoza: [0.405, 0.423, 0.547, 0.564], // one hands over to the other: the word does not bob up and down on a phone
  'druga-strona': [0.582, 0.604, 0.681, 0.696],
  wybor: [0.681, 0.696, 0.792, 0.808],
  cien: [0.882, 0.902, 2, 3],
};
const okno = (w, p) => kl(Math.min((p - w[0]) / (w[1] - w[0]), (w[3] - p) / (w[3] - w[2])));

/** The pose and the texts for a progress. Pure. */
klucze.postepy = [
  ...new Set([...klucze.postepy.map(postepDla), ...Object.values(PASY).flat()]),
].sort((a, b) => a - b);
const pasmo = ([a, b, c, d], p) =>
  KRZYWE.gl(kl((p - a) / (b - a))) * (1 - KRZYWE.gl(kl((p - c) / (d - c))));
export function poza(postep, galaz = 'dostep', uklad = 'szeroki', opcje = {}) {
  const b = typeof galaz === 'number' ? kl(galaz) : galaz === 'usuniecie' ? 1 : 0;
  const u = uklad === 'wysoki' ? 'wysoki' : 'szeroki';
  const tab = tabela(u, opcje.hero, opcje.punkt, opcje.droga, opcje.dalej);
  let p = kl(Number.isFinite(postep) ? postep : 0);
  const akt = aktPrzy(p);
  if (opcje.druk) p = STACJE[akt]; // a series of imprints: the picture of the act's resting point, no flight
  const m = czas(p);
  const o = {};
  let ziarnoT = 0;
  for (const k in tab) {
    const v = ev(tab[k], m, b);
    if (INNE.has(k)) ziarnoT = v;
    else o[k] = v;
  }
  const w = kl(opcje.wejscie ?? 1); // the one slow pass of the glint at loading
  // it starts and ends where the still has it, so the canvas takes over without a jump
  if (w < 1 && p < AKTY[0][2]) o.oknoAzymut -= 14 * Math.sin(2 * Math.PI * KRZYWE.gl(w));
  if (opcje.odbicie) {
    // a fine pointer explores the relief with the reflection; the camera does not move
    o.oknoAzymut = opcje.odbicie[0];
    if (opcje.odbicie[1] != null) o.lampaWysokosc = opcje.odbicie[1];
  }
  o.swiat = kl(o.swiat);
  o.miejsce = m; // which of the traced pictures of the inside count here
  // the words of an act push the picture up (phone): only as long as they are there
  const pas = {};
  for (const id in PASY) pas[id] = opcje.druk ? (id === akt ? 1 : 0) : pasmo(PASY[id], p);
  if (opcje.pas) for (const id in pas) o.osY += pas[id] * (opcje.pas[id] ?? 0);
  const [a0, a1] = AKTY.find(([id]) => id === akt).slice(1);
  const teksty = {};
  for (const id in OKNA)
    teksty[id] = opcje.druk
      ? id === akt || (id.startsWith('anamorfoza-') && akt === 'anamorfoza')
        ? 1
        : 0
      : okno(OKNA[id], p);
  teksty['wybor-dostep'] = teksty.wybor * (1 - b);
  teksty['wybor-usuniecie'] = teksty.wybor * b;
  const rozwin = kl(o.prostowanie);
  // the scene fades the shadow as prostowanie rises and does not draw the rules yet (the rows of the report are HTML): the split shadow stays on the wall to the end
  o.prostowanie = PROSTOWANIE_SCENY ? rozwin : 0;
  return {
    poza: o,
    ziarnoT,
    akt,
    aktPostep: kl((p - a0) / (a1 - a0)),
    stacja: akt,
    teksty,
    rozwin,
    pas,
    zaslona: {
      dol: Math.min(
        1,
        Math.max(
          KRZYWE.gl(kl(teksty.skala * 1.4)),
          KRZYWE.gl(kl(teksty['anamorfoza-napis'] * 1.4)),
        ) +
          pas['druga-strona'] +
          pas.wybor,
      ),
      bok: Math.min(1, pas['druga-strona'] + pas.wybor),
    },
    etykiety:
      KRZYWE.gl(kl((p - ETYKIETY.od) / (ETYKIETY.cale - ETYKIETY.od))) *
      (1 - KRZYWE.gl(kl((p - ETYKIETY.schodza) / (ETYKIETY.koniec - ETYKIETY.schodza)))),
    plateau: m >= PLATEAU.anamorfoza[0] && m <= PLATEAU.anamorfoza[1],
    postep: p,
    miejsce: m,
  };
}

/** True when the camera stands still between two progress values: for the tests and for the page's own hints. */
export const kameraStoi = (a, b, uklad = 'szeroki') => {
  const pa = poza(a, 'dostep', uklad).poza;
  const pb = poza(b, 'dostep', uklad).poza;
  return KAM.every((k) => Math.abs(pa[k] - pb[k]) < 1e-9);
};

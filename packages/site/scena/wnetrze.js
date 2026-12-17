// The inside of the stone: lips of the gap, gorge with the word, wall with the four chambers, second gorge, the way out into the light. A module of its own that
// is fetched only after the first picture stands; until it has said it is ready the page shows its stills for the acts inside. The scene (scena.js) hands over
// its tools and its one context. The rock is a mesh without a skin: the pictures traced at the stations of the way are thrown onto it from the eyes they were
// taken with (wnetrze.glsl.js). Meshes, pictures, eyes and places come from wypiek/pakuj.mjs through wnetrze-dane.js.
import * as G from './wnetrze.glsl.js';
import { DANE, TON } from './wnetrze-dane.js';
import { gdzieSlowo } from './wnetrze-maski.js';
import { doWnetrza, kierunekDoWnetrza } from './przejscie.js';
import { add, clamp, dot, mm, mul, mv, norm, perspektywa, sub } from './mat.js';

const POMOC = 0.03; // how much the stations next to the two nearest ones count: only where neither of those has seen the rock
const gladko = (t) => t * t * (3 - 2 * t);
/**
 * How much each station counts at the place p of the way. A station holds a stretch of it ([from, to]): there its picture stands alone. Continuous, and a function
 * of p alone, so it is the same forwards and backwards. A picture helps out only as long as its light is the light of the place (swiatlo: [from, to]); that changes
 * where the visitor stands in a station and sees nothing but its picture.
 */
export function wagi(p, oczy) {
  const n = oczy.length,
    w = new Float64Array(n);
  let k = 0;
  while (k < n - 1 && p >= oczy[k + 1].p[0]) k++;
  const od = oczy[k].p[1],
    t = k < n - 1 && p > od ? (p - od) / (oczy[k + 1].p[0] - od) : 0,
    s = gladko(t);
  w[k] = 1 - s + POMOC * s;
  if (k < n - 1) w[k + 1] = s + POMOC * (1 - s);
  if (k > 0) w[k - 1] = POMOC * (1 - t) ** 2;
  if (k + 2 < n) w[k + 2] = POMOC * t ** 2;
  return w.map((v, i) =>
    p < (oczy[i].swiatlo?.[0] ?? 0) || p > (oczy[i].swiatlo?.[1] ?? 1) ? 0 : v,
  );
}

/** T: the tools of the scene (scena.js, narzedzia). */
export function createWnetrze(T) {
  const {
    gl,
    uklad,
    st,
    TRI,
    E,
    halton,
    plynnie,
    LIMONKA,
    uzyj,
    ekran,
    siec,
    tekstura,
    plotno,
    kamera,
    naPlotno,
    oddech,
    chwila,
    rzut,
    pudlo,
  } = T;
  const D = DANE[uklad],
    inne = D.usuniecie ? [D.usuniecie] : [], // the picture of the branch „Usunięcie": it lies over the others
    stacja = (n) => D.oczy.find((o) => o.n === n),
    plik = (n) => new URL(`./${n}${new URL(import.meta.url).search}`, import.meta.url).href;
  const PROGRAMY = {
    skala: [G.VS_SKALA, G.FS_SKALA],
    daleko: [G.VS_DALEKO, G.FS_DALEKO],
    zacisk: [E, G.FS_ZACISK],
    tlo: [E, G.FS_TLO],
    kreska: [G.VS_KRESKA, G.FS_KRESKA],
  };
  /** Place in the quarry -> point in the picture of an eye (x and y from its upper left corner, 0 to 1), distance along its look. */
  const rzutOka = ({ oko, X, Y, Z: z, f, cx, cy, w, h }) => {
    const wiersz = (a, o) => [...a, o],
      dal = mul(z, -1),
      U = add(mul(X, f / w), dal, cx / w),
      V = add(mul(Y, -f / h), dal, cy / h),
      r = [
        wiersz(U, -dot(U, oko)),
        wiersz(V, -dot(V, oko)),
        [0, 0, 0, 0],
        wiersz(dal, -dot(dal, oko)),
      ];
    return Array.from({ length: 16 }, (_, i) => r[i & 3][i >> 2]);
  };
  let Z = null, // what lives in the context; the scene owns it
    skala = null, // mesh and pictures, kept for a lost context
    obrazy = null,
    wzorZiarna = null, // the grain of plain rock
    planowanie = null;
  const plan = () =>
    (planowanie ??= Promise.all([
      T.zamow(
        'wnetrze',
        {
          adres: plik(D.siatka),
          slowo: D.slowo,
          zyly: D.zyly && { ...D.zyly, oko: stacja(D.zyly.oko) },
        },
        'wnetrze-robotnik',
      ),
      T.zamow(
        'skora',
        Object.fromEntries(
          [...D.oczy, ...inne, ...Object.values(D.male)].map((o) => [o.plik, plik(o.plik)]),
        ),
      ),
    ]).then(async ([s, o]) => {
      skala = s;
      obrazy = o;
      st.generacjaWnetrzaMs = s.ms;
      const { w, h, dane } = o[stacja(D.wzor.oko).plik],
        [x, y, bok] = D.wzor.gdzie,
        k = Math.round(bok * w),
        od = Math.round(y * h) * w + Math.round(x * w),
        kawalek = { w: k, h: k, dane: new Uint8Array(k * k) };
      for (let i = 0; i < k; i++)
        kawalek.dane.set(dane.subarray(od + i * w, od + i * w + k), i * k);
      wzorZiarna = await T.zamow('wzor', { kawalek }, 'wnetrze-robotnik');
    }));

  /** Grey picture on the card with its smaller levels, in bands of rows: no upload holds a frame. */
  async function obraz({ w, h, dane }, format = gl.R8, typ = gl.RED, bajty = 1) {
    const t = tekstura(w, h, format, Math.floor(Math.log2(Math.max(w, h))) + 1, TRI, gl.LINEAR),
      pas = 384;
    for (let y = 0; y < h; y += pas) {
      gl.activeTexture(gl.TEXTURE15);
      gl.bindTexture(gl.TEXTURE_2D, t);
      gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
      const n = Math.min(pas, h - y);
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, y, w, n, typ, gl.UNSIGNED_BYTE, dane, y * w * bajty);
      gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
      await chwila();
    }
    gl.activeTexture(gl.TEXTURE15);
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.generateMipmap(gl.TEXTURE_2D);
    if (Z.e.aniz) gl.texParameterf(gl.TEXTURE_2D, Z.e.aniz.TEXTURE_MAX_ANISOTROPY_EXT, 4);
    return t;
  }
  /** A small picture that was made here from numbers or from another one: a mask, or (wzor) a pattern that repeats itself. */
  function maska({ w, h, dane }, format, typ, wzor = false) {
    const t = wzor
      ? tekstura(w, h, format, 1 + Math.floor(Math.log2(w)), TRI, gl.LINEAR, gl.REPEAT)
      : tekstura(w, h, format, 1);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, w, h, typ, gl.UNSIGNED_BYTE, dane);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
    if (wzor) gl.generateMipmap(gl.TEXTURE_2D);
    return t;
  }
  const wGalezi = (b, g) => !b.galaz || b.galaz === g; // some blocks stand there in one branch only
  /** How far the nearest rock is from an eye, less fine than its picture. */
  async function daleko(o) {
    const w = Math.round(o.w * o.gestosc),
      h = Math.round(o.h * o.gestosc),
      surowa = tekstura(w, h, gl.R16F, 1, gl.NEAREST, gl.NEAREST),
      gotowa = tekstura(w, h, gl.RG16F, 1), // read smoothly: an outline between two points is a slanting line, not a stair
      f = plotno(surowa),
      d = gl.createRenderbuffer();
    gl.bindRenderbuffer(gl.RENDERBUFFER, d);
    gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT24, w, h);
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, d);
    gl.viewport(0, 0, w, h);
    for (const k of ['BLEND', 'CULL_FACE', 'SCISSOR_TEST']) gl.disable(gl[k]);
    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LESS);
    gl.depthMask(true);
    gl.clearBufferfv(gl.COLOR, 0, [1e4, 0, 0, 0]);
    gl.clear(gl.DEPTH_BUFFER_BIT);
    const [a, b] = [0.1, 120]; // nearest and farthest place
    uzyj(Z, 'daleko', { uRzut0: o.rzut, uZasieg: [(b + a) / (b - a), (-2 * a * b) / (b - a)] });
    for (const b of skala.bloki)
      if (wGalezi(b, o === Z.usuniecie ? 'usuniecie' : 'dostep')) siec(Z, 'skala', b.od, b.ile);
    const g = plotno(gotowa);
    gl.viewport(0, 0, w, h);
    gl.disable(gl.DEPTH_TEST);
    uzyj(Z, 'zacisk', { uT: [0, surowa] });
    ekran(Z);
    [f, g].forEach((x) => gl.deleteFramebuffer(x));
    gl.deleteRenderbuffer(d);
    gl.deleteTexture(surowa);
    await oddech();
    return gotowa;
  }
  async function wyslij(z, aktualne) {
    Z = z;
    const vao = gl.createVertexArray(),
      vb = gl.createBuffer(),
      ib = gl.createBuffer();
    z.vao.skala = { vao, vb, ib };
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, vb);
    gl.bufferData(gl.ARRAY_BUFFER, skala.wierzcholki, gl.STATIC_DRAW);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ib);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, skala.indeksy, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 16, 0);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 1, gl.UNSIGNED_BYTE, true, 16, 12);
    gl.bindVertexArray(null);
    await chwila();
    if (!aktualne()) return false;
    const ton = Uint8Array.from(atob(TON), (c) => c.charCodeAt(0)),
      t4 = new Uint8Array(1024).fill(255);
    for (let i = 0; i < 256; i++) t4.set(ton.subarray(i * 3, i * 3 + 3), i * 4);
    z.ton = tekstura(256, 1, gl.RGBA8, 1, gl.LINEAR, gl.LINEAR);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, 256, 1, gl.RGBA, gl.UNSIGNED_BYTE, t4);
    z.oczy = new Map();
    for (const o of [...D.oczy, ...inne]) {
      const r = { ...o, rzut: rzutOka(o), teksel: o.w / (o.f * obrazy[o.plik].w) };
      if (o === D.usuniecie) z.usuniecie = r;
      r.ob = await obraz(obrazy[o.plik]);
      if (!aktualne()) return false;
      r.gl = await daleko(r);
      if (!aktualne()) return false;
      z.oczy.set(o.n, r);
    }
    z.male = {};
    for (const [n, m] of Object.entries(D.male)) {
      z.male[n] = await obraz(obrazy[m.plik]);
      if (!aktualne()) return false;
    }
    if (skala.slowo) z.slowo = maska(skala.slowo, gl.RG8, gl.RG);
    if (skala.zyly) z.zyly = maska(skala.zyly, gl.R8, gl.RED);
    z.wzor = maska(wzorZiarna, gl.R8, gl.RED, true);
    z.pusta = tekstura(1, 1, gl.R8, 1);
    z.wnetrzeT = [
      z.ton,
      z.pusta,
      z.wzor,
      ...[z.slowo, z.zyly].filter(Boolean),
      ...Object.values(z.male),
      ...[...z.oczy.values()].flatMap((o) => [o.ob, o.gl]),
    ];
    return true;
  }
  function kameraWnetrza(p, w, h, dx, dy) {
    /* the same eye, carried over into the quarry: differences are taken in double precision before anything becomes a float */
    const kz = kamera(p, w, h, 0, 0),
      oko = doWnetrza(kz.oko),
      [x, y, z] = [kz.v.x, kz.v.y, kz.v.z].map(kierunekDoWnetrza),
      sx = p.osX + (2 * dx) / w,
      sy = p.osY + (2 * dy) / h,
      a = w / h;
    const V = [
      x[0],
      y[0],
      z[0],
      0,
      x[1],
      y[1],
      z[1],
      0,
      x[2],
      y[2],
      z[2],
      0,
      -dot(x, oko),
      -dot(y, oko),
      -dot(z, oko),
      1,
    ];
    return {
      oko,
      f: kz.f,
      x,
      y,
      z,
      PV: mm(perspektywa(kz.fov, a, 0.08, 160, -sx, -sy), V),
      promien: [
        ...mul(x, kz.f * a),
        ...mul(y, kz.f),
        ...add(add(mul(z, -1), x, -sx * kz.f * a), y, -sy * kz.f),
      ],
    };
  }
  /** Blocks of rock that can be seen through the window, the near ones first: what they hide costs nothing. */
  function widoczne(k, okno, w, h, galaz) {
    const [a0, b0, a1, b1] = okno
      ? [
          (2 * okno[0]) / w - 1,
          (2 * okno[1]) / h - 1,
          (2 * (okno[0] + okno[2])) / w - 1,
          (2 * (okno[1] + okno[3])) / h - 1,
        ]
      : [-1, -1, 1, 1];
    const o = [];
    for (const b of skala.bloki) {
      if (!wGalezi(b, galaz)) continue;
      const [x0, x1, y0, y1, z0, z1] = b.pudlo,
        na = [0, 0, 0, 0, 0]; // corners beyond each side: left, right, below, above, behind the eye
      for (let i = 0; i < 8; i++) {
        const [x, y, , c] = mv(k.PV, [i & 1 ? x1 : x0, i & 2 ? y1 : y0, i & 4 ? z1 : z0]);
        if (x < a0 * c) na[0]++;
        if (x > a1 * c) na[1]++;
        if (y < b0 * c) na[2]++;
        if (y > b1 * c) na[3]++;
        if (c < 0) na[4]++;
      }
      if (na.some((n) => n === 8)) continue;
      const dx = Math.max(x0 - k.oko[0], 0, k.oko[0] - x1),
        dy = Math.max(y0 - k.oko[1], 0, k.oko[1] - y1),
        dz = Math.max(z0 - k.oko[2], 0, k.oko[2] - z1);
      o.push({ ...b, blisko: dx * dx + dy * dy + dz * dz });
    }
    st.bloki = o.length;
    return o.sort((a, b) => a.blisko - b.blisko);
  }
  /** The pictures that count at this place of the way, the heaviest first. */
  const ktoreOczy = (miejsce) => {
    const w = wagi(miejsce, D.oczy);
    return D.oczy
      .map((o, i) => [o.n, w[i]])
      .filter(([, v]) => v > 1e-4)
      .sort((x, y) => y[1] - x[1])
      .slice(0, G.OCZY);
  };
  /** Where the picture of the branch lies on the canvas: its corners, thrown onto the wall and seen from here. Points, or null when it is out of sight. */
  function ramkaGalezi(k, w, h) {
    const o = D.usuniecie,
      { punkt, normalna } = D.zyly;
    const q = [0, 1, 2, 3].map((i) => {
      const r = sub(
          add(
            mul(o.X, ((i & 1 ? o.w : 0) - o.cx) / o.f),
            mul(o.Y, (o.cy - (i & 2 ? o.h : 0)) / o.f),
          ),
          o.Z,
        ),
        t = dot(normalna, sub(punkt, o.oko)) / dot(normalna, r);
      return mv(k.PV, add(o.oko, mul(r, t)));
    });
    if (q.some((v) => v[3] <= 0)) return [0, 0, w, h];
    const xs = q.map((v) => (v[0] / v[3] + 1) * 0.5 * w),
      ys = q.map((v) => (v[1] / v[3] + 1) * 0.5 * h),
      x = clamp(Math.floor(Math.min(...xs)), 0, w),
      y = clamp(Math.floor(Math.min(...ys)), 0, h),
      s = clamp(Math.ceil(Math.max(...xs)), 0, w) - x,
      z = clamp(Math.ceil(Math.max(...ys)), 0, h) - y;
    return s > 0 && z > 0 ? [x, y, s, z] : null;
  }
  function rysuj(p, i, cel, w, h, okno = null) {
    const spocz = i >= 0,
      r = (b) => (spocz ? halton(i, b) : 0.5),
      dx = r(2) - 0.5,
      dy = r(3) - 0.5,
      k = kameraWnetrza(p, w, h, dx, dy),
      M = D.male,
      wyj = [1, spocz ? 1 : 0, 1 / 255, 0];
    naPlotno(cel, w, h);
    if (okno) {
      gl.enable(gl.SCISSOR_TEST);
      gl.scissor(...okno);
      T.zaslon(p, dx, dy, w, h);
    }
    gl.disable(gl.CULL_FACE);
    /**
     * The rock as a branch has it. kryje: how much of what lies below it covers. In „Usunięcie" the last of the four eyes is the picture of the branch: it lies over
     * the others, and what it alone has seen so (`swoje`: the two chambers that were emptied) shows nothing else.
     */
    const skalaGalezi = (galaz, kryje) => {
      const bloki = widoczne(k, okno, w, h, galaz),
        inna = galaz === 'usuniecie' && Z.usuniecie;
      for (const swoje of [false, true]) {
        const b = bloki.filter((q) => !!(inna && q.swoje) === swoje);
        if (!b.length) continue;
        const l = swoje ? [] : ktoreOczy(p.miejsce),
          oczy = Array.from({ length: G.OCZY }, (_, j) => Z.oczy.get(l[j]?.[0]));
        if (inna) oczy[G.OCZY - 1] = inna;
        const numer = (n) => oczy.findIndex((o) => o?.n === n),
          u = {
            uPVM: k.PV,
            uOko: k.oko,
            uDrg: [dx, dy],
            uPunkt: [(2 * k.f) / h, (2 * k.f) / T.pelna()],
            uSzum: [14, Z.szum],
            uWzor: [12, Z.wzor],
            uRzut: oczy.flatMap((o) => o?.rzut ?? new Array(16).fill(0)),
            uOczy: oczy.flatMap((o, j) =>
              o ? [...o.oko, o === inna ? 1 : l[j][1]] : [0, 0, 0, 0],
            ),
            // who stands in an eye sees its whole picture
            uObok: oczy.map((o) => (o ? plynnie(0.02, 0.3, Math.hypot(...sub(k.oko, o.oko))) : 1)),
            uKrok: oczy.map((o) => (o ? 1 / (o.f * o.gestosc) : 1)),
            uTeksel: oczy.map((o) => o?.teksel ?? 1),
            uPrzed: oczy.map((o) => ((o?.swiatlo?.[1] ?? 1) < 1 ? 1 : 0)),
            // soft where it meets the others; in the emptied chambers there is nothing to meet
            uNaklad: inna ? (swoje ? [1e-4, 1e-4, 1e-4, 1e-4] : inna.brzeg) : [0, 0, 0, 0],
            uWyj: [wyj[0], wyj[1], wyj[2], kryje],
            uTon: [0, Z.ton],
            uKtore: [numer(M.kreski?.oko), numer(D.slowo?.oko), numer(D.zyly?.oko)],
            uCzytelne: [p.czytelne < 1 ? numer('33') : -1, p.czytelne],
            uWsiak: clamp(p.wsiak),
            uLimo: [p.impuls, p.zylaGdzie, p.kanal],
            uLim: LIMONKA,
            uKreski: [9, Z.male.kreski ?? Z.pusta],
            uSlowo: [10, Z.slowo ?? Z.pusta],
            uSlowoGdzie: D.slowo ? gdzieSlowo(D.slowo, stacja(D.slowo.oko)) : [0, 0, 1, 1],
            uZyly: [11, Z.zyly ?? Z.pusta],
          };
        oczy.forEach((o, j) => {
          u[`uOb${j}`] = [1 + j, o?.ob ?? Z.pusta];
          u[`uGl${j}`] = [5 + j, o?.gl ?? Z.pusta];
        });
        uzyj(Z, 'skala', u);
        for (const q of b) siec(Z, 'skala', q.od, q.ile);
      }
    };
    const usuniete = p.usuniecie,
      ramka = Z.usuniecie && usuniete > 0 && usuniete < 1 && !okno ? ramkaGalezi(k, w, h) : null;
    skalaGalezi(usuniete < (ramka ? 1 : 0.5) ? 'dostep' : 'usuniecie', 1);
    if (ramka) {
      // From one branch to the other the second lies over the first, each with its own rock: first how far it is, then what is nearest, once
      gl.enable(gl.SCISSOR_TEST);
      gl.scissor(...ramka);
      gl.clear(gl.DEPTH_BUFFER_BIT);
      gl.colorMask(false, false, false, false);
      skalaGalezi('usuniecie', 1);
      gl.colorMask(true, true, true, true);
      gl.depthFunc(gl.EQUAL);
      gl.depthMask(false);
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
      skalaGalezi('usuniecie', gladko(usuniete));
      gl.disable(gl.BLEND);
      gl.disable(gl.SCISSOR_TEST);
    }
    gl.depthFunc(gl.LEQUAL);
    gl.depthMask(false);
    if (p.dostep > 0 && D.odpis) {
      // „Dostęp": what the program copies is traced in lime, the floors of the profile and the lines of the invoice, one after another
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
      gl.bindVertexArray(Z.pusty);
      uzyj(Z, 'kreska', {
        uPVM: k.PV,
        uOko: k.oko,
        uKres: D.odpis.flat(),
        uIle: [D.odpis.length, p.dostep, 0.011, 0],
        uLim: LIMONKA,
        uWyj: wyj,
      });
      gl.drawArrays(gl.TRIANGLES, 0, 6 * D.odpis.length);
      gl.disable(gl.BLEND);
      st.rysowania++;
    }
    // Far away the opening is only light. As the eye gets used to it and comes near, the room of the gallery comes out of that light
    const blask = 1 - plynnie(D.otwor.od, D.otwor.do, k.oko[2]);
    if (blask < 1) {
      T.pokojWDali(p, spocz, dx, dy, w, h);
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    }
    uzyj(Z, 'tlo', {
      uPromien: k.promien,
      uOko: k.oko,
      uOtwor: D.otwor.okno,
      uTlo: [D.otwor.z, D.otwor.jasnosc, blask],
      uWyj: wyj,
      uTon: [0, Z.ton],
    });
    ekran(Z);
    gl.disable(gl.BLEND);
    st.rysowania++;
    st.trojkaty++;
    gl.depthMask(true);
    gl.disable(gl.SCISSOR_TEST);
  }

  /** Adds to the anchors of the scene what stands inside: the box of the word, the chambers for their names. */
  function kotwice(o, p, W, H, sz, wy) {
    const k = kameraWnetrza(p, W, H, 0, 0),
      R = (q) => rzut(k.PV, q, sz, wy);
    o.napis = pudlo(D.napis.map(R));
    o.oczy = ktoreOczy(p.miejsce).map(([n, v]) => [n, +v.toFixed(3)]);
    o.nisze = Object.fromEntries(
      Object.entries(D.komory).map(([n, rogi]) => {
        const q = rogi.map(R); // upper left, upper right, lower right, lower left
        if (q.some((z) => !z)) return [n, { x: 0, y: 0, szer: 0, wys: 0, widoczna: false }];
        const b = pudlo(q),
          sx = b.x + b.szer / 2,
          sy = b.y + b.wys / 2,
          bok = sub(rogi[1], rogi[0]),
          dol = sub(rogi[3], rogi[0]),
          na = norm([
            dol[1] * bok[2] - dol[2] * bok[1],
            dol[2] * bok[0] - dol[0] * bok[2],
            dol[0] * bok[1] - dol[1] * bok[0],
          ]),
          zPrzodu = dot(na, sub(k.oko, rogi[0])) > 0.3;
        return [
          n,
          {
            x: q[0][0],
            y: q[0][1],
            szer: b.szer,
            wys: b.wys,
            widoczna: zPrzodu && sx > 0 && sx < sz && sy > 0 && sy < wy,
          },
        ];
      }),
    );
  }
  return { PROGRAMY, plan, wyslij, rysuj, kotwice };
}

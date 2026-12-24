// plyta.js: the split slab (.plyta) as one solid object. Progressive enhancement over two ordinary links (or buttons): without this file the page keeps
// its own markup and CSS. It draws only decoration (aria-hidden, pointer-events none) behind the labels; it never touches focus, never calls
// preventDefault and never delays a click. The press happens on pointerdown, the navigation on the browser's own click.
// Interface: plyta(root = document, { tryb: 'svg' | 'canvas' | 'css' }) -> { zniszcz() }. Called once by itself for every .plyta of the page.
// One curve: the crack of the slab is the fracture line of the stone (scena/pekniecie.js).
import { linia } from '../scena/pekniecie.js';

const NS = 'http://www.w3.org/2000/svg';
const M = 16; // the layer is this many px larger than the slab on every side (shadow, lifted half, side face)
const reduce = matchMedia('(prefers-reduced-motion: reduce)');
const sm = (t) => (t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t));

/* ---------- colour ---------- */
function rgb(s, d = [17, 21, 24]) {
  s = (s || '').trim();
  let m = /^#([0-9a-f]{3,8})$/i.exec(s);
  if (m) {
    let h = m[1];
    if (h.length < 6) h = [...h].map((c) => c + c).join('');
    return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16));
  }
  m = /rgba?\(([^)]+)\)/.exec(s);
  return m ? m[1].split(/[ ,/]+/).slice(0, 3).map(Number) : d;
}
const mix = (a, b, t) => a.map((v, i) => Math.round(v + (b[i] - v) * t));
const css = (c, a = 1) => `rgba(${c[0]},${c[1]},${c[2]},${a})`;
const lum = (c) => (c[0] * 299 + c[1] * 587 + c[2] * 114) / 1000;
/** The material of each half follows what the page already says about it: light text = graphite half, dark text = a light (paper) half. */
function paleta(pl, polowy) {
  const cs = getComputedStyle(pl);
  const kp = rgb(cs.getPropertyValue('--kamien-plyty'), [17, 21, 24]);
  const jedna = (el) => {
    const tekst = rgb(getComputedStyle(el).color, [236, 232, 223]);
    let baza;
    if (lum(tekst) > 140) {
      const t = getComputedStyle(el, '::before').backgroundColor; // the page's own colour of an unselected half (#2b3438 in the switch)
      baza = /rgb/.test(t) && !/, 0\)/.test(t) ? rgb(t) : lum(kp) < 140 ? kp : [17, 21, 24];
    } else baza = lum(kp) > 140 ? kp : [235, 231, 220];
    const jasna = lum(baza) > 140;
    return {
      jasna,
      hi: mix(baza, jasna ? [255, 252, 244] : [70, 78, 84], jasna ? 0.55 : 0.3),
      baza,
      lo: mix(baza, [0, 0, 0], jasna ? 0.1 : 0.45),
      rim: jasna ? [20, 24, 28] : [255, 246, 228],
    };
  };
  const pol = polowy.map(jedna);
  return {
    ...pol[0],
    pol,
    cieplo: [255, 244, 224],
    lime: rgb(cs.getPropertyValue('--limonka'), [200, 245, 96]),
    glab: [4, 6, 7],
  };
}

/* ---------- geometry (px, local to the slab) ---------- */
function geometria(pl, a, b) {
  const r = pl.getBoundingClientRect(),
    ra = a.getBoundingClientRect(),
    rb = b.getBoundingClientRect();
  const W = r.width,
    H = r.height;
  if (!W || !H) return null;
  const lez = rb.top >= ra.bottom - 2 && rb.left < ra.right - 2; // stacked halves: the crack runs along the width
  const k = Math.min(1.6, Math.max(1, H / 59.8));
  const cV = lez ? rb.top - r.top : rb.left - r.left;
  const L = lez ? W : H;
  const amp = (lez ? 5 : 5.8) * k;
  const p = linia(L, { amp, poziom: lez, x: lez ? 0 : cV, y: lez ? cV : 0 });
  // the approved slab itself: read the real polygons of the two halves (::before clip-path of the page's CSS), so that at rest the break is exactly the approved one
  let U = p.map((q) => (lez ? q[0] : q[1])),
    V = p.map((q) => (lez ? q[1] : q[0])),
    G0k = p.map(() => (lez ? 6.2 : 3.8) * k);
  try {
    const poly = (el) => {
      const cs = getComputedStyle(el, '::before'),
        m = /^polygon\((.*)\)$/.exec(cs.clipPath);
      if (!m) throw 0;
      const re = /calc\([^)]*\)|-?[\d.]+(?:px|%)?/g,
        tk = m[1].match(re);
      const rr = el.getBoundingClientRect();
      const x0 = rr.left - r.left + parseFloat(cs.left),
        x1 = rr.right - r.left - parseFloat(cs.right),
        y0 = rr.top - r.top + parseFloat(cs.top),
        y1 = rr.bottom - r.top - parseFloat(cs.bottom);
      const bw = x1 - x0,
        bh = y1 - y0;
      const ev = (t, full) => {
        const c = /calc\(\s*([\d.]+)%\s*-\s*([\d.]+)px\s*\)/.exec(t);
        if (c) return (parseFloat(c[1]) / 100) * full - parseFloat(c[2]);
        return t.endsWith('%') ? (parseFloat(t) / 100) * full : parseFloat(t);
      };
      const out = [];
      for (let j = 0; j + 1 < tk.length; j += 2) out.push([x0 + ev(tk[j], bw), y0 + ev(tk[j + 1], bh)]);
      return { out, x0, x1, y0, y1 };
    };
    const PA = poly(a, 0),
      PB = poly(b, 1);
    // crack vertices = those not on the outer edge of the half
    const crack = (P, i) => P.out.filter(([x, y]) => (lez ? (i ? y < P.y1 - 0.01 : y > P.y0 + 0.01) : i ? x < P.x1 - 0.01 : x > P.x0 + 0.01));
    const ca = crack(PA, 0).map(([x, y]) => (lez ? [x, y] : [y, x])),
      cb = crack(PB, 1).map(([x, y]) => (lez ? [x, y] : [y, x]));
    if (ca.length < 4 || cb.length < 4) throw 0;
    ca.sort((p1, p2) => p1[0] - p2[0]);
    cb.sort((p1, p2) => p1[0] - p2[0]);
    const lerp = (arr, u) => {
      let j = 1;
      while (j < arr.length - 1 && arr[j][0] < u) j++;
      const [q0, q1] = [arr[j - 1], arr[j]];
      return q0[1] + (q1[1] - q0[1]) * Math.min(1, Math.max(0, (u - q0[0]) / (q1[0] - q0[0] || 1)));
    };
    const ks = [...new Set([...ca, ...cb].map((q) => Math.round(q[0] * 100) / 100))].sort((x, y) => x - y);
    U = ks;
    V = ks.map((u) => (lerp(ca, u) + lerp(cb, u)) / 2);
    G0k = ks.map((u) => lerp(cb, u) - lerp(ca, u));
  } catch {
    /* no readable polygons: the curve of the scene is used */
  }
  const A = lez ? [...p, [W, 0], [0, 0]] : [...p, [0, H], [0, 0]];
  const B = lez ? [...p, [W, H], [0, H]] : [...p, [W, H], [W, 0]];
  const vc = (u) => {
    let j = 1;
    while (j < U.length - 1 && U[j] < u) j++;
    return V[j - 1] + (V[j] - V[j - 1]) * Math.min(1, Math.max(0, (u - U[j - 1]) / (U[j] - U[j - 1] || 1)));
  };
  return { W, H, lez, k, cV, L, amp, p, A, B, U, V, G0k, vc, Gx: (lez ? 3.8 : 4.8) * k };
}
const d = (pts) => pts.map(([x, y], i) => `${i ? 'L' : 'M'}${x.toFixed(2)} ${y.toFixed(2)}`).join('') + 'Z';
const dl = (pts) => pts.map(([x, y], i) => `${i ? 'L' : 'M'}${x.toFixed(2)} ${y.toFixed(2)}`).join('');

/* ---------- renderer: svg. The gap is real geometry: both edges of the break are computed from the fracture curve, wider at the pointer, narrower away from it;
   the wall behind shows through it. The far half shows its side face as flat, sharp facets (one per segment of the curve), lit by what comes through. ---------- */
function svgRender(layer, g, P, id) {
  const e = (n, at = {}, par) => {
    const x = document.createElementNS(NS, n);
    for (const k in at) x.setAttribute(k, at[k]);
    par?.append(x);
    return x;
  };
  layer.textContent = '';
  const s = e('svg', { width: g.W + 2 * M, height: g.H + 2 * M, 'aria-hidden': 'true', focusable: 'false' }, layer);
  const df = e('defs', {}, s);
  const warm = css(P.cieplo).replace(/rgba\((.*),1\)/, 'rgb($1)'),
    lime = css(P.lime).replace(/rgba\((.*),1\)/, 'rgb($1)');
  const lg = (nm, col) => {
    const l = e('linearGradient', { id: `${id}${nm}`, gradientUnits: 'userSpaceOnUse', ...(g.lez ? { x1: -100, x2: 100, y1: g.cV, y2: g.cV } : { x1: g.cV, x2: g.cV, y1: -100, y2: 100 }) }, df);
    [[0, 0], [0.3, 0], [0.42, 0.55], [0.5, 1], [0.58, 0.55], [0.7, 0], [1, 0]].forEach(([o, a]) => e('stop', { offset: o, 'stop-color': col, 'stop-opacity': a }, l));
    return l;
  };
  const gW = lg('w', warm);
  lg('l', lime);
  [0, 1].forEach((i) => {
    const Q = P.pol[i];
    const gr = e('linearGradient', { id: `${id}b${i}`, gradientUnits: 'userSpaceOnUse', x1: 0, y1: 0, x2: 0, y2: g.H }, df);
    [[0, Q.baza], [1, Q.baza]].forEach(([o, c]) => e('stop', { offset: o, 'stop-color': css(c) }, gr));
  });
  const root = e('g', { transform: `translate(${M} ${M})` }, s);
  const n = g.U.length;
  // one narrow side face of the farther half: one polygon, one graphite tone that gets a little lighter where the curve turns to the light
  const gF = e('linearGradient', { id: `${id}f`, gradientUnits: 'userSpaceOnUse', ...(g.lez ? { x1: g.U[0], x2: g.U[n - 1], y1: 0, y2: 0 } : { y1: g.U[0], y2: g.U[n - 1], x1: 0, x2: 0 }) }, df);
  const fst = g.U.map((q, k) => e('stop', { offset: (k / (n - 1)).toFixed(4) }, gF));
  const face = e('path', { fill: `url(#${id}f)` }, root);
  const hs = [0, 1].map((i) => {
    const Q = P.pol[i];
    const h = e('g', {}, root);
    const body = e('path', { fill: `url(#${id}b${i})` }, h);
    const ov = e('path', { fill: '#000', opacity: 0 }, h);
    const top = e('path', { fill: 'none', stroke: css(Q.rim, Q.jasna ? 0.3 : 0.3), 'stroke-width': 1 }, h);
    const bot = e('path', { fill: 'none', stroke: 'none' }, h);
    return { h, body, ov, top, bot, Q };
  });
  // hard edges of the break: warm where the light comes through, lime only in the moment of the decision
  const edge = [0, 1].map(() => e('path', { fill: 'none', stroke: `url(#${id}w)`, 'stroke-width': 1.6, opacity: 0 }, root)); // only for the run of light on return
  const lm = e('path', { fill: 'none', stroke: lime, 'stroke-width': 1.5, opacity: 0 }, root);
  const U = g.U,
    V = g.V;
  const at = (u, v) => (g.lez ? [u, v] : [v, u]);
  const cx = g.W / 2,
    cy = g.H / 2;
  return {
    draw(S) {
      const sig = 30 * g.k; // the opening has returned to the rest width 30 px from the pointer
      const bump = (u, c, w) => { const x = Math.abs(u - c) / w; return x >= 1 ? 0 : 0.5 + 0.5 * Math.cos(Math.PI * x); };
      const prof = (u) => bump(u, S.u, sig);
      const uR = S.run >= 0 ? g.L * (-0.1 + 1.2 * S.run) : -1e6;
      const open = S.g; // 0..1
      const c = S.c || 0; // whole slab: the two halves meet, and overlap by a pixel so that no seam is left between them
      const gp = U.map((u, j) => (1 - c) * (g.G0k[j] + g.Gx * Math.max(open * prof(u), 1.15 * bump(u, uR, 45 * g.k))) - c);
      const eA = U.map((u, k) => at(u, V[k] - gp[k] / 2)),
        eB = U.map((u, k) => at(u, V[k] + gp[k] / 2));
      const A = g.lez ? [...eA, [g.W, 0], [0, 0]] : [...eA, [0, g.H], [0, 0]];
      const B = g.lez ? [...eB, [g.W, g.H], [0, g.H]] : [...eB, [g.W, g.H], [g.W, 0]];
      hs[0].body.setAttribute('d', d(A));
      hs[1].body.setAttribute('d', d(B));
      hs[0].ov.setAttribute('d', d(A));
      hs[1].ov.setAttribute('d', d(B));
      const tb = (i) => {
        const E = i ? eB : eA;
        const t = g.lez ? (i ? [[0, g.H - 0.5], [g.W, g.H - 0.5]] : [[0, 0.5], [g.W, 0.5]]) : i ? [E[0], [g.W, 0.5]] : [[0, 0.5], E[0]];
        const b = g.lez ? null : i ? [E[n - 1], [g.W, g.H - 0.5]] : [[0, g.H - 0.5], E[n - 1]];
        hs[i].top.setAttribute('d', dl(t));
        if (b) hs[i].bot.setAttribute('d', dl(b));
        else hs[i].bot.setAttribute('d', g.lez ? dl(i ? [[0, g.H - 0.5], [g.W, g.H - 0.5]] : [[0, 0.5], [g.W, 0.5]]) : '');
      };
      if (g.lez) {
        hs[0].top.setAttribute('d', dl([[0, 0.5], [g.W, 0.5]]));
        hs[1].top.setAttribute('d', '');
        hs[0].bot.setAttribute('d', '');
        hs[1].bot.setAttribute('d', dl([[0, g.H - 0.5], [g.W, g.H - 0.5]]));
      } else {
        tb(0);
        tb(1);
      }
      const far = S.hot < 0 ? -1 : 1 - S.hot;
      const show = far >= 0 ? sm((S.n - 0.1) / 0.5) * (1 - c) : 0;
      const E = far ? eB : eA;
      const dir = far ? -1 : 1;
      if (far < 0 || show < 0.02) face.setAttribute('d', '');
      else {
        const th = (j) => Math.min(gp[j] * 0.9, 2.6 * g.k * show);
        const F = E.map((q, j) => at(U[j], V[j] + (far ? 1 : -1) * gp[j] / 2 + dir * th(j)));
        face.setAttribute('d', d([...E, ...F.slice().reverse()]));
        fst.forEach((st, j) => {
          const j2 = Math.min(n - 1, j + 1), j1 = Math.max(0, j - 1);
          const slope = (V[j2] - V[j1]) / (U[j2] - U[j1] || 1);
          const t = Math.min(1, Math.max(0, 0.45 + dir * slope * 1.3)) * (0.4 + 0.6 * prof(U[j]));
          st.setAttribute('stop-color', css(mix([30, 37, 41], [78, 87, 92], t)));
        });
      }
      const rho = sig * 0.9;
      const tr = g.lez ? `translate(${S.u} 0) scale(${rho / 100} 1)` : `translate(0 ${S.u}) scale(1 ${rho / 100})`;
      gW.setAttribute('gradientTransform', tr);
      edge[0].setAttribute('d', dl(eA));
      edge[1].setAttribute('d', dl(eB));
      if (S.run >= 0) {
        const rt = g.lez ? `translate(${uR} 0) scale(${(55 * g.k) / 100} 1)` : `translate(0 ${uR}) scale(1 ${(55 * g.k) / 100})`;
        gW.setAttribute('gradientTransform', rt);
      }
      edge[0].setAttribute('opacity', S.run >= 0 ? 1 : 0);
      edge[1].setAttribute('opacity', S.run >= 0 ? 1 : 0);
      // lime: one sharp line on the edge of the chosen half; persistent hairline for the chosen branch of the switch
      const ch = S.hot >= 0 ? S.hot : Math.max(S.selLime[1] > S.selLime[0] ? 1 : 0, 0);
      lm.setAttribute('d', dl(ch ? eB : eA));
      lm.setAttribute('opacity', (1 - c) * Math.min(1, S.hotAmt * S.n + (S.press[0] + S.press[1]) + Math.max(S.selLime[0], S.selLime[1]) * (S.hot >= 0 ? 0 : 1)));
      hs.forEach((o, i) => {
        // a whole slab answers as one body: both halves take the stronger of the two answers
        const lf = S.lift[i] + c * (Math.max(S.lift[0], S.lift[1]) - S.lift[i]),
          pr = S.press[i] + c * (Math.max(S.press[0], S.press[1]) - S.press[i]);
        const sc = 1 + 0.01 * lf - 0.04 * pr - 0.012 * S.sel[i];
        const v = (i ? -1 : 1) * 1.4 * g.k * S.press[i] * (1 - c);
        const dy = -0.6 * g.k * lf + 1.6 * g.k * pr + 0.8 * g.k * S.sel[i];
        o.h.setAttribute('transform', `translate(${g.lez ? 0 : v} ${g.lez ? v + dy : dy}) translate(${cx} ${cy}) scale(${sc}) translate(${-cx} ${-cy})`);
        o.ov.setAttribute('opacity', 0.5 * S.press[i] + (o.Q.jasna ? 0.06 : 0.22) * S.sel[i]);
        o.top.setAttribute('opacity', 0.9 * lf);
      });
    },
  };
}

const RENDERERY = { svg: svgRender };

/* ---------- one slab ---------- */
const slabs = new Set();
let ptr = null; // last pointer: { x, y, typ, dol }
let nr = 0;

export function ozyw(pl, { tryb = pl.dataset.plytaTryb || 'svg' } = {}) {
  const polowy = [...pl.children].filter((c) => c.matches('a,button'));
  if (polowy.length !== 2 || pl.dataset.plyta) return null;
  const [a, b] = polowy;
  const layer = document.createElement('span');
  layer.className = 'plyta-b';
  layer.setAttribute('aria-hidden', 'true');
  layer.style.cssText = `inset:${-M}px`;
  pl.append(layer);
  pl.dataset.plyta = tryb;
  const id = `pl${nr++}`;
  let g = null,
    R = null,
    P = null;
  // whole only on a wide screen: on a phone the slab lies right under the stone and is in two from the first frame (blok1.css)
  const szeroko = matchMedia('(min-width: 64em)');
  const cala = () => pl.hasAttribute('data-plyta-cala') && szeroko.matches;
  const S = {
    n: 0, u: 0, px: 0, py: 0, hot: -1, hotAmt: 0, g: 0, foc: 0, run: -1,
    c: cala() ? 1 : 0, // 1: the slab is still whole (data-plyta-cala), the break is closed in its own geometry
    lift: [0, 0], press: [0, 0], sel: [0, 0], selLime: [0, 0],
  };
  const T = { n: 0, hot: -1, hotAmt: 0, u: 0, lift: [0, 0], sel: [0, 0] };
  let dol = -1, // half held pressed
    t0 = 0,
    foc = -1,
    vis = true,
    petla = 0,
    last = 0;

  const buduj = () => {
    P = paleta(pl, polowy);
    g = geometria(pl, a, b);
    if (!g) return;
    layer.style.cssText = `inset:${-M}px`;
    R = (RENDERERY[tryb] || svgRender)(layer, g, P, id);
    S.g = 0;
    S.u = g.L / 2;
    draw();
    if (pl.dataset.powrot) powrot(+pl.dataset.powrot);
  };
  // arrived back through this half (plyta-vt.js): the break has closed into the joint, a thin light runs out of it last
  let bieg = 0;
  const powrot = (i) => {
    delete pl.dataset.powrot;
    S.hot = T.hot = i;
    bieg = performance.now() + 60;
    wake();
  };
  pl.addEventListener('plyta:powrot', (e) => powrot(e.detail));
  const draw = () => {
    if (!g || !R) return;
    for (let i = 0; i < 2; i++) {
      const on = polowy[i].getAttribute('aria-pressed') === 'true';
      T.sel[i] = on ? 1 : 0;
    }
    R.draw(S);
  };
  const wake = () => {
    if (!petla) petla = requestAnimationFrame(tick);
  };
  /** target of the pointer for this slab; called every frame while the pointer is about */
  const cel = () => {
    if (!g) return;
    const r = pl.getBoundingClientRect();
    let n = 0,
      hot = T.hot,
      inside = false;
    if (ptr && vis) {
      const x = ptr.x - r.left,
        y = ptr.y - r.top;
      const dx = Math.max(-x, 0, x - g.W),
        dy = Math.max(-y, 0, y - g.H);
      const dist = Math.hypot(dx, dy);
      const reach = ptr.typ === 'touch' ? 6 : 190 * g.k;
      n = 1 - sm((dist - 22 * g.k) / reach);
      inside = dist < 1;
      if (n > 0.001) {
        const u = g.lez ? x : y;
        const vc = g.vc(u);
        hot = (g.lez ? y : x) < vc ? 0 : 1;
        T.u = Math.min(g.L, Math.max(0, u));
        S.px = x;
        S.py = y;
      }
      if (ptr.typ === 'touch' && !inside) n = 0;
    }
    if (foc >= 0 && n < 0.5) {
      n = 1;
      hot = foc;
      inside = true;
      T.u = g.L / 2;
      S.px = g.W / 2;
      S.py = g.H / 2;
    }
    T.n = n;
    S.foc = foc >= 0 && n >= 0.5 ? 1 : 0;
    if (n > 0.001 || foc >= 0) T.hot = hot;
    T.hotAmt = inside ? 1 : 0;
    T.lift = [0, 0];
    if (T.hot >= 0) T.lift[T.hot] = n * (inside ? 1 : 0.55);
  };
  const tick = (now) => {
    petla = 0;
    const dt = Math.min(0.05, (now - (last || now - 16)) / 1000);
    last = now;
    cel();
    if (bieg) {
      // one warm line runs through the joint once, 350 ms
      const t = (now - bieg) / 350;
      if (t >= 1) {
        bieg = 0;
        S.run = -1;
      } else S.run = Math.max(0, t) ;
    }
    const k = reduce.matches ? 1 : 1 - Math.exp(-dt / 0.085);
    const k2 = reduce.matches ? 1 : 1 - Math.exp(-dt / 0.11);
    const k3 = reduce.matches ? 1 : 1 - Math.exp(-dt / 0.05);
    let moving = false;
    const to = (o, key, t, kk) => {
      const dv = t - o[key];
      if (Math.abs(dv) > 0.0015) {
        o[key] += dv * kk;
        moving = true;
      } else o[key] = t;
    };
    to(S, 'n', T.n, k);
    to(S, 'hotAmt', T.hotAmt, k);
    to(S, 'u', T.u, k3);
    S.hot = S.n > 0.004 || S.press[0] + S.press[1] > 0.004 ? T.hot : -1;
    const gT = sm((T.n - 0.12) / 0.88) + (dol >= 0 ? 0.12 * S.press[dol] : 0);
    to(S, 'g', gT, k2);
    // the break of a whole slab opens in about 120 ms, and closes as fast
    to(S, 'c', cala() ? 1 : 0, reduce.matches ? 1 : 1 - Math.exp(-dt / 0.032));
    for (let i = 0; i < 2; i++) {
      to(S.lift, i, T.lift[i], k2);
      to(S.sel, i, T.sel[i], k2);
      S.selLime[i] = S.sel[i] * 0.7 * (1 - S.n * 0.6);
      if (dol === i) {
        // mechanical resistance: it gives 30 % and holds, then it goes into the depth
        const t = (now - t0) / 1000;
        const p = reduce.matches ? 1 : t < 0.09 ? 0.3 * (1 - (1 - t / 0.09) ** 2) : t < 0.15 ? 0.3 : 0.3 + 0.7 * sm((t - 0.15) / 0.13);
        S.press[i] = p;
        moving = true;
      } else if (S.press[i] > 0.0015) {
        S.press[i] += (0 - S.press[i]) * (reduce.matches ? 1 : 1 - Math.exp(-dt / 0.14));
        moving = true;
      } else S.press[i] = 0;
    }
    draw();
    if (moving || bieg) petla = requestAnimationFrame(tick);
  };
  const wcisnij = (i) => {
    dol = i;
    t0 = performance.now();
    T.hot = i;
    wake();
  };
  const pusc = () => {
    dol = -1;
    wake();
  };
  polowy.forEach((el, i) => {
    el.addEventListener('pointerdown', (e) => {
      if (e.button === 0 && e.isPrimary) {
        ptr = { x: e.clientX, y: e.clientY, typ: e.pointerType, dol: 1 };
        wcisnij(i);
      }
    });
    el.addEventListener('focus', () => {
      if (el.matches(':focus-visible')) {
        foc = i;
        wake();
      }
    });
    el.addEventListener('blur', () => {
      foc = -1;
      wake();
    });
    el.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.repeat) wcisnij(i);
    });
    el.addEventListener('keyup', pusc);
  });
  new ResizeObserver(() => buduj()).observe(pl);
  new IntersectionObserver((en) => {
    vis = en.at(-1).isIntersecting;
    if (vis) wake();
  }).observe(pl);
  new MutationObserver(() => buduj()).observe(pl, { attributes: true, subtree: true, attributeFilter: ['aria-pressed'] });
  new MutationObserver(wake).observe(pl, { attributes: true, attributeFilter: ['data-plyta-cala'] });
  document.fonts?.ready.then(buduj);
  buduj();
  const w = { wake, pusc, sink: (i) => { dol = i; S.press[i] = 1; draw(); }, pl };
  slabs.add(w);
  return { zniszcz: () => { slabs.delete(w); layer.remove(); delete pl.dataset.plyta; } };
}

/* ---------- pointer: one set of listeners for all slabs; nothing runs while the pointer is far away and nothing moves ---------- */
const wakeAll = () => slabs.forEach((s) => s.wake());
addEventListener('pointermove', (e) => { ptr = { x: e.clientX, y: e.clientY, typ: e.pointerType, dol: e.buttons ? 1 : -1 }; if (e.pointerType !== 'touch') wakeAll(); }, { passive: true });
addEventListener('pointerdown', (e) => { ptr = { x: e.clientX, y: e.clientY, typ: e.pointerType, dol: 1 }; wakeAll(); }, { passive: true, capture: true });
const koniec = (e) => { slabs.forEach((s) => s.pusc()); ptr = e.pointerType === 'touch' ? null : ptr && { ...ptr, dol: -1 }; wakeAll(); };
addEventListener('pointerup', koniec, { passive: true });
addEventListener('pointercancel', koniec, { passive: true });
document.documentElement.addEventListener('pointerleave', () => { ptr = null; wakeAll(); });
addEventListener('scroll', () => ptr && wakeAll(), { passive: true });
addEventListener('pagehide', () => wakeAll());
// the old page: the pressed half is sunk before the browser takes its picture (see plyta-vt.js)
addEventListener('plyta:sink', (e) => slabs.forEach((s) => s.pl.contains(e.detail) && s.sink([...s.pl.children].filter((c) => c.matches('a,button')).indexOf(e.detail))));

export function plyta(root = document, opcje) {
  const r = [...root.querySelectorAll('.plyta')].map((p) => ozyw(p, opcje)).filter(Boolean);
  return { zniszcz: () => r.forEach((x) => x.zniszcz()) };
}
if (!document.documentElement.hasAttribute('data-plyta-reczny')) plyta();

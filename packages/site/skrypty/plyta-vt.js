// plyta-vt.js: the crack of the button breaks the screen (cross-document View Transitions). Classic script, render-blocking.
// The old page stands still, it is stone. On release the joint of the slab grows along the same fracture curve to the edges of the window, then
// the break opens and the new page is already standing behind it, still and in its final place: nothing scales, nothing fades. The two edges of the
// break have a thickness (a graphite face with sharp facets and a lit hairline). Back: the break closes into the joint of the same slab and a thin
// light runs out of it last (plyta.js). It only decorates a navigation the browser already makes; it never delays it and exits at once where
// pageswap/pagereveal do not exist or motion is reduced. The geometry of the pressed half travels in the history entry's state (no storage).
(() => {
  if (!('onpagereveal' in window) || !('onpageswap' in window)) return;
  const reduce = matchMedia('(prefers-reduced-motion: reduce)');
  // the crack of the stone, [t, d] as in scena/pekniecie.js (copy: this script has no imports so that it can block rendering)
  const C = [[0,1],[.028,.978],[.093,.671],[.128,.755],[.2,.428],[.269,-.122],[.314,-.049],[.372,-.563],[.517,-.738],[.565,-1],[.648,-.343],[.711,-.537],[.793,.119],[.855,-.155],[.931,.009],[1,-.1]];
  const K = C.length, MS = 520, N = 34, PAD = 60;
  const bok = (t) => { let i = 1; while (i < K - 1 && C[i][0] < t) i++; const a = C[i - 1], b = C[i]; return a[1] + (b[1] - a[1]) * Math.min(1, Math.max(0, (t - a[0]) / (b[0] - a[0] || 1))); };
  const cl = (x) => Math.min(1, Math.max(0, x)), sm = (x) => { x = cl(x); return x * x * (3 - 2 * x); }, out3 = (x) => 1 - (1 - cl(x)) ** 3;
  const same = (a, b) => { const x = new URL(a, location.href), y = new URL(b, location.href); return x.origin === y.origin && x.pathname.replace(/\/index\.html$/, '/') === y.pathname.replace(/\/index\.html$/, '/'); };
  const halves = (a) => [...a.parentElement.children].filter((c) => c.matches('a,button'));
  const stacked = (a) => { const [p, q] = halves(a).map((h) => h.getBoundingClientRect()); return q.top >= p.bottom - 2 && q.left < p.right - 2; };
  const links = () => [...document.querySelectorAll('.plyta > a[href]')].filter((a) => a.getClientRects().length && halves(a).length === 2);
  const pick = (cand, last) => {
    if (last && cand.includes(last)) return last;
    const mid = innerHeight / 2, off = (a) => { const r = a.getBoundingClientRect(); return Math.abs(r.top + r.height / 2 - mid) + (r.bottom < 0 || r.top > innerHeight ? 1e5 : 0); };
    return cand.sort((x, y) => off(x) - off(y))[0];
  };
  let last = null;
  for (const ev of ['pointerdown', 'keydown', 'click']) addEventListener(ev, (e) => { last = e.target.closest?.('.plyta > a[href]') || last; }, { capture: true, passive: true });
  const quiet = (vt) => { for (const k of ['ready', 'finished', 'updateCallbackDone']) vt[k]?.catch(() => {}); return vt; };
  const skip = (vt) => { quiet(vt); vt.skipTransition(); };

  /** The break as geometry. r = rect of the half the break comes out of, i = which half, st = stacked (crack horizontal). Returns frame(p), p = 0 closed .. 1 open. */
  const breakOf = (r, i, st, offscreen) => {
    const vw = innerWidth, vh = innerHeight, k = Math.min(1.6, Math.max(1, (st ? r.height : r.height) / 59.8));
    const L = st ? vw : vh, Vw = st ? vh : vw; // along the break, across it
    let cV = st ? (i ? r.y : r.y + r.height) : i ? r.x : r.x + r.width;
    let us0 = st ? r.x : r.y, us1 = st ? r.x + r.width : r.y + r.height;
    if (offscreen) { // the slab is out of view: the break closes at the edge of the window nearest to it
      if (st) cV = cV < 0 ? -PAD / 2 : vh + PAD / 2;
      else { const top = r.y + r.height < 0; us0 = us1 = top ? -PAD : vh + PAD; }
    }
    const ampS = (st ? 5 : 5.8) * k, ampW = 26 * k, uc = (us0 + us1) / 2, h = Math.max(us1 - us0, 8);
    const ampU = Math.min(ampW, 0.1 * (us0 + PAD)), ampD = Math.min(ampW, 0.1 * (L + PAD - us1)); // the curve leaves the window as calmly as it runs in the middle
    const U = [], Vv = [];
    for (let j = K - 1; j >= 1; j--) { const t = C[j][0]; U.push(us0 - t * (us0 + PAD)); Vv.push(cV + ampS * C[0][1] + (C[j][1] - C[0][1]) * ampU); }
    for (let j = 0; j < K; j++) { U.push(us0 + C[j][0] * (us1 - us0)); Vv.push(cV + C[j][1] * ampS); }
    for (let j = 1; j < K; j++) { const t = C[j][0]; U.push(us1 + t * (L + PAD - us1)); Vv.push(cV + ampS * C[K - 1][1] + (bok(1 - t) - C[K - 1][1]) * ampD); }
    if (offscreen && !st) { const sh = us0 - uc; void sh; }
    const n = U.length, xy = (u, v) => (st ? [u, v] : [v, u]);
    const fmax = 13 * k, over = ampW * 2 + 24;
    const fr = (p) => {
      const e = out3(p / 0.27), q = cl((p - 0.2) / 0.8), o = out3(q), o2 = out3(q) ** 1.8;
      const [oa, ob] = i ? [o2, o] : [o, o2]; // the chosen side gives way more
      const R = h / 2 + 6 + (L + 2 * PAD) * 2.3 * e;
      const W = (u) => 1 - sm((Math.abs(u - uc) - R * 0.55) / (R * 0.45 + 1));
      const ga = (u) => W(u) * (1.5 * e + (cV + fmax + over) * oa), gb = (u) => W(u) * (1.5 * e + (Vw - cV + fmax + over) * ob);
      const EA = U.map((u, j) => xy(u, Vv[j] - ga(u))), EB = U.map((u, j) => xy(u, Vv[j] + gb(u)));
      const vmin = -PAD * 2, vmax = Vw + PAD * 2, u0 = U[0] - 10, u1 = U[n - 1] + 10;
      const poly = [xy(u0, vmin), xy(u0, Vv[0] - ga(U[0])), ...EA, xy(u1, Vv[n - 1] - ga(U[n - 1])), xy(u1, Vv[n - 1] + gb(U[n - 1])), ...EB.slice().reverse(), xy(u0, vmax), xy(u1, vmax), xy(u1, vmin)];
      // the broken side of the old page: pale stone 5..9 px thick, one polygon per side, no outline
      const gap = U.map((u, j) => (Vv[j] + gb(u)) - (Vv[j] - ga(u)));
      const th = gap.map((g) => Math.max(0, Math.min((5 + 4 * q) * Math.min(k, 1.2), g * 0.48)));
      const D = (pts) => `M${pts.map((q2) => q2[0].toFixed(1) + ' ' + q2[1].toFixed(1)).join('L')}Z`;
      const off = (E, sgn, w) => E.map((pt, j) => (st ? [pt[0], pt[1] + sgn * w[j]] : [pt[0] + sgn * w[j], pt[1]]));
      const FA = off(EA, 1, th), FB = off(EB, -1, th);
      // shadow of the slab on the page behind it: light from the right (from above on the phone), soft, only inside the gap
      const sh = 22 * Math.min(k, 1.2) * (0.5 + 0.5 * q), shd = U.map(() => sh);
      const SH = st ? off(FA, 1, shd) : off(FB, -1, shd), S0 = st ? FA : FB;
      return {
        clip: `polygon(${poly.map((q2) => q2[0].toFixed(1) + 'px ' + q2[1].toFixed(1) + 'px').join(',')})`,
        d: [D([...EA, ...FA.slice().reverse()]), D([...EB, ...FB.slice().reverse()]), D([...EA, ...EB.slice().reverse()]), D([...S0, ...SH.slice().reverse()])],
      };
    };
    fr.U = U; fr.V = Vv; fr.st = st;
    return fr;
  };
  const parse = (c) => { const m = /rgba?\(([^)]+)\)/.exec(c || ''); if (!m) return null; const v = m[1].split(/[ ,/]+/).map(Number); return v.length > 3 && v[3] === 0 ? null : v.slice(0, 3); };
  const pageBg = () => parse(getComputedStyle(document.body).backgroundColor) || parse(getComputedStyle(document.documentElement).backgroundColor) || [236, 231, 220];
  const NS = 'http://www.w3.org/2000/svg';
  const el = (n, at, par) => { const x = document.createElementNS(NS, n); for (const k in at) x.setAttribute(k, at[k]); par?.append(x); return x; };
  const overlay = () => {
    const s = el('svg', { 'aria-hidden': 'true' });
    s.style.cssText = 'position:fixed;inset:0;width:100vw;height:100vh;overflow:visible;pointer-events:none;view-transition-name:plyta-zlom';
    const df = el('defs', {}, s);
    el('feGaussianBlur', { stdDeviation: 7 }, el('filter', { id: 'plz-b', x: '-50%', y: '-50%', width: '200%', height: '200%' }, df));
    const cp = el('clipPath', { id: 'plz-c' }, df), gap = el('path', { d: '' }, cp);
    const g = el('g', { 'clip-path': 'url(#plz-c)' }, s), sh = el('path', { fill: '#000', 'fill-opacity': 0.24, filter: 'url(#plz-b)', d: '' }, g);
    const grad = [0, 1].map((i) => el('linearGradient', { id: 'plz-f' + i, gradientUnits: 'userSpaceOnUse' }, df));
    const fa = el('path', { fill: 'url(#plz-f0)', d: '' }, s), fb = el('path', { fill: 'url(#plz-f1)', d: '' }, s);
    document.documentElement.append(s);
    return { s, ps: [fa, fb, gap, sh], grad };
  };
  /** Plays the break on the page given by `pseudo` ('old' leaving, forward; 'new' arriving, back). bg = colour of the page that is being parted. */
  const play = (vt, ov, fr, back, pseudo, bg) => {
    const fs = [], n = fr.U.length, st = fr.st;
    for (let j = 0; j <= N; j++) fs.push(fr(back ? 1 - j / N : j / N));
    // soft shading of the broken sides: warm grey 25..45 % darker than the page, by the direction of each stretch (light from the right / from above)
    const mixc = (t) => bg.map((c) => Math.round(c * (1 - (0.45 - 0.2 * t)))).join(',');
    ov.grad.forEach((gr, i) => {
      if (st) { gr.setAttribute('x1', fr.U[0]); gr.setAttribute('x2', fr.U[n - 1]); gr.setAttribute('y1', 0); gr.setAttribute('y2', 0); } else { gr.setAttribute('y1', fr.U[0]); gr.setAttribute('y2', fr.U[n - 1]); gr.setAttribute('x1', 0); gr.setAttribute('x2', 0); }
      for (let j = 0; j < n; j++) {
        const a = Math.max(0, j - 1), b = Math.min(n - 1, j + 1), slope = (fr.V[b] - fr.V[a]) / (fr.U[b] - fr.U[a] || 1);
        const dir = st ? (i ? 1 : -1) : i ? -1 : 1; // which way this face looks
        const t = Math.min(1, Math.max(0, 0.5 + 0.28 * dir + dir * slope * 0.9));
        el('stop', { offset: (j / (n - 1)).toFixed(4), 'stop-color': `rgb(${mixc(t)})` }, gr);
      }
    });
    document.documentElement.animate(fs.map((f) => ({ clipPath: f.clip, zIndex: 2 })), { pseudoElement: `::view-transition-${pseudo}(root)`, duration: MS, easing: 'linear', fill: 'both' });
    ov.ps.forEach((p, m) => p.animate(fs.map((f) => ({ d: `path("${f.d[m] || 'M0 0'}")` })), { duration: MS, easing: 'linear', fill: 'both' }));
  };

  addEventListener('pageswap', (e) => {
    const vt = e.viewTransition;
    if (!vt) return;
    quiet(vt);
    const to = e.activation?.entry?.url;
    if (!to || reduce.matches) return skip(vt);
    const cand = links().filter((a) => same(a.href, to));
    if (cand.length) {
      const a = pick(cand, last), r = a.getBoundingClientRect();
      try {
        navigation.updateCurrentEntry({ state: { ...(navigation.currentEntry.getState() || {}), plyta: { to: new URL(to).pathname, i: halves(a).indexOf(a), st: +stacked(a), r: [r.x, r.y, r.width, r.height], bg: pageBg(), s: links().indexOf(a) } } });
      } catch { return skip(vt); }
      dispatchEvent(new CustomEvent('plyta:sink', { detail: a })); // the pressed half is sunk in the picture the browser takes
    } else if (e.activation.navigationType !== 'traverse') skip(vt);
  });

  addEventListener('pagereveal', (e) => {
    const vt = e.viewTransition;
    if (!vt) return;
    quiet(vt);
    const act = navigation.activation, from = act?.from;
    if (reduce.matches || !from) return skip(vt);
    const ov = overlay(); // created before the first frame so that the browser captures it as its own layer, above both pages
    vt.finished.then(() => ov.s.remove(), () => ov.s.remove());
    const st = from.getState?.()?.plyta;
    if (st && st.to === location.pathname) { // forward: the break comes out of the half that was pressed
      const [x, y, w, h] = st.r;
      const fr = breakOf({ x, y, width: w, height: h }, st.i, !!st.st, false);
      vt.ready.then(() => play(vt, ov, fr, false, 'old', st.bg || pageBg()), () => {});
      return;
    }
    if (act.navigationType === 'traverse' || act.navigationType === 'push') { // back: the break closes into the joint of the same slab
      vt.ready.then(() => {
        const all = links(), hs = navigation.currentEntry.getState?.()?.plyta, a = (hs && all[hs.s] && same(all[hs.s].href, from.url) && all[hs.s]) || all.find((l) => same(l.href, from.url));
        if (!a) { ov.s.remove(); return; }
        const pl = a.parentElement, I = halves(a).indexOf(a), S = stacked(a), r = a.getBoundingClientRect();
        const off = S ? r.bottom < 0 || r.top > innerHeight : r.bottom < 0 || r.top > innerHeight;
        play(vt, ov, breakOf(r, I, S, off), true, 'new', pageBg());
        if (!off) vt.finished.then(() => pl.dispatchEvent(new CustomEvent('plyta:powrot', { detail: I })), () => {});
      }, () => {});
      return;
    }
    skip(vt);
  });
})();

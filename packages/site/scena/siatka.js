// The mesh of the stone as it travels: connectivity as a walk over edges, places as small differences to a guess, charts as flat projections.
// Normals and places in the skin are worked out again here. Runs in the worker; the coder stands in wypiek/koder.js.

/** A turn as 32 bits: the largest of its four numbers is left out, the others take ten bits each. rzut: projection of the chart, rows along u and v. */
function obrot(m) {
  const l = Math.hypot(m[0], m[1], m[2]),
    t = [m[0] / l, m[1] / l, m[2] / l],
    b = [m[4] / l, m[5] / l, m[6] / l],
    n = [t[1] * b[2] - t[2] * b[1], t[2] * b[0] - t[0] * b[2], t[0] * b[1] - t[1] * b[0]];
  const s = t[0] + b[1] + n[2],
    q = [0, 0, 0, 0];
  if (s > 0) {
    const r = Math.sqrt(s + 1) * 2;
    q[3] = r / 4;
    q[0] = (b[2] - n[1]) / r;
    q[1] = (n[0] - t[2]) / r;
    q[2] = (t[1] - b[0]) / r;
  } else if (t[0] > b[1] && t[0] > n[2]) {
    const r = Math.sqrt(1 + t[0] - b[1] - n[2]) * 2;
    q[3] = (b[2] - n[1]) / r;
    q[0] = r / 4;
    q[1] = (b[0] + t[1]) / r;
    q[2] = (n[0] + t[2]) / r;
  } else if (b[1] > n[2]) {
    const r = Math.sqrt(1 + b[1] - t[0] - n[2]) * 2;
    q[3] = (n[0] - t[2]) / r;
    q[0] = (b[0] + t[1]) / r;
    q[1] = r / 4;
    q[2] = (n[1] + b[2]) / r;
  } else {
    const r = Math.sqrt(1 + n[2] - t[0] - b[1]) * 2;
    q[3] = (t[1] - b[0]) / r;
    q[0] = (n[0] + t[2]) / r;
    q[1] = (n[1] + b[2]) / r;
    q[2] = r / 4;
  }
  let k = 0;
  for (let i = 1; i < 4; i++) if (Math.abs(q[i]) > Math.abs(q[k])) k = i;
  const zn = q[k] < 0 ? -1 : 1,
    [x, y, z] = [0, 1, 2, 3]
      .filter((i) => i !== k)
      .map((i) => Math.round((q[i] * zn * Math.SQRT1_2 + 0.5) * 1023));
  return (x | (y << 10) | (z << 20) | (k << 30)) >>> 0;
}
/** Opens a packed mesh (already inflated): its header, its streams, a reader of numbers of any length. */
export function otworz(buf) {
  const dv = new DataView(buf),
    nH = dv.getUint32(0, true),
    H = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 4, nH)));
  let poz = 4 + nH;
  const S = Object.fromEntries(
      H.strumienie.map(([n, l]) => [n, new Uint8Array(buf, (poz += l) - l, l)]),
    ),
    gdzie = {};
  const liczba = (n) => {
    let i = gdzie[n] ?? 0,
      v = 0,
      s = 0,
      b;
    do {
      b = S[n][i++];
      v |= (b & 127) << s;
      s += 7;
    } while (b & 128);
    gdzie[n] = i;
    return v;
  };
  return { H, S, liczba, iS: 0, iP: 0 };
}
/** The walk over edges: places (whole steps of the grid), triangles and the card of every vertex, for n vertices and t triangles in cards of [triangles, pieces]. */
export function spacer(M, n, t, karty) {
  const { S, liczba } = M,
    zn = (v) => (v & 1 ? -((v + 1) >> 1) : v >> 1),
    roz = (o) => zn(S[`roz${o}`][M.iP] | (S[`roz${o}g`][M.iP] << 8)),
    V = new Int32Array(n * 3),
    I = new Uint32Array(t * 3),
    kar = new Uint16Array(n);
  let nv = 0,
    ni = 0;
  karty.forEach(([ile, skl], k) => {
    const koniec = ni + ile * 3;
    for (let s = 0; s < skl; s++) {
      /* open gates: an edge a -> b of a triangle that is there, d its third corner */
      const G = [],
        od = new Map(),
        kon = new Map(),
        dodaj = (a, b, d) => {
          const g = [a, b, d, 1];
          G.push(g);
          od.set(a, g);
          kon.set(b, g);
        };
      const nowy = (x, y, z) => {
        const i = nv++;
        V[i * 3] = x + roz(0);
        V[i * 3 + 1] = y + roz(1);
        V[i * 3 + 2] = z + roz(2);
        M.iP++;
        kar[i] = k;
        return i;
      };
      const tr = [0, 0, 0].map(() => {
        const q = liczba('start');
        if (q) return nv - q;
        const p = Math.max(0, nv - 1) * 3;
        return nowy(V[p], V[p + 1], V[p + 2]);
      });
      I.set(tr, ni);
      ni += 3;
      dodaj(tr[0], tr[1], tr[2]);
      dodaj(tr[1], tr[2], tr[0]);
      dodaj(tr[2], tr[0], tr[1]);
      for (let i = 0; i < G.length; i++) {
        const [a, b, d, zyje] = G[i];
        if (!zyje) continue;
        G[i][3] = 0;
        const sy = S.symbole[M.iS++];
        if (!sy) continue;
        const ka = kon.get(a),
          ob = od.get(b);
        const c =
          sy === 1
            ? nowy(
                V[a * 3] + V[b * 3] - V[d * 3],
                V[a * 3 + 1] + V[b * 3 + 1] - V[d * 3 + 1],
                V[a * 3 + 2] + V[b * 3 + 2] - V[d * 3 + 2],
              )
            : sy === 2
              ? ka[0]
              : sy === 3
                ? ob[1]
                : nv - 1 - liczba('start');
        I[ni] = b;
        I[ni + 1] = a;
        I[ni + 2] = c;
        ni += 3;
        const zamk = (x, y, w) => {
          const g = kon.get(y);
          if (g && g[3] && g[0] === x) {
            g[3] = 0;
            return;
          }
          const h = od.get(x);
          if (h && h[3] && h[1] === y) {
            h[3] = 0;
            return;
          }
          dodaj(y, x, w);
        };
        zamk(c, a, b); // a -> c closes the gate c -> a
        zamk(b, c, a); // c -> b closes the gate b -> c
      }
    }
    if (ni !== koniec) throw new Error(`mesh: card ${k} is broken`);
  });
  return { V, I, kar };
}
/** Reads kamien.bin (already inflated). Returns both halves: vertices of 28 bytes, triangles, ranges by group; and what the page needs to know. */
export function rozpakuj(buf) {
  const M = otworz(buf),
    { H, S } = M;
  let iG = 0;
  const czesci = H.czesci.map((C) => {
    const { V, I, kar } = spacer(M, C.n, C.t, C.karty);
    /* places, normals of the chart alone, place in the skin, depth under the old surface */
    const obroty = C.rzuty.map(obrot),
      b = new ArrayBuffer(C.n * 28),
      f = new Float32Array(b),
      u = new Uint32Array(b),
      w = new Uint16Array(b),
      N = new Float64Array(C.n * 3),
      P = new Float32Array(C.n * 3),
      kw = H.krok;
    for (let i = 0; i < C.n * 3; i++) P[i] = H.od[i % 3] + V[i] * kw;
    for (let i = 0; i < I.length; i += 3) {
      const [a, c, d] = [I[i] * 3, I[i + 1] * 3, I[i + 2] * 3],
        ux = P[c] - P[a],
        uy = P[c + 1] - P[a + 1],
        uz = P[c + 2] - P[a + 2],
        vx = P[d] - P[a],
        vy = P[d + 1] - P[a + 1],
        vz = P[d + 2] - P[a + 2],
        x = uy * vz - uz * vy,
        y = uz * vx - ux * vz,
        z = ux * vy - uy * vx;
      for (const q of [a, c, d]) {
        N[q] += x;
        N[q + 1] += y;
        N[q + 2] += z;
      }
    }
    const q10 = (v) => Math.round((v * 0.5 + 0.5) * 1023);
    for (let i = 0; i < C.n; i++) {
      const [x, y, z] = P.subarray(i * 3, i * 3 + 3),
        l = Math.hypot(N[i * 3], N[i * 3 + 1], N[i * 3 + 2]) || 1,
        m = C.rzuty[kar[i]];
      f.set([x, y, z], i * 7);
      u[i * 7 + 3] =
        (q10(N[i * 3] / l) | (q10(N[i * 3 + 1] / l) << 10) | (q10(N[i * 3 + 2] / l) << 20)) >>> 0;
      w[i * 14 + 8] = Math.round((x * m[0] + y * m[1] + z * m[2] + m[3]) * 65535);
      w[i * 14 + 9] = Math.round((x * m[4] + y * m[5] + z * m[6] + m[7]) * 65535);
      w[i * 14 + 10] = S.glab[iG++] * 257;
      u[i * 7 + 6] = obroty[kar[i]];
    }
    return {
      wierzcholki: b,
      indeksy: I,
      zakresy: C.zakresy,
      n: C.n,
      karty: C.karty.length,
      gestosc: C.gestosc,
    };
  });
  const l = new Uint16Array(S.linia.slice().buffer),
    linia = Float32Array.from(l, (v) => v / 20000 - 1.5);
  return { czesci, stopy: H.stopy, wstega: { linia, gora: H.gora } };
}

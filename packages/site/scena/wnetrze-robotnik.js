// The mesh of the inside, away from the page: fetched, inflated, walked open (siatka.js). Places in metres of the quarry and one grey byte, 16 bytes a vertex.
// With it the two masks that are made from numbers (wnetrze-maski.js).
import { maskaSlowa, maskaZyl, wzorSkaly } from './wnetrze-maski.js';
import { otworz, spacer } from './siatka.js';

export async function policz(co, { adres, slowo, zyly, kawalek }) {
  if (kawalek) return wzorSkaly(kawalek, [0, 0, 1]); // the grain of the rock, sewn from a piece of a picture that has come meanwhile
  const o = await fetch(adres, { priority: 'low' });
  if (!o.ok) throw new Error(`${co} ${o.status}`);
  const t = performance.now(),
    M = otworz(
      await new Response(o.body.pipeThrough(new DecompressionStream('deflate-raw'))).arrayBuffer(),
    ),
    { H, S } = M,
    { V, I } = spacer(M, H.n, H.t, H.karty),
    b = new ArrayBuffer(H.n * 16),
    f = new Float32Array(b),
    u = new Uint8Array(b);
  for (let i = 0; i < H.n; i++) {
    for (const j of [0, 1, 2]) f[i * 4 + j] = H.od[j] + V[i * 3 + j] * H.krok;
    u[i * 16 + 12] = S.szary[i];
  }
  let od = 0;
  const bloki = H.karty.map(([n, , pudlo, galaz, swoje]) => ({
    od: (od += n * 3) - n * 3,
    ile: n * 3,
    pudlo,
    galaz, // stands there in this branch only
    swoje, // in the branch „Usunięcie" only its own picture has seen this
  }));
  return {
    wierzcholki: b,
    indeksy: I,
    bloki,
    n: H.n,
    slowo: slowo && maskaSlowa(slowo),
    zyly: zyly && maskaZyl(zyly, zyly.oko),
    ms: performance.now() - t,
  };
}
if (typeof WorkerGlobalScope !== 'undefined' && globalThis instanceof WorkerGlobalScope)
  globalThis.onmessage = async ({ data: [co, d] }) => {
    try {
      const w = await policz(co, d);
      globalThis.postMessage(
        [co, w],
        [
          w.wierzcholki,
          w.indeksy?.buffer,
          ...[w, w.slowo, w.zyly].map((m) => m?.dane?.buffer),
        ].filter(Boolean),
      );
    } catch (e) {
      globalThis.postMessage([co, null, String(e?.message ?? e)]);
    }
  };

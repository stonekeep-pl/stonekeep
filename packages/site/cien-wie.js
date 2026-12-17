// The visitor's own way to what the shadow knows (the score's way is the fuse, partytura.js). Over the late shadow the hand carries a little light: near it
// the places of the inside can be seen. At the notch, by a tap on the shadow or with the focus on the first link, the light runs down the split and for a
// second the whole shadow is a section through the stone. The stone stays shut. Who has found it, by hand or by scrolling, keeps a faint trace of it.
// Memory is a variable of this page view: nothing is stored, nothing is sent.
import { SLAD } from './partytura.js';

const WRAB = [-0.13, 2.72, 0.2]; // the notch, metres on the stone: across, up, half its length
const TRWA = 1.1; // s: the flash

const KONIEC = [0.1, 0.135]; // the first picture ends: the break needs a shadow that only the score moves

const kl = (t) => Math.min(1, Math.max(0, t));
const gl = (a, b, x) => {
  const u = kl((x - a) / (b - a));
  return u * u * (3 - 2 * u);
};
/** The flash over its length u 0..1: the light runs down from the notch and opens place after place, stands for a moment and goes back to the trace. */
export const blysk = (u) =>
  u <= 0 || u >= 1
    ? { blysk: 0, blyskDo: 3.5, oko: 0 }
    : {
        blysk: gl(0, 0.05, u) * (1 - (1 - SLAD) * gl(0.5, 1, u)),
        blyskDo: 3.2 - 3.6 * (1 - (1 - kl(u / 0.34)) ** 2),
        oko: -0.32 + 0.36 * gl(0, 1, u), // the eye goes past the section while it stands open: the places turn by their depth
      };

export function startCienWie({ sec, stan: S, on, plan }) {
  let czas = TRWA, // s since the flash began
    uzbrojony = true, // it fires again only after the pointer has left the place
    znany = false,
    slad = 0,
    sila = 0,
    silaCel = 0,
    xy = null,
    cel = null;
  const czynny = () => S.scena?.naCieniu && S.tryb !== 'druk' && S.pd < KONIEC[1];
  const pokaz = () => {
    if (czas < TRWA) return; // one after the other, never on top of itself
    czas = 0;
    znany = true;
    plan();
  };
  const gdzie = (e) => {
    const r = sec.querySelector('canvas')?.getBoundingClientRect();
    return r ? S.scena.naCieniu(e.clientX - r.left, e.clientY - r.top) : null;
  };
  const naCieniu = ([x, y]) => x > -0.62 && x < 0.62 && y > 0.1 && y < 3.4;
  on(
    sec,
    'pointermove',
    (e) => {
      if (e.pointerType === 'touch' || !czynny()) return;
      const q = gdzie(e);
      if (!q) return;
      cel = q;
      silaCel = naCieniu(q) ? 1 : 0;
      // the notch is narrow and long, and so is the place
      const d = Math.hypot(q[0] - WRAB[0], Math.max(0, Math.abs(q[1] - WRAB[1]) - WRAB[2]));
      if (d < 0.08 && uzbrojony) {
        uzbrojony = false;
        pokaz();
      } else if (d > 0.2) uzbrojony = true;
      plan();
    },
    { passive: true },
  );
  on(sec, 'pointerleave', () => {
    silaCel = 0;
    plan();
  });
  on(sec, 'click', (e) => {
    if (e.target.closest('a,button') || !czynny()) return;
    const q = gdzie(e);
    if (q && naCieniu(q) && q[1] > 1.2) pokaz();
  });
  on(sec, 'focusin', (e) => {
    if (czynny() && e.target.matches('.akt-1 .plyta a:first-child:focus-visible')) pokaz();
  });

  return {
    pokaz,
    /** One step of time; true while something still moves. */
    krok(dt) {
      if (!czynny()) {
        czas = TRWA;
        silaCel = sila = 0;
        if (S.pd > KONIEC[0]) znany = true;
        return false;
      }
      const trwa = czas < TRWA;
      czas = Math.min(TRWA, czas + dt);
      slad = znany ? SLAD : 0;
      sila += (silaCel - sila) * (1 - Math.exp(-dt / 0.2));
      if (Math.abs(silaCel - sila) < 0.004) sila = silaCel;
      let daleko = 0;
      if (cel) {
        xy ??= cel;
        xy = xy.map((v, i) => v + (cel[i] - v) * (1 - Math.exp(-dt / 0.09)));
        daleko = Math.hypot(cel[0] - xy[0], cel[1] - xy[1]);
        if (daleko < 0.002) xy = cel;
      }
      return trwa || sila !== silaCel || (sila > 0 && daleko >= 0.002);
    },
    /** What the hand adds to the pose of the score. */
    dodaj(poza) {
      const w = 1 - gl(...KONIEC, S.pd);
      if (w <= 0 || !czynny()) return;
      const b = blysk(czas / TRWA),
        g = czas < TRWA;
      poza.blysk = (g ? b.blysk : slad) * w;
      poza.blyskDo = g ? b.blyskDo : -0.4;
      if (g) poza.cienOko = b.oko;
      else if (slad) poza.cienOko = Math.max(poza.cienOko, -0.2); // the trace is seen from where it was left
      poza.reka = 0.4 * sila * w;
      if (xy) {
        poza.rekaX = Math.min(3, Math.max(-3, xy[0]));
        poza.rekaY = Math.min(5, Math.max(-2, xy[1]));
      }
    },
  };
}

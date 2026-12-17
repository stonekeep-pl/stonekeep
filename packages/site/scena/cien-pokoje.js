// What the late shadow knows before the stone opens: a section through its inside. Four places, the same as behind the word in acts 5 and 6, in the same
// order down the split and with the same things in them. Metres on the slide of the late lamp: x to the right, y up, depth away from the viewer.
import { clamp } from './mat.js';

/** r: x0 x1 y0 y1; g: depth; d: the split is 1 to the left, -1 to the right of it; w: what stands in it, [x0, x1, y0, y1, from, to]. */
export const POKOJE = [
  // the profile of a customer: five floors of one record grow out of the right side, each as long as its field
  {
    r: [-0.06, 0.42, 2.12, 2.66],
    g: 1.2,
    d: 1,
    w: [
      [0.01, 0.42, 2.2, 2.22, 0.36, 1.2],
      [0.135, 0.42, 2.285, 2.305, 0.3, 1.2],
      [-0.04, 0.42, 2.37, 2.394, 0.42, 1.2],
      [0.2, 0.42, 2.455, 2.475, 0.34, 1.2],
      [0.075, 0.42, 2.54, 2.56, 0.3, 1.2],
    ],
  },
  // PayU: the cards
  {
    r: [-0.53, -0.262, 1.88, 2.42],
    g: 0.8,
    d: -1,
    w: [
      [-0.355, -0.285, 1.88, 2.27, 0.12, 0.145],
      [-0.428, -0.358, 1.88, 2.2, 0.3, 0.325],
      [-0.501, -0.431, 1.88, 2.13, 0.48, 0.505],
    ],
  },
  // Przelewy24: somebody else's place. Nothing of ours stands in it, only a door at the far end
  { r: [-0.175, 0.055, 1.64, 1.99], g: 1.1, d: 1, w: [[-0.055, 0.035, 1.64, 1.88, 1.06, 1.1]] },
  // the invoice: one sheet that stays
  { r: [-0.53, -0.33, 1.4, 1.74], g: 0.55, d: -1, w: [[-0.468, -0.385, 1.4, 1.63, 0.2, 0.22]] },
];
const PROG = 0.022; // height of the light on a threshold
const RZECZY = POKOJE.flatMap(({ w }) => w);
const plasko = (l) => Float32Array.from(l.flat());
let od = 0;
/** The section as uniforms: it never changes. */
export const PRZEKROJ = {
  uPokR: plasko(POKOJE.map(({ r }) => r)),
  uPokG: plasko(POKOJE.map(({ g, w, d }) => [g, od, (od += w.length), d])),
  uRzeczR: plasko(RZECZY.map((w) => w.slice(0, 4))),
  uRzeczG: plasko(RZECZY.map((w) => w.slice(4))),
};
const gl = (a, b, x) => {
  const u = clamp((x - a) / (b - a));
  return u * u * (3 - 2 * u);
};
/**
 * How far each place is open and how much light stands in it. The light comes down the split: what it has passed opens, from the threshold up and into
 * the depth. lont, blyskDo: how low the fuse of the score and the flash of the visitor have come, metres; sila: how bright the open places stand; reka:
 * the light the visitor holds over the shadow, near it they can be seen before they are open.
 */
export const otwarcie = (lont, sila, blyskDo, blysk, reka) =>
  POKOJE.flatMap(({ r }) => {
    const a = gl(r[2] + 0.1, r[2] - 0.16, lont),
      b = blysk > 0 ? gl(r[2] + 0.1, r[2] - 0.16, blyskDo) : 0;
    return [Math.max(a * sila, b * blysk), Math.max(a, b, gl(0, 0.2, reka)), 0, 0];
  });

export const GLSL_POKOJE = `
uniform vec4 uPokR[${POKOJE.length}], uPokG[${POKOJE.length}], uOtw[${POKOJE.length}], uRzeczR[${RZECZY.length}]; uniform vec2 uRzeczG[${RZECZY.length}]; // places: x0 x1 y0 y1; depth, first thing, behind the last one, side of the split; light in them, how far they are open; things: x0 x1 y0 y1; from, to
uniform vec4 uWieO, uReka, uBlysk; // the eye before the section: across, up, distance; light of the visitor: place, radius, strength; the line of the flash: strength, how far down; tip of the fuse: height, glow
float rampa(float d, float p){ return clamp(0.5 + 0.5*d/p, 0.0, 1.0); }
float wProstokacie(vec2 x, vec4 a, float p){ return rampa(x.x - a.x, p)*rampa(a.y - x.x, p)*rampa(x.y - a.z, p)*rampa(a.w - x.y, p); }
// One look into place i through x of the cut: the ray meets the floor, a wall or a thing. 0 as dark as the rock, 1 as light as the bare wall
float pokoj(int i, vec2 x){
  vec4 a = uPokR[i], b = uPokG[i]; float g = b.x*uOtw[i].y + 0.004, D = uWieO.z; vec3 o = vec3(x, 0.0), w = vec3(x - uWieO.xy + 1e-4, D);
  vec3 t = vec3(((w.x > 0.0 ? a.y : a.x) - x.x)/w.x, ((w.y > 0.0 ? a.w : a.z) - x.y)/w.y, g/D); float tt = min(t.z, min(t.x, t.y));
  int co = t.z <= tt ? 0 : t.x <= tt ? (w.x > 0.0 ? 2 : 1) : w.y > 0.0 ? 4 : 3; bool rzecz = false; // far wall, left, right, floor, ceiling
  for (int j = int(b.y); j < int(b.z); j++) {
    vec4 c = uRzeczR[j]; vec2 d = uRzeczG[j]; vec3 p = (vec3(c.x, c.z, d.x) - o)/w, r = (vec3(c.y, c.w, d.y) - o)/w, lo = min(p, r), hi = max(p, r); float e = max(max(lo.x, lo.y), max(lo.z, 0.0)), f = min(min(hi.x, hi.y), hi.z);
    if (e < f && e < tt) { tt = e; rzecz = true; co = e == lo.x ? (w.x > 0.0 ? 2 : 1) : e == lo.y ? (w.y > 0.0 ? 4 : 3) : 0; }
  }
  vec3 h = o + w*tt; float bok = b.w > 0.0 ? h.x - a.x : a.y - h.x, ws = (h.y - a.z)/(a.w - a.z), gl = h.z/b.x; bool kuDrzwiom = (co == 1) == (b.w < 0.0); // a side that looks at the split
  // the light comes in over the threshold and lies on the floor; what stands in its way is lit from there, the rest by what comes back
  float l = co == 3 ? 0.80 - 0.10*gl : co == 4 ? 0.16 : co == 0 ? 0.46 - 0.10*ws - 0.06*gl : kuDrzwiom ? 0.60 - 0.22*ws : 0.26 + 0.06*ws;
  l += co == 3 ? 0.30*exp(-bok*3.4) : 0.34*exp(-ws*5.0 - bok*1.6)*(co == 4 ? 0.2 : 1.0); if (rzecz) l = co == 3 ? l + 0.04 : l*0.62 + (kuDrzwiom ? 0.14 : 0.0);
  vec2 k = min(h.xy - a.xz, a.yw - h.xy); float kat = co == 0 ? min(k.x, k.y) : co < 3 ? min(k.y, g - h.z) : min(k.x, g - h.z); // corners are darker
  return clamp(l, 0.0, 1.0)*(rzecz ? 1.0 : 0.66 + 0.34*smoothstep(0.0, 0.12, kat));
}
// Share of the late light that comes through the inside at the place s of the slide: the open places, the light on their thresholds, the split itself
float przeswit(vec2 s, float pl, vec2 dx, vec2 dy){
  vec2 x = vec2(-s.x, s.y), k = x - uReka.xy; float l = 0.0, r = uReka.w*exp(-dot(k, k)/(uReka.z*uReka.z)), szp = -linia(s.y);
  for (int i = 0; i < ${POKOJE.length}*uJeden; i++) {
    vec4 a = uPokR[i]; vec2 ot = uOtw[i].xy; float il = max(ot.x, r); if (il < 0.004) continue;
    // it opens from the threshold up; faint light leaves only what lies brightest, the floor by the door
    vec4 c = vec4(a.xyz, mix(a.z, a.w, smoothstep(0.0, 0.8, ot.y))); float m = wProstokacie(x, c, pl), d = uPokG[i].w, pr = wProstokacie(x, d > 0.0 ? vec4(szp, a.x + 0.002, a.z, a.z + ${PROG}) : vec4(a.y - 0.002, szp, a.z, a.z + ${PROG}), pl);
    if (m > 0.0) { float q = 0.0; for (int j = 0; j < 4*uJeden; j++) { vec2 e = (j == 0 ? vec2(0.2, 0.65) : j == 1 ? vec2(-0.65, 0.2) : j == 2 ? vec2(0.65, -0.2) : vec2(-0.2, -0.65)), z = s + dx*e.x + dy*e.y; q += pokoj(i, clamp(vec2(-z.x, z.y), c.xz + 1e-3, c.yw - 1e-3)); } l = max(l, m*il*pow(q*0.25, 1.0 + 2.8*(1.0 - il))); }
    l = max(l, 0.92*pr*il);
  }
  float sz = 0.0042 + 0.0048*smoothstep(0.0, 2.5, s.y); return max(l, uBlysk.x*step(uBlysk.y, s.y)*step(s.y, 2.9)*rampa(sz - abs(x.x - szp), pl)*min(1.0, 2.0*sz/pl));
}
`;

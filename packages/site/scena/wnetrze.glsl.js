// GLSL of the inside of the stone. The rock carries no skin of its own: the pictures the sculptor traced at the stations of the way are thrown onto it from the
// very eyes they were taken with. At a station the visitor sees that picture point for point; between two of them each place takes what the nearest eyes saw.
import { TON } from './glsl.js';
import { NAGLOWEK } from './naglowek.js';
import { DROGA } from './wnetrze-maski.js';

export const OCZY = 4; // pictures that lie on the rock at one time

export const VS_SKALA = `${NAGLOWEK}
layout(location=0) in vec3 aP; layout(location=1) in float aS; uniform mat4 uPVM; out vec3 vP; out float vS;
void main(){ vP = aP; vS = aS; gl_Position = uPVM*vec4(aP, 1.0); }`;

const razy = (f) => Array.from({ length: OCZY }, (_, i) => f(i)).join('');
export const FS_SKALA = `${NAGLOWEK}${TON}
in vec3 vP; in float vS; out vec4 o;
uniform vec3 uOko; uniform vec2 uDrg; uniform vec2 uPunkt; // the eye; how far this sample stands off the middle of the point; a point of the picture as it is drawn now and at full size, as an angle
uniform mat4 uRzut[${OCZY}]; uniform vec4 uOczy[${OCZY}], uObok, uKrok, uTeksel, uPrzed; // place -> picture of that eye (x, y, -, distance along its look); the eye, how much its picture counts now; 0: the visitor stands in that eye; a point of its far-picture and of its picture as an angle; 1: traced before the light came into the cracks
uniform sampler2D uTon${razy((i) => `, uOb${i}, uGl${i}`)}; // brightness -> colour of the print; the pictures; how far the nearest rock is from each eye
uniform sampler2D uKreski, uSlowo, uZyly; uniform vec4 uSlowoGdzie; uniform vec3 uKtore; // the same station with the light in its strokes; rims of the letters (wnetrze-maski.js) and where they lie in their frame; when the light comes by in the cracks; to which eye each of them belongs (-1: not here)
uniform vec2 uCzytelne; // number of the eye at the pause in the gorge (-1: not here), how far over its picture, from left to right, the reading light has come
uniform vec4 uNaklad; // not nought: the last eye lies over the others, and so wide are its soft rims (left, above, right, below, shares of its picture)
uniform vec3 uLimo, uLim; uniform float uWsiak; // lime: strength, how far round the rims; how far the light has run in the cracks; colour of the lime; how far over the word, from left to right, the light has sunk into the strokes (all at once the word would pass through a grey in which nobody can read it)
vec4 wOku(int i, vec3 P){ return uRzut[i]*vec4(P, 1.0); }
vec2 wObrazie(float i, vec3 P){ vec4 q = wOku(int(i), P); return q.xy/q.w; }
vec4 ten(float i){ return vec4(equal(ivec4(0, 1, 2, 3), ivec4(int(i)))); } // 1 for that eye, 0 for the others
// What the eye i says about the place P; how much that counts against the others: less the further its line of sight lies from the visitor's; and how surely it has
// seen the place: not at all behind its own horizon, hardly at the rim of its picture. Along an outline there is a seam of a point or two where only a lenient look
// (the farthest of the neighbours instead of the nearest) sees the place: it counts when nobody has seen it better. Last: how large a point of its picture is there, in metres. The visitor who stands in that eye sees its whole picture
vec4 widok(int i, sampler2D ob, sampler2D gl, vec3 P, vec3 d, vec3 n, float dal){
  vec4 q = wOku(i, P); if (uOczy[i].w <= 0.0 || q.w < 0.05) return vec4(0.0);
  vec2 u = q.xy/q.w, b = min(u, 1.0 - u); float brzeg = smoothstep(0.0, 0.06, min(b.x, b.y)); if (min(b.x, b.y) <= 0.0) return vec4(0.0);
  vec3 e = P - uOczy[i].xyz; float l = length(e); e /= l;
  float c = max(abs(dot(n, e)), 0.04), luz = q.w*(0.006 + 2.2*uKrok[i]*sqrt(1.0 - c*c)/c); vec2 z = q.w - textureLod(gl, u, 0.0).rg, widzi = 1.0 - smoothstep(vec2(luz), vec2(2.0*luz), z);
  vec3 r = d - e; float o2 = max(log2(l/dal), 0.0);
  vec2 pewne = mix(vec2(1.0), brzeg*smoothstep(0.03, 0.25, c)*widzi, uObok[i]); return vec4(texture(ob, u, -0.5).r, uOczy[i].w*max(pewne.x, 0.01*pewne.y)/(1e-4 + dot(r, r) + 0.015*o2*o2), max(pewne.x, pewne.y), l*uTeksel[i]/max(c, 0.2));
}
// The coder lays the finest sand of a bright face flat. It is put back here: fixed in the rock, as fine as a point of the screen, and it fades on slanting faces
uniform sampler3D uSzum; float szum3(vec3 p){ return texture(uSzum, p/64.0).w; }
float piasek(vec3 P, float punkt){ float l = log2(0.7/punkt), k = floor(l); return mix(szum3(P*exp2(k)), szum3(P.yzx*exp2(k + 1.0) + 17.0), l - k) - 0.5; }
// The grain of real rock (wzorSkaly, wnetrze-maski.js), laid on every facet from the side it looks to. Its size follows the distance in steps of two, and between two steps one fades
// into the other: fixed in the rock, about as fine as the screen, and not repeated within 330 points
uniform sampler2D uWzor;
vec2 sciany(vec3 P, vec3 n){ vec3 a = abs(n); return a.x > max(a.y, a.z) ? P.zy : a.y > a.z ? P.xz : P.xy; }
float wzor(vec2 q, float k, float m){ return textureLod(uWzor, q*k + fract(k*0.37), log2(384.0*k*m)).r; }
// Where no eye has been there is only the grey of the vertices: it gets all of the grain. A picture that is coarser here than the screen lacks only the finest: what lies between a point of the screen and a point of the picture
float ziarno(vec3 P, vec3 n, float ekran, float kadr, float miara){
  vec2 q = sciany(P, n); float l = -log2(330.0*miara), k = exp2(floor(l)), t = fract(l);
  return kadr > 0.0 ? mix(wzor(q, k, ekran)/max(wzor(q, k, kadr), 0.05), wzor(q, 2.0*k, ekran)/max(wzor(q, 2.0*k, kadr), 0.05), t) : 4.0*mix(wzor(q, k, ekran), wzor(q, 2.0*k, ekran), t)*wzor(q, 0.25*k, ekran);
}
void main(){
  // Every sample of the still asks the same middle of the point, so only outlines are smoothed and the picture keeps its bite
  vec3 P = vP + dFdx(vP)*uDrg.x + dFdy(vP)*uDrg.y, d = P - uOko; float dal = length(d); d /= dal; vec3 n = normalize(cross(dFdx(vP), dFdy(vP)));
  vec4 J, W, S, R; // what each eye says: brightness, how much it counts, how surely it has seen the place, how coarse its picture is there
${razy((i) => `  { vec4 q = widok(${i}, uOb${i}, uGl${i}, P, d, n, dal); J[${i}] = q.x; W[${i}] = q.y; S[${i}] = q.z; R[${i}] = q.w; }\n`)}
  // The cracks: where the light has arrived, the picture with the light is right and those from before it are wrong, however near their eyes; where it has not, it is the other way round
  if (uKtore.z >= 0.0) { float t = textureLod(uZyly, wObrazie(uKtore.z, P), 0.0).r, jest = smoothstep(t - 0.03, t + 0.05, uLimo.z*1.08 - 0.03); vec4 m = ten(uKtore.z); W *= mix(1.0 - 0.98*uPrzed*jest*dot(S, m), vec4(max(jest, 1e-3)), m); }
  if (uCzytelne.x >= 0.0) { vec4 m = ten(uCzytelne.x); float x = wObrazie(uCzytelne.x, P).x, j = dot(J, m); J -= m*0.17*smoothstep(0.22, 0.58, j)*smoothstep(0.92, 0.72, j)*(1.0 - smoothstep(x, x + 0.3, uCzytelne.y*1.3)); }
  if (uWsiak > 0.0 && uKtore.x >= 0.0) { vec2 z = wObrazie(uKtore.x, P); J = mix(J, vec4(texture(uKreski, z, -0.5).r), ten(uKtore.x)*smoothstep(z.x, z.x + 0.3, uWsiak*1.3)); }
  vec2 nak = vec2(0.0);
  if (uNaklad.x > 0.0) { vec2 z = wObrazie(${OCZY - 1}.0, P); vec4 b = vec4(z, 1.0 - z)/uNaklad; nak = vec2(J.w, S.w*smoothstep(0.0, 1.0, min(min(b.x, b.y), min(b.z, b.w)))); W.w = S.w = 0.0; }
  float pewne = max(max(S.x, S.y), max(S.z, S.w)), ile = max(dot(W, vec4(1.0)), 1e-6), g = dot(J, W)/ile, kadr = dot(R, W)/ile, skos = dal/max(abs(dot(n, d)), 0.2), ekran = skos*uPunkt.x, miara = skos*uPunkt.y;
  float r = kadr/miara; if (r > 1.2) g *= mix(1.0, ziarno(P, n, ekran, max(kadr, ekran), miara), smoothstep(1.2, 2.2, r)*(1.0 - 0.65*smoothstep(2.8, 6.0, r))); // less where the picture is drawn out far: there it flies past in the haze
  if (pewne < 0.995) g = mix(vS*ziarno(P, n, ekran, 0.0, miara), g, pewne);
  g = mix(g, nak.x, nak.y);
  g *= 1.0 + 0.075*piasek(P, dal*uPunkt.y);
  vec3 k = textureLod(uTon, vec2((clamp(g, 0.0, 1.0)*255.0 + 0.5)/256.0, 0.5), 0.0).rgb;
  if (uLimo.x > 0.0 && uKtore.y >= 0.0) { // the lime impulse runs along the rims of the letters, each from its own beginning
    vec2 z = (wObrazie(uKtore.y, P) - uSlowoGdzie.xy)/uSlowoGdzie.zw;
    if (all(greaterThan(z, vec2(0.0))) && all(lessThan(z, vec2(1.0)))) {
      float r = abs(textureLod(uSlowo, z, 0.0).r*2.0 - 1.0), u = (texelFetch(uSlowo, ivec2(z*vec2(textureSize(uSlowo, 0))), 0).g*${DROGA.toFixed(2)} - uLimo.y*1.5 + 0.02)/0.16, a = uLimo.x*exp(-r*r*28.0)*exp(-u*u);
      k = 1.0 - (1.0 - k)*(1.0 - min(uLim*a, 1.0));
    }
  }
  o = vec4(uWyj.y > 0.5 ? k : zmyl(k), uWyj.w);
}`;

/* ---------- „Dostęp": thin lines of lime along the edges of what is copied ---------- */
export const ODPIS = 12; // lines at most
export const VS_KRESKA = `${NAGLOWEK}
uniform mat4 uPVM; uniform vec3 uOko; uniform vec4 uKres[${2 * ODPIS}], uIle; out vec2 vQ; out float vK; // ends of every line (w: when it begins, 0 to 1); how many, how far all of it has come, half width in metres
void main(){
  int k = gl_VertexID/6, r = gl_VertexID%6; vec2 q = vec2(r == 1 || r == 2 || r == 4 ? 1.0 : 0.0, r == 2 || r == 4 || r == 5 ? 1.0 : -1.0); vec4 a = uKres[2*k], b = uKres[2*k + 1];
  vK = clamp((uIle.y - a.w)/max(b.w - a.w, 0.01), 0.0, 1.0); vec3 m = mix(a.xyz, b.xyz, 0.5), w = normalize(cross(b.xyz - a.xyz, uOko - m)), p = mix(a.xyz, b.xyz, q.x*vK) + w*q.y*uIle.z*3.0; vQ = q;
  gl_Position = uPVM*vec4(p + normalize(uOko - p)*0.02, 1.0);
}`;
export const FS_KRESKA = `${NAGLOWEK}
in vec2 vQ; in float vK; out vec4 o; uniform vec3 uLim; float s(float v){ return v <= 0.0031308 ? 12.92*v : 1.055*pow(v, 1.0/2.4) - 0.055; }
void main(){ float d = abs(vQ.y)*3.0, w = max(fwidth(d), 0.02), a = max(1.0 - smoothstep(1.0 - w, 1.0 + w, d), 0.28*exp(-(d - 1.0)*1.6)*step(1.0, d))*step(0.001, vK); o = vec4(s(uLim.r), s(uLim.g), s(uLim.b), a); }`;

/* ---------- made once a station: how far the nearest rock is from its eye ---------- */
export const VS_DALEKO = `${NAGLOWEK}
layout(location=0) in vec3 aP; uniform mat4 uRzut0; uniform vec2 uZasieg; out float vD;
void main(){ vec4 q = uRzut0*vec4(aP, 1.0); vD = q.w; gl_Position = vec4(2.0*q.xy - q.w, uZasieg.x*q.w + uZasieg.y, q.w); }`;
export const FS_DALEKO = `${NAGLOWEK}in float vD; out vec4 o; void main(){ o = vec4(vD); }`;
// The nearest of nine neighbours: a near outline laid a point wider, so what hangs over its edge in the picture is not thrown onto the rock behind it. And the farthest: the same outline a point narrower
export const FS_ZACISK = `${NAGLOWEK}uniform sampler2D uT; out vec4 o;
void main(){ ivec2 p = ivec2(gl_FragCoord.xy), m = textureSize(uT, 0) - 1; vec2 a = vec2(6e4, 0.0); for (int j = -1; j < 2; j++) for (int i = -1; i < 2; i++) { float d = texelFetch(uT, clamp(p + ivec2(i, j), ivec2(0), m), 0).r; a = vec2(min(a.x, d), max(a.y, d)); } o = vec4(a, 0.0, 1.0); }`;

/* ---------- where no rock stands: the far opening ---------- */
export const FS_TLO = `${NAGLOWEK}${TON}
in vec2 v; out vec4 o; uniform mat3 uPromien; uniform vec3 uOko; uniform vec4 uOtwor; uniform vec3 uTlo; uniform sampler2D uTon; // the opening: left, right, below, above; its depth, its brightness, how much of it is still only light
void main(){ vec3 d = uPromien*vec3(v*2.0 - 1.0, 1.0); vec2 q = uOko.xy + d.xy*((uTlo.x - uOko.z)/min(d.z, -1e-4)); bool w = d.z < 0.0 && q.x > uOtwor.x && q.x < uOtwor.y && q.y > uOtwor.z && q.y < uOtwor.w;
  vec3 k = textureLod(uTon, vec2(((w ? uTlo.y : 0.03)*255.0 + 0.5)/256.0, 0.5), 0.0).rgb; o = vec4(uWyj.y > 0.5 ? k : zmyl(k), w ? uTlo.z : 1.0); }`;

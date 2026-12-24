// GLSL ES 3.00. Linear light everywhere; ton() is the only way to the screen.
// Loops are bound by the uniform uJeden (always 1) where the D3D compiler would otherwise unroll them for seconds.
import { GLSL_POKOJE } from './cien-pokoje.js';
import { CIEN_GRUBO, DOM, RAMA, SPADEK } from './dom.glsl.js';
import { NAGLOWEK } from './naglowek.js';

export const VS_EKRAN = `${NAGLOWEK}
out vec2 v;
void main(){ v = vec2(gl_VertexID == 1 ? 2.0 : 0.0, gl_VertexID == 2 ? 2.0 : 0.0); gl_Position = vec4(v*2.0 - 1.0, 1.0, 1.0); }`;

export const TON = `
uniform vec4 uWyj; // exposure, 1 = one sample of many (no dither yet), amplitude of the dither
// Film curve on the luminance, so a shadow on bone paper stays bone; only light above white loses its colour
vec3 ton(vec3 c){
  c *= uWyj.x;
  float l = max(dot(c, vec3(0.2126, 0.7152, 0.0722)), 1e-6);
  float m = (l*(2.51*l + 0.03))/(l*(2.43*l + 0.59) + 0.14);
  c *= m/l;
  float t = max(c.r, max(c.g, c.b));
  if (t > 1.0) c = mix(c/t, vec3(1.0), clamp((t - 1.0)/(t + 0.4), 0.0, 1.0)*0.6);
  return mix(12.92*c, 1.055*pow(max(c, vec3(0.0031308)), vec3(1.0/2.4)) - 0.055, step(0.0031308, c));
}
// Triangular noise of one step of the screen: it hides the steps and is not seen itself
vec3 zmyl(vec3 c){
  uvec2 q = uvec2(gl_FragCoord.xy); uint h = q.x*0x27d4eb2du ^ q.y*0x165667b1u; h = (h ^ (h >> 15u))*0x85ebca6bu; h ^= h >> 13u;
  vec2 r = vec2(h & 0xffffu, h >> 16u)/65536.0;
  return c + (r.x + r.y - 1.0)*uWyj.z;
}
// Samples are averaged as finished colours, exactly as multisampling averages them in motion: the outline does not change its weight when the picture settles
vec4 wyjscie(vec3 c){ c = ton(c); return vec4(uWyj.y > 0.5 ? c : zmyl(c), 1.0); }
`;

/* ---------- the sculptor's room and his print ---------- */
// The print of the still: long shoulder, soft toe, a little more colour; then the way back through the film of the page, so that gallery and quarry share one screen
const ODBITKA = `
uniform vec4 uTonK, uTonC; // exposure, colour; a, a*d, b, c of the curve
vec3 jakKadr(vec3 c){
  vec3 z = pow(max(c*uTonK.x, 0.0), vec3(uTonC.x)); z = z/(pow(z, vec3(uTonC.y/uTonC.x))*uTonC.z + uTonC.w); float Y = dot(z, vec3(0.2126, 0.7152, 0.0722)); z = clamp(mix(vec3(Y), z, uTonK.y), 0.0, 0.985);
  float l = max(dot(z, vec3(0.2126, 0.7152, 0.0722)), 1e-6), a = 2.51 - 2.43*l, b = 0.03 - 0.59*l; return z/l*(sqrt(b*b + 0.56*a*l) - b)/(2.0*a);
}
`;

/* ---------- light, shared ---------- */
export const BRDF = `
const float PI = 3.14159265;
uniform int uJeden; uniform vec3 uOko; uniform ivec2 uTapy; uniform float uDrobno; // looks for the caster and into the shadow; 0: the finest grain is left out (a slow machine in motion)
uniform vec4 uCp; uniform mat4 uCm; uniform sampler2DShadow uC; uniform sampler2D uCg; uniform float uKat; // shadow map: half side, depth range, texel, 1 at rest; tangent of the half angle of the lamp
float D(float nh, float a2){ float d = (nh*a2 - nh)*nh + 1.0; return a2/(PI*d*d); }
float V(float nl, float nv, float a2){ return 0.5/(nv*sqrt((nl - nl*a2)*nl + a2) + nl*sqrt((nv - nv*a2)*nv + a2) + 1e-5); }
float F(float f0, float c){ float k = 1.0 - clamp(c, 0.0, 1.0), k2 = k*k; return f0 + (1.0 - f0)*k2*k2*k; }
vec2 dfg(float nv, float r){
  vec4 q = r*vec4(-1.0, -0.0275, -0.572, 0.022) + vec4(1.0, 0.0425, 1.04, -0.04);
  return vec2(-1.04, 1.04)*(min(q.x*q.x, exp2(-9.28*nv))*q.x + q.y) + q.zw;
}
// How much of the lamp reaches w. The same fixed pattern in motion and at rest: the width of the half-shade grows with the distance to the caster, and
// looks that stand further apart than a texel fall on a smaller level of the map, so no steps are seen and no noise is needed to hide them.
vec2 miejsce(int i, int n){ float r = sqrt((float(i) + 0.5)/float(n)), a = float(i)*2.3999632 + 0.6; return r*vec2(cos(a), sin(a)); }
float poziom(float r, int n){ return max(log2(r/uCp.z*1.55/sqrt(float(n))), 0.0); }
// naj: the sharpest it may be, in texels of the map; below two a slanting edge shows its steps
float cien(vec3 w, vec3 n, float naj){
  float tx = 2.0*uCp.x*uCp.z; vec3 q = (uCm*vec4(w + n*tx*1.7, 1.0)).xyz;
  if (any(greaterThan(abs(q - 0.5), vec3(0.499)))) return 1.0;
  q.z -= 0.0009/uCp.y; float s = 0.0, zb = 0.0, nb = 0.0, tg = uKat*uCp.y/(2.0*uCp.x), rs = min(tg*0.3, 0.05) + 2.0*uCp.z, l = poziom(rs, uTapy.x);
  for (int i = 0; i < uTapy.x; i++) { float z = textureLod(uCg, q.xy + miejsce(i, uTapy.x)*rs, l).r, a = smoothstep(0.0, 0.0012, q.z - z); zb += z*a; nb += a; }
  float d = nb > 0.01 ? q.z - zb/nb : 0.0, rp = clamp(tg*d, uCp.z*naj, max(rs, uCp.z*naj)); l = poziom(rp, uTapy.y); q.z -= d*min(l*0.12, 0.35);
  for (int i = 0; i < uTapy.y; i++) s += textureLod(uC, vec3(q.xy + miejsce(i, uTapy.y)*rp, q.z), l);
  return s/float(uTapy.y);
}
struct Mat { vec3 alb; float f0, sz; vec3 n; float ao, spek; };
/** Roughness that also covers the bend of the normal inside one pixel: no glitter at the edges. */
float chrop(Mat m){ vec3 dx = dFdx(m.n), dy = dFdy(m.n); float a = m.sz*m.sz; return clamp(a*a + min(0.5*(dot(dx, dx) + dot(dy, dy)), 0.2), 0.0016, 1.0); }
`;
export const SZUM3 = `
uniform sampler3D uSzum; // one table of random numbers for every slow change of tone and for the grain; its mips fade the grain before it would shimmer
vec3 sz(vec3 p){ return texture(uSzum, p/64.0).xyz*2.0 - 1.0; }
float szum3(vec3 p){ return texture(uSzum, p/64.0).w; }
// Mica: single flakes with their own tilt, fixed in the stone. The cell grows with the distance, so a flake is never smaller than a pixel.
float mika(vec3 p, vec3 n, vec3 h, float px, float gesto){
  float l = max(0.0, log2(px/0.0012)), k = floor(l), s = 0.0;
  for (int j = 0; j < 2*uJeden; j++) {
    float c = 0.0028*exp2(k + float(j)); vec3 q = p/c; ivec3 i = ivec3(floor(q)) + (int(k) + j)*17; vec4 a = texelFetch(uSzum, i & 63, 0);
    if (a.w < gesto) {
      vec4 b = texelFetch(uSzum, (i.zxy + 29) & 63, 0); vec3 d = fract(q) - 0.3 - 0.4*a.xyz, f = normalize(n + 1.1*(b.xyz - 0.5));
      s += pow(max(dot(f, h), 0.0), 900.0)*smoothstep(0.34, 0.2, length(d))*(j == 0 ? 1.0 - fract(l) : fract(l))*(0.3 + 0.7*b.w);
    }
  }
  return s;
}
// A tile laid on the three planes of the object, only where the plane faces the surface. nn: how it turns the normal.
vec4 kafel(sampler2D t, vec3 p, vec3 n, float skala, out vec3 nn){
  vec3 w = pow(abs(n), vec3(5.0)); w /= w.x + w.y + w.z; vec3 q = p/skala, dx = dFdx(q), dy = dFdy(q), m = vec3(0.0); vec4 c = vec4(0.0), s;
  if (w.x > 0.03) { s = textureGrad(t, q.yz, dx.yz, dy.yz); c += s*w.x; m += vec3(0.0, s.xy - 0.5)*w.x*2.0; }
  if (w.y > 0.03) { s = textureGrad(t, q.zx + 0.37, dx.zx, dy.zx); c += s*w.y; m += vec3(s.y - 0.5, 0.0, s.x - 0.5)*w.y*2.0; }
  if (w.z > 0.03) { s = textureGrad(t, q.xy + 0.71, dx.xy, dy.xy); c += s*w.z; m += vec3(s.xy - 0.5, 0.0)*w.z*2.0; }
  nn = m - n*dot(m, n);
  return c;
}
`;

/* ---------- the stone in its room ---------- */
export const VS_KAMIEN = `${NAGLOWEK}${RAMA}
layout(location=0) in vec3 aP; layout(location=1) in vec4 aN; layout(location=2) in vec2 aU; layout(location=3) in float aG; layout(location=4) in uint aK; flat out mat3 vK; uniform mat4 uPVM, uM; uniform vec3 uRoz[2];
out vec3 vO, vW, vN; out vec2 vU, vG; // vG: depth under the old surface, width of the gap here
void main(){ vK = rama(aK); vO = aP; vW = (uM*vec4(aP, 1.0)).xyz; vN = aN.xyz*2.0 - 1.0; vU = aU; vG = vec2(aG*0.5, uRoz[0].x + dot(uRoz[1], aP)); gl_Position = uPVM*vec4(aP, 1.0); }`;
export const FS_GLEBIEJ = `${NAGLOWEK}uniform sampler2D uT; void main(){ ivec2 c = ivec2(gl_FragCoord.xy)*2; float a = texelFetch(uT, c, 0).r, b = texelFetch(uT, c + ivec2(1, 0), 0).r, d = texelFetch(uT, c + ivec2(0, 1), 0).r, e = texelFetch(uT, c + ivec2(1), 0).r; gl_FragDepth = (a + b + d + e - min(min(a, b), min(d, e)) - max(max(a, b), max(d, e)))*0.5; }`;
export const VS_GLEBIA = `${NAGLOWEK}
layout(location=0) in vec3 aP; uniform mat4 uPVM;
void main(){ gl_Position = uPVM*vec4(aP, 1.0); }`;
export const FS_GLEBIA = `${NAGLOWEK}void main(){}`;
// The ribbon that closes the gap just behind the lips. Only its depth is drawn: behind it lies the quarry and not the room.
export const VS_WSTEGA = `${NAGLOWEK}
uniform mat4 uPV, uMl, uMr; uniform vec3 uPrzez, uKu; uniform sampler2D uLinia; uniform vec3 uGora; // highest point, number of steps, how fast the honed face falls back to the left
void main(){
  float y = uGora.x*float(gl_VertexID >> 1)/uGora.y; bool p = (gl_VertexID & 1) == 1;
  vec2 l = textureLod(uLinia, vec2((y + 0.3)/3.6, 0.5), 0.0).rg; // Wider than the gap: far into the heavy part, on the side of the splinter only as far as there is stone
  float w = p ? mix(mix(0.15, 0.085, smoothstep(1.15, 1.4, y)), 0.015, smoothstep(2.0, 2.4, y)) : -0.16;
  // Near the top it closes in a wedge: there one looks out through the gap and sees the wall of the room. On the left it stays behind the face that falls back
  if (p) w = mix(w, -0.16, smoothstep(uGora.x - 1.0, uGora.x - 0.3, y));
  vec3 q = uPrzez*(l.x + w) + vec3(0.0, y, 0.0) + uKu*(l.y + uGora.z*min(w, 0.0));
  gl_Position = uPV*(p ? uMr : uMl)*vec4(q, 1.0);
}`;

const POKOJ = `
uniform vec4 uL; uniform vec3 uLk; // raking lamp: place, distance squared at which it has its strength; strength
uniform vec3 uOp[3], uOu[3], uOv[3], uOl[3], uOe; uniform float uFlaga, uPokoj, uLamp; // tall window, soft box, a strip behind on the left: middle, half axes, light in the gloss; softness of their edges; share of the dark hall in the gloss; light of the room; 1: many lamps in each window, 0: few (in motion close by)
float ggxG1(float c, float a2){ return 2.0*c/(c + sqrt(a2 + (1.0 - a2)*c*c)); }
// roz: where one pixel holds many facets, some still face the lamp although their mean does not
float polysk(vec3 n, vec3 v, vec3 l, float nv, float a2, float f0, float roz){
  float nl = dot(n, l); nl = 0.5*(nl + sqrt(nl*nl + 0.64*roz)); if (nl <= 1e-4) return 0.0; vec3 h = normalize(v + l); float nh = max(dot(n, h), 0.0), q = nh*nh*(a2 - 1.0) + 1.0; return a2/(PI*q*q)*ggxG1(nl, a2)*ggxG1(nv, a2)*F(f0, dot(v, h))/(4.0*nv);
}
// Share of a rough mirror's rays that go below a plane: x the height of the middle ray over it, s how far the slopes throw it
float ponizej(float x, float s){ return 0.5 - 0.5*x/sqrt(s*s + x*x); }
// E: light of the room and of the soft box in this place, baked; roz: spread of the slopes that one pixel cannot show
vec3 oswietl(Mat m, vec3 w, vec3 v, vec3 g, float cn, vec3 E, float roz){
  float nv = clamp(dot(m.n, v), 0.02, 1.0), al = m.sz*m.sz, a2 = al*al; vec2 e = dfg(nv, m.sz); vec3 L = uL.xyz - w; float d2 = dot(L, L); L /= sqrt(d2);
  float nm = dot(m.n, L), nl = 0.5*(nm + sqrt(nm*nm + 0.64*roz)); vec3 o = m.alb*E*uPokoj; // nl: mean of the lit slopes inside the pixel
  if (nl*cn > 1e-4) o += uLk*cn*uL.w/d2*(m.alb/PI*(1.0 - F(m.f0, dot(v, normalize(v + L))))*nl + polysk(m.n, v, L, nv, a2, m.f0, roz));
  // what is closed to the room is closed to its reflection too, the more the smoother the stone. 0.8 and 0.65: what the valleys between the crystals take away, measured on the sculptor's picture
  bool gladko = m.sz < 0.5;
  float so = clamp(pow(nv + m.ao, exp2(-16.0*m.sz - 1.0)) - 1.0 + m.ao, 0.0, 1.0); vec3 r = reflect(-v, m.n); float s = 0.06 + al*1.3, sr = 0.02 + 2.0*nv*al, p2 = r.z < -0.03 ? (uScianaZ - w.z)/r.z : 30.0, zs = ponizej(r.z, sr); // zs: share that goes to the wall; there the floor ends at its foot, not at the horizon
 
  vec3 pod = vec3(0.0), q2a = w + r*min(p2, 14.0), h = mix(otoczenie(r)*uFlaga, zeSciany(q2a.xy), zs); float pn = ponizej(r.y + zs*w.y/p2, sr); for (int i = 0; i < 2; i++) { float k = 1.0 - pn*(i == 0 ? 0.5 : 1.5), ry = max(-r.y + sr*k/sqrt(1.0 - k*k), 0.01); vec3 q1 = w + vec3(r.x, -ry, r.z)*min(w.y/ry, 14.0); pod += 0.5*zPodlogi(q1.xz, ry)*(1.0 - uSila.x*wCieniu(q1)); } h = mix(h, pod, pn); o += h*uPokoj*(m.f0*e.x + e.y)*so*(gladko ? 1.0 : 0.8);
  // window, box and strip as rows of small lamps, each as wide as the step between them: many on honed stone, few on the break, whose broad gloss cannot tell them apart
  bool duzo = uLamp > 0.5; int nO = gladko ? (duzo ? 8 : 4) : (duzo ? 3 : 2), nS = gladko ? (duzo ? 3 : 2) : (duzo ? 2 : 1), nP = gladko ? (duzo ? 8 : 3) : (duzo ? 2 : 1);
  for (int i = 0; i < nO + nS + nP; i++) {
    int k = i < nO ? 0 : i < nO + nS ? 1 : 2; if (uOl[k].g < 1e-4) continue; float nr = float(k == 0 ? nO : k == 1 ? nS : nP), t = (float(k == 0 ? i : k == 1 ? i - nO : i - nO - nS) + 0.5)*2.0/nr - 1.0, ed = uOe[k]; vec3 a = k == 1 ? uOu[k] : uOv[k], c = k == 1 ? uOv[k] : uOu[k], q = uOp[k] + a*t - w, n2 = cross(uOu[k], uOv[k]); float q2 = dot(q, q), S = length(n2); vec3 l = q/sqrt(q2); float cl = dot(n2, l)/S; if (cl <= 0.0) continue;
    o += uOl[k]*smoothstep(1.0, 1.0 - ed, abs(t))*(1.0 - 0.5*ed)*4.0*S/nr*cl/q2*polysk(m.n, v, l, nv, min(a2 + (dot(a, a)/(nr*nr)*(gladko ? 0.25 : 1.0) + dot(c, c)*0.1)/q2*0.25, 1.0), m.f0, roz)*(k == 2 ? smoothstep(0.0, 0.5, m.ao) : so)*(gladko || k == 0 ? 1.0 : 0.65);
  }
  return o;
}
`;
export const FS_KAMIEN = `${NAGLOWEK}${TON}${BRDF}${SZUM3}${DOM}${CIEN_GRUBO}${ODBITKA}${POKOJ}${SPADEK}
flat in mat3 vK; in vec3 vO, vW, vN; in vec2 vU, vG; out vec4 o; uniform mat4 uM; uniform sampler2D uT0, uT1, uT2, uLinia, uKrysztal; uniform float uMaxH, uProg;
uniform vec4 uZa; uniform vec2 uLampa; uniform vec4 uGl[2], uGlQ[2]; // map of the lamp: depth a + b/z, its focal length, nearest place; half size of the lamp in metres; honed faces: plane, middle and swell
uniform vec3 uPrzez, uKu; uniform float uStrona, uGora, uZGory; uniform vec4 uTryb; // which way the break of this half looks; 1: the lamp is so faint that it throws no shadow; how far the quarry has taken over the depth of the crack; hairline: lowest point it has reached, its width
uniform vec4 uBazalt, uBazalt2, uMika; uniform vec3 uSzpara, uMgla, uZlom; // the sculptor's matter: albedo and roughness broken, honed; mirror broken, honed, coolness, share of mica
// The near lamp of the stone, in perspective: the ray to every point of it crosses the caster at its own place, hard at the contact, open with the distance
float lampa(vec3 p){
  vec4 q = uCm*vec4(p, 1.0); vec3 c = q.xyz/q.w; if (any(greaterThan(abs(c.xy - 0.5), vec2(0.499)))) return 1.0;
  float zr = q.w - 0.0016, zb = 0.0, nb = 0.0, w = 0.0, k = uLampa.x*uZa.z*0.5, s = k*(1.0/uZa.w - 1.0/zr), l = poziom(s, uTapy.x);
  for (int i = 0; i < uTapy.x; i++) { float z = uZa.y/(textureLod(uCg, c.xy + miejsce(i, uTapy.x)*s, l).r*2.0 - 1.0 - uZa.x), a = smoothstep(0.0, 0.012, zr - z); zb += z*a; nb += a; }
  float d = nb > 0.01 ? zr - zb/nb : 0.0; s = max(k*(1.0/(zr - d) - 1.0/zr), uCp.z*0.75); l = poziom(s, uTapy.y); float z = (uZa.x + uZa.y/(zr - d*min(l*0.12, 0.35)))*0.5 + 0.5;
  for (int i = 0; i < uTapy.y; i++) w += textureLod(uC, vec3(c.xy + miejsce(i, uTapy.y)*s, z), l);
  return w/float(uTapy.y);
}
void main(){
  /* the skin: slope and height; light of the room and openness; tone and lost slope. Nothing is painted: one dark grey, relief and light do the rest */
  vec4 t = texture(uT0, vU, uProg), s = texture(uT1, vU); vec2 z = texture(uT2, vU, uProg).rg; vec3 E = s.rgb*s.rgb*4.0; bool rysa = vG.x > 0.002; vec3 nm = normalize(vN), q = vO + nm*((t.b*2.0 - 1.0)*uMaxH), v = normalize(uOko - vW), pl = normalize(cross(dFdx(vO), dFdy(vO))); mat3 M = mat3(uM);
  if (dot(M*pl, v) < 0.0) pl = -pl;
  // The lips stay, the rest of the break gives way to the quarry: first in the depth, then up to the lips. Not along a line: where the relief of the break
  // stands out it stays 13 cm deep, where it falls back 3 cm, and it goes out before it ends. The far rim of the gap is no lip and goes with it
  vec2 li = textureLod(uLinia, vec2((vO.y + 0.3)/3.6, 0.5), 0.0).rg; float wg = li.y + 0.045 - dot(vO, uKu), bok = dot(vO, uPrzez) - li.x, gas = 1.0, dl = smoothstep(1.46, 1.3, vO.y); // dl: the lower half of the lip, which turns its broad side to the eye: it goes out sooner and only its crests are lit
  // Close by, at the open gap, the few chips of the rim are bare triangles: there the honed face runs on to the lip
  bool luska = dot(pl, uKu) > 0.45 && wg < 0.1 && abs(bok) < 0.075 && vG.x < 0.04; rysa = rysa && !luska;
  if (uTryb.y > 0.0) { float kr = 0.03 + 0.1*smoothstep(-0.03, 0.04, uStrona*bok) + (1.0 - uTryb.y)*0.8 + 2.0*smoothstep(uGora - 0.9, uGora - 0.4, vO.y); if (rysa ? wg > kr : wg > 0.2 && abs(bok) < 0.14) discard; gas = 1.0 - smoothstep(mix(0.3, 0.0, dl)*kr, kr, wg); gas *= mix(1.0, gas, dl); }
  vec3 n = vK*spadek(t.xy), n0 = n; vec4 nf = vec4(0.0); float px1 = length(dFdx(vO)), px2 = length(dFdy(vO)), px = max(px1, px2), roz = z.g*z.g*0.5; Mat m; m.ao = s.a; m.spek = 1.0; m.f0 = uBazalt2.x; m.sz = uBazalt.y; float alb = uBazalt.x;
  // A honed face is known exactly, with the swell of the hand that ground it: which one, and how far its neighbour is, comes from the numbers and not from triangles
  float a = -9.0, b = -9.0; vec3 e = pl, f = pl;
  for (int i = 0; i < 2*uJeden; i++) { vec3 c = uGl[i].xyz; float d = dot(c, q) - uGl[i].w; vec2 u = q.xz - uGlQ[i].xz - c.xz*d; d += 0.5*uGlQ[i].w*dot(u, u); c = normalize(c + uGlQ[i].w*(vec3(u.x, 0.0, u.y) - c*dot(c.xz, u))); if (d > a) { b = a; f = e; a = d; e = c; } else if (d > b) { b = d; f = c; } }
  bool szlif = !rysa && (a > -0.004 && max(dot(pl, e) - 0.9, dot(nm, e) - 0.985) > 0.0 || luska && a > -0.08); // the second: a triangle thinner than a pixel has no plane of its own
  if (szlif) {
    vec3 pe = normalize(mix(f, e, 0.5 + 0.5*smoothstep(0.0, 1.0, (a - b)/max(length(e - f), 1e-3)/max(px, 0.0012)))), d = n - pe, r1 = vec3(q.x*0.42 + q.y*0.9, q.y*0.42 - q.x*0.9, q.z);
    // eight bits hold a pore, but not the slow swell and the drag of the disc: those are drawn here
    // a pore is a pit: closed to the light more than the open face around it. Where two charts meet (the split, the rim) the packed picture may err by as much: there are none
    float dol = smoothstep(0.985, 0.92, s.a)*smoothstep(0.96, 0.985, textureLod(uT1, vU, textureSize(uT1, 0).x > 600 ? 3.0 : 2.0).a)*smoothstep(0.012, 0.03, abs(bok));
    n = normalize(pe + d*smoothstep(0.12, 0.3, length(d))*dol + sz(q*vec3(1.3, 0.7, 1.3))*0.003 + sz(q*vec3(4.3, 2.1, 4.3) + 9.0)*0.003 + sz(vec3(r1.x*1.7, r1.yz*38.0))*0.009*smoothstep(0.02, 0.006, px)); pl = pe; m.sz = uBazalt.w + 0.03*(szum3(q*1.9 + 11.0) - 0.5) + 0.04*(szum3(q*17.0) - 0.5); m.f0 = uBazalt2.y; alb = uBazalt.z; roz = 0.0; alb *= 1.0 - 0.6*dol; m.f0 *= 1.0 - 0.5*dol; m.ao *= 1.0 - 0.7*dol; E *= 1.0 - 0.5*dol; // a pore is a pit: a dark floor, light on one rim only
  } else {
    // the finest crystals, from a tile in metres over the plane of the chart: sharp from any distance, and as roughness where a pixel covers them
    vec3 d = texture(uKrysztal, (vO*vK).xy/0.3162, 1.0).xyz; vec2 k2 = d.xy*2.0 - 1.0; float g = 0.45 + 0.55*smoothstep(0.36, 0.7, szum3(q*2.3 + 4.0)); n = normalize(n + (vK[0]*k2.x + vK[1]*k2.y)*g); roz += 0.5*g*g*max(d.z - dot(k2, k2), 0.0);
    // mica: few, small, flat; each looks its own way and only adds a glint, it never darkens. The sculptor's own flakes, cell by cell; from afar, where they would be smaller than a pixel, fewer and larger ones take over
    float pm = min(px1, px2)*uMika.x;
    for (int i = 0; i < 2*uJeden; i++) {
      vec3 c = q*uMika.x*(i == 0 ? 1.0 : 0.5), w = fract(c) - 0.5, l; uvec3 h = uvec3(ivec3(floor(c)) + 32768)*1664525u + 1013904223u; h.x += h.y*h.z; h.y += h.z*h.x; h.z += h.x*h.y; h ^= h >> 16u; h.x += h.y*h.z; h.y += h.z*h.x; h.z += h.x*h.y; l = vec3(h)*2.3283064e-10; vec3 u = fract(l*vec3(977.0, 613.0, 389.0)); float ds = dot(abs(w), 0.6 + 0.8*u), wi = 0.34 + 0.3*l.y;
      if (l.x < uBazalt2.w*(rysa ? 0.6 : 0.3)*(i == 0 ? smoothstep(1.1, 0.5, pm) : 2.0*smoothstep(0.4, 0.9, pm)*smoothstep(3.0, 1.6, pm)) && ds < wi) { nf = vec4(normalize(n + uMika.y*(u*2.0 - 1.0)), smoothstep(wi, 0.4*wi, ds)); break; }
    }
  }
  m.sz = sqrt(sqrt(min(m.sz*m.sz*m.sz*m.sz + 2.0*roz, 1.0))); m.alb = mix(vec3(1.0), vec3(0.95, 0.99, 1.05), uBazalt2.z)*alb*z.r*2.5;
  if (rysa) { float gg = max(vG.y, 0.0), z2 = clamp(1.0 - vG.x/sqrt(vG.x*vG.x + gg*gg + 1e-8), 0.0, 1.0); m.ao *= z2*z2*z2; E *= 0.6*z2*z2; } // the other half closes the sky: what is left of it at this depth of the gap
  float lont = 0.0, wlos = 0.0;
  /* a crack that is only a line so far: the fuse of the shadow has reached the foot, from there it climbs and branches */
  if (uTryb.w > 0.0 && !rysa) {
    float y = vO.y, x = dot(vO, uPrzez), c = textureLod(uLinia, vec2((y + 0.3)/3.6, 0.5), 0.0).r, za0 = mix(uTryb.z - y, y - uTryb.z, uZGory), w = uTryb.w*smoothstep(0.0, 0.3, za0)*(0.45 + 0.8*szum3(vO*8.3)), k = 0.0; // uZGory 1: the line runs from the top down, as stone breaks; 0: it climbs from the foot
    for (int i = 0; i < 5*uJeden; i++) {
      float y0 = i == 1 ? 2.36 : i == 2 ? 1.98 : i == 3 ? 1.12 : 0.62, dl = i == 1 ? 0.34 : i == 2 ? 0.26 : i == 3 ? 0.30 : 0.22, st = i == 1 ? 0.55 : i == 2 ? -0.75 : i == 3 ? 0.5 : -0.6, tt = (y0 - y)/dl;
      float gz = i == 0 ? c : textureLod(uLinia, vec2((y0 + 0.3)/3.6, 0.5), 0.0).r + st*(y0 - y) + 0.02*sin(y*31.0 + float(i)), sz1 = i == 0 ? w : tt > 0.0 && tt < 1.0 ? 0.6*uTryb.w*(1.0 - tt)*mix(smoothstep(y0 - 0.1, y0 + 0.5, uTryb.z), smoothstep(y0 + 0.1, y0 - 0.5, uTryb.z), uZGory)*step(0.0, za0) : 0.0;
      k = max(k, clamp((sz1 - abs(x - gz))/px + 0.5, 0.0, 1.0)*min(1.0, 2.0*sz1/px));
    }
    k *= step(0.0, dot(pl, uKu)); { float za = za0, ob = step(0.0, dot(pl, uKu))*smoothstep(-0.04, 0.02, za)*mix(smoothstep(3.75, 3.35, uTryb.z), smoothstep(-0.3, 0.1, uTryb.z), uZGory); float rim = step(1e-5, w)*smoothstep(0.9*w, 1.2*w, x - c)*smoothstep(1.9*w, 1.4*w, x - c); wlos = uZGory*k; lont = ob*(k*mix(0.35 + 2.2*exp(-max(za, 0.0)*1.1), 0.5*exp(-max(za, 0.0)*9.0), uZGory) + mix(0.055*exp(-abs(x - c)*26.0)*exp(-abs(za)*3.2), 0.014*rim, uZGory)); } // from the top: one bright rim beside the dark core, as a fresh chip on a honed face, and a short glint at the tip m.alb *= 1.0 - 0.9*k; m.ao *= 1.0 - 0.9*k; E *= 1.0 - 0.9*k; m.f0 *= 1.0 - 0.9*k;
  }
  m.n = normalize(M*n); if (dot(m.n, v) < 0.02) m.n = normalize(m.n + v*(0.03 - dot(m.n, v))); vec3 g = normalize(M*nm), w = (uM*vec4(q, 1.0)).xyz; float cn = uTryb.x < 0.5 && dot(m.n, normalize(uL.xyz - w)) > -0.5 ? lampa(w + g*0.0025) : 1.0; // where the lamp cannot reach, nobody asks for its shadow
  vec3 k = oswietl(m, w, v, g, cn, E, roz);
  k *= 1.0 - 0.8*wlos; k += vec3(1.0, 0.96, 0.86)*lont; // the hairline from the top is a dark line: the honed face mirrors the room, so its albedo alone would not show it
  if (nf.w > 0.0) { vec3 nn = normalize(M*nf.xyz), L = uL.xyz - w; float d2 = dot(L, L), z1 = 0.36; L /= sqrt(d2); k += min(uLk*cn*uL.w/d2*polysk(nn, v, L, clamp(dot(nn, v), 0.1, 1.0), z1*z1*z1*z1, uMika.w, 0.0), vec3(1.2))*nf.w*(rysa ? gas*smoothstep(0.02, 0.09, vG.y)*0.5 : 1.0); }
  if (szlif && px < 0.0026) {
    float bl = smoothstep(0.0026, 0.0012, px), b2 = smoothstep(0.0012, 0.0005, px), m1 = szum3(q*vec3(610.0, 520.0, 610.0)), m2 = szum3(q*vec3(250.0, 215.0, 250.0) + 3.0), m3 = szum3(q*33.0 + 7.0), ig = smoothstep(0.62, 0.8, szum3(vec3(q.x*260.0 + q.y*330.0, q.y*260.0 - q.x*330.0, q.z*130.0))); // plagioclase: pale needles; olivine and ore: dark spots
    float mi = mix(1.0, 0.74 + 0.20*m2 + 0.3*m3, bl)*mix(1.0, 0.84 + 0.26*m1 + 0.16*ig, b2); k *= mi; k += uSzpara*vec3(0.95, 1.0, 1.06)*0.030*exp(-abs(bok)*4.5)*mi*smoothstep(0.1, 0.9, vO.y)*smoothstep(0.0, 0.6, uTryb.y); // the light of the inside spills over the lip
  }
  if (rysa) { // light that stands in the gap comes from behind: it rakes over the crests, the hollows stay black. How much of it the slot lets in: its width against the way to the far side
    vec3 lg = vec3(0.5, 1.5, -2.35) - w; lg = normalize(lg); vec3 nn = normalize(M*mix(n0, n, 0.5)); float co = dot(nn, lg), al = m.sz*m.sz, om = min(max(vG.y, 0.0)/max(dot(vO, uKu) + 0.45, 0.05), 0.9)*smoothstep(0.1*dl, mix(0.25, 0.6, dl), co);
    // The break itself, where the room is seen through the stone: a fresh grey face. The light of the room comes in from behind and from above, rakes over the grain
    // and is used up on the way to the eye: bright at the far rim, dark at the lips. tb: the way from the far rim; ws: how wide the slot is against that way
    float tb = max(dot(vO, uKu) + 0.45, 0.0), g2 = max(vG.y, 0.0), ws = exp(-tb/uZlom.x), gr = (0.55 + 0.9*szum3(q*vec3(95.0, 70.0, 95.0)))*(0.7 + 0.6*szum3(q*vec3(23.0, 15.0, 23.0) + 5.0)), zb = max(co*0.8 + 0.2, 0.0);
    vec3 zl = vec3(1.08, 1.0, 0.9)*uSzpara*uZlom.y*m.alb*gr*smoothstep(0.004, 0.03, g2)*((ws + 0.03)*(0.16 + zb*zb*2.0) + 0.5*exp(-tb/0.03) + 0.8*exp(-max(vO.y, 0.0)/0.2)*(0.35 + 0.65*ws))*(1.0 - uTryb.y);
    k = (k + zl + uSzpara*om*(m.alb*3.0*max(co, 0.0) + uZlom.z*polysk(nn, v, lg, clamp(dot(nn, v), 0.02, 1.0), min(al*al + 0.1, 1.0), m.f0, roz)))*gas;
  }
  o = wyjscie(jakKadr(k + uMgla)); // uMgla: what the bright gallery around spills over the black stone in the lens
}`;

/* ---------- the shadow that remembers: one picture of the whole stone as its own lamp sees it, made once ---------- */
export const VS_MASKA = `${NAGLOWEK}
layout(location=0) in vec3 aP; uniform vec3 uLs, uSn, uSu; uniform vec4 uMo; // lamp, direction to it in plan, axis across; window: middle u, y, half sizes
void main(){
  // Thrown from the lamp onto a slide through the middle of the stone
  float ls = dot(uLs, uSn), q = dot(aP, uSn), w = ls - q; vec3 p = aP*ls - uLs*q;
  gl_Position = vec4((dot(p, uSu) - uMo.x*w)/uMo.z, (p.y - uMo.y*w)/uMo.w, 0.0, w);
}`;
export const FS_MASKA = `${NAGLOWEK}out vec4 o; void main(){ o = vec4(1.0); }`;

/* ---------- floor and wall ---------- */
// One text, three programs. SALA: the room with the late shadow and what it knows. ODBITKA: that shadow alone, as it lies on the wall, printed into a picture
// once. ARKUSZ: the room while the print, cut into five bands, becomes the rules of the report and the wall becomes the page.
const SALA = `${TON}${DOM}${ODBITKA}
uniform int uJeden; uniform vec3 uOko; uniform mat3 uPromien; in vec2 v; out vec4 o;
uniform vec4 uSala; uniform vec2 uSila, uPolyskP; uniform vec3 uBarwa; // how much of the late shadow is there, light of the room; its density on the floor, on the wall; mirror and roughness of the floor
uniform vec3 uLs, uSn, uSu; uniform vec4 uMo, uObr; uniform float uKatS; // late lamp (in the space of the slide), slide; the stone is turned towards the viewer: 2x2; radius of the lamp
uniform sampler2D uMaska, uLinia; uniform vec4 uRozw; uniform vec4 uWrab; uniform float uUskok; // parting: left, right, their turns; how far the right part has slipped down; notch: half width, lowest point, length, -
uniform vec4 uStopy[8]; // feet of both parts: edges a.xz b.xz
vec3 naSlajdzie = vec3(0.0); // where the late lamp's ray through this place crosses the slide, and how soft an edge is there
float maska(vec2 q, float lod, float r){
  // Soft edge: five looks into a blurred picture instead of one
  vec2 t = (q - uMo.xy)/uMo.zw*0.5 + 0.5, d = r/uMo.zw*0.5;
  return 0.28*textureLod(uMaska, t, lod).r + 0.18*(textureLod(uMaska, t + d*vec2(0.9, 0.35), lod).r + textureLod(uMaska, t + d*vec2(-0.35, 0.9), lod).r + textureLod(uMaska, t + d*vec2(-0.9, -0.35), lod).r + textureLod(uMaska, t + d*vec2(0.35, -0.9), lod).r);
}
float linia(float y){ return -textureLod(uLinia, vec2((y + 0.3)/3.6, 0.5), 0.0).r; }
float polowa(float d, float p){ return smoothstep(-p, p, d); }
// The notch: it belongs to the shadow alone, and it stays there while the split is still thinner than the notch
float wrab(vec2 s, float pl){
  float w = uWrab.x*pow(clamp((s.y - uWrab.y)/uWrab.z, 0.0, 1.0), uWrab.w), d = s.x - linia(s.y);
  return w > 0.0 ? 1.0 - polowa(d + w, pl)*(1.0 - polowa(d - w, pl)) : 1.0;
}
// Share of the late lamp that does not reach q. It asks the picture of the whole stone and the line, never the parts: that is its memory.
float pozny(vec3 q, float px){
  vec3 p = vec3(uObr.xy*q.x + uObr.zw*q.z, q.y).xzy, L = uLs - p; float dl = dot(L, uSn), t = -dot(p, uSn)/dl;
  if (dl <= 0.0 || t >= 1.0) return 0.0;
  vec3 r = p + L*t; vec2 s = vec2(dot(r, uSu), r.y); float pl = uKatS*max(t, 0.0) + px*0.55*(1.0 - max(t, 0.0)) + 0.0006, lod = max(0.0, log2(pl*600.0)); naSlajdzie = vec3(s, pl);
  if (uRozw.x + uRozw.y > 0.0 || uUskok != 0.0) {
    float a = 0.0;
    for (int i = 0; i < 2*uJeden; i++) {
      float zn = i == 0 ? -1.0 : 1.0, k = i == 0 ? uRozw.z : -uRozw.w, u = s.x - zn*(i == 0 ? uRozw.x : uRozw.y), c = cos(k), d = sin(k);
      float yy = s.y + (i == 0 ? 0.0 : uUskok); vec2 z = vec2(c*u - d*yy, d*u + c*yy);
      a += maska(z, lod, pl)*polowa(-zn*(linia(z.y) - z.x), pl)*smoothstep(-0.004, 0.004, s.y); // what slips below the floor is gone
    }
    a = min(a, 1.0);
    return a*wrab(s, pl);
  }
  return maska(s, lod, pl)*wrab(s, pl);
}
#ifdef ARKUSZ
uniform sampler2D uOdbitka, uSzpara; uniform vec4 uPas[5], uZrodlo[5], uStan[5], uPapier; uniform float uKlin[5], uKryje; uniform vec3 uTusz; // the print and where its split opens (left, right, over the height);
// bands on the screen: left, right, middle, half thickness; the piece of the print: left, right, middle, half height; split closed, blur along the band, share of ink, slant; how much thicker the end at the stone is; how much of them is left when the page draws the same lines itself; paper and where on the screen it begins; ink. uSala.w: how far the paper has come, uSala.z: 1 the sheet itself
// The shadow cut along its own outline. x: shade, y: how much of it is ink already
vec2 pasma(vec2 p){
  vec2 o = vec2(0.0);
  for (int i = 0; i < 5*uJeden; i++) {
    vec4 a = uPas[i], z = uZrodlo[i], t = uStan[i]; float sz = a.y - a.x, u = (p.x - a.x)/sz, h = a.w*(1.0 + uKlin[i]*(u*2.0 - 1.0)), dy = p.y - a.z - t.w*(0.5 - u); if (abs(dy) > h + 1.0 || abs(u - 0.5) > 0.51) continue;
    float ys = z.z + clamp(dy/h, -1.0, 1.0)*z.w, lod = max(0.0, log2(z.w*float(textureSize(uOdbitka, 0).y)/h)), m = 0.0;
    vec2 e = textureLod(uSzpara, vec2(ys, 0.5), 0.0).rg + vec2(-0.012, 0.012)*smoothstep(0.0, 0.3, t.x); float W = max(e.y - e.x, 1e-4), x = z.x + clamp(u, 0.0, 1.0)*(z.y - z.x - t.x*W), g = (1.0 - t.x)*W; // the two halves slide together
    for (int k = 0; k < 5*uJeden; k++) { float q = x + (float(k) - 2.0)*0.5*t.y; m += textureLod(uOdbitka, vec2(q < e.x ? q : q < e.x + g ? e.x + (q - e.x)*W/g : q + t.x*W, ys), lod + 3.0*smoothstep(0.0, 0.1, t.y)).r*(k == 2 ? 0.28 : 0.18); }
    m = mix(m, smoothstep(0.0, 0.25, m), smoothstep(0.02, 0.12, t.y)); // as it gets thin its holes and frayed ends run together
    m *= uKryje*clamp(h + 0.5 - abs(dy), 0.0, 1.0)*clamp(u*sz + 0.5, 0.0, 1.0)*clamp((1.0 - u)*sz + 0.5, 0.0, 1.0); if (m > o.x) o = vec2(m, t.z);
  }
  return o;
}
#else
${GLSL_POKOJE}
// The shadow with what it knows: where light stands in its places it comes through, and where the fuse burns
float wie(vec3 q, float px){
  float s = pozny(q, px); if (s < 0.004 || uWieO.w < 0.5) return s;
  vec3 g = naSlajdzie; vec2 d = vec2(g.x - linia(uBlysk.z), g.y - uBlysk.z); float j = max(przeswit(g.xy, max(g.z*0.35, 0.003), dFdx(g.xy), dFdy(g.xy)), uBlysk.w*exp(-length(d*vec2(1.0, 0.55))*38.0));
  return clamp(s*uWieO.w*(1.0 - 0.94*j), 0.0, 1.12);
}
#endif
#ifdef ODBITKA
uniform vec4 uWycinek; // the piece of the wall: left, foot, width, height
void main(){ vec3 q = vec3(uWycinek.xy + v*uWycinek.zw, uScianaZ); o = vec4(wie(q, length(uWycinek.zw/vec2(textureSize(uMaska, 0)))*0.5), 0.0, 0.0, 1.0); }
#else
void main(){
  vec3 d = uPromien*vec3(v*2.0 - 1.0, 1.0); float tp = d.y < -1e-5 ? -uOko.y/d.y : 1e6, ts = d.z < -1e-5 ? (uScianaZ - uOko.z)/d.z : 1e6, t = min(tp, ts); vec3 c = otoczenie(normalize(d));
#ifdef ARKUSZ
  vec2 pas = pasma(vec2(gl_FragCoord.x, gl_FragCoord.y));
#endif
  if (t < 1e5) {
    vec3 q = uOko + d*t; float px = min(length(fwidth(q))*0.5, 0.2), s = 0.0;
#ifdef ARKUSZ
    if (ts >= tp && uSala.x > 0.0) s = pozny(q, px)*uSala.x;
#else
    if (uSala.x > 0.0) s = wie(q, px)*uSala.x;
#endif
    if (ts < tp) c = zeSciany(q.xy)*(1.0 - s*uSila.y*uBarwa);
    else {
      float nv = -normalize(d).y; c = zPodlogi(q.xz, nv);
      /* polished a little: the wall stands in the floor, and the stone in its own dark reflection */
      float mn = 9.0, mx = -9.0, od = 9.0, dk2 = -9.0; vec2 dk = normalize(d.xz), pk = vec2(-dk.y, dk.x);
      for (int i = 0; i < 8*uJeden; i++) { vec2 b = uStopy[i].xy - q.xz; float a = dot(b, pk); mn = min(mn, a); mx = max(mx, a); a = dot(b, dk); od = min(od, a); dk2 = max(dk2, a); } // nearest and farthest foot along the look: while one is still beyond, the stone stands in the mirror
      float da = max(od, 0.0), m = 0.012 + 0.2*da, lu = smoothstep(mn - m, mn + m, 0.0)*smoothstep(mx + m, mx - m, 0.0)*step(0.0, dk2)*exp(-da*0.08), k2 = 1.0 - uPolyskP.y, e2 = min(k2*k2, exp2(-9.28*nv))*k2 + uPolyskP.y*-0.0275 + 0.0425;
      vec2 e = vec2(-1.04, 1.04)*e2 + uPolyskP.y*vec2(-0.572, 0.022) + vec2(1.04, -0.04); float t2 = d.z < -1e-4 ? (uScianaZ - q.z)/d.z : 9.0; vec3 w = q + vec3(d.x, -d.y, d.z)*t2; c += zeSciany(w.xy)*(1.0 - uSala.x*uSila.y*(uSala.x > 0.0 ? pozny(w, px + 0.25*length(w - q)) : 0.0))*(uPolyskP.x*e.x + e.y)*(1.0 - 0.96*lu); // and the late shadow on it
      // beside the wall: the coarse net of the room is a little too light there, and the shaded wall gives the shaded floor less; both measured on the sculptor's picture
      float dz = q.z - uScianaZ; c *= (1.0 - s*uSila.x*uBarwa)*(1.0 - 0.078*exp(-dz*dz*0.35))*(1.0 - 0.17*s*exp(-dz*2.0));
    }
  }
#ifdef ARKUSZ
  if (uSala.z > 0.5) { vec3 k = mix(uPapier.rgb*(1.0 - pas.x*0.15), uTusz, pas.x*pas.y); o = vec4(uWyj.y > 0.5 ? k : zmyl(k), 1.0); return; } // the sheet in front of the stone
  c *= 1.0 - pas.x*(1.0 - pas.y)*uSila.y*uBarwa; vec3 k = ton(jakKadr(c*uSala.y));
  // the room becomes the page: its lower edge first, where the next section begins. What the stone takes of the light lies on the paper as it lay on the floor
  float wy = max(v.y - uPapier.w, 0.0)/(1.0 - uPapier.w), il = uSala.w*smoothstep(0.62*uSala.w + 0.02, 0.0, wy - 0.06*uSala.w); k = mix(k, uPapier.rgb*mix(1.0, clamp(dot(k, vec3(0.3333))/0.93, 0.0, 1.0), 0.85*smoothstep(0.0, 0.1, wy)), il);
  k = mix(k, uTusz, pas.x*pas.y); o = vec4(uWyj.y > 0.5 ? k : zmyl(k), 1.0);
#else
  o = wyjscie(jakKadr(c*uSala.y));
#endif
}
#endif`;
export const FS_SALA = `${NAGLOWEK}${SALA}`;
export const FS_ODBITKA = `${NAGLOWEK}#define ODBITKA
${SALA}`;
export const FS_ARKUSZ = `${NAGLOWEK}#define ARKUSZ
${SALA}`;

/* ---------- small things in the room ---------- */
// What falls out of the crack when it breaks: crumbs and a little dust, 0..1 of their fall. No buffer: every one is made from its number.
export const VS_OKRUCHY = `${NAGLOWEK}
uniform mat4 uPV; uniform sampler2D uLinia; uniform vec3 uPrzez, uKu, uOko; uniform vec4 uOkr; out vec4 vK; // share of the fall, width of the gap, pixels per metre at one metre, -
float h(float n){ return fract(sin(n*127.1 + 3.7)*43758.5453); }
void main(){
  float i = float(gl_VertexID); bool pyl = gl_VertexID < 30; float a = h(i), b = h(i + 0.3), c = h(i + 0.7), d = h(i + 1.3), t = clamp((uOkr.x - a*0.3)/0.7, 0.0, 1.0), T = t*1.05, y0 = pyl ? 0.5 + 2.2*b : 0.2 + 2.6*b;
  vec2 l = textureLod(uLinia, vec2((y0 + 0.3)/3.6, 0.5), 0.0).rg; float y = max(y0 - (pyl ? 0.45*T : 4.9*T*T), 0.004);
  vec3 p = uPrzez*(l.x + uOkr.y*c + (c - 0.45)*(pyl ? 0.30 : 0.16)*T) + vec3(0.0, y, 0.0) + uKu*(l.y + 0.045 + (pyl ? 0.14 : 0.32)*d*T);
  float r = pyl ? 0.05 + 0.11*T*(0.5 + d) : mix(0.0014, 0.0075, pow(h(i + 2.1), 4.0)), px = 2.0*r*uOkr.z/max(dot(uOko - p, uKu), 0.05);
  vK = vec4(pyl ? 1.0 : 0.0, (pyl ? 0.055*(1.0 - t)*smoothstep(0.0, 0.12, t) : min(1.0, px)*(1.0 - smoothstep(0.8, 1.0, uOkr.x)))*step(1e-4, t), h(i + 4.0), 0.0);
  gl_PointSize = max(px, 1.0); gl_Position = uPV*vec4(p, 1.0);
}`;
export const FS_OKRUCHY = `${NAGLOWEK}${TON}
in vec4 vK; out vec4 o;
void main(){ vec2 d = gl_PointCoord*2.0 - 1.0; float r = dot(d, d); if (r > 1.0) discard; vec3 c = vK.x > 0.5 ? vec3(0.62, 0.59, 0.54) : vec3(0.045, 0.045, 0.044)*(0.5 + vK.z) + 0.075*max(0.0, 0.6*d.x - 0.5*d.y); o = vec4(wyjscie(c).rgb, vK.y*(vK.x > 0.5 ? (1.0 - r)*(1.0 - r) : 1.0)); }`;
// One grain: a lump lit like the stone, and the spot of shade it carries along
export const VS_PYLEK = `${NAGLOWEK}
uniform mat4 uPV; uniform vec4 uPyl, uPylN; uniform vec2 uPx; uniform vec3 uOko; flat out float vC; // place, radius; normal of what it rolls on, 1 = it touches; pixels per metre at one metre, 1 = the shade
void main(){ vC = uPx.y; vec3 p = uPyl.xyz - (vC > 0.5 ? uPylN.xyz*uPyl.w*0.95 : vec3(0.0)); gl_Position = uPV*vec4(p, 1.0); gl_Position.z -= 0.0006*gl_Position.w; gl_PointSize = 2.0*uPyl.w*(vC > 0.5 ? 1.9 : 1.15)*uPx.x/max(distance(uOko, p), 0.02); }`;
export const FS_PYLEK = `${NAGLOWEK}uniform int uJeden;
${TON}${SZUM3}
flat in float vC; out vec4 o; uniform vec4 uL, uPylN; uniform vec3 uLk, uPyl3, uOsX, uOsY, uOsZ; uniform float uObrotZ;
void main(){
  vec2 d = gl_PointCoord*2.0 - 1.0; d.y = -d.y;
  if (vC > 0.5) { float r = length(d*vec2(1.0, 1.5)); o = vec4(0.012, 0.011, 0.010, 0.75*uPylN.w*smoothstep(1.0, 0.25, r)); return; }
  float c = cos(uObrotZ), s = sin(uObrotZ); vec2 q = vec2(c*d.x - s*d.y, s*d.x + c*d.y); float b = 0.80 + 0.2*szum3(vec3(q*1.9 + 4.0, 2.0)) - 0.10*abs(q.x), r = length(d)/b; if (r > 1.0) discard;
  vec3 n = normalize(vec3(d/b, sqrt(1.0 - r*r))), g = normalize(n + 0.55*vec3(sz(vec3(q*4.0, 7.0)).xy, 0.0)), w = uOsX*g.x + uOsY*g.y + uOsZ*g.z; vec3 L = normalize(uL.xyz - uPyl3);
  o = wyjscie(vec3(0.66, 0.64, 0.60)*(0.6 + 0.5*szum3(vec3(q*9.0, 1.0)))*(uLk*max(dot(w, L), 0.0)/3.14 + 0.32*(0.5 + 0.5*w.y) + 0.04));
}`;
/* ---------- sum of the samples ---------- */
export const FS_DODAJ = `${NAGLOWEK}uniform sampler2D uT; out vec4 o; void main(){ o = vec4(texelFetch(uT, ivec2(gl_FragCoord.xy), 0).rgb, 1.0); }`;
export const FS_POKAZ = `${NAGLOWEK}${TON}
uniform sampler2D uT, uPoprz; uniform float uWaga; uniform vec2 uCzesc; out vec4 o; // sum of the samples; the last frame of motion and which corner of its picture it fills
// The smaller picture stretched with a Catmull-Rom filter in nine looks: edges keep their bite. At full size every point is taken as it is
vec3 ruch(){
  if (uCzesc.x > 0.999) return texelFetch(uPoprz, ivec2(gl_FragCoord.xy), 0).rgb;
  vec2 R = vec2(textureSize(uPoprz, 0)), p = gl_FragCoord.xy*uCzesc, c = floor(p - 0.5) + 0.5, f = p - c, a = f*(-0.5 + f*(1.0 - 0.5*f)), b = 1.0 + f*f*(-2.5 + 1.5*f), d = f*(0.5 + f*(2.0 - 1.5*f)), e = f*f*(-0.5 + 0.5*f), s = b + d, g = R*uCzesc - 0.5;
  vec3 X = vec3(c.x - 1.0, c.x + d.x/s.x, c.x + 2.0), Y = vec3(c.y - 1.0, c.y + d.y/s.y, c.y + 2.0), U = vec3(a.x, s.x, e.x), V = vec3(a.y, s.y, e.y), k = vec3(0.0);
  for (int j = 0; j < 3; j++) for (int i = 0; i < 3; i++) k += U[i]*V[j]*textureLod(uPoprz, clamp(vec2(X[i], Y[j]), vec2(0.5), g)/R, 0.0).rgb;
  return clamp(k, 0.0, 1.0);
}
void main(){
  vec3 c = vec3(0.0); if (uWaga > 0.0) { vec4 s = texelFetch(uT, ivec2(gl_FragCoord.xy), 0); c = s.rgb/max(s.a, 1.0); }
  if (uWaga < 1.0) c = mix(ruch(), c, uWaga);
  o = vec4(zmyl(c), 1.0);
}`;

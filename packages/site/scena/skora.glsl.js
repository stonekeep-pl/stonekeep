// The skin of the stone: it comes as grey planes in four pictures (made by wypiek/), is put together on the card and gets its smaller levels here.
import { SPADEK } from './dom.glsl.js';
import { NAGLOWEK } from './naglowek.js';

const N = NAGLOWEK;
// Sheet a: slopes along the two axes of the chart, side by side. Sheet b: height, openness | tone, light of the room; under them its red and blue.
/** Slope and height; tone, and how much slope the smaller levels could not show (nothing yet). */
export const FS_ROZPAKUJ = `${N}uniform sampler2D uA, uB; layout(location=0) out vec4 o0; layout(location=1) out vec4 o1;
void main(){ ivec2 c = ivec2(gl_FragCoord.xy); float R = float(textureSize(uA, 0).y), h = float(textureSize(uB, 0).y); vec2 u = clamp(gl_FragCoord.xy/R, 0.5/R, 1.0 - 1.0/R)*vec2(0.5, R*0.5/h); o0 = vec4(texelFetch(uA, c, 0).r, texelFetch(uA, c + ivec2(int(R), 0), 0).r, textureLod(uB, u, 0.0).r, 1.0); o1 = vec4(textureLod(uB, u + vec2(0.0, R*0.5/h), 0.0).r, 0.0, 0.0, 1.0); }`;
/** Light of the room and openness. */
export const FS_ROZPAKUJ_SWIATLO = `${N}uniform sampler2D uB; out vec4 o;
void main(){ ivec2 c = ivec2(gl_FragCoord.xy), w = textureSize(uB, 0); int r = w.x/2; vec2 q = vec2(r/4), p = clamp(gl_FragCoord.xy/4.0, vec2(0.5), q - 0.5), s = vec2(w); float g = texelFetch(uB, c + r, 0).r; o = vec4(g + textureLod(uB, (p + vec2(0.0, w.x))/s, 0.0).r - 0.5, g, g + textureLod(uB, (p + vec2(q.x, w.x))/s, 0.0).r - 0.5, texelFetch(uB, c + ivec2(r, 0), 0).r); }`;
/** The next smaller level. Slopes that no longer fit into it stay as roughness, so a distant break does not turn smooth. */
export const FS_MNIEJ = `${N}${SPADEK}uniform sampler2D uT0, uT1; layout(location=0) out vec4 o0; layout(location=1) out vec4 o1;
void main(){
  ivec2 c = ivec2(gl_FragCoord.xy)*2, R = textureSize(uT0, 0) - 1; vec3 n = vec3(0.0); float h = 0.0, t = 0.0, al = 0.0;
  for (int i = 0; i < 4; i++) { ivec2 q = min(c + ivec2(i & 1, i >> 1), R); vec4 x = texelFetch(uT0, q, 0), y = texelFetch(uT1, q, 0); n += spadek(x.xy); h += x.z; t += y.r; al += y.g*y.g; }
  float l = min(length(n)*0.25, 1.0); o0 = vec4(normalize(n).xy*0.5 + 0.5, h*0.25, 1.0); o1 = vec4(t*0.25, sqrt(min(al*0.25 + 4.0*(1.0 - l*l)/(l*(3.0 - l*l)), 1.0)), 0.0, 1.0);
}`;
// Depth of the stone with its relief: every shadow map sees the true surface, not the mesh
export const VS_RELIEF = `${N}
layout(location=0) in vec3 aP; layout(location=1) in vec4 aN; layout(location=2) in vec2 aU; uniform mat4 uPVM; uniform float uMaxH; out vec2 vU; out vec4 vQ, vK;
void main(){ vU = aU; vQ = uPVM*vec4(aP, 1.0); vK = uPVM*vec4(normalize(aN.xyz*2.0 - 1.0)*uMaxH, 0.0); gl_Position = vQ; }`;
export const FS_RELIEF = `${N}in vec2 vU; in vec4 vQ, vK; uniform sampler2D uT0; void main(){ vec4 q = vQ + vK*(textureLod(uT0, vU, 0.0).b*2.0 - 1.0); gl_FragDepth = q.z/q.w*0.5 + 0.5; }`;
/**
 * Fine grain of the break, the same cleavage as the sculptor's own crystals under 6 mm: heights on a lattice of tetrahedra joined by flat faces, here on a
 * tile of 31.6 cm that repeats. rg: slope, b: its mean square, so that the smaller levels know how rough it was; made once on the card.
 */
export const FS_KRYSZTAL = `${N}uniform int uJeden; uniform float uBok; out vec4 o;
float los(ivec3 c, int n){ c = ((c % n) + n) % n; uint h = uint(c.x)*0x9e3779b1u ^ uint(c.y)*0x85ebca6bu ^ uint(c.z)*0xc2b2ae35u ^ uint(n); h = (h ^ (h >> 15))*0x2c1b3c6du; h = (h ^ (h >> 12))*0x297a2d39u; return float((h ^ (h >> 15)) & 0xffffu)/65535.0; }
float plytki(vec3 p, int n){
  p += dot(p, vec3(1.0/3.0)); vec3 s = floor(p), f = p - s; ivec3 X = ivec3(s), g = f.x >= f.y ? (f.x >= f.z ? ivec3(1, 0, 0) : ivec3(0, 0, 1)) : (f.y >= f.z ? ivec3(0, 1, 0) : ivec3(0, 0, 1)), m = f.x < f.y ? (f.x < f.z ? ivec3(1, 0, 0) : ivec3(0, 0, 1)) : (f.y < f.z ? ivec3(0, 1, 0) : ivec3(0, 0, 1));
  float hi = max(f.x, max(f.y, f.z)), lo = min(f.x, min(f.y, f.z)), mi = f.x + f.y + f.z - hi - lo, o = -0.5; for (int k = 0; k < 4*uJeden; k++) { ivec3 e = k == 0 ? ivec3(0) : k == 1 ? g : k == 2 ? 1 - m : ivec3(1); o += (k == 0 ? 1.0 - hi : k == 1 ? hi - mi : k == 2 ? mi - lo : lo)*los(X + e, n); } return o;
}
void main(){
  vec2 s = vec2(0.0), u = gl_FragCoord.xy/uBok; float d = 1.0/uBok;
  for (int i = 0; i < 3*uJeden; i++) { int n = i == 0 ? 17 : i == 1 ? 42 : 105; if (i == 2 && uBok < 1000.0) continue; float c = float(3*n); mat2 M = i == 1 ? mat2(0, 1, -1, 0) : mat2(1, 0, 0, 1); vec3 h; for (int j = 0; j < 3*uJeden; j++) h[j] = plytki(vec3(M*(u + (j == 1 ? vec2(d, 0) : j == 2 ? vec2(0, d) : vec2(0)))*c, 0.0), n); s -= 0.22*(h.yz - h.x)/(d*c); }
  o = vec4(clamp(s*0.5 + 0.5, 0.0, 1.0), min(dot(s, s), 1.0), 1.0);
}`;
/** The fine contact of the stone with the floor, taken out of its sheet. */
export const FS_STOPA = `${N}uniform sampler2D uB; out vec4 o; void main(){ ivec2 w = textureSize(uB, 0), c = ivec2(gl_FragCoord.xy); int m = w.x/8; o = vec4(texelFetch(uB, c + ivec2(2*m, w.x), 0).r, texelFetch(uB, c + ivec2(3*m, w.x), 0).r, 0.0, 1.0); }`;

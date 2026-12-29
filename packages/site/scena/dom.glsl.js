/** The sculptor's room: what a ray sees that leaves the stone. */
export const DOM = `
uniform sampler2D uDom, uKont, uStopa; uniform vec4 uTlo[4], uKontR, uDomR, uStopaR; uniform float uScianaZ, uKontZ; // light that leaves the wall (upper half of the picture) and the matt floor (a: share that came by way of other walls); what the stone leaves of the floor's light around its foot; ceiling, hall, right, left; half side of that picture, how far the parts have gone left and right, where the split meets the floor; depth of the wall, how far before the foot that picture has its middle; room: left end, width, depth of the floor; the fine picture of the foot: half side, middle across, middle in depth
vec3 zeSciany(vec2 q){ vec2 t = clamp(vec2((q.x - uDomR.x)/uDomR.y, sqrt(max(q.y, 0.0)/6.0)), vec2(0.004, 0.008), vec2(0.996, 0.992)); return textureLod(uDom, vec2(t.x, t.y*0.5), 0.0).rgb; }
// What the standing stone leaves of the floor's light: of the light that comes straight, of the light by way of other walls. Each part carries its own
// piece of that darkness; in the open gap light comes down. Wide picture, and close to the foot a fine one
vec2 kontakt(vec2 q){
  float x = q.x - uKontR.w, a = clamp(-x, -uKontR.z, uKontR.y); q.x += a; vec2 t = (q + vec2(0.0, -uKontZ))/uKontR.x*0.5 + 0.5, k = abs(t - 0.5)*2.0, s = (q - uStopaR.yz)/uStopaR.x*0.5 + 0.5, f = abs(s - 0.5)*2.0;
  vec2 c = mix(textureLod(uKont, t, 0.0).rg*1.0625, vec2(1.0), smoothstep(0.7, 1.0, max(k.x, k.y))); return mix(textureLod(uStopa, s, 0.0).rg*1.0625, c, smoothstep(0.75, 1.0, max(f.x, f.y)));
}
// The floor as it is seen at an angle (nv: cosine to its normal): its polish takes part of the light away that came by way of other walls
vec3 zPodlogi(vec2 q, float nv){
  vec2 t = clamp(vec2((q.x - uDomR.x)/uDomR.y, sqrt(max(q.y - uScianaZ, 0.0)/uDomR.z)), vec2(0.004, 0.008), vec2(0.996, 0.992)), s = kontakt(q); vec4 c = textureLod(uDom, vec2(t.x, 0.5 + t.y*0.5), 0.0); float k = 1.0 - clamp(nv, 0.0, 1.0), k2 = k*k; return c.rgb*((1.0 - c.a)*s.x + c.a*s.y*(1.0 - (0.03 + 0.97*k2*k2*k)));
}
vec3 otoczenie(vec3 d){ vec3 c = mix(uTlo[1].rgb, uTlo[3].rgb, smoothstep(0.1, 0.9, -d.x)); c = mix(c, uTlo[2].rgb, smoothstep(0.1, 0.9, d.x)); return mix(c, uTlo[0].rgb, smoothstep(-0.05, 0.75, d.y)); }
`;
/** The late shadow as the stone itself feels it: the wall and the floor that light it lie partly in the shade. One soft look at the picture of the whole stone. */
export const CIEN_GRUBO = `
uniform sampler2D uMaska; uniform vec3 uLs, uSn, uSu; uniform vec4 uMo, uObr; uniform vec2 uSila;
float wCieniu(vec3 q){ vec3 p = vec3(uObr.xy*q.x + uObr.zw*q.z, q.y).xzy, L = uLs - p; float dl = dot(L, uSn), t = -dot(p, uSn)/dl; if (dl <= 0.0 || t >= 1.0) return 0.0; vec3 r = p + L*t; return textureLod(uMaska, (vec2(dot(r, uSu), r.y) - uMo.xy)/uMo.zw*0.5 + 0.5, 2.5).r; }
`;
/** Frame of a chart: rows along u, along v, outwards. Slopes of the skin are kept in it: a fold-out of the whole sphere has a seam, a chart has none. */
export const RAMA = `
mat3 rama(uint p){ int k = int(p >> 30); vec3 a = (vec3(p & 1023u, (p >> 10) & 1023u, (p >> 20) & 1023u)/1023.0 - 0.5)*1.41421356; float d = sqrt(max(1.0 - dot(a, a), 0.0)); vec4 q = k == 0 ? vec4(d, a) : k == 1 ? vec4(a.x, d, a.yz) : k == 2 ? vec4(a.xy, d, a.z) : vec4(a, d); vec3 u = 2.0*q.xyz; return mat3(1.0 - u.y*q.y - u.z*q.z, u.x*q.y + u.z*q.w, u.x*q.z - u.y*q.w, u.x*q.y - u.z*q.w, 1.0 - u.x*q.x - u.z*q.z, u.y*q.z + u.x*q.w, u.x*q.z + u.y*q.w, u.y*q.z - u.x*q.w, 1.0 - u.x*q.x - u.y*q.y); }
`;
export const SPADEK = `vec3 spadek(vec2 e){ vec2 s = e*2.0 - 1.0; return vec3(s, sqrt(max(1.0 - dot(s, s), 0.0025))); }
`;

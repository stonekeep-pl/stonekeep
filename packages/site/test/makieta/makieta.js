// Test fixture: the smallest page script that honours the V2 contract (see selektory.mjs). It draws a flat
// monolith with WebGL2 so that the scenarios have something real to measure. It is NOT the product's scene.
const sec = document.querySelector('section.rozdzial-sceny');
const kadr = sec.querySelector('[data-scena-kadr]');
// like the product, the canvas is made by the script and is decoration
const canvas = document.createElement('canvas');
canvas.hidden = true;
canvas.setAttribute('aria-hidden', 'true');
kadr.append(canvas);
const AKTY = [
  ['przed', 0.13],
  ['swiatlo', 0.27],
  ['skala', 0.44],
  ['anamorfoza', 0.58],
  ['druga-strona', 0.74],
  ['wybor', 0.89],
  ['cien', 1.01],
];
const mut = new URLSearchParams(location.search).get('mut') || '';
let p = 0,
  gl = null,
  prog = null,
  loc = {},
  galaz = 'dostep',
  drawn = false,
  scheduled = false,
  idle = 0,
  frameNo = 0;
const set = (k, v) => sec.setAttribute(k, v);
const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;

try {
  galaz = mut === 'galaz-nie-trwa' ? 'dostep' : sessionStorage.getItem('galaz') || 'dostep';
} catch {
  /* storage blocked */
}
const buttons = [...sec.querySelectorAll('[data-galaz-przycisk]')];
function pokazGalaz() {
  set('data-galaz', galaz);
  for (const b of buttons)
    b.setAttribute('aria-pressed', String(b.dataset.galazPrzycisk === galaz));
  draw();
}
for (const b of buttons)
  b.addEventListener('click', () => {
    galaz = b.dataset.galazPrzycisk;
    try {
      sessionStorage.setItem('galaz', galaz);
    } catch {
      /* storage blocked */
    }
    if (mut === 'galaz-reset') scrollTo(0, sec.offsetTop);
    pokazGalaz();
  });
if (mut !== 'pomin-martwy')
  sec.querySelector('[data-pomin]').addEventListener('click', () => {
    const r = sec.querySelector('[data-raport]');
    r.setAttribute('tabindex', '-1');
    scrollTo(0, sec.offsetTop + sec.offsetHeight - innerHeight);
    r.focus({ preventScroll: true });
  });

function progress() {
  const total = sec.offsetHeight - innerHeight;
  const top = sec.getBoundingClientRect().top;
  const v = total > 0 ? Math.min(1, Math.max(0, -top / total)) : 0;
  if (mut === 'postep-zamarl' && Math.abs(v - p) > 0.3) return p; // ignores big jumps: state lags behind scroll
  return v;
}
function aktPrzy(v) {
  return mut === 'akt-zle' ? 'przed' : AKTY.find(([, b]) => v < b)[0];
}
let armed = false,
  answered = false;
function sync() {
  const was = p;
  p = progress();
  if (drawn && !answered && p !== was) armed = answered = true;
  if (mut === 'zadanie-dlugie' && p > 0.5 && performance.now() > 3000) {
    const t = performance.now();
    while (performance.now() - t < 120);
  }
  set('data-postep', p.toFixed(4));
  set('data-akt', aktPrzy(p));
  const t = sec.querySelector('[data-anamorfoza-tekst]');
  if (t) t.hidden = !(p >= 0.44 && p < 0.58);
  const r = sec.querySelector('[data-raport]');
  r.style.opacity = p >= 0.98 ? '1' : '0';
  r.setAttribute('data-stan', p >= 0.98 ? 'pelny' : 'ukryty');
  // no skip control on the first screen, nor under the report of a phone: it fades out and takes no pointer there
  const sk = sec.querySelector('[data-pomin]');
  const schowany = p < 0.01 || (p > 0.99 && innerWidth < 1024);
  sk.style.transition = 'opacity .25s';
  sk.style.opacity = schowany ? '0' : '1';
  sk.style.pointerEvents = schowany ? 'none' : 'auto';
  draw();
}
function init() {
  if (reduced || mut === 'no-webgl-test') return fall('druk');
  gl = canvas.getContext('webgl2', { antialias: false, preserveDrawingBuffer: false });
  if (!gl) {
    if (mut === 'webgl-wymagany') {
      canvas.hidden = false;
      set('data-render', 'canvas');
      return;
    }
    return fall('still');
  }
  const vs = '#version 300 es\nin vec2 a;void main(){gl_Position=vec4(a,0.,1.);}';
  const fs = `#version 300 es
precision highp float;uniform vec2 r;uniform float p,g,j;out vec4 o;
void main(){vec2 uv=gl_FragCoord.xy/r;uv.y=1.-uv.y;
vec3 bg=vec3(235.,230.,218.)/255.;vec3 ink=vec3(28.,27.,26.)/255.;vec3 c=bg;
float gap=0.12*smoothstep(0.13,0.27,p)*(1.-smoothstep(0.89,0.97,p));
float mono=step(0.38,uv.x)*step(uv.x,0.62)*step(0.2,uv.y)*step(uv.y,0.8);
float inGap=step(abs(uv.x-0.5),gap*0.5);
vec3 body=ink; if(p>0.74&&p<0.89&&g>0.5) body=vec3(60.,40.,36.)/255.;
c=mix(c,body,mono); c=mix(c,vec3(200.,245.,96.)/255.*0.0+vec3(120.,116.,108.)/255.,mono*inGap);
if(p>=0.98){c=bg;for(int i=0;i<4;i++){float y=0.30+0.08*float(i);c=mix(c,ink,step(0.30,uv.x)*step(uv.x,0.70)*step(y,uv.y)*step(uv.y,y+2./r.y));}}
c+=j; o=vec4(c,1.);}`;
  const sh = (t, s) => {
    const x = gl.createShader(t);
    gl.shaderSource(x, s);
    gl.compileShader(x);
    return x;
  };
  prog = gl.createProgram();
  gl.attachShader(prog, sh(gl.VERTEX_SHADER, vs));
  gl.attachShader(prog, sh(gl.FRAGMENT_SHADER, fs));
  gl.linkProgram(prog);
  gl.useProgram(prog);
  const b = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, b);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
  const a = gl.getAttribLocation(prog, 'a');
  gl.enableVertexAttribArray(a);
  gl.vertexAttribPointer(a, 2, gl.FLOAT, false, 0, 0);
  for (const n of ['r', 'p', 'g', 'j']) loc[n] = gl.getUniformLocation(prog, n);
  resize();
}
function resize() {
  if (!gl) return;
  const d = Math.min(devicePixelRatio || 1, 2);
  if (mut !== 'canvas-nie-skaluje' || !canvas.width || canvas.width === 300) {
    canvas.width = Math.round(kadr.clientWidth * d);
    canvas.height = Math.round(kadr.clientHeight * d);
  }
  gl.viewport(0, 0, canvas.width, canvas.height);
}
function draw() {
  if (!gl || gl.isContextLost() || (document.hidden && mut !== 'ukryta-karta-rysuje')) return; // a hidden tab draws nothing and schedules nothing
  if (!scheduled) {
    scheduled = true;
    requestAnimationFrame(frame);
  }
  set('data-ruch', '1');
  clearTimeout(idle);
  idle = setTimeout(() => {
    if ((mut === 'migotanie-w-bezruchu' || mut === 'migotanie-w-ruchu') && gl) {
      // these broken copies draw a refined frame at rest: it flickers only for -w-bezruchu, and is clean for -w-ruchu
      restFrame = true;
      requestAnimationFrame(() => {
        frame();
        restFrame = false;
        set('data-ruch', '0');
      });
      return;
    }
    if (mut !== 'petla-bez-konca') set('data-ruch', '0');
  }, 160);
}
const stoi = () => p > 0.348 && p < 0.547; // the stretches where the camera of the real score stands (selektory.mjs STOI)
// the lab steps the score in 0.02 where it moves and in 0.002 where it stands: each has its own parity, so a broken copy differs from frame to frame in both
const odd = () => Math.round(p * (stoi() ? 500 : 50)) % 2 === 1;
let restFrame = false;
function frame() {
  scheduled = false;
  if (!gl || gl.isContextLost()) return;
  frameNo++;
  gl.uniform2f(loc.r, canvas.width, canvas.height);
  gl.uniform1f(loc.p, p);
  gl.uniform1f(loc.g, galaz === 'usuniecie' && mut !== 'galaz-bez-obrazu' ? 1 : 0);
  const jit =
    mut === 'przejecie-miga' && przejecie && performance.now() - przejecie < 1400
      ? 0.6
      : mut === 'zimny-czarny' && performance.now() < 4500
        ? -1
        : mut === 'migotanie' && frameNo % 2
          ? 0.05
          : mut === 'migotanie-w-ruchu' && !restFrame && !stoi() && odd()
            ? 0.05
            : mut === 'migotanie-w-bezruchu' && restFrame && odd()
              ? 0.05
              : mut === 'losowo-powtorka' && sessionStorage.getItem('pass')
            ? Math.random() * 0.08
            : 0;
  gl.uniform1f(loc.j, jit);
  gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  if (!drawn) {
    drawn = true;
    canvas.hidden = false;
    set('data-render', 'canvas');
  }
  if (armed) {
    armed = false;
    performance.mark('scena-odpowiada');
  }
  if (mut === 'petla-bez-konca') requestAnimationFrame(frame);
}
function fall(mode) {
  drawn = false;
  canvas.hidden = true;
  set('data-render', mode);
  set('data-ruch', '0');
}
canvas.addEventListener('webglcontextlost', (e) => {
  e.preventDefault();
  if (mut !== 'utrata-bez-obslugi') fall('still');
});
canvas.addEventListener('webglcontextrestored', () => {
  loc = {};
  init();
  sync();
});
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) sync();
});
addEventListener('scroll', sync, { passive: true });
addEventListener(
  'resize',
  () => {
    resize();
    sync();
  },
  { passive: true },
);
addEventListener('orientationchange', () => {
  resize();
  sync();
});
document.documentElement.classList.add('js');
set('data-render', 'still');
pokazGalaz();
sync();
// like the product the scene arrives late: the page lives on its stills until scena/scena.js is there (the lab delays that file)
let przejecie = 0;
performance.mark('scena-prosba');
import('./scena/scena.js').then(() => {
  init();
  performance.mark('scena-gotowa');
  performance.mark('scena-wnetrze');
  przejecie = performance.now();
  sync();
  if (mut === 'przejecie-miga')
    for (let k = 1; k <= 24; k++)
      setTimeout(
        () => {
          if (!scheduled) {
            scheduled = true;
            requestAnimationFrame(frame);
          }
        },
        23 * k + (9 * k * k) / 4,
      ); // the broken copy: the first canvas frames flash, every other one is the right picture
});
if (mut === 'losowo-powtorka')
  addEventListener('pagehide', () => sessionStorage.setItem('pass', '1'));
if (mut === 'losowo-powtorka')
  addEventListener(
    'scroll',
    () => {
      if (p > 0.97) sessionStorage.setItem('pass', '1');
    },
    { passive: true },
  );
if (mut === 'klawisze-polkniete')
  addEventListener('keydown', (e) => {
    if (e.key === 'PageDown') e.preventDefault();
  });
if (mut === 'kolo-przejete')
  kadr.addEventListener('wheel', (e) => e.preventDefault(), { passive: false });
if (mut === 'zimny-czarny') setTimeout(() => draw(), 4600); // the cold start ends: the next frame is the real one

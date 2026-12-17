/* global document, window, performance, requestAnimationFrame, PerformanceObserver, Image, MediaRecorder, FileReader, Blob */
// Recorder: a film, frames, a contact sheet and measurements of ANY page for one fixed scenario. Used for the
// frozen V1 baseline now and for the final V2 later, with the same arguments, so that the two are comparable.
//
//   STONEKEEP_PLAYWRIGHT=<folder with node_modules/playwright-core> node packages/site/test/zapis.mjs \
//       (--dist <built folder> | --url <http://host:port>) --name V1 --out <dir> \
//       [--viewports 1440x900,390x844] [--rozdzial auto|css:<selector>|span:<from>..<to>] [--fps 8] [--runs 3]
//
// What it does for each viewport (everything local, nothing is installed or sent anywhere):
//  1. LOAD: cold loads (fresh context, cache off), LCP, CLS, long tasks (count, total blocking over 50 ms),
//     bytes transferred (CDP encodedDataLength, text served with gzip level 6 when --dist). The phone profile
//     (390 wide) is throttled like perf.mjs: CPU 4x, 1.6 Mbit/s down, 150 ms RTT; the desktop one is not.
//  2. FRAMES: three scripted passes driven in real time by requestAnimationFrame (slow, normal with stops,
//     sharp reverse in the climax); the time between frames gives the p95 frame time and long tasks.
//  3. FILM: the same three passes in stepped time, one screenshot per 1/fps s of SCENARIO time. The file name of
//     each frame carries the time code and the progress; every 5 % of the slow pass is also kept in pct5/ and
//     dense series around the three events of the score in dense/.
//  4. WebM per pass, glued from the frames in a page with MediaRecorder (no ffmpeg), time code burnt in, then
//     checked: it must play, reach its end and have the expected length (+-20 %).
//  5. A contact sheet (21 frames at 5 % steps, labelled) as PNG.
// "Progress" is the scroll position inside the chapter: section.rozdzial-sceny when the page has it, otherwise
// the span given with --rozdzial (for V1: from the top of #top to the end of #raport).
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import os from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { launchEdge, loadPlaywright, median, openContext, serve, usage } from './lab.mjs';
import { rozrzut } from './obraz.mjs';
import { SEL, V1 } from './selektory.mjs';
const say = (s = '') => process.stdout.write(`${s}\n`);

/* ---------- the scenario: progress as a function of scenario time ---------- */

const smooth = (t) => t * t * (3 - 2 * t);
const along = (pts) => (t) => {
  if (t <= pts[0][0]) return pts[0][1];
  for (let i = 1; i < pts.length; i++) {
    if (t <= pts[i][0]) {
      const [t0, p0] = pts[i - 1];
      const [t1, p1] = pts[i];
      const k = t1 === t0 ? 1 : (t - t0) / (t1 - t0);
      // pure stops stay flat; moves are eased so that nothing starts or stops with a jolt
      return p0 + (p1 - p0) * (p0 === p1 ? 0 : smooth(k));
    }
  }
  return pts.at(-1)[1];
};
export const SCENARIUSZE = {
  // slow pass: the whole chapter in 24 s at a constant speed
  wolny: { opis: 'slow pass, 24 s, constant speed', dlugosc: 24, p: (t) => Math.min(1, t / 24) },
  // normal pass: reading speed with stops at the end of each act of the score
  normalny: {
    opis: 'normal pass with stops (0.13, 0.30, 0.50, 0.74, 0.93), 12 s',
    dlugosc: 12,
    p: along([
      [0, 0],
      [1.2, 0.13],
      [2.2, 0.13],
      [3.4, 0.3],
      [4.4, 0.3],
      [5.8, 0.5],
      [6.8, 0.5],
      [8.2, 0.74],
      [9.2, 0.74],
      [10.6, 0.93],
      [11.2, 0.93],
      [12, 1],
    ]),
  },
  // sharp reverse in the climax (the anamorphosis act is 0.44..0.58): forward, back hard, forward, back again
  rewers: {
    opis: 'sharp reverse in the climax, 10 s (0 -> .50, back to .38 in 0.4 s, on to .56, back to .45 in 0.35 s, on to 1)',
    dlugosc: 10,
    p: along([
      [0, 0],
      [2.5, 0.5],
      [2.9, 0.38],
      [3.4, 0.38],
      [4.4, 0.56],
      [4.75, 0.45],
      [5.0, 0.56],
      [5.2, 0.4],
      [6.5, 0.4],
      [8, 0.6],
      [10, 1],
    ]),
  },
};
// Dense series around the three events of the score (progress ranges, step)
export const GESTE = [
  { nazwa: 'zmiana-skali', od: 0.27, do: 0.44, krok: 0.01 },
  { nazwa: 'dopasowanie-liter', od: 0.44, do: 0.58, krok: 0.01 },
  { nazwa: 'przejscie-do-raportu', od: 0.89, do: 1, krok: 0.01 },
];

/* ---------- the chapter range ---------- */

// Returns, in the page, a function that maps progress 0..1 to a scroll offset.
const RANGE = ([mode, a, b, secSel]) => {
  const sec = document.querySelector(secSel);
  const vh = innerHeight;
  let y0;
  let y1;
  if (mode === 'css' || (mode === 'auto' && sec)) {
    const el = mode === 'css' ? document.querySelector(a) : sec;
    y0 = el.getBoundingClientRect().top + scrollY;
    y1 = y0 + el.offsetHeight - vh;
  } else {
    const from = document.querySelector(a);
    const to = document.querySelector(b);
    y0 = from.getBoundingClientRect().top + scrollY;
    y1 = to.getBoundingClientRect().bottom + scrollY - vh;
  }
  window.__zakres = [Math.round(y0), Math.round(y1)];
  return window.__zakres;
};

const OBSERVE = () => {
  const m = (window.__perf = { fcp: null, lcp: null, lcpEl: '', cls: 0, tasks: [] });
  const watch = (type, fn) => {
    try {
      new PerformanceObserver((l) => l.getEntries().forEach(fn)).observe({ type, buffered: true });
    } catch {
      /* unsupported entry type */
    }
  };
  watch('paint', (e) => e.name === 'first-contentful-paint' && (m.fcp = e.startTime));
  watch('largest-contentful-paint', (e) => {
    m.lcp = e.startTime;
    m.lcpEl = e.element
      ? `${e.element.tagName.toLowerCase()}${e.element.id ? `#${e.element.id}` : ''}`
      : e.url || '';
  });
  watch('layout-shift', (e) => !e.hadRecentInput && (m.cls += e.value));
  watch('longtask', (e) => m.tasks.push([e.startTime, e.duration]));
};

const q = (xs, p) => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length ? s[Math.min(s.length - 1, Math.floor(p * s.length))] : null;
};
const f1 = (n) => (n === null || n === undefined ? 'n/a' : Number(n).toFixed(1));
const pad = (n, w) => String(Math.round(n)).padStart(w, '0');

/* ---------- parts ---------- */

async function pomiarLadowania(browser, base, vp, profile, runs, rozdzial) {
  const out = [];
  for (let i = 0; i < runs; i++) {
    const { context, page } = await openContext(browser, base, {
      w: vp.w,
      h: vp.h,
      mobile: vp.mobile,
      dpr: vp.dpr,
      instrument: false,
      extraInit: OBSERVE,
    });
    const cdp = await context.newCDPSession(page);
    await cdp.send('Network.enable');
    await cdp.send('Network.setCacheDisabled', { cacheDisabled: true });
    if (profile.cpu > 1) await cdp.send('Emulation.setCPUThrottlingRate', { rate: profile.cpu });
    if (profile.net)
      await cdp.send('Network.emulateNetworkConditions', { offline: false, ...profile.net });
    const reqs = new Map();
    cdp.on('Network.requestWillBeSent', (e) =>
      reqs.set(e.requestId, { url: new URL(e.request.url).pathname, type: e.type }),
    );
    cdp.on('Network.responseReceived', (e) => {
      const r = reqs.get(e.requestId);
      if (r) r.type = e.type;
    });
    cdp.on('Network.loadingFinished', (e) => {
      const r = reqs.get(e.requestId);
      if (r) r.bytes = e.encodedDataLength;
    });
    await page.goto(`${base}/`, { waitUntil: 'load' });
    await page.evaluate(() => document.fonts.ready);
    await page.waitForTimeout(3000);
    const loadCls = await page.evaluate(() => window.__perf.cls);
    // scroll through the chapter once: layout shifts that happen while scrolling count too
    const [y0, y1] = await page.evaluate(RANGE, [...rozdzial, SEL.rozdzial]);
    for (let k = 0; k <= 20; k++) {
      await page.evaluate(
        (y) => scrollTo({ top: y, behavior: 'instant' }),
        y0 + ((y1 - y0) * k) / 20,
      );
      await page.waitForTimeout(120);
    }
    await page.waitForTimeout(400);
    const m = await page.evaluate(() => window.__perf);
    const list = [...reqs.values()].filter((r) => r.bytes !== undefined);
    const byType = {};
    for (const r of list) byType[r.type] = (byType[r.type] ?? 0) + r.bytes;
    const fcp = m.fcp ?? 0;
    // scene = the files of the scene itself (scena/**, partytura.js, sterowanie.js); the rest is the first screen
    const sceneBytes = list
      .filter((r) => /^\/(scena\/|partytura|sterowanie)/.test(r.url))
      .reduce((n, r) => n + r.bytes, 0);
    out.push({
      sceneBytes,
      fcp: m.fcp,
      lcp: m.lcp,
      lcpEl: m.lcpEl,
      clsLoad: loadCls,
      cls: m.cls,
      longTasks: m.tasks.length,
      longTaskMs: m.tasks.reduce((n, [, d]) => n + d, 0),
      tbt: m.tasks.filter(([s]) => s >= fcp).reduce((n, [, d]) => n + Math.max(0, d - 50), 0),
      bytes: list.reduce((n, r) => n + r.bytes, 0),
      requests: list.length,
      byType,
    });
    await context.close();
  }
  return out;
}

// Real-time pass: rAF drives the scroll position from the scenario; frame deltas and long tasks are recorded.
async function przebiegCzasRzeczywisty(page, scen, nazwa) {
  const [y0, y1] = await page.evaluate(RANGE, [...rozdzialGlobal, SEL.rozdzial]);
  await page.evaluate((y) => scrollTo({ top: y, behavior: 'instant' }), y0);
  await page.waitForTimeout(700);
  const pts = Array.from({ length: 241 }, (_, i) => [
    (i / 240) * scen.dlugosc,
    scen.p((i / 240) * scen.dlugosc),
  ]);
  return page.evaluate(
    async ([pts, y0, y1, nazwa]) => {
      const at = (t) => {
        let i = 1;
        while (i < pts.length - 1 && pts[i][0] < t) i++;
        const [t0, p0] = pts[i - 1];
        const [t1, p1] = pts[i];
        return t1 === t0 ? p1 : p0 + ((p1 - p0) * Math.min(1, Math.max(0, t - t0))) / (t1 - t0);
      };
      const tasks = [];
      try {
        new PerformanceObserver((l) =>
          l.getEntries().forEach((e) => tasks.push(e.duration)),
        ).observe({ type: 'longtask', buffered: false });
      } catch {
        /* no long task entries */
      }
      const d = [];
      let last = null;
      const t0 = performance.now();
      await new Promise((resolve) => {
        const tick = (now) => {
          const t = (now - t0) / 1000;
          if (last !== null) d.push(now - last);
          last = now;
          scrollTo({ top: y0 + at(t) * (y1 - y0), behavior: 'instant' });
          if (t >= pts.at(-1)[0]) return resolve();
          requestAnimationFrame(tick);
        };
        requestAnimationFrame(tick);
      });
      return { nazwa, d, tasks };
    },
    [pts, y0, y1, nazwa],
  );
}
let rozdzialGlobal = ['auto', V1.od, V1.do];

async function ustaw(page, p) {
  const [y0, y1] = await page.evaluate(RANGE, [...rozdzialGlobal, SEL.rozdzial]);
  await page.evaluate(
    (y) => scrollTo({ top: y, behavior: 'instant' }),
    Math.round(y0 + p * (y1 - y0)),
  );
  await page.evaluate(
    () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))),
  );
  await page.waitForTimeout(45);
}

async function nakrec(browser, base, vp, fps, dir, wynik) {
  const { context, page } = await openContext(browser, base, {
    w: vp.w,
    h: vp.h,
    mobile: vp.mobile,
    dpr: vp.dpr,
    instrument: false,
  });
  await page.goto(`${base}/`, { waitUntil: 'load' });
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(2500);
  const rend = await page.evaluate(() => {
    const c = document.createElement('canvas');
    const g = c.getContext('webgl2') ?? c.getContext('webgl');
    const e = g?.getExtension('WEBGL_debug_renderer_info');
    return g
      ? {
          api: g instanceof WebGL2RenderingContext ? 'webgl2' : 'webgl',
          renderer: e ? g.getParameter(e.UNMASKED_RENDERER_WEBGL) : g.getParameter(g.RENDERER),
        }
      : null;
  });
  wynik.webgl = rend;
  mkdirSync(join(dir, 'klatki'), { recursive: true });
  mkdirSync(join(dir, 'pct5'), { recursive: true });
  mkdirSync(join(dir, 'gesto'), { recursive: true });
  const filmy = {};
  for (const [nazwa, scen] of Object.entries(SCENARIUSZE)) {
    const lista = [];
    const n = Math.round(scen.dlugosc * fps);
    let next5 = 0;
    for (let i = 0; i <= n; i++) {
      const t = i / fps;
      const p = scen.p(t);
      await ustaw(page, p);
      const name = `${nazwa}_t${pad(t * 1000, 6)}ms_p${pad(p * 1000, 4)}.jpg`;
      const buf = await page.screenshot({ type: 'jpeg', quality: 82, caret: 'hide', scale: 'css' });
      writeFileSync(join(dir, 'klatki', name), buf);
      lista.push({ name, t, p });
      // every 5 % of the slow pass is kept apart
      if (nazwa === 'wolny' && p >= next5 / 100 - 1e-9 && next5 <= 100) {
        writeFileSync(join(dir, 'pct5', `p${pad(next5, 3)}_t${pad(t * 1000, 6)}ms.jpg`), buf);
        next5 += 5;
      }
    }
    filmy[nazwa] = lista;
  }
  // the slow pass may end a few frames short of 100 %: keep the last one if needed
  // dense series around the three events
  for (const g of GESTE) {
    for (let p = g.od; p <= g.do + 1e-9; p += g.krok) {
      await ustaw(page, Math.min(1, p));
      writeFileSync(
        join(dir, 'gesto', `${g.nazwa}_p${pad(p * 1000, 4)}.jpg`),
        await page.screenshot({ type: 'jpeg', quality: 85, caret: 'hide', scale: 'css' }),
      );
    }
  }
  await context.close();
  return filmy;
}

/* ---------- gluing to WebM and checking the file ---------- */

function serwerKlatek(dir) {
  const server = createServer((req, res) => {
    const u = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    if (u === '/glue.html') {
      res.writeHead(200, { 'content-type': 'text/html' });
      return res.end('<!doctype html><meta charset=utf-8><canvas id=c></canvas>');
    }
    try {
      const f = readFileSync(join(dir, u.slice(1)));
      res.writeHead(200, {
        'content-type': u.endsWith('.jpg') ? 'image/jpeg' : 'application/octet-stream',
      });
      res.end(f);
    } catch {
      res.writeHead(404).end();
    }
  });
  return server;
}

async function skleja(browser, dir, nazwa, lista, fps, wymiar, opis) {
  const server = serwerKlatek(dir);
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  await page.goto(`http://127.0.0.1:${server.address().port}/glue.html`);
  const b64 = await page.evaluate(
    async ([lista, fps, wymiar, opis, port]) => {
      const c = document.getElementById('c');
      c.width = wymiar.w;
      c.height = wymiar.h;
      const x = c.getContext('2d');
      const stream = c.captureStream(0);
      const track = stream.getVideoTracks()[0];
      const mime = ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm'].find((m) =>
        MediaRecorder.isTypeSupported(m),
      );
      const rec = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: 2_500_000 });
      const chunks = [];
      rec.ondataavailable = (e) => e.data.size && chunks.push(e.data);
      const stopped = new Promise((r) => (rec.onstop = r));
      rec.start(250);
      const load = (u) =>
        new Promise((res, rej) => {
          const i = new Image();
          i.onload = () => res(i);
          i.onerror = () => rej(new Error(`frame ${u}`));
          i.src = u;
        });
      const next = load(`http://127.0.0.1:${port}/klatki/${lista[0].name}`);
      let cur = await next;
      const t0 = performance.now();
      for (let i = 0; i < lista.length; i++) {
        const nextImg =
          i + 1 < lista.length
            ? load(`http://127.0.0.1:${port}/klatki/${lista[i + 1].name}`)
            : null;
        x.drawImage(cur, 0, 0, c.width, c.height);
        // the time code is burnt into the picture: scenario time, progress, pass
        const label = `${opis}  t=${lista[i].t.toFixed(3)} s  p=${(lista[i].p * 100).toFixed(1)} %`;
        x.font = `${Math.max(12, Math.round(c.width / 70))}px monospace`;
        const wText = x.measureText(label).width + 12;
        x.fillStyle = 'rgba(0,0,0,.7)';
        x.fillRect(0, c.height - Math.round(c.width / 50) - 8, wText, Math.round(c.width / 50) + 8);
        x.fillStyle = '#fff';
        x.fillText(label, 6, c.height - 8);
        track.requestFrame();
        const due = t0 + ((i + 1) * 1000) / fps;
        while (performance.now() < due - 4) await new Promise((r) => setTimeout(r, 4));
        cur = nextImg ? await nextImg : cur;
      }
      rec.stop();
      await stopped;
      const blob = new Blob(chunks, { type: 'video/webm' });
      return await new Promise((res) => {
        const fr = new FileReader();
        fr.onload = () => res(String(fr.result).split(',')[1]);
        fr.readAsDataURL(blob);
      });
    },
    [lista, fps, wymiar, opis, server.address().port],
  );
  const file = join(dir, `film-${nazwa}.webm`);
  writeFileSync(file, Buffer.from(b64, 'base64'));
  await ctx.close();
  server.close();
  return file;
}

// The file must play, reach its end, and have about the expected length; a frame from the middle must not be blank.
async function sprawdzFilm(browser, helper, file, oczekiwane) {
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  await page.setContent('<video id=v muted playsinline></video><canvas id=c></canvas>');
  const bytes = readFileSync(file).toString('base64');
  const r = await page.evaluate(
    async ([b64, oczek]) => {
      const v = document.getElementById('v');
      const blob = new Blob([Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))], {
        type: 'video/webm',
      });
      v.src = URL.createObjectURL(blob);
      v.muted = true;
      await new Promise((res, rej) => {
        v.onloadedmetadata = res;
        v.onerror = () => rej(new Error('video element cannot decode the file'));
      });
      let dur = v.duration;
      if (!Number.isFinite(dur)) {
        // MediaRecorder writes no duration: seeking far makes the decoder find the real end
        v.currentTime = 1e9;
        await new Promise(
          (res) => (v.ontimeupdate = () => (Number.isFinite(v.duration) ? res() : null)),
        );
        dur = v.duration;
        v.currentTime = 0;
      }
      v.playbackRate = 8;
      let played = false;
      let ended = false;
      v.onended = () => (ended = true);
      try {
        await v.play();
        played = true;
      } catch {
        /* autoplay refused */
      }
      const t0 = performance.now();
      while (!ended && performance.now() - t0 < (dur / 8) * 1000 + 6000)
        await new Promise((res) => setTimeout(res, 100));
      v.pause();
      v.currentTime = dur / 2;
      await new Promise((res) => (v.onseeked = res));
      const c = document.getElementById('c');
      c.width = v.videoWidth;
      c.height = v.videoHeight;
      c.getContext('2d').drawImage(v, 0, 0);
      const mid = c.toDataURL('image/png').split(',')[1];
      return { dur, w: v.videoWidth, h: v.videoHeight, played, ended, mid, oczek };
    },
    [bytes, oczekiwane],
  );
  await ctx.close();
  const spread = await rozrzut(helper, Buffer.from(r.mid, 'base64'));
  const ok =
    r.played && r.ended && Math.abs(r.dur - oczekiwane) <= oczekiwane * 0.2 && spread > 0.02;
  return {
    ok,
    duration: r.dur,
    expected: oczekiwane,
    size: `${r.w}x${r.h}`,
    played: r.played,
    reachedEnd: r.ended,
    midFrameSpread: spread,
    bytes: readFileSync(file).length,
  };
}

/* ---------- contact sheet ---------- */

async function arkusz(browser, dir, nazwa, etykieta, wymiar) {
  const server = serwerKlatek(dir);
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const { readdirSync } = await import('node:fs');
  const files = readdirSync(join(dir, 'pct5')).sort();
  const cols = wymiar.w > wymiar.h ? 5 : 7;
  const tw = wymiar.w > wymiar.h ? 288 : 160;
  const th = Math.round((tw * wymiar.h) / wymiar.w);
  const cells = files
    .map((f) => {
      const [, p, t] = f.match(/^p(\d+)_t(\d+)ms/);
      return `<figure><img src="http://127.0.0.1:${server.address().port}/pct5/${f}" width="${tw}" height="${th}"><figcaption>${Number(p)} % &middot; t=${(Number(t) / 1000).toFixed(1)} s</figcaption></figure>`;
    })
    .join('');
  const ctx = await browser.newContext({ viewport: { width: cols * (tw + 12) + 12, height: 800 } });
  const page = await ctx.newPage();
  await page.setContent(
    `<style>body{margin:0;background:#222;color:#ddd;font:12px monospace}h1{font:14px monospace;margin:8px 12px}main{display:grid;grid-template-columns:repeat(${cols},${tw}px);gap:12px;padding:12px}figure{margin:0}img{display:block;background:#000}figcaption{padding:3px 0}</style><h1>${etykieta}: slow pass, every 5 % of the chapter, ${wymiar.w}x${wymiar.h}</h1><main>${cells}</main>`,
  );
  await page.waitForFunction(() => [...document.images].every((i) => i.complete));
  const file = join(dir, `arkusz-${nazwa}.png`);
  await page.screenshot({ path: file, fullPage: true });
  await ctx.close();
  server.close();
  return file;
}

/* ---------- main ---------- */

export async function nagraj({
  dist,
  url,
  name,
  out,
  viewports,
  rozdzial,
  fps = 8,
  runs = 3,
  log = say,
}) {
  const chromium = loadPlaywright();
  if (!chromium) {
    log(usage);
    return null;
  }
  rozdzialGlobal = rozdzial;
  let server = null;
  let base = url;
  if (!base) {
    server = serve(dist, { gzip: true });
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    base = `http://127.0.0.1:${server.address().port}`;
  }
  const browser = await launchEdge(chromium);
  const { helperPage } = await import('./obraz.mjs');
  const helper = await helperPage(browser);
  const wszystko = {
    name,
    data: new Date().toISOString(),
    przegladarka: `Edge ${browser.version()} headless`,
    maszyna: `${os.cpus()[0].model.trim()} x${os.cpus().length}, ${os.platform()} ${os.release()}`,
    serwer: dist ? 'local, gzip level 6' : `external ${url}`,
    rozdzial: rozdzial.join(' '),
    fps,
    okna: {},
  };
  try {
    for (const vp of viewports) {
      const dir = join(out, name, vp.name);
      mkdirSync(dir, { recursive: true });
      const wyn = {};
      log(`\n== ${name} ${vp.name} ==`);
      const profile = vp.mobile
        ? {
            cpu: 4,
            net: {
              latency: 150,
              downloadThroughput: (1.6 * 1e6) / 8,
              uploadThroughput: (0.75 * 1e6) / 8,
            },
            opis: 'phone profile: DPR 2, mobile emulation, CPU 4x slower, 1.6 Mbit/s down, 0.75 up, 150 ms RTT',
          }
        : { cpu: 1, net: null, opis: 'desktop profile: DPR 1, no throttling' };
      wyn.profil = profile.opis;
      // 1. load
      const L = await pomiarLadowania(browser, base, vp, profile, runs, rozdzial);
      const col = (k) => L.map((r) => r[k]);
      wyn.ladowanie = {
        runs: L.length,
        fcp: median(col('fcp')),
        lcp: median(col('lcp')),
        lcpElement: [...new Set(col('lcpEl'))].join(' | '),
        clsLoad: median(col('clsLoad')),
        cls: median(col('cls')),
        longTasks: median(col('longTasks')),
        longTaskMs: median(col('longTaskMs')),
        tbt: median(col('tbt')),
        bytes: median(col('bytes')),
        sceneBytes: median(col('sceneBytes')),
        requests: median(col('requests')),
        byType: Object.fromEntries(
          Object.keys(L[0].byType).map((k) => [k, median(L.map((r) => r.byType[k] ?? 0))]),
        ),
        surowe: L,
      };
      log(
        `load: LCP ${f1(wyn.ladowanie.lcp)} ms (${wyn.ladowanie.lcpElement}), CLS ${wyn.ladowanie.cls.toFixed(3)}, long tasks ${wyn.ladowanie.longTasks} (${f1(wyn.ladowanie.longTaskMs)} ms, TBT ${f1(wyn.ladowanie.tbt)} ms), ${(wyn.ladowanie.bytes / 1024).toFixed(0)} KB in ${wyn.ladowanie.requests} requests`,
      );
      log(
        `bytes: scene files ${(wyn.ladowanie.sceneBytes / 1024).toFixed(1)} KB, everything else ${((wyn.ladowanie.bytes - wyn.ladowanie.sceneBytes) / 1024).toFixed(1)} KB`,
      );
      // 2. real time frame pass (desktop profile also for the phone viewport's frame times, but with the CPU slowed 4x there)
      {
        const { context, page } = await openContext(browser, base, {
          w: vp.w,
          h: vp.h,
          mobile: vp.mobile,
          dpr: vp.dpr,
          instrument: false,
        });
        const cdp = await context.newCDPSession(page);
        if (profile.cpu > 1)
          await cdp.send('Emulation.setCPUThrottlingRate', { rate: profile.cpu });
        await page.goto(`${base}/`, { waitUntil: 'load' });
        await page.evaluate(() => document.fonts.ready);
        await page.waitForTimeout(2500);
        wyn.klatki = {};
        for (const [nm, scen] of Object.entries(SCENARIUSZE)) {
          const r = await przebiegCzasRzeczywisty(page, scen, nm);
          const d = r.d;
          wyn.klatki[nm] = {
            frames: d.length,
            median: q(d, 0.5),
            p95: q(d, 0.95),
            p99: q(d, 0.99),
            max: Math.max(...d),
            over25ms: d.filter((v) => v > 25).length,
            longTasks: r.tasks.length,
            longTaskMs: r.tasks.reduce((n, v) => n + v, 0),
          };
          log(
            `frames ${nm}: ${d.length} frames, median ${f1(q(d, 0.5))} ms, p95 ${f1(q(d, 0.95))} ms, p99 ${f1(q(d, 0.99))} ms, max ${f1(Math.max(...d))} ms, >25 ms: ${wyn.klatki[nm].over25ms}, long tasks ${r.tasks.length}`,
          );
        }
        const all = Object.values(wyn.klatki);
        wyn.klatki.lacznie = {
          p95: q(
            Object.values(wyn.klatki).flatMap((k) => [k.p95]),
            0.5,
          ),
          najgorszeP95: Math.max(...all.map((k) => k.p95)),
        };
        await context.close();
      }
      // budgets of siteV2.md, judged on what was measured here (lab numbers, not field data)
      const lad = wyn.ladowanie;
      const p95 = wyn.klatki.lacznie.najgorszeP95;
      wyn.budzety = {
        lcp: { limit: 2500, value: lad.lcp, ok: lad.lcp <= 2500 },
        cls: { limit: 0.1, value: lad.cls, ok: lad.cls <= 0.1 },
        pierwszyEkranKB: {
          limit: 500,
          value: (lad.bytes - lad.sceneBytes) / 1024,
          ok: (lad.bytes - lad.sceneBytes) / 1024 <= 500,
        },
        scenaKB: { limit: 350, value: lad.sceneBytes / 1024, ok: lad.sceneBytes / 1024 <= 350 },
        p95KlatkiMs: {
          limit: vp.mobile ? 33 : 16.7,
          value: p95,
          ok: p95 <= (vp.mobile ? 33 : 16.7),
          uwaga:
            'headless Edge on this machine; a 60 fps claim for a real Iris Xe or a phone is not proven by this number',
        },
      };
      for (const [k, b] of Object.entries(wyn.budzety))
        log(`${b.ok ? 'WITHIN' : 'OVER  '} budget ${k}: ${f1(b.value)} (limit ${b.limit})`);
      // 3. film frames
      const filmy = await nakrec(browser, base, vp, fps, dir, wyn);
      log(`WebGL in the page: ${JSON.stringify(wyn.webgl)}`);
      // 4. WebM
      wyn.filmy = {};
      for (const [nm, lista] of Object.entries(filmy)) {
        const file = await skleja(
          browser,
          dir,
          nm,
          lista,
          fps,
          { w: vp.w, h: vp.h },
          `${name} ${vp.name} ${nm}`,
        );
        const v = await sprawdzFilm(browser, helper, file, lista.length / fps);
        wyn.filmy[nm] = { plik: file, ...v };
        log(
          `${v.ok ? 'PASS' : 'FAIL'} film ${nm}: ${file} (${(v.bytes / 1024).toFixed(0)} KB, ${v.size}, ${f1(v.duration)} s of expected ${f1(v.expected)} s, plays ${v.played}, reaches the end ${v.reachedEnd}, middle frame spread ${v.midFrameSpread.toFixed(3)})`,
        );
      }
      // 5. contact sheet
      wyn.arkusz = await arkusz(browser, dir, vp.name, name, vp);
      log(`contact sheet: ${wyn.arkusz}`);
      wyn.zakresPrzewijania = null;
      wszystko.okna[vp.name] = wyn;
    }
  } finally {
    await helper.close();
    await browser.close();
    server?.close();
  }
  const f = join(out, name, `pomiary-${viewports.map((v) => v.name).join('+')}.json`);
  writeFileSync(f, JSON.stringify(wszystko, null, 2));
  log(`\nmeasurements: ${f}`);
  return wszystko;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const a = process.argv.slice(2);
  const get = (k, d) => (a.includes(k) ? a[a.indexOf(k) + 1] : d);
  const dist = get('--dist');
  const url = get('--url');
  const name = get('--name');
  const out = get('--out');
  if ((!dist && !url) || !name || !out) {
    say(
      'usage: zapis.mjs (--dist <folder> | --url <http://host:port>) --name <V1|V2|...> --out <dir> [--viewports 1440x900,390x844] [--rozdzial auto|css:<sel>|span:<a>..<b>] [--fps 8] [--runs 3]',
    );
    process.exit(2);
  }
  const viewports = get('--viewports', '1440x900,390x844')
    .split(',')
    .map((s) => {
      const [w, h] = s.split('x').map(Number);
      return { name: s, w, h, mobile: w < 600, dpr: w < 600 ? 2 : 1 };
    });
  const r = get('--rozdzial', 'auto');
  const rozdzial = r.startsWith('css:')
    ? ['css', r.slice(4), '']
    : r.startsWith('span:')
      ? ['span', ...r.slice(5).split('..')]
      : ['auto', V1.od, V1.do];
  const res = await nagraj({
    dist: dist && resolve(dist),
    url,
    name,
    out: resolve(out),
    viewports,
    rozdzial,
    fps: Number(get('--fps', 8)),
    runs: Number(get('--runs', 3)),
  });
  if (res) {
    const bad = Object.values(res.okna)
      .flatMap((o) => Object.values(o.filmy))
      .filter((f) => !f.ok);
    process.exitCode = bad.length ? 1 : 0;
  }
}

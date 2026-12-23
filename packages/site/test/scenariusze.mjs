/* global document, window, getComputedStyle, navigator, Event, HTMLCanvasElement */
// Runnable scenarios for the V2 chapter and the page around it (MONOLITH-V2.md section 8.1 and 8.2).
// They know the page only through selektory.mjs (selectors, labels, act ids, thresholds) and inwentarz.json.
//
//   STONEKEEP_PLAYWRIGHT=<folder with node_modules/playwright-core> \
//   node packages/site/test/scenariusze.mjs (--dist <built folder> | --url <http://host:port>) \
//        [--query "?mut=name"] [--only id,id] [--out <dir>] [--json <file>]
//
// Needs Microsoft Edge (nothing is installed). The form endpoint of the page is replaced by a local stub and the
// real one is blocked: if it is ever requested the run FAILS. Requests that leave 127.0.0.1 are aborted.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { launchEdge, loadPlaywright, openContext, serve, usage } from './lab.mjs';
import { LOTY, calosc } from '../partytura.js';
import { helperPage, jasnosc, kreski, migotanie, rozni, rozrzut, swiatlo } from './obraz.mjs';
import {
  AKTY,
  ATR,
  KOMUNIKATY,
  MIEJSCA,
  NAZWY,
  OKNA,
  PROG,
  SEL,
  STOI,
  aktPrzy,
} from './selektory.mjs';
const say = (s = '') => process.stdout.write(`${s}\n`);

const here = dirname(fileURLToPath(import.meta.url));
const inv = JSON.parse(readFileSync(join(here, 'inwentarz.json'), 'utf8'));
const REAL_ENDPOINT = inv.pages['index.html'].siteConfig?.demoEndpoint ?? '';
const REAL_HOST = REAL_ENDPOINT ? new URL(REAL_ENDPOINT).hostname : undefined;
const DROGI = [
  ['Zobacz przykładowy raport', '/raport-przykladowy.html', /Jedno pole bez wpisu w mapie/],
  ['Sprawdź swój projekt', '/sprawdz-projekt.html', /scan --dry-run/],
];
const NOWEBGL = () => {
  const orig = HTMLCanvasElement.prototype.getContext;
  HTMLCanvasElement.prototype.getContext = function (type, ...a) {
    if (/webgl/i.test(type)) return null;
    return orig.call(this, type, ...a);
  };
};

/* ---------- small helpers on a page ---------- */

const stan = (page) =>
  page.evaluate(
    ([sel, atr]) => {
      const s = document.querySelector(sel);
      const g = (k) => s.getAttribute(atr[k]);
      const total = s.offsetHeight - innerHeight;
      return {
        postep: parseFloat(g('postep')),
        akt: g('akt'),
        galaz: g('galaz'),
        render: g('render'),
        ruch: g('ruch'),
        uklad: total > 0 ? Math.min(1, Math.max(0, -s.getBoundingClientRect().top / total)) : 0,
        y: Math.round(scrollY),
      };
    },
    [SEL.rozdzial, ATR],
  );
const idz = async (page, p, wait = 140) => {
  await page.evaluate(
    ([sel, p]) => {
      const s = document.querySelector(sel);
      const top = s.getBoundingClientRect().top + scrollY;
      scrollTo({ top: Math.round(top + p * (s.offsetHeight - innerHeight)), behavior: 'instant' });
    },
    [SEL.rozdzial, p],
  );
  await page.waitForTimeout(wait);
};
// waits until the page stops scrolling by itself (smooth scrolling of anchors, skip button, key scrolling)
const ustal = async (page, max = 4000) => {
  let last = -1;
  await page.waitForTimeout(350); // a smooth scroll needs a moment to start
  for (let t = 0; t < max; t += 120) {
    await page.waitForTimeout(120);
    const y = await page.evaluate(() => Math.round(scrollY));
    if (y === last) return y;
    last = y;
  }
  return last;
};
const aktOk = (akt, p) =>
  [p - 0.012, p, p + 0.012].some((q) => aktPrzy(Math.min(1, Math.max(0, q))) === akt);
const raf = (page) => page.evaluate(() => window.__qa.raf);
const shot = (page, opt = {}) => page.screenshot({ type: 'png', caret: 'hide', ...opt });
// the skip button may live anywhere; the branch buttons belong to the chapter (the page may carry other buttons
// with similar names, e.g. in the sections below)
const przycisk = (page, nazwa) =>
  (nazwa === NAZWY.pomin ? page : page.locator(SEL.rozdzial)).getByRole('button', {
    name: nazwa,
    exact: true,
  });

// the branch buttons sit in the act of the choice; the hidden acts are not clickable by design (opacity 0, no pointer events),
// so a pointer test goes to the middle of that act first (keyboard reach is checked separately, everywhere)
const kliknij = async (page, nazwa) => {
  if (nazwa === NAZWY.dostep || nazwa === NAZWY.usuniecie) await idz(page, MIEJSCA.wybor, 250);
  await przycisk(page, nazwa).click({ timeout: 8000 });
};

/* ---------- the runner ---------- */

export async function uruchom({
  dist,
  url,
  query = '',
  only = null,
  out = null,
  json = null,
  log = say,
} = {}) {
  const chromium = loadPlaywright();
  if (!chromium) {
    log(usage);
    return { skipped: true, wyniki: [] };
  }
  if (out) mkdirSync(out, { recursive: true });
  let server = null;
  let base = url;
  if (!base) {
    server = serve(dist);
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    base = `http://127.0.0.1:${server.address().port}`;
  }
  const browser = await launchEdge(chromium);
  const helper = await helperPage(browser);
  const wyniki = [];
  const ck = (id, ok, detail = '') => {
    wyniki.push({ id, ok: !!ok, detail: String(detail) });
    log(`${ok ? 'PASS' : 'FAIL'} ${id}${detail ? ` - ${detail}` : ''}`);
  };
  const zapisz = (name, buf) => {
    if (out && buf) writeFileSync(join(out, name), buf);
  };
  const E = { base, query, ck, zapisz, browser, helper };
  const nowy = async (opt = {}) => {
    const stub = opt.stub === false ? null : { status: 200, body: '{"ok":true}', calls: [] };
    const c = await openContext(browser, base, { demoHost: REAL_HOST, stub, ...opt });
    c.stub = stub;
    return c;
  };
  E.nowy = nowy;

  const sceny = [
    ['kontrakt', kontrakt],
    ['postep', postep],
    ['okna', okna],
    ['zoom', zoom],
    ['klawiatura', klawiatura],
    ['przeladowanie', przeladowanie],
    ['orientacja', orientacja],
    ['szybki', szybki],
    ['galezie', galezie],
    ['nazwy', nazwy],
    ['loty', loty],
    ['powtorka', powtorka],
    ['wskaznik', wskaznik],
    ['kopiowanie', kopiowanie],
    ['formularz', formularz],
    ['ruch-ograniczony', ruchOgraniczony],
    ['bez-js', bezJs],
    ['bez-webgl', bezWebgl],
    ['kadry-aktow', kadryAktow],
    ['utrata-kontekstu', utrataKontekstu],
    ['przekazanie-still', przekazanieStill],
    ['przekazanie-raport', przekazanieRaport],
    ['migotanie', migotanieScena],
    ['spoczynek', spoczynek],
    ['kontrast', kontrast],
    ['dostepnosc', dostepnosc],
    ['zimny-start', zimnyStart],
    ['dlugie-zadania', dlugieZadania],
    ['drogi', drogi],
    ['pierwszy-ekran', pierwszyEkranSzesc],
    ['pozna-scena', poznaScena],
  ];
  try {
    for (const [nazwa, fn] of sceny) {
      if (only && !only.some((o) => nazwa === o || nazwa.startsWith(o))) continue;
      try {
        await fn(E);
      } catch (err) {
        ck(
          `${nazwa}.wyjatek`,
          false,
          String(err.message ?? err)
            .split('\n')[0]
            .slice(0, 220),
        );
      }
    }
  } finally {
    await helper.close();
    await browser.close();
    server?.close();
  }
  const bledy = wyniki.filter((w) => !w.ok);
  log(
    `\n${wyniki.length - bledy.length}/${wyniki.length} checks passed${bledy.length ? `, FAILED: ${bledy.map((b) => b.id).join(', ')}` : ''}`,
  );
  if (json) writeFileSync(json, JSON.stringify({ base, query, wyniki }, null, 2));
  return { wyniki, bledy };
}

/* ---------- scenarios ---------- */

async function kontrakt(E) {
  const { page, log, context } = await E.nowy();
  await page.goto(`${E.base}/${E.query}`, { waitUntil: 'load' });
  await page.waitForTimeout(600);
  const n = await page.locator(SEL.rozdzial).count();
  E.ck('kontrakt.jedna-sekcja', n === 1, `${n} elements ${SEL.rozdzial}`);
  const kadr = await page.locator(SEL.kadr).count();
  const pos =
    kadr === 1 ? await page.locator(SEL.kadr).evaluate((e) => getComputedStyle(e).position) : '-';
  E.ck(
    'kontrakt.jeden-lepki-kadr',
    kadr === 1 && pos === 'sticky',
    `${kadr} stage(s), position ${pos}`,
  );
  const s0 = await stan(page);
  E.ck(
    'kontrakt.atrybuty',
    s0.postep >= 0 &&
      s0.postep <= 1 &&
      AKTY.some(([id]) => id === s0.akt) &&
      ['dostep', 'usuniecie'].includes(s0.galaz) &&
      ['still', 'canvas', 'druk'].includes(s0.render) &&
      ['0', '1'].includes(s0.ruch),
    JSON.stringify(s0),
  );
  E.ck(
    'kontrakt.pomin',
    (await przycisk(page, NAZWY.pomin).count()) === 1,
    `button "${NAZWY.pomin}"`,
  );
  const g = [];
  for (const nm of [NAZWY.dostep, NAZWY.usuniecie])
    g.push(
      await przycisk(page, nm)
        .getAttribute('aria-pressed')
        .catch(() => null),
    );
  E.ck(
    'kontrakt.galezie',
    g.every((v) => v === 'true' || v === 'false') && g.filter((v) => v === 'true').length === 1,
    `aria-pressed ${g}`,
  );
  const still = await page
    .locator(SEL.still)
    .evaluate((i) => i.complete && i.naturalWidth > 0 && !!i.getAttribute('alt'))
    .catch(() => false);
  E.ck('kontrakt.still-z-opisem', still, 'img[data-still] loaded and has alt');
  const vh = await page.evaluate(() => innerHeight);
  const h = await page.locator(SEL.rozdzial).evaluate((e) => e.offsetHeight);
  E.ck(
    'kontrakt.zwarty-rozdzial',
    h >= 3 * vh && h <= 10 * vh,
    `chapter ${(h / vh).toFixed(1)} viewport heights (3..10)`,
  );
  await idz(page, 0.5);
  const r = await page.locator(SEL.kadr).evaluate((e) => ({
    t: e.getBoundingClientRect().top,
    h: e.getBoundingClientRect().height,
    vh: innerHeight,
  }));
  E.ck(
    'kontrakt.kadr-przylega',
    Math.abs(r.t) <= 1.5 && Math.abs(r.h - r.vh) <= 2,
    `stage top ${r.t.toFixed(1)}, height ${r.h.toFixed(0)} of ${r.vh}`,
  );
  E.ck(
    'kontrakt.bez-blokady-przewijania',
    log.consoleErrors.length === 0,
    log.consoleErrors.join(' | ').slice(0, 200),
  );
  const q = await page.evaluate(() => ({
    np: window.__qa.nonPassive,
    pr: window.__qa.prevented,
    sc: window.__qa.scrollCalls,
  }));
  E.ck(
    'kontrakt.scroll-nie-jest-przejety',
    q.np.length === 0 && q.pr.length === 0,
    `non-passive: ${q.np}; prevented: ${q.pr}`,
  );
  const css = await page.evaluate(() =>
    [
      getComputedStyle(document.documentElement).overflow,
      getComputedStyle(document.body).overflow,
    ].join('/'),
  );
  E.ck('kontrakt.html-body-bez-overflow-hidden', !/hidden|scroll/.test(css), css);
  await context.close();
}

async function postep(E) {
  const { page, context } = await E.nowy();
  await page.goto(`${E.base}/${E.query}`, { waitUntil: 'load' });
  await page.waitForTimeout(600);
  const bad = [];
  const seen = new Set();
  for (let i = 0; i <= 20; i++) {
    const p = i / 20;
    await idz(page, p, 160);
    let s = await stan(page);
    // the first takeover by the canvas compiles shaders and may hold the main thread for a moment: the attribute
    // has to catch up within 1.5 s (a state that never follows the scroll is still a failure)
    for (let t = 0; t < 1500 && Math.abs(s.postep - s.uklad) > 0.02; t += 100) {
      await page.waitForTimeout(100);
      s = await stan(page);
    }
    seen.add(s.akt);
    if (Math.abs(s.postep - s.uklad) > 0.02)
      bad.push(`p=${p}: data-postep ${s.postep} vs layout ${s.uklad.toFixed(3)} after 1.5 s`);
    if (!aktOk(s.akt, s.postep)) bad.push(`p=${p}: data-akt ${s.akt} for progress ${s.postep}`);
  }
  E.ck('postep.zgodny-z-przewijaniem', bad.length === 0, bad.slice(0, 3).join('; '));
  // "visible" is what the eye gets: no hidden attribute, boxes, visibility and the product of opacities up the tree
  const widoczny = () =>
    page
      .locator(SEL.napis)
      .evaluate(
        (e) => {
          if (e.hidden || !e.getClientRects().length) return false;
          let o = 1;
          for (let n = e; n; n = n.parentElement) {
            const c = getComputedStyle(n);
            if (c.visibility === 'hidden' || c.display === 'none') return false;
            o *= parseFloat(c.opacity);
          }
          return o > 0.5 && /Brak\s+w\s+mapie/.test(e.textContent);
        },
        undefined,
        { timeout: 500 },
      ) // a missing element must fail fast, not wait 30 s
      .catch(() => false);
  const poczekaj = async (cel) => {
    let v = await widoczny();
    for (let t = 0; t < 1500 && v !== cel; t += 100) {
      await page.waitForTimeout(100);
      v = await widoczny();
    }
    return v;
  };
  await idz(page, 0.5, 250);
  const napis = await poczekaj(true);
  await idz(page, 0.1, 250);
  const napis0 = await poczekaj(false);
  E.ck(
    'postep.napis-brak-w-mapie-w-HTML',
    napis && !napis0,
    `visible in the anamorphosis act: ${napis}; visible at 10 %: ${napis0}`,
  );
  E.ck(
    'postep.wszystkie-akty',
    AKTY.every(([id]) => seen.has(id)),
    `seen ${[...seen]}`,
  );
  await context.close();
}

async function okna(E) {
  for (const vp of OKNA) {
    const { page, context } = await E.nowy({
      w: vp.w,
      h: vp.h,
      mobile: !!vp.mobile,
      dpr: vp.dpr ?? 1,
    });
    await page.goto(`${E.base}/${E.query}`, { waitUntil: 'load' });
    await page.waitForTimeout(500);
    const bad = [];
    for (const p of [0, 0.5, MIEJSCA.wybor, 1]) {
      await idz(page, p, 200);
      // two frames drawn after the jump: on a busy machine 200 ms may pass without any
      await page.evaluate(
        () => new Promise((ok) => requestAnimationFrame(() => requestAnimationFrame(ok))),
      );
      const m = await page.evaluate(
        ([sel, pomin, dostep]) => {
          const inView = (e) => {
            if (!e) return false;
            const r = e.getBoundingClientRect();
            return (
              r.width > 0 &&
              r.left >= -1 &&
              r.top >= -1 &&
              r.right <= innerWidth + 1 &&
              r.bottom <= innerHeight + 1
            );
          };
          const btn = (n) =>
            [...document.querySelectorAll(`${sel} button`)].find((b) => b.textContent.trim() === n);
          const k = document.querySelector(`${sel} [data-scena-kadr]`);
          return {
            over: document.documentElement.scrollWidth - innerWidth,
            stage: k ? [k.clientWidth, k.clientHeight] : null,
            pomin: inView(btn(pomin)),
            dostep: inView(btn(dostep)),
            vw: innerWidth,
            vh: innerHeight,
          };
        },
        [SEL.rozdzial, NAZWY.pomin, NAZWY.dostep],
      );
      if (m.over > 1) bad.push(`p=${p}: horizontal overflow ${m.over}px`);
      if (!m.stage || Math.abs(m.stage[1] - m.vh) > 2 || m.stage[0] > m.vw + 1)
        bad.push(`p=${p}: stage ${m.stage} in ${m.vw}x${m.vh}`);
      if (!m.pomin || !m.dostep)
        bad.push(`p=${p}: controls outside the viewport (pomin ${m.pomin}, dostep ${m.dostep})`);
      // a control must be what the pointer hits at its centre (nothing laid over it)
      const hit = await page.evaluate(
        ([sec, names]) =>
          names.map((n) => {
            const b = [...document.querySelectorAll(`${sec} button`)].find(
              (x) => x.textContent.trim() === n,
            );
            if (!b) return `${n}: missing`;
            const r = b.getBoundingClientRect();
            const e = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
            return e && (e === b || b.contains(e))
              ? null
              : `${n}: covered by <${e?.tagName?.toLowerCase()} class="${e?.className}">`;
          }),
        [
          SEL.rozdzial,
          p === MIEJSCA.wybor
            ? [NAZWY.pomin, NAZWY.dostep, NAZWY.usuniecie]
            : p === 0 || p === 1
              ? [] // no skip control on the first screen, nor at the end, where the report lies over the frame
              : [NAZWY.pomin],
        ],
      );
      if (p === 0 || p === 1) {
        await page.waitForTimeout(350); // it fades for a quarter of a second
        const lezy = await page.evaluate(
          ([sec, nazwa]) => {
            const b = [...document.querySelectorAll(`${sec} button`)].find(
              (x) => x.textContent.trim() === nazwa,
            );
            const s = getComputedStyle(b);
            return s.opacity !== '0' || s.pointerEvents !== 'none';
          },
          [SEL.rozdzial, NAZWY.pomin],
        );
        if (lezy) bad.push(`p=${p}: the hidden skip control still shows or takes the pointer`);
      }
      for (const h of hit.filter(Boolean)) bad.push(`p=${p}: ${h}`);
    }
    const st = await page.evaluate(() => {
      const ps = [...document.querySelectorAll('main p')].filter(
        (p) =>
          p.textContent.trim().length > 160 &&
          p.getClientRects().length &&
          getComputedStyle(p).display !== 'none' &&
          !p.closest('[data-raport]') &&
          !p.querySelector('.przycisk, button'), // a row of buttons is not running text
      );
      const sizes = ps.map((p) => parseFloat(getComputedStyle(p).fontSize));
      const cpl = ps.map((p) => {
        const lh =
          parseFloat(getComputedStyle(p).lineHeight) ||
          parseFloat(getComputedStyle(p).fontSize) * 1.3;
        const lines = Math.max(1, Math.round(p.getBoundingClientRect().height / lh));
        return p.textContent.replace(/\s+/g, ' ').trim().length / lines;
      });
      return { min: Math.min(...sizes), maxCpl: Math.max(...cpl), n: ps.length };
    });
    if (st.n && st.min < 16) bad.push(`body text ${st.min}px (< 16)`);
    if (st.n && st.maxCpl > 85) bad.push(`line of ${Math.round(st.maxCpl)} characters (> 85)`);
    E.ck(
      `okna.${vp.name}`,
      bad.length === 0,
      bad.slice(0, 3).join('; ') ||
        `${st.n} paragraphs, min ${st.min}px, max ${Math.round(st.maxCpl)} chars/line`,
    );
    await context.close();
  }
}

async function zoom(E) {
  // 200 % browser zoom = half the CSS pixels at twice the density; 400 % for the 1440 desktop is 360 CSS px.
  for (const [nm, w, h] of [
    ['1440@200', 720, 450],
    ['1366@200', 683, 384],
    ['1440@400', 360, 225],
  ]) {
    const { page, context } = await E.nowy({ w, h, dpr: 1440 / w });
    await page.goto(`${E.base}/${E.query}`, { waitUntil: 'load' });
    await page.waitForTimeout(500);
    const bad = [];
    for (const p of [0, 0.5, 1]) {
      await idz(page, p, 200);
      const m = await page.evaluate(
        ([pomin]) => {
          const b = [...document.querySelectorAll('button')].find(
            (x) => x.textContent.trim() === pomin,
          );
          const r = b?.getBoundingClientRect();
          return {
            over: document.documentElement.scrollWidth - innerWidth,
            ok:
              !!r &&
              r.left >= -1 &&
              r.right <= innerWidth + 1 &&
              r.bottom <= innerHeight + 1 &&
              r.top >= -1,
          };
        },
        [NAZWY.pomin],
      );
      if (m.over > 1) bad.push(`p=${p}: overflow ${m.over}px`);
      if (!m.ok) bad.push(`p=${p}: "${NAZWY.pomin}" not reachable`);
    }
    E.ck(`zoom.${nm}`, bad.length === 0, bad.slice(0, 3).join('; '));
    await context.close();
  }
}

async function klawiatura(E) {
  const { page, context } = await E.nowy();
  await page.goto(`${E.base}/${E.query}`, { waitUntil: 'load' });
  await page.waitForTimeout(500);
  await idz(page, 0.2);
  const seen = new Map();
  await page.evaluate(() => document.activeElement?.blur());
  await page.evaluate(
    ([sel]) => {
      const k = document.querySelector(sel);
      k.scrollIntoView({ block: 'start' });
      document.body.focus();
    },
    [SEL.rozdzial],
  );
  // start the walk just before the chapter
  await page.evaluate(
    ([sel]) => {
      const t = document.createElement('span');
      t.tabIndex = 0;
      t.id = '__start';
      document.querySelector(sel).before(t);
      t.focus();
    },
    [SEL.rozdzial],
  );
  const bad = [];
  for (let i = 0; i < 25; i++) {
    await page.keyboard.press('Tab');
    const f = await page.evaluate(() => {
      const e = document.activeElement;
      if (!e || e === document.body) return null;
      const r = e.getBoundingClientRect();
      const cs = getComputedStyle(e);
      const ring =
        (cs.outlineStyle !== 'none' && parseFloat(cs.outlineWidth) > 0) ||
        (cs.boxShadow && cs.boxShadow !== 'none');
      return {
        name: e.textContent.trim().slice(0, 30),
        tag: e.tagName,
        visible: r.width > 0 && r.bottom > 0 && r.top < innerHeight,
        ring,
      };
    });
    if (!f) continue;
    if (!seen.has(f.name)) seen.set(f.name, f);
    if (f.name === NAZWY.usuniecie) break;
  }
  for (const nm of [NAZWY.pomin, NAZWY.dostep, NAZWY.usuniecie]) {
    const f = seen.get(nm);
    if (!f) bad.push(`"${nm}" not reached with Tab`);
    else {
      if (!f.visible) bad.push(`"${nm}" focused but not visible`);
      if (!f.ring) bad.push(`"${nm}" has no focus indicator`);
    }
  }
  E.ck('klawiatura.tab-dochodzi-i-widac-fokus', bad.length === 0, bad.join('; '));
  // Space/Enter on a branch button
  await przycisk(page, NAZWY.usuniecie).focus();
  await page.keyboard.press('Enter');
  await page.waitForTimeout(150);
  let s = await stan(page);
  E.ck(
    'klawiatura.enter-wybiera-galaz',
    s.galaz === 'usuniecie' &&
      (await przycisk(page, NAZWY.usuniecie).getAttribute('aria-pressed')) === 'true',
    `data-galaz=${s.galaz}`,
  );
  await przycisk(page, NAZWY.dostep).focus();
  await page.keyboard.press('Space');
  await page.waitForTimeout(150);
  s = await stan(page);
  E.ck('klawiatura.spacja-wybiera-galaz', s.galaz === 'dostep', `data-galaz=${s.galaz}`);
  // skip
  await przycisk(page, NAZWY.pomin).focus();
  await page.keyboard.press('Enter');
  await ustal(page);
  s = await stan(page);
  const foc = await page.evaluate(
    ([r]) => document.querySelector(r)?.contains(document.activeElement),
    [SEL.raport],
  );
  E.ck(
    'klawiatura.pomin-przenosi-do-raportu',
    s.uklad >= 0.97 && foc,
    `progress ${s.uklad.toFixed(2)}, focus in report: ${foc}`,
  );
  // keys that scroll
  await idz(page, 0.3);
  await page.evaluate(() => document.activeElement?.blur());
  const y0 = (await stan(page)).y;
  await page.keyboard.press('PageDown');
  // a key scroll may start late while the main thread is busy (the first canvas takeover): give it 3 s to move
  const poRuchu = async (z, max) => {
    for (let t = 0; t < 3000; t += 150) {
      await page.waitForTimeout(150);
      if ((await page.evaluate(() => Math.round(scrollY))) !== z) break;
    }
    return ustal(page, max);
  };
  const y1 = await poRuchu(y0, 4000);
  await page.keyboard.press('End');
  const y2 = await poRuchu(y1, 8000);
  await page.keyboard.press('Home');
  const y3 = await poRuchu(y2, 8000);
  E.ck(
    'klawiatura.klawisze-przewijaja',
    y1 > y0 && y2 > y1 && y3 < y2 / 4,
    `y ${y0} -> PageDown ${y1} -> End ${y2} -> Home ${y3}`,
  );
  const pr = await page.evaluate(() => window.__qa.prevented);
  E.ck('klawiatura.strona-nie-polyka-klawiszy', pr.length === 0, pr.join(','));
  await context.close();
}

async function przeladowanie(E) {
  const { page, log, context } = await E.nowy();
  await page.goto(`${E.base}/${E.query}`, { waitUntil: 'load' });
  await page.waitForTimeout(500);
  await kliknij(page, NAZWY.usuniecie);
  await idz(page, 0.5, 300);
  const before = await stan(page);
  await page.reload({ waitUntil: 'load' });
  await page.waitForTimeout(900);
  const s = await stan(page);
  E.ck(
    'przeladowanie.pozycja-w-scenie-zachowana',
    Math.abs(s.uklad - before.uklad) <= 0.05,
    `before ${before.uklad.toFixed(3)}, after ${s.uklad.toFixed(3)} (the page must not change the layout height after the browser restored the scroll)`,
  );
  E.ck(
    'przeladowanie.stan-zgodny-z-pozycja',
    Math.abs(s.postep - s.uklad) <= 0.03 && aktOk(s.akt, s.postep),
    `layout ${s.uklad.toFixed(3)} state ${s.postep} act ${s.akt}`,
  );
  E.ck(
    'przeladowanie.galaz-zachowana',
    s.galaz === before.galaz &&
      (await przycisk(page, NAZWY.usuniecie).getAttribute('aria-pressed')) === 'true',
    `data-galaz ${s.galaz}`,
  );
  const png = await shot(page);
  const sd = await rozrzut(E.helper, png);
  E.ck(
    'przeladowanie.kadr-niepusty',
    sd > 0.02 && ['canvas', 'still'].includes(s.render),
    `luminance spread ${sd.toFixed(3)}, render ${s.render}`,
  );
  E.ck(
    'przeladowanie.bez-bledow',
    log.consoleErrors.length === 0,
    log.consoleErrors.join(' | ').slice(0, 200),
  );
  await context.close();
}

async function orientacja(E) {
  const { page, context } = await E.nowy({ w: 390, h: 844, mobile: true, dpr: 2 });
  await page.goto(`${E.base}/${E.query}`, { waitUntil: 'load' });
  await page.waitForTimeout(500);
  await idz(page, 0.6, 250);
  const bad = [];
  for (const [w, h] of [
    [844, 390],
    [390, 844],
  ]) {
    await page.setViewportSize({ width: w, height: h });
    await page.waitForTimeout(700);
    const s = await stan(page);
    const m = await page.evaluate(
      ([pomin]) => {
        const c = document.querySelector('section.rozdzial-sceny canvas');
        const k = document.querySelector('section.rozdzial-sceny [data-scena-kadr]');
        const b = [...document.querySelectorAll('button')]
          .find((x) => x.textContent.trim() === pomin)
          .getBoundingClientRect();
        return {
          over: document.documentElement.scrollWidth - innerWidth,
          cw: c && !c.hidden ? c.width : null,
          kw: k.clientWidth * Math.min(devicePixelRatio, 2),
          pomin: b.right <= innerWidth + 1 && b.bottom <= innerHeight + 1 && b.top >= -1,
        };
      },
      [NAZWY.pomin],
    );
    if (Math.abs(s.postep - s.uklad) > 0.03)
      bad.push(`${w}x${h}: state ${s.postep} vs layout ${s.uklad.toFixed(3)}`);
    if (m.over > 1) bad.push(`${w}x${h}: overflow ${m.over}`);
    if (m.cw !== null && Math.abs(m.cw - m.kw) > 3)
      bad.push(`${w}x${h}: canvas ${m.cw}px for stage ${m.kw}px`);
    if (!m.pomin) bad.push(`${w}x${h}: skip button outside the viewport`);
    const sd = await rozrzut(E.helper, await shot(page));
    if (sd < 0.02) bad.push(`${w}x${h}: blank frame`);
  }
  E.ck('orientacja.zmiana-w-srodku-sceny', bad.length === 0, bad.slice(0, 3).join('; '));
  await context.close();
}

async function szybki(E) {
  const { page, log, context } = await E.nowy();
  await page.goto(`${E.base}/${E.query}`, { waitUntil: 'load' });
  await page.waitForTimeout(500);
  for (const p of [1, 0, 0.5, 0.2, 0.9, 0.1, 1, 0.44]) await idz(page, p, 25);
  await page.waitForTimeout(700);
  let s = await stan(page);
  E.ck(
    'szybki.skoki-bez-kolejki',
    Math.abs(s.postep - 0.44) <= 0.03 &&
      aktOk(s.akt, s.postep) &&
      Math.abs(s.postep - s.uklad) <= 0.02,
    `after jumps: state ${s.postep}, layout ${s.uklad.toFixed(3)}, act ${s.akt}`,
  );
  // The wheel is for the live scene: its take-over is one event of the start and no part of the silence that is measured below
  for (let t = 0; t < 12000 && (await stan(page)).render !== 'canvas'; t += 250)
    await page.waitForTimeout(250);
  await page.waitForTimeout(400);
  await page.mouse.move(400, 400);
  for (let i = 0; i < 12; i++) await page.mouse.wheel(0, i % 2 ? -2600 : 3200);
  await ustal(page);
  s = await stan(page);
  E.ck(
    'szybki.kolo-w-gore-i-w-dol',
    Math.abs(s.postep - s.uklad) <= 0.02 && aktOk(s.akt, s.postep),
    `state ${s.postep}, layout ${s.uklad.toFixed(3)}`,
  );
  const sd = await rozrzut(E.helper, await shot(page));
  E.ck('szybki.kadr-kompletny', sd > 0.02, `spread ${sd.toFixed(3)}`);
  const r0 = await raf(page);
  await page.waitForTimeout(1200);
  const pend = await page.evaluate(() => window.__qa.pending);
  E.ck(
    'szybki.po-wszystkim-cisza',
    (await raf(page)) === r0 && pend === 0,
    `rAF calls in 1.2 s ${(await raf(page)) - r0}, pending ${pend}`,
  );
  E.ck(
    'szybki.bez-bledow',
    log.consoleErrors.length === 0,
    log.consoleErrors.join(' | ').slice(0, 200),
  );
  await context.close();
}

async function galezie(E) {
  const { page, context } = await E.nowy();
  await page.goto(`${E.base}/${E.query}`, { waitUntil: 'load' });
  await page.waitForTimeout(500);
  // scrolling works without choosing anything
  const seen = new Set();
  for (let i = 0; i <= 10; i++) {
    await idz(page, i / 10, 120);
    seen.add((await stan(page)).akt);
  }
  E.ck(
    'galezie.przewijanie-bez-wyboru',
    seen.has('wybor') && seen.has('cien') && (await stan(page)).galaz === 'dostep',
    `acts ${[...seen]}`,
  );
  await idz(page, MIEJSCA.wybor, 300);
  const a = await stan(page);
  const shA = await shot(page);
  await kliknij(page, NAZWY.usuniecie);
  await page.waitForTimeout(400);
  const b = await stan(page);
  const shB = await shot(page);
  E.ck(
    'galezie.zmiana-z-biezacej-pozycji',
    Math.abs(b.y - a.y) <= 2 && Math.abs(b.postep - a.postep) <= 0.01 && b.galaz === 'usuniecie',
    `y ${a.y} -> ${b.y}, progress ${a.postep} -> ${b.postep}, branch ${b.galaz}`,
  );
  const ap = [
    await przycisk(page, NAZWY.dostep).getAttribute('aria-pressed'),
    await przycisk(page, NAZWY.usuniecie).getAttribute('aria-pressed'),
  ];
  E.ck('galezie.stan-przyciskow', ap.join() === 'false,true', `aria-pressed ${ap}`);
  const d = await rozni(E.helper, shA, shB);
  E.zapisz('galezie-dostep-vs-usuniecie.png', d.overlay);
  E.ck(
    'galezie.wybor-zmienia-obraz',
    d.mean > 0.002,
    `mean difference ${d.mean.toFixed(4)} (needs > 0.002)`,
  );
  await idz(page, 0.2, 200);
  await idz(page, MIEJSCA.wybor, 300);
  E.ck(
    'galezie.wybor-przetrwal-powrot',
    (await stan(page)).galaz === 'usuniecie',
    `data-galaz ${(await stan(page)).galaz}`,
  );
  await kliknij(page, NAZWY.dostep);
  await page.waitForTimeout(200);
  E.ck('galezie.przelaczanie-w-obie-strony', (await stan(page)).galaz === 'dostep', '');
  await context.close();
}

// A real mouse moves over the stage in every act, before and after the scene takes over: films made without a pointer
// never see an error of the pointer's reflection.
async function wskaznik(E) {
  const { page, context } = await E.nowy();
  const bledy = [];
  page.on('pageerror', (e) => bledy.push(e.message));
  await page.goto(`${E.base}/${E.query}`, { waitUntil: 'load' });
  const ruszaj = async () => {
    for (let i = 0; i <= 12; i++) {
      await page.mouse.move(120 + i * 90, 160 + ((i * 137) % 560));
      await page.waitForTimeout(30);
    }
  };
  await ruszaj();
  for (let t = 0; t < 12000 && (await stan(page)).render !== 'canvas'; t += 250)
    await page.waitForTimeout(250);
  for (const p of [0, 0.05, 0.2, 0.28, 0.36, 0.5, MIEJSCA.wybor, 0.9, 1]) {
    await idz(page, p, 200);
    await ruszaj();
  }
  const s = await stan(page);
  E.ck(
    'wskaznik.ruch-myszy-bez-bledow',
    bledy.length === 0 && s.render === 'canvas',
    `${bledy.length} page errors${bledy.length ? `, first: ${bledy[0].slice(0, 120)}` : ''}; render ${s.render}`,
  );
  await context.close();
}

async function powtorka(E) {
  const { page, context } = await E.nowy();
  await page.goto(`${E.base}/${E.query}`, { waitUntil: 'load' });
  await page.waitForTimeout(500);
  const pts = [0.05, 0.2, 0.35, 0.5, 0.65, 0.8, 0.95, 1];
  const pass = async () => {
    const out = [];
    for (const p of pts) {
      await idz(page, p);
      // the picture follows the scroll softly (approved by the owner): compare only after it has arrived
      await page
        .waitForFunction(
          ([sel, atr]) => document.querySelector(sel).getAttribute(atr) === '0',
          [SEL.rozdzial, ATR.ruch],
          { timeout: 4000 },
        )
        .catch(() => undefined);
      await page.waitForTimeout(1500); // the settled picture: in motion the scene draws as fine as the card can
      out.push(await shot(page));
    }
    return out;
  };
  // the quarry needs up to 4 s after a cold start and the controller holds the still of its act until then:
  // wait in the act of the quarry so that the two passes compare the settled picture, not the warm-up
  await idz(page, 0.35, 300);
  await page.waitForTimeout(4500);
  await idz(page, 0, 300);
  const first = await pass();
  await idz(page, 0, 300);
  const second = await pass();
  const bad = [];
  for (let i = 0; i < pts.length; i++) {
    const d = await rozni(E.helper, first[i], second[i]);
    if (d.mean > 0.004) bad.push(`p=${pts[i]}: ${d.mean.toFixed(4)}`);
  }
  E.ck(
    'powtorka.drugi-przebieg-taki-sam',
    bad.length === 0,
    bad.join('; ') || 'second pass equals the first at 8 points',
  );
  await context.close();
}

async function kopiowanie(E) {
  const { page, context } = await E.nowy();
  await page.goto(`${E.base}/${E.query}`, { waitUntil: 'load' });
  await page.waitForTimeout(500);
  const n = await page.locator(SEL.kopiuj).count();
  const bad = [];
  for (let i = 0; i < Math.min(n, 4); i++) {
    const b = page.locator(SEL.kopiuj).nth(i);
    const src = await b.evaluate((e) =>
      (e.closest('.wiersz, .gha-code') ?? e.parentElement)
        .querySelector('[data-copy-src]')
        ?.textContent.trim(),
    );
    // the commands stand one at a time: where a button is put away, its step (or its folded part) is opened first, as a visitor does it
    if (!(await b.isVisible())) {
      const uchwyt = await b.evaluateHandle(
        (e) =>
          e.closest('details:not([open])')?.querySelector('summary') ??
          e.closest('[data-krok-polecenie]')?.querySelector('label'),
      );
      await uchwyt.asElement()?.click({ timeout: 5000 });
      await page.waitForTimeout(700);
    }
    await b.scrollIntoViewIfNeeded({ timeout: 5000 });
    await page.evaluate(() => navigator.clipboard.writeText('stale'));
    await b.click();
    await page.waitForTimeout(250);
    // the Windows clipboard hands multi-line text back with CRLF (proved: the same text, only line ends differ): compare line content
    const clip = (await page.evaluate(() => navigator.clipboard.readText())).replace(/\r\n/g, '\n');
    const label = (await b.textContent()).trim();
    if (clip !== src) bad.push(`#${i}: clipboard "${clip.slice(0, 40)}" != "${src?.slice(0, 40)}"`);
    if (label === 'Kopiuj') bad.push(`#${i}: no confirmation on the button`);
  }
  E.ck(
    'kopiowanie.schowek-i-potwierdzenie',
    n >= 4 && bad.length === 0,
    `${n} buttons; ${bad.join('; ')}`,
  );
  await context.close();
}

async function formularz(E) {
  const c = await E.nowy();
  const { page, log, stub } = c;
  await page.goto(`${E.base}/${E.query}`, { waitUntil: 'load' });
  await page.waitForTimeout(500);
  const start = { w: log.writes.length, x: log.external.length, d: log.demo.length };
  await page.locator(SEL.wyslij).scrollIntoViewIfNeeded();
  await page.locator(SEL.wyslij).click();
  const tekst = async () => (await page.locator(SEL.komunikat).textContent()).trim();
  const fokus = () => page.evaluate(() => document.activeElement?.id);
  E.ck(
    'formularz.pusty',
    (await tekst()) === KOMUNIKATY.imie && (await fokus()) === SEL.imie.slice(1),
    `"${await tekst()}", focus ${await fokus()}`,
  );
  await page.fill(SEL.imie, 'Testowy Użytkownik');
  await page.fill(SEL.email, 'nie-jest-adresem');
  await page.locator(SEL.wyslij).click();
  E.ck(
    'formularz.zly-email',
    (await tekst()) === KOMUNIKATY.email &&
      (await page.getAttribute(SEL.email, 'aria-invalid')) === 'true',
    await tekst(),
  );
  await page.fill(SEL.email, 'qa@example.invalid');
  E.ck('formularz.zgoda-nie-jest-zaznaczona-domyslnie', !(await page.isChecked(SEL.zgoda)), '');
  await page.locator(SEL.wyslij).click();
  E.ck('formularz.brak-zgody', (await tekst()) === KOMUNIKATY.zgoda, await tekst());
  const live = await page
    .locator(SEL.komunikat)
    .evaluate((m) => `${m.getAttribute('role') ?? ''} ${m.getAttribute('aria-live') ?? ''}`.trim());
  E.ck('formularz.komunikat-jest-ogloszony', live.length > 0, live);
  E.ck(
    'formularz.walidacja-bez-ruchu-w-sieci',
    // lazy pictures of our own origin are not a leak of the form: only a POST, a foreign host or the endpoint count
    log.writes.length === start.w &&
      log.external.length === start.x &&
      log.demo.length === start.d &&
      stub.calls.length === 0,
    [...log.writes.slice(start.w), ...log.external.slice(start.x), ...log.demo.slice(start.d)].join(
      '; ',
    ) || 'no POST, no foreign host, no endpoint call',
  );
  // honeypot: nothing is sent
  await page.check(SEL.zgoda);
  await page.evaluate((s) => {
    document.querySelector(s).value = 'http://spam.invalid';
  }, SEL.miod);
  await page.locator(SEL.wyslij).click();
  await page.waitForTimeout(400);
  E.ck(
    'formularz.honeypot-nic-nie-wysyla',
    stub.calls.length === 0 && log.demo.length === 0,
    `stub calls ${stub.calls.length}`,
  );
  await page.reload({ waitUntil: 'load' });
  await page.waitForTimeout(400);
  // server error: no success
  stub.status = 500;
  stub.body = '{"error":"x"}';
  const fill = async () => {
    await page.fill(SEL.imie, 'Testowy Użytkownik');
    await page.fill(SEL.email, 'qa@example.invalid');
    await page.fill('#f-company', 'Firma Testowa');
    await page.check(SEL.zgoda);
  };
  await page.locator(SEL.wyslij).scrollIntoViewIfNeeded();
  await fill();
  await page.locator(SEL.wyslij).click();
  await page.waitForTimeout(600);
  const doneHidden = await page
    .locator(SEL.gotowe)
    .evaluate((e) => e.hidden || getComputedStyle(e).display === 'none');
  E.ck(
    'formularz.blad-serwera-nie-pokazuje-sukcesu',
    stub.calls.length === 1 &&
      doneHidden &&
      (await tekst()).startsWith(KOMUNIKATY.blad) &&
      !(await page.locator(SEL.wyslij).isDisabled()),
    `calls ${stub.calls.length}, done hidden ${doneHidden}, "${await tekst()}"`,
  );
  // success only on a confirmed answer
  stub.status = 200;
  await page.locator(SEL.wyslij).click();
  await page.waitForTimeout(600);
  const doneShown = await page.locator(SEL.gotowe).isVisible();
  const title = (await page.locator('#formDoneTitle').textContent()).trim();
  E.ck(
    'formularz.sukces-po-potwierdzeniu',
    doneShown && title === KOMUNIKATY.ok && stub.calls.length === 2,
    `visible ${doneShown}, "${title}", calls ${stub.calls.length}`,
  );
  let payload = {};
  try {
    payload = JSON.parse(stub.calls[1].body);
  } catch {
    /* reported below */
  }
  E.ck(
    'formularz.ladunek',
    stub.calls[1]?.method === 'POST' &&
      payload.name === 'Testowy Użytkownik' &&
      payload.email === 'qa@example.invalid' &&
      payload.company === 'Firma Testowa' &&
      'size' in payload &&
      'message' in payload &&
      !('password' in payload),
    JSON.stringify(Object.keys(payload)),
  );
  E.ck(
    'formularz.prawdziwy-endpoint-nigdy-nie-wywolany',
    log.demo.length === 0 &&
      !log.all.some((l) => REAL_HOST && l.includes(REAL_HOST)) &&
      log.writes.every((w) => w.endsWith('/__stub')),
    `demo ${log.demo.join(',')}; writes ${log.writes.join(',')}`,
  );
  E.ck(
    'formularz.nic-nie-wychodzi-poza-127.0.0.1',
    log.external.length === 0,
    log.external.join(', '),
  );
  await c.context.close();
}

/**
 * The four places have their names: in the act of the question by name alone, in the act of the choice with what happens there, for both branches. Each is fully there, whole
 * inside the window, and no two lie on one another. The same is asked of the live scene and of the stills.
 */
async function nazwyMiejsc(page) {
  const bad = [];
  for (const [p, galaz, zDrugim] of [
    [MIEJSCA.slowa[4], null, false],
    [MIEJSCA.wybor, NAZWY.dostep, true],
    [MIEJSCA.wybor, NAZWY.usuniecie, true],
  ]) {
    await idz(page, p, 500);
    if (galaz) await kliknij(page, galaz);
    await page.waitForTimeout(900);
    const N = await page.evaluate(
      (sel) =>
        [...document.querySelectorAll(`${sel} .etykieta`)].map((e) => {
          const r = e.getBoundingClientRect();
          return {
            nazwa: e.querySelector('b').textContent.trim(),
            co: e.querySelector('i').textContent.trim(),
            o: Number(getComputedStyle(e).opacity),
            r: [r.left, r.top, r.right, r.bottom],
            cala: r.left >= 0 && r.top >= 0 && r.right <= innerWidth && r.bottom <= innerHeight,
          };
        }),
      SEL.rozdzial,
    );
    const gdzie = `p=${p}${galaz ? ` ${galaz}` : ''}`;
    if (N.length !== 4) bad.push(`${gdzie}: ${N.length} names`);
    for (const n of N) {
      if (n.o < 0.99) bad.push(`${gdzie}: ${n.nazwa} at opacity ${n.o}`);
      if (!n.cala) bad.push(`${gdzie}: ${n.nazwa} outside the window`);
      if (zDrugim !== n.co.length > 0) bad.push(`${gdzie}: ${n.nazwa} says "${n.co}"`);
      for (const m of N)
        if (
          m.nazwa < n.nazwa &&
          Math.min(m.r[2], n.r[2]) - Math.max(m.r[0], n.r[0]) > 1 &&
          Math.min(m.r[3], n.r[3]) - Math.max(m.r[1], n.r[1]) > 1
        )
          bad.push(`${gdzie}: ${m.nazwa} lies on ${n.nazwa}`);
    }
  }
  return bad;
}
const OKNA_NAZW = ['1440x900', '390x844', '360x800'].map((n) => OKNA.find((o) => o.name === n));

async function nazwy(E) {
  for (const [tryb, opt] of [
    ['zywa', {}],
    ['ruch-ograniczony', { reducedMotion: 'reduce' }],
    ['bez-webgl', { extraInit: NOWEBGL }],
  ])
    for (const vp of OKNA_NAZW) {
      const { page, context } = await E.nowy({ w: vp.w, h: vp.h, mobile: !!vp.mobile, ...opt });
      await page.goto(`${E.base}/${E.query}`, { waitUntil: 'load' });
      if (tryb === 'zywa')
        await page
          .waitForFunction(() => performance.getEntriesByName('scena-wnetrze').length > 0, null, {
            timeout: 30000,
            polling: 250,
          })
          .catch(() => {});
      await page.waitForTimeout(700);
      const bad = await nazwyMiejsc(page);
      E.ck(
        `nazwy.${tryb}.${vp.name}`,
        bad.length === 0,
        bad.slice(0, 4).join('; ') ||
          'four names, what happens at each in both branches, none on another',
      );
      await context.close();
    }
}

// A page that stops inside a flight of the camera: the eye goes on to the nearer whole picture (partytura.js LOTY), the same one from above and from below, the page
// itself does not move, and then nothing asks for frames any more.
async function loty(E) {
  for (const vp of [OKNA_NAZW[0], OKNA_NAZW[1]]) {
    const { page, context } = await E.nowy({ w: vp.w, h: vp.h, mobile: !!vp.mobile });
    await page.goto(`${E.base}/${E.query}`, { waitUntil: 'load' });
    await page
      .waitForFunction(() => performance.getEntriesByName('scena-wnetrze').length > 0, null, {
        timeout: 30000,
        polling: 250,
      })
      .catch(() => {});
    const bad = [];
    const stan0 = () =>
      page.evaluate((sel) => {
        const d = document.querySelector(sel).dataset;
        return { oko: Number(d.oko), ruch: d.ruch, y: scrollY };
      }, SEL.rozdzial);
    for (const [a, , b] of LOTY)
      for (const u of [0.15, 0.5, 0.85])
        for (const skad of [-0.03, 0.03]) {
          const p = a + (b - a) * u;
          for (let i = 6; i >= 0; i--) await idz(page, p + (skad * i) / 6, 16); // a wheel comes in steps: a jump would have the right picture at once
          const y = (await stan0()).y;
          await page.waitForTimeout(1500);
          const s = await stan0();
          const ma = calosc((await stan(page)).uklad);
          if (Math.abs(s.oko - ma) > 5e-4)
            bad.push(
              `p=${p.toFixed(3)} from ${skad < 0 ? 'above' : 'below'}: the eye stands at ${s.oko}, the whole picture is at ${ma}`,
            );
          if (s.ruch !== '0' || s.y !== y)
            bad.push(`p=${p.toFixed(3)}: data-ruch ${s.ruch}, page moved by ${s.y - y}`);
        }
    const r0 = await raf(page);
    await page.waitForTimeout(1000);
    const r1 = await raf(page);
    if (r1 !== r0) bad.push(`${r1 - r0} frames asked for in a second of rest`);
    E.ck(
      `loty.${vp.name}`,
      bad.length === 0,
      bad.slice(0, 3).join('; ') ||
        `${LOTY.length * 6} stops inside the flights: each ends on a whole picture, the same from both sides, then silence`,
    );
    await context.close();
  }
}

async function ruchOgraniczony(E) {
  const { page, context } = await E.nowy({ reducedMotion: 'reduce' });
  await page.goto(`${E.base}/${E.query}`, { waitUntil: 'load' });
  await page.waitForTimeout(700);
  const s = await stan(page);
  const vh = await page.evaluate(() => innerHeight);
  const h = await page.locator(SEL.rozdzial).evaluate((e) => e.offsetHeight);
  E.ck(
    'ruch-ograniczony.tryb-druk-bez-przelotu',
    s.render !== 'canvas' && h <= 4 * vh,
    `data-render=${s.render}, chapter ${(h / vh).toFixed(1)} viewport heights (<= 4)`,
  );
  E.ck('ruch-ograniczony.pomin-widoczny', await przycisk(page, NAZWY.pomin).isVisible(), '');
  // a scroll may schedule one write of the state (one rAF per jump); an animation loop would go on at rest
  const r0 = await raf(page);
  for (const p of [0, 0.5, 1]) await idz(page, p, 200);
  await page.waitForTimeout(600);
  const r1 = await raf(page);
  await page.waitForTimeout(1200);
  const r2 = await raf(page);
  E.ck(
    'ruch-ograniczony.brak-petli-animacji',
    r1 - r0 <= 6 && r2 === r1,
    `${r1 - r0} rAF calls over 3 jumps, ${r2 - r1} in the next 1.2 s at rest (needs 0)`,
  );
  await kliknij(page, NAZWY.usuniecie);
  await page.waitForTimeout(300); // the state is written on the next frame
  E.ck('ruch-ograniczony.przelacznik-dziala', (await stan(page)).galaz === 'usuniecie', '');
  const sd = await rozrzut(E.helper, await shot(page));
  E.ck('ruch-ograniczony.obraz-jest', sd > 0.02, `spread ${sd.toFixed(3)}`);
  await context.close();
}

async function bezJs(E) {
  const { page, context } = await E.nowy({ js: false });
  await page.goto(`${E.base}/${E.query}`, { waitUntil: 'load' });
  await page.waitForTimeout(500);
  const m = await page.evaluate(
    ([sec, still, form]) => {
      const s = document.querySelector(sec);
      const i = document.querySelector(still);
      const vis = (e) =>
        !!e && e.getClientRects().length > 0 && getComputedStyle(e).visibility !== 'hidden';
      const dead = [...s.querySelectorAll('button')].filter(vis).map((b) => b.textContent.trim());
      return {
        h: s.offsetHeight / innerHeight,
        // empty scroll = chapter height that no content fills: the section against the bottom of its last content box
        tail: Math.round(
          s.getBoundingClientRect().bottom -
            Math.max(
              ...[...s.querySelectorAll('.akt, article, [data-raport]')].map(
                (e) => e.getBoundingClientRect().bottom,
              ),
            ),
        ),
        still: !!i && i.complete && i.naturalWidth > 0 && vis(i),
        h1: !!document.querySelector('h1') && vis(document.querySelector('h1')),
        form: vis(document.querySelector(form)),
        mail: !!document.querySelector('a[href^="mailto:"]'),
        cta: [...document.querySelectorAll('[data-cta]')].filter(vis).length,
        dead,
      };
    },
    [SEL.rozdzial, SEL.still, SEL.formularz],
  );
  E.ck(
    'bez-js.zwarty-rozdzial-bez-pustego-przewijania',
    // without JavaScript the seven acts are plain text in flow: the height is their sum (3.6 viewport heights at 1440x900,
    // checked on the picture prog2/bezjs-1440b.png: text and picture, no blank stretch), so the test measures blank scroll
    m.h <= 5 && m.tail <= 4,
    `${m.h.toFixed(1)} viewport heights (<= 5), blank tail ${m.tail}px (<= 4)`,
  );
  E.ck(
    'bez-js.obraz-i-tekst',
    m.still && m.h1 && m.form && m.mail && m.cta >= 4,
    `still ${m.still}, h1 ${m.h1}, form ${m.form}, mailto ${m.mail}, visible CTAs ${m.cta}`,
  );
  E.ck('bez-js.brak-martwych-przyciskow', m.dead.length === 0, m.dead.join(', '));
  await context.close();
}

// The stills of the acts weigh as much as the whole live inside. With a live picture nobody needs them; without one the still of every act must stand there.
async function kadryAktow(E) {
  const otworz = async (opcje) => {
    const o = await E.nowy(opcje),
      prosby = [];
    o.page.on('request', (r) => {
      const m = /\/kadry\/(akt-[\w-]+)\./.exec(r.url());
      if (m) prosby.push(m[1]);
    });
    await o.page.goto(`${E.base}/${E.query}`, { waitUntil: 'load' });
    return { ...o, prosby };
  };
  {
    const { page, context, prosby } = await otworz({ viewport: { width: 1440, height: 900 } });
    const gotowe = await page
      .waitForFunction(
        ([sel, atr]) =>
          document.querySelector(sel).getAttribute(atr) === 'canvas' &&
          performance.getEntriesByName('scena-wnetrze').length > 0,
        [SEL.rozdzial, ATR.render],
        { timeout: 30000 },
      )
      .then(() => true)
      .catch(() => false);
    for (const p of [...MIEJSCA.slowa, ...[...MIEJSCA.slowa].reverse()]) await idz(page, p, 160);
    E.ck(
      'kadry-aktow.zywa-scena-ich-nie-pobiera',
      gotowe && prosby.length === 0,
      gotowe ? `${prosby.length} fetched ${prosby.join(' ')}` : 'the inside was not ready in 30 s',
    );
    await context.close();
  }
  for (const [nazwa, opcje] of [
    ['bez-ruchu', { reducedMotion: 'reduce' }],
    ['bez-webgl', { extraInit: NOWEBGL }],
  ]) {
    const { page, context } = await otworz(opcje);
    await page.waitForTimeout(500);
    const braki = [];
    for (const p of MIEJSCA.slowa.filter((q) => q > 0.1)) {
      await idz(page, p, 100);
      const akt = aktPrzy(p);
      await page
        .waitForFunction(
          (akt) => {
            const k = [...document.querySelectorAll(`[data-kadr-akt="${akt}"]`)].find(
                (e) => getComputedStyle(e).display !== 'none',
              ),
              i = k?.querySelector('img');
            return !!i && i.complete && i.naturalWidth > 0 && getComputedStyle(k).opacity === '1';
          },
          akt,
          { timeout: 4000 },
        )
        .catch(() => braki.push(`${akt} at ${p}`));
    }
    E.ck(
      `kadry-aktow.${nazwa}-stoja`,
      braki.length === 0,
      braki.join(', ') || 'every act has its still',
    );
    await context.close();
  }
}

async function bezWebgl(E) {
  // the WebGL reference is made first and its context closed: two live pages in one browser would throttle each other
  const ref = await E.nowy();
  await ref.page.goto(`${E.base}/${E.query}`, { waitUntil: 'load' });
  await ref.page.waitForTimeout(1200);
  await idz(ref.page, 0, 400);
  const zGl = await shot(ref.page);
  await ref.context.close();
  const { page, log, context } = await E.nowy({ extraInit: NOWEBGL });
  await page.goto(`${E.base}/${E.query}`, { waitUntil: 'load' });
  await page.waitForTimeout(700);
  const s = await stan(page);
  const canvasShown = await page
    .locator(SEL.canvas)
    .evaluate(
      (c) =>
        !c.hidden &&
        getComputedStyle(c).display !== 'none' &&
        getComputedStyle(c).visibility !== 'hidden',
    )
    .catch(() => false);
  E.ck(
    'bez-webgl.tryb-obrazu',
    ['still', 'druk'].includes(s.render) && !canvasShown,
    `data-render=${s.render}, canvas visible ${canvasShown}`,
  );
  const sd = await rozrzut(E.helper, await shot(page));
  E.ck('bez-webgl.obraz-niepusty', sd > 0.02, `spread ${sd.toFixed(3)}`);
  await idz(page, 0, 300);
  const bezGl = await shot(page);
  const dg = await rozni(E.helper, bezGl, zGl);
  E.zapisz('bez-webgl-vs-webgl.png', dg.overlay);
  E.ck(
    'bez-webgl.obraz-jak-przy-WebGL',
    dg.mean <= PROG.handoverStill && dg.share <= PROG.handoverStillShare,
    `mean difference ${dg.mean.toFixed(4)}, cells over 0.15 ${(dg.share * 100).toFixed(2)} %`,
  );
  await kliknij(page, NAZWY.usuniecie);
  await idz(page, MIEJSCA.wybor, 250);
  E.ck(
    'bez-webgl.przelaczniki-dzialaja',
    (await stan(page)).galaz === 'usuniecie' &&
      (await przycisk(page, NAZWY.usuniecie).getAttribute('aria-pressed')) === 'true',
    '',
  );
  await kliknij(page, NAZWY.pomin);
  await ustal(page);
  E.ck(
    'bez-webgl.pomin-dziala',
    (await stan(page)).uklad >= 0.97,
    `progress ${(await stan(page)).uklad.toFixed(2)}`,
  );
  E.ck(
    'bez-webgl.cta-widoczne',
    await page.locator(SEL.cta).first().isVisible(),
    `first ${SEL.cta}`,
  );
  E.ck(
    'bez-webgl.bez-bledow',
    log.consoleErrors.length === 0,
    log.consoleErrors.join(' | ').slice(0, 200),
  );
  await context.close();
}

async function utrataKontekstu(E) {
  const { page, log, context } = await E.nowy();
  await page.goto(`${E.base}/${E.query}`, { waitUntil: 'load' });
  await page.waitForTimeout(700);
  await idz(page, 0.3, 250);
  // the canvas is taken over after the scene's first frame (the quarry needs up to 4 s on a cold start)
  let before = await stan(page);
  for (let t = 0; t < 8000 && before.render !== 'canvas'; t += 250) {
    await page.waitForTimeout(250);
    before = await stan(page);
  }
  if (before.render !== 'canvas') {
    E.ck(
      'utrata-kontekstu.start-z-canvas',
      false,
      `data-render=${before.render} (a live context is needed for this test)`,
    );
    await context.close();
    return;
  }
  await page.evaluate((sel) => {
    const gl = document.querySelector(sel).getContext('webgl2');
    window.__lose = gl.getExtension('WEBGL_lose_context');
    window.__lose.loseContext();
  }, SEL.canvas);
  await page.waitForTimeout(700);
  const s = await stan(page);
  const png = await shot(page);
  const sd = await rozrzut(E.helper, png);
  // a lost context leaves a blank canvas; that is fine as long as it adds nothing to the picture (the still shows through).
  // Proof: the same frame with the canvas forced away looks the same
  const hide = await page.addStyleTag({ content: `${SEL.canvas}{visibility:hidden !important}` });
  await page.waitForTimeout(200);
  const bez = await shot(page);
  await hide.evaluate((e) => e.remove());
  const dc = await rozni(E.helper, png, bez);
  E.ck(
    'utrata-kontekstu.powrot-do-obrazu',
    s.render !== 'canvas' && sd > 0.02 && dc.mean <= 0.003,
    `data-render=${s.render}, spread ${sd.toFixed(3)}, the blank canvas changes the frame by ${dc.mean.toFixed(4)} (<= 0.003)`,
  );
  await kliknij(page, NAZWY.usuniecie);
  E.ck('utrata-kontekstu.sterowanie-zyje', (await stan(page)).galaz === 'usuniecie', '');
  await page.evaluate(() => window.__lose.restoreContext());
  await page.waitForTimeout(900);
  const r = await stan(page);
  const sd2 = await rozrzut(E.helper, await shot(page));
  E.ck(
    'utrata-kontekstu.po-przywroceniu-kadr-kompletny',
    sd2 > 0.02 && ['canvas', 'still'].includes(r.render),
    `data-render=${r.render}, spread ${sd2.toFixed(3)}`,
  );
  E.ck(
    'utrata-kontekstu.bez-bledow',
    log.consoleErrors.length === 0,
    log.consoleErrors.join(' | ').slice(0, 200),
  );
  await context.close();
}

async function przekazanieStill(E) {
  for (const vp of [
    OKNA.find((o) => o.name === '1440x900'),
    OKNA.find((o) => o.name === '390x844'),
  ]) {
    const opt = { w: vp.w, h: vp.h, mobile: !!vp.mobile, dpr: vp.dpr ?? 1 };
    const a = await E.nowy({ ...opt, extraInit: NOWEBGL });
    await a.page.goto(`${E.base}/${E.query}`, { waitUntil: 'load' });
    await a.page.waitForTimeout(800);
    await idz(a.page, 0, 400); // the first frame of the chapter, wherever it stands on the page
    const still = await shot(a.page);
    await a.context.close();
    const b = await E.nowy(opt);
    await b.page.goto(`${E.base}/${E.query}`, { waitUntil: 'load' });
    await b.page.waitForTimeout(1200);
    await idz(b.page, 0, 400);
    // the canvas takes the first frame over after the scene's first drawn frame, and its slow glint runs about 3 s after
    // the load: wait for the canvas, then for the rest (data-ruch=0), so that the frame is the settled one
    let live = await stan(b.page);
    for (let t = 0; t < 10000 && (live.render !== 'canvas' || live.ruch !== '0'); t += 250) {
      await b.page.waitForTimeout(250);
      live = await stan(b.page);
    }
    const canvas = await shot(b.page);
    await b.context.close();
    const d = await rozni(E.helper, still, canvas);
    E.zapisz(`przekazanie-still-${vp.name}.png`, d.overlay);
    E.ck(
      `przekazanie-still.${vp.name}`,
      live.render === 'canvas' &&
        d.mean <= PROG.handoverStill &&
        d.share <= PROG.handoverStillShare,
      `render ${live.render}, mean difference ${d.mean.toFixed(4)} (<= ${PROG.handoverStill}), cells over 0.15: ${(d.share * 100).toFixed(2)} % (<= ${PROG.handoverStillShare * 100} %)`,
    );
  }
}

async function przekazanieRaport(E) {
  const { page, context } = await E.nowy();
  await page.goto(`${E.base}/${E.query}`, { waitUntil: 'load' });
  await page.waitForTimeout(700);
  await idz(page, 1, 500);
  const inView = await page.locator(SEL.raport).evaluate((e) => {
    const r = e.getBoundingClientRect();
    return r.bottom > 0 && r.top < innerHeight && r.width > 0;
  });
  E.ck(
    'przekazanie-raport.raport-w-kadrze-na-koncu-sceny',
    inView,
    'the report must be on screen where the chapter ends, otherwise the hand-over jumps',
  );
  const rep = await page.locator(SEL.wiersz).count();
  E.ck('przekazanie-raport.wiersze', rep >= 3, `${rep} lines [data-wiersz]`);
  // the hand-over: at the end of the chapter the canvas draws the rules of the report and the DOM rows lie on them.
  // The canvas must be live and at rest; then the lines of the canvas alone are compared with the rules of the DOM rows
  let s = await stan(page);
  for (let t = 0; t < 10000 && (s.render !== 'canvas' || s.ruch !== '0'); t += 250) {
    await page.waitForTimeout(250);
    s = await stan(page);
  }
  const css = (txt) => page.addStyleTag({ content: txt });
  const dom = await page.evaluate(
    ([sel]) =>
      [...document.querySelectorAll(`${sel} [data-wiersz]`)]
        .map((e) => e.getBoundingClientRect())
        .filter((r) => r.height > 0.5 && r.width > 40)
        .map((r) => ({ x: r.left, szer: r.width, y: r.bottom - 0.75 })), // the rule is the 1.5 px border under the row
    [SEL.raport],
  );
  const h = await css(`${SEL.raport}{visibility:hidden !important}`);
  await page.waitForTimeout(250);
  const A = await shot(page); // the canvas alone
  await h.evaluate((e) => e.remove());
  const h2 = await css(
    `${SEL.canvas},${SEL.still}{visibility:hidden !important} ${SEL.raport}{opacity:1 !important}`,
  );
  await page.waitForTimeout(250);
  const B = await shot(page); // the DOM alone
  await h2.evaluate((e) => e.remove());
  E.zapisz('przekazanie-raport-canvas.png', A);
  E.zapisz('przekazanie-raport-dom.png', B);
  const cv = await kreski(E.helper, A, dom);
  const dm = await kreski(E.helper, B, dom);
  const bad = [];
  if (s.render !== 'canvas')
    bad.push(`data-render=${s.render} at the end of the chapter (canvas lines are needed)`);
  dom.forEach((r, i) => {
    const c = cv[i];
    const d = dm[i];
    if (!c || c.dip < 0.02)
      bad.push(
        `row ${i + 1}: the canvas draws no line near y=${r.y.toFixed(1)} (dip ${(c?.dip ?? 0).toFixed(3)})`,
      );
    else {
      if (Math.abs(c.y - r.y) > 1)
        bad.push(
          `row ${i + 1}: canvas line at y=${c.y.toFixed(1)}, DOM rule at ${r.y.toFixed(1)} (off by ${(c.y - r.y).toFixed(1)} px, needs <= 1)`,
        );
      if (Math.abs(c.x0 - r.x) > 2 || Math.abs(c.x1 - (r.x + r.szer)) > 2)
        bad.push(
          `row ${i + 1}: canvas span ${c.x0.toFixed(0)}..${c.x1.toFixed(0)}, DOM ${r.x.toFixed(0)}..${(r.x + r.szer).toFixed(0)}`,
        );
    }
    if (!d || d.dip < 0.02)
      bad.push(`row ${i + 1}: the DOM draws no rule (dip ${(d?.dip ?? 0).toFixed(3)})`);
  });
  E.ck(
    'przekazanie-raport.nakladka',
    dom.length >= 3 && bad.length === 0,
    bad.slice(0, 3).join('; ') ||
      `${dom.length} rules: canvas lines on the DOM rules within 1 px, same span`,
  );
  await context.close();
}

async function migotanieScena(E) {
  // Two things are counted, because the renderer is judged by what it adds, not by what the camera does:
  //  (a) where the camera STANDS (selektory STOI): the A-B-A share of the frames, in motion and refined, limit PROG.flickerShare;
  //  (b) where it MOVES: the A-B-A share of the frames drawn in motion minus the share of the same poses refined (at rest), same
  //      limit. The camera flying past pillars looks like flicker in both series and cancels; flicker the renderer adds in motion stays.
  //      The same poses: the eye follows the scroll, so the page is held while the moving frame is shot (its requestAnimationFrame
  //      waits), and the refined frame is taken where the eye was then (data-oko), not where the scroll had already gone. Otherwise a
  //      large plain wall that passes makes whole per cents of difference.
  for (const vp of [
    OKNA.find((o) => o.name === '1440x900'),
    OKNA.find((o) => o.name === '390x844'),
  ]) {
    const { page, context } = await E.nowy({ w: vp.w, h: vp.h, mobile: !!vp.mobile, dpr: 1 });
    await page.addInitScript(() => {
      const rAF = window.requestAnimationFrame.bind(window);
      const czekaja = [];
      let stoi = false;
      window.requestAnimationFrame = (f) => rAF((t) => (stoi ? czekaja.push(f) : f(t)));
      window.__trzymaj = (tak) => {
        stoi = tak;
        if (!tak) czekaja.splice(0).forEach((f) => window.requestAnimationFrame(f));
      };
    });
    await page.goto(`${E.base}/${E.query}`, { waitUntil: 'load' });
    // the picture is judged only once the canvas draws every act live: data-render=canvas and the mark scena-wnetrze (at most 30 s)
    const gotowa = await page
      .waitForFunction(
        ([sel, atr]) =>
          document.querySelector(sel).getAttribute(atr) === 'canvas' &&
          performance.getEntriesByName('scena-wnetrze').length > 0,
        [SEL.rozdzial, ATR.render],
        { timeout: 30000, polling: 250 },
      )
      .then(
        () => true,
        () => false,
      );
    await page.waitForTimeout(600);
    const zdjecie = () => page.screenshot({ type: 'jpeg', quality: 80, caret: 'hide' });
    const wRuchu = async (p) => {
      await idz(page, p, 60);
      const oko = await page.evaluate((sel) => {
        window.__trzymaj(true);
        return Number(document.querySelector(sel).dataset.oko);
      }, SEL.rozdzial);
      const obraz = await zdjecie();
      await page.evaluate(() => window.__trzymaj(false));
      return { obraz, oko: Number.isFinite(oko) ? oko : p };
    };
    const wSpoczynku = async (ms) => {
      await page
        .waitForFunction(
          ([sel, atr]) => document.querySelector(sel).getAttribute(atr) === '0',
          [SEL.rozdzial, ATR.ruch],
          { timeout: 4000 },
        )
        .catch(() => undefined);
      await page.waitForTimeout(ms);
    };
    const stoi = STOI[vp.mobile ? 'wysoki' : 'szeroki'];
    const wTrasie = (p) => !stoi.some(([a, b]) => p > a - 0.01 && p < b + 0.01);
    const ruchome = { ruch: [], oko: [], spoczynek: [] };
    if (gotowa)
      for (let p = 0; p <= 1.0001; p += 0.02) {
        const q = Math.min(1, +p.toFixed(4));
        if (!wTrasie(q)) continue;
        const r = await wRuchu(q);
        ruchome.ruch.push(r.obraz);
        ruchome.oko.push(r.oko);
        await wSpoczynku(150);
      }
    // the same places once more, again from the top down (going back up would bring the header of the page into the picture)
    // inside a flight the picture never rests: the eye goes on to the nearer end (partytura.js LOTY), so there is no settled twin; such places are left out of both series
    if (gotowa) await idz(page, 0, 900);
    const pary = [];
    for (const [i, oko] of ruchome.oko.entries()) {
      await idz(page, oko, 0);
      await wSpoczynku(300);
      const stanelo = await page.evaluate(
        (sel) => Number(document.querySelector(sel).dataset.oko),
        SEL.rozdzial,
      );
      if (Math.abs(stanelo - oko) > 0.0015) continue;
      pary.push(i);
      ruchome.spoczynek.push(await zdjecie());
    }
    if (pary.length) ruchome.ruch = pary.map((i) => ruchome.ruch[i]);
    const stojace = [];
    if (gotowa)
      for (const [a, b] of stoi) {
        const seria = { ruch: [], spoczynek: [] };
        // steps of 0.002: the lime glint that runs along the letters is light that passes, not a point that jumps there and back
        for (let p = a + 0.002; p < b - 0.001; p += 0.002) {
          seria.ruch.push((await wRuchu(+p.toFixed(4))).obraz);
          await wSpoczynku(150);
          seria.spoczynek.push(await zdjecie());
        }
        stojace.push(seria);
      }
    // (a) standing
    let najgorszeStoi = 0;
    let klatekStoi = 0;
    let gdzie = '';
    for (const [i, seria] of stojace.entries())
      for (const rodzaj of ['ruch', 'spoczynek']) {
        if (seria[rodzaj].length < 3) continue;
        const f = await migotanie(E.helper, seria[rodzaj]);
        klatekStoi += f.frames;
        if (f.share > najgorszeStoi) {
          najgorszeStoi = f.share;
          gdzie = `${rodzaj} in stretch ${i}`;
        }
        if (f.worst > 0 && f.share > PROG.flickerShare)
          for (const d of [-1, 0, 1])
            E.zapisz(
              `migotanie-${vp.name}-stoi-${rodzaj}-${i}-klatka-${f.worst + d}.jpg`,
              seria[rodzaj][f.worst + d],
            );
      }
    E.ck(
      `migotanie.stoi.${vp.name}`,
      gotowa && klatekStoi >= 12 && najgorszeStoi <= PROG.flickerShare,
      gotowa
        ? `${klatekStoi} frames where the camera stands, worst A-B-A share ${(najgorszeStoi * 100).toFixed(3)} % (${gdzie || 'none'}; <= ${(PROG.flickerShare * 100).toFixed(2)} %)`
        : 'the scene was not ready within 30 s (data-render=canvas and the mark scena-wnetrze)',
    );
    // (b) moving
    let dodane = 0;
    let opis = 'the scene was not ready within 30 s';
    if (gotowa && ruchome.ruch.length >= 20) {
      const m = await migotanie(E.helper, ruchome.ruch);
      const r = await migotanie(E.helper, ruchome.spoczynek);
      dodane = m.share - r.share;
      opis = `${m.frames} frames, A-B-A share in motion ${(m.share * 100).toFixed(3)} % minus refined ${(r.share * 100).toFixed(3)} % = ${(dodane * 100).toFixed(3)} % (<= ${(PROG.flickerShare * 100).toFixed(2)} %)`;
      if (dodane > PROG.flickerShare && m.worst > 0)
        for (const k of [-1, 0, 1])
          E.zapisz(
            `migotanie-${vp.name}-w-ruchu-klatka-${m.worst + k}.jpg`,
            ruchome.ruch[m.worst + k],
          );
    }
    E.ck(
      `migotanie.w-ruchu.${vp.name}`,
      gotowa && ruchome.ruch.length >= 20 && dodane <= PROG.flickerShare,
      opis,
    );
    await context.close();
  }
}

async function spoczynek(E) {
  const { page, context } = await E.nowy();
  await page.goto(`${E.base}/${E.query}`, { waitUntil: 'load' });
  // after the load one slow glint runs about 3 s, then nothing: measure the rest only once data-ruch is 0 (at most 10 s)
  // (the glint starts only after about 1.5 s, so data-ruch is 0 both before and after it: the first 6 s are waited out)
  const t0 = Date.now();
  const odpocznij = async () => {
    await page.waitForTimeout(Math.max(0, 6000 - (Date.now() - t0)));
    for (let t = 0; t < 10000 && (await stan(page)).ruch !== '0'; t += 200)
      await page.waitForTimeout(200);
  };
  await page.waitForTimeout(700);
  // the inside of the stone is taken in once, some seconds after the first picture (a frame of its own); the silence begins after it
  await page
    .waitForFunction(() => performance.getEntriesByName('scena-wnetrze').length > 0, null, {
      timeout: 30000,
      polling: 250,
    })
    .catch(() => undefined);
  await page.waitForTimeout(400);
  const bad = [];
  for (const p of [0, 0.3, 0.6, 1]) {
    await idz(page, p, 700);
    await odpocznij();
    // the damped progress follows a jump for a moment: measure the rest from 1.2 s after the jump
    await page.waitForTimeout(1200);
    const r0 = await raf(page);
    await page.waitForTimeout(1500);
    const n = (await raf(page)) - r0;
    const s = await stan(page);
    if (n !== 0) bad.push(`p=${p}: ${n} rAF calls in 1.5 s`);
    if ((await page.evaluate(() => window.__qa.pending)) !== 0) bad.push(`p=${p}: rAF pending`);
    if (s.ruch !== '0') bad.push(`p=${p}: data-ruch=${s.ruch} at rest`);
  }
  E.ck('spoczynek.brak-rAF-w-bezruchu', bad.length === 0, bad.slice(0, 3).join('; '));
  await page.locator(SEL.formularz).scrollIntoViewIfNeeded();
  await page.waitForTimeout(800);
  const r1 = await raf(page);
  await page.waitForTimeout(1500);
  E.ck(
    'spoczynek.brak-rAF-poza-ekranem',
    (await raf(page)) === r1,
    `${(await raf(page)) - r1} rAF calls while the chapter is off screen`,
  );
  await idz(page, 0.5, 500);
  await page.evaluate(() => {
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await page.waitForTimeout(300);
  const r2 = await raf(page);
  const d2 = await page.evaluate(() => window.__qa.draws);
  await idz(page, 0.55, 600);
  const r3 = await raf(page);
  await page.waitForTimeout(1200);
  const d3 = await page.evaluate(() => window.__qa.draws);
  // a scroll may schedule one write of the state (a hidden tab never runs it); nothing may loop
  E.ck(
    'spoczynek.brak-rAF-w-ukrytej-karcie',
    r3 - r2 <= 1 && (await raf(page)) === r3 && d3 === d2,
    `${r3 - r2} rAF calls on a scroll while document.hidden (<= 1), ${(await raf(page)) - r3} in the next 1.2 s (needs 0), WebGL draw calls ${d3 - d2} (needs 0)`,
  );
  await context.close();
}

async function kontrast(E) {
  for (const vp of [
    { w: 1440, h: 900 },
    { w: 1900, h: 950 },
    { w: 390, h: 844, mobile: true },
  ])
    for (const galaz of vp.w === 1440 ? ['dostep', 'usuniecie'] : ['dostep'])
      await kontrastW(E, vp, galaz);
}

async function kontrastW(E, vp, galaz) {
  const { page, context } = await E.nowy({ ...vp, dpr: 1 });
  await page.goto(`${E.base}/${E.query}`, { waitUntil: 'load' });
  await page.waitForTimeout(600);
  const bad = [];
  let checked = 0;
  // contrast is judged on the settled frame; the cold start (black or flashing frames) is the business of zimny-start
  await idz(page, 0.5, 300);
  await page.waitForTimeout(5000);
  if (galaz === 'usuniecie') {
    await idz(page, MIEJSCA.wybor, 1500);
    await przycisk(page, NAZWY.usuniecie).click();
  }
  for (const p of MIEJSCA.slowa) {
    const przed = checked;
    await idz(page, p, 2500);
    const els = await page.evaluate((k) => {
      const lin = (v) => ((v /= 255) <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
      const out = [];
      // the acts fade in and out as whole blocks: what counts is the opacity of the element times those of its ancestors
      const effOp = (e) => {
        let o = 1;
        for (let n = e; n && n !== document.body; n = n.parentElement)
          o *= parseFloat(getComputedStyle(n).opacity);
        return o;
      };
      for (const e of document.querySelectorAll(
        `${k} :is(h1,h2,h3,p,button,a,li,span,small,label)`,
      )) {
        if (![...e.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim())) continue;
        const r = e.getBoundingClientRect();
        const cs = getComputedStyle(e);
        if (
          r.width < 4 ||
          r.height < 4 ||
          cs.visibility === 'hidden' ||
          effOp(e) < 0.6 ||
          r.bottom < 0 ||
          r.top > innerHeight ||
          parseFloat(cs.fontSize) < 2
        )
          continue;
        if (e.closest('[hidden]') || e.closest('[data-raport]')) continue;
        // getComputedStyle serialises colours as rgb() (0..255) or, for color-mix and friends, as color(srgb r g b) (0..1)
        const m = cs.color.match(/[\d.]+/g).map(Number);
        if (cs.color.startsWith('color(srgb')) for (let i = 0; i < 3; i++) m[i] *= 255;
        const big =
          parseFloat(cs.fontSize) >= 24 ||
          (parseFloat(cs.fontSize) >= 18.66 && +cs.fontWeight >= 700);
        // the backdrop is read behind the glyph boxes only (one rect per line of text), not behind the whole block
        for (const n of e.childNodes) {
          if (n.nodeType !== 3 || !n.textContent.trim()) continue;
          const rg = document.createRange();
          rg.selectNodeContents(n);
          for (const q of rg.getClientRects()) {
            if (q.width < 4 || q.height < 4) continue;
            out.push({
              name: n.textContent.trim().slice(0, 24),
              rect: { x: q.x, y: q.y, w: q.width, h: q.height },
              lum: 0.2126 * lin(m[0]) + 0.7152 * lin(m[1]) + 0.0722 * lin(m[2]),
              need: big ? 3 : 4.5,
            });
          }
        }
      }
      return out;
    }, SEL.rozdzial); // the acts (.akty) lie over the stage, not in it: the whole chapter is searched
    const st = await page.addStyleTag({
      content: `${SEL.rozdzial} *{color:transparent !important;text-shadow:none !important;-webkit-text-fill-color:transparent !important}`,
    });
    await page.waitForTimeout(150);
    const png = await shot(page);
    await st.evaluate((e) => e.remove());
    const back = await swiatlo(
      E.helper,
      png,
      els.map((e) => e.rect),
    );
    els.forEach((e, i) => {
      if (!back[i]) return;
      checked++;
      const [lo, hi] = back[i];
      const ratio = (a, b) => (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
      const worst = Math.min(ratio(e.lum, lo), ratio(e.lum, hi));
      if (worst < e.need) bad.push(`p=${p} "${e.name}": ${worst.toFixed(2)}:1 (< ${e.need})`);
    });
    // an empty measurement is a failure: every step of the chapter carries text
    if (checked === przed) bad.push(`p=${p}: no text was measured`);
  }
  E.ck(
    `kontrast.tekst-na-ruchomym-tle.${vp.w}x${vp.h}${galaz === 'usuniecie' ? '.usuniecie' : ''}`,
    checked > 0 && bad.length === 0,
    bad.slice(0, 3).join('; ') || `${checked} text samples over the real backdrop, worst pixels`,
  );
  await context.close();
}

async function dostepnosc(E) {
  const req = (await import('node:module')).createRequire(
    join(resolve(process.env.STONEKEEP_PLAYWRIGHT ?? '.'), 'x.cjs'),
  );
  const axeSrc = readFileSync(req.resolve('axe-core/axe.min.js'), 'utf8');
  const { page, context } = await E.nowy({ instrument: false });
  await page.goto(`${E.base}/${E.query}`, { waitUntil: 'load' });
  await page.waitForTimeout(600);
  await page.addScriptTag({ content: axeSrc });
  const rules = [
    'landmark-unique',
    'button-name',
    'link-name',
    'image-alt',
    'label',
    'aria-valid-attr',
    'aria-valid-attr-value',
    'aria-allowed-attr',
    'aria-required-attr',
    'duplicate-id',
    'duplicate-id-aria',
    'html-has-lang',
    'valid-lang',
    'document-title',
    'heading-order',
    'page-has-heading-one',
    'tabindex',
    'scrollable-region-focusable',
    'aria-hidden-focus',
  ];
  const run = (opts) =>
    page.evaluate(async (o) => {
      const r = await window.axe.run(document, o);
      return r.violations.map((v) => `${v.id} (${v.nodes.length}): ${v.nodes[0].target.join(' ')}`);
    }, opts);
  const land = await run({ runOnly: { type: 'rule', values: ['landmark-unique'] } });
  E.ck('dostepnosc.axe-landmark-unique', land.length === 0, land.join('; '));
  const rest = await run({
    runOnly: { type: 'rule', values: rules.filter((r) => r !== 'landmark-unique') },
  });
  E.ck('dostepnosc.axe-reszta', rest.length === 0, rest.join('; '));
  let worst = [];
  for (const p of [0.35, MIEJSCA.wybor]) {
    await idz(page, p, 300);
    worst.push(...(await run({ runOnly: { type: 'rule', values: ['color-contrast'] } })));
  }
  E.ck('dostepnosc.axe-kontrast-DOM', worst.length === 0, worst.slice(0, 3).join('; '));
  await context.close();
}

/* ---------- command line ---------- */

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const a = process.argv.slice(2);
  const get = (k) => (a.includes(k) ? a[a.indexOf(k) + 1] : undefined);
  const dist = get('--dist');
  const url = get('--url');
  if (!dist && !url) {
    say(
      'usage: scenariusze.mjs (--dist <folder> | --url <http://host:port>) [--query "?mut=x"] [--only a,b] [--out dir] [--json file]',
    );
    process.exit(2);
  }
  const r = await uruchom({
    dist: dist && resolve(dist),
    url,
    query: get('--query') ?? '',
    only: get('--only')?.split(','),
    out: get('--out') && resolve(get('--out')),
    json: get('--json'),
  });
  // a run that could not start is not a passed run
  process.exitCode = r.skipped ? 2 : r.bledy.length ? 1 : 0;
}

/* ---------- the two client paths and the first screen (permanent tests, formerly V2/drogi-test.mjs and narzedzia/test-pierwszy-ekran.mjs) ---------- */

// what the pointer hits at the centre of a link, and whether the link lies whole on the first screen
function pierwszyEkran(page, nazwa) {
  return page
    .getByRole('link', { name: nazwa })
    .first()
    .evaluate((a) => {
      const r = a.getBoundingClientRect();
      const e = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      return {
        top: Math.round(r.top),
        bottom: Math.round(r.bottom),
        inside: r.top >= 0 && r.bottom <= innerHeight && r.left >= 0 && r.right <= innerWidth,
        hit:
          e && (e === a || a.contains(e))
            ? null
            : `<${e?.tagName?.toLowerCase()} class="${e?.className}">`,
      };
    })
    .catch(() => null);
}

async function drogi(E) {
  const profile = [
    ['phone', { w: 390, h: 844, mobile: true, dpr: 2 }],
    ['desktop', { w: 1440, h: 900 }],
  ];
  const warianty = [
    ['js', {}],
    ['bez-js', { js: false }],
    ['ruch-ograniczony', { reducedMotion: 'reduce' }],
    ['bez-webgl', { extraInit: NOWEBGL }],
  ];
  for (const [pn, po] of profile)
    for (const [wn, wo] of warianty) {
      const k = `${pn}.${wn}`;
      const bad = [];
      const { page, context, log } = await E.nowy({ ...po, ...wo });
      for (const [label, want, see] of DROGI) {
        await page.goto(`${E.base}/${E.query}`, { waitUntil: 'load' });
        await page.waitForTimeout(400);
        const b = await pierwszyEkran(page, label);
        if (!b?.inside) bad.push(`"${label}" not whole on the first screen (${JSON.stringify(b)})`);
        else if (b.hit) bad.push(`"${label}" covered by ${b.hit}`);
        const a = page.getByRole('link', { name: label }).first();
        await a
          .click({ timeout: 5000 })
          .catch((e) => bad.push(`"${label}" click: ${e.message.split('\n')[0]}`));
        await page.waitForURL(`**${want}`, { timeout: 5000 }).catch(() => {});
        if (new URL(page.url()).pathname !== want) bad.push(`"${label}" did not lead to ${want}`);
        else {
          if (!see.test(await page.locator('main').innerText()))
            bad.push(`${want} does not answer`);
          if ((await page.locator('form').count()) !== 0) bad.push(`${want} has a form`);
          if (!(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)))
            bad.push(`${want} overflows horizontally`);
        }
      }
      if (log.external.length) bad.push(`foreign request ${log.external.join(', ')}`);
      if (log.demo.length || log.writes.length) bad.push('the endpoint or a write was touched');
      E.ck(`drogi.${k}`, bad.length === 0, bad.slice(0, 3).join('; '));
      await context.close();
    }
}

async function pierwszyEkranSzesc(E) {
  const rozmiary = [
    [360, 740],
    [390, 844],
    [768, 1024],
    [1366, 768],
    [1440, 900],
    [1920, 1080],
  ];
  for (const [w, h] of rozmiary) {
    const bad = [];
    for (const js of [true, false])
      for (const rm of ['no-preference', 'reduce']) {
        const { page, context } = await E.nowy({
          w,
          h,
          js,
          reducedMotion: rm,
          mobile: w < 600,
          dpr: w < 600 ? 2 : 1,
        });
        await page.goto(`${E.base}/${E.query}`, { waitUntil: 'load' });
        await page.waitForTimeout(400);
        for (const [label] of DROGI) {
          const b = await pierwszyEkran(page, label);
          if (!b?.inside)
            bad.push(`js=${js} rm=${rm} "${label}" ${b ? `${b.top}..${b.bottom}` : 'missing'}`);
          else if (b.hit) bad.push(`js=${js} rm=${rm} "${label}" covered by ${b.hit}`);
        }
        await context.close();
      }
    E.ck(
      `pierwszy-ekran.${w}x${h}`,
      bad.length === 0,
      bad.slice(0, 3).join('; ') ||
        'both buttons whole, nothing over them (js on/off, reduced motion on/off)',
    );
  }
}

// after the first 3 s (the glint and the cold start) jumping through the chapter must not block the main thread
async function dlugieZadania(E) {
  for (const vp of [
    OKNA.find((o) => o.name === '1440x900'),
    OKNA.find((o) => o.name === '390x844'),
  ]) {
    const { page, context } = await E.nowy({
      w: vp.w,
      h: vp.h,
      mobile: !!vp.mobile,
      dpr: vp.dpr ?? 1,
      instrument: false,
    });
    await page.addInitScript(() => {
      window.__lt = [];
      new PerformanceObserver((l) => {
        for (const e of l.getEntries())
          window.__lt.push([Math.round(e.startTime), Math.round(e.duration)]);
      }).observe({ type: 'longtask', buffered: true });
    });
    await page.goto(`${E.base}/${E.query}`, { waitUntil: 'load' });
    await page.waitForTimeout(3500);
    await page.evaluate(() => window.__lt.splice(0));
    const bad = [];
    for (const p of [0.05, 0.2, 0.28, 0.35, 0.5, 0.65, MIEJSCA.wybor, 0.84, 0.9, 0.97, 0.5, 0.2]) {
      await idz(page, p, 2500);
      const lt = await page.evaluate(() => window.__lt.splice(0));
      for (const [at, ms] of lt) if (ms > 50) bad.push(`p=${p}: ${ms} ms at ${at} ms`);
    }
    E.ck(
      `dlugie-zadania.${vp.name}`,
      bad.length === 0,
      bad.slice(0, 4).join('; ') ||
        'no task over 50 ms while jumping through the chapter after the first 3 s',
    );
    await context.close();
  }
}

// A cold start: the jump goes straight to an act, before the scene has built its quarry or letter. The picture must not go
// through black or flash: every frame from the first takeover on has to look like the settled one (mean luminance of the
// upper 60 % of the frame within 45 % of the settled value), and the still must not differ from it by more than that either.
async function zimnyStart(E) {
  for (const vp of [
    OKNA.find((o) => o.name === '1440x900'),
    OKNA.find((o) => o.name === '390x844'),
  ]) {
    // the places the stills are made for: between them the picture moves, and a still can only stand for the act
    for (const p of [0.33, 0.5]) {
      const { page, context } = await E.nowy({ w: vp.w, h: vp.h, mobile: !!vp.mobile, dpr: 1 });
      await page.goto(`${E.base}/${E.query}`, { waitUntil: 'load' });
      await page.waitForTimeout(700);
      await idz(page, p, 0);
      const row = [];
      const t0 = Date.now();
      for (let i = 0; i < 24; i++) {
        await page.waitForTimeout(250);
        const s = await stan(page);
        const obraz = await page.screenshot({ type: 'jpeg', quality: 60, caret: 'hide' });
        const l = await jasnosc(E.helper, obraz);
        row.push({ t: (Date.now() - t0) / 1000, render: s.render, l, obraz });
      }
      const fin = row.at(-1).l;
      const bad = [];
      const odst = (l) => Math.abs(l - fin) / Math.max(fin, 0.02);
      const st = row.find((r) => r.render === 'still');
      if (st && odst(st.l) > 0.45) E.zapisz(`zimny-start-${vp.name}-${p}.jpg`, st.obraz);
      if (st && odst(st.l) > 0.45)
        bad.push(
          `the still (L=${st.l.toFixed(2)}) differs from the settled frame (L=${fin.toFixed(2)})`,
        );
      const cv = row.filter((r) => r.render === 'canvas' && odst(r.l) > 0.45);
      if (cv.length)
        bad.push(
          `${cv.length} canvas samples off the settled frame, e.g. ${cv[0].t.toFixed(1)} s: L=${cv[0].l.toFixed(2)} vs ${fin.toFixed(2)}`,
        );
      E.ck(
        `zimny-start.${vp.name}.p${p}`,
        bad.length === 0,
        bad.join('; ') ||
          `the cold start stays within 45 % of the settled frame (L=${fin.toFixed(2)})`,
      );
      await context.close();
    }
  }
}

/* ---------- the late scene (conditions of the owner, point 2, and point 1: the number of the live response) ---------- */

// The file of the scene arrives late (1, 3 and 6 s); meanwhile the visitor scrolls fast down and up, jumps into the middle, chooses
// „Usunięcie” and presses „Pomiń animację”. Until the canvas is there the stills follow the acts and every control works; at the take-over the
// scroll position, the branch and the focus stay exactly, the picture changes without a flash, the attributes do not go back. Then the way back
// through all acts, the transition into the report rows and back, and a reload in the middle with the scene still late.
async function poznaScena(E) {
  const wejscia = [
    [OKNA.find((o) => o.name === '1440x900'), [1000, 3000, 6000]],
    [OKNA.find((o) => o.name === '390x844'), [3000]],
  ];
  for (const [vp, opoznienia] of wejscia) {
    for (const opoznienie of opoznienia) {
      const sekunda = `${opoznienie / 1000}s`;
      const nazwa = `${vp.name}.${sekunda}`;
      const { page, context } = await E.nowy({ w: vp.w, h: vp.h, mobile: !!vp.mobile, dpr: 1 });
      // the file is held for the delay AND until the test opens the gate (step 2 begins sampling): the steps before the canvas
      // are then never raced by the take-over, and the take-over always falls inside the sampled window
      let otworz;
      const brama = new Promise((r) => (otworz = r));
      await page.route(/\/scena\/scena\.js/, async (route) => {
        await Promise.all([new Promise((r) => setTimeout(r, opoznienie)), brama]);
        await route.continue();
      });
      const bledy = [];
      await page.goto(`${E.base}/${E.query}`, { waitUntil: 'load' });
      // a clip of the stage taken from the page: a locator screenshot would scroll the stage into view and move the page itself
      const swiatlo = async () => {
        const clip = await page.evaluate((sel) => {
          const r = document.querySelector(sel).getBoundingClientRect();
          const x = Math.max(0, r.left);
          const y = Math.max(0, r.top);
          return {
            x,
            y,
            width: Math.max(1, Math.min(innerWidth, r.right) - x),
            height: Math.max(1, Math.min(innerHeight, r.bottom) - y),
          };
        }, SEL.kadr);
        return jasnosc(
          E.helper,
          await page.screenshot({ type: 'jpeg', quality: 60, caret: 'hide', clip }),
        );
      };
      const rozpoznaj = () =>
        page.evaluate(() => {
          const a = document.activeElement;
          return a
            ? `${a.tagName}|${(a.textContent || '').trim().slice(0, 40)}|${a.getAttribute('data-wybierz-galaz') ?? ''}`
            : '';
        });
      const tylkoStill = async () => (await stan(page)).render !== 'canvas';

      /* 1. before the canvas: fast scroll, a jump, the choice, the skip */
      const przed = [];
      for (const p of [0.2, 0.5, 0.9, 0.7, 0.3, 0.1, 0.6, 0.35]) await idz(page, p, 40);
      await idz(page, 0.55, 200);
      let s = await stan(page);
      if (!(await tylkoStill()))
        bledy.push('the canvas was there before the test began: the gate failed');
      przed.push(aktOk(s.akt, s.postep));
      await kliknij(page, NAZWY.usuniecie);
      s = await stan(page);
      przed.push(s.galaz === 'usuniecie');
      await idz(page, 0.3, 200);
      await przycisk(page, NAZWY.pomin).click({ timeout: 8000 });
      await ustal(page);
      // the skip scrolls to the end of the chapter: wait for the page to report that progress (the scroll may still be under way)
      await page
        .waitForFunction(
          ([sel, atr]) => parseFloat(document.querySelector(sel).getAttribute(atr)) > 0.95,
          [SEL.rozdzial, ATR.postep],
          { timeout: 4000 },
        )
        .catch(() => {});
      s = await stan(page);
      const raportFokus = await page
        .waitForFunction(
          (sel) => document.activeElement === document.querySelector(sel),
          SEL.raport,
          { timeout: 3000 },
        )
        .then(
          () => true,
          () => false,
        );
      przed.push(s.postep > 0.95 && raportFokus);
      const stilleOk = await tylkoStill();
      E.ck(
        `pozna-scena.stilly-i-sterowanie.${nazwa}`,
        przed.every(Boolean) && stilleOk && bledy.length === 0,
        bledy.join('; ') ||
          `before the canvas: act follows the scroll ${przed[0]}, branch chosen ${przed[1]}, skip reaches the report and focuses it ${przed[2]} (p ${s.postep}, focus ${raportFokus}), still shown ${stilleOk}`,
      );

      /* 2. the position of the take-over: the middle of the choice, branch „Usunięcie”, focus on its button */
      await idz(page, MIEJSCA.wybor, 250);
      await przycisk(page, NAZWY.usuniecie).focus();
      await ustal(page); // focusing a button may scroll it into view: take the reference after that has settled
      const ref = { ...(await stan(page)), fokus: await rozpoznaj() };
      const probki = [];
      const t0 = Date.now();
      setTimeout(otworz, 800);
      let i0 = -1;
      let tI0 = 0;
      while (Date.now() - t0 < 45000) {
        const l = await swiatlo();
        const q = await stan(page);
        probki.push({ l, render: q.render, y: q.y, galaz: q.galaz, postep: q.postep, akt: q.akt });
        if (i0 < 0 && q.render === 'canvas') {
          i0 = probki.length - 1;
          tI0 = Date.now();
        }
        if (i0 >= 0 && probki.length - i0 > 12 && Date.now() - tI0 > 2600) break;
      }
      const po = { ...(await stan(page)), fokus: await rozpoznaj() };
      E.ck(
        `pozna-scena.przejecie-na-miejscu.${nazwa}`,
        i0 >= 0 &&
          Math.abs(po.y - ref.y) <= 1 &&
          po.galaz === ref.galaz &&
          po.fokus === ref.fokus &&
          Math.abs(po.postep - ref.postep) < 0.003 &&
          po.akt === ref.akt,
        i0 < 0
          ? 'the canvas never came'
          : `y ${ref.y} -> ${po.y}, branch ${ref.galaz} -> ${po.galaz}, focus "${ref.fokus}" -> "${po.fokus}", progress ${ref.postep} -> ${po.postep}`,
      );
      // no frame outside the range of its neighbours by more than 0.02 over about 20 samples around the change
      const okno = probki.slice(Math.max(0, i0 - 8));
      let najgorszy = 0;
      let gdzie = -1;
      for (let i = 1; i < okno.length - 1; i++) {
        const lo = Math.min(okno[i - 1].l, okno[i + 1].l);
        const hi = Math.max(okno[i - 1].l, okno[i + 1].l);
        const poza = Math.max(lo - okno[i].l, okno[i].l - hi, 0);
        if (poza > najgorszy) {
          najgorszy = poza;
          gdzie = i;
        }
      }
      // a flash that lasts several samples hides from the neighbour rule: the frames right after the change must also lie
      // between the picture before (the first three samples) and the picture after (the last three), within 0.02
      const med = (a) => [...a].sort((x, y) => x - y)[Math.floor(a.length / 2)];
      if (okno.length >= 12) {
        const pred = med(okno.slice(0, 3).map((r) => r.l));
        const potem = med(okno.slice(-3).map((r) => r.l));
        const lo = Math.min(pred, potem) - 0.02;
        const hi = Math.max(pred, potem) + 0.02;
        for (const r of okno.slice(0, okno.length - 3)) {
          const poza = Math.max(lo - r.l, r.l - hi, 0);
          if (poza > najgorszy) najgorszy = poza;
        }
      }
      E.ck(
        `pozna-scena.bez-blysku.${nazwa}`,
        i0 >= 0 && okno.length >= 12 && najgorszy <= 0.02,
        `${okno.length} samples around the change, worst frame outside its neighbours by ${najgorszy.toFixed(3)}${gdzie >= 0 ? ` (sample ${gdzie}, L ${okno[gdzie].l.toFixed(2)})` : ''}`,
      );
      const wracal = probki.slice(i0).some((r) => r.render !== 'canvas');
      E.ck(
        `pozna-scena.atrybuty-nie-wracaja.${nazwa}`,
        i0 >= 0 && !wracal && probki.slice(i0).every((r) => r.galaz === ref.galaz),
        wracal
          ? 'data-render went back after the take-over'
          : 'render stays canvas, the branch stays',
      );

      /* 3. the way back through all acts, into the report and back */
      const droga = [];
      for (const p of [0.7, 0.5, 0.3, 0.1, 0, 0.2, 0.4, 0.6, 0.8, 0.95]) {
        await idz(page, p, 0);
        // what the step waits for: the page has put the act of this scroll position into data-akt (up to 3 s, then the check judges it)
        const dozwolone = [p - 0.012, p, p + 0.012].map((x) =>
          aktPrzy(Math.min(1, Math.max(0, x))),
        );
        await page
          .waitForFunction(
            ([sel, atr, ok]) => ok.includes(document.querySelector(sel).getAttribute(atr)),
            [SEL.rozdzial, ATR.akt, dozwolone],
            { timeout: 3000 },
          )
          .catch(() => {});
        const q = await stan(page);
        if (q.render !== 'canvas' || !aktOk(q.akt, p) || q.galaz !== 'usuniecie')
          droga.push(`p=${p}: ${q.akt}/${q.render}/${q.galaz}`);
      }
      E.ck(
        `pozna-scena.droga-powrotna.${nazwa}`,
        droga.length === 0,
        droga.join('; ') || 'ten acts down and up on the canvas, the branch kept',
      );
      const rap = [];
      for (const [p, oczek] of [
        [1, 'pelny'],
        [0.87, 'ukryty'],
        [1, 'pelny'],
      ]) {
        await idz(page, p, 450);
        const st = await page.evaluate(
          (sel) => document.querySelector(sel)?.getAttribute('data-stan'),
          SEL.raport,
        );
        const q = await stan(page);
        if (st !== oczek || q.render !== 'canvas')
          rap.push(`p=${p}: report ${st}, render ${q.render}`);
      }
      E.ck(
        `pozna-scena.raport-i-z-powrotem.${nazwa}`,
        rap.length === 0,
        rap.join('; ') || 'report full at the end, hidden at 0.87, full again, canvas all the time',
      );

      /* 4. the numbers of the page: the three marks */
      await idz(page, 0.5, 100);
      await idz(page, 0.52, 700);
      const znaki = await page.evaluate(() =>
        Object.fromEntries(
          ['scena-prosba', 'scena-gotowa', 'scena-odpowiada'].map((n) => [
            n,
            performance.getEntriesByName(n)[0]?.startTime ?? null,
          ]),
        ),
      );
      const komplet = Object.values(znaki).every((v) => v != null);
      const prosba = znaki['scena-prosba'];
      const gotowa = znaki['scena-gotowa'];
      const odp = znaki['scena-odpowiada'];
      E.ck(
        `pozna-scena.znaczniki.${nazwa}`,
        komplet && gotowa - prosba >= opoznienie * 0.8 && odp >= gotowa,
        komplet
          ? `request -> ready ${Math.round(gotowa - prosba)} ms (the file was held ${opoznienie} ms), ready -> first frame after a scroll change ${Math.round(odp - gotowa)} ms`
          : `missing marks: ${JSON.stringify(znaki)}`,
      );

      /* 5. a reload in the middle with the scene late again */
      await idz(page, 0.62, 300);
      const przedPrzeladowaniem = await stan(page);
      const tReload = Date.now();
      await page.reload({ waitUntil: 'load' });
      await page.waitForTimeout(400);
      const swiezy = await stan(page);
      const stillPoPrzeladowaniu = swiezy.render !== 'canvas' || Date.now() - tReload >= opoznienie;
      const probki2 = [];
      const t1 = Date.now();
      let j0 = -1;
      while (Date.now() - t1 < 45000) {
        const l = await swiatlo();
        const q = await stan(page);
        probki2.push({ l, render: q.render, y: q.y, galaz: q.galaz });
        if (j0 < 0 && q.render === 'canvas') j0 = probki2.length - 1;
        if (j0 >= 0 && probki2.length - j0 > 8) break;
      }
      const koniec = await stan(page);
      const wracal2 = j0 >= 0 && probki2.slice(j0).some((r) => r.render !== 'canvas');
      E.ck(
        `pozna-scena.przeladowanie.${nazwa}`,
        stillPoPrzeladowaniu &&
          j0 >= 0 &&
          !wracal2 &&
          Math.abs(swiezy.y - przedPrzeladowaniem.y) <= 2 &&
          Math.abs(koniec.y - swiezy.y) <= 1 &&
          koniec.galaz === 'usuniecie',
        `after the reload: still ${stillPoPrzeladowaniu}, y ${przedPrzeladowaniem.y} -> ${swiezy.y} -> ${koniec.y} after the take-over, branch ${koniec.galaz}, canvas ${j0 >= 0}, no way back ${!wracal2}`,
      );
      await context.close();
    }
  }
}

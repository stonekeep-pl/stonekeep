// Shared helpers of browser.mjs and perf.mjs: playwright-core loader, a local server (optionally gzip and
// throttled), a context that aborts every request that leaves 127.0.0.1, and the page instrumentation.
// Nothing here installs anything or talks to the network.
import { existsSync, readFileSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { join, resolve, sep } from 'node:path';
import { gzipSync } from 'node:zlib';

export const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.woff2': 'font/woff2',
  '.webmanifest': 'application/manifest+json',
  '.txt': 'text/plain; charset=utf-8',
  '.xml': 'application/xml; charset=utf-8',
  '.json': 'application/json',
};
const COMPRESSIBLE = new Set([
  '.html',
  '.css',
  '.js',
  '.svg',
  '.webmanifest',
  '.txt',
  '.xml',
  '.json',
]);

export const usage = `Browser checks need playwright-core and an installed Microsoft Edge (nothing is installed here).
Run:
  STONEKEEP_PLAYWRIGHT=<folder whose node_modules has playwright-core> node packages/site/test/<script>.mjs <output-dir>
Example: STONEKEEP_PLAYWRIGHT=C:/path/to/pw node packages/site/test/browser.mjs C:/path/to/shots`;

export function loadPlaywright() {
  const dir = process.env.STONEKEEP_PLAYWRIGHT;
  if (!dir) return null;
  try {
    const req = createRequire(join(resolve(dir), 'lab.cjs'));
    return req('playwright-core').chromium;
  } catch {
    return null;
  }
}

/** Edge with the GPU switches the contract asks for. */
export const launchEdge = (chromium, extra = {}) =>
  chromium.launch({
    channel: 'msedge',
    headless: true,
    args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist', ...(extra.args ?? [])],
    ...extra.options,
  });

/** Serves a built folder. A missing file is a 404, never a fallback page. `gzip: true` compresses text types. */
export function serve(rootIn, { gzip = false } = {}) {
  const root = resolve(rootIn);
  const stats = { requests: 0 };
  const server = createServer((req, res) => {
    stats.requests++;
    let path;
    try {
      path = decodeURIComponent(new URL(req.url ?? '/', 'http://127.0.0.1').pathname);
    } catch {
      res.writeHead(400).end();
      return;
    }
    if (path.endsWith('/')) path += 'index.html';
    const file = resolve(root, `.${path}`);
    if (!file.startsWith(root + sep) || !existsSync(file) || statSync(file).isDirectory()) {
      res.writeHead(404).end();
      return;
    }
    const ext = file.slice(file.lastIndexOf('.'));
    const headers = { 'content-type': MIME[ext] ?? 'application/octet-stream' };
    let body = readFileSync(file);
    if (gzip && COMPRESSIBLE.has(ext)) {
      body = gzipSync(body, { level: 6 });
      headers['content-encoding'] = 'gzip';
    }
    headers['content-length'] = body.length;
    res.writeHead(200, headers);
    res.end(body);
  });
  server.stats = stats;
  return server;
}

// Runs inside every page before its own scripts. It never changes behaviour, it only counts:
//  - requestAnimationFrame calls and how many are pending (the loop must stop at rest)
//  - wheel/touch listeners that are not passive, and preventDefault on wheel/touchmove/scroll events
//  - programmatic scrolling done by the page itself (scrollTo, scrollBy, scrollIntoView)
//  - window.print calls (the real dialog is replaced so that headless runs do not block)
export const INSTRUMENT = () => {
  const qa = (window.__qa = {
    raf: 0,
    draws: 0, // WebGL draw calls (a hidden tab must not draw)
    pending: 0,
    nonPassive: [],
    prevented: [],
    scrollCalls: 0,
    printed: 0,
    clipboard: [],
    nativeScrollTo: window.scrollTo.bind(window),
  });
  for (const C of [window.WebGL2RenderingContext, window.WebGLRenderingContext])
    for (const f of [
      'drawArrays',
      'drawElements',
      'drawArraysInstanced',
      'drawElementsInstanced',
      'drawRangeElements',
    ]) {
      const o = C?.prototype?.[f];
      if (o)
        C.prototype[f] = function (...a) {
          qa.draws++;
          return o.apply(this, a);
        };
    }
  const rAF = window.requestAnimationFrame.bind(window);
  const cAF = window.cancelAnimationFrame.bind(window);
  const open = new Set(); // a cancelled frame is not pending any more
  window.requestAnimationFrame = (fn) => {
    qa.raf++;
    qa.pending++;
    const id = rAF((t) => {
      if (open.delete(id)) qa.pending--;
      fn(t);
    });
    open.add(id);
    return id;
  };
  window.cancelAnimationFrame = (id) => {
    if (open.delete(id)) qa.pending--;
    return cAF(id);
  };
  const add = EventTarget.prototype.addEventListener;
  EventTarget.prototype.addEventListener = function (type, fn, opts) {
    if (['wheel', 'mousewheel', 'touchstart', 'touchmove'].includes(type)) {
      const passive = typeof opts === 'object' && opts !== null ? opts.passive : undefined;
      // Chromium makes these passive by default on window, document and body only; on any other element
      // a listener without { passive: true } may call preventDefault and block scrolling.
      const root =
        this === window ||
        this === document ||
        this === document.documentElement ||
        this === document.body;
      // listeners added by the browser itself (Edge features) have no frame from the page's own origin: not counted
      if (
        (passive === false || (passive === undefined && !root)) &&
        new Error().stack.includes(location.origin)
      )
        qa.nonPassive.push(
          `${type}@${this.tagName ?? 'window'}${this.id ? `#${this.id}` : ''}${typeof this.className === 'string' && this.className ? `.${this.className.split(' ')[0]}` : ''}`,
        );
    }
    return add.call(this, type, fn, opts);
  };
  const prevent = Event.prototype.preventDefault;
  Event.prototype.preventDefault = function () {
    if (
      this.cancelable &&
      ['wheel', 'touchmove', 'touchstart', 'scroll', 'mousewheel'].includes(this.type)
    )
      qa.prevented.push(this.type);
    // keys that scroll the page or move focus must never be swallowed by a page script
    if (
      this.cancelable &&
      this.type === 'keydown' &&
      ['ArrowDown', 'ArrowUp', 'PageDown', 'PageUp', 'Home', 'End', ' ', 'Tab'].includes(
        this.key,
      ) &&
      !this.target?.closest?.('button, input, textarea, select, summary, [role=slider]')
    )
      qa.prevented.push(`keydown:${this.key}`);
    return prevent.call(this);
  };
  const count = (obj, name) => {
    const orig = obj[name];
    obj[name] = function (...a) {
      qa.scrollCalls++;
      return orig.apply(this, a);
    };
  };
  count(window, 'scrollTo');
  count(window, 'scrollBy');
  count(Element.prototype, 'scrollIntoView');
  window.print = () => {
    qa.printed++;
  };
};

const external = (url) =>
  !(url.protocol === 'data:' || url.protocol === 'blob:' || url.hostname === '127.0.0.1');

/**
 * Opens a context in which every request that leaves 127.0.0.1 is aborted and recorded (origin and path, no
 * query) and every non-GET request is recorded as `writes`. `demoHost` is the host of the form endpoint.
 */
export async function openContext(browser, base, opt = {}) {
  const {
    w = 1440,
    h = 900,
    mobile = false,
    dpr = 1,
    reducedMotion = 'no-preference',
    js = true,
    demoHost,
    instrument = true,
    extraInit,
    stub = null, // { status, body, calls: [] }: the form endpoint of the page is replaced by <base>/__stub
    permissions = ['clipboard-read', 'clipboard-write'],
  } = opt;
  const context = await browser.newContext({
    viewport: { width: w, height: h },
    isMobile: mobile,
    hasTouch: mobile,
    deviceScaleFactor: dpr,
    locale: 'pl-PL',
    reducedMotion,
    javaScriptEnabled: js,
    permissions,
    acceptDownloads: false,
  });
  const log = { external: [], demo: [], writes: [], all: [], consoleErrors: [], failed: [] };
  await context.route('**/*', async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    const entry = `${req.method()} ${url.origin}${url.pathname}`;
    if (stub && url.pathname === '/__stub') {
      stub.calls.push({ method: req.method(), body: req.postData() });
      if (req.method() === 'OPTIONS')
        return route.fulfill({
          status: 204,
          headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' },
        });
      return route.fulfill({
        status: stub.status,
        contentType: 'application/json',
        headers: { 'access-control-allow-origin': '*' },
        body: stub.body ?? '{"ok":true}',
      });
    }
    if (stub && req.resourceType() === 'document' && !external(url)) {
      const res = await route.fetch();
      const body = (await res.text()).replace(
        /("demoEndpoint"\s*:\s*)"[^"]*"/,
        `$1"${base}/__stub"`,
      );
      log.all.push(`GET ${url.pathname}`);
      return route.fulfill({ response: res, body });
    }
    if (req.method() !== 'GET' && req.method() !== 'HEAD') log.writes.push(entry);
    if (demoHost && url.hostname === demoHost) log.demo.push(entry);
    if (external(url)) {
      log.external.push(entry);
      log.all.push(entry);
      return route.abort();
    }
    log.all.push(`${req.method()} ${url.pathname}`);
    return route.continue();
  });
  if (js && instrument) await context.addInitScript(INSTRUMENT);
  if (extraInit) await context.addInitScript(extraInit);
  const page = await context.newPage();
  page.on('console', (m) => m.type() === 'error' && log.consoleErrors.push(m.text()));
  page.on('pageerror', (e) => log.consoleErrors.push(String(e.message)));
  page.on('requestfailed', (r) => {
    if (!external(new URL(r.url()))) log.failed.push(r.url());
  });
  return { context, page, log };
}

export async function gotoReady(page, base, path = '/') {
  await page.goto(`${base}${path}`, { waitUntil: 'load' });
  await page.evaluate(() => document.fonts.ready);
}

export const median = (xs) => {
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

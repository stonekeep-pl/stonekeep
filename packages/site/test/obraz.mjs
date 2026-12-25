// Image comparison helpers. They run inside a helper page of the same browser (a canvas does the decoding), so
// that no PNG decoder is needed here. Nothing leaves the machine.
/** Opens the helper page. `browser` is a playwright browser; the page is blank and offline. */
export async function helperPage(browser) {
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  await page.setContent('<canvas id=c></canvas>');
  return { page, close: () => ctx.close() };
}

const b64 = (buf) => buf.toString('base64');

/**
 * Compares two PNG/JPEG buffers after scaling both to `w` pixels wide (a blur of its own kind: small details
 * that move by a pixel do not count, a shifted bar or a different picture does).
 * Returns mean absolute luminance difference 0..1, the share of cells that differ by more than 0.15, and an
 * overlay PNG (buffer): A in red, B in cyan, equal areas grey, so a shift shows as colour fringes.
 */
export async function rozni(helper, a, b, w = 160) {
  const r = await helper.page.evaluate(
    async ([A, B, w]) => {
      const load = async (s) => {
        const bytes = Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
        return createImageBitmap(new Blob([bytes]));
      };
      const [ia, ib] = [await load(A), await load(B)];
      const h = Math.round((w * ia.height) / ia.width);
      const grab = (img) => {
        const c = new OffscreenCanvas(w, h);
        const x = c.getContext('2d', { willReadFrequently: true });
        x.drawImage(img, 0, 0, w, h);
        return x.getImageData(0, 0, w, h).data;
      };
      const da = grab(ia);
      const db = grab(ib);
      const out = new OffscreenCanvas(w, h);
      const ox = out.getContext('2d');
      const od = ox.createImageData(w, h);
      let sum = 0;
      let over = 0;
      for (let i = 0; i < w * h; i++) {
        const la = (0.2126 * da[i * 4] + 0.7152 * da[i * 4 + 1] + 0.0722 * da[i * 4 + 2]) / 255;
        const lb = (0.2126 * db[i * 4] + 0.7152 * db[i * 4 + 1] + 0.0722 * db[i * 4 + 2]) / 255;
        const d = Math.abs(la - lb);
        sum += d;
        if (d > 0.15) over++;
        od.data[i * 4] = Math.round(255 * la);
        od.data[i * 4 + 1] = Math.round(255 * lb);
        od.data[i * 4 + 2] = Math.round(255 * lb);
        od.data[i * 4 + 3] = 255;
      }
      ox.putImageData(od, 0, 0);
      const blob = await out.convertToBlob({ type: 'image/png' });
      const buf = new Uint8Array(await blob.arrayBuffer());
      let s = '';
      for (const v of buf) s += String.fromCharCode(v);
      return { mean: sum / (w * h), share: over / (w * h), overlay: btoa(s), w, h };
    },
    [b64(a), b64(b), w],
  );
  return {
    mean: r.mean,
    share: r.share,
    overlay: Buffer.from(r.overlay, 'base64'),
    w: r.w,
    h: r.h,
  };
}

/**
 * Flicker between neighbouring frames: a cell that jumps away and back (frame n differs from n-1 and n+1 while
 * n-1 and n+1 agree) is an A-B-A flash. Slow monotone change is not flicker. Returns the share of such cells
 * (of all cells in all triples) and the index of the worst frame.
 */
export async function migotanie(helper, bufs, w = 120) {
  return helper.page.evaluate(
    async ([list, w]) => {
      const frames = [];
      let h = 0;
      for (const s of list) {
        const bytes = Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
        const img = await createImageBitmap(new Blob([bytes]));
        h = Math.round((w * img.height) / img.width);
        const c = new OffscreenCanvas(w, h);
        const x = c.getContext('2d', { willReadFrequently: true });
        x.drawImage(img, 0, 0, w, h);
        const d = x.getImageData(0, 0, w, h).data;
        const l = new Float32Array(w * h);
        for (let i = 0; i < w * h; i++)
          l[i] = (0.2126 * d[i * 4] + 0.7152 * d[i * 4 + 1] + 0.0722 * d[i * 4 + 2]) / 255;
        frames.push(l);
      }
      let hits = 0;
      let cells = 0;
      let worst = { n: -1, v: 0 };
      for (let n = 1; n < frames.length - 1; n++) {
        let local = 0;
        for (let i = 0; i < w * h; i++) {
          const a = frames[n - 1][i];
          const b = frames[n][i];
          const c = frames[n + 1][i];
          if (Math.abs(b - a) > 0.03 && Math.abs(b - c) > 0.03 && Math.abs(a - c) < 0.015) local++;
        }
        hits += local;
        cells += w * h;
        if (local > worst.v) worst = { n, v: local };
      }
      return { share: cells ? hits / cells : 0, worst: worst.n, frames: frames.length };
    },
    [bufs.map(b64), w],
  );
}

/** Standard deviation of luminance (0..1): about 0 means a blank or single-colour frame. */
export async function rozrzut(helper, buf) {
  return helper.page.evaluate(async (s) => {
    const bytes = Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
    const img = await createImageBitmap(new Blob([bytes]));
    const c = new OffscreenCanvas(64, 64);
    const x = c.getContext('2d', { willReadFrequently: true });
    x.drawImage(img, 0, 0, 64, 64);
    const d = x.getImageData(0, 0, 64, 64).data;
    let m = 0;
    const l = [];
    for (let i = 0; i < 64 * 64; i++) {
      const v = (0.2126 * d[i * 4] + 0.7152 * d[i * 4 + 1] + 0.0722 * d[i * 4 + 2]) / 255;
      l.push(v);
      m += v;
    }
    m /= l.length;
    return Math.sqrt(l.reduce((s2, v) => s2 + (v - m) ** 2, 0) / l.length);
  }, b64(buf));
}

/**
 * Relative luminance (WCAG) of the pixels inside each rect of a screenshot. `scale` = screenshot pixels per CSS
 * pixel. Returns, per rect, the 5th and 95th percentile (edges and anti-aliasing do not decide).
 */
export async function swiatlo(helper, buf, rects, scale = 1) {
  return helper.page.evaluate(
    async ([s, rects, scale]) => {
      const bytes = Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
      const img = await createImageBitmap(new Blob([bytes]));
      const c = new OffscreenCanvas(img.width, img.height);
      const x = c.getContext('2d', { willReadFrequently: true });
      x.drawImage(img, 0, 0);
      const lin = (v) => ((v /= 255) <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
      return rects.map((r) => {
        const x0 = Math.max(0, Math.floor(r.x * scale));
        const y0 = Math.max(0, Math.floor(r.y * scale));
        const w = Math.min(img.width - x0, Math.max(1, Math.floor(r.w * scale)));
        const h = Math.min(img.height - y0, Math.max(1, Math.floor(r.h * scale)));
        if (w < 1 || h < 1) return null;
        const d = x.getImageData(x0, y0, w, h).data;
        const l = [];
        for (let i = 0; i < w * h; i++)
          l.push(0.2126 * lin(d[i * 4]) + 0.7152 * lin(d[i * 4 + 1]) + 0.0722 * lin(d[i * 4 + 2]));
        l.sort((a, b) => a - b);
        return [l[Math.floor(l.length * 0.05)], l[Math.floor(l.length * 0.95)]];
      });
    },
    [b64(buf), rects, scale],
  );
}

/**
 * Finds the horizontal ink lines of a screenshot near expected places. `reguly` is a list of {x, y, szer} in CSS px
 * (y = the middle of the expected line), `dpr` the pixel ratio of the screenshot, `okno` how far (CSS px) to look
 * above and below. For each rule it returns {y, x0, x1, dip}: the row of the darkest horizontal run in the window,
 * the extent of that run and how much darker than its surroundings it is (0..1; 0 = no line).
 */
export async function kreski(helper, buf, reguly, dpr = 1, okno = 10) {
  return helper.page.evaluate(
    async ([s, reguly, dpr, okno]) => {
      const bytes = Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
      const img = await createImageBitmap(new Blob([bytes]));
      const c = new OffscreenCanvas(img.width, img.height);
      const x = c.getContext('2d', { willReadFrequently: true });
      x.drawImage(img, 0, 0);
      const W = img.width;
      const out = [];
      for (const r of reguly) {
        const xa = Math.max(0, Math.round((r.x + r.szer * 0.1) * dpr));
        const xb = Math.min(W - 1, Math.round((r.x + r.szer * 0.9) * dpr));
        const ya = Math.max(0, Math.round((r.y - okno) * dpr));
        const yb = Math.min(img.height - 1, Math.round((r.y + okno) * dpr));
        if (xb <= xa || yb <= ya) {
          out.push({ y: null, x0: null, x1: null, dip: 0 });
          continue;
        }
        const d = x.getImageData(0, ya, W, yb - ya + 1).data;
        const L = (px, py) => {
          const i = (py * W + px) * 4;
          return (0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2]) / 255;
        };
        let best = null;
        const rows = [];
        for (let py = 0; py <= yb - ya; py++) {
          let sum = 0;
          for (let px = xa; px <= xb; px++) sum += L(px, py);
          rows.push(sum / (xb - xa + 1));
        }
        const med = [...rows].sort((p, q) => p - q)[rows.length >> 1];
        let mi = 0;
        for (let i = 1; i < rows.length; i++) if (rows[i] < rows[mi]) mi = i;
        const dip = Math.max(0, med - rows[mi]);
        // the extent of the run: where the row stays darker than the surroundings by 0.02 (or half of the dip, if less); the canvas
        // rule fades in from its left end (ink ramp 216 -> 186 over 300 px), so half of the strongest dip would cut its start
        const prog = Math.min(dip / 2, 0.02);
        const obok = (px) => (L(px, Math.max(0, mi - 4)) + L(px, Math.min(yb - ya, mi + 4))) / 2;
        let x0 = xa;
        let x1 = xb;
        const wide = (px) => obok(px) - L(px, mi) > prog;
        while (x0 > 0 && wide(x0 - 1)) x0--;
        while (x1 < W - 1 && wide(x1 + 1)) x1++;
        best = { y: (ya + mi + 0.5) / dpr, x0: x0 / dpr, x1: (x1 + 1) / dpr, dip };
        out.push(best);
      }
      return out;
    },
    [b64(buf), reguly, dpr, okno],
  );
}

/** Mean luminance (0..1) of the upper 60 % of a frame (where the stage is; the lower part carries text). */
export async function jasnosc(helper, buf) {
  return helper.page.evaluate(async (s) => {
    const img = await createImageBitmap(
      new Blob([Uint8Array.from(atob(s), (c) => c.charCodeAt(0))]),
    );
    const c = new OffscreenCanvas(64, 20);
    const x = c.getContext('2d');
    x.drawImage(img, 0, 0, img.width, img.height * 0.6, 0, 0, 64, 20);
    const d = x.getImageData(0, 0, 64, 20).data;
    let t = 0;
    for (let i = 0; i < d.length; i += 4)
      t += 0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2];
    return t / (d.length / 4) / 255;
  }, b64(buf));
}

/**
 * Clear air between a glyph and the light that an event has brought into the picture. `przed` and `po` are two
 * screenshots of the same window (before and after the event), `pole` { x, y, w, h } the box of the glyph in CSS px,
 * `scale` screenshot pixels per CSS pixel. Ink: the dark pixels of `po` in the box. Light: the pixels within `zasieg`
 * CSS px of the box that became brighter by more than `prog` (luminance 0..1; the line of light lifts its shadow by
 * about 0.15, so 0.07 is the middle of its edge and the small differences between two renderers stay out). Returns the smallest distance between
 * the two sets in CSS px (0 when the light lies behind the ink box rows it touches), and how many pixels each set has.
 */
export async function odstep(helper, przed, po, pole, scale = 1, { zasieg = 40, prog = 0.07 } = {}) {
  return helper.page.evaluate(
    async ([A, B, pole, scale, zasieg, prog]) => {
      const load = async (s) => createImageBitmap(new Blob([Uint8Array.from(atob(s), (c) => c.charCodeAt(0))]));
      const [ia, ib] = [await load(A), await load(B)];
      const x0 = Math.max(0, Math.floor((pole.x - zasieg) * scale)),
        y0 = Math.max(0, Math.floor((pole.y - zasieg) * scale)),
        w = Math.min(ia.width - x0, Math.ceil((pole.w + 2 * zasieg) * scale)),
        h = Math.min(ia.height - y0, Math.ceil((pole.h + 2 * zasieg) * scale));
      const dane = (img) => {
        const c = new OffscreenCanvas(w, h);
        const x = c.getContext('2d', { willReadFrequently: true });
        x.drawImage(img, -x0, -y0);
        const d = x.getImageData(0, 0, w, h).data;
        const l = new Float32Array(w * h);
        for (let i = 0; i < w * h; i++) l[i] = (0.2126 * d[i * 4] + 0.7152 * d[i * 4 + 1] + 0.0722 * d[i * 4 + 2]) / 255;
        return l;
      };
      const [a, b] = [dane(ia), dane(ib)];
      const wPolu = (x, y) => x >= (pole.x - 1) * scale - x0 && x <= (pole.x + pole.w + 1) * scale - x0 && y >= (pole.y - 1) * scale - y0 && y <= (pole.y + pole.h + 1) * scale - y0;
      const tusz = [],
        swiatlo = [];
      for (let y = 0; y < h; y++)
        for (let x = 0; x < w; x++) {
          const i = y * w + x;
          if (b[i] < 0.25 && wPolu(x, y)) tusz.push(x, y);
          else if (b[i] - a[i] > prog && b[i] > 0.25 && a[i] > 0.25) swiatlo.push(x, y);
        }
      let min = Infinity;
      for (let i = 0; i < swiatlo.length; i += 2)
        for (let j = 0; j < tusz.length; j += 2) {
          const d = (swiatlo[i] - tusz[j]) ** 2 + (swiatlo[i + 1] - tusz[j + 1]) ** 2;
          if (d < min) min = d;
        }
      return { odstep: Math.sqrt(min) / scale, tusz: tusz.length / 2, swiatlo: swiatlo.length / 2 };
    },
    [b64(przed), b64(po), pole, scale, zasieg, prog],
  );
}

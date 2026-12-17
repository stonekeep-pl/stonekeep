// Re-renders og-przekroj.png and the PNG icons from brand/og-przekroj.html and znak.svg with a headless
// Chromium browser (Edge or Chrome). Run after changing either source:
//   node packages/site/brand/make-images.mjs [path-to-browser]
//   node packages/site/brand/og-przekroj.mjs [path-to-browser]   only the picture for social networks
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { odchudz } from './paleta.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const site = join(here, '..');
const candidates = [
  process.argv[2],
  process.env.CHROME_PATH,
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
].filter(Boolean);
const browser = candidates.find((p) => existsSync(p));
if (!browser) {
  console.error('No Chromium browser found. Pass its path as the first argument.');
  process.exit(1);
}

// a throwaway profile, so the call never hands off to an already running browser window
const profile = mkdtempSync(join(tmpdir(), 'stonekeep-shot-'));

function shot(src, out, w, h, query = '') {
  execFileSync(browser, [
    '--headless=new',
    `--user-data-dir=${profile}`,
    '--disable-gpu',
    '--hide-scrollbars',
    '--force-device-scale-factor=1',
    '--virtual-time-budget=3000',
    `--window-size=${w},${h}`,
    `--screenshot=${join(site, out)}`,
    pathToFileURL(join(here, src)).href + query,
  ]);
  console.log(`${out} (${w}x${h})`);
}

shot('og-przekroj.html', 'og-przekroj.png', 1200, 630);
console.log(`og-przekroj.png ${odchudz(join(site, 'og-przekroj.png'))} kB`);
// Headless windows have a minimum size (about 500 px), so each icon is drawn at its own size in the
// corner of a larger window, and the page reads the pixels back as a PNG.
for (const size of process.env.TYLKO_OG ? [] : [512, 192, 180]) {
  const dom = execFileSync(
    browser,
    [
      '--headless=new',
      `--user-data-dir=${profile}`,
      '--disable-gpu',
      '--virtual-time-budget=3000',
      '--dump-dom',
      `${pathToFileURL(join(here, 'znak.html')).href}?s=${size}`,
    ],
    { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] },
  );
  const png = /data:image\/png;base64,([A-Za-z0-9+/=]+)/.exec(dom)?.[1];
  if (!png) throw new Error(`The browser did not draw the ${size} px icon.`);
  writeFileSync(join(site, `znak-${size}.png`), Buffer.from(png, 'base64'));
  console.log(`znak-${size}.png`);
}
rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });

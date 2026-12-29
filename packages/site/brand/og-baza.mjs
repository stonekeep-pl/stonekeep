// The picture for a shared link of the home page: ../og-baza.png (1200 x 630, at most 150 kB), in the look of the page itself.
//   node packages/site/brand/og-baza.mjs [path-to-browser]
// The heading, the mark and the crossed lines are taken from index.html: after a change of the heading run this again.
// og-przekroj.png stays for the other pages.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { odchudz } from './paleta.mjs';

const site = join(dirname(fileURLToPath(import.meta.url)), '..');
const strona = readFileSync(join(site, 'index.html'), 'utf8');
function wez(re, co) {
  const m = strona.match(re);
  if (!m) throw new Error(`index.html: ${co} not found`);
  return m[1];
}
const h1 = wez(/<h1[^>]*>([^<]+)<\/h1>/, 'the heading');
const znak = wez(/<a class="marka"[^<]*(<svg[\s\S]*?<\/svg\s*>)/, 'the mark');
const wiersze = [
  ...strona.matchAll(/<tr class="u">.*?<u>\w+<\/u> ([^<]+)<\/span><\/th>.*?<td class="w"><span>(.*?)<\/span>/g),
].slice(0, 5);
if (wiersze.length !== 5) throw new Error('index.html: five crossed lines not found');

const html = `<!doctype html><html lang="pl"><meta charset="utf-8"><style>
*{box-sizing:border-box;margin:0}
body{width:1200px;height:630px;overflow:hidden;background:#fff;color:#1d1c19;font:24px/1.3 'Segoe UI',system-ui,Roboto,Arial,sans-serif}
header{height:68px;background:#24231f;color:#f4f1ea;display:flex;align-items:center;gap:14px;padding:0 56px;font-size:27px;font-weight:600}
svg{height:42px;width:auto}
main{padding:34px 56px 0}
h1{font-size:${h1.length > 24 ? 60 : 80}px;font-weight:600;line-height:1.1;letter-spacing:-.015em}
p{font-size:34px;font-weight:600;margin:14px 0 18px}
table{width:100%;border-collapse:collapse;table-layout:fixed;border-top:1px solid #8f897c}
td{height:55px;text-overflow:ellipsis;border-bottom:1px solid #dcdad3;white-space:nowrap;overflow:hidden;color:#55524a}
td s{text-decoration-thickness:2px}td:nth-child(2){padding-right:24px}
td:first-child{width:270px}td:last-child{width:130px;color:#a3123a;text-align:right}
small{display:block;font-size:20px;color:#55524a;margin-top:14px}
</style><header>${znak}Stonekeep</header><main><h1>${h1}</h1><p>Anna zniknęła. Została jej faktura.</p>
<table>${wiersze.map(([, pl, w]) => `<tr><td><s>${pl}</s></td><td><s>${w}</s></td><td>usunięto</td></tr>`).join('')}</table>
<small>Przykład, dane wymyślone</small></main></html>`;

const przegladarka = [
  process.argv[2],
  process.env.CHROME_PATH,
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
]
  .filter(Boolean)
  .find((p) => existsSync(p));
if (!przegladarka) throw new Error('No Chromium browser found. Pass its path as the first argument.');

// a throwaway profile, so the call never hands off to an already running browser window
const profil = mkdtempSync(join(tmpdir(), 'stonekeep-og-'));
try {
  writeFileSync(join(profil, 'og.html'), html);
  const plik = join(site, 'og-baza.png');
  execFileSync(
    przegladarka,
    [
      '--headless=new',
      `--user-data-dir=${join(profil, 'p')}`,
      '--disable-gpu',
      '--hide-scrollbars',
      '--force-device-scale-factor=1',
      '--window-size=1200,630',
      `--screenshot=${plik}`,
      pathToFileURL(join(profil, 'og.html')).href,
    ],
    { stdio: 'ignore' },
  );
  console.log(`og-baza.png ${odchudz(plik, 150)} kB`);
} finally {
  rmSync(profil, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
}

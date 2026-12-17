// Builds the TEST FIXTURE: the frozen V1 page (all of its content, form and links) with its old scene cut out
// and a minimal V2-contract chapter put in. It exists so that the scenarios and the inventory can be run, and
// shown to fail on broken copies, before the real V2 page exists. It is never published.
//
//   node packages/site/test/makieta.mjs <out-dir> [baseline-dist]
// Behavioural mutants are switched with ?mut=<name> (see makieta/makieta.js); structural ones are made by
// mutacje.mjs on a copy of the output.
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { deflateSync } from 'node:zlib';
const say = (s = '') => process.stdout.write(`${s}\n`);

const here = dirname(fileURLToPath(import.meta.url));
export const BASELINE = resolve(here, '../../../.git/stonekeep-master/baseline/site-V1-pelna/dist');

const crcTable = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
const crc = (buf) => {
  let c = 0xffffffff;
  for (const b of buf) c = crcTable[(c ^ b) & 255] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};
const chunk = (type, data) => {
  const t = Buffer.from(type);
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const c = Buffer.alloc(4);
  c.writeUInt32BE(crc(Buffer.concat([t, data])));
  return Buffer.concat([len, t, data, c]);
};
/** Minimal RGB PNG encoder (no dependencies); used for the still of the fixture. */
export function png(w, h, pixel) {
  const raw = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) {
    raw[y * (w * 3 + 1)] = 0;
    for (let x = 0; x < w; x++) {
      const [r, g, b] = pixel(x / w, y / h);
      const o = y * (w * 3 + 1) + 1 + x * 3;
      raw[o] = r;
      raw[o + 1] = g;
      raw[o + 2] = b;
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

export const SCENA_HTML = `
      <section class="rozdzial-sceny" id="jak" aria-label="Przekrój: kamień i jego cień" data-postep="0" data-akt="przed" data-galaz="dostep" data-render="still" data-ruch="0">
        <div data-scena-kadr>
          <picture>
            <source media="(max-width: 700px)" srcset="makieta-still-tall.png" />
            <img data-still src="makieta-still.png" width="1440" height="900" alt="Czarny monolit w jasnej galerii, obok jego cień z cienkim wycięciem." />
          </picture>
          <h2 class="tytul">Gdzie trafiają dane?</h2>
          <p class="dwie-drogi"><a class="droga-a" href="raport-przykladowy.html" data-cta="hero-raport">Zobacz przykładowy raport</a> <a class="droga-b" href="sprawdz-projekt.html" data-cta="hero-sprawdz">Sprawdź swój projekt</a></p>
          <p data-anamorfoza-tekst hidden>users.pesel: Brak w mapie. Pole jest w kodzie, ale nie ma go na mapie danych.</p>
          <div data-raport>
            <p data-wiersz>users.email: w mapie</p><p data-wiersz>orders.address: w mapie</p>
            <p data-wiersz>users.pesel: brak w mapie</p><p data-wiersz>Decyzja: człowiek</p>
          </div>
          <div class="sterowanie">
            <button type="button" data-pomin>Pomiń animację</button>
            <button type="button" data-galaz-przycisk="dostep" aria-pressed="true">Dostęp</button>
            <button type="button" data-galaz-przycisk="usuniecie" aria-pressed="false">Usunięcie</button>
          </div>
          <p class="opis-symulacji">Symulacja na danych syntetycznych.</p>
        </div>
      </section>
`;

export function zbuduj(out, baseline = BASELINE) {
  rmSync(out, { recursive: true, force: true });
  mkdirSync(out, { recursive: true });
  cpSync(baseline, out, { recursive: true });
  let html = readFileSync(join(out, 'index.html'), 'utf8');
  // the old chapters become inert: their ids are renamed so that the new chapter owns #jak
  html = html.replace('id="jak"', 'id="jak-v1"');
  // the cause of axe landmark-unique on #zakres, fixed the way the HTML owner is asked to fix it
  html = html.replace(
    'role="region" aria-labelledby="zakres-h">',
    'role="region" aria-label="Tabela: kto co robi">',
  );
  html = html.replace('<main id="tresc">', `<main id="tresc">${SCENA_HTML}`);
  // the chapter's height depends on the class `js`: it is set before the first layout, otherwise a reload in
  // the middle of the scene would restore the scroll against a short page and land at the bottom
  html = html.replace(
    '</head>',
    '<script>document.documentElement.classList.add("js")</script><link rel="stylesheet" href="makieta.css" /></head>',
  );
  html = html.replace('</body>', '<script type="module" src="makieta.js"></script></body>');
  // the inventory follows the product (theme colour of the V2 page, the logo file of the structured data)
  html = html.replaceAll('#ebe6da', '#ece8df').replaceAll('icon-512.png', 'znak-512.png');
  // ... and the description of the program, corrected on 2026-12-16 (see `zmiany` in inwentarz.json)
  html = html.replace(
    'z mapą danych osobowych, zatrzymuje build przy nowym polu, us',
    'z mapą danych osobowych. Nowe pole bez wpisu w mapie nie przejdzie kontroli. Us',
  );
  writeFileSync(join(out, 'index.html'), html);
  const pol = join(out, 'polityka-prywatnosci.html');
  writeFileSync(pol, readFileSync(pol, 'utf8').replaceAll('#ebe6da', '#ece8df'));
  // the two client paths end on pages of their own (answers the drogi scenario)
  const strona = (t, body) =>
    `<!doctype html><html lang="pl"><head><meta charset="utf-8"><title>${t}</title></head><body><main><h1>${t}</h1><p>${body}</p></main></body></html>`;
  writeFileSync(
    join(out, 'raport-przykladowy.html'),
    strona('Przykładowy raport', 'Sprawa otwarta: pole users.pesel nie ma wpisu w mapie.'),
  );
  writeFileSync(
    join(out, 'sprawdz-projekt.html'),
    strona('Sprawdź swój projekt', 'Uruchom: stonekeep scan --dry-run'),
  );
  // the entry keeps copy buttons and the form, and loses the V1 scene
  let js = readFileSync(join(out, 'przekroj.js'), 'utf8');
  js = js.slice(0, js.indexOf('/* ---------- the scene ---------- */'));
  writeFileSync(join(out, 'przekroj.js'), js);
  cpSync(join(here, 'makieta', 'makieta.js'), join(out, 'makieta.js'));
  cpSync(join(here, 'makieta', 'makieta.css'), join(out, 'makieta.css'));
  mkdirSync(join(out, 'scena'), { recursive: true });
  writeFileSync(
    join(out, 'scena', 'scena.js'),
    '// the fixture scene arrives as a module of its own, so that a lab can delay it\nexport const createScene = () => null;\n',
  );
  // still = what the shader draws at progress 0 (bone paper, charcoal monolith), in normalised coordinates
  writeFileSync(
    join(out, 'makieta-still.png'),
    png(1440, 900, (u, v) =>
      u >= 0.38 && u <= 0.62 && v >= 0.2 && v <= 0.8 ? [28, 27, 26] : [235, 230, 218],
    ),
  );
  writeFileSync(
    join(out, 'makieta-still-tall.png'),
    png(720, 1280, (u, v) =>
      u >= 0.38 && u <= 0.62 && v >= 0.2 && v <= 0.8 ? [28, 27, 26] : [235, 230, 218],
    ),
  );
  return out;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const out = process.argv[2];
  if (!out) {
    say('usage: makieta.mjs <out-dir> [baseline-dist]');
    process.exit(2);
  }
  zbuduj(resolve(out), process.argv[3] ? resolve(process.argv[3]) : BASELINE);
  say(`fixture written to ${resolve(out)}`);
}

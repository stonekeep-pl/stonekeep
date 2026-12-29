// podglad.html in real browsers: Edge and Chrome over CDP, Firefox over WebDriver BiDi, each with its own
// empty profile. Run by hand, it needs the browsers of the computer:
//   node packages/site/test/podglad-przegladarki.mjs <folder for pictures> [edge|chrome|firefox ...]
// It proves what a unit test cannot: no request after loading, work offline and from a file on disk, nothing
// active from a foreign file runs, keyboard and names, 320 px, 200 %.
import { execFileSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, extname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const site = join(dirname(fileURLToPath(import.meta.url)), '..');
const repo = join(site, '../..');
const zrzuty = resolve(process.argv[2] ?? join(tmpdir(), 'podglad-zrzuty'));
mkdirSync(zrzuty, { recursive: true });
const chce = process.argv.slice(3);
const czekaj = (ms) => new Promise((r) => setTimeout(r, ms));
const pisz = (t) => process.stdout.write(`${t}\n`);
let bledy = 0;
const sprawdz = (nazwa, dobrze, szczegol = '') => {
  if (!dobrze) bledy += 1;
  pisz(`  ${dobrze ? 'ok  ' : 'ZLE '} ${nazwa}${szczegol === '' ? '' : `: ${szczegol}`}`);
};

// --- files ----------------------------------------------------------------------------------------
const temp = mkdtempSync(join(tmpdir(), 'podglad-pliki-'));
const zapisz = (nazwa, pliki) => {
  const dir = join(temp, nazwa);
  for (const [p, tresc] of Object.entries(pliki)) {
    mkdirSync(dirname(join(dir, p)), { recursive: true });
    writeFileSync(join(dir, p), tresc);
  }
  return dir;
};
const sciezki = (dir) =>
  readdirSync(dir, { recursive: true })
    .map((p) => join(dir, p))
    .filter((p) => statSync(p).isFile());
const XSS = '<img src=x onerror="window.ZLAMANE=1"><script>window.ZLAMANE=1</script>';
const projekt = zapisz('projekt', {
  'migracje/001.sql':
    'CREATE TABLE klienci (\n  id int,\n  "imię" text,\n  nazwisko text,\n  email text,\n  pesel char(11),\n  uwagi text\n);\nCREATE TABLE zamowienia (\n  id int,\n  adres_dostawy text,\n  ip inet\n);\n',
  'migracje/002_urwany.sql': 'CREATE TABLE faktury (\n  nip varchar(10),\n',
  'stonekeep-datamap.json': readFileSync(
    join(repo, 'fixtures/sql-migrations/stonekeep-datamap.json'),
  ),
  '.env': 'HASLO=prawdziwe-haslo-ktorego-nikt-nie-czyta',
  'klucze/server.key': 'TAJNE',
  'kopia.zip': 'PK',
  'src/app.js': 'console.log(1)',
});
const puste = zapisz('puste', { 'notatki.sql': 'SELECT 1;\n' });
const bezDanych = zapisz('bez-danych', {
  'a.sql': 'CREATE TABLE ustawienia (klucz2 int, uwagi text);\n',
});
// schemas that the program reads and the page does not: named, never "no table" and never "nothing found"
const LARAVEL =
  "<?php\nuse Illuminate\\Support\\Facades\\Schema;\nreturn new class {\n  public function up(): void {\n    Schema::create('klienci', function ($table) {\n      $table->string('pesel', 11);\n    });\n  }\n};\n";
const zProgramu = zapisz('z-programu', {
  'db/001.sql': 'CREATE TABLE zamowienia (id int, adres_dostawy text);\n',
  'database/migrations/2026_01_10_000000_create_klienci_table.php': LARAVEL,
});
const samProgram = zapisz('sam-program', {
  'src/db/schema.ts':
    "import { pgTable, text } from 'drizzle-orm/pg-core';\nexport const uczniowie = pgTable('uczniowie', { pesel: text('pesel') });\n",
});
const atak = zapisz('atak', {
  // without double quotes, which would end the name in SQL
  'a.sql': `CREATE TABLE "${XSS.replaceAll('"', '')}" (\n  "pesel" text,\n  "javascript:alert(1)" text\n);\n`,
});
// a rule whose expression needs ages on a long name: the analysis must be stopped, not the browser
const wolny = zapisz('wolny', {
  'stonekeep.config.json': JSON.stringify({
    extraRules: [
      { id: 'wolna', category: 'contact', match: [{ pattern: '^(a+)+$', confidence: 0.9 }] },
    ],
  }),
  'a.sql': `CREATE TABLE t (${'a'.repeat(60)}b text);\n`,
});

/** The report of a change, written by the real program. Its texts try to become active too. */
const zmiana = (() => {
  const dir = zapisz('zmiana', {
    'db/1.sql':
      'CREATE TABLE klienci (\n  id int,\n  email text,\n  telefon text,\n  uwagi text\n);\n',
  });
  const bez = { cwd: dir, stdio: 'ignore' };
  const git = (...a) =>
    execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t.test', ...a], bez);
  const sk = (...a) =>
    execFileSync(process.execPath, [join(repo, 'packages/cli/bin/stonekeep.js'), ...a], bez);
  git('init', '-q', '-b', 'main');
  sk('scan');
  sk('policy', '--init');
  git('add', '-A');
  git('commit', '-q', '-m', 'a');
  git('switch', '-q', '-c', 'b');
  writeFileSync(
    join(dir, 'db/2.sql'),
    `ALTER TABLE klienci ADD COLUMN pesel char(11);\nALTER TABLE klienci ADD COLUMN data_urodzenia date;\nALTER TABLE klienci DROP COLUMN telefon;\nCREATE TABLE "${XSS.replaceAll('"', '')}" (pesel text);\n`,
  );
  sk('scan');
  const polityka = join(dir, 'stonekeep.policy.yaml');
  writeFileSync(
    polityka,
    readFileSync(polityka, 'utf8').replace(
      /^fields:\r?\n/m,
      "fields:\n  klienci.data_urodzenia:\n    purpose: Wiek pacjenta decyduje o rodzaju badania\n    owner: rejestracja\n    reviewBy: '2027-06-01'\n",
    ),
  );
  git('add', '-A');
  git('commit', '-q', '-m', 'b');
  sk(
    'report',
    'create',
    '--client',
    'Gabinet Wisła',
    '--project',
    'terminarz',
    '--case',
    'PR-12',
    '--base',
    'main',
    '-o',
    'raport',
  );
  return join(dir, 'raport');
})();

const PRZYKLAD = join(site, 'przyklad/raport');
const raport = (nazwa, zmien) => {
  const dir = join(temp, nazwa);
  cpSync(PRZYKLAD, dir, { recursive: true });
  zmien(dir);
  return dir;
};
const nowyManifest = (dir, zmien = (m) => m) => {
  const m = JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8'));
  for (const f of m.files) {
    const b = readFileSync(join(dir, f.path));
    f.size = b.length;
    f.sha256 = createHash('sha256').update(b).digest('hex');
  }
  writeFileSync(join(dir, 'manifest.json'), JSON.stringify(zmien(m)));
};
const zmieniony = raport('zmieniony', (d) => {
  const f = join(d, 'raport-dla-klienta.json');
  writeFileSync(f, readFileSync(f, 'utf8').replace('Sklep Wisła', 'Sklep Odra'));
});
const wersja = raport('wersja', (d) => nowyManifest(d, (m) => ({ ...m, version: 9 })));
/** Fits its manifest, and every text of it tries to become active. */
const uzbrojony = raport('uzbrojony', (d) => {
  const f = join(d, 'raport-dla-klienta.json');
  const m = JSON.parse(readFileSync(f, 'utf8'));
  m.client = XSS;
  m.openTasks[0].text =
    '<svg onload="window.ZLAMANE=1"><a href="javascript:window.ZLAMANE=1">x</a></svg>';
  m.openTasks[0].owner = '<iframe srcdoc="<script>parent.ZLAMANE=1</script>"></iframe>';
  m.scope.notChecked[0] = '<a href="data:text/html,<script>opener.ZLAMANE=1</script>">data</a>';
  writeFileSync(f, JSON.stringify(m));
  writeFileSync(join(d, 'raport-dla-klienta.html'), `<script>window.ZLAMANE=1</script>${XSS}`);
  nowyManifest(d);
});

// the page alone in a folder, as somebody has it who downloaded it: no fonts beside it
const sam = join(zapisz('pobrana', {}), 'podglad.html');
mkdirSync(dirname(sam), { recursive: true });
cpSync(join(site, 'podglad.html'), sam);

// --- server ---------------------------------------------------------------------------------------
const TYPY = {
  '.html': 'text/html; charset=utf-8',
  '.woff2': 'font/woff2',
  '.svg': 'image/svg+xml',
  '.webp': 'image/webp',
};
const serwer = createServer((q, r) => {
  const f = join(site, decodeURIComponent(new URL(q.url, 'http://x').pathname));
  if (!f.startsWith(site) || !existsSync(f) || statSync(f).isDirectory()) {
    r.writeHead(404);
    r.end();
    return;
  }
  r.writeHead(200, { 'content-type': TYPY[extname(f)] ?? 'application/octet-stream' });
  r.end(readFileSync(f));
}).listen(0, '127.0.0.1');
await new Promise((r) => serwer.once('listening', r));
const HTTP = `http://127.0.0.1:${serwer.address().port}/podglad.html`;

// --- browsers -------------------------------------------------------------------------------------
const PROGRAMY = {
  edge: 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  chrome: 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  firefox: 'C:/Program Files/Mozilla Firefox/firefox.exe',
};
function gniazdo(url) {
  const ws = new WebSocket(url);
  const czeka = new Map();
  const zdarzenia = [];
  let id = 0;
  ws.onmessage = ({ data }) => {
    const m = JSON.parse(data);
    if (m.id !== undefined && czeka.has(m.id)) {
      const { ok, zle } = czeka.get(m.id);
      czeka.delete(m.id);
      if (m.error) zle(new Error(`${JSON.stringify(m.error)} ${m.message ?? ''}`));
      else ok(m.result);
    } else for (const f of zdarzenia) f(m);
  };
  return {
    otwarte: new Promise((r) => (ws.onopen = r)),
    na: (f) => zdarzenia.push(f),
    cmd: (method, params = {}) =>
      new Promise((ok, zle) => {
        czeka.set(++id, { ok, zle });
        ws.send(JSON.stringify({ id, method, params }));
      }),
  };
}
function uruchom(program, argumenty) {
  const profil = mkdtempSync(join(tmpdir(), 'podglad-profil-'));
  const p = spawn(program, argumenty(profil), { stdio: ['ignore', 'pipe', 'pipe'] });
  const adres = new Promise((ok, zle) => {
    let s = '';
    for (const o of [p.stdout, p.stderr])
      o.on('data', (d) => {
        s += d;
        const m = /ws:\/\/\S+/.exec(s);
        if (m) ok(m[0]);
      });
    setTimeout(() => zle(new Error(`no address from the browser: ${s.slice(0, 200)}`)), 40_000);
  });
  const koniec = async () => {
    const wyszla = new Promise((r) => p.once('exit', r));
    await Promise.race([wyszla, czekaj(4000)]);
    p.kill();
    await czekaj(500);
    try {
      rmSync(profil, { recursive: true, force: true, maxRetries: 8, retryDelay: 400 });
    } catch {
      // a profile that is still held is left to the cleaning of the temp folder
    }
  };
  return { adres, koniec };
}

async function chromium(program) {
  const p = uruchom(program, (profil) => [
    '--headless=new',
    '--disable-gpu',
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-background-networking',
    '--disable-component-update',
    `--user-data-dir=${profil}`,
    '--remote-debugging-port=0',
    'about:blank',
  ]);
  const port = new URL(await p.adres).port;
  const karty = await (await fetch(`http://127.0.0.1:${port}/json`)).json();
  const g = gniazdo(karty.find((k) => k.type === 'page').webSocketDebuggerUrl);
  await g.otwarte;
  const zadania = [];
  const konsola = [];
  const pobrane = join(temp, `pobrane-${port}`);
  mkdirSync(pobrane);
  g.na((m) => {
    if (m.method === 'Network.requestWillBeSent') zadania.push(m.params.request.url.slice(0, 90));
    if (m.method === 'Runtime.exceptionThrown')
      konsola.push(m.params.exceptionDetails.exception?.description ?? 'exception');
    if (m.method === 'Log.entryAdded') konsola.push(m.params.entry.text.slice(0, 200));
  });
  for (const d of ['Network', 'Runtime', 'Log', 'Page', 'DOM', 'Accessibility'])
    await g.cmd(`${d}.enable`);
  await g.cmd('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: pobrane });
  const js = async (expression) => {
    const r = await g.cmd('Runtime.evaluate', {
      expression,
      awaitPromise: true,
      returnByValue: true,
    });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? 'js');
    return r.result.value;
  };
  return {
    wersja: (await (await fetch(`http://127.0.0.1:${port}/json/version`)).json()).Browser,
    zadania,
    konsola,
    js,
    pobrane,
    otworz: (url) => g.cmd('Page.navigate', { url }),
    bezSieci: () =>
      g.cmd('Network.emulateNetworkConditions', {
        offline: true,
        latency: 0,
        downloadThroughput: 0,
        uploadThroughput: 0,
      }),
    pliki: async (id, files) => {
      const { root } = await g.cmd('DOM.getDocument');
      const { nodeId } = await g.cmd('DOM.querySelector', {
        nodeId: root.nodeId,
        selector: `#${id}`,
      });
      await g.cmd('DOM.setFileInputFiles', { nodeId, files });
    },
    folderem: true,
    ekran: (w, h, skala = 1) =>
      g.cmd('Emulation.setDeviceMetricsOverride', {
        width: w,
        height: h,
        deviceScaleFactor: skala,
        mobile: false,
      }),
    klawisz: async (key, code, vk, modifiers = 0) => {
      const k = { key, code, windowsVirtualKeyCode: vk, modifiers };
      const text = key === 'Enter' ? '\r' : undefined;
      await g.cmd('Input.dispatchKeyEvent', { type: text ? 'keyDown' : 'rawKeyDown', text, ...k });
      await g.cmd('Input.dispatchKeyEvent', { type: 'keyUp', ...k });
    },
    nazwy: async () => {
      const { nodes } = await g.cmd('Accessibility.getFullAXTree');
      return nodes
        .filter((n) => !n.ignored)
        .map((n) => ({ rola: n.role?.value, nazwa: n.name?.value ?? '' }));
    },
    zdjecie: async (nazwa, cala = true) => {
      const { data } = await g.cmd('Page.captureScreenshot', {
        format: 'png',
        captureBeyondViewport: cala,
      });
      writeFileSync(join(zrzuty, `${nazwa}.png`), Buffer.from(data, 'base64'));
    },
    koniec: async () => {
      await Promise.race([g.cmd('Browser.close').catch(() => {}), czekaj(1500)]);
      await p.koniec();
    },
  };
}

async function firefox(program) {
  const p = uruchom(program, (profil) => {
    // a new profile asks Mozilla for lists of its own; that is not the page
    writeFileSync(
      join(profil, 'user.js'),
      'user_pref("browser.shell.checkDefaultBrowser", false);\n',
    );
    return ['--headless', '--no-remote', '--profile', profil, '--remote-debugging-port=0'];
  });
  const g = gniazdo(`${await p.adres}/session`);
  await g.otwarte;
  const s = await g.cmd('session.new', { capabilities: {} });
  // an own tab: the first one of a new profile may hold a page of the browser itself
  const { context } = await g.cmd('browsingContext.create', { type: 'tab' });
  const zadania = [];
  const konsola = [];
  g.na((m) => {
    if (m.method === 'network.beforeRequestSent' && m.params.context === context)
      zadania.push(m.params.request.url.slice(0, 90));
    if (m.method === 'log.entryAdded') konsola.push(String(m.params.text).slice(0, 200));
  });
  await g.cmd('session.subscribe', { events: ['network.beforeRequestSent', 'log.entryAdded'] });
  const js = async (expression) => {
    const r = await g.cmd('script.evaluate', {
      expression: `(async () => JSON.stringify(await (${expression})))()`,
      target: { context },
      awaitPromise: true,
    });
    if (r.type === 'exception') throw new Error(r.exceptionDetails.text);
    return r.result.value === undefined ? undefined : JSON.parse(r.result.value);
  };
  return {
    wersja: `Firefox/${s.capabilities.browserVersion}`,
    zadania,
    konsola,
    js,
    otworz: (url) => g.cmd('browsingContext.navigate', { context, url, wait: 'complete' }),
    pliki: async (id, files) => {
      const { nodes } = await g.cmd('browsingContext.locateNodes', {
        context,
        locator: { type: 'css', value: `#${id}` },
      });
      await g.cmd('input.setFiles', { context, element: { sharedId: nodes[0].sharedId }, files });
    },
    folderem: false,
    ekran: (w, h) =>
      g.cmd('browsingContext.setViewport', { context, viewport: { width: w, height: h } }),
    zdjecie: async (nazwa) => {
      const { data } = await g.cmd('browsingContext.captureScreenshot', {
        context,
        origin: 'document',
      });
      writeFileSync(join(zrzuty, `${nazwa}.png`), Buffer.from(data, 'base64'));
    },
    koniec: async () => {
      await Promise.race([g.cmd('browser.close', {}).catch(() => {}), czekaj(1500)]);
      await p.koniec();
    },
  };
}

// --- the runs -------------------------------------------------------------------------------------
async function az(b, warunek, ms = 10_000) {
  const t = Date.now();
  while (Date.now() - t < ms) {
    if (await b.js(warunek)) return true;
    await czekaj(80);
  }
  return false;
}
const naglowek = (id) => `document.querySelector('#${id} .stan > h3')?.textContent ?? ''`;
/** Picks the files of a folder; a browser that cannot be given a folder gets the files one by one. */
async function wskaz(b, litera, dir) {
  if (b.folderem) await b.pliki(`${litera}-folder`, [dir]);
  else await b.pliki(`${litera}-pliki`, sciezki(dir));
}
async function schemat(b, dir) {
  await b.js(`document.getElementById('s-wynik').replaceChildren() ?? 1`);
  await wskaz(b, 's', dir);
  if (!(await az(b, `(${naglowek('s-wynik')}) !== ''`))) return 'no list';
  if (!(await b.js(`Boolean(document.querySelector('#s-wynik .rzad button'))`)))
    return b.js(naglowek('s-wynik'));
  await b.js(`document.querySelector('#s-wynik .rzad button').click() ?? 1`);
  await az(b, `!(${naglowek('s-wynik')}).startsWith('Przeczytam')`, 25_000);
  return b.js(naglowek('s-wynik'));
}
async function otworzRaport(b, dir) {
  await b.js(`document.getElementById('r-wynik').replaceChildren() ?? 1`);
  await wskaz(b, 'r', dir);
  await az(b, `(${naglowek('r-wynik')}) !== ''`);
  return b.js(naglowek('r-wynik'));
}
const droga = async (b, nazwa) => {
  await b.js(`(location.hash = '${nazwa}')`);
  await az(b, `!document.getElementById('${nazwa}').hidden`);
};
const caly = `document.body.innerText`;

for (const [nazwa, program] of Object.entries(PROGRAMY)) {
  if (chce.length > 0 && !chce.includes(nazwa)) continue;
  if (!existsSync(program)) {
    pisz(`${nazwa}: not on this computer, NOT TESTED`);
    continue;
  }
  const b = await (nazwa === 'firefox' ? firefox : chromium)(program);
  pisz(`${nazwa} ${b.wersja}`);
  try {
    for (const [skad, url] of [
      ['http', HTTP],
      ['disk', pathToFileURL(sam).href],
    ]) {
      pisz(` from ${skad}`);
      await b.ekran(1440, 900);
      await b.otworz(url);
      await az(b, `document.readyState === 'complete' && document.fonts.status === 'loaded'`);
      await czekaj(600);
      if (skad === 'http') {
        const jost = await b.js(`document.fonts.check('20px Jost', 'ąa')`);
        sprawdz('the typeface of the site is there before the first file is picked', jost);
        if (nazwa !== 'firefox') await b.bezSieci();
        else await new Promise((r) => serwer.close(r) ?? serwer.closeAllConnections() ?? r());
      }
      const poZaladowaniu = b.zadania.length;

      const h1 = await schemat(b, projekt);
      const tekst = await b.js(caly);
      sprawdz('finds the fields', h1.startsWith('Na dane osobowe wygląda 6 pól'), h1);
      sprawdz(
        'counts what nobody could judge in the headline',
        /nierozpoznane: [1-9]/.test(h1),
        h1,
      );
      sprawdz(
        'asks about free text apart from what was found',
        /Do sprawdzenia przez człowieka: [1-9]/.test(tekst) && tekst.includes('ludzie mogą tu wpisać dane osobowe'),
      );
      sprawdz('says that the result is not complete', tekst.includes('Wynik jest niepełny'));
      sprawdz('names the unread file in Polish', tekst.includes('tabela nie ma końca'));
      sprawdz('says what it did not open and why', /mogą zawierać hasła lub klucze/.test(tekst));
      sprawdz('no content of a closed file on the page', !/prawdziwe-haslo|TAJNE/.test(tekst));
      if (b.folderem)
        sprawdz('compares with the saved map', tekst.includes('Zmiany od zapisanej mapy'));
      if (skad === 'http') {
        await b.zdjecie(`${nazwa}-schemat-1440`);
        await b.ekran(390, 844);
        await b.zdjecie(`${nazwa}-schemat-390`);
        await b.ekran(1440, 900);
      }
      if (b.pobrane) {
        await b.js(
          `[...document.querySelectorAll('#s-wynik button')].filter((x) => x.textContent.startsWith('Zapisz')).forEach((x) => x.click()) ?? 1`,
        );
        await czekaj(1500);
        const pliki = readdirSync(b.pobrane);
        sprawdz('gives two files to pass on', pliki.length >= 2, pliki.join(', '));
        const wynik = pliki.find((f) => f.endsWith('.html'));
        if (wynik && skad === 'http') cpSync(join(b.pobrane, wynik), join(zrzuty, 'wynik.html'));
      }
      const h2 = await schemat(b, puste);
      sprawdz('no table: no result', h2.startsWith('Nie ma wyniku: w tych plikach nie ma'), h2);
      if (skad === 'http') await b.zdjecie(`${nazwa}-puste-1440`);
      const h3 = await schemat(b, bezDanych);
      sprawdz(
        'nothing found: says so and what was not checked',
        h3.startsWith('Żadna nazwa') && (await b.js(caly)).includes('Czego nie sprawdzono'),
        h3,
      );
      const h5 = await schemat(b, zProgramu);
      const t5 = await b.js(caly);
      sprawdz(
        'a migration of Laravel beside SQL: the result names the file as one for the program',
        h5.includes('nieodczytane miejsca: 1') &&
          t5.includes('Są tu schematy, których ta strona nie czyta: 1.') &&
          t5.includes(
            'create_klienci_table.php: tego pliku ta strona nie czyta, czyta go program: stonekeep scan',
          ),
        h5,
      );
      if (skad === 'http') await b.zdjecie(`${nazwa}-z-programu-1440`);
      const h6 = await schemat(b, samProgram);
      sprawdz(
        'a schema of Drizzle alone: not "no table"',
        h6 === 'Nie ma wyniku: tych plików ta strona nie czyta' &&
          (await b.js(caly)).includes('src/db/schema.ts: tego pliku ta strona nie czyta'),
        h6,
      );
      if (skad === 'http') await b.zdjecie(`${nazwa}-sam-program-1440`);
      await schemat(b, atak);
      sprawdz(
        'names of tables stay text',
        (await b.js(caly)).includes('<img src=x') &&
          !(await b.js(
            `Boolean(window.ZLAMANE || document.querySelector('main :is(img,iframe,svg,script),script[src]'))`,
          )),
      );
      if (skad === 'http') {
        const t = Date.now();
        const h4 = await schemat(b, wolny);
        sprawdz(
          'a task without end is stopped',
          h4 === 'Nie ma wyniku' && (await b.js(caly)).includes('ponad 20 sekund'),
          `${Math.round((Date.now() - t) / 1000)} s`,
        );
        sprawdz(
          'and the page works after it',
          (await schemat(b, projekt)).startsWith('Na dane osobowe'),
        );
      }

      await droga(b, 'raport');
      const r1 = await otworzRaport(b, PRZYKLAD);
      sprawdz('opens the example report', r1 === 'Pliki raportu pasują do siebie', r1);
      const rt = await b.js(caly);
      sprawdz(
        'decision and next step first',
        rt.includes(`Do zrobienia: ${JSON.parse(readFileSync(join(PRZYKLAD, 'raport-dla-klienta.json'), 'utf8')).openCount}.`) && /Najbliższy termin/.test(rt),
      );
      if (skad === 'http') {
        await b.zdjecie(`${nazwa}-raport-1440`);
        await b.ekran(390, 844);
        await b.zdjecie(`${nazwa}-raport-390`);
        await b.ekran(1440, 900);
      }
      const rz = await otworzRaport(b, zmiana);
      const tz = await b.js(caly);
      sprawdz(
        'opens the report of a change',
        rz === 'Pliki raportu pasują do siebie' &&
          tz.includes('Do decyzji: 2. Nierozpoznane pola: 1') &&
          tz.includes('klienci.uwagi') &&
          tz.includes('klienci.pesel'),
        rz,
      );
      sprawdz(
        'shows who answers and why',
        tz.includes('Odpowiada: rejestracja') && tz.includes('Wiek pacjenta'),
      );
      sprawdz(
        'without a case it speaks of none',
        !/Sprawa|wnios|zamknięt/.test(tz.slice(tz.indexOf('Do decyzji'))),
      );
      sprawdz(
        'its names stay text',
        tz.includes('<img src=x') &&
          !(await b.js(
            `Boolean(window.ZLAMANE || document.querySelector('main img, main script'))`,
          )),
      );
      if (skad === 'http') {
        await b.zdjecie(`${nazwa}-zmiana-1440`);
        await b.ekran(390, 844);
        await b.zdjecie(`${nazwa}-zmiana-390`);
        await b.ekran(1440, 900);
        cpSync(join(zmiana, 'raport-zmiany.html'), join(zrzuty, 'raport-zmiany.html'));
      }
      const r2 = await otworzRaport(b, zmieniony);
      const zt = await b.js(caly);
      sprawdz(
        'recognises an altered report and hides its text',
        r2 === 'Ten raport zmieniono po przygotowaniu' &&
          !zt.includes('Sklep Odra') &&
          zt.includes('raport-dla-klienta.json'),
        r2,
      );
      if (skad === 'http') await b.zdjecie(`${nazwa}-zmieniony-1440`);
      const r3 = await otworzRaport(b, wersja);
      sprawdz(
        'refuses an unknown version',
        r3 === 'Tego raportu nie można pokazać' &&
          (await b.js(caly)).includes('wersję, której ta strona nie zna'),
        r3,
      );
      const r4 = await otworzRaport(b, uzbrojony);
      await czekaj(400);
      sprawdz(
        'nothing active from a report',
        r4 === 'Pliki raportu pasują do siebie' &&
          !(await b.js(
            `Boolean(window.ZLAMANE || document.querySelector('main img, main svg, main iframe, main [href^=javascript], main [href^=data]'))`,
          )),
        r4,
      );
      sprawdz(
        'says that its page differs from its data',
        (await b.js(caly)).includes('nie odpowiada danym raportu'),
      );

      // Firefox draws the triangle of <details> with a font from its own style sheet, a data: address
      // that never leaves the program. The page has no such address, so it can only be that one.
      const wlasny = /data:[a-z]+\//.test(readFileSync(join(site, 'podglad.html'), 'utf8'));
      const pozniej = b.zadania.slice(poZaladowaniu).filter(
        (u) =>
          !u.startsWith('blob:') &&
          // alone on a disk the page looks for its icon and typeface beside it, never on the network
          !(skad === 'disk' && u.startsWith('file:')) &&
          (wlasny || !u.startsWith('data:font/')),
      );
      sprawdz('no request after loading', pozniej.length === 0, pozniej.join(' '));
      if (skad === 'http') {
        const proba = await b.js(`fetch('${HTTP}').then(() => 'answered', (e) => e.name)`);
        sprawdz('a request of the page itself is refused', proba === 'TypeError', proba);
      }
      const csp = b.konsola.filter(
        (x) =>
          !/connect-src|Refused to connect|Fetch API|ERR_|downloadable font|localhost|127\.0\.0\.1/.test(
            x,
          ),
      );
      sprawdz('no error in the console', csp.length === 0, csp.slice(0, 3).join(' | '));
      pisz(
        `       requests: ${[...new Set(b.zadania)].map((u) => u.replace(/^.*\/(?=[^/]*$)/, '')).join(', ')}`,
      );
      b.zadania.length = 0;
      b.konsola.length = 0;

      // narrow and enlarged
      for (const [w, h, opis] of [
        [320, 640, '320 px'],
        [720, 450, '200 % of 1440'],
      ]) {
        await b.ekran(w, h);
        for (const d of ['raport', 'schemat']) {
          await droga(b, d);
          await czekaj(120);
          const r = await b.js(
            `({ szer: document.documentElement.scrollWidth, okno: innerWidth, poza: [...document.querySelectorAll('main *')].filter((e) => e.getClientRects().length && !e.closest('.sr') && e.getBoundingClientRect().right > innerWidth + 1).map((e) => e.tagName + '.' + e.className).slice(0, 3) })`,
          );
          sprawdz(
            `${opis}, ${d}: nothing is cut off`,
            r.szer <= r.okno && r.poza.length === 0,
            `${r.szer}/${r.okno} ${r.poza.join(' ')}`,
          );
        }
        if (skad === 'http') await b.zdjecie(`${nazwa}-${w}`);
      }
    }

    if (b.klawisz) {
      pisz(' keyboard and names');
      await b.ekran(1440, 900);
      await b.otworz(pathToFileURL(join(site, 'podglad.html')).href);
      await az(b, `document.readyState === 'complete'`);
      const kolejnosc = [];
      // the menu of the home page stands open in the bar: nine links before the page itself
      for (let i = 0; i < 16; i++) {
        await b.klawisz('Tab', 'Tab', 9);
        kolejnosc.push(
          await b.js(
            `(document.activeElement.getAttribute('aria-label') ?? document.activeElement.textContent).trim().slice(0, 34)`,
          ),
        );
      }
      pisz(`       Tab: ${kolejnosc.join(' > ')}`);
      sprawdz(
        'both file buttons are reached with Tab',
        ['Wskaż folder ze schematem', 'Wskaż pliki schematu'].every((x) => kolejnosc.includes(x)),
      );
      const obwodka = await b.js(
        `(document.getElementById('s-folder').focus(), getComputedStyle(document.getElementById('s-folder').parentElement).outlineWidth)`,
      );
      sprawdz('the focus of a file button is visible', parseFloat(obwodka) >= 2, obwodka);
      await b.js(`document.querySelector('[data-droga=raport]').focus() ?? 1`);
      await b.klawisz('Enter', 'Enter', 13);
      await az(b, `!document.getElementById('raport').hidden`);
      sprawdz(
        'Enter changes the way and moves the focus to its heading',
        (await b.js(`document.activeElement.id`)) === 'raport-h',
      );
      await droga(b, 'schemat');
      await wskaz(b, 's', projekt);
      await az(b, `(${naglowek('s-wynik')}) !== ''`);
      sprawdz(
        'the focus goes to the heading of a new state',
        (await b.js(`document.activeElement.textContent`)).startsWith('Przeczytam'),
      );
      await b.js(`document.querySelector('#s-wynik .rzad button').focus() ?? 1`);
      await b.klawisz('Enter', 'Enter', 13);
      await az(b, `(${naglowek('s-wynik')}).startsWith('Na dane')`);
      sprawdz(
        'the state is announced',
        (await b.js(`document.getElementById('status').textContent`)).startsWith('Na dane osobowe'),
      );
      const bezNazwy = (await b.nazwy()).filter(
        (n) =>
          ['button', 'link', 'textbox', 'DisclosureTriangle'].includes(n.rola) &&
          n.nazwa.trim() === '',
      );
      sprawdz(
        'every control has a name for a screen reader',
        bezNazwy.length === 0,
        JSON.stringify(bezNazwy),
      );
      const poziomy = await b.js(
        `[...document.querySelectorAll('h1,h2,h3')].filter((h) => h.getClientRects().length).map((h) => +h.tagName[1])`,
      );
      sprawdz(
        'headings skip no level',
        poziomy.every((p, i) => i === 0 || p <= poziomy[i - 1] + 1),
        poziomy.join(''),
      );
      const kontrast = await b.js(`(() => {
        const lum = (c) => { const [r, g, bl] = c.match(/[\\d.]+/g).map(Number).map((v) => ((v /= 255) <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)); return 0.2126 * r + 0.7152 * g + 0.0722 * bl; };
        const tlo = (e) => { for (; e; e = e.parentElement) { for (const c of [getComputedStyle(e).backgroundColor]) if (c && !/, 0\\)$|transparent/.test(c)) return c; } return 'rgb(255,255,255)'; };
        const zle = [];
        let drogi = 0;
        for (const e of document.querySelectorAll('main *, footer *')) {
          if (!e.getClientRects().length || ![...e.childNodes].some((n) => n.nodeType === 3 && n.data.trim())) continue;
          const [a, z] = [lum(getComputedStyle(e).color), lum(tlo(e))]; const k = (Math.max(a, z) + 0.05) / (Math.min(a, z) + 0.05);
          if (k < 4.5) zle.push(e.tagName + ' ' + e.textContent.trim().slice(0, 24) + ' ' + k.toFixed(1));
          if (e.matches('.wybory a')) drogi += 1;
        }
        return { zle: [...new Set(zle)], drogi };
      })()`);
      // the two ways must be among the measured texts, or the search measured nothing
      sprawdz(
        'contrast of text at least 4.5',
        kontrast.zle.length === 0 && kontrast.drogi === 2,
        `${kontrast.zle.join(', ')} (ways measured: ${kontrast.drogi})`,
      );
    }
  } catch (e) {
    sprawdz(`the run of ${nazwa}`, false, e.stack);
  } finally {
    await b.koniec();
  }
  if (nazwa === 'firefox') break; // it stopped the server to be offline, so it comes last
}
serwer.close();
serwer.closeAllConnections();
rmSync(temp, { recursive: true, force: true });
pisz(bledy === 0 ? 'ALL OK' : `${bledy} WRONG`);
process.exitCode = bledy === 0 ? 0 : 1;

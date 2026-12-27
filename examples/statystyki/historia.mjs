/**
 * Pół roku pracy dwóch zmyślonych sklepów jako prawdziwe repozytoria git: każdy krok to zmiana w schemacie,
 * w kodzie albo w zasadach, zapisana jako commit z własną datą. Wyników nikt tu nie wpisuje: ocenia je
 * `stonekeep statystyki`, kiedy czyta tę historię.
 *
 *   node examples/statystyki/historia.mjs --out <nowy folder>   składa repozytoria
 *   node examples/statystyki/historia.mjs strona                odświeża examples/statystyki/statystyki.html
 *
 * Niczego nie wysyła. Wszystkie dane są zmyślone.
 */
import { spawnSync } from 'node:child_process';
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

const HERE = dirname(fileURLToPath(import.meta.url));
const CLI = join(HERE, '..', '..', 'packages', 'cli', 'bin', 'stonekeep.js');
const WISLA = join(HERE, '..', 'sklep-wisla');
const RUMIANEK = join(HERE, '..', 'sklep-rumianek');
const MARKER = '.przyklad-stonekeep';
/** Dzień, w którym „dziś” jest dla strony przykładu: taka sama każdego dnia i na każdym komputerze. */
export const TODAY = '2026-12-30';
/**
 * Pliki, które zostawił prawdziwy przebieg `examples/sklep-wisla/przebieg.mjs`: raporty trzech przebiegów
 * usuwania jednego wniosku, plik sprawy, rejestr czynności i ankieta. Nikt ich nie pisał ręcznie; przebieg
 * używa zegara komputera, więc leżą tu jako pliki, a nie powstają przy każdym teście.
 */
const Z_PRZEBIEGU = join(HERE, 'z-przebiegu');
const epoch = (day) => String(Date.parse(`${day}T11:00:00Z`) / 1000);

function run(command, args, cwd, env = {}) {
  const r = spawnSync(command, args, {
    cwd,
    encoding: 'utf8',
    env: { ...process.env, ...env },
    maxBuffer: 64 * 1024 * 1024,
  });
  if (r.error) throw r.error;
  return { code: r.status, out: r.stdout, err: r.stderr };
}

/** Narzędzia jednego repozytorium: pliki, commit z datą, prawdziwe polecenie stonekeep. */
function repository(project) {
  mkdirSync(project, { recursive: true });
  const git = (args, day) => {
    const date = `${day ?? '2026-06-01'}T12:00:00+02:00`;
    const r = run(
      'git',
      [
        '-c',
        'user.name=Sklep',
        '-c',
        'user.email=sklep@example.test',
        '-c',
        'commit.gpgsign=false',
        '-c',
        'core.autocrlf=false',
        ...args,
      ],
      project,
      { GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date },
    );
    if (r.code !== 0) throw new Error(`git ${args[0]}: ${r.err}`);
  };
  const stonekeep = (args, day) => {
    const r = run(process.execPath, [CLI, ...args], project, { SOURCE_DATE_EPOCH: epoch(day) });
    if (r.code !== 0) throw new Error(`stonekeep ${args.join(' ')} (${r.code}): ${r.err}${r.out}`);
  };
  const path = (file) => join(project, ...file.split('/'));
  const write = (file, text) => {
    mkdirSync(dirname(path(file)), { recursive: true });
    writeFileSync(path(file), text);
  };
  const read = (file) => readFileSync(path(file), 'utf8');
  const edit = (file, from, to) => {
    const text = read(file);
    if (!text.includes(from)) throw new Error(`${file}: nie ma w nim „${from}”`);
    write(file, text.replace(from, to));
  };
  const append = (file, text) => write(file, read(file) + text);
  /** Commit; `scan: false` to programista, który zapomniał odświeżyć mapę. */
  const commit = (day, message, { scan = true, tag } = {}) => {
    if (scan) stonekeep(['scan'], day);
    git(['add', '-A'], day);
    git(['commit', '-q', '-m', message], day);
    if (tag) git(['tag', tag], day);
  };
  git(['init', '-q', '-b', 'main']);
  git(['config', 'core.autocrlf', 'false']);
  return { git, write, read, edit, append, commit };
}

/** Sklep Wisła: dwadzieścia zmian od czerwca do grudnia 2026. */
function wisla(project) {
  const r = repository(project);
  const { write, edit, append, commit } = r;
  cpSync(join(WISLA, 'projekt', 'migracje'), join(project, 'migracje'), { recursive: true });
  cpSync(
    join(WISLA, 'projekt', 'retencja', 'reguly.yaml'),
    join(project, 'retencja', 'reguly.yaml'),
  );
  cpSync(join(WISLA, 'wydania', 'a'), project, { recursive: true });
  // terminy przeglądu decyzji: jeden mija w listopadzie, jeden w styczniu
  edit(
    'stonekeep.policy.yaml',
    '    purpose: wysyłka newslettera\n    owner: zespół marketingu\n',
    '    purpose: wysyłka newslettera\n    owner: zespół marketingu\n    reviewBy: 2026-11-30\n',
  );
  edit(
    'stonekeep.policy.yaml',
    '    purpose: umowa sprzedaży\n    owner: zespół sklepu\n',
    '    purpose: umowa sprzedaży\n    owner: zespół sklepu\n    reviewBy: 2027-01-15\n',
  );
  edit('stonekeep.change-policy.yaml', 'revision: 2026-12-01', 'revision: 2026-06-01');
  // nazwa projektu i wszystkie adresy usług są w ustawieniach od początku
  edit('stonekeep.config.json', '{\n', '{\n  "project": "Sklep Wisła",\n');
  edit(
    'stonekeep.config.json',
    '"ASYSTENT_URL": { "name": "Asystent Fala", "kind": "external_service" }',
    '"ASYSTENT_URL": { "name": "Asystent Fala", "kind": "external_service" },\n        "STATYSTYKI_URL": { "name": "Statystyki Sowa", "kind": "external_service" },\n        "RATY_URL": { "name": "Raty Odra", "kind": "external_service" }',
  );
  append(
    'src/adresy.ts',
    "export const STATYSTYKI_URL = process.env.STATYSTYKI_URL ?? '';\nexport const RATY_URL = process.env.RATY_URL ?? '';\n",
  );
  // o nowych odbiorcach klient nic nie postanowił: działa zasada programu
  edit('stonekeep.change-policy.yaml', '  new-recipient: wymagaj przeglądu\n', '');
  commit('2026-06-08', 'start sklepu', { tag: 'v1.0' });

  // 1. nic o ludziach: katalog produktów
  write(
    'migracje/002_produkty.sql',
    'CREATE TABLE produkty (\n  id integer PRIMARY KEY,\n  nazwa text NOT NULL,\n  cena_grosze integer NOT NULL\n);\n',
  );
  commit('2026-06-15', 'katalog produktów');

  // 2. nowe pole o człowieku, bez odpowiedzi
  write('migracje/003_urodziny.sql', 'ALTER TABLE users ADD COLUMN data_urodzenia date;\n');
  edit('src/modele.ts', '  telefon: string;\n', '  telefon: string;\n  data_urodzenia?: string;\n');
  commit('2026-06-24', 'rabat urodzinowy: data urodzenia klienta');

  // 3. odpowiedź osoby odpowiedzialnej
  edit(
    'stonekeep.policy.yaml',
    'exceptions: []',
    '  users.data_urodzenia:\n    purpose: rabat urodzinowy, za zgodą klienta\n    owner: zespół marketingu\n    retention: do wycofania zgody\nexceptions: []',
  );
  commit('2026-07-02', 'decyzja o dacie urodzenia');

  // 4. kod bez danych osób
  write(
    'src/cennik.ts',
    'export function brutto(nettoGrosze: number, stawka = 0.23): number {\n  return Math.round(nettoGrosze * (1 + stawka));\n}\n',
  );
  commit('2026-07-13', 'cennik: kwota brutto');

  // 5. telefon klienta do asystenta AI: sklep tego zakazał
  write(
    'src/pomoc.ts',
    "import axios from 'axios';\nimport { ASYSTENT_URL } from './adresy';\nimport type { Klient, Zamowienie } from './modele';\n\nexport async function zapytajAsystenta(klient: Klient, zamowienie: Zamowienie, pytanie: string): Promise<void> {\n  await axios.post(ASYSTENT_URL, { pytanie, status: zamowienie.status, telefon: klient.telefon });\n}\n",
  );
  commit('2026-07-22', 'asystent odpowiada na pytania o zamówienie');

  // 6. poprawka: asystent dostaje tylko status
  write(
    'src/pomoc.ts',
    "import axios from 'axios';\nimport { ASYSTENT_URL } from './adresy';\nimport type { Zamowienie } from './modele';\n\nexport async function zapytajAsystenta(zamowienie: Zamowienie, pytanie: string): Promise<void> {\n  await axios.post(ASYSTENT_URL, { pytanie, status: zamowienie.status });\n}\n",
  );
  commit('2026-07-24', 'asystent bez telefonu klienta', { tag: 'v1.1' });

  // 7. nowy odbiorca: narzędzie do statystyk dostaje e-mail
  write(
    'src/statystyki.ts',
    "import axios from 'axios';\nimport { STATYSTYKI_URL } from './adresy';\nimport type { Klient } from './modele';\n\nexport async function zapiszWizyte(klient: Klient, strona: string): Promise<void> {\n  await axios.post(STATYSTYKI_URL, { strona, email: klient.email });\n}\n",
  );
  commit('2026-08-05', 'statystyki odwiedzin');

  // 8. e-mail znika ze statystyk
  write(
    'src/statystyki.ts',
    "import axios from 'axios';\nimport { STATYSTYKI_URL } from './adresy';\n\nexport async function zapiszWizyte(strona: string): Promise<void> {\n  await axios.post(STATYSTYKI_URL, { strona });\n}\n",
  );
  commit('2026-08-12', 'statystyki bez adresu e-mail');

  // 9. dwa pola przy zamówieniu, mapa nieodświeżona
  write(
    'migracje/004_odbior.sql',
    'ALTER TABLE orders ADD COLUMN telefon_odbiorcy varchar(32);\nALTER TABLE orders ADD COLUMN uwagi text;\n',
  );
  edit(
    'src/modele.ts',
    '  adres_dostawy: string;\n',
    '  adres_dostawy: string;\n  telefon_odbiorcy?: string;\n',
  );
  commit('2026-08-26', 'telefon osoby odbierającej paczkę', { scan: false });

  // 10. mapa i odpowiedź
  edit(
    'stonekeep.policy.yaml',
    'exceptions: []',
    '  orders.telefon_odbiorcy:\n    purpose: kurier dzwoni do osoby, która odbiera paczkę\n    owner: zespół zamówień\n    recipients: [Kurier Bałtyk]\n    retention: rok od dostawy\nexceptions: []',
  );
  commit('2026-09-03', 'mapa danych i decyzja o telefonie odbiorcy');

  // 11. PESEL do bramki płatności: dane tej wagi nie idą do nowego odbiorcy bez decyzji
  write('migracje/005_pesel.sql', 'ALTER TABLE users ADD COLUMN pesel varchar(11);\n');
  edit('src/modele.ts', '  telefon: string;\n', '  telefon: string;\n  pesel?: string;\n');
  write(
    'src/raty.ts',
    "import axios from 'axios';\nimport { RATY_URL } from './adresy';\nimport type { Klient } from './modele';\n\nexport async function wniosekORaty(klient: Klient, kwota: number): Promise<void> {\n  await axios.post(RATY_URL, { kwota, pesel: klient.pesel });\n}\n",
  );
  commit('2026-09-16', 'zakupy na raty');

  // 12. pisemna decyzja: wyjątek dla jednego pola i jednego odbiorcy
  edit(
    'stonekeep.policy.yaml',
    'exceptions: []',
    '  users.pesel:\n    purpose: wniosek o raty, wymagany przez bank\n    owner: właścicielka sklepu\n    recipients: [Raty Odra]\n    retention: do rozpatrzenia wniosku\n    reviewBy: 2027-03-31\nexceptions: []',
  );
  edit('stonekeep.change-policy.yaml', 'revision: 2026-06-01', 'revision: 2026-09-18');
  edit(
    'stonekeep.change-policy.yaml',
    'exceptions: []',
    'exceptions:\n  - rule: new-recipient\n    field: users.pesel\n    recipient: Raty Odra\n    owner: właścicielka sklepu\n    reason: umowa z bankiem o sprzedaży ratalnej\n    expiresOn: 2027-03-31\n',
  );
  commit('2026-09-18', 'decyzja o numerze PESEL we wniosku o raty', { tag: 'v1.2' });

  // 13. klient dopisuje zakaz: dane kontaktowe nie trafiają do dziennika
  edit('stonekeep.change-policy.yaml', 'revision: 2026-09-18', 'revision: 2026-10-01');
  edit(
    'stonekeep.change-policy.yaml',
    '    reason: Sklep nie zgodził się na wysyłanie danych klientów do usług AI.\n',
    '    reason: Sklep nie zgodził się na wysyłanie danych klientów do usług AI.\n  - id: kontakt-nie-do-dziennika\n    categories: [contact]\n    sinks: [log]\n    reason: Dziennik czyta firma hostingowa.\n',
  );
  commit('2026-10-01', 'zasady: dane kontaktowe nie trafiają do dziennika');

  // 14. kolumna bez danych osób
  write('migracje/006_magazyn.sql', 'ALTER TABLE produkty ADD COLUMN stan_magazynu integer;\n');
  commit('2026-10-07', 'stan magazynu');

  // 15. e-mail w dzienniku
  write(
    'src/logowanie.ts',
    "import { dziennik } from './dziennik';\nimport type { Klient } from './modele';\n\nexport function zapiszLogowanie(klient: Klient): void {\n  dziennik.info({ zdarzenie: 'logowanie', email: klient.email });\n}\n",
  );
  commit('2026-10-20', 'dziennik logowań');

  // 16. w dzienniku zostaje numer klienta
  write(
    'src/logowanie.ts',
    "import { dziennik } from './dziennik';\nimport type { Klient } from './modele';\n\nexport function zapiszLogowanie(klient: Klient): void {\n  dziennik.info({ zdarzenie: 'logowanie', klient: klient.id });\n}\n",
  );
  commit('2026-10-22', 'dziennik logowań bez adresu e-mail');

  // 17. dane o zdrowiu, nikt nie odpowiedział
  write('migracje/007_alergie.sql', 'ALTER TABLE orders ADD COLUMN alergie_klienta text;\n');
  commit('2026-11-09', 'alergie przy zamówieniu kosmetyków');

  // 18. krótszy okres przechowywania
  edit('retencja/reguly.yaml', '      years: 3\n', '      years: 2\n');
  commit('2026-11-25', 'krótszy okres dla zamówień', { tag: 'v1.3' });

  // 19. adres dostawy do asystenta AI: zmiana weszła mimo zakazu i nadal jest w kodzie
  write(
    'src/podpowiedz.ts',
    "import axios from 'axios';\nimport { ASYSTENT_URL } from './adresy';\nimport type { Klient, Zamowienie } from './modele';\n\nexport async function podpowiedzTermin(klient: Klient, zamowienie: Zamowienie): Promise<void> {\n  await axios.post(ASYSTENT_URL, { adres: zamowienie.adres_dostawy, telefon: klient.telefon });\n}\n",
  );
  commit('2026-12-09', 'asystent podpowiada termin dostawy');

  // 20. sam tekst
  write('README.md', '# Sklep Wisła\n\nSklep zmyślony na potrzeby przykładu.\n');
  commit('2026-12-16', 'opis projektu');

  // 21. raporty wniosku osoby, rejestr czynności i ankieta: pliki z prawdziwego przebiegu sklepu
  cpSync(join(Z_PRZEBIEGU, 'wniosek'), join(project, 'stonekeep-wnioski'), { recursive: true });
  for (const file of ['stonekeep.ropa.yaml', 'stonekeep.ankieta.json'])
    cpSync(join(Z_PRZEBIEGU, file), join(project, file));
  commit('2026-12-28', 'raporty wniosku, rejestr czynności i ankieta', { scan: false });
}

/** Sklep Rumianek: krótka historia, za to z danymi o zdrowiu i z oceną skutków. */
function rumianek(project) {
  const { commit } = repository(project);
  cpSync(join(RUMIANEK, 'projekt'), project, {
    recursive: true,
    filter: (file) => !/\.(?:html|md)$/.test(file),
  });
  writeFileSync(
    join(project, 'stonekeep.config.json'),
    '{\n  "project": "Sklep Rumianek",\n  "datamap": "stonekeep-datamap.json"\n}\n',
  );
  commit('2026-10-12', 'start sklepu', { scan: false });
  cpSync(
    join(RUMIANEK, 'zmiana', '002_orzeczenie.sql'),
    join(project, 'migracje', '002_orzeczenie.sql'),
  );
  commit('2026-12-03', 'stopień niepełnosprawności i rachunek do zwrotu');
}

/** Składa oba repozytoria w folderze `out`, który musi być nowy albo pusty. */
export function build(out) {
  if (!existsSync(CLI.replace(/bin.stonekeep\.js$/, 'dist/index.js')))
    throw new Error('najpierw zbuduj projekt: pnpm install, potem pnpm build');
  wisla(join(out, 'sklep-wisla'));
  rumianek(join(out, 'sklep-rumianek'));
  return [join(out, 'sklep-wisla'), join(out, 'sklep-rumianek')];
}

/** Strona i liczby z prawdziwego polecenia na tych repozytoriach. */
export function page(out) {
  const projects = build(join(out, 'projekty'));
  const html = join(out, 'statystyki.html');
  const json = join(out, 'statystyki.json');
  const r = run(
    process.execPath,
    [
      CLI,
      'statystyki',
      ...projects,
      '-o',
      html,
      '--zapisz',
      `json=${json}`,
      '--limit-czasu',
      '900',
    ],
    out,
    { SOURCE_DATE_EPOCH: epoch(TODAY) },
  );
  if (r.code !== 0) throw new Error(`stonekeep statystyki (${r.code}): ${r.err}${r.out}`);
  return { html: readFileSync(html, 'utf8'), json: readFileSync(json, 'utf8'), log: r.err };
}

function newFolder(out) {
  if (existsSync(out) && readdirSync(out).length > 0) {
    if (!existsSync(join(out, MARKER)))
      throw new Error(`folder nie jest pusty: ${out}. Podaj inny: --out <folder>`);
    rmSync(out, { recursive: true, force: true, maxRetries: 5 });
  }
  mkdirSync(out, { recursive: true });
  writeFileSync(join(out, MARKER), 'Folder przykładu. Skrypt może go utworzyć od nowa.\n');
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  try {
    const { values, positionals } = parseArgs({
      allowPositionals: true,
      options: { out: { type: 'string' } },
    });
    if (positionals[0] === 'strona') {
      const work = mkdtempSync(join(tmpdir(), 'stonekeep-statystyki-'));
      try {
        const made = page(work);
        writeFileSync(join(HERE, 'statystyki.html'), made.html);
        writeFileSync(join(HERE, 'statystyki.json'), made.json);
        process.stdout.write('Odświeżono examples/statystyki/statystyki.html i statystyki.json.\n');
      } finally {
        rmSync(work, { recursive: true, force: true, maxRetries: 5 });
      }
    } else {
      const out = resolve(values.out ?? 'wynik-statystyki');
      newFolder(out);
      for (const p of build(out)) process.stdout.write(`${p}\n`);
    }
  } catch (error) {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 1;
  }
}

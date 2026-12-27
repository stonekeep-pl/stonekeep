/**
 * `stonekeep panel polacz|wyslij|stan|odpowiedzi --pobierz|automat|rozlacz`: the direct connection to the
 * agency panel. A person connects a project once and decides each time when something leaves the computer;
 * `--pokaz` prints exactly what would go. The network itself is in `panel-lacze.ts` and nowhere else; this
 * file loads it only inside the commands that talk to the panel.
 */
import { createHash, generateKeyPairSync } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { hostname, userInfo } from 'node:os';
import { dirname, join, relative, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import {
  CONFIG_FILENAME,
  StonekeepError,
  VERSION,
  errorMessage,
  loadConfig,
  printable,
} from '@stonekeep/core';
import { CI_PACKAGE_NAME, SETUP_NODE } from './ci.js';
import { Interrupted, interrupted, typed, unexpected } from './hint.js';
import type { Io } from './index.js';
import { withNewNames } from './option-names.js';
import { runPanelCommand } from './panel-command.js';
import {
  CI_VARIABLE,
  ciSecret,
  forget,
  keep,
  profileFolder,
  protectionPl,
  readCiSecret,
  readKept,
  repositoryProblem,
  type Connection,
  type Kept,
} from './panel-profil.js';
import { STATISTICS_DEFAULTS, statisticsJson } from './statystyki-command.js';
import { parseProblemPl, polishOnlyProblem } from './usage-pl.js';

export const CONNECTION_COMMANDS = ['polacz', 'wyslij', 'stan', 'automat', 'rozlacz'] as const;
export type ConnectionCommand = (typeof CONNECTION_COMMANDS)[number] | 'odpowiedzi';

export const CONNECTION_HELP = `stonekeep panel: bezpośrednie połączenie z panelem agencji

Bez połączenia i bez Twojego polecenia program niczego do panelu nie wysyła. Połączenie zakładasz raz,
kodem z panelu. Potem każde wysłanie to osobne polecenie: Twoje albo Twojego CI. Panel nigdy nie łączy się
z Twoim komputerem i nie każe programowi niczego uruchamiać. Pliki nadal można przenosić ręcznie.

  stonekeep panel polacz                 Połącz ten projekt z panelem. Program poprosi o wklejenie jednego
                                         wiersza, który agencja kopiuje ze strony „Połączenie” w panelu (adres
                                         i kod; działa raz, przez 24 godziny). Pokaże agencję i klienta, zapyta,
                                         czy to oni, i od razu zaproponuje pierwsze wysłanie
  stonekeep panel wyslij                 Policz statystyki (tak jak stonekeep statystyki --json), pokaż, co
                                         wyjdzie, i zapytaj „Wysłać? [t/N]”
  stonekeep panel wyslij <plik ...>      To samo dla plików z polecenia stonekeep panel plik
  stonekeep panel stan                   Czy jest połączenie, z kim, co panel już ma i co czeka
  stonekeep panel odpowiedzi --pobierz   Pobierz odpowiedzi klienta z panelu i sprawdź je jak plik przeniesiony ręcznie
  stonekeep panel automat --github       Zapisz gotowe zadanie CI: raz w tygodniu i na żądanie
  stonekeep panel rozlacz                Zakończ połączenie w panelu i usuń klucz z tego komputera

Opcje:
  --pokaz              wyslij: wypisz dokładnie te bajty, które by wyszły, i niczego nie wysyłaj
  --tak                wyslij: nie pytaj (dla CI). Bez terminala i bez --tak polecenie niczego nie wysyła
  --dla-ci             polacz: niczego nie zachowuj, tylko wypisz jeden raz sekret dla CI
                       (zmienna ${CI_VARIABLE}: adres panelu, numer połączenia i klucz)
  --etykieta <tekst>   polacz: krótka nazwa połączenia, którą zobaczy agencja. Program sam nie wysyła nazwy
                       komputera, użytkownika ani folderu
  --json               stan: wynik jako JSON
  --sha256 <suma>      odpowiedzi --pobierz: suma, którą pokazuje strona odpowiedzi w panelu
  --technical <folder> odpowiedzi --pobierz: szczegóły z polecenia stonekeep wydanie; --project, --apply,
                       --policy i --person działają jak w stonekeep panel odpowiedzi <plik>
  -o, --out <plik>     odpowiedzi --pobierz: gdzie zapisać pobrany plik
  --github, --gitlab   automat: zapisz plik zadania. Zmienionego pliku program nie nadpisuje
  --cron, --windows    automat: tylko wypisz wiersz dla crona albo Harmonogramu zadań; niczego nie instaluje
  --lokalnie           rozlacz: usuń tylko klucz z tego komputera, bez pytania panelu
  --miesiace, --zmiany, --limit-czasu, --przeglady, --wnioski   wyslij: jak w stonekeep statystyki

Gdzie jest klucz: w Twoim profilu, poza repozytorium. Adres panelu program bierze tylko stamtąd (albo
z sekretu CI), nigdy z pliku w repozytorium. Klucz połączenia mówi panelowi, kto przysłał plik. Nie jest
kluczem podpisu projektu: sprawę nadal zamyka tylko plik podpisany kluczem, którego odcisk zapisano w panelu.

Sieć firmowa: własny urząd certyfikacji podaje się w NODE_EXTRA_CA_CERTS. Sprawdzania certyfikatów nie da
się wyłączyć. O serwerze proxy i reszcie: packages/docs/panel-polaczenie.md

Kody wyjścia:
  0  zrobione
  1  panel przeczytał plik i go nie przyjął; odpowiedzi czegoś nie dopuszczają
  2  polecenia nie dało się wykonać, także z powodu sieci. Błąd sieci nigdy nie wygląda jak sukces
`;

const text = { type: 'string' } as const;
const flag = { type: 'boolean' } as const;
const OPTIONS = {
  tak: flag,
  pokaz: flag,
  'dla-ci': flag,
  etykieta: text,
  json: flag,
  pobierz: flag,
  github: flag,
  gitlab: flag,
  cron: flag,
  windows: flag,
  lokalnie: flag,
  out: { type: 'string', short: 'o' },
  miesiace: text,
  zmiany: text,
  'limit-czasu': text,
  przeglady: text,
  wnioski: text,
  project: text,
  sha256: text,
  technical: text,
  policy: text,
  person: text,
  apply: flag,
  lang: text,
  help: { type: 'boolean', short: 'h' },
} as const;
type Name = keyof typeof OPTIONS;
const parse = (args: readonly string[]) =>
  parseArgs({
    args: withNewNames('panel', args),
    strict: true,
    allowPositionals: true,
    options: OPTIONS,
  });
type Flags = ReturnType<typeof parse>['values'];

const STATISTICS = ['miesiace', 'zmiany', 'limit-czasu', 'przeglady', 'wnioski'] as const;
/** The options each command knows; any other is a mistake and is said, not ignored. */
const ALLOWED: Readonly<Record<ConnectionCommand, readonly Name[]>> = {
  polacz: ['dla-ci', 'etykieta'],
  wyslij: ['tak', 'pokaz', ...STATISTICS],
  stan: ['json'],
  odpowiedzi: ['pobierz', 'out', 'project', 'sha256', 'technical', 'policy', 'person', 'apply'],
  automat: ['github', 'gitlab', 'cron', 'windows'],
  rozlacz: ['lokalnie'],
};

const sha256 = (data: Uint8Array): string => createHash('sha256').update(data).digest('hex');
const config = (message: string): StonekeepError => new StonekeepError('CONFIG', message);
const q = (name: string): string => `„${printable(name)}”`;
const yes = (answer: string): boolean => /^(?:t|tak|y|yes)$/i.test(answer.trim());
const bytesPl = (n: number): string =>
  `${String(n).replace(/\B(?=(\d{3})+$)/g, ' ')} ${n === 1 ? 'bajt' : 'bajtów'}`;

/** The network module, loaded only where a command is about to use it. */
const lacze = () => import('./panel-lacze.js');
type Lacze = Awaited<ReturnType<typeof lacze>>;

interface Project {
  root: string;
  name: string;
}

/** The project of this folder. Only a name that somebody wrote into the settings is ever sent. */
function projectHere(io: Io): Project {
  const found = loadConfig(io.cwd);
  if (found.project === undefined)
    throw config(
      'W stonekeep.config.json nie ma nazwy projektu. Dopisz tam "project": "<nazwa>", bo tę nazwę zobaczy agencja w panelu, i uruchom polecenie jeszcze raz. Program nie wysyła nazwy folderu ani nazwy z package.json.',
    );
  return { root: found.root, name: found.project };
}

/** The connection this command uses: the secret of a CI when the variable is set, else the profile. */
function connectionHere(io: Io, net: Lacze, project: Project): Connection | undefined {
  const found = readCiSecret(io, net.keyFromSeed) ?? readKept(io, project.root);
  if (found === undefined) return undefined;
  if (found.project !== project.name)
    throw new StonekeepError(
      'SAFETY',
      `Połączenie założono dla projektu ${q(found.project)}, a stonekeep.config.json mówi teraz ${q(project.name)}. Niczego nie wysłano. Jeśli nazwę zmieniono celowo, zakończ połączenie (stonekeep panel rozlacz) i połącz projekt jeszcze raz.`,
    );
  // the address is checked again each time: it decides where the bytes go
  return { ...found, panel: net.panelAddress(found.panel) };
}

const NOT_CONNECTED =
  'Ten projekt nie jest połączony z panelem. Połącz go raz: stonekeep panel polacz. Program poprosi o wiersz z panelu, który daje agencja (strona „Połączenie” projektu).';

const target = (c: Connection) => ({ panel: c.panel, connection: c.connection, key: c.key });

// ---------------------------------------------------------------------------
// polacz

const CODE_LETTERS = /^[0-9A-HJKMNP-TV-Z]{20}$/;

/**
 * The code as the panel made it: any case, with or without the hyphens or spaces of its groups, and the
 * letters people mistake put right. A message about it never repeats it.
 */
function codeFrom(typedCode: string): string {
  const code = typedCode
    .replace(/[\s-]/g, '')
    .toUpperCase()
    .replace(/O/g, '0')
    .replace(/[IL]/g, '1');
  if (!CODE_LETTERS.test(code))
    throw config(
      'Kod z panelu ma 20 znaków: cyfry i litery w czterech grupach po 5. Ten ma inną długość albo znak, którego kod nie zawiera. Przepisz go jeszcze raz albo zrób nowy na stronie projektu w panelu. Niczego nie wysłano.',
    );
  return code;
}

/** A label that a person typed. The names of this computer and of its user are not let through by mistake. */
function labelFrom(typedLabel: string, fallback: string): string {
  const label = typedLabel.trim() === '' ? fallback : typedLabel.trim().replace(/\s+/g, ' ');
  if (Array.from(label).length > 60 || printable(label) !== label)
    throw config('Nazwa połączenia może mieć od 1 do 60 zwykłych znaków. Niczego nie wysłano.');
  const own: string[] = [];
  try {
    own.push(hostname(), userInfo().username);
  } catch {
    // a system that does not say who is logged in
  }
  const words = label.toLowerCase().split(/[^\p{L}\p{N}_-]+/u);
  if (own.some((name) => name.length >= 3 && words.includes(name.toLowerCase())))
    throw config(
      'W nazwie połączenia jest nazwa tego komputera albo Twojego konta. Agencja zobaczy tę nazwę w panelu, więc wybierz inną, np. „laptop programisty” albo „CI”. Niczego nie wysłano.',
    );
  return label;
}

/** `<address> <code>`, the one line the panel shows to copy. Both come in one paste. */
const LINE = /^(\S+)\s+(\S.*)$/;

/**
 * The address and the code. The code is asked for and never taken from the command: a command stays in the
 * history of the terminal and stands in the list of processes for everybody on this computer.
 */
async function pasted(
  address: string | undefined,
  net: Lacze,
  ask: NonNullable<Io['ask']>,
): Promise<{ panel: string; code: string }> {
  if (address === undefined) {
    const line = LINE.exec((await ask('Wklej wiersz z panelu (adres i kod): ')).trim());
    if (line?.[1] === undefined || line[2] === undefined)
      throw config(
        'To nie jest wiersz z panelu. Ma adres i kod, oddzielone spacją. Skopiuj go ze strony „Połączenie” projektu w panelu albo z wiadomości od agencji i uruchom polecenie jeszcze raz. Niczego nie wysłano.',
      );
    return { panel: net.panelAddress(line[1]), code: codeFrom(line[2]) };
  }
  const panel = net.panelAddress(address);
  const typedCode = (await ask('Wklej kod z panelu (20 znaków): ')).trim();
  // the whole line pasted here is fine too, when it is the line of the same panel
  const line = typedCode.includes('://') ? LINE.exec(typedCode) : null;
  if (line?.[1] === undefined || line[2] === undefined) return { panel, code: codeFrom(typedCode) };
  if (net.panelAddress(line[1]) !== panel)
    throw config(
      `Wklejony wiersz prowadzi do innego panelu (${net.panelAddress(line[1])}) niż adres w poleceniu (${panel}). Sprawdź u agencji, który jest właściwy. Niczego nie wysłano.`,
    );
  return { panel, code: codeFrom(line[2]) };
}

/** The name the agency sees, typed by a person when the settings have none. By the rule of the settings. */
async function askName(ask: NonNullable<Io['ask']>): Promise<string> {
  const name = (
    await ask('Nazwa projektu, którą zobaczy agencja (najlepiej taka, jak podała w wiadomości): ')
  ).trim();
  if (name === '' || name.length > 120 || name.includes('@') || printable(name) !== name)
    throw config(
      'Projekt potrzebuje nazwy: od 1 do 120 zwykłych znaków, bez @. Możesz ją też wpisać w stonekeep.config.json jako "project": "<nazwa>". Program nie wysyła nazwy folderu ani nazwy z package.json. Niczego nie wysłano, więc kod nadal działa.',
    );
  return name;
}

/** Write the name into the settings, where every later command reads it. The rest of the file stays. */
function saveName(root: string, name: string): void {
  const file = join(root, CONFIG_FILENAME);
  const now: unknown = existsSync(file)
    ? JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, ''))
    : {};
  writeFileSync(file, `${JSON.stringify({ project: name, ...(now as Json) }, null, 2)}\n`);
}

async function polacz(positionals: string[], flags: Flags, io: Io): Promise<number> {
  const [address, inCommand] = positionals;
  if (inCommand !== undefined)
    throw config(
      'Kodu nie podaje się w poleceniu: zostałby w historii terminala i na liście procesów. Uruchom samo stonekeep panel polacz i wklej wiersz z panelu, gdy program o niego zapyta. Niczego nie wysłano, więc kod nadal działa. Jeśli ktoś mógł go zobaczyć, cofnij go w panelu i zrób nowy.',
    );
  const net = await lacze();
  if (address !== undefined) net.panelAddress(address);
  const { root, project: written } = loadConfig(io.cwd);
  const forCi = flags['dla-ci'] === true;
  const present = forCi ? undefined : readKept(io, root);
  if (present !== undefined)
    throw config(
      `Ten projekt jest już połączony z panelem ${present.panel} (agencja ${q(present.agency)}, klient ${q(present.client)}). Stan: stonekeep panel stan. Żeby połączyć inaczej, najpierw: stonekeep panel rozlacz`,
    );
  // before the code is asked for: it works once and must not be spent on a connection that cannot be kept
  const inGit = forCi ? undefined : repositoryProblem(io);
  if (inGit !== undefined)
    throw config(`${inGit} i uruchom polecenie jeszcze raz. Niczego nie wysłano.`);
  const { ask } = io;
  if (ask === undefined)
    throw config(
      'To polecenie zadaje pytania, więc potrzebuje terminala: pokazuje agencję i klienta i pyta, czy to oni. Uruchom je w terminalu. Dla CI: stonekeep panel polacz --dla-ci, też w terminalu. Niczego nie wysłano.',
    );
  const today = new Date().toISOString().slice(0, 10);
  const label = labelFrom(flags.etykieta ?? '', forCi ? `CI, ${today}` : `połączenie z ${today}`);
  const { panel, code } = await pasted(address, net, ask);
  const project: Project = { root, name: written ?? (await askName(ask)) };

  const { privateKey: key } = generateKeyPairSync('ed25519');
  const got = await net.connect(panel, key, {
    code,
    project: project.name,
    label,
    use: forCi ? 'ci' : 'osoba',
  });
  const made = { panel, connection: got.connection, key };
  /** The connection exists at the panel from here on: whatever stops the command has to end it there. */
  const undo = async (why: string, code = 2): Promise<number> => {
    try {
      await net.disconnect(made);
      io.stderr(`error: ${why} Połączenie zakończono w panelu i niczego nie zachowano.\n`);
    } catch {
      io.stderr(
        `error: ${why} Niczego nie zachowano, ale panel nie potwierdził zakończenia połączenia. Odwołaj je na stronie projektu w panelu: połączenie ${q(label)}, znak kontrolny ${got.check}.\n`,
      );
    }
    return code;
  };
  if (got.check !== net.fingerprintOf(key).slice(0, 8))
    return undo('Panel zapisał inny klucz niż ten, który program wysłał.');

  io.stdout(
    `Panel:    ${panel}\n` +
      `Agencja:  ${q(net.shown(got.agency))}\n` +
      `Klient:   ${q(net.shown(got.client))} (adres projektu w panelu: ${net.shown(got.slug)})\n` +
      `Projekt na tym komputerze: ${q(project.name)}\n` +
      `Znak kontrolny klucza: ${got.check} (ten sam pokazuje strona projektu w panelu)\n`,
  );
  let agreed: boolean;
  try {
    agreed = yes(await ask('Czy to właściwa agencja i właściwy klient? [t/N] '));
  } catch (error) {
    if (!(error instanceof Interrupted)) throw error;
    return undo('Przerwano.', 5);
  }
  if (!agreed) return undo('Nie potwierdzono agencji i klienta.');

  if (written === undefined) {
    try {
      saveName(root, project.name);
    } catch {
      return undo(`Nie udało się zapisać nazwy projektu w ${CONFIG_FILENAME}.`);
    }
    io.stdout(
      `Nazwę projektu zapisano w ${CONFIG_FILENAME}. Dodaj tę zmianę do repozytorium${forCi ? ': CI bierze nazwę stamtąd' : ''}.\n`,
    );
  }
  const kept: Kept = {
    panel,
    connection: got.connection,
    project: project.name,
    agency: got.agency,
    client: got.client,
    slug: got.slug,
    label,
    check: got.check,
    accepts: got.accepts,
    connectedAt: net.wireTime(new Date()),
  };
  const waits =
    got.state === 'czeka-na-nazwe'
      ? 'Panel zna ten projekt pod inną nazwą i czeka, aż uprawniona osoba w agencji potwierdzi nową na stronie „Połączenie”. Do tego czasu nie przyjmie plików.\n'
      : '';
  if (forCi) {
    io.stdout(
      '\nPołączenie dla CI jest gotowe. Program niczego nie zachował. Sekret poniżej widzisz jeden raz:\n' +
        `wklej go do sekretów CI pod nazwą ${CI_VARIABLE}.\n\n` +
        `${ciSecret(kept, net.seedOf(key))}\n\n` +
        'Kto ma ten sekret, może dodawać pliki do tego projektu w panelu i czytać jego odpowiedzi. Niczego więcej.\n' +
        'Gdy wycieknie, odwołaj połączenie na stronie projektu w panelu.\n' +
        `Podaj agencji znak kontrolny ${got.check}: bez jego potwierdzenia na stronie „Połączenie” panel nie wyda przez to połączenie odpowiedzi klienta.\n` +
        waits +
        'Następny krok: stonekeep panel automat --github (albo --gitlab)\n',
    );
    return 0;
  }
  let keyFile: string;
  try {
    keyFile = keep(io, root, kept, key);
  } catch (error) {
    return undo(errorMessage(error));
  }
  io.stdout(
    `\nPołączono. Klucz jest w Twoim profilu, poza repozytorium: ${keyFile}\n` +
      `${protectionPl(io, keyFile)}\n` +
      `Podaj agencji znak kontrolny ${got.check}. Dopóki ktoś w agencji nie porówna go na stronie „Połączenie” i nie potwierdzi, wysyłać pliki możesz, ale odpowiedzi klienta nie pobierzesz.\n` +
      'Do tej pory wysłano tylko kod, nazwę projektu, nazwę połączenia, wersję programu i klucz publiczny. Nic więcej nie wyjdzie bez Twojego „t”.\n',
  );
  if (waits !== '' || !got.accepts.includes('statystyki')) {
    io.stdout(
      `${waits}Następny krok${waits === '' ? '' : ', gdy agencja potwierdzi nazwę'}: stonekeep panel wyslij\n`,
    );
    return 0;
  }
  io.stdout('\nMożesz od razu wysłać pierwsze statystyki. Program właśnie je liczy.\n');
  return firstSending(net, project, { ...kept, key, from: 'profil' }, io);
}

/** The offer that ends `polacz`. Whatever happens here, the project is connected, and that is said. */
async function firstSending(
  net: Lacze,
  project: Project,
  connection: Connection,
  io: Io,
): Promise<number> {
  const later = 'Projekt jest połączony. Statystyki wyślesz poleceniem: stonekeep panel wyslij';
  try {
    const code = await deliver([], {}, io, net, project, connection);
    if (code === 'no') {
      io.stdout(`${later}\n`);
      return 0;
    }
    if (code !== 0) io.stderr(`${typed(later, io.env)}\n`);
    return code;
  } catch (error) {
    if (error instanceof Interrupted) return interrupted(io, `Niczego nie wysłano. ${later}`);
    if (!(error instanceof StonekeepError)) throw error;
    io.stderr(`error: ${typed(`${error.message}\n${later}`, io.env)}\n`);
    return 2;
  }
}

// ---------------------------------------------------------------------------
// wyslij

type Json = Record<string, unknown>;
const isObject = (v: unknown): v is Json =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

interface Parcel {
  /** What the person called it: a file name, or the statistics made now. */
  from: string;
  kind: Lacze['KINDS'][number];
  /** The one buffer: the preview prints it and the request sends it. */
  bytes: Buffer;
  lines: string[];
}

const some = (names: Iterable<string>, most = 8): string => {
  const all = [...new Set(names)].sort((a, b) => a.localeCompare(b, 'pl'));
  const head = all.slice(0, most).map((n) => printable(n).slice(0, 60));
  return all.length === 0
    ? 'brak'
    : `${head.join(', ')}${all.length > most ? ` i ${all.length - most} innych` : ''} (${all.length})`;
};

/** What a statistics file holds, counted from the very bytes that go. */
function statisticsLines(value: Json): string[] {
  let numbers = 0;
  const by = new Map<string, Set<string>>();
  const walk = (v: unknown, key: string): void => {
    if (typeof v === 'number') numbers += 1;
    else if (typeof v === 'string') {
      let set = by.get(key);
      if (set === undefined) by.set(key, (set = new Set()));
      set.add(v);
    } else if (Array.isArray(v)) v.forEach((x) => walk(x, key));
    else if (isObject(v)) for (const [k, x] of Object.entries(v)) walk(x, k);
  };
  walk(value, '');
  const projects = Array.isArray(value['projects']) ? value['projects'].filter(isObject) : [];
  const recipients = new Set(by.get('recipient'));
  for (const p of projects)
    if (Array.isArray(p['recipients']))
      for (const r of p['recipients'])
        if (isObject(r) && typeof r['name'] === 'string') recipients.add(r['name']);
  const fields = by.get('fieldId') ?? new Set<string>();
  const tables = [...fields].map((f) => f.split('.').slice(0, -1).join('.')).filter(Boolean);
  const days = [...(by.get('date') ?? [])].sort();
  const count = (key: string): number => by.get(key)?.size ?? 0;
  const noMap = projects.some((p) => isObject(p['today']) && p['today']['missing'] === true);
  return [
    `projekt:   ${some(projects.map((p) => String(p['name'])))}`,
    `okres:     ${String(value['windowMonths'])} mies. do dnia ${printable(String(value['asOf']))}` +
      (days.length > 0
        ? `; dni ze zmianami: ${days.length}, od ${days[0] ?? ''} do ${days.at(-1) ?? ''}`
        : ''),
    `liczby:    ${numbers}`,
    `tabele:    ${some(tables)}`,
    `pola:      ${some(fields)}`,
    `odbiorcy:  ${some(recipients)}`,
    `także:     skróty wersji z git (${count('commit')}), nazwy znaczników (${count('tags')}), role osób odpowiedzialnych (${count('owner')}), zdania programu o tym, co czeka`,
    'nie ma tu: kodu, wierszy z bazy, danych osób, treści commitów ani nazw plików z kodem',
    ...(noMap
      ? [
          'uwaga:     projekt nie ma jeszcze mapy danych, więc agencja nie zobaczy pól ani tabel. Najpierw: stonekeep scan',
        ]
      : []),
  ];
}

function bridgeLines(value: Json): string[] {
  const files = Array.isArray(value['files']) ? value['files'].filter(isObject) : [];
  const paths = files.map((f) => String(f['path']));
  return [
    `projekt:   ${q(String(value['project']))} (adres projektu w panelu, z pliku)`,
    `rodzaj:    ${printable(String(value['type']))}, plik z ${printable(String(value['createdAt'])).slice(0, 30)}`,
    `zawiera:   ${some(paths, 12)}`,
    `podpis:    ${paths.some((p) => p.startsWith('podpis-')) ? 'jest' : 'nie ma; panel pokaże plik, ale sprawy nim nie zamknie'}`,
  ];
}

/** The kind of a file, from what it says itself. */
function parcelOf(from: string, bytes: Buffer, net: Lacze): Parcel {
  const unknown = (): never => {
    throw config(
      `${from}: to nie jest plik, który przyjmuje panel. Wysłać można plik z polecenia stonekeep panel plik albo liczby z stonekeep statystyki --json. Niczego nie wysłano.`,
    );
  };
  if (bytes.length > net.FILE_LIMIT)
    throw config(`${from}: plik ma ponad 2 MB, panel go nie przyjmie. Niczego nie wysłano.`);
  let value: unknown;
  try {
    value = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
  } catch {
    return unknown();
  }
  if (!isObject(value)) return unknown();
  if (value['kind'] === 'stonekeep-statistics' && value['version'] === 1)
    return { from, kind: 'statystyki', bytes, lines: statisticsLines(value) };
  if (value['kind'] !== 'stonekeep-most' || value['version'] !== 1) return unknown();
  if (value['direction'] === 'z-panelu')
    throw config(
      `${from}: to są odpowiedzi z panelu, a nie plik do panelu. Sprawdza je: stonekeep panel odpowiedzi <plik>. Niczego nie wysłano.`,
    );
  const type = value['type'];
  const kind = net.KINDS.find((k) => k !== 'statystyki' && k === type);
  if (value['direction'] !== 'do-panelu' || kind === undefined) return unknown();
  return { from, kind, bytes, lines: bridgeLines(value) };
}

const BY_HAND: Readonly<Record<string, string>> = {
  sprawa:
    'pliku sprawy nie wysyła się przez połączenie: panel potrzebuje wniosku, którego plik dotyczy, i identyfikatora osoby, który wpisuje człowiek. Dodaj go ręcznie w panelu, na stronie tego wniosku.',
};

async function wyslij(files: string[], flags: Flags, io: Io): Promise<number> {
  const net = await lacze();
  const project = projectHere(io);
  const connection = connectionHere(io, net, project);
  if (connection === undefined) throw config(NOT_CONNECTED);
  if (flags.pokaz && flags.tak)
    throw config('--pokaz niczego nie wysyła, więc nie łączy się z --tak.');
  if (flags.pokaz && files.length > 1)
    throw config(
      '--pokaz wypisuje bajty jednego pliku. Podaj jeden plik albo żadnego (statystyki).',
    );
  if (files.length > 0 && STATISTICS.some((name) => flags[name] !== undefined))
    throw config('Opcje statystyk działają tylko wtedy, gdy nie podano pliku.');
  const { ask } = io;
  if (!flags.pokaz && !flags.tak && ask === undefined) {
    io.stderr(
      'error: Niczego nie wysłano. Polecenie pyta „Wysłać? [t/N]”, a tu nie ma terminala. W CI dodaj --tak; żeby tylko zobaczyć, co by wyszło: --pokaz\n',
    );
    return 2;
  }
  const code = await deliver(files, flags, io, net, project, connection);
  return code === 'no' ? 2 : code;
}

/** Make the parcels, say what goes and where, ask, send. 'no': the person did not agree and nothing went. */
async function deliver(
  files: readonly string[],
  flags: Flags,
  io: Io,
  net: Lacze,
  project: Project,
  connection: Connection,
): Promise<number | 'no'> {
  const { ask } = io;
  const parcels: Parcel[] = [];
  if (files.length === 0) {
    const { json } = await statisticsJson(
      [project.root],
      {
        ...STATISTICS_DEFAULTS,
        ...(flags.miesiace !== undefined && { miesiace: flags.miesiace }),
        ...(flags.zmiany !== undefined && { zmiany: flags.zmiany }),
        ...(flags['limit-czasu'] !== undefined && { 'limit-czasu': flags['limit-czasu'] }),
        ...(flags.przeglady !== undefined && { przeglady: flags.przeglady }),
        ...(flags.wnioski !== undefined && { wnioski: flags.wnioski }),
      },
      io,
    );
    parcels.push(parcelOf('statystyki policzone teraz', Buffer.from(json, 'utf8'), net));
  } else
    for (const file of files) {
      const path = resolve(io.cwd, file);
      const found = statSync(path, { throwIfNoEntry: false });
      if (!found?.isFile()) throw config(`Nie ma pliku: ${printable(file)}. Niczego nie wysłano.`);
      if (found.size > net.FILE_LIMIT)
        throw config(
          `${printable(file)}: plik ma ponad 2 MB, panel go nie przyjmie. Niczego nie wysłano.`,
        );
      parcels.push(parcelOf(printable(file), readFileSync(path), net));
    }
  // decided before anything goes, so that a refusal is never half a delivery
  for (const parcel of parcels) {
    const byHand = BY_HAND[parcel.kind];
    if (byHand !== undefined || !connection.accepts.includes(parcel.kind))
      throw config(
        `${parcel.from}: ${byHand ?? `ten panel nie przyjmuje przez połączenie plików rodzaju „${parcel.kind}”. Dodaj plik ręcznie na stronie projektu w panelu.`} Niczego nie wysłano.`,
      );
  }

  const to =
    connection.from === 'ci'
      ? `${connection.panel} (połączenie ${q(connection.label)} ze zmiennej ${CI_VARIABLE})`
      : `${connection.panel} (agencja ${q(net.shown(connection.agency))}, klient ${q(net.shown(connection.client))}, połączenie ${q(connection.label)})`;
  const summary = parcels
    .map(
      (p) =>
        `Do wysłania: ${p.from} (${p.kind})\n` +
        p.lines.map((l) => `  ${l}\n`).join('') +
        `  rozmiar:   ${bytesPl(p.bytes.length)}, SHA-256 ${sha256(p.bytes)}\n`,
    )
    .join('');
  if (flags.pokaz) {
    const [only] = parcels;
    // the summary goes beside it, so that stdout is the bytes and nothing else
    io.stderr(`${summary}Dokąd by to poszło: ${to}\nNiczego nie wysłano: to tylko podgląd.\n`);
    if (only !== undefined) io.stdout(only.bytes.toString('utf8'));
    return 0;
  }
  io.stdout(
    `${summary}Dokąd: ${to}\nDokładna treść, bajt w bajt: stonekeep panel wyslij${files.map((f) => ` ${printable(f)}`).join('')} --pokaz\n`,
  );
  if (!flags.tak) {
    let answer = '';
    do {
      answer = (await ask?.('Wysłać? [t/N], p pokaże całą treść: ')) ?? '';
      if (/^p$/i.test(answer.trim()))
        for (const p of parcels) io.stdout(`\n${p.bytes.toString('utf8').trimEnd()}\n\n`);
    } while (/^p$/i.test(answer.trim()));
    if (!yes(answer)) {
      io.stdout('Niczego nie wysłano.\n');
      return 'no';
    }
  }

  let sent = 0;
  try {
    for (const parcel of parcels) {
      const got = await net.sendFile(target(connection), parcel.kind, parcel.bytes);
      sent += 1;
      io.stdout(
        `${got.result === 'przyjete' ? 'Panel przyjął' : 'Panel ma już ten sam plik, niczego nie dodał'}: ${parcel.from}, SHA-256 ${got.sha256}\n` +
          (got.page === undefined ? '' : `  w panelu: ${got.page}\n`),
      );
    }
  } catch (error) {
    if (!(error instanceof net.PanelProblem)) throw error;
    io.stderr(
      `error: ${typed(error.message, io.env)}\n` +
        (error.trouble === 'network'
          ? 'Nie wiadomo, czy panel zdążył przyjąć plik. Sprawdź: stonekeep panel stan. To samo wysłanie można bezpiecznie powtórzyć: panel rozpoznaje ten sam plik po sumie.\n'
          : '') +
        (parcels.length > 1
          ? `Przyjęte pliki: ${sent}, niewysłane: ${parcels.length - sent}.\n`
          : ''),
    );
    return error.trouble === 'content' ? 1 : 2;
  }
  return 0;
}

// ---------------------------------------------------------------------------
// stan

const dayOf = (moment: string): string => moment.slice(0, 10);
function daysAgo(day: string, now: Date): string {
  const days = Math.floor((now.getTime() - Date.parse(`${day}T00:00:00Z`)) / 86_400_000);
  return days <= 0 ? 'dzisiaj' : days === 1 ? 'wczoraj' : `${days} dni temu`;
}

async function stan(flags: Flags, io: Io): Promise<number> {
  const net = await lacze();
  const project = projectHere(io);
  const connection = connectionHere(io, net, project);
  if (connection === undefined) {
    io.stdout(
      flags.json
        ? `${JSON.stringify({ connected: false, project: project.name }, null, 2)}\n`
        : `Projekt ${q(project.name)} nie jest połączony z żadnym panelem. Program niczego nie wysyła.\n` +
            'Następny krok, jeśli agencja prowadzi panel: stonekeep panel polacz\n',
    );
    return 0;
  }
  const local = {
    connected: true,
    project: project.name,
    panel: connection.panel,
    ...(connection.from === 'ci' ? {} : { agency: connection.agency, client: connection.client }),
    slug: connection.slug,
    label: connection.label,
    check: connection.check,
    from: connection.from,
  };
  if (!flags.json)
    io.stdout(
      `Projekt ${q(project.name)} jest połączony z panelem ${connection.panel}\n` +
        (connection.from === 'ci'
          ? `  połączenie ${q(connection.label)} ze zmiennej ${CI_VARIABLE}, znak kontrolny ${connection.check}\n`
          : `  agencja ${q(net.shown(connection.agency))}, klient ${q(net.shown(connection.client))}\n` +
            `  połączenie ${q(connection.label)} z ${dayOf(connection.connectedAt)}, znak kontrolny ${connection.check}\n` +
            `  klucz: ${profileFolder(io)}\n`),
    );
  const inGit = connection.from === 'ci' ? undefined : repositoryProblem(io);
  if (inGit !== undefined)
    io.stderr(`uwaga: ${inGit}, połącz projekt od nowa i usuń stary klucz.\n`);
  const at = await net.panelState(target(connection));
  if (flags.json) {
    io.stdout(`${JSON.stringify({ ...local, atPanel: at }, null, 2)}\n`);
    return 0;
  }
  if (at.state === 'czeka-na-nazwe') {
    io.stdout(
      'Panel czeka na potwierdzenie nazwy projektu i do tego czasu niczego nie przyjmuje.\n' +
        'Następny krok: uprawniona osoba potwierdza nazwę na stronie projektu w panelu.\n',
    );
    return 0;
  }
  const now = new Date();
  const kinds = [
    ['wydanie', 'wydanie'],
    ['ankieta', 'ankieta'],
    ['sprawa', 'sprawa'],
  ] as const;
  const waiting = at.answers ?? 0;
  const next =
    waiting > 0
      ? 'stonekeep panel odpowiedzi --pobierz --technical <folder szczegółów z stonekeep wydanie>'
      : at.statistics === null || at.statistics === undefined
        ? 'stonekeep panel wyslij (panel nie ma jeszcze statystyk)'
        : Date.parse(`${at.statistics.day}T00:00:00Z`) < now.getTime() - 7 * 86_400_000
          ? 'stonekeep panel wyslij (statystyki w panelu mają ponad tydzień)'
          : undefined;
  io.stdout(
    'Co ma panel:\n' +
      `  statystyki:  ${at.statistics ? `z dnia ${at.statistics.day} (${daysAgo(at.statistics.day, now)})` : 'brak'}\n` +
      kinds
        .map(([kind, name]) => {
          const file = at.files?.[kind];
          return `  ${`${name}:`.padEnd(12)} ${file ? `ostatni plik z ${dayOf(file.addedAt)} (${daysAgo(dayOf(file.addedAt), now)}), SHA-256 ${file.sha256.slice(0, 12)}…` : 'brak'}\n`;
        })
        .join('') +
      `  klucz podpisu projektu: ${at.signingKey === true ? 'odcisk jest zapisany w panelu' : 'panel nie ma odcisku, więc sprawy nie zamknie żaden plik. Klucz: stonekeep report keygen; odcisk przekaż agencji innym kanałem'}\n` +
      `Co czeka: ${waiting === 0 ? 'nic' : `odpowiedzi klienta do pobrania: ${waiting}`}\n` +
      `Następny krok: ${next ?? 'nic nie trzeba robić'}\n`,
  );
  return 0;
}

// ---------------------------------------------------------------------------
// odpowiedzi --pobierz

async function pobierz(positionals: string[], flags: Flags, io: Io): Promise<number> {
  const [wanted, ...rest] = positionals;
  if (rest.length > 0)
    throw config(
      'Podaj najwyżej jeden numer odpowiedzi: stonekeep panel odpowiedzi --pobierz [numer]',
    );
  const net = await lacze();
  const project = projectHere(io);
  const connection = connectionHere(io, net, project);
  if (connection === undefined) throw config(NOT_CONNECTED);
  const list = await net.listAnswers(target(connection));
  const fresh = list.filter((a) => !a.fetched);
  const line = (a: (typeof list)[number]): string =>
    `  ${a.id}  z ${dayOf(a.decidedAt)}, ${bytesPl(a.bytes)}, SHA-256 ${a.sha256.slice(0, 12)}…${a.fetched ? ' (już pobrane)' : ''}\n`;
  let entry = wanted === undefined ? undefined : list.find((a) => a.id === wanted);
  if (wanted !== undefined && entry === undefined)
    throw config(
      `Panel nie ma odpowiedzi o numerze ${q(wanted)}. Lista: stonekeep panel odpowiedzi --pobierz`,
    );
  if (entry === undefined) {
    if (fresh.length === 0) {
      io.stdout(
        `Panel nie ma nowych odpowiedzi dla tego projektu.${list.length > 0 ? ` Pobrane wcześniej (${list.length}) można pobrać ponownie po numerze:\n${list.map(line).join('')}` : '\n'}`,
      );
      return 0;
    }
    if (fresh.length > 1) {
      io.stderr(
        `error: W panelu czeka kilka plików odpowiedzi. Wybierz jeden: stonekeep panel odpowiedzi --pobierz <numer>\n${fresh.map(line).join('')}`,
      );
      return 2;
    }
    [entry] = fresh;
  }
  if (entry === undefined) return 2;
  if (entry.bytes > net.FILE_LIMIT)
    throw config('Plik odpowiedzi w panelu ma ponad 2 MB. Program takiego nie pobiera.');
  const got = await net.fetchAnswers(target(connection), entry);

  // the name is made here, from the sum counted here: nothing the panel says becomes a path
  const name = flags.out ?? `stonekeep-odpowiedzi-${got.sha256.slice(0, 12)}.json`;
  const path = resolve(io.cwd, name);
  if (existsSync(path)) {
    if (!statSync(path).isFile() || sha256(readFileSync(path)) !== got.sha256)
      throw config(
        `${printable(name)} już istnieje i ma inną treść. Podaj inny plik: -o <plik.json>. Pobranego pliku nie zapisano.`,
      );
  } else writeFileSync(path, got.bytes, { flag: 'wx' });
  io.stdout(
    `Pobrano odpowiedzi ${entry.id} z ${dayOf(entry.decidedAt)}: ${printable(name)}\n` +
      `SHA-256 pobranego pliku: ${got.sha256}\n` +
      'Tę sumę policzył program. Panel podał taką samą, ale tą samą drogą co plik, więc ta zgodność nie wykrywa pliku podmienionego po drodze ani w panelu.\n' +
      'Dlatego jak przy pliku przenoszonym ręcznie: otwórz stronę odpowiedzi w panelu w przeglądarce i porównaj sumę, którą tam widzisz.\n',
  );
  const check = `stonekeep panel odpowiedzi ${printable(name)} --project ${printable(flags.project ?? connection.slug)} --technical ${printable(flags.technical ?? '<folder szczegółów>')} --sha256 <suma ze strony panelu>`;
  if (flags.technical === undefined) {
    io.stderr(
      `error: Odpowiedzi pobrano, ale ich nie sprawdzono: brakuje --technical, folderu szczegółów z polecenia stonekeep wydanie. Sprawdzenie:\n  ${typed(check, io.env)}\n`,
    );
    return 2;
  }
  const sum =
    flags.sha256 ??
    (await io.ask?.('Suma SHA-256 ze strony odpowiedzi w panelu (wpisz albo wklej): '));
  if (sum === undefined || sum.trim() === '') {
    io.stderr(
      `error: Odpowiedzi pobrano, ale ich nie sprawdzono: nikt nie podał sumy ze strony panelu. Sprawdzenie:\n  ${typed(check, io.env)}\n`,
    );
    return 2;
  }
  // from here on it is the check that a file carried by hand gets, unchanged
  return await runPanelCommand(
    [
      'odpowiedzi',
      name,
      ...['--project', flags.project ?? connection.slug],
      ...['--technical', flags.technical],
      ...['--sha256', sum.replace(/\s/g, '')],
      ...(flags.policy === undefined ? [] : ['--policy', flags.policy]),
      ...(flags.person === undefined ? [] : ['--person', flags.person]),
      ...(flags.apply === true ? ['--apply'] : []),
    ],
    io,
  );
}

// ---------------------------------------------------------------------------
// automat

/** The folder with `.git` at or above the project: a workflow of GitHub is read only from its top. */
function repositoryOf(root: string): string {
  for (let dir = root; ; dir = dirname(dir)) {
    if (existsSync(join(dir, '.git'))) return dir;
    if (dirname(dir) === dir) return root;
  }
}

/** Without the secret and without the install scripts of packages; the step that sends comes after it. */
const INSTALL = `npm install --global --ignore-scripts ${CI_PACKAGE_NAME}@${VERSION} typescript@5.9.3`;
const ABOUT = [
  'Stonekeep: raz w tygodniu i na żądanie wysyła statystyki projektu do panelu agencji.',
  'Zapisało to polecenie: stonekeep panel automat. Co dokładnie wychodzi, pokazuje: stonekeep panel wyslij --pokaz',
  `Wyłączenie: usuń ten plik albo sekret ${CI_VARIABLE}. Połączenie kończy się na stronie projektu w panelu.`,
  `Zadanie pobiera ${CI_PACKAGE_NAME}@${VERSION} z npm. Jeśli npm nie ma tej wersji, kończy się błędem pobierania, a nie wysyłką.`,
];
const UNSAFE_FOLDER =
  'Nazwa folderu projektu ma znak, którego nie da się bezpiecznie wpisać do pliku zadania. Niczego nie zapisano.';

/** v4.3.1. The next step holds the secret, so nobody but us may change what runs before it. */
const CHECKOUT = 'actions/checkout@34e114876b0b11c390a56381ad16ebd13914f8d5 # v4.3.1';

export function githubPanelWorkflow(folder: string): string {
  if (/[\r\n'"]|\$\{\{/.test(folder)) throw config(UNSAFE_FOLDER);
  return `${ABOUT.map((l) => `# ${l}\n`).join('')}name: Stonekeep panel
on:
  schedule:
    - cron: '23 5 * * 1' # poniedziałek, 5:23 UTC
  workflow_dispatch:
permissions:
  contents: read
concurrency: stonekeep-panel
jobs:
  wyslij:
    # Tylko harmonogram i uruchomienie ręczne. Zadanie nie ma zdarzenia pull_request, więc nie działa
    # dla zmian z forków, a ten warunek zostaje, gdyby ktoś je kiedyś dopisał.
    if: github.event_name == 'schedule' || github.event_name == 'workflow_dispatch'
    runs-on: ubuntu-latest
    timeout-minutes: 30
    steps:
      # Akcje przypięto do pełnego skrótu commitu: znacznik taki jak v4 właściciel akcji może przestawić na inny kod.
      - uses: ${CHECKOUT}
        with:
          persist-credentials: false # kolejne kroki nie potrzebują tokenu
          fetch-depth: 0 # statystyki liczą z całej historii
      - uses: ${SETUP_NODE}
        with:
          node-version: 22
      # Instalacja bez sekretu i bez skryptów instalacyjnych pakietów.
      - run: ${INSTALL}
      - name: Wyślij statystyki do panelu
        # Sekret widzi tylko ten jeden krok.
        env:
          ${CI_VARIABLE}: \${{ secrets.${CI_VARIABLE} }}
        run: stonekeep panel wyslij --tak
${folder === '' ? '' : `        working-directory: '${folder}'\n`}`;
}

export function gitlabPanelJob(folder: string): string {
  if (/[\r\n'"]/.test(folder)) throw config(UNSAFE_FOLDER);
  return `${ABOUT.map((l) => `# ${l}\n`).join('')}# GitLab daje zmienną całemu zadaniu, dlatego to zadanie robi tylko tę jedną rzecz. Ustaw ${CI_VARIABLE}
# jako zmienną chronioną i maskowaną (Settings > CI/CD > Variables): zadania z forków i z gałęzi
# niechronionych jej nie dostają. Harmonogram ustawia się w Build > Pipeline schedules.
stonekeep-panel:
  image: node:22
  rules:
    - if: $CI_PIPELINE_SOURCE == "schedule"
    - if: $CI_PIPELINE_SOURCE == "web"
  variables:
    GIT_DEPTH: 0 # statystyki liczą z całej historii
  script:
    - ${INSTALL}
${folder === '' ? '' : `    - cd '${folder}'\n`}    - stonekeep panel wyslij --tak
`;
}

function automat(flags: Flags, io: Io): number {
  const chosen = (['github', 'gitlab', 'cron', 'windows'] as const).filter(
    (name) => flags[name] === true,
  );
  const [what, more] = chosen;
  if (what === undefined || more !== undefined)
    throw config(
      'Wybierz jedno: --github albo --gitlab (zapisuje plik zadania), --cron albo --windows (tylko wypisuje wiersz).',
    );
  const { root } = projectHere(io);
  if (what === 'cron') {
    io.stdout(
      'Wiersz dla crona (crontab -e), poniedziałek 7:05. Program niczego nie zainstalował.\n' +
        'Cron używa połączenia z Twojego profilu, więc najpierw: stonekeep panel polacz\n\n' +
        `5 7 * * 1 cd '${root.replaceAll("'", "'\\''")}' && stonekeep panel wyslij --tak >> "$HOME/stonekeep-panel.log" 2>&1\n`,
    );
    return 0;
  }
  if (what === 'windows') {
    io.stdout(
      'Polecenie dla Harmonogramu zadań Windows, poniedziałek 7:05. Program niczego nie zainstalował: wklej je sam w wierszu polecenia.\n' +
        'Zadanie używa połączenia z Twojego profilu, więc najpierw: stonekeep panel polacz\n\n' +
        `schtasks /Create /SC WEEKLY /D MON /ST 07:05 /TN "Stonekeep panel" /TR "cmd /c cd /d \\"${root}\\" && stonekeep.cmd panel wyslij --tak"\n`,
    );
    return 0;
  }
  const top = repositoryOf(root);
  const folder = relative(top, root).split('\\').join('/');
  const [file, content] =
    what === 'github'
      ? [join(top, '.github', 'workflows', 'stonekeep-panel.yml'), githubPanelWorkflow(folder)]
      : [join(top, 'stonekeep-panel.gitlab-ci.yml'), gitlabPanelJob(folder)];
  const shownFile = printable(relative(io.cwd, file) || file);
  const after =
    what === 'github'
      ? `Teraz: 1) stonekeep panel polacz --dla-ci, 2) wklej sekret w GitHub: Settings > Secrets and variables > Actions, nazwa ${CI_VARIABLE}, 3) wyślij ten plik do repozytorium.\n`
      : `Teraz: 1) stonekeep panel polacz --dla-ci, 2) dodaj zmienną ${CI_VARIABLE} (chronioną i maskowaną), 3) dopisz w .gitlab-ci.yml:\n  include:\n    - local: stonekeep-panel.gitlab-ci.yml\n4) ustaw harmonogram w Build > Pipeline schedules.\n`;
  if (existsSync(file)) {
    if (readFileSync(file, 'utf8').replace(/\r\n/g, '\n') === content) {
      io.stdout(`${shownFile} już jest i ma tę samą treść. Niczego nie zmieniono.\n${after}`);
      return 0;
    }
    throw config(
      `${shownFile} już istnieje i ma inną treść: ktoś go zmienił albo zapisała go inna wersja. Program go nie nadpisuje. Usuń plik albo zmień mu nazwę i uruchom polecenie jeszcze raz.`,
    );
  }
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, content, { flag: 'wx' });
  io.stdout(`Zapisano ${shownFile}. Niczego nie wysłano i niczego nie uruchomiono.\n${after}`);
  return 0;
}

// ---------------------------------------------------------------------------
// rozlacz

async function rozlacz(flags: Flags, io: Io): Promise<number> {
  const { root } = loadConfig(io.cwd);
  if (flags.lokalnie === true) {
    io.stdout(
      forget(io, root)
        ? 'Usunięto klucz i zapis połączenia z tego komputera. Panelu nie pytano: jeśli połączenie jest tam nadal czynne, odwołaj je na stronie projektu w panelu.\n'
        : 'Na tym komputerze nie ma połączenia tego projektu. Niczego nie zmieniono.\n',
    );
    return 0;
  }
  const net = await lacze();
  let found: Connection | undefined;
  try {
    found = readCiSecret(io, net.keyFromSeed) ?? readKept(io, root);
  } catch (error) {
    throw config(
      `${errorMessage(error)} Bez czytelnego klucza program nie może zakończyć połączenia w panelu: odwołaj je tam ręcznie.`,
    );
  }
  if (found === undefined) {
    io.stdout('Ten projekt nie jest połączony z panelem. Niczego nie zmieniono.\n');
    return 0;
  }
  const connection = found;
  const where = `połączenie ${q(connection.label)}, znak kontrolny ${connection.check}`;
  const local = (): string =>
    connection.from === 'ci'
      ? `Usuń teraz sekret ${CI_VARIABLE} z ustawień CI: program nie ma do nich dostępu.`
      : forget(io, root)
        ? 'Klucz usunięto z tego komputera.'
        : 'Klucza nie było już na tym komputerze.';
  try {
    await net.disconnect({ ...target(connection), panel: net.panelAddress(connection.panel) });
  } catch (error) {
    if (!(error instanceof net.PanelProblem)) throw error;
    if (error.code === 'podpis') {
      io.stdout(
        `Panel ${connection.panel} nie zna już tego połączenia: było odwołane wcześniej. Sprawdź na stronie projektu w panelu, że nie stoi tam jako czynne; jeśli stoi, rozłącz je tam. ${local()}\n`,
      );
      return 0;
    }
    io.stderr(
      `error: ${typed(error.message, io.env)}\n` +
        `Połączenie NIE zostało zakończone w panelu, a klucz został na tym komputerze. Spróbuj jeszcze raz albo odwołaj je ręcznie: strona projektu w panelu ${connection.panel}, ${where}. ` +
        `Potem usuń klucz: ${typed('stonekeep panel rozlacz --lokalnie', io.env)}\n`,
    );
    return 2;
  }
  io.stdout(
    `Połączenie zakończono w panelu ${connection.panel} (${where}). ${local()}\n` +
      'Od teraz program niczego do panelu nie wyśle. Pliki, które panel już ma, zostają w panelu: o ich usunięcie poproś agencję.\n',
  );
  return 0;
}

// ---------------------------------------------------------------------------

export async function runConnectionCommand(
  what: ConnectionCommand,
  args: readonly string[],
  io: Io,
): Promise<number> {
  const fail = (message: string, code = 2): number => {
    io.stderr(`error: ${typed(message, io.env)}\n`);
    return code;
  };
  let parsed;
  try {
    parsed = parse(args);
  } catch (error) {
    return fail(parseProblemPl(error, Object.keys(OPTIONS)));
  }
  const { values, positionals } = parsed;
  if (values.help === true) {
    io.stdout(typed(CONNECTION_HELP, io.env));
    return 0;
  }
  const language = polishOnlyProblem('panel', values.lang);
  if (language !== undefined) return fail(language);
  const allowed: readonly string[] = [...ALLOWED[what], 'lang', 'help'];
  const foreign = (Object.keys(OPTIONS) as Name[]).find(
    (name) => !allowed.includes(name) && values[name] !== undefined,
  );
  if (foreign !== undefined)
    return fail(
      `Opcja --${foreign} nie należy do polecenia stonekeep panel ${what}. Zobacz: stonekeep panel ${what} --help`,
    );
  const rest = positionals.slice(1);
  try {
    if (what === 'polacz') return await polacz(rest, values, io);
    if (what === 'wyslij') return await wyslij(rest, values, io);
    if (what === 'odpowiedzi') return await pobierz(rest, values, io);
    if (rest.length > 0)
      return fail(
        `stonekeep panel ${what} nie przyjmuje nic poza opcjami. Zobacz: stonekeep panel ${what} --help`,
      );
    if (what === 'stan') return await stan(values, io);
    if (what === 'automat') return automat(values, io);
    return await rozlacz(values, io);
  } catch (error) {
    if (error instanceof Interrupted) return interrupted(io, 'Niczego nie wysłano.');
    const { PanelProblem } = await lacze();
    if (error instanceof PanelProblem)
      return fail(error.message, error.trouble === 'content' ? 1 : 2);
    if (error instanceof StonekeepError) return fail(error.message);
    return unexpected(error, io);
  }
}

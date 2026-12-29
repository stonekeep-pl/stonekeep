/**
 * The installer of the pilot kit. `zrob.mjs` bundles this file with the code that `stonekeep report
 * verify` uses, so there is one implementation of the signature, and puts it into the kit as
 * `instaluj.mjs`. At the customer it needs Node.js and nothing else: no npm and no network.
 *
 *   node instaluj.mjs [folder] --fingerprint "<odcisk klucza>"   check the kit, then install
 *   node instaluj.mjs                                            check the kit, show the fingerprint
 *   node instaluj.mjs [folder] --remove                          remove what was installed; stops when a
 *       project that it can see still has the files of `init`, unless --keep-project-files is given
 *
 * Exit codes: 0 done, 1 stopped (nothing was installed), 2 wrong usage or Node.js, 3 waits for the
 * fingerprint.
 */
import { spawnSync } from 'node:child_process';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  rmdirSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { gunzipSync } from 'node:zlib';
import { formatFingerprint, normalizeFingerprint } from '../../packages/core/dist/signing/keys.js';
import { SIGNATURE_FILENAME, SIGNATURE_FILES } from '../../packages/core/dist/signing/names.js';
import {
  isSafeRelativePath,
  mostSevere,
  verifySignedFolder,
} from '../../packages/core/dist/signing/signed-manifest.js';

const KIT = dirname(fileURLToPath(import.meta.url));
const LIST = 'zestaw-lista.json';
/** Written first into the folder of an installation that has not ended yet. */
const UNFINISHED = 'instalacja-w-trakcie.txt';
/** What `stonekeep init` created in a project, for `stonekeep odlacz`. */
const CREATED = 'stonekeep-files.json';

const say = (text) => process.stdout.write(`${text}\n`);
class Stop extends Error {
  constructor(message, code = 1) {
    super(message);
    this.code = code;
  }
}

/** The same versions as `engines` of the packages. */
function supported(version) {
  const [major = 0, minor = 0] = version.split('.').map(Number);
  return (major === 20 && minor >= 19) || (major === 22 && minor >= 13) || major >= 24;
}

const PROBLEM = {
  changed_file: (p) => `Plik ${p} różni się od podpisanego.`,
  missing_file: (p) => `Brakuje pliku ${p}.`,
  extra_file: (p) =>
    `W zestawie jest plik, którego nie podpisano: ${p}. Usuń go albo rozpakuj zestaw od nowa.`,
  other_key: () => 'Zestaw podpisano innym kluczem niż ten, którego odcisk podano.',
  manifest_altered: () => 'Lista plików nie zgadza się z podpisem.',
  malformed: (p) =>
    p && !SIGNATURE_FILES.includes(p)
      ? `W zestawie jest dowiązanie albo inny plik specjalny: ${p}. Zestaw ma tylko zwykłe pliki.`
      : `Nie da się odczytać podpisu zestawu${p ? ` (${p})` : ''}.`,
};

/** Who signed, as the kit itself says. Not trusted: a person has to compare it. */
function signedBy() {
  try {
    const { keyFingerprint } = JSON.parse(readFileSync(join(KIT, SIGNATURE_FILENAME), 'utf8'));
    return normalizeFingerprint(String(keyFingerprint));
  } catch {
    throw new Stop(
      `Zestaw jest niepełny: nie ma w nim podpisu (${SIGNATURE_FILENAME}). Nic nie zainstalowano.`,
    );
  }
}

function verify(fingerprint) {
  const result = verifySignedFolder(KIT, { fingerprint });
  if (result.ok) return result.manifest;
  const worst = mostSevere(result.problems);
  throw new Stop(
    `${PROBLEM[worst.code](worst.path)} Nic nie zainstalowano. Pobierz zestaw jeszcze raz i porównaj sumę pliku ZIP z tą, którą dostałeś osobno.`,
  );
}

/** The files of a package. Only plain files: the script that makes the kit puts nothing else in. */
function* unpack(bytes) {
  const tar = gunzipSync(bytes);
  const text = (from, length) => tar.toString('utf8', from, from + length).replace(/\0.*/s, '');
  for (let at = 0; at + 512 <= tar.length && tar[at] !== 0;) {
    const size = Number.parseInt(text(at + 124, 12), 8);
    const prefix = text(at + 345, 155);
    const name = `${prefix === '' ? '' : `${prefix}/`}${text(at, 100)}`.replace(/^package\//, '');
    if (!isSafeRelativePath(name))
      throw new Stop(`Paczka zawiera plik o niedozwolonej nazwie. Nic nie zainstalowano.`);
    yield { name, body: tar.subarray(at + 512, at + 512 + size) };
    at += 512 + Math.ceil(size / 512) * 512;
  }
}

/** For bash and for cmd or PowerShell. Both start the same program with the Node.js on the PATH. */
const LAUNCHERS = {
  stonekeep:
    '#!/bin/sh\nexec node "$(dirname "$0")/node_modules/@stonekeep/cli/bin/stonekeep.js" "$@"\n',
  'stonekeep.cmd':
    '@echo off\r\nnode "%~dp0node_modules\\@stonekeep\\cli\\bin\\stonekeep.js" %*\r\n',
};

/**
 * Takes away what a stopped installation left beside `target`. True when there was something. Only a
 * folder with our mark: one that somebody else made is not touched.
 */
function clearUnfinished(target) {
  const folder = unfinishedOf(target);
  if (!existsSync(folder)) return false;
  if (!existsSync(join(folder, UNFINISHED)) && readdirSync(folder).length > 0)
    throw new Stop(`Folder ${folder} zajmuje coś innego. Zmień mu nazwę. Nic nie zainstalowano.`);
  rmSync(folder, { recursive: true, force: true, maxRetries: 5 });
  return true;
}
const unfinishedOf = (target) => `${target}.w-trakcie`;

/** A virus scanner may hold a file that has just been written. */
function moveInto(from, to) {
  for (let left = 25; ; left--)
    try {
      if (existsSync(to)) rmdirSync(to); // empty, see `install`
      return renameSync(from, to);
    } catch (error) {
      if (left === 0 || !['EPERM', 'EACCES', 'EBUSY'].includes(error.code)) throw error;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 200);
    }
}

function install(target) {
  const kit = JSON.parse(readFileSync(join(KIT, 'zestaw.json'), 'utf8'));
  if (existsSync(target) && readdirSync(target).length > 0)
    throw new Stop(
      `Folder ${target} nie jest pusty. Podaj inny albo usuń poprzednią instalację: node instaluj.mjs "${target}" --remove`,
    );
  clearUnfinished(target);
  const folder = unfinishedOf(target);
  mkdirSync(folder, { recursive: true });
  writeFileSync(
    join(folder, UNFINISHED),
    'Instalacja nie dobiegła końca. Ten folder można usunąć.\n',
  );
  const files = [];
  const write = (path, body) => {
    const file = join(folder, ...path.split('/'));
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, body);
    files.push(path);
  };
  try {
    for (const { name, file } of kit.packages)
      for (const entry of unpack(readFileSync(join(KIT, 'paczki', file))))
        write(`node_modules/${name}/${entry.name}`, entry.body);
    for (const [name, text] of Object.entries(LAUNCHERS)) write(name, text);
    chmodSync(join(folder, 'stonekeep'), 0o755);
    writeFileSync(
      join(folder, LIST),
      `${JSON.stringify({ format: 1, version: kit.version, commit: kit.commit, files }, null, 1)}\n`,
    );
    const program = join(folder, 'node_modules/@stonekeep/cli/bin/stonekeep.js');
    const r = spawnSync(process.execPath, [program, '--version'], { encoding: 'utf8' });
    if (r.status !== 0 || r.stdout.trim() !== kit.version)
      throw new Stop(
        `Program po instalacji nie działa: ${(r.stderr || r.stdout).trim().split('\n')[0]}. Usunięto to, co zapisano.`,
      );
    rmSync(join(folder, UNFINISHED));
    moveInto(folder, target);
  } catch (error) {
    rmSync(folder, { recursive: true, force: true, maxRetries: 5 });
    throw error;
  }
  const start = join(target, process.platform === 'win32' ? 'stonekeep.cmd' : 'stonekeep');
  say(
    `Zainstalowano Stonekeep ${kit.version} (${kit.commit.slice(0, 7)}) w ${target}\n` +
      `Plików: ${files.length}. Niczego nie pobrano z internetu i nic nie zapisano poza tym folderem.\n\n` +
      `Teraz przejdź do folderu projektu i uruchom:\n  ${/\s/.test(start) ? `${process.platform === 'win32' ? '& ' : ''}"${start}"` : start} init`,
  );
}

/** Projects that still have what `init` wrote: the current folder and the neighbours of the program. */
function projectsNearby(target) {
  const around = dirname(target);
  const neighbours = readdirSync(around, { withFileTypes: true })
    .filter((e) => e.isDirectory())
    .map((e) => join(around, e.name));
  return [...new Set([process.cwd(), ...neighbours])].filter((d) => existsSync(join(d, CREATED)));
}

function remove(target, keepProjectFiles) {
  let list;
  try {
    list = JSON.parse(readFileSync(join(target, LIST), 'utf8'));
  } catch {
    if (clearUnfinished(target))
      return say(`Usunięto niedokończoną instalację obok ${target}. Nic po niej nie zostało.`);
    throw new Stop(`W folderze ${target} nie ma instalacji z tego zestawu. Nic nie usunięto.`);
  }
  const projects = keepProjectFiles ? [] : projectsNearby(target);
  if (projects.length > 0)
    throw new Stop(
      `Nic nie usunięto, bo w projekcie są jeszcze pliki, które zapisał Stonekeep:\n${projects.map((p) => `  ${p}\n`).join('')}` +
        'Najpierw uruchom w nim: stonekeep odlacz --apply. Bez programu trzeba je usuwać ręcznie.\n' +
        'Jeśli mają zostać, dopisz: --remove --keep-project-files',
    );
  const folders = new Set();
  for (const path of [...list.files, LIST]) {
    if (!isSafeRelativePath(path)) continue; // the list could have been changed by hand
    rmSync(join(target, ...path.split('/')), { force: true, maxRetries: 5 });
    for (let d = dirname(path); d !== '.'; d = dirname(d)) folders.add(d);
  }
  const deepestFirst = [...folders].sort((a, b) => b.split('/').length - a.split('/').length);
  for (const folder of [...deepestFirst, '']) {
    try {
      rmdirSync(join(target, ...folder.split('/')));
    } catch {
      // something is left in it that the kit did not write
    }
  }
  if (existsSync(target)) {
    const left = readdirSync(target, { recursive: true, withFileTypes: true }).filter((e) =>
      e.isFile(),
    );
    throw new Stop(
      `Usunięto Stonekeep, ale w folderze ${target} zostały pliki, których nie zapisał ten zestaw (${left.length}), np. ${left[0]?.name}. Usuń je sam, jeśli są zbędne.`,
    );
  }
  say(
    `Usunięto Stonekeep z ${target}. Nic po nim nie zostało w tym folderze.\n` +
      `Projektów w innych miejscach ten program nie zna. Jeśli w którymś było \`stonekeep init\` bez \`odlacz --apply\`, listę plików do usunięcia ma tam ${CREATED}.`,
  );
}

function main() {
  const node = process.versions.node;
  if (!supported(node))
    throw new Stop(
      `Ten zestaw działa z Node.js 20.19, 22.13, 24 albo nowszym, a tu jest ${node}. Nic nie zainstalowano. Zainstaluj nowszy Node.js (https://nodejs.org) i uruchom to samo jeszcze raz.`,
      2,
    );
  let parsed;
  try {
    parsed = parseArgs({
      allowPositionals: true,
      options: {
        fingerprint: { type: 'string' },
        remove: { type: 'boolean', default: false },
        'keep-project-files': { type: 'boolean', default: false },
      },
    });
    if (parsed.positionals.length > 1) throw new Error('podaj najwyżej jeden folder');
  } catch (error) {
    throw new Stop(
      `${error.message}\nUżycie: node instaluj.mjs [folder] --fingerprint "<odcisk>" | --remove`,
      2,
    );
  }
  const { values, positionals } = parsed;
  const target = resolve(positionals[0] ?? join(KIT, '..', 'stonekeep'));
  const inKit = relative(KIT, target);
  if (inKit === '' || (!inKit.startsWith('..') && !inKit.includes(':') && !inKit.startsWith(sep)))
    throw new Stop('Podaj folder poza zestawem: dodatkowy plik w zestawie psuje jego podpis.', 2);
  if (values.remove) return remove(target, values['keep-project-files']);
  if (values.fingerprint === undefined) {
    const own = signedBy();
    verify(own);
    say(
      `Pliki zestawu zgadzają się z jego podpisem. Odcisk klucza, którym go podpisano:\n\n  ${formatFingerprint(own)}\n\n` +
        'Porównaj go z odciskiem, który dostałeś inną drogą (umowa, telefon). Sam zestaw nie może tego potwierdzić.\n' +
        `Jeśli jest ten sam, uruchom:\n  node instaluj.mjs --fingerprint "${formatFingerprint(own)}"`,
    );
    process.exitCode = 3;
    return undefined;
  }
  let trusted;
  try {
    trusted = normalizeFingerprint(values.fingerprint);
  } catch {
    throw new Stop('Odcisk klucza ma 64 znaki 0-9 i A-F. Nic nie zainstalowano.', 2);
  }
  verify(trusted);
  return install(target);
}

try {
  main();
} catch (error) {
  // a damaged package or a full disk is a sentence too, not a stack
  process.stderr.write(
    `${error instanceof Stop ? error.message : `Instalacja się nie udała: ${error.message}. Nic nie zainstalowano.`}\n`,
  );
  process.exitCode = error instanceof Stop ? error.code : 1;
}

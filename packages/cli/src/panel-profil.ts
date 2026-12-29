/**
 * Where a connection to the agency panel is kept: in the profile of the person, never in the repository.
 * The address of the panel is read only from here (or from the secret of a CI), so a repository that
 * somebody changed cannot send anything to another place. One connection per project folder.
 *
 * No network here: this file only reads and writes the profile.
 */
import { spawnSync } from 'node:child_process';
import { createHash, createPrivateKey, createPublicKey, type KeyObject } from 'node:crypto';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { StonekeepError } from '@stonekeep/core';
import {
  isInsideGitWorkingTree,
  publicKeyFingerprint,
  writeKeyPair,
} from '@stonekeep/core/signing';
import type { Io } from './index.js';

/** The variable of a CI that holds a whole connection: address, id and key. */
export const CI_VARIABLE = 'STONEKEEP_PANEL_POLACZENIE';
const CI_PREFIX = 'skp1_';

export interface Kept {
  /** The origin of the panel. */
  panel: string;
  connection: string;
  /** The name of the project that was sent when connecting. */
  project: string;
  agency: string;
  client: string;
  slug: string;
  label: string;
  check: string;
  accepts: string[];
  connectedAt: string;
}
export interface Connection extends Kept {
  key: KeyObject;
  from: 'profil' | 'ci';
}

const platformOf = (io: Io): string => io.platform ?? process.platform;

/** The folder of connections in the profile of this person. */
export function profileFolder(io: Io): string {
  const { env } = io;
  const set = (name: string): string | undefined => (env[name] ? env[name] : undefined);
  // LOCALAPPDATA first: the other folder travels with the profile to every computer of a company domain
  if (platformOf(io) === 'win32')
    return join(
      set('LOCALAPPDATA') ?? set('APPDATA') ?? join(homedir(), 'AppData', 'Local'),
      'stonekeep',
      'panel',
    );
  return join(
    set('XDG_CONFIG_HOME') ?? join(set('HOME') ?? homedir(), '.config'),
    'stonekeep',
    'panel',
  );
}

/** Groups that hold more than one person, as they stand in the rights of a file (SDDL). */
const WIDE =
  /\(A;[^;]*;[^;]*;[^;]*;[^;]*;(?:WD|AU|BU|IU|BG|AN|NU|DU|DG|S-1-1-0|S-1-5-11|S-1-5-32-545)\)/;

/**
 * May a whole group of people of this computer read the file? Asked of Windows itself (`icacls` writes the
 * rights into a file of its own); it changes nothing. Undefined: Windows did not say.
 */
function openToGroups(file: string): boolean | undefined {
  if (process.platform !== 'win32') return undefined;
  let folder: string | undefined;
  try {
    folder = mkdtempSync(join(tmpdir(), 'stonekeep-prawa-'));
    const to = join(folder, 'prawa.txt');
    const icacls = join(process.env['SystemRoot'] ?? 'C:\\Windows', 'System32', 'icacls.exe');
    const r = spawnSync(icacls, [file, '/save', to], { timeout: 15_000, windowsHide: true });
    if (r.status !== 0) return undefined;
    const rights = readFileSync(to, 'utf16le');
    return rights.includes('D:') ? WIDE.test(rights) : undefined;
  } catch {
    return undefined;
  } finally {
    if (folder !== undefined) rmSync(folder, { recursive: true, force: true });
  }
}

/** What keeps other people of this computer away from the key, said as it is on this system. */
export function protectionPl(io: Io, keyFile: string): string {
  if (platformOf(io) !== 'win32')
    return 'Plik klucza ma uprawnienia 600: czyta go tylko Twoje konto (i administrator komputera).';
  const open = openToGroups(keyFile);
  if (open === true)
    return `UWAGA: klucz mogą odczytać inni użytkownicy tego komputera, bo folder ${profileFolder(io)} jest dla nich otwarty. Odbierz grupom „Użytkownicy” i „Wszyscy” prawo odczytu tego folderu (Właściwości, Zabezpieczenia) albo rozłącz projekt: stonekeep panel rozlacz.`;
  return `Klucz chronią prawa dostępu Twojego profilu Windows. ${
    open === false
      ? 'Sprawdzono: grupy zwykłych użytkowników tego komputera nie mogą go odczytać.'
      : `Program nie zdołał ich sprawdzić: upewnij się, że inni użytkownicy nie mogą czytać folderu ${profileFolder(io)}.`
  } Administrator komputera zawsze może.`;
}

/** Said when a key in the profile could be committed: people keep their settings folder in git. */
export function repositoryProblem(io: Io): string | undefined {
  return isInsideGitWorkingTree(join(profileFolder(io), 'klucz'))
    ? `Folder profilu (${profileFolder(io)}) leży w repozytorium git, więc klucz mógłby trafić do historii. Wskaż inny folder w zmiennej ${platformOf(io) === 'win32' ? 'LOCALAPPDATA' : 'XDG_CONFIG_HOME'}`
    : undefined;
}

function sameFolder(root: string): string {
  let real = resolve(root);
  try {
    real = realpathSync(real);
  } catch {
    // a folder that is gone keeps its name
  }
  return process.platform === 'win32' ? real.toLowerCase() : real;
}
const nameFor = (root: string): string =>
  createHash('sha256').update(sameFolder(root)).digest('hex').slice(0, 20);

const paths = (io: Io, root: string) => {
  const base = join(profileFolder(io), nameFor(root));
  return { about: `${base}.json`, key: `${base}.klucz`, publicKey: `${base}.klucz.pub` };
};

const damaged = (): StonekeepError =>
  new StonekeepError(
    'CONFIG',
    'Zapis połączenia w Twoim profilu jest uszkodzony. Usuń go poleceniem stonekeep panel rozlacz --lokalnie, odwołaj połączenie na stronie projektu w panelu i połącz projekt jeszcze raz.',
  );

const isText = (v: unknown, most = 500): v is string =>
  typeof v === 'string' && v !== '' && v.length <= most;

function keptFrom(value: unknown): Kept {
  const v = (typeof value === 'object' && value !== null ? value : {}) as Record<string, unknown>;
  const names = ['panel', 'connection', 'project', 'agency', 'client', 'slug', 'label', 'check'];
  if (v['version'] !== 1 || names.some((n) => !isText(v[n]))) throw damaged();
  const accepts = Array.isArray(v['accepts']) ? v['accepts'].filter((k) => isText(k, 40)) : [];
  const address = String(v['panel']);
  // written by `polacz` as an origin; anything else did not come from this program
  if (!URL.canParse(address) || new URL(address).origin !== address) throw damaged();
  if (!/^[A-Za-z0-9_-]{1,80}$/.test(String(v['connection']))) throw damaged();
  return {
    panel: address,
    connection: String(v['connection']),
    project: String(v['project']),
    agency: String(v['agency']),
    client: String(v['client']),
    slug: String(v['slug']),
    label: String(v['label']),
    check: String(v['check']),
    accepts: accepts,
    connectedAt: isText(v['connectedAt'], 40) ? v['connectedAt'] : '',
  };
}

/** The connection of this project folder from the profile, if there is one. */
export function readKept(io: Io, root: string): Connection | undefined {
  const at = paths(io, root);
  if (!existsSync(at.about) && !existsSync(at.key)) return undefined;
  let kept: Kept;
  let key: KeyObject;
  try {
    kept = keptFrom(JSON.parse(readFileSync(at.about, 'utf8')));
    key = createPrivateKey(readFileSync(at.key, 'utf8'));
  } catch {
    throw damaged();
  }
  if (
    key.asymmetricKeyType !== 'ed25519' ||
    !publicKeyFingerprint(createPublicKey(key)).startsWith(kept.check)
  )
    throw damaged();
  return { ...kept, key, from: 'profil' };
}

/**
 * Keep a connection: the key with the existing key-file code (never over a file that is there, mode 600),
 * then what the panel said about it.
 */
export function keep(io: Io, root: string, kept: Kept, key: KeyObject): string {
  const at = paths(io, root);
  const inGit = repositoryProblem(io);
  if (inGit !== undefined) throw new StonekeepError('SAFETY', `${inGit} i połącz jeszcze raz.`);
  mkdirSync(profileFolder(io), { recursive: true, mode: 0o700 });
  const publicKey = createPublicKey(key);
  try {
    writeKeyPair(at.key, {
      privateKeyPem: key.export({ type: 'pkcs8', format: 'pem' }).toString(),
      publicKeyPem: publicKey.export({ type: 'spki', format: 'pem' }).toString(),
      fingerprint: publicKeyFingerprint(publicKey),
    });
  } catch {
    throw new StonekeepError(
      'IO',
      `Nie udało się zapisać klucza w profilu (${profileFolder(io)}). Sprawdź, czy możesz tam pisać, i połącz jeszcze raz.`,
    );
  }
  try {
    writeFileSync(at.about, `${JSON.stringify({ version: 1, ...kept }, null, 2)}\n`, {
      flag: 'wx',
      mode: 0o600,
    });
    chmodSync(at.about, 0o600);
  } catch {
    forget(io, root);
    throw new StonekeepError(
      'IO',
      `Nie udało się zapisać połączenia w profilu (${profileFolder(io)}).`,
    );
  }
  return at.key;
}

/** Remove the key and the record of this project from the profile. True when something was there. */
export function forget(io: Io, root: string): boolean {
  const at = paths(io, root);
  const was = Object.values(at).some((path) => existsSync(path));
  for (const path of Object.values(at)) rmSync(path, { force: true });
  return was;
}

// ---------------------------------------------------------------------------
// A connection for a CI: one secret, kept nowhere by this program

interface CiSecret {
  a: string;
  c: string;
  k: string;
  p: string;
  s: string;
  l: string;
  /** The kinds the panel takes over the connection. */
  t: string[];
}

/** The whole connection as one line for the secret store of a CI. */
export function ciSecret(kept: Kept, seed: Uint8Array): string {
  const content: CiSecret = {
    a: kept.panel,
    c: kept.connection,
    k: Buffer.from(seed).toString('base64url'),
    p: kept.project,
    s: kept.slug,
    l: kept.label,
    t: kept.accepts,
  };
  return CI_PREFIX + Buffer.from(JSON.stringify(content), 'utf8').toString('base64url');
}

/**
 * The connection from the variable of a CI. A message about a bad value never repeats any of it.
 * `keyFromSeed` comes from the caller, so that this file needs nothing of the network module.
 */
export function readCiSecret(
  io: Io,
  keyFromSeed: (seed: Uint8Array) => KeyObject,
): Connection | undefined {
  const value = io.env[CI_VARIABLE];
  if (value === undefined || value.trim() === '') return undefined;
  const bad = new StonekeepError(
    'CONFIG',
    `Zmienna ${CI_VARIABLE} nie zawiera połączenia w znanej postaci. Wklej do sekretów CI dokładnie to, co wypisało polecenie stonekeep panel polacz --dla-ci, w całości i bez cudzysłowów.`,
  );
  const text = value.trim();
  if (!text.startsWith(CI_PREFIX)) throw bad;
  try {
    const v = JSON.parse(
      Buffer.from(text.slice(CI_PREFIX.length), 'base64url').toString('utf8'),
    ) as Partial<CiSecret>;
    if (![v.a, v.c, v.k, v.p, v.s, v.l].every((x) => isText(x))) throw bad;
    const seed = Buffer.from(String(v.k), 'base64url');
    const key = keyFromSeed(seed);
    const kept = keptFrom({
      version: 1,
      panel: v.a,
      connection: v.c,
      project: v.p,
      agency: '(z sekretu CI)',
      client: '(z sekretu CI)',
      slug: v.s,
      label: v.l,
      check: publicKeyFingerprint(createPublicKey(key)).slice(0, 8),
      accepts: v.t,
    });
    return { ...kept, key, from: 'ci' };
  } catch {
    throw bad;
  }
}

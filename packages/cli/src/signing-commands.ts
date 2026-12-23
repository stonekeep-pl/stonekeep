/**
 * `stonekeep report keygen|sign|verify --public-key`: a signature over a report folder.
 * Local files only: no network, no git. The private key is read from a file and a passphrase
 * only from an environment variable, never from the command line, and is never printed.
 */
import { existsSync, readFileSync, statSync } from 'node:fs';
import { basename, relative, resolve, sep } from 'node:path';
import { StonekeepError, insideProject } from '@stonekeep/core';
import {
  SIGNATURE_FILES,
  formatFingerprint,
  generateSigningKeyPair,
  mostSevere,
  normalizeFingerprint,
  parsePrivateKey,
  parsePublicKey,
  publicKeyFingerprint,
  rulesIdentity,
  signFolder,
  verifySignedFolder,
  writeKeyPair,
  type ManifestMeta,
  type SignatureProblem,
  type SignedManifest,
} from '@stonekeep/core/signing';
import type { Io } from './index.js';

export interface SigningFlags {
  /** Private key file (sign), or where to write it (keygen: `out`). */
  key?: string | undefined;
  publicKey?: string | undefined;
  fingerprint?: string | undefined;
  passphraseEnv?: string | undefined;
  out?: string | undefined;
  force?: boolean | undefined;
  project?: string | undefined;
}

/** Exit codes of `report verify` with a trusted key. 0 only when everything fits. */
export const EXIT_SIGNATURE = {
  changed: 10,
  missing: 11,
  extra: 12,
  altered: 13,
  otherKey: 14,
  malformed: 15,
  /** Valid, but the report of another client, case or release than the one asked for. */
  otherReport: 16,
} as const;

const CODE_OF: Readonly<Record<SignatureProblem['code'], number>> = {
  changed_file: EXIT_SIGNATURE.changed,
  missing_file: EXIT_SIGNATURE.missing,
  extra_file: EXIT_SIGNATURE.extra,
  manifest_altered: EXIT_SIGNATURE.altered,
  other_key: EXIT_SIGNATURE.otherKey,
  malformed: EXIT_SIGNATURE.malformed,
};

/** File names come from the folder under test. */
const printable = (s: string): string => s.replace(/[\p{C}\p{Zl}\p{Zp}]/gu, '?').slice(0, 200);

const MAX_KEY_BYTES = 64 * 1024;

function readKeyFile(io: Io, file: string, what: string): string {
  const path = resolve(io.cwd, file);
  if (!existsSync(path) || !statSync(path).isFile())
    throw new StonekeepError('CONFIG', `${what} not found: ${printable(file)}`);
  if (statSync(path).size > MAX_KEY_BYTES)
    throw new StonekeepError('CONFIG', `${what} is too large`);
  return readFileSync(path, 'utf8');
}

function passphraseOf(flags: SigningFlags, io: Io): string | undefined {
  if (flags.passphraseEnv === undefined) return undefined;
  const value = io.env[flags.passphraseEnv];
  if (value === undefined || value === '')
    throw new StonekeepError(
      'CONFIG',
      `Zmienna środowiskowa ${printable(flags.passphraseEnv)} (hasło klucza) nie jest ustawiona`,
    );
  return value;
}

// ---------------------------------------------------------------------------

export function keygen(flags: SigningFlags, io: Io): number {
  if (flags.out === undefined)
    throw new StonekeepError(
      'CONFIG',
      'usage: stonekeep report keygen -o <plik klucza prywatnego> [--passphrase-env ZMIENNA] [--force]',
    );
  const pass = passphraseOf(flags, io);
  const pair = generateSigningKeyPair(pass === undefined ? {} : { passphrase: pass });
  const written = writeKeyPair(resolve(io.cwd, flags.out), pair, { force: flags.force === true });
  const shown = (p: string): string => relative(io.cwd, p) || p;
  io.stdout(
    `Klucz prywatny (tajny): ${shown(written.privatePath)}\n` +
      `Klucz publiczny: ${shown(written.publicPath)}\n` +
      `Odcisk klucza publicznego (SHA-256):\n  ${formatFingerprint(written.fingerprint)}\n` +
      'Podaj odcisk klientowi innym kanałem niż raport (telefon, spotkanie, umowa). ' +
      'Plik klucza publicznego możesz mu przekazać razem z raportem.\n',
  );
  if (pass === undefined)
    io.stdout(
      'Klucz prywatny nie ma hasła. Zabezpiecz go uprawnieniami systemu albo wygeneruj nowy z --passphrase-env.\n',
    );
  if (process.platform === 'win32')
    io.stdout(
      'Na Windows plik nie dostaje uprawnień tylko dla właściciela. Trzymaj go w folderze swojego profilu użytkownika, nie w folderze współdzielonym.\n',
    );
  if (written.insideRepository)
    io.stdout(
      'UWAGA: klucz prywatny leży w repozytorium git. Dopisz jego nazwę do .gitignore i nie zatwierdzaj go (git commit).\n',
    );
  return 0;
}

/** Revisions, scope and rules for the manifest; the caller knows them when it makes the report. */
export type SigningMeta = Omit<ManifestMeta, 'rulesVersion'> &
  Partial<Pick<ManifestMeta, 'rulesVersion'>>;

/** Rules in force in this project: the built-in ones unless the config names its own. */
function rulesOf(cwd: string): ManifestMeta['rulesVersion'] {
  try {
    const config = resolve(cwd, 'stonekeep.config.json');
    const raw = existsSync(config)
      ? (JSON.parse(readFileSync(config, 'utf8')) as { rulesFile?: unknown; extraRules?: unknown })
      : {};
    return rulesIdentity({
      // outside of the project it is not read; `scan` and `check` refuse it with a sentence
      ...(typeof raw.rulesFile === 'string'
        ? { file: insideProject([cwd], raw.rulesFile) ?? resolve(cwd, 'reguly poza projektem') }
        : {}),
      extraRules: raw.extraRules,
    });
  } catch {
    return { source: 'custom', version: null, sha256: null };
  }
}

/** Fail early, before a report is written, when the key cannot be used. */
export function checkSigningKey(dir: string, flags: SigningFlags, io: Io): void {
  if (flags.key !== undefined) loadPrivate(flags, io, resolve(io.cwd, dir));
}

function loadPrivate(flags: SigningFlags, io: Io, folder: string) {
  if (flags.key === undefined)
    throw new StonekeepError('CONFIG', 'Podaj plik klucza prywatnego: --key <plik>');
  const keyPath = resolve(io.cwd, flags.key);
  const rel = relative(folder, keyPath);
  if (rel === '' || (!rel.startsWith('..') && !rel.startsWith(sep) && !/^[a-z]:/i.test(rel)))
    throw new StonekeepError(
      'SAFETY',
      'Klucz prywatny leży w folderze raportu. Przenieś go poza folder, bo trafiłby do klienta.',
    );
  return parsePrivateKey(readKeyFile(io, flags.key, 'Private key file'), passphraseOf(flags, io));
}

/** Sign an existing report folder and say so. */
export function signReport(dir: string, flags: SigningFlags, meta: SigningMeta, io: Io): number {
  const folder = resolve(io.cwd, dir);
  const privateKey = loadPrivate(flags, io, folder);
  const done = signFolder(folder, {
    privateKey,
    meta: { ...meta, rulesVersion: meta.rulesVersion ?? rulesOf(io.cwd) } as ManifestMeta,
  });
  io.stdout(
    `Podpisano: ${relative(io.cwd, folder) || dir} (${done.manifest.files.length} plików)\n` +
      `Pliki podpisu: ${SIGNATURE_FILES.join(', ')}\n` +
      `Odcisk klucza:\n  ${formatFingerprint(done.fingerprint)}\n` +
      'Podpis potwierdza pochodzenie i niezmienność raportu. Wnioski dotyczą tylko zakresu sprawdzenia zapisanego w manifeście.\n',
  );
  return 0;
}

/** `report sign <folder>`: meta from what the folder itself says; revisions that it cannot name stay empty. */
export function signCommand(dir: string, flags: SigningFlags, io: Io): number {
  const folder = resolve(io.cwd, dir);
  const read = (name: string): Record<string, unknown> | undefined => {
    try {
      const v: unknown = JSON.parse(readFileSync(resolve(folder, name), 'utf8'));
      return typeof v === 'object' && v !== null ? (v as Record<string, unknown>) : undefined;
    } catch {
      return undefined;
    }
  };
  const change = read('raport-zmiany.json');
  const manifest = read('manifest.json');
  const project =
    flags.project ??
    (typeof manifest?.['project'] === 'string' ? manifest['project'] : undefined) ??
    basename(folder);
  const proof = change?.['proof'] as { commit?: unknown } | undefined;
  const head =
    typeof proof?.commit === 'string' ? (/^[0-9a-f]{40,64}/.exec(proof.commit)?.[0] ?? null) : null;
  const total = (key: string): number | null => {
    const t = (change?.[key] as { total?: unknown } | undefined)?.total;
    return typeof t === 'number' ? t : null;
  };
  return signReport(
    dir,
    flags,
    {
      project,
      revisions: { base: null, head },
      scope: {
        notChecked: total('notRead'),
        toCheck: total('toCheck'),
        notes: [
          'Podpisano po przygotowaniu raportu: rewizja bazowa i liczba odczytanych plików nie są znane. Zakres wynika z samego raportu.',
        ],
      },
    },
    io,
  );
}

// ---------------------------------------------------------------------------

const PROBLEM_PL: Readonly<Record<SignatureProblem['code'], string>> = {
  changed_file: 'plik zmieniono po podpisaniu',
  missing_file: 'brakuje pliku, który wymienia manifest',
  extra_file: 'plik albo folder spoza manifestu',
  manifest_altered:
    'manifest nie pasuje do podpisu (zmieniono go albo podpis pochodzi od innego manifestu)',
  other_key: 'podpis złożył inny klucz niż zaufany',
  malformed: 'brak podpisu albo uszkodzony plik podpisu lub manifestu',
};

const n = (v: number | null): string => (v === null ? 'brak danych' : String(v));

/**
 * `report verify <folder> --public-key <file> | --fingerprint <odcisk>`. Exit 0 only when all is
 * valid. `first`: what has to be read before the good news, once every file is vouched for.
 */
export function verifySigned(
  dir: string,
  flags: SigningFlags,
  io: Io,
  first?: (manifest: SignedManifest) => string,
): number {
  let publicKey;
  let fingerprint: string | undefined;
  if (flags.publicKey !== undefined)
    publicKey = parsePublicKey(readKeyFile(io, flags.publicKey, 'Public key file'));
  if (flags.fingerprint !== undefined) {
    fingerprint = normalizeFingerprint(flags.fingerprint);
    if (publicKey !== undefined && publicKeyFingerprint(publicKey) !== fingerprint)
      throw new StonekeepError(
        'CONFIG',
        'Odcisk z --fingerprint nie pasuje do klucza z --public-key. Sprawdź, który z nich jest właściwy.',
      );
  }
  const r = verifySignedFolder(resolve(io.cwd, dir), { publicKey, fingerprint });
  if (r.ok && r.manifest) {
    const m = r.manifest;
    if (first) io.stdout(first(m));
    io.stdout(
      `Podpis prawidłowy. Klucz zaufany:\n  ${formatFingerprint(r.signedBy ?? '')}\n` +
        `Wszystkie pliki (${m.files.length}) zgodne z manifestem.\n` +
        `Projekt: ${printable(m.project)}. Utworzono (UTC): ${m.createdAt}. Wersja programu: ${printable(m.toolVersion)}.\n` +
        `Rewizja bazowa: ${m.revisions.base ?? 'brak danych'}\nRewizja końcowa: ${m.revisions.head ?? 'brak danych'}\n` +
        `Reguły: ${m.rulesVersion.source === 'default' ? 'wbudowane' : 'własne'}, wersja ${n(m.rulesVersion.version)}, SHA-256 ${m.rulesVersion.sha256 ?? 'brak danych'}\n` +
        `Zakres sprawdzenia: odczytane pliki ${n(m.scope.filesRead)}; nieobsługiwane pliki ${n(m.scope.unsupportedFiles)}; błędy odczytu ${n(m.scope.parseErrors)}; miejsca nieodczytane ${n(m.scope.notChecked)}; do sprawdzenia ręcznie ${n(m.scope.toCheck)}\n`,
    );
    for (const note of m.scope.notes) io.stdout(`  uwaga: ${printable(note)}\n`);
  } else {
    io.stdout('Raport NIE przeszedł sprawdzenia podpisu:\n');
    for (const p of r.problems)
      io.stdout(
        `  ${PROBLEM_PL[p.code]}${'path' in p && p.path ? `: ${printable(p.path)}` : ''}\n`,
      );
  }
  for (const limit of r.limitsPl) io.stdout(`${limit}\n`);
  const worst = mostSevere(r.problems);
  return worst === undefined ? 0 : CODE_OF[worst.code];
}

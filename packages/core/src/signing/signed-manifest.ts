/**
 * A signed manifest for a folder of files (a report, a handover package): revisions, rules version,
 * the scope of the check, and the size and SHA-256 of every file, signed with Ed25519.
 *
 * Offline: no network, no git. The signature confirms who prepared the folder (the holder of the
 * key) and that nothing changed since. It says nothing about whether the conclusions are right
 * beyond the scope recorded in the manifest.
 *
 * Reuse:
 *   signFolder(dir, { privateKey, meta })      -> writes `podpis-manifest.json` and `.sig` into dir
 *   verifySignedFolder(dir, { publicKey })     -> { ok, problems, limitsPl, ... }
 *   verifySignedFolder(dir, { fingerprint })   -> trusts only a key with this fingerprint
 */
import {
  createHash,
  createPublicKey,
  sign as edSign,
  verify as edVerify,
  type KeyObject,
} from 'node:crypto';
import { lstatSync, readFileSync, readdirSync, writeFileSync, type Stats } from 'node:fs';
import { join, resolve } from 'node:path';
import { z } from 'zod';
import { StonekeepError, errorMessage } from '../errors.js';
import { VERSION } from '../version.js';
import { canonicalJson } from './canonical.js';
import { publicKeyFingerprint, rawPublicKey } from './keys.js';

export const SIGNED_MANIFEST_FILENAME = 'podpis-manifest.json';
export const SIGNATURE_FILENAME = 'podpis-manifest.sig';
/** Files that belong to the signature itself and are not listed in the manifest. */
export const SIGNATURE_FILES: readonly string[] = [SIGNED_MANIFEST_FILENAME, SIGNATURE_FILENAME];

const FORMAT = 'stonekeep-signed-manifest';
const SIGNATURE_FORMAT = 'stonekeep-signature';
/** The signed message is prefixed, so a signature made here cannot be replayed for another use. */
const DOMAIN = 'STONEKEEP-SIGNED-MANIFEST-V1\n';
const MAX_MANIFEST_BYTES = 8 * 1024 * 1024;
const MAX_SIGNATURE_BYTES = 4096;
const MAX_FILES = 20000;

export const SIGNATURE_LIMITS_PL: readonly string[] = [
  'Podpis potwierdza pochodzenie raportu (kto posiada klucz) i jego integralność (nic nie zmieniono po podpisaniu).',
  'Wnioski raportu dotyczą wyłącznie zakresu sprawdzenia zapisanego w manifeście: to, czego nie odczytano, pozostaje niesprawdzone.',
  'Podpis nie dowodzi, że raport jest zgodny z prawem ani że opisuje prawdziwy stan systemów. Jest pewny tylko tyle, ile zaufanie do klucza: odcisk klucza trzeba było poznać innym kanałem niż sam raport.',
];

const COMMIT = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;
const count = z.number().int().nonnegative().nullable();
const text = z.string().min(1).max(500);

const manifestSchema = z
  .object({
    format: z.literal(FORMAT),
    formatVersion: z.literal(1),
    toolVersion: text,
    rulesVersion: z
      .object({
        /** Which rules: `default` or `custom`. */
        source: z.enum(['default', 'custom']),
        version: z.number().int().nonnegative().nullable(),
        sha256: z
          .string()
          .regex(/^[0-9a-f]{64}$/)
          .nullable(),
      })
      .strict(),
    createdAt: z.string().regex(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?Z$/),
    revisions: z
      .object({
        base: z.string().regex(COMMIT).nullable(),
        head: z.string().regex(COMMIT).nullable(),
      })
      .strict(),
    /** A name, never a path. */
    project: text,
    scope: z
      .object({
        filesRead: count,
        unsupportedFiles: count,
        parseErrors: count,
        notChecked: count,
        toCheck: count,
        notes: z.array(text).max(50),
      })
      .strict(),
    files: z
      .array(
        z
          .object({
            path: z.string().min(1).max(1024),
            size: z.number().int().nonnegative(),
            sha256: z.string().regex(/^[0-9a-f]{64}$/),
          })
          .strict(),
      )
      .max(MAX_FILES),
  })
  .strict();

export type SignedManifest = z.infer<typeof manifestSchema>;
export type ManifestMeta = Pick<SignedManifest, 'project'> & {
  rulesVersion?: SignedManifest['rulesVersion'];
  revisions?: Partial<SignedManifest['revisions']>;
  scope?: Partial<SignedManifest['scope']>;
  /** For tests; default is now. */
  createdAt?: Date;
  toolVersion?: string;
};

const signatureSchema = z
  .object({
    format: z.literal(SIGNATURE_FORMAT),
    algorithm: z.literal('ed25519'),
    keyFingerprint: z.string().regex(/^[0-9a-f]{64}$/),
    /** Raw 32-byte public key, base64. Public; lets a verifier who knows only the fingerprint work. */
    publicKey: z.string().regex(/^[A-Za-z0-9+/]{43}=$/),
    manifestSha256: z.string().regex(/^[0-9a-f]{64}$/),
    signature: z.string().regex(/^[A-Za-z0-9+/]{86}==$/),
  })
  .strict();

const sha256 = (data: string | Uint8Array): string =>
  createHash('sha256').update(data).digest('hex');
const compare = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/** Separators and characters with a meaning on Windows; `:` is a drive or a hidden stream. */
const BAD_CHARACTER = /[\p{Cc}\\:<>"|?*]/u;
const DEVICE = /^(?:con|prn|aux|nul|com\d|lpt\d)(?:\.|$)/i;

/** Only a plain relative POSIX path: no `..`, no absolute path, no drive, no odd names. */
export function isSafeRelativePath(path: string): boolean {
  return (
    path.length <= 1024 &&
    !BAD_CHARACTER.test(path) &&
    path.split('/').every((s) => s !== '' && !/[. ]$/.test(s) && !DEVICE.test(s))
  );
}
const samePathKey = (path: string): string => path.normalize('NFC').toLowerCase();

/** Never follows a link. */
const statOf = (path: string): Stats | undefined => lstatSync(path, { throwIfNoEntry: false });

interface Found {
  kind: 'file' | 'folder' | 'unsafe';
  size: number;
}

/** Every entry by its exact name. A link, junction or device is `unsafe` and is not entered. */
function listFolder(root: string): Map<string, Found> {
  const out = new Map<string, Found>();
  const walk = (folder: string, prefix: string): void => {
    for (const entry of readdirSync(folder).sort(compare)) {
      const path = `${prefix}${entry}`;
      const stat = statOf(join(folder, entry));
      if (!stat) continue;
      const kind = stat.isFile() ? 'file' : stat.isDirectory() ? 'folder' : 'unsafe';
      out.set(path, { kind, size: stat.size });
      if (kind === 'folder') walk(join(folder, entry), `${path}/`);
    }
  };
  walk(root, '');
  return out;
}

const message = (manifest: Uint8Array): Buffer =>
  Buffer.concat([Buffer.from(DOMAIN, 'utf8'), manifest]);

// ---------------------------------------------------------------------------
// Sign

export interface SignedFolder {
  manifest: SignedManifest;
  /** SHA-256 of `podpis-manifest.json`. */
  manifestSha256: string;
  fingerprint: string;
}

/** List the files of a folder for the manifest. Refuses links, odd names and unsupported entries. */
export function describeFolder(dir: string): SignedManifest['files'] {
  const root = resolve(dir);
  const rootStat = statOf(root);
  if (!rootStat?.isDirectory())
    throw new StonekeepError('SAFETY', 'The report folder does not exist or is not a folder');
  const found = listFolder(root);
  const files: SignedManifest['files'] = [];
  const seen = new Set<string>();
  for (const [path, entry] of found) {
    if (SIGNATURE_FILES.includes(path)) continue;
    if (entry.kind === 'unsafe')
      throw new StonekeepError(
        'SAFETY',
        'The folder holds a link or a special file, which is not signed. Nothing was signed',
      );
    if (!isSafeRelativePath(path))
      throw new StonekeepError(
        'SAFETY',
        'A file in the folder has an unsafe name. Nothing was signed',
      );
    if (seen.has(samePathKey(path)))
      throw new StonekeepError(
        'SAFETY',
        'Two files differ only by letter case. Nothing was signed',
      );
    seen.add(samePathKey(path));
    if (entry.kind === 'folder') continue;
    files.push({
      path,
      size: entry.size,
      sha256: sha256(readFileSync(join(root, ...path.split('/')))),
    });
  }
  if (files.length > MAX_FILES) throw new StonekeepError('SAFETY', 'Too many files to sign');
  return files.sort((a, b) => compare(a.path, b.path));
}

/** Build the manifest of a folder without signing or writing anything. */
export function buildSignedManifest(dir: string, meta: ManifestMeta): SignedManifest {
  const manifest: SignedManifest = {
    format: FORMAT,
    formatVersion: 1,
    toolVersion: meta.toolVersion ?? VERSION,
    rulesVersion: meta.rulesVersion ?? { source: 'default', version: null, sha256: null },
    createdAt: (meta.createdAt ?? new Date()).toISOString().replace(/\.\d+Z$/, 'Z'),
    revisions: { base: meta.revisions?.base ?? null, head: meta.revisions?.head ?? null },
    project: meta.project,
    scope: {
      filesRead: meta.scope?.filesRead ?? null,
      unsupportedFiles: meta.scope?.unsupportedFiles ?? null,
      parseErrors: meta.scope?.parseErrors ?? null,
      notChecked: meta.scope?.notChecked ?? null,
      toCheck: meta.scope?.toCheck ?? null,
      notes: meta.scope?.notes ?? [],
    },
    files: describeFolder(dir),
  };
  const parsed = manifestSchema.safeParse(manifest);
  if (!parsed.success)
    throw new StonekeepError(
      'CONFIG',
      'The manifest data is not valid (revision id, name or counts)',
    );
  return parsed.data;
}

/**
 * Sign the folder: writes `podpis-manifest.json` and `podpis-manifest.sig` into it. Refuses a
 * folder that is already signed; sign a fresh copy instead.
 */
export function signFolder(
  dir: string,
  options: { privateKey: KeyObject; meta: ManifestMeta },
): SignedFolder {
  const root = resolve(dir);
  if (SIGNATURE_FILES.some((f) => statOf(join(root, f))))
    throw new StonekeepError('SAFETY', 'The folder already holds a signature. Nothing was changed');
  const { privateKey } = options;
  if (privateKey.type !== 'private' || privateKey.asymmetricKeyType !== 'ed25519')
    throw new StonekeepError('CONFIG', 'The signing key must be an Ed25519 private key');
  const manifest = buildSignedManifest(root, options.meta);
  const { manifestSha256, fingerprint } = writeSignedManifest(root, manifest, privateKey);
  return { manifest, manifestSha256, fingerprint };
}

/**
 * Write `podpis-manifest.json` and its signature for a manifest that is already built. Lower level
 * than `signFolder`: the caller is responsible for the manifest matching the folder.
 */
export function writeSignedManifest(
  dir: string,
  manifest: SignedManifest,
  privateKey: KeyObject,
): { manifestSha256: string; fingerprint: string } {
  const root = resolve(dir);
  const bytes = canonicalJson(manifest);
  const publicKey = createPublicKey(privateKey);
  const fingerprint = publicKeyFingerprint(publicKey);
  const signature = {
    format: SIGNATURE_FORMAT,
    algorithm: 'ed25519' as const,
    keyFingerprint: fingerprint,
    publicKey: rawPublicKey(publicKey).toString('base64'),
    manifestSha256: sha256(bytes),
    signature: edSign(null, message(bytes), privateKey).toString('base64'),
  };
  try {
    writeFileSync(join(root, SIGNED_MANIFEST_FILENAME), bytes, { flag: 'wx' });
    writeFileSync(join(root, SIGNATURE_FILENAME), canonicalJson(signature), { flag: 'wx' });
  } catch (error) {
    throw new StonekeepError('IO', `Cannot write the signature files: ${errorMessage(error)}`);
  }
  return { manifestSha256: signature.manifestSha256, fingerprint };
}

// ---------------------------------------------------------------------------
// Verify

export type SignatureProblem =
  /** A listed file differs from the manifest. */
  | { code: 'changed_file'; path: string }
  | { code: 'missing_file'; path: string }
  /** A file or folder in the folder that the manifest does not list. */
  | { code: 'extra_file'; path: string }
  /** Signed by a key other than the trusted one. */
  | { code: 'other_key' }
  /** The manifest does not match its signature (altered, or the signature belongs to another manifest). */
  | { code: 'manifest_altered' }
  /** Missing, unreadable or not in the expected format; also a link or a path that leaves the folder. */
  | { code: 'malformed'; path?: string };

export interface SignatureVerification {
  ok: boolean;
  problems: SignatureProblem[];
  /** The manifest, only when its signature was valid for the trusted key. */
  manifest: SignedManifest | null;
  /** Fingerprint named in the signature file (not trusted by itself). */
  signedBy: string | null;
  limitsPl: readonly string[];
}

export interface VerifyTrust {
  /** The public key trusted in advance. */
  publicKey?: KeyObject | undefined;
  /** Or its fingerprint (64 hex digits): the key embedded in the signature file must match. */
  fingerprint?: string | undefined;
}

/** Exit-code order of severity: what the person must know first. */
const SEVERITY: Record<SignatureProblem['code'], number> = {
  malformed: 0,
  other_key: 1,
  manifest_altered: 2,
  changed_file: 3,
  missing_file: 4,
  extra_file: 5,
};
export const mostSevere = (problems: readonly SignatureProblem[]): SignatureProblem | undefined =>
  [...problems].sort((a, b) => SEVERITY[a.code] - SEVERITY[b.code])[0];

function readSmall(path: string, max: number): Buffer | undefined {
  const stat = statOf(path);
  if (!stat?.isFile() || stat.size > max) return undefined;
  return readFileSync(path);
}

/** Check a signed folder. Reads only inside it; follows no links; changes nothing. */
export function verifySignedFolder(dir: string, trust: VerifyTrust): SignatureVerification {
  const root = resolve(dir);
  const fail = (
    problems: SignatureProblem[],
    signedBy: string | null = null,
  ): SignatureVerification => ({
    ok: false,
    problems,
    manifest: null,
    signedBy,
    limitsPl: SIGNATURE_LIMITS_PL,
  });
  const given = trust.publicKey === undefined ? trust.fingerprint?.toLowerCase() : undefined;
  if (trust.publicKey === undefined && given === undefined)
    throw new StonekeepError('CONFIG', 'Give the trusted public key or its fingerprint');
  const trusted =
    trust.publicKey === undefined ? (given ?? '') : publicKeyFingerprint(trust.publicKey);
  if (!/^[0-9a-f]{64}$/.test(trusted))
    throw new StonekeepError('CONFIG', 'The fingerprint must have 64 hexadecimal digits');

  try {
    if (!statOf(root)?.isDirectory()) return fail([{ code: 'malformed' }]);
    const manifestBytes = readSmall(join(root, SIGNED_MANIFEST_FILENAME), MAX_MANIFEST_BYTES);
    const sigBytes = readSmall(join(root, SIGNATURE_FILENAME), MAX_SIGNATURE_BYTES);
    if (!manifestBytes) return fail([{ code: 'malformed', path: SIGNED_MANIFEST_FILENAME }]);
    if (!sigBytes) return fail([{ code: 'malformed', path: SIGNATURE_FILENAME }]);

    let sig: z.infer<typeof signatureSchema>;
    try {
      const parsed = signatureSchema.safeParse(
        JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(sigBytes)),
      );
      if (!parsed.success) throw new Error('shape');
      sig = parsed.data;
    } catch {
      return fail([{ code: 'malformed', path: SIGNATURE_FILENAME }]);
    }

    // The key: the one trusted in advance, or the embedded one when its fingerprint is the trusted one.
    let key: KeyObject;
    if (trust.publicKey !== undefined) key = trust.publicKey;
    else {
      const raw = Buffer.from(sig.publicKey, 'base64');
      if (sha256(raw) !== sig.keyFingerprint)
        return fail([{ code: 'malformed', path: SIGNATURE_FILENAME }], sig.keyFingerprint);
      key = createPublicKey({
        key: Buffer.concat([Buffer.from('302a300506032b6570032100', 'hex'), raw]),
        format: 'der',
        type: 'spki',
      });
    }
    if (sig.keyFingerprint !== trusted || publicKeyFingerprint(key) !== trusted)
      return fail([{ code: 'other_key' }], sig.keyFingerprint);
    if (
      sig.manifestSha256 !== sha256(manifestBytes) ||
      !edVerify(null, message(manifestBytes), key, Buffer.from(sig.signature, 'base64'))
    )
      return fail([{ code: 'manifest_altered' }], sig.keyFingerprint);

    // Authentic from here on. The bytes must also be the canonical form, so no other reading exists.
    let manifest: SignedManifest;
    try {
      const parsed = manifestSchema.safeParse(
        JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(manifestBytes)),
      );
      if (!parsed.success) throw new Error('shape');
      manifest = parsed.data;
      if (Buffer.compare(Buffer.from(canonicalJson(manifest)), manifestBytes) !== 0)
        throw new Error('not canonical');
    } catch {
      return fail([{ code: 'malformed', path: SIGNED_MANIFEST_FILENAME }], sig.keyFingerprint);
    }

    const problems = compareFolder(root, manifest);
    return {
      ok: problems.length === 0,
      problems,
      manifest,
      signedBy: sig.keyFingerprint,
      limitsPl: SIGNATURE_LIMITS_PL,
    };
  } catch (error) {
    if (error instanceof StonekeepError) throw error;
    throw new StonekeepError('IO', `Cannot read the report folder: ${errorMessage(error)}`);
  }
}

function compareFolder(root: string, manifest: SignedManifest): SignatureProblem[] {
  const problems: SignatureProblem[] = [];
  const found = listFolder(root);
  for (const [path, entry] of found)
    if (entry.kind === 'unsafe') problems.push({ code: 'malformed', path });

  const listed = new Set<string>();
  for (const file of manifest.files) {
    const { path } = file;
    // Nothing is opened for a path that could lead outside, or onto the signature itself.
    if (!isSafeRelativePath(path) || SIGNATURE_FILES.includes(path)) {
      problems.push({ code: 'malformed', path });
      continue;
    }
    if (listed.has(samePathKey(path))) {
      problems.push({ code: 'malformed', path });
      continue;
    }
    listed.add(samePathKey(path));
    const entry = found.get(path);
    if (entry?.kind === 'unsafe') continue; // reported above
    if (entry?.kind !== 'file') {
      problems.push({ code: 'missing_file', path });
      continue;
    }
    if (
      entry.size !== file.size ||
      sha256(readFileSync(join(root, ...path.split('/')))) !== file.sha256
    )
      problems.push({ code: 'changed_file', path });
  }
  const files = new Set(manifest.files.map((f) => f.path));
  const folders = new Set(
    manifest.files.flatMap((f) =>
      f.path
        .split('/')
        .slice(0, -1)
        .map((_, i, parts) => parts.slice(0, i + 1).join('/')),
    ),
  );
  for (const [path, { kind }] of found) {
    if (SIGNATURE_FILES.includes(path) || kind === 'unsafe') continue;
    if (kind === 'file' && !files.has(path)) problems.push({ code: 'extra_file', path });
    if (kind === 'folder' && !folders.has(path))
      problems.push({ code: 'extra_file', path: `${path}/` });
  }
  return problems;
}

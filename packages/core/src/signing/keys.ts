/**
 * Ed25519 keys through `node:crypto` only. The fingerprint is the SHA-256 of the raw 32-byte public
 * key, shown in groups of four so that it can be read aloud over the phone.
 */
import {
  createHash,
  createPrivateKey,
  createPublicKey,
  generateKeyPairSync,
  type KeyObject,
} from 'node:crypto';
import { StonekeepError } from '../errors.js';

export interface SigningKeyPair {
  /** PKCS#8 PEM, encrypted when a passphrase was given. Secret. */
  privateKeyPem: string;
  /** SPKI PEM. Public. */
  publicKeyPem: string;
  /** 64 lowercase hex digits. */
  fingerprint: string;
}

/** Raw 32 bytes of an Ed25519 public key. */
export function rawPublicKey(key: KeyObject): Buffer {
  if (key.type !== 'public' || key.asymmetricKeyType !== 'ed25519')
    throw new StonekeepError('CONFIG', 'The key is not an Ed25519 public key');
  return Buffer.from(key.export({ type: 'spki', format: 'der' })).subarray(-32);
}

export function publicKeyFingerprint(key: KeyObject): string {
  return createHash('sha256').update(rawPublicKey(key)).digest('hex');
}

/** `ab12 cd34 ...`, in upper case: sixteen groups of four digits. */
export function formatFingerprint(fingerprint: string): string {
  return (fingerprint.toUpperCase().match(/.{4}/g) ?? []).join(' ');
}

/** Accepts the grouped form, with spaces, colons or dashes, and an optional `SHA256:` prefix. */
export function normalizeFingerprint(text: string): string {
  const hex = text
    .trim()
    .replace(/^sha-?256[:=]?/i, '')
    .replace(/[\s:-]/g, '')
    .toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(hex))
    throw new StonekeepError('CONFIG', 'The fingerprint must have 64 hexadecimal digits');
  return hex;
}

export function generateSigningKeyPair(options: { passphrase?: string } = {}): SigningKeyPair {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  const pass = options.passphrase;
  const privateKeyPem = privateKey
    .export(
      pass === undefined || pass === ''
        ? { type: 'pkcs8', format: 'pem' }
        : { type: 'pkcs8', format: 'pem', cipher: 'aes-256-cbc', passphrase: pass },
    )
    .toString();
  return {
    privateKeyPem,
    publicKeyPem: publicKey.export({ type: 'spki', format: 'pem' }).toString(),
    fingerprint: publicKeyFingerprint(publicKey),
  };
}

/** Never quotes the file in the message: a damaged key file may still hold the secret. */
export function parsePrivateKey(pem: string, passphrase?: string): KeyObject {
  let key: KeyObject;
  try {
    key = createPrivateKey(
      passphrase === undefined || passphrase === '' ? pem : { key: pem, passphrase },
    );
  } catch {
    throw new StonekeepError(
      'CONFIG',
      'Cannot read the private key (wrong format, or the passphrase is missing or wrong)',
    );
  }
  if (key.asymmetricKeyType !== 'ed25519')
    throw new StonekeepError('CONFIG', 'The private key is not an Ed25519 key');
  return key;
}

export function parsePublicKey(pem: string): KeyObject {
  let key: KeyObject;
  try {
    // A private key file given by mistake must not be taken as the trusted key silently.
    if (/PRIVATE KEY/.test(pem)) throw new Error('private');
    key = createPublicKey(pem);
  } catch {
    throw new StonekeepError('CONFIG', 'Cannot read the public key (expected a PEM file)');
  }
  if (key.asymmetricKeyType !== 'ed25519')
    throw new StonekeepError('CONFIG', 'The public key is not an Ed25519 key');
  return key;
}

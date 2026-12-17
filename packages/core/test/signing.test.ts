/** Signed manifests: what is confirmed, and every way of breaking it. */
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash, createPublicKey, sign as edSign, type KeyObject } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  SIGNATURE_FILENAME,
  SIGNED_MANIFEST_FILENAME,
  buildSignedManifest,
  canonicalJson,
  formatFingerprint,
  generateSigningKeyPair,
  mostSevere,
  normalizeFingerprint,
  parsePrivateKey,
  parsePublicKey,
  signFolder,
  verifySignedFolder,
  writeKeyPair,
  writeSignedManifest,
  type SignatureProblem,
  type SigningKeyPair,
} from '../src/signing/index.js';

const BASE = 'a'.repeat(40);
const HEAD = 'b'.repeat(40);
let work: string;
let report: string;
let alice: SigningKeyPair;
let mallory: SigningKeyPair;

const META = {
  project: 'sklep-wisla',
  revisions: { base: BASE, head: HEAD },
  scope: {
    filesRead: 12,
    unsupportedFiles: 1,
    parseErrors: 0,
    notChecked: 2,
    toCheck: 3,
    notes: [],
  },
};
const sign = (dir: string, pair: SigningKeyPair = alice) =>
  signFolder(dir, { privateKey: parsePrivateKey(pair.privateKeyPem), meta: META });
const verify = (pair: SigningKeyPair = alice, dir = report) =>
  verifySignedFolder(dir, { publicKey: parsePublicKey(pair.publicKeyPem) });
const codes = (problems: SignatureProblem[]) => problems.map((p) => p.code);

beforeEach(() => {
  work = mkdtempSync(join(tmpdir(), 'stonekeep-podpis-'));
  report = join(work, 'raport');
  mkdirSync(join(report, 'podkatalog'), { recursive: true });
  writeFileSync(join(report, 'raport.html'), '<p>Raport</p>\n');
  writeFileSync(join(report, 'raport.json'), '{"a":1}\n');
  writeFileSync(join(report, 'podkatalog', 'zalacznik.txt'), 'załącznik\n');
  alice = generateSigningKeyPair();
  mallory = generateSigningKeyPair();
});
afterEach(() => rmSync(work, { recursive: true, force: true }));

describe('round trip', () => {
  it('signs and verifies, and the manifest carries revisions, scope and sums', () => {
    const done = sign(report);
    const r = verify();
    expect(r.ok).toBe(true);
    expect(r.problems).toEqual([]);
    expect(r.manifest?.revisions).toEqual({ base: BASE, head: HEAD });
    expect(r.manifest?.scope.unsupportedFiles).toBe(1);
    expect(r.manifest?.files.map((f) => f.path)).toEqual([
      'podkatalog/zalacznik.txt',
      'raport.html',
      'raport.json',
    ]);
    expect(done.fingerprint).toBe(alice.fingerprint);
    expect(r.limitsPl.join(' ')).toMatch(/zakres/i);
  });

  it('the manifest is canonical: sorted keys, LF, UTF-8, one final newline, no absolute path', () => {
    sign(report);
    const bytes = readFileSync(join(report, SIGNED_MANIFEST_FILENAME));
    const text = bytes.toString('utf8');
    expect(text.endsWith('}\n')).toBe(true);
    expect(text).not.toContain('\r');
    expect(Buffer.compare(Buffer.from(canonicalJson(JSON.parse(text))), bytes)).toBe(0);
    expect(text).not.toContain(work.replace(/\\/g, '/'));
    expect(text).not.toContain(work);
    expect(canonicalJson({ b: 1, a: [2, { d: null, c: 'ż' }] })).toEqual(
      canonicalJson({ a: [2, { c: 'ż', d: null }], b: 1 }),
    );
  });

  it('works with only the fingerprint trusted in advance', () => {
    sign(report);
    expect(verifySignedFolder(report, { fingerprint: alice.fingerprint }).ok).toBe(true);
    expect(verifySignedFolder(report, { fingerprint: mallory.fingerprint }).problems).toEqual([
      { code: 'other_key' },
    ]);
  });

  it('works with an encrypted private key, and a wrong passphrase leaks nothing', () => {
    const locked = generateSigningKeyPair({ passphrase: 'correct horse battery' });
    expect(locked.privateKeyPem).toContain('ENCRYPTED');
    signFolder(report, {
      privateKey: parsePrivateKey(locked.privateKeyPem, 'correct horse battery'),
      meta: META,
    });
    expect(verify(locked).ok).toBe(true);
    expect(() => parsePrivateKey(locked.privateKeyPem)).toThrow(/passphrase/);
    try {
      parsePrivateKey(locked.privateKeyPem, 'wrong passphrase');
    } catch (e) {
      expect((e as Error).message).not.toContain('wrong passphrase');
      expect((e as Error).message).not.toContain('BEGIN');
    }
    expect(parsePrivateKey(locked.privateKeyPem, 'correct horse battery').type).toBe('private');
  });

  it('refuses to sign twice, and refuses a bad revision id', () => {
    sign(report);
    expect(() => sign(report)).toThrow(/already/);
    const other = join(work, 'drugi');
    mkdirSync(other);
    writeFileSync(join(other, 'a.txt'), 'x');
    expect(() =>
      buildSignedManifest(other, { project: 'p', revisions: { head: 'HEAD~1' } }),
    ).toThrow(/not valid/);
  });
});

describe('negative: the folder changed', () => {
  it('one changed byte', () => {
    sign(report);
    const file = join(report, 'raport.html');
    const bytes = readFileSync(file);
    bytes[3] = (bytes[3] ?? 0) ^ 1;
    writeFileSync(file, bytes);
    const r = verify();
    expect(r.ok).toBe(false);
    expect(r.problems).toEqual([{ code: 'changed_file', path: 'raport.html' }]);
  });

  it('deleted file and added file', () => {
    sign(report);
    rmSync(join(report, 'raport.json'));
    writeFileSync(join(report, 'nowy.txt'), 'x');
    mkdirSync(join(report, 'pusty'));
    const r = verify();
    expect(r.ok).toBe(false);
    expect(r.problems).toContainEqual({ code: 'missing_file', path: 'raport.json' });
    expect(r.problems).toContainEqual({ code: 'extra_file', path: 'nowy.txt' });
    expect(r.problems).toContainEqual({ code: 'extra_file', path: 'pusty/' });
  });

  it('a replaced file of the same size is caught by the hash', () => {
    sign(report);
    writeFileSync(join(report, 'raport.json'), '{"a":2}\n');
    expect(codes(verify().problems)).toEqual(['changed_file']);
  });
});

describe('negative: manifest and signature', () => {
  it('manifest edited without a new signature', () => {
    sign(report);
    const file = join(report, SIGNED_MANIFEST_FILENAME);
    writeFileSync(file, readFileSync(file, 'utf8').replace('sklep-wisla', 'sklep-wislX'));
    expect(verify().problems).toEqual([{ code: 'manifest_altered' }]);
  });

  it('manifest edited and re-signed by another key: not the trusted key', () => {
    sign(report);
    writeFileSync(join(report, 'raport.html'), '<p>Podmieniony</p>\n');
    rmSync(join(report, SIGNED_MANIFEST_FILENAME));
    rmSync(join(report, SIGNATURE_FILENAME));
    sign(report, mallory); // the attacker's manifest fits the files perfectly
    expect(verify(mallory).ok).toBe(true); // for the attacker's own key
    const r = verify(alice);
    expect(r.ok).toBe(false);
    expect(r.problems).toEqual([{ code: 'other_key' }]);
    expect(r.manifest).toBeNull();
  });

  it('a signature that claims the trusted fingerprint but was made by another key', () => {
    sign(report);
    const sigFile = join(report, SIGNATURE_FILENAME);
    const sig = JSON.parse(readFileSync(sigFile, 'utf8')) as Record<string, string>;
    const other = join(work, 'obcy');
    mkdirSync(other);
    writeFileSync(join(other, 'a.txt'), 'x');
    sign(other, mallory);
    const foreign = JSON.parse(readFileSync(join(other, SIGNATURE_FILENAME), 'utf8')) as Record<
      string,
      string
    >;
    // keep Alice's identity fields, take Mallory's signature bytes
    writeFileSync(sigFile, canonicalJson({ ...sig, signature: foreign.signature }));
    expect(verify(alice).problems).toEqual([{ code: 'manifest_altered' }]);
  });

  it('signature file from another manifest', () => {
    sign(report);
    const other = join(work, 'inny-raport');
    mkdirSync(other);
    writeFileSync(join(other, 'raport.html'), 'inny');
    sign(other, alice); // same key, different manifest
    writeFileSync(join(report, SIGNATURE_FILENAME), readFileSync(join(other, SIGNATURE_FILENAME)));
    expect(verify().problems).toEqual([{ code: 'manifest_altered' }]);
  });

  it('the pair of files swapped for another report signed by the same key does not hide an extra or changed file', () => {
    sign(report);
    const other = join(work, 'inny-raport');
    mkdirSync(other);
    writeFileSync(join(other, 'raport.html'), 'inny');
    sign(other, alice);
    for (const f of [SIGNED_MANIFEST_FILENAME, SIGNATURE_FILENAME])
      writeFileSync(join(report, f), readFileSync(join(other, f)));
    const r = verify();
    expect(r.ok).toBe(false);
    expect(codes(r.problems)).toContain('changed_file');
    expect(codes(r.problems)).toContain('extra_file');
  });

  it('missing, empty and garbled signature files are malformed', () => {
    sign(report);
    const sigFile = join(report, SIGNATURE_FILENAME);
    const good = readFileSync(sigFile);
    writeFileSync(sigFile, '{"format":"x"}');
    expect(codes(verify().problems)).toEqual(['malformed']);
    writeFileSync(sigFile, Buffer.from([0xff, 0xfe, 0x00]));
    expect(codes(verify().problems)).toEqual(['malformed']);
    rmSync(sigFile);
    expect(verify().problems).toEqual([{ code: 'malformed', path: SIGNATURE_FILENAME }]);
    writeFileSync(sigFile, good);
    rmSync(join(report, SIGNED_MANIFEST_FILENAME));
    expect(verify().problems).toEqual([{ code: 'malformed', path: SIGNED_MANIFEST_FILENAME }]);
    expect(
      verifySignedFolder(join(work, 'nie-ma'), { fingerprint: alice.fingerprint }).problems,
    ).toEqual([{ code: 'malformed' }]);
  });

  it('a validly signed manifest that is not in canonical form is malformed', () => {
    sign(report);
    const m = JSON.parse(readFileSync(join(report, SIGNED_MANIFEST_FILENAME), 'utf8')) as object;
    rmSync(join(report, SIGNED_MANIFEST_FILENAME));
    rmSync(join(report, SIGNATURE_FILENAME));
    // Same content, compact: signed correctly, but not the canonical bytes.
    writeSignedAs(report, JSON.stringify(m), alice);
    expect(codes(verify().problems)).toEqual(['malformed']);
  });
});

/** Sign arbitrary manifest bytes the way `writeSignedManifest` does, for hostile input. */
function writeSignedAs(dir: string, text: string, pair: SigningKeyPair): void {
  // The manifest object is only a vehicle: replace its file with `text` and sign over that.
  const tmp = join(work, 'zastepczy');
  mkdirSync(tmp, { recursive: true });
  writeFileSync(join(tmp, 'x'), 'x');
  const key = parsePrivateKey(pair.privateKeyPem);
  writeSignedManifest(tmp, buildSignedManifest(tmp, META), key);
  rmSync(join(tmp, SIGNED_MANIFEST_FILENAME));
  rmSync(join(tmp, SIGNATURE_FILENAME));
  // Build the signature by hand over the given bytes.
  const sig = signRaw(text, key);
  writeFileSync(join(dir, SIGNED_MANIFEST_FILENAME), text);
  writeFileSync(join(dir, SIGNATURE_FILENAME), sig);
  rmSync(tmp, { recursive: true, force: true });
}

function signRaw(text: string, key: KeyObject): Buffer {
  const bytes = Buffer.from(text, 'utf8');
  const pub = createPublicKey(key);
  const raw = Buffer.from(pub.export({ type: 'spki', format: 'der' })).subarray(-32);
  const fingerprint = createHash('sha256').update(raw).digest('hex');
  return Buffer.from(
    canonicalJson({
      format: 'stonekeep-signature',
      algorithm: 'ed25519',
      keyFingerprint: fingerprint,
      publicKey: raw.toString('base64'),
      manifestSha256: createHash('sha256').update(bytes).digest('hex'),
      signature: edSign(
        null,
        Buffer.concat([Buffer.from('STONEKEEP-SIGNED-MANIFEST-V1\n'), bytes]),
        key,
      ).toString('base64'),
    }),
  );
}

describe('negative: paths that leave the folder', () => {
  const hostile = [
    '../poza.txt',
    '..',
    '/etc/passwd',
    'C:/Windows/win.ini',
    'a\\..\\..\\poza.txt',
    'a/../../poza.txt',
    './raport.html',
    'raport.html/',
    'con.txt',
    'raport.html:ukryty',
    'podpis-manifest.sig',
  ];
  for (const path of hostile) {
    it(`a signed manifest naming ${JSON.stringify(path)} is refused and nothing outside is opened`, () => {
      writeFileSync(join(work, 'poza.txt'), 'x');
      const manifest = buildSignedManifest(report, META);
      manifest.files.push({
        path,
        size: 1,
        sha256: createHash('sha256').update('x').digest('hex'),
      });
      writeSignedManifest(report, manifest, parsePrivateKey(alice.privateKeyPem));
      const r = verify();
      expect(r.ok).toBe(false);
      expect(r.problems).toContainEqual({ code: 'malformed', path });
    });
  }

  it('refuses to sign a folder with a link in it, and notices one added later', () => {
    const outside = join(work, 'sekret.txt');
    writeFileSync(outside, 'sekret');
    try {
      symlinkSync(outside, join(report, 'link.txt'));
    } catch {
      return; // no right to make links on this system
    }
    expect(() => sign(report)).toThrow(/link/);
    rmSync(join(report, 'link.txt'));
    sign(report);
    symlinkSync(outside, join(report, 'link.txt'));
    const r = verify();
    expect(r.ok).toBe(false);
    expect(r.problems).toContainEqual({ code: 'malformed', path: 'link.txt' });
  });

  it('a junction or directory link to a folder outside is refused at signing and noticed later', () => {
    const outside = join(work, 'poza-folder');
    mkdirSync(outside);
    writeFileSync(join(outside, 'sekret.txt'), 'sekret');
    const link = join(report, 'skrot');
    try {
      symlinkSync(outside, link, process.platform === 'win32' ? 'junction' : 'dir');
    } catch {
      throw new Error('this system cannot make a directory link: the test cannot run');
    }
    expect(() => sign(report)).toThrow(/link/);
    rmSync(link);
    sign(report);
    symlinkSync(outside, link, process.platform === 'win32' ? 'junction' : 'dir');
    const r = verify();
    expect(r.ok).toBe(false);
    expect(r.problems).toContainEqual({ code: 'malformed', path: 'skrot' });
    expect(JSON.stringify(r)).not.toContain('sekret');
  });

  it('refuses names that differ only by case', () => {
    writeFileSync(join(report, 'Raport.HTML'), 'x');
    if (readdirSync(report).filter((n) => n.toLowerCase() === 'raport.html').length < 2) return; // case-insensitive file system
    expect(() => sign(report)).toThrow(/letter case/);
  });
});

describe('keys', () => {
  it('fingerprint is the SHA-256 of the raw public key, shown in sixteen groups of four', () => {
    const raw = Buffer.from(
      createPublicKey(alice.publicKeyPem).export({ type: 'spki', format: 'der' }),
    ).subarray(-32);
    expect(alice.fingerprint).toBe(createHash('sha256').update(raw).digest('hex'));
    const shown = formatFingerprint(alice.fingerprint);
    expect(shown.split(' ')).toHaveLength(16);
    expect(shown.split(' ').every((g) => g.length === 4)).toBe(true);
    expect(normalizeFingerprint(shown)).toBe(alice.fingerprint);
    expect(normalizeFingerprint(`SHA256:${alice.fingerprint.toUpperCase()}`)).toBe(
      alice.fingerprint,
    );
    expect(() => normalizeFingerprint('abcd')).toThrow();
  });

  it('a private key given as the trusted public key is refused', () => {
    expect(() => parsePublicKey(alice.privateKeyPem)).toThrow(/public key/);
    expect(() => parsePublicKey('nonsense')).toThrow(/public key/);
  });

  it('never writes the private key inside a git working tree by default', () => {
    const repo = join(work, 'projekt');
    mkdirSync(join(repo, '.git'), { recursive: true });
    mkdirSync(join(repo, 'src'));
    expect(() => writeKeyPair(join(repo, 'src', 'klucz'), alice)).toThrow(/git/);
    expect(existsSync(join(repo, 'src', 'klucz'))).toBe(false);
    expect(existsSync(join(repo, 'src', 'klucz.pub'))).toBe(false);
    // a worktree has a `.git` file
    const wt = join(work, 'wt');
    mkdirSync(wt);
    writeFileSync(join(wt, '.git'), 'gitdir: ../x\n');
    expect(() => writeKeyPair(join(wt, 'klucz'), alice)).toThrow(/git/);
    const forced = writeKeyPair(join(repo, 'klucz'), alice, { force: true });
    expect(forced.insideRepository).toBe(true);
  });

  it('writes outside a repository with owner-only permissions, and never overwrites', () => {
    const file = join(work, 'klucze', 'moj');
    const w = writeKeyPair(file, alice);
    expect(w.insideRepository).toBe(false);
    expect(readFileSync(file, 'utf8')).toBe(alice.privateKeyPem);
    expect(readFileSync(`${file}.pub`, 'utf8')).toBe(alice.publicKeyPem);
    if (process.platform !== 'win32') expect(statSync(file).mode & 0o077).toBe(0);
    expect(() => writeKeyPair(file, mallory)).toThrow(/already exists/);
    expect(readFileSync(file, 'utf8')).toBe(alice.privateKeyPem);
    chmodSync(file, 0o600);
  });

  it('writes nothing when only the public file is already there', () => {
    const file = join(work, 'k2', 'moj');
    mkdirSync(join(work, 'k2'));
    writeFileSync(`${file}.pub`, 'cudze');
    expect(() => writeKeyPair(file, alice)).toThrow(/already exists/);
    expect(existsSync(file)).toBe(false);
  });
});

describe('severity', () => {
  it('names the most serious problem first', () => {
    expect(
      mostSevere([
        { code: 'extra_file', path: 'a' },
        { code: 'changed_file', path: 'b' },
        { code: 'other_key' },
      ])?.code,
    ).toBe('other_key');
    expect(mostSevere([])).toBeUndefined();
  });
});

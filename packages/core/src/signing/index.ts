/** Signed manifests for report folders. Import as `@stonekeep/core/signing`. */
export { canonicalJson } from './canonical.js';
export {
  formatFingerprint,
  generateSigningKeyPair,
  normalizeFingerprint,
  parsePrivateKey,
  parsePublicKey,
  publicKeyFingerprint,
  type SigningKeyPair,
} from './keys.js';
export { SIGNATURE_FILENAME, SIGNATURE_FILES, SIGNED_MANIFEST_FILENAME } from './names.js';
export { isInsideGitWorkingTree, writeKeyPair, type WrittenKeyPair } from './keyfile.js';
export {
  SIGNATURE_LIMITS_PL,
  buildSignedManifest,
  describeFolder,
  isSafeRelativePath,
  mostSevere,
  signFolder,
  verifySignedFolder,
  writeSignedManifest,
  type ManifestMeta,
  type SignatureProblem,
  type SignatureVerification,
  type SignedFolder,
  type SignedManifest,
  type VerifyTrust,
} from './signed-manifest.js';
export { rulesIdentity, type RulesIdentity } from './rules-identity.js';

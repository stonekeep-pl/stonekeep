/** Names of the signature files. No imports here: the report code, which also runs in the browser, needs them. */
export const SIGNED_MANIFEST_FILENAME = 'podpis-manifest.json';
export const SIGNATURE_FILENAME = 'podpis-manifest.sig';
/** Files that belong to the signature itself and are not listed in the manifest. */
export const SIGNATURE_FILES: readonly string[] = [SIGNED_MANIFEST_FILENAME, SIGNATURE_FILENAME];

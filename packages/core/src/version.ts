/** Package version, embedded in export manifests. */
export const VERSION = '0.10.0';

/**
 * True only in the pilot kit, where `tools/pilot-kit/zrob.mjs` writes it into the packed file. The
 * program then changes no database and makes no copy of data; it reads the project and shows plans.
 */
export const PILOT: boolean = false;

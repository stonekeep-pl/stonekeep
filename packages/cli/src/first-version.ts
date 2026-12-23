import { VERSION } from '@stonekeep/core/scan';

/**
 * Commands of the published 0.9.0 (tag v0.9.0). Every other one comes with the next version: `npx`
 * fetches exactly the version that a command names, and 0.9.0 answers `pr` with "Unknown option".
 */
const IN_0_9_0: ReadonlySet<string> = new Set([
  ...['scan', 'check', 'init', 'porady', 'advise', 'dokumenty', 'documents', 'ropa', 'breach'],
  ...['setup', 'skill', 'discover', 'export', 'delete', 'mask', 'evidence'],
]);
/** The first version with the commands that 0.9.0 does not have. */
export const NEXT_RELEASE = '0.10.0';

const isNewer = (a: string, b: string): boolean => {
  const [x = [], y = []] = [a, b].map((v) => v.split(/[.-]/).slice(0, 3).map(Number));
  for (let i = 0; i < 3; i++) if ((x[i] ?? 0) !== (y[i] ?? 0)) return (x[i] ?? 0) > (y[i] ?? 0);
  return false;
};

/** The version a command has to name: this one, unless it is older than the first one with the command. */
export function versionFor(command: string, version: string = VERSION): string {
  return IN_0_9_0.has(command) || !isNewer(NEXT_RELEASE, version) ? version : NEXT_RELEASE;
}

/** True when a command names a version that is newer than this program, which may not be published yet. */
export const aheadOf = (command: string, version: string = VERSION): boolean =>
  versionFor(command, version) !== version;

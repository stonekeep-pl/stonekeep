/** The version to compare with: a folder, or a commit of the repository read without a checkout. */
import { mkdirSync, statSync, writeFileSync } from 'node:fs';
import { dirname, resolve, sep } from 'node:path';
import { unzipSync } from 'fflate';
import { StonekeepError } from '../../errors.js';
import { makeTemporary, removeTemporary } from '../../temp-folders.js';
import { assertRef, failed, git } from '../../review-base.js';

/** Only what the analysis opens; images and the like stay in the repository. */
const NEEDED = /\.(?:[cm]?[jt]sx?|php|phtml|inc|pyw?|json)$/i;

export interface BaseVersion {
  dir: string;
  /** Removes the temporary copy; does nothing for a folder. */
  close(): void;
}

/** `base` is tried as a folder first (relative to `cwd`), then as a git ref of `root`. */
export function openBase(root: string, base: string, cwd: string): BaseVersion {
  const folder = resolve(cwd, base);
  if (statSync(folder, { throwIfNoEntry: false })?.isDirectory() === true)
    return { dir: folder, close: () => undefined };
  assertRef(base);
  // run in a subfolder of the repository, `git archive` gives that subfolder
  const zip = git(root, ['archive', '--format=zip', `${base}^{commit}`]);
  if (failed(zip))
    throw new StonekeepError(
      'IO',
      `"${base}" is neither a folder nor a version that git can read here. In CI fetch it first, e.g. "fetch-depth: 0"`,
    );
  const dir = makeTemporary('stonekeep-base-');
  const close = (): void => removeTemporary(dir);
  try {
    const files = unzipSync(zip, { filter: (f) => NEEDED.test(f.name) });
    for (const [name, bytes] of Object.entries(files)) {
      const path = resolve(dir, name);
      if (!path.startsWith(dir + sep)) continue;
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, bytes);
    }
  } catch (error) {
    close();
    throw error;
  }
  return { dir, close };
}

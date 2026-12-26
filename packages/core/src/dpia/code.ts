/**
 * A fingerprint of the code of a project, so that a report of `stonekeep flows` can say which state of
 * the code it read, and `stonekeep dpia` can tell whether that is still the code of today.
 *
 * Hashes only: of each path and of each text, joined into one digest. No path and no line of code
 * leaves the project in it.
 */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { listFiles } from '../files.js';
import { isAnalysedCode, skippedKind } from '../flows/paths/files.js';
import type { CodePrint } from './facts.js';

const sha = (value: string | Buffer): string => createHash('sha256').update(value).digest('hex');

/** The same folders and files for the report and for the check: code that the analysis of paths reads. */
export function codePrint(root: string, exclude: readonly string[] = []): CodePrint {
  const files = listFiles(root, exclude, () => undefined).filter(
    (file) => isAnalysedCode(file) && skippedKind(file) === undefined,
  );
  const all = createHash('sha256');
  let read = 0;
  for (const file of files) {
    let text: Buffer;
    try {
      text = readFileSync(join(root, file));
    } catch {
      // a file that cannot be read counts by its path: it coming back changes the digest
      all.update(`${sha(file)} -\n`);
      continue;
    }
    read += 1;
    all.update(`${sha(file)} ${sha(text)}\n`);
  }
  return { algorithm: 'sha256', files: read, digest: all.digest('hex') };
}

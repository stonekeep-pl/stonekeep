/**
 * Writing a result that a command was asked to keep (`--zapisz`, `--out`).
 *
 * A folder that is missing is made, but only inside the project: `stonekeep pr --zapisz
 * json=stonekeep-przeglady/2026-12-01.json` is the command the statistics page prints, and on its first run
 * the folder is not there. Outside the project a missing folder is more likely a mistyped path than a wish,
 * so it is said and nothing is made.
 */
import { existsSync, mkdirSync, realpathSync, statSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, relative, resolve } from 'node:path';

const real = (path: string): string => {
  try {
    return realpathSync(path);
  } catch {
    return resolve(path);
  }
};

/** The nearest folder above `path` that exists. */
function standingAbove(path: string): string {
  let dir = dirname(resolve(path));
  while (!existsSync(dir) && dirname(dir) !== dir) dir = dirname(dir);
  return dir;
}

/** Why the file cannot be written there, in Polish, or nothing. Makes nothing. */
export function resultProblem(root: string, path: string): string | undefined {
  const dir = dirname(resolve(path));
  if (existsSync(dir))
    return statSync(dir).isDirectory()
      ? undefined
      : `${dir} nie jest folderem, więc nie da się w nim zapisać pliku`;
  // through a link the folder could land outside the project: the part that exists decides
  const inside = (from: string, to: string): boolean => {
    const rel = relative(from, to);
    return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel));
  };
  const above = standingAbove(path);
  if (
    inside(resolve(root), dir) &&
    inside(real(root), real(above)) &&
    statSync(above).isDirectory()
  )
    return undefined;
  return `nie ma folderu ${dir}. Program zakłada brakujący folder tylko wewnątrz projektu (${resolve(root)}); załóż ten folder albo podaj inną ścieżkę`;
}

/** Write the file, making its folder where `resultProblem` allows that. Throws what `resultProblem` says. */
export function saveResult(root: string, path: string, data: string | Uint8Array): void {
  const problem = resultProblem(root, path);
  if (problem !== undefined) throw new Error(problem);
  mkdirSync(dirname(resolve(path)), { recursive: true });
  writeFileSync(path, data);
}

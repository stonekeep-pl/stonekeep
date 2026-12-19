// A path from a URL, resolved and kept inside the folder that is served: "..", encoded "..%2f" and absolute paths give null.
import { readFileSync } from 'node:fs';
import { resolve, sep } from 'node:path';

export function wDrzewie(korzen, adres) {
  const root = resolve(korzen);
  let rel;
  try {
    rel = decodeURIComponent(adres.split(/[?#]/)[0]);
  } catch {
    return null;
  }
  if (rel.includes('\0')) return null;
  const p = resolve(root, '.' + (rel.startsWith('/') ? rel : '/' + rel));
  return p === root || p.startsWith(root + sep) ? p : null;
}

/** The bytes of the file, or null when the path leaves the folder or there is no such file. */
export function czytajPlik(korzen, adres) {
  const p = wDrzewie(korzen, adres);
  if (!p) return null;
  try {
    return readFileSync(p);
  } catch {
    return null;
  }
}

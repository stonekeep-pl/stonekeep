// Stands in for node:path: POSIX paths only.
export const sep = '/';
export const isAbsolute = (p) => p.startsWith('/');
export function normalize(p) {
  const out = [];
  for (const c of p.split('/')) {
    if (c === '' || c === '.') continue;
    if (c === '..' && out.length > 0 && out.at(-1) !== '..') out.pop();
    else if (c !== '..' || !isAbsolute(p)) out.push(c);
  }
  return (isAbsolute(p) ? '/' : '') + out.join('/') || '.';
}
export const join = (...a) => normalize(a.filter((x) => x !== '').join('/'));
export const resolve = (...a) =>
  normalize(a.reduce((x, y) => (isAbsolute(y) ? y : `${x}/${y}`), '/'));
export const basename = (p) => p.split('/').pop() ?? '';
export const dirname = (p) => p.split('/').slice(0, -1).join('/') || (isAbsolute(p) ? '/' : '.');
export const relative = (od, p) =>
  p === od ? '' : p.startsWith(`${od}/`) ? p.slice(od.length + 1) : p;
export const posix = { join, normalize, dirname, basename };

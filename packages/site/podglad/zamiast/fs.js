// Stands in for node:fs in the page: the files a person picked, in memory. There is no other disk.
import reguly from '../../../core/rules/default-rules.json';
import { rozpakuj } from './zasady.js';

const pliki = new Map();
const REGULY = '/reguly/default-rules.json';
const norma = (p) =>
  p instanceof URL ? REGULY : String(p).replace(/\\/g, '/').replace(/\/+$/, '');

export function napelnij(korzen, lista) {
  pliki.clear();
  pliki.set(
    REGULY,
    globalThis.Buffer.from(new TextEncoder().encode(JSON.stringify(rozpakuj(reguly)))),
  );
  for (const { path, bytes } of lista)
    pliki.set(`${korzen}/${path}`, globalThis.Buffer.from(bytes));
}
export const tresci = () => pliki.values();

const brak = (p) => Object.assign(new Error(`ENOENT: ${p}`), { code: 'ENOENT' });
const folder = (p) => [...pliki.keys()].some((k) => k.startsWith(`${p}/`));
const opis = (p) => {
  const b = pliki.get(p);
  if (b) return { size: b.length, isFile: () => true, isDirectory: () => false };
  return folder(p) ? { size: 0, isFile: () => false, isDirectory: () => true } : undefined;
};

export const existsSync = (p) => opis(norma(p)) !== undefined;
export function statSync(p) {
  const s = opis(norma(p));
  if (!s) throw brak(norma(p));
  return s;
}
export const lstatSync = (p, o) => {
  const s = opis(norma(p));
  if (!s && o?.throwIfNoEntry !== false) throw brak(norma(p));
  return s;
};
export function readFileSync(p, jak) {
  const b = pliki.get(norma(p));
  if (!b) throw brak(norma(p));
  return jak ? b.toString('utf8') : b;
}
export function readdirSync(p, o) {
  const pre = `${norma(p)}/`;
  const wpisy = new Map();
  for (const k of pliki.keys()) {
    if (!k.startsWith(pre)) continue;
    const [nazwa, ...dalej] = k.slice(pre.length).split('/');
    wpisy.set(nazwa, dalej.length > 0);
  }
  if (!o?.withFileTypes) return [...wpisy.keys()];
  return [...wpisy].map(([name, dir]) => ({
    name,
    isFile: () => !dir,
    isDirectory: () => dir,
    isSymbolicLink: () => false,
  }));
}
const tylkoOdczyt = () => {
  throw new Error('read only');
};
export const writeFileSync = tylkoOdczyt;
export const mkdirSync = tylkoOdczyt;
export const renameSync = tylkoOdczyt;
export const rmSync = tylkoOdczyt;
export const rmdirSync = tylkoOdczyt;
export const realpathSync = (p) => p;

// The beginning of a file that is too large: a descriptor is the path itself, read from memory.
const otwarte = new Map();
let nastepny = 3;
export function openSync(p) {
  const b = pliki.get(norma(p));
  if (!b) throw brak(norma(p));
  const fd = nastepny++;
  otwarte.set(fd, b);
  return fd;
}
export function readSync(fd, bufor, od, ile, pozycja) {
  const b = otwarte.get(fd);
  if (!b) return 0;
  const kawalek = b.subarray(pozycja ?? 0, (pozycja ?? 0) + ile);
  bufor.set(kawalek, od);
  return kawalek.length;
}
export const closeSync = (fd) => void otwarte.delete(fd);

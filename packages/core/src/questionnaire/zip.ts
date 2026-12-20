import { crc32, inflateRawSync } from 'node:zlib';
import { zipSync } from 'fflate';
import { StonekeepError } from '../errors.js';

/** Limits against files that unpack into far more than they weigh (zip bombs). */
export const ZIP_LIMITS = {
  /** Size of the archive itself. */
  fileBytes: 10 * 1024 * 1024,
  entries: 500,
  /** One unpacked part. */
  entryBytes: 20 * 1024 * 1024,
  /** All unpacked parts together. */
  totalBytes: 50 * 1024 * 1024,
  /** A part bigger than 1 MiB that unpacks to more than this many times its packed size. */
  ratio: 100,
} as const;

export interface ZipEntry {
  name: string;
  data: Uint8Array;
}

const refuse = (why: string): never => {
  throw new StonekeepError('CONFIG', `Plik ZIP/XLSX został odrzucony: ${why}.`);
};

const u16 = (b: Uint8Array, at: number) => (b[at] as number) | ((b[at + 1] as number) << 8);
const u32 = (b: Uint8Array, at: number) =>
  ((b[at] as number) |
    ((b[at + 1] as number) << 8) |
    ((b[at + 2] as number) << 16) |
    ((b[at + 3] as number) << 24)) >>>
  0;

/** A name that stays inside the folder it is unpacked to; nothing is unpacked to disk here anyway. */
export function isSafeEntryName(name: string): boolean {
  return (
    name.length > 0 &&
    name.length <= 260 &&
    !name.startsWith('/') &&
    !name.includes('\\') &&
    !name.includes('\0') &&
    !/^[A-Za-z]:/.test(name) &&
    !name.split('/').some((part) => part === '..')
  );
}

/**
 * Read a ZIP archive held in memory, with limits. Reads the central directory, refuses encrypted,
 * ZIP64 and multi-disk archives, unsafe names and duplicates, and unpacks every part with a ceiling
 * on its output, so a lying header cannot make the unpacking larger than the limit.
 */
export function readZip(bytes: Uint8Array, limits: typeof ZIP_LIMITS = ZIP_LIMITS): ZipEntry[] {
  if (bytes.length > limits.fileBytes) refuse('plik jest za duży');
  let eocd = -1;
  for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 22 - 65_535); i -= 1) {
    if (u32(bytes, i) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) return refuse('to nie jest archiwum ZIP');
  const count = u16(bytes, eocd + 10);
  const dirSize = u32(bytes, eocd + 12);
  const dirAt = u32(bytes, eocd + 16);
  if (u16(bytes, eocd + 4) !== 0 || u16(bytes, eocd + 6) !== 0) refuse('archiwum wielodyskowe');
  if (count === 0xffff || dirSize === 0xffffffff || dirAt === 0xffffffff)
    refuse('archiwum ZIP64 nie jest obsługiwane');
  if (count > limits.entries) refuse('za dużo części w archiwum');
  if (dirAt + dirSize > eocd) refuse('uszkodzony katalog archiwum');

  const out: ZipEntry[] = [];
  const seen = new Set<string>();
  let total = 0;
  let at = dirAt;
  for (let n = 0; n < count; n += 1) {
    if (at + 46 > bytes.length || u32(bytes, at) !== 0x02014b50)
      return refuse('uszkodzony katalog archiwum');
    const flags = u16(bytes, at + 8);
    const method = u16(bytes, at + 10);
    const packed = u32(bytes, at + 20);
    const size = u32(bytes, at + 24);
    const nameLen = u16(bytes, at + 28);
    const extraLen = u16(bytes, at + 30);
    const commentLen = u16(bytes, at + 32);
    const local = u32(bytes, at + 42);
    const crc = u32(bytes, at + 16);
    const name = new TextDecoder('utf-8').decode(bytes.subarray(at + 46, at + 46 + nameLen));
    at += 46 + nameLen + extraLen + commentLen;

    if (flags & 1) refuse('część jest zaszyfrowana');
    if (!isSafeEntryName(name)) refuse('niebezpieczna nazwa części');
    if (seen.has(name)) refuse('powtórzona nazwa części');
    seen.add(name);
    if (name.endsWith('/')) continue;
    if (packed === 0xffffffff || size === 0xffffffff) refuse('archiwum ZIP64 nie jest obsługiwane');
    if (size > limits.entryBytes) refuse('część rozpakowuje się do zbyt dużego rozmiaru');
    if (size > 1024 * 1024 && size / Math.max(packed, 1) > limits.ratio)
      refuse('podejrzanie duży stopień kompresji');
    total += size;
    if (total > limits.totalBytes) refuse('archiwum rozpakowuje się do zbyt dużego rozmiaru');

    if (local + 30 > bytes.length || u32(bytes, local) !== 0x04034b50) refuse('uszkodzona część');
    const dataAt = local + 30 + u16(bytes, local + 26) + u16(bytes, local + 28);
    if (dataAt + packed > bytes.length) refuse('uszkodzona część');
    const raw = bytes.subarray(dataAt, dataAt + packed);
    let data: Uint8Array;
    if (method === 0) {
      data = raw;
    } else if (method === 8) {
      try {
        // a ceiling on the real output, whatever the header claims
        data = inflateRawSync(raw, { maxOutputLength: Math.max(size, 1) });
      } catch {
        return refuse('część nie rozpakowuje się do zadeklarowanego rozmiaru');
      }
    } else return refuse('nieobsługiwana metoda kompresji');
    if (data.length !== size) refuse('rozmiar części nie zgadza się z nagłówkiem');
    if (crc32(data) !== crc) refuse('suma kontrolna części nie zgadza się');
    out.push({ name, data: new Uint8Array(data) });
  }
  return out;
}

/** Write an archive. The time stamp is fixed, so the same parts give the same bytes. */
export function writeZip(entries: readonly ZipEntry[]): Uint8Array {
  const files: Record<string, [Uint8Array, { level: 6; mtime: Date }]> = {};
  // a local date on purpose: fflate writes the local clock, so a UTC date would give other bytes in other time zones
  const mtime = new Date(2020, 0, 1);
  for (const e of [...entries].sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0)))
    files[e.name] = [e.data, { level: 6, mtime }];
  return zipSync(files);
}

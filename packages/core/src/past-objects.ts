/**
 * Commits, trees and files of a history, read once and kept in memory for one run.
 *
 * A command that goes through a history asks git the same kind of question for every commit: is this
 * file in that commit, what is in it, which files does the commit hold. Each question starts git, and on
 * Windows a start costs more than the answer. Here the objects are read in a few starts of
 * `git cat-file --batch` for the whole history, and the questions are then answered from memory, byte
 * for byte as git prints them. A question that cannot be answered so (an object that was not read, a
 * path with a pattern) is not answered here at all: the caller asks git.
 *
 * Objects of git never change, so nothing here can go stale within a run. Nothing is written anywhere.
 */

export type Ask = (args: readonly string[], input: string) => Buffer | undefined;

interface Entry {
  mode: string;
  name: string;
  oid: string;
}

export interface PastObjects {
  commits: Map<string, { tree: string; parents: string[] }>;
  trees: Map<string, Entry[]>;
  sizes: Map<string, number>;
  blobs: Map<string, Buffer>;
}

/** A file larger than this is left to git, as are all files past the sum. */
const MAX_BLOB_BYTES = 512 * 1024;
const MAX_ALL_BYTES = 160 * 1024 * 1024;
const MAX_TREES = 300_000;
/** What one start of git gives back at most; the limit of a start is higher. */
const CHUNK_BYTES = 24 * 1024 * 1024;
const CHUNK_IDS = 20_000;
/** Pictures, fonts and archives are read by no part of the program. */
const NEVER_READ =
  /\.(?:png|jpe?g|gif|webp|avif|ico|bmp|pdf|zip|gz|tgz|bz2|7z|rar|woff2?|ttf|otf|eot|mp[34]|mov|webm|wav|ogg|exe|dll|so|dylib|bin|jar|class|pyc|wasm|sqlite|db)$/i;

const OID = /^[0-9a-f]{40}(?:[0-9a-f]{24})?$/;
const typeOf = (mode: string): string =>
  mode === '040000' ? 'tree' : mode === '160000' ? 'commit' : 'blob';

/** The answers of `cat-file --batch` for these ids, in their order; undefined where one is missing. */
function batch(
  ask: Ask,
  ids: readonly string[],
  type: string,
  sizeOf?: (id: string) => number,
): Map<string, Buffer> | undefined {
  const out = new Map<string, Buffer>();
  let from = 0;
  while (from < ids.length) {
    let to = from;
    let bytes = 0;
    while (to < ids.length && to - from < CHUNK_IDS && bytes < CHUNK_BYTES) {
      bytes += sizeOf?.(ids[to] ?? '') ?? 2048;
      to++;
    }
    const part = ids.slice(from, to);
    const answer = ask(['cat-file', '--batch'], part.map((id) => `${id}\n`).join(''));
    if (answer === undefined) return undefined;
    let at = 0;
    for (const id of part) {
      const end = answer.indexOf(10, at);
      if (end < 0) return undefined;
      const m = /^([0-9a-f]+) (\w+) (\d+)$/.exec(answer.subarray(at, end).toString('latin1'));
      if (m === null || m[1] !== id || m[2] !== type) return undefined;
      const size = Number(m[3]);
      at = end + 1;
      if (at + size > answer.length) return undefined;
      out.set(id, answer.subarray(at, at + size));
      at += size + 1;
    }
    from = to;
  }
  return out;
}

function entriesOf(tree: Buffer, idBytes: number): Entry[] | undefined {
  const entries: Entry[] = [];
  let at = 0;
  while (at < tree.length) {
    const space = tree.indexOf(32, at);
    const zero = space < 0 ? -1 : tree.indexOf(0, space);
    if (space < 0 || zero < 0 || zero + 1 + idBytes > tree.length) return undefined;
    const raw = tree.subarray(space + 1, zero);
    const name = raw.toString('utf8');
    // a name that is no UTF-8 would come back changed
    if (!Buffer.from(name, 'utf8').equals(raw)) return undefined;
    entries.push({
      mode: tree.subarray(at, space).toString('latin1').padStart(6, '0'),
      name,
      oid: tree.subarray(zero + 1, zero + 1 + idBytes).toString('hex'),
    });
    at = zero + 1 + idBytes;
  }
  return entries;
}

/**
 * Reads these commits with all their folders and with their files of text up to a size. Undefined when
 * anything is not as expected: then nothing is kept and every question goes to git as before.
 */
export function readPastObjects(ask: Ask, wanted: readonly string[]): PastObjects | undefined {
  const ids = [...new Set(wanted)].filter((id) => OID.test(id));
  if (ids.length === 0) return undefined;
  const idBytes = (ids[0]?.length ?? 40) / 2;
  const read = batch(ask, ids, 'commit');
  if (read === undefined) return undefined;
  const store: PastObjects = {
    commits: new Map(),
    trees: new Map(),
    sizes: new Map(),
    blobs: new Map(),
  };
  for (const [id, body] of read) {
    const head = body.subarray(0, Math.max(0, body.indexOf('\n\n'))).toString('latin1');
    const tree = /^tree ([0-9a-f]+)$/m.exec(head)?.[1];
    if (tree === undefined) return undefined;
    store.commits.set(id, {
      tree,
      parents: [...head.matchAll(/^parent ([0-9a-f]+)$/gm)].map((m) => m[1] ?? ''),
    });
  }
  // folders, level by level: one start of git for each depth of the project, not for each folder
  let level = [...new Set([...store.commits.values()].map((c) => c.tree))];
  const files = new Map<string, string>();
  while (level.length > 0) {
    if (store.trees.size + level.length > MAX_TREES) return undefined;
    const trees = batch(ask, level, 'tree');
    if (trees === undefined) return undefined;
    const next = new Set<string>();
    for (const [id, body] of trees) {
      const entries = entriesOf(body, idBytes);
      if (entries === undefined) return undefined;
      store.trees.set(id, entries);
      for (const e of entries) {
        if (e.mode === '040000') {
          if (!store.trees.has(e.oid)) next.add(e.oid);
        } else if (e.mode !== '160000' && !files.has(e.oid)) files.set(e.oid, e.name);
      }
    }
    level = [...next].filter((id) => !store.trees.has(id));
  }
  // sizes of all files, then the files themselves
  const all = [...files.keys()];
  for (let from = 0; from < all.length; from += CHUNK_IDS * 5) {
    const part = all.slice(from, from + CHUNK_IDS * 5);
    const answer = ask(['cat-file', '--batch-check'], part.map((id) => `${id}\n`).join(''));
    if (answer === undefined) return undefined;
    const lines = answer.toString('latin1').split('\n');
    for (const [i, id] of part.entries()) {
      const m = /^([0-9a-f]+) blob (\d+)$/.exec(lines[i] ?? '');
      if (m === null || m[1] !== id) return undefined;
      store.sizes.set(id, Number(m[2]));
    }
  }
  let sum = 0;
  const take: string[] = [];
  for (const [id, name] of files) {
    const size = store.sizes.get(id) ?? 0;
    if (size > MAX_BLOB_BYTES || NEVER_READ.test(name) || sum + size > MAX_ALL_BYTES) continue;
    sum += size;
    take.push(id);
  }
  const blobs = batch(ask, take, 'blob', (id) => (store.sizes.get(id) ?? 0) + 64);
  if (blobs === undefined) return undefined;
  store.blobs = blobs;
  return store;
}

function entryAt(store: PastObjects, commit: string, path: string): Entry | undefined {
  let tree = store.commits.get(commit)?.tree;
  let found: Entry | undefined;
  for (const [i, name] of path.split('/').entries()) {
    if (tree === undefined) return undefined;
    if (i > 0 && found?.mode !== '040000') return undefined;
    found = store.trees.get(tree)?.find((e) => e.name === name);
    if (found === undefined) return undefined;
    tree = found.mode === '040000' ? found.oid : undefined;
  }
  return found;
}

/** A path that git takes as it stands: no pattern, no magic, no `.` and no `..`. */
const plainPath = (path: string): boolean =>
  path !== '' &&
  !/[*?[\]\\:\0]/.test(path) &&
  path.split('/').every((part) => part !== '' && part !== '.' && part !== '..');

/**
 * The answer of git to this question, or undefined when it has to be asked. `head` is the commit whose
 * files are in the working tree.
 */
export function answerFromPast(
  store: PastObjects,
  head: string,
  args: readonly string[],
  input: string | undefined,
): Buffer | undefined {
  const [a0, a1, a2, a3, a4, a5] = args;
  if (input !== undefined) {
    if (a0 !== 'cat-file' || a1 !== '--batch' || args.length !== 2) return undefined;
    const ids = input.split('\n');
    if (ids.pop() !== '') return undefined;
    const parts: Buffer[] = [];
    for (const id of ids) {
      const blob = store.blobs.get(id);
      if (blob === undefined) return undefined;
      parts.push(Buffer.from(`${id} blob ${blob.length}\n`), blob, Buffer.from('\n'));
    }
    return Buffer.concat(parts);
  }
  if (a0 === 'rev-parse' && a1 === '--verify' && a2 === '--quiet' && args.length === 4) {
    const name = /^(.+)\^\{commit\}$/.exec(a3 ?? '')?.[1];
    const id = name === 'HEAD' ? head : name;
    return id !== undefined && store.commits.has(id) ? Buffer.from(`${id}\n`) : undefined;
  }
  if (a0 === 'merge-base' && args.length === 3 && a1 !== undefined && a2 !== undefined) {
    // a commit and itself, a commit and its parent: the answer is the older one
    const one = store.commits.get(a1);
    const two = store.commits.get(a2);
    if (one === undefined || two === undefined) return undefined;
    if (a1 === a2 || one.parents.includes(a2)) return Buffer.from(`${a2}\n`);
    return two.parents.includes(a1) ? Buffer.from(`${a1}\n`) : undefined;
  }
  if (a0 === 'show' && a1 === '--no-textconv' && args.length === 3) {
    const m = /^([0-9a-f]{40,64}):([\s\S]+)$/.exec(a2 ?? '');
    if (m?.[1] === undefined || m[2] === undefined || !plainPath(m[2])) return undefined;
    const entry = entryAt(store, m[1], m[2]);
    return entry === undefined || typeOf(entry.mode) !== 'blob'
      ? undefined
      : store.blobs.get(entry.oid);
  }
  if (a0 !== 'ls-tree') return undefined;
  if (
    a1 === '--full-tree' &&
    a2 === '-z' &&
    a4 === '--' &&
    args.length === 6 &&
    a3 !== undefined &&
    a5 !== undefined
  ) {
    if (!store.commits.has(a3) || !plainPath(a5)) return undefined;
    const e = entryAt(store, a3, a5);
    return Buffer.from(e === undefined ? '' : `${e.mode} ${typeOf(e.mode)} ${e.oid}\t${a5}\0`);
  }
  if (
    a1 === '-r' &&
    a2 === '-z' &&
    a3 === '-l' &&
    a4 === '--full-tree' &&
    args.length === 6 &&
    a5 !== undefined
  ) {
    const top = store.commits.get(a5)?.tree;
    if (top === undefined) return undefined;
    const lines: string[] = [];
    const walk = (tree: string, prefix: string): boolean => {
      const entries = store.trees.get(tree);
      if (entries === undefined) return false;
      for (const e of entries) {
        if (e.mode === '040000') {
          if (!walk(e.oid, `${prefix}${e.name}/`)) return false;
          continue;
        }
        const size = e.mode === '160000' ? '-' : store.sizes.get(e.oid);
        if (size === undefined) return false;
        lines.push(
          `${e.mode} ${typeOf(e.mode)} ${e.oid} ${String(size).padStart(7)}\t${prefix}${e.name}\0`,
        );
      }
      return true;
    };
    return walk(top, '') ? Buffer.from(lines.join('')) : undefined;
  }
  return undefined;
}

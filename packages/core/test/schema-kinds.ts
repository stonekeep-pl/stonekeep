/** Shared by the tests of the schema kinds: an example project on disk, and a project made for one test. */
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { collectSchemaFields, loadConfig, scan } from '../src/index.js';
import type { NotChecked, SchemaField } from '../src/types.js';

export const example = (name: string): string =>
  fileURLToPath(new URL(`./schematy/${name}`, import.meta.url));

export interface Read {
  fields: SchemaField[];
  ids: string[];
  field: (id: string) => SchemaField | undefined;
  incomplete: string[];
  warnings: string[];
  notChecked: NotChecked[];
  /** `file:line` of everything that was named as not read. */
  named: string[];
}

export function readFolder(dir: string): Read {
  const { fields, incomplete, warnings, notChecked } = collectSchemaFields(loadConfig(dir));
  const id = (f: SchemaField): string => `${f.entity}.${f.field}`;
  return {
    fields,
    ids: fields.map(id).sort(),
    field: (wanted) => fields.find((f) => id(f) === wanted),
    incomplete,
    warnings,
    notChecked,
    named: notChecked.map((n) => `${n.file}:${n.line ?? 0}`).sort(),
  };
}

export function inFolder<T>(files: Record<string, string>, use: (dir: string) => T): T {
  const dir = mkdtempSync(join(tmpdir(), 'stonekeep-schematy-'));
  try {
    for (const [file, text] of Object.entries(files)) {
      mkdirSync(dirname(join(dir, file)), { recursive: true });
      writeFileSync(join(dir, file), text);
    }
    return use(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
  }
}
export const read = (files: Record<string, string>): Read => inFolder(files, readFolder);
/** What `scan` makes of it: the ids of the map with their categories, and the questions to a person. */
export function categories(dir: string): { map: Record<string, string>; asked: string[] } {
  const result = scan(loadConfig(dir));
  return {
    map: Object.fromEntries(result.fields.map((f) => [f.id, f.category])),
    asked: result.toCheck.map((f) => f.id),
  };
}

/** The line of an example file on which a text stands for the first time. */
export function lineOf(dir: string, file: string, text: string): number {
  const at = readFileSync(join(dir, file), 'utf8').indexOf(text);
  if (at === -1) throw new Error(`"${text}" is not in ${file}`);
  return readFileSync(join(dir, file), 'utf8').slice(0, at).split('\n').length;
}

/**
 * The measure of one kind: of the columns a person can read from the files, how many were found, how
 * many found ones are wrong, and how many of the places that cannot be read were named.
 */
export function measure(
  got: Read,
  truth: { columns: readonly string[]; unread: readonly string[] },
): {
  found: number;
  all: number;
  wrong: string[];
  missed: string[];
  named: number;
  unread: number;
} {
  const want = new Set(truth.columns);
  const have = new Set(got.ids);
  return {
    found: truth.columns.filter((c) => have.has(c)).length,
    all: truth.columns.length,
    wrong: got.ids.filter((c) => !want.has(c)),
    missed: truth.columns.filter((c) => !have.has(c)),
    named: truth.unread.filter((place) => got.named.includes(place)).length,
    unread: truth.unread.length,
  };
}

/** A copy of the documents of one person, in the same ZIP as the relational engine writes. */
import { buildExportZip, type ExportManifest, type ExportTable } from '../engine/bundle.js';
import { toExport } from './bson.js';
import type { MongoConfig } from './config.js';
import { checkedFor, type Doc } from './driver.js';
import type { MongoFound } from './find.js';

/**
 * One table per collection: the columns are the fields at the top of its documents, a nested value is JSON
 * in its cell, and the types of BSON are kept as in Extended JSON (`toExport`). Documents that also name
 * somebody else are left out and counted in `leftOut`, unless the config says `shared: include`; then they
 * are in the copy and counted in `alsoOthers`, to be read before the copy is given out.
 */
export function buildMongoCopy(
  found: MongoFound,
  config: MongoConfig,
  generatedAt: Date,
): { zip: Uint8Array; manifest: ExportManifest } {
  const tables: ExportTable[] = [];
  const leftOut: NonNullable<ExportManifest['leftOut']> = [];
  const alsoOthers: NonNullable<ExportManifest['alsoOthers']> = [];
  const pathsOf = (collection: string): string[] =>
    collection === config.subject.collection
      ? config.subject.keys.map((k) => k.field)
      : [
          ...(config.collections[collection]?.person.map((p) => p.path) ?? []),
          ...config.references.flatMap((r) =>
            r.from.collection === collection
              ? [r.from.path]
              : r.to.collection === collection
                ? [r.to.path]
                : [],
          ),
        ];
  const names = [...new Set([...found.hers.keys(), ...found.shared.keys()])].sort();
  for (const collection of names) {
    const docs: Doc[] = [...(found.hers.get(collection) ?? [])];
    const shared = found.shared.get(collection) ?? [];
    if (shared.length > 0) {
      const about = {
        table: collection,
        rows: shared.length,
        columns: [...new Set(pathsOf(collection))],
      };
      if (config.collections[collection]?.shared === 'include') {
        docs.push(...shared);
        alsoOthers.push(about);
      } else leftOut.push(about);
    }
    if (docs.length === 0) continue;
    const rows = docs.map((doc) => toExport(doc) as Record<string, unknown>);
    const columns = [...new Set(rows.flatMap((row) => Object.keys(row)))];
    tables.push({ table: collection, columns, rows });
  }
  return buildExportZip(tables, generatedAt, {
    complete: found.result.complete && leftOut.length === 0,
    missing: found.result.notSearched.map((n) => ({ table: n.collection })),
    ...(leftOut.length > 0 ? { leftOut } : {}),
    ...(alsoOthers.length > 0 ? { alsoOthers } : {}),
    // never a copy from MongoDB without it
    checked: checkedFor(found.serverVersion),
  });
}

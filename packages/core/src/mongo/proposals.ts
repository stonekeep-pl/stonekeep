/** References that the schemas of the project speak of, as proposals for the config. Never used by a search. */
import type { SchemaField } from '../types.js';

export interface ProposedReference {
  /** Model and field as the schema has them: `Zamowienie.klient`. */
  from: string;
  /** The model it leads to. */
  to: string;
  /** The collection of `from`, where the schema names one. */
  collection?: string;
  source: 'mongoose' | 'prisma';
}

/**
 * `ref` of Mongoose and relations of Prisma, as the scan reads them from the files of the project. The
 * schemas have the names of models; the names of the collections in the database can differ (Mongoose
 * makes a plural of its own), so a person has to write each one into the config.
 */
export function proposedReferences(fields: readonly SchemaField[]): ProposedReference[] {
  const out: ProposedReference[] = [];
  for (const field of fields) {
    const { references, source } = field;
    if (references === undefined || (source !== 'mongoose' && source !== 'prisma')) continue;
    out.push({
      from: `${field.entity}.${field.field}`,
      to: references,
      ...(field.tableName !== undefined ? { collection: field.tableName } : {}),
      source,
    });
  }
  return out;
}

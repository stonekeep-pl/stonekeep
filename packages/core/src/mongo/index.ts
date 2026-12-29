/**
 * MongoDB beside the relational engine: the collections and the names of their fields, the documents of
 * one person, a copy of them. Reads only; deletion is refused by the command. Not run against a real
 * server; run with the official driver 8 against a local imitation of the protocol: see
 * `packages/docs/mongodb.md`.
 */
import type { ExportManifest } from '../engine/bundle.js';
import type { MongoConfig } from './config.js';
import type { MongoFound } from './find.js';

export {
  MONGO_CONFIG_FILENAME,
  loadMongoConfig,
  mongoConfigSchema,
  parseMongoConfig,
  type KeyType,
  type MongoConfig,
  type MongoConfigInput,
} from './config.js';
export {
  MissingMongoDriverError,
  CHECKED,
  CHECKED_DATE,
  CHECKED_DRIVERS,
  CHECKED_PL,
  CHECKED_SERVER,
  CHECKED_SHORT,
  RUN_WITH,
  WRITTEN_FOR,
  checkedFor,
  isTimeLimit,
  loadMongoDriver,
  otherServerPl,
  sanitizeMongoError,
  type CollectionInfo,
  type Doc,
  type DriverSource,
  type FindOptions,
  type ListOptions,
  type MongoClient,
  type MongoClientOptions,
  type MongoCollection,
  type MongoCursor,
  type MongoDb,
  type MongoDriver,
} from './driver.js';
export { keyOf, toExport, typeOf, valuesAt } from './bson.js';
export { withMongo } from './connect.js';
export {
  fieldsOf,
  isFieldName,
  judgeSample,
  kindOf,
  sampleCollection,
  type CollectionKind,
  type CollectionSample,
  type FieldsOfSample,
  type JudgedSample,
  type SampledField,
} from './sample.js';
export {
  findPerson,
  type FindInput,
  type FoundCollection,
  type MongoFindResult,
  type MongoFound,
  type MongoQuestion,
  type MongoQuestionKind,
  type NotSearched,
} from './find.js';
export { proposedReferences, type ProposedReference } from './proposals.js';

/**
 * Writes the copy as a ZIP, atomically, and gives back its manifest. The part that builds the ZIP is loaded
 * here and not with this file: nothing else of MongoDB needs it, and the first scan stays small.
 */
export async function writeMongoCopy(
  path: string,
  found: MongoFound,
  config: MongoConfig,
  generatedAt: Date,
): Promise<ExportManifest> {
  const [{ buildMongoCopy }, { writeFileAtomic }] = await Promise.all([
    import('./copy.js'),
    import('../engine/bundle.js'),
  ]);
  const { zip, manifest } = buildMongoCopy(found, config, generatedAt);
  writeFileAtomic(path, zip);
  return manifest;
}

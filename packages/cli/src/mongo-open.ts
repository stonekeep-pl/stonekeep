/**
 * A project with `stonekeep.mongo.yaml` keeps data of people in MongoDB, where Stonekeep deletes nothing and
 * where its reading was never checked on a real server. No assessment of a request may read as complete there:
 * the documents of the person are removed by the administrator, and only a person can say that it was done.
 */
import { existsSync } from 'node:fs';
import { join } from 'node:path';

export const MONGO_CONFIG_FILENAME = 'stonekeep.mongo.yaml';

/** Is there a config of the MongoDB command in this folder? Nothing is opened or read. */
export const mongoOpen = (dir: string): boolean => existsSync(join(dir, MONGO_CONFIG_FILENAME));

export const MONGO_OPEN_PL =
  'MongoDB: w tym folderze jest stonekeep.mongo.yaml, a tej bazy ocena nie obejmuje. Stonekeep niczego w niej nie usuwa, a jej odczytu nie sprawdzono na prawdziwym serwerze. Program nie uzna więc wniosku za zamknięty: dokumenty tej osoby usuwa administrator bazy i to człowiek potwierdza, że już ich tam nie ma.';

/** The same assessment, never as "can be closed". Everything else in it stays as it was judged. */
export const keptOpen = <T extends { canConfirm: boolean; decision: string }>(request: T): T =>
  request.decision === 'closable' || request.canConfirm
    ? { ...request, canConfirm: false, decision: 'open' }
    : request;

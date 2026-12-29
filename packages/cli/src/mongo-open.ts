/**
 * A project with `stonekeep.mongo.yaml` keeps data of people in MongoDB, where Stonekeep deletes nothing.
 * That is a decision and not a missing test: the reading was checked on a real server, and there is no
 * deletion from MongoDB. No assessment of a request may read as complete there: the documents of the
 * person are removed by the administrator, and only a person can say that it was done.
 */
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { mongo } from '@stonekeep/core';

export const MONGO_CONFIG_FILENAME = 'stonekeep.mongo.yaml';

/** Is there a config of the MongoDB command in this folder? Nothing is opened or read. */
export const mongoOpen = (dir: string): boolean => existsSync(join(dir, MONGO_CONFIG_FILENAME));

export const MONGO_OPEN_PL = `MongoDB: w tym folderze jest stonekeep.mongo.yaml, a tej bazy ocena nie obejmuje. Stonekeep niczego w niej nie usuwa. To decyzja, a nie brak testu: ${mongo.CHECKED_SHORT}, a usuwania z MongoDB program nie ma. Program nie uzna więc wniosku za zamknięty: dokumenty tej osoby usuwa administrator bazy i to człowiek potwierdza, że już ich tam nie ma.`;

/** `mongodb.checked` of the JSON of `request-status`. */
export const MONGO_CHECKED_SHORT = mongo.CHECKED_SHORT;

/** The same assessment, never as "can be closed". Everything else in it stays as it was judged. */
export const keptOpen = <T extends { canConfirm: boolean; decision: string }>(request: T): T =>
  request.decision === 'closable' || request.canConfirm
    ? { ...request, canConfirm: false, decision: 'open' }
    : request;

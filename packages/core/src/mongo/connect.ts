/** Opening the database for reading, with errors that name the variable and never the address. */
import { StonekeepError } from '../errors.js';
import type { MongoConfig } from './config.js';
import { sanitizeMongoError, type MongoClient, type MongoDb, type MongoDriver } from './driver.js';

/**
 * Runs `work` on the database of the config and closes the connection, whatever happened.
 *
 * "For reading" means two things. The types this code is written against have no call that writes. And the
 * read preference of the config is given to the driver. Neither takes a right away from the login: give
 * Stonekeep a user with the role `read` on this database only.
 *
 * Time: the server ends every operation after `timeoutMs` (`maxTimeMS`), and the driver gives up on a
 * server that says nothing at all a little later (`socketTimeoutMS`), so no reading waits for ever.
 */
export async function withMongo<T>(
  driver: MongoDriver,
  config: MongoConfig,
  env: Readonly<Record<string, string | undefined>>,
  work: (db: MongoDb, server: { version: string | undefined }) => Promise<T>,
): Promise<T> {
  const { urlEnv, database, timeoutMs, readPreference } = config.connection;
  const url = env[urlEnv];
  if (url === undefined || url.length === 0)
    throw new StonekeepError(
      'CONFIG',
      `Zmienna środowiskowa ${urlEnv} (adres bazy MongoDB) nie jest ustawiona. Niczego nie odczytano.`,
    );
  if (!/^mongodb(?:\+srv)?:\/\/\S+$/.test(url))
    throw new StonekeepError(
      'CONFIG',
      `Zmienna środowiskowa ${urlEnv} nie zawiera adresu MongoDB: powinien zaczynać się od mongodb:// albo mongodb+srv://. Niczego nie odczytano.`,
    );
  const unreachable = (): StonekeepError =>
    new StonekeepError(
      'DATABASE',
      `Nie udało się połączyć z bazą MongoDB pod adresem ze zmiennej ${urlEnv}. Sprawdź adres, hasło i to, czy serwer przyjmuje połączenia z tego komputera. Niczego nie odczytano.`,
    );
  let client: MongoClient;
  try {
    client = new driver.MongoClient(url, {
      readPreference,
      serverSelectionTimeoutMS: Math.min(timeoutMs, 15_000),
      connectTimeoutMS: Math.min(timeoutMs, 15_000),
      // later than the limit of the server, so that its own answer (error 50) comes first
      socketTimeoutMS: timeoutMs + Math.min(timeoutMs, 5000),
      appName: 'stonekeep',
      retryWrites: false,
      useBigInt64: true,
    });
  } catch {
    // the driver could not read the address; its message repeats parts of it
    throw new StonekeepError(
      'CONFIG',
      `Sterownik MongoDB nie przyjął adresu ze zmiennej ${urlEnv}. Sprawdź jego zapis. Niczego nie odczytano.`,
    );
  }
  try {
    let db: MongoDb;
    let version: string | undefined;
    try {
      await client.connect();
      db = client.db(database);
      await db.command({ ping: 1, maxTimeMS: timeoutMs });
    } catch {
      throw unreachable();
    }
    try {
      const info = await db.command({ buildInfo: 1, maxTimeMS: timeoutMs });
      const said = info['version'];
      if (typeof said === 'string' && /^\d+(?:\.\d+){1,3}$/.test(said)) version = said;
    } catch {
      version = undefined; // a login may be refused this command; the work does not need it
    }
    try {
      return await work(db, { version });
    } catch (error) {
      throw sanitizeMongoError(error, 'reading MongoDB');
    }
  } finally {
    await client.close().catch(() => undefined);
  }
}

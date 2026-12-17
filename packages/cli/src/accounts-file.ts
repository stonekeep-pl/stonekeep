import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { StonekeepError, dateInZone, writeFileAtomic } from '@stonekeep/core';

export const ACCOUNTS_FILENAME = 'stonekeep.accounts.json';

type Accounts = Record<string, { id: string; acceptedOn: string }>;

/**
 * Provider accounts a person accepted once, next to the connector config. Only ids: the name of an
 * account can be the name of its owner. Commit the file, so that every computer knows the accounts.
 */
export const readAccounts = (dir: string): Record<string, string> =>
  Object.fromEntries(Object.entries(load(dir)).map(([name, a]) => [name, a.id]));

function load(dir: string): Accounts {
  const file = join(dir, ACCOUNTS_FILENAME);
  if (!existsSync(file)) return {};
  let json = null as { version?: unknown; accounts?: unknown } | null;
  try {
    json = JSON.parse(readFileSync(file, 'utf8')) as typeof json;
  } catch {
    // said below
  }
  const list = json?.version === 1 ? json.accounts : undefined;
  const good =
    typeof list === 'object' &&
    list !== null &&
    Object.values(list).every((a: unknown) => {
      const { id, acceptedOn } = (a ?? {}) as { id?: unknown; acceptedOn?: unknown };
      return typeof id === 'string' && id !== '' && typeof acceptedOn === 'string';
    });
  if (!good)
    throw new StonekeepError(
      'CONFIG',
      `${ACCOUNTS_FILENAME} is damaged. Nothing was changed. Restore it, or delete it and accept the accounts again`,
    );
  return list as Accounts;
}

export function saveAccounts(dir: string, accepted: Readonly<Record<string, string>>): void {
  const old = load(dir);
  const today = dateInZone(new Date().toISOString());
  const accounts = {
    ...old,
    ...Object.fromEntries(
      Object.entries(accepted).map(([name, id]) => [
        name,
        old[name]?.id === id ? old[name] : { id, acceptedOn: today },
      ]),
    ),
  };
  writeFileAtomic(
    join(dir, ACCOUNTS_FILENAME),
    `${JSON.stringify({ version: 1, accounts }, null, 2)}\n`,
  );
}

/** `stripe=acct_123/live`, repeatable. */
export function parseAcceptedAccounts(
  values: readonly string[] | undefined,
): Record<string, string> {
  return Object.fromEntries(
    (values ?? []).map((v) => {
      const m = /^([a-z][a-z0-9_-]*)=(\S+)$/.exec(v);
      if (!m?.[1] || m[2] === undefined)
        throw new StonekeepError(
          'CONFIG',
          '--accept-account must look like <connector>=<account id>, as the dry run prints it',
        );
      return [m[1], m[2]];
    }),
  );
}

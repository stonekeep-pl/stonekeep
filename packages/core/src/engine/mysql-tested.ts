/**
 * Exactly what the tests ran on. Anything else may be looked at and is refused for a change: an older
 * server counts, locks or cascades in its own way, and a name in lower case is a different thing on Linux.
 * `tools/mysql-proof/run.mjs` runs the tests on a server and prints its line; a line goes in here only after
 * a run in which everything passed.
 *
 * Product, upstream version, release of the distribution, builder and system are compared exactly. Only the
 * last number of a package of Ubuntu or Debian is left open, because it changes with every monthly update,
 * and only for a line that holds the settings of its proof: they are read at every run, and a server whose
 * settings differ is refused like any untested one.
 */

export interface TestedServer {
  /** `VERSION()` of the proof. */
  version: string;
  /** `@@version_compile_os`. */
  system: string;
  /** `@@version_comment`. */
  build: string;
  /** The `SETTINGS` of the proof, as the server wrote them. Without them the version is compared as a whole. */
  settings?: Readonly<Partial<Record<Setting, string>>>;
}

export const TESTED_SERVERS: readonly TestedServer[] = [
  { version: '8.4.7', system: 'Win64', build: 'MySQL Community Server - GPL' },
  { version: '11.4.14-MariaDB', system: 'Win64', build: 'MariaDB Server' },
];

/**
 * Settings that decide whether the program is right on a server. Names of tables follow
 * `lower_case_table_names` (`mysql-catalog.ts` reads it for the names, too); grants follow `partial_revokes`
 * (`mysql.ts`, `lacking`); triggers keep the `sql_mode` of their making, and the global one is that of every
 * other session; roles become active by `activate_all_roles_on_login` and `mandatory_roles` on MySQL (MariaDB
 * has a default role per user, which `rights` reads at every run); `log_bin` decides the note about the binary
 * log. A server that lacks one of them has none in its line either.
 */
export const SETTINGS = [
  'lower_case_table_names',
  'partial_revokes',
  'sql_mode',
  'activate_all_roles_on_login',
  'mandatory_roles',
  'log_bin',
] as const;
export type Setting = (typeof SETTINGS)[number];
export const SETTINGS_SQL = `SHOW GLOBAL VARIABLES WHERE Variable_name IN (${SETTINGS.map((s) => `'${s}'`).join(', ')})`;

/** `0ubuntu0.22.04.6`, `0+deb12u1`: the release of the distribution, then the number of the packager. */
const PACKAGES = [/^(\d+ubuntu\d+\.\d{2}\.\d{2}\.)(\d+)$/, /^(\d+\+deb\d+u)(\d+)$/];

/** A version without the number of the packager, and that number. Other builds have none: all is fixed. */
export function versionParts(version: string): { fixed: string; packager: string | undefined } {
  const m = /^(\d+\.\d+\.\d+(?:-MariaDB)?-)(.+?)(-log)?$/.exec(version);
  const [head = '', rest = '', log = ''] = m?.slice(1) ?? [];
  for (const pattern of PACKAGES) {
    const p = pattern.exec(rest);
    if (m && p) return { fixed: `${head}${(p[1] ?? '').replace(/\.$/, '')}${log}`, packager: p[2] };
  }
  return { fixed: version, packager: undefined };
}

/** The line this server was proved by, or undefined: then every change is refused. */
export function testedLine(
  server: { version: string; system: string; build: string },
  settings: ReadonlyMap<string, string>,
  list: readonly TestedServer[] = TESTED_SERVERS,
): TestedServer | undefined {
  return list.find((t) => {
    if (t.system !== server.system || t.build !== server.build) return false;
    const proved = t.settings;
    if (proved === undefined) return t.version === server.version;
    if (!SETTINGS.every((s) => (proved[s] ?? null) === (settings.get(s) ?? null))) return false;
    if (t.version === server.version) return true;
    const [a, b] = [versionParts(t.version), versionParts(server.version)];
    return a.packager !== undefined && b.packager !== undefined && a.fixed === b.fixed;
  });
}

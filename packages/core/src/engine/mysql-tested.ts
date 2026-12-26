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
  {
    version: '8.4.13',
    system: 'Linux',
    build: 'MySQL Community Server - GPL',
    settings: {
      lower_case_table_names: '0',
      partial_revokes: 'OFF',
      sql_mode:
        'ONLY_FULL_GROUP_BY,STRICT_TRANS_TABLES,NO_ZERO_IN_DATE,NO_ZERO_DATE,ERROR_FOR_DIVISION_BY_ZERO,NO_ENGINE_SUBSTITUTION',
      activate_all_roles_on_login: 'OFF',
      mandatory_roles: '',
      log_bin: 'ON',
    },
  },
  {
    version: '8.0.46',
    system: 'Linux',
    build: 'MySQL Community Server - GPL',
    settings: {
      lower_case_table_names: '0',
      partial_revokes: 'OFF',
      sql_mode:
        'ONLY_FULL_GROUP_BY,STRICT_TRANS_TABLES,NO_ZERO_IN_DATE,NO_ZERO_DATE,ERROR_FOR_DIVISION_BY_ZERO,NO_ENGINE_SUBSTITUTION',
      activate_all_roles_on_login: 'OFF',
      mandatory_roles: '',
      log_bin: 'ON',
    },
  },
  {
    version: '8.0.46-0ubuntu0.22.04.6',
    system: 'Linux',
    build: '(Ubuntu)',
    settings: {
      lower_case_table_names: '0',
      partial_revokes: 'OFF',
      sql_mode:
        'ONLY_FULL_GROUP_BY,STRICT_TRANS_TABLES,NO_ZERO_IN_DATE,NO_ZERO_DATE,ERROR_FOR_DIVISION_BY_ZERO,NO_ENGINE_SUBSTITUTION',
      activate_all_roles_on_login: 'OFF',
      mandatory_roles: '',
      log_bin: 'ON',
    },
  },
  {
    version: '8.0.46-0ubuntu0.24.04.6',
    system: 'Linux',
    build: '(Ubuntu)',
    settings: {
      lower_case_table_names: '0',
      partial_revokes: 'OFF',
      sql_mode:
        'ONLY_FULL_GROUP_BY,STRICT_TRANS_TABLES,NO_ZERO_IN_DATE,NO_ZERO_DATE,ERROR_FOR_DIVISION_BY_ZERO,NO_ENGINE_SUBSTITUTION',
      activate_all_roles_on_login: 'OFF',
      mandatory_roles: '',
      log_bin: 'ON',
    },
  },
  {
    version: '11.4.14-MariaDB-ubu2404',
    system: 'debian-linux-gnu',
    build: 'mariadb.org binary distribution',
    settings: {
      lower_case_table_names: '0',
      sql_mode:
        'STRICT_TRANS_TABLES,ERROR_FOR_DIVISION_BY_ZERO,NO_AUTO_CREATE_USER,NO_ENGINE_SUBSTITUTION',
      log_bin: 'OFF',
    },
  },
  {
    version: '10.11.20-MariaDB-ubu2204',
    system: 'debian-linux-gnu',
    build: 'mariadb.org binary distribution',
    settings: {
      lower_case_table_names: '0',
      sql_mode:
        'STRICT_TRANS_TABLES,ERROR_FOR_DIVISION_BY_ZERO,NO_AUTO_CREATE_USER,NO_ENGINE_SUBSTITUTION',
      log_bin: 'OFF',
    },
  },
  {
    version: '10.6.28-MariaDB-ubu2204',
    system: 'debian-linux-gnu',
    build: 'mariadb.org binary distribution',
    settings: {
      lower_case_table_names: '0',
      sql_mode:
        'STRICT_TRANS_TABLES,ERROR_FOR_DIVISION_BY_ZERO,NO_AUTO_CREATE_USER,NO_ENGINE_SUBSTITUTION',
      log_bin: 'OFF',
    },
  },
  {
    version: '10.11.14-MariaDB-0ubuntu0.24.04.1',
    system: 'debian-linux-gnu',
    build: 'Ubuntu 24.04',
    settings: {
      lower_case_table_names: '0',
      sql_mode:
        'STRICT_TRANS_TABLES,ERROR_FOR_DIVISION_BY_ZERO,NO_AUTO_CREATE_USER,NO_ENGINE_SUBSTITUTION',
      log_bin: 'OFF',
    },
  },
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

/**
 * Why no line fits: undefined setting where no tested version, build and system is this server; otherwise the
 * first setting that is not the one of the proof, with the value here and the proven one. The version first.
 */
export function whyUntested(
  server: { version: string; system: string; build: string },
  settings: ReadonlyMap<string, string>,
  list: readonly TestedServer[] = TESTED_SERVERS,
): { setting?: { name: Setting; here: string | null; proven: string | null } } {
  for (const t of list) {
    const proved = t.settings;
    if (proved === undefined || t.system !== server.system || t.build !== server.build) continue;
    const [a, b] = [versionParts(t.version), versionParts(server.version)];
    const same =
      t.version === server.version ||
      (a.packager !== undefined && b.packager !== undefined && a.fixed === b.fixed);
    if (!same) continue;
    const name = SETTINGS.find((s) => (proved[s] ?? null) !== (settings.get(s) ?? null));
    if (name !== undefined)
      return { setting: { name, here: settings.get(name) ?? null, proven: proved[name] ?? null } };
  }
  return {};
}

/** Product, upstream version and system of a server, as a person names them. */
function partsOf(server: { version: string; system: string }): {
  product: 'MySQL' | 'MariaDB';
  version: string;
  system: string;
} {
  const v = server.version;
  const ubuntu =
    /\dubuntu\d+\.(\d{2}\.\d{2})/.exec(v)?.[1] ??
    /-ubu(\d{2})(\d{2})\b/.exec(v)?.slice(1, 3).join('.');
  const debian = /\+deb(\d+)/.exec(v)?.[1];
  const system =
    ubuntu !== undefined
      ? `Ubuntu ${ubuntu}`
      : debian !== undefined
        ? `Debian ${debian}`
        : /^win/i.test(server.system)
          ? 'Windows 64'
          : /linux/i.test(server.system)
            ? 'Linux'
            : server.system;
  return {
    product: /mariadb/i.test(v) ? 'MariaDB' : 'MySQL',
    version: /^\d+\.\d+\.\d+/.exec(v)?.[0] ?? v,
    system,
  };
}

/** `MySQL 8.0.46 (Ubuntu 22.04)`. */
export const serverName = (server: { version: string; system: string }): string => {
  const p = partsOf(server);
  return `${p.product} ${p.version} (${p.system})`;
};

/** The tested servers as rows of product, version and system, each once: docs/mysql.md has the same table. */
export function testedRows(
  list: readonly TestedServer[] = TESTED_SERVERS,
): { product: string; version: string; system: string }[] {
  const rows = list.map(partsOf);
  return rows.filter(
    (r, i) => rows.findIndex((o) => JSON.stringify(o) === JSON.stringify(r)) === i,
  );
}

/** `MySQL 8.4.7 (Windows 64), 8.4.13 (Linux); MariaDB 11.4.14 (Windows 64, Ubuntu 24.04)`. */
export function testedList(list: readonly TestedServer[] = TESTED_SERVERS): string {
  const products = new Map<string, Map<string, string[]>>();
  for (const r of testedRows(list)) {
    const versions = products.get(r.product) ?? new Map<string, string[]>();
    products.set(r.product, versions);
    versions.set(r.version, [...(versions.get(r.version) ?? []), r.system]);
  }
  return [...products]
    .map(
      ([product, versions]) =>
        `${product} ${[...versions].map(([v, systems]) => `${v} (${systems.join(', ')})`).join(', ')}`,
    )
    .join('; ');
}

/**
 * Which tests prove MySQL and MariaDB. `packages/core/test/mysql-groups.test.ts` fails when a suite with a
 * database is neither in a group nor left out here with a reason: seven new ones once stood in no group, and
 * a run without them was green.
 */
const at = (folder, names) => names.map((name) => `packages/${folder}/${name}.int.test.ts`);
const core = 'core/test/integration';

export const GROUPS = {
  // written for these servers
  own: {
    files: [
      ...at(core, [
        ...['mysql', 'mysql-cloud', 'mysql-schema-change', 'mysql-search', 'mysql-staying'],
        ...['mysql-triggers', 'own-values'],
      ]),
      ...at('connectors/test', ['mysql-finish']),
      ...at('cli/test', ['mysql-copy-cli']),
    ],
  },
  // written for PostgreSQL; what only PostgreSQL has is skipped by name, with the reason
  shared: {
    config: 'vitest.mysql.config.ts',
    files: at(core, [
      ...['engine', 'engine-answers', 'engine-beyond', 'engine-cloud', 'engine-copy'],
      ...['engine-everything', 'engine-export-others', 'engine-kinds', 'engine-locks'],
      ...['engine-others', 'engine-ownership', 'engine-plan', 'engine-questions', 'engine-rows'],
      ...['engine-scope', 'engine-search', 'engine-theirs', 'engine-undeclared'],
      ...['engine-unnamed', 'engine-ways-out', 'retention-plan', 'retention-support'],
      ...['engine-one-limit', 'engine-other-customers', 'engine-wall', 'engine-empty'],
      ...['engine-dictionaries', 'engine-lists-owners', 'engine-whose-value'],
      ...['engine-second-trial', 'engine-others-too', 'engine-declared-key'],
    ]),
  },
  // the command line, which is what a person uses; its configs get the engine of this server
  cli: {
    config: 'vitest.mysql.config.ts',
    files: at('cli/test', [
      ...['answers-linked', 'approved-away', 'contacts', 'decisions', 'delete-plan'],
      ...['delete-safety', 'engine-cli', 'export-providers'],
      ...['engine-questions-cli', 'evidence-cli', 'export-plan', 'five-shops', 'places-cli'],
      ...['request-status', 'saas-cli', 'time-limit', 'unnamed-cli', 'engine-answers-saved'],
      ...['other-customers', 'shared-value', 'statement', 'one-row-one-question'],
      ...['advised-command', 'both-people-place', 'copy-note', 'held-by-guess', 'loses-far'],
      ...['out-of-time', 'role-rights', 'stops-and-contradictions', 'unread-table', 'key-types'],
      ...['lettered-numbers', 'sentences', 'maybe-hers', 'second-trial', 'last-word', 'left-below'],
    ]),
  },
  // a request from the first lookup to its end, with stand-ins for the services
  flow: {
    config: 'vitest.mysql.config.ts',
    files: [
      ...at(core, ['recovery-flow']),
      ...at('connectors/test', [
        ...['closure', 'deletion-safety', 'dsar-flow', 'orchestrator', 'plan-and-account'],
        ...['provider-first-look'],
      ]),
    ],
  },
  random: {
    config: 'vitest.mysql.config.ts',
    files: at('cli/test', ['random-shops', 'random-shapes', 'random-answers']),
  },
};

/** Suites with a database that do not run here, and why. */
export const LEFT_OUT = {
  ...Object.fromEntries(
    at(core, ['mask', 'breach', 'breach-count']).map((f) => [
      f,
      'masking and the breach report work only with PostgreSQL, and say so on the other servers',
    ]),
  ),
  ...Object.fromEntries(
    at(core, ['postgres-proof', 'engine-schema-change']).map((f) => [
      f,
      'works inside of the driver of PostgreSQL: mysql.int and mysql-schema-change.int do it here',
    ]),
  ),
  ...Object.fromEntries(
    at(core, ['engine-fingerprint']).map((f) => [
      f,
      'functions in plpgsql with a foreign data wrapper: "what was accepted is the text, and not the name" in mysql-triggers.int does it here',
    ]),
  ),
  ...Object.fromEntries(
    at(core, ['engine-own-code']).map((f) => [
      f,
      'policies, casts, operators and own functions called like a built-in one: these servers have none that a look could start',
    ]),
  ),
  ...Object.fromEntries(
    at('cli/test', ['accepted-function']).map((f) => [
      f,
      'a function in plpgsql with a foreign data wrapper: "the printed line is the whole answer" in mysql-copy-cli.int does it here',
    ]),
  ),
  ...Object.fromEntries(
    at('cli/test', ['hidden-rows']).map((f) => [
      f,
      'row level security: these servers have none, and what a login may not see at all is refused there (mysql.int)',
    ]),
  ),
  ...Object.fromEntries(
    at('cli/test', ['where-it-changes']).map((f) => [
      f,
      'the name of the database said back before a real run: "names the database, and changes it only when a person says that name back" in mysql-copy-cli.int does it here',
    ]),
  ),
  ...Object.fromEntries(
    at('cli/test', ['after-run', 'foreign-databases']).map((f) => [
      f,
      'the words of a report, with triggers in plpgsql; that these servers count changed rows the same way is not proven here, and said so',
    ]),
  ),
  ...Object.fromEntries(
    at(core, ['engine-reads']).map((f) => [
      f,
      'counts the queries that the driver of PostgreSQL sends; how often these servers read a whole table is not proven, and said so',
    ]),
  ),
  ...Object.fromEntries(
    at(core, ['engine-objects']).map((f) => [
      f,
      'large objects of PostgreSQL: a BLOB of MySQL and MariaDB lies in its row and is searched there (mysql-search.int)',
    ]),
  ),
  ...Object.fromEntries(
    at(core, ['engine-parts']).map((f) => [
      f,
      'parts of a table on another server through postgres_fdw: "a partitioned table" in mysql.int and the FEDERATED tables of mysql-triggers.int are their counterpart',
    ]),
  ),
  ...Object.fromEntries(
    at(core, ['engine-way']).map((f) => [
      f,
      'the way to a function in plpgsql through pg_depend: "what was accepted is the text, and not the name" in mysql-triggers.int does it here',
    ]),
  ),
  ...Object.fromEntries(
    at(core, ['pglite-batch']).map((f) => [
      f,
      'messages of the protocol of PostgreSQL in PGlite; these servers speak through their own driver',
    ]),
  ),
  ...Object.fromEntries(
    at('connectors/test', ['connection-loss']).map((f) => [
      f,
      'speaks the protocol of PostgreSQL itself: "lost before" and "lost after COMMIT" in mysql.int are its counterpart',
    ]),
  ),
  ...Object.fromEntries(
    [
      ...at(core, ['sqlite-read', 'sqlite-parity', 'sqlite-shop', 'sqlite-write-proof']),
      ...at('cli/test', ['sqlite-cli', 'sqlite-apply']),
    ].map((f) => [
      f,
      'an SQLite file read and changed through its own connector, and compared with PGlite: no MySQL or MariaDB server takes part',
    ]),
  ),
};

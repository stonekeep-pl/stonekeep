// The two marks of a migration in PHP, as core/src/parsers/php-migrations.ts has them. That file keeps its
// tables of column types when only the marks are taken from it, so they are copied here; a test compares
// them with the program.
const ZNAKI =
  /\bSchema\s*::\s*\w+\s*\(|\baddSql\s*\(|\bDB\s*::\s*(?:statement|unprepared)\s*\(|->\s*createTable\s*\(/;
export const isPhpMigrationPath = (sciezka) => /(?:^|\/)migrations?\/[^/]+\.php$/i.test(sciezka);
export const looksLikePhpMigration = (tresc, sciezka) =>
  ZNAKI.test(tresc) || (isPhpMigrationPath(sciezka) && /\bfunction\s+up\s*\(/i.test(tresc));

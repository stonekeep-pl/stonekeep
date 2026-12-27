/**
 * How a Python file that defines tables is told from ordinary code: by its words. Kept apart from the
 * reader (`python.ts`), which brings the Python parser with it, for the page that tells such files and
 * does not read them.
 */
const MODEL_TEXT =
  /\bmodels\.Model\b|\b__tablename__\s*=|\bmapped_column\s*\(|\btable\s*=\s*True\b|\bdb\.Column\s*\(|\bColumn\s*\(/;
export const MIGRATION_TEXT =
  /\bmigrations\.(?:CreateModel|AddField|RemoveField|RenameField|DeleteModel|RenameModel|AlterModelTable)\b|\bop\.(?:create_table|add_column|drop_column|drop_table|rename_table|batch_alter_table)\s*\(/;

/** Could the file define tables in Python? Decided by its text; every such file is then parsed. */
export function looksLikePySchema(content: string): boolean {
  return MODEL_TEXT.test(content) || MIGRATION_TEXT.test(content);
}

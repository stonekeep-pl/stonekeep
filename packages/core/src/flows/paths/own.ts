/**
 * Looks a name from the analysed code up in a table. `table[name]` would find `constructor` or
 * `toString` in every object, and code does have parameters and fields of these names.
 */
export function own<T>(table: Readonly<Record<string, T>>, name: string): T | undefined {
  return Object.hasOwn(table, name) ? table[name] : undefined;
}

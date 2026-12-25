/**
 * `delete --apply` ends with 0 or 4 only after the transaction: a refusal is 5 and an error 2. A test that
 * looks only at what stayed would also pass if that ever stopped being true, so the helpers that run the
 * command hold it: such a run said that it changed rows. A test in which everything of hers has to stay
 * says so itself (`none`), and then the run has to say that it changed no row. A test over random shops
 * cannot know which it is (`any`): the transaction ran, and a request that is closed lost at least her row.
 */
export const CARRIED_OUT = /Gotowe: w jednej transakcji zmieniono [1-9]/;
const NOTHING_TO_CHANGE = 'Gotowe: w jednej transakcji zmieniono 0 wierszy.';

/** Undefined when the run is no real deletion in the database, did not end with 0 or 4, or did what was expected. */
export function notCarriedOut(
  argv: readonly string[],
  code: number,
  out: string,
  rows: 'some' | 'none' | 'any' = 'some',
): string | undefined {
  const real =
    argv[0] === 'delete' &&
    argv.includes('--apply') &&
    !argv.includes('--json') &&
    // The database part was done by an earlier run: this one only finishes at the providers.
    !argv.includes('--finish-earlier-erasure');
  if (!real || (code !== 0 && code !== 4)) return undefined;
  const done =
    rows === 'none' || (rows === 'any' && code === 4 && !CARRIED_OUT.test(out))
      ? out.includes(NOTHING_TO_CHANGE)
      : CARRIED_OUT.test(out);
  if (done) return undefined;
  return `delete --apply ended with ${code} and ${rows === 'some' ? 'changed nothing' : 'did not say how many rows it changed'}: ${/Zatrzymano: .*|błąd: .*|Gotowe: .*/.exec(out)?.[0] ?? out.slice(-300)}`;
}

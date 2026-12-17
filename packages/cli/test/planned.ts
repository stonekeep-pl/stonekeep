/**
 * `delete --apply` outside a terminal needs the plan of a dry run. The tests that are about something
 * else take the way a script takes: run it dry with --json, then give the code back.
 */
interface Result {
  code: number;
  stdout: string;
  stderr: string;
}

export const needsPlan = (argv: readonly string[]): boolean =>
  argv[0] === 'delete' && argv.includes('--apply') && !argv.includes('--plan');

/** A well-formed code of no real plan, for runs that stop before plans are compared. */
export const someCode = (): string =>
  `plan1-${Math.floor(Date.now() / 60_000).toString(36)}-${'0'.repeat(32)}-${'0'.repeat(24)}`;

export async function planned(
  argv: readonly string[],
  run: (argv: string[]) => Promise<Result>,
): Promise<string[]> {
  const dry = argv.filter(
    (a, i) =>
      !['--apply', '--require-closable', '--json', '-o', '--out'].includes(a) &&
      !['-o', '--out'].includes(argv[i - 1] ?? ''),
  );
  const { stdout } = await run([...dry, '--json']);
  const code = /"code": "(plan1-[^"]+)"/.exec(stdout)?.[1] ?? someCode();
  return [...argv, '--plan', code];
}

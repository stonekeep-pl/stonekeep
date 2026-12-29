/**
 * `init --from`: the rules of one project for another one, e.g. the second client of an agency.
 *
 * What goes over: how names are recognised (`extraRules`, `minConfidence`) and which questions block
 * (`blocking` of the policy). What stays: every decision about a field with its note, the folders that
 * were excluded (they are folders of the other project, and could hide data here), texts, and a rule
 * that seems to name the other client. Nothing is copied as it is: the new file is built from the
 * parts that are known to be safe, so a part added to the format later does not leak by default.
 */
import { existsSync, readFileSync, statSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import {
  CONFIG_FILENAME,
  DEFAULT_DATAMAP_FILENAME,
  POLICY_FILENAME,
  ROPA_FILENAME,
  StonekeepError,
  configSchema,
  normalizeName,
  parsePolicy,
  readRopaFile,
  ruleSchema,
  type ReviewRule,
  type StonekeepConfigInput,
} from '@stonekeep/core';

export interface Template {
  config: { minConfidence: number; exclude: []; overrides: Record<string, never> } & Pick<
    StonekeepConfigInput,
    'extraRules'
  >;
  blocking: readonly ReviewRule[];
  /** Ids of the rules that go over, for a person to check. */
  ruleIds: string[];
  /** How much of each kind stayed behind. Numbers only: the names belong to the other client. */
  left: {
    overrides: number;
    exclude: number;
    /** Rules that contain a word which may name the other client. */
    naming: number;
    /** A rules file of its own, the settings of the flow analysis, another place for the map. */
    files: number;
    /** The policy beside the template exists and could not be read. */
    policyUnread: boolean;
  };
}

/** Words that say nothing about whose project it is. */
const COMMON = new Set(
  (
    'stonekeep config klient client panel admin sklep shop store serwis service serwer server frontend ' +
    'backend mobile portal system projekt project aplikacja application platforma platform strona ' +
    'website main master test demo prod production staging package packages apps libs code repo src ' +
    'users user konto account data dane baza database github gitlab firma company spolka group grupa'
  ).split(' '),
);

/** Parts of a name that are long enough to point at somebody. */
const telling = (name: string | undefined): string[] =>
  normalizeName(name ?? '')
    .split('_')
    .filter((w) => w.length >= 4 && !COMMON.has(w) && !/^\d+$/.test(w));

/** Where the other project says whose it is: its folder, package, repository and record. */
function namesOf(dir: string): Set<string> {
  const read = (file: string): string => {
    try {
      return readFileSync(join(dir, file), 'utf8');
    } catch {
      return '';
    }
  };
  const words = [...telling(basename(dir)), ...telling(basename(dirname(dir)))];
  try {
    const pkg = JSON.parse(read('package.json')) as { name?: unknown } | null;
    if (typeof pkg?.name === 'string') for (const one of telling(pkg.name)) words.push(one);
  } catch {
    // no package.json, or not readable: the other places remain
  }
  const remote = /^\s*url\s*=\s*\S*[:/]([^/\s]+)\/([^/\s]+?)(?:\.git)?\s*$/m.exec(
    read('.git/config'),
  );
  words.push(...telling(remote?.[1]), ...telling(remote?.[2]));
  try {
    for (const one of telling(readRopaFile(join(dir, ROPA_FILENAME)).controller.name))
      words.push(one);
  } catch {
    // no record, or not readable
  }
  return new Set(words);
}

/** Reads the template. Every problem stops `init` before it writes, and no message quotes the file. */
export function readTemplate(from: string, cwd: string, target: string): Template {
  const given = resolve(cwd, from);
  const file =
    existsSync(given) && statSync(given).isDirectory() ? join(given, CONFIG_FILENAME) : given;
  const fail = (why: string): never => {
    throw new StonekeepError('CONFIG', `--from: ${why}. Nothing was written`);
  };
  if (!existsSync(file)) return fail('there is no configuration file at this path');
  const dir = dirname(file);
  if (resolve(dir) === resolve(target)) return fail('the template is the project itself');
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    return fail('the configuration file is not valid JSON');
  }
  const parsed = configSchema.safeParse(raw);
  if (!parsed.success) return fail('the file is not a configuration of Stonekeep');
  const config = parsed.data;

  const names = namesOf(dir);
  const speaks = (text: string): boolean => {
    const words = new Set(normalizeName(text.replace(/\\[a-z]/gi, ' ')).split('_'));
    const flat = normalizeName(text).replace(/_/g, '');
    return [...names].some((n) => words.has(n) || flat.includes(n));
  };
  const rules = config.extraRules.map((r) => {
    const rule = ruleSchema.safeParse(r);
    if (!rule.success) return fail('one of the extra rules is not valid');
    // without the description, which is free text of people
    const { id, category, match, exclude, formats, ...more } = rule.data;
    const { formatConfidence, typeAdjustments, doubts, tableDoubts, usual, types, ...last } = more;
    const { typeConfidence, ...rest } = last;
    // a part added to the format later: nobody has decided yet whether it may name the other client
    if (Object.keys(rest).some((key) => key !== 'description'))
      return fail('an extra rule has a part that cannot be taken over yet');
    return {
      id,
      category,
      match: match.map((m) => {
        if ('pattern' in m) return m;
        const { alone, head, ...rest } = m;
        return { ...rest, ...(alone ? { alone } : {}), ...(head ? { head } : {}) };
      }),
      ...(exclude.length > 0 ? { exclude } : {}),
      ...(formats.length > 0 ? { formats, formatConfidence } : {}),
      ...(typeAdjustments ? { typeAdjustments } : {}),
      ...(doubts.length > 0 ? { doubts } : {}),
      ...(tableDoubts.length > 0 ? { tableDoubts } : {}),
      ...(usual !== '' ? { usual } : {}),
      ...(types.length > 0 ? { types, typeConfidence } : {}),
    };
  });
  const extraRules = rules.filter((r) => !speaks(JSON.stringify(r)));

  let blocking: readonly ReviewRule[] = [];
  let policyUnread = false;
  const policyFile = join(dir, POLICY_FILENAME);
  if (existsSync(policyFile)) {
    try {
      ({ blocking } = parsePolicy(readFileSync(policyFile, 'utf8'), POLICY_FILENAME));
    } catch {
      policyUnread = true;
    }
  }
  return {
    config: {
      minConfidence: config.minConfidence,
      exclude: [],
      overrides: {},
      ...(extraRules.length > 0 ? { extraRules } : {}),
    },
    blocking,
    ruleIds: extraRules.map((r) => r.id),
    left: {
      overrides: Object.keys(config.overrides).length,
      exclude: config.exclude.length,
      naming: rules.length - extraRules.length,
      files:
        Number(config.rulesFile !== undefined) +
        Number(config.flows !== undefined) +
        Number(config.datamap !== DEFAULT_DATAMAP_FILENAME),
      policyUnread,
    },
  };
}

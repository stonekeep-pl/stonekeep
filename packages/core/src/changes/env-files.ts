/**
 * `.env` files of a change. A project that commits one (Symfony, Next.js, a Laravel shop that deploys from
 * the repository) can send its data to another company without a changed line of code: `CRM_URL` gets
 * another host. Read here is the name of each variable and the host of its address, and nothing else: no
 * path, no login, no other value.
 *
 * Nobody can tell from the code whether the server reads such a file, so what is found here is a question
 * and never a stop.
 */
import { hostOf, isOwnHost } from '../flows/paths/address.js';
import type { PathFinding } from '../flows/paths/report.js';

const ENV_FILE = /(?:^|\/)\.env(?:\.[\w-]+)*$/;
/** Examples to copy from, and the settings of test runs: no server of the shop reads them. */
const NOT_OF_SERVER = /\.(?:example|sample|dist|template|tpl|defaults?|test|testing|ci)$/i;
/** A file this long is no list of settings. */
const MAX_LINES = 5000;

/** `.env`, `.env.production`, `config/.env.local`: a file that a server may read its variables from. */
export const isServerEnvFile = (path: string): boolean =>
  ENV_FILE.test(path) && !NOT_OF_SERVER.test(path);

export interface EnvAddress {
  /** The name of the variable. */
  name: string;
  host: string;
  line: number;
}

/**
 * `PARTNER_HOST=api.partner.example`: a variable that by its name holds a host, and a value that is a name of
 * the public network and nothing more. The code puts `https://` before it.
 */
export function bareHost(name: string, value: string): string | undefined {
  if (!/(?:HOST(?:NAME)?|DOMAIN|DOMENA|FQDN|SERVER|SERWER)$/i.test(name)) return undefined;
  const [, host] =
    /^([a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,})(?::\d{1,5})?$/i.exec(value.trim()) ?? [];
  return host?.toLowerCase();
}

/** The variables of the file that hold an address whose host is written out. The last one of a name counts. */
export function envAddresses(text: string): EnvAddress[] {
  const found = new Map<string, EnvAddress>();
  for (const [i, row] of text.split(/\r?\n/).slice(0, MAX_LINES).entries()) {
    const [, name, rest] =
      /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_.]*)\s*=\s*(.*)$/.exec(row) ?? [];
    if (name === undefined || rest === undefined) continue;
    const quoted = /^(["'])(.*?)\1/.exec(rest)?.[2];
    const value = quoted ?? rest.replace(/\s+#.*$/, '').trim();
    const host = hostOf([value])?.host ?? bareHost(name, value);
    // a later line without an address takes the earlier one away
    if (host === undefined || host === '') found.delete(name);
    else found.set(name, { name, host, line: i + 1 });
  }
  return [...found.values()];
}

export interface EnvChange extends EnvAddress {
  file: string;
}

/**
 * Variables that lead to another host than in the earlier version of the same file. A host of the own
 * network is none: whose machine that is, the file does not say, and no other company is behind it.
 */
export function changedEnvAddresses(
  files: readonly { path: string; before: string | undefined; now: string }[],
): EnvChange[] {
  return files
    .filter((f) => isServerEnvFile(f.path))
    .flatMap(({ path, before, now }) => {
      const was = new Map(envAddresses(before ?? '').map((a) => [a.name, a.host]));
      return envAddresses(now)
        .filter((a) => was.get(a.name) !== a.host && !isOwnHost(a.host))
        .map((a) => ({ ...a, file: path }));
    });
}

type Targets = Readonly<
  Record<string, { name: string; kind: PathFinding['sink']['recipient']['kind'] }>
>;

/**
 * The paths that leave through such a variable, said once more for the host of the file. `used`: the
 * changes that a path goes through; the others lead somewhere, and no data of a person was found on the way.
 * `isNew`: the path itself comes with this change. Then the recipient that the settings name for the
 * variable and the host that a file gives it are one question about one recipient, and are said once.
 */
export function findingsThroughEnv(
  findings: readonly PathFinding[],
  changes: readonly EnvChange[],
  targets: Targets,
  isNew: (finding: PathFinding) => boolean = () => false,
): { findings: PathFinding[]; used: EnvChange[] } {
  const out: PathFinding[] = [];
  const used = new Set<EnvChange>();
  for (const c of changes) {
    const declared = Object.hasOwn(targets, c.name) ? targets[c.name] : undefined;
    const named = Object.hasOwn(targets, c.host) ? targets[c.host] : undefined;
    for (const f of findings) {
      const { recipient } = f.sink;
      const goesThrough =
        recipient.constant === c.name ||
        (recipient.basis === 'constant_name' && recipient.name.split('.').pop() === c.name) ||
        (recipient.basis === 'configuration' && recipient.name === declared?.name);
      if (!goesThrough) continue;
      used.add(c);
      // the settings say who this host is, and it is the one that gets the field already
      if ((recipient.host ?? recipient.name) === (named?.name ?? c.host)) continue;
      // asked about under the name of the settings already, for the first time: the same recipient
      if (recipient.basis === 'configuration' && recipient.name === declared?.name && isNew(f))
        continue;
      out.push({
        ...f,
        id: `${f.id}|${c.host}`,
        variant: `${f.variant}|${c.host}`,
        former: undefined,
        sink: {
          ...f.sink,
          recipient: named
            ? { name: named.name, kind: named.kind, basis: 'configuration' }
            : {
                name: c.host,
                kind: 'external_service',
                basis: 'written_address',
                constant: c.name,
              },
          location: { ...f.sink.location, file: c.file, line: c.line, column: 1 },
        },
        alsoAt: [],
        // whether the server reads this file, the code does not say
        certainty: f.certainty === 'needs_review' ? f.certainty : 'uncertain',
      });
    }
  }
  return { findings: out, used: [...used] };
}

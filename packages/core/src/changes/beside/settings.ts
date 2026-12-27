/**
 * The address behind a variable. The code says `process.env.PARTNER_URL`, and a file of the repository says
 * which host that is: `.env.example`, `docker-compose.yml`, `ENV` of a Dockerfile, `env:` of a GitHub
 * workflow, `variables:` of GitLab CI. Read here is the name of each variable and the host of its address,
 * and nothing else: no path, no login, no key, no other value.
 *
 * A host is taken for another company only when it is a real name of the public network. `example.com`,
 * `localhost`, the name of a service of compose and an address inside of the own network prove nothing.
 * `.env` itself and its kinds for the machine of a developer (`.env.local`, `.env.development`) stay with
 * `env-files.ts`: nobody can tell from the code whether the server reads them, so they only ask. A file that
 * is named for the server (`.env.production`, `.env.staging`) and a file that compose loads with `env_file`
 * say what runs there, as compose itself does.
 */
import { posix } from 'node:path';
import { LineCounter, isAlias, isMap, isScalar, isSeq, parseDocument, visit } from 'yaml';
import { hostOf, isOwnHost } from '../../flows/paths/address.js';
import { bareHost, envAddresses } from '../env-files.js';
import type { BesideFile } from './common.js';

const ENV_EXAMPLE = /(?:^|\/)\.env(?:\.[\w-]+)*\.(?:example|sample|dist|template|tpl|defaults?)$/i;
const COMPOSE = /(?:^|\/)(?:docker-)?compose(?:[.-][\w-]+)*\.ya?ml$/i;
const DOCKERFILE =
  /(?:^|\/)(?:(?:[\w-]+\.)?(?:Dockerfile|Containerfile)(?:\.[\w.-]+)?|[\w.-]+\.dockerfile)$/i;
const CI =
  /^(?:\.github\/workflows\/[^/]+\.ya?ml|\.gitlab-ci\.ya?ml|\.gitlab\/ci\/.+\.ya?ml|\.circleci\/config\.ya?ml|bitbucket-pipelines\.ya?ml)$/i;
/** A file this long is no list of settings. */
const MAX_SIZE = 500_000;

export type SettingsKind = 'env-example' | 'compose' | 'dockerfile' | 'ci';

/** `.env.production`, `.env.staging`: written for the server. `.env.production.local` is of one machine again. */
const SERVER_ENV =
  /(?:^|\/)\.env\.(?:production|prod|staging|stage|live|release|preprod)(?:\.(?!local$)[\w-]+)*$/i;
export const isProductionEnv = (path: string): boolean => SERVER_ENV.test(path);

/** A list of variables that says what runs on the server, whatever its name: see `envFilesOf`. */
export interface ServerEnvFile extends BesideFile {
  isEnv: true;
}

export const settingsKind = (path: string): SettingsKind | undefined =>
  ENV_EXAMPLE.test(path)
    ? 'env-example'
    : COMPOSE.test(path)
      ? 'compose'
      : DOCKERFILE.test(path)
        ? 'dockerfile'
        : CI.test(path)
          ? 'ci'
          : undefined;

/** What such a file is called in a sentence for a person. */
export const SETTINGS_PL: Readonly<Record<SettingsKind, string>> = {
  'env-example': 'wzorze pliku .env',
  compose: 'pliku docker-compose',
  dockerfile: 'pliku Dockerfile',
  ci: 'ustawieniach CI',
};

export interface SettingsAddress {
  /** The name of the variable. */
  name: string;
  host: string;
  line: number;
}

/**
 * Names that are reserved for examples and tests (RFC 2606, RFC 6761), and the words that people put where
 * a real name has to be typed.
 */
const EXAMPLE_HOST =
  /(?:^|\.)(?:example\.(?:com|org|net|pl|eu)|example|invalid|test|localhost)$|(?:^|[.-])(?:your|twoj[ae]?|changeme|placeholder|yourcompany|mycompany|yourdomain|mydomain|acme|xxx+)(?:[.-]|$)|(?:^|\.)(?:domain|domena|foo|bar|host|hostname|server|firma|company|site|website)\.(?:com|pl|tld|org|net|eu)$/i;

/** A host that says who gets the data: outside, and no example. */
export const isRealOutsideHost = (host: string): boolean =>
  host !== '' && !isOwnHost(host) && !EXAMPLE_HOST.test(host);

/** `${PARTNER_URL:-https://api.partner.example}`: the default stands for the variable until it is set. */
const defaultOf = (value: string): string =>
  /^\$\{[A-Za-z_]\w*:?-(.*)\}$/.exec(value.trim())?.[1] ?? value;

function hostIn(value: string, name = ''): string | undefined {
  const text = defaultOf(value.trim().replace(/^(["'])(.*)\1$/, '$2'));
  const bare = bareHost(name, text);
  if (bare !== undefined) return bare;
  // a value of the run (`${{ secrets.X }}`, `$HOST`) is no address that anybody can read here
  if (/\$[{(A-Za-z_]/.test(text.split(/[/?#]/).slice(0, 3).join('/'))) return undefined;
  const host = hostOf([text])?.host;
  return host === undefined || host === '' ? undefined : host;
}

function fromYaml(text: string): SettingsAddress[] {
  const lines = new LineCounter();
  const doc = parseDocument(text, { lineCounter: lines, merge: true, uniqueKeys: false });
  const out: SettingsAddress[] = [];
  const lineAt = (node: unknown): number => {
    const range = (node as { range?: [number, number, number] | null }).range;
    return range ? lines.linePos(range[0]).line : 1;
  };
  const add = (name: unknown, value: unknown, node: unknown): void => {
    if (typeof name !== 'string' || typeof value !== 'string') return;
    if (!/^[A-Za-z_][A-Za-z0-9_.]*$/.test(name)) return;
    const host = hostIn(value, name);
    if (host !== undefined) out.push({ name, host, line: lineAt(node) });
  };
  visit(doc, {
    Pair(_, pair) {
      const key = isScalar(pair.key) ? pair.key.value : undefined;
      if (key !== 'environment' && key !== 'env' && key !== 'variables' && key !== 'args') return;
      // `environment: *common`
      const value = isAlias(pair.value) ? pair.value.resolve(doc) : pair.value;
      const ofMap = (map: unknown, depth: number): void => {
        if (!isMap(map) || depth > 4) return;
        for (const item of map.items) {
          if (!isScalar(item.key)) continue;
          // `<<: *common`, or a list of them: the variables of the anchor are set here too
          if (item.key.value === '<<' || typeof item.key.value === 'symbol') {
            const merged = isSeq(item.value) ? item.value.items : [item.value];
            for (const one of merged) ofMap(isAlias(one) ? one.resolve(doc) : one, depth + 1);
            continue;
          }
          // GitLab: `NAME: { value: …, description: … }`
          const inner = isMap(item.value) ? item.value.get('value', true) : item.value;
          if (isScalar(inner)) add(item.key.value, inner.value, item.key);
        }
      };
      if (isMap(value)) ofMap(value, 0);
      else if (isSeq(value))
        for (const item of value.items) {
          if (!isScalar(item) || typeof item.value !== 'string') continue;
          const [, name, rest] = /^([A-Za-z_][A-Za-z0-9_.]*)=(.*)$/s.exec(item.value) ?? [];
          add(name, rest, item);
        }
    },
  });
  return out;
}

function fromDockerfile(text: string): SettingsAddress[] {
  const out: SettingsAddress[] = [];
  const rows = text.split(/\r?\n/);
  for (let i = 0; i < rows.length; i++) {
    const first = i;
    let row = rows[i] ?? '';
    while (/\\\s*$/.test(row) && i + 1 < rows.length)
      row = row.replace(/\\\s*$/, ' ') + (rows[++i] ?? '');
    const [, word, rest] = /^\s*(ENV|ARG)\s+(.*)$/i.exec(row) ?? [];
    if (word === undefined || rest === undefined) continue;
    const pairs = [...rest.matchAll(/([A-Za-z_][A-Za-z0-9_]*)=("(?:[^"\\]|\\.)*"|'[^']*'|\S*)/g)];
    if (pairs.length > 0)
      for (const m of pairs) {
        const host = hostIn(m[2] ?? '', m[1]);
        if (host !== undefined) out.push({ name: m[1] ?? '', host, line: first + 1 });
      }
    else {
      // the older form: `ENV NAME value`
      const [, name, value] = /^([A-Za-z_][A-Za-z0-9_]*)\s+(.+)$/.exec(rest.trim()) ?? [];
      const host = name === undefined || value === undefined ? undefined : hostIn(value, name);
      if (name !== undefined && host !== undefined) out.push({ name, host, line: first + 1 });
    }
  }
  return out;
}

/**
 * The files that a compose file loads the variables of a service from: `env_file: ./a.env`, a list of them,
 * or `- path: ./a.env`. As paths of the repository; one that leads out of it is left out.
 */
export function envFilesOf(file: BesideFile): string[] {
  if (!COMPOSE.test(file.path) || file.text.length > MAX_SIZE) return [];
  const out = new Set<string>();
  const add = (value: unknown): void => {
    if (typeof value !== 'string' || value.includes('$') || /^(?:[\\/]|[A-Za-z]:|~)/.test(value))
      return;
    const path = posix.normalize(posix.join(posix.dirname(file.path), value.replaceAll('\\', '/')));
    if (path !== '..' && !path.startsWith('../') && path !== '.') out.add(path);
  };
  try {
    const doc = parseDocument(file.text, { merge: true, uniqueKeys: false });
    visit(doc, {
      Pair(_, pair) {
        if (!isScalar(pair.key) || pair.key.value !== 'env_file') return;
        const value = isAlias(pair.value) ? pair.value.resolve(doc) : pair.value;
        if (isScalar(value)) add(value.value);
        else if (isSeq(value))
          for (const item of value.items)
            if (isScalar(item)) add(item.value);
            else if (isMap(item)) add(item.get('path'));
      },
    });
  } catch {
    return [];
  }
  return [...out].sort();
}

const isEnvList = (file: BesideFile): boolean => (file as Partial<ServerEnvFile>).isEnv === true;

/** The variables of a file of settings that hold an address whose host is written out. */
export function settingsAddresses(file: BesideFile): SettingsAddress[] {
  const kind = isEnvList(file) ? 'env-example' : settingsKind(file.path);
  if (kind === undefined || file.text.length > MAX_SIZE) return [];
  try {
    if (kind === 'env-example') return envAddresses(file.text);
    if (kind === 'dockerfile') return fromDockerfile(file.text);
    return fromYaml(file.text);
  } catch {
    // a file that cannot be read gives no address
    return [];
  }
}

/**
 * Does this file say what runs on the server? compose, a Dockerfile, CI, an `.env` for the server. A pattern
 * to copy from (`.env.example`) says what a developer is to type on a machine of their own.
 */
export const saysServer = (file: BesideFile): boolean =>
  isEnvList(file) || (settingsKind(file.path) ?? 'env-example') !== 'env-example';

/**
 * For each variable, the hosts of other companies that the files of one version give it. `only`: of the
 * files that say what runs on the server, or of the patterns alone.
 */
export function outsideHosts(
  files: readonly BesideFile[],
  only?: 'server' | 'pattern',
): Map<string, string[]> {
  const out = new Map<string, string[]>();
  for (const file of [...files].sort((a, b) => (a.path < b.path ? -1 : 1))) {
    if (only !== undefined && saysServer(file) !== (only === 'server')) continue;
    for (const { name, host } of settingsAddresses(file)) {
      if (!isRealOutsideHost(host)) continue;
      const list = out.get(name) ?? [];
      if (!list.includes(host)) out.set(name, [...list, host]);
    }
  }
  return out;
}

export interface SettingsChange extends SettingsAddress {
  file: string;
}

/** Variables that such a file gives another outside host than its earlier version did. */
export function changedSettingsAddresses(
  files: readonly { path: string; before: string | undefined; now: string }[],
): SettingsChange[] {
  return files.flatMap(({ path, before, now }) => {
    const was = new Set(
      settingsAddresses({ path, text: before ?? '' }).map((a) => `${a.name}\u0000${a.host}`),
    );
    return settingsAddresses({ path, text: now })
      .filter((a) => !was.has(`${a.name}\u0000${a.host}`) && isRealOutsideHost(a.host))
      .map((a) => ({ ...a, file: path }));
  });
}

/**
 * A service that a project describes itself (`stonekeep.uslugi/<id>.json`) names its own host, so a
 * cloned repository could send a secret of this computer and a person's address wherever it likes.
 * Such a service therefore runs only after a person on this computer has approved exactly this
 * description and exactly this entry of the connector file. The approval lives outside the project,
 * and any change of either file asks again.
 */
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve, isAbsolute } from 'node:path';
import { StonekeepError } from '@stonekeep/core';
import { definedHost } from './connector.js';
import { OWN_DEFINITIONS_FOLDER, readOwnFiles, type OwnFile } from './own.js';
import { oneLine, type ServiceDefinition } from './schema.js';

type Env = Readonly<Record<string, string | undefined>>;

export interface ApprovalNeed {
  /** The id of the own service, which is also the `type` of the entry. */
  service: string;
  /** Where the requests go: the address of the entry, or the host of the description. */
  address: string;
  /** The references of the secrets, by name. Never a value. */
  secrets: string[];
  /** Which data of the person leave this computer, in Polish. */
  dataPl: string[];
  /** One hash of the project folder, the description file and the entry. */
  digest: string;
}

const sha = (text: string | Buffer): string => createHash('sha256').update(text).digest('hex');

/** The same entry written in another order of keys is the same entry. */
function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (typeof value === 'object' && value !== null)
    return `{${Object.keys(value)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${canonical((value as Record<string, unknown>)[k])}`)
      .join(',')}}`;
  return value === undefined ? 'null' : JSON.stringify(value);
}

export { oneLine };

const SECRET_REF = /^[a-z][a-z0-9-]*:\S+$/;

function secretRefs(entry: Record<string, unknown>): string[] {
  return Object.entries(entry)
    .filter(
      (e): e is [string, string] =>
        e[0] !== 'apiBase' && typeof e[1] === 'string' && SECRET_REF.test(e[1]),
    )
    .map(([, v]) => v);
}

/** The beginning of every variable that may hold a secret of this own service. */
export function ownSecretPrefix(id: string): string {
  return `USLUGA_${id.toUpperCase().replace(/[^A-Z0-9]/g, '_')}_`;
}

const where = (d: ServiceDefinition): string[] => {
  const find = d.record.find;
  const what = find.by === 'phone' ? 'numer telefonu osoby' : 'adres e-mail osoby';
  return [`${what} (w zapytaniu ${find.method} ${find.path})`];
};

/**
 * The own services among these entries, each with what a person has to see before approving it.
 * Throws when an entry of an own service asks for a secret that does not belong to that service.
 */
export function approvalNeeds(
  entries: readonly unknown[],
  projectDir: string,
  /** The descriptions as they were read for this run; read here when nobody has them yet. */
  files: readonly OwnFile[] = readOwnFiles(projectDir),
): ApprovalNeed[] {
  const own = new Map(files.map((f) => [f.definition.id, f]));
  if (own.size === 0) return [];
  const project = realpathSync(resolve(projectDir));
  const needs: ApprovalNeed[] = [];
  for (const raw of entries) {
    if (typeof raw !== 'object' || raw === null) continue;
    const entry = raw as Record<string, unknown>;
    const read = own.get(String(entry['type']));
    if (!read) continue;
    const d = read.definition;
    const secrets = secretRefs(entry);
    const prefix = ownSecretPrefix(d.id);
    for (const ref of secrets)
      if (!ref.startsWith(`env:${prefix}`) || ref.length === `env:${prefix}`.length)
        throw new StonekeepError(
          'CONFIG',
          `Usługa ${oneLine(d.id)} to definicja własna z folderu ${OWN_DEFINITIONS_FOLDER}, a jej wpis prosi o sekret ${oneLine(ref)}. ` +
            `Własna usługa dostaje tylko zmienne środowiska o nazwie zaczynającej się od ${prefix} (na przykład env:${prefix}KEY), ` +
            'nigdy adres bazy, inną zmienną ani plik. Niczego nie wysłano.',
        );
    const base = entry['apiBase'];
    needs.push({
      service: d.id,
      address: typeof base === 'string' ? base : `https://${definedHost(d, entry)}`,
      secrets,
      dataPl: where(d),
      digest: sha(canonical([project, d.id, read.digest, canonical(entry)])),
    });
  }
  return needs;
}

const inside = (parent: string, child: string): boolean => {
  const rel = relative(parent, child);
  return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel));
};

/**
 * The file of approvals of this user. Never inside the project: a repository must not be able to
 * bring its own approval. `undefined` when this computer names no place for it.
 */
export function approvalFile(env: Env, projectDir: string): string | undefined {
  const dir =
    env['STONEKEEP_CONFIG_DIR'] ??
    (env['APPDATA'] !== undefined && env['APPDATA'] !== ''
      ? join(env['APPDATA'], 'stonekeep')
      : env['XDG_CONFIG_HOME'] !== undefined && env['XDG_CONFIG_HOME'] !== ''
        ? join(env['XDG_CONFIG_HOME'], 'stonekeep')
        : env['HOME'] !== undefined && env['HOME'] !== ''
          ? join(env['HOME'], '.config', 'stonekeep')
          : undefined);
  if (dir === undefined || dir === '' || !isAbsolute(dir)) return undefined;
  const real = (p: string): string => {
    let at = resolve(p);
    const rest: string[] = [];
    while (!existsSync(at) && dirname(at) !== at) {
      rest.unshift(at.slice(dirname(at).length));
      at = dirname(at);
    }
    return join(realpathSync(at), ...rest);
  };
  if (inside(real(projectDir), real(dir))) return undefined;
  return join(dir, 'zatwierdzone-uslugi.json');
}

interface Stored {
  version: 1;
  approvals: { digest: string; service: string; project: string; address: string; at: string }[];
}

function readStore(file: string | undefined): Stored {
  const empty: Stored = { version: 1, approvals: [] };
  if (file === undefined || !existsSync(file)) return empty;
  try {
    const parsed = JSON.parse(readFileSync(file, 'utf8')) as {
      version?: unknown;
      approvals?: unknown;
    };
    if (parsed.version !== 1 || !Array.isArray(parsed.approvals)) return empty;
    return { version: 1, approvals: parsed.approvals as Stored['approvals'] };
  } catch {
    // an unreadable file approves nothing
    return empty;
  }
}

/** The needs that nobody on this computer has approved in exactly this form. */
export function unapproved(
  needs: readonly ApprovalNeed[],
  env: Env,
  projectDir: string,
): ApprovalNeed[] {
  if (needs.length === 0) return [];
  const known = new Set(readStore(approvalFile(env, projectDir)).approvals.map((a) => a.digest));
  return needs.filter((n) => !known.has(n.digest));
}

/** Writes the approval of a person. The caller has shown the card and got a clear yes. */
export function recordApproval(
  need: ApprovalNeed,
  env: Env,
  projectDir: string,
  now: Date = new Date(),
): string {
  const file = approvalFile(env, projectDir);
  if (file === undefined)
    throw new StonekeepError(
      'CONFIG',
      'Nie ma gdzie zapisać zatwierdzenia: miejsce na ustawienia użytkownika jest nieznane albo leży w folderze projektu. ' +
        'Ustaw zmienną STONEKEEP_CONFIG_DIR na folder poza projektem.',
    );
  const store = readStore(file);
  // an older approval of the same service in the same project is replaced: only one form is valid
  const project = realpathSync(resolve(projectDir));
  store.approvals = store.approvals.filter(
    (a) => !(a.service === need.service && a.project === project) && a.digest !== need.digest,
  );
  store.approvals.push({
    digest: need.digest,
    service: need.service,
    project,
    address: need.address,
    at: now.toISOString(),
  });
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, `${JSON.stringify(store, null, 2)}\n`, { mode: 0o600 });
  return file;
}

/** What a person reads before the question. One line each; nothing of a secret but its name. */
export function approvalCardPl(need: ApprovalNeed): string[] {
  return [
    `Własna usługa: ${oneLine(need.service)} (opis z pliku ${OWN_DEFINITIONS_FOLDER}/${oneLine(need.service)}.json, nikt poza autorem go nie sprawdził)`,
    `  Dokąd pójdą zapytania: ${oneLine(need.address)}`,
    `  Jakie sekrety tam pójdą (nazwy, nie wartości): ${need.secrets.map(oneLine).join(', ') || 'żadne'}`,
    `  Jakie dane osoby tam pójdą: ${need.dataPl.map(oneLine).join('; ')}`,
    '  Stonekeep nie zna tego adresu jako adresu żadnego dostawcy i nie sprawdza, do kogo należy. To, że jest właściwy, potwierdzasz Ty.',
    '  Zatwierdzenie jest trwałe: obowiązuje przy każdym następnym uruchomieniu na tym komputerze, także bez pytania, dopóki nie zmieni się opis, wpis w stonekeep.connector.yaml albo folder projektu. Po każdej takiej zmianie pytamy ponownie.',
  ];
}

export const approveCommand = (service: string): string => `stonekeep uslugi zatwierdz ${service}`;

/** Refuses the whole run when an own service is not approved: before any secret is read. */
export function assertOwnApproved(
  entries: readonly unknown[],
  env: Env,
  projectDir: string,
  files?: readonly OwnFile[],
): void {
  const missing = unapproved(approvalNeeds(entries, projectDir, files), env, projectDir);
  if (missing.length === 0) return;
  throw new StonekeepError(
    'CONFIG',
    missing
      .map(
        (n) =>
          `Usługa ${oneLine(n.service)} to definicja własna i nikt na tym komputerze nie zatwierdził jej w tej postaci, ` +
          `więc Stonekeep nie odczytał żadnego sekretu i niczego nie wysłał pod ${oneLine(n.address)}. ` +
          `Obejrzyj, dokąd i co miałoby pójść, i zatwierdź w terminalu: ${approveCommand(n.service)}`,
      )
      .join('\n'),
  );
}

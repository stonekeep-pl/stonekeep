/**
 * Descriptions of services that a user or an agency adds: JSON files in the folder `stonekeep.uslugi`
 * of the project. Each is checked as strictly as a built-in one, and one bad file refuses them all:
 * a half-read folder would silently leave a service out of a request.
 */
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { StonekeepError } from '@stonekeep/core';
import type { ConnectorRegistry } from '../registry.js';
import { definedPlugin } from './connector.js';
import { oneLine, parseServiceDefinition, type ServiceDefinition } from './schema.js';

export const OWN_DEFINITIONS_FOLDER = 'stonekeep.uslugi';
const MAX_FILES = 50;
const MAX_BYTES = 200_000;

/** A description and the SHA-256 of the very bytes it was parsed from. */
export interface OwnFile {
  definition: ServiceDefinition;
  digest: string;
}

/** The descriptions in the folder of this project. Empty when there is no folder. */
export function readOwnDefinitions(projectDir: string): ServiceDefinition[] {
  return readOwnFiles(projectDir).map((f) => f.definition);
}

/**
 * Each file is read once: what is approved and what runs come from the same bytes, so a file that
 * changes between two reads cannot run under the approval of another text.
 */
export function readOwnFiles(projectDir: string): OwnFile[] {
  const dir = join(projectDir, OWN_DEFINITIONS_FOLDER);
  if (!existsSync(dir)) return [];
  const names = readdirSync(dir)
    .filter((n) => n.endsWith('.json'))
    .sort();
  const refuse = (why: string): never => {
    throw new StonekeepError('CONFIG', `${OWN_DEFINITIONS_FOLDER}: ${why}`);
  };
  if (names.length > MAX_FILES) refuse(`more than ${MAX_FILES} files (za dużo plików)`);
  return names.map((name) => {
    const file = join(dir, name);
    if (statSync(file).size > MAX_BYTES)
      refuse(`${oneLine(name)} is too large (plik jest za duży)`);
    let raw: unknown;
    let bytes: Buffer;
    try {
      bytes = readFileSync(file);
      if (bytes.length > MAX_BYTES) throw new Error('too large');
      raw = JSON.parse(bytes.toString('utf8'));
    } catch {
      return refuse(`${oneLine(name)} is not JSON (to nie jest poprawny JSON)`);
    }
    const parsed = parseServiceDefinition(raw);
    if (!parsed.ok)
      return refuse(
        `${oneLine(name)} is refused (definicja usługi odrzucona):\n${parsed.problems.map((p) => `    - ${p}`).join('\n')}`,
      );
    if (`${parsed.definition.id}.json` !== name)
      return refuse(
        `${oneLine(name)}: the file has to be named after its id, ${parsed.definition.id}.json (nazwa pliku musi być taka jak id)`,
      );
    return {
      definition: parsed.definition,
      digest: createHash('sha256').update(bytes).digest('hex'),
    };
  });
}

/** Adds them as the user's own: unproven, said so everywhere, and erasing refused like in every other. */
export function registerOwnDefinitions(
  registry: ConnectorRegistry,
  definitions: readonly ServiceDefinition[],
): string[] {
  for (const d of definitions) {
    if (registry.get(d.id))
      throw new StonekeepError(
        'CONFIG',
        `${OWN_DEFINITIONS_FOLDER}/${d.id}.json: the name "${d.id}" belongs to a built-in service; choose another id (ta nazwa jest zajęta przez wbudowaną usługę)`,
      );
    registry.register(definedPlugin(d, { origin: 'user', erase: 'refused' }));
  }
  return definitions.map((d) => d.id);
}

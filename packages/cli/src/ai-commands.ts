import { writeFileSync } from 'node:fs';
import { relative, resolve } from 'node:path';
import { StonekeepError, ownFile } from '@stonekeep/core';
import type { Io } from './index.js';

export interface AiFlags {
  connector?: string | undefined;
  datamap?: string | undefined;
  model?: string | undefined;
  out?: string | undefined;
  offline: boolean;
  /** setup: print what would be sent, send nothing. */
  preview?: boolean | undefined;
  /** setup: the names may be sent without a question, e.g. in a script. */
  send?: boolean | undefined;
  /** setup: names to hide, comma-separated and repeatable, or the single word `suggested`. */
  alias?: string[] | undefined;
}

function aliasOption(values: string[] | undefined): readonly string[] | 'suggested' | undefined {
  const names = (values ?? [])
    .flatMap((v) => v.split(','))
    .map((v) => v.trim())
    .filter((v) => v.length > 0);
  if (names.length === 0) return undefined;
  if (!names.includes('suggested')) return names;
  if (names.length > 1) {
    throw new StonekeepError('CONFIG', 'Use either --alias suggested or a list of names, not both');
  }
  return 'suggested';
}

/** `stonekeep setup` and `stonekeep skill`. */
export async function runAiCommand(
  command: 'setup' | 'skill',
  flags: AiFlags,
  io: Io,
): Promise<number> {
  const ai = await import('@stonekeep/ai');
  if (command === 'skill') {
    const file =
      flags.out === undefined
        ? ownFile(io.cwd, resolve(io.cwd, 'SKILL.md'))
        : resolve(io.cwd, flags.out);
    writeFileSync(file, ai.renderSkillMd(), 'utf8');
    io.stdout(`Wrote ${relative(io.cwd, file) || file}\n`);
    return 0;
  }
  const connectorPath = resolve(io.cwd, flags.connector ?? 'stonekeep.connector.yaml');
  const datamapPath = resolve(io.cwd, flags.datamap ?? 'stonekeep-datamap.json');
  const provider = flags.offline
    ? ai.heuristicProvider
    : ai.createAnthropicProvider({ ...(flags.model ? { model: flags.model } : {}) });
  const alias = aliasOption(flags.alias);
  if (!flags.offline && flags.preview !== true) await ai.loadAnthropicSdk();
  try {
    const result = await ai.runSetup({
      root: io.cwd,
      datamapPath,
      connectorPath,
      provider,
      ...(flags.preview === true ? { preview: true } : {}),
      ...(flags.send === true ? { send: true } : {}),
      ...(alias !== undefined ? { alias } : {}),
      io: {
        stdout: io.stdout,
        stderr: io.stderr,
        color: io.color === true,
        ...(io.ask ? { ask: io.ask } : {}),
      },
    });
    if (result.preview?.blocked === true) return 2;
    if (result.notSent === true) return 1;
    return result.saved || !result.changed ? 0 : 1;
  } catch (error) {
    if (error instanceof ai.PrivacyGuardError) {
      io.stderr(
        `error: ${error.message}\nNothing was sent. Rename or exclude the offending identifiers and retry.\n`,
      );
      return 2;
    }
    // SDK errors (auth, network) carry no payload data; surface them without bodies.
    if (
      error instanceof Error &&
      error.name.endsWith('Error') &&
      !(error instanceof StonekeepError)
    ) {
      io.stderr(
        `error: the AI provider request failed (${error.name}). Check ANTHROPIC_API_KEY or run \`ant auth login\`, or use --offline.\n`,
      );
      return 2;
    }
    throw error;
  }
}

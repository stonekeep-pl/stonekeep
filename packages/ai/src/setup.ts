import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import {
  StonekeepError,
  collectSchemaFields,
  errorMessage,
  loadConfig,
  parseYamlText,
  readDataMap,
} from '@stonekeep/core';
import {
  aliasNames,
  restoreProposal,
  similarNames,
  suggestSensitiveNames,
  type AliasedMetadata,
} from './aliases.js';
import { diffLines, renderDiff } from './diff.js';
import { buildSchemaMetadata, type SchemaMetadata } from './metadata.js';
import { PrivacyGuardError, assertSafeToSend } from './guard.js';
import { previewBlocked, previewSend, renderPreviewPl, type SendPreview } from './preview.js';
import { buildPrompt } from './prompt.js';
import type { Proposal } from './proposal.js';
import type { ProposalProvider } from './providers.js';
import { renderProposal } from './render.js';

export interface SetupIo {
  stdout: (text: string) => void;
  stderr: (text: string) => void;
  /** Ask the user; resolves with their raw answer. Absent when not interactive. */
  ask?: (question: string) => Promise<string>;
  color?: boolean;
}

export interface SetupOptions {
  /** Repository root (for schema field context and stonekeep.config.json). */
  root: string;
  datamapPath: string;
  connectorPath: string;
  provider: ProposalProvider | ((metadata: SchemaMetadata) => ProposalProvider);
  io: SetupIo;
  /** Print what would be sent and stop: nothing is sent, nothing is saved. */
  preview?: boolean;
  /**
   * Names to replace by pseudonyms before sending (see `aliasNames`), or 'suggested' for the
   * names `suggestSensitiveNames` finds. Ignored by a local provider, which sends nothing.
   */
  alias?: readonly string[] | 'suggested';
}

export interface SetupResult {
  saved: boolean;
  yaml: string;
  warnings: string[];
  changed: boolean;
  /** Set when `preview` was requested and the provider would send something. */
  preview?: SendPreview;
}

/** Columns hidden from the model that it left unmasked: easy to miss in the diff. */
function unmaskedHidden(proposal: Proposal, metadata: SchemaMetadata, sent: AliasedMetadata) {
  const hidden = new Set(sent.aliases.hiddenNames());
  const masked = new Set(
    proposal.mask.filter((m) => m.strategy !== 'keep').map((m) => `${m.table}.${m.column}`),
  );
  return metadata.entities.flatMap((e) =>
    e.columns
      .filter((c) => c.pii !== null && hidden.has(c.name) && !masked.has(`${e.name}.${c.name}`))
      .map((c) => `${e.name}.${c.name}`),
  );
}

function runPreview(options: SetupOptions, build: () => SchemaMetadata): SetupResult {
  const { io } = options;
  const nothing: SetupResult = { saved: false, yaml: '', warnings: [], changed: false };
  const resolve = (m: SchemaMetadata): ProposalProvider =>
    typeof options.provider === 'function' ? options.provider(m) : options.provider;
  // No schema is needed to ask a provider for its model and whether it is local.
  const provider = resolve({ entities: [] });
  if (provider.local === true) {
    io.stdout(
      'Tryb offline: reguły działają na tym urządzeniu, nic nie jest wysyłane. Nic nie zapisano.\n',
    );
    return nothing;
  }
  const model = provider.model !== undefined ? { model: provider.model } : {};
  let preview: SendPreview;
  let suggested: string[] = [];
  try {
    const metadata = build();
    const sent = hideNames(metadata, options.alias);
    preview = previewSend(sent.metadata, { ...model, aliases: sent.aliases });
    if (sent.aliases.size > 0) {
      io.stdout(`Nazwy zastąpione pseudonimami: ${sent.aliases.hiddenNames().join(', ')}\n\n`);
    }
    suggested = suggestSensitiveNames(sent.metadata);
  } catch (error) {
    if (!(error instanceof PrivacyGuardError)) throw error;
    preview = previewBlocked(error.findings, model);
  }
  io.stdout(renderPreviewPl(preview));
  if (!preview.blocked && suggested.length > 0) {
    io.stdout(
      `\nTe nazwy mogą coś ujawnić, warto rozważyć ich ukrycie: ${suggested.join(', ')}\n` +
        'To podpowiedź na podstawie list słów; może pominąć ważną nazwę.\n',
    );
  }
  return { ...nothing, preview };
}

function hideNames(metadata: SchemaMetadata, alias: SetupOptions['alias']): AliasedMetadata {
  return aliasNames(
    metadata,
    alias === 'suggested' ? suggestSensitiveNames(metadata) : (alias ?? []),
  );
}

/**
 * `stonekeep setup`: datamap -> schema metadata (guarded) -> provider ->
 * validated YAML -> diff -> explicit "Y" -> save. Never saves without an
 * explicit yes, and never in a non-interactive session. With `preview` it stops after showing
 * the request.
 */
export async function runSetup(options: SetupOptions): Promise<SetupResult> {
  const { io } = options;
  const datamap = readDataMap(options.datamapPath);
  const fields = collectSchemaFields(loadConfig(options.root)).fields;
  if (options.preview === true) {
    return runPreview(options, () => buildSchemaMetadata({ datamap, fields }));
  }
  const metadata = buildSchemaMetadata({ datamap, fields });
  const sent = hideNames(metadata, options.alias);
  // A provider that may go online only ever receives the names that are not hidden.
  let provider =
    typeof options.provider === 'function' ? options.provider(sent.metadata) : options.provider;
  const local = provider.local === true;
  if (local && typeof options.provider === 'function') provider = options.provider(metadata);

  const columns = metadata.entities.reduce((n, e) => n + e.columns.length, 0);
  const size = `${metadata.entities.length} entities, ${columns} columns`;
  let proposal: Proposal;
  let unmasked: string[] = [];
  if (local) {
    io.stderr(`Offline: applying local rules to ${size}; nothing is sent.\n`);
    proposal = await provider.propose(buildPrompt(metadata));
  } else {
    const prompt = buildPrompt(sent.metadata);
    assertSafeToSend(prompt); // before saying "Sending"; the provider checks again
    if (sent.aliases.size > 0) {
      io.stderr(`Hidden behind pseudonyms: ${sent.aliases.hiddenNames().join(', ')}\n`);
      const similar = similarNames(sent.metadata, sent.aliases);
      if (similar.length > 0) {
        io.stderr(`warning: similar to a hidden name, but sent as is: ${similar.join(', ')}\n`);
      }
      io.stderr(
        'Other forms of a hidden word may remain. Use --preview to read the exact text first.\n',
      );
    }
    io.stderr(`Sending schema metadata only (${size}; no data values) to ${provider.name}...\n`);
    proposal = restoreProposal(await provider.propose(prompt), sent.aliases);
    unmasked = unmaskedHidden(proposal, metadata, sent);
  }

  let existingText = '';
  let existing: Record<string, unknown> | undefined;
  if (existsSync(options.connectorPath)) {
    existingText = readFileSync(options.connectorPath, 'utf8');
    let parsed: unknown;
    try {
      parsed = parseYamlText(existingText);
    } catch (error) {
      throw new StonekeepError(
        'CONFIG',
        `Cannot parse ${options.connectorPath}: ${errorMessage(error)}`,
      );
    }
    if (typeof parsed === 'object' && parsed !== null) existing = parsed as Record<string, unknown>;
  }
  const rendered = renderProposal(proposal, metadata, existing);
  for (const id of unmasked) {
    rendered.warnings.push(`mask: hidden column "${id}" is personal data but has no strategy`);
  }
  for (const w of rendered.warnings) io.stderr(`warning: ${w}\n`);

  const diff = diffLines(existingText, rendered.yaml);
  const changed = diff.some((l) => l.op !== ' ');
  io.stdout(`\nProposed changes to ${options.connectorPath}:\n\n`);
  io.stdout(renderDiff(diff, io.color === true));
  if (!changed) {
    io.stdout('\nNo changes.\n');
    return { saved: false, yaml: rendered.yaml, warnings: rendered.warnings, changed };
  }
  if (rendered.warnings.some((w) => w.startsWith('invalid:'))) {
    throw new StonekeepError(
      'CONFIG',
      'The proposal is not a valid connector config; nothing was saved',
    );
  }
  if (!io.ask) {
    io.stdout(
      '\nNot an interactive terminal: nothing was saved. Re-run in a terminal to confirm.\n',
    );
    return { saved: false, yaml: rendered.yaml, warnings: rendered.warnings, changed };
  }
  const answer = (
    await io.ask('\nSave these changes? Type "tak" or Y to save, anything else to cancel: ')
  ).trim();
  if (!/^(?:tak|y)$/i.test(answer)) {
    io.stdout('Cancelled: nothing was saved.\n');
    return { saved: false, yaml: rendered.yaml, warnings: rendered.warnings, changed };
  }
  writeFileSync(options.connectorPath, rendered.yaml, 'utf8');
  io.stdout(
    `Saved ${options.connectorPath}. Review it, then run \`stonekeep discover\` to check it against the database.\n`,
  );
  return { saved: true, yaml: rendered.yaml, warnings: rendered.warnings, changed };
}

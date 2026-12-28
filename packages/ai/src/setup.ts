import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import {
  StonekeepError,
  collectSchemaFields,
  errorMessage,
  loadConfig,
  parseYamlText,
  printable,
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
import {
  previewBlocked,
  previewSend,
  renderPayload,
  renderPreviewPl,
  renderSendQuestionEn,
  renderSendQuestionPl,
  type SendPreview,
} from './preview.js';
import { buildPrompt } from './prompt.js';
import type { Proposal } from './proposal.js';
import type { ProposalProvider } from './providers.js';
import { cutMarksPl, renderProposal } from './render.js';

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
   * A person has already agreed that the names go to the provider (`--send`). Without it `runSetup`
   * asks, and sends nothing when there is nobody to ask.
   */
  send?: boolean;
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
  /** Set when the person said no to sending the names: there is no proposal then. */
  notSent?: true;
  /** Set when `preview` was requested and the provider would send something. */
  preview?: SendPreview;
}

const isYes = (answer: string): boolean => /^(?:tak|y)$/i.test(answer.trim());

const suggestionPl = (names: readonly string[]): string =>
  names.length === 0
    ? ''
    : `\nTe nazwy mogą coś ujawnić, warto rozważyć ich ukrycie: ${names.join(', ')}\n` +
      'To podpowiedź na podstawie list słów; może pominąć ważną nazwę.\n';

/** The names leave this device only after a person said so, here or with `--send`. */
async function maySend(
  options: SetupOptions,
  sent: AliasedMetadata,
  lang: 'pl' | 'en',
  model?: string,
): Promise<boolean> {
  if (options.send === true) return true;
  const { io } = options;
  if (!io.ask)
    throw new StonekeepError(
      'SAFETY',
      lang === 'en'
        ? 'Nothing was sent: without a terminal there is nobody to ask whether the names of the schema may go to an AI service. ' +
            'Read the text (stonekeep setup --preview), then run the command with --send, or use --offline, which sends nothing.'
        : 'Nic nie wysłano: bez terminala nie ma kogo zapytać, czy nazwy ze schematu mogą trafić do usługi AI. ' +
            'Przeczytaj treść (stonekeep setup --preview), a potem uruchom polecenie z --send albo użyj --offline, który niczego nie wysyła.',
    );
  const preview = previewSend(sent.metadata, {
    ...(model !== undefined ? { model } : {}),
    aliases: sent.aliases,
  });
  if (preview.blocked) throw new PrivacyGuardError(preview.findings);
  io.stdout(lang === 'en' ? renderSendQuestionEn(preview) : renderSendQuestionPl(preview));
  for (;;) {
    const answer = await io.ask(
      lang === 'en'
        ? 'Send? Type "y", "n" or "show" (the exact text): '
        : 'Wysłać? Wpisz „tak”, „nie” albo „pokaż” (dokładna treść): ',
    );
    if (!/^(?:poka[zż]|show)$/i.test(answer.trim())) return isYes(answer);
    io.stdout(
      lang === 'en'
        ? `\n${renderPayload(preview)}\n`
        : `\n${renderPreviewPl(preview)}${suggestionPl(suggestSensitiveNames(sent.metadata))}\n`,
    );
  }
}

/** More than anybody reads: a model can invent any number of names. */
const MAX_WARNINGS = 50;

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
  if (!preview.blocked) io.stdout(suggestionPl(suggested));
  return { ...nothing, preview };
}

function hideNames(metadata: SchemaMetadata, alias: SetupOptions['alias']): AliasedMetadata {
  return aliasNames(
    metadata,
    alias === 'suggested' ? suggestSensitiveNames(metadata) : (alias ?? []),
  );
}

/**
 * `stonekeep setup`: datamap -> schema metadata (guarded) -> explicit yes to sending -> provider ->
 * validated YAML -> diff -> explicit "Y" -> save. Never saves without an
 * explicit yes, and never in a non-interactive session. With `preview` it stops after showing
 * the request.
 */
/**
 * A warning of the planner (`renderProposal`), in Polish. The list itself stays in English for programs that
 * read the result; a sentence nobody listed here is shown as it is. The part before the first colon is a key
 * of the file and is not translated.
 */
export function warningPl(warning: string): string {
  return cutMarksPl(sentencePl(warning));
}

function sentencePl(warning: string): string {
  const dropped = /^(.+?): unknown (table|column) "(.*)" dropped$/.exec(warning);
  if (dropped)
    return `${dropped[1] ?? ''}: pominięto ${dropped[2] === 'table' ? 'tabelę' : 'kolumnę'} „${dropped[3] ?? ''}”, bo nie ma jej w schemacie`;
  if (warning === 'subject: the proposed subject does not exist in the metadata; fix it before use')
    return 'subject: proponowanej tabeli osoby albo jej klucza nie ma w schemacie; popraw to przed użyciem';
  const unmasked = /^mask: hidden column "(.*)" is personal data but has no strategy$/.exec(
    warning,
  );
  if (unmasked)
    return `mask: ukryta kolumna „${unmasked[1] ?? ''}” zawiera dane osobowe, ale nie ma strategii`;
  const invalid = /^invalid: ([\s\S]*)$/.exec(warning);
  if (invalid) return `błędny wpis: ${invalid[1] ?? ''}`;
  return warning;
}

/** What the run says about the proposal itself. The list of warnings in the result stays as the planner wrote it. */
const SAID = {
  pl: {
    offline: (tables: number, columns: number) =>
      `Bez sieci: propozycja z reguł programu (tabele: ${tables}, kolumny: ${columns}); niczego nie wysłano.`,
    proposed: (file: string) => `Proponowane zmiany w ${file}:`,
    same: 'Bez zmian.',
    noTerminal:
      'Nic nie zapisano: to okno nie przyjmuje odpowiedzi. Otwórz zwykłe okno PowerShell albo Terminal i uruchom to samo polecenie.',
    ask: 'Zapisać te zmiany? Wpisz „tak” albo Y, żeby zapisać. Każda inna odpowiedź anuluje: ',
    cancelled: 'Anulowano: nic nie zapisano.',
    saved: (file: string) => `Zapisano ${file}. Przejrzyj ten plik.`,
    next: 'Adres bazy program bierze ze zmiennej środowiskowej STONEKEEP_DATABASE_URL. Następny krok: stonekeep discover (porówna ten plik z bazą i niczego w niej nie zmieni).',
    warning: 'uwaga',
    moreWarnings: (n: number) => `nie pokazano kolejnych ostrzeżeń: ${n}`,
    hidden: (names: string) => `Nazwy zastąpione pseudonimami: ${names}`,
    similar: (names: string) => `nazwy podobne do ukrytej, ale wysyłane bez zmiany: ${names}`,
    otherForms:
      'Inne formy ukrytego słowa mogły zostać. Dokładną treść przeczytasz najpierw z --preview.',
    sending: (tables: number, columns: number, to: string) =>
      `Wysyłam same nazwy ze schematu (tabele: ${tables}, kolumny: ${columns}; bez wartości z bazy) do ${to}...`,
  },
  en: {
    offline: (tables: number, columns: number) =>
      `Offline: applying local rules to ${tables} entities, ${columns} columns; nothing is sent.`,
    proposed: (file: string) => `Proposed changes to ${file}:`,
    same: 'No changes.',
    noTerminal: 'Not an interactive terminal: nothing was saved. Re-run in a terminal to confirm.',
    ask: 'Save these changes? Type "tak" or Y to save, anything else to cancel: ',
    cancelled: 'Cancelled: nothing was saved.',
    saved: (file: string) => `Saved ${file}. Review it.`,
    next: 'The address of the database is read from the environment variable STONEKEEP_DATABASE_URL. Next: stonekeep discover (checks this file against the database and changes nothing there).',
    warning: 'warning',
    moreWarnings: (n: number) => `${n} more warnings are not shown`,
    hidden: (names: string) => `Hidden behind pseudonyms: ${names}`,
    similar: (names: string) => `similar to a hidden name, but sent as is: ${names}`,
    otherForms:
      'Other forms of a hidden word may remain. Use --preview to read the exact text first.',
    sending: (tables: number, columns: number, to: string) =>
      `Sending schema metadata only (${tables} entities, ${columns} columns; no data values) to ${to}...`,
  },
} as const;

export async function runSetup(options: SetupOptions): Promise<SetupResult> {
  const { io } = options;
  const datamap = readDataMap(options.datamapPath);
  const config = loadConfig(options.root);
  const lang = config.language ?? 'pl';
  const said = SAID[lang];
  const fields = collectSchemaFields(config).fields;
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
  let proposal: Proposal;
  let unmasked: string[] = [];
  if (local) {
    io.stderr(`${said.offline(metadata.entities.length, columns)}\n`);
    proposal = await provider.propose(buildPrompt(metadata));
  } else {
    const prompt = buildPrompt(sent.metadata);
    assertSafeToSend(prompt); // before saying "Sending"; the provider checks again
    if (sent.aliases.size > 0) {
      io.stderr(`${said.hidden(sent.aliases.hiddenNames().join(', '))}\n`);
      const similar = similarNames(sent.metadata, sent.aliases);
      if (similar.length > 0) io.stderr(`${said.warning}: ${said.similar(similar.join(', '))}\n`);
      io.stderr(`${said.otherForms}\n`);
    }
    if (!(await maySend(options, sent, lang, provider.model))) {
      io.stdout(
        lang === 'en'
          ? 'Nothing was sent and nothing was saved.\n'
          : 'Nic nie wysłano i nic nie zapisano.\n',
      );
      return { saved: false, yaml: '', warnings: [], changed: false, notSent: true };
    }
    io.stderr(`${said.sending(metadata.entities.length, columns, provider.name)}\n`);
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
  const rendered = renderProposal(proposal, metadata, existing, {
    lang,
    ...(local ? {} : { model: provider.model ?? provider.name }),
  });
  // First, so that no number of invented names pushes them out of sight.
  rendered.warnings.unshift(
    ...unmasked.map((id) => `mask: hidden column "${id}" is personal data but has no strategy`),
  );
  // What makes the file invalid is never cut off.
  const invalid = rendered.warnings.filter((w) => w.startsWith('invalid:'));
  const others = rendered.warnings.filter((w) => !w.startsWith('invalid:'));
  for (const w of [...others.slice(0, MAX_WARNINGS), ...invalid])
    io.stderr(`${said.warning}: ${printable(lang === 'pl' ? warningPl(w) : w)}\n`);
  if (others.length > MAX_WARNINGS)
    io.stderr(`${said.warning}: ${said.moreWarnings(others.length - MAX_WARNINGS)}\n`);

  const diff = diffLines(existingText, rendered.yaml);
  const changed = diff.some((l) => l.op !== ' ');
  io.stdout(`\n${said.proposed(options.connectorPath)}\n\n`);
  io.stdout(renderDiff(diff, io.color === true));
  if (!changed) {
    io.stdout(`\n${said.same}\n`);
    return { saved: false, yaml: rendered.yaml, warnings: rendered.warnings, changed };
  }
  if (rendered.warnings.some((w) => w.startsWith('invalid:'))) {
    throw new StonekeepError(
      'CONFIG',
      lang === 'pl'
        ? 'Propozycja nie jest poprawnym plikiem konektora (zobacz „błędny wpis” wyżej). Nic nie zapisano.'
        : 'The proposal is not a valid connector config; nothing was saved',
    );
  }
  if (!io.ask) {
    io.stdout(`\n${said.noTerminal}\n${said.next}\n`);
    return { saved: false, yaml: rendered.yaml, warnings: rendered.warnings, changed };
  }
  const answer = await io.ask(`\n${said.ask}`);
  if (!isYes(answer)) {
    io.stdout(`${said.cancelled}\n`);
    return { saved: false, yaml: rendered.yaml, warnings: rendered.warnings, changed };
  }
  writeFileSync(options.connectorPath, rendered.yaml, 'utf8');
  io.stdout(`${said.saved(options.connectorPath)}\n${said.next}\n`);
  return { saved: true, yaml: rendered.yaml, warnings: rendered.warnings, changed };
}

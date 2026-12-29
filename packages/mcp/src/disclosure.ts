/** What the MCP client gets to see of a connector config and of a deletion report. */
import { posix, win32 } from 'node:path';
import { inspectPayload } from '@stonekeep/ai';
import {
  createDefaultRegistry,
  createSaasConnectors,
  type DeletionReport,
  type SaasConnector,
} from '@stonekeep/connectors';
import { StonekeepError } from '@stonekeep/core';
import { assertValid } from './issues.js';

const HIDDEN = '[hidden by stonekeep-mcp]';

type Json = Record<string, unknown>;

function isObject(value: unknown): value is Json {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function mapStrings(value: unknown, fn: (s: string) => string): unknown {
  if (typeof value === 'string') return fn(value);
  if (Array.isArray(value)) return value.map((v) => mapStrings(v, fn));
  if (isObject(value))
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, mapStrings(v, fn)]));
  return value;
}

/**
 * Replace a string that looks like personal data or a secret. Dates stay: approvals and API
 * versions consist of them. This is a pattern check, so it cannot recognise every secret.
 */
function hideSensitive(value: string): string {
  return inspectPayload(value).some((f) => f.kind !== 'date') ? HIDDEN : value;
}

/**
 * A string inside a `saas` entry. Anything of the form `scheme:text` passes as a secret reference,
 * including a key pasted after a colon, so only references to environment variables are shown.
 */
function shownSaasValue(value: string): string {
  if (/^env:[A-Z_][A-Z0-9_]*$/.test(value)) return value;
  if (value.startsWith('file:')) return `file:${HIDDEN}`;
  if (/^https?:/i.test(value) && URL.canParse(value)) {
    const url = new URL(value);
    return url.href === `${url.origin}/` ? value : `${url.origin}/${HIDDEN}`;
  }
  return /^[\w.-]{1,64}$/.test(value) ? value : HIDDEN;
}

/** Only the plugin's schema knows the settings. Entries that fail it are reduced to their name. */
function shownSaas(entry: unknown): unknown {
  if (!isObject(entry)) return HIDDEN;
  const plugin = createDefaultRegistry().get(String(entry.type));
  if (plugin?.configSchema.safeParse(entry).success === true)
    return mapStrings(entry, shownSaasValue);
  return {
    type: entry.type,
    ...(entry.name !== undefined ? { name: entry.name } : {}),
    settings: HIDDEN,
  };
}

/** Hide a path that tells where the project or its neighbours are on this machine. */
function shownPath(path: unknown, isInside: (path: string) => boolean): unknown {
  if (typeof path !== 'string') return path;
  const local = !win32.isAbsolute(path) && !posix.isAbsolute(path) && !/^[A-Za-z]:/.test(path);
  return local && isInside(path) ? path : HIDDEN;
}

function shownApproval(approval: unknown): unknown {
  if (!isObject(approval)) return HIDDEN;
  const { resource } = approval;
  const named = typeof resource === 'string' && /^[\p{L}\p{N}_.*-]{1,128}$/u.test(resource);
  return {
    ...approval,
    resource: named ? resource : HIDDEN,
    reference: HIDDEN,
    approvedBy: HIDDEN,
  };
}

/** The names stay, the values are free text or come from the database. */
const allHidden = (value: Json): Json =>
  Object.fromEntries(Object.keys(value).map((k) => [k, HIDDEN]));

/** `retain` holds free text and a literal from the database (the id of a placeholder row). */
function shownTable(raw: unknown): unknown {
  if (!isObject(raw)) return raw;
  const table: Json = {
    ...raw,
    ...(Array.isArray(raw.keep)
      ? { keep: raw.keep.map((k) => (isObject(k) ? { ...k, reason: HIDDEN } : HIDDEN)) }
      : {}),
    ...(raw.erase !== undefined ? { erase: HIDDEN } : {}),
    ...(isObject(raw.sharedRows) ? { sharedRows: { ...raw.sharedRows, reason: HIDDEN } } : {}),
    ...(isObject(raw.placeholder) ? { placeholder: allHidden(raw.placeholder) } : {}),
  };
  if (!isObject(table.retain)) return table;
  const { reference } = table.retain;
  return {
    ...table,
    retain: {
      ...table.retain,
      reason: HIDDEN,
      ...(reference === undefined || reference === null ? {} : { reference: HIDDEN }),
    },
  };
}

/**
 * An existing, valid connector config as the client may see it. `isInside` tells whether a path
 * written in the config stays in the workspace.
 */
export function shownConnector(
  raw: Json,
  isInside: (path: string) => boolean,
): { config: Json; warnings: string[] } {
  const config = { ...raw };
  if (config.datamap !== undefined) config.datamap = shownPath(config.datamap, isInside);
  if (isObject(config.consent) && config.consent.ledger !== undefined)
    config.consent = { ...config.consent, ledger: shownPath(config.consent.ledger, isInside) };
  if (isObject(config.retention) && config.retention.rules !== undefined)
    config.retention = { ...config.retention, rules: shownPath(config.retention.rules, isInside) };
  if (Array.isArray(config.saas)) config.saas = config.saas.map(shownSaas);
  if (Array.isArray(config.retentionApprovals))
    config.retentionApprovals = config.retentionApprovals.map(shownApproval);
  if (isObject(config.unrelatedTables)) config.unrelatedTables = allHidden(config.unrelatedTables);
  if (isObject(config.tables))
    config.tables = Object.fromEntries(
      Object.entries(config.tables).map(([name, table]) => [name, shownTable(table)]),
    );
  const shown = mapStrings(config, hideSensitive) as Json;
  return {
    config: shown,
    warnings: JSON.stringify(shown).includes(HIDDEN)
      ? [
          `Values marked "${HIDDEN}" exist in the file but are not shown. Do not copy the marker into the file: keep the original value.`,
        ]
      : [],
  };
}

/** `createSaasConnectors` with errors that do not quote settings or secret references. */
export async function createSaas(
  entries: readonly unknown[],
  env: Readonly<Record<string, string | undefined>>,
): Promise<SaasConnector[]> {
  const registry = createDefaultRegistry();
  const quoted = new Set<string>();
  entries.forEach((entry, i) => {
    const plugin = registry.get(isObject(entry) ? String(entry.type) : '');
    if (!plugin) {
      const known = registry.list().map((p) => p.type);
      throw new StonekeepError(
        'CONFIG',
        `saas[${i}]: unknown connector type (available: ${known.join(', ')})`,
      );
    }
    assertValid(plugin.configSchema, entry, `saas[${i}] (${plugin.type})`);
    mapStrings(entry, (s) => {
      if (shownSaasValue(s) !== s) quoted.add(s);
      return s;
    });
  });
  try {
    return await createSaasConnectors(entries, env);
  } catch (error) {
    if (!(error instanceof StonekeepError)) throw error;
    let message = error.message;
    // Longest first: one reference may be the beginning of another.
    for (const s of [...quoted].sort((a, b) => b.length - a.length))
      message = message.replaceAll(s, shownSaasValue(s));
    throw new StonekeepError(error.code, message.replace(/\s*\n\s*/g, ' '));
  }
}

/** The deletion report without free text: identifiers, codes and counts. */
export function reportForClient(report: DeletionReport): Json {
  return {
    ...report,
    connectors: report.connectors.map((c) =>
      c.database
        ? {
            ...c,
            database: {
              ...c.database,
              // `reason` is whatever was written in the config; `request` has a code for it.
              steps: c.database.steps.map(({ table, action, rows, columns }) => ({
                table,
                action,
                rows,
                columns,
              })),
              ...(c.database.staying
                ? {
                    staying: c.database.staying.map(({ table, column, cause }) => ({
                      table,
                      column,
                      cause,
                    })),
                  }
                : {}),
            },
          }
        : c,
    ),
    request: {
      ...report.request,
      // Named one by one: approvals and confirmations say who decided and where the proof is kept.
      // That is for people, and fields added later must not pass unnoticed.
      resources: report.request.resources.map((r) => ({
        connector: r.connector,
        resource: r.resource,
        state: r.state,
        reason: r.reason,
        count: r.count,
        ...(r.parent !== undefined ? { parent: r.parent } : {}),
        ...(r.approval ? { approved: true } : {}),
      })),
    },
  };
}

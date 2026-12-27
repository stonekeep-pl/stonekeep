/**
 * Data that leaves beside the code: what the readers of this folder share. A scenario of n8n or Make and a
 * shell script are no TypeScript and no PHP, and each of them can read the database and send what it read.
 * The readers give the same findings as the analysis of the code (`PathFindingV2`), so the rules of a pull
 * request see one more place and nothing new.
 *
 * Nothing of a file is kept but names: of a step, a table, a column, a variable, and the host of an address.
 */
import { classify } from '../../classifier.js';
import { hostOf, isOwnHost, normalHost } from '../../flows/paths/address.js';
import { knownEndpoint } from '../../flows/paths/apis.js';
import { serviceOfHost } from '../../flows/paths/services.js';
import { readSql } from '../../flows/paths/sql-read.js';
import type { RuleSet } from '../../rules.js';
import type { DataMap, DataMapField } from '../../types.js';
import type { PathFindingV2 } from '../transfers.js';

/** As in the analysis of the code: a weaker guess by the name is no field of a person. */
const NAME_CONFIDENCE = 0.55;

export type Recipient = PathFindingV2['sink']['recipient'];
export type Targets = Readonly<Record<string, { name: string; kind: string }>>;

export interface BesideFile {
  path: string;
  text: string;
}

export interface BesideContext {
  map: DataMap;
  ruleSet: RuleSet;
  /** Names and hosts that the settings of the project give a recipient to. */
  targets: Targets;
  /** The hosts of other companies that the files of settings give to a variable: see `settings.ts`. */
  hostsOf: (variable: string) => readonly string[];
}

/** One field that a step can hand over, and how sure its origin is. */
export interface Origin {
  entity: string;
  field: string;
  fieldIds?: string[];
  category: string;
  /** The table is known and the column is one of the data map. */
  known: boolean;
  /** Something between the read and the step may have changed it. */
  direct: boolean;
}

/** What a read of the database gives: under which names its columns come out. */
export interface Rows {
  /** The fields behind one key of a row. Undefined: the query was not read, so only the name is known. */
  field: (name: string) => Origin[] | undefined;
  /** Every personal field of the answer. */
  all: () => Origin[];
}

const last = (name: string): string => name.split('.').pop() ?? name;
const sameName = (a: string, b: string): boolean => a.toLowerCase() === b.toLowerCase();

export class Fields {
  private readonly byTable = new Map<string, DataMapField[]>();

  constructor(private readonly ctx: BesideContext) {
    for (const f of ctx.map.fields) {
      const key = last(f.entity).toLowerCase();
      this.byTable.set(key, [...(this.byTable.get(key) ?? []), f]);
    }
  }

  /** Every personal column of the data map in this table. */
  table(table: string): Origin[] {
    return (this.byTable.get(last(table).toLowerCase()) ?? []).map((f) => this.mapped(f));
  }

  /** Every table of the data map: a dump of the whole database. */
  everything(): Origin[] {
    return this.ctx.map.fields.map((f) => this.mapped(f));
  }

  private mapped(f: DataMapField): Origin {
    return {
      entity: f.entity,
      field: f.field,
      fieldIds: [f.id],
      category: f.category,
      known: true,
      direct: true,
    };
  }

  /** One column of a table that is named. Not personal: nothing. */
  column(table: string, column: string): Origin[] {
    const mapped = (this.byTable.get(last(table).toLowerCase()) ?? []).filter((f) =>
      sameName(f.field, column),
    );
    if (mapped.length > 0) return mapped.map((f) => this.mapped(f));
    const found = classify({ names: [column], entity: last(table) }, this.ctx.ruleSet);
    return found && found.confidence >= NAME_CONFIDENCE
      ? [{ entity: table, field: column, category: found.category, known: false, direct: true }]
      : [];
  }

  /** A value that has only a name: the key of a form, of an order of the shop, of an unread answer. */
  named(entity: string, name: string): Origin[] {
    const field = name.replace(/^`|`$/g, '');
    if (!/^[\p{L}_][\p{L}\p{N}_ -]{0,60}$/u.test(field)) return [];
    const plain = (x: string): string => x.replace(/[_ -]/g, '').toLowerCase();
    const inMap = this.ctx.map.fields.some((f) => plain(f.field) === plain(field));
    const found = classify({ names: [field] }, this.ctx.ruleSet);
    if (!inMap && !(found && found.confidence >= NAME_CONFIDENCE)) return [];
    return [{ entity, field, category: found?.category ?? 'unknown', known: false, direct: false }];
  }

  /** What a SELECT gives back. Undefined: it is none, or it could not be read. */
  query(sql: string): Rows | undefined {
    const read = readSql(sql.replace(/;\s*$/, ''));
    if (!read) return undefined;
    const tableOf = (alias: string | undefined): string[] =>
      alias === undefined
        ? read.tables.map((t) => t.name)
        : read.tables.filter((t) => sameName(t.alias, alias)).map((t) => t.name);
    const stars = read.stars.flatMap((s) => tableOf(s));
    const column = (table: string | undefined, name: string): Origin[] => {
      const tables = tableOf(table);
      const found = tables.flatMap((t) => this.column(t, name));
      // with several tables a column belongs to the one that has it in the map
      const sure = found.filter((o) => o.known);
      return sure.length > 0 ? sure : found.slice(0, 1);
    };
    return {
      field: (name) => {
        const named = read.columns.filter((c) => sameName(c.as, name));
        if (named.length > 0)
          return named.flatMap((c) => c.from.flatMap((f) => column(f.table, f.column)));
        return stars.flatMap((t) => this.column(t, name));
      },
      all: () => [
        ...read.columns.flatMap((c) => c.from.flatMap((f) => column(f.table, f.column))),
        ...stars.flatMap((t) => this.table(t)),
      ],
    };
  }

  /** A whole table, read without a query. */
  rowsOf(table: string): Rows {
    return { field: (name) => this.column(table, name), all: () => this.table(table) };
  }
}

/** The host of an address with any scheme: `https://…`, `ftp://…`, `sftp://…`. No value in it: no host. */
export function hostOfAddress(text: string): string | undefined {
  const http = hostOf([text]);
  if (http) return http.host === '' ? undefined : http.host;
  const [, authority] = /^[a-z][a-z0-9+.-]*:\/\/([^/?#\s]*)/i.exec(text) ?? [];
  if (authority === undefined) return undefined;
  const host = authority.slice(authority.lastIndexOf('@') + 1).replace(/:\d*$/, '');
  return /^(?:[a-z0-9_-]+\.)*[a-z0-9_-]+$/i.test(host) ? normalHost(host) : undefined;
}

/** A name of the public network written without a scheme: `api.partner.pl`, and not `raport.csv`. */
export const looksLikeHost = (text: string): boolean =>
  /^(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}$/i.test(text) &&
  !/\.(?:csv|sql|gz|zip|json|txt|xml|sh|log|tar|bak|dump|pdf|xlsx?|ya?ml|env|html?|js|ts|php|py)$/i.test(
    text,
  );

const own = <T>(record: Readonly<Record<string, T>>, key: string): T | undefined =>
  Object.hasOwn(record, key) ? record[key] : undefined;

/** Who is at a host, in the words of the analysis of the code. */
export function recipientOfHost(host: string, ctx: BesideContext): Recipient {
  const named = own(ctx.targets, host);
  if (named) return { name: named.name, kind: named.kind, basis: 'configuration' };
  const known = knownEndpoint(host) ?? serviceOfHost(host);
  if (known) return { name: known.name, kind: known.kind, basis: 'known_endpoint' };
  // an address inside: whose machine that is, the file does not say
  return isOwnHost(host)
    ? { name: host, kind: 'unnamed', basis: 'written_address' }
    : { name: host, kind: 'external_service', basis: 'written_address' };
}

/** An address that is the value of a variable: the settings name it, or a file of settings gives its host. */
export function recipientOfVariable(variable: string, ctx: BesideContext): Recipient {
  const named = own(ctx.targets, variable);
  if (named) return { name: named.name, kind: named.kind, basis: 'configuration' };
  const hosts = ctx.hostsOf(variable);
  return {
    name: variable,
    ...(hosts.length === 1 && { host: hosts[0] }),
    ...(hosts.length > 1 && { hosts }),
    kind: 'unnamed',
    basis: 'constant_name',
  };
}

export const service = (name: string, kind = 'external_service'): Recipient => ({
  name,
  kind,
  basis: 'sdk',
});
export const MAIL: Recipient = { name: 'poczta e-mail', kind: 'external_service', basis: 'api' };
/** A step that is on no list: only its name is known, so a person is asked. */
export const unlisted = (name: string): Recipient => ({ name, kind: 'unnamed', basis: 'package' });
export const NOBODY_KNOWS: Recipient = { name: 'nieustalony', kind: 'unknown', basis: 'none' };

/** One finding for each field, in the form that `transfersFromPaths` reads. */
export function findingsOf(
  origins: readonly Origin[],
  recipient: Recipient,
  location: { file: string; line: number; step?: string | undefined },
  isHidden = false,
): PathFindingV2[] {
  const seen = new Set<string>();
  return origins.flatMap((o) => {
    const key = `${o.entity}\u0000${o.field}\u0000${o.known}\u0000${o.direct}`;
    if (seen.has(key)) return [];
    seen.add(key);
    const guessed = !o.known && o.fieldIds === undefined;
    return [
      {
        kind: 'possible_path' as const,
        source: {
          entity: o.entity,
          field: o.field,
          ...(o.fieldIds && { fieldIds: o.fieldIds }),
          category: o.category,
        },
        transformations: isHidden ? [{ kind: 'encrypt' as const }] : [],
        sink: {
          kind: recipient.kind === 'ai_service' ? ('ai' as const) : ('http' as const),
          recipient,
          location,
        },
        alsoAt: [],
        // a name alone is a guess, and so is a column of a table that no schema gives
        certainty: guessed
          ? ('needs_review' as const)
          : o.direct
            ? ('followed' as const)
            : ('uncertain' as const),
        limits: guessed ? ['origin_guessed'] : o.direct ? [] : ['opaque_call'],
      },
    ];
  });
}

/** The line of the first place where `pattern` stands, from 1. */
export function lineOf(text: string, index: number): number {
  let line = 1;
  for (let i = 0; i < index && i < text.length; i++) if (text.charCodeAt(i) === 10) line++;
  return line;
}

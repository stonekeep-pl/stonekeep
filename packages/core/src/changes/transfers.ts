/**
 * The only door through which findings reach the rules. Declared recipients (schema side) and paths
 * in the code become the same `Transfer`, so a rule written for one works for the other.
 *
 * `transfersFromFlows` is the adapter of today's `core/src/flows`, `transfersFromPaths` the one of the
 * announced format version 2. The rules never see the analysis itself.
 */
import { QUERY_RESULT } from '../flows/paths/values.js';
import { isOwnHost } from '../flows/paths/address.js';
import type { FlowFinding } from '../flows/types.js';
import type { ReviewSnapshot } from '../review-types.js';
import { compareStrings } from '../text.js';
import type { DataMap } from '../types.js';
import {
  GRAVE_CATEGORIES,
  PROTECTIONS,
  type Place,
  type Scope,
  type Sink,
  type Transfer,
} from './types.js';

/** `Kurier ` and `kurier` are one recipient. */
export const recipientKey = (name: string | undefined): string =>
  (name ?? '').replace(/\s+/g, ' ').trim().toLowerCase();

/** JSON, so that no character of a name can make two different things look alike. */
export const transferId = (
  scope: Scope,
  fieldId: string,
  sink: Sink,
  recipient: string | undefined,
): string =>
  JSON.stringify([scope.organization ?? '', scope.project, fieldId, sink, recipientKey(recipient)]);

const SINK_OF = {
  application_log: 'log',
  own_service: 'own',
  external_service: 'external',
  unknown: 'unknown',
} as const;

/** Paths found by `analyseFlows`. */
export function transfersFromFlows(
  findings: readonly FlowFinding[],
  scope: Scope,
  map: DataMap,
): Transfer[] {
  const fields = new Map(map.fields.map((f) => [f.id, f]));
  /** The code names a table without its schema, so the same column of another schema may be meant. */
  const meant = (id: string): string[] => {
    const field = fields.get(id);
    if (!field) return [id];
    return map.fields
      .filter((f) => f.entity === field.entity && f.field === field.field)
      .map((f) => f.id);
  };
  return merge(
    findings.flatMap(({ source, sink, certainty, limits }) => {
      const to: Sink = SINK_OF[sink.recipient];
      return meant(source.fieldId).map((fieldId) => ({
        origin: 'code' as const,
        scope,
        fieldId,
        category: fields.get(fieldId)?.category,
        sink: to,
        recipient: sink.recipientName,
        place: {
          ...sink.location,
          protection: limits.includes('possibly_masked') ? ('unclear' as const) : ('none' as const),
          certain: certainty === 'followed',
        },
      }));
    }),
  );
}

/**
 * The part of a finding of `stonekeep flows --format json`, version 2, that rules need. Written down
 * here and not imported: that analysis is developed on its own, and only its format is agreed.
 */
export interface PathFindingV2 {
  kind: 'possible_path';
  source: {
    entity: string;
    model?: string | undefined;
    field: string;
    /** Every field of the data map that is meant. Older reports do not have it. */
    fieldIds?: readonly string[] | undefined;
    severalTables?: true | undefined;
    /** `name_rule`: the name alone says the category. */
    basis?: string | undefined;
    category?: string | undefined;
    unassessed?: true | undefined;
  };
  transformations: readonly { kind: 'mask' | 'hash' | 'encrypt' }[];
  sink: {
    kind: 'log' | 'ai' | 'analytics' | 'http' | 'storage' | 'export';
    recipient: {
      name: string;
      host?: string | undefined;
      hosts?: readonly string[] | undefined;
      others?: readonly PathFindingV2['sink']['recipient'][] | undefined;
      constant?: string | undefined;
      declared?: string | undefined;
      kind: string;
      basis?: string | undefined;
    };
    /** `step`: the node of a scenario of automation that hands the field over. */
    location: { file: string; line: number; step?: string | undefined };
  };
  alsoAt: readonly { file: string; line: number; step?: string | undefined }[];
  certainty: 'followed' | 'uncertain' | 'needs_review';
  limits?: readonly string[] | undefined;
  /** Every place is in a function that nothing in the project calls. */
  uncalled?: true | undefined;
}

/** An address that is one of several: each of them can get the data, so each one is a recipient. */
const eachHost = (f: PathFindingV2): PathFindingV2[] => {
  const { host, hosts, others = [] } = f.sink.recipient;
  const first =
    host === undefined && hosts !== undefined
      ? hosts.map((h) => ({ ...f.sink.recipient, host: h }))
      : [f.sink.recipient];
  // the kind of a call by address follows who is there, not who is at the first address
  const kindOf = ({ kind }: (typeof others)[number]): PathFindingV2['sink']['kind'] =>
    kind === 'ai_service' ? 'ai' : kind === 'analytics' ? 'analytics' : 'http';
  return [
    ...first.map((recipient) => ({ ...f, sink: { ...f.sink, recipient } })),
    ...others.map((recipient) => ({
      ...f,
      sink: { ...f.sink, kind: kindOf(recipient), recipient },
    })),
  ];
};

/** `Order`, `orders` and `shop.orders` are one table: the code names the model, the map the table. */
const tableForms = (name: string): string[] => {
  const low = (name.split('.').pop() ?? name).replace(/[_-]/g, '').toLowerCase();
  const out = [low];
  if (/(?:ss|x|ch|sh)es$/.test(low)) out.push(low.slice(0, -2));
  else if (/ies$/.test(low)) out.push(`${low.slice(0, -3)}y`);
  else if (/[^s]s$/.test(low)) out.push(low.slice(0, -1));
  return out;
};

/** The whole answer of a query that was not read: nobody knows its columns. */
export const UNREAD_ANSWER = 'cały wynik zapytania SQL, którego nie udało się odczytać';

/**
 * Paths in format version 2. `map`: the fields that a value without a type can be, by its name:
 * `u.telefon` is probably `users.telefon`.
 */
export function transfersFromPaths(
  findings: readonly PathFindingV2[],
  scope: Scope,
  map?: DataMap,
): Transfer[] {
  const plain = (name: string): string => name.replace(/[_-]/g, '').toLowerCase();
  const byName = new Map<string, DataMap['fields']>();
  for (const f of map?.fields ?? []) {
    const list = byName.get(plain(f.field));
    if (list) list.push(f);
    else byName.set(plain(f.field), [f]);
  }
  const ofTable = (name: string): ((f: DataMap['fields'][number]) => boolean) => {
    const forms = new Set(tableForms(name));
    return (f) => tableForms(f.entity).some((form) => forms.has(form));
  };
  const sinkOf = ({ kind, recipient }: PathFindingV2['sink']): Sink => {
    // `const ADRES = 'https://api.firma.example'`: the code says who that is, the constant hides nothing
    if (recipient.kind === 'unnamed' && recipient.host !== undefined && !isOwnHost(recipient.host))
      return kind === 'http' || kind === 'ai' ? 'external' : kind;
    // a constant or a computed address: nobody has said who that is, so an exception cannot either
    if (recipient.kind === 'unnamed' || recipient.kind === 'unknown') return 'unknown';
    // an address inside that the code writes: no other company, but nobody has said whose system it is
    if (recipient.kind === 'own_service' && recipient.basis !== 'configuration') return 'unknown';
    if (recipient.kind === 'own_service') return 'own';
    if (kind === 'http' || kind === 'ai') return 'external';
    return kind;
  };
  return merge(
    findings
      .flatMap(eachHost)
      .flatMap(({ source, transformations, sink, alsoAt, certainty, limits, uncalled }) => {
        const to = sinkOf(sink);
        const protection = transformations.some((t) => t.kind !== 'mask')
          ? ('hashed' as const)
          : transformations.length > 0
            ? ('masked' as const)
            : ('none' as const);
        // one entry for each table that fits: an exception and a decision are about one field
        const meant = source.field === '*' ? [] : (source.fieldIds ?? []);
        const named = meant.length > 0 ? [] : (byName.get(plain(source.field)) ?? []);
        // a row written to a table can only be a column of that table, whatever others have the name
        const written = sink.kind === 'storage' ? named.filter(ofTable(sink.recipient.name)) : [];
        const guess = written.length > 0 ? written : named;
        const ids = meant.length > 0 ? meant : guess.map((f) => f.id);
        // the answer of a query that was not read has no table: the field is named, and where it came from
        const own =
          source.entity === ''
            ? source.field
            : source.entity === QUERY_RESULT
              ? source.field === '*'
                ? UNREAD_ANSWER
                : `${source.field} (z wyniku zapytania)`
              : `${source.entity}.${source.field}`;
        const names = ids.length > 0 ? ids : [own];
        const constant =
          sink.recipient.host === undefined ? sink.recipient.constant : sink.recipient.name;
        const places = [sink.location, ...alsoAt];
        return places.flatMap(({ file, line, ...where }) =>
          names.map((fieldId) => ({
            origin: 'code' as const,
            scope,
            fieldId,
            ...(ids.length > 1 && { maybe: ids }),
            ...(source.model !== undefined && { model: source.model }),
            ...(guess.length > 0 && { likely: true as const }),
            // `klient.pesel` to a new firm stops where no table has such a column, so it stops where one has
            ...(source.basis === 'name_rule' &&
              GRAVE_CATEGORIES.has(source.category ?? '') &&
              guess.some((f) => f.id === fieldId && f.category === source.category) && {
                graveByName: true as const,
              }),
            ...(source.unassessed && { unassessed: true as const }),
            ...(certainty === 'needs_review' &&
              limits?.includes('origin_guessed') === true && { untyped: true as const }),
            category: guess.find((f) => f.id === fieldId)?.category ?? source.category,
            sink: to,
            ...(to !== 'log' &&
              sink.recipient.kind !== 'unknown' && {
                recipient: sink.recipient.host ?? sink.recipient.name,
              }),
            ...(constant !== undefined && {
              aliases: [constant, sink.recipient.declared ?? []].flat(),
              inCode: constant,
            }),
            ...((sink.recipient.host !== undefined ||
              sink.recipient.basis === 'written_address') && {
              isHost: true as const,
            }),
            ...(sink.recipient.host === undefined &&
              sink.recipient.basis === 'constant_name' && { isName: true as const }),
            ...((sink.kind === 'ai' || sink.recipient.kind === 'ai_service') && {
              ai: true as const,
            }),
            place: {
              file,
              line,
              ...('step' in where && where.step !== undefined && { step: where.step }),
              protection,
              // the question is what is in the field, and not how it got there
              // the program does not come to a function that nothing calls: such a way can only ask
              certain:
                uncalled !== true &&
                (certainty === 'followed' || (source.unassessed === true && limits?.length === 0)),
              ...(uncalled === true && { uncalled: true as const }),
            },
          })),
        );
      }),
  );
}

/**
 * Ways that end at a place nobody can follow. Where they go is unknown, so a ban can only ask. The rules
 * use them for fields under a ban; for any other field the gap itself is enough.
 */
export function transfersFromLost(
  lost: readonly {
    source: PathFindingV2['source'];
    location: { file: string; line: number };
  }[],
  scope: Scope,
  map?: DataMap,
): Transfer[] {
  return transfersFromPaths(
    lost.map(({ source, location }) => ({
      kind: 'possible_path',
      source,
      transformations: [],
      sink: { kind: 'http', recipient: { name: '', kind: 'unknown' }, location },
      alsoAt: [],
      certainty: 'needs_review',
    })),
    scope,
    map,
  );
}

/** Recipients that the policy and the connectors of one version name for a field. */
export function transfersFromSchema(snapshot: ReviewSnapshot, scope: Scope): Transfer[] {
  const fields = new Map(snapshot.map.fields.map((f) => [f.id, f]));
  const named = new Map<string, readonly string[]>();
  for (const id of fields.keys()) {
    const policy =
      snapshot.policy && Object.hasOwn(snapshot.policy.fields, id)
        ? snapshot.policy.fields[id]
        : undefined;
    named.set(id, policy?.recipients ?? []);
  }
  for (const [id, list] of Object.entries(snapshot.connectorRecipients ?? {}))
    named.set(id, [...(named.get(id) ?? []), ...list]);
  return merge(
    [...named].flatMap(([id, list]) =>
      list
        .filter((name) => recipientKey(name) !== '')
        .map((recipient) => ({
          origin: 'schema' as const,
          scope,
          fieldId: id,
          category: fields.get(id)?.category,
          sink: 'external' as const,
          recipient,
          place: {
            ...(fields.get(id)?.location ?? { file: '', line: 0 }),
            protection: 'none' as const,
            certain: true,
            isDeclared: true as const,
          },
        })),
    ),
  );
}

/** One transfer per field and recipient, with all its places. */
export function merge(
  list: readonly (Omit<Transfer, 'id' | 'places'> & { place: Place })[],
): Transfer[] {
  const out = new Map<string, Transfer & { places: Place[] }>();
  // a large project has tens of thousands of places, so each one is looked up and not searched for
  const seen = new Set<string>();
  for (const { place, ...t } of list) {
    const id = transferId(t.scope, t.fieldId, t.sink, t.recipient);
    const key = JSON.stringify([
      id,
      place.file,
      place.line,
      place.protection,
      place.certain,
      place.uncalled,
    ]);
    if (seen.has(key)) continue;
    seen.add(key);
    const known = out.get(id);
    if (known) {
      known.places.push(place);
      if (t.aliases?.some((a) => known.aliases?.includes(a) !== true))
        known.aliases = [...new Set([...(known.aliases ?? []), ...t.aliases])];
      // declared and found: what the code shows is the stronger fact. As a declaration alone the way would
      // pass the stop for grave data, so one line in the answers would lift it.
      if (known.origin === 'schema' && t.origin === 'code') {
        const { places, aliases } = known;
        out.set(id, { ...t, ...(aliases && { aliases }), id, places });
      }
    } else out.set(id, { ...t, id, places: [place] });
  }
  return [...out.values()]
    .map((t) => ({
      ...t,
      places: t.places.sort((a, b) => compareStrings(a.file, b.file) || a.line - b.line),
    }))
    .sort((a, b) => compareStrings(a.id, b.id));
}

/** Back to one entry per place, e.g. to join the lists of two analyses with `merge`. */
export const unmerge = (
  list: readonly Transfer[],
): (Omit<Transfer, 'id' | 'places'> & { place: Place })[] =>
  list.flatMap(({ places, ...t }) => places.map((place) => ({ ...t, place })));

/** The places in the code; for a recipient that is only written down, where that is. */
export const placesInCode = (t: Transfer): readonly Place[] => {
  const found = t.places.filter((p) => p.isDeclared !== true);
  return found.length > 0 ? found : t.places;
};

export const weakest = (t: Transfer): Place =>
  placesInCode(t).reduce((a, b) =>
    PROTECTIONS.indexOf(b.protection) < PROTECTIONS.indexOf(a.protection) ||
    (b.protection === a.protection && b.certain && !a.certain)
      ? b
      : a,
  );

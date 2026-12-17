import type pg from 'pg';
import { applyConfig, introspect, type Catalog, type ForeignKeyInfo } from '../engine/catalog.js';
import type { ConnectorConfig } from '../engine/config.js';
import { buildScopes } from '../engine/graph.js';
import { freeColumns, rowSets } from '../engine/ownership.js';

/**
 * Can the engine's `retain` rule keep a legally required document intact? Pure check over the
 * catalog and the connector config; it never reads rows. It mirrors what `PostgresConnector.delete`
 * does (see packages/core/test/integration/retention-support.int.test.ts, which runs the engine on
 * synthetic schemas and compares):
 *  - a table with `retain` keeps its rows, but every column of a foreign key to a table that is
 *    deleted is overwritten with `reference` (NULL or a literal) and `retain.anonymize` is anonymized;
 *  - every other table reached from the subject is deleted, except rows that belong to a kept record
 *    (its lines): those stay and only their links to deleted rows are cleared;
 *  - the database itself still applies ON DELETE rules to tables the engine does not touch.
 * Not covered (the engine cannot see them either): views, triggers, rules and soft references that
 * are not declared in the config. The caller must treat those as a manual check.
 */

export type EngineSupportCode =
  | 'mandatory_data_in_subject_table'
  | 'mandatory_link_cut'
  | 'mandatory_column_anonymized'
  | 'mandatory_table_deleted'
  | 'cascade_would_delete'
  | 'not_null_link'
  | 'delete_would_fail'
  | 'unknown_reference';

export interface EngineSupportProblem {
  code: EngineSupportCode;
  table: string;
  column?: string;
  /** Polish, for the data owner. Identifiers only, no data values. */
  explanation: string;
}

export interface EngineSupportResult {
  /** False means the plan must not be executed. */
  supported: boolean;
  problems: EngineSupportProblem[];
}

/** One legally required document (e.g. an invoice) and what must survive with it. */
export interface DocumentRequirement {
  /** Table holding the document rows. */
  table: string;
  /** Columns of that table that must stay unchanged (e.g. buyer name, tax id). */
  mandatoryColumns?: string[];
  /** Tables the document must stay linked to through its foreign keys (e.g. the order). */
  linkedTables?: string[];
  /** Tables that must survive with the document (lines, corrections, refunds). */
  dependentTables?: string[];
  /** Mandatory data of the document that lives in other tables (e.g. buyer data in `users`). */
  dataHeldIn?: { table: string; columns: string[] }[];
}

export interface EngineRequirement {
  documents: DocumentRequirement[];
}

/** Catalog as the engine sees it: introspection plus the config's declared keys and foreign keys. */
export async function introspectForSupport(
  client: pg.Client,
  config: ConnectorConfig,
): Promise<Catalog> {
  return applyConfig(await introspect(client, config.connection.schema), config);
}

const GONE_BY_RESTRICT = new Set(['a', 'r']);

export function checkEngineSupport(
  catalog: Catalog,
  config: ConnectorConfig,
  requirement: EngineRequirement,
): EngineSupportResult {
  const problems: EngineSupportProblem[] = [];
  const seen = new Set<string>();
  const add = (p: EngineSupportProblem): void => {
    const key = `${p.code}|${p.table}|${p.column ?? ''}`;
    if (seen.has(key)) return;
    seen.add(key);
    problems.push(p);
  };

  const scopes = buildScopes(catalog, config, { stopAtRetained: true });
  const retainOf = (t: string): ConnectorConfig['tables'][string]['retain'] =>
    config.tables[t]?.retain;
  // Tables whose rows the engine deletes (or, when anonymizing, rewrites).
  const active = new Set([...scopes.keys()].filter((t) => !retainOf(t)));
  const sets = rowSets(catalog, config, scopes);

  // Rows removed by the database through ON DELETE CASCADE, transitively. A retained table is
  // protected only against its direct parents in `active`: the engine nulls those links first.
  const victims = new Map<string, ForeignKeyInfo>();
  for (let changed = true; changed;) {
    changed = false;
    for (const fk of catalog.foreignKeys) {
      if (fk.onDelete !== 'c' || fk.table === fk.refTable) continue;
      if (!active.has(fk.refTable) && !victims.has(fk.refTable)) continue;
      if (active.has(fk.table) || victims.has(fk.table)) continue;
      if (retainOf(fk.table) && active.has(fk.refTable) && scopes.has(fk.table)) continue;
      victims.set(fk.table, fk);
      changed = true;
    }
  }
  const gone = (t: string): boolean => active.has(t) || victims.has(t);
  /** The engine overwrites this foreign key: the table is retained and the parent is deleted. */
  const cutByRetain = (fk: ForeignKeyInfo): boolean =>
    retainOf(fk.table) !== undefined && active.has(fk.refTable) && scopes.has(fk.table);
  const cols = (fk: ForeignKeyInfo): string => fk.columns.join(', ');

  // Not-null link columns: the engine refuses to plan the run (in a dry run too).
  for (const [name] of scopes) {
    const retain = retainOf(name);
    const info = catalog.tables.get(name);
    if (!retain || !info) continue;
    for (const fk of catalog.foreignKeys) {
      if (fk.table !== name || !active.has(fk.refTable)) continue;
      for (const col of fk.columns) {
        const ref = retain.reference;
        const value = ref !== null && typeof ref === 'object' ? (ref[col] ?? null) : ref;
        if (value === null && info.columns.find((c) => c.name === col)?.nullable === false) {
          add({
            code: 'not_null_link',
            table: name,
            column: col,
            explanation:
              `Kolumna ${name}.${col} łączy zachowane wiersze z osobą i ma ograniczenie NOT NULL, ` +
              'więc powiązanie zostaje, a razem z nim wiersz osoby. Dane osoby można potem wyczyścić w jej wierszu ' +
              '(--mode anonymize) albo zmienić schemat, co jest decyzją właściciela systemu.',
          });
        }
      }
    }
  }

  const unknownTable = (name: string): boolean => {
    if (catalog.tables.has(name)) return false;
    add({
      code: 'unknown_reference',
      table: name,
      explanation: `Tabela ${name} z wymagania nie istnieje w schemacie, więc nie da się sprawdzić, czy przetrwa.`,
    });
    return true;
  };
  const unknownColumn = (table: string, column: string): boolean => {
    if (catalog.tables.get(table)?.columns.some((c) => c.name === column)) return false;
    add({
      code: 'unknown_reference',
      table,
      column,
      explanation: `Kolumna ${table}.${column} z wymagania nie istnieje w schemacie, więc nie da się sprawdzić, czy przetrwa.`,
    });
    return true;
  };

  /** Table fate: deleted, cascaded away, or kept. Reports fates that destroy a required table. */
  const survives = (table: string, asDataHolder: boolean): boolean => {
    if (active.has(table)) {
      add(
        asDataHolder
          ? {
              code: 'mandatory_data_in_subject_table',
              table,
              explanation:
                `Wymagane dane dokumentu są tylko w tabeli ${table}, którą silnik usuwa razem z osobą ` +
                '(albo anonimizuje). Zachowany dokument straci te dane. Trzeba je skopiować do samego dokumentu ' +
                'przed usunięciem albo zachować tabelę regułą retain.',
            }
          : {
              code: 'mandatory_table_deleted',
              table,
              explanation:
                `Tabela ${table} jest wymagana do zachowania, ale silnik usunie jej wiersze powiązane z osobą. ` +
                'Brakuje dla niej reguły retain w konfiguracji.',
            },
      );
      return false;
    }
    const via = victims.get(table);
    if (via) {
      add({
        code: 'cascade_would_delete',
        table,
        column: cols(via),
        explanation:
          `Baza usunie wiersze tabeli ${table} kaskadowo (ON DELETE CASCADE z ${via.refTable}), ` +
          'zanim lub niezależnie od tego, co robi silnik. Reguła retain nie chroni tej tabeli ' +
          '(jest wyłączona albo połączona kaskadą przez inną tabelę).',
      });
      return false;
    }
    for (const fk of catalog.foreignKeys) {
      if (fk.table !== table || !gone(fk.refTable) || cutByRetain(fk)) continue;
      if (GONE_BY_RESTRICT.has(fk.onDelete) && fk.table !== fk.refTable) {
        add({
          code: 'delete_would_fail',
          table,
          column: cols(fk),
          explanation:
            `Klucz obcy ${table}(${cols(fk)}) do ${fk.refTable} blokuje usunięcie (NO ACTION/RESTRICT), ` +
            'a silnik nie rusza tej tabeli. Wiersz, który ona wskazuje, zostanie, więc usunięcie nie będzie pełne.',
        });
        return false;
      }
    }
    return true;
  };

  const anonymized = (table: string, column: string): boolean =>
    retainOf(table)?.anonymize.includes(column) === true;

  const linkCut = (table: string, fk: ForeignKeyInfo, what: string): void =>
    add({
      code: 'mandatory_link_cut',
      table,
      column: cols(fk),
      explanation: `${what} Dokument w ${table} straci powiązanie z tabelą ${fk.refTable} (kolumna ${cols(fk)}).`,
    });

  const checkColumns = (table: string, columns: readonly string[]): void => {
    for (const column of columns) {
      if (unknownColumn(table, column)) continue;
      if (anonymized(table, column)) {
        add({
          code: 'mandatory_column_anonymized',
          table,
          column,
          explanation:
            `Kolumna ${table}.${column} jest wymagana w dokumencie, a reguła retain.anonymize ją zanonimizuje. ` +
            'Usuń ją z listy anonimizacji.',
        });
      }
      // A mandatory column that is itself a link to a deleted parent is overwritten.
      for (const fk of catalog.foreignKeys) {
        if (fk.table === table && fk.columns.includes(column) && cutByRetain(fk)) {
          linkCut(
            table,
            fk,
            `Kolumna ${table}.${column} jest wymagana, a silnik nadpisze ją wartością reference.`,
          );
        }
      }
    }
  };

  for (const doc of requirement.documents) {
    if (unknownTable(doc.table)) continue;
    const docOk = survives(doc.table, false);
    if (docOk) checkColumns(doc.table, doc.mandatoryColumns ?? []);

    for (const target of doc.linkedTables ?? []) {
      if (unknownTable(target)) continue;
      const fks = catalog.foreignKeys.filter(
        (fk) => fk.table === doc.table && fk.refTable === target,
      );
      if (fks.length === 0) {
        add({
          code: 'unknown_reference',
          table: doc.table,
          explanation:
            `Między ${doc.table} a ${target} nie ma relacji widocznej dla silnika (klucz obcy w bazie lub w konfiguracji). ` +
            'Silnik nie zadba o to powiązanie ani go nie zauważy.',
        });
        continue;
      }
      if (!docOk) continue;
      for (const fk of fks) {
        if (cutByRetain(fk)) {
          linkCut(
            doc.table,
            fk,
            `Tabela ${target} jest usuwana, a reguła retain nadpisuje klucz obcy wartością reference.`,
          );
        } else if (gone(target) && (fk.onDelete === 'n' || fk.onDelete === 'd')) {
          linkCut(
            doc.table,
            fk,
            `Baza ustawi klucz na NULL/domyślną (ON DELETE SET NULL/DEFAULT) po usunięciu ${target}.`,
          );
        }
      }
    }

    for (const dep of doc.dependentTables ?? []) {
      if (unknownTable(dep)) continue;
      if (sets.get(dep)?.keptBy.includes(doc.table) !== true) {
        survives(dep, false);
        continue;
      }
      // The rows stay with the document, so every key to a deleted row has to be cleared.
      const stuck = catalog.foreignKeys.find(
        (fk) =>
          fk.table === dep &&
          active.has(fk.refTable) &&
          freeColumns(catalog, fk).length === 0 &&
          !fk.columns.some((c) => config.tables[dep]?.placeholder[c] !== undefined),
      );
      if (stuck)
        add({
          code: 'delete_would_fail',
          table: dep,
          column: cols(stuck),
          explanation:
            `Wiersze ${dep} zostają razem z dokumentem, ale klucz ${cols(stuck)} do usuwanej tabeli ${stuck.refTable} nie może być pusty. ` +
            `Wiersze ${stuck.refTable} też zostaną, więc usunięcie nie będzie pełne.`,
        });
    }
    for (const held of doc.dataHeldIn ?? []) {
      if (unknownTable(held.table)) continue;
      if (survives(held.table, true)) checkColumns(held.table, held.columns);
    }
  }

  return { supported: problems.length === 0, problems };
}

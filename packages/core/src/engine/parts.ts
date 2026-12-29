/**
 * A table here may have a part on another server: a partition, or a table that inherits. A statement about
 * the table goes into that part as well. A search sends the pattern there, with the e-mail of the person in
 * it, and a DELETE removes rows there, which nobody planned and which no report would name.
 *
 * So a table with such a part anywhere below it is no table for us. Its parts here are tables of their own,
 * and the part on the other server is a place that nobody can search. Every catalog query uses this file.
 */
import { EQ } from './sql.js';
import type pg from 'pg';

/** Ids of the tables with a part on another server below them, at any depth and in any schema. */
const DIVIDED = `(WITH RECURSIVE div_up AS (
    SELECT div_i.inhparent AS id FROM pg_inherits div_i JOIN pg_class div_c ON div_c.oid = div_i.inhrelid WHERE div_c.relkind = 'f'
    UNION SELECT div_n.inhparent FROM div_up JOIN pg_inherits div_n ON div_n.inhrelid = div_up.id)
  SELECT div_up.id FROM div_up)`;

export const isDivided = (oid: string): string => `${oid} IN ${DIVIDED}`;

/** A partition that is read through its table. One of a divided table is a table of its own. */
export const isPart = (rel: string): string =>
  `(${rel}.relispartition AND NOT EXISTS (SELECT 1 FROM pg_inherits part_i WHERE part_i.inhrelid = ${rel}.oid AND part_i.inhparent IN ${DIVIDED}))`;

/** Id of the table through which this one is read: itself, or the highest one above it that is not divided. */
export const readThrough = (rel: string): string =>
  `(WITH RECURSIVE climb AS (
      SELECT ${rel}.oid AS id, 0 AS n
      UNION ALL SELECT up_i.inhparent, climb.n + 1 FROM climb JOIN pg_class up_c ON up_c.oid = climb.id AND up_c.relispartition
        JOIN pg_inherits up_i ON up_i.inhrelid = climb.id WHERE NOT ${isDivided('up_i.inhparent')})
    SELECT climb.id FROM climb ORDER BY climb.n DESC LIMIT 1)`;

const LOCK = 'restrict_nonsystem_relation_kind';
/**
 * A second lock, for this transaction: the server itself refuses every table on another server, also one that
 * was attached after the catalog was read. Servers from before August 2024 do not know it and ignore this.
 */
export const NOTHING_FOREIGN = `SELECT set_config('${LOCK}', concat_ws(', ', CASE WHEN setting ${EQ} '' THEN NULL ELSE setting END, 'foreign-table'), true) FROM pg_settings WHERE name ${EQ} '${LOCK}'`;

/**
 * Before the first change: a trigger that somebody accepted may write to another server. Our own statements
 * name no divided table.
 */
export const letTriggersReachThem = async (client: pg.Client): Promise<void> => {
  await client.query(
    `SELECT set_config('${LOCK}', reset_val, true) FROM pg_settings WHERE name ${EQ} '${LOCK}'`,
  );
};
